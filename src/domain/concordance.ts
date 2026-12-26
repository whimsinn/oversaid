export interface Word {
  text: string;
  start: number;
  end: number;
  key: string;
}

const common = new Set(
  'a an and are as at be been but by can could did do does for from had has have he her him his how i if in into is it its me my of on one or our should so some that the their them then there they this those to us was we were what when which who will with would you your'.split(
    ' ',
  ),
);

/** "don't", "we've" and "she'll" say nothing about the writer, however common the rest of the sentence. */
const CONTRACTION = /'(?:t|m|re|ve|ll|d)$/;
export const isContraction = (key: string) => CONTRACTION.test(key);

const WORD = /[\p{L}\p{N}]+(?:['’][\p{L}]+)*/gu;
const WEEKDAYS = /^(monday|tuesday|wednesday|thursday|friday|saturday|sunday)s$/;

/**
 * The form in which two words are compared: lower case and without a possessive. Weekday names are a common
 * link between schedules and earlier posts, so they lose their plural. Other spellings stay literal.
 */
function wordKey(raw: string): string {
  let key = raw.toLowerCase();
  if (/['’]/.test(key)) key = key.replace(/’/g, "'").replace(/'s$/, '');
  return key.endsWith('days') ? key.replace(WEEKDAYS, '$1') : key;
}

/** Matches any word or phrase of a list, also in the plural: "company" finds "companies" and "church" finds "churches". */
export function anyWord(list: RegExp, flags = 'i'): RegExp {
  return new RegExp(`\\b(?:${list.source.replace(/y(?=\||$)/g, '(?:y|ies)')})(?:e?s)?\\b`, flags);
}

export function wordKeys(text: string): string[] {
  return (text.match(WORD) ?? []).map(wordKey);
}

export function words(text: string): Word[] {
  return Array.from(text.matchAll(WORD), (match) => ({
    text: match[0],
    key: wordKey(match[0]),
    start: match.index,
    end: match.index + match[0].length,
  }));
}

export function sharedWords(left: Word[], right: Word[]): string[] {
  const keys = new Set(right.map((word) => word.key));
  return [
    ...new Set(
      left
        .filter((word) => word.key.length > 2 && !common.has(word.key) && !isContraction(word.key) && keys.has(word.key))
        .map((word) => word.key),
    ),
  ];
}
