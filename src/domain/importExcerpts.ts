import { clipPost, keepNewest, postKey } from './text';
import { LIMITS } from './types';

export interface ImportedExcerptDraft {
  readonly text: string;
  readonly suppliedDate: string;
  readonly localLabel: string;
  readonly selected: boolean;
}

export interface BulkImportResult {
  readonly items: readonly ImportedExcerptDraft[];
  readonly format: 'oversaid' | 'reddit' | 'mastodon' | 'twitter' | 'json' | 'csv' | 'text';
  readonly skippedEmpty: number;
  readonly truncatedCount: number;
  readonly exceedsLibraryLimit?: boolean;
  readonly notice?: string;
}

const MONTHS: Record<string, string> = {
  jan: '01', january: '01',
  feb: '02', february: '02',
  mar: '03', march: '03',
  apr: '04', april: '04',
  may: '05',
  jun: '06', june: '06',
  jul: '07', july: '07',
  aug: '08', august: '08',
  sep: '09', sept: '09', september: '09',
  oct: '10', october: '10',
  nov: '11', november: '11',
  dec: '12', december: '12',
};

const DATE_WORD = /^(?:(?:mon|tues?|wed(?:nes)?|thu(?:rs?)?|fri|sat(?:ur)?|sun)(?:day)?|am|pm|z|t|gmt|utc|[ecmp][sd]t)$/i;
const TIME_WITH_ZONE = /\d{1,2}:\d{2}(?::\d{2}(?:\.\d+)?)?\s*(?:[ap]m\s*)?(?:(?:z|gmt|utc|[ecmp][sd]t)\b|[+-]\d{2}:?\d{2}\b)/i;

/** A real calendar date, or an empty string for one that cannot exist, such as 2025-02-30. */
function calendarDate(year: string, month: string, day?: string): string {
  const m = Number(month);
  if (m < 1 || m > 12) return '';
  if (day === undefined) return `${year}-${month}`;
  const daysInMonth = new Date(Date.UTC(Number(year), m, 0)).getUTCDate();
  return Number(day) >= 1 && Number(day) <= daysInMonth ? `${year}-${month}-${day.padStart(2, '0')}` : '';
}

// An optional weekday, then the date, then nothing or a time.
const DAY_MONTH_YEAR = /^(?:[A-Za-z]{3,9},?\s+)?(\d{1,2})\s+([A-Za-z]+),?\s+(\d{4})(?=$|[\s,])/;
const MONTH_DAY_YEAR = /^(?:[A-Za-z]{3,9},?\s+)?([A-Za-z]+)\s+(\d{1,2}),?\s+(\d{4})(?=$|[\s,])/;
const MONTH_YEAR = /^([A-Za-z]+)\s+(\d{4})$/;
const BARE_YEAR = /^(?:199\d|20\d{2})$/;

/** Dates written out in full: "2025-09-30", "2025-09", "30 Sep 2025", "Sep 30, 2025" or "Sep 2025", with or without a time. */
function writtenDate(s: string): string | null {
  if (BARE_YEAR.test(s)) return s;
  const iso = /^(\d{4})-(\d{2})(?:-(\d{2}))?(?!\d)/.exec(s);
  if (iso && (iso[3] || iso[0].length === s.length)) return calendarDate(iso[1]!, iso[2]!, iso[3]);

  const dmy = DAY_MONTH_YEAR.exec(s);
  if (dmy && MONTHS[dmy[2]!.toLowerCase()]) return calendarDate(dmy[3]!, MONTHS[dmy[2]!.toLowerCase()]!, dmy[1]!);
  const mdy = MONTH_DAY_YEAR.exec(s);
  if (mdy && MONTHS[mdy[1]!.toLowerCase()]) return calendarDate(mdy[3]!, MONTHS[mdy[1]!.toLowerCase()]!, mdy[2]!);
  const my = MONTH_YEAR.exec(s);
  if (my && MONTHS[my[1]!.toLowerCase()]) return calendarDate(my[2]!, MONTHS[my[1]!.toLowerCase()]!);
  return null;
}

