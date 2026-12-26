import { fitSendBudget } from './boundary';
import { anyWord, isContraction, wordKeys } from './concordance';
import { LIMITS, type Excerpt, type ReviewTopic } from './types';

export interface RetrievedExcerpt {
  readonly excerpt: Excerpt;
  readonly matchedTopics: readonly ReviewTopic[];
  /** Short local-only tag explaining why this post was picked (never sent to cloud). */
  readonly reasonTag: string;
}

export interface RetrievalPlan {
  readonly picked: readonly RetrievedExcerpt[];
  /** Eligible posts that were not picked, highest score first (empty when nothing was narrowed). */
  readonly rest: readonly RetrievedExcerpt[];
}

const STOP_WORDS = new Set((
  'about after again against also always another around back because been before behind being ' +
  'below between both can could day days even ever every first found from get good great had has ' +
  'have here house into just know large later like little long made make might more never night ' +
  'not now off one only onto other out over people place point really right same say should since ' +
  'small some sound still study such take than that the their them then there these they thing ' +
  'think this those three through time today together under until very was water way week were ' +
  'what when where which while white whole will with without woman world would write years your ' +
  'dont cant wont thats youre ive weve theyre hes shes going having getting doing'
).split(' '));

// A named line or route: "the F train", "7 line", "M5 bus". Everyday words before "train" or "line"
// ("my train", "in line", "I train", "let's train") do not name one, and "A" does only after "the".
// The exclusions look back from the end so that they run only on the rare text that gets that far.
const NAMED_LINE =
  "[a-z0-9]{1,2}\\s+(?:train|line|bus|ferry)" +
  "(?<!\\b(?:(?<!\\bthe\\s)a|i|am|an|as|at|be|by|do|go|he|if|in|is|it|me|my|no|of|ok|on|or|so|to|up|us|we)\\s+\\w+)" +
  "(?<!['’]\\w+\\s+\\w+)";

const DIRECT_CONTACT =
  /[\w.+-]+@[\w.-]+\.[\w-]+|https?:\/\/\S+|www\.\S+|(?<![\w.%+-])@[\w.-]{2,}|(?<![\w])u\/[\w-]{2,}|(?<!\d)(?:\+\d{1,3}[\s.-]?)?(?:\(\d{3}\)|\d{3})[\s.-]\d{3}[\s.-]\d{4}(?!\d)/gi;
// Every direct contact holds one of these, so most posts skip the slow pattern above.
const MAY_HOLD_CONTACT = /[@/\d]|www\./i;

interface TopicSignal {
  readonly pattern: RegExp;
  /** A cheap test that any text the pattern matches also passes. */
  readonly hint?: RegExp;
  readonly tag: string;
  /** Base weight: distinguish strong identifying clues from generic everyday words. */
  readonly weight: number;
}

