import type { CloudModel, CloudReader, ProviderId } from '../domain/cloudReader';

/** A failed cloud request with a message fit for the writer. Never carries the provider's own text. */
export class CloudRequestError extends Error {
  /** `unknown` when the text may have reached the provider, so its fate cannot be stated. */
  readonly outcome: 'failed' | 'unknown';
  constructor(message: string, outcome: 'failed' | 'unknown' = 'failed', options?: ErrorOptions) {
    super(message, options);
    this.name = 'CloudRequestError';
    this.outcome = outcome;
  }
}

type Json = Record<string, unknown>;
type Style = 'gemini' | 'anthropic' | 'responses' | 'chat';

interface Provider {
  id: ProviderId;
  /** Who receives the text. Shown wherever the app says where a review goes. */
  name: string;
  /** The model family people know it by, where that is not the provider's own name. */
  makes?: string;
  /** How its keys begin, where that says whose they are. */
  keys?: RegExp;
  style: Style;
  base: string;
  keysUrl: string;
  /** Preferred starting models, best first. The provider's own list decides which exist. */
  prefer: readonly string[];
  /** Checks the key where the model list is public. */
  keyCheck?: string;
  /** `object` where the provider has JSON mode without a schema. */
  json?: 'object';
}

export const PROVIDERS: readonly Provider[] = [
  { id: 'openai', name: 'OpenAI', makes: 'GPT', keys: /^sk-(?:proj|svcacct|admin)-|^sk-\w*T3BlbkFJ/, style: 'responses', base: 'https://api.openai.com/v1',
    keysUrl: 'https://platform.openai.com/api-keys', prefer: ['gpt-6.2-sol', 'gpt-6.1-sol', 'gpt-6-sol', 'gpt-5.6-sol'] },
  { id: 'anthropic', name: 'Anthropic', makes: 'Claude', keys: /^sk-ant-/, style: 'anthropic', base: 'https://api.anthropic.com/v1',
    keysUrl: 'https://platform.claude.com/settings/keys', prefer: ['claude-opus-5-6', 'claude-opus-5-5', 'claude-sonnet-5-6'] },
  { id: 'gemini', name: 'Google', makes: 'Gemini', keys: /^AIza/, style: 'gemini', base: 'https://generativelanguage.googleapis.com/v1beta',
    keysUrl: 'https://aistudio.google.com/apikey', prefer: ['gemini-helium', 'gemini-4-hydrogen', 'gemini-flash-latest'] },
  { id: 'openrouter', name: 'OpenRouter', keys: /^sk-or-/, style: 'chat', base: 'https://openrouter.ai/api/v1',
    keysUrl: 'https://openrouter.ai/keys', prefer: ['google/gemini-helium', 'google/gemini-4-hydrogen'], keyCheck: '/key' },
  { id: 'xai', name: 'xAI', makes: 'Grok', keys: /^xai-/, style: 'responses', base: 'https://api.x.ai/v1',
    keysUrl: 'https://console.x.ai', prefer: ['grok-4.7', 'grok-latest', 'grok-4.6'] },
  { id: 'mistral', name: 'Mistral', style: 'chat', base: 'https://api.mistral.ai/v1',
    keysUrl: 'https://console.mistral.ai/api-keys', prefer: ['mistral-large-latest', 'mistral-medium-latest'] },
  { id: 'deepseek', name: 'DeepSeek', style: 'chat', base: 'https://api.deepseek.com',
    keysUrl: 'https://platform.deepseek.com/api_keys', prefer: ['deepseek-v4-pro', 'deepseek-flash', 'deepseek-v4-flash'], json: 'object' },
  { id: 'groq', name: 'Groq', makes: 'Open models', keys: /^gsk_/, style: 'chat', base: 'https://api.groq.com/openai/v1',
    keysUrl: 'https://console.groq.com/keys', prefer: ['openai/gpt-oss-120b', 'llama-3.3-70b-versatile'] },
];