/** Normalize arbitrary date strings, ISO dates, or Unix timestamps to YYYY-MM-DD, YYYY-MM or YYYY. */
export function normalizeImportedDate(raw: unknown): string {
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    if (BARE_YEAR.test(String(raw))) return String(raw);
    const ms = raw > 1e12 ? raw : raw * 1000;
    const d = new Date(ms);
    if (!Number.isNaN(d.getTime()) && d.getUTCFullYear() >= 1990 && d.getUTCFullYear() <= 2100) {
      return d.toISOString().slice(0, 10);
    }
    return '';
  }
  if (typeof raw !== 'string') return '';
  const s = raw.trim();
  if (!s) return '';
  if (/^\d{9,13}(?:\.\d+)?$/.test(s)) return normalizeImportedDate(Number(s));

  const written = writtenDate(s);
  if (written !== null) return written;

  // "Tue Sep 30 14:22:01 +0000 2025", "09/30/2025 23:10". Date.parse also reads "Post 5" as May 2001,
  // so every word must belong in a date and the year must be spelled out.
  if (!/(?<!\d)(?:19|20|21)\d{2}(?!\d)/.test(s)) return '';
  if ((s.match(/[A-Za-z]+/g) ?? []).some((word) => !MONTHS[word.toLowerCase()] && !DATE_WORD.test(word))) return '';
  const d = new Date(s);
  if (Number.isNaN(d.getTime())) return '';
  // Without a zone, Date.parse assumes local time. Read it back the same way to keep the day as written.
  const zoned = TIME_WITH_ZONE.test(s);
  const [year, month, day] = zoned
    ? [d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate()]
    : [d.getFullYear(), d.getMonth() + 1, d.getDate()];
  if (year < 1990 || year > 2100) return '';
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

const NAMED_ENTITIES: Record<string, string> = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ',
  lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”', ndash: '–', mdash: '—', hellip: '…',
};

/** Decodes each entity once, so text that already spelled out "&lt;" keeps it. */
function decodeEntities(text: string): string {
  return text.replace(/&(?:#(\d{1,7})|#x([\da-f]{1,6})|([a-z]{2,6}));/gi, (entity, dec, hex, name) => {
    if (name) return NAMED_ENTITIES[name.toLowerCase()] ?? entity;
    const code = dec ? Number(dec) : Number.parseInt(hex, 16);
    const isCharacter = code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff);
    return isCharacter ? String.fromCodePoint(code) : entity;
  });
}

function stripHtml(html: string): string {
  const text = html
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/p>\s*<p[^>]*>/gi, '\n\n')
    // A tag name starts with a letter, so "I <3 this" is text.
    .replace(/<\/?[a-z][^<>]*>|<!--[\s\S]*?-->/gi, '');
  return decodeEntities(text).replace(/\n{3,}/g, '\n\n').trim();
}

function finalizeItems(
  rawItems: Array<{ text: string; date?: unknown; label?: string; selected?: boolean }>,
  format: BulkImportResult['format'],
): BulkImportResult {
  const distinct: Array<ImportedExcerptDraft & { trimmed: boolean }> = [];
  const seen = new Set<string>();
  let skippedEmpty = 0;

  for (const raw of rawItems) {
    const cleaned = raw.text.replace(/\r\n/g, '\n').trim();
    if (!cleaned) {
      skippedEmpty += 1;
      continue;
    }
    const text = clipPost(cleaned);
    const key = postKey(text);
    if (seen.has(key)) continue;
    seen.add(key);
    distinct.push({
      text,
      suppliedDate: normalizeImportedDate(raw.date),
      localLabel: (raw.label ?? '').trim().slice(0, 80),
      selected: raw.selected ?? true,
      trimmed: text.length < cleaned.length,
    });
  }

  let truncatedCount = 0;
  const items = keepNewest(distinct, LIMITS.MAX_LIBRARY_EXCERPTS).map(({ trimmed, ...item }, i) => {
    if (trimmed) truncatedCount += 1;
    return { ...item, localLabel: item.localLabel || `Imported post ${i + 1}` };
  });
  return {
    items,
    format,
    skippedEmpty,
    truncatedCount,
    ...(distinct.length > items.length ? { exceedsLibraryLimit: true } : {}),
  };
}

