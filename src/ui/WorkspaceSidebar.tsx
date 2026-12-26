import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Archive, Plus, Search } from 'lucide-react';
import { ACCOUNT_RUN_LIMIT, clearedRun, deleteSavedRuns, recentAccountRuns, setHistoryEnabled } from '../storage/runHistory';
import { warmDriveAuth, type OversaidDriveLibrary } from '../storage/driveLibrary';
import type { useWorkspaceHistory } from './useWorkspaceHistory';
import { AccountMenu, accountName, type AccountIdentity, type AccountPage, type DriveSyncState } from './AccountMenu';
import { RunDetail, runStatus } from './Receipts';
import { Dialog } from './Dialog';

type HistoryChanges = Pick<OversaidDriveLibrary, 'runs' | 'saveRuns' | 'runsClearedAt'>;
interface Props {
  open: boolean; onClose: () => void;
  settingsOpen: boolean; onSettings: (open: boolean) => void; themeControl: ReactNode;
  modelSettings: ReactNode; onUpgrade: () => void;
  scope: string; history: ReturnType<typeof useWorkspaceHistory>; library: OversaidDriveLibrary | null;
  account: AccountIdentity | null; connected: boolean; onPage: (page: AccountPage) => void; configured: boolean; syncState: DriveSyncState;
  error: string | null; needsLogin: boolean; onConnect: () => void; onSync: () => void; onSignOut: () => void;
  onHistoryChange: (changes: HistoryChanges) => void;
  archiveOpen: boolean; archiveDisabled: boolean; onNewDraft: () => void; onArchive: () => void;
}