const TOPIC_SIGNALS: Record<ReviewTopic, readonly TopicSignal[]> = {
  location: [
    // High-specificity geographic, transit-line, and regional markers
    {
      pattern: anyWord(new RegExp(`${NAMED_LINE}|under the river|across the river|over the bridge|on the island|across the bay|across the sound|ferry terminal|cable car|tramway|funicular|drawbridge|midtown|downtown|uptown|manhattan|brooklyn|queens|bronx|staten island|borough|bart|lirr|path train|caltrain|metra|marta|septa|skytrain|overground|u-bahn|s-bahn|i-\\d{1,3}|route\\s+\\d{1,3}`), 'gi'),
      tag: 'transit & place',
      weight: 5.5,
    },
    // Specific building / residential infrastructure clues
    {
      pattern: anyWord(/front desk|package room|doorman|concierge|mailroom|shared laundry|laundry room|landlord|lease|tenant|rent|building|apartment|elevator|hallway|apt\.?\s*\d+[a-z]?|unit\s*\d+[a-z]?|(?![23]D\b|[2-6]G\b)\d{1,2}[A-H]|neighbou?r/, 'gi'),
      tag: 'building',
      weight: 3.8,
    },
    // General transit / geographic clues (lower weight so generic chatter never beats named lines/places)
    {
      pattern: anyWord(/tram|ferry|subway|streetcar|commute|commuting|station|platform(?!s)|bridge|river|tunnel|island|harbor|harbour|district|neighbou?rhood|avenue|boulevard|street|lane|zip code|postal code/, 'gi'),
      tag: 'commute',
      weight: 2.3,
    },
    {
      pattern: anyWord(/train|bus|stop|ride|block|park|square|city|town/, 'gi'),
      tag: 'place',
      weight: 0.7,
    },
  ],
  employer: [
    {
      pattern: anyWord(/employer|workplace|startup|firm|agency|hospital|clinic|press|mill|warehouse|depot|factory|plant(?!s)|lab|studio|bank|law firm|consultancy|credit union|company|office|hired|fired|laid off|severance/, 'gi'),
      tag: 'workplace',
      weight: 3.8,
    },
    {
      pattern: anyWord(/coworker|colleague|boss|manager|client|department|hr(?!s)|store|shop|restaurant/, 'gi'),
      tag: 'work',
      weight: 2.0,
    },
  ],
  role_schedule: [
    {
      pattern: anyWord(/only one|sole(?:ly)?|only person|overnight|midnight|dawn|sunday shift|saturday shift|weekend shift|rota|on-call|dispatch(?:er)?|billing team|payroll|shift lead|night shift/, 'gi'),
      tag: 'unique shift',
      weight: 5.0,
    },
    {
      pattern: anyWord(/shift|schedule|weekend|sunday|saturday|supervisor|coordinator|operator|engineer|nurse|driver|billing|hours|title|role/, 'gi'),
      tag: 'schedule',
      weight: 2.4,
    },
  ],
  school: [
    {
      pattern: anyWord(/primary|elementary|high school|middle school|academy|university|college|campus|professor|advisor|adviser|dissertation|thes[ie]s|faculty|tuition|dorm|second grade|third grade|grad school|phd/, 'gi'),
      tag: 'school',
      weight: 4.2,
    },
    {
      pattern: anyWord(/school|teacher|teaches|classroom|department|student|semester|grade/, 'gi'),
      tag: 'school',
      weight: 2.5,
    },
  ],
  relationships: [
    {
      pattern: anyWord(/sister|brother|mother|mom|father|dad|parent|daughter|son|child|children|kid|wife|wives|husband|spouse|partner|boyfriend|girlfriend|cousin|aunt|uncle|wedding|divorce|custody|family/, 'gi'),
      tag: 'family',
      weight: 3.4,
    },
  ],
  health: [
    {
      pattern: anyWord(/diagnos[ie]s|prescription|dosage|insulin|chemo\w*|cancer|lithium|asthma|diabet\w*|adhd|autism|psychiatr\w*|therapist|surgery|medication|medicine|meds|pregnan\w*/, 'gi'),
      tag: 'health',
      weight: 4.5,
    },
    {
      pattern: anyWord(/doctor|clinic|hospital|er visit|therapy|symptom|depress\w*|anxiety|dose/, 'gi'),
      tag: 'health',
      weight: 2.6,
    },
  ],
  identity: [
    {
      pattern: DIRECT_CONTACT,
      hint: MAY_HOLD_CONTACT,
      tag: 'direct contact',
      weight: 6.5,
    },
    {
      pattern: anyWord(/my name|real name|full name|my handle|my username|my (?:personal )?blog|my website|my podcast|our podcast|host a podcast|phone number|contact me|email me|reach me|signed/, 'gi'),
      tag: 'identity',
      weight: 3.5,
    },
  ],
  finances_legal: [
    {
      pattern: anyWord(/salary|income|paycheck|mortgage|debt|loan|tax|audit|fraud|lawsuit|lawyer|attorney|court|visa|immigration|nda|severance|contract|hoa|fined|fines|(?:parking|speeding|traffic|court|library|hefty)\s+fine|a\s+fine\s+(?:for|of)|settlement|bankrupt\w*/, 'gi'),
      tag: 'finances',
      weight: 3.6,
    },
  ],
  community_affiliation: [
    {
      pattern: anyWord(/green party|the greens|knocking doors|canvass\w*|democrat\w*|republican\w*|labour party|tory|conservative party|libertarian|socialist|political party|campaign|precinct|ballot/, 'gi'),
      tag: 'party',
      weight: 5.2,
    },
    {
      pattern: anyWord(/church|mosque|synagogue|temple|parish|congregation|pastor|rabbi|imam|union steward|local \d+|guild|choir|volunteer\w*|nonprofit|charity|chapter|lodge|rally|election|voting|vote/, 'gi'),
      tag: 'group',
      weight: 3.4,
    },
  ],
  favorite_color: [
    {
      pattern: anyWord(/favou?rite colou?r|preferred colou?r|love (?:red|blue|green|yellow|purple|orange|violet|teal|indigo|crimson|saffron|cobalt|emerald|amber|magenta|cyan|turquoise|maroon|ochre)/, 'gi'),
      tag: 'color',
      weight: 4.2,
    },
    {
      pattern: /\b(?:colou?rs?|red|blue|green|yellow|purple|orange|violet|teal|indigo|crimson|saffron|cobalt|emerald|amber|magenta|cyan|turquoise|maroon|ochre)\b/gi,
      tag: 'color',
      weight: 1.6,
    },
  ],
};

