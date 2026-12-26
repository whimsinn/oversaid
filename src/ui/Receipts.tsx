import { useState } from 'react';
import { Dialog } from './Dialog';
import { buildCloudReaderUserPrompt } from '../ai/schemas';
import { buildCloudReviewPayload } from '../domain/boundary';
import { TOPIC_LABELS, type SessionReceipt } from '../domain/types';
import type { SavedRun } from '../storage/runHistory';

export const runStatus = {
  dispatched: 'Awaiting reply', received: 'Reviewed', failed: 'Failed', unknown: 'Outcome unknown', cancelled: 'Cancelled',
};

export function RunDetail({ saved, receipt, onClose, onDelete }: {
  saved?: SavedRun; receipt?: SessionReceipt; onClose: () => void; onDelete: () => void;
}) {
  const [packetOpen, setPacketOpen] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const date = saved?.sentAt ?? receipt!.dispatchedAt;
  const status = saved?.status ?? receipt!.status;
  const count = saved?.earlierPostCount ?? receipt!.snapshot.excerpts.length;
  const sentTo = saved?.sentTo ?? receipt?.requestedModel;
  const ratings = saved?.ratings ?? receipt?.ratings ?? [];
  return <Dialog title="Run details" onClose={onClose}>
    <div className="rail-dialog-head"><h2>Run details</h2><button type="button" className="quiet" onClick={onClose}>Close</button></div>
    <div className="run-dateline">{new Date(date).toLocaleString()} · {runStatus[status]}</div>
    <div className="run-document">{saved?.post ?? receipt?.snapshot.candidateText}</div>
    <p>{saved?.alias && saved.alias + ' · '}Version {saved?.version ?? receipt?.snapshot.candidateVersion} · {count} earlier {count === 1 ? 'post' : 'posts'}{sentTo && ' · Sent to ' + sentTo}</p>
    {ratings.length > 0 && <dl className="run-ratings">{ratings.map(r =>
      <div key={r.topic}><dt>{TOPIC_LABELS[r.topic]}</dt><dd data-level={r.level}>{{ low: 'Low', elevated: 'Elevated', already_public: 'Already public' }[r.level]}</dd></div>)}</dl>}
    {receipt?.errorMessage && <p className="warn">{receipt.errorMessage}</p>}
    {receipt && <details onToggle={e => setPacketOpen(e.currentTarget.open)}><summary>Exact text sent this session</summary>
      {packetOpen && <pre className="run-packet">{buildCloudReaderUserPrompt(buildCloudReviewPayload(receipt.snapshot))}</pre>}
    </details>}
    {saved && (confirmDelete ? <div className="row"><button className="quiet" onClick={() => setConfirmDelete(false)}>Keep run</button><button className="quiet" onClick={onDelete}>Confirm deletion</button></div> :
      <button type="button" className="quiet run-delete" onClick={() => setConfirmDelete(true)}>Delete saved run</button>)}
  </Dialog>;
}
