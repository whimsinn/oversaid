import { DriveCreateUnconfirmedError, saveLibraryToDrive, type OversaidDriveLibrary } from './driveLibrary';

/** One writer per Drive connection. A newly created file ID belongs to this queue. */
export class DriveWriter {
  private tail: Promise<void> = Promise.resolve();
  private pending = 0;
  private revision = 0;

  constructor(
    private readonly token: string,
    private fileId: string | null,
    private saved: OversaidDriveLibrary | null,
    private readonly upload = saveLibraryToDrive,
  ) {}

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
      const result = await this.upload(this.token, library, this.fileId).catch(error => {
        if (error instanceof DriveCreateUnconfirmedError) this.fileId = error.fileId;
        throw error;
      });
      this.fileId = result.fileId;
      this.saved = library;
    }).finally(() => { this.pending--; });
    this.tail = write.catch(() => {});
    return write;
  }

  get currentFileId(): string | null {
    return this.fileId;
  }
}