/**
 * Deterministic local semantic bridges linking conceptually connected clues that share zero words.
 * When the draft triggers `draftPattern`, earlier posts matching `excerptPattern` get a targeted
 * triangulation boost (strictly local, never leaves the device).
 */
interface SemanticBridge {
  readonly draftPattern: RegExp;
  readonly excerptPattern: RegExp;
  readonly boost: number;
  readonly tag: string;
}

const SEMANTIC_BRIDGES: readonly SemanticBridge[] = [
  {
    draftPattern: anyWord(/building|apartment|management|landlord|neighbou?r|hallway|lobby|lease|rent/),
    excerptPattern: anyWord(/front desk|package room|doorman|concierge|elevator|rent|lease|unit\s*\d+[a-z]?|(?![23]D\b|[2-6]G\b)\d{1,2}[A-H]|mailroom|shared laundry/),
    boost: 4.5,
    tag: 'building clue',
  },
  {
    draftPattern: anyWord(/tram|tramway|ferry|commute|station|stop|subway|train|bus|bridge|drawbridge|walk(?:ing)? home/),
    excerptPattern: anyWord(new RegExp(`${NAMED_LINE}|under the river|across the river|midtown|downtown|uptown|borough|island|harbor|ferry|bridge|tunnel|bart|path|lirr|caltrain|metra`)),
    boost: 4.8,
    tag: 'commute link',
  },
  {
    draftPattern: anyWord(/boss|manager|supervisor|coworker|colleague|client|team|shift|rota|timesheet|invoice|billing|hr(?!s)|work(?!s)|job/),
    excerptPattern: anyWord(/company|employer|startup|firm|agency|office|hospital|clinic|press|mill|warehouse|depot|plant(?!s)|sole|only one|overnight|midnight|sunday|saturday|billing|payroll/),
    boost: 3.4,
    tag: 'work link',
  },
  {
    draftPattern: anyWord(/daughter|son|kid|child|children|teacher|school|parent|advisor|adviser|thes[ie]s|professor|department|class/),
    excerptPattern: anyWord(/primary|elementary|academy|university|college|campus|second grade|third grade|grade|classroom|faculty|school|dissertation/),
    boost: 3.8,
    tag: 'school link',
  },
  {
    draftPattern: anyWord(/doctor|clinic|hospital|medication|meds|prescription|dose|therapy|therapist|symptom|diagnos[ie]s/),
    excerptPattern: anyWord(/prescription|dosage|dose|insulin|chemo\w*|lithium|asthma|diabet\w*|surgery|hospital|clinic|therapist|psychiatr\w*/),
    boost: 3.4,
    tag: 'health link',
  },
];

// High-signal structural patterns (transit codes, currency/unit anchors, proper names)
const SPECIFIC_ANCHOR_RE = new RegExp(`\\b(?:${NAMED_LINE}|(?![23]D\\b|[2-6]G\\b)\\d{1,2}[A-H]|apt\\.?\\s*\\d+|unit\\s*\\d+|local\\s+\\d+|route\\s+\\d+|i-\\d{1,3})\\b|\\$\\d`, 'i');
const MID_SENTENCE_PROPER_RE = /(?:[\p{L}\p{N},;:]\s+)(\p{Lu}[\p{L}\p{N}'-]{2,}(?:\s+\p{Lu}[\p{L}\p{N}'-]{2,})?)/gu;
const CALENDAR_OR_PRONOUN_RE = /^(?:Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday|January|February|March|April|May|June|July|August|September|October|November|December|Happy|Guess|Finally|Tried|Spent|Bought|Stuck|Love|Watched|Found|Every|I'm|I've|I'd|I'll)$/u;

