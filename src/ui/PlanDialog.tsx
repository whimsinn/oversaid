import { useEffect, useId, useRef, useState } from 'react';
import { ArrowRight, ChevronDown } from 'lucide-react';
import { FREE_RUN_LIMIT } from '../domain/cloudReader';
import { Dialog } from './Dialog';

/** Shown when the free reviews are used up, or from "Upgrade plan". Paid plans do not exist yet, so the way on is an API key. */
export function PlanDialog({ start, waiting, onUseKey, onClose }: {
  start: 'limit' | 'upgrade';
  /** The post that waits for a review. */
  waiting?: string;
  onUseKey: () => void;
  onClose: () => void;
}) {
  const [upgrade, setUpgrade] = useState(start === 'upgrade');
  const useKey = useRef<HTMLButtonElement>(null);
  const about = useId();
  // A dialog opens on its first button, which is Close. The way forward is a better start.
  useEffect(() => useKey.current?.focus(), []);
  const title = start === 'limit' ? `You’ve used your ${FREE_RUN_LIMIT} free reviews` : 'Upgrading isn’t ready yet';
  return <Dialog title={title} onClose={onClose}>
    <div className="rail-dialog-head"><h2>{title}</h2><button type="button" className="quiet" onClick={onClose}>Close</button></div>
    {start === 'limit' && waiting && <p className="plan-waiting">
      {Array.from({ length: FREE_RUN_LIMIT }, (_, i) => <i key={i} className="reader-mark is-used" aria-hidden="true" />)}
      <i className="reader-mark" aria-hidden="true" />
      <span className="sr">Still waiting: </span><span>{waiting}</span>
    </p>}
    <div className="plan-ways">
      <button type="button" ref={useKey} className="plan-way is-way-on" onClick={onUseKey}>
        <b>Use API key</b><small>OpenAI, Anthropic, Google and others</small><ArrowRight aria-hidden="true" />
      </button>
      <button type="button" className="plan-way" aria-expanded={upgrade} aria-controls={about} onClick={() => setUpgrade(!upgrade)}>
        <b>Upgrade</b><small>Not ready yet</small><ChevronDown aria-hidden="true" />
      </button>
      <p id={about} hidden={!upgrade}>Paid plans are still being built. Until they’re here, your own API key gives you as many reviews as you want.</p>
    </div>
  </Dialog>;
}
