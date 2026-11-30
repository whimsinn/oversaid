import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import {
  buildCloudReviewPayload,
  buildPublicSnapshot,
  computeWordDiff,
  extractAllKeepOutPhrases,
  fitSendBudget,
  getPayloadByteLength,
  getPrivateContextCharCount,
  validateInputEnvelope,
} from './domain/boundary';
import { formatConcernsToken, inferTopicsFromPrivateNote } from './domain/concerns';
import { FICTIONAL_EXAMPLES } from './domain/examples';
import { formatArchiveSpan, planArchiveSend } from './domain/relevance';
import { keepOutCount } from './domain/validation';
import {
  createInitialWorkspaceState,
  getCurrentPublicSnapshot,
  getVisibleProposalText,
  hasPendingProposalTextChanges,
  isCloudReviewStale,
  workspaceReducer,
  type ExamplePreset,
} from './domain/reducer';
import type {
  CloudReviewResult,
  CloudRuntimeStatus,
  LocalRuntimeStatus,
  PublicSnapshot,
} from './domain/types';
import { LIMITS, PINNED_CLOUD_MODEL } from './domain/types';
import { waitWithSignal } from './ai/abort';
import { getCloudRuntimeStatus } from './ai/firebaseClient';
import {
  checkLocalRuntimeStatus,
  downloadLocalModel,
  LocalUnavailableError,
  runApprovedCloudReview,
  runLocalPrivateEdit,
} from './ai/hybridService';
import {
  formatWebGpuModelName,
  getConfiguredWebGpuModelId,
  recommendWebGpuModelId,
  WEBGPU_MODEL_OPTIONS,
} from './ai/webgpuLocal';
import { hasRehearsal, hasRehearsedReading, rehearseCloud, rehearseLocal, REHEARSAL_MODEL } from './rehearsal';
import { composeProposal, phraseMarks, renderMarked, sharedWordMarks, type Mark } from './ui/marks';
import { Dialog } from './ui/Dialog';
import { Menu } from './ui/Menu';
import { Post } from './ui/Post';
import { Landing } from './ui/Landing';
import { Wordmark } from './ui/Wordmark';
import { ThemeSwitch, useTheme } from './ui/theme';
import { WorkspaceSidebar } from './ui/WorkspaceSidebar';
import { Soundings, useEvaluationSession } from './ui/Soundings';
import { AccountMenu, type AccountIdentity, type AccountPage, type DriveSyncState } from './ui/AccountMenu';
import { AccountPages } from './ui/AccountPages';
import { useWorkspaceHistory } from './ui/useWorkspaceHistory';
import { DriveWriter } from './storage/driveWriter';
import { clearSignInReturn, saveSignInReturn, type SignInReturn, type OutgoingStage } from './storage/signInReturn';
import { finishedRunSummary, historyEnabled, historyScope, saveFinishedRun, type SavedRun } from './storage/runHistory';
import { AliasMenu } from './ui/AliasMenu';
import { ConcernsPanel } from './ui/ConcernsPanel';
import { PostsPanel } from './ui/PostsPanel';
import { AskPanel } from './ui/AskPanel';
import { ResultsPanel } from './ui/ResultsPanel';
import { ReturnGlyph } from './ui/WorkspaceIcons';
import {
  addAliasToLibrary,
  aliasToExcerpts,
  DriveAuthExpiredError,
  createDefaultLibrary,
  getActiveAlias,
  isDriveAuthConfigured,
  loadLibraryFromDrive,
  parseLibraryJson,
  removeAliasFromLibrary,
  rememberDriveConnection,
  returningDriveAccount,
  finishDriveRedirect,
  signInWithGoogleDrive,
  signOutGoogleDrive,
  updateAliasWritings,
  type DriveUserSession,
  type OversaidDriveLibrary,
} from './storage/driveLibrary';

function makeId(prefix: string): string {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
}

type View = 'landing' | 'work' | 'soundings' | AccountPage;
type InlinePanel = 'none' | 'concerns' | 'posts';

const HASH: Record<View, string> = { landing: '', work: '#/workspace', soundings: '#/evaluation', profile: '#/profile', support: '#/support' };
function viewFromHash(): View {
  if (typeof window === 'undefined') return 'landing';
  const h = window.location.hash;
  return (Object.keys(HASH) as View[]).find(view => HASH[view] === h) ?? 'landing';
}

