import { createHash } from 'node:crypto';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../App';
import * as drive from '../storage/driveLibrary';
import { takeSignInReturn } from '../storage/signInReturn';
import { mockReadyRuntimes } from '../test/appRuntime';
import { FakeDrive } from '../test/fakeDrive';

// The real load, save and merge code runs against an in-memory Drive. Only Google sign-in is replaced.
vi.mock('../storage/driveLibrary', async (importOriginal) => ({
  ...await importOriginal<typeof import('../storage/driveLibrary')>(),
  isDriveAuthConfigured: () => true,
  returningDriveAccount: vi.fn().mockResolvedValue(null),
  finishDriveRedirect: vi.fn(),
  rememberDriveConnection: vi.fn(),
  signOutGoogleDrive: vi.fn().mockResolvedValue(undefined),
  signInWithGoogleDrive: vi.fn(),
  warmDriveAuth: vi.fn(),
}));
vi.mock('../ai/hybridService', async (importOriginal) => ({
  ...await importOriginal<typeof import('../ai/hybridService')>(),
  checkLocalRuntimeStatus: vi.fn(),
}));
vi.mock('../ai/cloudConfig', async (importOriginal) => ({
  ...await importOriginal<typeof import('../ai/cloudConfig')>(),
  getCloudRuntimeStatus: vi.fn(),
}));

let fake: FakeDrive;
let file: string;
const updatedAt = '2026-01-01T00:00:00Z';
const writing = (id: string, text: string) => ({ id, text, suppliedDate: '', localLabel: 'Post', excluded: false, updatedAt });
const alias = (id: string, name: string, ...writings: ReturnType<typeof writing>[]) => ({ id, name, writings, updatedAt });
const lib = (activeAliasId: string, ...aliases: ReturnType<typeof alias>[]) => ({ version: 1 as const, activeAliasId, aliases, updatedAt });
const work = (...writings: ReturnType<typeof writing>[]) => alias('a1', 'Work', ...writings);
const owl = alias('a2', 'Night owl', writing('n1', 'Owl'));
const session = (uid: string) => ({ uid, email: uid + '@example.test', displayName: 'Writer', accessToken: uid + '-token' });
const savedRun = (id: string, sentAt: string) => ({
  id, alias: 'Work', sentAt, version: 1, post: 'Run ' + id, earlierPostCount: 0, status: 'received' as const, ratings: [],
});

const button = (name: string | RegExp) => screen.getByRole('button', { name });
const item = (name: string | RegExp) => screen.getByRole('menuitem', { name });
const settle = (ms = 1500) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const pill = () => document.querySelector<HTMLButtonElement>('.ws-alias')!;
const openMenu = () => { if (pill().getAttribute('aria-expanded') !== 'true') fireEvent.click(pill()); };
const choose = async (name: string | RegExp) => {
  openMenu();
  await act(async () => { fireEvent.click(item(name)); });
  await settle();
};
const connect = () => choose(/Sync with Google Drive/);
const signOut = () => choose('Sign out of Drive');
const status = () => { openMenu(); return document.querySelector('.ws-pop-head span')?.textContent; };
const notice = () => document.querySelector('[role=status] .ws-notice-strip')?.textContent;
const openArchive = () => fireEvent.click([...document.querySelectorAll<HTMLButtonElement>('.ws-tok')].at(-1)!);
function addPost(text: string) {
  openArchive();
  fireEvent.click(screen.queryByRole('button', { name: 'Add one post' }) ?? button('+ Add'));
  fireEvent.change(screen.getByLabelText('Text of new earlier post'), { target: { value: text } });
  fireEvent.click(button('Add post'));
  fireEvent.click(button(/^Done/));
}
function openAccountMenu() {
  const toggle = button('Run history');
  if (toggle.getAttribute('aria-expanded') !== 'true') fireEvent.click(toggle);
  fireEvent.click(button(/^Account menu/));
}
const open = async () => { const view = render(<App />); await settle(10); return view; };
const warnsOnClose = () => {
  const event = new Event('beforeunload', { cancelable: true });
  window.dispatchEvent(event);
  return event.defaultPrevented;
};
/** Holds matching requests until the returned function runs. */
function hold(match: (method: string, url: string) => boolean) {
  let release!: () => void;
  fake.gates.push({ match, wait: new Promise<void>(resolve => { release = resolve; }) });
  return async () => { fake.gates.length = 0; await act(async () => { release(); }); };
}
const download = (_method: string, url: string) => url.includes('alt=media');
function seed(library: object) { file = fake.seed('w', library); }
function otherDevice(change: (library: any) => object) {
  const stored = fake.accounts.get('w')!.get(file)!;
  stored.content = JSON.stringify(change(JSON.parse(stored.content)));
  stored.rev++;
}

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  sessionStorage.clear();
  fake = new FakeDrive();
  fake.grant('w-token', 'w');
  fake.grant('other-token', 'other');
  vi.stubGlobal('fetch', fake.fetch);
  // The browser's hash finishes on another thread, which the fake timers would not wait for.
  vi.spyOn(crypto.subtle, 'digest').mockImplementation(async (_name, data) =>
    new Uint8Array(createHash('sha256').update(data as Uint8Array).digest()).buffer);
  drive.forgetDriveBody();
  vi.mocked(drive.signInWithGoogleDrive).mockReset().mockResolvedValue(session('w'));
  mockReadyRuntimes();
  window.history.replaceState(null, '', '/#/workspace');
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