function contentTokens(text: string): string[] {
  return wordKeys(text).filter((key) => key.length >= 3 && !STOP_WORDS.has(key) && !isContraction(key));
}

function buildBigrams(tokens: readonly string[]): string[] {
  const out: string[] = [];
  for (let i = 0; i < tokens.length - 1; i += 1) {
    out.push(`${tokens[i]} ${tokens[i + 1]}`);
  }
  return out;
}

function extractProperEntityBonus(text: string): number {
  let singleProper = 0;
  let multiWordProper = 0;
  for (const m of text.matchAll(MID_SENTENCE_PROPER_RE)) {
    const phrase = m[1]!;
    if (CALENDAR_OR_PRONOUN_RE.test(phrase)) continue;
    if (phrase.includes(' ')) {
      multiWordProper += 1;
    } else {
      singleProper += 1;
    }
  }
  const properScore = Math.min(multiWordProper, 2) * 2.0 + Math.min(singleProper, 3) * 1.1;
  const anchorBonus = SPECIFIC_ANCHOR_RE.test(text) ? 2.1 : 0;
  const contactBonus = MAY_HOLD_CONTACT.test(text) && countMatches(text, DIRECT_CONTACT) > 0 ? 4.0 : 0;
  return properScore + anchorBonus + contactBonus;
}

function recencyScore(postedAt: number, now: number): number {
  if (Number.isNaN(postedAt)) return 0;
  const ageDays = Math.max(0, (now - postedAt) / 86_400_000);
  // Gentle 0..0.9 tie-breaker so recent posts win ties without overriding older identifying clues.
  return Math.max(0, 0.9 - Math.min(ageDays, 1800) / 2000);
}

/** Counts matches of a global pattern, up to the four that can still change a score. */
function countMatches(text: string, re: RegExp): number {
  re.lastIndex = 0;
  let count = 0;
  while (count < 4 && re.test(text)) count += 1;
  re.lastIndex = 0;
  return count;
}

interface TopicMatch {
  readonly score: number;
  readonly tag: string;
  readonly tagScore: number;
}

const NO_MATCH: TopicMatch = { score: 0, tag: '', tagScore: 0 };

function matchTopic(text: string, topic: ReviewTopic): TopicMatch {
  let score = 0;
  let tag = '';
  let tagScore = 0;
  for (const signal of TOPIC_SIGNALS[topic]) {
    if (signal.hint && !signal.hint.test(text)) continue;
    const matches = countMatches(text, signal.pattern);
    if (matches === 0) continue;
    const signalScore = signal.weight + Math.min(matches - 1, 3) * (signal.weight * 0.25);
    score += signalScore;
    if (signalScore > tagScore) {
      tagScore = signalScore;
      tag = signal.tag;
    }
  }
  return score ? { score, tag, tagScore } : NO_MATCH;
}

/** Everything ranking reads from one post that does not depend on the draft. */
interface PostIndex {
  readonly tokens: readonly string[];
  readonly entityBonus: number;
  readonly postedAt: number;
  /** Filled in when a review first asks about the topic or bridge. */
  readonly topics: Partial<Record<ReviewTopic, TopicMatch>>;
  readonly bridges: Record<string, boolean>;
}

// An edited post is a new object, so an index can never go out of date, and it leaves memory with its post.
const postIndexes = new WeakMap<Excerpt, PostIndex>();

function indexPost(excerpt: Excerpt): PostIndex {
  let index = postIndexes.get(excerpt);
  if (!index) {
    const date = excerpt.suppliedDate;
    index = {
      tokens: contentTokens(excerpt.text),
      entityBonus: extractProperEntityBonus(excerpt.text),
      postedAt: date.trim() ? Date.parse(date.length === 7 ? `${date}-15` : date) : NaN,
      topics: {},
      bridges: {},
    };
    postIndexes.set(excerpt, index);
  }
  return index;
}

