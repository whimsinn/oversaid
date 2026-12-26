import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../App';
import * as hybridService from '../ai/hybridService';
import * as drive from '../storage/driveLibrary';
import { localProposal, mockReadyRuntimes } from '../test/appRuntime';

vi.mock('../storage/driveLibrary', async (importOriginal) => ({
  ...await importOriginal<typeof import('../storage/driveLibrary')>(),
  isDriveAuthConfigured: () => true,
  returningDriveAccount: vi.fn().mockResolvedValue(null),
  finishDriveRedirect: vi.fn(),
  rememberDriveConnection: vi.fn(),
  signOutGoogleDrive: vi.fn().mockResolvedValue(undefined),
  signInWithGoogleDrive: vi.fn(),
  loadLibraryFromDrive: vi.fn(),
  saveLibraryToDrive: vi.fn(),
}));

vi.mock('../ai/hybridService', async (importOriginal) => ({
  ...await importOriginal<typeof import('../ai/hybridService')>(),
  checkLocalRuntimeStatus: vi.fn(),
  runLocalPrivateEdit: vi.fn(),
  runApprovedCloudReview: vi.fn(),
}));

vi.mock('../ai/cloudConfig', async (importOriginal) => ({
  ...await importOriginal<typeof import('../ai/cloudConfig')>(),
  getCloudRuntimeStatus: vi.fn(),
}));

const button = (name: string | RegExp) => screen.getByRole('button', { name });
const item = (name: string | RegExp) => screen.getByRole('menuitem', { name });
const type = (label: string | RegExp, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
const settle = (ms = 0) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const savedLibraries = () => vi.mocked(drive.saveLibraryToDrive).mock.calls.map(([, library]) => library);
const postsIn = (library: drive.OversaidDriveLibrary) =>
  Object.fromEntries(library.aliases.map((alias) => [alias.name, alias.writings.map((w) => w.text)]));

function libraryWith(posts: Record<string, string[]>): drive.OversaidDriveLibrary {
  const names = Object.keys(posts);
  const now = '2026-01-01T00:00:00.000Z';
  return {
    version: 1,
    activeAliasId: `alias_${names[0]}`,
    updatedAt: now,
    aliases: names.map((name) => ({
      id: `alias_${name}`,
      name,
      updatedAt: now,
      writings: posts[name]!.map((text, i) => ({
        id: `${name}_${i}`, text, suppliedDate: '', localLabel: `Earlier post ${i + 1}`, excluded: false, updatedAt: now,
      })),
    })),
  };
}

/** jsdom has no clipboard. */
Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async () => {} } });

async function open() {
  window.history.replaceState(null, '', '/#/workspace');
  await act(async () => { render(<App />); });
}

async function connect(library = drive.createDefaultLibrary(), fileId: string | null = 'file') {
  vi.mocked(drive.signInWithGoogleDrive).mockResolvedValue({
    uid: 'writer', displayName: 'Writer', email: null, accessToken: 'token',
  });
  vi.mocked(drive.loadLibraryFromDrive).mockResolvedValueOnce({ library, fileId });
  vi.mocked(drive.saveLibraryToDrive).mockResolvedValue({ fileId: 'file' });
  await open();
  fireEvent.click(button('new alias'));
  await act(async () => { fireEvent.click(item(/Sync with Google Drive/)); });
}

async function importLibrary(library: drive.OversaidDriveLibrary) {
  const file = new File([JSON.stringify(library)], 'oversaid-earlier-posts.json', { type: 'application/json' });
  const input = document.querySelector<HTMLInputElement>('.ws-alias-wrap input[type="file"]')!;
  await act(async () => { fireEvent.change(input, { target: { files: [file] } }); });
  await settle();
}

function addPost(text: string) {
  fireEvent.click(screen.queryByRole('button', { name: 'Import earlier posts' }) ?? button(/^Earlier posts/));
  fireEvent.click(screen.queryByRole('button', { name: 'Add one post' }) ?? button('+ Add'));
  type('Text of new earlier post', text);
  fireEvent.click(button('Add post'));
  fireEvent.click(button(/^Done/));
}

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  sessionStorage.clear();
  mockReadyRuntimes();
});