describe('Sync now', () => {
  it('keeps the alias this tab has open when another device opened a different one', async () => {
    seed(lib('a2', owl, work(writing('p1', 'First'))));
    await open();
    await connect();
    otherDevice(library => ({ ...library, activeAliasId: 'a1' }));
    await choose('Sync now');
    expect(pill()).toHaveTextContent('Night owl');
    addPost('Posted at night');
    await settle();
    expect(fake.summary('w')).toEqual({ 'Night owl': ['Owl', 'Posted at night'], Work: ['First'] });
  });

  it('says where the rest went when another device filled the open alias', async () => {
    seed(lib('a1', work(writing('p1', 'First'))));
    await open();
    await connect();
    otherDevice(library => ({ ...library, aliases: [work(...Array.from({ length: 5001 }, (_, i) => writing('p' + (i + 1), 'Post ' + i)))] }));
    await choose('Sync now');
    expect(notice()).toContain('An alias holds up to 5,000 posts. The rest are now in “Work (2)”.');
    expect(button('Earlier posts (5,000)')).toBeInTheDocument();
    await choose(/^Work \(2\)/);
    expect(button('Earlier posts (1)')).toBeInTheDocument();
  });

  it('says where the rest are when it connects to an alias past its limit', async () => {
    seed(lib('a1', work(...Array.from({ length: 5001 }, (_, i) => writing('p' + i, 'Post ' + i)))));
    await open();
    await connect();
    expect(notice()).toContain('Connected to Google Drive. An alias holds up to 5,000 posts. The rest are now in “Work (2)”.');
  });

  it('says where the rest are after a reload when an autosave moved them', async () => {
    seed(lib('a1', work(writing('p1', 'First'))));
    const page = await open();
    await connect();
    expect(notice()).toBe('Connected to Google Drive.');
    otherDevice(library => ({ ...library, aliases: [work(...Array.from({ length: 5000 }, (_, i) => writing('p' + (i + 1), i ? 'Post ' + i : 'First')))] }));
    addPost('Typed here');
    await settle(20_000);
    expect(fake.summary('w')!['Work (2)']).toEqual(['Typed here']);
    page.unmount();
    vi.mocked(drive.returningDriveAccount).mockResolvedValueOnce({ ...session('w'), photoURL: null });
    await open();
    await settle();
    expect(notice()).toContain('The rest are now in “Work (2)”.');
  });

  it('keeps another device’s posts when a blank draft starts while it loads', async () => {
    seed(lib('a1', work(writing('p1', 'First'))));
    window.history.replaceState(null, '', '/');
    await open();
    fireEvent.click(button('Open the fictional example'));
    await connect();
    otherDevice(() => lib('a1', work(writing('p1', 'First'), writing('p2', 'Added on my phone'))));
    const release = hold(download);
    await choose('Sync now');
    fireEvent.click(button('Oversaid: back to the beginning'));
    fireEvent.click(button('Start with a blank workspace'));
    await release();
    await settle(3000);
    expect(fake.summary('w')).toEqual({ Work: ['First', 'Added on my phone'] });
    expect(button('Earlier posts (2)')).toBeInTheDocument();
  });
});

