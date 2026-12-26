import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const css = readFileSync('src/ui/workspace.css', 'utf8');
type Colour = number[];

const parse = (value: string): Colour => value.startsWith('#')
  ? [1, 3, 5].map(i => parseInt(value.slice(i, i + 2), 16)).concat(1)
  : value.match(/[\d.]+/g)!.map(Number);
const over = (top: Colour, under: Colour): Colour => [0, 1, 2].map(i => top[i]! * top[3]! + under[i]! * (1 - top[3]!)).concat(1);
const luminance = (colour: Colour) => {
  const [r, g, b] = colour.map(v => v / 255).map(v => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
};
const ratio = (a: Colour, b: Colour) => {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (light! + 0.05) / (dark! + 0.05);
};

describe.each(['void', 'paper', 'chrome', 'dusk'])('%s theme', (theme) => {
  const block = css.split(`:root[data-theme='${theme}'] {`)[1]!.split('}')[0]!;
  const token = (name: string) => parse(block.match(new RegExp(`--ws-${name}: ([^;]+);`))![1]!);

  it('keeps the label of the send button readable', () => {
    expect(css).toMatch(/\.ws-btn\.cloud \{[^}]*color: var\(--ws-cloud-ink\)/);
    expect(ratio(token('cloud-ink'), token('cloud'))).toBeGreaterThanOrEqual(4.5);
  });

  it('keeps dates and hints readable on every surface that carries them', () => {
    const page = token('bg');
    const box = [token('box-top'), token('box-bot'), over(token('foot'), token('box-bot'))];
    const surfaces = [page, over(token('halo'), page), token('pop'), ...box];
    const tinted = surfaces.flatMap(s => ['sel', 'well', 'tok'].map(name => over(token(name), s)));
    const nested = box.flatMap(s => ['well', 'tok'].map(name => over(token(name), over(token('sel'), s))));
    const keycaps = box.map(s => over(token('kbd'), s));
    const worst = Math.min(...[...surfaces, ...tinted, ...nested, ...keycaps].map(s => ratio(token('faint'), s)));
    expect(worst).toBeGreaterThanOrEqual(4.5);
  });
});