type Delimiter = ',' | '\t' | ';';

/**
 * Splits CSV or TSV text into rows. A quote opens a quoted field only at the field's start and only when its
 * closing quote ends the field. Any other quote is part of the post, such as 5" or She said "hi".
 */
function parseCsvRows(raw: string, delimiter: Delimiter): string[][] {
  const rows: string[][] = [];
  const fieldEnd = new RegExp(`[${delimiter}\\r\\n]|$`, 'g');
  let row: string[] = [];
  let at = 0;

  const quotedField = (start: number): { text: string; end: number } | null => {
    let open = start;
    while (raw[open] === ' ') open += 1;
    if (raw[open] !== '"') return null;
    let text = '';
    for (let from = open + 1; ; ) {
      const quote = raw.indexOf('"', from);
      if (quote === -1) return null;
      text += raw.slice(from, quote);
      if (raw[quote + 1] === '"') {
        text += '"';
        from = quote + 2;
        continue;
      }
      let end = quote + 1;
      while (raw[end] === ' ') end += 1;
      const closes = end >= raw.length || raw[end] === delimiter || raw[end] === '\r' || raw[end] === '\n';
      return closes ? { text, end } : null;
    }
  };

  while (at < raw.length) {
    const quoted = quotedField(at);
    fieldEnd.lastIndex = quoted ? quoted.end : at;
    const end = fieldEnd.exec(raw)!.index;
    row.push(quoted ? quoted.text : raw.slice(at, end));
    at = end + 1;
    if (raw[end] === delimiter) {
      if (end + 1 === raw.length) row.push('');
      continue;
    }
    if (raw[end] === '\r' && raw[end + 1] === '\n') at += 1;
    rows.push(row);
    row = [];
  }
  if (row.length > 0) rows.push(row);
  return rows;
}