/**
 * Ranks earlier posts on this device and picks the leading ones. The rest follow in score order.
 * Uses Okapi BM25 + word bigrams + named-entity/anchor extraction + cross-domain semantic bridges
 * + balanced per-topic reservations so both multi-hop clues and "Already public" exposures surface
 * reliably. Each post is indexed once, so later calls on the same archive only score it.
 *
 * Never picks posts the user explicitly left out (`selected === false`).
 */
export function selectRelevantExcerpts(params: {
  draftText: string;
  excerpts: readonly Excerpt[];
  topics: readonly ReviewTopic[];
  /** Optional local-only private note / keep-outs used purely for local ranking (never leaves device). */
  localPrivateHints?: string;
  maxCount?: number;
}): RetrievalPlan {
  const { draftText, excerpts, topics, localPrivateHints = '' } = params;
  const maxCount = Math.min(LIMITS.MAX_EXCERPTS, Math.max(1, params.maxCount ?? LIMITS.DEFAULT_RETRIEVED_EXCERPTS));

  const eligible = excerpts.filter((e) => e.selected && e.text.trim().length > 0);

  const draftTokenList = contentTokens(draftText);
  const draftTokens = new Set(draftTokenList);
  const draftBigrams = [...new Set(buildBigrams(draftTokenList))].map((pair) => pair.split(' ') as [string, string]);
  const draftStems = new Set([...draftTokens].filter((t) => t.length >= 5).map((t) => t.slice(0, 5)));
  const privateTokens = new Set(contentTokens(localPrivateHints));
  const activeBridges = SEMANTIC_BRIDGES.filter((b) => b.draftPattern.test(draftText));
  const sharesStem = (tok: string) => tok.length >= 5 && draftStems.has(tok.slice(0, 5));

  // Pass 1: find the words each post shares with the draft or the note, and count the posts that hold each one.
  const df = new Map<string, number>();
  const matters = new Map<string, boolean>();
  let totalDocLen = 0;
  const docs = eligible.map((excerpt) => {
    const index = indexPost(excerpt);
    const shared: string[] = [];
    totalDocLen += index.tokens.length;
    for (const tok of index.tokens) {
      let counts = matters.get(tok);
      if (counts === undefined) matters.set(tok, (counts = draftTokens.has(tok) || privateTokens.has(tok) || sharesStem(tok)));
      if (!counts || shared.includes(tok)) continue;
      shared.push(tok);
      df.set(tok, (df.get(tok) ?? 0) + 1);
    }
    return { index, shared };
  });

  const totalDocs = eligible.length;
  const avgDocLen = Math.max(1, totalDocLen / totalDocs);
  const now = Date.now();
  const BM25_K1 = 1.5;
  const BM25_B = 0.75;
  const idf = new Map<string, number>();
  for (const [tok, n] of df) idf.set(tok, Math.log(1 + (totalDocs - n + 0.5) / (n + 0.5)));

  const activeTopics: readonly ReviewTopic[] =
    topics.length > 0 ? topics : ['location', 'employer', 'role_schedule', 'school', 'identity', 'community_affiliation'];

  interface ScoredEntry {
    excerpt: Excerpt;
    totalScore: number;
    draftLinkScore: number;
    topicScores: Partial<Record<ReviewTopic, number>>;
    matchedTopics: ReviewTopic[];
    reasonTag: string;
    order: number;
  }

  const scored: ScoredEntry[] = new Array(eligible.length);

  for (let order = 0; order < eligible.length; order += 1) {
    const excerpt = eligible[order]!;
    const { index, shared } = docs[order]!;
    const { tokens, entityBonus } = index;
    const lenNorm = 1 - BM25_B + BM25_B * (Math.max(1, tokens.length) / avgDocLen);

    // 1. Okapi BM25 overlap with draft words, and
    // 2. overlap with the private note (used only to order posts on this device).
    let bm25Score = 0;
    let privateScore = 0;
    let sharedHits = 0;
    for (const tok of shared) {
      const weight = idf.get(tok)!;
      if (draftTokens.has(tok)) {
        const freq = tokens.reduce((n, t) => (t === tok ? n + 1 : n), 0);
        const tfSat = (freq * (BM25_K1 + 1)) / (freq + BM25_K1 * lenNorm);
        bm25Score += 1.9 * weight * tfSat;
        sharedHits += 1;
      } else if (sharesStem(tok)) {
        bm25Score += 0.7 * weight;
      }
      if (privateTokens.has(tok)) privateScore += 1.6 * weight;
    }
    let bigramHits = 0;
    if (sharedHits > 0) {
      for (const [first, second] of draftBigrams) {
        if (!shared.includes(first) || !shared.includes(second)) continue;
        if (tokens.some((tok, i) => tok === first && tokens[i + 1] === second)) {
          bm25Score += 3.8;
          bigramHits += 1;
        }
      }
    }

    // 3. Cross-domain semantic bridges (zero-shared-word triangulation)
    let bridgeScore = 0;
    let bridgeTag = '';
    for (const bridge of activeBridges) {
      if (index.bridges[bridge.tag] ??= bridge.excerptPattern.test(excerpt.text)) {
        bridgeScore += bridge.boost;
        if (!bridgeTag) bridgeTag = bridge.tag;
      }
    }

    // 4. Weighted per-topic signal scoring
    const topicScores: Partial<Record<ReviewTopic, number>> = {};
    const matchedTopics: ReviewTopic[] = [];
    let topicTotal = 0;
    let bestTag = '';
    let bestTagScore = 0;
    for (const topic of activeTopics) {
      const match = (index.topics[topic] ??= matchTopic(excerpt.text, topic));
      if (match.score === 0) continue;
      topicScores[topic] = match.score;
      matchedTopics.push(topic);
      topicTotal += match.score;
      if (match.tagScore > bestTagScore) {
        bestTagScore = match.tagScore;
        bestTag = match.tag;
      }
    }

    // 5. Named-entity, transit-code, anchor, and direct-contact specificity bonus
    const draftLinkScore = bm25Score + bridgeScore + entityBonus * 0.6;
    const totalScore =
      bm25Score +
      bridgeScore +
      topicTotal +
      privateScore +
      entityBonus +
      recencyScore(index.postedAt, now);

    const reasonTag =
      bestTag ||
      bridgeTag ||
      (bigramHits > 0 ? 'matching phrase' : sharedHits > 0 ? 'shared words' : entityBonus >= 2 ? 'named detail' : 'recent');

    scored[order] = {
      excerpt,
      totalScore,
      draftLinkScore,
      topicScores,
      matchedTopics,
      reasonTag,
      order,
    };
  }

  const toRetrieved = (s: ScoredEntry): RetrievedExcerpt => ({
    excerpt: s.excerpt,
    matchedTopics: s.matchedTopics,
    reasonTag: s.reasonTag,
  });

  // If the entire eligible library fits inside the cap, keep all eligible posts ranked by relevance.
  if (eligible.length <= maxCount) {
    const ordered = [...scored].sort((a, b) => b.totalScore - a.totalScore || a.order - b.order);
    return { picked: ordered.map(toRetrieved), rest: [] };
  }

  const chosenIds = new Set<string>();
  const pickedEntries: ScoredEntry[] = [];

  const take = (entry: ScoredEntry | undefined) => {
    if (!entry || chosenIds.has(entry.excerpt.id) || pickedEntries.length >= maxCount) return;
    chosenIds.add(entry.excerpt.id);
    pickedEntries.push(entry);
  };

  // Phase A: Reserve top slots per monitored topic so "Already public" exposures in older posts
  // (such as political party, employer, school, or identity) are never crowded out by location posts.
  const perTopicReserve = topics.length <= 5 ? 2 : 1;
  for (const topic of topics) {
    const candidates = scored
      .filter((s) => (s.topicScores[topic] ?? 0) >= 2.0 && !chosenIds.has(s.excerpt.id))
      .sort((a, b) => (b.topicScores[topic] ?? 0) - (a.topicScores[topic] ?? 0) || b.totalScore - a.totalScore);
    for (const c of candidates.slice(0, perTopicReserve)) {
      take(c);
    }
  }

  // Phase B: Reserve top direct draft-link + semantic-bridge triangulation posts.
  const byDraftLink = [...scored]
    .filter((s) => s.draftLinkScore >= 3.0 && !chosenIds.has(s.excerpt.id))
    .sort((a, b) => b.draftLinkScore - a.draftLinkScore || b.totalScore - a.totalScore);
  for (const entry of byDraftLink.slice(0, 4)) {
    take(entry);
  }

  // Phase C: Fill remaining slots by highest combined score.
  const byCombined = [...scored].sort((a, b) => b.totalScore - a.totalScore || a.order - b.order);
  for (const entry of byCombined) {
    if (pickedEntries.length >= maxCount) break;
    take(entry);
  }

  // Present highest-relevance posts first so the top preview rows immediately show the sharpest clues.
  pickedEntries.sort((a, b) => {
    if (b.totalScore !== a.totalScore) return b.totalScore - a.totalScore;
    const da = a.excerpt.suppliedDate || '';
    const db = b.excerpt.suppliedDate || '';
    if (da && db && da !== db) return db.localeCompare(da);
    return a.order - b.order;
  });

  return {
    picked: pickedEntries.map(toRetrieved),
    rest: byCombined.filter((s) => !chosenIds.has(s.excerpt.id)).map(toRetrieved),
  };
}

