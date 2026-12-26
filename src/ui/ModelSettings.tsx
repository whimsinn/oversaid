import { useEffect, useRef, useState, type FormEvent } from 'react';
import { CloudRequestError, isUsableKey, isUsableModelId, listModels, providerOfKey, PROVIDERS, startingModel } from '../ai/cloudProviders';
import { FREE_RUN_LIMIT, INCLUDED_READER, type CloudModel, type ProviderId } from '../domain/cloudReader';
import type { useCloudSettings } from '../storage/cloudSettings';

const OTHER = 'other-model';

/**
 * Settings section: who reads approved reviews. The readers that can be chosen now come first, and the chosen
 * one opens in place. Below them, one field takes a key from any provider and finds whose it is.
 */
export function ModelSettings({ cloud, included, addKey, onDone }: {
  cloud: ReturnType<typeof useCloudSettings>;
  /** Whether this installation offers a model of its own. */
  included: boolean;
  /** Opened to enter a key: puts the cursor in the key field. */
  addKey: boolean;
  /** Back to the post that waits for a reader, when there is one. */
  onDone?: () => void;
}) {
  const { settings, reader, freeLeft, update } = cloud;
  const [key, setKey] = useState('');
  /** Whose key is being entered: read from the key, or picked by the writer. */
  const [owner, setOwner] = useState<ProviderId | null>(null);
  /** What a running request is for: checking the entered key, or refreshing the saved provider's models. */
  const [busy, setBusy] = useState<'key' | 'models' | null>(null);
  const [error, setError] = useState('');
  /** Whether the error is about the key being entered or the saved provider's models. */
  const [errorFor, setErrorFor] = useState<'key' | 'models'>('key');
  const [note, setNote] = useState('');
  /** Set when a key could not be checked, so the writer can keep it anyway. */
  const [unchecked, setUnchecked] = useState(false);
  const [typing, setTyping] = useState(false);
  const [customModel, setCustomModel] = useState('');
  const request = useRef<AbortController | null>(null);
  const keyField = useRef<HTMLInputElement>(null);
  const modelField = useRef<HTMLSelectElement>(null);
  /** Saving or removing a key swaps what is on screen, so focus moves to what took over. */
  const [moved, setMoved] = useState<{ to: 'key' | 'model' } | null>(null);

  useEffect(() => () => request.current?.abort(), []);
  useEffect(() => {
    if (moved) (moved.to === 'model' ? modelField : keyField).current?.focus();
  }, [moved]);
  useEffect(() => {
    if (!addKey) return;
    // A key saved earlier, for a provider the writer has since switched away from.
    const ready = PROVIDERS.find((p) => settings.providers[p.id])?.id;
    if (ready) {
      update((prev) => ({ ...prev, active: prev.active ?? ready }));
      setMoved({ to: 'model' });
      return;
    }
    keyField.current?.focus();
    keyField.current?.scrollIntoView?.({ block: 'center' });
    // Only opening Settings for a key does this, not a later change to the saved keys.
  }, [addKey]);

  const saved = PROVIDERS.filter((p) => settings.providers[p.id]);
  const from = PROVIDERS.find((p) => p.id === owner);
  const active = PROVIDERS.find((p) => p.id === settings.active);
  const setup = settings.active ? settings.providers[settings.active] : undefined;

  function clear() {
    request.current?.abort();
    setKey(''); setOwner(null); setBusy(null); setError(''); setNote(''); setUnchecked(false); setTyping(false); setCustomModel('');
  }

  function choose(id: ProviderId | null) {
    clear();
    update((prev) => ({ ...prev, active: id }));
  }

  /** A key that is being checked is saved only while it stays as it was. */
  function stopKeyCheck() {
    if (busy !== 'key') return;
    request.current?.abort();
    setBusy(null);
  }

  function fail(about: 'key' | 'models', message: string, keepAnyway = false) {
    setErrorFor(about);
    setError(message);
    setUnchecked(keepAnyway);
  }

  function enterKey(value: string) {
    stopKeyCheck();
    setKey(value); setError(''); setNote(''); setUnchecked(false);
    // The key decides over an earlier pick, so it cannot go to the wrong company.
    const known = providerOfKey(value.trim());
    // An owner read from the last key says nothing about the next one.
    if (known) setOwner(known);
    else if (owner && providerOfKey(key.trim()) === owner) setOwner(null);
  }

  function pick(id: ProviderId) {
    stopKeyCheck();
    const known = providerOfKey(key.trim());
    if (known && known !== id) setKey('');
    setOwner(id); setError(''); setNote(''); setUnchecked(false);
    keyField.current?.focus();
  }

  function keep(id: ProviderId, value: string, models: CloudModel[]) {
    const stored = update((prev) => {
      const before = prev.providers[id]?.model;
      const model = before && models.some((m) => m.id === before) ? before : startingModel(id, models);
      return { active: id, providers: { ...prev.providers, [id]: { key: value, model, models } } };
    });
    clear();
    setMoved({ to: 'model' });
    setNote(stored ? '' : 'This browser blocked storage, so the key works only until you close this tab.');
  }

  async function saveKey(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    const value = key.trim();
    setNote('');
    if (!isUsableKey(value)) {
      fail('key', value ? 'That does not look like an API key. Copy it again without spaces.' : 'Paste an API key first.');
      keyField.current?.focus();
      return;
    }
    if (!from) { fail('key', 'Choose whose key this is, then save it.'); return; }
    await load('key', from.id, value, (models) => keep(from.id, value, models));
  }

  async function load(about: 'key' | 'models', id: ProviderId, value: string, done: (models: CloudModel[]) => void) {
    const controller = new AbortController();
    request.current?.abort();
    request.current = controller;
    setBusy(about);
    setError('');
    try {
      const models = await listModels(id, value, controller.signal);
      if (!controller.signal.aborted) { setBusy(null); done(models); }
    } catch (err) {
      if (controller.signal.aborted) return;
      setBusy(null);
      fail(about, err instanceof Error ? err.message : 'The key could not be checked.',
        about === 'key' && err instanceof CloudRequestError && err.outcome === 'unknown');
    }
  }

  function setModel(model: string) {
    update((prev) => {
      const id = prev.active;
      const current = id && prev.providers[id];
      return id && current ? { ...prev, providers: { ...prev.providers, [id]: { ...current, model } } } : prev;
    });
    setTyping(false);
    setError('');
  }

  function saveModel(event: FormEvent) {
    event.preventDefault();
    const id = customModel.trim();
    if (!isUsableModelId(id)) { fail('models', 'Enter a model ID as the provider writes it, without spaces.'); return; }
    setModel(id);
    setMoved({ to: 'model' });
  }

  function removeKey() {
    clear();
    update((prev) => {
      const providers = { ...prev.providers };
      if (prev.active) delete providers[prev.active];
      return { active: null, providers };
    });
    setMoved({ to: 'key' });
  }

  const entering = Boolean(from || key);
  const problem = error && <p role="alert">{error}{unchecked && from && <> <button type="button" className="ws-mini-btn"
    onClick={() => keep(from.id, key.trim(), [])}>Save without checking</button></>}</p>;
  return <section className="settings-group readers"><h3>Cloud model</h3>
    <div role="radiogroup" aria-label="Who reads your reviews">
      <label className="reader">
        <input type="radio" name="reader" checked={!active && included} disabled={!included} onChange={() => choose(null)} />
        <i className="reader-mark" aria-hidden="true" />
        <b>{INCLUDED_READER.modelLabel}</b>
        <small>{included ? `${freeLeft} of ${FREE_RUN_LIMIT} free left` : 'Not set up here'}</small>
      </label>
      {saved.map((p) => <div key={p.id}>
        <label className="reader">
          <input type="radio" name="reader" checked={active === p} onChange={() => choose(p.id)} />
          <i className="reader-mark" aria-hidden="true" />
          <b>{p.name}</b>
          <small>key ending in {settings.providers[p.id]!.key.slice(-4)}</small>
        </label>
        {active === p && setup && <div className="reader-open">
          <label className="setting-field"><span className="sr">Model</span>
            <select ref={modelField} value={typing ? OTHER : setup.model} onChange={(e) => {
              if (e.target.value === OTHER) { setTyping(true); setCustomModel(''); } else setModel(e.target.value);
            }}>
              {!setup.models.some((m) => m.id === setup.model) && <option value={setup.model}>{setup.model}</option>}
              {setup.models.map((m) => <option key={m.id} value={m.id}>{m.label ?? m.id}</option>)}
              <option value={OTHER}>Another model…</option>
            </select></label>
          {typing && <form className="setting-line" onSubmit={saveModel}>
            <input aria-label="Model ID" placeholder="Model ID" autoFocus autoComplete="off" autoCapitalize="none" spellCheck={false} value={customModel}
              onChange={(e) => { setCustomModel(e.target.value); setError(''); }} />
            <button className="btn btn-s">Use model</button>
          </form>}
          <p>{p.name} bills you for each review.</p>
          {errorFor === 'models' && problem}
          <div className="row">
            {onDone && <button type="button" className="btn btn-s btn-primary" onClick={onDone}>Back to your post</button>}
            <button type="button" className="ws-mini-btn" disabled={Boolean(busy)} onClick={() => void load('models', p.id, setup.key, (models) => {
              // The model may have changed while the list was loading.
              update((prev) => {
                const now = prev.providers[p.id];
                return now ? { ...prev, providers: { ...prev.providers, [p.id]: { ...now, models } } } : prev;
              });
              setNote(`${models.length} models available.`);
            })}>{busy === 'models' ? 'Loading models…' : 'Refresh models'}</button>
            <button type="button" className="ws-mini-btn" onClick={removeKey}>Remove key</button>
          </div>
        </div>}
      </div>)}
    </div>
    {note && <p role="status">{note}</p>}
    <form className="reader-key" onSubmit={(e) => void saveKey(e)}>
      <label htmlFor="cloud-key">{from ? `${from.name} API key` : saved.length ? 'Add another API key' : 'Use your own API key'}</label>
      <div className="setting-line">
        <input ref={keyField} id="cloud-key" type="password" autoComplete="off" autoCapitalize="none" spellCheck={false} value={key}
          placeholder="Paste your key" aria-describedby="cloud-key-help" onChange={(e) => enterKey(e.target.value)} />
        <button className={'btn btn-s' + (entering ? ' btn-primary' : '')} disabled={Boolean(busy)}>{busy === 'key' ? 'Checking…' : 'Save key'}</button>
      </div>
      <div className="reader-from" role="group" aria-label="Whose key it is">
        {PROVIDERS.filter((p) => !settings.providers[p.id] || p === from).map((p) =>
          <button key={p.id} type="button" aria-pressed={p === from} onClick={() => pick(p.id)}>{p.name}{p.makes && <small> {p.makes}</small>}</button>)}
      </div>
      {errorFor === 'key' && problem}
      <p id="cloud-key-help">{from
        ? <><a href={from.keysUrl} target="_blank" rel="noopener noreferrer">Get a key from {from.name}</a>. It stays in this browser, goes only to {from.name}, and {from.name} bills you for each review.
          {(active ? active !== from : included && freeLeft > 0) && ` Until you save it, reviews still go to ${reader.name}.`}</>
        : key.trim().length > 7 ? 'This key does not say whose it is. Choose its provider above.'
          : 'Your key stays in this browser and goes only to the provider it belongs to.'}</p>
    </form>
  </section>;
}
