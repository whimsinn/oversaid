import { act, cleanup, createEvent, fireEvent, render, screen, within } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { useReducer, useRef, type ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { createInitialWorkspaceState, workspaceReducer, type WorkspaceAction } from '../../domain/reducer';
import { estimateSendChars } from '../../domain/boundary';
import { INCLUDED_READER } from '../../domain/cloudReader';
import type { CloudReviewResult, Excerpt, LocalProposal } from '../../domain/types';
import { createDefaultLibrary } from '../../storage/driveLibrary';
import type { ConcernEntry, PostEntry } from '../../storage/signInReturn';
import { AliasMenu } from '../AliasMenu';
import { AskPanel } from '../AskPanel';
import { ConcernsPanel } from '../ConcernsPanel';
import { composeProposal, phraseMarks } from '../marks';
import { Post } from '../Post';
import { PostsPanel } from '../PostsPanel';
import { RunDetail } from '../Receipts';
import { ResultsPanel } from '../ResultsPanel';
import { Showcase } from '../Showcase';

const nothing = () => {};

function proposal(over: Partial<LocalProposal>): LocalProposal {
  return {
    proposalId: 'p', requestId: 'r', sessionGeneration: 1, origin: 'local_preparation', linkedCloudReviewId: null,
    snapshot: { snapshotId: 's', candidateVersion: 1, candidateText: 'Waiting at the tram stop.', excerpts: [] },
    privateContextRevision: 1, inferenceSource: 'ON_DEVICE', observedModel: 'Gemini Nano',
    outcome: 'proposed_change', intendedPointReadback: '', rejectedEdits: [],
    summary: { removed: [], newlyStated: [], stillInferable: [] }, conflictExplanation: null, findingAssessments: [],
    elapsedMs: 1, reviewTopics: [],
    edits: [{ id: 'e1', originalText: 'tram stop', replacementText: 'transit stop', rationale: '', category: 'remove_clue', start: 15, end: 24, accepted: true }],
    ...over,
  };
}

function Workspace({ actions, children }: {
  actions: WorkspaceAction[];
  children: (state: ReturnType<typeof createInitialWorkspaceState>, dispatch: (action: WorkspaceAction) => void,
    posts: React.RefObject<PostEntry | null>, concerns: React.RefObject<ConcernEntry | null>) => React.ReactNode;
}) {
  const [state, dispatch] = useReducer(workspaceReducer, actions, (all) => all.reduce(workspaceReducer, createInitialWorkspaceState(1)));
  return <>{children(state, dispatch, useRef(null), useRef(null))}</>;
}

function renderPosts(items: { text: string; suppliedDate: string }[], onImportComplete: (message: string) => void = nothing) {
  render(
    <Workspace actions={[{ type: 'BULK_ADD_EXCERPTS', items }]}>
      {(state, dispatch, entry) => (
        <PostsPanel excerpts={state.excerpts} entry={entry} onImportComplete={onImportComplete} onLoadExample={nothing} dispatch={dispatch} />
      )}
    </Workspace>,
  );
}

describe('Run details', () => {
  it('names the model an earlier run was sent to, not the current one', () => {
    render(<RunDetail onClose={nothing} onDelete={nothing} saved={{
      id: 'r1', alias: 'fictional', sentAt: '2026-12-01T10:00:00.000Z', status: 'received', version: 1,
      post: 'A quiet question.', earlierPostCount: 0, ratings: [], sentTo: 'Gemini 4 Hydrogen',
    }} />);
    expect(screen.getByRole('dialog')).toHaveTextContent('Sent to Gemini 4 Hydrogen');
    expect(screen.getByRole('dialog')).not.toHaveTextContent('Helium');
  });
});

describe('Earlier posts panel', () => {
  it('holds a post in place while its date is typed, then sorts it', () => {
    renderPosts(Array.from({ length: 30 }, (_, i) => ({ text: `Post number ${i + 1}`, suppliedDate: `2025-${String(12 - Math.floor(i / 3)).padStart(2, '0')}` })));
    const rows = () => screen.getAllByRole('button', { name: /Post number/ }).map((b) => /number \d+/.exec(b.textContent!)![0]);
    const before = rows();
    fireEvent.click(screen.getByRole('button', { name: /Post number 2$/ }));
    const date = screen.getByLabelText('Date of earlier post E2');
    for (const value of ['2025-1', '2025-', '202', '20', '2', '20', '2019', '2019-0', '2019-04']) {
      fireEvent.change(date, { target: { value } });
      expect(screen.getByLabelText('Date of earlier post E2')).toBe(date);
      expect(date).toHaveValue(value);
      expect(rows()).toEqual(before);
    }
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(rows()).not.toContain('number 2');
  });

  it('takes dropped files, and leaves dropped text to the field it lands on', () => {
    renderPosts([]);
    fireEvent.click(screen.getByRole('button', { name: 'Add one post' }));
    const field = screen.getByLabelText('Text of new earlier post');
    const drop = (files: File[]) => {
      const event = createEvent.drop(field, { dataTransfer: { files, types: files.length ? ['Files'] : ['text/plain'] } });
      fireEvent(field, event);
      return event.defaultPrevented;
    };
    expect(drop([])).toBe(false);
    expect(drop([new File(['One post.'], 'posts.txt')])).toBe(true);
  });

  it('reads a file saved by a Windows spreadsheet, and says what it skipped', async () => {
    const done = vi.fn();
    renderPosts([], done);
    const csv = 'date;text\r\n2025-01-01;Un café à Zürich\r\n2025-01-02;\r\n';
    const file = new File([Uint8Array.from([...csv].map((c) => c.charCodeAt(0)))], 'posts.csv');
    fireEvent.change(document.querySelector('input[type=file]')!, { target: { files: [file] } });
    await vi.waitFor(() => expect(done).toHaveBeenCalledWith('Imported 1 earlier post (csv) · 1 without text skipped.'));
    expect(screen.getByText('Un café à Zürich')).toBeInTheDocument();
  });

  it('sorts a date typed in words with the imported ones, and keeps other wording', () => {
    renderPosts([{ text: 'Imported post', suppliedDate: '2025-06-01' }]);
    const add = (text: string, date: string) => {
      fireEvent.click(screen.getByRole('button', { name: '+ Add' }));
      fireEvent.change(screen.getByLabelText('Text of new earlier post'), { target: { value: text } });
      fireEvent.change(screen.getByLabelText('Date of new earlier post'), { target: { value: date } });
      fireEvent.click(screen.getByRole('button', { name: 'Add post' }));
    };
    add('Typed post', 'Dec 25, 2024');
    add('Vague post', 'last spring');
    const rows = [...document.querySelectorAll('.ws-prow')].map((row) => row.textContent);
    expect(rows).toEqual(['last springVague post', 'Jun 2025Imported post', 'Dec 2024Typed post']);

    fireEvent.click(screen.getByRole('button', { name: /Vague post/ }));
    const date = screen.getByLabelText('Date of earlier post E3');
    fireEvent.change(date, { target: { value: 'March 3, 2024' } });
    expect(date).toHaveValue('March 3, 2024');
    fireEvent.blur(date);
    expect(date).toHaveValue('2024-03-03');
  });

  it('asks for one file at a time instead of importing only the first', async () => {
    const done = vi.fn();
    renderPosts([], done);
    const files = [new File(['Alpha post.'], 'a.txt'), new File(['Beta post.'], 'b.txt')];
    const zone = screen.getByRole('region', { name: /^In public/ });
    const event = createEvent.drop(zone, { dataTransfer: { files, types: ['Files'] } });
    fireEvent(zone, event);
    await vi.waitFor(() => expect(done).toHaveBeenCalledWith('Drop one file at a time.'));
    expect(event.defaultPrevented).toBe(true);
    expect(done).toHaveBeenCalledOnce();
    expect(screen.queryByText('Alpha post.')).toBeNull();
  });

  it('keeps an unfinished post through a file import, even when the panel is closed after it', async () => {
    const done = vi.fn();
    const panel = (open: boolean) => (
      <Workspace actions={[]}>
        {(state, dispatch, entry) => open && (
          <PostsPanel excerpts={state.excerpts} entry={entry} onImportComplete={done} onLoadExample={nothing} dispatch={dispatch} />
        )}
      </Workspace>
    );
    const { rerender } = render(panel(true));
    fireEvent.click(screen.getByRole('button', { name: '+ Add' }));
    fireEvent.change(screen.getByLabelText('Text of new earlier post'), { target: { value: 'unfinished' } });
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    fireEvent.change(document.querySelector('input[type=file]')!, { target: { files: [new File(['One post.'], 'posts.txt')] } });
    await vi.waitFor(() => expect(done).toHaveBeenCalledWith('Imported 1 earlier post.'));
    rerender(panel(false));
    rerender(panel(true));
    fireEvent.click(screen.getByRole('button', { name: '+ Add' }));
    expect(screen.getByLabelText('Text of new earlier post')).toHaveValue('unfinished');
  });

  it('keeps the Picked tab while it is open, and counts only posts that are still there', () => {
    render(
      <Workspace actions={[{ type: 'BULK_ADD_EXCERPTS', items: ['One', 'Two', 'Three'].map((text) => ({ text, suppliedDate: '' })) }]}>
        {(state, dispatch, entry) => {
          const picked = useRef(new Set(state.excerpts.slice(0, 2).map((e) => e.id)));
          return <PostsPanel excerpts={state.excerpts} pickedIds={picked.current} entry={entry} onImportComplete={nothing} onLoadExample={nothing} dispatch={dispatch} />;
        }}
      </Workspace>,
    );
    fireEvent.click(screen.getByRole('tab', { name: 'Picked 2' }));
    fireEvent.click(screen.getByRole('button', { name: /One/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Remove' }));
    expect(screen.getByRole('tab', { name: 'Picked 1' })).toHaveAttribute('aria-selected', 'true');
    expect(document.querySelectorAll('.ws-prow')).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: /Two/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Remove' }));
    expect(screen.getByRole('tab', { name: 'Picked 0' })).toHaveAttribute('aria-selected', 'true');
  });
});

describe('Private concerns panel', () => {
  const renderConcerns = (note: string) => render(
    <Workspace actions={[{ type: 'SET_PRIVATE_NOTE', text: note }]}>
      {(state, dispatch, _posts, entry) => (
        <ConcernsPanel note={state.privateNote} point="" keepOuts={[]} pins={[]} privateCount={0} readback={null} moreOpen={false}
          entry={entry} onToggleMore={nothing} dispatch={dispatch} />
      )}
    </Workspace>,
  );
  const lines = () => screen.queryAllByLabelText(/^Private concern line/).map((el) => (el as HTMLInputElement).value);

  it('keeps the rows still while a click on × is under way', () => {
    renderConcerns('my city\nmy job\nmy name');
    const second = screen.getByLabelText('Private concern line 2');
    fireEvent.change(second, { target: { value: '' } });
    const remove = screen.getByRole('button', { name: 'Remove concern “my name”' });
    fireEvent.blur(second, { relatedTarget: remove });
    expect(remove).toBeInTheDocument();
    fireEvent.click(remove);
    expect(lines()).toEqual(['my city']);
  });

  it('tidies an emptied row when the writer moves to another field, or comes back', () => {
    renderConcerns('my city\n\nmy job');
    expect(lines()).toEqual(['my city', 'my job']);
    const second = screen.getByLabelText('Private concern line 2');
    fireEvent.change(second, { target: { value: '' } });
    fireEvent.blur(second, { relatedTarget: screen.getByLabelText('Anything the editor should know privately?') });
    expect(lines()).toEqual(['my city']);
  });

  it('leaves the typed line in focus while a button is pressed, so the button does not move away', () => {
    renderConcerns('');
    expect(fireEvent.mouseDown(screen.getByRole('button', { name: 'Editing instructions' }))).toBe(false);
    expect(fireEvent.mouseDown(screen.getByLabelText('Anything the editor should know privately?'))).toBe(true);
  });

  it('adds a typed keep-out phrase when its box is hidden', () => {
    const dispatch = vi.fn();
    render(
      <ConcernsPanel note="" point="" keepOuts={[]} pins={[]} privateCount={0} readback={null} moreOpen
        entry={{ current: null }} onToggleMore={nothing} dispatch={dispatch} />,
    );
    fireEvent.change(screen.getByLabelText('Add something that must stay out'), { target: { value: 'Dana' } });
    fireEvent.click(screen.getByRole('button', { name: 'Hide editing instructions' }));
    expect(dispatch).toHaveBeenCalledWith({ type: 'ADD_KEEP_OUT', phrase: 'Dana' });
  });
});

describe('Send preview', () => {
  const post = (n: number, text: string, selected: boolean): Excerpt =>
    ({ id: `p${n}`, sourceId: `E${n}`, text, suppliedDate: '', localLabel: '', selected });
  // Nine posts about trams were left out, and other posts took some of their room.
  const staged = [
    ...Array.from({ length: 9 }, (_, i) => post(i + 1, `Tram post ${i + 1}`, false)),
    ...Array.from({ length: 4 }, (_, i) => post(i + 10, `Other post ${i}`, true)),
  ];
  const cost = estimateSendChars('Tram post 1');
  const search = (roomFor: number) => {
    const onSetExcerptsSelected = vi.fn();
    render(
      <AskPanel
        snapshot={{ snapshotId: 's', candidateVersion: 1, candidateText: 'Hello.', excerpts: [] }}
        stagedExcerpts={staged} unpickedExcerpts={[]} reasonById={{}} privateNote="" holdsKeepOut={() => false} bytes={0} live
        rehearsal={false} retry={false} cloudDetail="" freeLeft={2} onUseKey={nothing} detailsOpen={false}
        reader={{ ...INCLUDED_READER, maxChars: 4 * estimateSendChars('Other post 0') + roomFor * cost }}
        seal={{ noteChars: 0, hasPoint: false, keepOuts: 0, pins: 0, versions: 0, labels: 0, leftOut: 0 }}
        onSetExcerptsSelected={onSetExcerptsSelected}
      />,
    );
    fireEvent.change(screen.getByLabelText('Find earlier posts in this send'), { target: { value: 'tram' } });
    const include = screen.getByRole('button', { name: /^Include .* matching$/ });
    fireEvent.click(include);
    return { include, onSetExcerptsSelected };
  };

  it('includes as many matching posts as fit, and says how many', () => {
    const some = search(3);
    expect(some.include).toHaveTextContent('Include 3 of 9 matching');
    expect(some.onSetExcerptsSelected).toHaveBeenCalledWith(['p1', 'p2', 'p3'], true);
    cleanup();
    expect(search(9).include).toHaveTextContent('Include 9 matching');
  });

  it('says why no matching post can be included', () => {
    const { include, onSetExcerptsSelected } = search(0);
    expect(include).toHaveTextContent('Include 9 matching');
    expect(include).toBeDisabled();
    expect(include).toHaveAttribute('title', 'Uncheck another post to make room.');
    expect(onSetExcerptsSelected).not.toHaveBeenCalled();
  });
});

describe('Check results', () => {
  const results = (p: LocalProposal, review: CloudReviewResult | null = null) => render(
    <ResultsPanel review={review} previousReview={null} proposal={p} stale={false} viewMode="after" privateNote="" cloudFailed={false}
      cloudError={null} canRetryCloud={false} readerName="Gemini" changedSinceFailure={false} canRunLocalResponse={false} onToggleEdit={nothing} onEditReplacement={nothing}
      onRetryCloud={nothing} onReread={nothing} onRunLocalResponse={nothing} onContinueToCloud={nothing} />,
  );

  it('says why the editor changed nothing instead of showing an empty panel', () => {
    const limit = 'The draft still contains wording you asked to keep out: custody. Review it before sending.';
    results(proposal({ outcome: 'retained_with_limit', edits: [], summary: { removed: [], newlyStated: [], stillInferable: [limit] } }));
    expect(screen.getByRole('region', { name: 'Check results' })).toHaveTextContent(limit);
  });

  it('counts two quotes from one earlier post as one post', () => {
    const quote = (sourceId: string, exactQuote: string) => ({ sourceId, exactQuote, verified: true, matchStart: 0, matchEnd: 1 });
    const review = {
      reviewId: 'r', snapshot: { snapshotId: 's', candidateVersion: 1, candidateText: 'The tram stop.', excerpts: [] },
      attributes: [{ topic: 'location', level: 'elevated' }], rejectedReasons: [],
      findings: [{ id: 'f1', topic: 'location', title: '', summary: '', whatCandidateAdds: '', necessaryAssumptions: '',
        citations: [quote('CANDIDATE', 'tram stop'), quote('E1', 'F train'), quote('E1', 'Midtown')] }],
    } as unknown as CloudReviewResult;
    results(proposal({ edits: [], outcome: 'no_change' }), review);
    expect(screen.getByText('3 clues link this post with 1 earlier post')).toBeInTheDocument();
  });
});

describe('Alias menu', () => {
  const renderMenu = () => render(
    <AliasMenu aliasName="" isExample={false} configured session={null} library={createDefaultLibrary()} attached needsLogin={false}
      syncState="idle" syncError={null} onRenameLocalAlias={nothing} onSignIn={nothing} onSignOut={nothing} onSelectAlias={nothing}
      onAddAlias={nothing} onDeleteAlias={nothing} onSyncNow={nothing} onExportJson={nothing} onImportJson={nothing}
      onReadError={nothing} onClearWorkspace={nothing} />,
  );

  it('closes on Escape without letting the workspace act on the same key, and returns focus', () => {
    const onKey = vi.fn((e: KeyboardEvent) => e.defaultPrevented);
    window.addEventListener('keydown', onKey);
    renderMenu();
    const trigger = screen.getByRole('button', { name: 'Default alias' });
    fireEvent.click(trigger);
    expect(screen.getByRole('menu')).toBeInTheDocument();
    fireEvent.keyDown(document.body, { key: 'Escape' });
    window.removeEventListener('keydown', onKey);
    expect(screen.queryByRole('menu')).toBeNull();
    expect(onKey).toHaveReturnedWith(true);
    expect(trigger).toHaveFocus();
  });

  it('opens on the menu again after it was closed with the name form open', () => {
    renderMenu();
    const trigger = screen.getByRole('button', { name: 'Default alias' });
    const openForm = () => {
      fireEvent.click(trigger);
      fireEvent.click(screen.getByRole('button', { name: '+ New alias' }));
      expect(screen.getByPlaceholderText('New alias name')).toBeInTheDocument();
    };
    openForm();
    fireEvent.click(trigger);
    openForm();
    fireEvent.click(screen.getByRole('menuitem', { name: 'Clear workspace' }));
    // The arrow keys open the menu without the reset a click does.
    fireEvent.keyDown(trigger, { key: 'ArrowDown' });
    expect(screen.getByRole('button', { name: '+ New alias' })).toBeInTheDocument();
  });
});

describe('Marked text', () => {
  it('keeps keyboard focus on an edit when it is switched off and on', () => {
    let current = proposal({
      edits: [
        { id: 'e0', originalText: 'Waiting', replacementText: 'I was waiting', rationale: '', category: 'remove_clue', start: 0, end: 7, accepted: true },
        { id: 'e1', originalText: 'tram stop', replacementText: 'transit stop', rationale: '', category: 'remove_clue', start: 15, end: 24, accepted: true },
      ],
    });
    const post = () => (
      <Post text="" marks={[]} textareaRef={{ current: null }} onChange={nothing} onBlur={nothing} onSelect={nothing} onSubmit={nothing}
        proposal={composeProposal(current)} selectionAction={null}
        onToggleEdit={(id) => {
          current = { ...current, edits: current.edits.map((e) => (e.id === id ? { ...e, accepted: !e.accepted } : e)) };
        }} />
    );
    const { rerender } = render(post());
    const edit = (id: string) => within(screen.getByTestId('visible-post-preview')).getAllByRole('button').find((b) => b.dataset.edit === id)!;
    const second = edit('e1');
    act(() => second.focus());
    for (const id of ['e1', 'e0', 'e1']) {
      fireEvent.keyDown(edit(id), { key: 'Enter' });
      rerender(post());
      expect(second).toHaveFocus();
    }
  });

  it('marks a keep-out where the check would find it, and nowhere else', () => {
    const at = (text: string, phrase: string) => phraseMarks(text, phrase, {}).map((m) => text.slice(m.start, m.end));
    expect(at('Ann planned it with ANN.', 'ann')).toEqual(['Ann', 'ANN']);
    expect(at('İzmir is home. Home!', 'home')).toEqual(['home', 'Home']);
    expect(at('My sister’s\nflat', "my sister's flat")).toEqual(['My sister’s\nflat']);
    expect(at('anything', ' ')).toEqual([]);
  });
});

describe('Landing example', () => {
  it('shows and announces the wording its switch selects', () => {
    render(<Showcase actions={null} readiness={null} endActions={null} />);
    const step = screen.getByRole('group', { name: 'Version of the new post' }).closest('li')!;
    const quote = step.querySelector('blockquote')!;
    // The two wordings differ in length, so the switch sits above them to stay under the pointer.
    expect(quote.compareDocumentPosition(screen.getByRole('group', { name: 'Version of the new post' }))).toBe(Node.DOCUMENT_POSITION_PRECEDING);
    expect(quote).toHaveAttribute('aria-live', 'polite');
    expect(quote).toHaveTextContent('waiting at the tram transit stop');
    expect(quote.querySelector('del')).toHaveAttribute('aria-hidden', 'true');
    expect(within(step).getByText('A stranger now has').parentElement).toHaveAttribute('aria-live', 'polite');
    expect(step).toHaveTextContent('No longer one island.');

    fireEvent.click(within(step).getByRole('button', { name: 'The draft' }));
    expect(quote).toHaveTextContent('waiting at the tram stop');
    expect(step).toHaveTextContent('A stranger now has… on one island.');
    expect(step).not.toHaveTextContent(/No longer one island|changed/);

    fireEvent.click(within(step).getByRole('button', { name: 'What Oversaid proposes' }));
    expect(quote.querySelector('ins')).toHaveTextContent('transit');
  });
});

describe('Stylesheets', () => {
  function styled(ui: ReactNode) {
    document.documentElement.dataset.theme = 'void';
    render(<>
      <style>{['src/alias.css', 'src/ui/workspace.css', 'src/ui/sidebar.css'].map((file) => readFileSync(file, 'utf8')).join('')}</style>
      {ui}
    </>);
  }

  it('show a ring on a settings checkbox reached by keyboard', () => {
    styled(<label className="setting-check"><input type="checkbox" />Save</label>);
    const box = screen.getByRole('checkbox');
    expect(getComputedStyle(box).outlineStyle).toBe('none');
    box.focus();
    expect(box.matches(':focus-visible')).toBe(true);
    expect(getComputedStyle(box).outlineStyle).toBe('solid');
  });

  it('colour an error in Run details like one in Settings', () => {
    styled(<div className="dialog"><p className="warn">Run error</p><div className="settings-group"><p role="alert">Settings error</p></div><p>Plain</p></div>);
    const color = (text: string) => getComputedStyle(screen.getByText(text)).color;
    expect(color('Run error')).toBe(color('Settings error'));
    expect(color('Run error')).not.toBe(color('Plain'));
  });

  it('keep the risk background on a word shared with earlier posts', () => {
    styled(<div className="ws-m17"><span className="ws-mk-risk">risk</span><span className="mk-shared ws-mk-risk">both</span><span className="mk-shared">shared</span></div>);
    const background = (text: string) => getComputedStyle(screen.getByText(text)).background;
    expect(background('both')).toBe(background('risk'));
    expect(background('both')).not.toBe(background('shared'));
  });

  it('hold the landing switch in place when the wording below it changes height', () => {
    styled(<div className="sc-item sc-edit">Proposal</div>);
    expect(getComputedStyle(screen.getByText('Proposal')).justifyContent).toBe('flex-start');
  });

  it('keep selected words in the draft visible', () => {
    styled(null);
    const rules = [...document.styleSheets].flatMap((sheet) => [...sheet.cssRules]) as CSSStyleRule[];
    const selection = rules.filter((rule) => rule.selectorText?.includes('.post-input::selection'));
    // The field's own text is transparent, so the selection has to name a colour.
    expect(selection.map((rule) => rule.style.color)).toEqual(['var(--ws-ink)']);
  });
});
