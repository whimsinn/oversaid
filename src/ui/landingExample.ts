import { FICTIONAL_EXAMPLES } from '../domain/examples';
import { formatCompactDate } from '../domain/relevance';

/** The featured fictional example, shaped for the landing: four posts, the phrase in each that narrows, and the edit. */

const EX = FICTIONAL_EXAMPLES[0]!;
export const DRAFT = EX.candidateText;

export function range(text: string, phrase: string): { start: number; end: number } {
  const i = Math.max(0, text.indexOf(phrase));
  return { start: i, end: i + phrase.length };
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
  { date: formatCompactDate(EX.excerpts[0]!.suppliedDate), text: EX.excerpts[0]!.text, phrase: '$9 iced coffee in Midtown', says: 'in New York' },
  { date: formatCompactDate(EX.excerpts[1]!.suppliedDate), text: EX.excerpts[1]!.text, phrase: 'the F train under the river', says: 'who takes the F under the river' },
  { date: formatCompactDate(EX.excerpts[2]!.suppliedDate), text: EX.excerpts[2]!.text, phrase: 'open by the front desk', says: 'home to a building with a front desk' },
];

/** What the new post adds. */
export const ADDS = 'the tram stop';
export const NOW: ExamplePost = { date: 'New post', text: DRAFT, phrase: ADDS, says: 'on one island' };
/** The words the edit replaces in it: shared words either side, then what was and what is. */
export const EDIT = { head: 'the', was: 'tram', now: 'transit', tail: 'stop' };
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
