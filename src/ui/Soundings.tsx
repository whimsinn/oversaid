import { useCallback, useEffect, useRef, useState } from 'react';
import { FROZEN_EVAL_CASES } from '../eval/cases';
import {
  EVAL_WORKFLOWS,
  generateBlindReaderMarkdown,
  runSingleEvaluationWorkflow,
  type EvalRunRecord,
  type EvalWorkflowId,
} from '../eval/runner';
import type { CloudRuntimeStatus, LocalRuntimeStatus } from '../domain/types';
import { ThemeSwitch, type ThemeId } from './theme';
import { Wordmark } from './Wordmark';

const WORKFLOWS: Record<EvalWorkflowId, { name: string; path: string; boundary: string }> = {
  all_local: {
    name: 'Local preparation',
    path: 'The local editor identifies topics to check and removes phrases marked private.',
    boundary: 'Runs on this device',
  },
  cloud_public_only: {
    name: 'Gemini with public posts',
    path: 'Gemini reviews the posts and suggests edits.',
    boundary: 'Only public posts are sent',
  },
  cloud_full_private: {
    name: 'Gemini with the private note',
    path: 'This comparison uses fictional private information.',
    boundary: 'Sends the fictional note to Gemini',
  },
  hybrid_alias: {
    name: 'Oversaid',
    path: 'The local editor prepares the draft and suggests edits after Gemini reviews it.',
    boundary: 'The note stays on this device',
  },
};

