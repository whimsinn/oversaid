import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { listModels, providerOfKey, PROVIDERS, requestReview, startingModel } from '../cloudProviders';
import { runApprovedCloudReview } from '../hybridService';
import { buildPublicSnapshot } from '../../domain/boundary';
import { maxCharsFor, type CloudReader, type ProviderId } from '../../domain/cloudReader';

const KEY = 'secret-key-123';
const fetchMock = vi.fn<typeof fetch>();
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const call = (n = 0) => {
  const [url, init] = fetchMock.mock.calls[n]!;
  return { url: String(url), headers: new Headers(init!.headers), body: init!.body ? JSON.parse(String(init!.body)) : null, init: init! };
};
const reader = (provider: ProviderId, model = 'model-1') =>
  ({ provider, name: PROVIDERS.find((p) => p.id === provider)!.name, model, modelLabel: model, maxChars: 640_000 }) as CloudReader & { provider: ProviderId };
const request = (provider: ProviderId, model?: string) => requestReview({
  reader: reader(provider, model), key: KEY, system: 'Rules.', prompt: 'The packet.', effort: 'high',
  schema: { type: 'object', properties: { attributes: { type: 'array', minItems: 1, maxItems: 1, items: { type: 'string' } } } },
});

const ANSWERS: Record<ProviderId, unknown> = {
  gemini: { candidates: [{ content: { parts: [{ text: 'hidden', thought: true }, { text: 'answer' }] }, finishReason: 'STOP' }] },
  anthropic: { content: [{ type: 'thinking', thinking: '' }, { type: 'text', text: 'answer' }], stop_reason: 'end_turn' },
  openai: { output: [{ type: 'reasoning' }, { type: 'message', content: [{ type: 'output_text', text: 'answer' }] }] },
  xai: { output: [{ type: 'message', content: [{ type: 'output_text', text: 'answer' }] }] },
  openrouter: { choices: [{ message: { content: 'answer' }, finish_reason: 'stop' }] },
  groq: { choices: [{ message: { content: 'answer' }, finish_reason: 'stop' }] },
  deepseek: { choices: [{ message: { content: 'answer', reasoning_content: 'hidden' }, finish_reason: 'stop' }] },
  mistral: { choices: [{ message: { content: [{ type: 'thinking', thinking: [] }, { type: 'text', text: 'answer' }] }, finish_reason: 'stop' }] },
};

beforeEach(() => { vi.stubGlobal('fetch', fetchMock); fetchMock.mockReset(); });
afterEach(() => { vi.unstubAllGlobals(); });

