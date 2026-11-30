/**
 * Each post keeps one colour everywhere: its dot, and the underline under any words a reader joined. The
 * colours are the landing's marks along the magma scale: earlier posts take a quarter to three quarters of it
 * by position, so their colours stay put as posts are included or left out, and this post takes the end.
 */

const mix = (a: string, b: string, f: number) => {
  const share = Math.round((1 - f) * 1000) / 10;
  if (share >= 100) return `var(${a})`;
  if (share <= 0) return `var(${b})`;
  return `color-mix(in oklab, var(${a}) ${share}%, var(${b}))`;
};

const along = (stops: readonly string[], p: number) => {
  const x = Math.min(1, Math.max(0, p)) * (stops.length - 1);
  const i = Math.min(stops.length - 2, Math.floor(x));
  return mix(stops[i]!, stops[i + 1]!, x - i);
};

/** The mark colour at a position on the scale: m1 at a quarter, m4 for this post. */
export const markAt = (p: number) => along(['--m1', '--m1', '--m2', '--m3', '--m4'], p);

/** An earlier post's position on the scale, from its place among all earlier posts. */
export const earlierAt = (slot: number, count: number) => (count <= 1 ? 0.5 : 0.25 + (0.5 * slot) / (count - 1));