function save(filename: string, content: string, type: string) {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

// Results belong to this tab. Leaving the evaluation lets the current run finish.
export function useEvaluationSession() {
  const [runs, setRuns] = useState<EvalRunRecord[]>([]);
  const [running, setRunning] = useState<string | null>(null);
  const [runError, setRunError] = useState<string | null>(null);
  const batch = useRef<{ stopped: boolean } | null>(null);
  const stop = useCallback(() => { if (batch.current) batch.current.stopped = true; }, []);
  const runMany = async (pairs: [string, EvalWorkflowId][]) => {
    if (batch.current) return;
    const current = { stopped: false };
    batch.current = current;
    setRunError(null);
    try {
      for (const [cid, wf] of pairs) {
        if (current.stopped) break;
        const c = FROZEN_EVAL_CASES.find(x => x.id === cid);
        if (!c) continue;
        setRunning(c.title + ' · ' + WORKFLOWS[wf].name);
        try {
          const record = await runSingleEvaluationWorkflow(c, wf);
          setRuns(prev => [...prev.filter(r => r.caseId !== cid || r.workflowId !== wf), record]);
        } catch (err) {
          setRunError(c.title + ' (' + WORKFLOWS[wf].name + '): ' + (err instanceof Error ? err.message : String(err)));
        }
      }
    } finally {
      batch.current = null;
      setRunning(null);
    }
  };
  return { runs, running, runError, runMany, stop };
}

export function Soundings({
  session, local, cloud, theme, onTheme, onBack,
}: {
  session: ReturnType<typeof useEvaluationSession>;
  local: LocalRuntimeStatus;
  cloud: CloudRuntimeStatus;
  theme: ThemeId;
  onTheme: (t: ThemeId) => void;
  onBack: () => void;
}) {
  const { runs, running, runError, runMany, stop } = session;
  const [caseId, setCaseId] = useState(FROZEN_EVAL_CASES[0]!.id);
  useEffect(() => stop, [stop]);
  const canLocal = local.availability === 'available';
  const canCloud = cloud.configured;
  const localLabel = local.modelLabel || 'Gemini Nano';
  const runnable = (wf: EvalWorkflowId) =>
    (!(wf === 'all_local' || wf === 'hybrid_alias') || canLocal) && (wf === 'all_local' || canCloud);

  const idx = Math.max(0, FROZEN_EVAL_CASES.findIndex((c) => c.id === caseId));
  const active = FROZEN_EVAL_CASES[idx]!;

  return (
    <div className="soundings">
      <header className="bar">
        <button type="button" className="home" onClick={onBack} aria-label="Oversaid: back to the beginning">
          <Wordmark />
        </button>
        <nav className="tools" aria-label="Evaluation">
          <span className={`led ${canLocal ? 'is-on' : ''}`}>
            <i aria-hidden="true" />
            {canLocal ? `${localLabel} ready` : `${localLabel} unavailable`}
          </span>
          <span className={`led ${canCloud ? 'is-on' : ''}`} title={cloud.detail}>
            <i aria-hidden="true" />
            {canCloud ? `Cloud reader: ${cloud.requestedModel}` : 'Cloud reader not configured'}
          </span>
          <button
            type="button"
            className="btn btn-s"
            disabled={runs.length === 0}
            onClick={() =>
              save(
                `oversaid-runs-${new Date().toISOString().slice(0, 10)}.json`,
                JSON.stringify({ exportedAt: new Date().toISOString(), runs }, null, 2),
                'application/json',
              )
            }
          >
            Export runs
          </button>
          <button
            type="button"
            className="btn btn-s"
            disabled={runs.length === 0}
            onClick={() =>
              save(
                `oversaid-blind-reader-sheet-${new Date().toISOString().slice(0, 10)}.md`,
                generateBlindReaderMarkdown(FROZEN_EVAL_CASES, runs),
                'text/markdown',
              )
            }
          >
            Blind reader sheet
          </button>
          <ThemeSwitch theme={theme} onTheme={onTheme} variant="menu" />
          <button type="button" className="btn btn-s" onClick={onBack}>
            Back
          </button>
        </nav>
      </header>

      <section className="sound-head">
        <h1>Evaluation</h1>
        <div>
          <p>
            Compare how four workflows edit the same eight fictional drafts. One sends the fictional private note to Gemini so you can see how that changes the result.
          </p>
          <p className="sound-progress">
            <span>{runs.length} of 32 runs recorded</span>
            {running ? (
              <span className="sound-running">
                Running {running}…{' '}
                <button type="button" className="quiet" onClick={stop}>
                  Stop after this run
                </button>
              </span>
            ) : (
              <button
                type="button"
                className="quiet"
                disabled={!canLocal && !canCloud}
                onClick={() =>
                  void runMany(
                    FROZEN_EVAL_CASES.flatMap((c) => EVAL_WORKFLOWS.filter(w => runnable(w.id)).map((w) => [c.id, w.id] as [string, EvalWorkflowId])),
                  )
                }
              >
                Run available workflows
              </button>
            )}
          </p>
          {runError && (
            <p className="warn" role="alert" style={{ marginTop: 6 }}>
              {runError}
            </p>
          )}
          {!canLocal && !canCloud && (
            <p className="sound-note">
              No models are available for these runs. Local checks need an on-device model. Cloud checks need a configured Gemini connection.
            </p>
          )}
        </div>
      </section>

      <div className="sound-body">
        <table className="chart" aria-label="Runs by case and workflow">
          <thead>
            <tr>
              <th scope="col">Case</th>
              {EVAL_WORKFLOWS.map((w) => (
                <th key={w.id} scope="col">
                  {WORKFLOWS[w.id].name}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {FROZEN_EVAL_CASES.map((c, i) => (
              <tr key={c.id} className={c.id === active.id ? 'on' : undefined}>
                <th scope="row">
                  <button type="button" onClick={() => setCaseId(c.id)} aria-pressed={c.id === active.id}>
                    <span className="chart-n">{String(i + 1).padStart(2, '0')}</span>
                    {c.title}
                  </button>
                </th>
                {EVAL_WORKFLOWS.map((w) => {
                  const r = runs.find((x) => x.caseId === c.id && x.workflowId === w.id);
                  const state = !r ? (runnable(w.id) ? 'ready' : 'blocked') : r.status === 'failed' ? 'failed' : 'done';
                  return (
                    <td key={w.id}>
                      <span className={`cell cell-${state}`} title={state} />
                      <span className="sr">{state}</span>
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>

        <section className="specimen" aria-label={`Case ${idx + 1}`}>
          <div className="spec-poster">
            <p className="kicker">
              <span>Case {idx + 1}</span>
              <span>{active.category.replace(/_/g, ' ')}</span>
              <span>Fictional draft</span>
            </p>
            <p className="specimen-post">{active.candidateText}</p>
          </div>
          {active.excerpts.length > 0 && (
            <div className="spec-ex">
              {active.excerpts.map((e) => (
                <p key={e.sourceId} className="specimen-excerpt">
                  <span>{e.sourceId}</span> {e.text}
                </p>
              ))}
            </div>
          )}
          <div className="spec-note">
            <p className="kicker">
              <span>Fictional private note</span>
            </p>
            <p className="specimen-note">{active.privateNote}</p>
            <p className="hint">{active.evaluationNotes}</p>
          </div>
          <div className="wf-row">
            {EVAL_WORKFLOWS.map((w) => {
              const r = runs.find((x) => x.caseId === active.id && x.workflowId === w.id);
              return (
                <article key={w.id} className={`wf wf-${w.id}`}>
                  <h3>{WORKFLOWS[w.id].name}</h3>
                  <p className="wf-path">{WORKFLOWS[w.id].path}</p>
                  <p className="wf-boundary">{WORKFLOWS[w.id].boundary}</p>
                  {r ? (
                    r.status === 'failed' ? (
                      <><p className="warn">{r.error}</p><button type="button" className="quiet"
                        disabled={running !== null || !runnable(w.id)} onClick={() => void runMany([[active.id, w.id]])}>Retry</button></>
                    ) : (
                      <>
                        <p className="wf-result">{r.stageOutputs.finalProposedText}</p>
                        <p className="wf-facts">
                          {r.stageOutputs.finalOutcome?.replace(/_/g, ' ')} · {r.elapsedMs} ms ·{' '}
                          {r.transmittedToCloud.totalBytes} bytes sent ·{' '}
                          {r.deterministicChecks.pinsPreserved && r.deterministicChecks.keepOutsRespected
                            ? 'wording constraints met'
                            : 'wording constraint missed'}
                          {r.stageOutputs.readerResult
                            ? ` · ${r.stageOutputs.readerResult.findings.length} verified findings`
                            : ''}
                        </p>
                      </>
                    )
                  ) : (
                    <button
                      type="button"
                      className="quiet"
                      disabled={running !== null || !runnable(w.id)}
                      onClick={() => void runMany([[active.id, w.id]])}
                    >
                      {runnable(w.id) ? 'Run' : w.id === 'all_local' ? 'Needs local model' : 'Needs a model'}
                    </button>
                  )}
                </article>
              );
            })}
          </div>
        </section>
      </div>
    </div>
  );
}