function hasPublicAudience(record: Record<string, unknown>): boolean {
  return [record.to, record.cc].flat().some(id =>
    id === 'https://www.w3.org/ns/activitystreams#Public' || id === 'as:Public' || id === 'Public');
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === 'object' && !Array.isArray(value);

/** Readers see a post's title and the text below it. Reddit's placeholders for deleted text aren't the writer's words. */
function titledText(title: unknown, body: string): string {
  const own = /^\s*\[(?:deleted|removed)\]\s*$/i.test(body) ? '' : body.trim();
  const heading = typeof title === 'string' ? title.trim() : '';
  // Some exports fill in the first line of a post as its title.
  return own.startsWith(heading) ? own : [heading, own].filter(Boolean).join('\n');
}

const isPublicVisibility = (value: unknown): boolean =>
  typeof value === 'string' && ['public', 'unlisted'].includes(value.trim().toLowerCase());

/** Written for followers, a group or one person rather than for everyone. */
function isLimited(record: Record<string, unknown>): boolean {
  return (('to' in record || 'cc' in record || record.type === 'Note') && !hasPublicAudience(record)) ||
    ('visibility' in record && !isPublicVisibility(record.visibility)) ||
    'recipientId' in record || 'recipient_id' in record;
}

function isRepost(tweet: Record<string, unknown>, text: string): boolean {
  return Boolean(tweet.retweeted_status || tweet.retweeted_status_id || tweet.retweeted_status_id_str) ||
    (Array.isArray(tweet.referenced_tweets) && tweet.referenced_tweets.some(ref => ref?.type === 'retweeted')) ||
    /^\s*RT\s+@[\w]+:/i.test(text);
}

function tryParseJsonImport(rawText: string): BulkImportResult | null {
  let candidate = rawText.trim();
  // Handle X / Twitter archive `window.YTD.tweets.part0 = [...]` wrapper.
  const twitterWrapper = /^window\.YTD\.tweets?\.part\d+\s*=\s*/i;
  const isTwitterJs = twitterWrapper.test(candidate);
  if (isTwitterJs) {
    candidate = candidate.replace(twitterWrapper, '').replace(/;\s*$/, '');
  }
  if (!candidate.startsWith('{') && !candidate.startsWith('[')) return null;

  let parsed: unknown;
  try {
    parsed = JSON.parse(candidate);
  } catch {
    // Support line-delimited JSON (NDJSON / JSONL) exports such as Reddit Arctic Shift or Bluesky dumps.
    const lines = candidate.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    if (lines.length >= 2 && lines[0]!.startsWith('{') && lines.every((l) => l.startsWith('{'))) {
      const items: unknown[] = [];
      for (const line of lines) {
        try {
          items.push(JSON.parse(line));
        } catch {
          return null;
        }
      }
      return parseJsonArray(items, false);
    }
    return null;
  }

  // 1. Oversaid library format: { version: 1, aliases: [...] }
  if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
    const obj = parsed as Record<string, unknown>;
    if (obj.version === 1 && Array.isArray(obj.aliases)) {
      const activeId = typeof obj.activeAliasId === 'string' ? obj.activeAliasId : '';
      const aliases = obj.aliases.filter(isRecord);
      const active = aliases.find((a) => a.id === activeId) ?? aliases[0];
      const writings = Array.isArray(active?.writings) ? active.writings : [];
      // Posts of different aliases are never mixed, so point to the import that keeps them apart.
      const others = aliases.filter((a) => a !== active && Array.isArray(a.writings) && a.writings.length > 0).length;
      const result = finalizeItems(
        writings
          .filter((w): w is Record<string, unknown> => Boolean(w && typeof w === 'object'))
          .map((w) => ({
            text: typeof w.text === 'string' ? w.text : '',
            date: w.suppliedDate,
            label: typeof w.localLabel === 'string' ? w.localLabel : undefined,
            selected: !w.excluded,
          })),
        'oversaid',
      );
      return others === 0 ? result : {
        ...result,
        notice: `This file has ${others} more ${others === 1 ? 'alias' : 'aliases'} with posts. ` +
          'Use Import library (.json) in the alias menu to restore every alias.',
      };
    }

    // 2. Mastodon outbox.json: { orderedItems: [{ object: { content, published } }] }
    if (Array.isArray(obj.orderedItems)) {
      const posts: Array<{ text: string; date?: unknown; label?: string }> = [];
      let skippedAudience = 0;
      for (const entry of obj.orderedItems) {
        if (!entry || typeof entry !== 'object') continue;
        const e = entry as Record<string, unknown>;
        const target = e.object && typeof e.object === 'object' ? (e.object as Record<string, unknown>) : e;
        if (e.object && e.type && e.type !== 'Create') continue;
        const content = typeof target.content === 'string' ? stripHtml(target.content) : '';
        if (!content) continue;
        const audience = 'to' in target || 'cc' in target ? target : e;
        if (!hasPublicAudience(audience) || (('to' in e || 'cc' in e) && !hasPublicAudience(e))) {
          skippedAudience++;
          continue;
        }
        // Everyone sees the content warning, often before the post itself.
        const warning = typeof target.summary === 'string' ? target.summary.trim() : '';
        posts.push({
          text: [warning, content].filter(Boolean).join('\n\n'),
          date: target.published ?? e.published,
          label: 'Mastodon post',
        });
      }
      const result = finalizeItems(posts, 'mastodon');
      return skippedAudience ? { ...result, notice: `Skipped ${skippedAudience} without a public audience.` } : result;
    }

    // 3. Reddit / generic wrapped objects ({ posts: [...], comments: [...], items: [...], records: [...] })
    const writing = [obj.posts, obj.comments].filter((list) => Array.isArray(list));
    const list = writing.length > 0 ? writing.flat() : [obj.items, obj.data, obj.records].find((value) => Array.isArray(value));
    // A single JSONL record is also a valid JSON document.
    return parseJsonArray(list ?? [obj], isTwitterJs);
  }

  return parseJsonArray(parsed as unknown[], isTwitterJs);
}

