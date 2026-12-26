import { DriveWriteUnconfirmedError, saveLibraryToDrive, type OversaidDriveLibrary } from './driveLibrary';

export interface DriveWriteCheckpoint {
  fileId: string | null;
  base: OversaidDriveLibrary | null;
  unconfirmed: OversaidDriveLibrary[];
}

const SAVE_AFTER_MS = 800;
const SAVE_TYPING_AFTER_MS = 3_000;
const SAVE_WITHIN_MS = 10_000;

/** True when the same posts are in the same places and only their text, dates or labels can differ. */
function onlyTypingDiffers(a: OversaidDriveLibrary, b: OversaidDriveLibrary): boolean {
  return a.activeAliasId === b.activeAliasId && a.runs === b.runs && a.saveRuns === b.saveRuns &&
    a.runsClearedAt === b.runsClearedAt && a.aliases.length === b.aliases.length &&
    a.aliases.every((alias, i) => {
      const other = b.aliases[i]!;
      return alias === other || (alias.id === other.id && alias.name === other.name &&
        alias.writings.length === other.writings.length && alias.writings.every((post, j) =>
          post.id === other.writings[j]!.id && Boolean(post.excluded) === Boolean(other.writings[j]!.excluded)));
    });
}

/** One writer per Drive connection. A newly created file ID belongs to this queue. */
export class DriveWriter {
  private tail: Promise<void> = Promise.resolve();
  private pending = 0;
  private revision = 0;
  private base: OversaidDriveLibrary | null;
  private unconfirmed: OversaidDriveLibrary[] = [];
  /** The library last given to save(). Drive may get it at any moment while that upload runs. */
  private asked: OversaidDriveLibrary | null = null;
  /** When the first change after the last save() was seen. */
  private unsavedSince: number | null = null;
  /** A save failed, or this tab may hold changes from before a sign-in. Stays true until a save succeeds. */
  private overdue: boolean;

  constructor(
    private token: string,
    private fileId: string | null,
    private saved: OversaidDriveLibrary | null,
    private readonly upload = saveLibraryToDrive,
    base = saved,
  ) {
    this.base = base;
    this.overdue = saved === null;
  }

  isSaved(library: OversaidDriveLibrary): boolean {
    return this.pending === 0 && this.saved === library;
  }

  /**
   * How long autosave should wait after this change, or null when Drive already has it.
   * Every save uploads the whole library, so typing in saved posts waits for a longer pause.
   */
  autosaveDelay(library: OversaidDriveLibrary): number | null {
    if (this.isSaved(library)) {
      this.unsavedSince = null;
      return null;
    }
    const now = performance.now();
    const unsavedSince = this.unsavedSince ?? now;
    // An edit undone during an upload leaves nothing newer than that upload to save.
    this.unsavedSince = library === this.asked ? null : unsavedSince;
    const typing = !this.overdue && this.base !== null && onlyTypingDiffers(this.base, library) &&
      (!this.asked || this.asked === this.base || onlyTypingDiffers(this.asked, library));
    return Math.max(0, Math.min(typing ? SAVE_TYPING_AFTER_MS : SAVE_AFTER_MS, unsavedSince + SAVE_WITHIN_MS - now));
  }

  save(library: OversaidDriveLibrary): Promise<void> {
    this.asked = library;
    this.unsavedSince = null;
    const revision = ++this.revision;
    this.pending++;
    const write = this.tail.then(async () => {
      if (revision !== this.revision || this.saved === library) return;
      // If the response is lost, Drive may already have applied the write.
      this.saved = null;
      const write = this.base
        ? this.upload(this.token, library, this.fileId, undefined, undefined, this.base, ...this.unconfirmed)
        : this.upload(this.token, library, this.fileId);
      const result = await write.catch(error => {
        this.overdue = true;
        if (error instanceof DriveWriteUnconfirmedError) {
          this.fileId = error.fileId;
          if (library !== this.base && !this.unconfirmed.includes(library)) this.unconfirmed.push(library);
        }
        throw error;
      });
      this.fileId = result.fileId;
      this.unconfirmed = [];
      this.base = library;
      this.saved = library;
      this.overdue = false;
    }).finally(() => { this.pending--; });
    this.tail = write.catch(() => {});
    return write;
  }

  reconnect(token: string) {
    this.token = token;
    this.saved = null;
    this.overdue = true;
  }

  checkpoint(): DriveWriteCheckpoint {
    if (this.pending) throw new Error('Drive is finishing a save. Try sign-in again in a moment.');
    return { fileId: this.fileId, base: this.base, unconfirmed: this.unconfirmed };
  }

  static resume(token: string, checkpoint: DriveWriteCheckpoint) {
    const writer = new DriveWriter(token, checkpoint.fileId, null, undefined, checkpoint.base);
    writer.unconfirmed = checkpoint.unconfirmed;
    return writer;
  }
}