it('downloads the library for each sync and connection, but not for a save when nothing else changed it', async () => {
  seed(lib('a1', work(writing('p1', 'First'))));
  const downloads = () => fake.log.splice(0).filter(entry => download(entry.method, entry.url)).length;
  await open();
  await connect();
  expect(downloads()).toBe(1);
  addPost('Second');
  await settle();
  expect(fake.summary('w')).toEqual({ Work: ['First', 'Second'] });
  expect(downloads()).toBe(0);
  await choose('Sync now');
  expect(downloads()).toBe(1);
  otherDevice(library => ({ ...library, aliases: [work(...library.aliases[0].writings, writing('p9', 'From my phone'))] }));
  await choose('Sync now');
  expect(button('Earlier posts (3)')).toBeInTheDocument();
  expect(downloads()).toBe(1);
  // The save that runs during sign-out keeps its body too, so forgetting has to wait for it.
  addPost('Last one');
  await signOut();
  expect(fake.summary('w')).toEqual({ Work: ['First', 'Second', 'From my phone', 'Last one'] });
  expect(downloads()).toBe(0);
  await connect();
  expect(downloads()).toBe(1);
});

it.each([
  ['Sync now, then signing out', true], ['a connection cancelled by Clear workspace', false],
])('does not keep a library that arrives late from %s', async (_name, connected) => {
  seed(lib('a1', work(writing('p1', 'First'))));
  await open();
  if (connected) await connect();
  otherDevice(library => ({ ...library, aliases: [work(...library.aliases[0].writings, writing('p9', 'From my phone'))] }));
  const release = hold(download);
  if (connected) {
    await choose('Sync now');
    await signOut();
    expect(notice()).toContain('Drive disconnected');
  } else {
    await connect();
    await choose('Clear workspace');
  }
  await release();
  await settle();
  fake.log.length = 0;
  await connect();
  expect(button('Earlier posts (2)')).toBeInTheDocument();
  expect(fake.log.filter(entry => download(entry.method, entry.url))).toHaveLength(1);
});

it.each([{ etags: true }, { etags: false }])('keeps another window’s post when Drive reports an old checksum, with ETags $etags', async ({ etags }) => {
  fake.etags = etags;
  seed(lib('a1', work(writing('p1', 'First'))));
  await open();
  await connect();
  fake.stale = { ...fake.accounts.get('w')!.get(file)! };
  otherDevice(library => ({ ...library, aliases: [work(...library.aliases[0].writings, writing('p9', 'From window A'))] }));
  await choose('Sync now');
  expect(button('Earlier posts (2)')).toBeInTheDocument();
  addPost('From window B');
  await settle();
  expect(fake.summary('w')).toEqual({ Work: ['First', 'From window A', 'From window B'] });
});

