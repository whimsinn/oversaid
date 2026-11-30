import { useEffect, useRef, useState } from 'react';
import { ArrowUpCircle, Bug, ChevronDown, CircleHelp, LogIn, LogOut, Settings, UserRound } from 'lucide-react';
import type { DriveUserSession } from '../storage/driveLibrary';

export type DriveSyncState = 'idle' | 'connecting' | 'syncing' | 'synced' | 'error';
export type AccountIdentity = Pick<DriveUserSession, 'uid' | 'displayName' | 'photoURL' | 'email'>;
export type AccountPage = 'profile' | 'support';
export const supportEmail = 'whimsinn@gmail.com';
export const bugReportUrl = 'mailto:' + supportEmail + '?subject=Oversaid%20bug%20report&body=' +
  encodeURIComponent('What happened?\n\nSteps to reproduce\n\nWhat did you expect?\n\nBrowser and device\n');

export function accountName(account: AccountIdentity | null) {
  return account?.displayName?.trim() || account?.email || (account ? 'Google account' : 'Guest');
}

export function Avatar({ account }: { account: AccountIdentity | null }) {
  const [failed, setFailed] = useState('');
  const photo = account?.photoURL;
  const initials = accountName(account).split(/\s+/).slice(0, 2).map(word => Array.from(word)[0]).join('').toUpperCase();
  return <span className="account-avatar" aria-hidden="true">{photo && photo !== failed
    ? <img src={photo} alt="" referrerPolicy="no-referrer" onError={() => setFailed(photo)} />
    : account ? initials : <UserRound />}</span>;
}

interface Props {
  account: AccountIdentity | null;
  connected: boolean;
  configured: boolean;
  connecting: boolean;
  onSettings: () => void;
  onPage: (page: AccountPage) => void;
  onConnect: () => void;
  onSignOut: () => void;
}

export function AccountMenu(p: Props) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const popup = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    popup.current?.querySelector<HTMLElement>('[role="menuitem"]:not(:disabled)')?.focus();
    function outside(e: PointerEvent) {
      if (!root.current?.contains(e.target as Node)) setOpen(false);
    }
    document.addEventListener('pointerdown', outside);
    return () => document.removeEventListener('pointerdown', outside);
  }, [open]);
  function close() {
    trigger.current?.focus();
    setOpen(false);
  }
  function choose(action: () => void) { close(); action(); }
  const name = accountName(p.account);
  return <div className="account-menu" ref={root} onBlur={e => {
    if (e.relatedTarget && !e.currentTarget.contains(e.relatedTarget as Node)) setOpen(false);
  }}>
    <button className="rail-account" ref={trigger} type="button" aria-label={'Account menu, ' + name}
      aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)}
      onKeyDown={e => { if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); setOpen(true); } }}>
      <Avatar account={p.account} /><strong>{name}</strong>{!p.account && <span className="account-sign-in-hint">Sign in</span>}<ChevronDown className="account-chevron" />
    </button>
    {open && <div className="account-popup" ref={popup} role="menu" aria-label="Account actions"
      onMouseDown={e => {
        // Safari focuses the surrounding dialog on button presses. Keep the item
        // focused until its click runs, including when the pointer hits its icon.
        const item = (e.target as Element).closest<HTMLElement>('[role="menuitem"]:not(:disabled)');
        if (e.button === 0 && item) { e.preventDefault(); item.focus(); }
      }}
      onKeyDown={e => {
        if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); return; }
        if (!['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(e.key)) return;
        const items = [...e.currentTarget.querySelectorAll<HTMLElement>('[role="menuitem"]:not(:disabled)')];
        const at = items.indexOf(document.activeElement as HTMLElement);
        const next = e.key === 'Home' ? 0 : e.key === 'End' ? items.length - 1 : (at + (e.key === 'ArrowUp' ? -1 : 1) + items.length) % items.length;
        e.preventDefault();
        items[next]?.focus();
      }}>
      {p.account?.email && <div className="account-email" title={p.account.email}>{p.account.email}</div>}
      {!p.connected && <button role="menuitem" disabled={!p.configured || p.connecting} onClick={() => choose(p.onConnect)}><LogIn />{p.connecting ? 'Connecting…' : p.account ? 'Reconnect Google Drive' : 'Sign in with Google'}</button>}
      <button role="menuitem" onClick={() => choose(() => p.onPage('profile'))}><UserRound />Profile</button>
      <button role="menuitem" onClick={() => choose(p.onSettings)}><Settings />Settings</button>
      <hr />
      <button role="menuitem" onClick={() => choose(() => p.onPage('support'))}><CircleHelp />Get help</button>
      <a role="menuitem" href={bugReportUrl} onClick={close}><Bug />Report a bug</a>
      <hr />
      <button role="menuitem" disabled><ArrowUpCircle />Upgrade plan <small>Soon</small></button>
      {p.account && <button role="menuitem" onClick={() => choose(p.onSignOut)}><LogOut />Sign out</button>}
    </div>}
  </div>;
}
