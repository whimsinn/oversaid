import { beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeDrive } from '../../test/fakeDrive';
import type { OversaidDriveLibrary } from '../driveLibrary';

const at = '2026-01-01T00:00:00Z';
const lib = (...ids: string[]): OversaidDriveLibrary => ({
  version: 1, activeAliasId: 'a', updatedAt: at,
  aliases: [{
    id: 'a', name: 'Work', updatedAt: at,
    writings: ids.map(id => ({ id, text: 'Post ' + id, suppliedDate: '', localLabel: 'Post', excluded: false, updatedAt: at })),
  }],
});
const idsIn = (library: OversaidDriveLibrary) => library.aliases[0]!.writings.map(w => w.id).sort().join();

let fake: FakeDrive;
let file: string;
let drive: typeof import('../driveLibrary');

const stored = () => idsIn(fake.read('w'));
const load = () => drive.loadLibraryFromDrive('token', (url, init) => fake.fetch(url, init), 0);
const save = (local: OversaidDriveLibrary, base: OversaidDriveLibrary, ...unconfirmed: OversaidDriveLibrary[]) =>
  drive.saveLibraryToDrive('token', local, file, (url, init) => fake.fetch(url, init), 0, base, ...unconfirmed);
function otherDevice(library: OversaidDriveLibrary) {
  const target = fake.accounts.get('w')!.get(file)!;
  target.content = JSON.stringify(library);
  target.rev++;
}
/** What was asked of Drive since the last call. */
const requests = () => fake.log.splice(0).map(({ method, url }) =>
  method === 'PATCH' ? 'write' : url.includes('alt=media') ? 'body' : url.includes('fields=sha256Checksum') ? 'check' : 'list');
/** Runs once around the next write: `before` as it arrives, `after` when it has landed but its reply has not. */
function aroundNextWrite({ before, after }: { before?: () => void; after?: () => void }) {
  const real = fake.fetch;
  fake.fetch = async (url, init) => {
    if (init?.method !== 'PATCH') return real(url, init);
    fake.fetch = real;
    before?.();
    const reply = await real(url, init);
    after?.();
    return reply;
  };
}

beforeEach(async () => {
  // A fresh module, because one missing checksum stops the checks for the life of the page.
  vi.resetModules();
  drive = await import('../driveLibrary');
  fake = new FakeDrive();
  fake.grant('token', 'w');
  file = fake.seed('w', lib('1'));
});

describe.each([
  { etags: true, checksums: true }, { etags: true, checksums: false },
  { etags: false, checksums: true }, { etags: false, checksums: false },
])('with ETags $etags and checksums $checksums', ({ etags, checksums }) => {
  beforeEach(async () => {
    fake.etags = etags;
    fake.checksums = checksums;
    await load();
    requests();
  });
  const cheap = etags && checksums ? ['check', 'write'] : ['body', 'write'];
  /** The first save finds out whether the check is any use. */
  const first = etags && checksums ? cheap : ['check', ...cheap];

  it('keeps a post another device saves between two saves', async () => {
    await save(lib('1', '2'), lib('1'));
    expect(requests()).toEqual(first);
    otherDevice(lib('1', '2', '9'));
    await save(lib('1', '2', '3'), lib('1', '2'));
    expect(requests()).toEqual(etags && checksums ? ['check', 'body', 'write'] : ['body', 'write']);
    expect(stored()).toBe('1,2,3,9');
    // This tab never opened post 9, so only the merged body can keep it.
    await save(lib('1', '2', '3', '4'), lib('1', '2', '3'));
    expect(requests()).toEqual(cheap);
    expect(stored()).toBe('1,2,3,4,9');
  });

  it('removes an undone post whose upload landed without a reply', async () => {
    const real = fake.fetch;
    fake.fetch = async (url, init) => {
      const reply = await real(url, init);
      if (init?.method === 'PATCH') throw new TypeError('Failed to fetch');
      return reply;
    };
    await expect(save(lib('1', '2'), lib('1'))).rejects.toThrow();
    expect(stored()).toBe('1,2');
    fake.fetch = real;
    await save(lib('1'), lib('1'), lib('1', '2'));
    expect(stored()).toBe('1');
  });

  it('reads the body again when another device writes between the check and the write', async () => {
    aroundNextWrite({ before: () => otherDevice(lib('1', '9')) });
    await save(lib('1', '2'), lib('1'));
    expect(requests()).toEqual(etags ? [...first, 'body', 'write'] : first);
    // Without ETags Drive cannot refuse the write. That was already so when every save read the body.
    expect(stored()).toBe(etags ? '1,2,9' : '1,2');
  });

  it('keeps a post another device saves just after the write', async () => {
    aroundNextWrite({ after: () => otherDevice(lib('1', '2', '9')) });
    await save(lib('1', '2'), lib('1'));
    await save(lib('1', '2', '3'), lib('1', '2'));
    expect(stored()).toBe('1,2,3,9');
  });

  it('downloads the body for every sync', async () => {
    expect(idsIn((await load()).library)).toBe('1');
    expect(requests()).toEqual(['list', 'body']);
    await save(lib('1', '2'), lib('1'));
    requests();
    expect(idsIn((await load()).library)).toBe('1,2');
    expect(requests()).toEqual(['list', 'body']);
    otherDevice(lib('1', '2', '9'));
    expect(idsIn((await load()).library)).toBe('1,2,9');
    expect(requests()).toEqual(['list', 'body']);
  });
});

