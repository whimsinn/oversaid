import { isCloudConfigPresent, readFirebaseEnvConfig } from '../ai/cloudConfig';
import { clipPost } from '../domain/text';
import { LIMITS, type Excerpt } from '../domain/types';
import { isSavedRun, recentAccountRuns, type SavedRun } from './runHistory';
import { mergeAccountChanges, splitFullAliases } from './mergeAccount';

export const DRIVE_LIBRARY_FILENAME = 'oversaid-library.v1.json';
const DRIVE_FILES_API = 'https://www.googleapis.com/drive/v3/files';
const DRIVE_UPLOAD_API = 'https://www.googleapis.com/upload/drive/v3/files';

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
  /** All runs sent up to this time were deleted, including any that another device saved. */
  readonly runsClearedAt?: string;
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

/** The name of an alias that nobody has named yet. */
export const DEFAULT_ALIAS_NAME = 'Default alias';

export function createDefaultLibrary(now = new Date().toISOString()): OversaidDriveLibrary {
  const id = 'alias_default';
  return {
    version: 1,
    activeAliasId: id,
    aliases: [
      {
        id,
        name: DEFAULT_ALIAS_NAME,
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
      text: clipPost(e.text),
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

/**
 * Brings an alias from another library into this one without changing writing that is already here.
 * It gets a new ID, and `nameIfTaken`, when its own ID belongs to an alias with different posts.
 */
export function includeAlias(
  library: OversaidDriveLibrary,
  alias: AliasNotebook,
  nameIfTaken = alias.name,
  now = new Date().toISOString(),
): { library: OversaidDriveLibrary; id: string } {
  const here = library.aliases.find((a) => a.id === alias.id);
  if (!here) {
    return { library: { ...library, updatedAt: now, aliases: [...library.aliases, alias] }, id: alias.id };
  }
  const posts = aliasToExcerpts(alias);
  if (!posts.length || (here.name === alias.name && updateAliasWritings(library, here.id, posts) === library)) {
    return { library, id: here.id };
  }
  if (!here.writings.length) {
    return {
      library: { ...library, updatedAt: now, aliases: library.aliases.map((a) => (a.id === alias.id ? alias : a)) },
      id: alias.id,
    };
  }
  const next = addAliasToLibrary(library, nameIfTaken, now);
  return {
    library: { ...updateAliasWritings(next, next.activeAliasId, posts, now), activeAliasId: library.activeAliasId },
    id: next.activeAliasId,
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
  const aliases = splitFullAliases(obj.aliases.map((item, idx): AliasNotebook => {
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
        text: typeof w.text === 'string' ? clipPost(w.text) : '',
        suppliedDate: typeof w.suppliedDate === 'string'
          ? w.suppliedDate.slice(0, /^\d{4}-\d{2}-\d{2}T/.test(w.suppliedDate) ? 10 : LIMITS.MAX_DATE_CHARS) : '',
        localLabel: typeof w.localLabel === 'string' && w.localLabel.trim() ? w.localLabel.slice(0, 80) : `Earlier post ${wIdx + 1}`,
        excluded: Boolean(w.excluded),
        updatedAt: typeof w.updatedAt === 'string' ? w.updatedAt : now,
      }))
      .filter((w) => w.text.trim().length > 0);
    if (new Set(writings.map(w => w.id)).size !== writings.length) {
      throw new Error('Two earlier posts under the same alias have the same ID.');
    }
    return {
      id,
      name,
      writings,
      updatedAt: typeof a.updatedAt === 'string' ? a.updatedAt : now,
    };
  }));
  const activeAliasId =
    typeof obj.activeAliasId === 'string' && aliases.some((a) => a.id === obj.activeAliasId)
      ? obj.activeAliasId
      : aliases[0]!.id;
  return {
    ...(accountFile && Array.isArray(obj.runs)
      ? { runs: recentAccountRuns(obj.runs.filter(run => isSavedRun(run))) } : {}),
    ...(accountFile && typeof obj.saveRuns === 'boolean' ? { saveRuns: obj.saveRuns } : {}),
    ...(accountFile && typeof obj.runsClearedAt === 'string' && Number.isFinite(Date.parse(obj.runsClearedAt))
      ? { runsClearedAt: obj.runsClearedAt } : {}),
    version: 1,
    activeAliasId,
    aliases,
    updatedAt: typeof obj.updatedAt === 'string' ? obj.updatedAt : now,
  };
}

export function isDriveAuthConfigured(): boolean {
  return isCloudConfigPresent(readFirebaseEnvConfig());
}

let authCode: Promise<typeof import('./driveAuth')> | null = null;

/** Firebase Auth is large and most visits never use it, so it loads when it is needed. */
function loadDriveAuth() {
  return authCode ??= import('./driveAuth').catch((cause) => {
    authCode = null;
    throw new Error('Google sign-in could not load. Check your connection and try again. If it keeps failing, copy your draft and reload the page.', { cause });
  });
}

/** Call when a menu with a sign-in button opens. It loads Oversaid's own file and does not contact Google. */
export function warmDriveAuth() {
  if (isDriveAuthConfigured()) void loadDriveAuth().catch(() => {});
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
  const user = await (await loadDriveAuth()).signedInUser();
  if (!user) return null;
  const account = { uid: user.uid, email: user.email, displayName: user.displayName, photoURL: user.photoURL };
  let accessToken: string | null = null;
  try {
    const grant = JSON.parse(sessionStorage.getItem(TAB_ACCESS) || 'null');
    if (grant?.uid === user.uid && grant.until > Date.now() && typeof grant.token === 'string') accessToken = grant.token;
  } catch { /* A fresh Google grant can restore access. */ }
  return { ...account, accessToken };
}

export async function finishDriveRedirect(): Promise<DriveUserSession | null> {
  return (await loadDriveAuth()).finishRedirect();
}

export async function signInWithGoogleDrive(reconnectUid?: string, beforeRedirect?: () => void): Promise<DriveUserSession> {
  // Once loaded this adds no real delay, so the browser still counts the popup as opened by the click.
  return (await loadDriveAuth()).signIn(reconnectUid, beforeRedirect);
}

export async function signOutGoogleDrive(): Promise<void> {
  let returning = false;
  try {
    returning = localStorage.getItem(RETURNING) === 'yes';
    sessionStorage.removeItem(TAB_ACCESS);
    localStorage.removeItem(RETURNING);
  } catch { /* Firebase sign-out still runs. */ }
  // Without the code or an earlier connection, there is no account to sign out.
  if (!authCode && !returning) return;
  await (await loadDriveAuth()).signOutAccount(returning);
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
    if (RATE_LIMIT.test(JSON.stringify(reason ?? ''))) return new Error('Google Drive is busy. Your writing is still in this tab. Try again in a minute.');
    if (reason === 'accessNotConfigured' || /Drive API has not been used/i.test(body.error?.message ?? '')) {
      return new Error('Enable the Google Drive API in Google Cloud Console for this project to use Drive sync.');
    }
    if (body.error?.message) return new Error(body.error.message);
  } catch {
    // ignore non-JSON body
  }
  return new Error(`${fallback} (HTTP ${res.status})`);
}

// Drive reports some rate limits as 403, the status it also uses for missing permission.
const RATE_LIMIT = /"(user)?rateLimitExceeded"/i;
const RETRYABLE_DRIVE_STATUSES = new Set([429, 500, 502, 503, 504]);

export class DriveWriteUnconfirmedError extends Error {
  constructor(readonly fileId: string, cause: unknown) {
    super('Could not confirm whether Google Drive saved your changes. Try syncing again.', { cause });
  }
}

/** A request that has been silent for this long is given up. */
const SILENT_MS = 60_000;
/** Uploads show no progress, so they also get the time a 4 KB/s link needs. */
const SLOWEST_BYTES_PER_MS = 4;
/** A phone or tab that wakes from sleep may run an overdue timer before it handles a reply that is already there. */
const WAKE_MS = 5_000;

/**
 * One attempt, reply body included. A download may take any time while data keeps arriving.
 * Drive may still apply an upload that was given up. Without an If-Match it could then replace a newer save,
 * so that upload holds up later saves until it gets an answer.
 */
async function driveFetch(fetchImpl: typeof fetch, url: string, init: RequestInit, stalled: AbortController): Promise<Response> {
  const limit = SILENT_MS + (init.body ? Math.ceil(new Blob([init.body as string]).size / SLOWEST_BYTES_PER_MS) : 0);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const waitAgain = () => {
    clearTimeout(timer);
    timer = setTimeout(() => { timer = setTimeout(() => stalled.abort(), WAKE_MS); }, limit - WAKE_MS);
  };
  if (init.method !== 'PATCH' || new Headers(init.headers).has('If-Match')) waitAgain();
  try {
    const res = await fetchImpl(url, { ...init, signal: stalled.signal });
    // Nothing reads the reply to a finished upload, so a stall there must not make the save look failed.
    if ((init.method && res.ok) || !res.body) return res;
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let text = '';
    while (true) {
      waitAgain();
      const { done, value } = await reader.read();
      if (done) return new Response(text + decoder.decode(), res);
      text += decoder.decode(value, { stream: true });
    }
  } finally {
    clearTimeout(timer);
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
    const stalled = new AbortController();
    try {
      const res = await driveFetch(fetchImpl, url, init, stalled);
      const limited = res.status === 403 && RATE_LIMIT.test(await res.clone().text());
      if (res.ok || !(limited || RETRYABLE_DRIVE_STATUSES.has(res.status)) || attempt === maxRetries) {
        return res;
      }
      await new Promise((resolve) => setTimeout(resolve, baseDelayMs * (attempt + 1)));
    } catch (err) {
      lastError = err;
      // Another wait as long as this one would hold up every later save.
      if (attempt === maxRetries || stalled.signal.aborted) {
        throw new Error('Could not reach Google Drive. Your writing is still in this tab. Check your connection.', { cause: err });
      }
      await new Promise((resolve) => setTimeout(resolve, baseDelayMs * (attempt + 1)));
    }
  }
  throw lastError instanceof Error ? lastError : new Error('Google Drive sync failed.');
}

/**
 * The exact file body this tab last read from Drive or wrote to it. A save may merge into it without a download,
 * but only while Drive's checksum matches and an ETag comes with it, so that Drive can refuse the write if that reply was old.
 */
let keptBody: { fileId: string; text: string; sha256: Promise<string | null> } | null = null;
/** False once Drive or this browser proves unable to do that check. Every save then downloads the file. */
let checksumsWork = true;
/** Goes up when the body is forgotten, so that a request still running then cannot bring one back. */
let bodyEpoch = 0;

export function forgetDriveBody() {
  bodyEpoch++;
  keptBody = null;
}

function keepBody(epoch: number, fileId: string, text: string) {
  if (epoch !== bodyEpoch) return;
  if (!globalThis.crypto?.subtle) checksumsWork = false;
  if (!checksumsWork) { keptBody = null; return; }
  // Callers never wait for the hash. A failed one matches nothing.
  const sha256 = crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))
    .then(hash => [...new Uint8Array(hash)].map(byte => byte.toString(16).padStart(2, '0')).join(''), () => null);
  keptBody = { fileId, text, sha256 };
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
  return first ?? null;
}

