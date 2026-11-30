import { fitSendBudget } from './boundary';
import { words } from './concordance';
import { LIMITS, type Excerpt, type ReviewTopic } from './types';

export interface RetrievedExcerpt {
  readonly excerpt: Excerpt;
  readonly score: number;
  readonly matchedTopics: readonly ReviewTopic[];
  /** Short local-only tag explaining why this post was picked (never sent to cloud). */
  readonly reasonTag: string;
}

export interface RetrievalPlan {
  readonly picked: readonly RetrievedExcerpt[];
  /** Eligible posts that were not picked, highest score first (empty when nothing was narrowed). */
  readonly rest: readonly RetrievedExcerpt[];
  readonly eligibleCount: number;
  readonly totalCount: number;
  readonly leftOutCount: number;
  readonly unpickedCount: number;
  readonly narrowed: boolean;
}

const STOP_WORDS = new Set((
  'about after again against also always another around back because been before behind being ' +
  'below between both can could day days even ever every first found from get good great had has ' +
  'have here house into just know large later like little long made make might more never night ' +
  'not now off one only onto other out over people place point really right same say should since ' +
  'small some sound still study such take than that the their them then there these they thing ' +
  'think this those three through time today together under until very was water way week were ' +
  'what when where which while white whole will with without woman world would write years your ' +
  'dont cant wont thats youre ive im weve theyre hes shes been doing going having getting'
).split(' '));

interface TopicSignal {
  /** Pre-compiled global regex (avoid allocating RegExp per post in 5,000-post loops). */
  readonly pattern: RegExp;
  readonly tag: string;
  /** Base weight: distinguish strong identifying clues from generic everyday words. */
  readonly weight: number;
}

