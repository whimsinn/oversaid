import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { FakeDrive } from '../../test/fakeDrive';
import { DriveWriteUnconfirmedError, forgetDriveBody, loadLibraryFromDrive, type OversaidDriveLibrary } from '../driveLibrary';
import { DriveWriter } from '../driveWriter';

const at = '2026-01-01T00:00:00Z';
const MINUTE = 60_000;
const lib = (...texts: string[]): OversaidDriveLibrary => ({
  version: 1, activeAliasId: 'a', updatedAt: at,
  aliases: [{
    id: 'a', name: 'Work', updatedAt: at,
    writings: texts.map((text, i) => ({ id: 'p' + i, text, suppliedDate: '', localLabel: 'Post', excluded: false, updatedAt: at })),
  }],
});

type Reply = (init: RequestInit, url: string) => Promise<Response>;
let fake: FakeDrive;
let file: string;

/** Like the browser, rejects with the signal's own reason. */
const aborted = (init: RequestInit) => new Promise<never>((_resolve, reject) => {
  init.signal?.addEventListener('abort', () => reject(init.signal!.reason));
});
const silent: Reply = init => aborted(init);
/** A body that sends one chunk every `gap` ms, then ends or goes silent. */
function slowBody(init: RequestInit, chunks: Uint8Array[], gap: number, ends: boolean) {
  const left = [...chunks];
  return new ReadableStream<Uint8Array>({
    start(controller) { aborted(init).catch(reason => controller.error(reason)); },
    async pull(controller) {
      if (!left.length) {
        if (ends) controller.close();
        else await new Promise(() => {});
        return;
      }
      await new Promise(resolve => setTimeout(resolve, gap));
      controller.enqueue(left.shift()!);
    },
  });
}
function chunksOf(text: string, size: number) {
  const bytes = new TextEncoder().encode(text);
  return Array.from({ length: Math.ceil(bytes.length / size) }, (_, i) => bytes.slice(i * size, (i + 1) * size));
}
/** Answers the next request of this kind with `reply`. Everything else reaches the in-memory Drive. */
function answerNext(match: (method: string, url: string) => boolean, reply: Reply) {
  let used = false;
  vi.stubGlobal('fetch', (url: string, init: RequestInit = {}) => {
    if (used || !match(init.method ?? 'GET', url)) return fake.fetch(url, init);
    used = true;
    fake.log.push({ method: init.method ?? 'GET', url });
    return reply(init, url);
  });
}
const upload = (method: string) => method === 'PATCH';
const download = (_method: string, url: string) => url.includes('alt=media');
const uploads = () => fake.log.filter(entry => entry.method === 'PATCH').length;
const texts = () => fake.summary('w')!.Work;
/** The value or error, or 'waiting' while there is neither. */
function watch(promise: Promise<unknown>) {
  const seen: { outcome: unknown } = { outcome: 'waiting' };
  promise.then(value => { seen.outcome = value; }, error => { seen.outcome = error; });
  return seen;
}

