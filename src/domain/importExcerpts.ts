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

/** Normalize arbitrary date strings, ISO dates, or Unix timestamps to YYYY-MM-DD or YYYY-MM. */
export function normalizeImportedDate(raw: unknown): string {
  if (typeof raw === 'number' && Number.isFinite(raw)) {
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

  const isoDay = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
  if (isoDay) return `${isoDay[1]}-${isoDay[2]}-${isoDay[3]}`;

  const isoMonth = /^(\d{4})-(\d{2})$/.exec(s);
  if (isoMonth) return `${isoMonth[1]}-${isoMonth[2]}`;

  if (/^\d{9,13}$/.test(s)) {
    return normalizeImportedDate(Number(s));
  }

  // "30 Sep 2025" or "Sep 30, 2025" or "Sep 2025"
  const dmy = /^(\d{1,2})\s+([A-Za-z]+),?\s+(\d{4})$/.exec(s);
  if (dmy && MONTHS[dmy[2]!.toLowerCase()]) {
    return `${dmy[3]}-${MONTHS[dmy[2]!.toLowerCase()]}-${dmy[1]!.padStart(2, '0')}`;
  }
  const mdy = /^([A-Za-z]+)\s+(\d{1,2}),?\s+(\d{4})$/.exec(s);
  if (mdy && MONTHS[mdy[1]!.toLowerCase()]) {
    return `${mdy[3]}-${MONTHS[mdy[1]!.toLowerCase()]}-${mdy[2]!.padStart(2, '0')}`;
  }
  const my = /^([A-Za-z]+)\s+(\d{4})$/.exec(s);
  if (my && MONTHS[my[1]!.toLowerCase()]) {
    return `${my[2]}-${MONTHS[my[1]!.toLowerCase()]}`;
  }

  // Twitter / RFC-2822 / JS Date fallback (e.g. "Tue Sep 30 14:22:01 +0000 2025")
  const parsed = Date.parse(s);
  if (!Number.isNaN(parsed)) {
    const d = new Date(parsed);
    if (d.getUTCFullYear() >= 1990 && d.getUTCFullYear() <= 2100) {
      return d.toISOString().slice(0, 10);
    }
  }
  return '';
}

function stripHtml(html: string): string {
  return html
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/p>\s*<p[^>]*>/gi, '\n\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function finalizeItems(
  rawItems: Array<{ text: string; date?: unknown; label?: string; selected?: boolean }>,
  format: BulkImportResult['format'],
): BulkImportResult {
  const items: ImportedExcerptDraft[] = [];
  const seen = new Set<string>();
  let skippedEmpty = 0;
  let truncatedCount = 0;

  for (const raw of rawItems) {
    const cleaned = raw.text.replace(/\r\n/g, '\n').trim();
    if (!cleaned) {
      skippedEmpty += 1;
      continue;
    }
    const clipped =
      cleaned.length > LIMITS.MAX_EXCERPT_CHARS
        ? cleaned.slice(0, LIMITS.MAX_EXCERPT_CHARS)
        : cleaned;
    const key = clipped.trim().toLowerCase().replace(/\s+/g, ' ');
    if (seen.has(key)) continue;
    if (items.length === LIMITS.MAX_LIBRARY_EXCERPTS) {
      return { items, format, skippedEmpty, truncatedCount, exceedsLibraryLimit: true };
    }
    seen.add(key);
    if (clipped.length < cleaned.length) truncatedCount += 1;

    items.push({
      text: clipped,
      suppliedDate: normalizeImportedDate(raw.date),
      localLabel: (raw.label ?? '').trim().slice(0, 80) || `Imported post ${items.length + 1}`,
      selected: raw.selected ?? true,
    });
  }

  return { items, format, skippedEmpty, truncatedCount };
}

function parseCsvRows(raw: string, delimiter: ',' | '\t'): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < raw.length; i += 1) {
    const ch = raw[i]!;
    if (inQuotes) {
      if (ch === '"' && raw[i + 1] === '"') {
        field += '"';
        i += 1;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        field += ch;
      }
      continue;
    }
    if (ch === '"') {
      inQuotes = true;
    } else if (ch === delimiter) {
      row.push(field);
      field = '';
    } else if (ch === '\r') {
      if (raw[i + 1] === '\n') i += 1;
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else if (ch === '\n') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

function hasPublicAudience(record: Record<string, unknown>): boolean {
  return [record.to, record.cc].flat().some(id =>
    id === 'https://www.w3.org/ns/activitystreams#Public' || id === 'as:Public' || id === 'Public');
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
      const active =
        (obj.aliases as Array<Record<string, unknown>>).find((a) => a && a.id === activeId) ??
        (obj.aliases[0] as Record<string, unknown> | undefined);
      const writings = Array.isArray(active?.writings) ? active.writings : [];
      return finalizeItems(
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
        posts.push({
          text: content,
          date: target.published ?? e.published,
          label: typeof target.summary === 'string' && target.summary.trim() ? target.summary : 'Mastodon post',
        });
      }
      const result = finalizeItems(posts, 'mastodon');
      return skippedAudience ? { ...result, notice: `Skipped ${skippedAudience} without a public audience.` } : result;
    }

    // 3. Reddit / generic wrapped objects ({ posts: [...], comments: [...], items: [...] })
    const list =
      (Array.isArray(obj.posts) ? obj.posts : null) ??
      (Array.isArray(obj.comments) ? obj.comments : null) ??
      (Array.isArray(obj.items) ? obj.items : null) ??
      (Array.isArray(obj.data) ? obj.data : null);
    if (list) {
      return parseJsonArray(list, isTwitterJs);
    }
    // A single JSONL record is also a valid JSON document.
    return parseJsonArray([obj], isTwitterJs);
  }

  if (Array.isArray(parsed)) {
    return parseJsonArray(parsed, isTwitterJs);
  }
  return null;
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
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const rec = item as Record<string, unknown>;
    if ((('to' in rec || 'cc' in rec || rec.type === 'Note') && !hasPublicAudience(rec)) ||
        ('visibility' in rec && rec.visibility !== 'public' && rec.visibility !== 'unlisted') ||
        'recipientId' in rec || 'recipient_id' in rec) {
      skippedAudience++;
      continue;
    }

    // Twitter / X archive item: { tweet: { full_text, created_at } }
    const nestedTweet = rec.tweet && typeof rec.tweet === 'object' && !Array.isArray(rec.tweet);
    if (nestedTweet || isTwitterJs || 'referenced_tweets' in rec || 'retweeted_status' in rec || 'retweeted_status_id' in rec ||
        'retweeted_status_id_str' in rec || (typeof rec.full_text === 'string' && isRepost(rec, rec.full_text))) {
      detectedFormat = 'twitter';
      const tw = nestedTweet ? rec.tweet as Record<string, unknown> : rec;
      const text = typeof tw.full_text === 'string' ? tw.full_text : typeof tw.text === 'string' ? tw.text : '';
      if (isRepost(tw, text)) { skippedReposts++; continue; }
      rows.push({ text, date: tw.created_at, label: 'Post' });
      continue;
    }

    // Reddit item: { body } or { title, selftext } + created_utc
    if ('body' in rec || 'selftext' in rec || 'subreddit' in rec) {
      detectedFormat = 'reddit';
      const body = typeof rec.body === 'string' ? rec.body : '';
      const title = typeof rec.title === 'string' ? rec.title : '';
      const self = typeof rec.selftext === 'string' ? rec.selftext : '';
      const text = body || [title, self].filter(Boolean).join('\n').trim();
      const sub = typeof rec.subreddit === 'string' && rec.subreddit ? `r/${rec.subreddit}` : 'Reddit post';
      rows.push({ text, date: rec.created_utc ?? rec.date ?? rec.created_at, label: sub });
      continue;
    }

    const rawText =
      (typeof rec.text === 'string' ? rec.text : '') ||
      (typeof rec.full_text === 'string' ? rec.full_text : '') ||
      (typeof rec.content === 'string' ? stripHtml(rec.content) : '') ||
      (typeof rec.post === 'string' ? rec.post : '') ||
      (typeof rec.message === 'string' ? rec.message : '');

    rows.push({
      text: rawText,
      date: rec.suppliedDate ?? rec.date ?? rec.created_at ?? rec.createdAt ?? rec.published ?? rec.timestamp,
      label: typeof rec.localLabel === 'string' ? rec.localLabel : typeof rec.label === 'string' ? rec.label : undefined,
      selected: typeof rec.excluded === 'boolean' ? !rec.excluded : typeof rec.selected === 'boolean' ? rec.selected : true,
    });
  }

  const result = finalizeItems(rows, detectedFormat);
  const notice = [skippedAudience && `Skipped ${skippedAudience} without a public audience.`,
    skippedReposts && `Skipped ${skippedReposts} ${skippedReposts === 1 ? 'repost' : 'reposts'}.`].filter(Boolean).join(' ');
  return notice ? { ...result, notice } : result;
}

