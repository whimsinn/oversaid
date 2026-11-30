import { useEffect, useMemo, useState } from 'react';
import type { SessionReceipt } from '../domain/types';
import { historyEnabled, readRunHistory, type SavedRun } from '../storage/runHistory';

interface RunRow {
  id: string; date: string; title: string; saved?: SavedRun; receipt?: SessionReceipt;
}

const empty = { scope: '', enabled: false, runs: [] as SavedRun[], unreadable: 0, error: '' };

export function useWorkspaceHistory(scope: string, cloudRuns: readonly SavedRun[] | undefined, receipts: readonly SessionReceipt[]) {
  const [snapshot, setSnapshot] = useState(empty);
  useEffect(() => {
    function refresh() {
      try { setSnapshot({ ...readRunHistory(scope), scope, enabled: historyEnabled(scope), error: '' }); }
      catch { setSnapshot({ ...empty, scope, error: 'Browser history storage is unavailable.' }); }
    }
    refresh();
    window.addEventListener('storage', refresh);
    window.addEventListener('oversaid-history', refresh);
    return () => {
      window.removeEventListener('storage', refresh);
      window.removeEventListener('oversaid-history', refresh);
    };
  }, [scope]);
  const local = snapshot.scope === scope ? snapshot : empty;
  const rows = useMemo(() => {
    const index = new Map<string, RunRow>();
    for (const saved of [...local.runs, ...(cloudRuns ?? [])]) {
      index.set(saved.id, { id: saved.id, date: saved.sentAt, title: saved.post, saved });
    }
    for (const receipt of receipts) {
      if (receipt.scope && receipt.scope !== scope) continue;
      const id = receipt.receiptId;
      index.set(id, { ...index.get(id), id, date: receipt.dispatchedAt, title: receipt.snapshot.candidateText, receipt });
    }
    return [...index.values()].sort((a, b) => b.date.localeCompare(a.date));
  }, [local.runs, cloudRuns, receipts, scope]);
  return { local, rows };
}