it('reads the body when only the body’s reply carries an ETag', async () => {
  fake.metadataEtags = false;
  await load();
  requests();
  aroundNextWrite({ before: () => otherDevice(lib('1', '9')) });
  await save(lib('1', '2'), lib('1'));
  expect(requests()).toEqual(['check', 'body', 'write', 'body', 'write']);
  expect(stored()).toBe('1,2,9');
  // A check without an ETag can never replace the body, so it is not repeated.
  aroundNextWrite({ before: () => otherDevice(lib('1', '2', '8', '9')) });
  await save(lib('1', '2', '3'), lib('1', '2'));
  expect(requests()).toEqual(['body', 'write', 'body', 'write']);
  expect(stored()).toBe('1,2,3,8,9');
});

it('stops asking once a reply has no checksum', async () => {
  await load();
  fake.checksums = false;
  requests();
  await save(lib('1', '2'), lib('1'));
  expect(requests()).toEqual(['check', 'body', 'write']);
  fake.checksums = true;
  await save(lib('1', '2', '3'), lib('1', '2'));
  expect(requests()).toEqual(['body', 'write']);
});

it('never asks when the browser cannot hash', async () => {
  vi.stubGlobal('crypto', {});
  try {
    await load();
    requests();
    await save(lib('1', '2'), lib('1'));
    expect(requests()).toEqual(['body', 'write']);
  } finally { vi.unstubAllGlobals(); }
});

it('stops asking when Drive will not accept the check’s ETag for a write', async () => {
  await load();
  requests();
  const real = fake.fetch;
  fake.fetch = async (url, init) => {
    const reply = await real(url, init);
    return String(url).includes('fields=sha256Checksum') ? new Response(await reply.text(), { headers: { ETag: '"other"' } }) : reply;
  };
  await save(lib('1', '2'), lib('1'));
  expect(requests()).toEqual(['check', 'write', 'body', 'write']);
  await save(lib('1', '2', '3'), lib('1', '2'));
  expect(requests()).toEqual(['body', 'write']);
  expect(stored()).toBe('1,2,3');
});

it('stops asking when only the check is refused', async () => {
  await load();
  requests();
  fake.fail = (_method, url) => url.includes('fields=sha256Checksum') ? new Response('{}', { status: 400 }) : null;
  await save(lib('1', '2'), lib('1'));
  expect(requests()).toEqual(['check', 'body', 'write']);
  await save(lib('1', '2', '3'), lib('1', '2'));
  expect(requests()).toEqual(['body', 'write']);
  expect(stored()).toBe('1,2,3');
});

