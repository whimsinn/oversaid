import { initializeApp, getApps, type FirebaseApp } from 'firebase/app';
import {
  getAuth,
  getRedirectResult,
  GoogleAuthProvider,
  reauthenticateWithPopup,
  reauthenticateWithRedirect,
  signInWithPopup,
  signInWithRedirect,
  signOut as firebaseSignOut,
  type Auth,
  type UserCredential,
} from 'firebase/auth';
import { isCloudConfigPresent, readFirebaseEnvConfig } from '../ai/firebaseClient';
import { LIMITS, type Excerpt } from '../domain/types';
import { isSavedRun, type SavedRun } from './runHistory';
import { mergeAccountChanges } from './mergeAccount';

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
  readonly runs?: readonly SavedRun[];
  readonly saveRuns?: boolean;
  readonly version: 1;
  readonly activeAliasId: string;
  readonly aliases: readonly AliasNotebook[];
  readonly updatedAt: string;
}

export interface DriveUserSession {
  readonly uid: string;
  readonly email: string | null;
  readonly displayName: string | null;
  readonly photoURL?: string | null;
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

export function parseLibraryJson(raw: unknown, accountFile = false): OversaidDriveLibrary {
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
        localLabel: typeof w.localLabel === 'string' && w.localLabel.trim() ? w.localLabel.slice(0, 80) : `Earlier post ${wIdx + 1}`,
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
  if (accountFile && obj.runs !== undefined && (!Array.isArray(obj.runs) || !obj.runs.every(r => isSavedRun(r)))) {
    throw new Error('The account run history could not be read. Your Drive file has been left intact.');
  }
  return {
    ...(accountFile && Array.isArray(obj.runs) ? { runs: obj.runs as SavedRun[] } : {}),
    ...(accountFile && typeof obj.saveRuns === 'boolean' ? { saveRuns: obj.saveRuns } : {}),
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
  // On the project's Firebase Hosting domains, keep the redirect helper first-party.
  // Local development uses the project's configured, registered Google callback.
  const host = window.location.hostname;
  const authDomain = [`${cfg.projectId}.web.app`, `${cfg.projectId}.firebaseapp.com`].includes(host)
    ? host : cfg.authDomain || `${cfg.projectId}.firebaseapp.com`;
  const app: FirebaseApp =
    existing ??
    initializeApp(
      {
        apiKey: cfg.apiKey,
        authDomain,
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

const TAB_ACCESS = 'oversaid.drive.access';
const RETURNING = 'oversaid.drive.returning';

// A reload may reuse the short-lived grant in this tab after Firebase confirms the account.
// A new browser session requests a fresh Drive grant through Google's account chooser.
export function rememberDriveConnection(session: DriveUserSession) {
  try {
    sessionStorage.setItem(TAB_ACCESS, JSON.stringify({ uid: session.uid, token: session.accessToken, until: Date.now() + 50 * 60_000 }));
    localStorage.setItem(RETURNING, 'yes');
  } catch { /* Browser storage is optional. */ }
}

export async function returningDriveAccount() {
  if (!isDriveAuthConfigured() || localStorage.getItem(RETURNING) !== 'yes') return null;
  const auth = getAccountAuth();
  await auth.authStateReady();
  const user = auth.currentUser;
  if (!user) return null;
  const account = { uid: user.uid, email: user.email, displayName: user.displayName, photoURL: user.photoURL };
  let accessToken: string | null = null;
  try {
    const grant = JSON.parse(sessionStorage.getItem(TAB_ACCESS) || 'null');
    if (grant?.uid === user.uid && grant.until > Date.now() && typeof grant.token === 'string') accessToken = grant.token;
  } catch { /* A fresh Google grant can restore access. */ }
  return { ...account, accessToken };
}

/**
 * Signs in with Google via Firebase Auth and requests ONLY the hidden app-private
 * Google Drive folder scope (`drive.appdata`). Oversaid never sees any other Drive files.
 */
function driveSessionFromResult(result: UserCredential): DriveUserSession {
  const accessToken = GoogleAuthProvider.credentialFromResult(result)?.accessToken;
  if (!accessToken) throw new Error('Approve Google Drive app-folder access and try signing in again.');
  const { uid, email, displayName, photoURL } = result.user;
  return { uid, email, displayName, photoURL, accessToken };
}

export async function finishDriveRedirect(): Promise<DriveUserSession | null> {
  const result = await getRedirectResult(getAccountAuth());
  return result ? driveSessionFromResult(result) : null;
}

export async function signInWithGoogleDrive(reconnectUid?: string, beforeRedirect?: () => void): Promise<DriveUserSession> {
  const auth = getAccountAuth();
  const provider = new GoogleAuthProvider();
  provider.addScope(DRIVE_APPDATA_SCOPE);
  const returning = auth.currentUser;
  const sameAccount = returning && returning.uid === reconnectUid ? returning : null;
  provider.setCustomParameters(sameAccount?.email ? { login_hint: sameAccount.email } : { prompt: 'select_account' });
  try {
    const result = sameAccount ? await reauthenticateWithPopup(sameAccount, provider) : await signInWithPopup(auth, provider);
    return driveSessionFromResult(result);
  } catch (err: unknown) {
    const code = typeof err === 'object' && err && 'code' in err ? String((err as { code: unknown }).code) : '';
    if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
      throw new Error('Sign-in cancelled.');
    }
    if (code === 'auth/popup-blocked' || code === 'auth/operation-not-supported-in-this-environment') {
      if (!beforeRedirect) throw err;
      beforeRedirect();
      return sameAccount ? reauthenticateWithRedirect(sameAccount, provider) : signInWithRedirect(auth, provider);
    }
    if (code === 'auth/user-mismatch') {
      throw new Error('Choose the same Google account to reconnect this workspace.');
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
  try {
    sessionStorage.removeItem(TAB_ACCESS);
    localStorage.removeItem(RETURNING);
  } catch { /* Firebase sign-out still runs. */ }
  if (!cachedAuth) return;
  await firebaseSignOut(cachedAuth);
}

export class DriveAuthExpiredError extends Error {
  constructor(message = 'Your Google Drive session expired. Reconnect to resume syncing changes from this tab.') {
    super(message);
    this.name = 'DriveAuthExpiredError';
  }
}

async function driveError(res: Response, fallback: string): Promise<Error> {
  if (res.status === 401) return new DriveAuthExpiredError();
  try {
    const body = (await res.json()) as { error?: { message?: string; errors?: { reason?: string }[] } };
    const reason = body.error?.errors?.[0]?.reason;
    if (res.status === 403 && (reason === 'insufficientPermissions' || /insufficient authentication scopes/i.test(body.error?.message ?? ''))) {
      return new DriveAuthExpiredError('Reconnect Google Drive and allow access to Oversaid’s app data so your writing can sync.');
    }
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

export class DriveWriteUnconfirmedError extends Error {
  constructor(readonly fileId: string, cause: unknown) {
    super('Could not confirm whether Google Drive saved your changes. Try syncing again.', { cause });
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

async function findLibraryFile(accessToken: string, fetchImpl: typeof fetch, retryBaseDelayMs: number) {
  const query = encodeURIComponent(`name='${DRIVE_LIBRARY_FILENAME}' and trashed=false`);
  const listRes = await driveFetchWithRetry(
    fetchImpl,
    `${DRIVE_FILES_API}?spaces=appDataFolder&q=${query}&orderBy=createdTime&fields=files(id,createdTime)&pageSize=100`,
    {
      cache: 'no-store',
      headers: { Authorization: `Bearer ${accessToken}` },
    },
    2,
    retryBaseDelayMs,
  );
  if (!listRes.ok) throw await driveError(listRes, 'Could not list Oversaid Drive folder');
  const listed = (await listRes.json()) as { files?: { id: string; createdTime: string }[] };
  // Drive allows duplicate names. The earliest creation is the shared destination,
  // with the ID breaking ties when two devices create files in the same millisecond.
  const first = listed.files?.sort((a, b) =>
    a.createdTime.localeCompare(b.createdTime) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))[0];
  return first?.id ?? null;
}

/**
 * Loads `oversaid-library.v1.json` from the signed-in user's hidden Drive `appDataFolder`.
 */
export async function loadLibraryFromDrive(
  accessToken: string,
  fetchImpl: typeof fetch = fetch,
  retryBaseDelayMs = 300,
): Promise<{ fileId: string | null; library: OversaidDriveLibrary }> {
  const fileId = await findLibraryFile(accessToken, fetchImpl, retryBaseDelayMs);
  if (!fileId) {
    return { fileId: null, library: createDefaultLibrary() };
  }

  const dlRes = await driveFetchWithRetry(
    fetchImpl,
    `${DRIVE_FILES_API}/${encodeURIComponent(fileId)}?alt=media`,
    {
      cache: 'no-store',
      headers: { Authorization: `Bearer ${accessToken}` },
    },
    2,
    retryBaseDelayMs,
  );
  if (!dlRes.ok) throw await driveError(dlRes, 'Could not read your Oversaid Drive library');
  const data: unknown = await dlRes.json();
  return { fileId, library: parseLibraryJson(data, true) };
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
  base?: OversaidDriveLibrary,
  ...unconfirmed: OversaidDriveLibrary[]
): Promise<{ fileId: string }> {
  let payload = JSON.stringify(library);
  if (!fileId && base) fileId = await findLibraryFile(accessToken, fetchImpl, retryBaseDelayMs);
  if (fileId) {
    for (let attempt = 0; attempt < 3; attempt++) {
      let etag: string | null = null;
      if (base) {
        const remote = await driveFetchWithRetry(fetchImpl, `${DRIVE_FILES_API}/${encodeURIComponent(fileId)}?alt=media`, {
          headers: { Authorization: `Bearer ${accessToken}` }, cache: 'no-store',
        }, 2, retryBaseDelayMs);
        if (remote.status === 404) break;
        if (!remote.ok) throw await driveError(remote, 'Could not check the latest account archive');
        etag = remote.headers.get('ETag');
        let merged = parseLibraryJson(await remote.json(), true);
        // A write can reach Drive even if the browser never receives its reply.
        // Include edits undone since that write when merging with other devices.
        for (const previous of [base, ...unconfirmed]) {
          merged = mergeAccountChanges(previous, library, merged);
        }
        payload = JSON.stringify(merged);
      }
      const res = await driveFetchWithRetry(
        fetchImpl,
        `${DRIVE_UPLOAD_API}/${encodeURIComponent(fileId)}?uploadType=media&fields=id`,
        {
          method: 'PATCH',
          headers: {
            Authorization: `Bearer ${accessToken}`,
            'Content-Type': 'application/json; charset=UTF-8',
            ...(etag ? { 'If-Match': etag } : {}),
          },
          body: payload,
        },
        2,
        retryBaseDelayMs,
      ).catch(cause => { throw new DriveWriteUnconfirmedError(fileId!, cause); });
      if (res.ok) return { fileId };
      // If the file was removed on another device, fall through and recreate it cleanly.
      if (res.status === 412 && attempt < 2) continue;
      if (res.status !== 404) {
        const error = await driveError(res, 'Could not save to Google Drive');
        if (RETRYABLE_DRIVE_STATUSES.has(res.status)) throw new DriveWriteUnconfirmedError(fileId, error);
        throw error;
      }
      break;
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
  ).catch(cause => { throw new DriveWriteUnconfirmedError(reservedId, cause); });
  if (res.ok || res.status === 409) {
    if (base) {
      const firstId = await findLibraryFile(accessToken, fetchImpl, retryBaseDelayMs)
        .catch(cause => { throw new DriveWriteUnconfirmedError(reservedId, cause); });
      if (firstId && firstId !== reservedId) {
        return saveLibraryToDrive(accessToken, library, firstId, fetchImpl, retryBaseDelayMs, base, ...unconfirmed);
      }
    }
    return { fileId: reservedId };
  }
  const error = await driveError(res, 'Could not create your Oversaid Drive library');
  if (RETRYABLE_DRIVE_STATUSES.has(res.status)) throw new DriveWriteUnconfirmedError(reservedId, error);
  throw error;
}