export interface ArchiveSendPlan {
  /** Every included post that fits one review, most relevant first. */
  readonly included: readonly Excerpt[];
  /** Included posts beyond the per-send size budget. Empty unless the archive is very large. */
  readonly overflow: readonly Excerpt[];
  /** Local-only reason tags for the most relevant posts (never sent to cloud). */
  readonly reasonById: Readonly<Record<string, string>>;
  readonly eligibleCount: number;
}

/**
 * Plans a full-archive review: every post the writer has not left out goes to the reader.
 * On-device ranking only orders the posts (sharpest clues first) and, for archives larger than
 * one request allows, decides which posts fill the size budget.
 */
export function planArchiveSend(params: {
  draftText: string;
  excerpts: readonly Excerpt[];
  topics: readonly ReviewTopic[];
  localPrivateHints?: string;
  /** Room in the chosen model, when it reads less than one full review. */
  maxChars?: number;
}): ArchiveSendPlan {
  const eligibleCount = params.excerpts.filter((e) => e.selected && e.text.trim().length > 0).length;
  if (eligibleCount === 0) return { included: [], overflow: [], reasonById: {}, eligibleCount };

  // Topic-reserved picks keep "already public" clues for each monitored topic near the top;
  // the rest of the archive follows in score order.
  const ranking = selectRelevantExcerpts({ ...params, maxCount: LIMITS.DEFAULT_RETRIEVED_EXCERPTS });
  const { fitted, overflow } = fitSendBudget([...ranking.picked, ...ranking.rest].map((p) => p.excerpt), params.maxChars);

  const reasonById: Record<string, string> = {};
  for (const p of ranking.picked) reasonById[p.excerpt.id] = p.reasonTag;
  return { included: fitted, overflow, reasonById, eligibleCount };
}

