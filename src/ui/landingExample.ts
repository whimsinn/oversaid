import { FEATURED_REVISION, FICTIONAL_EXAMPLES } from '../domain/examples';

/** The featured fictional example, shaped for the landing: four posts, the phrase in each that narrows, and the edit. */

const EX = FICTIONAL_EXAMPLES[0]!;
export const DRAFT = EX.candidateText;
export const PROPOSED = FEATURED_REVISION;

export function month(d: string): string {
  const m = d.match(/^(\d{4})-(\d{2})/);
  if (!m) return 'undated';
  return `${new Date(Number(m[1]), Number(m[2]) - 1, 1).toLocaleString('en', { month: 'short' })} ${m[1]}`;
}

export function range(text: string, phrase: string): { start: number; end: number } {
  const i = Math.max(0, text.indexOf(phrase));
  return { start: i, end: i + phrase.length };
}

/** The words the edit replaces inside the joined phrase: shared words either side, then what was and what is. */
function wordDiff(was: string, now: string) {
  const a = was.split(' ');
  const b = now.split(' ');
  let head = 0;
  while (head < a.length && head < b.length && a[head] === b[head]) head++;
  let tail = 0;
  while (tail < a.length - head && tail < b.length - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail++;
  return {
    head: a.slice(0, head).join(' '),
    was: a.slice(head, a.length - tail).join(' '),
    now: b.slice(head, b.length - tail).join(' '),
    tail: a.slice(a.length - tail).join(' '),
  };
}

export interface ExamplePost {
  date: string;
  text: string;
  phrase: string;
  /** What the post leaves a reader knowing, as the next words of one sentence. */
  says: string;
}

/** The earlier posts, oldest first. */
export const THEN: ExamplePost[] = [
  { date: month(EX.excerpts[0]!.suppliedDate), text: EX.excerpts[0]!.text, phrase: '$9 iced coffee in Midtown', says: 'in New York' },
  { date: month(EX.excerpts[1]!.suppliedDate), text: EX.excerpts[1]!.text, phrase: 'the F train under the river', says: 'who takes the F under the river' },
  { date: month(EX.excerpts[2]!.suppliedDate), text: EX.excerpts[2]!.text, phrase: 'open by the front desk', says: 'home to a building with a front desk' },
];

/** What the new post adds, and what the on-device editor puts in its place. */
export const ADDS = 'the tram stop';
export const SWAP = 'the transit stop';
export const NOW: ExamplePost = { date: 'New post', text: DRAFT, phrase: ADDS, says: 'on one island' };
export const EDIT = wordDiff(ADDS, SWAP);
export const WORDS = DRAFT.split(/\s+/).length;
export const CHANGED = EDIT.was.split(' ').length;

/** The one sentence of the draft that the edit touches, before and after. */
export const EDITED_SENTENCE = (() => {
  const sentences = DRAFT.match(/[^.?!]+[.?!]/g) ?? [DRAFT];
  return (sentences.find((s) => s.includes(ADDS)) ?? DRAFT).trim();
})();

export interface Ring {
  date: string;
  lines: string[];
  size: number;
}

/** What each post leaves of everyone you could be. Read from the outside in, one sentence. */
export const RINGS: Ring[] = [
  { date: '', lines: ['Anyone'], size: 33 },
  { date: THEN[0]!.date.toUpperCase(), lines: ['in New York'], size: 28 },
  { date: THEN[1]!.date.toUpperCase(), lines: ['who takes the F', 'under the river'], size: 24.5 },
  { date: THEN[2]!.date.toUpperCase(), lines: ['home to a building', 'with a front desk'], size: 21.5 },
  { date: 'NEW POST', lines: ['on one', 'island.'], size: 19.5 },
];

export const RINGS_LABEL =
  'Five nested circles, each the people a post still leaves: anyone, in New York, who takes the F under the river, home to a building with a front desk, on one island.';
