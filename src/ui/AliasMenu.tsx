import { useEffect, useRef, useState } from 'react';
import {
  getActiveAlias,
  type DriveUserSession,
  type OversaidDriveLibrary,
} from '../storage/driveLibrary';
import type { DriveSyncState } from './AccountMenu';
import { ChevDown } from './WorkspaceIcons';

/**
 * Compact Alias & Google Drive popover triggered by the magma seal pill in the m17 box footer.
 * Supports local alias naming, multi-alias switching, Google Drive hidden appDataFolder sync,
 * offline JSON export/import, and session controls.
 */
export function AliasMenu({
  aliasName,
  isExample,
  configured,
  session,
  library,
  attached,
  needsLogin,
  syncState,
  syncError,
  sentCount,
  onRenameLocalAlias,
  onSignIn,
  onSignOut,
  onSelectAlias,
  onAddAlias,
  onDeleteAlias,
  onSyncNow,
  onExportJson,
  onImportJson,
  onReadError,
  onOpenReceipts,
  onClearWorkspace,
}: {
  aliasName: string;
  isExample: boolean;
  configured: boolean;
  session: DriveUserSession | null;
  library: OversaidDriveLibrary | null;
  attached: boolean;
  needsLogin: boolean;
  syncState: DriveSyncState;
  syncError: string | null;
  sentCount: number;
  onRenameLocalAlias: (name: string) => void;
  onSignIn: () => void;
  onSignOut: () => void;
  onSelectAlias: (aliasId: string) => void;
  onAddAlias: (name: string) => void;
  onDeleteAlias: (aliasId: string) => void;
  onSyncNow: () => void;
  onExportJson: () => void;
  onImportJson: (text: string) => void;
  onReadError: () => void;
  onOpenReceipts: () => void;
  onClearWorkspace: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [adding, setAdding] = useState(false);
  const [newName, setNewName] = useState('');
  const wrapRef = useRef<HTMLDivElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDocClick = (e: MouseEvent) => {
      if (!wrapRef.current?.contains(e.target as Node)) {
        setOpen(false);
        setAdding(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false);
        setAdding(false);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDocClick);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const activeAlias = library ? getActiveAlias(library) : null;
  const displayName = isExample
    ? 'example'
    : (attached && activeAlias?.name) || aliasName || 'new alias';

  return (
    <div className="ws-alias-wrap" ref={wrapRef}>
      <input
        ref={fileRef}
        type="file"
        accept="application/json,.json"
        hidden
        aria-hidden="true"
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (!file) return;
          const input = e.currentTarget;
          input.value = '';
          void file.text().then(text => {
            if (input.isConnected) onImportJson(text);
          }, () => { if (input.isConnected) onReadError(); });
        }}
      />

      <button
        type="button"
        className="ws-alias"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
      >
        <i className="ws-seal" aria-hidden="true" />
        <span>{displayName}</span>
        <ChevDown />
      </button>

      {open && (
        <div className="ws-pop" role="menu" aria-label="Alias and sync options">
          {library && activeAlias ? (
            <>
              <div className="ws-pop-head">
                <b>{session ? session.displayName || session.email || 'Google Drive' : 'Local library'}</b>
                <span>
                  {syncError || (syncState === 'syncing'
                    ? 'Saving to hidden Drive app folder…'
                    : syncState === 'connecting' ? 'Connecting to Google Drive…'
                    : !attached ? (isExample ? 'Saved aliases are separate from this example.' : 'Create an alias to save these posts, or select an alias to load its posts.')
                    : session ? 'Synced to hidden Drive app folder.' : 'Stored only in this tab.')}
                </span>
              </div>
              {library.aliases.map((alias) => {
                const active = attached && alias.id === activeAlias.id;
                return (
                  <div key={alias.id} style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                    <button
                      type="button"
                      role="menuitem"
                      className={`ws-pop-item ${active ? 'is-active' : ''}`}
                      onClick={() => {
                        onSelectAlias(alias.id);
                        setOpen(false);
                      }}
                    >
                      <span>{alias.name}</span>
                      <small>{alias.writings.length} {alias.writings.length === 1 ? 'post' : 'posts'}</small>
                    </button>
                    {library.aliases.length > 1 && (
                      <button
                        type="button"
                        className="ws-lrow-del"
                        aria-label={`Delete alias ${alias.name}`}
                        onClick={() => onDeleteAlias(alias.id)}
                      >
                        ×
                      </button>
                    )}
                  </div>
                );
              })}
              {adding ? (
                <form
                  className="ws-pop-form"
                  onSubmit={(ev) => {
                    ev.preventDefault();
                    if (!newName.trim()) return;
                    onAddAlias(newName.trim());
                    setNewName('');
                    setAdding(false);
                    setOpen(false);
                  }}
                >
                  <input
                    type="text"
                    placeholder="New alias name"
                    value={newName}
                    autoFocus
                    onChange={(ev) => setNewName(ev.target.value)}
                  />
                  <button type="submit" className="ws-mini-btn">
                    Add
                  </button>
                </form>
              ) : (
                <button type="button" className="ws-pop-item" onClick={() => setAdding(true)}>
                  <span>+ New alias</span>
                </button>
              )}
              <div className="ws-pop-sep" />
              <button
                type="button"
                role="menuitem"
                className="ws-pop-item"
                disabled={syncState === 'connecting' || (!session && !configured)}
                onClick={() => {
                  onSyncNow();
                  setOpen(false);
                }}
              >
                <span>{!session ? 'Sync with Google Drive' : needsLogin ? 'Reconnect Drive' : syncState === 'error' ? 'Retry save' : 'Sync now'}</span>
              </button>
              {session && <button
                type="button"
                role="menuitem"
                className="ws-pop-item"
                onClick={() => {
                  onSignOut();
                  setOpen(false);
                }}
              >
                <span>Sign out of Drive</span>
              </button>}
            </>
          ) : (
            <>
              <div className="ws-pop-head">
                <b>{isExample ? 'Fictional example' : displayName}</b>
                <span>
                  {isExample
                    ? 'Switch to your own alias anytime.'
                    : 'Stored only in this tab unless you connect Drive.'}
                </span>
              </div>
              {!isExample && (
                adding ? (
                  <form
                    className="ws-pop-form"
                    onSubmit={(ev) => {
                      ev.preventDefault();
                      if (newName.trim()) onRenameLocalAlias(newName.trim().slice(0, 32));
                      setNewName('');
                      setAdding(false);
                      setOpen(false);
                    }}
                  >
                    <input
                      type="text"
                      placeholder="Alias name (local only)"
                      value={newName}
                      autoFocus
                      onChange={(ev) => setNewName(ev.target.value)}
                    />
                    <button type="submit" className="ws-mini-btn">
                      Save
                    </button>
                  </form>
                ) : (
                  <button
                    type="button"
                    className="ws-pop-item"
                    onClick={() => {
                      setNewName(aliasName);
                      setAdding(true);
                    }}
                  >
                    <span>Name this alias</span>
                    <small>Local only</small>
                  </button>
                )
              )}
              {syncError && (
                <p style={{ padding: '4px 10px', fontSize: 12, color: 'var(--ws-risk)' }}>{syncError}</p>
              )}
              <button
                type="button"
                role="menuitem"
                className="ws-pop-item"
                disabled={!configured || syncState === 'connecting'}
                onClick={() => {
                  onSignIn();
                  setOpen(false);
                }}
              >
                <span>{syncState === 'connecting' ? 'Connecting Drive…' : 'Sync with Google Drive'}</span>
                <small>Hidden folder</small>
              </button>
            </>
          )}

          <div className="ws-pop-sep" />
          <button
            type="button"
            role="menuitem"
            className="ws-pop-item"
            onClick={() => {
              fileRef.current?.click();
              setOpen(false);
            }}
          >
            <span>Import library (.json)</span>
          </button>
          <button
            type="button"
            role="menuitem"
            className="ws-pop-item"
            onClick={() => {
              onExportJson();
              setOpen(false);
            }}
          >
            <span>Export earlier posts (.json)</span>
          </button>
          <button
            type="button"
            role="menuitem"
            className="ws-pop-item"
            onClick={() => {
              onOpenReceipts();
              setOpen(false);
            }}
          >
            <span>Sent in this session</span>
            <small>{sentCount}</small>
          </button>
          <button
            type="button"
            role="menuitem"
            className="ws-pop-item"
            onClick={() => {
              onClearWorkspace();
              setOpen(false);
            }}
          >
            <span>Clear workspace</span>
          </button>
        </div>
      )}
    </div>
  );
}
