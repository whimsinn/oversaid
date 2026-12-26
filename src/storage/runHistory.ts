import { REVIEW_TOPICS, summarizeReviewRatings, type AttributeLevel, type CloudReviewResult, type PublicSnapshot, type ReviewTopic } from '../domain/types';

export interface SavedRun {
  id: string;
  alias: string;
  sentAt: string;
  version: number;
  post: string;
  earlierPostCount: number;
  status: 'received' | 'failed' | 'unknown';
  ratings: { topic: ReviewTopic; level: AttributeLevel }[];
  /** Which service and model read it. Absent from runs saved before the writer could choose. */
  sentTo?: string;
}

export const ACCOUNT_RUN_LIMIT = 300;

export function recentAccountRuns(runs: readonly SavedRun[]): SavedRun[] {
  const ordered = [...runs].sort((a, b) => Date.parse(b.sentAt) - Date.parse(a.sentAt) || a.id.localeCompare(b.id));
  const ids = new Set<string>();
  return ordered.filter(run => {
    if (ids.has(run.id) || ids.size >= ACCOUNT_RUN_LIMIT) return false;
    ids.add(run.id);
    return true;
  });
}

/** True for a run sent before the writer deleted all runs, also when another device still has a copy. */
export function clearedRun(run: SavedRun, clearedAt?: string): boolean {
  return Boolean(clearedAt) && Date.parse(run.sentAt) <= Date.parse(clearedAt!);
}

// One key per run lets concurrent tabs append without rewriting each other's records.
export function historyScope(uid?: string): string {
  return 'oversaid.history.v1.' + (uid ? 'account:' + encodeURIComponent(uid) : 'guest') + '/';
}

export function historyEnabled(scope: string): boolean {
  return localStorage.getItem(scope + 'enabled') === 'yes';
}

export function setHistoryEnabled(scope: string, enabled: boolean) {
  if (enabled) localStorage.setItem(scope + 'enabled', 'yes');
  else localStorage.removeItem(scope + 'enabled');
  window.dispatchEvent(new Event('oversaid-history'));
}

export function finishedRunSummary(run: {
  id: string;
  alias: string;
  sentAt: string;
  snapshot: PublicSnapshot;
  status: SavedRun['status'];
  review?: CloudReviewResult;
  sentTo?: string;
}) {
  const { id, alias, sentAt, snapshot, status, review, sentTo } = run;
  const summary: SavedRun = {
    id, alias, sentAt, version: snapshot.candidateVersion, post: snapshot.candidateText,
    earlierPostCount: snapshot.excerpts.length, status,
    ratings: review ? summarizeReviewRatings(review) : [],
    ...(sentTo ? { sentTo } : {}),
  };
  return summary;
}

export function saveFinishedRun(scope: string, run: Parameters<typeof finishedRunSummary>[0]) {
  if (!historyEnabled(scope)) return;
  localStorage.setItem(scope + 'run/' + run.id, JSON.stringify(finishedRunSummary(run)));
  window.dispatchEvent(new Event('oversaid-history'));
}

function runKeys(scope: string) {
  return Object.keys(localStorage).filter(key => key.startsWith(scope + 'run/'));
}

export function isSavedRun(value: unknown, id?: string): value is SavedRun {
  if (!value || typeof value !== 'object') return false;
  const r = value as Partial<SavedRun>;
  return typeof r.id === 'string' && (!id || r.id === id) && typeof r.alias === 'string' && typeof r.post === 'string' &&
    typeof r.sentAt === 'string' && Number.isFinite(Date.parse(r.sentAt)) &&
    Number.isInteger(r.version) && Number.isInteger(r.earlierPostCount) &&
    (r.status === 'received' || r.status === 'failed' || r.status === 'unknown') &&
    (r.sentTo === undefined || typeof r.sentTo === 'string') &&
    Array.isArray(r.ratings) && r.ratings.every(a => a && REVIEW_TOPICS.includes(a.topic) &&
      ['low', 'already_public', 'elevated'].includes(a.level));
}

export function readRunHistory(scope: string) {
  const runs: SavedRun[] = [];
  let unreadable = 0;
  for (const key of runKeys(scope)) {
    const raw = localStorage.getItem(key);
    if (raw === null) continue;
    try {
      const value: unknown = JSON.parse(raw);
      if (isSavedRun(value, key.slice((scope + 'run/').length))) runs.push(value);
      else unreadable++;
    } catch {
      unreadable++;
    }
  }
  return { runs: runs.sort((a, b) => b.sentAt.localeCompare(a.sentAt)), unreadable };
}

export function deleteSavedRuns(scope: string, id?: string) {
  for (const key of id ? [scope + 'run/' + id] : runKeys(scope)) localStorage.removeItem(key);
  window.dispatchEvent(new Event('oversaid-history'));
}