describe('Signing out and back in', () => {
  it('adds to the alias these posts came from, without undoing another device’s edits', async () => {
    seed(lib('a1', work(writing('p1', 'First'), writing('p2', 'Second')), owl));
    await open();
    await connect();
    await signOut();
    otherDevice(() => lib('a2', work(writing('p1', 'First, edited on my phone'), writing('p2', 'Second'), writing('p3', 'Third')), owl));
    addPost('Fourth');
    await connect();
    expect(pill()).toHaveTextContent('Work');
    expect(fake.summary('w')).toEqual({ Work: ['First, edited on my phone', 'Second', 'Third', 'Fourth'], 'Night owl': ['Owl'] });
  });

  it('files the posts under a new name when the writer chose one after signing out', async () => {
    seed(lib('a1', work(writing('p1', 'First'))));
    await open();
    await connect();
    await signOut();
    openMenu();
    fireEvent.click(button(/Name this alias/));
    fireEvent.change(screen.getByPlaceholderText('Alias name (local only)'), { target: { value: 'midnight baker' } });
    fireEvent.click(button('Save'));
    addPost('Rye today.');
    await connect();
    expect(fake.summary('w')).toEqual({ Work: ['First'], 'midnight baker': ['First', 'Rye today.'] });
  });

  it('finishes a save that failed during sign-out, with deletions and runs', async () => {
    seed({ ...lib('a1', work(writing('p1', 'First')), alias('a3', 'Old name', writing('o1', 'Old post'))), runs: [savedRun('r1', updatedAt)] });
    await open();
    await connect();
    fake.offline = true;
    addPost('Second');
    openMenu();
    fireEvent.click(button('Delete alias Old name'));
    fireEvent.click(button('Delete alias'));
    await signOut();
    await settle(4000);
    expect(notice()).toMatch(/not saved to Drive and are only in this tab/);
    expect(warnsOnClose()).toBe(true);
    fake.offline = false;
    otherDevice(library => ({ ...library, aliases: [work(writing('p1', 'First'), writing('p9', 'From my phone')), library.aliases[1]] }));
    await connect();
    await settle(4000);
    expect(fake.summary('w')).toEqual({ Work: ['First', 'From my phone', 'Second'] });
    expect(fake.read('w').runs).toHaveLength(1);
    expect(warnsOnClose()).toBe(false);
  });

  it('keeps unsaved posts out of a different account', async () => {
    seed(lib('a1', work(writing('p1', 'First'))));
    await open();
    await connect();
    fake.offline = true;
    addPost('Second');
    await signOut();
    await settle(4000);
    fake.offline = false;
    vi.mocked(drive.signInWithGoogleDrive).mockResolvedValue(session('other'));
    await connect();
    expect(status()).toMatch(/clear the workspace before connecting a different Google account/);
    expect(fake.summary('other')).toBeNull();
  });

  it('never files another alias’s posts under a name the writer typed before signing in', async () => {
    seed(lib('a1', work(writing('p1', 'First'))));
    await open();
    openMenu();
    fireEvent.click(button(/Name this alias/));
    fireEvent.change(screen.getByPlaceholderText('Alias name (local only)'), { target: { value: 'midnight baker' } });
    fireEvent.click(button('Save'));
    addPost('Rye today.');
    await connect();
    await choose(/^Work/);
    await signOut();
    addPost('Second');
    await connect();
    expect(fake.summary('w')).toEqual({ Work: ['First', 'Second'], 'midnight baker': ['Rye today.'] });
    expect(pill()).toHaveTextContent('Work');
  });

  it('adds to the alias that is open in the account when two hold the same posts', async () => {
    seed(lib('a2', work(writing('p1', 'First')), alias('a2', 'Copy', writing('p1', 'First'))));
    await open();
    await connect();
    await signOut();
    addPost('Second');
    await connect();
    expect(fake.summary('w')).toEqual({ Work: ['First'], Copy: ['First', 'Second'] });
  });

  it('keeps another device’s edits when signing back in leaves the page for Google', async () => {
    seed(lib('a1', work(writing('p1', 'First'), writing('p2', 'Second'))));
    const first = await open();
    await connect();
    await signOut();
    addPost('Third');
    otherDevice(() => lib('a1', work(writing('p1', 'First, edited on my phone'), writing('p2', 'Second'))));
    vi.mocked(drive.signInWithGoogleDrive).mockImplementationOnce(async (_uid, leave) => { leave!(); return new Promise(() => {}); });
    await connect();
    const kept = takeSignInReturn();
    first.unmount();
    vi.mocked(drive.finishDriveRedirect).mockResolvedValueOnce(session('w'));
    render(<App signInReturn={kept} />);
    await settle(10);
    await settle();
    expect(fake.summary('w')).toEqual({ Work: ['First, edited on my phone', 'Second', 'Third'] });
  });

  it('keeps a library imported while the sign-out save was failing', async () => {
    seed(lib('a1', work(writing('p1', 'First')), owl));
    await open();
    await connect();
    addPost('Second');
    const release = hold(() => true);
    await signOut();
    const backup = new File([JSON.stringify(lib('b1', alias('b1', 'Backup', writing('b2', 'Old post'))))], 'backup.json');
    await act(async () => { fireEvent.change(document.querySelector('.ws-alias-wrap input[type=file]')!, { target: { files: [backup] } }); });
    await settle(10);
    expect(pill()).toHaveTextContent('Backup');
    fake.offline = true;
    await release();
    await settle(4000);
    expect(pill()).toHaveTextContent('Backup');
    fake.offline = false;
    await connect();
    await settle(4000);
    expect(fake.summary('w')).toMatchObject({ Work: ['First', 'Second'], 'Night owl': ['Owl'], Backup: ['Old post'] });
  });

  it('keeps posts added while the sign-out save was failing', async () => {
    seed(lib('a1', work(writing('p1', 'First')), owl));
    await open();
    await connect();
    addPost('Second');
    const release = hold(() => true);
    await signOut();
    addPost('Third');
    fake.offline = true;
    await release();
    await settle(4000);
    fake.offline = false;
    await connect();
    await settle(4000);
    expect(fake.summary('w')).toEqual({ Work: ['First', 'Second', 'Third'], 'Night owl': ['Owl'] });
  });
});

