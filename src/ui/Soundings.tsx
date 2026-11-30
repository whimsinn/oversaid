import { useRef, useState } from 'react';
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
    path: 'Nano prepares the monitored attributes and explicit omissions',
    boundary: 'Nothing leaves',
  },
  cloud_public_only: {
    name: 'Cloud, public words only',
    path: 'Gemini reads and edits without the private note',
    boundary: 'Public words only',
  },
  cloud_full_private: {
    name: 'Cloud with everything',
    path: 'Reference only, fictional data',
    boundary: 'Private note sent',
  },
  hybrid_alias: {
    name: 'Oversaid',
    path: 'Nano prepares · Gemini reads approved words · Nano responds',
    boundary: 'Private note stays',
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

/**
 * Soundings: the frozen evaluation. Eight fictional cases, each run once through four workflows,
 * so the claim that the cloud reader adds something rests on what was actually observed.
 */
export function Soundings({
  local,
  cloud,
  theme,
  onTheme,
  onBack,
}: {
  local: LocalRuntimeStatus;
  cloud: CloudRuntimeStatus;
  theme: ThemeId;
  onTheme: (t: ThemeId) => void;
  onBack: () => void;
}) {
  const [runs, setRuns] = useState<EvalRunRecord[]>([]);
  const [running, setRunning] = useState<string | null>(null);
  const [runError, setRunError] = useState<string | null>(null);
  const [caseId, setCaseId] = useState(FROZEN_EVAL_CASES[0]!.id);
  const stopRef = useRef(false);
  const canLocal = local.availability === 'available';
  const canCloud = cloud.configured;
  const localLabel = local.modelLabel || 'Gemini Nano';
  const runnable = (wf: EvalWorkflowId) =>
    (!(wf === 'all_local' || wf === 'hybrid_alias') || canLocal) && (wf === 'all_local' || canCloud);

  const record = (r: EvalRunRecord) =>
    setRuns((prev) => [...prev.filter((p) => !(p.caseId === r.caseId && p.workflowId === r.workflowId)), r]);

  const runMany = async (pairs: [string, EvalWorkflowId][]) => {
    stopRef.current = false;
    setRunError(null);
    try {
      for (const [cid, wf] of pairs) {
        if (stopRef.current) break;
        const c = FROZEN_EVAL_CASES.find((x) => x.id === cid);
        if (!c || !runnable(wf)) continue;
        setRunning(`${c.title} · ${WORKFLOWS[wf].name}`);
        try {
          record(await runSingleEvaluationWorkflow(c, wf));
        } catch (err) {
          setRunError(
            `${c.title} (${WORKFLOWS[wf].name}): ${err instanceof Error ? err.message : String(err)}`,
          );
        }
      }
    } finally {
      setRunning(null);
    }
  };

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
            Compare private preparation, cloud editing and the complete hybrid workflow on eight fictional posts. The cloud supplies the attribute ratings in the hybrid run.
          </p>
          <p className="sound-progress">
            <span>{runs.length} of 32 runs recorded</span>
            {running ? (
              <span className="sound-running">
                Running {running}…{' '}
                <button type="button" className="quiet" onClick={() => { stopRef.current = true; }}>
                  Stop after current
                </button>
              </span>
            ) : (
              <button
                type="button"
                className="quiet"
                disabled={!canLocal && !canCloud}
                onClick={() =>
                  void runMany(
                    FROZEN_EVAL_CASES.flatMap((c) => EVAL_WORKFLOWS.map((w) => [c.id, w.id] as [string, EvalWorkflowId])),
                  )
                }
              >
                Run every eligible workflow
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
              Neither model is available in this browser, so nothing can run here. Open Oversaid in desktop Chrome with
              Gemini Nano, and add Firebase settings for the cloud reader.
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
              <span>public words · fictional</span>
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
              <span>Private note · fictional · never sent by Oversaid</span>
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
                      <p className="warn">{r.error}</p>
                    ) : (
                      <>
                        <p className="wf-result">{r.stageOutputs.finalProposedText}</p>
                        <p className="wf-facts">
                          {r.stageOutputs.finalOutcome?.replace(/_/g, ' ')} · {r.elapsedMs} ms ·{' '}
                          {r.transmittedToCloud.totalBytes} bytes sent ·{' '}
                          {r.deterministicChecks.pinsPreserved && r.deterministicChecks.keepOutsRespected
                            ? 'pins and keep-outs held'
                            : 'a pin or keep-out failed'}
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
                      {runnable(w.id) ? 'Run' : w.id === 'all_local' ? 'Needs Gemini Nano' : 'Needs a model'}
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
