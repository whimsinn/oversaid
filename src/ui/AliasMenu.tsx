import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  getActiveAlias,
  warmDriveAuth,
  type DriveUserSession,
  type OversaidDriveLibrary,
} from '../storage/driveLibrary';
import type { DriveSyncState } from './AccountMenu';
import { focusFirstItem, moveInMenu } from './menuKeys';
import { ChevDown } from './WorkspaceIcons';

/**
 * Compact Alias & Google Drive popover triggered by the magma seal pill in the box footer.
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
  onClearWorkspace: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [adding, setAdding] = useState(false);
  const [newName, setNewName] = useState('');
  const wrapRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  useLayoutEffect(() => {
    const anchor = wrapRef.current;
    const menu = menuRef.current;
    if (!open || !anchor || !menu) return;
    const position = () => {
      const bounds = anchor.getBoundingClientRect();
      const above = bounds.top - 16;
      const below = window.innerHeight - bounds.bottom - 16;
      const opensAbove = above >= menu.scrollHeight || above >= below;
      menu.style.bottom = opensAbove ? 'calc(100% + 8px)' : 'auto';
      menu.style.top = opensAbove ? 'auto' : 'calc(100% + 8px)';
      menu.style.maxHeight = Math.max(0, opensAbove ? above : below) + 'px';
      menu.style.left = Math.min(0, window.innerWidth - 8 - bounds.left - menu.offsetWidth) + 'px';
    };
    position();
    window.addEventListener('resize', position);
    window.addEventListener('scroll', position, true);
    return () => {
      window.removeEventListener('resize', position);
      window.removeEventListener('scroll', position, true);
    };
  }, [open, adding, library?.aliases.length]);

  useEffect(() => { if (open) warmDriveAuth(); }, [open]);

  // Focus moves before the action runs, so a dialog it opens gives focus back to the trigger.
  const choose = (action: () => void) => {
    triggerRef.current?.focus();
    setOpen(false);
    setAdding(false);
    action();
  };

  useEffect(() => {
    if (!open) return;
    focusFirstItem(menuRef.current);
    const onDocClick = (e: MouseEvent) => {
      if (!wrapRef.current?.contains(e.target as Node)) {
        setOpen(false);
        setAdding(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !e.isComposing) {
        // The workspace also listens for Escape. It leaves handled keys alone.
        e.preventDefault();
        setOpen(false);
        setAdding(false);
        triggerRef.current?.focus();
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
        ref={triggerRef}
        type="button"
        className="ws-alias"
        aria-haspopup="menu"
        aria-expanded={open}
        // A private line saves when it loses focus, which moves this button. A click needs it to stay put.
        onMouseDown={(e) => { if (!open) e.preventDefault(); }}
        onClick={() => { setOpen((v) => !v); setAdding(false); }}
        onKeyDown={(e) => { if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); setOpen(true); } }}
      >
        <i className="ws-seal" aria-hidden="true" />
        <span>{displayName}</span>
        <ChevDown />
      </button>

      {open && (
        <div ref={menuRef} className="ws-pop" role="menu" aria-label="Alias and sync options" onKeyDown={moveInMenu}>
          {library && activeAlias ? (
            <>
              <div className="ws-pop-head">
                <b>{session ? session.displayName || session.email || 'Google Drive' : 'Local library'}</b>
                <span>
                  {syncError || (syncState === 'syncing'
                    ? 'Saving earlier posts to Drive…'
                    : syncState === 'connecting' ? 'Connecting to Google Drive…'
                    : !attached ? (isExample ? 'Saved aliases are separate from this example.' : 'Create an alias to save these posts, or select an alias to load its posts.')
                    : session ? 'Earlier posts saved to Drive.' : 'Stored only in this tab.')}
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
                      onClick={() => choose(() => onSelectAlias(alias.id))}
                    >
                      <span>{alias.name}</span>
                      <small>{alias.writings.length} {alias.writings.length === 1 ? 'post' : 'posts'}</small>
                    </button>
                    {library.aliases.length > 1 && (
                      <button
                        type="button"
                        className="ws-lrow-del"
                        aria-label={`Delete alias ${alias.name}`}
                        onClick={() => choose(() => onDeleteAlias(alias.id))}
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
                    choose(() => onAddAlias(newName.trim()));
                    setNewName('');
                    setAdding(false);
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
                onClick={() => choose(() => onSyncNow())}
              >
                <span>{!session ? 'Sync with Google Drive' : needsLogin ? 'Reconnect Drive' : syncState === 'error' ? 'Retry save' : 'Sync now'}</span>
              </button>
              {session && <button
                type="button"
                role="menuitem"
                className="ws-pop-item"
                onClick={() => choose(() => onSignOut())}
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
                    ? 'This example has its own set of earlier posts.'
                    : 'Connect Drive to save this alias and its earlier posts.'}
                </span>
              </div>
              {!isExample && (
                adding ? (
                  <form
                    className="ws-pop-form"
                    onSubmit={(ev) => {
                      ev.preventDefault();
                      choose(() => { if (newName.trim()) onRenameLocalAlias(newName.trim().slice(0, 32)); });
                      setNewName('');
                      setAdding(false);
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
                onClick={() => choose(() => onSignIn())}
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
            onClick={() => choose(() => fileRef.current?.click())}
          >
            <span>Import library (.json)</span>
          </button>
          <button
            type="button"
            role="menuitem"
            className="ws-pop-item"
            onClick={() => choose(() => onExportJson())}
          >
            <span>Export earlier posts (.json)</span>
          </button>
          <button
            type="button"
            role="menuitem"
            className="ws-pop-item"
            onClick={() => choose(() => onClearWorkspace())}
          >
            <span>Clear workspace</span>
          </button>
        </div>
      )}
    </div>
  );
}