const TOPIC_SIGNALS: Record<ReviewTopic, readonly TopicSignal[]> = {
  location: [
    // High-specificity geographic, transit-line, and regional markers
    {
      pattern: /\b(?:[A-Z0-9]{1,2}\s+(?:train|line|bus|ferry)|under the river|across the river|over the bridge|on the island|across the bay|across the sound|ferry terminal|cable car|tramway|funicular|drawbridge|midtown|downtown|uptown|manhattan|brooklyn|queens|bronx|staten island|borough|bart|lirr|path train|caltrain|metra|marta|septa|skytrain|overground|u-bahn|s-bahn|i-\d{1,3}|route\s+\d{1,3})\b/gi,
      tag: 'transit & place',
      weight: 5.5,
    },
    // Specific building / residential infrastructure clues
    {
      pattern: /\b(?:front desk|package room|doorman|concierge|mailroom|shared laundry|laundry room|landlord|lease|tenant|rent|building|apartment|elevator|hallway|apt\.?\s*\d+[a-z]?|unit\s*\d+[a-z]?|\b\d{1,2}[A-H]\b|neighbors?|neighbours?)\b/gi,
      tag: 'building',
      weight: 3.8,
    },
    // General transit / geographic clues (lower weight so generic chatter never beats named lines/places)
    {
      pattern: /\b(?:tram|ferry|subway|streetcar|commute|commuting|station|platform|bridge|river|tunnel|island|harbor|harbour|district|neighbou?rhood|avenue|boulevard|street|lane|zip code|postal code)\b/gi,
      tag: 'commute',
      weight: 2.3,
    },
    {
      pattern: /\b(?:train|bus|stop|ride|block|park|square|city|town)\b/gi,
      tag: 'place',
      weight: 0.7,
    },
  ],
  employer: [
    {
      pattern: /\b(?:employer|workplace|startup|firm|agency|hospital|clinic|press|mill|warehouse|depot|factory|plant|lab|studio|bank|law firm|consultancy|credit union|company|office|hired|fired|laid off|severance)\b/gi,
      tag: 'workplace',
      weight: 3.8,
    },
    {
      pattern: /\b(?:coworker|colleague|boss|manager|client|department|hr|store|shop|restaurant)\b/gi,
      tag: 'work',
      weight: 2.0,
    },
  ],
  role_schedule: [
    {
      pattern: /\b(?:only one|sole(?:ly)?|only person|overnight|midnight|dawn|sunday shift|saturday shift|weekend shift|rota|on-call|dispatch(?:er)?|billing team|payroll|shift lead|night shift)\b/gi,
      tag: 'unique shift',
      weight: 5.0,
    },
    {
      pattern: /\b(?:shift|schedule|weekend|sunday|saturday|supervisor|coordinator|operator|engineer|nurse|driver|billing|hours|title|role)\b/gi,
      tag: 'schedule',
      weight: 2.4,
    },
  ],
  school: [
    {
      pattern: /\b(?:primary|elementary|high school|middle school|academy|university|college|campus|professor|advisor|adviser|dissertation|thesis|faculty|tuition|dorm|second grade|third grade|grad school|phd)\b/gi,
      tag: 'school',
      weight: 4.2,
    },
    {
      pattern: /\b(?:school|teacher|teaches|classroom|department|student|semester|grade)\b/gi,
      tag: 'school',
      weight: 2.5,
    },
  ],
  relationships: [
    {
      pattern: /\b(?:sister|brother|mother|mom|father|dad|parent|daughter|son|child|kid|wife|husband|spouse|partner|boyfriend|girlfriend|cousin|aunt|uncle|wedding|divorce|custody|family)\b/gi,
      tag: 'family',
      weight: 3.4,
    },
  ],
  health: [
    {
      pattern: /\b(?:diagnosis|prescription|dosage|insulin|chemo\w*|cancer|lithium|asthma|diabet\w*|adhd|autism|psychiatr\w*|therapist|surgery|medication|medicine|meds|pregnan\w*)\b/gi,
      tag: 'health',
      weight: 4.5,
    },
    {
      pattern: /\b(?:doctor|clinic|hospital|er visit|therapy|symptom|depress\w*|anxiety|dose)\b/gi,
      tag: 'health',
      weight: 2.6,
    },
  ],
  identity: [
    {
      pattern: /[\w.+-]+@[\w.-]+\.[\w-]+|https?:\/\/\S+|www\.\S+|(?<![\w.%+-])@[\w.-]{2,}|(?<![\w])u\/[\w-]{2,}|(?<!\d)(?:\+\d{1,3}[\s.-]?)?(?:\(\d{3}\)|\d{3})[\s.-]\d{3}[\s.-]\d{4}(?!\d)/gi,
      tag: 'direct contact',
      weight: 6.5,
    },
    {
      pattern: /\b(?:my name|real name|full name|my handle|my username|my (?:personal )?blog|my website|my podcast|our podcast|host a podcast|phone number|contact me|email me|reach me|signed)\b/gi,
      tag: 'identity',
      weight: 3.5,
    },
  ],
  finances_legal: [
    {
      pattern: /\b(?:salary|income|paycheck|mortgage|debt|loan|tax|audit|fraud|lawsuit|lawyer|attorney|court|visa|immigration|nda|severance|contract|hoa|fine|settlement|bankrupt\w*)\b/gi,
      tag: 'finances',
      weight: 3.6,
    },
  ],
  community_affiliation: [
    {
      pattern: /\b(?:green party|the greens|knocking doors|canvass\w*|democrat\w*|republican\w*|labour party|tory|conservative party|libertarian|socialist|political party|campaign|precinct|ballot)\b/gi,
      tag: 'party',
      weight: 5.2,
    },
    {
      pattern: /\b(?:church|mosque|synagogue|temple|parish|congregation|pastor|rabbi|imam|union steward|local \d+|guild|choir|volunteer\w*|nonprofit|charity|chapter|lodge|rally|election|voting|vote)\b/gi,
      tag: 'group',
      weight: 3.4,
    },
  ],
  favorite_color: [
    {
      pattern: /\b(?:favou?rite colou?r|preferred colou?r|love (?:red|blue|green|yellow|purple|orange|violet|teal|indigo|crimson|saffron|cobalt|emerald|amber|magenta|cyan|turquoise|maroon|ochre))\b/gi,
      tag: 'color',
      weight: 4.2,
    },
    {
      pattern: /\b(?:colou?r|red|blue|green|yellow|purple|orange|violet|teal|indigo|crimson|saffron|cobalt|emerald|amber|magenta|cyan|turquoise|maroon|ochre)\b/gi,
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
    draftPattern: /\b(?:building|apartment|management|landlord|neighbou?r|hallway|lobby|lease|rent)\b/i,
    excerptPattern: /\b(?:front desk|package room|doorman|concierge|elevator|rent|lease|unit\s*\d|\b\d{1,2}[A-H]\b|mailroom|shared laundry)\b/i,
    boost: 4.5,
    tag: 'building clue',
  },
  {
    draftPattern: /\b(?:tram|tramway|ferry|commute|station|stop|subway|train|bus|bridge|drawbridge|walk(?:ing)? home)\b/i,
    excerptPattern: /\b(?:[A-Z0-9]{1,2}\s+(?:train|line|ferry|bus)|under the river|across the river|midtown|downtown|uptown|borough|island|harbor|ferry|bridge|tunnel|bart|path|lirr|caltrain|metra)\b/i,
    boost: 4.8,
    tag: 'commute link',
  },
  {
    draftPattern: /\b(?:boss|manager|supervisor|coworker|colleague|client|team|shift|rota|timesheet|invoice|billing|hr|work|job)\b/i,
    excerptPattern: /\b(?:company|employer|startup|firm|agency|office|hospital|clinic|press|mill|warehouse|depot|plant|sole|only one|overnight|midnight|sunday|saturday|billing|payroll)\b/i,
    boost: 3.4,
    tag: 'work link',
  },
  {
    draftPattern: /\b(?:daughter|son|kid|child|teacher|school|parent|advisor|adviser|thesis|professor|department|class)\b/i,
    excerptPattern: /\b(?:primary|elementary|academy|university|college|campus|second grade|third grade|grade|classroom|faculty|school|dissertation)\b/i,
    boost: 3.8,
    tag: 'school link',
  },
  {
    draftPattern: /\b(?:doctor|clinic|hospital|medication|meds|prescription|dose|therapy|therapist|symptom|diagnosis)\b/i,
    excerptPattern: /\b(?:prescription|dosage|dose|insulin|chemo\w*|lithium|asthma|diabet\w*|surgery|hospital|clinic|therapist|psychiatr\w*)\b/i,
    boost: 3.4,
    tag: 'health link',
  },
];

// High-signal structural patterns (direct contacts, transit codes, currency/unit anchors, proper names)
const DIRECT_CONTACT_RE = /[\w.+-]+@[\w.-]+\.[\w-]+|https?:\/\/\S+|www\.\S+|(?<![\w.%+-])@[\w.-]{2,}|(?<![\w])u\/[\w-]{2,}|(?<!\d)(?:\+\d{1,3}[\s.-]?)?(?:\(\d{3}\)|\d{3})[\s.-]\d{3}[\s.-]\d{4}(?!\d)/i;
const SPECIFIC_ANCHOR_RE = /\b(?:[A-Z]\s+train|[A-Z0-9]{1,2}\s+line|\$\d+|\d{1,2}[A-H]\b|apt\.?\s*\d+|unit\s*\d+|local\s+\d+|route\s+\d+|i-\d{1,3})\b/i;
const MID_SENTENCE_PROPER_RE = /(?:[\p{L}\p{N},;:]\s+)(\p{Lu}[\p{L}\p{N}'-]{2,}(?:\s+\p{Lu}[\p{L}\p{N}'-]{2,})?)/gu;
const CALENDAR_OR_PRONOUN_RE = /^(?:Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday|January|February|March|April|May|June|July|August|September|October|November|December|Happy|Guess|Finally|Tried|Spent|Bought|Stuck|Love|Watched|Found|Every|I'm|I've|I'd|I'll)$/u;