function tryParseCsvImport(rawText: string, filename = ''): BulkImportResult | null {
  const trimmed = rawText.trim();
  const isCsvExt = /\.(?:csv|tsv)$/i.test(filename);
  const firstLine = trimmed.split(/\r?\n/, 1)[0] ?? '';
  const delimiter: ',' | '\t' | null =
    firstLine.includes('\t') ? '\t' : firstLine.includes(',') ? ',' : null;
  if (!delimiter && !isCsvExt) return null;

  const rows = parseCsvRows(trimmed, delimiter ?? ',').filter((r) => r.some((cell) => cell.trim().length > 0));
  if (!rows.length) return finalizeItems([], 'csv');

  const header = rows[0]!.map((h) => h.trim().toLowerCase());
  const textCol = header.findIndex((h) =>
    /^(?:text|body|post|content|selftext|full_text|message|comment|excerpt)$/.test(h),
  );
  if (textCol < 0 && !isCsvExt) return null;
  if (!delimiter && textCol < 0) return null;
  const resolvedTextCol = textCol >= 0 ? textCol : header.length - 1;
  const dateCol = header.findIndex((h) =>
    /^(?:date|supplieddate|supplied_date|created|created_at|created_utc|timestamp|published|time)$/.test(h),
  );
  const labelCol = header.findIndex((h) => /^(?:label|locallabel|subreddit|title|source)$/.test(h));
  const dataRows = textCol >= 0 ? rows.slice(1) : rows;

  const visibility = header.indexOf('visibility');
  const recipients = header.some(h => /^(?:recipient_?id|recipient|recipients)$/.test(h));
  const audiences = header.flatMap((h, i) => h === 'to' || h === 'cc' ? [i] : []);
  const publicRows = dataRows.filter(cols => {
    if (recipients) return false;
    if (visibility >= 0 && !['public', 'unlisted'].includes(cols[visibility]?.trim().toLowerCase() ?? '')) return false;
    if (!audiences.length) return true;
    const ids = audiences.flatMap(i => (cols[i] ?? '').split(/[\s,;"\[\]]+/));
    return hasPublicAudience({ to: ids });
  });
  const result = finalizeItems(
    publicRows.map((cols) => ({
      text: cols[resolvedTextCol] ?? '',
      date: dateCol >= 0 ? cols[dateCol] : '',
      label: labelCol >= 0 ? cols[labelCol] : undefined,
    })),
    'csv',
  );
  const skipped = dataRows.length - publicRows.length;
  return skipped ? { ...result, notice: `Skipped ${skipped} without a public audience.` } : result;
}

const LEADING_DATE_PREFIX =
  /^(?:\[)?(\d{4}-\d{2}(?:-\d{2})?|(?:[A-Za-z]{3,9}\s+\d{1,2},?\s+\d{4})|(?:\d{1,2}\s+[A-Za-z]{3,9},?\s+\d{4})|(?:[A-Za-z]{3,9}\s+\d{4}))(?:\])?\s*(?:[:|\-–—]\s*|\t+|\s{2,})([\s\S]+)$/;

function parsePlainTextImport(rawText: string): BulkImportResult {
  const normalized = rawText.replace(/\r\n/g, '\n').trim();
  if (!normalized) return { items: [], format: 'text', skippedEmpty: 0, truncatedCount: 0 };

  // Prefer blank-line paragraph blocks; fall back to individual non-empty lines if the paste has no blank lines.
  const blocks = /\n\s*\n/.test(normalized)
    ? normalized.split(/\n\s*\n+/)
    : normalized.split('\n');

  const items = blocks.map((block) => {
    const clean = block.trim();
    const prefixed = LEADING_DATE_PREFIX.exec(clean);
    if (prefixed && prefixed[2]!.trim().length > 0) {
      return {
        text: prefixed[2]!.trim(),
        date: prefixed[1]!,
      };
    }
    return { text: clean, date: '' };
  });

  return finalizeItems(items, 'text');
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