describe('Unsaved changes', () => {
  it('warns before the tab closes during the sign-out save, and says what is happening', async () => {
    seed(lib('a1', work(writing('p1', 'First'))));
    await open();
    await connect();
    addPost('Second');
    const release = hold(() => true);
    await signOut();
    expect(warnsOnClose()).toBe(true);
    expect(notice()).toMatch(/Saving your last changes/);
    await release();
    await settle();
    expect(warnsOnClose()).toBe(false);
    expect(fake.summary('w')).toEqual({ Work: ['First', 'Second'] });
  });

  it('are kept, and named as unsaved, after a cancelled Google redirect', async () => {
    seed(lib('a1', work(writing('p1', 'First')), owl));
    const first = await open();
    await connect();
    fake.expired.add('w-token');
    addPost('Second');
    await settle(3000);
    vi.mocked(drive.signInWithGoogleDrive).mockImplementationOnce(async (_uid, leave) => { leave!(); return new Promise(() => {}); });
    await choose('Reconnect Drive');
    const kept = takeSignInReturn();
    first.unmount();
    vi.mocked(drive.finishDriveRedirect).mockResolvedValueOnce(null);
    vi.mocked(drive.returningDriveAccount).mockResolvedValueOnce({ ...session('w'), photoURL: null, accessToken: null });
    render(<App signInReturn={kept} />);
    await settle(100);
    expect(warnsOnClose()).toBe(true);
    openAccountMenu();
    await act(async () => { fireEvent.click(item('Sign out')); });
    await settle(100);
    expect(notice()).toMatch(/not saved to Drive and are only in this tab/);
    openMenu();
    expect(item(/^Work/)).toHaveTextContent('2 posts');
    expect(warnsOnClose()).toBe(true);
  });

  it('are saved when the browser comes back online, with a plain message until then', async () => {
    seed(lib('a1', work(writing('p1', 'First'))));
    await open();
    await connect();
    fake.offline = true;
    addPost('Written on the train');
    await settle(3000);
    expect(status()).toMatch(/Could not reach Google Drive/);
    fake.offline = false;
    await act(async () => { window.dispatchEvent(new Event('online')); });
    await settle();
    expect(fake.summary('w')).toEqual({ Work: ['First', 'Written on the train'] });
    expect(status()).toBe('Earlier posts saved to Drive.');
  });
});

