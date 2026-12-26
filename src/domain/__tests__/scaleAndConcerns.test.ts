import { describe, expect, it } from 'vitest';
import {
  formatConcernsToken,
  inferLineTopics,
  inferTopicsFromPrivateNote,
  concernLabel,
  localTopicHeading,
  localTopicShortLabel,
  parsePrivateConcernLines,
} from '../concerns';
import { parseBulkExcerpts } from '../importExcerpts';
import { sharedWords, words } from '../concordance';
import { formatArchiveSpan, formatCompactDate, selectRelevantExcerpts } from '../relevance';
import { createInitialWorkspaceState, isCloudReviewStale, workspaceReducer } from '../reducer';
import { buildPublicSnapshot } from '../boundary';
import { LIMITS, type Excerpt } from '../types';

/**
 * Adds up the length of every array that is walked, searched, copied or sorted while `run` works.
 * Unlike a time limit, the sum is the same on a busy machine.
 */
function countItemsRead(run: () => void): number {
  const proto = Array.prototype as unknown as Record<PropertyKey, (...args: unknown[]) => unknown>;
  const names = [Symbol.iterator, 'concat', 'entries', 'every', 'filter', 'find', 'findIndex', 'findLast', 'flatMap', 'forEach',
    'includes', 'indexOf', 'join', 'keys', 'map', 'reduce', 'slice', 'some', 'sort', 'splice', 'values'] as const;
  const originals = names.map((name) => proto[name]!);
  let items = 0;
  const replace = (index: number, value: (...args: unknown[]) => unknown) =>
    Object.defineProperty(proto, names[index]!, { value, writable: true, configurable: true, enumerable: false });
  try {
    for (let i = 0; i < names.length; i += 1) {
      const original = originals[i]!;
      replace(i, function (this: unknown[], ...args) {
        items += this.length;
        return Reflect.apply(original, this, args);
      });
    }
    run();
  } finally {
    for (let i = 0; i < names.length; i += 1) replace(i, originals[i]!);
  }
  return items;
}

