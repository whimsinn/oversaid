import { LIMITS } from '../domain/types';
import { clearedRun, recentAccountRuns } from './runHistory';
import type { AliasNotebook, OversaidDriveLibrary, SavedWriting } from './driveLibrary';

function mergeItems<T extends { readonly id: string }>(base: readonly T[], local: readonly T[], remote: readonly T[],
  changed: (a: T, b: T) => boolean, combine?: (b: T | undefined, l: T, r: T) => T): T[] {
  const before = new Map(base.map(item => [item.id, item]));
  const next = new Map(remote.map(item => [item.id, item]));
  const localIds = new Set(local.map(item => item.id));
  for (const id of before.keys()) if (!localIds.has(id)) next.delete(id);
  for (const item of local) {
    const old = before.get(item.id);
    if (old && !changed(old, item)) continue;
    const other = next.get(item.id);
    // The other copy can exist without a base: an upload may reach Drive although its reply is lost.
    next.set(item.id, combine && other ? combine(old, item, other) : item);
  }
  return [...next.values()];
}
const writingChanged = (a: SavedWriting, b: SavedWriting) => a.text !== b.text ||
  a.localLabel !== b.localLabel || a.suppliedDate !== b.suppliedDate || Boolean(a.excluded) !== Boolean(b.excluded);
function mergeWriting(base: SavedWriting | undefined, local: SavedWriting, remote: SavedWriting): SavedWriting {
  if (!base) return local;
  return {
    ...remote,
    text: local.text === base.text ? remote.text : local.text,
    suppliedDate: local.suppliedDate === base.suppliedDate ? remote.suppliedDate : local.suppliedDate,
    localLabel: local.localLabel === base.localLabel ? remote.localLabel : local.localLabel,
    excluded: Boolean(local.excluded) === Boolean(base.excluded) ? remote.excluded : local.excluded,
    updatedAt: local.updatedAt,
  };
}
const different = <T,>(a: T, b: T) => a !== b && JSON.stringify(a) !== JSON.stringify(b);

// Every device gives the overflow of an alias the same ID, so no device makes a second copy of it.
const PART = /_part(\d+)$/;
export const isOverflowAlias = (alias: AliasNotebook) => PART.test(alias.id);

const partOf = (id: string) => Number(PART.exec(id)?.[1] ?? 1);
const nextPartId = (id: string) => `${id.replace(PART, '')}_part${partOf(id) + 1}`;
/** The alias that holds the posts this one has no room for. */
export const overflowOf = (aliases: readonly AliasNotebook[], id: string) =>
  aliases.find(a => a.id === nextPartId(id) && a.writings.length > 0);

/** Moves the posts past an alias's limit into a further alias, "Name (2)", so that none are dropped. */
export function splitFullAliases(aliases: readonly AliasNotebook[]): AliasNotebook[] {
  const out = [...aliases];
  for (let at; (at = out.findIndex(a => a.writings.length > LIMITS.MAX_LIBRARY_EXCERPTS)) >= 0;) {
    const full = out[at]!;
    const part = partOf(full.id) + 1;
    const id = nextPartId(full.id);
    const name = part > 2 ? full.name.replace(/ \(\d+\)$/, '') : full.name;
    const there = out.findIndex(a => a.id === id);
    const next = out[there] ?? { id, name: `${name.slice(0, 42)} (${part})`, writings: [], updatedAt: full.updatedAt };
    const writings = new Map(next.writings.map(w => [w.id, w]));
    for (const post of full.writings.slice(LIMITS.MAX_LIBRARY_EXCERPTS)) {
      // Two posts under one ID would make the file unreadable, so a different post gets its own.
      let own = post;
      for (let other; (other = writings.get(own.id)) && writingChanged(other, own);) own = { ...own, id: own.id + '_2' };
      writings.set(own.id, own);
    }
    out[at] = { ...full, writings: full.writings.slice(0, LIMITS.MAX_LIBRARY_EXCERPTS) };
    out.splice(there < 0 ? at + 1 : there, there < 0 ? 0 : 1, { ...next, writings: [...writings.values()] });
  }
  return out;
}

/** Puts posts that a save has moved to an overflow alias there in this copy too, so that later edits and deletions reach them. */
function followMovedPosts(library: OversaidDriveLibrary, remote: OversaidDriveLibrary): OversaidDriveLibrary {
  const parts = remote.aliases.filter(isOverflowAlias);
  if (!parts.length) return library;
  const aliases = new Map(library.aliases.map(a => [a.id, a]));
  for (const part of parts) if (!aliases.has(part.id)) aliases.set(part.id, { ...part, writings: [] });
  for (const part of parts) {
    const moved = new Set(part.writings.map(w => w.id));
    for (const from of aliases.values()) {
      if (from.id === part.id || from.id.replace(PART, '') !== part.id.replace(PART, '')) continue;
      const to = aliases.get(part.id)!;
      const known = new Set([...to.writings, ...remote.aliases.find(a => a.id === from.id)?.writings ?? []].map(w => w.id));
      const leaving = from.writings.filter(w => moved.has(w.id) && !known.has(w.id));
      if (!leaving.length) continue;
      const left = new Set(leaving);
      aliases.set(from.id, { ...from, writings: from.writings.filter(w => !left.has(w)) });
      aliases.set(to.id, { ...to, writings: [...to.writings, ...leaving] });
    }
  }
  return { ...library, aliases: [...aliases.values()] };
}

export function mergeAccountChanges(base: OversaidDriveLibrary, local: OversaidDriveLibrary, remote: OversaidDriveLibrary): OversaidDriveLibrary {
  const combine = (b: AliasNotebook | undefined, l: AliasNotebook, r: AliasNotebook): AliasNotebook => ({
    ...r, name: b?.name === l.name ? r.name : l.name,
    writings: mergeItems(b?.writings ?? [], l.writings, r.writings, writingChanged, mergeWriting), updatedAt: l.updatedAt,
  });
  const aliases = splitFullAliases(mergeItems(followMovedPosts(base, remote).aliases, followMovedPosts(local, remote).aliases,
    remote.aliases, different, combine))
    .filter(a => a.writings.length || !isOverflowAlias(a) || local.aliases.some(l => l.id === a.id));
  if (!aliases.length) aliases.push(local.aliases[0]!);
  const chosen = base.activeAliasId === local.activeAliasId ? remote.activeAliasId : local.activeAliasId;
  const runsClearedAt = [local.runsClearedAt ?? '', remote.runsClearedAt ?? ''].sort()[1];
  return {
    ...remote, ...(runsClearedAt ? { runsClearedAt } : {}), aliases, activeAliasId: aliases.some(a => a.id === chosen) ? chosen : aliases[0]!.id,
    runs: recentAccountRuns(mergeItems(base.runs ?? [], local.runs ?? [], remote.runs ?? [], different))
      .filter(run => !clearedRun(run, runsClearedAt)),
    saveRuns: local.saveRuns !== base.saveRuns ? local.saveRuns : remote.saveRuns,
    updatedAt: local.updatedAt,
  };
}