describe('When Drive accepts a request and then goes silent', () => {
  const goSilent = () => vi.stubGlobal('fetch', (_url: string, init: RequestInit) => new Promise((_resolve, reject) => {
    init.signal?.addEventListener('abort', () => reject(init.signal!.reason));
  }));

  it('stops connecting, and connects on the next try', async () => {
    seed(lib('a1', work(writing('p1', 'First'))));
    await open();
    goSilent();
    await connect();
    expect(notice() ?? '').not.toContain('could not connect');
    await settle(60_000);
    expect(notice()).toContain('Google Drive could not connect');
    vi.stubGlobal('fetch', fake.fetch);
    await connect();
    expect(button('Earlier posts (1)')).toBeInTheDocument();
  });

  it('does not show an upload as saved, or lose a later post, when Drive sends no ETag', async () => {
    seed(lib('a1', work(writing('p1', 'First'))));
    fake.etags = false;
    await open();
    await connect();
    let land: (() => void) | undefined;
    vi.stubGlobal('fetch', (url: string, init: RequestInit = {}) => land || init.method !== 'PATCH' ? fake.fetch(url, init)
      : new Promise((resolve, reject) => {
        land = () => resolve(fake.fetch(url, init));
        init.signal?.addEventListener('abort', () => reject(init.signal!.reason));
      }));
    addPost('Second');
    await settle(4000);
    addPost('Third');
    await settle(120_000);
    expect(warnsOnClose()).toBe(true);
    await act(async () => land!());
    await settle();
    expect(fake.summary('w')).toEqual({ Work: ['First', 'Second', 'Third'] });
    expect(warnsOnClose()).toBe(false);
  });

  it('ends the sign-out save with the unsaved notice, and saves after signing back in', async () => {
    seed(lib('a1', work(writing('p1', 'First'))));
    await open();
    await connect();
    goSilent();
    addPost('Second');
    await signOut();
    expect(notice()).toMatch(/Saving your last changes/);
    // The checksum check goes silent first, then the full read.
    await settle(120_000);
    expect(notice()).toMatch(/Some changes were not saved to Drive/);
    expect(warnsOnClose()).toBe(true);
    vi.stubGlobal('fetch', fake.fetch);
    await connect();
    await settle();
    expect(fake.summary('w')).toEqual({ Work: ['First', 'Second'] });
    expect(warnsOnClose()).toBe(false);
  });
});

it('finishes connecting when a new draft starts while Drive loads', async () => {
  seed(lib('a1', work(writing('p1', 'First'))));
  vi.mocked(drive.returningDriveAccount).mockResolvedValueOnce({ ...session('w'), photoURL: null });
  const release = hold(download);
  await open();
  const toggle = button('Run history');
  if (toggle.getAttribute('aria-expanded') !== 'true') fireEvent.click(toggle);
  fireEvent.click(button('New draft'));
  await release();
  await settle();
  expect(pill()).toHaveTextContent('Work');
  expect(button('Earlier posts (1)')).toBeInTheDocument();
});

it('starts loading Google sign-in when a menu that offers it opens, not before', async () => {
  await open();
  expect(drive.warmDriveAuth).not.toHaveBeenCalled();
  openMenu();
  expect(drive.warmDriveAuth).toHaveBeenCalledTimes(1);
  fireEvent.keyDown(document, { key: 'Escape' });
  openAccountMenu();
  expect(drive.warmDriveAuth).toHaveBeenCalledTimes(2);
  fireEvent.click(item('Settings'));
  expect(drive.warmDriveAuth).toHaveBeenCalledTimes(3);
});

it('deletes runs that other devices saved when the writer deletes all of them', async () => {
  seed({ ...lib('a1', work(writing('p1', 'First'))), runs: [savedRun('laptop', '2026-12-01T10:00:00Z')] });
  await open();
  await connect();
  otherDevice(library => ({ ...library, runs: [savedRun('phone', '2026-12-02T10:00:00Z'), ...library.runs] }));
  openAccountMenu();
  fireEvent.click(item('Settings'));
  fireEvent.click(button('Delete saved history'));
  fireEvent.click(button('Delete all runs'));
  await settle();
  expect(fake.read('w').runs).toEqual([]);
});