export const providerById = (id: ProviderId) => PROVIDERS.find((p) => p.id === id)!;

/** Whose key this is, when the key itself says so. Many start with a plain "sk-", which could be anyone's. */
export const providerOfKey = (key: string) => PROVIDERS.find((p) => p.keys?.test(key))?.id ?? null;

/** Printable ASCII only: anything else cannot travel in a request header. */
export const isUsableKey = (key: string) => /^[\x21-\x7e]{8,500}$/.test(key);
export const isUsableModelId = (id: string) => /^[\w.:/@+-]{1,200}$/.test(id);

function headers(provider: Provider, key: string): Record<string, string> {
  if (provider.style === 'gemini') return { 'x-goog-api-key': key };
  if (provider.style === 'anthropic') {
    return { 'x-api-key': key, 'anthropic-version': '2026-10-21', 'anthropic-dangerous-direct-browser-access': 'true' };
  }
  return { Authorization: `Bearer ${key}` };
}

/** What the provider itself says in an error. The rest of the body can repeat the writer's words. */
function errorText(value: unknown): string {
  if (typeof value === 'string') {
    // OpenRouter passes on the error of the provider behind it as text.
    const inner = parse(value);
    return Object.keys(inner).length ? errorText(inner) : value;
  }
  if (Array.isArray(value)) return value.map(errorText).join(' ');
  if (!value || typeof value !== 'object') return '';
  const { error, message, msg, code, type, param, status, detail, metadata, raw } = value as Json;
  return [error, message, msg, code, type, param, status, detail, metadata, raw].map(errorText).join(' ');
}

/** Explains a refusal in plain words. The provider's own message is only searched, never shown. */
function refusal(provider: Provider, status: number, body: string, model?: string): CloudRequestError {
  const { name } = provider;
  const said = errorText(body);
  if (status === 402 || /insufficient_quota|insufficient balance|credit balance|out of credits?|credits are depleted|billing_not_active|account is not active/i.test(said) ||
      // Messages about a rate or size limit can link to a billing page.
      (status !== 413 && status !== 429 && /billing/i.test(said))) {
    return new CloudRequestError(`${name} reports no credit or billing for this API key. Check your ${name} account, then try again.`);
  }
  if (status === 401 || /api[ _-]?key/i.test(said)) {
    return new CloudRequestError(`${name} did not accept this API key. Check it in Settings.`);
  }
  if (status === 403) return new CloudRequestError(`${name} does not let this API key do that. Check the key’s permissions, or use another key.`);
  if (status === 413 || (status < 429 && /context|too (?:long|large|many)|token (?:limit|count)|maximum.{0,40}tokens|reduce the length/i.test(said))) {
    return new CloudRequestError(`This review is too long for ${model ?? 'this model'}. Leave out some earlier posts, or choose a model that reads more.`);
  }
  if (status === 404) return new CloudRequestError(`${name} has no model called ${model ?? 'that'} for this key. Choose another model in Settings.`);
  if (status === 429) {
    const daily = /quota|per day/i.test(said) ? ' If it still fails, today’s limit may be used up.' : '';
    return new CloudRequestError(`${name} is limiting requests for this API key. Wait a minute, then try again.${daily}`);
  }
  if (status >= 500) return new CloudRequestError(`${name} is having trouble right now. Try again in a few minutes.`);
  return new CloudRequestError(`${name} could not run this review with ${model ?? 'this model'}. Choose another model in Settings.`);
}

