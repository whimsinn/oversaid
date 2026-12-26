import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../App';
import * as cloudConfig from '../ai/cloudConfig';
import * as hybridService from '../ai/hybridService';
import { cloudReading } from '../test/appRuntime';

vi.mock('../ai/hybridService', async (importOriginal) => ({
  ...await importOriginal<typeof import('../ai/hybridService')>(),
  checkLocalRuntimeStatus: vi.fn(),
  runApprovedCloudReview: vi.fn(),
}));
vi.mock('../ai/cloudConfig', async (importOriginal) => ({
  ...await importOriginal<typeof import('../ai/cloudConfig')>(),
  getCloudRuntimeStatus: vi.fn(),
}));

const KEY = 'sk-test-abcdef1234';
const send = vi.mocked(hybridService.runApprovedCloudReview);
const fetchMock = vi.fn<typeof fetch>();
const button = (name: string | RegExp) => screen.getByRole('button', { name });
const click = (name: string | RegExp) => act(async () => { fireEvent.click(button(name)); });
const type = (label: string | RegExp, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const settings = () => screen.getByRole('dialog', { name: 'Settings' });
const preview = () => screen.getByTestId('cloud-boundary-preview');

/** The main button: "Check" on a draft, "Check again" beside a result. The line under the editor has a "Check again" of its own. */
const check = () => act(async () => {
  fireEvent.click(screen.getAllByRole('button', { name: /^Check/ }).find((b) => b.classList.contains('ws-btn'))!);
});

async function open() {
  await act(async () => { render(<App />); });
}
async function review(text: string) {
  type('Draft post text', text);
  await check();
  await click(/^Send/);
}
async function openSettings() {
  await click(/^Account menu/);
  await act(async () => { fireEvent.click(screen.getByRole('menuitem', { name: 'Settings' })); });
}
async function saveKey(provider = 'OpenAI') {
  await click(new RegExp(`^${provider}`));
  type(`${provider} API key`, KEY);
  await click('Save key');
  await waitFor(() => expect(screen.getByLabelText('Model')).toBeInTheDocument());
}

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  window.history.replaceState(null, '', '/#/workspace');
  vi.mocked(hybridService.checkLocalRuntimeStatus).mockResolvedValue({
    availability: 'unavailable', downloadProgress: null, detail: '', browserUserAgent: '', chromeVersion: null,
  });
  vi.mocked(cloudConfig.getCloudRuntimeStatus).mockReturnValue({
    configured: true, billingTier: 'free', detail: 'Not set up.',
  });
  send.mockReset().mockImplementation(async (p) => cloudReading(p));
  fetchMock.mockReset().mockImplementation(async () => new Response(JSON.stringify({ data: [{ id: 'gpt-6.2-sol' }, { id: 'gpt-6-luna' }] })));
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => { vi.unstubAllGlobals(); });

describe('Free reviews', () => {
  it('allows two, then offers an API key or an upgrade and keeps the preview', async () => {
    await open();
    await review('One quiet question.');
    await review('Two quiet questions.');
    type('Draft post text', 'Three quiet questions.');
    await check();
    expect(preview()).toHaveTextContent('No free reviews left.');
    await click(/^Send/);
    expect(send).toHaveBeenCalledTimes(2);

    const popup = screen.getByRole('dialog', { name: /used your 2 free reviews/ });
    fireEvent.click(within(popup).getByRole('button', { name: /^Upgrade/ }));
    expect(popup).toHaveTextContent('Three quiet questions.');
    expect(popup).toHaveTextContent('Paid plans are still being built.');
    await act(async () => { fireEvent.click(within(popup).getByRole('button', { name: /^Use API key/ })); });
    expect(within(settings()).getByLabelText('Use your own API key')).toHaveFocus();

    await saveKey();
    await click('Back to your post');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(preview()).toHaveTextContent('Send to OpenAI?');
    await click(/^Send/);
    expect(send).toHaveBeenCalledTimes(3);
    expect(send.mock.lastCall![0]).toMatchObject({ own: { key: KEY, reader: { provider: 'openai', model: 'gpt-6.2-sol' } } });
    expect(send.mock.lastCall![0].snapshot.candidateText).toBe('Three quiet questions.');
  });

  it('gives a free review back when it failed, but not when it was stopped after sending', async () => {
    await open();
    send.mockImplementationOnce(async (p) => { p.onDispatch?.(); throw new Error('Gemini is busy.'); });
    await review('One quiet question.');
    expect(localStorage.getItem('oversaid.free-reviews.v1')).toBe('0');

    send.mockImplementationOnce((p) => { p.onDispatch?.(); return new Promise(() => {}); });
    await review('Two quiet questions.');
    await act(async () => { fireEvent.keyDown(window, { key: 'Escape' }); });
    expect(screen.getByText('Review stopped. The approved version may already have been sent.')).toBeInTheDocument();
    expect(localStorage.getItem('oversaid.free-reviews.v1')).toBe('1');
  });

  it('opens the upgrade note from the account menu', async () => {
    await open();
    await click(/^Account menu/);
    await act(async () => { fireEvent.click(screen.getByRole('menuitem', { name: /^Upgrade plan/ })); });
    expect(screen.getByRole('dialog', { name: /Upgrading isn’t ready yet/ })).toBeInTheDocument();
    await click(/^Use API key/);
    expect(within(settings()).getByLabelText('Use your own API key')).toHaveFocus();
    // No post is waiting, so there is nothing to go back to.
    await saveKey();
    expect(screen.queryByRole('button', { name: 'Back to your post' })).toBeNull();
  });
});