function contentTokens(text: string): string[] {
  const out: string[] = [];
  for (const w of words(text)) {
    if (w.key.length >= 3 && !STOP_WORDS.has(w.key)) {
      out.push(w.key);
    }
  }
  return out;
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
  const contactBonus = DIRECT_CONTACT_RE.test(text) ? 4.0 : 0;
  return properScore + anchorBonus + contactBonus;
}

function recencyScore(suppliedDate: string): number {
  if (!suppliedDate.trim()) return 0;
  const iso = suppliedDate.length === 7 ? `${suppliedDate}-15` : suppliedDate;
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return 0;
  const ageDays = Math.max(0, (Date.now() - t) / 86_400_000);
  // Gentle 0..0.9 tie-breaker so recent posts win ties without overriding older identifying clues.
  return Math.max(0, 0.9 - Math.min(ageDays, 1800) / 2000);
}

function countGlobalMatches(text: string, re: RegExp): number {
  re.lastIndex = 0;
  let count = 0;
  while (re.exec(text) !== null) {
    count += 1;
    if (count >= 4) break;
  }
  re.lastIndex = 0;
  return count;
}

/**
 * Selects the bounded subset of earlier posts worth sending to Cloud Gemini strictly on-device.
 * Uses Okapi BM25 + word bigrams + named-entity/anchor extraction + cross-domain semantic bridges
 * + balanced per-topic reservations so both multi-hop clues and "Already public" exposures surface
 * reliably and fast (< 40ms) even across a 5,000-post archive.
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

  const nonEmpty = excerpts.filter((e) => e.text.trim().length > 0);
  const eligible = nonEmpty.filter((e) => e.selected);
  const leftOutCount = nonEmpty.length - eligible.length;

  if (eligible.length === 0) {
    return {
      picked: [],
      rest: [],
      eligibleCount: 0,
      totalCount: nonEmpty.length,
      leftOutCount,
      unpickedCount: 0,
      narrowed: false,
    };
  }

  // Pass 1: Tokenize all eligible docs, build term frequencies, doc lengths, and corpus DF for Okapi BM25.
  const df = new Map<string, number>();
  let totalDocLen = 0;

  interface DocIndex {
    readonly tf: Map<string, number>;
    readonly bigrams: Set<string>;
    readonly len: number;
  }

  const docs: DocIndex[] = new Array(eligible.length);
  for (let i = 0; i < eligible.length; i += 1) {
    const tokens = contentTokens(eligible[i]!.text);
    const tf = new Map<string, number>();
    for (const tok of tokens) {
      tf.set(tok, (tf.get(tok) ?? 0) + 1);
    }
    for (const tok of tf.keys()) {
      df.set(tok, (df.get(tok) ?? 0) + 1);
    }
    totalDocLen += tokens.length;
    docs[i] = {
      tf,
      bigrams: new Set(buildBigrams(tokens)),
      len: Math.max(1, tokens.length),
    };
  }

  const totalDocs = eligible.length;
  const avgDocLen = Math.max(1, totalDocLen / totalDocs);
  const BM25_K1 = 1.5;
  const BM25_B = 0.75;
  const bm25Idf = (tok: string) => {
    const n = df.get(tok) ?? 0;
    return Math.log(1 + (totalDocs - n + 0.5) / (n + 0.5));
  };

  const draftTokenList = contentTokens(draftText);
  const draftTokens = new Set(draftTokenList);
  const draftBigrams = new Set(buildBigrams(draftTokenList));
  const draftStems = new Set([...draftTokens].filter((t) => t.length >= 5).map((t) => t.slice(0, 5)));
  const privateTokens = new Set(contentTokens(localPrivateHints));
  const activeBridges = SEMANTIC_BRIDGES.filter((b) => b.draftPattern.test(draftText));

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
    const doc = docs[order]!;
    const lenNorm = 1 - BM25_B + BM25_B * (doc.len / avgDocLen);

    // 1. Okapi BM25 overlap with draft tokens + bigram phrase boost
    let bm25Score = 0;
    let sharedHits = 0;
    for (const [tok, freq] of doc.tf) {
      if (draftTokens.has(tok)) {
        const tfSat = (freq * (BM25_K1 + 1)) / (freq + BM25_K1 * lenNorm);
        bm25Score += 1.9 * bm25Idf(tok) * tfSat;
        sharedHits += 1;
      } else if (tok.length >= 5 && draftStems.has(tok.slice(0, 5))) {
        bm25Score += 0.7 * bm25Idf(tok);
      }
    }
    let bigramHits = 0;
    for (const bg of draftBigrams) {
      if (doc.bigrams.has(bg)) {
        bm25Score += 3.8;
        bigramHits += 1;
      }
    }

    // 2. Local private-note hint overlap (strictly on-device ranking boost; never leaves device)
    let privateScore = 0;
    for (const tok of doc.tf.keys()) {
      if (privateTokens.has(tok)) {
        privateScore += 1.6 * bm25Idf(tok);
      }
    }

    // 3. Cross-domain semantic bridges (zero-shared-word triangulation)
    let bridgeScore = 0;
    let bridgeTag = '';
    for (const bridge of activeBridges) {
      if (bridge.excerptPattern.test(excerpt.text)) {
        bridgeScore += bridge.boost;
        if (!bridgeTag) bridgeTag = bridge.tag;
      }
    }

    // 4. Weighted per-topic signal scoring
    const topicScores: Partial<Record<ReviewTopic, number>> = {};
    const matchedTopics: ReviewTopic[] = [];
    let bestTag = '';
    let bestTagScore = 0;

    for (const topic of activeTopics) {
      let tScore = 0;
      for (const sig of TOPIC_SIGNALS[topic]) {
        const matchCount = countGlobalMatches(excerpt.text, sig.pattern);
        if (matchCount > 0) {
          const score = sig.weight + Math.min(matchCount - 1, 3) * (sig.weight * 0.25);
          tScore += score;
          if (score > bestTagScore) {
            bestTagScore = score;
            bestTag = sig.tag;
          }
        }
      }
      if (tScore > 0) {
        topicScores[topic] = tScore;
        matchedTopics.push(topic);
      }
    }

    // 5. Named-entity, transit-code, anchor, and direct-contact specificity bonus
    const entityBonus = extractProperEntityBonus(excerpt.text);
    const topicTotal = Object.values(topicScores).reduce((sum, v) => sum + (v ?? 0), 0);
    const draftLinkScore = bm25Score + bridgeScore + entityBonus * 0.6;
    const totalScore =
      bm25Score +
      bridgeScore +
      topicTotal +
      privateScore +
      entityBonus +
      recencyScore(excerpt.suppliedDate);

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

  // If the entire eligible library fits inside the cap, keep all eligible posts ranked by relevance.
  if (eligible.length <= maxCount) {
    const ordered = [...scored].sort((a, b) => b.totalScore - a.totalScore || a.order - b.order);
    return {
      picked: ordered.map((s) => ({
        excerpt: s.excerpt,
        score: s.totalScore,
        matchedTopics: s.matchedTopics,
        reasonTag: s.reasonTag,
      })),
      rest: [],
      eligibleCount: eligible.length,
      totalCount: nonEmpty.length,
      leftOutCount,
      unpickedCount: 0,
      narrowed: false,
    };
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
  if (topics.length > 0) {
    const perTopicReserve = topics.length <= 5 ? 2 : 1;
    for (const topic of topics) {
      const candidates = scored
        .filter((s) => (s.topicScores[topic] ?? 0) >= 2.0 && !chosenIds.has(s.excerpt.id))
        .sort((a, b) => (b.topicScores[topic] ?? 0) - (a.topicScores[topic] ?? 0) || b.totalScore - a.totalScore);
      for (const c of candidates.slice(0, perTopicReserve)) {
        take(c);
      }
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

  const toRetrieved = (s: ScoredEntry): RetrievedExcerpt => ({
    excerpt: s.excerpt,
    score: s.totalScore,
    matchedTopics: s.matchedTopics,
    reasonTag: s.reasonTag,
  });
  return {
    picked: pickedEntries.map(toRetrieved),
    rest: byCombined.filter((s) => !chosenIds.has(s.excerpt.id)).map(toRetrieved),
    eligibleCount: eligible.length,
    totalCount: nonEmpty.length,
    leftOutCount,
    unpickedCount: Math.max(0, eligible.length - pickedEntries.length),
    narrowed: true,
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
}): ArchiveSendPlan {
  const eligibleCount = params.excerpts.filter((e) => e.selected && e.text.trim().length > 0).length;
  if (eligibleCount === 0) return { included: [], overflow: [], reasonById: {}, eligibleCount };

  // Topic-reserved picks keep "already public" clues for each monitored topic near the top;
  // the rest of the archive follows in score order.
  const ranking = selectRelevantExcerpts({ ...params, maxCount: LIMITS.DEFAULT_RETRIEVED_EXCERPTS });
  const { fitted, overflow } = fitSendBudget([...ranking.picked, ...ranking.rest].map((p) => p.excerpt));

  const reasonById: Record<string, string> = {};
  for (const p of ranking.picked) reasonById[p.excerpt.id] = p.reasonTag;
  return { included: fitted, overflow, reasonById, eligibleCount };
}

const MONTHS_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** Compact calendar date for rows and clue chains (e.g. "12 Nov", "Sep 2025", or "Earlier"). */
export function formatCompactDate(raw: string, fallback = 'Earlier'): string {
  const s = raw.trim();
  if (!s) return fallback;
  const ymd = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (ymd) {
    const m = MONTHS_SHORT[Number(ymd[2]) - 1];
    if (m) return `${Number(ymd[3])} ${m}`;
  }
  const ym = /^(\d{4})-(\d{2})$/.exec(s);
  if (ym) {
    const m = MONTHS_SHORT[Number(ym[2]) - 1];
    if (m) return `${m} ${ym[1]}`;
  }
  return s;
}

/** Summarizes the date span of an alias's archive (e.g. "May 2025 to Nov 2025"). */
export function formatArchiveSpan(excerpts: readonly Excerpt[]): string {
  const dated = excerpts
    .map((e) => e.suppliedDate.trim())
    .filter((d) => /^\d{4}-\d{2}/.test(d))
    .sort();
  if (dated.length === 0) return '';
  const fmtMonth = (d: string) => {
    const [y, m] = d.split('-');
    const name = MONTHS_SHORT[Number(m) - 1];
    return name ? `${name} ${y}` : d;
  };
  const first = fmtMonth(dated[0]!);
  const last = fmtMonth(dated[dated.length - 1]!);
  return first === last ? first : `${first} to ${last}`;
}
