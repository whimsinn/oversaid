import { DriveWriteUnconfirmedError, saveLibraryToDrive, type OversaidDriveLibrary } from './driveLibrary';

export interface DriveWriteCheckpoint {
  fileId: string | null;
  base: OversaidDriveLibrary | null;
  unconfirmed: OversaidDriveLibrary[];
}

/** One writer per Drive connection. A newly created file ID belongs to this queue. */
export class DriveWriter {
  private tail: Promise<void> = Promise.resolve();
  private pending = 0;
  private revision = 0;
  private base: OversaidDriveLibrary | null;
  private unconfirmed: OversaidDriveLibrary[] = [];

  constructor(
    private token: string,
    private fileId: string | null,
    private saved: OversaidDriveLibrary | null,
    private readonly upload = saveLibraryToDrive,
    base = saved,
  ) { this.base = base; }

  isSaved(library: OversaidDriveLibrary): boolean {
    return this.pending === 0 && this.saved === library;
  }

  save(library: OversaidDriveLibrary): Promise<void> {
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
    }).finally(() => { this.pending--; });
    this.tail = write.catch(() => {});
    return write;
  }

  reconnect(token: string) {
    this.token = token;
    this.saved = null;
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
