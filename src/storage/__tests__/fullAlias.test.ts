import { beforeEach, describe, expect, it, vi } from 'vitest';
import { LIMITS } from '../../domain/types';
import { FakeDrive } from '../../test/fakeDrive';
import { loadLibraryFromDrive, forgetDriveBody, parseLibraryJson, type OversaidDriveLibrary, type SavedWriting } from '../driveLibrary';
import { DriveWriter } from '../driveWriter';

const FULL = LIMITS.MAX_LIBRARY_EXCERPTS;
const at = '2026-01-01T00:00:00Z';
const post = (id: string): SavedWriting => ({ id, text: 'Post ' + id, suppliedDate: '', localLabel: 'Post', excluded: false, updatedAt: at });
const posts = (prefix: string, count: number) => Array.from({ length: count }, (_, i) => post(prefix + i));
const lib = (writings: SavedWriting[]): OversaidDriveLibrary =>
  ({ version: 1, activeAliasId: 'a', updatedAt: at, aliases: [{ id: 'a', name: 'Work', updatedAt: at, writings }] });

let fake: FakeDrive;

/** One browser tab: it edits its own copy and saves with the app's real writer. */
async function device() {
  const loaded = await loadLibraryFromDrive('token');
  let library = loaded.library;
  let writer = new DriveWriter('token', loaded.fileId, library);
  const tab = {
    get library() { return library; },
    edit(change: (writings: readonly SavedWriting[]) => readonly SavedWriting[], id = 'a') {
      library = { ...library, aliases: library.aliases.map(a => a.id === id ? { ...a, writings: change(a.writings) } : a) };
      expect(library.aliases.every(a => a.writings.length <= FULL)).toBe(true);
    },
    add: (...added: SavedWriting[]) => tab.edit(writings => [...writings, ...added]),
    remove: (id: string, alias?: string) => tab.edit(writings => writings.filter(w => w.id !== id), alias),
    retype: (id: string, text: string) => tab.edit(writings => writings.map(w => w.id === id ? { ...w, text } : w)),
    deleteAlias(id: string) { library = { ...library, aliases: library.aliases.filter(a => a.id !== id) }; },
    async save() {
      await writer.save(library);
      expect(writer.isSaved(library)).toBe(true);
    },
    async sync() {
      const next = await loadLibraryFromDrive('token');
      library = next.library;
      writer = new DriveWriter('token', next.fileId, library);
    },
  };
  return tab;
}
const stored = (): OversaidDriveLibrary => fake.read('w');
const counts = (library: OversaidDriveLibrary) => Object.fromEntries(library.aliases.map(a => [a.name, a.writings.length]));
const ids = (library: OversaidDriveLibrary) => library.aliases.flatMap(a => a.writings.map(w => w.id)).sort();
const expected = (...groups: SavedWriting[][]) => groups.flat().map(w => w.id).sort();

beforeEach(() => {
  fake = new FakeDrive();
  fake.grant('token', 'w');
  vi.stubGlobal('fetch', fake.fetch);
  forgetDriveBody();
  return () => vi.unstubAllGlobals();
});

describe('an alias that two devices fill past its limit', () => {
  const phonePosts = posts('phone', 3000);
  const laptopPosts = posts('laptop', 3000);

  it('keeps every post through several rounds of saves, without copying any', async () => {
    fake.seed('w', lib(posts('base', 100)));
    const [phone, laptop] = [await device(), await device()];
    phone.add(...phonePosts);
    laptop.add(...laptopPosts);
    await phone.save();
    await laptop.save();
    const all = expected(posts('base', 100), phonePosts, laptopPosts);
    expect(ids(stored())).toEqual(all);
    expect(counts(stored())).toEqual({ Work: FULL, 'Work (2)': 1100 });

    // The laptop has not synced, so some of the posts it still shows here are in the second alias by now.
    laptop.retype('laptop2999', 'Changed after the move');
    laptop.remove('laptop2998');
    await laptop.save();
    phone.remove('phone0');
    await phone.save();
    const left = all.filter(id => id !== 'laptop2998' && id !== 'phone0');
    expect(ids(stored())).toEqual(left);
    expect(stored().aliases[1]!.writings.find(w => w.id === 'laptop2999')!.text).toBe('Changed after the move');

    for (let round = 0; round < 3; round++) {
      for (const tab of [phone, laptop]) {
        if (round) await tab.sync();
        tab.edit(writings => writings.map((w, i) => i ? w : { ...w, text: 'Round ' + round }));
        await tab.save();
        expect(ids(stored())).toEqual(left);
      }
    }
    await phone.sync();
    await laptop.sync();
    expect(phone.library).toEqual(laptop.library);
    expect(ids(phone.library)).toEqual(left);
    expect(counts(stored())).toEqual({ Work: FULL - 1, 'Work (2)': 1099 });
  });

  it('keeps posts that are already over the limit in Drive, on both devices', async () => {
    const before = posts('old', 2 * FULL + 500);
    fake.seed('w', lib(before));
    const [phone, laptop] = [await device(), await device()];
    expect(counts(phone.library)).toEqual({ Work: FULL, 'Work (2)': FULL, 'Work (3)': 500 });
    expect(phone.library.aliases).toEqual(laptop.library.aliases);
    phone.remove('old1');
    await phone.save();
    laptop.remove('old1');
    await laptop.save();
    const left = expected(before).filter(id => id !== 'old1');
    expect(ids(stored())).toEqual(left);
    // Both fill the free place. The second alias is full too, so the last post goes to the third.
    phone.add(post('phone'));
    laptop.add(post('laptop'));
    await phone.save();
    await laptop.save();
    expect(ids(stored())).toEqual([...left, 'laptop', 'phone'].sort());
    expect(counts(stored())).toEqual({ Work: FULL, 'Work (2)': FULL, 'Work (3)': 501 });
    await phone.sync();
    expect(ids(phone.library)).toEqual(ids(stored()));
  });

  it('keeps a post that moved into a second alias while another device deleted that alias', async () => {
    fake.seed('w', lib(posts('old', FULL + 1)));
    const [phone, laptop] = [await device(), await device()];
    for (const [tab, id] of [[phone, 'phone'], [laptop, 'laptop']] as const) {
      tab.remove('old0');
      tab.add(post(id));
      await tab.save();
    }
    expect(stored().aliases[1]!.writings.map(w => w.id)).toEqual(['old5000', 'laptop']);
    phone.deleteAlias('a_part2');
    await phone.save();
    expect(stored().aliases[1]!.writings.map(w => w.id)).toEqual(['laptop']);
    // Once it holds nothing else, the alias goes too.
    await phone.sync();
    phone.deleteAlias('a_part2');
    await phone.save();
    expect(counts(stored())).toEqual({ Work: FULL });
  });

  it('keeps both versions when a moved post meets another one with its ID', () => {
    const full = posts('old', FULL);
    const library = parseLibraryJson({ ...lib([]), aliases: [
      ...lib([...full, post('same'), post('twice')]).aliases,
      { id: 'a_part2', name: 'Work (2)', updatedAt: at, writings: [post('same'), { ...post('twice'), text: 'Another text' }] },
    ] });
    expect(library.aliases[1]!.writings.map(w => [w.id, w.text])).toEqual([
      ['same', 'Post same'], ['twice', 'Another text'], ['twice_2', 'Post twice'],
    ]);
  });

  it('leaves an alias of exactly the limit alone', () => {
    expect(counts(parseLibraryJson(lib(posts('old', FULL))))).toEqual({ Work: FULL });
  });
});