function parseJsonArray(arr: unknown[], isTwitterJs: boolean): BulkImportResult {
  let detectedFormat: BulkImportResult['format'] = isTwitterJs ? 'twitter' : 'json';
  const rows: Array<{ text: string; date?: unknown; label?: string; selected?: boolean }> = [];
  let skippedAudience = 0;
  let skippedReposts = 0;

  for (const item of arr) {
    if (typeof item === 'string') {
      rows.push({ text: item });
      continue;
    }
    if (!isRecord(item)) continue;
    // Bluesky keeps the post itself under "value".
    const rec = isRecord(item.value) && typeof item.value.text === 'string' ? item.value : item;
    if ([item, rec].some(isLimited)) {
      skippedAudience++;
      continue;
    }

    // Only X names fields like these. It writes "&" as an entity and may shorten "text" next to "full_text".
    const xText = typeof rec.full_text === 'string' ? rec.full_text
      : 'edit_history_tweet_ids' in rec && typeof rec.text === 'string' ? rec.text : '';

    // Twitter / X archive item: { tweet: { full_text, created_at } }
    const nestedTweet = rec.tweet && typeof rec.tweet === 'object' && !Array.isArray(rec.tweet);
    if (nestedTweet || isTwitterJs || 'referenced_tweets' in rec || 'retweeted_status' in rec || 'retweeted_status_id' in rec ||
        'retweeted_status_id_str' in rec || (xText && isRepost(rec, xText))) {
      detectedFormat = 'twitter';
      const tw = nestedTweet ? rec.tweet as Record<string, unknown> : rec;
      const text = typeof tw.full_text === 'string' ? tw.full_text : typeof tw.text === 'string' ? tw.text : '';
      if (isRepost(tw, text)) { skippedReposts++; continue; }
      rows.push({ text: decodeEntities(text), date: tw.created_at, label: 'Post' });
      continue;
    }

    // Reddit item: { body } or { title, selftext } + created_utc
    if ('body' in rec || 'selftext' in rec || 'subreddit' in rec) {
      detectedFormat = 'reddit';
      const field = (name: string) => (typeof rec[name] === 'string' ? decodeEntities(rec[name]) : '');
      const text = titledText(field('title'), field('body') || field('selftext'));
      const sub = typeof rec.subreddit === 'string' && rec.subreddit ? `r/${rec.subreddit}` : 'Reddit post';
      rows.push({ text, date: rec.created_utc ?? rec.date ?? rec.created_at, label: sub });
      continue;
    }

    const rawText =
      decodeEntities(xText) ||
      (typeof rec.text === 'string' ? rec.text : '') ||
      (typeof rec.content === 'string' ? stripHtml(rec.content) : '') ||
      (typeof rec.post === 'string' ? rec.post : '') ||
      (typeof rec.message === 'string' ? rec.message : '');

    rows.push({
      text: rawText.trim() ? titledText(rec.title, rawText) : '',
      date: rec.suppliedDate ?? rec.date ?? rec.created_at ?? rec.createdAt ?? rec.created_utc ?? rec.published ?? rec.timestamp,
      label: typeof rec.localLabel === 'string' ? rec.localLabel : typeof rec.label === 'string' ? rec.label : undefined,
      selected: typeof rec.excluded === 'boolean' ? !rec.excluded : typeof rec.selected === 'boolean' ? rec.selected : true,
    });
  }

  const result = finalizeItems(rows, detectedFormat);
  const notice = [skippedAudience && `Skipped ${skippedAudience} without a public audience.`,
    skippedReposts && `Skipped ${skippedReposts} ${skippedReposts === 1 ? 'repost' : 'reposts'}.`].filter(Boolean).join(' ');
  return notice ? { ...result, notice } : result;
}

const TEXT_COLUMN = /^(?:text|body|post|content|selftext|full[_ ]text|message|comment|excerpt|tweet|caption|(?:post|tweet|comment)[_ ]text)$/;
const DATE_COLUMN = /^(?:date|supplied_?date|created|created_?at|created_utc|timestamp|published|published_?at|posted|posted[_ ]?at|time)$/;
const LABEL_COLUMN = /^(?:label|local_?label|subreddit|source)$/;
const OTHER_COLUMN = /^(?:id|title|url|link|permalink|author|user|username|handle|likes|replies|reposts|retweets|score|visibility|to|cc)$/;
/** Only a message has a recipient, and Reddit's chats have a channel. */
const PRIVATE_COLUMN = /^(?:recipient_?id|recipients?|channel_url|conversation_type)$/;