export function WorkspaceSidebar(p: Props) {
  const { local, rows } = p.history;
  const [storageError, setStorageError] = useState('');
  const [selected, setSelected] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [limit, setLimit] = useState(20);
  const [query, setQuery] = useState('');
  const [searching, setSearching] = useState(false);
  const rail = useRef<HTMLDialogElement>(null);
  const connected = p.connected;
  const keepRuns = connected ? p.library?.saveRuns !== false : local.enabled;
  const connecting = p.syncState === 'connecting';
  const accountStatus = connecting ? 'Connecting to Drive…' : p.error ? 'Drive needs attention' :
    p.syncState === 'syncing' ? 'Saving to Drive…' : 'Saved to Google Drive';
  const connectLabel = p.account ? 'Reconnect Google Drive' : 'Sign in with Google';

  useEffect(() => {
    const dialog = rail.current;
    if (!dialog || !p.open) return;
    const media = window.matchMedia?.('(max-width: 760px)');
    const show = () => {
      if (dialog.open) dialog.close?.();
      if (media?.matches && dialog.showModal) dialog.showModal();
      else dialog.open = true;
    };
    show();
    media?.addEventListener('change', show);
    return () => {
      media?.removeEventListener('change', show);
      if (dialog.close) dialog.close();
      else dialog.open = false;
    };
  }, [p.open]);

  useEffect(() => { if (p.settingsOpen) warmDriveAuth(); }, [p.settingsOpen]);

  const active = rows.find(row => row.id === selected);
  // The workspace renders on every keystroke. Saved runs change far less often.
  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return needle ? rows.filter(row => (row.title + ' ' + (row.saved?.alias ?? '')).toLowerCase().includes(needle)) : rows;
  }, [rows, query]);
  const savedCount = useMemo(() => rows.filter(row => row.saved).length, [rows]);
  const driveRuns = p.library?.runs;
  const clearedAt = p.library?.runsClearedAt;
  const mergedRuns = useMemo(() => recentAccountRuns([...(driveRuns ?? []), ...local.runs]).filter(r => !clearedRun(r, clearedAt)),
    [driveRuns, local.runs, clearedAt]);
  const legacy = useMemo(() => {
    const inDrive = new Set(driveRuns?.map(r => r.id));
    return mergedRuns.filter(r => !inDrive.has(r.id));
  }, [mergedRuns, driveRuns]);

  function changeSaving(value: boolean) {
    setStorageError('');
    if (connected) { p.onHistoryChange({ saveRuns: value }); return; }
    try { setHistoryEnabled(p.scope, value); }
    catch { setStorageError('Could not change the browser history setting.'); }
  }

  function remove(id?: string) {
    setStorageError('');
    try {
      if (local.runs.length || local.unreadable) {
        deleteSavedRuns(p.scope, id);
      }
      if (connected) p.onHistoryChange(id ? { runs: p.library?.runs?.filter(r => r.id !== id) } :
        { runs: [], runsClearedAt: new Date().toISOString() });
      setConfirmDelete(false);
      setSelected(null);
    } catch { setStorageError('Could not delete the saved history.'); }
  }
  function openSettings() { setConfirmDelete(false); p.onSettings(true); }
  // Beside the workspace, the sidebar leaves Escape to the step the writer is in.
  const covers = () => Boolean(window.matchMedia?.('(max-width: 760px)').matches);
  function navigate(action: () => void) {
    if (covers()) p.onClose();
    action();
  }
  return <>
    <dialog ref={rail} id="workspace-sidebar" className="ws-rail" aria-label="Workspace sidebar"
      onCancel={e => { e.preventDefault(); p.onClose(); }}
      onKeyDown={e => { if (e.key === 'Escape' && covers()) { e.preventDefault(); e.stopPropagation(); p.onClose(); document.getElementById('sidebar-toggle')?.focus(); } }}>
      <nav className="rail-nav" aria-label="Writing">
        <div className="rail-nav-top"><button className="rail-new" onClick={() => navigate(p.onNewDraft)}><Plus />New draft</button>
          <button className="rail-close" onClick={p.onClose} aria-label="Close sidebar">×</button></div>
        <button className="rail-link" aria-expanded={searching} onClick={() => { setSearching(!searching); setQuery(''); }}><Search />Search runs</button>
        <button className="rail-link" aria-current={p.archiveOpen ? 'page' : undefined} disabled={p.archiveDisabled} title={p.archiveDisabled ? 'Finish or leave the review first' : undefined}
          onClick={() => navigate(p.onArchive)}><Archive />Writing archive</button>
      </nav>
      <section className="rail-history" aria-label="Run history">
        <h2>Run history</h2>
        {searching && <input autoFocus type="search" className="rail-search" aria-label="Search run history" placeholder="Find a run…" value={query}
          onChange={e => { setQuery(e.target.value); setLimit(20); }} />}
        {rows.length === 0 && <p className="rail-empty">No runs yet.</p>}
        {rows.length > 0 && !filtered.length && <p className="rail-empty">No matching runs.</p>}
        {filtered.slice(0, limit).map(row => (
            <button key={row.id} className="rail-run" onClick={() => setSelected(row.id)} aria-haspopup="dialog" title={row.title}
              aria-label={row.title + ' · ' + runStatus[row.saved?.status ?? row.receipt!.status]}>
              <span className="rail-run-text">{row.title}</span>
              {(row.saved?.status ?? row.receipt?.status) !== 'received' && <small>{runStatus[row.saved?.status ?? row.receipt!.status]}</small>}
            </button>
        ))}
        {filtered.length > limit && <button className="quiet" onClick={() => setLimit(limit + 30)}>Show more runs</button>}
      </section>
      <div className="rail-foot">
        {p.open && <AccountMenu account={p.account} connected={connected && !p.needsLogin} configured={p.configured} connecting={connecting}
          onSettings={openSettings} onPage={page => navigate(() => p.onPage(page))} onConnect={p.onConnect} onSignOut={p.onSignOut} onUpgrade={() => navigate(p.onUpgrade)} />}
        {p.error && !p.settingsOpen && <button className="rail-fix" onClick={openSettings}>View sync issue</button>}
      </div>
    </dialog>
    {active && <RunDetail saved={active.saved} receipt={active.receipt} onClose={() => setSelected(null)} onDelete={() => remove(active.id)} />}
    {p.settingsOpen && <Dialog title="Settings" onClose={() => p.onSettings(false)}>
      <div className="rail-dialog-head"><h2>Settings</h2><button className="quiet" onClick={() => p.onSettings(false)}>Close</button></div>
      {p.modelSettings}
      <section className="settings-group"><h3>Google account</h3>
        <p>{(p.account && (p.account.email || accountName(p.account))) || 'Sign in to save your writing archive and finished runs to your Google Drive.'}</p>
        {connected && <small role="status">{accountStatus}</small>}
        {p.error && <p role="alert">{p.error}</p>}
        {!p.configured && <p>Google sign-in is unavailable on this installation. You can export your writing archive from the alias menu.</p>}
        <div className="row">
          {!connected ? <button className="btn" disabled={!p.configured || connecting} onClick={p.onConnect}>{connecting ? 'Connecting…' : connectLabel}</button> :
            <><button className="btn" disabled={connecting} onClick={p.onSync}>{p.needsLogin ? 'Reconnect Drive' : 'Sync now'}</button>
            <button className="quiet" disabled={connecting} onClick={p.onSignOut}>Sign out</button></>}
        </div>
      </section>
      <section className="settings-group"><h3>Run history</h3>
        <label className="setting-check"><input type="checkbox" checked={keepRuns} onChange={e => changeSaving(e.target.checked)} />
          {connected ? 'Save finished runs to Google Drive' : 'Save future reviews in this browser'}</label>
        <p>{connected ? `Drive keeps your latest ${ACCOUNT_RUN_LIMIT} saved runs. ` : ''}Saved runs include the approved post and ratings. Private notes stay in the editor.</p>
        {(storageError || local.error) && <p role="alert">{storageError || local.error}</p>}
        {local.unreadable > 0 && <p>{local.unreadable} unreadable history entries.</p>}
        {connected && legacy.length > 0 && <button className="quiet" onClick={() => p.onHistoryChange({ runs: mergedRuns })}>Copy {legacy.length} older browser runs to Drive</button>}
        {(savedCount > 0 || local.unreadable > 0) && (confirmDelete ? <div><p>Delete all saved runs {connected ? 'from this account' : 'in this browser'}?</p>
          <div className="row"><button className="btn" onClick={() => setConfirmDelete(false)}>Keep runs</button><button className="quiet" onClick={() => remove()}>Delete all runs</button></div></div> :
          <button className="quiet run-delete" onClick={() => setConfirmDelete(true)}>Delete saved history</button>)}
      </section>
      <section className="settings-group settings-appearance"><h3>Appearance</h3>{p.themeControl}</section>
    </Dialog>}
  </>;
}
