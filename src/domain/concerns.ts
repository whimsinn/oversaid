import { REVIEW_TOPICS, TOPIC_LABELS, type ReviewTopic } from './types';

export interface PrivateConcernLine {
  readonly id: string;
  readonly text: string;
  readonly topics: readonly ReviewTopic[];
  /** Local-only friendly heading (e.g. "Political party", "Job", "Name"). Never sent to cloud. */
  readonly displayLabel: string;
  /** Short lowercase chip label for the composer bar (e.g. "location", "job", "name", "party"). */
  readonly shortLabel: string;
}

const SHORT_TOPIC_LABELS: Record<ReviewTopic, string> = {
  employer: 'job',
  role_schedule: 'role',
  location: 'location',
  school: 'school',
  relationships: 'family',
  health: 'health',
  identity: 'name',
  finances_legal: 'finances',
  community_affiliation: 'group',
  favorite_color: 'color',
};

const TOPIC_LINE_CUES: Record<ReviewTopic, RegExp> = {
  location: /\b(address|street|lane|avenue|road|blvd|town|hometown|city|state|country|region|county|suburb|borough|metro|neighbou?rhood|location|my area|where i live|where i['’]?m from|live (?:in|on|at|near)|moved (?:to|into)|which (?:city|town|apartment|building|neighbou?rhood|street)|apartment|building|lobby|block|commute|transit|subway|train|tram|tramway|ferry|station|zip|postal|postcode|island|landmark|bridge|crossing|route)\b/i,
  employer: /\b(employer|workplace|company|work(?:ing)? (?:at|for)|where i work|who i work for|my work|firm|startup|agency|consultancy|office|factory|plant|yard|clinic|hospital|store|shop|restaurant|bank|press|mill|studio|lab|warehouse|depot|my job|job|boss|coworker|colleague|client|business|laid off|tax fraud)\b/i,
  role_schedule: /\b(role|job title|title|position|shift|schedule|rota|dispatch|coverage|hours|night shift|overnight|weekend|opening|closing|on-call|duty|duties|operator|coordinator|nurse|engineer|driver|supervisor|lead|billing|payroll)\b/i,
  school: /\b(school|college|university|campus|academy|prep|teacher|professor|advisor|adviser|faculty|department|student|grad|graduate|phd|doctoral|thesis|dissertation|class|grade|degree|major|tuition|dorm|varsity|coach)\b/i,
  relationships: /\b(relationship|relative|family|marriage|divorce|custody|spouse|husband|wife|ex-wife|ex-husband|my ex|fianc[eé]e?|partner|sibling|sister|brother|uncle|aunt|cousin|parent|parents|in-laws?|mother|mom|father|dad|child|children|daughter|son|kid|kids|boyfriend|girlfriend)\b/i,
  health: /\b(health|mental health|medical|medication|medicine|meds|prescription|prescribed|diagnosis|condition|chronic|treatment|therapy|therapist|psychiatr\w*|doctor|clinic|hospital\w*|er visit|surgery|dose|dosage|illness|disease|symptom|asthma|diabet\w*|insulin|chemo\w*|cancer|adhd|autism|depress\w*|anxiety|bipolar|ptsd|migraine|lithium|rash|pregnan\w*|disabilit\w*|injury)\b/i,
  identity: /\b(identity|real name|full name|my name|name|username|handle|account|profile|e-?mail|phone|phone number|website|blog|domain|social|dox\w*|who i am|contact|alias|pseudonym)\b/i,
  finances_legal: /\b(salary|pay|how much i make|compensation|bonus|equity|income|debt|mortgage|rent|loan|bankrupt\w*|tax|fraud|lawsuit|legal|lawyer|attorney|court|visa|green card|h1b|immigration|citizenship|nda|severance|contract|fine|hoa|audit|financ\w*|money|settlement|custody)\b/i,
  community_affiliation: /\b(political party|politics|political|party|who i vote for|greens|democrat\w*|republican\w*|labour|tory|libertarian|socialist|canvass\w*|vote|voting|church|mosque|synagogue|temple|religion|religious|faith|denomination|union|club|league|guild|choir|band|volunteer|nonprofit|charity|chapter|lodge|congregation|community|affiliation|group|forum|subreddit|fandom|organi[sz]ation)\b/i,
  favorite_color: /\b(?:favou?rite|preferred)\s+colou?r\b|\bcolou?r\b/i,
};

const PRIVACY_LINE_INTENT = /\b(?:privac\w*|private|anonymous|pseudonym|alias|recogniz\w*|recognis\w*|identif\w*|confidential|hide|reveal\w*|expos\w*|known|mention|keep\b[^.!?\n]{0,45}\b(?:out|private|broad|vague|general|secret|off|away|hidden|anonymous)|leave\b[^.!?\n]{0,45}\bout|stay\s+out|(?:do\s+not|don['’]?t|dont)\s+(?:want|share|mention|include|reveal|name|disclose|expose)|without\b[^.!?\n]{0,45}\b(?:finding|knowing|figuring\s+out|recogniz\w*|recognis\w*|identif\w*)|avoid\s+(?:sharing|revealing|disclosing|naming|mentioning|exposing)|protect\w*|omit|mask|redact|secret|dox\w*|connect\w*\s+(?:this|it|me)|trace)\b/i;

const TONE_ONLY_LINE = /^(?:i\s+)?(?:just|only)\s+want\s+(?:empathy|solidarity|to\s+vent|to\s+hear|advice|practical)|^(?:keep\s+it\s+(?:light|short|calm|neighborly|friendly|polite)|no\s+advice|do\s+not\s+turn\s+this|don['’]?t\s+(?:give|offer)\s+advice)/i;

function normalizeLine(raw: string): string {
  return raw.replace(/[‘’]/g, "'").replace(/[“”]/g, '"').trim();
}

/**
 * Infer matching ReviewTopic categories for a single private-concern line strictly on-device.
 * Pure tone/empathy lines without privacy intent return [].
 * Short bare category lines (e.g. "location", "political party", "my job", "real name") are accepted
 * when written in a concern list.
 */
export function inferLineTopics(rawLine: string, allowBareTopic = true): ReviewTopic[] {
  const line = normalizeLine(rawLine);
  if (!line || TONE_ONLY_LINE.test(line)) return [];

  const wordCount = line.split(/\s+/).filter(Boolean).length;
  const hasPrivacyIntent = PRIVACY_LINE_INTENT.test(line);
  const isShortItem = allowBareTopic && wordCount <= 5 && !/[?]/.test(line);
  if (!hasPrivacyIntent && !isShortItem) return [];

  const matched: ReviewTopic[] = [];
  for (const topic of REVIEW_TOPICS) {
    if (TOPIC_LINE_CUES[topic].test(line)) {
      matched.push(topic);
    }
  }

  // Prefer specific topics over generic "identity" unless the line explicitly mentions name/contact/handle/email/phone.
  if (matched.length > 1 && matched.includes('identity')) {
    const explicitIdentity = /\b(real name|full name|my name|\bname\b|username|handle|e-?mail|phone|website|blog|contact)\b/i.test(line);
    if (!explicitIdentity) {
      return matched.filter((t) => t !== 'identity');
    }
  }

  // If the line asks to hide "my job" (generic), prefer employer over role_schedule unless shift/schedule/title is named.
  if (matched.includes('employer') && matched.includes('role_schedule')) {
    const explicitScheduleOrTitle = /\b(title|shift|schedule|rota|hours|overnight|weekend|on-call|duty|duties|role|position|team|billing|payroll)\b/i.test(line);
    if (!explicitScheduleOrTitle) {
      return matched.filter((t) => t !== 'role_schedule');
    }
  }

  return matched;
}

/** Local-only friendly heading for a topic, refined by the writer's own phrasing (never sent to cloud). */
export function localTopicHeading(topic: ReviewTopic, sourceText = ''): string {
  const norm = normalizeLine(sourceText);
  if (topic === 'community_affiliation') {
    if (/\b(political|party|greens|democrat|republican|labour|tory|canvass|vote|voting|election)\b/i.test(norm)) {
      return 'Political party';
    }
    if (/\b(church|mosque|synagogue|temple|religion|religious|faith|parish|congregation)\b/i.test(norm)) {
      return 'Religion';
    }
    if (/\bunion\b/i.test(norm)) return 'Union';
  }
  if (topic === 'employer') {
    if (/\bjob\b/i.test(norm) && !/\bemployer|company|workplace\b/i.test(norm)) return 'Job';
  }
  if (topic === 'identity') {
    if (/\bname\b/i.test(norm) && !/\be-?mail|phone|handle|username|website|blog\b/i.test(norm)) return 'Name';
  }
  return TOPIC_LABELS[topic];
}

export function localTopicShortLabel(topic: ReviewTopic, sourceText = ''): string {
  const heading = localTopicHeading(topic, sourceText);
  if (heading === 'Political party') return 'party';
  if (heading === 'Religion') return 'religion';
  if (heading === 'Union') return 'union';
  if (heading === 'Job') return 'job';
  if (heading === 'Name') return 'name';
  return SHORT_TOPIC_LABELS[topic];
}

/**
 * Splits a writer's private note into individual concern lines for the inline concern editor
 * and maps each line locally to its monitored categories.
 */
export function parsePrivateConcernLines(privateNote: string): PrivateConcernLine[] {
  const rawLines = privateNote
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);

  if (rawLines.length === 0) return [];

  const allowBareTopic = rawLines.length > 1 || rawLines[0]!.split(/\s+/).length <= 5;
  return rawLines.map((text, index) => {
    const topics = inferLineTopics(text, allowBareTopic);
    const primary = topics[0];
    const headings = topics.map((t) => localTopicHeading(t, text));
    const displayLabel =
      headings.length === 0
        ? 'Note'
        : headings.length <= 3
          ? headings.join(' · ')
          : `${headings.slice(0, 2).join(' · ')} +${headings.length - 2}`;
    return {
      id: `concern_${index}`,
      text,
      topics,
      displayLabel,
      shortLabel: primary ? localTopicShortLabel(primary, text) : '',
    };
  });
}

/**
 * Derives all distinct monitored topics implied by the writer's private note and explicit keep-outs
 * strictly on-device, supporting up to all 10 ReviewTopics without dropping concerns #4+.
 */
export function inferTopicsFromPrivateNote(
  privateNote: string,
  explicitKeepOuts: readonly string[] = [],
): ReviewTopic[] {
  const lines = parsePrivateConcernLines(privateNote);
  const topics: ReviewTopic[] = [];
  const seen = new Set<ReviewTopic>();

  for (const line of lines) {
    for (const topic of line.topics) {
      if (!seen.has(topic)) {
        seen.add(topic);
        topics.push(topic);
      }
    }
  }

  for (const keepOut of explicitKeepOuts) {
    for (const topic of inferLineTopics(keepOut, true)) {
      if (!seen.has(topic)) {
        seen.add(topic);
        topics.push(topic);
      }
    }
  }

  return topics;
}

/**
 * Builds a compact human summary of active concerns for the composer footer token
 * (e.g. "location, job, name, party"). Uses local friendly labels; stays strictly on-device.
 */
export function formatConcernsToken(
  privateNote: string,
  reviewTopics: readonly ReviewTopic[],
  explicitKeepOuts: readonly string[] = [],
): string {
  const lines = parsePrivateConcernLines(privateNote);
  const labels: string[] = [];
  const seen = new Set<string>();

  const pushLabel = (label: string) => {
    const clean = label.trim().toLowerCase();
    if (!clean || seen.has(clean)) return;
    seen.add(clean);
    labels.push(clean);
  };

  // Prefer approved / active topics when set, enriched by local phrasing from matching lines.
  const activeTopics =
    reviewTopics.length > 0
      ? reviewTopics
      : inferTopicsFromPrivateNote(privateNote, explicitKeepOuts);

  for (const topic of activeTopics) {
    const matchingLine = lines.find((l) => l.topics.includes(topic));
    pushLabel(localTopicShortLabel(topic, matchingLine?.text ?? privateNote));
  }

  if (labels.length === 0) {
    if (explicitKeepOuts.length > 0) {
      return `${explicitKeepOuts.length} keep-out${explicitKeepOuts.length === 1 ? '' : 's'}`;
    }
    if (privateNote.trim().length > 0) return 'private note';
    return '';
  }

  if (labels.length <= 4) return labels.join(', ');
  return `${labels.slice(0, 3).join(', ')} +${labels.length - 3}`;
}
