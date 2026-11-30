import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../App';
import { StrictMode } from 'react';
import { takeSignInReturn } from '../storage/signInReturn';
import * as hybridService from '../ai/hybridService';
import * as firebaseClient from '../ai/firebaseClient';
import * as drive from '../storage/driveLibrary';
import * as evaluation from '../eval/runner';
import type { LocalProposal } from '../domain/types';
import { buildCloudReviewPayload } from '../domain/boundary';
import { buildCloudReaderUserPrompt } from '../ai/schemas';
import { largeArchiveExample } from '../test/largeArchiveExample';

const fixtures = vi.hoisted(() => ({ includeLargeArchive: false }));
vi.mock('../domain/examples', async importOriginal => {
  const actual = await importOriginal<typeof import('../domain/examples')>();
  return {
    ...actual,
    get FICTIONAL_EXAMPLES() {
      return fixtures.includeLargeArchive ? [...actual.FICTIONAL_EXAMPLES, largeArchiveExample] : actual.FICTIONAL_EXAMPLES;
    },
  };
});

vi.mock('../eval/runner', async importOriginal => ({
  ...await importOriginal<typeof import('../eval/runner')>(),
  runSingleEvaluationWorkflow: vi.fn(),
}));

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

vi.mock('../ai/hybridService', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../ai/hybridService')>();
  return {
    ...actual,
    checkLocalRuntimeStatus: vi.fn(),
    downloadLocalModel: vi.fn(),
    runLocalPrivateEdit: vi.fn(),
    runApprovedCloudReview: vi.fn(),
  };
});

vi.mock('../ai/firebaseClient', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../ai/firebaseClient')>();
  return { ...actual, getCloudRuntimeStatus: vi.fn() };
});

const ORIGINAL =
  "I think a guy from my building has been timing my commute home. Three nights this week he's been waiting at the tram stop when I get off, then walking the whole way back behind me. I can't tell if we just keep catching the same ride or if I'm being paranoid. Would you say something to management or am I overreacting?";
const CLAUSE = 'the tram stop';
const SWAP = 'the transit stop';
const REVISED = ORIGINAL.replace(CLAUSE, SWAP);

function liveRuntimes() {
  vi.mocked(hybridService.checkLocalRuntimeStatus).mockResolvedValue({
    availability: 'available',
    downloadProgress: 1,
    contextWindowTokens: 9216,
    detail: 'On-device Gemini Nano is ready.',
    browserUserAgent: 'Chrome/158.0.0.0',
    chromeVersion: '158.0.0.0',
  });
  vi.mocked(firebaseClient.getCloudRuntimeStatus).mockReturnValue({
    configured: true,
    appCheckConfigured: true,
    appCheckProvider: 'recaptcha-v3',
    requestedModel: 'gemini-3.8-flash',
    billingTier: 'free',
    detail: 'Ready via Firebase AI Logic (gemini-3.8-flash) with App Check.',
  });
}

function readyProposal(params: Parameters<typeof hybridService.runLocalPrivateEdit>[0]): LocalProposal {
  return { ...housingProposal(params), origin: params.origin, outcome: 'no_change', edits: [], reviewTopics: [] };
}

function housingProposal(params: Parameters<typeof hybridService.runLocalPrivateEdit>[0]): LocalProposal {
  return {
    proposalId: 'prop_ui_1',
    requestId: params.requestId,
    sessionGeneration: params.sessionGeneration,
    origin: 'local_preparation',
    linkedCloudReviewId: null,
    snapshot: params.snapshot,
    privateContextRevision: params.privateContextRevision,
    inferenceSource: 'ON_DEVICE',
    observedModel: 'Gemini Nano',
    coverageLabel: '3 selected excerpts included.',
    outcome: 'proposed_change',
    intendedPointReadback: "Ask whether I'm overreacting or should mention this to management.",
    clarificationQuestion: null,
    edits: [
      {
        id: 'e1',
        originalText: CLAUSE,
        replacementText: SWAP,
        rationale: 'With the earlier posts, this narrows New York down to one island.',
        category: 'remove_clue',
        start: ORIGINAL.indexOf(CLAUSE),
        end: ORIGINAL.indexOf(CLAUSE) + CLAUSE.length,
        accepted: true,
      },
    ],
    rejectedEdits: [],
    summary: {
      removed: ['That it is the tram stop'],
      newlyStated: [],
      stillInferable: ['New York and the F train under the river'],
    },
    conflictExplanation: null,
    findingAssessments: [],
    localObservations: [],
    completedAt: new Date().toISOString(),
    elapsedMs: 220,
  };
}

async function openLocalSuggestion() {
  vi.mocked(hybridService.runLocalPrivateEdit).mockImplementationOnce(async p => housingProposal(p));
  const user = userEvent.setup();
  window.history.replaceState(null, '', '/#/workspace');
  render(<App />);
  fireEvent.change(screen.getByLabelText('Draft post text'), { target: { value: ORIGINAL } });
  await user.click(screen.getByRole('button', { name: /^Check/ }));
  expect(await screen.findByTestId('visible-post-preview')).toHaveTextContent(REVISED);
  return user;
}

