import type { Excerpt, ReviewTopic, WorkspaceState } from '../domain/types';
import type { OversaidDriveLibrary } from './driveLibrary';
import type { DriveWriteCheckpoint } from './driveWriter';

export interface OutgoingStage {
  version: number;
  text: string;
  stagedExcerpts: readonly Excerpt[];
  unpickedExcerpts: readonly Excerpt[];
  reasonById: Readonly<Record<string, string>>;
  narrowed: boolean;
  topics: readonly ReviewTopic[];
  retry: boolean;
  /** The size limit the posts were chosen for. */
  maxChars?: number;
}

export interface PostEntry {
  addingMode: 'none' | 'single' | 'paste';
  singleText: string;
  singleDate: string;
  pasteText: string;
}

export interface ConcernEntry { newLine: string; newKeepOut: string }

export interface SignInReturn {
  state: WorkspaceState;
  library: OversaidDriveLibrary | null;
  writer: DriveWriteCheckpoint | null;
  owner: string | null;
  attached: boolean;
  /** IDs of posts that have not changed since the writer signed out. */
  signedOutPosts?: string[];
  localAliasName: string;
  panel: 'none' | 'concerns' | 'posts';
  stage: OutgoingStage | null;
  viewMode: 'before' | 'after';
  settingsOpen: boolean;
  morePrivateOpen: boolean;
  postEntry: PostEntry | null;
  concernEntry: ConcernEntry | null;
}

const key = 'oversaid.sign-in-return.v1';

export function saveSignInReturn(data: SignInReturn) {
  try {
    sessionStorage.setItem(key, JSON.stringify(data));
  } catch {
    throw new Error('This tab cannot keep your workspace during sign-in. Your writing is still here. Allow pop-ups for Oversaid to connect without leaving.');
  }
}

export function clearSignInReturn() {
  try { sessionStorage.removeItem(key); } catch { /* Storage may be unavailable. */ }
}

/** Read once at browser startup, before React mounts (including Strict Mode). */
export function takeSignInReturn(): SignInReturn | null {
  try {
    const raw = sessionStorage.getItem(key);
    if (!raw) return null;
    sessionStorage.removeItem(key);
    const data = JSON.parse(raw);
    if (!data?.state || typeof data.state.candidateText !== 'string' || !Array.isArray(data.state.excerpts) ||
        !Array.isArray(data.state.receipts) || (data.writer && !data.owner)) return null;
    return data;
  } catch { return null; }
}
