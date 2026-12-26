import { afterEach, describe, expect, it } from 'vitest';
import { decodeTextFile, normalizeImportedDate, parseBulkExcerpts } from '../importExcerpts';
import { createInitialWorkspaceState, workspaceReducer } from '../reducer';
import { LIMITS } from '../types';

const PUBLIC = 'https://www.w3.org/ns/activitystreams#Public';
const texts = (raw: string, filename?: string) => parseBulkExcerpts(raw, filename).items.map((item) => item.text);
const outbox = (...content: string[]) => JSON.stringify({ orderedItems: content.map((c) => ({ object: { content: c, to: [PUBLIC] } })) });

describe('importing the words the writer published', () => {
  it('decodes each HTML entity once, including numeric ones, and keeps text that only looks like a tag', () => {
    expect(texts(outbox('<p>It&#39;s Tom &amp; Ana&#8217;s caf&#xE9; &amp;lt;3</p>'))).toEqual(['It\'s Tom & Ana’s café &lt;3']);
    expect(texts(JSON.stringify([{ content: 'I <3 my job at the mill, 5 > 4' }]))).toEqual(['I <3 my job at the mill, 5 > 4']);
    expect(texts(outbox('<p>Bad &#0; and &#xFFFFFFF; stay</p>'))).toEqual(['Bad &#0; and &#xFFFFFFF; stay']);
  });

  it('unescapes the & < > that X archives and Reddit JSON store as entities', () => {
    expect(texts('window.YTD.tweets.part0 = [{"tweet":{"full_text":"Tom &amp; Jerry &lt;3 at R&amp;D"}}]')).toEqual(['Tom & Jerry <3 at R&D']);
    expect(texts(JSON.stringify([{ body: '&gt; quoted\n\nQ&amp;A at work', subreddit: 'nyc' }]))).toEqual(['> quoted\n\nQ&A at work']);
    expect(texts(JSON.stringify([{ title: 'A&amp;E tonight', selftext: 'Long wait.', subreddit: 'nyc' }]))).toEqual(['A&E tonight\nLong wait.']);
  });

  it('keeps an inch mark or a quoted word inside a CSV field instead of swallowing the rows after it', () => {
    expect(texts('date,text\n2025-01-01,A 5" pipe burst\n2025-01-02,Second post\n2025-01-03,She said "hi" twice', 'posts.csv'))
      .toEqual(['A 5" pipe burst', 'Second post', 'She said "hi" twice']);
    expect(texts('date,text\n2025-01-01, "Spaced, then quoted"', 'posts.csv')).toEqual(['Spaced, then quoted']);
    expect(texts('date\ttext\n2025-01-01\t"So it goes" is my motto\n2025-01-02\t"Unclosed start\n2025-01-03\tThird', 'posts.tsv'))
      .toEqual(['"So it goes" is my motto', '"Unclosed start', 'Third']);
    expect(texts('date,text\r\n2025-01-01,"Two\nlines, ""quoted"""\r\n2025-01-02,Plain', 'posts.csv')).toEqual(['Two\nlines, "quoted"', 'Plain']);
    expect(texts('date,text\n2025-01-01,Unquoted, with commas, stays whole\n', 'posts.csv')).toEqual(['Unquoted, with commas, stays whole']);
  });

  it('imports both the posts and the comments of one export', () => {
    expect(texts(JSON.stringify({ posts: [{ text: 'A post' }], comments: [{ text: 'A comment' }] }))).toEqual(['A post', 'A comment']);
  });

  it('keeps Reddit titles from posts.csv, including link posts with no body, and drops deletion placeholders', () => {
    const csv = [
      'id,permalink,date,subreddit,title,url,body',
      '1,https://redd.it/1,2025-01-02 10:00:00 UTC,nyc,Moving to Queens,,Any advice?',
      '2,https://redd.it/2,2025-01-03 10:00:00 UTC,nyc,My shop on 5th,https://example.com,',
      '3,https://redd.it/3,2025-01-04 10:00:00 UTC,nyc,Gone,,[removed]',
    ].join('\n');
    const parsed = parseBulkExcerpts(csv, 'posts.csv');
    expect(parsed.items.map((item) => item.text)).toEqual(['Moving to Queens\nAny advice?', 'My shop on 5th', 'Gone']);
    expect(parsed.items.map((item) => item.localLabel)).toEqual(['nyc', 'nyc', 'nyc']);
    expect(texts(JSON.stringify([{ body: '[deleted]', subreddit: 'nyc' }, { body: 'Mine', subreddit: 'nyc' }]))).toEqual(['Mine']);
  });

  it('reads a plain-text paste as posts when its first line only resembles a CSV header', () => {
    expect(texts('Post, then delete. That is my motto.\n\nSecond post, with a comma')).toEqual([
      'Post, then delete. That is my motto.',
      'Second post, with a comma',
    ]);
    expect(texts('date,text\n2025-01-01,Pasted CSV')).toEqual(['Pasted CSV']);
  });

  it('only strips a leading date from pasted text when it is a real date', () => {
    const parsed = parseBulkExcerpts(
      ['Since 2019: same bakery', 'Room 1234 - the quiet floor', '2019-20: our best season', 'Sep 2025: a dated post', '[2 May 2025]: another one'].join('\n\n'),
    );
    expect(parsed.items.map((item) => [item.suppliedDate, item.text])).toEqual([
      ['', 'Since 2019: same bakery'],
      ['', 'Room 1234 - the quiet floor'],
      ['', '2019-20: our best season'],
      ['2025-09', 'a dated post'],
      ['2025-05-02', 'another one'],
    ]);
  });

  it('reads a date typed before a pasted post, whatever separates the two', () => {
    const parsed = parseBulkExcerpts([
      '2025-09-30 Stuck on the F train.', '[2025-09-29] In brackets.', '2025-09-28\nOn its own line.', '2025-09-27 14:22 With a time.',
      '2025-09-26T08:15:00Z | From a log.', 'Sep 25, 2025\nMonth first.', '2025-08: Month only.',
      'May 5, 2020 was a hard day.', '2025-09-24 5:30 train never came.',
    ].join('\n\n'));
    expect(parsed.items.map((item) => [item.suppliedDate, item.text])).toEqual([
      ['2025-09-30', 'Stuck on the F train.'],
      ['2025-09-29', 'In brackets.'],
      ['2025-09-28', 'On its own line.'],
      ['2025-09-27', 'With a time.'],
      ['2025-09-26', 'From a log.'],
      ['2025-09-25', 'Month first.'],
      ['2025-08', 'Month only.'],
      ['', 'May 5, 2020 was a hard day.'],
      ['2025-09-24', '5:30 train never came.'],
    ]);
  });

  it('gives a date on a line of its own to the post below it', () => {
    const lines = parseBulkExcerpts('2025-09-30\nStuck on the F train.\n2 May 2025:\nBought a $9 iced coffee.\nAn undated one.\n2025-10-01');
    expect(lines.items.map((item) => [item.suppliedDate, item.text])).toEqual([
      ['2025-09-30', 'Stuck on the F train.'],
      ['2025-05-02', 'Bought a $9 iced coffee.'],
      ['', 'An undated one.'],
      ['', '2025-10-01'],
    ]);
  });

  it('honours the audience column of a semicolon CSV, which Excel writes in much of Europe', () => {
    const parsed = parseBulkExcerpts('date;visibility;text\n2025-01-01;public;Hello there, friends\n2025-01-02;private;Secret thing', 'posts.csv');
    expect(parsed.items.map((item) => [item.suppliedDate, item.text])).toEqual([['2025-01-01', 'Hello there, friends']]);
    expect(parsed.notice).toBe('Skipped 1 without a public audience.');
    expect(texts('date,text\n2025-01-01,"One; two; three; four"', 'posts.csv')).toEqual(['One; two; three; four']);
  });

  it('never imports private chats from a Reddit export', () => {
    const chat = parseBulkExcerpts(
      'message_id,created_at,username,message,channel_url,subreddit,conversation_type\n1,2025-01-01,me,For your eyes only,x,,direct', 'chat_history.csv');
    expect(chat.items).toEqual([]);
    expect(chat.notice).toBe('Skipped 1 without a public audience.');
  });

  it('finds the posts in a CSV with other column names, and never imports the header as a post', () => {
    const read = (raw: string, name: string) => parseBulkExcerpts(raw, name).items.map((item) => [item.suppliedDate, item.text]);
    const two = [['2025-01-01', 'Hello from here'], ['2025-01-02', 'Second one']];
    expect(read('Date,Tweet,Likes\n2025-01-01,Hello from here,12\n2025-01-02,Second one,40', 'tweets.csv')).toEqual(two);
    expect(read('Date,What I wrote,Likes\n2025-01-01,Hello from here,12\n2025-01-02,Second one,40', 'mine.csv')).toEqual(two);
    expect(read('Post text,Posted at\nHello from here,2025-01-01\nSecond one,2025-01-02', 'export.csv')).toEqual(two);
    // pandas leaves the first header cell empty for its row numbers.
    expect(read('\tdate\ttext\n0\t2025-01-01\tHello from here\n1\t2025-01-02\tSecond one', 'frame.tsv')).toEqual(two);
  });

  it('keeps a title and a content warning, which readers see as part of the post', () => {
    expect(texts(JSON.stringify([{ title: 'Night shift at Bellevue', body: 'Any tips?', date: '2025-01-01' }]))).toEqual(['Night shift at Bellevue\nAny tips?']);
    expect(texts(JSON.stringify([{ title: 'Leaving Acme', content: '<p>It is time.</p>' }]))).toEqual(['Leaving Acme\nIt is time.']);
    expect(texts('date,title,text\n2025-01-01,Leaving Acme,It is time.', 'blog.csv')).toEqual(['Leaving Acme\nIt is time.']);
    expect(texts(JSON.stringify([
      { title: 'It is time.', text: 'It is time. More below.' }, { title: 'Ana updated her status.', timestamp: 1759233600 },
    ]))).toEqual(['It is time. More below.']);
    const [post] = parseBulkExcerpts(JSON.stringify({ orderedItems: [
      { object: { summary: 'chemo, round 3', content: '<p>Everything tastes like pennies.</p>', to: [PUBLIC] } },
    ] })).items;
    expect([post!.text, post!.localLabel]).toEqual(['chemo, round 3\n\nEverything tastes like pennies.', 'Mastodon post']);
  });

  it('reads pasted sentences with commas as posts, and a pasted table as a table', () => {
    const prose = ['Like, comment, share if you agree', 'Third time, this week', 'My sister, bless her, starts at Harborview on Monday.'];
    expect(texts(prose.join('\n\n'))).toEqual(prose);
    expect(texts(['Time, post, sleep', 'That is the whole plan'].join('\n'))).toEqual(['Time, post, sleep', 'That is the whole plan']);
    expect(texts('id,text,likes\n1,"Pasted, with a comma",4')).toEqual(['Pasted, with a comma']);
    expect(texts('text\tmood\nPasted from a sheet\tgood')).toEqual(['Pasted from a sheet']);
  });

  it('reads Bluesky records and dates stored under created_utc', () => {
    const records = [{ uri: 'at://x', cid: 'y', value: { $type: 'app.bsky.feed.post', text: 'From Bluesky', createdAt: '2025-01-02T00:00:00Z' } }];
    for (const raw of [records, { records }]) {
      expect(parseBulkExcerpts(JSON.stringify(raw)).items).toMatchObject([{ text: 'From Bluesky', suppliedDate: '2025-01-02' }]);
    }
    expect(parseBulkExcerpts(JSON.stringify([{ visibility: 'private', value: { text: 'Followers only' } }])).items).toEqual([]);
    expect(parseBulkExcerpts(JSON.stringify([{ text: 'Hi', created_utc: '1759233600.0' }])).items[0]!.suppliedDate).toBe('2025-09-30');
  });

  it('decodes tweets that come without the archive wrapper, and leaves other text as written', () => {
    const texts = (value: unknown) => parseBulkExcerpts(JSON.stringify(value)).items.map((item) => item.text);
    expect(texts([{ full_text: 'Tom &amp; Jerry', created_at: 'Tue Sep 30 14:22:01 +0000 2025' }])).toEqual(['Tom & Jerry']);
    expect(texts([{ text: 'Tom &amp; Je…', full_text: 'Tom &amp; Jerry' }])).toEqual(['Tom & Jerry']);
    expect(texts({ data: [
      { id: '1', edit_history_tweet_ids: ['1'], text: 'A &amp; B' },
      { text: 'C &amp; D', referenced_tweets: [{ type: 'replied_to', id: '2' }] },
    ] })).toEqual(['A & B', 'C & D']);
    expect(texts([{ text: 'Write &amp; for an ampersand' }])).toEqual(['Write &amp; for an ampersand']);
    expect(parseBulkExcerpts(JSON.stringify([{ full_text: 'Dated', date: '2024-05-01' }])).items[0]!.suppliedDate).toBe('2024-05-01');
  });

  it('keeps what else a tweet from the X API says when another tool has converted it', () => {
    const read = (post: object) => parseBulkExcerpts(JSON.stringify([{ edit_history_tweet_ids: ['1'], ...post }]));
    expect(read({ text: 'A &amp; B', date: '2024-05-01', label: 'Mine', excluded: true }).items[0])
      .toMatchObject({ text: 'A & B', suppliedDate: '2024-05-01', localLabel: 'Mine', selected: false });
    expect(read({ text: 'A', created_at: '2024-05-01T10:00:00.000Z' }).items[0]!.suppliedDate).toBe('2024-05-01');
    expect(read({ text: 'RT @someone: Theirs' }).items).toEqual([]);
  });

  it.each(['Public', 'PUBLIC', ' unlisted '])('imports a post whose visibility is written %j from JSON and CSV', (visibility) => {
    expect(parseBulkExcerpts(JSON.stringify([{ text: 'Hello', visibility }])).items).toHaveLength(1);
    expect(parseBulkExcerpts(`text,visibility\nHello,${visibility}`, 'posts.csv').items).toHaveLength(1);
  });

  it.each(['Private', 'followers', '', null, ['public']])('still skips a JSON post whose visibility is %j', (visibility) => {
    expect(parseBulkExcerpts(JSON.stringify([{ text: 'Hello', visibility }])).items).toEqual([]);
  });

  it('says when an Oversaid backup holds aliases it did not import', () => {
    const alias = (id: string, ...posts: string[]) => ({ id, name: id, writings: posts.map((text) => ({ text })) });
    const backup = (...aliases: object[]) => JSON.stringify({ version: 1, activeAliasId: 'a', aliases });
    expect(parseBulkExcerpts(backup(alias('a', 'Mine'), alias('b', 'Theirs'), alias('c')))).toMatchObject({
      items: [{ text: 'Mine' }],
      notice: 'This file has 1 more alias with posts. Use Import library (.json) in the alias menu to restore every alias.',
    });
    expect(parseBulkExcerpts(backup(alias('a', 'Mine'), alias('b'))).notice).toBeUndefined();
  });

  it('keeps the newest posts of an archive larger than the library, in file order', () => {
    const over = LIMITS.MAX_LIBRARY_EXCERPTS + 2;
    const day = (i: number) => new Date(Date.UTC(2010, 0, 1 + i)).toISOString().slice(0, 10);
    const oldestFirst = Array.from({ length: over }, (_, i) => ({ text: `Post ${i}`, date: day(i) }));
    const parsed = parseBulkExcerpts(JSON.stringify(oldestFirst));
    expect(parsed.exceedsLibraryLimit).toBe(true);
    expect(parsed.items).toHaveLength(LIMITS.MAX_LIBRARY_EXCERPTS);
    expect(parsed.items[0]!.text).toBe('Post 2');
    expect(parsed.items.at(-1)!.text).toBe(`Post ${over - 1}`);

    // The same rule applies when an existing library leaves room for only part of a file.
    const nearlyFull = workspaceReducer(createInitialWorkspaceState(), {
      type: 'BULK_ADD_EXCERPTS',
      items: Array.from({ length: LIMITS.MAX_LIBRARY_EXCERPTS - 1 }, (_, i) => ({ text: `Kept ${i}` })),
    });
    const full = workspaceReducer(nearlyFull, {
      type: 'BULK_ADD_EXCERPTS',
      items: [{ text: 'Oldest', suppliedDate: '2011-01-01' }, { text: 'Newest', suppliedDate: '2025-01-01' }],
    });
    expect(full.excerpts).toHaveLength(LIMITS.MAX_LIBRARY_EXCERPTS);
    expect(full.excerpts.at(-1)!.text).toBe('Newest');
  });

  it('never leaves half an emoji when it trims a long post', () => {
    const [text] = texts(JSON.stringify([{ text: 'x'.repeat(LIMITS.MAX_EXCERPT_CHARS - 1) + '😀 tail' }]));
    expect(text).toBe('x'.repeat(LIMITS.MAX_EXCERPT_CHARS - 1));
  });
});

