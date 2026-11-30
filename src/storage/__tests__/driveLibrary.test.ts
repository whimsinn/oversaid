import { describe, expect, it, vi } from 'vitest';
import { DriveWriter } from '../driveWriter';
import { ACCOUNT_RUN_LIMIT } from '../runHistory';
import { mergeAccountChanges } from '../mergeAccount';
import {
  addAliasToLibrary,
  aliasToExcerpts,
  computeLibraryContentSignature,
  createDefaultLibrary,
  DriveAuthExpiredError,
  excerptsToSavedWritings,
  loadLibraryFromDrive,
  parseLibraryJson,
  removeAliasFromLibrary,
  saveLibraryToDrive,
  updateAliasWritings,
} from '../driveLibrary';

describe('Google Drive appDataFolder alias library', () => {
  it('loads the archive despite damaged runs and retains the newest account runs across device merges', () => {
    const base = addAliasToLibrary(createDefaultLibrary(), 'Pen name');
    const run = (i: number) => ({ id: String(i), alias: 'Pen name', sentAt: new Date(1000 * i).toISOString(),
      version: 1, post: 'Approved', earlierPostCount: 1, status: 'received' as const, ratings: [] });
    const runs = Array.from({ length: ACCOUNT_RUN_LIMIT + 2 }, (_, i) => run(i));
    const archive = parseLibraryJson({ ...base, runs: [...runs, null, { id: 'damaged' }] }, true);
    expect(archive.aliases).toEqual(base.aliases);
    expect(archive.runs).toEqual(runs.slice(2).reverse());
    const next = run(ACCOUNT_RUN_LIMIT + 2);
    const merged = mergeAccountChanges(base, { ...base, runs: [next] }, archive);
    expect(merged.runs).toEqual([next, ...runs.slice(3).reverse()]);
    expect(parseLibraryJson({ ...base, runs: {} }, true).aliases).toEqual(base.aliases);
  });
  it('retries a conflicting device update and preserves its runs and writings', async () => {
    const base = createDefaultLibrary();
    const local = updateAliasWritings(base, base.activeAliasId, [{
      id: 'a', sourceId: 'E1', text: 'First device', localLabel: 'Post', suppliedDate: '', selected: true,
    }]);
    const other = updateAliasWritings(base, base.activeAliasId, [{
      id: 'b', sourceId: 'E1', text: 'Second device', localLabel: 'Post', suppliedDate: '', selected: true,
    }]);
    const run = { id: 'review', alias: 'Pen name', sentAt: new Date().toISOString(), version: 1,
      post: 'Approved post', earlierPostCount: 1, status: 'received', ratings: [] };
    const transport = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json(base, { headers: { ETag: '"first"' } }))
      .mockResolvedValueOnce(new Response(null, { status: 412 }))
      .mockResolvedValueOnce(Response.json({ ...other, runs: [run] }, { headers: { ETag: '"second"' } }))
      .mockResolvedValueOnce(Response.json({ id: 'file' }));
    await saveLibraryToDrive('token', local, 'file', transport, 0, base);
    const request = transport.mock.calls[3]![1]!;
    expect(new Headers(request.headers).get('If-Match')).toBe('"second"');
    const saved = parseLibraryJson(JSON.parse(String(request.body)), true);
    expect(saved.aliases[0]!.writings.map(w => w.text)).toEqual(['Second device', 'First device']);
    expect(saved.runs).toEqual([run]);
    expect(parseLibraryJson(saved)).not.toHaveProperty('runs');
  });
  it('opens an older unlabeled archive without scheduling a write just to read it', () => {
    const library = parseLibraryJson({ version: 1, aliases: [{ writings: [{ text: 'Earlier writing', localLabel: '' }] }] }, true);
    const posts = aliasToExcerpts(library.aliases[0]!);
    expect(updateAliasWritings(library, library.activeAliasId, posts)).toBe(library);
  });

  it('preserves a remote exclusion when another device edits the text of the same post', async () => {
    const post = { id: 'post', sourceId: 'E1', localLabel: 'Note', suppliedDate: '', text: 'Original', selected: true };
    const empty = createDefaultLibrary();
    const base = updateAliasWritings(empty, empty.activeAliasId, [post]);
    const local = updateAliasWritings(base, base.activeAliasId, [{ ...post, text: 'Edited' }]);
    const remote = updateAliasWritings(base, base.activeAliasId, [{ ...post, selected: false }]);
    const upload = vi.fn<typeof fetch>().mockResolvedValueOnce(Response.json(remote)).mockResolvedValueOnce(Response.json({ id: 'file' }));
    await saveLibraryToDrive('token', local, 'file', upload, 0, base);
    const saved = JSON.parse(String(upload.mock.lastCall![1]!.body));
    expect(saved.aliases[0].writings[0]).toMatchObject({ text: 'Edited', excluded: true });
  });

  it.each([false, true])('joins a library created by another device during first save (simultaneous: %s)', async simultaneous => {
    const base = createDefaultLibrary();
    const local = addAliasToLibrary(base, 'Notebook on this device');
    const remote = addAliasToLibrary(base, 'Notebook on another device');
    const fetchDrive = vi.fn<typeof fetch>();
    const first = { id: 'first', createdTime: '2026-11-01T10:00:00Z' };
    if (simultaneous) {
      fetchDrive.mockResolvedValueOnce(Response.json({ files: [] }))
        .mockResolvedValueOnce(Response.json({ ids: ['second'] }))
        .mockResolvedValueOnce(Response.json({ id: 'second' }))
        .mockResolvedValueOnce(Response.json({ files: [{ ...first, id: 'second' }, first] }));
    } else fetchDrive.mockResolvedValueOnce(Response.json({ files: [first] }));
    fetchDrive.mockResolvedValueOnce(Response.json(remote, { headers: { ETag: '"current"' } }))
      .mockResolvedValueOnce(Response.json({ id: 'first' }));
    expect(await saveLibraryToDrive('token', local, null, fetchDrive, 0, base)).toEqual({ fileId: 'first' });
    const result = JSON.parse(String(fetchDrive.mock.lastCall![1]!.body));
    expect(result.aliases.map((alias: { name: string }) => alias.name))
      .toEqual(['Default alias', 'Notebook on another device', 'Notebook on this device']);
  });

  it('rejects ambiguous identities and malformed post lists before replacing a library', () => {
    const parse = (...aliases: unknown[]) => parseLibraryJson({ version: 1, aliases });
    expect(() => parse({ id: 'one' }, { id: ' one ' })).toThrow('same ID');
    expect(() => parse({ writings: { text: 'legacy?' } })).toThrow('must be a list');
    const writings = [{ id: 'post', text: 'First' }, { id: 'post', text: 'Second' }];
    expect(() => parse({ writings })).toThrow('same ID');
    expect(parse({ writings: writings.slice(0, 1) }, { writings: writings.slice(1) }).aliases).toHaveLength(2);
  });
  it('can restore the previous version after a save loses its response', async () => {
    const original = createDefaultLibrary();
    const changed = addAliasToLibrary(original, 'Work');
    const upload = vi.fn<typeof saveLibraryToDrive>()
      .mockRejectedValueOnce(new Error('Connection closed'))
      .mockResolvedValueOnce({ fileId: 'file' });
    const writer = new DriveWriter('token', 'file', original, upload);
    await expect(writer.save(changed)).rejects.toThrow('Connection closed');
    await writer.save(original);
    expect(upload).toHaveBeenLastCalledWith('token', original, 'file', undefined, undefined, original);
    expect(writer.isSaved(original)).toBe(true);
  });
  it('restores an undone edit when Drive applied the upload but its response was lost', async () => {
    const base = createDefaultLibrary();
    const changed = addAliasToLibrary(base, 'Undone on this device');
    let remote = base;
    let disconnected = true;
    const fetchDrive: typeof fetch = async (_url, init) => {
      if (init?.method !== 'PATCH') return Response.json(remote);
      remote = parseLibraryJson(JSON.parse(String(init.body)), true);
      if (disconnected) throw new TypeError('Connection closed after upload');
      return Response.json({ id: 'file' });
    };
    const upload: typeof saveLibraryToDrive = (token, library, fileId, _fetch, _delay, ...merge) =>
      saveLibraryToDrive(token, library, fileId, fetchDrive, 0, ...merge);
    const writer = new DriveWriter('token', 'file', base, upload);
    await expect(writer.save(changed)).rejects.toThrow();
    expect(remote.aliases).toHaveLength(2);
    remote = addAliasToLibrary(remote, 'Added on another device');
    disconnected = false;
    await writer.save(base);
    expect(remote.aliases.map(alias => alias.name)).toEqual(['Default alias', 'Added on another device']);
    expect(writer.isSaved(base)).toBe(true);
  });
  it('serializes saves, coalesces pending versions and reuses the created Drive file', async () => {
    const original = createDefaultLibrary();
    const first = addAliasToLibrary(original, 'First');
    const middle = addAliasToLibrary(first, 'Second');
    let finish!: (result: { fileId: string }) => void;
    const upload = vi.fn<typeof saveLibraryToDrive>()
      .mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }))
      .mockResolvedValue({ fileId: 'created' });
    const writer = new DriveWriter('token', null, original, upload);
    const inFlight = writer.save(first);
    await Promise.resolve();
    const queued = writer.save(middle);
    // Even a revert to the last confirmed version needs to follow the in-flight write.
    const reverted = writer.save(original);
    expect(upload).toHaveBeenCalledTimes(1);
    finish({ fileId: 'created' });
    await Promise.all([inFlight, queued, reverted]);
    expect(upload.mock.calls).toEqual([['token', first, null, undefined, undefined, original], ['token', original, 'created', undefined, undefined, first]]);
    expect(writer.isSaved(original)).toBe(true);
  });
  it('defaults saved writings to selected=true unless explicitly excluded and never stores private fields', () => {
    let lib = createDefaultLibrary('2026-11-27T12:00:00Z');
    lib = addAliasToLibrary(lib, 'Work throwaway', '2026-11-27T12:01:00Z');
    const activeId = lib.activeAliasId;
    lib = updateAliasWritings(
      lib,
      activeId,
      [
        { id: 'w1', sourceId: 'E1', localLabel: 'First post', text: 'Posted about shifts.', suppliedDate: '2026-10', selected: true },
        { id: 'w2', sourceId: 'E2', localLabel: 'Excluded post', text: 'Unrelated hobby.', suppliedDate: '2026-09', selected: false },
      ],
      '2026-11-27T12:02:00Z',
    );
    const active = lib.aliases.find((a) => a.id === activeId)!;
    const excerpts = aliasToExcerpts(active);
    expect(excerpts).toHaveLength(2);
    expect(excerpts[0]!.selected).toBe(true);
    expect(excerpts[1]!.selected).toBe(false);
    expect(excerptsToSavedWritings(excerpts).map((w) => w.excluded)).toEqual([false, true]);

    const parsed = parseLibraryJson(JSON.parse(JSON.stringify(lib)));
    expect(parsed.aliases).toHaveLength(2);
    expect(removeAliasFromLibrary(parsed, activeId).aliases).toHaveLength(1);
  });

  it('loads and saves library files strictly inside Google Drive appDataFolder', async () => {
    const mockFetch = vi.fn<typeof fetch>();
    // 1. Empty Drive folder returns default library
    mockFetch.mockResolvedValueOnce(Response.json({ files: [] }));
    const initial = await loadLibraryFromDrive('token_123', mockFetch);
    expect(initial.fileId).toBeNull();
    expect(initial.library.aliases).toHaveLength(1);
    expect(String(mockFetch.mock.calls[0]![0])).toContain('spaces=appDataFolder');

    // 2. Creating a new library uses multipart upload with parents:['appDataFolder']
    mockFetch.mockResolvedValueOnce(Response.json({ ids: ['file_abc'] }))
      .mockRejectedValueOnce(new TypeError('Response lost after upload'))
      .mockResolvedValueOnce(new Response('', { status: 409 }));
    const created = await saveLibraryToDrive('token_123', initial.library, null, mockFetch, 0);
    expect(created.fileId).toBe('file_abc');
    expect(String(mockFetch.mock.calls[1]![0])).toContain('/generateIds?count=1&space=appDataFolder');
    const createInit = mockFetch.mock.calls[2]![1]!;
    expect(mockFetch.mock.calls[3]![1]?.body).toBe(createInit.body);
    expect(String(createInit.body)).toContain('"id":"file_abc"');
    expect(createInit.method).toBe('POST');
    expect(String(createInit.body)).toContain('"parents":["appDataFolder"]');

    // 3. Updating existing library uses PATCH
    mockFetch.mockResolvedValueOnce(Response.json({ id: 'file_abc' }));
    const updated = await saveLibraryToDrive('token_123', initial.library, 'file_abc', mockFetch);
    expect(updated.fileId).toBe('file_abc');
    expect(mockFetch.mock.calls[4]![1]!.method).toBe('PATCH');

    // 4. Expired token throws DriveAuthExpiredError
    mockFetch.mockResolvedValueOnce(new Response('Unauthorized', { status: 401 }));
    await expect(loadLibraryFromDrive('expired_tok', mockFetch, 0)).rejects.toBeInstanceOf(DriveAuthExpiredError);
  });

  it('offers to reconnect when Google grants sign-in without the Drive permission', async () => {
    const request = vi.fn<typeof fetch>().mockResolvedValue(Response.json({
      error: { message: 'Request had insufficient authentication scopes.' },
    }, { status: 403 }));
    await expect(loadLibraryFromDrive('missing-scope', request, 0)).rejects.toThrow(/allow access to Oversaid/);
    expect(request).toHaveBeenCalledTimes(1);
  });

  it('retries transient 503 Drive errors and recreates the appDataFolder file on 404 PATCH', async () => {
    const mockFetch = vi.fn<typeof fetch>();
    const lib = createDefaultLibrary('2026-11-27T12:00:00Z');

    // Transient 503 on list succeeds on retry
    mockFetch
      .mockResolvedValueOnce(new Response('Temporarily unavailable', { status: 503 }))
      .mockResolvedValueOnce(Response.json({ files: [] }));
    const loaded = await loadLibraryFromDrive('token_123', mockFetch, 0);
    expect(loaded.fileId).toBeNull();
    expect(mockFetch).toHaveBeenCalledTimes(2);

    // 404 on PATCH (deleted on another device) seamlessly falls back to multipart POST recreate
    mockFetch
      .mockResolvedValueOnce(new Response('Not found', { status: 404 }))
      .mockResolvedValueOnce(Response.json({ ids: ['file_recreated'] }))
      .mockResolvedValueOnce(Response.json({ id: 'file_recreated' }));
    const saved = await saveLibraryToDrive('token_123', lib, 'stale_file_id', mockFetch, 0);
    expect(saved.fileId).toBe('file_recreated');
    expect(mockFetch.mock.calls[2]![1]!.method).toBe('PATCH');
    expect(mockFetch.mock.calls[4]![1]!.method).toBe('POST');

    // Timestamp-free content signature stays identical across different updatedAt ticks (no sync loops)
    const sample = [
      { id: 'w1', sourceId: 'E1', localLabel: 'First', text: 'Same post.', suppliedDate: '2025-09', selected: true },
    ];
    const libT1 = updateAliasWritings(lib, lib.activeAliasId, sample, '2026-11-29T10:00:00Z');
    const libT2 = updateAliasWritings(lib, lib.activeAliasId, sample, '2026-11-29T10:05:00Z');
    expect(computeLibraryContentSignature(libT1.aliases)).toBe(computeLibraryContentSignature(libT2.aliases));
    const libChanged = updateAliasWritings(
      lib,
      lib.activeAliasId,
      [{ ...sample[0]!, selected: false }],
      '2026-11-29T10:05:00Z',
    );
    expect(computeLibraryContentSignature(libChanged.aliases)).not.toBe(
      computeLibraryContentSignature(libT1.aliases),
    );
  });
});
