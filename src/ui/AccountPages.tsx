import { useEffect, useRef } from 'react';
import { ArrowLeft } from 'lucide-react';
import { accountName, Avatar, bugReportUrl, supportEmail, type AccountIdentity, type AccountPage } from './AccountMenu';
import type { SavedRun } from '../storage/runHistory';

interface Props {
  page: AccountPage;
  account: AccountIdentity | null;
  runs: readonly SavedRun[];
  writingCount: number;
  waitingForDrive: boolean;
  onBack: () => void;
  onSettings: () => void;
}

function Usage({ runs, writingCount }: Pick<Props, 'runs' | 'writingCount'>) {
  const dayCounts = new Map<string, number>();
  for (const run of runs) {
    const key = new Date(run.sentAt).toDateString();
    dayCounts.set(key, (dayCounts.get(key) ?? 0) + 1);
  }
  const today = new Date();
  const week = Array.from({ length: 7 }, (_, i) => {
    const day = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 6 + i);
    return { day, count: dayCounts.get(day.toDateString()) ?? 0 };
  });
  const max = Math.max(1, ...week.map(d => d.count));
  return <>
    <dl className="usage-totals">
      <div><dt>Saved runs</dt><dd>{runs.length.toLocaleString()}</dd></div>
      <div><dt>Archived posts</dt><dd>{writingCount.toLocaleString()}</dd></div>
      <div><dt>Days with runs</dt><dd>{dayCounts.size.toLocaleString()}</dd></div>
    </dl>
    <section className="usage-week" aria-label="Run activity">
      <header><h2>Run activity</h2><span>Last 7 days</span></header>
      <ol>{week.map(({ day, count }) => <li key={day.toDateString()} title={day.toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) + ' · ' + count + (count === 1 ? ' run' : ' runs')}>
        <span>{count.toLocaleString()}</span><div className="usage-track" aria-hidden="true"><i style={{ height: (count / max) * 100 + '%' }} /></div>
        <time dateTime={[day.getFullYear(), String(day.getMonth()+1).padStart(2,'0'), String(day.getDate()).padStart(2,'0')].join('-')}>{day.toLocaleDateString(undefined, { weekday: 'short' })}</time>
      </li>)}</ol>
      {!runs.length && <p>Finished reviews appear here when run history is saved.</p>}
    </section>
  </>;
}

export function AccountPages(p: Props) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => { heading.current?.focus({ preventScroll: true }); }, [p.page]);
  return <main className="ws-main"><article className="account-page">
    <button className="account-back" onClick={p.onBack}><ArrowLeft />Workspace</button>
    {p.page === 'profile' ? <>
      <div className="profile-identity"><Avatar account={p.account} /><div>
        <h1 tabIndex={-1} ref={heading}>{accountName(p.account)}</h1>
        <p>{p.account?.email || (p.account ? 'Google account' : 'This browser')}</p>
      </div></div>
      {p.waitingForDrive ? <section><h2>Account activity</h2><p>Connect Google Drive to see your saved runs and writing archive.</p>
        <button className="account-text-link" onClick={p.onSettings}>Open settings</button></section> :
        <Usage runs={p.runs} writingCount={p.writingCount} />}
    </> : <>
      <h1 ref={heading} tabIndex={-1}>Help &amp; contact</h1>
      <section><h2>Writing archive</h2><p>Choose <b>Writing archive</b> in the sidebar. Add one post, paste several with a blank line between them, or import a file. For a downloaded archive, unzip it first and choose the posts file.</p></section>
      <section><h2>Google Drive and run history</h2><p>Open the account menu and choose <b>Sign in with Google</b>. Imported writing and saved runs follow that account across devices. In <b>Settings</b>, choose <b>Sync now</b> to refresh an open workspace or change which future runs you save.</p>
        <p>Open a run in the sidebar to read the approved post and its ratings. Unsent drafts and private notes stay in the current tab.</p></section>
      <section><h2>Contact</h2><p>Email <a href={'mailto:' + supportEmail}>{supportEmail}</a> for help.</p>
        <a href={bugReportUrl}>Report a bug by email</a></section>
      <section><h2>Privacy</h2><a href="/privacy.html" target="_blank" rel="noopener">Read the privacy policy</a></section>
    </>}
  </article></main>;
}
