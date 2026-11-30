/**
 * Unified 14px status-icon family and small instrument glyphs matching the m17 workspace spec.
 */
export function StatusGlyph({ kind }: { kind: 'exposed' | 'changed' | 'already_public' | 'clear' | 'conflict' }) {
  if (kind === 'changed') {
    return (
      <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true">
        <circle cx="7" cy="7" r="6" fill="var(--ws-change)" />
        <path
          d="m4.6 7.1 1.6 1.6 3.2-3.4"
          fill="none"
          stroke="var(--ws-box-bot)"
          strokeWidth="1.5"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    );
  }
  if (kind === 'exposed') {
    return (
      <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true">
        <circle cx="7" cy="7" r="5.4" fill="none" stroke="var(--ws-risk)" strokeWidth="1.3" />
        <circle cx="7" cy="7" r="2.2" fill="var(--ws-risk)" />
      </svg>
    );
  }
  if (kind === 'already_public') {
    return (
      <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true">
        <circle cx="7" cy="7" r="5.4" fill="none" stroke="var(--ws-known)" strokeWidth="1.3" />
        <path d="M7 3.2a3.8 3.8 0 0 0 0 7.6z" fill="var(--ws-known)" />
      </svg>
    );
  }
  if (kind === 'conflict') {
    return (
      <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true">
        <circle cx="7" cy="7" r="5.4" fill="none" stroke="var(--ws-risk)" strokeWidth="1.3" />
        <path d="M7 4.2v3.3M7 9.6v.4" stroke="var(--ws-risk)" strokeWidth="1.4" strokeLinecap="round" />
      </svg>
    );
  }
  return (
    <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true">
      <circle cx="7" cy="7" r="5.4" fill="none" stroke="var(--ws-faint)" strokeOpacity=".6" strokeWidth="1.3" />
      <path d="M4.9 7h4.2" stroke="var(--ws-faint)" strokeWidth="1.3" strokeLinecap="round" />
    </svg>
  );
}

export function ChevDown({ className }: { className?: string }) {
  return (
    <svg className={className} width="10" height="10" viewBox="0 0 10 10" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="m2.5 4 2.5 2.5L7.5 4" />
    </svg>
  );
}

export function ChevRight({ className }: { className?: string }) {
  return (
    <svg className={className} width="10" height="10" viewBox="0 0 10 10" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="m4 2.5 2.5 2.5L4 7.5" />
    </svg>
  );
}

export function ReturnGlyph() {
  return (
    <svg width="10" height="10" viewBox="0 0 10 10" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M8.5 1.8v3.7h-7M3.8 3.2 1.5 5.5l2.3 2.3" />
    </svg>
  );
}

export function SearchGlyph() {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
      <circle cx="7" cy="7" r="4.2" />
      <path d="m10.2 10.2 3 3" strokeLinecap="round" />
    </svg>
  );
}
