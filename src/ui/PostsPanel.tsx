import { useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react';
import type { PostEntry } from '../storage/signInReturn';
import { parseBulkExcerpts } from '../domain/importExcerpts';
import { formatCompactDate } from '../domain/relevance';
import { LIMITS, type Excerpt } from '../domain/types';
import { SearchGlyph } from './WorkspaceIcons';

const PAGE_SIZE = 20;

/**
 * Searchable, bounded inline earlier-post library supporting up to 5,000 posts,
 * drag-and-drop & multi-format file import (Oversaid JSON, Reddit, Mastodon, X, CSV, plain text),
 * multi-post paste, JSON export, and single-post editing strictly on-device.
 */
export function PostsPanel({
  excerpts,
  pickedIds,
  entry,
  onImportComplete,
  onLoadExample,
  onExportLibrary,
  dispatch,
}: {
  excerpts: readonly Excerpt[];
  pickedIds?: ReadonlySet<string>;
  entry: RefObject<PostEntry | null>;
  onImportComplete: (message: string) => void;
  onLoadExample: () => void;
  onExportLibrary?: () => void;
  dispatch: (action: any) => void;
}) {
  const [query, setQuery] = useState('');
  const [tab, setTab] = useState<'all' | 'included' | 'leftout' | 'picked'>('all');
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [blankEdit, setBlankEdit] = useState<string | null>(null);
  const [addingMode, setAddingMode] = useState<PostEntry['addingMode']>(entry.current?.addingMode ?? 'none');
  const [singleText, setSingleText] = useState(entry.current?.singleText ?? '');
  const [singleDate, setSingleDate] = useState(entry.current?.singleDate ?? '');
  const [pasteText, setPasteText] = useState(entry.current?.pasteText ?? '');
  useLayoutEffect(() => {
    entry.current = { addingMode, singleText, singleDate, pasteText };
    return () => { entry.current = null; };
  }, [entry, addingMode, singleText, singleDate, pasteText]);
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);
  const [dragOver, setDragOver] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const nonEmpty = useMemo(() => excerpts.filter((e) => e.text.trim().length > 0), [excerpts]);
  const includedCount = useMemo(() => nonEmpty.filter((e) => e.selected).length, [nonEmpty]);
  const leftOutCount = nonEmpty.length - includedCount;

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = nonEmpty.filter((ex) => {
      if (tab === 'included' && !ex.selected) return false;
      if (tab === 'leftout' && ex.selected) return false;
      if (tab === 'picked' && (!pickedIds || !pickedIds.has(ex.id))) return false;
      if (!q || ex.id === expandedId) return true;
      return (
        ex.text.toLowerCase().includes(q) ||
        ex.suppliedDate.toLowerCase().includes(q) ||
        ex.localLabel.toLowerCase().includes(q)
      );
    });
    // Sort newest dated first, keeping original insertion order for undated items.
    return [...list].sort((a, b) => {
      const da = a.suppliedDate.trim();
      const db = b.suppliedDate.trim();
      if (da && db && da !== db) return db.localeCompare(da);
      if (da && !db) return -1;
      if (!da && db) return 1;
      return 0;
    });
  }, [nonEmpty, tab, pickedIds, query, expandedId]);

  const pastePreview = useMemo(() => (pasteText.trim() ? parseBulkExcerpts(pasteText) : null), [pasteText]);

  const handleBulkImport = (rawText: string, filename = '') => {
    const result = parseBulkExcerpts(rawText, filename);
    if (result.items.length === 0) {
      onImportComplete(result.notice ?? 'No posts found in that input. Use one post per paragraph, JSON, or CSV.');
      return;
    }
    const existingKeys = new Set(excerpts.map((e) => e.text.trim().toLowerCase().replace(/\s+/g, ' ')));
    const freshCount = result.items.filter(
      (item) => !existingKeys.has(item.text.trim().toLowerCase().replace(/\s+/g, ' ')),
    ).length;
    const room = Math.max(0, LIMITS.MAX_LIBRARY_EXCERPTS - excerpts.length);
    const actualAdded = Math.min(freshCount, room);

    dispatch({ type: 'BULK_ADD_EXCERPTS', items: result.items });
    setAddingMode('none');
    setPasteText('');

    const parts = [`Imported ${actualAdded} earlier ${actualAdded === 1 ? 'post' : 'posts'}`];
    if (result.format !== 'text') parts[0] += ` (${result.format})`;
    const dupes = result.items.length - freshCount;
    if (dupes > 0) parts.push(`${dupes} duplicate${dupes === 1 ? '' : 's'} skipped`);
    if (result.truncatedCount > 0) parts.push(`${result.truncatedCount} trimmed to ${LIMITS.MAX_EXCERPT_CHARS} chars`);
    if (result.exceedsLibraryLimit || freshCount > room) parts.push(`additional posts skipped at the ${LIMITS.MAX_LIBRARY_EXCERPTS.toLocaleString()}-post limit`);
    onImportComplete([parts.join(' · ') + '.', result.notice].filter(Boolean).join(' '));
  };

  const readFile = async (file: File) => {
    const input = fileRef.current;
    if (!input) return;
    input.value = '';
    if (/\.(zip|tar|gz|tgz|bz2|zst)$/i.test(file.name)) {
      onImportComplete('Extract the archive first, then choose the file containing your posts, such as outbox.json or tweets.js.');
      return;
    }
    try {
      const text = await file.text();
      if (input.isConnected) handleBulkImport(text, file.name);
    } catch {
      if (input.isConnected) onImportComplete('Could not read the post file. Choose it again.');
    }
  };

  const addSinglePost = () => {
    const cleaned = singleText.trim();
    if (!cleaned || cleaned.length > LIMITS.MAX_EXCERPT_CHARS || excerpts.length >= LIMITS.MAX_LIBRARY_EXCERPTS) return;
    dispatch({
      type: 'ADD_EXCERPT',
      text: cleaned,
      suppliedDate: singleDate.trim(),
      selected: true,
    });
    setSingleText('');
    setSingleDate('');
    setAddingMode('none');
  };

  const shown = filtered.slice(0, visibleCount);
  const remaining = Math.max(0, filtered.length - shown.length);

  return (
    <section
      aria-label="In public: what others can read"
      className={`ws-dropzone ${dragOver ? 'is-dragover' : ''}`}
      onDragOver={(e) => {
        if (e.dataTransfer?.types?.includes('Files')) {
          e.preventDefault();
          setDragOver(true);
        }
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
          setDragOver(false);
        }
      }}
      onDrop={(e) => {
        e.preventDefault();
        setDragOver(false);
        const file = e.dataTransfer?.files?.[0];
        if (!file) return;
        void readFile(file);
      }}
    >
      <input
        ref={fileRef}
        type="file"
        accept=".json,.jsonl,.ndjson,.csv,.tsv,.txt,.js,application/json,text/plain,text/csv"
        hidden
        aria-hidden="true"
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (!file) return;
          void readFile(file);
        }}
      />

      <div className="ws-search">
        <SearchGlyph />
        <input
          type="search"
          aria-label="Search earlier posts"
          placeholder={
            nonEmpty.length > 0
              ? `Search ${nonEmpty.length.toLocaleString()} earlier posts`
              : 'Search earlier posts'
          }
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setExpandedId(null);
            setVisibleCount(PAGE_SIZE);
          }}
        />
        <button
          type="button"
          className="ws-mini-btn"
          onClick={() => setAddingMode(addingMode === 'single' ? 'none' : 'single')}
        >
          + Add
        </button>
        <button
          type="button"
          className="ws-mini-btn"
          onClick={() => setAddingMode(addingMode === 'paste' ? 'none' : 'paste')}
        >
          Paste multiple
        </button>
        <button
          type="button"
          className="ws-mini-btn"
          onClick={() => fileRef.current?.click()}
        >
          Import file
        </button>
      </div>

      {addingMode === 'single' && (
        <div className="ws-import-box">
          <textarea
            aria-label="Text of new earlier post"
            placeholder="Paste a post you’ve published under this name."
            value={singleText}
            autoFocus
            onChange={(e) => setSingleText(e.target.value)}
          />
          {singleText.trim().length > LIMITS.MAX_EXCERPT_CHARS && <span role="status">Shorten this post to {LIMITS.MAX_EXCERPT_CHARS.toLocaleString()} characters to add it.</span>}
          {excerpts.length >= LIMITS.MAX_LIBRARY_EXCERPTS && <span role="status">Your archive is full. Remove a post to add another.</span>}
          <div className="ws-prow-edit-bar">
            <input
              type="text"
              aria-label="Date of new earlier post"
              placeholder="YYYY-MM (optional)"
              value={singleDate}
              onChange={(e) => setSingleDate(e.target.value)}
            />
            <span className="ws-foot-sp" />
            <button type="button" className="ws-btn ghost no-kbd" onClick={() => setAddingMode('none')}>
              Cancel
            </button>
            <button
              type="button"
              className="ws-btn primary no-kbd"
              disabled={!singleText.trim() || singleText.trim().length > LIMITS.MAX_EXCERPT_CHARS || excerpts.length >= LIMITS.MAX_LIBRARY_EXCERPTS}
              onClick={addSinglePost}
            >
              Add post
            </button>
          </div>
        </div>
      )}

      {addingMode === 'paste' && (
        <div className="ws-import-box">
          <span style={{ fontSize: 12.5, color: 'var(--ws-muted)' }}>
            Leave a blank line between posts. To add a date, start the post with <code>2025-09:</code>. You can also paste JSON or CSV.
          </span>
          <textarea
            aria-label="Bulk paste earlier posts"
            placeholder={'2025-05: Bought a $9 iced coffee in Midtown…\n\n2025-09: Stuck on the F train under the river…'}
            value={pasteText}
            autoFocus
            onChange={(e) => setPasteText(e.target.value)}
          />
          <div className="ws-prow-edit-bar">
            <span style={{ fontSize: 12, color: 'var(--ws-faint)' }}>
              {pastePreview
                ? [`Detected ${pastePreview.items.length.toLocaleString()}${pastePreview.exceedsLibraryLimit ? '+' : ''} ${pastePreview.items.length === 1 ? 'post' : 'posts'} (${pastePreview.format})`, pastePreview.notice].filter(Boolean).join(' ')
                : 'Posts are added to your current alias.'}
            </span>
            <span className="ws-foot-sp" />
            <button type="button" className="ws-btn ghost no-kbd" onClick={() => setAddingMode('none')}>
              Cancel
            </button>
            <button
              type="button"
              className="ws-btn primary no-kbd"
              disabled={!pastePreview || pastePreview.items.length === 0}
              onClick={() => handleBulkImport(pasteText)}
            >
              Import {pastePreview?.items.length ?? 0}
            </button>
          </div>
        </div>
      )}

      {nonEmpty.length === 0 && addingMode === 'none' ? (
        <div className="ws-empty-posts">
          <b>Add earlier posts from this account</b>
          <p>
            Oversaid checks these alongside your draft. You can leave posts out before sending anything to Gemini.
          </p>
          <div className="ws-empty-actions">
            <button type="button" className="ws-btn primary no-kbd" onClick={() => fileRef.current?.click()}>
              Import a file
            </button>
            <button type="button" className="ws-btn ghost no-kbd" onClick={() => setAddingMode('paste')}>
              Paste posts
            </button>
            <button type="button" className="ws-btn ghost no-kbd" onClick={() => setAddingMode('single')}>
              Add one post
            </button>
            <button type="button" className="ws-btn ghost no-kbd" onClick={onLoadExample}>
              Try the example
            </button>
          </div>
          <span style={{ fontSize: 12, color: 'var(--ws-faint)' }}>
            Import up to {LIMITS.MAX_LIBRARY_EXCERPTS.toLocaleString()} posts. Extract your archive first, then choose the posts file, such as Mastodon’s outbox.json or X’s tweets.js. Reddit exports, Oversaid JSON, CSV and plain text also work.
          </span>
        </div>
      ) : (
        <>
          {nonEmpty.length > 0 && (
            <div className="ws-tabs" role="tablist" aria-label="Filter earlier posts">
              <button
                type="button"
                role="tab"
                aria-selected={tab === 'all'}
                className={`ws-tab ${tab === 'all' ? 'is-on' : ''}`}
                onClick={() => { setTab('all'); setVisibleCount(PAGE_SIZE); }}
              >
                All <span>{nonEmpty.length.toLocaleString()}</span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={tab === 'included'}
                className={`ws-tab ${tab === 'included' ? 'is-on' : ''}`}
                onClick={() => { setTab('included'); setVisibleCount(PAGE_SIZE); }}
              >
                Eligible <span>{includedCount.toLocaleString()}</span>
              </button>
              {(leftOutCount > 0 || tab === 'leftout') && (
                <button
                  type="button"
                  role="tab"
                  aria-selected={tab === 'leftout'}
                  className={`ws-tab ${tab === 'leftout' ? 'is-on' : ''}`}
                  onClick={() => { setTab('leftout'); setVisibleCount(PAGE_SIZE); }}
                >
                  Left out <span>{leftOutCount.toLocaleString()}</span>
                </button>
              )}
              {pickedIds && pickedIds.size > 0 && pickedIds.size < nonEmpty.length && (
                <button
                  type="button"
                  role="tab"
                  aria-selected={tab === 'picked'}
                  className={`ws-tab ${tab === 'picked' ? 'is-on' : ''}`}
                  onClick={() => { setTab('picked'); setVisibleCount(PAGE_SIZE); }}
                >
                  Picked <span>{pickedIds.size}</span>
                </button>
              )}
              {query.trim().length > 0 && filtered.length > 0 && (() => {
                const anySelected = filtered.some((ex) => ex.selected);
                return (
                  <button
                    type="button"
                    className="ws-mini-btn"
                    style={{ marginLeft: 'auto' }}
                    onClick={() =>
                      dispatch({
                        type: 'SET_EXCERPTS_SELECTED',
                        ids: filtered.map((ex) => ex.id),
                        selected: !anySelected,
                      })
                    }
                  >
                    {anySelected
                      ? `Leave ${filtered.length} out`
                      : `Include ${filtered.length}`}
                  </button>
                );
              })()}
              {onExportLibrary && (
                <button
                  type="button"
                  className="ws-mini-btn"
                  style={query.trim().length > 0 && filtered.length > 0 ? undefined : { marginLeft: 'auto' }}
                  onClick={onExportLibrary}
                >
                  Export
                </button>
              )}
            </div>
          )}

          <div className="ws-posts-list">
            {shown.map((ex) => {
              const isOpen = expandedId === ex.id;
              const isPicked = ex.selected && Boolean(pickedIds?.has(ex.id));
              return (
                <div key={ex.id} className={`ws-prow ${ex.selected ? '' : 'is-out'}`}>
                  <button
                    type="button"
                    className="ws-prow-head"
                    aria-expanded={isOpen}
                    onClick={() => { setBlankEdit(null); setExpandedId(isOpen ? null : ex.id); }}
                  >
                    <span className="ws-prow-d">{formatCompactDate(ex.suppliedDate, ex.sourceId)}</span>
                    <span className="ws-prow-t">{ex.text}</span>
                    <span className="ws-prow-meta">
                      {!ex.selected ? 'Left out' : isPicked && tab !== 'picked' ? 'Picked' : ''}
                    </span>
                  </button>
                  {isOpen && (
                    <div className="ws-prow-edit">
                      <textarea
                        aria-label={`Text of earlier post ${ex.sourceId}`}
                        value={blankEdit ?? ex.text}
                        maxLength={LIMITS.MAX_EXCERPT_CHARS}
                        onBlur={() => setBlankEdit(null)}
                        onChange={e => {
                          const text = e.target.value;
                          // An empty field is an intermediate typing state. Remove is the deletion action.
                          setBlankEdit(text.trim() ? null : text);
                          if (text.trim()) dispatch({ type: 'UPDATE_EXCERPT', id: ex.id, patch: { text } });
                        }}
                      />
                      <div className="ws-prow-edit-bar">
                        <input
                          type="text"
                          aria-label={`Date of earlier post ${ex.sourceId}`}
                          placeholder="YYYY-MM"
                          value={ex.suppliedDate}
                          onChange={(e) =>
                            dispatch({ type: 'UPDATE_EXCERPT', id: ex.id, patch: { suppliedDate: e.target.value } })
                          }
                        />
                        <button
                          type="button"
                          className="ws-mini-btn"
                          onClick={() =>
                            dispatch({ type: 'UPDATE_EXCERPT', id: ex.id, patch: { selected: !ex.selected } })
                          }
                        >
                          {ex.selected ? 'Leave out of checks' : 'Include in checks'}
                        </button>
                        <button
                          type="button"
                          className="ws-mini-btn"
                          onClick={() => {
                            dispatch({ type: 'REMOVE_EXCERPT', id: ex.id });
                            setExpandedId(null);
                          }}
                        >
                          Remove
                        </button>
                        <span className="ws-foot-sp" />
                        <button type="button" className="ws-mini-btn" onClick={() => setExpandedId(null)}>
                          Close
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
            {shown.length === 0 && nonEmpty.length > 0 && (
              <div className="ws-hint">
                <span>{query.trim() ? 'No earlier posts match “' + query + '”.' : tab === 'leftout' ? 'Every earlier post is included.' : 'No posts in this filter.'}</span>
              </div>
            )}
          </div>

          {remaining > 0 && (
            <div className="ws-hint">
              <span>
                Showing {shown.length.toLocaleString()} of {filtered.length.toLocaleString()}
              </span>
              <button
                type="button"
                className="ws-mini-btn"
                onClick={() => setVisibleCount((c) => c + (remaining > 60 ? 50 : PAGE_SIZE))}
              >
                Show {Math.min(remaining > 60 ? 50 : PAGE_SIZE, remaining)} more
              </button>
            </div>
          )}
        </>
      )}
    </section>
  );
}
