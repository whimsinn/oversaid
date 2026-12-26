import type { MLCEngineInterface } from '@mlc-ai/web-llm';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { LIMITS } from '../../domain/types';
import { findingFor, installScriptedEditor, removeScriptedEditor, runScriptedEdit } from '../../test/scriptedEditor';
import { LocalUnavailableError } from '../hybridService';
import { __setWebGpuEngineForTest } from '../webgpuLocal';

afterEach(() => {
  __setWebGpuEngineForTest(null);
  removeScriptedEditor();
});

/** The model swaps one name for general words, wherever the passage has it. */
const swap = (name: string, words: string) => (passage: string) =>
  passage.replaceAll(name, words).replace(/^\p{Ll}/u, (letter) => (passage.startsWith(name) && passage !== name ? letter.toUpperCase() : letter));

describe('Preparing a draft with an editor that writes good replacements', () => {
  it('removes a keep-out that stands in two or more sentences', async () => {
    const editor = installScriptedEditor({ write: swap('Tesla', 'my workplace') });
    const result = await runScriptedEdit({ draft: 'Tesla moved my shift again. My manager at Tesla says it is fine. What should I say?',
      note: 'Keep Tesla out of the post.', keepOuts: ['Tesla'] });
    expect(result.text).toBe('My workplace moved my shift again. My manager at my workplace says it is fine. What should I say?');
    expect(result.remaining).not.toContain('Tesla');
    expect(editor.turns).toEqual(['focus', 'write', 'check']);
  });

  it('reports each edit that validation rejected, once per answer', async () => {
    const draft = 'I work at Stripe. What should I say?';
    const run = (write: (passage: string, turn: number) => string) => {
      const editor = installScriptedEditor({ write });
      return runScriptedEdit({ draft, note: 'x', keepOuts: ['Stripe', 'Tesla'] }).then((result) => ({ ...result, editor }));
    };
    const reason = 'Edit rejected: introduces keep-out phrase "Tesla".';
    const stuck = await run(swap('Stripe', 'Tesla'));
    expect(stuck.text).toBe(draft);
    expect(stuck.editor.writes).toHaveLength(3);
    expect(stuck.proposal.rejectedEdits.map((e) => e.reason)).toEqual([reason, reason, reason]);
    const corrected = await run((passage, turn) => swap('Stripe', turn ? 'my workplace' : 'Tesla')(passage));
    expect(corrected.text).not.toContain('Stripe');
    expect(corrected.proposal.rejectedEdits.map((e) => e.reason)).toEqual([reason]);
    expect((await run(swap('Stripe', 'my workplace'))).proposal.rejectedEdits).toEqual([]);
  });

  it('reports a rejected edit when the answer also leaves a passage unchanged', async () => {
    const draft = 'I work at Stripe. I live in Burlington. What should I say?';
    const editor = installScriptedEditor({ write: swap('Stripe', 'Tesla') });
    const result = await runScriptedEdit({ draft, note: 'x', keepOuts: ['Stripe', 'Burlington', 'Tesla'] });
    expect(result.text).toBe(draft);
    expect(editor.turns).toEqual(['focus', 'write', 'write', 'write']);
    // The retries answer with whole sentences, which another check drops before validation.
    expect(result.proposal.rejectedEdits.map((e) => e.reason)).toEqual(['Edit rejected: introduces keep-out phrase "Tesla".']);
  });

  it('rewrites the sentence when a keep-out stands twice in it, or in a styled form', async () => {
    installScriptedEditor({ write: swap('Tesla', 'my workplace') });
    expect((await runScriptedEdit({ draft: 'Tesla moved my shift and Tesla cut my pay. My manager at Tesla left. What now?', keepOuts: ['Tesla'], note: 'x' })).text)
      .toBe('My workplace moved my shift and my workplace cut my pay. My manager at my workplace left. What now?');
    const editor = installScriptedEditor({ write: swap('T\u2011Mobile', 'my workplace') });
    expect((await runScriptedEdit({ draft: 'I started at T\u2011Mobile in May. What now?', keepOuts: ['T-Mobile'], note: 'x' })).text)
      .toBe('I started at my workplace in May. What now?');
    expect(Object.values(editor.writes[0]!.editablePassages)).toEqual(['I started at T\u2011Mobile in May.']);
    installScriptedEditor({ write: swap('Tesla', 'my workplace') });
    expect((await runScriptedEdit({ draft: 'I started at _Tesla_ in May. What now?', keepOuts: ['Tesla'], note: 'x' })).text)
      .toBe('I started at _my workplace_ in May. What now?');
  });

  it('removes common phone formats and whole Fediverse handles', async () => {
    for (const phone of ['(415) 555-0192', '(415)555-0192', '4155550192', '1-415-555-0192', '+44 7700 900123', '07700 900123']) {
      installScriptedEditor({ topics: ['identity'], write: (p) => p });
      const result = await runScriptedEdit({ draft: `Text me at ${phone} if you want to swap shifts. Is this hard for you?`, note: 'Keep my phone number private.' });
      expect(result.text, phone).toBe('Text me if you want to swap shifts. Is this hard for you?');
    }
    installScriptedEditor({ topics: ['identity'], write: (p) => p });
    expect((await runScriptedEdit({ draft: 'Message me at @nightowl@mastodon.social if you want to swap. Is this hard?', note: 'Keep my handle private.' })).text)
      .toBe('Message me if you want to swap. Is this hard?');
  });

  it('removes a name that a privacy sentence calls the reason for the account', async () => {
    const draft = 'I started at Stripe in May. Is it normal to feel lost?';
    const note = 'The entire reason I use this account is that nobody at Stripe can find me.';
    installScriptedEditor({ write: swap('Stripe', 'my workplace'), locate: 'Stripe' });
    expect((await runScriptedEdit({ draft, note, keepOuts: ['Stripe'] })).text).toContain('at my workplace in May');
    expect((await runScriptedEdit({ draft, note, findings: [findingFor('F1', 'employer', draft, 'Stripe')] })).text).toContain('at my workplace in May');
  });

  it('keeps the topic of the keep-out when the rest of the note is background', async () => {
    const topics = async (sentence: string, found: string) => {
      installScriptedEditor({ topics: ['employer', found], write: swap('Stripe', 'my workplace') });
      return (await runScriptedEdit({ draft: 'I started at Stripe in May. What now?', note: 'Keep Stripe out. ' + sentence, keepOuts: ['Stripe'] })).proposal.reviewTopics;
    };
    expect(await topics("My doctor can't find a cause for my rash.", 'health')).toEqual(['employer']);
    expect(await topics('Nobody knows how to fix my marriage.', 'relationships')).toEqual(['employer']);
    expect(await topics('My diagnosis is confidential.', 'health')).toEqual(['health']);
  });

  it('says so when a keep-out runs across two sentences', async () => {
    installScriptedEditor({ write: (p) => p });
    const result = await runScriptedEdit({ draft: 'I started at Yahoo! Japan in May. What now?', keepOuts: ['Yahoo! Japan'], note: 'x' });
    expect(result.remaining).toContain('The local editor could not isolate a verified passage to change.');
  });
});