describe('normalizeImportedDate', () => {
  const zone = process.env.TZ;
  afterEach(() => {
    if (zone === undefined) delete process.env.TZ;
    else process.env.TZ = zone;
  });

  it.each(['Pacific/Auckland', 'America/Los_Angeles', 'UTC'])('keeps the calendar date as written when it carries no zone (%s)', (tz) => {
    process.env.TZ = tz;
    expect(new Date().getTimezoneOffset() === 0).toBe(tz === 'UTC');
    expect(normalizeImportedDate('09/30/2025')).toBe('2025-09-30');
    expect(normalizeImportedDate('Sep 30, 2025, 11:45 pm')).toBe('2025-09-30');
    expect(normalizeImportedDate('30 September 2025 00:10')).toBe('2025-09-30');
    expect(normalizeImportedDate('Tue Sep 30 14:22:01 +0000 2025')).toBe('2025-09-30');
    expect(normalizeImportedDate('Tue, 30 Sep 2025 23:30:00 GMT')).toBe('2025-09-30');
    expect(normalizeImportedDate(1759233600)).toBe('2025-09-30');
    expect(normalizeImportedDate('1759233600.0')).toBe('2025-09-30');
    expect(normalizeImportedDate('2025')).toBe('2025');
    expect(normalizeImportedDate(2025)).toBe('2025');
  });

  it.each(['2025-13-45', '2025-02-30', '2025-00', '2019-20', '31 Feb 2025', 'Since 2019', 'Post 5', 'Room 2019', ''])(
    'rejects %j rather than inventing a date',
    (raw) => {
      expect(normalizeImportedDate(raw)).toBe('');
    },
  );
});

describe('decodeTextFile', () => {
  const post = 'Café in Zürich – “naïve” résumé';
  const windows1252 = Uint8Array.from([...'Café in Zürich'].map((c) => c.charCodeAt(0)));

  it('reads UTF-8, UTF-16 and Windows-1252 files', () => {
    const utf16 = new Uint8Array(new Uint16Array([0xfeff, ...[...post].map((c) => c.charCodeAt(0))]).buffer);
    const swapped = utf16.map((_, i) => utf16[i ^ 1]!);
    expect(decodeTextFile(new TextEncoder().encode(post))).toBe(post);
    expect(decodeTextFile(new TextEncoder().encode('\uFEFF' + post))).toBe(post);
    expect(decodeTextFile(utf16)).toBe(post);
    expect(decodeTextFile(swapped)).toBe(post);
    expect(decodeTextFile(windows1252)).toBe('Café in Zürich');
  });

  it('does not misread a whole UTF-8 file because one character is damaged', () => {
    const cut = new TextEncoder().encode(post + ' é').slice(0, -1);
    expect(decodeTextFile(cut)).toBe(post + ' \uFFFD');
  });
});