describe('Earlier posts are never lost without asking', () => {
  const setup = () => [process.env.TZ, URL, URL.createObjectURL, URL.revokeObjectURL];
  const atStart = setup();
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => {
    vi.useRealTimers();
    // A time zone or stand-in left behind would change the tests that follow.
    expect(setup()).toEqual(atStart);
  });

  it('saves this tab again when Sync now finds that the Drive file is gone', async () => {
    await connect(libraryWith({ Work: ['First day back.'] }));
    vi.mocked(drive.loadLibraryFromDrive).mockResolvedValueOnce({ fileId: null, library: drive.createDefaultLibrary() });
    fireEvent.click(button('Work'));
    await act(async () => { fireEvent.click(item('Sync now')); });
    await settle(1000);
    expect(button('Earlier posts (1)')).toBeInTheDocument();
    expect(savedLibraries().map(postsIn)).toEqual([{ Work: ['First day back.'] }]);
    expect(vi.mocked(drive.saveLibraryToDrive).mock.lastCall![2]).toBeNull();
    fireEvent.click(button('Work'));
    expect(screen.getByText('Earlier posts saved to Drive.')).toBeInTheDocument();
  });

  it.each([
    ['a new account', drive.createDefaultLibrary(), null, { 'midnight baker': ['Rye today.'] }],
    ['an account with an empty alias', libraryWith({ Work: [] }), 'file', { Work: [], 'midnight baker': ['Rye today.'] }],
  ])('files a guest’s posts under the name they chose when they connect %s', async (_, library, fileId, expected) => {
    await open();
    fireEvent.click(button('new alias'));
    fireEvent.click(button(/Name this alias/));
    fireEvent.change(screen.getByPlaceholderText('Alias name (local only)'), { target: { value: 'midnight baker' } });
    fireEvent.click(button('Save'));
    addPost('Rye today.');
    vi.mocked(drive.signInWithGoogleDrive).mockResolvedValue({ uid: 'writer', displayName: 'Writer', email: null, accessToken: 'token' });
    vi.mocked(drive.loadLibraryFromDrive).mockResolvedValueOnce({ library, fileId });
    vi.mocked(drive.saveLibraryToDrive).mockResolvedValue({ fileId: 'file' });
    fireEvent.click(button('midnight baker'));
    await act(async () => { fireEvent.click(item(/Sync with Google Drive/)); });
    await settle(1000);
    expect(postsIn(savedLibraries().at(-1)!)).toEqual(expected);
    expect(button('midnight baker')).toBeInTheDocument();
  });

  it('asks before deleting an alias that holds posts', async () => {
    await connect(libraryWith({ Work: ['First day back.'], Garden: ['Tomatoes are in.', 'Slugs again.'], Empty: [] }));
    fireEvent.click(button('Work'));
    fireEvent.click(button('Delete alias Garden'));
    const dialog = screen.getByRole('dialog', { name: /Garden/ });
    expect(dialog).toHaveTextContent('2 earlier posts');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Keep alias' }));
    await settle(1000);
    expect(savedLibraries()).toEqual([]);

    fireEvent.click(button('Work'));
    fireEvent.click(button('Delete alias Garden'));
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Delete alias' }));
    await settle(1000);
    expect(Object.keys(postsIn(savedLibraries().at(-1)!))).toEqual(['Work', 'Empty']);

    // Nothing to lose, nothing to ask.
    fireEvent.click(button('Work'));
    fireEvent.click(button('Delete alias Empty'));
    expect(screen.queryByRole('dialog')).toBeNull();
    await settle(1000);
    expect(Object.keys(postsIn(savedLibraries().at(-1)!))).toEqual(['Work']);
  });

  it('adds an imported library to the aliases already here', async () => {
    await connect(libraryWith({ Work: ['First day back.'], Garden: ['Tomatoes are in.'] }));
    const backup = libraryWith({ Garden: ['Tomatoes are in.'], Work: ['An older first day.'], Kitchen: ['Bread again.'] });
    await importLibrary({ ...backup, activeAliasId: 'alias_Kitchen' });
    await settle(1000);
    expect(button('Kitchen')).toBeInTheDocument();
    expect(postsIn(savedLibraries().at(-1)!)).toEqual({
      Work: ['First day back.'],
      Garden: ['Tomatoes are in.'],
      'Work (imported)': ['An older first day.'],
      Kitchen: ['Bread again.'],
    });
  });

  it('keeps the posts already in the tab when a guest imports a library', async () => {
    await open();
    addPost('Typed before the import.');
    await importLibrary(libraryWith({ Kitchen: ['Bread again.'] }));
    expect(button('Earlier posts (1)')).toBeInTheDocument();
    fireEvent.click(button('Kitchen'));
    fireEvent.click(item(/Temporary alias.*1 post/));
    fireEvent.click(button('Earlier posts (1)'));
    expect(screen.getByText('Typed before the import.')).toBeInTheDocument();
  });

  it('imports into an empty tab without leaving an empty alias behind', async () => {
    await open();
    await importLibrary(libraryWith({ Kitchen: ['Bread again.'] }));
    fireEvent.click(button('Kitchen'));
    expect(screen.getAllByRole('menuitem', { name: /posts?$/ })).toHaveLength(1);
  });

  it('keeps a guest’s imported aliases when an example is replaced with a blank workspace', async () => {
    await open();
    await importLibrary(libraryWith({ Kitchen: ['Bread again.'], Work: ['First day back.'] }));
    fireEvent.click(button('Examples'));
    fireEvent.click(screen.getAllByRole('menuitem')[0]!);
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Replace with example' }));
    fireEvent.click(button('Examples'));
    fireEvent.click(item(/Blank workspace/));
    fireEvent.click(within(screen.getByRole('dialog', { name: 'Start a new draft?' })).getByRole('button', { name: 'New draft' }));
    expect(button('Earlier posts (1)')).toBeInTheDocument();
    fireEvent.click(button('Kitchen'));
    expect(item(/Work.*1 post/)).toBeInTheDocument();
  });

  it('saves a copied post to Drive after the workspace was cleared', async () => {
    await connect(libraryWith({ Work: ['First day back.'] }));
    fireEvent.click(button('Clear workspace'));
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Clear workspace' }));
    type('Draft post text', 'Published just now.');
    vi.mocked(hybridService.runLocalPrivateEdit).mockImplementationOnce(async (p) => ({
      ...localProposal(p), outcome: 'proposed_change',
      edits: [{ id: 'e1', originalText: 'just now', replacementText: 'today', rationale: '', category: 'remove_clue', start: 10, end: 18, accepted: true }],
    }));
    await act(async () => { fireEvent.click(button(/^Check/)); });
    await settle();
    await act(async () => { fireEvent.click(button(/^Copy/)); });
    fireEvent.click(button('Save to earlier posts'));
    await settle(1000);
    const saved = savedLibraries().at(-1);
    expect(saved && Object.values(postsIn(saved)).flat()).toEqual(['First day back.', 'Published today.']);
  });

  it('dates a saved post by the writer’s own calendar day', async () => {
    vi.stubEnv('TZ', 'America/Los_Angeles');
    vi.setSystemTime(new Date('2026-12-23T03:30:00Z'));
    try {
      await open();
      type('Draft post text', 'Evening walk.');
      vi.mocked(hybridService.runLocalPrivateEdit).mockImplementationOnce(async (p) => ({
        ...localProposal(p), outcome: 'proposed_change',
        edits: [{ id: 'e1', originalText: 'Evening', replacementText: 'Late', rationale: '', category: 'remove_clue', start: 0, end: 7, accepted: true }],
      }));
      await act(async () => { fireEvent.click(button(/^Check/)); });
      await settle();
      await act(async () => { fireEvent.click(button(/^Copy/)); });
      fireEvent.click(button('Save to earlier posts'));
      fireEvent.click(button('Earlier posts (1)'));
      fireEvent.click(button(/Late walk/));
      expect(screen.getByLabelText('Date of earlier post E1')).toHaveValue('2026-12-22');
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('keeps unfinished posts and concerns when Escape closes their panel', async () => {
    await open();
    fireEvent.click(button('Add what to keep private'));
    const concern = screen.getByLabelText('Anything the editor should know privately?');
    concern.focus();
    fireEvent.change(concern, { target: { value: 'my street' } });
    fireEvent.keyDown(concern, { key: 'Escape' });
    expect(screen.queryByLabelText('Anything the editor should know privately?')).toBeNull();
    expect(button('location')).toBeInTheDocument();

    fireEvent.click(button('Import earlier posts'));
    fireEvent.click(button('Add one post'));
    const post = screen.getByLabelText('Text of new earlier post');
    fireEvent.change(post, { target: { value: 'Half a thought' } });
    fireEvent.keyDown(post, { key: 'Escape' });
    fireEvent.click(button('Import earlier posts'));
    expect(screen.getByLabelText('Text of new earlier post')).toHaveValue('Half a thought');
  });

  it('leaves the panel open when Escape only closes an input method’s suggestions', async () => {
    await open();
    fireEvent.click(button('Add what to keep private'));
    const concern = screen.getByLabelText('Anything the editor should know privately?');
    fireEvent.change(concern, { target: { value: 'とうきょう' } });
    fireEvent.keyDown(concern, { key: 'Enter', isComposing: true });
    fireEvent.keyDown(concern, { key: 'Escape', isComposing: true });
    expect(screen.getByLabelText('Anything the editor should know privately?')).toHaveValue('とうきょう');
  });

  it('empties the paste box after an import that creates an alias', async () => {
    await connect(libraryWith({ Work: ['First day back.'] }));
    fireEvent.click(button('Clear workspace'));
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Clear workspace' }));
    fireEvent.click(button('Import earlier posts'));
    fireEvent.click(button('Paste posts'));
    type('Bulk paste earlier posts', 'One post.\n\nAnother post.');
    fireEvent.click(button('Import 2'));
    expect(screen.queryByLabelText('Bulk paste earlier posts')).toBeNull();
    await settle(1000);
    expect(Object.values(postsIn(savedLibraries().at(-1)!)).flat()).toEqual(['First day back.', 'One post.', 'Another post.']);
  });

  it('gives the browser time to read an export, and says so when there is nothing to export', async () => {
    const create = vi.fn(() => 'blob:export');
    const revoke = vi.fn();
    vi.stubGlobal('URL', class extends URL { static createObjectURL = create; static revokeObjectURL = revoke; });
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    try {
      await open();
      fireEvent.click(button('new alias'));
      fireEvent.click(item(/Export earlier posts/));
      expect(click).not.toHaveBeenCalled();
      expect(screen.getByText('There are no earlier posts to export.')).toBeInTheDocument();
      addPost('Worth keeping.');
      fireEvent.click(button('new alias'));
      fireEvent.click(item(/Export earlier posts/));
      expect(click).toHaveBeenCalledTimes(1);
      expect(revoke).not.toHaveBeenCalled();
      await settle(120_000);
      expect(revoke).toHaveBeenCalledWith('blob:export');
    } finally {
      click.mockRestore();
      vi.unstubAllGlobals();
    }
  });
});

describe('Working on a draft while a check runs', () => {
  it('does not open the send preview when the writer stops a second check', async () => {
    vi.mocked(hybridService.runLocalPrivateEdit).mockImplementationOnce(async (p) => localProposal(p));
    await open();
    await waitFor(() => expect(screen.getByText(/On-device Gemini Nano ready/i)).toBeInTheDocument());
    type('Draft post text', 'Morning walk.');
    await act(async () => { fireEvent.click(button(/^Check/)); });
    expect(await screen.findByRole('button', { name: /^Send/ })).toBeInTheDocument();
    fireEvent.click(button(/Back to draft/));

    vi.mocked(hybridService.runLocalPrivateEdit).mockImplementationOnce(() => new Promise(() => {}));
    await act(async () => { fireEvent.click(button(/^Check/)); });
    await act(async () => { fireEvent.click(button(/^Stop/)); });
    expect(screen.queryByRole('button', { name: /^Send/ })).toBeNull();
  });

  it('keeps one version for words typed while Gemini is reading', async () => {
    vi.mocked(hybridService.runLocalPrivateEdit).mockImplementationOnce(async (p) => localProposal(p));
    vi.mocked(hybridService.runApprovedCloudReview).mockImplementationOnce((p) => {
      p.onDispatch?.();
      return new Promise(() => {});
    });
    await open();
    await waitFor(() => expect(screen.getByText(/On-device Gemini Nano ready/i)).toBeInTheDocument());
    const text = 'Morning walk.';
    type('Draft post text', text);
    await act(async () => { fireEvent.click(button(/^Check/)); });
    await act(async () => { fireEvent.click(await screen.findByRole('button', { name: /^Send/ })); });
    const version = () => Number(/^version (\d+)$/.exec(screen.getByText(/^version \d+$/).textContent!)![1]);
    const sent = version();
    const more = ' Then home.';
    expect(button(/^Stop/)).toBeInTheDocument();
    for (let i = 1; i <= more.length; i += 1) type('Draft post text', text + more.slice(0, i));
    await act(async () => { fireEvent.blur(screen.getByLabelText('Draft post text')); });
    expect(screen.getByLabelText('Draft post text')).toHaveValue(text + more);
    expect(version()).toBeLessThanOrEqual(sent + 2);
  });
});