export function App({ signInReturn = null }: { signInReturn?: SignInReturn | null } = {}) {
  const [state, dispatch] = useReducer(workspaceReducer, signInReturn, saved => saved?.state ?? createInitialWorkspaceState(1));
  const stateRef = useRef(state);
  stateRef.current = state;

  // The words being typed live here; a version is committed when the writer pauses,
  // leaves the field, or acts. Versions then mean something, and so does Undo.
  const [draft, setDraft] = useState(signInReturn?.state.candidateText ?? '');
  const draftRef = useRef('');
  draftRef.current = draft;
  const ownCommit = useRef<string | null>(null);
  useEffect(() => {
    if (state.candidateText === ownCommit.current) return;
    ownCommit.current = null;
    setDraft(state.candidateText);
  }, [state.candidateText]);

  const commit = useCallback(() => {
    const text = draftRef.current;
    if (text === stateRef.current.candidateText) return;
    ownCommit.current = text;
    flushSync(() => dispatch({ type: 'SET_CANDIDATE_TEXT', text }));
  }, []);

  useEffect(() => {
    if (draft === stateRef.current.candidateText) return;
    const t = window.setTimeout(commit, 900);
    return () => window.clearTimeout(t);
  }, [draft, commit]);

  const live = useMemo(() => ({ ...state, candidateText: draft }), [state, draft]);

  const evaluation = useEvaluationSession();
  const [view, setViewState] = useState<View>(() => viewFromHash());
  useEffect(() => {
    document.title = view === 'profile' ? 'Profile | Oversaid' : view === 'support' ? 'Help & contact | Oversaid' : 'Oversaid | Post privacy editor';
  }, [view]);
  const setView = useCallback((v: View) => {
    setViewState(v);
    if (typeof document !== 'undefined') {
      document.scrollingElement?.scrollTo?.({ top: 0, behavior: 'instant' });
    }
    const hash = HASH[v];
    if (typeof window !== 'undefined' && window.location.hash !== hash) {
      window.history.pushState(null, '', hash || window.location.pathname + window.location.search);
    }
  }, []);
  useEffect(() => {
    const sync = () => setViewState(viewFromHash());
    window.addEventListener('popstate', sync);
    window.addEventListener('hashchange', sync);
    return () => {
      window.removeEventListener('popstate', sync);
      window.removeEventListener('hashchange', sync);
    };
  }, []);

  // ---------- m17 workspace UI state ----------
  const [panel, setPanel] = useState<InlinePanel>(signInReturn?.panel ?? 'none');
  const [stage, setStage] = useState<OutgoingStage | null>(signInReturn?.stage ?? null);
  const [askDetailsOpen, setAskDetailsOpen] = useState(false);
  const [viewMode, setViewMode] = useState<'before' | 'after'>(signInReturn?.viewMode ?? 'after');
  const [boxFocused, setBoxFocused] = useState(false);
  const [localAliasName, setLocalAliasName] = useState(signInReturn?.localAliasName ?? '');
  const [morePrivateOpen, setMorePrivateOpen] = useState(signInReturn?.morePrivateOpen ?? false);
  const postEntry = useRef(signInReturn?.postEntry ?? null);
  const concernEntry = useRef(signInReturn?.concernEntry ?? null);
  const [lastPickedIds, setLastPickedIds] = useState<ReadonlySet<string>>(() => new Set());
  const [lastRetrievalCount, setLastRetrievalCount] = useState<{ picked: number; eligible: number } | null>(null);
  const [sidebarOpen, setSidebarOpen] = useState(() => {
    if (!window.matchMedia?.('(min-width: 1000px)').matches) return false;
    try { return localStorage.getItem('oversaid.sidebar') !== 'closed'; } catch { return true; }
  });
  const toggleSidebar = (open: boolean) => {
    setSidebarOpen(open);
    if (window.matchMedia?.('(min-width: 1000px)').matches) {
      try { localStorage.setItem('oversaid.sidebar', open ? 'open' : 'closed'); } catch { /* Optional preference. */ }
    }
  };
  const [settingsOpen, setSettingsOpen] = useState(signInReturn?.settingsOpen ?? false);
  const [returningAccount, setReturningAccount] = useState<AccountIdentity | null>(null);
  const [replacement, setReplacement] = useState<ExamplePreset | 'clear' | 'blank' | null>(null);
  const [selection, setSelection] = useState<{ start: number; end: number } | null>(null);
  const [copiedText, setCopiedText] = useState<string | null>(null);
  const copyAttempt = useRef(0);
  const [notice, setNotice] = useState<string | null>(null);
  const [theme, setTheme] = useTheme();

  const [localRuntime, setLocalRuntime] = useState<LocalRuntimeStatus>({
    availability: 'checking',
    downloadProgress: null,
    contextWindowTokens: null,
    detail: 'Checking for Gemini Nano on this device…',
    browserUserAgent: typeof navigator !== 'undefined' ? navigator.userAgent : '',
    chromeVersion: null,
  });
  const [downloading, setDownloading] = useState(false);
  const [selectedWebGpuModel, setSelectedWebGpuModel] = useState(getConfiguredWebGpuModelId);
  const [localStage, setLocalStage] = useState('');
  const [cloudRuntime] = useState<CloudRuntimeStatus>(() => getCloudRuntimeStatus());

  // Optional Google Drive hidden appDataFolder sync for alias earlier-post histories.
  // Private notes, keep-outs, pins and drafts never leave this tab.
  const [driveSession, setDriveSession] = useState<DriveUserSession | null>(null);
  const [driveLibrary, setDriveLibrary] = useState<OversaidDriveLibrary | null>(signInReturn?.library ?? null);
  const [attached, setAttached] = useState(signInReturn?.attached ?? true);
  const [driveSyncState, setDriveSyncState] = useState<DriveSyncState>('idle');
  const [driveSyncError, setDriveSyncError] = useState<string | null>(null);
  const [needsDriveLogin, setNeedsDriveLogin] = useState(false);
  const driveConfigured = useMemo(() => isDriveAuthConfigured(), []);
  const driveWriter = useRef<DriveWriter | null>(null);
  const lastDriveAccount = useRef<string | null>(signInReturn?.owner ?? null);
  const returningWriter = useRef(signInReturn?.writer ?? null);
  const leavingForGoogle = useRef(false);
  const connectionAttempt = useRef(0);
  const saveAttempt = useRef(0);
  const libraryAttached = attached && state.exampleTag === null;

  // Capture local changes before switching aliases, including during the autosave delay.
  const currentLibrary = useMemo(() => driveLibrary && libraryAttached
    ? updateAliasWritings(driveLibrary, driveLibrary.activeAliasId, state.excerpts)
    : driveLibrary, [driveLibrary, libraryAttached, state.excerpts]);
  const latestLibrary = useRef(currentLibrary);
  latestLibrary.current = currentLibrary;
  const runScope = historyScope(driveSession?.uid);
  const identity = driveSession ?? returningAccount;
  const history = useWorkspaceHistory(runScope, driveSession ? currentLibrary?.runs : undefined, state.receipts);
  const accountActions = {
    account: identity, configured: driveConfigured, connected: Boolean(driveSession) && !needsDriveLogin, connecting: driveSyncState === 'connecting',
    onSettings: () => setSettingsOpen(true), onPage: setView,
    onConnect: () => void handleDriveSignIn(), onSignOut: () => void handleDriveSignOut(),
  };
  const accountUid = useRef(driveSession?.uid);
  accountUid.current = driveSession?.uid;
  const runAlias = state.exampleTag?.label || (libraryAttached && currentLibrary && getActiveAlias(currentLibrary).name) || localAliasName || 'Temporary alias';

  const persistDriveLibrary = useCallback(async (library: OversaidDriveLibrary) => {
    const writer = driveWriter.current;
    if (!writer || writer.isSaved(library)) return;
    const attempt = ++saveAttempt.current;
    setDriveSyncState('syncing');
    setDriveSyncError(null);
    try {
      await writer.save(library);
      if (writer !== driveWriter.current || attempt !== saveAttempt.current || latestLibrary.current !== library) return;
      setDriveSyncState('synced');
      setNeedsDriveLogin(false);
    } catch (error) {
      if (writer !== driveWriter.current || attempt !== saveAttempt.current) return;
      setDriveSyncState('error');
      setDriveSyncError(error instanceof Error ? error.message : String(error));
      setNeedsDriveLogin(error instanceof DriveAuthExpiredError);
    }
  }, []);

  const checkpointForGoogle = useRef<() => void>(() => {});
  checkpointForGoogle.current = () => {
    const current = stateRef.current;
    if (current.activeCloudJob || current.activeLocalJob || downloading) {
      throw new Error('Let the current review or download finish before signing in on this tab.');
    }
    saveSignInReturn({
      state: workspaceReducer(current, { type: 'SET_CANDIDATE_TEXT', text: draftRef.current }),
      library: latestLibrary.current, writer: driveWriter.current?.checkpoint() ?? returningWriter.current,
      owner: driveSession?.uid ?? lastDriveAccount.current ?? identity?.uid ?? null,
      attached, localAliasName, panel, stage, viewMode, settingsOpen, morePrivateOpen,
      postEntry: postEntry.current, concernEntry: concernEntry.current,
    });
    leavingForGoogle.current = true;
  };

  const handleDriveSignIn = async (restored?: DriveUserSession, freshGrant = !restored) => {
    const attempt = ++connectionAttempt.current;
    setDriveSyncState('connecting');
    setDriveSyncError(null);
    try {
      const reconnectUid = returningWriter.current ? lastDriveAccount.current ?? undefined : identity?.uid;
      const session = restored ?? await signInWithGoogleDrive(reconnectUid, () => {
        if (attempt !== connectionAttempt.current) throw new Error('Sign-in cancelled.');
        checkpointForGoogle.current();
      });
      if (attempt !== connectionAttempt.current) return;
      if (driveSession && driveWriter.current && driveLibrary) {
        if (session.uid !== driveSession.uid) {
          throw new Error('Choose the same Google account to save pending changes, or sign out first.');
        }
        // The remote copy may predate local edits. Keep the tab's library on reconnect.
        driveWriter.current.reconnect(session.accessToken);
      } else if (returningWriter.current) {
        if (session.uid !== lastDriveAccount.current) throw new Error('Reconnect with the same Google account to save your changes.');
        driveWriter.current = DriveWriter.resume(session.accessToken, returningWriter.current);
        returningWriter.current = null;
      } else {
        const signingIntoDifferentAccount = lastDriveAccount.current !== null && lastDriveAccount.current !== session.uid;
        const tabHasEarlierPosts = stateRef.current.exampleTag === null &&
          stateRef.current.excerpts.some((post) => post.text.trim());
        if (signingIntoDifferentAccount && (latestLibrary.current || tabHasEarlierPosts)) {
          throw new Error('Export any earlier posts you want to keep, then clear the workspace before connecting a different Google account.');
        }
        const loaded = await loadLibraryFromDrive(session.accessToken);
        if (attempt !== connectionAttempt.current) return;
        let library = loaded.fileId ? loaded.library : latestLibrary.current ?? loaded.library;
        const active = getActiveAlias(library);
        const guestLibrary = latestLibrary.current;
        if (loaded.fileId && guestLibrary) {
          // Keep other aliases from an imported backup when connecting to an existing account.
          for (const alias of guestLibrary.aliases) {
            if (stateRef.current.exampleTag === null && alias.id === guestLibrary.activeAliasId) continue;
            const sameId = library.aliases.find(a => a.id === alias.id);
            if (sameId && sameId.name === alias.name && updateAliasWritings(library, sameId.id, aliasToExcerpts(alias)) === library) continue;
            if (sameId && !alias.writings.length) continue;
            if (sameId) {
              library = addAliasToLibrary(library, alias.name);
              library = updateAliasWritings(library, library.activeAliasId, aliasToExcerpts(alias));
            } else library = { ...library, aliases: [...library.aliases, alias], updatedAt: new Date().toISOString() };
          }
          library = { ...library, activeAliasId: active.id };
        }
        if (stateRef.current.exampleTag === null) {
          const tabPosts = stateRef.current.excerpts;
          if (tabPosts.some(p => p.text.trim())) {
            const updated = updateAliasWritings(library, active.id, tabPosts);
            if (active.writings.length && updated !== library) {
              library = addAliasToLibrary(library, localAliasName || (guestLibrary && getActiveAlias(guestLibrary).name) || 'Imported writing');
              library = updateAliasWritings(library, library.activeAliasId, tabPosts);
            } else library = updated;
          }
          dispatch({ type: 'REPLACE_EXCERPTS', excerpts: aliasToExcerpts(getActiveAlias(library)) });
        }
        driveWriter.current = new DriveWriter(session.accessToken, loaded.fileId, loaded.library);
        setDriveLibrary(library);
        setAttached(true);
      }
      lastDriveAccount.current = session.uid;
      if (freshGrant) rememberDriveConnection(session);
      setReturningAccount(session);
      setDriveSession(session);
      setDriveSyncState('synced');
      setNeedsDriveLogin(false);
      setNotice('Connected to Google Drive.');
    } catch (err) {
      if (attempt !== connectionAttempt.current) return;
      if (leavingForGoogle.current) {
        clearSignInReturn();
        leavingForGoogle.current = false;
      }
      setDriveSyncState('error');
      setDriveSyncError(err instanceof Error ? err.message : String(err));
      setNotice('Google Drive could not connect. Open Settings for details.');
    }
  };

  const redirectResult = useRef<ReturnType<typeof finishDriveRedirect> | null>(null);
  useEffect(() => {
    let live = true;
    const attempt = connectionAttempt.current;
    const current = () => live && attempt === connectionAttempt.current;
    const restore = async () => {
      if (signInReturn) {
        setDriveSyncState('connecting');
        const result = await (redirectResult.current ??= finishDriveRedirect());
        if (!current()) return;
        if (result) { await handleDriveSignIn(result, true); return; }
        setNotice('Sign-in did not finish. Your workspace is back.');
        setDriveSyncState('idle');
      }
      const account = await returningDriveAccount();
      if (!current() || !account) return;
      setReturningAccount(account);
      if (account.accessToken) void handleDriveSignIn({ ...account, accessToken: account.accessToken });
    };
    void restore().catch(() => {
      if (signInReturn && current()) {
        setDriveSyncState('error');
        setDriveSyncError('Google sign-in could not finish. Your workspace is back. Try connecting again.');
      }
    });
    const returnedByBack = (event: PageTransitionEvent) => {
      if (!event.persisted || !leavingForGoogle.current) return;
      clearSignInReturn();
      leavingForGoogle.current = false;
      ++connectionAttempt.current;
      setDriveSyncState('idle');
      setNotice('Sign-in cancelled. Your workspace is back.');
    };
    window.addEventListener('pageshow', returnedByBack);
    return () => { live = false; window.removeEventListener('pageshow', returnedByBack); };
  }, []);

  const handleDriveSignOut = async () => {
    const attempt = ++connectionAttempt.current;
    const generation = stateRef.current.sessionGeneration;
    const writer = driveWriter.current;
    driveWriter.current = null;
    returningWriter.current = null;
    setReturningAccount(null);
    setDriveSession(null);
    setDriveLibrary(null);
    setDriveSyncState('connecting');
    setDriveSyncError(null);
    setNeedsDriveLogin(false);
    try {
      await Promise.all([writer && currentLibrary && writer.save(currentLibrary), signOutGoogleDrive()]);
      if (attempt === connectionAttempt.current) setNotice('Drive disconnected. New changes stay in this tab.');
    } catch (error) {
      if (attempt === connectionAttempt.current) {
        setNotice('Drive disconnected with an error. Export your library to keep a local copy.');
        if (generation === stateRef.current.sessionGeneration) setDriveLibrary(previous => previous ?? currentLibrary);
        setDriveSyncError(error instanceof Error ? error.message : String(error));
      }
    } finally {
      if (attempt === connectionAttempt.current) setDriveSyncState('idle');
    }
  };

  const activateLibrary = (library: OversaidDriveLibrary) => {
    setDriveLibrary(library);
    if (stateRef.current.exampleTag !== null) return;
    setAttached(true);
    dispatch({ type: 'REPLACE_EXCERPTS', excerpts: aliasToExcerpts(getActiveAlias(library)) });
  };

  const handleSelectAlias = (aliasId: string) => {
    if (!currentLibrary || !currentLibrary.aliases.some((a) => a.id === aliasId)) return;
    activateLibrary({ ...currentLibrary, activeAliasId: aliasId, updatedAt: new Date().toISOString() });
  };

  const handleAddAlias = (name: string) => {
    const base = currentLibrary ?? createDefaultLibrary();
    const next = addAliasToLibrary(base, name);
    activateLibrary(!libraryAttached && state.exampleTag === null
      ? updateAliasWritings(next, next.activeAliasId, state.excerpts)
      : next);
  };

  const handleDeleteAlias = (aliasId: string) => {
    if (!currentLibrary) return;
    const next = removeAliasFromLibrary(currentLibrary, aliasId);
    if (next === currentLibrary) return;
    if (libraryAttached && aliasId === currentLibrary.activeAliasId) activateLibrary(next);
    else setDriveLibrary(next);
  };

  const handleSyncNow = async () => {
    if (needsDriveLogin || !driveSession) { await handleDriveSignIn(); return; }
    const writer = driveWriter.current;
    if (!currentLibrary || !writer) return;
    if (!writer.isSaved(currentLibrary)) {
      await persistDriveLibrary(currentLibrary);
      if (!writer.isSaved(currentLibrary)) return;
    }
    setDriveSyncState('syncing');
    try {
      const remote = await loadLibraryFromDrive(driveSession.accessToken);
      if (writer !== driveWriter.current || latestLibrary.current !== currentLibrary) return;
      driveWriter.current = new DriveWriter(driveSession.accessToken, remote.fileId, remote.library);
      setDriveLibrary(remote.library);
      if (libraryAttached && !stateRef.current.exampleTag) {
        dispatch({ type: 'REPLACE_EXCERPTS', excerpts: aliasToExcerpts(getActiveAlias(remote.library)) });
      }
      setDriveSyncState('synced');
      setDriveSyncError(null);
    } catch (error) {
      if (driveWriter.current !== writer) return;
      setDriveSyncState('error');
      setDriveSyncError(error instanceof Error ? error.message : String(error));
      setNeedsDriveLogin(error instanceof DriveAuthExpiredError);
    }
  };

  const handleExportLibrary = () => {
    const base = createDefaultLibrary();
    let exportLib = currentLibrary ?? base;
    if (state.exampleTag === null && (!currentLibrary || !attached)) {
      if (currentLibrary && state.excerpts.some((e) => e.text.trim())) {
        exportLib = addAliasToLibrary(currentLibrary, localAliasName || 'Temporary alias');
      }
      if (exportLib !== currentLibrary) {
        exportLib = updateAliasWritings(exportLib, exportLib.activeAliasId, state.excerpts);
      }
    }
    const { runs: _runs, saveRuns: _preference, ...writingBackup } = exportLib;
    const blob = new Blob([JSON.stringify(writingBackup, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'oversaid-earlier-posts.json';
    a.click();
    URL.revokeObjectURL(url);
    setNotice('Exported earlier posts as JSON.');
  };

  const handleImportLibrary = (rawText: string) => {
    try {
      const imported = parseLibraryJson(JSON.parse(rawText));
      activateLibrary({ ...imported, runs: currentLibrary?.runs, saveRuns: currentLibrary?.saveRuns });
      const active = getActiveAlias(imported);
      setNotice(`Imported ${active.writings.length} earlier ${active.writings.length === 1 ? 'post' : 'posts'} for “${active.name}”.`);
    } catch (err) {
      setNotice(`Could not import earlier posts: ${err instanceof Error ? err.message : String(err)}`);
    }
  };

  useEffect(() => {
    if (!driveSession || !currentLibrary || !driveWriter.current || needsDriveLogin) return;
    if (driveWriter.current.isSaved(currentLibrary)) {
      setDriveSyncState('synced');
      setDriveSyncError(null);
      return;
    }
    setDriveSyncState('syncing');
    const timer = window.setTimeout(() => void persistDriveLibrary(currentLibrary), 800);
    return () => window.clearTimeout(timer);
  }, [currentLibrary, driveSession, needsDriveLogin, persistDriveLibrary]);

  useEffect(() => {
    if (!driveSession || !currentLibrary || driveWriter.current?.isSaved(currentLibrary)) return;
    const warn = (event: BeforeUnloadEvent) => {
      if (leavingForGoogle.current || driveWriter.current?.isSaved(currentLibrary)) return;
      event.preventDefault();
      event.returnValue = '';
    };
    const flush = () => {
      if (!leavingForGoogle.current && document.visibilityState === 'hidden' && !needsDriveLogin) void persistDriveLibrary(currentLibrary);
    };
    window.addEventListener('beforeunload', warn);
    document.addEventListener('visibilitychange', flush);
    return () => {
      window.removeEventListener('beforeunload', warn);
      document.removeEventListener('visibilitychange', flush);
    };
  }, [currentLibrary, driveSession, needsDriveLogin, persistDriveLibrary]);

  const fieldRef = useRef<HTMLTextAreaElement>(null);
  const cloudAbortRef = useRef<AbortController | null>(null);
  const localRunRef = useRef<{ requestId: string; controller: AbortController } | null>(null);
  const copyTimer = useRef<number | null>(null);

  useEffect(() => {
    void checkLocalRuntimeStatus().then((status) => {
      setLocalRuntime(status);
      if (status.engine === 'webgpu' && !status.modelId) {
        void recommendWebGpuModelId().then((recommended) => {
          setSelectedWebGpuModel((prev) => (prev === getConfiguredWebGpuModelId() ? recommended : prev));
        });
      }
    });
  }, []);

  useEffect(() => {
    if (downloading || localRuntime.availability !== 'downloading') return;
    let active = true;
    const timer = window.setInterval(() => {
      void checkLocalRuntimeStatus().then((status) => {
        if (active) setLocalRuntime(status);
      });
    }, 3000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [localRuntime.availability, downloading]);

  useEffect(() => {
    const running = localRunRef.current;
    if (running && running.requestId !== state.activeLocalJob?.requestId) running.controller.abort();
  }, [state.activeLocalJob?.requestId]);

  useEffect(
    () => () => {
      cloudAbortRef.current?.abort();
      localRunRef.current?.controller.abort();
      copyAttempt.current++;
      if (copyTimer.current !== null) window.clearTimeout(copyTimer.current);
    },
    [],
  );

  // ---------- derived ----------
  const previewing = stage !== null;
  const visibleText = getVisibleProposalText(live);
  const displayedText = stage?.text ?? (
    viewMode === 'before' && state.pendingProposal ? state.pendingProposal.snapshot.candidateText : visibleText
  );
  const displayedTextRef = useRef(displayedText);
  displayedTextRef.current = displayedText;
  const copied = !stage && copiedText !== null && copiedText === displayedText;
  const copiedExcerpt = copiedText?.trim().slice(0, LIMITS.MAX_EXCERPT_CHARS) ?? '';
  const copiedExcerptExists = copied && state.excerpts.some((e) => e.text.trim() === copiedExcerpt.trim());
  const pendingHasDiff = hasPendingProposalTextChanges(state);
  const stale = isCloudReviewStale(live);
  const currentSnapshot = useMemo(() => getCurrentPublicSnapshot(live), [live]);

  const outgoingSnapshot: PublicSnapshot = useMemo(
    () =>
      buildPublicSnapshot(
        stage?.version ?? (pendingHasDiff ? state.candidateVersion + 1 : state.candidateVersion),
        stage?.text ?? visibleText,
        stage?.stagedExcerpts ?? state.excerpts,
        stage?.topics ?? state.reviewTopics,
      ),
    [stage, pendingHasDiff, state.candidateVersion, visibleText, state.excerpts, state.reviewTopics],
  );

  // A full-archive packet can hold hundreds of posts, so measure it once per staged snapshot, not per render.
  const bytes = useMemo(
    () => (previewing ? getPayloadByteLength(buildCloudReviewPayload(outgoingSnapshot)) : 0),
    [previewing, outgoingSnapshot],
  );
  const visibleKeepOuts = useMemo(() => {
    if (!previewing) return [];
    const phrases = extractAllKeepOutPhrases(state.privateNote, state.explicitKeepOuts);
    if (phrases.length === 0) return [];
    return [
      { label: 'this post', text: outgoingSnapshot.candidateText },
      ...outgoingSnapshot.excerpts.map((ex) => ({ label: ex.sourceId, text: ex.text })),
    ]
      .filter((source) => phrases.some((phrase) => keepOutCount(source.text, phrase) > 0))
      .map((source) => source.label);
  }, [previewing, outgoingSnapshot, state.privateNote, state.explicitKeepOuts]);

  const envelopeIssues = useMemo(
    () =>
      validateInputEnvelope({
        candidateText: displayedText,
        privateNote: state.privateNote,
        intendedPoint: state.intendedPoint,
        explicitKeepOuts: state.explicitKeepOuts,
        excerpts: state.excerpts,
      }),
    [displayedText, state.privateNote, state.intendedPoint, state.explicitKeepOuts, state.excerpts],
  );

  const privateCount = getPrivateContextCharCount(state.privateNote, state.intendedPoint, state.explicitKeepOuts);
  const nonEmptyExcerpts = useMemo(() => state.excerpts.filter((e) => e.text.trim().length > 0), [state.excerpts]);
  const eligibleCount = useMemo(() => nonEmptyExcerpts.filter((e) => e.selected).length, [nonEmptyExcerpts]);
  const hasDraft = draft.trim().length > 0;
  const proposal = state.pendingProposal;
  const hasProposalEdits = Boolean(proposal && proposal.edits.length > 0);
  const isExample = state.exampleTag !== null;
  const scripted = isExample ? FICTIONAL_EXAMPLES.find((e) => e.id === state.exampleTag?.id) : undefined;

  const occupied = Boolean(
    draft.trim().length > 0 ||
      state.excerpts.length > 0 ||
      privateCount > 0 ||
      state.pins.length > 0 ||
      state.receipts.length > 0 ||
      state.candidateHistory.length > 0,
  );

  const exampleContextMatches = Boolean(
    scripted &&
      state.privateNote === scripted.privateNote &&
      state.intendedPoint === scripted.intendedPoint &&
      state.pins.length === 0 &&
      JSON.stringify(state.explicitKeepOuts) === JSON.stringify(scripted.explicitKeepOuts) &&
      state.excerpts.length === scripted.excerpts.length &&
      state.excerpts.every((e, i) => {
        const ex = scripted.excerpts[i]!;
        return (
          e.sourceId === `E${i + 1}` &&
          e.text === ex.text &&
          e.selected === ex.selected &&
          e.suppliedDate === ex.suppliedDate &&
          e.localLabel === ex.localLabel
        );
      }),
  );

  const isUntouchedExample = Boolean(
    isExample &&
      scripted &&
      draft === scripted.candidateText &&
      state.receipts.length === 0 && !stage && !proposal && !state.cloudReview &&
      !state.activeLocalJob && !state.activeCloudJob &&
      exampleContextMatches &&
      state.candidateHistory.length === 0,
  );

  const localLive = localRuntime.availability === 'available';
  const nanoSettled = localRuntime.availability === 'unavailable' || localRuntime.availability === 'unsupported';
  const localRehearsal =
    !localLive &&
    !downloading &&
    localRuntime.availability !== 'checking' &&
    exampleContextMatches &&
    hasRehearsal(currentSnapshot.candidateText);
  const cloudLive = cloudRuntime.configured;
  function hasScriptedSnapshot(snapshot: PublicSnapshot | null): snapshot is PublicSnapshot {
    return Boolean(scripted && snapshot && hasRehearsedReading(snapshot.candidateText) &&
      snapshot.excerpts.every(post => scripted.excerpts.some(ex => ex.text === post.text && ex.suppliedDate === (post.suppliedDate ?? ''))));
  }
  const cloudRehearsal = !cloudLive && hasScriptedSnapshot(outgoingSnapshot);

  const canUndo = state.candidateHistory.some((h) => h.text.trim().length > 0);

  // ---------- local editor ----------
  const runLocal = useCallback(
    async (
      origin: 'local_preparation' | 'local_response_to_cloud',
      review: CloudReviewResult | null,
      rehearse: boolean,
    ) => {
      const s = stateRef.current;
      const snapshot = origin === 'local_response_to_cloud' && review ? review.snapshot : getCurrentPublicSnapshot(s);
      const requestId = makeId('local');
      localRunRef.current?.controller.abort();
      const controller = new AbortController();
      localRunRef.current = { requestId, controller };
      setLocalStage('');
      dispatch({
        type: 'START_LOCAL_JOB',
        requestId,
        snapshot,
        startedAt: new Date().toISOString(),
      });
      const common = {
        requestId,
        sessionGeneration: s.sessionGeneration,
        origin,
        snapshot,
        privateContextRevision: s.privateContextRevision,
        privateNote: s.privateNote,
        explicitKeepOuts: s.explicitKeepOuts,
        pins: s.pins,
        cloudReview: origin === 'local_response_to_cloud' ? review : null,
      };
      try {
        const result = rehearse
          ? await rehearseLocal(common)
          : await runLocalPrivateEdit({
              ...common,
              intendedPoint: s.intendedPoint,
              signal: controller.signal,
              onStage: (message) => {
                if (localRunRef.current?.requestId === requestId) setLocalStage(message);
              },
            });
        if (controller.signal.aborted || localRunRef.current?.requestId !== requestId) return;
        dispatch({ type: 'COMPLETE_LOCAL_JOB', proposal: result });
        if (result.edits.length > 0) setViewMode('after');
      } catch (err) {
        if (controller.signal.aborted) {
          void checkLocalRuntimeStatus().then(setLocalRuntime);
          return;
        }
        if (err instanceof LocalUnavailableError) {
          void checkLocalRuntimeStatus().then(setLocalRuntime);
        }
        dispatch({
          type: 'FAIL_LOCAL_JOB',
          requestId,
          sessionGeneration: s.sessionGeneration,
          error: err instanceof Error ? err.message : String(err),
        });
      } finally {
        if (localRunRef.current?.requestId === requestId) localRunRef.current = null;
      }
    },
    [],
  );

  const cancelLocal = useCallback(() => {
    const active = stateRef.current.activeLocalJob;
    localRunRef.current?.controller.abort();
    localRunRef.current = null;
    setLocalStage('');
    if (active) {
      dispatch({
        type: 'CANCEL_LOCAL_JOB',
        requestId: active.requestId,
        sessionGeneration: active.sessionGeneration,
      });
    }
  }, []);

  const cancelCloud = useCallback(() => {
    const { activeCloudJob, receipts } = stateRef.current;
    if (!activeCloudJob) return;
    cloudAbortRef.current?.abort();
    setNotice(activeCloudJob.rehearsal ? 'Example review stopped.' :
      receipts.some(r => r.requestId === activeCloudJob.requestId) ? 'Review stopped. The approved version was already sent.' : 'Review stopped before sending.');
  }, []);

  const canPrepare =
    hasDraft &&
    envelopeIssues.length === 0 &&
    state.localStatus !== 'running' &&
    state.cloudStatus !== 'running' &&
    (localLive || localRehearsal);

  const prepare = () => {
    if (!canPrepare) return;
    commit();
    setStage(null);
    setPanel('none');
    setNotice(null);
    // Reviews include the whole archive. Only an archive too large for one send is narrowed.
    const { fitted, overflow } = fitSendBudget(stateRef.current.excerpts);
    setLastRetrievalCount(
      overflow.length > 0 ? { picked: fitted.length, eligible: fitted.length + overflow.length } : null,
    );
    void runLocal('local_preparation', null, !localLive);
  };

  // ---------- cloud reader ----------
  const sendSnapshot = useCallback(
    async (snapshot: PublicSnapshot, rehearse: boolean) => {
      if (cloudAbortRef.current || stateRef.current.activeCloudJob !== null) return;
      const gen = stateRef.current.sessionGeneration;
      const privRev = stateRef.current.privateContextRevision;
      const requestId = makeId('cloud');
      const receiptId = makeId('rcpt');
      let savedSendTime: string | null = null;
      const remember = (status: SavedRun['status'], review?: CloudReviewResult) => {
        if (!savedSendTime) return;
        try {
          const result = { id: receiptId, alias: runAlias, sentAt: savedSendTime, snapshot, status, review };
          if (driveSession) {
            if (accountUid.current !== driveSession.uid) return;
            const summary = finishedRunSummary(result);
            setDriveLibrary(lib => lib && lib.saveRuns !== false
              ? { ...lib, runs: [...(lib.runs ?? []), summary], updatedAt: new Date().toISOString() }
              : lib);
          } else saveFinishedRun(runScope, result);
        } catch {
          setNotice('This run could not be saved. Check available browser storage. The send receipt is still in this tab.');
        }
      };
      const controller = new AbortController();
      cloudAbortRef.current = controller;
      dispatch({
        type: 'START_CLOUD_JOB',
        requestId,
        snapshot,
        startedAt: new Date().toISOString(),
        commitPendingProposal: false,
        rehearsal: rehearse,
      });
      setStage(null);
      setAskDetailsOpen(false);
      setPanel('none');
      setNotice(null);
      try {
        const review = await waitWithSignal(controller.signal, () => rehearse
          ? rehearseCloud({ requestId, sessionGeneration: gen, snapshot })
          : runApprovedCloudReview({
              requestId,
              sessionGeneration: gen,
              snapshot,
              signal: controller.signal,
              onDispatch: () => {
                controller.signal.throwIfAborted();
                const dispatchedAt = new Date().toISOString();
                try {
                  if (driveSession ? latestLibrary.current?.saveRuns !== false : historyEnabled(runScope)) savedSendTime = dispatchedAt;
                } catch {
                  // Blocked browser storage leaves this send in the session only.
                }
                dispatch({
                  type: 'DISPATCH_CLOUD_REQUEST',
                  scope: runScope,
                  requestId,
                  receiptId,
                  requestedModel: PINNED_CLOUD_MODEL,
                  dispatchedAt,
                });
              },
            }));
        controller.signal.throwIfAborted();
        dispatch({ type: 'COMPLETE_CLOUD_JOB', receiptId, review });
        remember('received', review);
        const latest = stateRef.current;
        const simulatedResponse =
          rehearse && !localLive && exampleContextMatches && hasRehearsal(review.snapshot.candidateText);
        const localOk = localLive || simulatedResponse;
        if (
          localOk &&
          review.findings.length > 0 &&
          latest.sessionGeneration === gen &&
          latest.privateContextRevision === privRev &&
          latest.candidateVersion === review.snapshot.candidateVersion &&
          latest.candidateText === review.snapshot.candidateText
        ) {
          void runLocal('local_response_to_cloud', review, simulatedResponse);
        }
      } catch (err) {
        if (controller.signal.aborted) {
          remember('unknown');
          dispatch({ type: 'STOP_CLOUD_JOB', requestId, receiptId, completedAt: new Date().toISOString() });
          return;
        }
        const timedOut =
          err instanceof Error &&
          (err.name === 'AbortError' || err.name === 'TimeoutError');
        const outcomeStatus = timedOut ? 'unknown' : 'failed';
        remember(outcomeStatus);
        dispatch({
          type: 'FAIL_CLOUD_JOB',
          requestId,
          receiptId,
          sessionGeneration: gen,
          error: timedOut
              ? 'Gemini did not answer before the request timed out. The request may have reached the provider.'
              : err instanceof Error
                ? err.message
                : String(err),
          outcomeStatus,
          completedAt: new Date().toISOString(),
        });
      } finally {
        if (cloudAbortRef.current === controller) cloudAbortRef.current = null;
      }
    },
    [localLive, exampleContextMatches, runLocal, runScope, runAlias, driveSession],
  );

  const canSend =
    (stage?.retry || envelopeIssues.length === 0) &&
    outgoingSnapshot.candidateText.trim().length > 0 &&
    state.activeCloudJob === null &&
    !downloading &&
    (cloudLive || cloudRehearsal);

  const approve = useCallback(() => {
    if (!stage || !canSend || stateRef.current.activeCloudJob !== null) return;
    if (!stage.retry) {
      flushSync(() => {
        if (pendingHasDiff) dispatch({ type: stage.text === stateRef.current.candidateText ? 'DISMISS_PROPOSAL' : 'ACCEPT_PROPOSAL' });
        // Posts excluded here stay left out of later reviews until the writer includes them again.
        const includedNow = new Set(stateRef.current.excerpts.filter((x) => x.selected).map((x) => x.id));
        const excludedIds = stage.stagedExcerpts.filter((e) => !e.selected && includedNow.has(e.id)).map((e) => e.id);
        if (excludedIds.length > 0) dispatch({ type: 'SET_EXCERPTS_SELECTED', ids: excludedIds, selected: false });
        dispatch({ type: 'APPROVE_REVIEW_TOPICS', topics: stage.topics });
      });
    }
    // "Picked" only means something when a very large archive had to be narrowed to fit one review.
    setLastPickedIds(
      stage.narrowed ? new Set(stage.stagedExcerpts.filter((e) => e.selected).map((e) => e.id)) : new Set(),
    );
    void sendSnapshot(outgoingSnapshot, !cloudLive);
  }, [stage, canSend, pendingHasDiff, outgoingSnapshot, cloudLive, sendSnapshot]);

  /** Stage the exact locally retrieved subset before anything leaves, or stage a failed snapshot for retry. */
  const openOutgoing = useCallback(
    (retry?: PublicSnapshot) => {
      if (!retry && ((!hasDraft && !proposal) || stateRef.current.activeLocalJob || stateRef.current.activeCloudJob)) {
        return;
      }
      commit();
      setPanel('none');
      setAskDetailsOpen(false);
      const current = stateRef.current;

      if (retry) {
        setStage({
          version: retry.candidateVersion,
          text: retry.candidateText,
          stagedExcerpts: retry.excerpts.map((e) => ({
            ...e,
            id: e.sourceId,
            suppliedDate: e.suppliedDate ?? '',
            localLabel: '',
            selected: true,
          })),
          unpickedExcerpts: [],
          reasonById: {},
          narrowed: false,
          topics: retry.reviewTopics ?? [],
          retry: true,
        });
        return;
      }

      const nextText = viewMode === 'before' ? current.candidateText : getVisibleProposalText(current);
      const activeTopics =
        current.reviewTopics.length > 0
          ? current.reviewTopics
          : inferTopicsFromPrivateNote(current.privateNote, current.explicitKeepOuts);
      // Every post the writer has not left out is staged. On-device ranking orders them and only
      // narrows an archive too large for one send.
      const plan = planArchiveSend({
        draftText: nextText,
        excerpts: current.excerpts,
        topics: activeTopics,
        localPrivateHints: `${current.privateNote}\n${current.explicitKeepOuts.join(' ')}`,
      });
      const narrowed = plan.overflow.length > 0;

      setLastPickedIds(narrowed ? new Set(plan.included.map((e) => e.id)) : new Set());
      setLastRetrievalCount(narrowed ? { picked: plan.included.length, eligible: plan.eligibleCount } : null);
      setStage({
        version: current.candidateVersion + (nextText !== current.candidateText ? 1 : 0),
        text: nextText,
        stagedExcerpts: plan.included.map((e) => ({ ...e, selected: true })),
        unpickedExcerpts: plan.overflow,
        reasonById: plan.reasonById,
        narrowed,
        topics: activeTopics,
        retry: false,
      });
    },
    [commit, hasDraft, proposal, viewMode],
  );

  const [autoPreview, setAutoPreview] = useState(false);
  useEffect(() => {
    if (!autoPreview || state.localStatus === 'running') return;
    setAutoPreview(false);
    const p = state.pendingProposal;
    if (state.localStatus !== 'failed' && p && p.origin === 'local_preparation' && p.edits.length === 0) {
      openOutgoing();
    }
  }, [autoPreview, state.localStatus, state.pendingProposal, openOutgoing]);

  const closePreview = useCallback(() => {
    setStage(null);
    setAskDetailsOpen(false);
  }, []);

  // ---------- copy / clear / examples ----------
  const copy = useCallback(async () => {
    commit();
    const source = stateRef.current;
    const attempt = ++copyAttempt.current;
    const text = displayedTextRef.current;
    const stillCurrent = () => attempt === copyAttempt.current &&
      source.sessionGeneration === stateRef.current.sessionGeneration &&
      source.candidateVersion === stateRef.current.candidateVersion &&
      source.pendingProposal === stateRef.current.pendingProposal &&
      text === displayedTextRef.current;
    if (text.trim().length === 0) return;
    try {
      if (!navigator.clipboard?.writeText) throw new Error('no clipboard');
      await navigator.clipboard.writeText(text);
    } catch {
      if (!stillCurrent()) return;
      const t = document.createElement('textarea');
      t.value = text;
      t.style.position = 'fixed';
      t.style.left = '-9999px';
      document.body.appendChild(t);
      t.select();
      let ok = false;
      try {
        ok = document.execCommand('copy');
      } catch {
        /* denied */
      }
      t.remove();
      if (!ok) {
        setNotice('The clipboard is unavailable. Select the post and copy it yourself.');
        return;
      }
    }
    if (!stillCurrent()) return;
    dispatch({ type: 'MARK_COPIED', timestamp: new Date().toISOString(), copiedText: text });
    setCopiedText(text);
    if (copyTimer.current !== null) window.clearTimeout(copyTimer.current);
    copyTimer.current = window.setTimeout(() => setCopiedText(null), 3200);
  }, [commit]);

  const focusFieldIfIdle = () => {
    requestAnimationFrame(() => {
      if (window.matchMedia?.('(pointer: coarse)').matches) return;
      const active = document.activeElement;
      if (!active || active === document.body || active === document.documentElement) {
        fieldRef.current?.focus({ preventScroll: true });
      }
    });
  };

  const clear = (focusField = false) => {
    if (!driveSession && driveSyncState === 'connecting') {
      connectionAttempt.current++;
      setDriveSyncState('idle');
    }
    const keepArchive = focusField && !state.exampleTag;
    if (!keepArchive && !driveSession) returningWriter.current = null;
    setDriveLibrary(driveSession || keepArchive ? currentLibrary : null);
    setAttached(keepArchive ? attached : Boolean(focusField && driveSession));
    if (!keepArchive) setLocalAliasName('');
    const hadSends = state.receipts.length > 0;
    setReplacement(null);
    cloudAbortRef.current?.abort();
    cloudAbortRef.current = null;
    ownCommit.current = null;
    setDraft('');
    dispatch(focusField ? { type: 'NEW_DRAFT', excerpts: keepArchive ? state.excerpts :
      driveSession && currentLibrary ? aliasToExcerpts(getActiveAlias(currentLibrary)) : [] } : { type: 'CLEAR_WORKSPACE' });
    setStage(null);
    setAskDetailsOpen(false);
    setPanel('none');
    setViewMode('after');
    setCopiedText(null);
    setSelection(null);
    setMorePrivateOpen(false);
    setLastPickedIds(new Set());
    setLastRetrievalCount(null);
    setNotice(
      focusField
        ? null
        : hadSends
          ? 'Workspace cleared. Clearing this tab can’t recall a past review or erase your clipboard.'
          : 'Workspace cleared. Your clipboard hasn’t changed.',
    );
    if (focusField) focusFieldIfIdle();
  };

  const loadExample = (ex: ExamplePreset) => {
    setDriveLibrary(currentLibrary);
    setReplacement(null);
    cloudAbortRef.current?.abort();
    ownCommit.current = null;
    setDraft(ex.candidateText);
    dispatch({ type: 'LOAD_EXAMPLE', example: ex });
    setStage(null);
    setAskDetailsOpen(false);
    setPanel('none');
    setViewMode('after');
    setCopiedText(null);
    setSelection(null);
    setMorePrivateOpen(false);
    setLastPickedIds(new Set());
    setLastRetrievalCount(null);
    setNotice(null);
    setView('work');
  };

  const chooseExample = (ex: ExamplePreset) => {
    if (occupied && !isUntouchedExample) {
      setReplacement(ex);
    } else {
      loadExample(ex);
    }
  };

  const requestClear = (focusAfter = false) => {
    if (occupied) {
      setReplacement(focusAfter ? 'blank' : 'clear');
    } else {
      clear(focusAfter);
    }
  };

  const toggleEdit = (id: string) => {
    setViewMode('after');
    dispatch({ type: 'TOGGLE_PROPOSAL_EDIT', editId: id });
  };
  const editReplacement = (id: string, replacementText: string) => {
    setViewMode('after');
    dispatch({ type: 'UPDATE_PROPOSAL_EDIT', editId: id, replacementText });
  };

  const keepVersion = () => {
    setDraft(displayedText);
    dispatch({ type: viewMode === 'before' ? 'DISMISS_PROPOSAL' : 'ACCEPT_PROPOSAL' });
    setViewMode('after');
    focusFieldIfIdle();
  };

  const saveToEarlierPosts = () => {
    if (!copied || !copiedExcerpt) return;
    if (state.excerpts.length >= LIMITS.MAX_LIBRARY_EXCERPTS) {
      setNotice(`You already have ${LIMITS.MAX_LIBRARY_EXCERPTS.toLocaleString()} earlier posts saved. Remove one to add another.`);
      return;
    }
    if (copiedExcerptExists) {
      setNotice('This post is already in your earlier posts.');
      return;
    }
    dispatch({
      type: 'ADD_EXCERPT',
      text: copiedExcerpt,
      suppliedDate: new Date().toISOString().slice(0, 10),
      localLabel: 'Saved post',
      selected: true,
    });
    setNotice(
      copiedExcerpt.length < copiedText.trim().length
        ? `Saved the first ${LIMITS.MAX_EXCERPT_CHARS.toLocaleString()} characters to earlier posts.`
        : 'Saved to earlier posts.',
    );
  };

  const enterWork = () => {
    if (isUntouchedExample) clear(true);
    setView('work');
    focusFieldIfIdle();
  };

  const download = async () => {
    const webGpuModelId = localRuntime.engine === 'webgpu' ? selectedWebGpuModel : undefined;
    setNotice(null);
    setDownloading(true);
    setLocalRuntime((prev) => ({
      ...prev,
      availability: 'downloading',
      downloadProgress: null,
      modelLabel: webGpuModelId ? formatWebGpuModelName(webGpuModelId) : prev.modelLabel,
    }));
    try {
      const s = await downloadLocalModel((p) => {
        setLocalRuntime((prev) => ({
          ...prev,
          availability: 'downloading',
          downloadProgress: p,
        }));
      }, webGpuModelId);
      if (s.modelId) setSelectedWebGpuModel(s.modelId);
      setLocalRuntime(s);
    } catch (err) {
      const status = await checkLocalRuntimeStatus();
      setLocalRuntime(status);
      setNotice(`Could not start the local model. ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setDownloading(false);
    }
  };

  // ---------- keyboard shortcuts ----------
  const localBusy = state.localStatus === 'running';
  const cloudBusy = state.cloudStatus === 'running';

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (view !== 'work') return;
      if (replacement || document.querySelector('dialog[open]:not(.ws-rail)') ||
        e.defaultPrevented || document.activeElement?.closest('#workspace-sidebar, [role="menu"], [aria-haspopup="menu"][aria-expanded="true"]')) return;

      if (e.key === 'Escape') {
        if (localBusy) {
          cancelLocal();
          return;
        }
        if (cloudBusy) {
          cancelCloud();
          return;
        }
        if (previewing) {
          closePreview();
          return;
        }
        if (panel !== 'none') {
          setPanel('none');
          return;
        }
      }

      if (previewing && e.key === 'Enter' && (e.metaKey || e.ctrlKey) && !e.shiftKey) {
        e.preventDefault();
        if (!e.repeat && !e.isComposing) approve();
        return;
      }

      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'c' && !previewing && panel === 'none') {
        const sel = window.getSelection?.()?.toString() ?? '';
        const tag = (document.activeElement?.tagName ?? '').toLowerCase();
        if (!sel && tag !== 'input' && tag !== 'textarea' && (stateRef.current.pendingProposal || stateRef.current.cloudReview)) {
          e.preventDefault();
          void copy();
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [view, sidebarOpen, replacement, localBusy, cloudBusy, previewing, panel, cancelLocal, cancelCloud, closePreview, approve, copy]);

  // ---------- marks & inline views ----------
  const activeReview = stale ? null : state.cloudReview;
  const activeAssessments = useMemo(
    () =>
      proposal && activeReview && proposal.linkedCloudReviewId === activeReview.reviewId
        ? proposal.findingAssessments
        : [],
    [proposal, activeReview],
  );

  const exposedDraftMarks: Mark[] = useMemo(() => {
    const out: Mark[] = [];
    if (activeReview) {
      for (const f of activeReview.findings) {
        const localCites = activeAssessments.find((a) => a.findingId === f.id)?.locatedCitations ?? [];
        const spans = f.citations.length > 0 ? f.citations : localCites;
        for (const c of spans) {
          if (c.sourceId === 'CANDIDATE') {
            out.push({ start: c.matchStart, end: c.matchEnd, className: 'ws-mk-risk' });
          }
        }
      }
    }
    if (out.length === 0 && proposal && proposal.edits.length > 0) {
      for (const e of proposal.edits) {
        out.push({ start: e.start, end: e.end, className: 'ws-mk-risk' });
      }
    }
    return out;
  }, [activeReview, activeAssessments, proposal]);

  const draftMarks: Mark[] = useMemo(() => {
    const m: Mark[] = [];
    // Show subtle shared-word underlines only on small focused sets (<= 5 posts);
    // larger archives (20-1,000 posts) share too many everyday words to highlight cleanly in-line.
    const eligibleTexts = nonEmptyExcerpts.filter((e) => e.selected).map((e) => e.text);
    if (eligibleTexts.length > 0 && eligibleTexts.length <= 5) {
      m.push(...sharedWordMarks(draft, eligibleTexts, 'mk-shared'));
    }
    if (!hasProposalEdits) {
      m.push(...exposedDraftMarks);
    }
    for (const p of state.pins) {
      if (draft.slice(p.start, p.end) === p.text) m.push({ start: p.start, end: p.end, className: 'mk-pin' });
    }
    for (const k of state.explicitKeepOuts) m.push(...phraseMarks(draft, k, { className: 'mk-keepout' }));
    return m;
  }, [draft, nonEmptyExcerpts, hasProposalEdits, exposedDraftMarks, state.pins, state.explicitKeepOuts]);

  const composed = hasProposalEdits && proposal ? composeProposal(proposal) : null;
  const tally = useMemo(() => {
    if (!proposal || !composed) return null;
    const wordsIn = (t: string) => (t.trim() ? t.trim().split(/\s+/).length : 0);
    let changed = 0;
    let kept = 0;
    let added = 0;
    for (const seg of computeWordDiff(proposal.snapshot.candidateText, composed.text)) {
      const w = wordsIn(seg.text);
      if (seg.kind === 'equal') kept += w;
      else if (seg.kind === 'removed') changed += w;
      else added += w;
    }
    changed = Math.max(changed, added);
    return changed > 0 ? { changed, kept } : null;
  }, [proposal, composed]);

  const proposalView = useMemo(() => {
    if (!composed || !proposal) return null;
    if (viewMode === 'before') {
      return {
        text: proposal.snapshot.candidateText,
        ghosts: [],
        marks: exposedDraftMarks,
      };
    }
    return {
      text: composed.text,
      ghosts: [],
      marks: composed.marks.map((m) => ({
        ...m,
        className: m.className === 'mk-new' ? 'ws-mk-chg' : m.className,
      })),
    };
  }, [composed, proposal, viewMode, exposedDraftMarks]);

  // ---------- labels & readiness ----------
  const isWebGpuEngine = localRuntime.engine === 'webgpu';
  const localModelName =
    localRuntime.modelLabel || (isWebGpuEngine ? formatWebGpuModelName(selectedWebGpuModel) : 'Gemini Nano');
  const readiness =
    localRuntime.availability === 'available'
      ? `On-device ${localModelName} ready`
      : localRuntime.availability === 'downloadable'
        ? isWebGpuEngine
          ? 'On-device editing available with WebGPU'
          : 'Gemini Nano can be downloaded to this device'
        : localRuntime.availability === 'downloading'
          ? `Loading ${localModelName}${localRuntime.downloadProgress ? ` · ${Math.round(localRuntime.downloadProgress * 100)}%` : '…'}`
          : localRuntime.availability === 'checking'
            ? 'Checking for an on-device model…'
            : 'On-device editor unavailable in this browser';

  const selectedText = selection ? draft.slice(selection.start, selection.end) : '';
  const onSelect = useCallback(() => {
    const el = fieldRef.current;
    if (!el) return;
    setSelection(el.selectionStart !== el.selectionEnd ? { start: el.selectionStart, end: el.selectionEnd } : null);
  }, []);

  useEffect(() => {
    const onSelectionChange = () => {
      if (document.activeElement === fieldRef.current) onSelect();
    };
    document.addEventListener('selectionchange', onSelectionChange);
    return () => document.removeEventListener('selectionchange', onSelectionChange);
  }, [onSelect]);

  const replacementDialog = replacement && (
    <Dialog
      title={replacement === 'blank' ? 'Start a new draft?' : replacement === 'clear' ? 'Clear this workspace?' : 'Replace this workspace?'}
      onClose={() => setReplacement(null)}
    >
      <h2>{replacement === 'blank' ? 'Start a new draft?' : replacement === 'clear' ? 'Clear this workspace?' : 'Replace this workspace?'}</h2>
      <p>
        {replacement === 'blank' ? 'Discard the current draft and its private notes? Your writing archive and run history will be available for the next draft.' : replacement === 'clear'
          ? driveSession
            ? 'Your draft and private notes will be cleared. Your saved aliases will stay in Drive. The new workspace starts in temporary mode.'
            : 'Your draft, earlier posts and private notes will be erased from this tab.'
          : 'Opening this example will replace your draft, earlier posts and private notes in this tab.'}
        {replacement !== 'blank' && state.receipts.length > 0 && ' This also clears the send receipts in this tab.'}
      </p>
      <div className="row">
        <button type="button" autoFocus className="btn btn-primary" onClick={() => setReplacement(null)}>
          Keep my workspace
        </button>
        <button
          type="button"
          className="btn"
          onClick={() =>
            replacement === 'clear'
              ? clear(false)
              : replacement === 'blank'
                ? clear(true)
                : loadExample(replacement)
          }
        >
          {replacement === 'blank' ? 'New draft' : replacement === 'clear' ? 'Clear workspace' : 'Replace with example'}
        </button>
      </div>
    </Dialog>
  );

  if (view === 'landing') {
    return (
      <>
        <Landing
          freeCloudDemo={cloudLive && cloudRuntime.billingTier === 'free'}
          readiness={readiness}
          ready={localLive}
          unavailable={nanoSettled}
          resume={occupied && !isUntouchedExample}
          theme={theme}
          onTheme={setTheme}
          onWrite={enterWork}
          onExample={() => chooseExample(FICTIONAL_EXAMPLES[0]!)}
          onEvaluation={() => setView('soundings')}
        />
        {replacementDialog}
      </>
    );
  }

  if (view === 'soundings') {
    return (
      <Soundings
        session={evaluation}
        local={localRuntime}
        cloud={cloudRuntime}
        theme={theme}
        onTheme={setTheme}
        onBack={() => setView('landing')}
      />
    );
  }

  // ---------- m17 workspace mode derivation ----------
  const review = state.cloudReview;
  const cloudFailed = state.cloudStatus === 'failed';
  const working = localBusy || cloudBusy;
  const canReachCloud = cloudLive || Boolean(scripted);
  const localReadyOrBusy =
    localLive ||
    localRehearsal ||
    localRuntime.availability === 'checking' ||
    localRuntime.availability === 'downloading';

  const check = () => {
    if (localReadyOrBusy) {
      if (!canPrepare) return;
      prepare();
      setAutoPreview(canReachCloud);
    } else {
      openOutgoing();
    }
  };

  const canCheck = localReadyOrBusy ? canPrepare : hasDraft && envelopeIssues.length === 0 && !cloudBusy && !localBusy;
  const prepDone = proposal?.origin === 'local_preparation';
  const prepHasVisibleCard = Boolean(
    proposal &&
      (proposal.edits.length > 0 ||
        proposal.outcome === 'unresolved_conflict' ||
        proposal.outcome === 'retained_with_limit'),
  );
  const prepOnly = Boolean(prepDone && !hasProposalEdits && !review && !cloudFailed);
  const hasResult = Boolean(cloudFailed || review || prepHasVisibleCard);

  const activePanelMode: 'working' | 'ask' | 'concerns' | 'posts' | 'results' | 'ready' = working
    ? 'working'
    : previewing
      ? 'ask'
      : panel === 'concerns'
        ? 'concerns'
        : panel === 'posts'
          ? 'posts'
          : hasResult
            ? 'results'
            : 'ready';

  const concernsToken = formatConcernsToken(state.privateNote, state.reviewTopics, state.explicitKeepOuts);
  const archiveSpan = formatArchiveSpan(nonEmptyExcerpts);
  const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform);
  const modKey = isMac ? '⌘' : 'Ctrl';


  const workingMessage = cloudBusy
    ? state.activeCloudJob?.rehearsal
      ? 'Showing the scripted example review…'
      : `Gemini is reviewing version ${state.activeCloudJob?.snapshot.candidateVersion ?? ''}…`
    : localRehearsal
      ? lastRetrievalCount
        ? 'Sorting earlier posts by relevance…'
        : 'Showing the scripted local edit…'
      : localStage ||
        (lastRetrievalCount
          ? 'Sorting earlier posts by relevance…'
          : `${localModelName} is checking your draft and private note…`);

  const workingCountLabel = cloudBusy
    ? `${state.activeCloudJob?.snapshot.excerpts.length ?? 0} posts`
    : lastRetrievalCount
      ? `${lastRetrievalCount.picked} of ${lastRetrievalCount.eligible}`
      : eligibleCount > 0
        ? `${eligibleCount} ${eligibleCount === 1 ? 'post' : 'posts'}`
        : '';

  const showDraftBudget = !proposalView && draft.length > LIMITS.MAX_DRAFT_CHARS * 0.7;
  const failedExample = state.lastRetryableCloudSnapshot;
  const showScriptedExample = cloudFailed && exampleContextMatches && hasScriptedSnapshot(failedExample) &&
    draft === failedExample.candidateText ? () => void sendSnapshot(failedExample, true) : undefined;
  const modelSwitchingDisabled = downloading || localBusy || cloudBusy;
  const selectedWebGpuOption = WEBGPU_MODEL_OPTIONS.find((m) => m.id === selectedWebGpuModel);

  const aliasTrigger = (
    <AliasMenu
      key={JSON.stringify([state.sessionGeneration, driveSession?.uid, currentLibrary?.activeAliasId])}
      aliasName={localAliasName}
      isExample={isExample}
      configured={driveConfigured}
      session={driveSession}
      library={currentLibrary}
      attached={libraryAttached}
      needsLogin={needsDriveLogin}
      syncState={driveSyncState}
      syncError={driveSyncError}
      onRenameLocalAlias={setLocalAliasName}
      onSignIn={() => void handleDriveSignIn()}
      onSignOut={() => void handleDriveSignOut()}
      onSelectAlias={handleSelectAlias}
      onAddAlias={handleAddAlias}
      onDeleteAlias={handleDeleteAlias}
      onSyncNow={handleSyncNow}
      onExportJson={handleExportLibrary}
      onImportJson={handleImportLibrary}
      onReadError={() => setNotice('Could not read the library file. Choose it again.')}
      onClearWorkspace={() => requestClear(false)}
    />
  );

  const contextTokens =
    concernsToken || nonEmptyExcerpts.length > 0 ? (
      <span className="ws-ctx">
        <span>Checks</span>
        <button
          type="button"
          className={`ws-tok ${panel === 'concerns' ? 'is-open' : ''}`}
          aria-expanded={panel === 'concerns'}
          onClick={() => setPanel(panel === 'concerns' ? 'none' : 'concerns')}
        >
          {concernsToken || 'add private concerns'}
        </button>
        <span>against</span>
        <button
          type="button"
          className={`ws-tok ${panel === 'posts' ? 'is-open' : ''}`}
          aria-expanded={panel === 'posts'}
          onClick={() => setPanel(panel === 'posts' ? 'none' : 'posts')}
        >
          {nonEmptyExcerpts.length === 0
            ? 'Import earlier posts'
            : `Earlier posts (${nonEmptyExcerpts.length.toLocaleString()})`}
        </button>
      </span>
    ) : (
      <span className="ws-ctx">
        <button type="button" className="ws-tok" onClick={() => setPanel('concerns')}>
          Add what to keep private
        </button>
        <button type="button" className="ws-tok" onClick={() => setPanel('posts')}>
          Import earlier posts
        </button>
      </span>
    );

  return (
    <div className={'ws-m17 ws-shell' + (sidebarOpen ? ' has-sidebar' : '')}>
      <header className="ws-top">
        <button
          type="button"
          className="home"
          onClick={() => setView('landing')}
          aria-label="Oversaid: back to the beginning"
        >
          <Wordmark />
        </button>
        <button type="button" id="sidebar-toggle" className="rail-toggle" aria-label="Run history" aria-expanded={sidebarOpen} aria-controls="workspace-sidebar" onClick={() => toggleSidebar(!sidebarOpen)} title={sidebarOpen ? 'Hide sidebar' : 'Show run history'}>
          <svg width="17" height="17" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.4" aria-hidden="true"><rect x="2" y="3" width="16" height="14" rx="2.5" /><path d="M7 3v14" /></svg>
        </button>
        <span className="ws-top-sp" />
        <nav className="ws-top-tools" aria-label="Session">
          {view === 'work' && <Menu label="Examples">
            {(close) => (
              <ul className="menu" role="menu">
                {FICTIONAL_EXAMPLES.map((ex) => {
                  const active = state.exampleTag?.id === ex.id;
                  return (
                    <li key={ex.id} role="none">
                      <button
                        type="button"
                        role="menuitem"
                        aria-current={active ? 'true' : undefined}
                        className={active ? 'is-active' : undefined}
                        onClick={() => {
                          close();
                          chooseExample(ex);
                        }}
                      >
                        <b>{ex.title.replace(/ \(.*\)$/, '')}</b>
                        <span>{ex.subtitle}</span>
                      </button>
                    </li>
                  );
                })}
                {(hasDraft || isExample || nonEmptyExcerpts.length > 0) && (
                  <li role="none" className="menu-blank">
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        close();
                        requestClear(true);
                      }}
                    >
                      <b>Blank workspace</b>
                      <span>
                        {isExample ? 'Clear this example and write your own post.' : 'Start fresh with an empty post.'}
                      </span>
                    </button>
                  </li>
                )}
                <li className="menu-note">Opening an example replaces the contents of this workspace.</li>
              </ul>
            )}
          </Menu>}
          {!sidebarOpen && <AccountMenu {...accountActions} />}
          <ThemeSwitch theme={theme} onTheme={setTheme} />
        </nav>
      </header>

      <WorkspaceSidebar key={runScope} open={sidebarOpen} onClose={() => toggleSidebar(false)}
        settingsOpen={settingsOpen} onSettings={setSettingsOpen} themeControl={<ThemeSwitch theme={theme} onTheme={setTheme} />}
        scope={runScope} history={history} library={driveSession ? currentLibrary : null}
        account={identity} connected={Boolean(driveSession)} onPage={setView}
        configured={driveConfigured} syncState={driveSyncState} error={driveSyncError}
        needsLogin={needsDriveLogin} onConnect={() => void handleDriveSignIn()} onSync={handleSyncNow}
        onSignOut={() => void handleDriveSignOut()} onHistoryChange={patch => setDriveLibrary(lib => lib && { ...lib, ...patch, updatedAt: new Date().toISOString() })}
        archiveOpen={view === 'work' && activePanelMode === 'posts'}
        onNewDraft={() => { setView('work'); requestClear(true); }} onArchive={() => { setView('work'); setPanel('posts'); }} archiveDisabled={working || Boolean(stage)}
      />
      {view === 'profile' || view === 'support' ? <AccountPages page={view} account={identity}
        runs={history.rows.flatMap(row => row.saved ? [row.saved] : [])}
        writingCount={currentLibrary ? currentLibrary.aliases.reduce((sum, alias) => sum + alias.writings.length, 0) : isExample ? 0 : nonEmptyExcerpts.length}
        waitingForDrive={Boolean(identity && !driveSession)} onSettings={() => setSettingsOpen(true)} onBack={() => setView('work')} /> :
      <main className="ws-main">
        <div className="ws-col">
          <div className={`ws-box ${boxFocused && activePanelMode === 'ready' ? 'is-focus' : ''}`}>
            {working && (
              <div className={`ws-pbar ${cloudBusy ? 'is-cloud' : ''}`} aria-hidden="true">
                <i />
              </div>
            )}

            {/* ---------- The Post ---------- */}
            <div
              className="ws-text"
              hidden={activePanelMode === 'posts'}
              onFocus={() => setBoxFocused(true)}
              onBlur={() => setBoxFocused(false)}
            >
              {showDraftBudget && !stage && (
                <div className="ws-text-tools">
                  <span className={`ws-budget-pill ${draft.length > LIMITS.MAX_DRAFT_CHARS ? 'is-over' : ''}`}>
                    {draft.length.toLocaleString()} / {LIMITS.MAX_DRAFT_CHARS.toLocaleString()}
                  </span>
                </div>
              )}

              {stage ? (
                <section className="post post-proposal" aria-label="Post in this send">
                  {outgoingSnapshot.candidateText}
                </section>
              ) : proposalView && viewMode === 'before' ? (
                <div className="post post-proposal" data-testid="visible-post-preview">
                  {renderMarked(proposalView.text, proposalView.marks)}
                </div>
              ) : (
                <Post
                  text={draft}
                  marks={draftMarks}
                  textareaRef={fieldRef}
                  onChange={(t) => {
                    if (state.activeLocalJob || state.pendingProposal || state.activeCloudJob) {
                      ownCommit.current = t;
                      dispatch({ type: 'SET_CANDIDATE_TEXT', text: t });
                    }
                    setDraft(t);
                    setCopiedText(null);
                    if (notice) setNotice(null);
                  }}
                  onBlur={() => queueMicrotask(commit)}
                  onSelect={onSelect}
                  onSubmit={check}
                  proposal={proposalView}
                  onToggleEdit={viewMode === 'after' ? toggleEdit : undefined}
                  selectionAction={
                    selectedText.trim().length > 0 && !hasProposalEdits ? (
                      <>
                        <button
                          type="button"
                          className="ws-mini-btn"
                          onMouseDown={(e) => e.preventDefault()}
                          onClick={() => {
                            if (!selection) return;
                            const kept = selectedText.trim();
                            commit();
                            dispatch({ type: 'ADD_PIN', start: selection.start, end: selection.end });
                            setSelection(null);
                            setNotice(`Kept exactly: “${kept.length > 42 ? `${kept.slice(0, 42)}…` : kept}”.`);
                          }}
                        >
                          Keep these words
                        </button>
                        <span>
                          “{selectedText.trim().length > 36 ? `${selectedText.trim().slice(0, 36)}…` : selectedText.trim()}”
                        </span>
                      </>
                    ) : null
                  }
                />
              )}
            </div>

            {/* ---------- Inline Panel (switches cleanly with the current step) ---------- */}
            {activePanelMode !== 'ready' && (
              <div className="ws-panel">
                {activePanelMode === 'working' && (
                  <div className="ws-prog" role="status">
                    <i className={`ws-spin ${cloudBusy ? 'is-cloud' : ''}`} aria-hidden="true" />
                    <span className="ws-prog-t">{workingMessage}</span>
                    <span className="ws-prog-n">{workingCountLabel}</span>
                  </div>
                )}

                {activePanelMode === 'ask' && stage && (
                  <AskPanel
                    snapshot={outgoingSnapshot}
                    stagedExcerpts={stage.stagedExcerpts}
                    unpickedExcerpts={stage.unpickedExcerpts}
                    reasonById={stage.reasonById}
                    privateNote={state.privateNote}
                    visibleKeepOuts={visibleKeepOuts}
                    bytes={bytes}
                    live={cloudLive}
                    rehearsal={cloudRehearsal}
                    retry={stage.retry}
                    cloudDetail={cloudRuntime.detail}
                    billingTier={cloudRuntime.billingTier}
                    detailsOpen={askDetailsOpen}
                    seal={{
                      noteChars: state.privateNote.trim().length,
                      hasPoint: state.intendedPoint.trim().length > 0,
                      keepOuts: state.explicitKeepOuts.length,
                      pins: state.pins.length,
                      hasLocalWork: proposal !== null,
                      versions: state.candidateHistory.length,
                      labels: state.excerpts.filter((e) => e.localLabel).length,
                      leftOut: nonEmptyExcerpts.filter((e) => !e.selected).length,
                      unpicked: stage.unpickedExcerpts.length,
                    }}
                    onSetExcerptsSelected={
                      stage.retry
                        ? undefined
                        : (ids, selected) =>
                            setStage((prev) => {
                              if (!prev) return null;
                              const target = new Set(ids);
                              const next = prev.stagedExcerpts.map((e) => (target.has(e.id) ? { ...e, selected } : e));
                              // Re-including is refused if it would push the send past one review's size budget.
                              return fitSendBudget(next).overflow.length === 0 ? { ...prev, stagedExcerpts: next } : prev;
                            })
                    }
                    onAddUnpicked={
                      stage.retry
                        ? undefined
                        : (ex) =>
                            setStage((prev) => {
                              if (!prev) return null;
                              const next = [...prev.stagedExcerpts, { ...ex, selected: true }];
                              return fitSendBudget(next).overflow.length === 0
                                ? {
                                    ...prev,
                                    stagedExcerpts: next,
                                    unpickedExcerpts: prev.unpickedExcerpts.filter((u) => u.id !== ex.id),
                                  }
                                : prev;
                            })
                    }
                    onRemoveTopic={
                      stage.retry
                        ? undefined
                        : (topic) =>
                            setStage((prev) => (prev ? { ...prev, topics: prev.topics.filter((t) => t !== topic) } : null))
                    }
                    onAddTopic={
                      stage.retry
                        ? undefined
                        : (topic) =>
                            setStage((prev) =>
                              prev && prev.topics.length < LIMITS.MAX_CLOUD_FINDINGS && !prev.topics.includes(topic)
                                ? { ...prev, topics: [...prev.topics, topic] }
                                : prev,
                            )
                    }
                  />
                )}

                {activePanelMode === 'concerns' && (
                  <ConcernsPanel
                    entry={concernEntry}
                    note={state.privateNote}
                    point={state.intendedPoint}
                    keepOuts={state.explicitKeepOuts}
                    pins={state.pins}
                    privateCount={privateCount}
                    readback={proposal?.intendedPointReadback ?? null}
                    moreOpen={morePrivateOpen}
                    onToggleMore={() => setMorePrivateOpen((v) => !v)}
                    dispatch={dispatch}
                  />
                )}

                {activePanelMode === 'posts' && (
                  <><div className="archive-account">
                    <span>{isExample ? 'Fictional example archive' : driveSession ? driveSyncError || (driveSyncState === 'syncing' ? 'Saving writing to Drive…' : libraryAttached ? 'Writing archive in Google Drive' : 'New imports will create an alias in Drive') : 'This archive is in this tab. Sign in to keep it across devices.'}</span>
                    {!driveSession && !isExample && <button type="button" className="ws-mini-btn" onClick={() => driveConfigured ? void handleDriveSignIn() : setSettingsOpen(true)} disabled={driveSyncState === 'connecting'}>Connect Google Drive</button>}
                  </div><PostsPanel
                    entry={postEntry}
                    key={JSON.stringify([state.sessionGeneration, driveSession?.uid, currentLibrary?.activeAliasId])}
                    excerpts={state.excerpts}
                    pickedIds={lastPickedIds}
                    onImportComplete={(msg) => setNotice(msg)}
                    onLoadExample={() => chooseExample(FICTIONAL_EXAMPLES[0]!)}
                    onExportLibrary={handleExportLibrary}
                    dispatch={action => {
                      if (driveSession && !libraryAttached && !isExample && currentLibrary &&
                        (action.type === 'ADD_EXCERPT' || action.type === 'BULK_ADD_EXCERPTS')) {
                        setDriveLibrary(addAliasToLibrary(currentLibrary, localAliasName || 'Imported writing'));
                        setAttached(true);
                      }
                      dispatch(action);
                    }}
                  /></>
                )}

                {activePanelMode === 'results' && (
                  <ResultsPanel
                    review={review}
                    previousReview={state.previousCloudReview}
                    proposal={proposal}
                    stale={stale}
                    viewMode={viewMode}
                    privateNote={state.privateNote}
                    keepOutPhrases={extractAllKeepOutPhrases(state.privateNote, state.explicitKeepOuts)}
                    cloudFailed={cloudFailed}
                    cloudError={state.cloudError}
                    canRetryCloud={state.lastRetryableCloudSnapshot !== null && cloudLive}
                    canRunLocalResponse={Boolean(
                      !stale &&
                        localLive &&
                        review &&
                        review.findings.length > 0 &&
                        !localBusy &&
                        !cloudBusy &&
                        proposal?.linkedCloudReviewId !== review.reviewId,
                    )}
                    onToggleEdit={toggleEdit}
                    onEditReplacement={editReplacement}
                    onScriptedExample={showScriptedExample}
                    onRetryCloud={() =>
                      state.lastRetryableCloudSnapshot && openOutgoing(state.lastRetryableCloudSnapshot)
                    }
                    onReread={() => openOutgoing()}
                    onRunLocalResponse={() =>
                      review && void runLocal('local_response_to_cloud', review, false)
                    }
                    onContinueToCloud={() => openOutgoing()}
                  />
                )}
              </div>
            )}

            {/* ---------- Box Footer ---------- */}
            <div className="ws-foot">
              {activePanelMode === 'working' && (
                <>
                  {aliasTrigger}
                  <span className="ws-vr" />
                  {contextTokens}
                  <span className="ws-foot-sp" />
                  <button
                    type="button"
                    className="ws-btn ghost"
                    onClick={cloudBusy ? cancelCloud : cancelLocal}
                  >
                    Stop <kbd>esc</kbd>
                  </button>
                </>
              )}

              {activePanelMode === 'ask' && (
                <>
                  <button
                    type="button"
                    className="ws-plain-link"
                    aria-expanded={askDetailsOpen}
                    onClick={() => setAskDetailsOpen((v) => !v)}
                  >
                    {askDetailsOpen ? 'Hide details' : 'Review details'}
                  </button>
                  <span className="ws-foot-sp" />
                  <button type="button" className="ws-btn ghost" onClick={closePreview}>
                    Back to draft <kbd>esc</kbd>
                  </button>
                  <button
                    type="button"
                    className="ws-btn cloud"
                    disabled={!canSend}
                    onClick={approve}
                  >
                    {!cloudLive && cloudRehearsal ? 'Rehearse' : 'Send'}{' '}
                    <kbd>
                      {modKey}
                      <ReturnGlyph />
                    </kbd>
                  </button>
                </>
              )}

              {activePanelMode === 'concerns' && (
                <>
                  {aliasTrigger}
                  <span className="ws-foot-note">Private to this tab</span>
                  <span className="ws-foot-sp" />
                  <button
                    type="button"
                    className="ws-btn primary"
                    onClick={() => setPanel('none')}
                  >
                    Done <kbd>esc</kbd>
                  </button>
                </>
              )}

              {activePanelMode === 'posts' && (
                <>
                  {aliasTrigger}
                  <span className="ws-foot-note">
                    {nonEmptyExcerpts.length.toLocaleString()}{' '}
                    {nonEmptyExcerpts.length === 1 ? 'post' : 'posts'}
                    {archiveSpan ? `, ${archiveSpan}` : ''}
                  </span>
                  <span className="ws-foot-sp" />
                  <button
                    type="button"
                    className="ws-btn primary"
                    onClick={() => setPanel('none')}
                  >
                    Done <kbd>esc</kbd>
                  </button>
                </>
              )}

              {activePanelMode === 'results' && hasProposalEdits && (
                <>
                  <span className="ws-seg" role="group" aria-label="Compare before and after">
                    <button
                      type="button"
                      className={viewMode === 'before' ? 'is-on' : ''}
                      aria-pressed={viewMode === 'before'}
                      onClick={() => { setViewMode('before'); setCopiedText(null); }}
                    >
                      Before
                    </button>
                    <button
                      type="button"
                      className={viewMode === 'after' ? 'is-on' : ''}
                      aria-pressed={viewMode === 'after'}
                      onClick={() => { setViewMode('after'); setCopiedText(null); }}
                    >
                      After
                    </button>
                  </span>
                  <span className="ws-foot-note">
                    {proposal?.observedModel === REHEARSAL_MODEL
                      ? 'Scripted example edit'
                      : tally
                        ? `${tally.changed} ${tally.changed === 1 ? 'word' : 'words'} changed · ${tally.kept} kept`
                        : 'Edited on this device'}
                  </span>
                  <span className="ws-foot-sp" />
                  <button
                    type="button"
                    className="ws-btn ghost no-kbd"
                    onClick={keepVersion}
                  >
                    Edit text
                  </button>
                  <button
                    type="button"
                    className="ws-btn ghost no-kbd"
                    onClick={() => openOutgoing()}
                  >
                    Check again
                  </button>
                  <button
                    type="button"
                    className="ws-btn primary"
                    onClick={() => void copy()}
                  >
                    {copied ? 'Copied' : 'Copy'} <kbd>{modKey}C</kbd>
                  </button>
                </>
              )}

              {activePanelMode === 'results' && !hasProposalEdits && (
                <>
                  {aliasTrigger}
                  <span className="ws-vr" />
                  {contextTokens}
                  <span className="ws-foot-sp" />
                  {prepOnly ? (
                    <button
                      type="button"
                      className="ws-btn primary no-kbd"
                      onClick={() => openOutgoing()}
                    >
                      Continue to Gemini
                    </button>
                  ) : (
                    <>
                      <button
                        type="button"
                        className="ws-btn ghost no-kbd"
                        onClick={() => openOutgoing()}
                      >
                        Check again
                      </button>
                      <button
                        type="button"
                        className="ws-btn primary"
                        disabled={!hasDraft}
                        onClick={() => void copy()}
                      >
                        {copied ? 'Copied' : 'Copy'} <kbd>{modKey}C</kbd>
                      </button>
                    </>
                  )}
                </>
              )}

              {activePanelMode === 'ready' && (
                <>
                  {aliasTrigger}
                  <span className="ws-vr" />
                  {contextTokens}
                  <span className="ws-foot-sp" />
                  {canUndo && (
                    <button
                      type="button"
                      className="ws-btn ghost no-kbd"
                      onClick={() => dispatch({ type: 'UNDO_CANDIDATE' })}
                    >
                      Undo
                    </button>
                  )}
                  <button
                    type="button"
                    className={`ws-btn ${canCheck ? 'primary' : 'off'}`}
                    disabled={!canCheck}
                    onClick={check}
                    title="Check the draft and preview what Gemini would receive."
                  >
                    {isExample && localRehearsal ? 'Check example' : 'Check'}{' '}
                    <kbd>
                      {modKey}
                      <ReturnGlyph />
                    </kbd>
                  </button>
                </>
              )}
            </div>
          </div>

          {/* ---------- Notices, errors, copy-save banner ---------- */}
          {(copied || notice || envelopeIssues.length > 0 || (state.localStatus === 'failed' && state.localError)) && (
            <div role="status">
              {copied && (
                <div className="ws-notice-strip">
                  <span>Post copied to clipboard.</span>
                  {copiedExcerpt && state.excerpts.length < LIMITS.MAX_LIBRARY_EXCERPTS && !copiedExcerptExists && (
                      <button type="button" className="ws-mini-btn" onClick={saveToEarlierPosts}>
                        Save to earlier posts
                      </button>
                    )}
                </div>
              )}
              {notice && <div className="ws-notice-strip">{notice}</div>}
              {envelopeIssues.map((issue) => (
                <div key={issue.message} className="ws-notice-strip is-warn">
                  {issue.message}
                </div>
              ))}
              {state.localStatus === 'failed' && state.localError && (
                <div className="ws-notice-strip is-warn" role="alert">
                  The on-device editor could not finish. {state.localError}
                  {cloudLive && !working && !stage && hasDraft && envelopeIssues.length === 0 &&
                    <button className="ws-mini-btn" onClick={() => openOutgoing()}>Preview cloud review</button>}
                </div>
              )}
            </div>
          )}

          {/* ---------- Quiet local-engine & session status below the box ---------- */}
          <div className="ws-under" role="note" title={localRuntime.detail}>
            <div className="ws-under-left">
              <i className={`ws-dot ${localLive ? 'is-on' : ''}`} aria-hidden="true" />
              <span>
                {localRehearsal
                  ? `Rehearsal · scripted local edit${cloudLive ? ' · live Gemini review available' : ' and review'}`
                  : readiness}
              </span>
              {isWebGpuEngine && (
                <>
                  <select
                    aria-label="Local model"
                    value={selectedWebGpuModel}
                    disabled={modelSwitchingDisabled}
                    onChange={(ev) => setSelectedWebGpuModel(ev.target.value)}
                  >
                    {WEBGPU_MODEL_OPTIONS.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.label} · ~{m.vramGb} GB VRAM
                      </option>
                    ))}
                  </select>
                  {(!localLive || localRuntime.modelId !== selectedWebGpuModel) && (
                    <button
                      type="button"
                      className="ws-u-link"
                      disabled={modelSwitchingDisabled}
                      onClick={() => void download()}
                    >
                      {downloading
                        ? 'Loading…'
                        : localLive
                          ? 'Switch model'
                          : `Download local model${selectedWebGpuOption ? ` (~${selectedWebGpuOption.downloadGb} GB)` : ''}`}
                    </button>
                  )}
                </>
              )}
              {!isWebGpuEngine && localRuntime.availability === 'downloadable' && (
                <button
                  type="button"
                  className="ws-u-link"
                  disabled={downloading}
                  onClick={() => void download()}
                >
                  {downloading ? 'Downloading…' : 'Download local model'}
                </button>
              )}
              {localRuntime.availability === 'unavailable' && (
                <button
                  type="button"
                  className="ws-u-link"
                  onClick={() => void checkLocalRuntimeStatus().then(setLocalRuntime)}
                >
                  Check again
                </button>
              )}
            </div>

            <div className="ws-under-right">
              <span>version {state.candidateVersion}</span>
              {occupied && (
                <button
                  type="button"
                  className="ws-u-link"
                  onClick={() => requestClear(false)}
                >
                  Clear workspace
                </button>
              )}
            </div>
          </div>
        </div>
      </main>}

      {replacementDialog}
    </div>
  );
}
