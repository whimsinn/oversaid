import { describe, expect, it } from 'vitest';
import {
  formatConcernsToken,
  inferLineTopics,
  inferTopicsFromPrivateNote,
  localTopicHeading,
  parsePrivateConcernLines,
} from '../concerns';
import { parseBulkExcerpts } from '../importExcerpts';
import { formatArchiveSpan, formatCompactDate, selectRelevantExcerpts } from '../relevance';
import { createInitialWorkspaceState, isCloudReviewStale, workspaceReducer } from '../reducer';
import { buildPublicSnapshot } from '../boundary';
import { LIMITS, type Excerpt } from '../types';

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
    expect(lines.map((l) => l.displayLabel)).toEqual([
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
    expect(compound[0]!.displayLabel).toBe('Location · Finances or legal · Political party');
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

  it('narrows an 812-post archive on-device to 14 relevant posts while surfacing both cross-post location links and older political-party exposures', () => {
    const filler: Excerpt[] = Array.from({ length: 806 }, (_, i) => ({
      id: `fill_${i}`,
      sourceId: `E${i + 1}`,
      localLabel: `Filler ${i + 1}`,
      text: `Random everyday thought number ${i + 1} about soup, movies, puzzles, or rainy afternoons.`,
      suppliedDate: `2024-${String((i % 12) + 1).padStart(2, '0')}-10`,
      selected: true,
    }));

    const keyPosts: Excerpt[] = [
      {
        id: 'key_desk',
        sourceId: 'E807',
        localLabel: 'desk',
        text: 'Love paying this much rent for the package room to leave my Amazon box sitting open by the front desk.',
        suppliedDate: '2025-11-12',
        selected: true,
      },
      {
        id: 'key_ftrain',
        sourceId: 'E808',
        localLabel: 'ftrain',
        text: 'Stuck on the F train under the river after work for twenty minutes with zero cell service. Happy Tuesday.',
        suppliedDate: '2025-09-30',
        selected: true,
      },
      {
        id: 'key_midtown',
        sourceId: 'E809',
        localLabel: 'midtown',
        text: 'Bought a $9 iced coffee in Midtown without even blinking. Five years here has completely broken my brain.',
        suppliedDate: '2025-05-02',
        selected: true,
      },
      {
        id: 'key_greens1',
        sourceId: 'E810',
        localLabel: 'greens1',
        text: 'Spent Saturday knocking doors for the Greens, my calves have filed a complaint.',
        suppliedDate: '2025-10-14',
        selected: true,
      },
      {
        id: 'key_greens2',
        sourceId: 'E811',
        localLabel: 'greens2',
        text: 'Volunteered at the Green Party local table all afternoon and went through three bottles of sunscreen.',
        suppliedDate: '2025-07-19',
        selected: true,
      },
      {
        id: 'left_out_post',
        sourceId: 'E812',
        localLabel: 'leftout',
        text: 'I explicitly left out this post about the tram stop and F train.',
        suppliedDate: '2025-11-20',
        selected: false,
      },
    ];

    const plan = selectRelevantExcerpts({
      draftText:
        "I think a guy from my building has been timing my commute home. Three nights this week he's been waiting at the tram stop when I get off.",
      excerpts: [...filler, ...keyPosts],
      topics: ['location', 'employer', 'identity', 'community_affiliation'],
      maxCount: 14,
    });

    expect(plan.totalCount).toBe(812);
    expect(plan.eligibleCount).toBe(811);
    expect(plan.leftOutCount).toBe(1);
    expect(plan.narrowed).toBe(true);
    expect(plan.picked).toHaveLength(14);
    expect(plan.unpickedCount).toBe(797);

    const pickedIds = new Set(plan.picked.map((p) => p.excerpt.id));
    expect(pickedIds.has('key_desk')).toBe(true);
    expect(pickedIds.has('key_ftrain')).toBe(true);
    expect(pickedIds.has('key_midtown')).toBe(true);
    expect(pickedIds.has('key_greens1')).toBe(true);
    expect(pickedIds.has('key_greens2')).toBe(true);
    // Explicitly left-out posts MUST NEVER be picked.
    expect(pickedIds.has('left_out_post')).toBe(false);

    expect(formatCompactDate('2025-11-12')).toBe('12 Nov');
    expect(formatCompactDate('2025-09')).toBe('Sep 2025');
    expect(formatArchiveSpan(keyPosts)).toBe('May 2025 to Nov 2025');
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
      startedAt: '2026-11-29T10:00:00Z',
      commitPendingProposal: false,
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
        coverageLabel: '14 selected excerpts included.',
        attributes: [{ topic: 'location', level: 'low' }],
        findings: [],
        rejectedFindingsCount: 0,
        rejectedReasons: [],
        completedAt: '2026-11-29T10:00:01Z',
        elapsedMs: 100,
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

  it('retrieves all planted multi-concern clues from a 5,000-post archive in under 250ms and ranks real clues above noisy distractors', () => {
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

    const t0 = performance.now();
    const plan = selectRelevantExcerpts({
      draftText:
        "I think a guy from my building has been timing my commute home. Three nights this week he's been waiting at the tram stop when I get off.",
      excerpts: [...filler, ...planted],
      topics: ['location', 'employer', 'identity', 'community_affiliation', 'health'],
      maxCount: 18,
    });
    const elapsedMs = performance.now() - t0;

    expect(elapsedMs).toBeLessThan(250);
    expect(plan.totalCount).toBe(5000);
    expect(plan.eligibleCount).toBe(4999);
    expect(plan.leftOutCount).toBe(1);
    expect(plan.picked).toHaveLength(18);
    expect(plan.unpickedCount).toBe(4981);

    const pickedIds = new Set(plan.picked.map((p) => p.excerpt.id));
    for (const id of ['p_ftrain', 'p_midtown', 'p_desk', 'p_greens', 'p_party_table', 'p_employer', 'p_health']) {
      expect(pickedIds.has(id)).toBe(true);
    }
    expect(pickedIds.has('p_left_out')).toBe(false);

    // Top 4 rows must be real clues, never pigeon or podcast distractors.
    const top4Texts = plan.picked.slice(0, 4).map((p) => p.excerpt.text).join(' ');
    expect(top4Texts).not.toMatch(/pigeon|podcast/i);
  });
});
