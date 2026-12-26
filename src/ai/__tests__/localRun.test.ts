import type { ChatCompletionRequestNonStreaming, MLCEngineInterface } from '@mlc-ai/web-llm';
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as boundary from '../../domain/boundary';
import * as concordance from '../../domain/concordance';
import type { CloudReviewResult, ReviewTopic } from '../../domain/types';
import { LocalCapacityError, LocalUnavailableError, runLocalPrivateEdit } from '../hybridService';
import { __setWebGpuEngineForTest } from '../webgpuLocal';

const NAMES: Record<string, { topic: ReviewTopic; general: string }> = {
  Stripe: { topic: 'employer', general: 'my workplace' },
  Burlington: { topic: 'location', general: 'another town' },
  Lincoln: { topic: 'school', general: 'a new class' },
  Fidelity: { topic: 'finances_legal', general: 'my bank' },
};
const DRAFT = 'I started at Stripe in May. My sister lives in Burlington. My kid just joined Lincoln. I moved my savings to Fidelity. How do I settle in?';

/** Plays the model: writes the general wording and approves the result. */
function reply(prompt: string): { kind: 'write' | 'check'; text: string } {
  const task = JSON.parse(prompt) as { editablePassages?: Record<string, string> };
  if (!task.editablePassages) return { kind: 'check', text: JSON.stringify({ disclosure: 'less_specific', meaning: 'preserved', explanation: 'ok' }) };
  return { kind: 'write', text: JSON.stringify({ edits: Object.entries(task.editablePassages).map(([sentenceId, passage]) => ({
    sentenceId, replacementText: NAMES[passage]?.general ?? passage, rationale: 'General wording.', category: 'soften_specificity' })) }) };
}

/** A review that flags each name in the draft and quotes earlier posts beside it. */
function edit(quotes: (name: string) => string[] = () => [], posts: string[] = []) {
  const cited = Object.keys(NAMES).flatMap(name => quotes(name).map(text => ({ name, text })));
  const texts = [...cited.map(c => c.text), ...posts];
  const snapshot = boundary.buildPublicSnapshot(1, DRAFT, texts.map((text, i) => ({
    id: 'p' + i, sourceId: `E${i + 1}`, localLabel: 'post', text, suppliedDate: '', selected: true })), ['employer', 'location']);
  const findings = Object.entries(NAMES).map(([name, { topic }], i) => ({
    id: `F${i + 1}`, topic, citations: [
      { sourceId: 'CANDIDATE', exactQuote: name, verified: true as const, matchStart: DRAFT.indexOf(name), matchEnd: DRAFT.indexOf(name) + name.length },
      ...cited.flatMap((c, k) => c.name === name
        ? [{ sourceId: `E${k + 1}`, exactQuote: c.text, verified: true as const, matchStart: 0, matchEnd: c.text.length }] : []),
    ],
  }));
  return runLocalPrivateEdit({
    requestId: 'q', sessionGeneration: 1, origin: 'local_response_to_cloud', snapshot, privateContextRevision: 1,
    privateNote: '', intendedPoint: '', explicitKeepOuts: [], pins: [],
    cloudReview: {
      reviewId: 'r', requestId: 'q', sessionGeneration: 1, snapshot, inferenceSource: 'IN_CLOUD', requestedModel: 'fixture', observedModel: 'fixture',
      completedAt: '', findings,
    } as unknown as CloudReviewResult,
  });
}

/** A loaded WebGPU model that refuses a prompt above its window, and stops mid-answer when the window fills up, as WebLLM does. */
function stubWebGpu(windowChars: number, roomyChars = windowChars, answer = (text: string) => text) {
  const prompts: { kind: string; chars: number; prompt: string }[] = [];
  __setWebGpuEngineForTest({
    interruptGenerate: vi.fn(), unload: vi.fn(async () => {}),
    chat: { completions: { create: vi.fn(async (request: ChatCompletionRequestNonStreaming) => {
      const prompt = String(request.messages[1]!.content);
      const { kind, text: written } = reply(prompt);
      const text = answer(written);
      prompts.push({ kind, chars: prompt.length, prompt });
      if (prompt.length > windowChars) throw Object.assign(
        new Error('Prompt tokens exceed context window size: number of prompt tokens: 4586; context window size: 4096\nConsider shortening the prompt, or increase `context_window_size`.'),
        { name: 'ContextWindowSizeExceededError' });
      if (prompt.length > roomyChars) return { choices: [{ message: { content: text.slice(0, 20) }, finish_reason: 'length' }], usage: { completion_tokens: 9 } };
      return { choices: [{ message: { content: text }, finish_reason: 'stop' }] };
    }) } },
  } as unknown as MLCEngineInterface);
  return prompts;
}