/**
 * Loads `oversaid-library.v1.json` from the signed-in user's hidden Drive `appDataFolder`.
 */
export async function loadLibraryFromDrive(
  accessToken: string,
  fetchImpl: typeof fetch = fetch,
  retryBaseDelayMs = 300,
): Promise<{ fileId: string | null; library: OversaidDriveLibrary }> {
  const epoch = bodyEpoch;
  const file = await findLibraryFile(accessToken, fetchImpl, retryBaseDelayMs);
  if (!file) {
    return { fileId: null, library: createDefaultLibrary() };
  }
  const fileId = file.id;
  // Always download here. The list has no ETag, and someone shown an old copy could delete an alias that has new posts.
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
  const text = await dlRes.text();
  const library = parseLibraryJson(JSON.parse(text), true);
  keepBody(epoch, fileId, text);
  return { fileId, library };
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
  const epoch = bodyEpoch;
  let payload = JSON.stringify(library);
  if (!fileId && base) fileId = (await findLibraryFile(accessToken, fetchImpl, retryBaseDelayMs))?.id ?? null;
  if (fileId) {
    let reused: string | null = null;
    for (let attempt = 0; attempt < 3; attempt++) {
      let etag: string | null = null;
      if (base) {
        const url = `${DRIVE_FILES_API}/${encodeURIComponent(fileId)}`;
        const read = (query: string, retries = 2) => driveFetchWithRetry(fetchImpl, `${url}?${query}`, {
          headers: { Authorization: `Bearer ${accessToken}` }, cache: 'no-store',
        }, retries, retryBaseDelayMs);
        let text: string | null = null;
        let refused = false;
        const kept = keptBody;
        if (attempt === 0 && checksumsWork && kept?.fileId === fileId) {
          // If the check fails, the full read below does the retrying and decides what to do about it.
          const check = await read('fields=sha256Checksum', 0).catch(() => null);
          refused = check !== null && !check.ok && !RETRYABLE_DRIVE_STATUSES.has(check.status);
          if (check?.ok) {
            const { sha256Checksum } = (await check.json()) as { sha256Checksum?: string };
            etag = check.headers.get('ETag');
            if (!sha256Checksum || !etag) checksumsWork = false;
            else if (await kept.sha256 === sha256Checksum) text = reused = kept.text;
          }
        }
        if (text === null) {
          const remote = await read('alt=media');
          if (remote.status === 404) break;
          if (!remote.ok) throw await driveError(remote, 'Could not check the latest account archive');
          // Drive gives out the body but not its checksum.
          if (refused) checksumsWork = false;
          etag = remote.headers.get('ETag');
          text = await remote.text();
          // Drive refused the write although nothing had changed, so the check's ETag is no use for writing.
          if (text === reused) checksumsWork = false;
        }
        let merged = parseLibraryJson(JSON.parse(text), true);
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
      if (res.ok) {
        keepBody(epoch, fileId, payload);
        return { fileId };
      }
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
      const firstId = (await findLibraryFile(accessToken, fetchImpl, retryBaseDelayMs)
        .catch(cause => { throw new DriveWriteUnconfirmedError(reservedId, cause); }))?.id;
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
