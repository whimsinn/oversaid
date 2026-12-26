import type { KeyboardEvent } from 'react';

const items = (menu: Element | null | undefined) =>
  [...(menu?.querySelectorAll<HTMLElement>('button:not(:disabled), a[href]') ?? [])];

export function focusFirstItem(menu: Element | null | undefined) {
  items(menu)[0]?.focus({ preventScroll: true });
}

/** Arrow keys, Home and End move through an open menu. A text field inside it keeps its own keys. */
export function moveInMenu(e: KeyboardEvent<HTMLElement>) {
  if (!['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(e.key) || e.target instanceof HTMLInputElement) return;
  const all = items(e.currentTarget);
  const at = all.indexOf(document.activeElement as HTMLElement);
  const next = e.key === 'Home' ? 0 : e.key === 'End' ? all.length - 1 :
    (at + (e.key === 'ArrowUp' ? -1 : 1) + all.length) % all.length;
  e.preventDefault();
  all[next]?.focus();
}
