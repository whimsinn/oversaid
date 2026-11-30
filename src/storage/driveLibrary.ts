import { initializeApp, getApps, type FirebaseApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  signInWithPopup,
  signOut as firebaseSignOut,
  type Auth,
} from 'firebase/auth';
import { isCloudConfigPresent, readFirebaseEnvConfig } from '../ai/firebaseClient';
import { LIMITS, type Excerpt } from '../domain/types';

export const DRIVE_APPDATA_SCOPE = 'https://www.googleapis.com/auth/drive.appdata';
export const DRIVE_LIBRARY_FILENAME = 'oversaid-library.v1.json';
const DRIVE_FILES_API = 'https://www.googleapis.com/drive/v3/files';
const DRIVE_UPLOAD_API = 'https://www.googleapis.com/upload/drive/v3/files';
const ACCOUNT_APP_NAME = 'alias-account-drive';

export interface SavedWriting {
  readonly id: string;
  readonly text: string;
  readonly suppliedDate: string;
  readonly localLabel: string;
  /** Earlier writings are included in cloud reviews by default unless explicitly excluded. */
  readonly excluded?: boolean;
  readonly updatedAt: string;
}

export interface AliasNotebook {
  readonly id: string;
  readonly name: string;
  readonly writings: readonly SavedWriting[];
  readonly updatedAt: string;
}

export interface OversaidDriveLibrary {
  readonly version: 1;
  readonly activeAliasId: string;
  readonly aliases: readonly AliasNotebook[];
  readonly updatedAt: string;
}

export interface DriveUserSession {
  readonly uid: string;
  readonly email: string | null;
  readonly displayName: string | null;
  readonly accessToken: string;
}

export function createDefaultLibrary(now = new Date().toISOString()): OversaidDriveLibrary {
  const id = 'alias_default';
  return {
    version: 1,
    activeAliasId: id,
    aliases: [
      {
        id,
        name: 'Default alias',
        writings: [],
        updatedAt: now,
      },
    ],
    updatedAt: now,
  };
}

export function getActiveAlias(library: OversaidDriveLibrary): AliasNotebook {
  return library.aliases.find((a) => a.id === library.activeAliasId) ?? library.aliases[0]!;
}

/**
 * Computes a timestamp-free content signature for an alias library so Drive autosync
 * triggers ONLY when alias names, ordering, or earlier posts actually change (never on updatedAt ticks).
 */
export function computeLibraryContentSignature(aliases: readonly AliasNotebook[]): string {
  return JSON.stringify(
    aliases.map((a) => ({
      id: a.id,
      name: a.name,
      writings: a.writings.map((w) => ({
        id: w.id,
        text: w.text,
        suppliedDate: w.suppliedDate,
        localLabel: w.localLabel,
        excluded: Boolean(w.excluded),
      })),
    })),
  );
}

/**
 * Maps an alias's saved earlier writings into workspace Excerpts.
 * By design, all saved writings are included (`selected: true`) by default unless explicitly excluded.
 */
export function aliasToExcerpts(alias: AliasNotebook): Excerpt[] {
  return alias.writings.slice(0, LIMITS.MAX_LIBRARY_EXCERPTS).map((w, idx) => ({
    id: w.id,
    sourceId: `E${idx + 1}`,
    localLabel: w.localLabel || `Earlier post ${idx + 1}`,
    text: w.text,
    suppliedDate: w.suppliedDate,
    selected: !w.excluded,
  }));
}

/**
 * Converts current workspace excerpts back into saved writings for the active alias.
 * Never persists private notes, keep-outs, pins, or unpublished drafts.
 */
export function excerptsToSavedWritings(
  excerpts: readonly Excerpt[],
  now = new Date().toISOString(),
): SavedWriting[] {
  return excerpts
    .filter((e) => e.text.trim().length > 0)
    .slice(0, LIMITS.MAX_LIBRARY_EXCERPTS)
    .map((e) => ({
      id: e.id,
      text: e.text.slice(0, LIMITS.MAX_EXCERPT_CHARS),
      suppliedDate: e.suppliedDate,
      localLabel: e.localLabel,
      excluded: !e.selected,
      updatedAt: now,
    }));
}