function csvDelimiter(firstLine: string, isCsvFile: boolean): Delimiter | null {
  if (firstLine.includes('\t')) return '\t';
  const commas = firstLine.split(',').length;
  // Excel separates with semicolons wherever the comma is the decimal mark. In a paste they are punctuation.
  if (isCsvFile && firstLine.split(';').length > commas) return ';';
  return commas > 1 ? ',' : null;
}

function tryParseCsvImport(rawText: string, filename = ''): BulkImportResult | null {
  // A tab at the very start is an empty first cell, not blank space.
  const table = rawText.replace(/^\uFEFF?(?:[^\S\t]*\r?\n)*/, '').trimEnd();
  const isCsvFile = /\.(?:csv|tsv)$/i.test(filename);
  const delimiter = csvDelimiter(table.split(/\r?\n/, 1)[0] ?? '', isCsvFile);
  if (!delimiter && !isCsvFile) return null;

  const rows = parseCsvRows(table, delimiter ?? ',').filter((r) => r.some((cell) => cell.trim().length > 0));
  if (!rows.length) return finalizeItems([], 'csv');

  const header = rows[0]!.map((h) => h.trim().toLowerCase());
  const known = header.map((h) => [TEXT_COLUMN, DATE_COLUMN, LABEL_COLUMN, OTHER_COLUMN, PRIVATE_COLUMN].some((column) => column.test(h)));
  const knownCount = known.filter(Boolean).length;
  const namedTextCol = header.findIndex((h) => TEXT_COLUMN.test(h));
  if (!isCsvFile) {
    // Pasted prose can start "Like, comment, share". A pasted table names at least two columns and fills every row.
    const isTable = delimiter === '\t' || (knownCount >= 2 && rows.slice(1).every((r) => r.length >= header.length));
    if (namedTextCol < 0 || !isTable || !header.every((h) => /^[\p{L}\p{N}_#/ -]{0,30}$/u.test(h))) return null;
  } else if (!delimiter && namedTextCol < 0) {
    return null;
  }

  const hasHeader = knownCount > 0;
  const dataRows = hasHeader ? rows.slice(1) : rows;
  // Without a column name to go by, the posts are in the column that holds the most text.
  const length = (col: number) => (hasHeader && known[col] ? -1 : dataRows.reduce((sum, r) => sum + (r[col]?.length ?? 0), 0));
  const textCol = namedTextCol >= 0 ? namedTextCol
    : header.reduce((longest, _, col) => (length(col) > length(longest) ? col : longest), 0);
  const dateCol = header.findIndex((h) => DATE_COLUMN.test(h));
  const labelCol = header.findIndex((h) => LABEL_COLUMN.test(h));
  const titleCol = header.indexOf('title');

  const visibility = header.indexOf('visibility');
  const isPrivate = header.some((h) => PRIVATE_COLUMN.test(h));
  const audiences = header.flatMap((h, i) => h === 'to' || h === 'cc' ? [i] : []);
  const publicRows = dataRows.filter(cols => {
    if (isPrivate) return false;
    if (visibility >= 0 && !isPublicVisibility(cols[visibility])) return false;
    if (!audiences.length) return true;
    const ids = audiences.flatMap(i => (cols[i] ?? '').split(/[\s,;"\[\]]+/));
    return hasPublicAudience({ to: ids });
  });
  const result = finalizeItems(
    publicRows.map((cols) => {
      // Unquoted commas in the last column split a post into extra cells.
      const text = textCol === header.length - 1 && cols.length > header.length
        ? cols.slice(textCol).join(delimiter ?? ',')
        : cols[textCol] ?? '';
      return {
        text: titledText(cols[titleCol], text),
        date: dateCol >= 0 ? cols[dateCol] : '',
        label: labelCol >= 0 ? cols[labelCol] : undefined,
      };
    }),
    'csv',
  );
  const skipped = dataRows.length - publicRows.length;
  return skipped ? { ...result, notice: `Skipped ${skipped} without a public audience.` } : result;
}

const ISO_TIME = String.raw`(?:[ T](?:\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?: ?(?:Z|UTC|GMT|[+-]\d{2}:?\d{2})(?![a-z]))?|\d{1,2}:\d{2} ?[ap]m\b))?`;
const TYPED_DATE = String.raw`\[?(\d{4}-\d{2}-\d{2}(?!\d)${ISO_TIME}|\d{4}-\d{2}(?!-?\d)|[a-z]{3,9}\s+\d{1,2},?\s+\d{4}|\d{1,2}\s+[a-z]{3,9},?\s+\d{4}|[a-z]{3,9}\s+\d{4})\]?`;
const DATED_POST = new RegExp(`^${TYPED_DATE}([\\s:|–—-]+)(\\S[\\s\\S]*)$`, 'i');
const DATE_ALONE = new RegExp(`^${TYPED_DATE}:?$`, 'i');

function parsePlainTextImport(rawText: string): BulkImportResult {
  const normalized = rawText.replace(/\r\n/g, '\n').trim();
  if (!normalized) return { items: [], format: 'text', skippedEmpty: 0, truncatedCount: 0 };

  // Prefer blank-line paragraph blocks; fall back to individual non-empty lines if the paste has no blank lines.
  const blocks = /\n\s*\n/.test(normalized)
    ? normalized.split(/\n\s*\n+/)
    : normalized.split('\n').filter((line) => line.trim());

  const items: Array<{ text: string; date: string }> = [];
  let dateAbove = '';
  blocks.forEach((block, i) => {
    const text = block.trim();
    const alone = DATE_ALONE.exec(text)?.[1];
    if (alone && writtenDate(alone) && i < blocks.length - 1) {
      dateAbove = alone;
      return;
    }
    const [, date = '', gap, rest = ''] = DATED_POST.exec(text) ?? [];
    // One space after "May 5, 2020" is ordinary prose. After "2020-05-05" or "[May 5, 2020]" it isn't.
    const setApart = gap !== ' ' || /^(?:\[|\d{4}-\d{2}-\d{2})/.test(text);
    // "Since 2019: …" and "Room 1234 - …" have the shape of a date without being one.
    items.push(date && setApart && writtenDate(date) ? { text: rest, date } : { text, date: dateAbove });
    dateAbove = '';
  });

  return finalizeItems(items, 'text');
}

/** Reads a saved export as text. Spreadsheets on Windows still write UTF-16 and Windows-1252. */
export function decodeTextFile(data: ArrayBuffer | Uint8Array): string {
  const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
  const decode = (encoding: string, fatal = false) => new TextDecoder(encoding, { fatal }).decode(bytes);
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return decode('utf-16le');
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return decode('utf-16be');
  try {
    return decode('utf-8', true);
  } catch {
    // One damaged character must not garble a whole UTF-8 file, so compare what was readable with what wasn't.
    const text = decode('utf-8');
    const unreadable = text.split('\uFFFD').length - 1;
    const readable = (text.match(/[^\x00-\x7F]/g)?.length ?? 0) - unreadable;
    return readable >= unreadable ? text : decode('windows-1252');
  }
}

/**
 * Parses bulk earlier posts strictly on-device from Oversaid JSON, Reddit/Mastodon/X archives,
 * generic JSON, CSV/TSV, or plain text (one post per paragraph or line).
 */
export function parseBulkExcerpts(rawText: string, filename = ''): BulkImportResult {
  const fromJson = tryParseJsonImport(rawText);
  if (fromJson) return fromJson;
  if (/\.(json|jsonl|ndjson|js)$/i.test(filename) || /^\s*(?:window\.YTD\.|\{|\[\s*["{\]])/.test(rawText)) {
    return { ...finalizeItems([], 'json'), notice: 'This archive could not be read as a supported post export.' };
  }

  const fromCsv = tryParseCsvImport(rawText, filename);
  if (fromCsv) return fromCsv;

  return parsePlainTextImport(rawText);
}