describe('The cloud model setting', () => {
  it('checks a key, switches models, and names the reader everywhere', async () => {
    await open();
    await openSettings();
    expect(fetchMock).not.toHaveBeenCalled();
    await saveKey();
    expect(screen.getByLabelText('Model')).toHaveFocus();
    expect(settings()).toHaveTextContent('key ending in 1234');
    expect(settings().textContent).not.toContain(KEY);
    type('Model', 'gpt-6-luna');
    await act(async () => { fireEvent.click(within(settings()).getByRole('checkbox', { name: /Save future reviews/ })); });
    fireEvent.click(within(settings()).getByRole('button', { name: 'Close' }));

    type('Draft post text', 'A quiet question.');
    await check();
    await click('Review details');
    expect(preview()).toHaveTextContent('with your API key, under their terms');
    expect(preview()).toHaveTextContent('gpt-6-luna');
    expect(preview().textContent).not.toMatch(/Gemini|Google/);
    await click(/^Send/);
    // An own key uses no free review, and the key is in no saved run.
    expect(localStorage.getItem('oversaid.free-reviews.v1')).toBeNull();
    const runs = Object.keys(localStorage).filter((k) => k.includes('/run/')).map((k) => localStorage.getItem(k)!);
    expect(runs).toHaveLength(1);
    expect(runs[0]).toContain('OpenAI · gpt-6-luna');
    expect(runs[0]).not.toContain(KEY);
  });

  it('keeps a refused key out and leaves reviews with the included model', async () => {
    fetchMock.mockImplementation(async () => new Response('{}', { status: 401 }));
    await open();
    await openSettings();
    await click(/^Anthropic/);
    expect(settings()).toHaveTextContent('Until you save it, reviews still go to Gemini.');
    type('Anthropic API key', KEY);
    await click('Save key');
    expect(within(settings()).getByRole('alert')).toHaveTextContent('Anthropic did not accept this API key.');
    expect(JSON.stringify(localStorage)).not.toContain(KEY);
  });

  it('finds the provider from the key, and asks when it cannot', async () => {
    await open();
    await openSettings();
    type('Use your own API key', KEY);
    await click('Save key');
    expect(within(settings()).getByRole('alert')).toHaveTextContent('Choose whose key this is');
    expect(fetchMock).not.toHaveBeenCalled();

    // The next key is not taken for the last one's owner.
    type('Use your own API key', 'gsk_abcdef1234');
    type('Groq API key', KEY);
    expect(screen.getByLabelText('Use your own API key')).toHaveValue(KEY);

    // A wrong pick never sends one provider's key to another.
    await click(/^Mistral/);
    type('Mistral API key', 'sk-ant-abcdef1234');
    expect(button(/^Anthropic/)).toHaveAttribute('aria-pressed', 'true');
    await click('Save key');
    await waitFor(() => expect(screen.getByLabelText('Model')).toBeInTheDocument());
    expect(fetchMock.mock.calls.map(([url]) => new URL(String(url)).hostname)).toEqual(['api.anthropic.com']);

    // Both stay usable, and a click moves between them.
    const readers = within(screen.getByRole('radiogroup', { name: 'Who reads your reviews' })).getAllByRole('radio');
    expect(readers).toHaveLength(2);
    expect(readers[1]).toBeChecked();
    fireEvent.click(readers[0]!);
    expect(readers[0]).toBeChecked();
  });

  it('can keep a key the browser was not able to check, and forgets a removed one', async () => {
    fetchMock.mockRejectedValue(new TypeError('Failed to fetch'));
    await open();
    await openSettings();
    await click(/^OpenAI/);
    type('OpenAI API key', KEY);
    await click('Save key');
    await click('Save without checking');
    expect(settings()).toHaveTextContent('ending in 1234');
    type('Model', 'other-model');
    type('Model ID', 'gpt-custom');
    await click('Use model');
    expect(screen.getByLabelText('Model')).toHaveValue('gpt-custom');

    await click('Remove key');
    expect(screen.getByLabelText(/API key$/)).toHaveFocus();
    expect(JSON.stringify(localStorage)).not.toContain(KEY);
    expect(screen.getByLabelText(/API key$/)).toHaveValue('');
  });

  /** Holds each model list until the test answers it. */
  function holdLists() {
    const answers: ((ids: string[]) => Promise<void>)[] = [];
    fetchMock.mockImplementation((_url, init) => new Promise((resolve, reject) => {
      init?.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')));
      answers.push((ids) => act(async () => { resolve(new Response(JSON.stringify({ data: ids.map((id) => ({ id })) }))); }));
    }));
    return answers;
  }
  const stored = () => JSON.parse(localStorage.getItem('oversaid.cloud.v1') ?? '{"providers":{}}');

  it('keeps a model chosen while the list refreshes', async () => {
    await open();
    await openSettings();
    await saveKey();
    const answers = holdLists();
    await click('Refresh models');
    type('Model', 'gpt-6-luna');
    await answers[0]!(['gpt-6.2-sol', 'gpt-6-luna', 'gpt-7']);
    expect(settings()).toHaveTextContent('3 models available.');
    expect(screen.getByLabelText('Model')).toHaveValue('gpt-6-luna');
    expect(stored().providers.openai).toMatchObject({ key: KEY, model: 'gpt-6-luna' });
    expect(stored().providers.openai.models).toHaveLength(3);
  });

  it('never saves a key that was replaced during its check', async () => {
    await open();
    await openSettings();
    const answers = holdLists();
    type('Use your own API key', 'sk-ant-first-bbbb');
    await click('Save key');
    expect(button('Checking…')).toBeDisabled();
    type('Anthropic API key', 'sk-ant-second-cccc');
    await answers[0]!(['claude-a']);
    expect(stored().providers).toEqual({});
    expect(screen.getByLabelText('Anthropic API key')).toHaveValue('sk-ant-second-cccc');
    await click('Save key');
    await answers[1]!(['claude-a']);
    expect(stored()).toMatchObject({ active: 'anthropic', providers: { anthropic: { key: 'sk-ant-second-cccc' } } });
  });

  it('never saves a key for a provider the writer moved away from during its check', async () => {
    await open();
    await openSettings();
    const answers = holdLists();
    await click(/^OpenAI/);
    type('OpenAI API key', KEY);
    await click('Save key');
    await click(/^Mistral/);
    await answers[0]!(['gpt-6-luna']);
    expect(stored().providers).toEqual({});
    expect(screen.getByLabelText('Mistral API key')).toHaveValue(KEY);
    expect(button('Save key')).toBeEnabled();
  });

  it('keeps a failed refresh with its own provider and offers no unchecked save for it', async () => {
    await open();
    await openSettings();
    await saveKey();
    let fail = () => {};
    fetchMock.mockImplementation(() => new Promise((_, reject) => { fail = () => reject(new TypeError('Failed to fetch')); }));
    type('Add another API key', 'sk-ant-typed-cccc');
    await click('Refresh models');
    expect(button('Loading models…')).toBeDisabled();
    expect(button('Save key')).toBeDisabled();
    await act(async () => fail());
    const alert = within(settings()).getByRole('alert');
    expect(alert).toHaveTextContent('OpenAI did not answer.');
    expect(alert.closest('form')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Save without checking' })).toBeNull();
    expect(Object.keys(stored().providers)).toEqual(['openai']);

    // The key's own failed check still offers it.
    await click('Save key');
    await act(async () => fail());
    expect(within(settings()).getByRole('alert')).toHaveTextContent('Anthropic did not answer.');
    expect(button('Save without checking')).toBeInTheDocument();
    // A later problem with the saved provider's model does not.
    type('Model', 'other-model');
    type('Model ID', 'two words');
    await click('Use model');
    const modelAlert = within(settings()).getByRole('alert');
    expect(modelAlert).toHaveTextContent('Enter a model ID');
    expect(modelAlert.closest('.reader-key')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Save without checking' })).toBeNull();

    await click('Save key');
    await act(async () => fail());
    await click('Save without checking');
    expect(stored()).toMatchObject({ active: 'anthropic', providers: { anthropic: { key: 'sk-ant-typed-cccc' } } });
  });

  it('says so when Save key is pressed without a key', async () => {
    await open();
    await openSettings();
    await click('Save key');
    expect(within(settings()).getByRole('alert')).toHaveTextContent('Paste an API key first.');
  });

  it('works on an installation without a model of its own', async () => {
    vi.mocked(cloudConfig.getCloudRuntimeStatus).mockReturnValue({
      configured: false, billingTier: 'free', detail: 'Not set up.',
    });
    await open();
    type('Draft post text', 'A quiet question.');
    await check();
    expect(button(/^Send/)).toBeDisabled();
    await click('Use your own API key');
    await saveKey();
    fireEvent.click(within(settings()).getByRole('button', { name: 'Close' }));
    await click(/^Send/);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('says how hard the model thinks only where Oversaid asks for it', async () => {
    await open();
    await click('Import earlier posts');
    await click('Paste posts');
    type('Bulk paste earlier posts', Array.from({ length: 11 }, (_, i) => `Fictional post ${i}.`).join('\n\n'));
    await click('Import 11');
    await click(/^Done/);
    type('Draft post text', 'A quiet question.');
    await check();
    await click('Review details');
    expect(preview()).toHaveTextContent('all 11 earlier posts');
    expect(preview()).toHaveTextContent('Gemini Helium · High thinking');

    const choose = async (provider: string, body: unknown) => {
      fetchMock.mockImplementation(async () => new Response(JSON.stringify(body)));
      await openSettings();
      await saveKey(provider);
      fireEvent.click(within(settings()).getByRole('button', { name: 'Close' }));
    };
    await choose('OpenAI', { data: [{ id: 'gpt-6.2-sol' }] });
    expect(preview()).toHaveTextContent('gpt-6.2-sol · High thinking');
    await choose('Groq', { data: [{ id: 'openai/gpt-oss-120b' }] });
    expect(preview()).toHaveTextContent('openai/gpt-oss-120b');
    expect(preview()).not.toHaveTextContent('thinking');
  });

  async function previewSixPosts() {
    fetchMock.mockImplementation(async () => new Response(JSON.stringify({ data: [{ id: 'openai/gpt-oss-120b', context_window: 8_192 }] })));
    await open();
    await click('Import earlier posts');
    await click('Paste posts');
    type('Bulk paste earlier posts', Array.from({ length: 6 }, (_, i) => `Post ${i} ${'soup '.repeat(400)}`).join('\n\n'));
    await click('Import 6');
    await click(/^Done/);
    type('Draft post text', 'A quiet question.');
    await check();
    expect(preview()).toHaveTextContent('all 6 earlier posts');
  }

  it('requires a fresh preview if the new model cannot fit an exact retry', async () => {
    await previewSixPosts();
    send.mockImplementationOnce(async (p) => { p.onDispatch?.(); throw new Error('Gemini is busy.'); });
    await click(/^Send/);
    await click('Preview the same version again');
    expect(button(/^Send/)).toBeEnabled();
    await openSettings();
    await saveKey('Groq');
    fireEvent.click(within(settings()).getByRole('button', { name: 'Close' }));

    expect(button(/^Send/)).toBeDisabled();
    expect(preview()).toHaveTextContent('This post and 6 earlier posts');
    fireEvent.keyDown(preview(), { key: 'Enter', ctrlKey: true });
    await click('Preview current draft');
    expect(send).toHaveBeenCalledTimes(1);
    expect(preview()).toHaveTextContent('This post and 3 of 6 earlier posts');
    await click(/^Send/);
    expect(send.mock.lastCall![0].snapshot.excerpts).toHaveLength(3);
  });

  it('moves posts out of the send when the chosen model reads less', async () => {
    await previewSixPosts();
    await openSettings();
    await saveKey('Groq');
    fireEvent.click(within(settings()).getByRole('button', { name: 'Close' }));
    expect(preview()).toHaveTextContent('This post and 3 of 6 earlier posts');
    await click(/^Send/);
    expect(send.mock.lastCall![0].snapshot.excerpts).toHaveLength(3);
    expect(screen.queryByText(/Changed since cloud review/)).toBeNull();
  });

  it.each([3, 6])('notices new posts after a model that reads more took all %i', async (count) => {
    fetchMock.mockImplementation(async () => new Response(JSON.stringify({ data: [
      { id: 'openai/gpt-oss-120b', context_window: 8_192 }, { id: 'reads-everything', context_window: 1_000_000 }] })));
    const importPosts = async (posts: string[]) => {
      await click('Paste multiple');
      type('Bulk paste earlier posts', posts.join('\n\n'));
      await click(`Import ${posts.length}`);
      await click(/^Done/);
    };
    await open();
    await openSettings();
    await saveKey('Groq');
    fireEvent.click(within(settings()).getByRole('button', { name: 'Close' }));
    await click('Import earlier posts');
    await importPosts(Array.from({ length: count }, (_, i) => `Post ${i} ${'soup '.repeat(400)}`));
    type('Draft post text', 'A quiet question.');
    await check();
    await openSettings();
    type('Model', 'reads-everything');
    fireEvent.click(within(settings()).getByRole('button', { name: 'Close' }));
    if (count > 3) await click(/^\+ Add from/);
    for (let i = 3; i < count; i++) fireEvent.click(within(preview()).getAllByRole('button', { name: /\+ Add$/ })[0]!);
    await click(/^Send/);
    expect(send.mock.lastCall![0].snapshot.excerpts).toHaveLength(count);
    expect(screen.queryByText(/Changed since cloud review/)).toBeNull();

    await click(/^Earlier posts/);
    await importPosts([`I live at 5 Elm Street. ${'soup '.repeat(400)}`, 'Another new post.']);
    expect(screen.getByText(/Changed since cloud review/)).toBeInTheDocument();
  });

  it('keeps a review current when the model reads less than the whole archive', async () => {
    fetchMock.mockImplementation(async () => new Response(JSON.stringify({ data: [
      { id: 'openai/gpt-oss-120b', context_window: 8_192 }, { id: 'reads-everything', context_window: 1_000_000 }] })));
    await open();
    await openSettings();
    await saveKey('Groq');
    fireEvent.click(within(settings()).getByRole('button', { name: 'Close' }));
    await click('Import earlier posts');
    await click('Paste posts');
    type('Bulk paste earlier posts', Array.from({ length: 6 }, (_, i) => `Post ${i} ${'soup '.repeat(400)}`).join('\n\n'));
    await click('Import 6');
    await click(/^Done/);

    // A send that fails, and its retry with a model that could take every post, count as unchanged too.
    send.mockImplementationOnce(async (p) => { p.onDispatch?.(); throw new Error('Groq is busy.'); });
    await review('A quiet question.');
    expect(screen.getByText(/Your draft is unchanged/)).toBeInTheDocument();
    await openSettings();
    type('Model', 'reads-everything');
    fireEvent.click(within(settings()).getByRole('button', { name: 'Close' }));
    expect(screen.getByText(/Your draft is unchanged/)).toBeInTheDocument();
    await click('Preview the same version again');
    await click(/^Send/);
    expect(send).toHaveBeenCalledTimes(2);
    expect(send.mock.lastCall![0].snapshot.excerpts).toHaveLength(3);
    expect(JSON.stringify(send.mock.lastCall![0].snapshot)).not.toContain('maxChars');
    expect(screen.queryByText(/Changed since cloud review/)).toBeNull();

    type('Draft post text', 'A louder question.');
    expect(screen.getByText(/Changed since cloud review/)).toBeInTheDocument();
  });
});

describe('The run history setting', () => {
  it('clears a storage error once the next try works', async () => {
    await open();
    await openSettings();
    const box = within(settings()).getByRole('checkbox', { name: /Save future reviews/ });
    const full = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new DOMException('Full', 'QuotaExceededError'); });
    await act(async () => { fireEvent.click(box); });
    full.mockRestore();
    expect(within(settings()).getByRole('alert')).toHaveTextContent('Could not change the browser history setting.');
    expect(box).not.toBeChecked();
    await act(async () => { fireEvent.click(box); });
    expect(box).toBeChecked();
    expect(within(settings()).queryByRole('alert')).toBeNull();
  });

  it('clears a storage error once the saved runs are deleted', async () => {
    localStorage.setItem('oversaid.history.v1.guest/run/damaged', '{}');
    await open();
    await openSettings();
    const full = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new DOMException('Full', 'QuotaExceededError'); });
    await act(async () => { fireEvent.click(within(settings()).getByRole('checkbox', { name: /Save future reviews/ })); });
    full.mockRestore();
    expect(within(settings()).getByRole('alert')).toBeInTheDocument();
    await click('Delete saved history');
    await click('Delete all runs');
    expect(localStorage.getItem('oversaid.history.v1.guest/run/damaged')).toBeNull();
    expect(within(settings()).queryByRole('alert')).toBeNull();
  });
});
