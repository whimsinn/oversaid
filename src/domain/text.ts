import { LIMITS } from './types';

/** Posts with the same key are the same post. Letter case and spacing don't count. */
export function postKey(text: string): string {
  return text.trim().toLowerCase().replace(/\s+/g, ' ');
}

/** Cuts a post to the longest length Oversaid stores, without splitting an emoji in half. */
export function clipPost(text: string): string {
  const max = LIMITS.MAX_EXCERPT_CHARS;
  if (text.length <= max) return text;
  const last = text.charCodeAt(max - 1);
  const splitsPair = last >= 0xd800 && last <= 0xdbff;
  return text.slice(0, splitsPair ? max - 1 : max);
}

/** Keeps the most recently dated posts when there is room for only some of them. Their order stays the same. */
export function keepNewest<T extends { readonly suppliedDate?: string }>(posts: readonly T[], room: number): T[] {
  if (posts.length <= room) return [...posts];
  const date = (i: number) => posts[i]!.suppliedDate ?? '';
  const newestFirst = posts
    .map((_, i) => i)
    .sort((a, b) => (date(a) === date(b) ? a - b : date(a) < date(b) ? 1 : -1));
  const kept = new Set(newestFirst.slice(0, room));
  return posts.filter((_, i) => kept.has(i));
}

/** The writer's own calendar day as YYYY-MM-DD. An ISO timestamp would give the day in Greenwich. */
export function localDay(now = new Date()): string {
  const two = (n: number) => String(n).padStart(2, '0');
  return `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())}`;
}