const MONTHS_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** Compact date for narrow rows: "12 Nov" this year, "Nov 2023" in any other, "Sep 2025" or "Earlier". */
export function formatCompactDate(raw: string, fallback = 'Earlier', now = new Date()): string {
  const s = raw.trim();
  if (!s) return fallback;
  const [, year, month, day] = /^(\d{4})-(\d{2})(?:-(\d{2}))?$/.exec(s) ?? [];
  const name = MONTHS_SHORT[Number(month) - 1];
  if (!name) return s;
  return day && Number(year) === now.getFullYear() ? `${Number(day)} ${name}` : `${name} ${year}`;
}

/** Summarizes the date span of an alias's archive (e.g. "May 2025 to Nov 2025"). */
export function formatArchiveSpan(excerpts: readonly Excerpt[]): string {
  const dated = excerpts
    .map((e) => e.suppliedDate.trim())
    .filter((d) => /^\d{4}(?:-\d{2}|$)/.test(d))
    .sort();
  if (dated.length === 0) return '';
  const fmtMonth = (d: string) => {
    const [y, m] = d.split('-');
    const name = MONTHS_SHORT[Number(m) - 1];
    return name ? `${name} ${y}` : d;
  };
  // A year on its own sorts before its months, but it does not say that the posts began before them.
  const start = dated.find((d) => d.startsWith(dated[0]!.slice(0, 4) + '-')) ?? dated[0]!;
  const first = fmtMonth(start);
  const last = fmtMonth(dated[dated.length - 1]!);
  return first === last ? first : `${first} to ${last}`;
}