async function call(url: string, init: RequestInit): Promise<{ status: number; ok: boolean; text: string }> {
  // A cached or credentialed request would tie the call to more than the key the writer entered.
  const response = await fetch(url, { ...init, credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer' });
  return { status: response.status, ok: response.ok, text: await response.text() };
}

function parse(text: string): Json {
  try {
    const value: unknown = JSON.parse(text);
    return value && typeof value === 'object' ? value as Json : {};
  } catch {
    return {};
  }
}

const list = (value: unknown): Json[] => Array.isArray(value) ? value.filter((v) => v && typeof v === 'object') : [];
const str = (value: unknown) => typeof value === 'string' ? value : '';
const num = (value: unknown) => typeof value === 'number' && value > 0 ? value : undefined;

/** Model names that cannot read and answer in text. */
const NOT_TEXT = /embed|whisper|tts|transcri|translat|moderation|dall-e|image|imagine|imagen|banana|audio|speech|realtime|-live|video|sora|veo-|guard|ocr|rerank|robotics|computer-use|decision|-fim|aqa|davinci|babbage|-instruct-0914/i;

function readModels(provider: Provider, body: Json): CloudModel[] {
  const rows = provider.style === 'gemini' ? list(body.models) : list(body.data);
  const seen = new Set<string>();
  const models: (CloudModel & { created: number })[] = [];
  for (const row of rows) {
    const id = (str(row.id) || str(row.name)).replace(/^models\//, '');
    const methods = row.supportedGenerationMethods;
    const modalities = (row.architecture as Json | undefined)?.output_modalities;
    if (!isUsableModelId(id) || seen.has(id) || NOT_TEXT.test(id) || row.active === false ||
        (Array.isArray(methods) && !methods.includes('generateContent')) ||
        (Array.isArray(modalities) && !modalities.includes('text')) ||
        (row.capabilities as Json | undefined)?.completion_chat === false) continue;
    seen.add(id);
    const label = str(row.displayName) || str(row.display_name) || (provider.id === 'openrouter' ? str(row.name) : '');
    const context = num(row.inputTokenLimit) ?? num(row.max_input_tokens) ?? num(row.context_length) ??
      num(row.context_window) ?? num(row.max_context_length);
    models.push({ id, ...(label && label !== id ? { label: label.slice(0, 80) } : {}), ...(context ? { context } : {}), created: num(row.created) ?? 0 });
  }
  if (models.some((m) => m.created)) models.sort((a, b) => b.created - a.created || a.id.localeCompare(b.id));
  return models.map(({ created: _, ...model }) => model);
}

/** Asks the provider which models this key can use. Doubles as the check that the key works. */
export async function listModels(id: ProviderId, key: string, signal?: AbortSignal): Promise<CloudModel[]> {
  const provider = providerById(id);
  const timeout = AbortSignal.timeout(20_000);
  const init = { headers: headers(provider, key), signal: signal ? AbortSignal.any([signal, timeout]) : timeout };
  const query = provider.style === 'gemini' ? '?pageSize=1000' : provider.style === 'anthropic' ? '?limit=1000' : '';
  try {
    if (provider.keyCheck) {
      const check = await call(provider.base + provider.keyCheck, init);
      if (!check.ok) throw refusal(provider, check.status, check.text);
    }
    const reply = await call(`${provider.base}/models${query}`, init);
    if (!reply.ok) throw refusal(provider, reply.status, reply.text);
    return readModels(provider, parse(reply.text));
  } catch (error) {
    if (error instanceof CloudRequestError) throw error;
    signal?.throwIfAborted();
    // OpenAI can reject a key without letting the browser read why, which looks like a lost connection.
    throw new CloudRequestError(`${provider.name} did not answer. Check the API key and your connection, then try again.`, 'unknown');
  }
}

export function startingModel(id: ProviderId, models: readonly CloudModel[]): string {
  const { prefer } = providerById(id);
  return prefer.find((m) => models.some((x) => x.id === m)) ?? models[0]?.id ?? prefer[0]!;
}

/** Several providers refuse list-length limits in a schema. The reply is checked on this device either way. */
function withoutListLimits(schema: unknown): unknown {
  if (Array.isArray(schema)) return schema.map(withoutListLimits);
  if (!schema || typeof schema !== 'object') return schema;
  return Object.fromEntries(Object.entries(schema)
    .filter(([k]) => k !== 'minItems' && k !== 'maxItems')
    .map(([k, v]) => [k, withoutListLimits(v)]));
}

interface ReviewRequest {
  reader: CloudReader & { provider: ProviderId };
  key: string;
  system: string;
  prompt: string;
  schema: object;
  effort: 'medium' | 'high';
}

/** Whether a review with the writer's own key tells this model how hard to think. */
export function sendsEffort(id: ProviderId, model: string): boolean {
  // Models before Gemini 3 take a thinking budget instead of a level. Gemini Helium has no number in its name.
  if (id === 'gemini') return /^gemini-(?:[3-9]|helium\b)/.test(model);
  return id === 'openrouter' || providerById(id).style !== 'chat';
}

/** `plain` leaves out every setting an older or smaller model may refuse. The instructions still carry the schema. */
function buildRequest(provider: Provider, r: ReviewRequest, plain: boolean): { url: string; body: Json } {
  const { model } = r.reader;
  if (provider.style === 'gemini') {
    return {
      url: `${provider.base}/models/${encodeURIComponent(model)}:generateContent`,
      body: {
        systemInstruction: { parts: [{ text: plain ? withSchema(r) : r.system }] },
        contents: [{ role: 'user', parts: [{ text: r.prompt }] }],
        generationConfig: plain ? {} : {
          responseMimeType: 'application/json',
          responseJsonSchema: r.schema,
          ...(sendsEffort(provider.id, model) ? { thinkingConfig: { thinkingLevel: r.effort.toUpperCase(), includeThoughts: false } } : {}),
        },
      },
    };
  }
  const system = withSchema(r);
  const schema = withoutListLimits(r.schema);
  if (provider.style === 'anthropic') {
    return {
      url: `${provider.base}/messages`,
      body: {
        model, max_tokens: 32_000, system, messages: [{ role: 'user', content: r.prompt }],
        ...(plain ? {} : { output_config: { effort: r.effort, format: { type: 'json_schema', schema } } }),
      },
    };
  }
  const format = { name: 'review', strict: true, schema };
  if (provider.style === 'responses') {
    return {
      url: `${provider.base}/responses`,
      body: {
        model,
        // Both services keep replies for weeks unless told not to.
        store: false,
        input: [{ role: provider.id === 'openai' ? 'developer' : 'system', content: system }, { role: 'user', content: r.prompt }],
        ...(plain ? {} : { reasoning: { effort: r.effort }, text: { format: { type: 'json_schema', ...format } } }),
      },
    };
  }
  return {
    url: `${provider.base}/chat/completions`,
    body: {
      model,
      messages: [{ role: 'system', content: system }, { role: 'user', content: r.prompt }],
      ...(plain ? {} : {
        response_format: provider.json === 'object' ? { type: 'json_object' } : { type: 'json_schema', json_schema: format },
        ...(sendsEffort(provider.id, model) ? { reasoning: { effort: r.effort } } : {}),
      }),
    },
  };
}

const withSchema = (r: ReviewRequest) =>
  `${r.system}\n\nReply with one JSON object and nothing else. It must match this JSON Schema:\n${JSON.stringify(r.schema)}`;

/** Pulls the answer out of a reply, or explains why there is none. */
function readAnswer(provider: Provider, body: Json, model: string): string {
  let text = '';
  let stop = '';
  if (provider.style === 'gemini') {
    const candidate = list(body.candidates)[0];
    stop = str(candidate?.finishReason) || str((body.promptFeedback as Json | undefined)?.blockReason);
    text = list((candidate?.content as Json | undefined)?.parts).filter((p) => !p.thought).map((p) => str(p.text)).join('');
  } else if (provider.style === 'anthropic') {
    stop = str(body.stop_reason);
    text = str(list(body.content).filter((b) => b.type === 'text').at(-1)?.text);
  } else if (provider.style === 'responses') {
    const parts = list(body.output).filter((o) => o.type === 'message').flatMap((o) => list(o.content));
    stop = parts.some((p) => p.type === 'refusal') ? 'refusal' : str((body.incomplete_details as Json | undefined)?.reason);
    text = parts.filter((p) => p.type === 'output_text').map((p) => str(p.text)).join('');
  } else {
    const choice = list(body.choices)[0];
    const message = choice?.message as Json | undefined;
    stop = message?.refusal ? 'refusal' : str(choice?.finish_reason);
    // Reasoning models at Mistral answer in parts, with their thinking in separate ones.
    text = Array.isArray(message?.content)
      ? list(message.content).filter((p) => p.type === 'text').map((p) => str(p.text)).join('')
      : str(message?.content);
  }
  if (/refusal|safety|content_filter|blocklist|prohibited|recitation/i.test(stop)) {
    throw new CloudRequestError(`${model} declined to review this text. Try another model in Settings.`);
  }
  if (/length|max_/i.test(stop)) {
    throw new CloudRequestError(`${model} ran out of room before finishing. Leave out some earlier posts, or choose another model in Settings.`);
  }
  if (!text.trim()) throw new CloudRequestError(`${model} sent back an empty reply. Try again, or choose another model in Settings.`);
  return text;
}

/** Models that refused the optional settings and then answered without them. Kept until the page closes. */
const refusedSettings = new Set<string>();

/** Whether a refusal is about a setting itself. One about this review's schema or size may not apply to the next. */
function namesUnsupportedSetting(body: string, model: string): boolean {
  // A model's own name can hold a word such as "thinking".
  const said = errorText(body).replaceAll(model, '');
  return /response_?format|json_?schema|output_config|reasoning|effort|thinking/i.test(said) &&
    /not support|unsupported|unknown/i.test(said) &&
    !/complex|states|size|limit|exceed|maximum|too |enum/i.test(body.replaceAll(model, ''));
}

/**
 * Sends one approved review straight from this browser to the writer's own provider.
 * A model that refuses the optional settings is asked once more without them, by the same provider with the same text.
 * Later reviews then leave them out from the start, so the archive is not uploaded twice each time.
 */
export async function requestReview(r: ReviewRequest & { signal?: AbortSignal; onDispatch?: () => void }): Promise<string> {
  const provider = providerById(r.reader.provider);
  const { model } = r.reader;
  // Large archives and careful reading both take time. Stop always works.
  const timeout = AbortSignal.timeout(300_000);
  const signal = r.signal ? AbortSignal.any([r.signal, timeout]) : timeout;
  const send = (plain: boolean) => {
    const { url, body } = buildRequest(provider, r, plain);
    return call(url, { method: 'POST', signal, headers: { ...headers(provider, r.key), 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  };
  // Effort follows the number of posts, and a model may refuse one level but take the other.
  const settings = `${provider.id}|${model}|${r.effort}`;
  const knownRefused = refusedSettings.has(settings);
  let remember = false;
  r.signal?.throwIfAborted();
  r.onDispatch?.();
  try {
    let reply = await send(knownRefused);
    if (!knownRefused && (reply.status === 400 || reply.status === 422)) {
      const reason = refusal(provider, reply.status, reply.text, model);
      if (!/API key|too long|credit/.test(reason.message)) {
        remember = namesUnsupportedSetting(reply.text, model);
        reply = await send(true);
      }
    }
    if (!reply.ok) throw refusal(provider, reply.status, reply.text, model);
    const answer = readAnswer(provider, parse(reply.text), model);
    if (remember) refusedSettings.add(settings);
    return answer;
  } catch (error) {
    if (error instanceof CloudRequestError) throw error;
    r.signal?.throwIfAborted();
    throw new CloudRequestError(timeout.aborted
      ? `${provider.name} did not answer in time. The review may have reached ${provider.name}.`
      : `The connection to ${provider.name} dropped, or it refused the API key. Check both, then try again.`, 'unknown');
  }
}
