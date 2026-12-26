import type { CSSProperties } from 'react';
import type { Ring } from './landingExample';

/**
 * The narrowing disc. Each circle is the set of people a post still leaves, closing in on one point. Every
 * circle is the same disc scaled about that point, so each sits inside the last and the bands thicken on the
 * far side, where each carries, in words, what its post gives away. Read from the top, the bands make one
 * sentence. Inside each band the colour steps a little toward the next, so the whole reads as one gradient
 * narrowing to its core. The colours are the magma scale from scientific plots: dark for many, bright for one.
 *
 * `upto` shows the circles one post at a time; a hidden circle waits at the size of the one before it, so it
 * closes in when it appears. `proposed` takes the core away and leaves its outline.
 */

const C0 = { x: 300, y: 300 };
const R0 = 292;
const E = 0.6;
const ANGLE = 101;
const S = [1, 0.79, 0.58, 0.38, 0.17];
const SUB = [0.25, 0.5, 0.75];
const STEP = 420;

const rad = (d: number) => (d * Math.PI) / 180;
const f2 = (n: number) => n.toFixed(2);
const T = { x: C0.x + Math.cos(rad(ANGLE)) * E * R0, y: C0.y + Math.sin(rad(ANGLE)) * E * R0 };
const disc = (s: number) => ({ x: T.x + (C0.x - T.x) * s, y: T.y + (C0.y - T.y) * s, r: R0 * s });
const DISCS = S.map(disc);
const LAST = S.length - 1;

/** Each band's own disc, then three steps inside it toward the next band's colour (the core steps toward white heat). */
const LAYERS = S.flatMap((s, k) => {
  const next = k < LAST ? S[k + 1]! : 0.04;
  const parent = k === 0 ? s / 0.94 : S[k - 1]!;
  return [0, ...SUB].map((t, step) => {
    const sk = s - (s - next) * t;
    return { k, s: sk, step, from: parent / sk };
  });
});

export function NarrowDisc({
  rings,
  label,
  upto = LAST,
  proposed = false,
  intro = false,
  hot = null,
  onHot,
  className = '',
}: {
  rings: Ring[];
  label: string;
  upto?: number;
  proposed?: boolean;
  intro?: boolean;
  hot?: number | null;
  onHot?: (k: number | null) => void;
  className?: string;
}) {
  const core = DISCS[LAST]!;
  const off = (k: number) => k > upto;
  const gone = (k: number) => k === LAST && proposed;

  return (
    <svg
      className={`nw-disc ${intro ? 'is-intro' : ''} ${onHot ? 'is-interactive' : ''} ${className}`}
      viewBox="0 0 600 600"
      role="img"
      aria-label={label}
    >
      {LAYERS.map((l, i) => {
        const d = disc(l.s);
        return (
          <circle
            key={i}
            className={`nw-ring nw-r${l.k} nw-s${l.step} ${off(l.k) ? 'is-off' : ''} ${gone(l.k) ? 'is-gone' : ''}`}
            cx={f2(d.x)}
            cy={f2(d.y)}
            r={f2(d.r)}
            style={
              {
                '--from': l.from,
                transformOrigin: `${f2(T.x)}px ${f2(T.y)}px`,
                animationDelay: `${l.k * STEP + l.step * 40}ms`,
              } as CSSProperties
            }
          />
        );
      })}
      {proposed && upto >= LAST && <circle className="nw-ghost" cx={f2(core.x)} cy={f2(core.y)} r={f2(core.r)} />}
      {DISCS.map((d, k) => (
        <circle
          key={`h${k}`}
          className={`nw-hit ${hot === k ? 'is-hot' : ''} ${off(k) || gone(k) ? 'is-gone' : ''}`}
          cx={f2(d.x)}
          cy={f2(d.y)}
          r={f2(d.r)}
          onMouseEnter={onHot ? () => onHot(k) : undefined}
          onMouseLeave={onHot ? () => onHot(null) : undefined}
        />
      ))}
      {rings.map((ring, k) => {
        const d = DISCS[k]!;
        const top = d.y - d.r;
        const next = k < LAST ? DISCS[k + 1]!.y - DISCS[k + 1]!.r : d.y + d.r;
        const mid = k < LAST ? (top + next) / 2 : d.y;
        const lead = ring.size * 1.08;
        const dateH = ring.date ? 16 : 0;
        const h = dateH + lead * ring.lines.length;
        const y0 = mid - h / 2;
        return (
          <g
            key={k}
            className={`nw-say nw-on${k} ${off(k) ? 'is-off' : ''} ${gone(k) ? 'is-gone' : ''}`}
            style={{ animationDelay: `${k * STEP + 300}ms` }}
          >
            {ring.date && (
              <text className="nw-date" x={f2(d.x)} y={f2(y0 + 8)} textAnchor="middle">
                {ring.date}
              </text>
            )}
            {ring.lines.map((ln, i) => (
              <text key={i} className="nw-line" x={f2(d.x)} y={f2(y0 + dateH + lead * (i + 0.8))} textAnchor="middle" fontSize={ring.size}>
                {ln}
              </text>
            ))}
          </g>
        );
      })}
    </svg>
  );
}