describe('Autosave while editing a saved post', () => {
  // The ten-second limit reads the clock, so it has to move with the timers.
  beforeEach(() => {
    vi.useRealTimers();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'performance'] });
  });
  const uploads = () => fake.log.filter(request => request.method === 'PATCH').length;
  const text = () => screen.getByLabelText<HTMLTextAreaElement>('Text of earlier post E1');
  const type = (word: string) => fireEvent.change(text(), { target: { value: text().value + word } });
  const saved = (id = 'p1') => fake.read('w').aliases[0].writings.find((w: any) => w.id === id);
  /** Connects, then opens the first post for editing. */
  async function editing() {
    seed(lib('a1', work(writing('p1', 'First'), writing('p2', 'Second')), owl));
    await open();
    await connect();
    openArchive();
    fireEvent.click(document.querySelector('.ws-prow-head')!);
    await settle(5000);
    expect(uploads()).toBe(0);
  }
  function setVisibility(value: 'hidden' | 'visible') {
    Object.defineProperty(document, 'visibilityState', { value, configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
  }

  it('uploads once for ten one-second pauses', async () => {
    await editing();
    for (let i = 0; i < 10; i++) { type(` ${i}`); await settle(1000); }
    await settle(10_000);
    expect(uploads()).toBe(1);
    expect(saved().text).toBe('First 0 1 2 3 4 5 6 7 8 9');
    expect(warnsOnClose()).toBe(false);
  });

  it('waits three seconds after the last change to text or date', async () => {
    await editing();
    type(' edited');
    await settle(2000);
    fireEvent.change(screen.getByLabelText('Date of earlier post E1'), { target: { value: '2026-10' } });
    await settle(2990);
    expect(uploads()).toBe(0);
    expect(warnsOnClose()).toBe(true);
    await settle(20);
    expect(uploads()).toBe(1);
    expect(saved()).toMatchObject({ text: 'First edited', suppliedDate: '2026-10' });
  });

  it('saves by ten seconds when typing never stops, and again ten seconds later', async () => {
    await editing();
    const typeFor = async (ms: number) => { for (let t = 0; t < ms; t += 200) { type('x'); await settle(200); } };
    await typeFor(9800);
    expect(uploads()).toBe(0);
    await typeFor(400);
    expect(uploads()).toBe(1);
    expect(saved().text.length).toBeGreaterThanOrEqual('First'.length + 49);
    await typeFor(9000);
    expect(uploads()).toBe(1);
    await typeFor(1400);
    expect(uploads()).toBe(2);
  });

  it('starts the ten seconds over after typing is undone', async () => {
    await editing();
    type(' edited');
    await settle(100);
    fireEvent.change(text(), { target: { value: 'First' } });
    await settle(20_000);
    const before = uploads();
    type(' again');
    await settle(2900);
    expect(uploads()).toBe(before);
    await settle(200);
    expect(uploads()).toBe(before + 1);
    expect(saved().text).toBe('First again');
  });

  it.each([
    ['adding a post', () => { fireEvent.click(button(/^Done/)); addPost('Third'); }, () => expect(fake.summary('w')!.Work).toEqual(['First', 'Second', 'Third'])],
    ['removing a post', () => fireEvent.click(button('Remove')), () => expect(fake.summary('w')!.Work).toEqual(['Second'])],
    ['leaving a post out', () => fireEvent.click(button('Leave out of checks')), () => expect(saved().excluded).toBe(true)],
  ])('saves 0.8 seconds after %s', async (_name, change, check) => {
    await editing();
    change();
    await settle(780);
    expect(uploads()).toBe(0);
    await settle(40);
    expect(uploads()).toBe(1);
    check();
  });

  it('keeps the quick schedule when typing follows an added post', async () => {
    await editing();
    fireEvent.click(button(/^Done/));
    addPost('Third');
    openArchive();
    fireEvent.click(document.querySelector('.ws-prow-head')!);
    await settle(500);
    type(' edited');
    await settle(780);
    expect(uploads()).toBe(0);
    await settle(40);
    expect(uploads()).toBe(1);
    expect(fake.summary('w')!.Work).toEqual(['First edited', 'Second', 'Third']);
  });

  it('keeps the quick schedule when leaving a post out interrupts typing', async () => {
    await editing();
    type(' edited');
    await settle(500);
    fireEvent.click(button('Leave out of checks'));
    await settle(500);
    type(' more');
    await settle(780);
    expect(uploads()).toBe(0);
    await settle(40);
    expect(uploads()).toBe(1);
    expect(saved()).toMatchObject({ text: 'First edited more', excluded: true });
  });

  it('saves typing done during an upload, and quickly undoes a choice that is uploading', async () => {
    await editing();
    const upload = (method: string) => method === 'PATCH';
    let release = hold(upload);
    type(' one');
    await settle(3100);
    type(' two');
    await settle(500);
    await release();
    await settle(2400);
    expect(uploads()).toBe(1);
    expect(saved().text).toBe('First one');
    await settle(200);
    expect(uploads()).toBe(2);
    expect(saved().text).toBe('First one two');

    release = hold(upload);
    fireEvent.click(button('Leave out of checks'));
    await settle(900);
    fireEvent.click(button('Include in checks'));
    await settle(700);
    await release();
    await settle(50);
    expect(saved().excluded).toBe(true);
    await settle(100);
    expect(uploads()).toBe(4);
    expect(saved().excluded).toBe(false);
    expect(warnsOnClose()).toBe(false);
  });

  it.each([
    ['is unreachable', () => new TypeError('Failed to fetch')],
    ['refuses requests', () => Response.json({ error: { errors: [{ reason: 'userRateLimitExceeded' }] } }, { status: 403 })],
  ])('tries again at the next short pause when Drive %s, then slows down again', async (_name, reply) => {
    await editing();
    fake.fail = reply;
    type(' kept');
    for (let i = 0; i < 10; i++) { await settle(1000); type('x'); }
    await settle(1000);
    fake.fail = null;
    type('y');
    await settle(780);
    expect(uploads()).toBe(0);
    await settle(40);
    expect(uploads()).toBe(1);
    expect(saved().text).toBe('First keptxxxxxxxxxxy');
    type(' later');
    await settle(2900);
    expect(uploads()).toBe(1);
    await settle(200);
    expect(uploads()).toBe(2);
  });

  it.each([false, true])('saves an overdue edit 0.8 seconds after an expired sign-in is reconnected (more typing: %s)', async (more) => {
    await editing();
    fake.expired.add('w-token');
    type(' kept');
    await settle(60_000);
    expect(uploads()).toBe(0);
    fake.expired.clear();
    openMenu();
    await act(async () => { fireEvent.click(item(/Reconnect Drive/)); });
    if (more) {
      if (!screen.queryByLabelText('Text of earlier post E1')) fireEvent.click(document.querySelector('.ws-prow-head')!);
      type(' more');
    }
    await settle(780);
    expect(uploads()).toBe(0);
    await settle(40);
    expect(uploads()).toBe(1);
    expect(saved().text).toBe(more ? 'First kept more' : 'First kept');
  });

  it('does not count typing undone during an upload against a later edit', async () => {
    await editing();
    await choose(/^Night owl/);
    const release = hold(method => method === 'PATCH');
    await choose(/^Work/);
    if (!screen.queryByLabelText('Text of earlier post E1')) {
      if (!document.querySelector('.ws-prow-head')) openArchive();
      fireEvent.click(document.querySelector('.ws-prow-head')!);
    }
    const before = text().value;
    type('x');
    await settle(50);
    fireEvent.change(text(), { target: { value: before } });
    await settle(50);
    await release();
    await settle(60_000);
    const count = uploads();
    type(' later');
    await settle(2900);
    expect(uploads()).toBe(count);
    await settle(200);
    expect(uploads()).toBe(count + 1);
  });

  it('saves a pending edit at once when the tab is hidden, and only once', async () => {
    await editing();
    type(' edited');
    await settle(100);
    await act(async () => { setVisibility('hidden'); });
    await settle(50);
    expect(uploads()).toBe(1);
    expect(saved().text).toBe('First edited');
    await settle(10_000);
    expect(uploads()).toBe(1);
    setVisibility('visible');
  });

  it('saves a pending edit at once with Sync now and before signing out', async () => {
    await editing();
    type(' synced');
    openMenu();
    await act(async () => { fireEvent.click(item('Sync now')); });
    await settle(50);
    expect(saved().text).toBe('First synced');
    if (!screen.queryByLabelText('Text of earlier post E1')) fireEvent.click(document.querySelector('.ws-prow-head')!);
    type(' then left');
    openMenu();
    await act(async () => { fireEvent.click(item('Sign out of Drive')); });
    await settle(50);
    expect(saved().text).toBe('First synced then left');
  });
});
