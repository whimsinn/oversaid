import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../App';
import * as hybridService from '../ai/hybridService';
import type { CloudReviewResult, LocalProposal, PublicSnapshot, ReviewTopic } from '../domain/types';
import { cloudReading, localProposal, mockReadyRuntimes, type LocalParams } from '../test/appRuntime';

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
const click = (name: string | RegExp) => act(async () => { fireEvent.click(button(name)); });
const type = (label: string | RegExp, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
const field = () => screen.getByLabelText<HTMLTextAreaElement>('Draft post text');
const preview = () => screen.getByTestId('cloud-boundary-preview');
const row = (text: string) => within(preview()).getByText(text).closest('button')!;
const sent = (): PublicSnapshot => vi.mocked(hybridService.runApprovedCloudReview).mock.lastCall![0].snapshot;
const sentPosts = () => sent().excerpts.map((e) => e.text);

/** Replaces one phrase of the draft. */
function edit(params: LocalParams, originalText: string, replacementText: string): Partial<LocalProposal> {
  const start = params.snapshot.candidateText.indexOf(originalText);
  return { outcome: 'proposed_change', edits: [{ id: 'e1', originalText, replacementText, rationale: '', category: 'remove_clue',
    start, end: start + originalText.length, accepted: true }] };
}

async function write(draft: string, posts: string[] = [], note = '') {
  await act(async () => { render(<App />); });
  type('Draft post text', draft);
  if (posts.length > 0) {
    await click('Import earlier posts');
    await click('Paste posts');
    type('Bulk paste earlier posts', posts.join('\n\n'));
    await click(`Import ${posts.length}`);
    await click(/^Done/);
  }
  if (note) {
    await click(/^(Add what to keep private|add private concerns)$/);
    await addNote(note);
    await click(/^Done/);
  }
}

async function addNote(note: string) {
  type('Anything the editor should know privately?', note);
  await act(async () => { fireEvent.keyDown(screen.getByLabelText('Anything the editor should know privately?'), { key: 'Enter' }); });
}

const POSTS = ['Soup and a puzzle.', 'The library closes early.', 'Insulin refill took three days.'];

describe('What a review sends', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    sessionStorage.clear();
    window.history.replaceState(null, '', '/#/workspace');
    mockReadyRuntimes();
    vi.mocked(hybridService.runLocalPrivateEdit).mockReset().mockImplementation(async (p) => localProposal(p));
    vi.mocked(hybridService.runApprovedCloudReview).mockReset().mockImplementation(async (p) => cloudReading(p));
  });

  it('keeps a post out that was unchecked before going back to the draft', async () => {
    await write('A quiet question.', POSTS);
    await click(/^Check/);
    expect(preview()).toHaveTextContent('This post and all 3 earlier posts');
    fireEvent.click(row(POSTS[1]!));
    await click('Review details');
    expect(preview()).toHaveTextContent('Earlier posts you left out1');
    await click(/^Back to draft/);

    type('Draft post text', 'A quieter question.');
    await click(/^Check/);
    expect(within(preview()).queryByText(POSTS[1]!)).toBeNull();
    await click(/^Send/);
    expect(sentPosts()).toEqual([POSTS[0], POSTS[2]]);
  });

  it('keeps the open suggestion when a post is unchecked in the preview', async () => {
    vi.mocked(hybridService.runLocalPrivateEdit).mockImplementation(async (p) => localProposal(p, edit(p, 'quiet', 'short')));
    await write('A quiet question.', POSTS);
    await click(/^Check/);
    await click('Check again');
    fireEvent.click(row(POSTS[0]!));
    await click(/^Back to draft/);
    expect(screen.getByTestId('visible-post-preview')).toHaveTextContent('A short question.');
    await click('Check again');
    expect(within(preview()).queryByText(POSTS[0]!)).toBeNull();
  });

  it('offers the failed version again only while its posts are unchanged and still included', async () => {
    vi.mocked(hybridService.runApprovedCloudReview).mockRejectedValueOnce(new Error('App Check failed.'));
    await write('A quiet question.', POSTS);
    await click(/^Check/);
    await click(/^Send/);
    expect(button('Preview the same version again')).toBeInTheDocument();

    await click(/^Earlier posts/);
    fireEvent.click(screen.getByText(POSTS[0]!).closest('button')!);
    await click('Leave out of checks');
    await click(/^Done/);
    expect(screen.queryByRole('button', { name: 'Preview the same version again' })).toBeNull();
    // The writer can still check what the workspace holds now.
    await click('Check again');
    await click(/^Send/);
    expect(sentPosts()).toEqual([POSTS[1], POSTS[2]]);
  });

  it('sends the posts in the same order whatever the private note says', async () => {
    const orders = [];
    for (const note of ['Keep my health condition private', 'Keep my health condition private. Nobody should know about the puzzle']) {
      const topics: ReviewTopic[] = ['health'];
      vi.mocked(hybridService.runLocalPrivateEdit).mockImplementation(async (p) => localProposal(p, { reviewTopics: topics }));
      await write('Is it normal to feel tired?', [...POSTS, 'Free parking near the puzzle shop.'], note);
      await click(/^Check/);
      const shown = [...preview().querySelectorAll('.ws-srow-t')].map((el) => el.textContent);
      await click(/^Send/);
      orders.push({ shown, sent: sent().excerpts.map((e) => e.sourceId) });
      cleanup();
    }
    expect(orders[0]!.shown).not.toEqual(orders[1]!.shown);
    expect(orders.map((o) => o.sent)).toEqual([['E1', 'E2', 'E3', 'E4'], ['E1', 'E2', 'E3', 'E4']]);
  });

  it('does not bring back a topic that the writer removed', async () => {
    vi.mocked(hybridService.runLocalPrivateEdit).mockImplementation(async (p) => localProposal(p, { reviewTopics: ['health'] }));
    await write('Is it normal to feel tired?', [], 'Keep my health condition private');
    await click(/^Check/);
    await click('Review details');
    fireEvent.click(button('Remove health hint'));
    await click(/^Send/);
    expect(sent().reviewTopics).toBeUndefined();
    await click('Check again');
    expect(preview()).not.toHaveTextContent('Checks for clues about');
    await click(/^Back to draft/);

    // A new concern asks the question anew.
    await click('health');
    await addNote('Hide my workplace');
    await click(/^Done/);
    await click('Check again');
    expect(preview()).toHaveTextContent('Checks for clues about health and employer');
  });

  it('still offers the on-device edit after a keep-out is added to a reviewed post', async () => {
    const draft = 'Mark waits at the tram stop.';
    const start = draft.indexOf('the tram stop');
    vi.mocked(hybridService.runApprovedCloudReview).mockImplementation(async (p) => cloudReading(p, {
      attributes: [{ topic: 'location', level: 'elevated' }],
      findings: [{ id: 'f1', topic: 'location', title: '', summary: '', whatCandidateAdds: '', necessaryAssumptions: '',
        citations: [{ sourceId: 'CANDIDATE', exactQuote: 'the tram stop', verified: true, matchStart: start, matchEnd: start + 13 }] }],
    } as unknown as Partial<CloudReviewResult>));
    await write(draft, [], 'Keep my location private');
    await click(/^Check/);
    await click(/^Send/);
    const offered = () => screen.queryByRole('button', { name: 'Suggest an edit on this device' });
    await click(/^location/);
    await addNote('Keep out: Mark');
    await click(/^Done/);
    expect(offered()).toBeInTheDocument();
    expect(screen.queryByText(/Changed since cloud review/)).toBeNull();

    // Gemini has not been asked about a new kind of concern, so that does need another review.
    await click(/^location/);
    await addNote('Hide my workplace');
    await click(/^Done/);
    expect(offered()).toBeNull();
    expect(screen.getByText(/Changed since cloud review/)).toBeInTheDocument();
  });

  it('offers Undo after a review too', async () => {
    await write('A quiet question.');
    await click(/^Check/);
    await click(/^Send/);
    expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull();
    type('Draft post text', 'Oops, pasted over it.');
    await act(async () => { field().focus(); field().blur(); });
    await click('Undo');
    expect(field()).toHaveValue('A quiet question.');
  });

  it('takes away the offer to keep selected words when Undo replaces the draft', async () => {
    await write('I moved to Berlin last year.');
    await act(async () => { fireEvent.blur(field()); });
    type('Draft post text', 'We both moved to the city last year.');
    await act(async () => { fireEvent.blur(field()); });
    act(() => { field().focus(); field().setSelectionRange(17, 25); fireEvent.select(field()); });
    expect(button('Keep these words')).toBeInTheDocument();
    // A click on Undo takes focus from the draft.
    act(() => field().blur());
    await click('Undo');
    expect(field()).toHaveValue('I moved to Berlin last year.');
    expect(screen.queryByRole('button', { name: 'Keep these words' })).toBeNull();
  });

  it('copies the suggestion on Ctrl+C only, not with Shift or Alt', async () => {
    const writeText = vi.fn(async () => {});
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
    vi.mocked(hybridService.runLocalPrivateEdit).mockImplementation(async (p) => localProposal(p, edit(p, 'quiet', 'short')));
    await write('A quiet question.');
    await click(/^Check/);
    const press = async (keys: object) => {
      let untouched = true;
      await act(async () => { untouched = fireEvent.keyDown(document.body, { ctrlKey: true, ...keys }); });
      return untouched;
    };
    expect(await press({ key: 'C', shiftKey: true })).toBe(true);
    expect(await press({ key: 'c', altKey: true })).toBe(true);
    expect(writeText).not.toHaveBeenCalled();
    expect(field()).toHaveValue('A quiet question.');
    expect(await press({ key: 'c' })).toBe(false);
    expect(writeText).toHaveBeenCalledWith('A short question.');
  });

  it('counts one earlier post as one post while the review runs', async () => {
    vi.mocked(hybridService.runApprovedCloudReview).mockImplementation(() => new Promise(() => {}));
    await write('A quiet question.', [POSTS[0]!]);
    await click(/^Check/);
    await click(/^Send/);
    expect(document.querySelector('.ws-prog-n')).toHaveTextContent(/^1 post$/);
  });

  it('counts the earlier posts that hold a private phrase, and shows them', async () => {
    await write('A walk with Dana.', [...POSTS, 'Dinner with Dana.', 'Dana moved.', 'Dana’s cat.'], 'Keep out: Dana');
    await click(/^Check/);
    const warning = () => screen.getByRole('alert');
    expect(warning()).toHaveTextContent('still appears in this post and 3 earlier posts.');
    const shown = () => [...preview().querySelectorAll('.ws-srow-t')].map((el) => el.textContent).sort();
    await click('Show those posts');
    expect(shown()).toEqual(['Dana moved.', 'Dana’s cat.', 'Dinner with Dana.']);
    fireEvent.click(row('Dana moved.'));
    expect(warning()).toHaveTextContent('still appears in this post and 2 earlier posts.');
    expect(shown()).toHaveLength(3);
    await click('Leave out 2 matching');
    expect(warning()).toHaveTextContent('still appears in this post. Check');
    await click('Show all posts');
    expect(shown().length).toBeGreaterThan(3);
    await click(/^Send/);
    expect(sentPosts()).toEqual(POSTS);
  });
});