beforeEach(() => {
  forgetDriveBody();
  fake = new FakeDrive();
  fake.grant('token', 'w');
  file = fake.seed('w', lib('First', 'Second'));
  vi.stubGlobal('fetch', fake.fetch);
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

it('gives up a silent upload without repeating it, and the queued save keeps both edits', async () => {
  answerNext(upload, silent);
  const writer = new DriveWriter('token', file, lib('First', 'Second'));
  const first = watch(writer.save(lib('First, edited', 'Second')));
  await vi.advanceTimersByTimeAsync(MINUTE / 2);
  const second = watch(writer.save(lib('First, edited', 'Second, edited')));
  expect(uploads()).toBe(1);
  await vi.advanceTimersByTimeAsync(MINUTE);
  expect(first.outcome).toBeInstanceOf(DriveWriteUnconfirmedError);
  expect(second.outcome).toBeUndefined();
  expect(uploads()).toBe(2);
  expect(texts()).toEqual(['First, edited', 'Second, edited']);
});

it('refuses an upload that lands after a newer save', async () => {
  let land!: () => Promise<Response>;
  answerNext(upload, (init, url) => {
    land = () => fake.fetch(url, init);
    return aborted(init);
  });
  const writer = new DriveWriter('token', file, lib('First', 'Second'));
  const first = watch(writer.save(lib('Older', 'Second')));
  await vi.advanceTimersByTimeAsync(2 * MINUTE);
  expect(first.outcome).toBeInstanceOf(DriveWriteUnconfirmedError);
  await writer.save(lib('Newer', 'Second'));
  expect((await land()).status).toBe(412);
  expect(texts()).toEqual(['Newer', 'Second']);
});

it('waits for a silent upload that Drive could not refuse later, so a newer save lands last', async () => {
  fake.etags = false;
  let land!: () => void;
  answerNext(upload, (init, url) => new Promise((resolve, reject) => {
    // Drive may apply an upload that the browser gave up.
    land = () => resolve(fake.fetch(url, init));
    aborted(init).catch(reject);
  }));
  const writer = new DriveWriter('token', file, lib('First'));
  const first = watch(writer.save(lib('First', 'Second')));
  await vi.advanceTimersByTimeAsync(MINUTE / 2);
  const second = watch(writer.save(lib('First', 'Second', 'Third')));
  await vi.advanceTimersByTimeAsync(10 * MINUTE);
  expect(uploads()).toBe(1);
  expect([first.outcome, second.outcome]).toEqual(['waiting', 'waiting']);
  land();
  // The browser's hash finishes on another thread.
  await vi.waitFor(() => expect([first.outcome, second.outcome]).toEqual([undefined, undefined]));
  expect(texts()).toEqual(['First', 'Second', 'Third']);
});

it('keeps the newer posts when a given-up first upload lands late', async () => {
  fake = new FakeDrive();
  fake.grant('token', 'w');
  fake.etags = false;
  let land!: () => Promise<Response>;
  answerNext(method => method === 'POST', (init, url) => {
    land = () => fake.fetch(url, init);
    return aborted(init);
  });
  const writer = new DriveWriter('token', null, null);
  const first = watch(writer.save(lib('First')));
  await vi.advanceTimersByTimeAsync(2 * MINUTE);
  expect(first.outcome).toBeInstanceOf(DriveWriteUnconfirmedError);
  await writer.save(lib('First', 'Second'));
  await land();
  expect(texts()).toEqual(['First', 'Second']);
  await writer.save(lib('First', 'Second', 'Third'));
  expect(texts()).toEqual(['First', 'Second', 'Third']);
});

it.each([['save', upload], ['load', download]] as const)('takes a waiting reply after sleep during a %s, although the time limit has passed', async (kind, match) => {
  let wake!: () => void;
  answerNext(match, (init, url) => new Promise((resolve, reject) => {
    wake = () => resolve(fake.fetch(url, init));
    aborted(init).catch(reject);
  }));
  const request = watch(kind === 'save'
    ? new DriveWriter('token', file, lib('First', 'Second')).save(lib('Edited', 'Second')) : loadLibraryFromDrive('token'));
  await vi.advanceTimersByTimeAsync(0);
  // On waking, the browser runs the overdue timer first and then handles the reply.
  await vi.advanceTimersToNextTimerAsync();
  wake();
  await vi.advanceTimersByTimeAsync(0);
  if (kind === 'save') expect(request.outcome).toBeUndefined();
  else expect(request.outcome).toMatchObject({ fileId: file });
});

it('waits for a slow upload, counting bytes rather than characters', async () => {
  const long = '漢'.repeat(1_000_000);
  answerNext(upload, (init, url) => Promise.race([
    aborted(init),
    new Promise(resolve => setTimeout(resolve, 8 * MINUTE)).then(() => fake.fetch(url, init)),
  ]));
  const save = watch(new DriveWriter('token', file, lib('First', 'Second')).save(lib(long, 'Second')));
  await vi.advanceTimersByTimeAsync(7 * MINUTE);
  expect(save.outcome).toBe('waiting');
  await vi.advanceTimersByTimeAsync(2 * MINUTE);
  expect(save.outcome).toBeUndefined();
  expect(texts()![0] === long).toBe(true);
});

it('counts an upload as saved when only its reply body never ends', async () => {
  answerNext(upload, async (init, url) => {
    await fake.fetch(url, init);
    return new Response(slowBody(init, [], 0, false));
  });
  const save = watch(new DriveWriter('token', file, lib('First', 'Second')).save(lib('Edited', 'Second')));
  await vi.advanceTimersByTimeAsync(0);
  expect(save.outcome).toBeUndefined();
  expect(texts()).toEqual(['Edited', 'Second']);
});

it('gives up an upload error whose body never ends', async () => {
  answerNext(upload, async init => new Response(slowBody(init, [], 0, false), { status: 403 }));
  const save = watch(new DriveWriter('token', file, lib('First', 'Second')).save(lib('Edited', 'Second')));
  await vi.advanceTimersByTimeAsync(2 * MINUTE);
  expect(save.outcome).toBeInstanceOf(DriveWriteUnconfirmedError);
});

it('gives up a download that stops part way, in plain words', async () => {
  answerNext(download, async init => new Response(slowBody(init, chunksOf('{"version":1', 4), 1000, false)));
  const load = watch(loadLibraryFromDrive('token'));
  await vi.advanceTimersByTimeAsync(2 * MINUTE);
  expect(String(load.outcome)).toMatch(/Could not reach Google Drive/);
  expect(fake.log.filter(entry => download(entry.method, entry.url))).toHaveLength(1);
});

it('starts a download again when the connection drops part way', async () => {
  answerNext(download, async () => new Response(new ReadableStream({
    start(controller) { controller.error(new TypeError('network error')); },
  })));
  const load = watch(loadLibraryFromDrive('token'));
  await vi.advanceTimersByTimeAsync(1000);
  expect(load.outcome).toMatchObject({ fileId: file });
});

it('lets a slow download run while data keeps arriving, whatever bytes each piece ends on', async () => {
  const library = lib('漢字かな🙂é'.repeat(20), 'Second');
  const chunks = chunksOf(JSON.stringify(library), 101);
  answerNext(download, async init => new Response(slowBody(init, chunks, 50_000, true)));
  const load = watch(loadLibraryFromDrive('token'));
  await vi.advanceTimersByTimeAsync((chunks.length - 1) * 50_000);
  expect(load.outcome).toBe('waiting');
  await vi.advanceTimersByTimeAsync(MINUTE);
  expect(load.outcome).toMatchObject({ library: { aliases: [{ writings: [{ text: library.aliases[0]!.writings[0]!.text }, { text: 'Second' }] }] } });
  expect(chunks.length).toBeGreaterThan(5);
});
