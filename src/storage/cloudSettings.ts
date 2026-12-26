import { useCallback, useMemo, useSyncExternalStore } from 'react';
import { isUsableKey, isUsableModelId, PROVIDERS, providerById } from '../ai/cloudProviders';
import { FREE_RUN_LIMIT, INCLUDED_READER, maxCharsFor, type CloudModel, type CloudReader, type ProviderId } from '../domain/cloudReader';

/** One provider the writer set up. Lives in this browser only: never in Drive, saved runs, exports or the sign-in copy. */
export interface ProviderSetup {
  key: string;
  model: string;
  models: CloudModel[];
}

export interface CloudSettings {
  /** null uses the model included with Oversaid. */
  active: ProviderId | null;
  providers: Partial<Record<ProviderId, ProviderSetup>>;
}

const SETTINGS = 'oversaid.cloud.v1';
const FREE_RUNS = 'oversaid.free-reviews.v1';
const EVENT = 'oversaid-cloud';
/** Holds a value the browser would not store, so it still works until the tab closes. */
const unsaved = new Map<string, string>();

function read(key: string): string {
  const held = unsaved.get(key);
  if (held !== undefined) return held;
  try { return localStorage.getItem(key) ?? ''; } catch { return ''; }
}

/** Returns false when the value lasts only as long as this tab. */
function write(key: string, value: string): boolean {
  let stored = true;
  try {
    localStorage.setItem(key, value);
    unsaved.delete(key);
  } catch {
    unsaved.set(key, value);
    stored = false;
  }
  window.dispatchEvent(new Event(EVENT));
  return stored;
}

function subscribe(changed: () => void) {
  window.addEventListener(EVENT, changed);
  window.addEventListener('storage', changed);
  return () => {
    window.removeEventListener(EVENT, changed);
    window.removeEventListener('storage', changed);
  };
}

function parseSettings(raw: string): CloudSettings {
  const settings: CloudSettings = { active: null, providers: {} };
  try {
    const saved = JSON.parse(raw || '{}') as Partial<CloudSettings>;
    for (const { id } of PROVIDERS) {
      const p = saved.providers?.[id];
      if (!p || !isUsableKey(p.key) || !isUsableModelId(p.model)) continue;
      const models = Array.isArray(p.models) ? p.models.filter((m) => m && isUsableModelId(m.id)) : [];
      settings.providers[id] = { key: p.key, model: p.model, models };
    }
    if (saved.active && settings.providers[saved.active]) settings.active = saved.active;
  } catch {
    // An unreadable entry falls back to the included model.
  }
  return settings;
}

export function readerFor(settings: CloudSettings): CloudReader {
  const setup = settings.active && settings.providers[settings.active];
  if (!settings.active || !setup) return INCLUDED_READER;
  const model = setup.models.find((m) => m.id === setup.model);
  return {
    provider: settings.active, name: providerById(settings.active).name, model: setup.model,
    modelLabel: model?.label ?? setup.model, maxChars: maxCharsFor(model?.context),
  };
}

export const savedKey = (id: ProviderId) => parseSettings(read(SETTINGS)).providers[id]?.key ?? '';

export function freeRunsLeft(raw = read(FREE_RUNS)): number {
  const used = Number(raw) || 0;
  return Math.max(0, FREE_RUN_LIMIT - Math.max(0, used));
}

/** Counts one review with the included model, or gives it back when nothing came of it. */
export function countFreeRun(change: 1 | -1) {
  write(FREE_RUNS, String(Math.max(0, (Number(read(FREE_RUNS)) || 0) + change)));
}

export function useCloudSettings() {
  const raw = useSyncExternalStore(subscribe, () => read(SETTINGS));
  const runs = useSyncExternalStore(subscribe, () => read(FREE_RUNS));
  const settings = useMemo(() => parseSettings(raw), [raw]);
  const reader = useMemo(() => readerFor(settings), [settings]);
  const update = useCallback((change: (prev: CloudSettings) => CloudSettings) =>
    write(SETTINGS, JSON.stringify(change(parseSettings(read(SETTINGS))))), []);
  return { settings, reader, freeLeft: freeRunsLeft(runs), update };
}
