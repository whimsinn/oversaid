import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../App';
import * as hybridService from '../ai/hybridService';
import { localProposal, mockReadyRuntimes } from '../test/appRuntime';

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
const draft = () => screen.getByLabelText<HTMLTextAreaElement>('Draft post text');
const settle = (ms = 50) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
/** A browser clicks what has focus. fireEvent alone leaves focus where it was. */
const press = async (el: HTMLElement) => { act(() => el.focus()); fireEvent.click(el); await settle(); };
const escape = async () => { fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' }); await settle(); };
const preview = () => screen.queryByTestId('cloud-boundary-preview');
const writeText = vi.fn(async () => {});

/** jsdom has no modal dialogs. This is the part of the browser's behaviour that focus depends on. */
function nativeDialogs() {
  const openers = new WeakMap<HTMLDialogElement, Element | null>();
  HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) {
    openers.set(this, document.activeElement);
    this.open = true;
    this.querySelector<HTMLElement>('button')?.focus();
  };
  HTMLDialogElement.prototype.close = function (this: HTMLDialogElement) {
    this.open = false;
    const opener = openers.get(this);
    if (this.isConnected && opener instanceof HTMLElement) opener.focus();
  };
}

describe('Focus, shortcuts and announcements', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    sessionStorage.clear();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'requestAnimationFrame', 'cancelAnimationFrame'] });
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
    mockReadyRuntimes();
    vi.mocked(hybridService.runLocalPrivateEdit).mockImplementation(async p => localProposal(p));
  });
  afterEach(() => {
    vi.useRealTimers();
    Reflect.deleteProperty(HTMLDialogElement.prototype, 'showModal');
    Reflect.deleteProperty(HTMLDialogElement.prototype, 'close');
  });

  async function open(text = '') {
    window.history.replaceState(null, '', '/#/workspace');
    await act(async () => { render(<App />); });
    if (text) fireEvent.change(draft(), { target: { value: text } });
    await settle(600);
  }

  it('moves to the approval heading, and back to the draft, saying so in one lasting region', async () => {
    await open('Waiting at the tram stop.');
    const region = screen.getByRole('status');
    act(() => { draft().focus(); draft().setSelectionRange(7, 7); fireEvent.select(draft()); });
    await press(button(/^Check/));
    expect(document.activeElement).toHaveTextContent('Send to Gemini?');
    expect(preview()).toContainElement(document.activeElement as HTMLElement);
    expect(screen.getByRole('status')).toBe(region);
    expect(region).toHaveTextContent(/nothing has been sent/i);
    await escape();
    expect(preview()).toBeNull();
    expect(draft()).toHaveFocus();
    expect(draft().selectionStart).toBe(7);
    expect(region).not.toHaveTextContent(/nothing has been sent/i);
  });

  it('returns to the draft when a panel closes, unless something else has focus', async () => {
    await open('Hello.');
    await press(button('Add what to keep private'));
    await escape();
    expect(draft()).toHaveFocus();
    await press(button('Import earlier posts'));
    expect(document.activeElement).toContainElement(button('Paste posts'));
    expect(document.body).not.toHaveFocus();
    await press(button(/^Done/));
    expect(draft()).toHaveFocus();
    const token = button('Add what to keep private');
    await press(token);
    act(() => button('Examples').focus());
    fireEvent.click(button(/^Done/));
    await settle();
    expect(button('Examples')).toHaveFocus();
  });

  it('closes a panel on the first click on Done, with the unfinished line kept', async () => {
    await open('Hello.');
    await press(button('Add what to keep private'));
    const line = screen.getByLabelText('Anything the editor should know privately?');
    act(() => line.focus());
    fireEvent.change(line, { target: { value: 'my street' } });
    // A press that moved focus would save the line and push the button from under the pointer.
    expect(fireEvent.mouseDown(button(/^Done/))).toBe(false);
    fireEvent.click(button(/^Done/));
    await settle();
    expect(screen.queryByRole('button', { name: /^Done/ })).toBeNull();
    expect(button('location')).toBeInTheDocument();
  });

  it('opens the alias menu on the first click while a private line is unfinished', async () => {
    await open('Hello.');
    await press(button('Add what to keep private'));
    const alias = button('new alias');
    expect(fireEvent.mouseDown(alias)).toBe(false);
    fireEvent.click(alias);
    await settle();
    // An open menu gives focus back to its button, which needs the press to land there.
    expect(fireEvent.mouseDown(alias)).toBe(true);
  });

  it('checks from anywhere in the workspace, but not through a panel, menu or dialog', async () => {
    await open('Waiting at the tram stop.');
    const shortcut = async () => { fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Enter', ctrlKey: true }); await settle(); };
    const runs = () => vi.mocked(hybridService.runLocalPrivateEdit).mock.calls.length;
    act(() => (document.activeElement as HTMLElement).blur());

    await press(button('Add what to keep private'));
    await shortcut();
    await escape();
    await press(button('Examples'));
    await shortcut();
    await escape();
    await press(button('new alias'));
    await shortcut();
    await escape();
    expect(runs()).toBe(0);

    act(() => (document.activeElement as HTMLElement).blur());
    fireEvent.keyDown(document.body, { key: 'Enter', ctrlKey: true, repeat: true });
    await settle();
    expect(runs()).toBe(0);
    await shortcut();
    expect(runs()).toBe(1);
    expect(preview()).not.toBeNull();
    expect(hybridService.runApprovedCloudReview).not.toHaveBeenCalled();
  });

  it('leaves Escape to the workspace while the sidebar is a fixed column', async () => {
    await open('Hello.');
    await press(button('Run history'));
    await press(button('Writing archive'));
    act(() => button('Search runs').focus());
    await escape();
    expect(screen.queryByRole('button', { name: /^Done/ })).toBeNull();
    expect(button('Search runs')).toBeInTheDocument();
  });

  it('closes the sidebar on Escape while it covers a small screen', async () => {
    vi.stubGlobal('matchMedia', (query: string) => ({ matches: query === '(max-width: 760px)', media: query, addEventListener() {}, removeEventListener() {} }));
    nativeDialogs();
    try {
      await open('Hello.');
      await press(button('Run history'));
      expect(screen.getByRole('dialog', { name: 'Workspace sidebar' })).toBeInTheDocument();
      act(() => button('Search runs').focus());
      await escape();
      expect(screen.queryByRole('dialog', { name: 'Workspace sidebar' })).toBeNull();
    } finally { vi.unstubAllGlobals(); }
  });

  it('returns focus from a dialog to the control or menu that opened it', async () => {
    nativeDialogs();
    await open('Hello.');
    await press(button('new alias'));
    await press(screen.getByRole('menuitem', { name: 'Clear workspace' }));
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Keep my workspace' }));
    await settle();
    expect(button('new alias')).toHaveFocus();

    await press(button('Examples'));
    await press(screen.getAllByRole('menuitem')[0]!);
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Keep my workspace' }));
    await settle();
    expect(button('Examples')).toHaveFocus();

    await press(button('Examples'));
    await press(screen.getByRole('menuitem', { name: /Blank workspace/ }));
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'New draft' }));
    await settle();
    expect(draft()).toHaveFocus();
  });

  it('moves through the alias and Examples menus with the arrow keys, Home and End', async () => {
    await open('Hello.');
    for (const name of ['new alias', 'Examples']) {
      await press(button(name));
      const items = [...screen.getByRole('menu').querySelectorAll('button:not(:disabled)')];
      const key = (k: string) => fireEvent.keyDown(document.activeElement!, { key: k });
      expect(items[0]).toHaveFocus();
      key('ArrowDown');
      expect(items[1]).toHaveFocus();
      key('End');
      expect(items.at(-1)).toHaveFocus();
      key('ArrowDown');
      expect(items[0]).toHaveFocus();
      key('ArrowUp');
      expect(items.at(-1)).toHaveFocus();
      key('Home');
      expect(items[0]).toHaveFocus();
      await escape();
      expect(button(name)).toHaveFocus();
    }
  });

  it('copies the post from the draft when nothing is selected there', async () => {
    await open('Waiting at the tram stop.');
    await press(button(/^Check/));
    await escape();
    const copyKeys = async () => { fireEvent.keyDown(draft(), { key: 'c', ctrlKey: true }); await settle(); };
    act(() => draft().setSelectionRange(0, 7));
    await copyKeys();
    expect(writeText).not.toHaveBeenCalled();
    act(() => draft().setSelectionRange(3, 3));
    await copyKeys();
    expect(writeText).toHaveBeenLastCalledWith('Waiting at the tram stop.');
  });

  it('returns to the alias button after naming an alias', async () => {
    await open('Hello.');
    await press(button('new alias'));
    await press(button(/^Name this alias/));
    const name = screen.getByPlaceholderText('Alias name (local only)');
    act(() => name.focus());
    fireEvent.change(name, { target: { value: 'nightowl' } });
    fireEvent.submit(name);
    await settle();
    expect(button('nightowl')).toHaveFocus();
  });

  it('keeps offering to save a copied post until the writer edits, saves or dismisses it', async () => {
    await open('Waiting at the tram stop.');
    const offer = () => screen.queryByRole('button', { name: 'Save to earlier posts' });
    vi.mocked(hybridService.runLocalPrivateEdit).mockImplementation(async p => ({
      ...localProposal(p), outcome: 'proposed_change', edits: [{ id: 'e1', originalText: 'the tram stop', replacementText: 'a stop',
        rationale: '', category: 'remove_clue', start: 11, end: 24, accepted: true }],
    }));
    const checkAndCopy = async () => {
      fireEvent.change(draft(), { target: { value: 'Waiting at the tram stop.' } });
      await settle(600);
      await press(button(/^Check/));
      // The edits hide the draft field, so the panel that explains them has focus.
      expect(screen.getByRole('region', { name: 'Check results' }).closest('.ws-panel')).toHaveFocus();
      await press(button(/^Copy/));
      expect(writeText).toHaveBeenLastCalledWith('Waiting at a stop.');
      await settle(10_000);
      expect(draft()).toHaveFocus();
      expect(offer()).toBeInTheDocument();
    };
    await checkAndCopy();
    fireEvent.click(button('Dismiss'));
    expect(offer()).toBeNull();
    await checkAndCopy();
    fireEvent.change(draft(), { target: { value: 'Waiting at a stop!' } });
    expect(offer()).toBeNull();
    await checkAndCopy();
    fireEvent.click(offer()!);
    expect(offer()).toBeNull();
    expect(button('Earlier posts (1)')).toBeInTheDocument();
  });
});