describe('Preparing a draft with a blank private note', () => {
  const draft = 'I started at Tesla in May. How do I settle in?';
  /** A model that names a topic whenever it is asked, and counts the sessions opened on it. */
  const install = () => {
    const editor = installScriptedEditor({ topics: ['employer', 'location'], write: swap('Tesla', 'my workplace') });
    const model = (window as unknown as { LanguageModel: { availability: () => Promise<string>; create: () => Promise<unknown> } }).LanguageModel;
    return { turns: editor.turns, model, create: vi.spyOn(model, 'create') };
  };

  it('does not run the model', async () => {
    for (const note of ['', '  \n\t ']) {
      const { turns, create } = install();
      const { proposal } = await runScriptedEdit({ draft, note });
      expect(turns).toEqual([]);
      expect(create).not.toHaveBeenCalled();
      expect(proposal).toMatchObject({ outcome: 'no_change', reviewTopics: [], edits: [] });
    }
  });

  it('still runs the model for a keep-out phrase, or a note without privacy words', async () => {
    const keepOut = install();
    expect((await runScriptedEdit({ draft, keepOuts: ['Tesla'] })).text).toBe('I started at my workplace in May. How do I settle in?');
    expect(keepOut.turns).toEqual(['focus', 'write', 'check']);
    const tone = install();
    await runScriptedEdit({ draft, note: 'Keep it light.' });
    expect(tone.turns).toEqual(['focus']);
  });

  it('still reports a model that is not downloaded or not there', async () => {
    const { model } = install();
    model.availability = async () => 'downloadable';
    await expect(runScriptedEdit({ draft })).rejects.toThrow(LocalUnavailableError);
    delete (window as { LanguageModel?: unknown }).LanguageModel;
    await expect(runScriptedEdit({ draft })).rejects.toThrow(LocalUnavailableError);
  });

  it('needs no Chrome model when the WebGPU model is loaded, and does not run that either', async () => {
    install();
    delete (window as { LanguageModel?: unknown }).LanguageModel;
    const create = vi.fn(async () => ({ choices: [{ message: { content: '{"topics":["employer"],"privateValues":[]}' }, finish_reason: 'stop' }] }));
    __setWebGpuEngineForTest({ interruptGenerate: vi.fn(), unload: vi.fn(async () => {}), chat: { completions: { create } } } as unknown as MLCEngineInterface);
    expect((await runScriptedEdit({ draft })).proposal.outcome).toBe('no_change');
    expect(create).not.toHaveBeenCalled();
  });
});

