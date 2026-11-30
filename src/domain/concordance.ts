// Compare only the two public passages supplied by the reading view.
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

export function words(text: string): Word[] {
  return Array.from(text.matchAll(/[\p{L}\p{N}]+(?:['’][\p{L}]+)*/gu), (match) => {
    const raw = match[0];
    const lower = raw.toLowerCase().replace(/['’]s$/, '');
    // Weekday names are a common link between schedules and earlier posts.
    // Keep other spellings literal rather than guessing stems.
    const key = lower.replace(
      /^(monday|tuesday|wednesday|thursday|friday|saturday|sunday)s$/,
      '$1',
    );
    return { text: raw, key, start: match.index, end: match.index + raw.length };
  });
}

export function sharedWords(left: Word[], right: Word[]): string[] {
  const keys = new Set(right.map((word) => word.key));
  return [
    ...new Set(
      left
        .filter((word) => word.key.length > 2 && !common.has(word.key) && keys.has(word.key))
        .map((word) => word.key),
    ),
  ];
}

// Keep whole words and prefer a clause boundary when it follows the selection.
export function excerptWindow(text: string, tokens: Word[], focus: number, length: number) {
  const first = Math.max(0, Math.min(Math.max(0, focus) - 3, tokens.length - length));
  let last = Math.min(tokens.length, first + length);
  for (let i = Math.max(first + 3, focus); i < last - 1; i++) {
    const gap = text.slice(tokens[i]!.end, tokens[i + 1]!.start);
    if (/[,;.!?]/.test(gap)) {
      last = i + 1;
      break;
    }
  }
  return { first, last };
}