it.each([
  ['the connection drops', () => new TypeError('Failed to fetch'), 3],
  ['Drive is unavailable', () => new Response('{}', { status: 503 }), 3],
  ['the sign-in has expired', () => new Response('{}', { status: 401 }), 1],
])('asks once and leaves retrying to the body when %s, then asks again later', async (_name, failure, tries) => {
  await load();
  requests();
  fake.fail = failure;
  await expect(save(lib('1', '2'), lib('1'))).rejects.toThrow();
  expect(requests()).toEqual(['check', ...Array(tries).fill('body')]);
  fake.fail = null;
  await save(lib('1', '2'), lib('1'));
  expect(requests()).toEqual(['check', 'write']);
});

it.each([
  ['loses its connection', () => new TypeError('Failed to fetch')],
  ['finds Drive busy', () => new Response('{}', { status: 503 })],
])('still saves when only the check %s, and asks again next time', async (_name, failure) => {
  await load();
  requests();
  fake.fail = (_method, url) => url.includes('fields=sha256Checksum') ? failure() : null;
  await save(lib('1', '2'), lib('1'));
  expect(requests()).toEqual(['check', 'body', 'write']);
  fake.fail = null;
  await save(lib('1', '2', '3'), lib('1', '2'));
  expect(requests()).toEqual(['check', 'write']);
  expect(stored()).toBe('1,2,3');
});

it('does not hold up opening or saving while a body is hashed', async () => {
  vi.stubGlobal('crypto', { subtle: { digest: () => new Promise(() => {}) } });
  try {
    await load();
    drive.forgetDriveBody();
    await save(lib('1', '2'), lib('1'));
    expect(stored()).toBe('1,2');
  } finally { vi.unstubAllGlobals(); }
});

it('downloads again after the kept body is forgotten', async () => {
  await load();
  drive.forgetDriveBody();
  requests();
  await save(lib('1', '2'), lib('1'));
  expect(requests()).toEqual(['body', 'write']);
});

it('does not keep a body that arrives after forgetting', async () => {
  let release!: () => void;
  fake.gates.push({ match: (_method, url) => url.includes('alt=media'), wait: new Promise(resolve => { release = resolve; }) });
  const loading = load();
  await vi.waitFor(() => expect(fake.log).toHaveLength(2));
  drive.forgetDriveBody();
  release();
  await loading;
  requests();
  await save(lib('1', '2'), lib('1'));
  expect(requests()).toEqual(['body', 'write']);
});

describe.each([{ etags: true }, { etags: false }])('when Drive reports an old checksum, with ETags $etags', ({ etags }) => {
  /** Another window saves, but Drive still describes the file as it was before. */
  const saveUnseen = (library: OversaidDriveLibrary) => {
    fake.stale = { ...fake.accounts.get('w')!.get(file)! };
    otherDevice(library);
  };
  beforeEach(async () => {
    fake.etags = etags;
    await load();
    requests();
  });

  it('keeps the other window’s post in a save', async () => {
    saveUnseen(lib('1', '9'));
    await save(lib('1', '2'), lib('1'));
    // With an ETag, Drive refuses the first write.
    expect(requests()).toEqual(etags ? ['check', 'write', 'body', 'write'] : ['check', 'body', 'write']);
    expect(stored()).toBe('1,2,9');
  });

  it('keeps it when this tab’s own last save is what Drive still describes', async () => {
    await save(lib('1', '2'), lib('1'));
    saveUnseen(lib('1', '2', '9'));
    await save(lib('1', '2', '3'), lib('1', '2'));
    expect(stored()).toBe('1,2,3,9');
  });

  it('shows the other window’s post in a sync, and keeps it in the next save', async () => {
    saveUnseen(lib('1', '9'));
    const { library } = await load();
    expect(idsIn(library)).toBe('1,9');
    await save(lib('1', '2', '9'), library);
    expect(stored()).toBe('1,2,9');
  });
});
