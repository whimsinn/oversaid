import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DriveWriter } from '../driveWriter';
import { ACCOUNT_RUN_LIMIT } from '../runHistory';
import { mergeAccountChanges } from '../mergeAccount';
import {
  addAliasToLibrary,
  aliasToExcerpts,
  computeLibraryContentSignature,
  createDefaultLibrary,
  DriveAuthExpiredError,
  DriveWriteUnconfirmedError,
  excerptsToSavedWritings,
  forgetDriveBody,
  loadLibraryFromDrive,
  parseLibraryJson,
  removeAliasFromLibrary,
  saveLibraryToDrive,
  updateAliasWritings,
  type OversaidDriveLibrary,
} from '../driveLibrary';

describe('Google Drive appDataFolder alias library', () => {
  beforeEach(forgetDriveBody);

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
  it('keeps a typed date whole, and shortens only a timestamp', () => {
    const dates = ['September 2025', 'the winter before last', '2025-09-30T23:10:00Z', '2025-09-30', ''];
    const library = parseLibraryJson({ version: 1, aliases: [{ writings: dates.map((suppliedDate, i) => ({ text: `Post ${i}`, suppliedDate })) }] });
    expect(library.aliases[0]!.writings.map(w => w.suppliedDate)).toEqual(['September 2025', 'the winter before last', '2025-09-30', '2025-09-30', '']);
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
  it('waits longer only when text, dates or labels are all that changed since the last save', async () => {
    const post = { id: 'p1', text: 'First', suppliedDate: '', localLabel: 'Post', excluded: false, updatedAt: '' };
    const base = { ...createDefaultLibrary(), runs: [] };
    const withPosts = (...writings: typeof post[]) => ({ ...base, aliases: [{ ...base.aliases[0]!, writings }] });
    const saved = withPosts(post, { ...post, id: 'p2' });
    const delay = (library: OversaidDriveLibrary) => new DriveWriter('token', 'file', saved).autosaveDelay(library);
    const rest = saved.aliases[0]!.writings[1]!;
    expect(delay(saved)).toBeNull();
    for (const patch of [{ text: 'Edited' }, { suppliedDate: '2026' }, { localLabel: 'New' }]) {
      expect(delay(withPosts({ ...post, ...patch }, rest))).toBe(3000);
    }
    for (const quick of [
      withPosts(post), withPosts(rest, post), withPosts(post, rest, { ...post, id: 'p3' }),
      withPosts({ ...post, id: 'other' }, rest), withPosts({ ...post, excluded: true }, rest),
      addAliasToLibrary(saved, 'Work'), { ...saved, aliases: [{ ...saved.aliases[0]!, name: 'Renamed' }] },
      { ...saved, activeAliasId: 'other' }, { ...saved, runs: [] }, { ...saved, saveRuns: false },
      { ...saved, runsClearedAt: '2026-12-01T00:00:00Z' },
    ]) expect(delay(quick)).toBe(800);
    expect(new DriveWriter('token', null, null).autosaveDelay(saved)).toBe(800);

    // An alias that is not open can be removed or replaced without changing activeAliasId.
    const closed = { ...saved.aliases[0]!, id: 'closed' };
    const two = { ...saved, aliases: [...saved.aliases, closed] };
    for (const aliases of [saved.aliases, [...saved.aliases, { ...closed, id: 'replaced' }]]) {
      expect(new DriveWriter('token', 'file', two).autosaveDelay({ ...two, aliases })).toBe(800);
    }
  });
  it('stays quick after a failed save, a new sign-in or a return from Google until a save succeeds', async () => {
    const saved = createDefaultLibrary();
    const typed = (text: string) => updateAliasWritings(saved, saved.activeAliasId,
      [{ id: 'p1', sourceId: 'p1', text, localLabel: '', suppliedDate: '', selected: true }]);
    const base = typed('First');
    const upload = vi.fn().mockResolvedValue({ fileId: 'file' }).mockRejectedValueOnce(new Error('offline'));
    const writer = new DriveWriter('token', 'file', base, upload);
    expect(writer.autosaveDelay(typed('Edited'))).toBe(3000);
    await expect(writer.save(typed('Edited'))).rejects.toThrow('offline');
    expect(writer.autosaveDelay(typed('Edited more'))).toBe(800);

    expect(DriveWriter.resume('token', writer.checkpoint()).autosaveDelay(typed('Edited more'))).toBe(800);

    // The retry has not succeeded yet, so typing during it stays quick too.
    const retry = writer.save(typed('Edited more'));
    expect(writer.autosaveDelay(typed('Edited again'))).toBe(800);
    await retry;
    expect(writer.autosaveDelay(typed('Edited again'))).toBe(3000);
    writer.reconnect('new-token');
    expect(writer.autosaveDelay(typed('Edited again'))).toBe(800);
  });
  it('stays quick to undo a change that Drive has, or may have, received', async () => {
    const base = createDefaultLibrary();
    const added = addAliasToLibrary(base, 'Work');
    const undone = { ...base };
    let finish!: (result: { fileId: string }) => void;
    const running = new DriveWriter('token', 'file', base, () => new Promise(resolve => { finish = resolve; }));
    const save = running.save(added);
    await Promise.resolve();
    expect(running.autosaveDelay(undone)).toBe(800);
    finish({ fileId: 'file' });
    await save;
    expect(running.autosaveDelay(undone)).toBe(800);

    const lost = new DriveWriter('token', 'file', base, async () => { throw new DriveWriteUnconfirmedError('file', null); });
    await expect(lost.save(added)).rejects.toThrow();
    const reconnected = DriveWriter.resume('token', lost.checkpoint());
    expect(reconnected.autosaveDelay(undone)).toBe(800);
  });

  it('keeps which posts are left out, and saves no field of a post beyond the allowed ones', () => {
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
    const saved = excerptsToSavedWritings(excerpts.map((e) => ({ ...e, privateNote: 'SECRET' })));
    expect(saved.map((w) => w.excluded)).toEqual([false, true]);
    for (const w of saved) expect(Object.keys(w).sort()).toEqual(['excluded', 'id', 'localLabel', 'suppliedDate', 'text', 'updatedAt']);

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

  it('retries when Drive limits the request rate, and explains it without Google’s wording', async () => {
    const limited = (reason: string) => Response.json({ error: { message: 'User Rate Limit Exceeded', errors: [{ reason }] } }, { status: 403 });
    const request = vi.fn<typeof fetch>().mockResolvedValueOnce(limited('userRateLimitExceeded'))
      .mockResolvedValueOnce(limited('rateLimitExceeded')).mockResolvedValueOnce(Response.json({ id: 'file' }));
    await expect(saveLibraryToDrive('token', createDefaultLibrary(), 'file', request, 0)).resolves.toEqual({ fileId: 'file' });
    request.mockImplementation(async () => limited('rateLimitExceeded'));
    await expect(saveLibraryToDrive('token', createDefaultLibrary(), 'file', request, 0)).rejects.toThrow(/Google Drive is busy/);
    expect(request).toHaveBeenCalledTimes(6);
  });

  it('keeps posts another device added to an alias whose first upload lost its reply', () => {
    const post = (id: string) => ({ id, sourceId: 'E1', text: id, localLabel: 'Post', suppliedDate: '', selected: true });
    const base = createDefaultLibrary();
    const uploaded = addAliasToLibrary(base, 'Trip');
    const trip = uploaded.activeAliasId;
    const remote = updateAliasWritings(uploaded, trip, [post('phone')]);
    const local = updateAliasWritings(uploaded, trip, [post('laptop')]);
    const merged = mergeAccountChanges(uploaded, local, mergeAccountChanges(base, local, remote));
    expect(merged.aliases.find(a => a.id === trip)!.writings.map(w => w.id)).toEqual(['phone', 'laptop']);
  });

  it('remembers when all runs were deleted, so an older tab cannot bring them back', () => {
    const run = (id: string, sentAt: string) => ({ id, alias: 'Pen name', sentAt, version: 1, post: id,
      earlierPostCount: 0, status: 'received' as const, ratings: [] });
    const base = createDefaultLibrary();
    const cleared = parseLibraryJson({ ...base, runs: [], runsClearedAt: '2026-12-02T00:00:00.000Z' }, true);
    const olderTab = { ...base, runs: [run('old', '2026-12-01T00:00:00.000Z'), run('new', '2026-12-03T00:00:00.000Z')] };
    const merged = mergeAccountChanges(base, olderTab, cleared);
    expect(merged.runs!.map(r => r.id)).toEqual(['new']);
    expect(merged.runsClearedAt).toBe(cleared.runsClearedAt);
    // A damaged stamp must not hide every run, and a backup file cannot carry one in.
    expect(parseLibraryJson({ ...base, runsClearedAt: 'yesterday' }, true)).not.toHaveProperty('runsClearedAt');
    expect(parseLibraryJson(cleared)).not.toHaveProperty('runsClearedAt');
  });

  it('does not reread aliases that nobody changed', () => {
    const base = createDefaultLibrary();
    const untouched = Object.assign({ ...base.aliases[0]!, id: 'untouched' }, { toJSON() { throw new Error('read again'); } });
    const before = { ...base, aliases: [...base.aliases, untouched] };
    expect(() => mergeAccountChanges(before, addAliasToLibrary(before, 'New'), before)).not.toThrow();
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
