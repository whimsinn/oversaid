import { useRef, useState } from 'react';
import { Menu } from './Menu';
import {
  getActiveAlias,
  type DriveUserSession,
  type OversaidDriveLibrary,
} from '../storage/driveLibrary';

export type DriveSyncState = 'idle' | 'connecting' | 'syncing' | 'synced' | 'error';

/**
 * Optional Google Sign-In + hidden Drive app-folder sync menu, plus local JSON export/import
 * for writers who prefer zero-account portability.
 */
export function AccountMenu({
  configured,
  session,
  library,
  syncState,
  syncError,
  onSignIn,
  onSignOut,
  onSelectAlias,
  onAddAlias,
  onDeleteAlias,
  onSyncNow,
  onExportJson,
  onImportJson,
}: {
  configured: boolean;
  session: DriveUserSession | null;
  library: OversaidDriveLibrary | null;
  syncState: DriveSyncState;
  syncError: string | null;
  onSignIn: () => void;
  onSignOut: () => void;
  onSelectAlias: (aliasId: string) => void;
  onAddAlias: (name: string) => void;
  onDeleteAlias: (aliasId: string) => void;
  onSyncNow: () => void;
  onExportJson: () => void;
  onImportJson: (text: string) => void;
}) {
  const [adding, setAdding] = useState(false);
  const [aliasName, setAliasName] = useState('');
  const fileRef = useRef<HTMLInputElement>(null);

  const activeAlias = library ? getActiveAlias(library) : null;
  const label = session && activeAlias
    ? `${activeAlias.name}${syncState === 'syncing' ? ' · saving…' : syncState === 'error' ? ' · sync issue' : ''}`
    : 'Drive sync';

  return (
    <>
      <input
        ref={fileRef}
        type="file"
        accept="application/json,.json"
        hidden
        aria-hidden="true"
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (!file) return;
          void file.text().then((text) => {
            onImportJson(text);
            if (fileRef.current) fileRef.current.value = '';
          });
        }}
      />
      <Menu label={label}>
        {(close) => (
          <div className="menu acct-menu" role="menu">
            {session && library && activeAlias ? (
              <>
                <div className="acct-head">
                  <b>{session.displayName || session.email || 'Google account'}</b>
                  <span>
                    {syncState === 'syncing'
                      ? 'Saving to hidden Drive app folder…'
                      : syncState === 'error'
                        ? syncError || 'Drive sync paused.'
                        : 'Synced to hidden Google Drive app folder.'}
                  </span>
                </div>

                <div className="acct-section">
                  <p className="acct-kicker">Aliases</p>
                  <ul className="acct-list">
                    {library.aliases.map((alias) => {
                      const active = alias.id === activeAlias.id;
                      const includedCount = alias.writings.filter((w) => !w.excluded).length;
                      return (
                        <li key={alias.id} className="acct-alias-row">
                          <button
                            type="button"
                            role="menuitem"
                            className={active ? 'is-active' : undefined}
                            aria-current={active ? 'true' : undefined}
                            onClick={() => {
                              onSelectAlias(alias.id);
                              close();
                            }}
                          >
                            <b>{alias.name}</b>
                            <span>
                              {alias.writings.length === 0
                                ? 'No earlier posts yet'
                                : `${includedCount}/${alias.writings.length} earlier ${alias.writings.length === 1 ? 'post' : 'posts'} included`}
                            </span>
                          </button>
                          {library.aliases.length > 1 && (
                            <button
                              type="button"
                              className="quiet acct-del"
                              aria-label={`Delete alias ${alias.name}`}
                              onClick={() => onDeleteAlias(alias.id)}
                            >
                              ×
                            </button>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                  {adding ? (
                    <form
                      className="acct-add-form"
                      onSubmit={(ev) => {
                        ev.preventDefault();
                        if (!aliasName.trim()) return;
                        onAddAlias(aliasName);
                        setAliasName('');
                        setAdding(false);
                        close();
                      }}
                    >
                      <input
                        type="text"
                        className="note-edit-input"
                        placeholder="Alias name (e.g. Work throwaway)"
                        value={aliasName}
                        autoFocus
                        onChange={(ev) => setAliasName(ev.target.value)}
                      />
                      <button type="submit" className="quiet">
                        Create
                      </button>
                    </form>
                  ) : (
                    <button
                      type="button"
                      className="acct-action"
                      onClick={() => setAdding(true)}
                    >
                      <b>+ New alias</b>
                      <span>Keep separate earlier-post histories per pseudonym.</span>
                    </button>
                  )}
                </div>

                <div className="acct-foot">
                  <button
                    type="button"
                    className="quiet"
                    onClick={() => {
                      onSyncNow();
                    }}
                  >
                    {syncState === 'error' ? 'Reconnect Drive' : 'Sync now'}
                  </button>
                  <button
                    type="button"
                    className="quiet"
                    onClick={() => {
                      onExportJson();
                      close();
                    }}
                  >
                    Export JSON
                  </button>
                  <button
                    type="button"
                    className="quiet"
                    onClick={() => {
                      onSignOut();
                      close();
                    }}
                  >
                    Sign out
                  </button>
                </div>
                <p className="menu-note">
                  Only your earlier posts sync to Drive. Private notes, keep-outs and drafts stay only in this tab.
                </p>
              </>
            ) : (
              <>
                <div className="acct-head">
                  <b>Save earlier posts privately</b>
                  <span>
                    Sign in with Google to store each alias’s earlier posts in your hidden Drive app folder
                    (included in reviews by default unless you exclude them).
                  </span>
                </div>
                {syncError && <p className="menu-note warn">{syncError}</p>}
                <button
                  type="button"
                  role="menuitem"
                  disabled={!configured || syncState === 'connecting'}
                  onClick={() => {
                    onSignIn();
                    close();
                  }}
                >
                  <b>{syncState === 'connecting' ? 'Connecting Google Drive…' : 'Sign in with Google Drive'}</b>
                  <span>
                    {configured
                      ? 'Uses hidden appDataFolder only. Private notes never leave this device.'
                      : 'Configure Firebase web app credentials in .env.local to enable Google Sign-In.'}
                  </span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    fileRef.current?.click();
                    close();
                  }}
                >
                  <b>Import earlier posts (.json)</b>
                  <span>Load a saved alias file locally with no account required.</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    onExportJson();
                    close();
                  }}
                >
                  <b>Export earlier posts (.json)</b>
                  <span>Download your current earlier posts to keep offline.</span>
                </button>
                <p className="menu-note">Optional. Without sign-in, everything stays ephemeral in this tab.</p>
              </>
            )}
          </div>
        )}
      </Menu>
    </>
  );
}
