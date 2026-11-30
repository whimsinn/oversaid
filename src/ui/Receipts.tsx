import { buildCloudReaderUserPrompt } from '../ai/schemas';
import { TOPIC_LABELS } from '../domain/types';
import { useEffect, useRef } from 'react';
import { buildCloudReviewPayload, formatCoverageLabel } from '../domain/boundary';
import type { SessionReceipt } from '../domain/types';

const STATUS: Record<string, string> = {
  dispatched: 'Sent, waiting for a reply',
  received: 'Sent and read',
  failed: 'Sent; the reading failed',
  unknown: 'Sent; outcome unknown',
  cancelled: 'Cancelled',
};

/** Every version that went up to the cloud this session, in a native modal sheet with focus trapping. */
export function Receipts({ receipts, onClose }: { receipts: readonly SessionReceipt[]; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (typeof dialog.showModal === 'function') {
      if (!dialog.open) dialog.showModal();
    } else {
      dialog.open = true;
    }
    return () => {
      if (typeof dialog.close === 'function' && dialog.open) dialog.close();
    };
  }, []);

  return (
    <dialog
      ref={ref}
      className="receipts-dialog"
      aria-label="Sent in this session"
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <section className="receipts">
        <header className="receipts-head">
          <h2>
            Sent in
            <br />
            this session
          </h2>
          <button type="button" autoFocus className="quiet" onClick={onClose}>
            Close
          </button>
        </header>
        <p className="receipts-note">
          Each entry is exactly what left this device. A new reading never includes earlier versions, but
          removing a detail later does not take back an earlier send. Reloading the page erases this list,
          not the provider’s copy.
        </p>
        {receipts.length === 0 ? (
          <p className="receipts-empty">
            Nothing has left this device.
            <small>Every send will be listed here, exactly as it left</small>
          </p>
        ) : (
          <ol className="receipt-list">
            {[...receipts].reverse().map((r) => (
              <li key={r.receiptId}>
                <p className="receipt-meta">
                  <span>{new Date(r.dispatchedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}</span>
                  <span>{STATUS[r.status] ?? r.status}</span>
                  <span>version {r.snapshot.candidateVersion}</span>
                  <span>{formatCoverageLabel(r.snapshot.excerpts.length)}</span>
                  <span>{r.payloadBytes} bytes</span>
                </p>
                {Boolean(r.snapshot.reviewTopics?.length) && <p>Review focus · {r.snapshot.reviewTopics?.map(t => TOPIC_LABELS[t]).join(', ')}</p>}
                <blockquote>{r.snapshot.candidateText}</blockquote>
                {r.snapshot.excerpts.map((e) => (
                  <blockquote key={e.sourceId} className="receipt-excerpt">
                    <span>{e.sourceId}{e.suppliedDate ? ` · ${e.suppliedDate}` : ''}</span> {e.text}
                  </blockquote>
                ))}
                {r.errorMessage && <p className="warn">{r.errorMessage}</p>}
                <details>
                  <summary>Exact personal content sent</summary>
                  <pre>{buildCloudReaderUserPrompt(buildCloudReviewPayload(r.snapshot))}</pre>
                </details>
              </li>
            ))}
          </ol>
        )}
      </section>
    </dialog>
  );
}