export function updateAliasWritings(
  library: OversaidDriveLibrary,
  aliasId: string,
  excerpts: readonly Excerpt[],
  now = new Date().toISOString(),
): OversaidDriveLibrary {
  const writings = excerptsToSavedWritings(excerpts, now);
  const alias = library.aliases.find((a) => a.id === aliasId);
  if (!alias) return library;
  const unchanged = alias.writings.length === writings.length && writings.every((w, index) => {
    const previous = alias.writings[index]!;
    return previous.id === w.id && previous.text === w.text &&
      previous.suppliedDate === w.suppliedDate && previous.localLabel === w.localLabel &&
      Boolean(previous.excluded) === w.excluded;
  });
  if (unchanged) return library;
  return {
    ...library,
    updatedAt: now,
    aliases: library.aliases.map((a) =>
      a.id === aliasId ? { ...a, writings, updatedAt: now } : a,
    ),
  };
}

export function addAliasToLibrary(
  library: OversaidDriveLibrary,
  name: string,
  now = new Date().toISOString(),
): OversaidDriveLibrary {
  const cleaned = name.trim().slice(0, 48);
  if (!cleaned) return library;
  const id = `alias_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  const notebook: AliasNotebook = {
    id,
    name: cleaned,
    writings: [],
    updatedAt: now,
  };
  return {
    ...library,
    activeAliasId: id,
    updatedAt: now,
    aliases: [...library.aliases, notebook],
  };
}

export function removeAliasFromLibrary(
  library: OversaidDriveLibrary,
  aliasId: string,
  now = new Date().toISOString(),
): OversaidDriveLibrary {
  if (library.aliases.length <= 1) return library;
  const remaining = library.aliases.filter((a) => a.id !== aliasId);
  if (remaining.length === library.aliases.length) return library;
  return {
    ...library,
    activeAliasId: library.activeAliasId === aliasId ? remaining[0]!.id : library.activeAliasId,
    updatedAt: now,
    aliases: remaining,
  };
}

export function parseLibraryJson(raw: unknown): OversaidDriveLibrary {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error('Library file is not a valid JSON object.');
  }
  const obj = raw as Record<string, unknown>;
  if (obj.version !== 1 || !Array.isArray(obj.aliases) || obj.aliases.length === 0) {
    throw new Error('Unsupported or empty Oversaid library format.');
  }
  const now = new Date().toISOString();
  const aliasIds = new Set<string>();
  const aliases: AliasNotebook[] = obj.aliases.map((item, idx) => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      throw new Error('Invalid alias entry in library.');
    }
    const a = item as Record<string, unknown>;
    const id = typeof a.id === 'string' && a.id.trim() ? a.id.trim() : `alias_${idx + 1}`;
    if (aliasIds.has(id)) throw new Error('Two aliases in this library have the same ID.');
    aliasIds.add(id);
    if (a.writings !== undefined && !Array.isArray(a.writings)) {
      throw new Error('Earlier posts must be a list for each alias.');
    }
    const name = typeof a.name === 'string' && a.name.trim() ? a.name.trim().slice(0, 48) : `Alias ${idx + 1}`;
    const rawWritings = Array.isArray(a.writings) ? a.writings : [];
    const writings: SavedWriting[] = rawWritings
      .filter((w): w is Record<string, unknown> => Boolean(w && typeof w === 'object' && !Array.isArray(w)))
      .map((w, wIdx) => ({
        id: typeof w.id === 'string' && w.id.trim() ? w.id.trim() : `w_${idx}_${wIdx}`,
        text: typeof w.text === 'string' ? w.text.slice(0, LIMITS.MAX_EXCERPT_CHARS) : '',
        suppliedDate: typeof w.suppliedDate === 'string' ? w.suppliedDate.slice(0, 10) : '',
        localLabel: typeof w.localLabel === 'string' ? w.localLabel.slice(0, 80) : `Earlier post ${wIdx + 1}`,
        excluded: Boolean(w.excluded),
        updatedAt: typeof w.updatedAt === 'string' ? w.updatedAt : now,
      }))
      .filter((w) => w.text.trim().length > 0)
      .slice(0, LIMITS.MAX_LIBRARY_EXCERPTS);
    if (new Set(writings.map(w => w.id)).size !== writings.length) {
      throw new Error('Two earlier posts under the same alias have the same ID.');
    }
    return {
      id,
      name,
      writings,
      updatedAt: typeof a.updatedAt === 'string' ? a.updatedAt : now,
    };
  });
  const activeAliasId =
    typeof obj.activeAliasId === 'string' && aliases.some((a) => a.id === obj.activeAliasId)
      ? obj.activeAliasId
      : aliases[0]!.id;
  return {
    version: 1,
    activeAliasId,
    aliases,
    updatedAt: typeof obj.updatedAt === 'string' ? obj.updatedAt : now,
  };
}

let cachedAuth: Auth | null = null;

function getAccountAuth(): Auth {
  if (cachedAuth) return cachedAuth;
  const cfg = readFirebaseEnvConfig();
  if (!isCloudConfigPresent(cfg)) {
    throw new Error('Google Sign-In requires Firebase web app settings in .env.local.');
  }
  const existing = getApps().find((a) => a.name === ACCOUNT_APP_NAME);
  const app: FirebaseApp =
    existing ??
    initializeApp(
      {
        apiKey: cfg.apiKey,
        authDomain: cfg.authDomain || `${cfg.projectId}.firebaseapp.com`,
        projectId: cfg.projectId,
        storageBucket: cfg.storageBucket || undefined,
        messagingSenderId: cfg.messagingSenderId || undefined,
        appId: cfg.appId,
      },
      ACCOUNT_APP_NAME,
    );
  cachedAuth = getAuth(app);
  return cachedAuth;
}

export function isDriveAuthConfigured(): boolean {
  return isCloudConfigPresent(readFirebaseEnvConfig());
}

/**
 * Signs in with Google via Firebase Auth and requests ONLY the hidden app-private
 * Google Drive folder scope (`drive.appdata`). Oversaid never sees any other Drive files.
 */
export async function signInWithGoogleDrive(): Promise<DriveUserSession> {
  const auth = getAccountAuth();
  const provider = new GoogleAuthProvider();
  provider.addScope(DRIVE_APPDATA_SCOPE);
  provider.setCustomParameters({ prompt: 'select_account' });
  try {
    const result = await signInWithPopup(auth, provider);
    const credential = GoogleAuthProvider.credentialFromResult(result);
    const accessToken = credential?.accessToken;
    if (!accessToken) {
      throw new Error('Google Sign-In did not grant Drive app-folder access. Please approve the Drive permission and try again.');
    }
    return {
      uid: result.user.uid,
      email: result.user.email,
      displayName: result.user.displayName,
      accessToken,
    };
  } catch (err: unknown) {
    const code = typeof err === 'object' && err && 'code' in err ? String((err as { code: unknown }).code) : '';
    if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
      throw new Error('Sign-in cancelled.');
    }
    if (code === 'auth/operation-not-allowed') {
      throw new Error('Enable the Google sign-in provider in Firebase Authentication to use Drive sync.');
    }
    if (code === 'auth/unauthorized-domain') {
      throw new Error('Add this domain under Firebase Authentication → Settings → Authorized domains.');
    }
    throw err instanceof Error ? err : new Error(String(err));
  }
}

export async function signOutGoogleDrive(): Promise<void> {
  if (!cachedAuth) return;
  await firebaseSignOut(cachedAuth);
}

export class DriveAuthExpiredError extends Error {
  constructor() {
    super('Your Google Drive session expired. Sign in again to keep syncing.');
    this.name = 'DriveAuthExpiredError';
  }
}

async function driveError(res: Response, fallback: string): Promise<Error> {
  if (res.status === 401) return new DriveAuthExpiredError();
  try {
    const body = (await res.json()) as { error?: { message?: string; errors?: { reason?: string }[] } };
    const reason = body.error?.errors?.[0]?.reason;
    if (reason === 'accessNotConfigured' || /Drive API has not been used/i.test(body.error?.message ?? '')) {
      return new Error('Enable the Google Drive API in Google Cloud Console for this project to use Drive sync.');
    }
    if (body.error?.message) return new Error(body.error.message);
  } catch {
    // ignore non-JSON body
  }
  return new Error(`${fallback} (HTTP ${res.status})`);
}

const RETRYABLE_DRIVE_STATUSES = new Set([429, 500, 502, 503, 504]);

export class DriveCreateUnconfirmedError extends Error {
  constructor(readonly fileId: string, cause: unknown) {
    super('Could not confirm whether Google Drive saved the new library. Try syncing again.', { cause });
  }
}

async function driveFetchWithRetry(
  fetchImpl: typeof fetch,
  url: string,
  init: RequestInit,
  maxRetries = 2,
  baseDelayMs = 300,
): Promise<Response> {
  let lastError: unknown = null;
  for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
    try {
      const res = await fetchImpl(url, init);
      if (res.ok || !RETRYABLE_DRIVE_STATUSES.has(res.status) || attempt === maxRetries) {
        return res;
      }
      await new Promise((resolve) => setTimeout(resolve, baseDelayMs * (attempt + 1)));
    } catch (err) {
      lastError = err;
      if (attempt === maxRetries) throw err;
      await new Promise((resolve) => setTimeout(resolve, baseDelayMs * (attempt + 1)));
    }
  }
  throw lastError instanceof Error ? lastError : new Error('Google Drive sync failed.');
}

/**
 * Loads `oversaid-library.v1.json` from the signed-in user's hidden Drive `appDataFolder`.
 */
export async function loadLibraryFromDrive(
  accessToken: string,
  fetchImpl: typeof fetch = fetch,
  retryBaseDelayMs = 300,
): Promise<{ fileId: string | null; library: OversaidDriveLibrary }> {
  const query = encodeURIComponent(`name='${DRIVE_LIBRARY_FILENAME}' and trashed=false`);
  const listRes = await driveFetchWithRetry(
    fetchImpl,
    `${DRIVE_FILES_API}?spaces=appDataFolder&q=${query}&fields=files(id,name,modifiedTime)&pageSize=1`,
    {
      headers: { Authorization: `Bearer ${accessToken}` },
    },
    2,
    retryBaseDelayMs,
  );
  if (!listRes.ok) throw await driveError(listRes, 'Could not list Oversaid Drive folder');
  const listed = (await listRes.json()) as { files?: { id: string }[] };
  const fileId = listed.files?.[0]?.id ?? null;
  if (!fileId) {
    return { fileId: null, library: createDefaultLibrary() };
  }

  const dlRes = await driveFetchWithRetry(
    fetchImpl,
    `${DRIVE_FILES_API}/${encodeURIComponent(fileId)}?alt=media`,
    {
      headers: { Authorization: `Bearer ${accessToken}` },
    },
    2,
    retryBaseDelayMs,
  );
  if (!dlRes.ok) throw await driveError(dlRes, 'Could not read your Oversaid Drive library');
  const data: unknown = await dlRes.json();
  return { fileId, library: parseLibraryJson(data) };
}

/**
 * Saves `oversaid-library.v1.json` to the signed-in user's hidden Drive `appDataFolder`.
 * Retries transient 5xx/429 Drive errors and seamlessly recreates the appDataFolder file if
 * an existing fileId returns 404 (e.g. cleared on another device).
 */
export async function saveLibraryToDrive(
  accessToken: string,
  library: OversaidDriveLibrary,
  fileId: string | null,
  fetchImpl: typeof fetch = fetch,
  retryBaseDelayMs = 300,
): Promise<{ fileId: string }> {
  const payload = JSON.stringify(library);
  if (fileId) {
    const res = await driveFetchWithRetry(
      fetchImpl,
      `${DRIVE_UPLOAD_API}/${encodeURIComponent(fileId)}?uploadType=media&fields=id`,
      {
        method: 'PATCH',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json; charset=UTF-8',
        },
        body: payload,
      },
      2,
      retryBaseDelayMs,
    );
    if (res.ok) {
      const saved = (await res.json()) as { id?: string };
      return { fileId: saved.id || fileId };
    }
    // If the file was removed on another device, fall through and recreate it cleanly.
    if (res.status !== 404) {
      throw await driveError(res, 'Could not save to Google Drive');
    }
  }

  const ids = await driveFetchWithRetry(fetchImpl, `${DRIVE_FILES_API}/generateIds?count=1&space=appDataFolder`, {
    headers: { Authorization: `Bearer ${accessToken}` },
  }, 2, retryBaseDelayMs);
  if (!ids.ok) throw await driveError(ids, 'Could not reserve a Drive library file');
  const reservedId: unknown = (await ids.json()).ids?.[0];
  if (typeof reservedId !== 'string' || !reservedId) throw new Error('Google Drive did not reserve a file ID.');

  const boundary = `oversaid_${Date.now().toString(36)}`;
  const metadata = JSON.stringify({
    id: reservedId,
    name: DRIVE_LIBRARY_FILENAME,
    parents: ['appDataFolder'],
    mimeType: 'application/json',
  });
  const body =
    `--${boundary}\r\n` +
    `Content-Type: application/json; charset=UTF-8\r\n\r\n` +
    `${metadata}\r\n` +
    `--${boundary}\r\n` +
    `Content-Type: application/json; charset=UTF-8\r\n\r\n` +
    `${payload}\r\n` +
    `--${boundary}--`;

  const res = await driveFetchWithRetry(
    fetchImpl,
    `${DRIVE_UPLOAD_API}?uploadType=multipart&fields=id`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': `multipart/related; boundary=${boundary}`,
      },
      body,
    },
    2,
    retryBaseDelayMs,
  ).catch(cause => { throw new DriveCreateUnconfirmedError(reservedId, cause); });
  if (res.ok || res.status === 409) return { fileId: reservedId };
  const error = await driveError(res, 'Could not create your Oversaid Drive library');
  if (RETRYABLE_DRIVE_STATUSES.has(res.status)) throw new DriveCreateUnconfirmedError(reservedId, error);
  throw error;
}