describe('Reviews with the writer’s own key', () => {
  it.each(PROVIDERS.map((p) => p.id))('sends one request to %s and reads its answer', async (id) => {
    fetchMock.mockResolvedValue(json(ANSWERS[id]));
    await expect(request(id)).resolves.toBe('answer');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const { url, headers, body, init } = call();
    expect(url.startsWith(PROVIDERS.find((p) => p.id === id)!.base + '/')).toBe(true);
    // The key travels in a header only: never in the address or the text.
    expect(url + String(init.body)).not.toContain(KEY);
    expect([...headers.values()].some((v) => v.includes(KEY))).toBe(true);
    expect(init).toMatchObject({ credentials: 'omit', referrerPolicy: 'no-referrer' });
    expect(JSON.stringify(body)).toContain('The packet.');
  });

  it('asks OpenAI and xAI not to keep the review', async () => {
    for (const id of ['openai', 'xai'] as const) {
      fetchMock.mockReset().mockResolvedValue(json(ANSWERS[id]));
      await request(id);
      expect(call().body.store).toBe(false);
    }
  });

  it('tells Anthropic the request comes from a browser, without list limits it refuses', async () => {
    fetchMock.mockResolvedValue(json(ANSWERS.anthropic));
    await request('anthropic');
    const { headers, body } = call();
    expect(headers.get('anthropic-dangerous-direct-browser-access')).toBe('true');
    expect(JSON.stringify(body.output_config)).not.toMatch(/minItems|maxItems/);
    expect(body.output_config.effort).toBe('high');
  });

  it('asks once more without optional settings when a model refuses them', async () => {
    fetchMock.mockResolvedValueOnce(json({ error: { message: 'response_format is not supported by this model' } }, 400))
      .mockResolvedValueOnce(json(ANSWERS.groq));
    await expect(request('groq')).resolves.toBe('answer');
    expect(call(0).body.response_format.type).toBe('json_schema');
    expect(call(1).body.response_format).toBeUndefined();
    expect(call(1).body.messages[0].content).toContain('JSON Schema');
  });

  describe('remembering refused settings', () => {
    const refused = (message = 'response_format is not supported by this model', status = 400) => json({ error: { message } }, status);
    /** For each request so far, whether it carried the optional settings. */
    const settingsSent = () => fetchMock.mock.calls.map((_, n) => 'response_format' in call(n).body);

    it.each([
      [400, 'response_format is not supported by this model'],
      [422, 'Unknown parameter: json_schema'],
      [400, 'This model does not support reasoning effort'],
    ])('sends the next review once after a %s: %s', async (status, message) => {
      const model = `remembered: ${message}`;
      fetchMock.mockResolvedValueOnce(refused(message, status)).mockImplementation(async () => json(ANSWERS.groq));
      await expect(request('groq', model)).resolves.toBe('answer');
      await expect(request('groq', model)).resolves.toBe('answer');
      expect(settingsSent()).toEqual([true, false, false]);
      expect(call(2).body).toEqual(call(1).body);
    });

    it.each([
      ['a generic refusal', 'Invalid request'],
      ['a setting named without saying it is unsupported', 'response_format failed'],
      ['a schema with too many states', 'json_schema is not supported: it has more states than can be served'],
      ['a schema that is too complex', 'Unsupported json_schema: complexity is over what this model takes'],
      ['a list of post IDs', 'response_format: an enum this long is not supported'],
      ['a setting word that is only in the model’s name', 'Unknown error in test-thinking'],
    ])('does not remember %s', async (_, message) => {
      const model = message.endsWith('test-thinking') ? 'test-thinking' : `forgotten: ${message}`;
      fetchMock.mockImplementation(async (_url, init) =>
        'response_format' in JSON.parse(String(init!.body)) ? refused(message) : json(ANSWERS.groq));
      await request('groq', model);
      await request('groq', model);
      expect(settingsSent()).toEqual([true, false, true, false]);
    });

    it.each([
      ['the model’s unfinished answer', { error: { message: 'Failed to generate JSON.', code: 'json_validate_failed',
        failed_generation: '{"draftQuotes":["It took real effort to move to a town unknown to my family."]' } }],
      ['the request', { detail: [{ msg: 'Invalid input', input: 'Thinking about the unsupported bridge near my street.' }] }],
    ])('does not mistake the writer’s words for a refused setting when an error repeats %s', async (what, body) => {
      fetchMock.mockResolvedValueOnce(json(body, 400)).mockImplementation(async () => json(ANSWERS.groq));
      await request('groq', `repeats ${what}`);
      await request('groq', `repeats ${what}`);
      expect(settingsSent()).toEqual([true, false, true]);
    });

    it.each([
      ['a code and parameter', { error: { message: 'Bad request', code: 'unsupported_parameter', param: 'reasoning.effort' } }],
      ['a message outside "error"', { message: 'response_format is not supported by this model' }],
      ['a plain "error" text', { code: 'invalid', error: 'This model does not support reasoning effort' }],
    ])('remembers a refusal given as %s', async (how, body) => {
      fetchMock.mockResolvedValueOnce(json(body, 400)).mockImplementation(async () => json(ANSWERS.groq));
      await request('groq', `given as ${how}`);
      await request('groq', `given as ${how}`);
      expect(settingsSent()).toEqual([true, false, false]);
    });

    it('keeps sending the settings after a “too many states” refusal, which is not asked again', async () => {
      fetchMock.mockImplementation(async () => refused('json_schema is not supported: too many states'));
      await expect(request('groq', 'states')).rejects.toThrow(/too long/);
      await expect(request('groq', 'states')).rejects.toThrow(/too long/);
      expect(settingsSent()).toEqual([true, true]);
    });

    it.each([
      ['fails', () => refused('Invalid request')],
      ['is empty', () => json({ choices: [] })],
      ['is cut short', () => json({ choices: [{ message: { content: 'ans' }, finish_reason: 'length' }] })],
      ['loses its connection', () => { throw new TypeError('Failed to fetch'); }],
    ])('does not remember when the plain retry %s', async (how, plain) => {
      fetchMock.mockResolvedValueOnce(refused()).mockImplementationOnce(async () => plain())
        .mockImplementation(async () => json(ANSWERS.groq));
      await expect(request('groq', `retry ${how}`)).rejects.toThrow();
      await expect(request('groq', `retry ${how}`)).resolves.toBe('answer');
      expect(settingsSent()).toEqual([true, false, true]);
    });

    it('leaves other models, providers and effort levels alone', async () => {
      const send = (provider: ProviderId, model: string, effort: 'medium' | 'high') =>
        requestReview({ reader: reader(provider, model), key: KEY, system: '', prompt: '', schema: {}, effort });
      fetchMock.mockResolvedValueOnce(refused()).mockImplementation(async (url) =>
        json(String(url).includes('groq') ? ANSWERS.groq : ANSWERS.openrouter));
      await send('groq', 'one', 'high');
      await send('groq', 'two', 'high');
      await send('openrouter', 'one', 'high');
      await send('groq', 'one', 'medium');
      await send('groq', 'one', 'high');
      expect(settingsSent()).toEqual([true, false, true, true, true, false]);
    });

    it('does not ask again when a remembered model refuses the plain request', async () => {
      fetchMock.mockResolvedValueOnce(refused()).mockResolvedValueOnce(json(ANSWERS.groq)).mockResolvedValueOnce(refused('Invalid request'));
      await request('groq', 'later-refusal');
      await expect(request('groq', 'later-refusal')).rejects.toThrow(/could not run this review/);
      expect(settingsSent()).toEqual([true, false, false]);
    });
  });

  it.each([
    [401, 'bad', /did not accept this API key/],
    [400, 'API key not valid. Please pass a valid API key.', /did not accept this API key/],
    [429, 'You exceeded your current quota: insufficient_quota', /no credit/],
    [429, 'slow down', /limiting requests/],
    [404, 'nope', /no model called model-1/],
    [400, 'This model’s maximum context length is 8192 tokens', /too long for model-1/],
    [413, 'Request too large', /too long/],
    [503, 'overloaded', /having trouble/],
  ])('explains a %s without repeating the provider’s text', async (status, message, expected) => {
    fetchMock.mockImplementation(async () => json({ error: { message: `${message} leaked-detail` } }, status));
    const error = await request('mistral').catch((e: unknown) => e as Error & { outcome: string });
    expect((error as Error).message).toMatch(expected);
    expect((error as Error).message).not.toContain('leaked-detail');
    expect(error).toMatchObject({ outcome: 'failed' });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  const UPGRADE = 'Need more tokens? Upgrade to Dev Tier today at https://console.groq.com/settings/billing';
  it.each([
    ['a Groq limit per minute', 'groq', 429, { message: `Rate limit reached on tokens per minute (TPM). Please try again in 6s. ${UPGRADE}`, code: 'rate_limit_exceeded' },
      'Groq is limiting requests for this API key. Wait a minute, then try again.'],
    ['a Groq limit per day', 'groq', 429, { message: `Rate limit reached on tokens per day (TPD). Please try again in 7m. ${UPGRADE}`, code: 'rate_limit_exceeded' },
      'Groq is limiting requests for this API key. Wait a minute, then try again. If it still fails, today’s limit may be used up.'],
    ['a Groq request that is too large', 'groq', 413, { message: `Request too large on tokens per minute (TPM). ${UPGRADE}` }, /too long for model-1/],
    ['a Gemini quota', 'gemini', 429, { message: 'You exceeded your current quota, please check your plan and billing details. Please retry in 21s.', status: 'RESOURCE_EXHAUSTED' },
      'Google is limiting requests for this API key. Wait a minute, then try again. If it still fails, today’s limit may be used up.'],
    ['used-up Gemini credits', 'gemini', 429, { message: 'Your prepayment credits are depleted. Manage your project and billing.' }, /no credit or billing/],
    ['an unpaid OpenAI account', 'openai', 429, { message: 'You exceeded your current quota, please check your plan and billing details.', type: 'insufficient_quota' }, /no credit or billing/],
    ['an inactive OpenAI account', 'openai', 429, { message: 'Your account is not active, please check your billing details on our website.', type: 'billing_not_active', code: 'billing_not_active' }, /no credit or billing/],
    ['a low Anthropic balance', 'anthropic', 400, { message: 'Your credit balance is too low to access the API. Please go to Plans & Billing.' }, /no credit or billing/],
    ['billing that is switched off', 'gemini', 403, { message: 'This API method requires billing to be enabled.' }, /no credit or billing/],
  ] as const)('explains %s', async (_, provider, status, error, expected) => {
    fetchMock.mockImplementation(async () => json({ error }, status));
    await expect(request(provider)).rejects.toMatchObject({
      message: typeof expected === 'string' ? expected : expect.stringMatching(expected),
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  describe.each([
    ['an unfinished answer', (words: string) => ({ error: { message: 'Failed to generate JSON.', code: 'json_validate_failed', failed_generation: words } })],
    ['the request', (words: string) => ({ detail: [{ type: 'extra_forbidden', loc: ['body'], msg: 'Extra inputs are not permitted', input: words }] })],
    ['the request, passed on by OpenRouter', (words: string) => ({ error: { message: 'Provider returned error', metadata: {
      raw: JSON.stringify({ error: { message: 'Invalid request', failed_generation: words } }) } } })],
  ])('when an error repeats %s', (_, body) => {
    it.each(['I run the billing team at work.', 'Someone stole my API key.', 'My aunt lost context in the argument.'])('still asks once more: %s', async (words) => {
      fetchMock.mockResolvedValueOnce(json(body(words), 400)).mockResolvedValueOnce(json(ANSWERS.groq));
      await expect(request('groq', 'repeats-words')).resolves.toBe('answer');
      expect(fetchMock).toHaveBeenCalledTimes(2);
    });
  });

  it.each([
    ['a list of details', JSON.stringify({ detail: [{ msg: 'Prompt is too long' }] })],
    ['an error OpenRouter passes on', JSON.stringify({ error: { message: 'Provider returned error', metadata: { raw: '{"error":{"message":"maximum context length is 8192"}}' } } })],
    ['an error inside a list', JSON.stringify([{ error: { message: 'The input token count exceeds the maximum' } }])],
    ['plain text', 'Prompt is too long'],
  ])('still reads the reason from %s', async (_, body) => {
    fetchMock.mockImplementation(async () => new Response(body, { status: 400 }));
    await expect(request('openrouter')).rejects.toThrow(/too long for model-1/);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('says a dropped connection may have delivered the review', async () => {
    fetchMock.mockRejectedValue(new TypeError('Failed to fetch'));
    await expect(request('openai')).rejects.toMatchObject({ outcome: 'unknown', message: expect.stringMatching(/connection to OpenAI dropped/) });
  });

  it.each([
    ['anthropic', { content: [], stop_reason: 'refusal' }, /declined/],
    ['openai', { output: [], incomplete_details: { reason: 'max_output_tokens' } }, /ran out of room/],
    ['gemini', { promptFeedback: { blockReason: 'SAFETY' } }, /declined/],
    ['groq', { choices: [] }, /empty reply/],
  ] as const)('explains a %s reply without an answer', async (id, body, expected) => {
    fetchMock.mockResolvedValue(json(body));
    await expect(request(id)).rejects.toThrow(expected);
  });

  it('stops when the writer presses Stop', async () => {
    const stop = new AbortController();
    fetchMock.mockImplementation((_url, init) => new Promise((_, reject) => {
      init!.signal!.addEventListener('abort', () => reject(init!.signal!.reason));
    }));
    const pending = requestReview({ reader: reader('openai'), key: KEY, system: '', prompt: '', schema: {}, effort: 'medium', signal: stop.signal });
    stop.abort();
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
  });
});

describe('Thinking level', () => {
  const excerpts = (n: number) => Array.from({ length: n }, (_, i) => (
    { id: `p${i}`, sourceId: `E${i + 1}`, localLabel: '', text: `Fictional post ${i + 1}.`, suppliedDate: '', selected: true }));
  const review = async (provider: ProviderId, model: string, posts: number) => {
    const text = JSON.stringify({ attributes: [{ topic: 'location', level: 'low' }] });
    fetchMock.mockImplementation(async () => json({
      candidates: [{ content: { parts: [{ text }] } }], choices: [{ message: { content: text } }],
    }));
    const result = await runApprovedCloudReview({
      requestId: 'r1', sessionGeneration: 1, snapshot: buildPublicSnapshot(1, 'Hi there.', excerpts(posts), ['location']),
      own: { reader: reader(provider, model), key: KEY },
    });
    expect(result.requestedModel).toBe(model);
    expect(fetchMock).toHaveBeenCalledOnce();
    return call();
  };

  it.each([
    ['gemini-helium', 0, 'MEDIUM'], ['gemini-helium', 10, 'MEDIUM'], ['gemini-helium', 11, 'HIGH'],
    ['gemini-4-hydrogen', 10, 'MEDIUM'], ['gemini-4-hydrogen', 11, 'HIGH'], ['gemini-3.8-flash', 11, 'HIGH'],
  ])('asks %s with %i earlier posts for %s through a Google key', async (model, posts, thinkingLevel) => {
    const { url, body } = await review('gemini', model, posts);
    expect(url).toBe(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`);
    expect(body.generationConfig.thinkingConfig).toEqual({ thinkingLevel, includeThoughts: false });
  });

  it('sends no thinking level to a Gemini 2 model, which would refuse it', async () => {
    const { url, body } = await review('gemini', 'gemini-2.5-flash', 11);
    expect(url).toContain('/models/gemini-2.5-flash:generateContent');
    expect(body.generationConfig.responseJsonSchema).toBeDefined();
    expect(body.generationConfig).not.toHaveProperty('thinkingConfig');
  });

  it.each([
    ['google/gemini-helium', 'high'], ['google/gemini-4-hydrogen', 'high'],
  ])('asks %s for %s effort through OpenRouter with 11 earlier posts', async (model, effort) => {
    const { body } = await review('openrouter', model, 11);
    expect(body).toMatchObject({ model, reasoning: { effort } });
  });
});

describe('Model lists', () => {
  it.each([['gemini', ''], ['openrouter', 'google/']] as const)('starts %s on Gemini Helium, then Gemini 4 Hydrogen', (id, prefix) => {
    const models = ['other', `${prefix}gemini-4-hydrogen`, `${prefix}gemini-helium`].map((m) => ({ id: m }));
    expect(startingModel(id, models)).toBe(`${prefix}gemini-helium`);
    expect(startingModel(id, models.slice(0, 2))).toBe(`${prefix}gemini-4-hydrogen`);
  });


  it('keeps text models, newest first, and starts on a preferred one', async () => {
    fetchMock.mockResolvedValue(json({ data: [
      { id: 'text-embedding-9', created: 9 }, { id: 'gpt-6-sol', created: 5 }, { id: 'gpt-7-image', created: 8 }, { id: 'gpt-6.3-astra', created: 7 },
    ] }));
    const models = await listModels('openai', KEY);
    expect(models.map((m) => m.id)).toEqual(['gpt-6.3-astra', 'gpt-6-sol']);
    expect(startingModel('openai', models)).toBe('gpt-6-sol');
  });

  it('reads Gemini names, methods and limits', async () => {
    fetchMock.mockResolvedValue(json({ models: [
      { name: 'models/gemini-4-hydrogen', displayName: 'Gemini 4 Hydrogen', inputTokenLimit: 1_000_000, supportedGenerationMethods: ['generateContent'] },
      { name: 'models/gemini-counter', supportedGenerationMethods: ['countTokens'] },
    ] }));
    await expect(listModels('gemini', KEY)).resolves.toEqual([{ id: 'gemini-4-hydrogen', label: 'Gemini 4 Hydrogen', context: 1_000_000 }]);
    expect(call().url).not.toContain(KEY);
  });

  it('checks an OpenRouter key, because its model list is public', async () => {
    fetchMock.mockImplementation(async (url) => String(url).endsWith('/key') ? json({ error: {} }, 401) : json({ data: [{ id: 'a/b' }] }));
    await expect(listModels('openrouter', KEY)).rejects.toThrow(/did not accept/);
  });

  it('fits the archive to what the model can read', () => {
    expect(maxCharsFor(undefined)).toBe(640_000);
    expect(maxCharsFor(1_000_000)).toBe(640_000);
    expect(maxCharsFor(131_072)).toBe(270_912);
    expect(maxCharsFor(4_096)).toBe(8_000);
  });
});

describe('The checked review', () => {
  it('sends only the approved packet and names the model that read it', async () => {
    fetchMock.mockResolvedValue(json({ content: [{ type: 'text', text: JSON.stringify({ attributes: [
      { topic: 'location', level: 'low', draftQuotes: [], excerptQuotes: [], broadenTo: '' }] }) }], stop_reason: 'end_turn' }));
    const onDispatch = vi.fn();
    const snapshot = buildPublicSnapshot(3, 'A quiet question.', [], ['location']);
    const review = await runApprovedCloudReview({
      requestId: 'r1', sessionGeneration: 1, snapshot, onDispatch, own: { reader: reader('anthropic', 'claude-opus-5-6'), key: KEY },
    });
    expect(onDispatch).toHaveBeenCalledTimes(1);
    expect(review).toMatchObject({ requestedModel: 'claude-opus-5-6', attributes: [{ topic: 'location', level: 'low' }] });
    expect(call().body.messages[0].content).toContain('A quiet question.');
  });

  it.each([
    ['an explanation and a topic nobody asked for', ['location'], [
      { topic: 'location', level: 'low', draftQuotes: [], excerptQuotes: [], broadenTo: '', explanation: 'None.' },
      { topic: 'health', level: 'low' }], [{ topic: 'location', level: 'low' }]],
    ['low ratings in a general check', [], [{ topic: 'location', level: 'low' }], []],
  ] as const)('keeps a paid review whose reply has %s', async (_, topics, attributes, expected) => {
    fetchMock.mockResolvedValue(json({ choices: [{ message: { content: JSON.stringify({ attributes, note: 'Done' }) } }] }));
    const review = await runApprovedCloudReview({
      requestId: 'r1', sessionGeneration: 1, snapshot: buildPublicSnapshot(1, 'Hi there.', [], [...topics]), own: { reader: reader('deepseek'), key: KEY },
    });
    expect(review.attributes).toEqual(expected);
  });

  it('never fills in a rating the model left out', async () => {
    fetchMock.mockResolvedValue(json({ choices: [{ message: { content: '{"attributes":[{"topic":"location","level":"low"}]}' } }] }));
    await expect(runApprovedCloudReview({
      requestId: 'r1', sessionGeneration: 1, snapshot: buildPublicSnapshot(1, 'Hi there.', [], ['location', 'health']), own: { reader: reader('deepseek'), key: KEY },
    })).rejects.toThrow(/cannot check/);
  });

  it('points to another model when a reply cannot be checked', async () => {
    fetchMock.mockResolvedValue(json({ choices: [{ message: { content: 'Looks fine to me!' } }] }));
    await expect(runApprovedCloudReview({
      requestId: 'r1', sessionGeneration: 1, snapshot: buildPublicSnapshot(1, 'Hi there.', [], ['location']), own: { reader: reader('groq'), key: KEY },
    })).rejects.toThrow(/model-1.*choose another model/i);
  });
});

describe('providerOfKey', () => {
  it.each([
    ['sk-proj-abc', 'openai'], ['sk-ant-api03-abc', 'anthropic'], ['sk-or-v1-abc', 'openrouter'], ['AIzaSyAbc', 'gemini'], ['xai-abc', 'xai'], ['gsk_abc', 'groq'],
  ])('reads %s as %s', (key, id) => expect(providerOfKey(key)).toBe(id));

  it('does not guess from a beginning that several providers share', () => {
    expect(providerOfKey('sk-0123456789abcdef')).toBeNull();
    expect(providerOfKey('')).toBeNull();
  });
});
