import { recentAccountRuns } from './runHistory';
import type { AliasNotebook, OversaidDriveLibrary, SavedWriting } from './driveLibrary';

function mergeItems<T extends { readonly id: string }>(base: readonly T[], local: readonly T[], remote: readonly T[],
  changed: (a: T, b: T) => boolean, combine?: (b: T, l: T, r: T) => T): T[] {
  const before = new Map(base.map(item => [item.id, item]));
  const next = new Map(remote.map(item => [item.id, item]));
  const localIds = new Set(local.map(item => item.id));
  for (const id of before.keys()) if (!localIds.has(id)) next.delete(id);
  for (const item of local) {
    const old = before.get(item.id);
    if (old && !changed(old, item)) continue;
    const other = next.get(item.id);
    next.set(item.id, combine && old && other ? combine(old, item, other) : item);
  }
  return [...next.values()];
}
const writingChanged = (a: SavedWriting, b: SavedWriting) => a.text !== b.text ||
  a.localLabel !== b.localLabel || a.suppliedDate !== b.suppliedDate || Boolean(a.excluded) !== Boolean(b.excluded);
function mergeWriting(base: SavedWriting, local: SavedWriting, remote: SavedWriting): SavedWriting {
  return {
    ...remote,
    text: local.text === base.text ? remote.text : local.text,
    suppliedDate: local.suppliedDate === base.suppliedDate ? remote.suppliedDate : local.suppliedDate,
    localLabel: local.localLabel === base.localLabel ? remote.localLabel : local.localLabel,
    excluded: Boolean(local.excluded) === Boolean(base.excluded) ? remote.excluded : local.excluded,
    updatedAt: local.updatedAt,
  };
}
const different = <T,>(a: T, b: T) => JSON.stringify(a) !== JSON.stringify(b);

export function mergeAccountChanges(base: OversaidDriveLibrary, local: OversaidDriveLibrary, remote: OversaidDriveLibrary): OversaidDriveLibrary {
  const combine = (b: AliasNotebook, l: AliasNotebook, r: AliasNotebook): AliasNotebook => ({
    ...r, name: b.name === l.name ? r.name : l.name,
    writings: mergeItems(b.writings, l.writings, r.writings, writingChanged, mergeWriting), updatedAt: l.updatedAt,
  });
  const aliases = mergeItems(base.aliases, local.aliases, remote.aliases, different, combine);
  if (!aliases.length) aliases.push(local.aliases[0]!);
  const chosen = base.activeAliasId === local.activeAliasId ? remote.activeAliasId : local.activeAliasId;
  return {
    ...remote, aliases, activeAliasId: aliases.some(a => a.id === chosen) ? chosen : aliases[0]!.id,
    runs: recentAccountRuns(mergeItems(base.runs ?? [], local.runs ?? [], remote.runs ?? [], different)),
    saveRuns: local.saveRuns !== base.saveRuns ? local.saveRuns : remote.saveRuns,
    updatedAt: local.updatedAt,
  };
}