describe('Oversaid m17 workspace', () => {
  beforeEach(() => {
    fixtures.includeLargeArchive = false;
    vi.clearAllMocks();
    localStorage.clear();
    sessionStorage.clear();
    liveRuntimes();
    window.history.replaceState(null, '', '/');
  });

  it.each(['success', 'cancel', 'error'])('restores the draft and unfinished archive entry after a Google redirect (%s)', async outcome => {
    const session = { uid: 'roundtrip', email: null, displayName: 'Writer', accessToken: 'fresh' };
    vi.mocked(drive.signInWithGoogleDrive).mockImplementationOnce(async (_uid, beforeRedirect) => {
      beforeRedirect!();
      return new Promise(() => {});
    });
    if (outcome === 'error') vi.mocked(drive.finishDriveRedirect).mockRejectedValueOnce(new Error('Google unavailable'));
    else vi.mocked(drive.finishDriveRedirect).mockResolvedValueOnce(outcome === 'success' ? session : null);
    if (outcome === 'success') {
      vi.mocked(drive.loadLibraryFromDrive).mockResolvedValueOnce({ fileId: null, library: drive.createDefaultLibrary() });
    }
    window.history.replaceState(null, '', '/#/workspace');
    const first = render(<App />);
    fireEvent.change(screen.getByLabelText('Draft post text'), { target: { value: 'Unsent fictional draft.' } });
    fireEvent.click(screen.getByRole('button', { name: 'Import earlier posts' }));
    fireEvent.click(screen.getByRole('button', { name: 'Add one post' }));
    fireEvent.change(screen.getByLabelText('Text of new earlier post'), { target: { value: 'An unfinished archive entry.' } });
    fireEvent.click(screen.getByRole('button', { name: 'Connect Google Drive' }));
    const saved = takeSignInReturn();
    expect(saved?.state.candidateText).toBe('Unsent fictional draft.');
    expect(takeSignInReturn()).toBeNull();
    first.unmount();
    await act(async () => { render(<StrictMode><App signInReturn={saved} /></StrictMode>); });
    expect(drive.finishDriveRedirect).toHaveBeenCalledTimes(1);
    expect(screen.getByLabelText('Text of new earlier post')).toHaveValue('An unfinished archive entry.');
    fireEvent.click(screen.getByRole('button', { name: /^Done/ }));
    expect(screen.getByLabelText('Draft post text')).toHaveValue('Unsent fictional draft.');
    expect(drive.rememberDriveConnection).toHaveBeenCalledTimes(outcome === 'success' ? 1 : 0);
    expect(hybridService.runApprovedCloudReview).not.toHaveBeenCalled();
  });

  it('starts a blank post after visiting the untouched example, and resumes a personal draft', async () => {
    const user = userEvent.setup();
    render(<App />);
    await user.click(screen.getByRole('button', { name: 'Open the fictional example' }));
    await user.click(screen.getByRole('button', { name: 'Oversaid: back to the beginning' }));
    await user.click(screen.getByRole('button', { name: 'Start with a blank workspace' }));
    expect(screen.getByLabelText('Draft post text')).toHaveValue('');
    await user.type(screen.getByLabelText('Draft post text'), 'My own draft.');
    await user.click(screen.getByRole('button', { name: 'Oversaid: back to the beginning' }));
    await user.click(screen.getAllByRole('button', { name: 'Return to workspace' })[0]!);
    expect(screen.getByLabelText('Draft post text')).toHaveValue('My own draft.');
  });

  it('keeps a searched archive post editable while replacing its entire text', async () => {
    const user = userEvent.setup();
    render(<App />);
    await user.click(screen.getByRole('button', { name: 'Write a post' }));
    await user.click(screen.getByRole('button', { name: 'Import earlier posts' }));
    await user.click(screen.getByRole('button', { name: 'Add one post' }));
    await user.type(screen.getByLabelText('Text of new earlier post'), 'Morning train');
    await user.click(screen.getByRole('button', { name: 'Add post' }));
    await user.type(screen.getByRole('searchbox', { name: 'Search earlier posts' }), 'train');
    await user.click(screen.getByRole('button', { name: /Morning train/ }));
    const editor = screen.getByLabelText('Text of earlier post E1');
    await user.clear(editor);
    await user.type(editor, 'Evening walk');
    expect(screen.getByLabelText('Text of earlier post E1')).toHaveValue('Evening walk');
    await user.click(screen.getByRole('button', { name: 'Close' }));
    await user.clear(screen.getByRole('searchbox', { name: 'Search earlier posts' }));
    expect(screen.getByRole('button', { name: /Evening walk/ })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /^Done/ }));
    await user.click(screen.getByRole('button', { name: 'Run history' }));
    await user.click(screen.getByRole('button', { name: 'New draft' }));
    expect(screen.queryByRole('dialog', { name: 'Start a new draft?' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Earlier posts (1)' })).toBeInTheDocument();
  });

  it('allows an explicitly approved cloud review after local preparation fails', async () => {
    vi.mocked(hybridService.runLocalPrivateEdit).mockRejectedValueOnce(new Error('Model stopped responding.'));
    const user = userEvent.setup();
    render(<App />);
    await user.click(screen.getByRole('button', { name: 'Write a post' }));
    await user.type(screen.getByLabelText('Draft post text'), 'Morning walk.');
    await user.click(screen.getByRole('button', { name: /^Check/ }));
    await user.click(await screen.findByRole('button', { name: 'Preview cloud review' }));
    expect(screen.getByRole('region', { name: 'Post in this send' })).toHaveTextContent('Morning walk.');
    expect(screen.getByRole('button', { name: /^Send/ })).toBeEnabled();
    expect(hybridService.runApprovedCloudReview).not.toHaveBeenCalled();
  });

  it('offers a labeled scripted review of the fictional example after a service failure', async () => {
    vi.mocked(hybridService.runLocalPrivateEdit).mockImplementation(async p => readyProposal(p));
    vi.mocked(hybridService.runApprovedCloudReview).mockRejectedValueOnce(new Error('Reader unavailable'));
    const user = userEvent.setup();
    render(<App />);
    await user.click(screen.getByRole('button', { name: 'Open the fictional example' }));
    await user.click(screen.getByRole('button', { name: /^Check/ }));
    await user.click(await screen.findByRole('button', { name: /^Send/ }));
    await user.click(await screen.findByRole('button', { name: 'View scripted example' }));
    expect(await screen.findByText('Scripted example review', {}, { timeout: 4000 })).toBeInTheDocument();
    expect(hybridService.runApprovedCloudReview).toHaveBeenCalledTimes(1);
  });

  it('stops scheduling evaluations on leaving and retains the finished run for retry', async () => {
    type Record = Awaited<ReturnType<typeof evaluation.runSingleEvaluationWorkflow>>;
    let finish!: (record: Record) => void;
    vi.mocked(evaluation.runSingleEvaluationWorkflow).mockImplementation(() => new Promise(resolve => { finish = resolve; }));
    const user = userEvent.setup();
    render(<App />);
    await user.click(screen.getByRole('button', { name: 'Evaluation for judges' }));
    await user.click(screen.getByRole('button', { name: 'Run available workflows' }));
    const [testCase, workflowId] = vi.mocked(evaluation.runSingleEvaluationWorkflow).mock.calls[0]!;
    await user.click(screen.getByRole('button', { name: 'Back' }));
    await act(async () => finish({ caseId: testCase.id, workflowId, status: 'failed', error: 'Model busy' } as Record));
    expect(evaluation.runSingleEvaluationWorkflow).toHaveBeenCalledTimes(1);
    await user.click(screen.getByRole('button', { name: 'Evaluation for judges' }));
    expect(screen.getByText('1 of 32 runs recorded')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Retry' }));
    expect(evaluation.runSingleEvaluationWorkflow).toHaveBeenCalledTimes(2);
  });

  it('archives the original post when the writer copies Before', async () => {
    const user = await openLocalSuggestion();
    await user.click(screen.getByRole('button', { name: 'Before' }));
    expect(screen.getByText('0 of 1 suggested edit applied')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /^Copy/ }));
    expect(await navigator.clipboard.readText()).toBe(ORIGINAL);
    await user.click(await screen.findByRole('button', { name: 'Save to earlier posts' }));
    await user.click(screen.getByRole('button', { name: 'Earlier posts (1)' }));
    expect(screen.getByText(ORIGINAL, { selector: '.ws-prow-t' })).toBeInTheDocument();
  });

  it('previews and sends the selected Before version, and keeps the selection when backing out', async () => {
    const user = await openLocalSuggestion();
    await user.click(screen.getByRole('button', { name: 'Before' }));
    await user.click(screen.getByRole('button', { name: 'Check again' }));
    expect(screen.getByRole('region', { name: 'Post in this send' }).textContent).toBe(ORIGINAL);
    await user.click(screen.getByRole('button', { name: /Back to draft/ }));
    expect(screen.getByRole('button', { name: 'Before' })).toHaveAttribute('aria-pressed', 'true');
    await user.click(screen.getByRole('button', { name: 'Check again' }));
    vi.mocked(hybridService.runApprovedCloudReview).mockImplementationOnce(async p => {
      p.onDispatch?.();
      return { requestId: p.requestId, sessionGeneration: p.sessionGeneration, snapshot: p.snapshot,
        reviewId: 'original', requestedModel: 'test', observedModel: 'test', inferenceSource: 'IN_CLOUD',
        coverageLabel: '', findings: [], attributes: [{ topic: 'location', level: 'low' }],
        completedAt: new Date().toISOString(), elapsedMs: 1, rejectedFindingsCount: 0, rejectedReasons: [] };
    });
    await user.click(screen.getByRole('button', { name: /^Send/ }));
    expect(vi.mocked(hybridService.runApprovedCloudReview).mock.lastCall![0].snapshot.candidateText).toBe(ORIGINAL);
    expect(screen.getByLabelText('Draft post text')).toHaveValue(ORIGINAL);
    expect(screen.queryByText(/Changed since cloud review/)).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Run history' }));
    await user.click(within(screen.getByRole('region', { name: 'Run history' })).getByRole('button', { name: /Reviewed/ }));
    const detail = screen.getByRole('dialog', { name: 'Run details' });
    expect(within(detail).getByText('Low', { selector: 'dd' })).toBeInTheDocument();
    expect(Object.keys(localStorage).some(k => k.includes('/run/'))).toBe(false);
  });

  it.each(['stop', 'new draft'])('settles a dispatched review when the writer chooses %s before the provider replies', async action => {
    const user = userEvent.setup();
    let reject!: (reason: Error) => void;
    vi.mocked(hybridService.runLocalPrivateEdit).mockImplementationOnce(async p => readyProposal(p));
    vi.mocked(hybridService.runApprovedCloudReview).mockImplementationOnce(p => {
      p.onDispatch?.();
      return new Promise((_, fail) => { reject = fail; });
    });
    render(<App />);
    await user.click(screen.getByRole('button', { name: 'Open the fictional example' }));
    await user.click(screen.getByRole('button', { name: /^Check/ }));
    await user.click(await screen.findByRole('button', { name: /^Send/ }));
    await user.click(screen.getByRole('button', { name: 'Run history' }));
    const history = screen.getByRole('region', { name: 'Run history' });
    expect(within(history).getByRole('button', { name: /Awaiting reply/ })).toBeInTheDocument();
    if (action === 'stop') await user.click(screen.getByRole('button', { name: /^Stop/ }));
    else {
      await user.click(screen.getByRole('button', { name: 'New draft' }));
      await user.click(within(screen.getByRole('dialog', { name: 'Start a new draft?' })).getByRole('button', { name: 'New draft' }));
    }
    expect(await within(history).findByRole('button', { name: /Outcome unknown/ })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Stop/ })).toBeNull();
    await act(async () => reject(new Error('Late transport failure')));
    expect(screen.queryByText('Late transport failure')).toBeNull();
    expect(screen.queryByText('Review unavailable')).toBeNull();
    if (action === 'new draft') expect(screen.getByLabelText('Draft post text')).toHaveValue('');
  });

  it('opens the original wording for editing from Before', async () => {
    const user = await openLocalSuggestion();
    await user.click(screen.getByRole('button', { name: 'Before' }));
    await user.click(screen.getByRole('button', { name: 'Edit text' }));
    expect(screen.getByLabelText('Draft post text')).toHaveValue(ORIGINAL);
    expect(screen.queryByTestId('visible-post-preview')).toBeNull();
  });

  it('opens the accepted wording for editing from After', async () => {
    const user = await openLocalSuggestion();
    await user.click(screen.getByRole('button', { name: 'Edit text' }));
    expect(screen.getByLabelText('Draft post text')).toHaveValue(REVISED);
  });

  it('retains a restored phrase when a previous clipboard write finishes late', async () => {
    const user = await openLocalSuggestion();
    let finish!: () => void;
    vi.spyOn(navigator.clipboard, 'writeText').mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    await user.click(screen.getByRole('button', { name: /^Copy/ }));
    await user.click(screen.getByRole('button', { name: `Bring back “${CLAUSE}”` }));
    await act(async () => { finish(); });
    expect(screen.getByTestId('visible-post-preview')).toHaveTextContent(ORIGINAL);
    expect(screen.getByText('0 of 1 suggested edit applied')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Save to earlier posts' })).toBeNull();
    await user.click(screen.getByRole('button', { name: `Apply “${SWAP}”` }));
    expect(screen.getByTestId('visible-post-preview')).toHaveTextContent(REVISED);
  });

  it('retains a new post across an immediate alias switch and a connected workspace clear', async () => {
    const library = drive.addAliasToLibrary(drive.createDefaultLibrary(), 'Work');
    vi.mocked(drive.signInWithGoogleDrive).mockResolvedValue({
      uid: 'writer', displayName: 'Writer', email: null, accessToken: 'token',
    });
    vi.mocked(drive.loadLibraryFromDrive).mockResolvedValue({ library, fileId: 'file' });
    vi.mocked(drive.saveLibraryToDrive).mockResolvedValue({ fileId: 'file' });
    vi.useFakeTimers();
    try {
      window.history.replaceState(null, '', '/#/workspace');
      await act(async () => { render(<App />); });
      const button = (name: string | RegExp) => screen.getByRole('button', { name });
      const item = (name: string | RegExp) => screen.getByRole('menuitem', { name });
      fireEvent.click(button('new alias'));
      await act(async () => { fireEvent.click(item(/Sync with Google Drive/)); });
      fireEvent.click(button('Import earlier posts'));
      fireEvent.click(button('Add one post'));
      fireEvent.change(screen.getByLabelText('Text of new earlier post'), { target: { value: 'First day back.' } });
      fireEvent.click(button('Add post'));
      fireEvent.click(button(/Done/));
      fireEvent.click(button('Work'));
      fireEvent.click(item(/Default alias/));
      fireEvent.click(button('Default alias'));
      fireEvent.click(item(/Work.*1 posts?/));
      expect(drive.saveLibraryToDrive).not.toHaveBeenCalled();
      fireEvent.click(button('Work'));
      fireEvent.click(item('Clear workspace'));
      fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Clear workspace' }));
      await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
      const calls = vi.mocked(drive.saveLibraryToDrive).mock.calls;
      expect(calls).toHaveLength(1);
      expect(drive.getActiveAlias(calls[0]![1]).writings.map(w => w.text)).toEqual(['First day back.']);
      fireEvent.click(button('new alias'));
      fireEvent.click(item(/Work.*1 posts?/));
      expect(button('Work')).toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  it('reconnects an expired Drive session without reading stale remote data over pending changes', async () => {
    const library = drive.createDefaultLibrary();
    const session = { uid: 'writer', email: null, displayName: 'Writer', accessToken: 'expired' };
    vi.mocked(drive.signInWithGoogleDrive)
      .mockResolvedValueOnce(session)
      .mockResolvedValueOnce({ ...session, uid: 'other', accessToken: 'other-token' })
      .mockResolvedValueOnce({ ...session, accessToken: 'fresh' });
    vi.mocked(drive.loadLibraryFromDrive).mockResolvedValue({ library, fileId: 'file' });
    vi.mocked(drive.saveLibraryToDrive)
      .mockRejectedValueOnce(new drive.DriveAuthExpiredError())
      .mockResolvedValue({ fileId: 'file' });
    vi.useFakeTimers();
    try {
      window.history.replaceState(null, '', '/#/workspace');
      await act(async () => { render(<App />); });
      const button = (name: string | RegExp) => screen.getByRole('button', { name });
      const item = (name: string | RegExp) => screen.getByRole('menuitem', { name });
      fireEvent.click(button('new alias'));
      await act(async () => { fireEvent.click(item(/Sync with Google Drive/)); });
      fireEvent.click(button('Default alias'));
      fireEvent.click(button('+ New alias'));
      fireEvent.change(screen.getByPlaceholderText('New alias name'), { target: { value: 'Writing' } });
      fireEvent.click(button('Add'));
      await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
      for (const account of ['other', 'writer']) {
        fireEvent.click(button(account === 'other' ? 'Writing' : 'Account menu, Writer'));
        await act(async () => { fireEvent.click(item(account === 'other' ? 'Reconnect Drive' : 'Reconnect Google Drive')); });
        expect(drive.signInWithGoogleDrive).toHaveBeenLastCalledWith('writer', expect.any(Function));
        if (account === 'other') expect(drive.saveLibraryToDrive).toHaveBeenCalledTimes(1);
      }
      await act(async () => { await vi.advanceTimersByTimeAsync(2000); });
      expect(drive.loadLibraryFromDrive).toHaveBeenCalledTimes(1);
      expect(drive.saveLibraryToDrive).toHaveBeenCalledTimes(2);
      expect(drive.saveLibraryToDrive).toHaveBeenLastCalledWith('fresh', expect.objectContaining({
        aliases: [expect.objectContaining({ name: 'Default alias' }), expect.objectContaining({ name: 'Writing' })],
      }), 'file', undefined, undefined, library);
    } finally {
      vi.useRealTimers();
    }
  });

  it.each(['saved', 'failed'])('keeps earlier posts in the original Drive account after a %s sign-out save', async (saveResult) => {
    const library = drive.createDefaultLibrary();
    const first = { uid: 'first', email: null, displayName: 'First', accessToken: 'first-token' };
    const second = { uid: 'second', email: null, displayName: 'Second', accessToken: 'second-token' };
    vi.mocked(drive.signInWithGoogleDrive).mockResolvedValueOnce(first).mockResolvedValue(second);
    vi.mocked(drive.loadLibraryFromDrive).mockResolvedValue({ library, fileId: null });
    if (saveResult === 'failed') {
      vi.mocked(drive.saveLibraryToDrive).mockRejectedValueOnce(new Error('Save failed'));
    } else {
      vi.mocked(drive.saveLibraryToDrive).mockResolvedValueOnce({ fileId: 'first-file' });
    }
    vi.useFakeTimers();
    try {
      window.history.replaceState(null, '', '/#/workspace');
      await act(async () => { render(<App />); });
      const button = (name: string | RegExp) => screen.getByRole('button', { name });
      const item = (name: string | RegExp) => screen.getByRole('menuitem', { name });
      fireEvent.click(button('new alias'));
      await act(async () => { fireEvent.click(item(/Sync with Google Drive/)); });
      fireEvent.click(button('Import earlier posts'));
      fireEvent.click(button('Add one post'));
      fireEvent.change(screen.getByLabelText('Text of new earlier post'), { target: { value: 'First account only.' } });
      fireEvent.click(button('Add post'));
      fireEvent.click(button(/Done/));
      fireEvent.click(button('Default alias'));
      await act(async () => { fireEvent.click(item('Sign out of Drive')); });

      const disconnectedAlias = saveResult === 'failed' ? 'Default alias' : 'new alias';
      fireEvent.click(button(disconnectedAlias));
      await act(async () => { fireEvent.click(item(/Sync with Google Drive/)); });
      fireEvent.click(button(disconnectedAlias));
      expect(screen.getByText(/clear the workspace before connecting a different Google account/i)).toBeInTheDocument();
      await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
      expect(drive.loadLibraryFromDrive).toHaveBeenCalledTimes(1);
      expect(vi.mocked(drive.saveLibraryToDrive).mock.calls.map(([token]) => token)).toEqual(['first-token']);

      fireEvent.click(item('Clear workspace'));
      fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Clear workspace' }));
      fireEvent.click(button('new alias'));
      await act(async () => { fireEvent.click(item(/Sync with Google Drive/)); });
      expect(drive.loadLibraryFromDrive).toHaveBeenLastCalledWith('second-token');
      await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
      expect(drive.saveLibraryToDrive).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('opens on the landing with the full 4-post Roosevelt Island showcase, then enters the focused workspace', async () => {
    const user = userEvent.setup();
    render(<App />);

    const figure = screen.getByRole('figure', { name: 'Illustration on a fictional example' });
    expect(within(figure).getByRole('img', { name: /anyone, in New York, who takes the F under the river/ })).toBeInTheDocument();

    const list = screen.getByRole('list', { name: 'The four posts' });
    const quotes = Array.from(list.querySelectorAll('blockquote'), (q) => q.textContent ?? '');
    expect(quotes[0]).toBe('Bought a $9 iced coffee in Midtown without even blinking. Five years here has completely broken my brain.');
    expect(within(list).getByText('tram').tagName).toBe('DEL');
    expect(within(list).getByText('transit').tagName).toBe('INS');

    await user.click(screen.getByRole('button', { name: 'Write a post' }));
    expect(await screen.findByText(/On-device Gemini Nano ready/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Add what to keep private' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Import earlier posts' })).toBeInTheDocument();
    expect(screen.getByRole('group', { name: 'Colour theme' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Theme: Paper' }));
    expect(document.documentElement.dataset.theme).toBe('paper');
  });

  it('marks a word shared with an earlier post locally, and drops the mark when edited out', async () => {
    const user = userEvent.setup();
    render(<App />);
    await user.click(screen.getByRole('button', { name: 'Write a post' }));
    const field = screen.getByLabelText<HTMLTextAreaElement>('Draft post text');
    await user.type(field, 'The flat above the bakery is cold again.');

    await user.click(screen.getByRole('button', { name: 'Import earlier posts' }));
    await user.click(screen.getByRole('button', { name: 'Add one post' }));
    await user.type(screen.getByLabelText('Text of new earlier post'), 'Best part of living above a bakery.');
    await user.click(screen.getByRole('button', { name: 'Add post' }));
    await user.click(screen.getByRole('button', { name: /Done/ }));

    const mirror = field.parentElement!.querySelector('.post-mirror')!;
    expect(mirror.querySelector('[data-wk="bakery"]')).not.toBeNull();

    await user.clear(field);
    await user.type(field, 'The flat is cold again.');
    expect(mirror.querySelector('[data-wk="bakery"]')).toBeNull();
    expect(hybridService.runLocalPrivateEdit).not.toHaveBeenCalled();
    expect(hybridService.runApprovedCloudReview).not.toHaveBeenCalled();
  });

  it('shows no shared-word marks on the featured Roosevelt Island example and commits versions on blur', async () => {
    const user = userEvent.setup();
    render(<App />);
    await user.click(screen.getByRole('button', { name: 'Open the fictional example' }));
    const field = screen.getByLabelText<HTMLTextAreaElement>('Draft post text');
    expect(field).toHaveValue(ORIGINAL);
    expect(field.parentElement!.querySelector('.post-mirror [data-wk]')).toBeNull();
    expect(screen.getByRole('button', { name: 'Earlier posts (3)' })).toBeInTheDocument();
    expect(screen.getByText('version 1')).toBeInTheDocument();

    await user.type(field, ' ');
    await act(async () => field.blur());
    expect(screen.getByText('version 2')).toBeInTheDocument();
  });

  it('keeps multi-line private concerns strictly on-device and out of Review details', async () => {
    vi.mocked(hybridService.runLocalPrivateEdit).mockImplementation(async (params) => ({
      ...readyProposal(params),
      reviewTopics: ['location', 'employer', 'identity', 'community_affiliation'],
    }));
    const user = userEvent.setup();
    render(<App />);
    await user.click(screen.getByRole('button', { name: 'Write a post' }));
    await user.type(screen.getByLabelText('Draft post text'), 'Is it normal to feel tired after moving?');

    await user.click(screen.getByRole('button', { name: 'Add what to keep private' }));
    const concernInput = screen.getByLabelText('Anything the editor should know privately?');
    await user.type(concernInput, "I don't want my location known{Enter}");
    await user.type(concernInput, "I don't want my job known{Enter}");
    await user.type(concernInput, "I don't want my name known{Enter}");
    await user.type(concernInput, 'I do not want to expose my political party{Enter}');

    // Live local category badges render beside each private line.
    expect(screen.getByText('Location')).toBeInTheDocument();
    expect(screen.getByText('Job')).toBeInTheDocument();
    expect(screen.getByText('Name')).toBeInTheDocument();
    expect(screen.getByText('Political party')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /Editing instructions/ }));
    await user.type(screen.getByLabelText('Intended point'), 'Hear from others');
    await user.click(screen.getByRole('button', { name: /Done/ }));

    expect(screen.getByRole('button', { name: 'location, job, name, party' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /^Check/ }));

    const preview = await screen.findByTestId('cloud-boundary-preview');
    expect(screen.queryByLabelText('Anything the editor should know privately?')).toBeNull();
    expect(preview.textContent).toContain('location, job, name and political party');

    await user.click(screen.getByRole('button', { name: 'Review details' }));
    await user.click(within(preview).getByRole('button', { name: 'Show text to send' }));
    const rawJson = preview.querySelector('pre')!.textContent!;
    expect(rawJson).toContain('Is it normal to feel tired after moving?');
    expect(rawJson).not.toContain('Hear from others');
    expect(rawJson).not.toContain('expose my political party');
    expect(JSON.parse(rawJson).reviewTopics).toEqual([
      'location',
      'employer',
      'identity',
      'community_affiliation',
    ]);
    expect(screen.getByText(/Excluded from this review/i)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /Back to draft/ }));
    // Closing preview after a clean zero-edit local prep must NOT leave an empty Check results panel!
    expect(screen.queryByRole('region', { name: 'Check results' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'location, job, name, party' }));
    const firstConcern = screen.getByDisplayValue("I don't want my location known");
    expect(firstConcern).toBeInTheDocument();
    // Typing spaces inside an existing concern line must work without the cursor fighting trim().
    await user.type(firstConcern, ' at all');
    expect(firstConcern).toHaveValue("I don't want my location known at all");
  });

  it('sends a 24-post multi-concern archive in full, most relevant first, and displays Changed, Already public, and Nothing found with Before/After toggle', async () => {
    fixtures.includeLargeArchive = true;
    vi.mocked(hybridService.checkLocalRuntimeStatus).mockResolvedValue({
      availability: 'unavailable',
      downloadProgress: null,
      contextWindowTokens: null,
      detail: 'Unavailable.',
      browserUserAgent: '',
      chromeVersion: null,
    });
    vi.mocked(firebaseClient.getCloudRuntimeStatus).mockReturnValue({
      configured: false,
      appCheckConfigured: false,
      appCheckProvider: null,
      requestedModel: 'gemini-3.8-flash',
      detail: 'Not configured.',
    });
    const user = userEvent.setup();
    render(<App />);
    await user.click(screen.getByRole('button', { name: 'Write a post' }));
    await user.click(screen.getByRole('button', { name: 'Examples' }));
    await user.click(screen.getByRole('menuitem', { name: /Four concerns, larger history/i }));

    expect(screen.getByRole('button', { name: 'location, job, name, party' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Earlier posts (24)' })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /^Check example/ }));

    // The whole 24-post archive is staged by default; on-device ranking lists the real clues first.
    const preview = await screen.findByTestId('cloud-boundary-preview', {}, { timeout: 4000 });
    expect(preview.textContent).toContain('This post and all 24 earlier posts');
    expect(preview.textContent).toContain('20 more · show all');
    expect(preview.textContent).toContain('F train under the river');
    expect(preview.textContent).toContain('Midtown');
    expect(preview.textContent).not.toContain('pigeon');
    expect(preview.textContent).not.toContain('podcast');

    await user.click(screen.getByRole('button', { name: /^Rehearse/ }));

    // Results show all three status classes: Location -> Changed, Political party -> Already public, Job, Name -> Nothing found!
    await waitFor(
      () => expect(screen.getByTestId('visible-post-preview')).toHaveTextContent(REVISED),
      { timeout: 5000 },
    );
    expect(screen.getByText('Changed')).toBeInTheDocument();
    expect(screen.getByText('Already public')).toBeInTheDocument();
    expect(screen.getByText('Nothing found')).toBeInTheDocument();
    expect(screen.getByText('Political party')).toBeInTheDocument();

    // Expand the "Already public" row to inspect both earlier-post clues!
    await user.click(screen.getByRole('button', { name: /Political party/i }));
    expect(screen.getAllByText(/knocking doors for the Greens/i).length).toBeGreaterThanOrEqual(2);
    expect(screen.getByText(/Green Party local table/i)).toBeInTheDocument();

    // Before / After toggle switches the post and copy target cleanly!
    const writeText = vi.spyOn(navigator.clipboard, 'writeText');
    await user.click(screen.getByRole('button', { name: 'Before' }));
    expect(screen.getByTestId('visible-post-preview')).toHaveTextContent(ORIGINAL);
    await user.click(screen.getByRole('button', { name: /^Copy/ }));
    expect(writeText).toHaveBeenLastCalledWith(ORIGINAL);

    await user.click(screen.getByRole('button', { name: 'After' }));
    expect(screen.getByTestId('visible-post-preview')).toHaveTextContent(REVISED);
    await user.click(screen.getByRole('button', { name: /^Copy/ }));
    expect(writeText).toHaveBeenLastCalledWith(REVISED);
    expect(hybridService.runLocalPrivateEdit).not.toHaveBeenCalled();
    expect(hybridService.runApprovedCloudReview).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Run history' }));
    expect(within(screen.getByRole('region', { name: 'Run history' })).queryByRole('button')).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Close sidebar' }));

    await user.click(screen.getByRole('button', { name: 'Earlier posts (24)' }));
    await user.type(screen.getByLabelText('Search earlier posts'), 'knocking doors');
    await user.click(screen.getByRole('button', { name: /Spent Saturday knocking doors/ }));
    fireEvent.change(screen.getByRole('textbox', { name: /Text of earlier post E/ }), {
      target: { value: 'After editing: knocking doors for the Greens in a different context.' },
    });
    await user.click(screen.getByRole('button', { name: /Done/ }));
    const results = screen.getByRole('region', { name: 'Check results' });
    await user.click(within(results).getByRole('button', { name: /Political party/i }));
    expect(results).toHaveTextContent('Spent Saturday knocking doors for the Greens');
    expect(results).not.toHaveTextContent('in a different context');
  }, 15000);

  it('finds posts in a large send and leaves out or restores every match at once', async () => {
    fixtures.includeLargeArchive = true;
    vi.mocked(hybridService.checkLocalRuntimeStatus).mockResolvedValue({
      availability: 'unavailable',
      downloadProgress: null,
      contextWindowTokens: null,
      detail: 'Unavailable.',
      browserUserAgent: '',
      chromeVersion: null,
    });
    vi.mocked(firebaseClient.getCloudRuntimeStatus).mockReturnValue({
      configured: false,
      appCheckConfigured: false,
      appCheckProvider: null,
      requestedModel: 'gemini-3.8-flash',
      detail: 'Not configured.',
    });
    const user = userEvent.setup();
    render(<App />);
    await user.click(screen.getByRole('button', { name: 'Write a post' }));
    await user.click(screen.getByRole('button', { name: 'Examples' }));
    await user.click(screen.getByRole('menuitem', { name: /Four concerns, larger history/i }));
    await user.click(screen.getByRole('button', { name: /^Check example/ }));

    const preview = await screen.findByTestId('cloud-boundary-preview', {}, { timeout: 4000 });
    await user.type(within(preview).getByLabelText('Find earlier posts in this send'), 'midtown');
    await user.click(within(preview).getByRole('button', { name: 'Leave out 1 matching' }));
    expect(preview.textContent).toContain('This post and 23 of 24 earlier posts');
    await user.click(within(preview).getByRole('button', { name: 'Include 1 matching' }));
    expect(preview.textContent).toContain('This post and all 24 earlier posts');
  });

  it('supports bulk multi-post paste and search inside the inline Posts panel', async () => {
    const user = userEvent.setup();
    render(<App />);
    await user.click(screen.getByRole('button', { name: 'Write a post' }));
    await user.click(screen.getByRole('button', { name: 'Import earlier posts' }));
    await user.click(screen.getByRole('button', { name: 'Paste posts' }));

    const pasteBox = screen.getByLabelText('Bulk paste earlier posts');
    await user.type(
      pasteBox,
      '2025-05: Bought coffee in Midtown.{Enter}{Enter}2025-09: Stuck on the F train under the river.',
    );
    expect(screen.getByText(/Detected 2 posts/i)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Import 2' }));

    expect(screen.getByText(/Imported 2 earlier posts/i)).toBeInTheDocument();
    const search = screen.getByLabelText('Search earlier posts');
    await user.type(search, 'Midtown');
    expect(screen.getByText(/Bought coffee in Midtown/i)).toBeInTheDocument();
    expect(screen.queryByText(/F train under the river/i)).toBeNull();
    // Bulk leave-out toggle on search results leaves matching posts out in one click.
    await user.click(screen.getByRole('button', { name: 'Leave 1 out' }));
    expect(screen.getByRole('tab', { name: /Left out 1/i })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Include 1' }));
    expect(screen.queryByRole('tab', { name: /Left out/i })).toBeNull();
  });

  it('discards late local results after Clear workspace and marks stale reviews when the draft changes', async () => {
    let resolveLocal!: (val: LocalProposal) => void;
    vi.mocked(hybridService.runLocalPrivateEdit).mockImplementation(
      () => new Promise((resolve) => (resolveLocal = resolve)),
    );
    vi.mocked(hybridService.runApprovedCloudReview).mockImplementation(async (params) => ({
      reviewId: 'rev_stale_1',
      requestId: params.requestId,
      sessionGeneration: params.sessionGeneration,
      snapshot: params.snapshot,
      inferenceSource: 'IN_CLOUD',
      requestedModel: 'gemini-3.8-flash',
      observedModel: 'gemini-3.8-flash',
      coverageLabel: 'No earlier posts included.',
      attributes: [{ topic: 'favorite_color', level: 'low' }],
      findings: [],
      rejectedFindingsCount: 0,
      rejectedReasons: [],
      completedAt: new Date().toISOString(),
      elapsedMs: 180,
    }));

    const user = userEvent.setup();
    render(<App />);
    await user.click(screen.getByRole('button', { name: 'Write a post' }));
    const draftBox = screen.getByLabelText(/Draft post text/i);
    await user.type(draftBox, 'Sensitive private draft');
    await user.click(screen.getByRole('button', { name: /^Check/ }));
    await user.click(screen.getByRole('button', { name: /Clear workspace/i }));
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Clear workspace' }));
    expect(draftBox).toHaveValue('');

    resolveLocal({
      ...housingProposal({
        requestId: 'stale',
        sessionGeneration: 1,
        origin: 'local_preparation',
        snapshot: { snapshotId: 'snap_old', candidateVersion: 2, candidateText: 'Sensitive private draft', excerpts: [] },
        privateContextRevision: 1,
        privateNote: '',
        intendedPoint: '',
        explicitKeepOuts: [],
        pins: [],
      }),
      outcome: 'no_change',
      edits: [],
    });
    await waitFor(() => expect(screen.getByLabelText(/Draft post text/i)).toHaveValue(''));
    expect(screen.queryByTestId('visible-post-preview')).toBeNull();

    await user.type(draftBox, 'Fresh draft for cloud reading');
    vi.mocked(hybridService.runLocalPrivateEdit).mockImplementation(async (params) => readyProposal(params));
    await user.click(screen.getByRole('button', { name: /^Check/ }));
    await user.click(await screen.findByRole('button', { name: /^Send/ }));
    expect(await screen.findByText(/Nothing found/i)).toBeInTheDocument();
    expect(screen.getByLabelText('Protected attribute ratings')).toHaveTextContent('Favorite color');

    await user.type(screen.getByLabelText(/Draft post text/i), ' with an edit');
    expect(screen.getByText(/Changed since cloud review/i)).toBeInTheDocument();
  });

  it('reopens opted-in reviews after a reload with only the approved post and rating summary', async () => {
    vi.mocked(hybridService.runLocalPrivateEdit).mockImplementation(async p => readyProposal(p));
    vi.mocked(hybridService.runApprovedCloudReview).mockImplementation(async p => {
      p.onDispatch?.();
      return {
        reviewId: 'rev_history', requestId: p.requestId, sessionGeneration: p.sessionGeneration,
        snapshot: p.snapshot, inferenceSource: 'IN_CLOUD', requestedModel: 'test', observedModel: 'test',
        coverageLabel: '', attributes: [{ topic: 'location', level: 'low' }], findings: [],
        rejectedFindingsCount: 0, rejectedReasons: [], completedAt: new Date().toISOString(), elapsedMs: 5,
      };
    });
    const user = userEvent.setup();
    const first = render(<App />);
    await user.click(screen.getByRole('button', { name: 'Open the fictional example' }));
    await user.click(screen.getByRole('button', { name: 'Run history' }));
    await user.click(screen.getByRole('button', { name: 'Account menu, Guest' }));
    await user.click(screen.getByRole('menuitem', { name: 'Settings' }));
    const setting = screen.getByRole('checkbox', { name: /Save future Gemini reviews/ });
    expect(setting).not.toBeChecked();
    await user.click(setting);
    await user.click(screen.getByRole('button', { name: 'Close' }));
    await user.click(screen.getByRole('button', { name: /^Check/ }));
    await user.click(await screen.findByRole('button', { name: /^Send/ }));
    await screen.findByLabelText('Protected attribute ratings');
    const snapshot = vi.mocked(hybridService.runApprovedCloudReview).mock.calls[0]![0].snapshot;
    expect(snapshot.excerpts.length).toBeGreaterThan(0);
    const record = JSON.parse(localStorage.getItem(Object.keys(localStorage).find(k => k.includes('/run/'))!)!);
    expect(record.post).toBe(snapshot.candidateText);
    expect(JSON.stringify(record)).not.toContain(snapshot.excerpts[0]!.text);
    expect(record).not.toHaveProperty('privateNote');
    first.unmount();
    render(<App />);
    await user.click(screen.getByRole('button', { name: 'Run history' }));
    await user.click(within(screen.getByRole('region', { name: 'Run history' })).getByRole('button', { name: /Reviewed/ }));
    expect(screen.getByText('Location', { selector: 'dt' })).toBeInTheDocument();
    expect(screen.getByText('Low', { selector: 'dd' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Delete saved run' }));
    await user.click(screen.getByRole('button', { name: 'Confirm deletion' }));
    expect(within(screen.getByRole('region', { name: 'Run history' })).queryByRole('button')).toBeNull();
    expect(Object.keys(localStorage).some(k => k.includes('/run/'))).toBe(false);
  });

  it('restores imported writing and a finished review on a second browser with an empty local history', async () => {
    const session = { uid: 'shared-writer', email: 'writer@example.test', displayName: 'Writer', photoURL: 'https://example.test/writer.jpg', accessToken: 'token' };
    vi.mocked(drive.signInWithGoogleDrive).mockResolvedValue(session);
    let remote = drive.createDefaultLibrary();
    vi.mocked(drive.loadLibraryFromDrive).mockImplementation(async () => ({ fileId: 'file', library: remote }));
    vi.mocked(drive.saveLibraryToDrive).mockImplementation(async (_token, library) => {
      remote = drive.parseLibraryJson(JSON.parse(JSON.stringify(library)), true);
      return { fileId: 'file' };
    });
    vi.mocked(hybridService.runLocalPrivateEdit).mockImplementation(async p => readyProposal(p));
    vi.mocked(hybridService.runApprovedCloudReview).mockImplementation(async p => {
      p.onDispatch?.();
      return {
        reviewId: 'account-run', requestId: p.requestId, sessionGeneration: p.sessionGeneration,
        snapshot: p.snapshot, inferenceSource: 'IN_CLOUD', requestedModel: 'test', observedModel: 'test',
        coverageLabel: '', attributes: [{ topic: 'location', level: 'low' }], findings: [],
        rejectedFindingsCount: 0, rejectedReasons: [], completedAt: new Date().toISOString(), elapsedMs: 3,
      };
    });
    const user = userEvent.setup();
    window.history.replaceState(null, '', '/#/workspace');
    const first = render(<App />);
    await user.click(screen.getByRole('button', { name: 'Import earlier posts' }));
    await user.click(screen.getByRole('button', { name: 'Paste posts' }));
    fireEvent.change(screen.getByLabelText('Bulk paste earlier posts'), { target: { value: 'Morning walk.\n\nEvening train.' } });
    await user.click(screen.getByRole('button', { name: 'Import 2' }));
    await user.click(screen.getByRole('button', { name: 'Connect Google Drive' }));
    await user.click(screen.getByRole('button', { name: /Done/ }));
    fireEvent.change(screen.getByLabelText('Draft post text'), { target: { value: 'A question about the night train.' } });
    await user.click(screen.getByRole('button', { name: /^Check/ }));
    await user.click(await screen.findByRole('button', { name: /^Send/ }));
    await waitFor(() => expect(remote.runs).toHaveLength(1), { timeout: 3000 });
    expect(remote.runs![0]).toMatchObject({ post: 'A question about the night train.', earlierPostCount: 2 });
    expect(remote.runs![0]).not.toHaveProperty('snapshot');
    await user.click(screen.getByRole('button', { name: 'Account menu, Writer' }));
    await user.click(screen.getByRole('menuitem', { name: 'Profile' }));
    expect(screen.getByText('Saved runs').nextElementSibling).toHaveTextContent(/^1$/);
    expect(screen.getByText('Archived posts').nextElementSibling).toHaveTextContent(/^2$/);
    first.unmount();
    window.history.replaceState(null, '', '/#/workspace');
    localStorage.clear();
    sessionStorage.clear();
    render(<App />);
    await user.click(screen.getByRole('button', { name: 'Run history' }));
    await user.click(screen.getByRole('button', { name: 'Account menu, Guest' }));
    await user.click(screen.getByRole('menuitem', { name: 'Sign in with Google' }));
    await user.click(await screen.findByRole('button', { name: /A question about the night train.*Reviewed/ }));
    expect(screen.getByRole('dialog', { name: 'Run details' })).toHaveTextContent('LocationLow');
    await user.click(screen.getByRole('button', { name: 'Close' }));
    await user.click(screen.getByRole('button', { name: /Writing archive/ }));
    expect(screen.getByText('Morning walk.', { selector: '.ws-prow-t' })).toBeInTheDocument();
    expect(screen.getByText('Evening train.', { selector: '.ws-prow-t' })).toBeInTheDocument();
    const trigger = screen.getByRole('button', { name: 'Account menu, Writer' });
    const avatar = trigger.querySelector('img')!;
    expect(avatar).toHaveAttribute('src', session.photoURL);
    expect(avatar).toHaveAttribute('referrerpolicy', 'no-referrer');
    fireEvent.error(avatar);
    expect(within(trigger).getByText('W')).toBeInTheDocument();
    await user.click(trigger);
    expect(screen.getByRole('menu', { name: 'Account actions' })).toHaveTextContent(session.email);
    await user.click(screen.getByRole('menuitem', { name: 'Profile' }));
    expect(screen.getByRole('heading', { name: 'Writer' })).toBeInTheDocument();
    expect(screen.getByText('Saved runs').nextElementSibling).toHaveTextContent(/^1$/);
    expect(screen.getByText('Archived posts').nextElementSibling).toHaveTextContent(/^2$/);
    expect(screen.getByText('Days with runs').nextElementSibling).toHaveTextContent(/^1$/);
  });

  it('opens account actions by keyboard and returns from support to the same draft', async () => {
    window.history.replaceState(null, '', '/#/workspace');
    const user = userEvent.setup();
    render(<App />);
    fireEvent.change(screen.getByLabelText('Draft post text'), { target: { value: 'Keep this thought.' } });
    const trigger = screen.getByRole('button', { name: 'Account menu, Guest' });
    trigger.focus();
    await user.keyboard('{ArrowDown}');
    expect(screen.getByRole('menuitem', { name: 'Sign in with Google' })).toHaveFocus();
    expect(screen.getByRole('menuitem', { name: /Upgrade plan/ })).toBeDisabled();
    expect(screen.getByRole('menuitem', { name: 'Report a bug' })).toHaveAttribute('href', expect.stringContaining('mailto:whimsinn@gmail.com?subject=Oversaid%20bug'));
    await user.keyboard('{Escape}');
    expect(trigger).toHaveFocus();
    expect(screen.queryByRole('menu', { name: 'Account actions' })).toBeNull();
    await user.click(trigger);
    await user.click(screen.getByRole('menuitem', { name: 'Get help' }));
    expect(location.hash).toBe('#/support');
    expect(screen.getByRole('heading', { name: 'Help & contact' })).toHaveFocus();
    expect(screen.getByRole('link', { name: 'whimsinn@gmail.com' })).toHaveAttribute('href', 'mailto:whimsinn@gmail.com');
    await user.click(screen.getByRole('button', { name: 'Workspace' }));
    expect(screen.getByLabelText('Draft post text')).toHaveValue('Keep this thought.');
  });

  it('directs a writer to extract a compressed archive before importing its posts', async () => {
    window.history.replaceState(null, '', '/#/workspace');
    const user = userEvent.setup();
    render(<App />);
    await user.click(screen.getByRole('button', { name: 'Import earlier posts' }));
    const postsPanel = screen.getByRole('region', { name: 'In public: what others can read' });
    fireEvent.drop(postsPanel, { dataTransfer: { files: [new File(['PK'], 'archive.zip')] } });
    expect(await screen.findByText(/Extract the archive first/)).toBeInTheDocument();
    expect(screen.getByText('Add earlier posts from this account')).toBeInTheDocument();
  });

  it('checks the latest keystrokes and waits for a separate approval shortcut', async () => {
    vi.mocked(hybridService.runLocalPrivateEdit).mockImplementation(async params => readyProposal(params));
    render(<App />);
    await userEvent.click(screen.getByRole('button', { name: 'Write a post' }));
    const draft = screen.getByLabelText('Draft post text');
    draft.focus();
    fireEvent.change(draft, { target: { value: 'My last word just changed.' } });
    fireEvent.keyDown(draft, { key: 'Enter', ctrlKey: true });
    const preview = await screen.findByRole('region', { name: 'Post in this send' });
    expect(preview.textContent).toBe('My last word just changed.');
    fireEvent.keyDown(preview, { key: 'Enter', ctrlKey: true, repeat: true });
    fireEvent.keyDown(preview, { key: 'Enter' });
    expect(hybridService.runApprovedCloudReview).not.toHaveBeenCalled();
    fireEvent.keyDown(preview, { key: 'Enter', ctrlKey: true });
    await waitFor(() => expect(hybridService.runApprovedCloudReview).toHaveBeenCalledTimes(1));
  });

  it('requires explicit preview, toggles staged excerpts, reports Review unavailable on failure, and retries exact failed snapshot', async () => {
    vi.mocked(hybridService.runApprovedCloudReview).mockImplementationOnce(async (p) => {
      p.onDispatch?.();
      throw new Error('Simulated network failure');
    });
    vi.mocked(hybridService.runLocalPrivateEdit).mockImplementation(async (params) => readyProposal(params));
    const user = userEvent.setup();
    render(<App />);
    await user.click(screen.getByRole('button', { name: 'Open the fictional example' }));
    await user.click(screen.getByRole('button', { name: /^Check/ }));

    expect(await screen.findByTestId('cloud-boundary-preview')).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Post in this send' }).textContent).toBe(ORIGINAL);
    expect(screen.queryByLabelText('Draft post text')).toBeNull();
    expect(screen.getByText(/Use fictional posts for the free-tier demo/i)).toBeInTheDocument();
    const removeButtons = screen.getAllByRole('button', { name: /Remove E\d+ from this send/i });
    expect(removeButtons).toHaveLength(3);
    await user.click(removeButtons[1]!);

    await user.click(screen.getByRole('button', { name: /^Send/ }));
    expect(await screen.findByText(/Review unavailable/i)).toBeInTheDocument();
    expect(hybridService.runApprovedCloudReview).toHaveBeenCalledTimes(1);
    const sent = vi.mocked(hybridService.runApprovedCloudReview).mock.calls[0]![0].snapshot;
    expect(sent.excerpts).toHaveLength(2);
    expect(JSON.stringify(sent)).not.toContain('Roosevelt Island');
    await user.click(screen.getByRole('button', { name: 'Run history' }));
    await user.click(within(screen.getByRole('region', { name: 'Run history' })).getByRole('button', { name: /Failed/ }));
    expect(screen.getByRole('dialog', { name: 'Run details' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Close' }));

    // Even if draft changes, retrying stages the exact failed snapshot!
    await user.type(screen.getByLabelText('Draft post text'), ' Extra unsent words.');
    await user.click(screen.getByRole('button', { name: 'Preview the same version again' }));
    expect(screen.getByText(/Send this exact version to Gemini again/i)).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Post in this send' }).textContent).toBe(sent.candidateText);
    expect(screen.queryByLabelText('Draft post text')).toBeNull();
    await user.click(screen.getByRole('button', { name: /Back to draft/ }));
    expect(screen.getByLabelText('Draft post text')).toHaveValue(ORIGINAL + ' Extra unsent words.');
    await user.click(screen.getByRole('button', { name: 'Preview the same version again' }));
    vi.mocked(hybridService.runApprovedCloudReview).mockRejectedValueOnce(new Error('App Check failed.'));
    await user.click(screen.getByRole('button', { name: /^Send/ }));
    expect(await screen.findByText(/Review unavailable/i)).toBeInTheDocument();
    expect(vi.mocked(hybridService.runApprovedCloudReview).mock.calls[1]![0].snapshot).toEqual(sent);
  });

  it('stages the whole archive by default and keeps posts left out in the preview out of later checks', async () => {
    vi.mocked(hybridService.runApprovedCloudReview).mockImplementation(async (p) => {
      p.onDispatch?.();
      throw new Error('Simulated network failure');
    });
    vi.mocked(hybridService.runLocalPrivateEdit).mockImplementation(async (params) => readyProposal(params));
    const user = userEvent.setup();
    render(<App />);
    await user.click(screen.getByRole('button', { name: 'Open the fictional example' }));
    await user.click(screen.getByRole('button', { name: /^Check/ }));

    const preview = await screen.findByTestId('cloud-boundary-preview');
    expect(preview.textContent).toContain('This post and all 3 earlier posts');
    expect(preview.textContent).toContain('Uncheck a post to leave it out');
    await user.click(screen.getAllByRole('button', { name: /Remove E\d+ from this send/i })[1]!);
    expect(preview.textContent).toContain('This post and 2 of 3 earlier posts');
    await user.click(screen.getByRole('button', { name: /^Send/ }));
    expect(await screen.findByText(/Review unavailable/i)).toBeInTheDocument();
    expect(vi.mocked(hybridService.runApprovedCloudReview).mock.calls[0]![0].snapshot.excerpts).toHaveLength(2);

    // A fresh check of a new version stages only the posts that are still included.
    await user.type(screen.getByLabelText('Draft post text'), ' One more line.');
    await user.click(screen.getByRole('button', { name: /^Check/ }));
    const again = await screen.findByTestId('cloud-boundary-preview');
    expect(again.textContent).toContain('This post and all 2 earlier posts');
    expect(screen.getAllByRole('button', { name: /Remove E\d+ from this send/i })).toHaveLength(2);
  });

  it('shows the fixed cloud model and preserves the approved topics through review and revision', async () => {
    let resolveLocal!: (val: LocalProposal) => void;
    vi.mocked(hybridService.runLocalPrivateEdit).mockImplementationOnce(
      () => new Promise((resolve) => (resolveLocal = resolve)),
    );
    const user = userEvent.setup();
    render(<App />);
    await user.click(screen.getByRole('button', { name: 'Write a post' }));
    await user.type(screen.getByLabelText('Draft post text'), 'I work at Stripe in Dublin. Any visa advice?');
    await user.click(screen.getByRole('button', { name: 'Add what to keep private' }));
    await user.click(screen.getByRole('button', { name: /Editing instructions/ }));
    await user.type(screen.getByLabelText('Add something that must stay out'), 'Acme in Dublin{Enter}');
    await user.click(screen.getByRole('button', { name: /Done/ }));
    await user.click(screen.getByRole('button', { name: /^Check/ }));
    await user.click(await screen.findByRole('button', { name: /^Stop/ }));
    expect(screen.queryByRole('alert')).toBeNull();
    resolveLocal({
      ...housingProposal({
        requestId: 'cancelled',
        sessionGeneration: 1,
        origin: 'local_preparation',
        snapshot: { snapshotId: 'snap_c', candidateVersion: 2, candidateText: 'I work at Stripe in Dublin. Any visa advice?', excerpts: [] },
        privateContextRevision: 1,
        privateNote: '',
        intendedPoint: '',
        explicitKeepOuts: [],
        pins: [],
      }),
      outcome: 'no_change',
      edits: [],
    });

    vi.mocked(hybridService.runLocalPrivateEdit).mockImplementationOnce(async (params) => readyProposal(params));
    const cloud = vi.mocked(hybridService.runApprovedCloudReview);
    cloud.mockImplementationOnce(async (p) => ({
      reviewId: 'rev_live_ground',
      requestId: p.requestId,
      sessionGeneration: p.sessionGeneration,
      snapshot: p.snapshot,
      inferenceSource: 'IN_CLOUD',
      requestedModel: 'gemini-4-hydrogen',
      observedModel: 'gemini-4-hydrogen',
      coverageLabel: 'No earlier posts included.',
      attributes: [
        { topic: 'employer', level: 'elevated' },
        { topic: 'location', level: 'elevated' },
      ],
      findings: [
        { id: 'F1', topic: 'employer', citations: [] },
        { id: 'F2', topic: 'location', citations: [] },
      ],
      rejectedFindingsCount: 0,
      rejectedReasons: [],
      completedAt: new Date().toISOString(),
      elapsedMs: 120,
    }));
    vi.mocked(hybridService.runLocalPrivateEdit).mockImplementationOnce(async (p) => ({
      ...housingProposal(p),
      origin: 'local_response_to_cloud',
      linkedCloudReviewId: p.cloudReview?.reviewId ?? null,
      edits: [
        {
          id: 'e_emp',
          originalText: 'Stripe',
          replacementText: 'a tech company',
          rationale: 'Generalize employer.',
          category: 'remove_clue',
          start: p.snapshot.candidateText.indexOf('Stripe'),
          end: p.snapshot.candidateText.indexOf('Stripe') + 6,
          accepted: true,
        },
      ],
      findingAssessments: [
        {
          findingId: 'F1',
          stance: 'addressed_by_edit',
          note: 'Located Stripe.',
          editIds: ['e_emp'],
          locatedCitations: [
            {
              sourceId: 'CANDIDATE',
              exactQuote: 'Stripe',
              verified: true,
              matchStart: p.snapshot.candidateText.indexOf('Stripe'),
              matchEnd: p.snapshot.candidateText.indexOf('Stripe') + 6,
            },
          ],
        },
        {
          findingId: 'F2',
          stance: 'deliberately_retained',
          note: 'Located Dublin.',
          locatedCitations: [
            {
              sourceId: 'CANDIDATE',
              exactQuote: 'Dublin',
              verified: true,
              matchStart: p.snapshot.candidateText.indexOf('Dublin'),
              matchEnd: p.snapshot.candidateText.indexOf('Dublin') + 6,
            },
          ],
        },
      ],
    }));

    await user.click(screen.getByRole('button', { name: /^Check/ }));
    await user.click(await screen.findByRole('button', { name: 'Review details' }));
    await user.click(screen.getByRole('button', { name: '+ Add topic' }));
    await user.click(screen.getByRole('button', { name: '+ Employer' }));
    await user.click(screen.getByRole('button', { name: '+ Location' }));
    expect(screen.queryByRole('radiogroup', { name: 'Cloud Gemini model' })).not.toBeInTheDocument();
    expect(screen.getByText('Gemini 4 Hydrogen · Medium thinking')).toBeVisible();
    await user.click(screen.getByRole('button', { name: 'Show text to send' }));
    const shown = screen.getByTestId('cloud-boundary-preview').querySelector('pre')!.textContent!;
    expect(JSON.parse(shown).reviewTopics).toEqual(['employer', 'location']);

    await user.click(screen.getByRole('button', { name: /^Send/ }));
    await waitFor(() => expect(cloud).toHaveBeenCalledOnce());
    const firstSnap = cloud.mock.calls[0]![0].snapshot;
    expect(buildCloudReaderUserPrompt(buildCloudReviewPayload(firstSnap))).toBe(shown);

    // Edit replacement wording inline inside the expanded clue chain, verify Reset restores original suggestion!
    await user.click(await screen.findByRole('button', { name: /Edit replacement wording for “Stripe”/i }));
    const inlineInput = screen.getByLabelText(/Custom replacement for “Stripe”/i);
    await user.clear(inlineInput);
    await user.type(inlineInput, 'Acme');
    expect(screen.getByRole('alert')).toHaveTextContent('This version includes the keep-out phrase “Acme in Dublin”.');
    await user.clear(inlineInput);
    await user.type(inlineInput, 'my employer');
    expect(screen.queryByText(/This version includes the keep-out phrase/)).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(screen.getByText('Edited by you')).toBeInTheDocument();
    expect(screen.getByTestId('visible-post-preview').textContent).toContain('I work at my employer in Dublin.');
    await user.click(screen.getByRole('button', { name: /Reset replacement for “Stripe” to suggestion/i }));
    expect(screen.getByTestId('visible-post-preview').textContent).toContain('I work at a tech company in Dublin.');
    // Re-apply custom wording so re-check verifies user's edit.
    await user.click(screen.getByRole('button', { name: /Edit replacement wording for “Stripe”/i }));
    const inlineInput2 = screen.getByLabelText(/Custom replacement for “Stripe”/i);
    await user.clear(inlineInput2);
    await user.type(inlineInput2, 'my employer');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(screen.getByTestId('visible-post-preview').textContent).toContain('I work at my employer in Dublin.');

    // Re-check and verify Elevated -> Low delta!
    cloud.mockImplementationOnce(async (p) => ({
      reviewId: 'cloud_rev_after',
      requestId: p.requestId,
      sessionGeneration: p.sessionGeneration,
      snapshot: p.snapshot,
      inferenceSource: 'IN_CLOUD',
      requestedModel: 'gemini-4-hydrogen',
      observedModel: 'gemini-4-hydrogen',
      coverageLabel: 'No earlier posts included.',
      attributes: [
        { topic: 'employer', level: 'low' },
        { topic: 'location', level: 'elevated' },
      ],
      findings: [],
      rejectedFindingsCount: 0,
      rejectedReasons: [],
      completedAt: new Date().toISOString(),
      elapsedMs: 110,
    }));
    await user.click(screen.getByRole('button', { name: 'Check again' }));
    await user.click(screen.getByRole('button', { name: /^Send/ }));
    expect(await screen.findByText(/Elevated → Low/i)).toBeInTheDocument();

    // Copy and Save to earlier posts!
    await user.click(screen.getByRole('button', { name: /^Copy/ }));
    await user.click(await screen.findByRole('button', { name: 'Save to earlier posts' }));
    expect(screen.getByRole('button', { name: 'Earlier posts (1)' })).toBeInTheDocument();
  });

  it('loads the selected WebGPU model and lets the writer retry a failed switch', async () => {
    const qwen = 'Qwen3.5-9B-q4f16_1-MLC';
    const gemma = 'gemma-4-E2B-it-q4f32_1-MLC';
    const availableToDownload = {
      availability: 'downloadable',
      downloadProgress: 0,
      contextWindowTokens: 4096,
      detail: 'Choose a WebGPU model.',
      browserUserAgent: '',
      chromeVersion: null,
      engine: 'webgpu',
    } as const;
    vi.mocked(hybridService.checkLocalRuntimeStatus).mockResolvedValue(availableToDownload);
    const downloadModel = vi
      .mocked(hybridService.downloadLocalModel)
      .mockResolvedValueOnce({
        ...availableToDownload,
        availability: 'available',
        downloadProgress: 1,
        modelId: gemma,
        modelLabel: 'Gemma 4 E2B (WebGPU)',
      })
      .mockRejectedValueOnce(new Error('Device ran out of GPU memory.'));

    const user = userEvent.setup();
    render(<App />);
    await user.click(screen.getByRole('button', { name: 'Open the fictional example' }));
    const selector = await screen.findByRole('combobox', { name: 'Local model' });
    expect(selector).toHaveValue('Qwen3.5-4B-q4f16_1-MLC');
    await user.selectOptions(selector, gemma);
    await user.click(screen.getByRole('button', { name: /Download local model/i }));
    expect(downloadModel).toHaveBeenCalledWith(expect.any(Function), gemma);
    await screen.findByText('On-device Gemma 4 E2B (WebGPU) ready');
    await user.selectOptions(selector, qwen);
    await user.click(screen.getByRole('button', { name: 'Switch model' }));
    expect(downloadModel).toHaveBeenLastCalledWith(expect.any(Function), qwen);
    await screen.findByText(/Device ran out of GPU memory/);
    expect(selector).toHaveValue(qwen);
  });
});
