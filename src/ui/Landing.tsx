import { Showcase } from './Showcase';
import { ThemeSwitch, type ThemeId } from './theme';
import { Wordmark } from './Wordmark';

/** The landing: the promise, the example read one post at a time, and the rules Oversaid keeps. */
export function Landing({
  readiness,
  ready,
  unavailable,
  freeCloudDemo,
  resume = false,
  theme,
  onTheme,
  onWrite,
  onExample,
  onEvaluation,
}: {
  readiness: string;
  ready: boolean;
  unavailable: boolean;
  freeCloudDemo: boolean;
  resume?: boolean;
  theme: ThemeId;
  onTheme: (t: ThemeId) => void;
  onWrite: () => void;
  onExample: () => void;
  onEvaluation: () => void;
}) {
  const writeLabel = resume ? 'Return to workspace' : 'Write a post';
  const leadWithWrite = !unavailable || resume;

  const writeBtn = (
    <button
      key="write"
      type="button"
      className={`btn ${leadWithWrite ? 'btn-primary' : ''}`}
      aria-label={writeLabel}
      onClick={onWrite}
    >
      {writeLabel}
    </button>
  );
  const exampleBtn = (
    <button
      key="example"
      type="button"
      className={`btn ${leadWithWrite ? '' : 'btn-primary'}`}
      aria-label="Open the fictional example"
      onClick={onExample}
    >
      Open the fictional example
    </button>
  );

  return (
    <div className="lp is-serif is-showcase">
      <header className="bar">
        <a className="home" href="#top" aria-label="Oversaid">
          <Wordmark />
        </a>
        <div className="tools">
          <button type="button" className="btn btn-s" onClick={onWrite} aria-label="Go to the workspace">
            {resume ? 'Return to workspace' : 'Workspace'}
          </button>
          <ThemeSwitch theme={theme} onTheme={onTheme} variant="dots" />
        </div>
      </header>

      <main id="top">
        <Showcase
          actions={
            <div className="row sc-actions">
              {leadWithWrite ? (
                <>
                  {writeBtn}
                  {exampleBtn}
                </>
              ) : (
                <>
                  {exampleBtn}
                  {writeBtn}
                </>
              )}
            </div>
          }
          readiness={
            <>
              <p className={`ready ${ready ? 'is-on' : ''}`}>
                <i aria-hidden="true" />
                {readiness}
              </p>
              {freeCloudDemo && <p className="ready">Use fictional posts for the free Gemini demo.</p>}
            </>
          }
          endActions={
            <div className="row sc-actions">
              <button type="button" className={`btn ${leadWithWrite ? 'btn-primary' : ''}`} aria-label={resume ? 'Return to workspace' : 'Start with a blank workspace'} onClick={onWrite}>
                {resume ? 'Return to workspace' : 'Start with a blank workspace'}
              </button>
              <button type="button" className={`btn ${leadWithWrite ? '' : 'btn-primary'}`} aria-label="Try the fictional example" onClick={onExample}>
                Try the fictional example
              </button>
            </div>
          }
        />
      </main>

      <footer className="foot">
        <span>Oversaid · English · MIT license</span>
        <div className="foot-meta">
          <a className="quiet" href="/privacy.html" target="_blank" rel="noopener">Privacy policy</a>
          <button type="button" className="quiet" onClick={onEvaluation}>Evaluation for judges</button>
        </div>
      </footer>
    </div>
  );
}
