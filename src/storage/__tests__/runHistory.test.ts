import { beforeEach, expect, it } from 'vitest';
import { deleteSavedRuns, historyScope, readRunHistory, saveFinishedRun, setHistoryEnabled } from '../runHistory';

const run = {
  id: 'rcpt_1',
  alias: 'Pen name',
  sentAt: '2026-11-30T12:00:00Z',
  snapshot: { snapshotId: 's1', candidateVersion: 2, candidateText: 'The approved draft.', excerpts: [] },
  status: 'unknown' as const,
};

beforeEach(() => localStorage.clear());

it('keeps signed-out runs and account histories separate when saving and deleting', () => {
  const guest = historyScope();
  const account = historyScope('guest/run');
  setHistoryEnabled(guest, true);
  saveFinishedRun(guest, run);
  saveFinishedRun(account, run);
  expect(readRunHistory(account).runs).toHaveLength(0);
  setHistoryEnabled(account, true);
  saveFinishedRun(account, { ...run, status: 'failed' });
  deleteSavedRuns(account);
  expect(readRunHistory(account).runs).toHaveLength(0);
  expect(readRunHistory(guest).runs).toMatchObject([{ status: 'unknown' }]);
});

it('honors turning history off while a review is in progress and preserves prior runs', () => {
  const scope = historyScope();
  setHistoryEnabled(scope, true);
  saveFinishedRun(scope, run);
  setHistoryEnabled(scope, false);
  saveFinishedRun(scope, { ...run, id: 'rcpt_2' });
  localStorage.setItem(scope + 'run/damaged', '{}');
  expect(readRunHistory(scope)).toMatchObject({ runs: [{ id: run.id }], unreadable: 1 });
  deleteSavedRuns(scope);
  expect(readRunHistory(scope)).toEqual({ runs: [], unreadable: 0 });
});