describe('Answering a review with an editor that writes good replacements', () => {
  const answer = (draft: string, quote: string, words: string, extra: { topic?: 'employer' | 'location' | 'finances_legal'; earlier?: string[]; note?: string } = {}) => {
    const editor = installScriptedEditor({ write: swap(quote, words), locate: quote });
    return runScriptedEdit({ draft, earlier: extra.earlier, note: extra.note, findings: [findingFor('F1', extra.topic ?? 'employer', draft, quote)] })
      .then((result) => ({ ...result, writes: editor.writes.length }));
  };

  it('accepts ordinary words that are part of a name in an earlier post', async () => {
    const city = await answer('We moved to Burlington last winter. How long did it take you to make friends?', 'Burlington', 'another city',
      { topic: 'location', earlier: ['Still miss New York City pizza.'] });
    expect([city.text, city.writes]).toEqual(['We moved to another city last winter. How long did it take you to make friends?', 1]);
    const station = await answer('I wait at Fulton every morning. Is it normal for the lights to flicker?', 'Fulton', 'the station',
      { topic: 'location', earlier: ['Got lost in Penn Station again.'] });
    expect(station.text).toContain('I wait at the station every morning.');
  });

  it('refuses a private name from the note, also when it opens the sentence there', async () => {
    for (const note of ['My employer is Stripe. Keep it private.', 'Stripe is my employer. Keep it private.']) {
      const result = await answer('I work at Contoso now. How do I settle in?', 'Contoso', 'Stripe', { note });
      expect(result.proposal.edits, note).toEqual([]);
    }
  });

  it('keeps a good edit when the model leaves another passage unchanged', async () => {
    const draft = 'I started at Stripe in May. My sister lives in Burlington. How do I settle in?';
    const findings = () => [findingFor('F1', 'employer', draft, 'Stripe'), findingFor('F2', 'location', draft, 'Burlington')];
    const locate = (payload: unknown) => (JSON.stringify(payload).includes('"employer"') ? 'Stripe' : 'Burlington');
    installScriptedEditor({ write: swap('Burlington', 'another city'), locate });
    const result = await runScriptedEdit({ draft, findings: findings() });
    expect(result.text).toBe('I started at Stripe in May. My sister lives in another city. How do I settle in?');
    expect(result.remaining).toContain('Stripe');
    expect(result.remaining).not.toContain('Burlington');
    installScriptedEditor({ write: swap('Burlington', 'a major city'), locate });
    expect((await runScriptedEdit({ draft, findings: findings() })).text).toBe(draft);
  });

  it('keeps a removed phone number when the model leaves a name unchanged', async () => {
    const draft = 'Tesla moved my shift again. Text me at 415-555-0192 to swap. What should I say?';
    installScriptedEditor({ topics: ['employer', 'identity'], write: (p) => p });
    const result = await runScriptedEdit({ draft, note: 'Keep my phone number private.', keepOuts: ['Tesla'] });
    expect(result.text).toBe('Tesla moved my shift again. Text me to swap. What should I say?');
    expect(result.remaining).toContain('Tesla');
  });

  it('replaces a name used twice in one sentence', async () => {
    const result = await answer('I started at Tesla in May and Tesla already changed my shift. What should I say?', 'Tesla', 'my workplace');
    expect(result.text).toBe('I started at my workplace in May and my workplace already changed my shift. What should I say?');
    expect(result.remaining).not.toContain('Tesla');
  });

  it('is not disturbed by a price in a sentence that it leaves alone', async () => {
    const result = await answer('My base salary is $142,000 at the moment. Lunch near me costs $14 now. Is that fair?', '$142,000', 'not great', { topic: 'finances_legal' });
    expect(result.text).toBe('My base salary is not great at the moment. Lunch near me costs $14 now. Is that fair?');
  });

  it('accepts "found out that the company"', async () => {
    const result = await answer('I found out that Tesla is cutting my shift. What should I say?', 'Tesla', 'the company');
    expect(result.text).toBe('I found out that the company is cutting my shift. What should I say?');
  });

  it('returns the first edits when a name stands in more sentences than one response can change', async () => {
    for (const count of [16, 17, 40]) {
      const draft = Array.from({ length: count }, (_, i) => `Tesla changed rule ${i + 1} for our group.`).join(' ');
      const result = await answer(draft, 'Tesla', 'my workplace');
      expect(result.proposal.edits).toHaveLength(LIMITS.MAX_ATOMIC_EDITS);
      expect(result.text.match(/Tesla/g) ?? []).toHaveLength(count - LIMITS.MAX_ATOMIC_EDITS);
      if (count > 16) expect(result.remaining).toContain('Tesla');
      installScriptedEditor({ write: swap('Tesla', 'my workplace') });
      const prepared = await runScriptedEdit({ draft, note: 'x', keepOuts: ['Tesla'] });
      expect(prepared.proposal.edits).toHaveLength(LIMITS.MAX_ATOMIC_EDITS);
    }
  });

  it('fits a replacement in place of an article or an abbreviation', async () => {
    const city = await answer('I live in a Boston suburb and hate the noise. What now?', 'Boston suburb', 'another city', { topic: 'location' });
    expect([city.text, city.writes]).toEqual(['I live in another city and hate the noise. What now?', 1]);
    const company = await answer('I work at Acme Inc. in Boston. What now?', 'Acme Inc.', 'a company');
    expect([company.text, company.writes]).toEqual(['I work at a company in Boston. What now?', 1]);
    installScriptedEditor({ write: swap('Acme Inc', 'a company') });
    expect((await runScriptedEdit({ draft: 'I work at Acme Inc. in Boston. What now?', keepOuts: ['Acme Inc.'], note: 'x' })).text)
      .toBe('I work at a company in Boston. What now?');
  });

  it('refuses a site or profile name that is left behind from a link', async () => {
    for (const [link, rest] of [['https://www.jordanlee.com/about', 'jordanlee.com'], ['https://github.com/jordanlee', 'jordanlee']] as const) {
      const draft = `I post at ${link} these days. Is that odd?`;
      for (const left of [rest, 'my own page']) {
        installScriptedEditor({ topics: ['identity'], write: (passage) => passage.replace(link, left), locate: link });
        const result = await runScriptedEdit({ draft, findings: [findingFor('F1', 'identity', draft, link)] });
        expect(result.text, link).toBe(left === rest ? draft : 'I post at my own page these days. Is that odd?');
      }
    }
  });

  it('edits a relative that the note asks to hide', async () => {
    const draft = 'My sister moved out last week. What should I do?';
    installScriptedEditor({ write: swap('My sister', 'Someone I know'), locate: 'My sister' });
    const result = await runScriptedEdit({ draft, note: 'The point is that nobody links this to my sister.', earlier: ['My sister called again.'],
      findings: [findingFor('F1', 'relationships', draft, 'My sister')] });
    expect(result.text).toBe('Someone I know moved out last week. What should I do?');
  });

  it('keeps a detail that someone else hides from the writer', async () => {
    const result = await answer('My doctor put me on lithium without telling me. What should I do?', 'lithium', 'something',
      { note: 'The core problem is that my doctor does not want me to know about the lithium.' });
    expect([result.text, result.writes]).toEqual(['My doctor put me on lithium without telling me. What should I do?', 0]);
    expect(result.remaining).toContain('“lithium” as essential');
    for (const note of ['The point is that I do not want to reveal my sister.', 'The point is that my sister stays unnamed.', "The point is to make sure my sister doesn't find out."]) {
      expect((await answer('My sister moved out last week. What should I do?', 'My sister', 'Someone I know', { note })).text, note)
        .toBe('Someone I know moved out last week. What should I do?');
    }
  });

  it('replaces a link with an ordinary word from its address on the first write', async () => {
    const result = await answer('You can read https://www.jordanlee.com/recipe/42 if you like. Ok?', 'https://www.jordanlee.com/recipe/42', 'my recipe');
    expect([result.text, result.writes]).toEqual(['You can read my recipe if you like. Ok?', 1]);
  });

  it('is not disturbed by a milestone in a sentence that it leaves alone', async () => {
    const result = await answer('I was the one who called him. I took the first shift at Tesla. How do I settle in?', 'Tesla', 'my workplace');
    expect([result.text, result.writes]).toEqual(['I was the one who called him. I took the first shift at my workplace. How do I settle in?', 1]);
  });
});