afterEach(() => {
  __setWebGpuEngineForTest(null);
  delete (window as { LanguageModel?: unknown }).LanguageModel;
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('One run of the on-device editor', () => {
  const quotes = (name: string) => Array.from({ length: 4 }, (_, i) => `${name} came up again on day ${i}, ` + 'and I still have not decided what to do. '.repeat(6));

  it('shortens a request that is too long for the WebGPU model once, then says so plainly', async () => {
    const prompts = stubWebGpu(3_500);
    const proposal = await edit(quotes);
    expect(proposal.edits.map(e => e.replacementText)).toEqual(['my workplace', 'another town', 'a new class', 'my bank']);
    const checks = prompts.filter(p => p.kind === 'check').map(p => p.chars);
    expect(checks).toHaveLength(2);
    expect(checks[1]).toBeLessThan(checks[0]!);

    stubWebGpu(100);
    const failure = await edit(quotes).catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(LocalCapacityError);
    expect((failure as Error).message).toBe('This request is too long for the local model. Shorten the draft, private note, or selected excerpts and try again.');
  });

  it('shortens a request that left the WebGPU model no room to finish its answer', async () => {
    const prompts = stubWebGpu(Infinity, 3_500);
    expect((await edit(quotes)).edits).toHaveLength(4);
    expect(prompts.map(p => p.kind)).toEqual(['write', 'write', 'check', 'check']);
  });

  it('gives each request only the earlier posts that belong to its passages', async () => {
    const writes = stubWebGpu(Infinity);
    await edit(quotes);
    const evidence = writes.filter(p => p.kind === 'write').map(p => (JSON.parse(p.prompt) as { citedEvidence: { topic: string }[] }).citedEvidence.map(e => e.topic));
    expect(evidence).toEqual([['employer', 'location'], ['school', 'finances_legal']]);
  });

  it('gives a slow device the longer limit for the rest of the run, but not after one stalled session', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
    const limits: number[] = [];
    vi.spyOn(AbortSignal, 'timeout').mockImplementation(ms => {
      limits.push(ms);
      const timer = new AbortController();
      setTimeout(() => timer.abort(new DOMException('signal timed out', 'TimeoutError')), ms);
      return timer.signal;
    });
    let seconds: number[] = [];
    let loading = 0;
    Object.assign(window, { LanguageModel: {
      availability: async () => 'available',
      create: async () => (await new Promise(resolve => setTimeout(resolve, loading * 1000)), loading = 0, {
        contextWindow: 9216, contextUsage: 300, measureInputUsage: async () => 450, destroy: () => {},
        prompt: (input: { content: { value: string }[] }[], { signal }: { signal: AbortSignal }) => new Promise<string>((resolve, reject) => {
          setTimeout(() => resolve(reply(input[0]!.content[0]!.value).text), (seconds.shift() ?? 25) * 1000);
          signal.addEventListener('abort', () => reject(signal.reason));
        }),
      }),
    } });
    const run = async () => {
      limits.length = 0;
      const done = edit();
      await vi.advanceTimersByTimeAsync(600_000);
      expect((await done).edits).toHaveLength(4);
      return [...limits];
    };
    // The first use may have to load the model. Loading and answering each fit the limit, but not together.
    loading = 12;
    seconds = [9, 9, 9];
    expect(await run()).toEqual([20_000, 20_000, 20_000, 20_000]);
    expect(await run()).toEqual([20_000, 90_000, 90_000, 90_000]);
    seconds = [999, 5, 5, 5];
    expect(await run()).toEqual([20_000, 90_000, 20_000, 20_000]);
  });

  it('gives a shortened request the same time limits as any other', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
    const limits: number[] = [];
    vi.spyOn(AbortSignal, 'timeout').mockImplementation(ms => {
      limits.push(ms);
      const timer = new AbortController();
      setTimeout(() => timer.abort(new DOMException('signal timed out', 'TimeoutError')), ms);
      return timer.signal;
    });
    let seconds = 40;
    Object.assign(window, { LanguageModel: {
      availability: async () => 'available',
      create: async () => ({
        contextWindow: 3_000, contextUsage: 0, destroy: () => {},
        measureInputUsage: async (input: { content: { value: string }[] }[]) => input[0]!.content[0]!.value.length,
        prompt: (input: { content: { value: string }[] }[], { signal }: { signal: AbortSignal }) => new Promise<string>((resolve, reject) => {
          setTimeout(() => resolve(reply(input[0]!.content[0]!.value).text), seconds * 1000);
          signal.addEventListener('abort', () => reject(signal.reason));
        }),
      }),
    } });
    const slow = edit(quotes);
    await vi.advanceTimersByTimeAsync(600_000);
    expect((await slow).edits).toHaveLength(4);
    expect(limits.slice(0, 3)).toEqual([20_000, 20_000, 90_000]);

    seconds = 999;
    const failure = edit(quotes).catch((error: unknown) => error);
    await vi.advanceTimersByTimeAsync(600_000);
    expect(await failure).toBeInstanceOf(LocalUnavailableError);
    expect((await failure as Error).message).toBe('Chrome took too long to finish this local step. Your draft is still here.');
  });

  it('does not name Nano when another model did the work', async () => {
    stubWebGpu(Infinity, Infinity, () => '{"edits":[],"advice":"x"}');
    await expect(edit()).rejects.toThrow('The local editor returned content outside the requested edits.');

    const draft = 'I like bread. How do I settle in?';
    const snapshot = boundary.buildPublicSnapshot(1, draft, [], ['employer']);
    stubWebGpu(Infinity, Infinity, () => '{"draftWords":"","otherDraftWords":[],"earlierWords":"","explanation":"x"}');
    const proposal = await runLocalPrivateEdit({
      requestId: 'q', sessionGeneration: 1, origin: 'local_response_to_cloud', snapshot, privateContextRevision: 1,
      privateNote: '', intendedPoint: '', explicitKeepOuts: [], pins: [],
      cloudReview: { reviewId: 'r', snapshot, findings: [{ id: 'F1', topic: 'employer', citations: [] }] } as unknown as CloudReviewResult,
    });
    expect(proposal.summary.stillInferable).toEqual(['The local editor could not locate exact draft words for this elevated attribute. The cloud rating still applies.']);
    expect(proposal.observedModel).toMatch(/^[^(]+\(WebGPU\)$/);
  });

  it('reads a large archive once per run', async () => {
    stubWebGpu(Infinity);
    const posts = Array.from({ length: 300 }, (_, i) => `Post number ${i} about nothing much.`);
    const reads = [vi.spyOn(concordance, 'words'), vi.spyOn(boundary, 'segmentSentences')];
    await edit(undefined, posts);
    for (const read of reads) expect(read.mock.calls.filter(([text]) => text === posts[7]).length).toBeLessThan(2);
  });
});