describe('Multi-concern parsing, bulk archive import, and 800-post on-device retrieval', () => {
  it('maps 4+ private concern lines locally without dropping later concerns or flagging pure tone notes', () => {
    const note = [
      "I don't want my location known",
      "I don't want my job known",
      "I don't want my name known",
      'I do not want to expose my political party',
      'Keep my health condition private',
    ].join('\n');

    const lines = parsePrivateConcernLines(note);
    expect(lines).toHaveLength(5);
    expect(lines.map((l) => concernLabel(l.topics, l.text))).toEqual([
      'Location',
      'Job',
      'Name',
      'Political party',
      'Health',
    ]);
    expect(inferTopicsFromPrivateNote(note)).toEqual([
      'location',
      'employer',
      'identity',
      'community_affiliation',
      'health',
    ]);
    expect(formatConcernsToken(note, ['location', 'employer', 'identity', 'community_affiliation'])).toBe(
      'location, job, name, party',
    );
    expect(localTopicHeading('community_affiliation', 'political party')).toBe('Political party');

    // Pure tone/empathy notes produce zero topics.
    expect(inferLineTopics('I just want empathy, no advice', false)).toEqual([]);
    expect(inferTopicsFromPrivateNote('Keep it light and neighborly.')).toEqual([]);

    // Compound single-line concerns surface every matched label and cover everyday phrasing.
    const compound = parsePrivateConcernLines(
      "Keep where I'm from, how much I make, and who I vote for private\nProtect my mental health and my green card",
    );
    expect(concernLabel(compound[0]!.topics, compound[0]!.text)).toBe('Location · Finances or legal · Political party');
    expect(compound[1]!.topics).toEqual(['health', 'finances_legal']);

    // Atomic bulk excerpt selection toggle in reducer.
    let s = createInitialWorkspaceState(1);
    s = workspaceReducer(s, {
      type: 'BULK_ADD_EXCERPTS',
      items: [
        { text: 'First post', selected: true },
        { text: 'Second post', selected: true },
        { text: 'Third post', selected: true },
      ],
    });
    s = workspaceReducer(s, {
      type: 'SET_EXCERPTS_SELECTED',
      ids: [s.excerpts[0]!.id, s.excerpts[2]!.id],
      selected: false,
    });
    expect(s.excerpts.map((e) => e.selected)).toEqual([false, true, false]);
  });

  it('reports overflow only when the archive contains another distinct public post', () => {
    const rows = ['visibility,text', ...Array.from({ length: LIMITS.MAX_LIBRARY_EXCERPTS }, (_, i) => 'public,Post ' + i)];
    rows.push('public,Post 0', 'private,Private overflow');
    expect(parseBulkExcerpts(rows.join('\n'), 'posts.csv').exceedsLibraryLimit).toBeFalsy();
    rows.push('public,Extra public post');
    const parsed = parseBulkExcerpts(rows.join('\n'), 'posts.csv');
    expect(parsed.items).toHaveLength(LIMITS.MAX_LIBRARY_EXCERPTS);
    expect(parsed.exceedsLibraryLimit).toBe(true);
    expect(parsed.notice).toContain('Skipped 1');
  });

  it('keeps private CSV rows out of the writing archive and accepts single-column post exports', () => {
    const mixed = parseBulkExcerpts('visibility,text\nprivate,Followers only\ndirect,A private reply\npublic,A public post\nunlisted,A public link', 'posts.csv');
    expect(mixed.items.map(p => p.text)).toEqual(['A public post', 'A public link']);
    expect(mixed.notice).toContain('Skipped 2');
    const messages = parseBulkExcerpts('id,from,to,subject,body\n1,one,two,hello,Personal correspondence', 'messages.csv');
    expect(messages.items).toHaveLength(0);
    const single = parseBulkExcerpts('text\n"Hello, again"\nSecond post', 'posts.csv');
    expect(single.items.map(p => p.text)).toEqual(['Hello, again', 'Second post']);
  });

  it('parses Reddit, Mastodon, X/Twitter, CSV, Oversaid JSON, and dated plain-text bulk imports cleanly', () => {
    const reddit = parseBulkExcerpts(
      JSON.stringify([
        { body: 'Stuck on the F train again.', created_utc: 1759233600, subreddit: 'nyc' },
        { title: 'Coffee prices', selftext: '$9 iced coffee in Midtown.', created_utc: 1746187200, subreddit: 'nyc' },
      ]),
    );
    expect(reddit.format).toBe('reddit');
    expect(reddit.items).toHaveLength(2);
    expect(reddit.items[0]!.suppliedDate).toBe('2025-09-30');
    expect(reddit.items[1]!.text).toContain('Coffee prices');

    const mastodon = parseBulkExcerpts(
      JSON.stringify({
        orderedItems: [
          { object: { content: '<p>Knocking doors for the Greens.<br/>Tired calves.</p>', cc: ['https://www.w3.org/ns/activitystreams#Public'], published: '2025-10-14T18:00:00Z' } },
          { object: { content: '<p>Private message</p>', to: ['person'] } },
          { to: ['as:Public'], object: { content: 'Followers only', to: ['followers'] } },
          { object: { content: 'Unknown audience' } },
        ],
      }),
    );
    expect(mastodon.format).toBe('mastodon');
    expect(mastodon.items).toHaveLength(1);
    expect(mastodon.notice).toContain('Skipped 3');
    const mixed = parseBulkExcerpts(JSON.stringify([
      { content: 'Followers only', visibility: 'private' }, { type: 'Note', content: 'No audience supplied' },
      { text: 'Direct message', recipientId: 'someone' }, { text: 'Public post', visibility: 'public' },
    ]));
    expect(mixed.items.map(i => i.text)).toEqual(['Public post']);
    expect(mixed.notice).toContain('Skipped 3');
    expect(parseBulkExcerpts('{"private":"draft', 'backup.json').items).toEqual([]);
    expect(parseBulkExcerpts('window.YTD.direct_messages.part0 = [{"text":"Private"}];').items).toEqual([]);
    expect(parseBulkExcerpts('{"body":"One public comment","privateMetadata":"omit"}', 'comments.jsonl').items[0]?.text).toBe('One public comment');
    expect(mastodon.items[0]!.text).toBe('Knocking doors for the Greens.\nTired calves.');
    expect(mastodon.items[0]!.suppliedDate).toBe('2025-10-14');

    const twitter = parseBulkExcerpts(
      'window.YTD.tweets.part0 = [{"tweet":{"full_text":"Package left open by the front desk.","created_at":"Wed Nov 12 15:00:00 +0000 2025"}}];',
    );
    expect(twitter.format).toBe('twitter');
    expect(twitter.items[0]!.suppliedDate).toBe('2025-11-12');
    const xArchive = parseBulkExcerpts(JSON.stringify([
      { tweet: { full_text: 'RT @source: The original author wrote this.' } },
      { text: 'Another repost', referenced_tweets: [{ type: 'retweeted' }] },
      { tweet: { full_text: 'My own comment on a quote.', is_quote_status: true } },
      { tweet: { full_text: '@source My own reply.', in_reply_to_status_id_str: '1' } },
    ]));
    expect(xArchive.items.map(item => item.text)).toEqual(['My own comment on a quote.', '@source My own reply.']);
    expect(xArchive.notice).toBe('Skipped 2 reposts.');

    const csv = parseBulkExcerpts(
      'date,text\n2025-05-02,"Bought a $9 iced coffee, in Midtown"\n2025-09-30,"F train under the river"\n',
      'posts.csv',
    );
    expect(csv.format).toBe('csv');
    expect(csv.items).toHaveLength(2);
    expect(csv.items[0]!.text).toBe('Bought a $9 iced coffee, in Midtown');

    const plain = parseBulkExcerpts(
      '[2025-05-02]: Bought a $9 iced coffee in Midtown.\n\n2025-09-30: Stuck on the F train under the river.\n\n2025-09-30: Stuck on the F train under the river.',
    );
    expect(plain.format).toBe('text');
    expect(plain.items).toHaveLength(2); // duplicate skipped
    expect(plain.items[0]!.suppliedDate).toBe('2025-05-02');
    expect(plain.items[1]!.suppliedDate).toBe('2025-09-30');

    const jsonl = parseBulkExcerpts(
      [
        JSON.stringify({ body: 'Stuck on the F train under the river.', created_utc: 1759233600, subreddit: 'nyc' }),
        JSON.stringify({ body: 'Knocking doors for the Greens all morning.', created_utc: 1760443200, subreddit: 'politics' }),
      ].join('\n'),
      'comments.jsonl',
    );
    expect(jsonl.format).toBe('reddit');
    expect(jsonl.items).toHaveLength(2);
    expect(jsonl.items[0]!.suppliedDate).toBe('2025-09-30');
    expect(jsonl.items[1]!.suppliedDate).toBe('2025-10-14');
  });

  it('writes post dates and archive spans as precisely as they are known', () => {
    const now = new Date(2025, 11, 1);
    expect(formatCompactDate('2025-11-12', '', now)).toBe('12 Nov');
    expect(formatCompactDate('2023-11-12', '', now)).toBe('Nov 2023');
    expect(formatCompactDate('2025-09', '', now)).toBe('Sep 2025');
    const dated = (...dates: string[]) => dates.map((suppliedDate, i): Excerpt => ({
      id: `d${i}`, sourceId: `E${i + 1}`, localLabel: '', text: 'Post', suppliedDate, selected: true,
    }));
    expect(formatArchiveSpan(dated('2025-11-12', '2025-05-02'))).toBe('May 2025 to Nov 2025');
    expect(formatArchiveSpan(dated('2025-05', '2019'))).toBe('2019 to May 2025');
    expect(formatArchiveSpan(dated('2019', ''))).toBe('2019');
    expect(formatArchiveSpan(dated('2025', '2025-05'))).toBe('May 2025');
    expect(formatArchiveSpan(dated('2025', '2025-11', '2025-05-03'))).toBe('May 2025 to Nov 2025');
    expect(formatArchiveSpan(dated('2025', '2024-03'))).toBe('Mar 2024 to 2025');
  });

  it('tags a named line as transit, not everyday phrases such as "my train" or "in line"', () => {
    const tag = (text: string, topic: 'location' | 'finances_legal' = 'location') =>
      selectRelevantExcerpts({
        draftText: 'zzz',
        excerpts: [{ id: 'x', sourceId: 'E1', localLabel: '', text, suppliedDate: '', selected: true }],
        topics: [topic],
      }).picked[0]!;
    for (const named of ['Stuck on the F train', 'the f train again', 'Take the 7 line', 'M5 bus is late', 'Waiting for the A train']) {
      expect(tag(named).reasonTag, named).toBe('transit & place');
    }
    for (const everyday of ['Missed my train', 'Stood in line all day', 'No bus today', 'A line from the book']) {
      expect(tag(everyday).reasonTag, everyday).not.toBe('transit & place');
    }
    expect(tag('I am fine, honestly', 'finances_legal').matchedTopics).toEqual([]);
    expect(tag('Got a parking fine again', 'finances_legal').matchedTopics).toEqual(['finances_legal']);
    expect(inferLineTopics('my city is fine to mention')).toEqual(['location']);
    expect(inferLineTopics('my parking fine')).toEqual(['finances_legal']);
  });

  it('finds the topic of a concern after a remark about tone, and in the plural', () => {
    for (const [line, topics] of [
      ['I just want advice, but keep my job private', ['employer']],
      ["Keep it short and leave out my daughter's school", ['school', 'relationships']],
      ['I only want to vent. Please hide my location.', ['location']],
      ['Keep my coworkers private', ['employer']],
      ["Don't mention my daughters", ['relationships']],
      ['Keep our addresses private', ['location']],
      ['I do not want people finding my accounts.', ['identity']],
      ['Hide the companies and cities I mention', ['employer', 'location']],
      ['Keep my diagnoses private', ['health']],
      ['My plants are private', []],
    ] as const) expect([...inferLineTopics(line)].sort(), line).toEqual([...topics].sort());
    expect(inferLineTopics('I just want to vent')).toEqual([]);
  });

  it('ranks plural clues like singular ones, and "3D" or "5G" like any other word', () => {
    const topicsOf = (text: string) => selectRelevantExcerpts({
      draftText: 'zzz',
      excerpts: [{ id: 'x', sourceId: 'E1', localLabel: '', text, suppliedDate: '', selected: true }],
      topics: ['location', 'employer', 'relationships', 'health', 'school'],
    }).picked[0]!.matchedTopics;
    for (const [one, many] of [
      ['My kid starts on Monday', 'My kids start on Monday'], ['My child is here', 'My children are here'],
      ['My coworker left', 'My coworkers left'], ['A company called', 'Two companies called'],
      ['The nearest university', 'Both universities'], ['My med ran out: insulin', 'My meds ran out'],
    ] as const) {
      expect(topicsOf(one), one).not.toEqual([]);
      expect(topicsOf(many), many).toEqual(topicsOf(one));
    }
    expect(topicsOf('Moved into 4B today')).toEqual(['location']);
    for (const everyday of ['5G is a scam', 'A 3D printer', 'My plants are thriving']) {
      expect(topicsOf(everyday), everyday).toEqual([]);
    }
  });

  it('ignores contractions when it looks for words two posts share', () => {
    const shared = (a: string, b: string) => sharedWords(words(a), words(b));
    expect(shared("I don't think we've met, but they'll come", 'You don’t say, we’ve got what they’ll need')).toEqual([]);
    expect(shared('O’Brien called', "Ask O'Brien")).toEqual(["o'brien"]);
  });

  it('supports BULK_ADD_EXCERPTS deduplication and marks a review stale until it covers every included post', () => {
    let state = createInitialWorkspaceState(1);
    state = workspaceReducer(state, { type: 'SET_CANDIDATE_TEXT', text: 'Waiting at the tram stop.' });
    state = workspaceReducer(state, {
      type: 'BULK_ADD_EXCERPTS',
      items: Array.from({ length: 30 }, (_, i) => ({
        text: `Earlier post number ${i + 1}`,
        suppliedDate: '2025-09',
        selected: true,
      })),
    });
    expect(state.excerpts).toHaveLength(30);

    // Duplicate bulk import adds nothing
    state = workspaceReducer(state, {
      type: 'BULK_ADD_EXCERPTS',
      items: [{ text: 'Earlier post number 1', suppliedDate: '2025-09', selected: true }],
    });
    expect(state.excerpts).toHaveLength(30);

    // Review a 14-post subset while the other 16 posts are still included.
    const subset = state.excerpts.slice(10, 24);
    const snap = buildPublicSnapshot(state.candidateVersion, state.candidateText, subset, ['location']);
    state = workspaceReducer(state, { type: 'APPROVE_REVIEW_TOPICS', topics: ['location'] });
    state = workspaceReducer(state, {
      type: 'START_CLOUD_JOB',
      requestId: 'c1',
      snapshot: snap,
    });
    state = workspaceReducer(state, {
      type: 'COMPLETE_CLOUD_JOB',
      receiptId: 'r1',
      review: {
        reviewId: 'rev1',
        requestId: 'c1',
        sessionGeneration: 1,
        snapshot: snap,
        inferenceSource: 'IN_CLOUD',
        requestedModel: 'gemini',
        observedModel: 'gemini',
        attributes: [{ topic: 'location', level: 'low' }],
        findings: [],
        completedAt: '2026-11-29T10:00:01Z',
      },
    });
    // The whole archive fits one send, so a review that skipped included posts is out of date.
    expect(isCloudReviewStale(state)).toBe(true);

    // Leaving out the unreviewed posts makes the review current, whatever order it was sent in.
    const subsetIds = new Set(subset.map((e) => e.id));
    state = workspaceReducer(state, {
      type: 'SET_EXCERPTS_SELECTED',
      ids: state.excerpts.filter((e) => !subsetIds.has(e.id)).map((e) => e.id),
      selected: false,
    });
    expect(isCloudReviewStale(state)).toBe(false);

    // Including a post the reader has not seen makes the review stale again.
    state = workspaceReducer(state, { type: 'SET_EXCERPTS_SELECTED', ids: [state.excerpts[0]!.id], selected: true });
    expect(isCloudReviewStale(state)).toBe(true);
    state = workspaceReducer(state, { type: 'SET_EXCERPTS_SELECTED', ids: [state.excerpts[0]!.id], selected: false });
    expect(isCloudReviewStale(state)).toBe(false);

    // Editing one of the reviewed subset posts marks the review stale immediately.
    state = workspaceReducer(state, {
      type: 'UPDATE_EXCERPT',
      id: subset[0]!.id,
      patch: { text: 'Edited reviewed post' },
    });
    expect(isCloudReviewStale(state)).toBe(true);
  });

  it.each(['birthday party', 'surprise party', 'dinner party', 'office Christmas party', 'birthday-party', 'house parties'])(
    'does not take a %s for politics', (words) => {
      const [line] = parsePrivateConcernLines(`Please don’t mention the ${words} to anyone at all`);
      expect(line!.topics).not.toContain('community_affiliation');
      expect(localTopicHeading('community_affiliation', `Keep my church choir private\nDon’t mention the ${words}`)).toBe('Religion');
    });

  it.each([
    ['Don’t mention I’m with the Democrats', 'Political party', 'party'],
    ['Hide that I support the Republicans', 'Political party', 'party'],
    ['Don’t reveal my canvassing', 'Political party', 'party'],
    ['Hide my votes', 'Political party', 'party'],
    ['Hide my politics', 'Political party', 'party'],
    ['Don’t mention I am a libertarian', 'Political party', 'party'],
    ['Keep my party private', 'Political party', 'party'],
    ['Keep my political party private', 'Political party', 'party'],
    ['Don’t mention I’m a third-party voter', 'Political party', 'party'],
    ['Hide that I support a third party', 'Political party', 'party'],
    ['Don’t mention the Green Party', 'Political party', 'party'],
    ['Keep my churches private', 'Religion', 'religion'],
    ['Keep my denomination private', 'Religion', 'religion'],
    ['Keep my unions private', 'Union', 'union'],
    ['Keep my choir private', 'Group or affiliation', 'group'],
  ])('labels “%s” as %s', (note, displayLabel, shortLabel) => {
    expect(parsePrivateConcernLines(note)).toMatchObject([{ topics: ['community_affiliation'] }]);
    expect([concernLabel(['community_affiliation'], note), localTopicShortLabel('community_affiliation', note)]).toEqual([displayLabel, shortLabel]);
  });

  it('leaves out the role beside a job, whether or not the line also names an account', () => {
    expect(inferLineTopics('Keep my job as a nurse private')).toEqual(['employer']);
    expect(inferLineTopics('Keep my job as a nurse and my account private')).toEqual(['employer']);
    expect(inferLineTopics('Keep my job, my shift and my account private')).toEqual(['employer', 'role_schedule']);
    expect(inferLineTopics('Keep my job as a nurse and my name private')).toEqual(['employer', 'identity']);
  });

  it('retrieves all planted multi-concern clues from a 5,000-post archive and ranks real clues above noisy distractors', () => {
    const distractors = [
      'Watched a pigeon ride the train one stop and get off like it had somewhere to be.',
      'Any good podcast for a long commute that is not true crime?',
      'Every summer the train AC picks one car to work and it is never mine.',
      'Random everyday thought about soup, puzzles, movies, or rainy afternoons.',
    ];
    const filler: Excerpt[] = Array.from({ length: 4992 }, (_, i) => ({
      id: `fill5k_${i}`,
      sourceId: `E${i + 1}`,
      localLabel: `Filler ${i + 1}`,
      text: `${distractors[i % distractors.length]} (#${i + 1})`,
      suppliedDate: `2024-${String((i % 12) + 1).padStart(2, '0')}-10`,
      selected: true,
    }));

    const planted: Excerpt[] = [
      {
        id: 'p_ftrain',
        sourceId: 'E4993',
        localLabel: 'ftrain',
        text: 'Stuck on the F train under the river after work for twenty minutes with zero cell service.',
        suppliedDate: '2025-09-30',
        selected: true,
      },
      {
        id: 'p_midtown',
        sourceId: 'E4994',
        localLabel: 'midtown',
        text: 'Bought a $9 iced coffee in Midtown without even blinking. Five years here has broken my brain.',
        suppliedDate: '2025-05-02',
        selected: true,
      },
      {
        id: 'p_desk',
        sourceId: 'E4995',
        localLabel: 'desk',
        text: 'Love paying this much rent for the package room to leave my Amazon box sitting open by the front desk.',
        suppliedDate: '2025-11-12',
        selected: true,
      },
      {
        id: 'p_greens',
        sourceId: 'E4996',
        localLabel: 'greens',
        text: 'Spent Saturday knocking doors for the Greens, my calves have filed a complaint.',
        suppliedDate: '2025-10-14',
        selected: true,
      },
      {
        id: 'p_party_table',
        sourceId: 'E4997',
        localLabel: 'party_table',
        text: 'Volunteered at the Green Party local table all afternoon and went through three bottles of sunscreen.',
        suppliedDate: '2025-07-19',
        selected: true,
      },
      {
        id: 'p_employer',
        sourceId: 'E4998',
        localLabel: 'employer',
        text: 'Joined Northstar Logistics last spring and love the espresso machine in the firm breakroom.',
        suppliedDate: '2025-04-01',
        selected: true,
      },
      {
        id: 'p_health',
        sourceId: 'E4999',
        localLabel: 'health',
        text: 'Finally got my insulin prescription refilled after a three-day pharmacy delay.',
        suppliedDate: '2025-08-05',
        selected: true,
      },
      {
        id: 'p_left_out',
        sourceId: 'E5000',
        localLabel: 'leftout',
        text: 'Explicitly left out post mentioning the tram stop and F train under the river.',
        suppliedDate: '2025-11-22',
        selected: false,
      },
    ];

    const plan = selectRelevantExcerpts({
      draftText:
        "I think a guy from my building has been timing my commute home. Three nights this week he's been waiting at the tram stop when I get off.",
      excerpts: [...filler, ...planted],
      topics: ['location', 'employer', 'identity', 'community_affiliation', 'health'],
      maxCount: 14,
    });

    expect(plan.picked).toHaveLength(14);
    expect(plan.rest).toHaveLength(4985);

    const pickedIds = new Set(plan.picked.map((p) => p.excerpt.id));
    for (const id of ['p_ftrain', 'p_midtown', 'p_desk', 'p_greens', 'p_party_table', 'p_employer', 'p_health']) {
      expect(pickedIds.has(id)).toBe(true);
    }
    expect(pickedIds.has('p_left_out')).toBe(false);

    // Top 4 rows must be real clues, never pigeon or podcast distractors.
    const top4Texts = plan.picked.slice(0, 4).map((p) => p.excerpt.text).join(' ');
    expect(top4Texts).not.toMatch(/pigeon|podcast/i);
  });

  it('does no more work per post when the archive grows', () => {
    const texts = [
      'Stuck on the F train under the river after work.',
      'Joined Northstar Logistics last spring and love the firm breakroom.',
      'The tram stop by my building was closed again.',
      'Random everyday thought about soup, puzzles, movies, or rainy afternoons.',
    ];
    const itemsRead = (count: number) => {
      const excerpts: Excerpt[] = Array.from({ length: count }, (_, i) => ({
        id: `p${i}`, sourceId: `E${i + 1}`, localLabel: 'post', text: `${texts[i % texts.length]} (#${i + 1})`,
        suppliedDate: `2024-${String((i % 12) + 1).padStart(2, '0')}-10`, selected: true,
      }));
      return countItemsRead(() => selectRelevantExcerpts({
        draftText: 'A guy from my building waits at the tram stop when I get off work.',
        excerpts,
        topics: ['location', 'employer'],
        maxCount: 18,
      }));
    };
    // Four times the posts is about four times the work. Reading the archive once per post would make it nearly sixteen.
    expect(itemsRead(4000) / itemsRead(1000)).toBeLessThan(5);
  });
});
