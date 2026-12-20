import { useEffect, useRef, useState, type CSSProperties, type DragEvent, type KeyboardEvent, type MouseEvent } from 'react';
import { mod360, movePages, movePagesTo, type Asset, type PageRef, type Source } from '../model';
import type { Change } from '../history';
import { FileRow } from './FileRow';
import { Icon } from './Icon';
import { PageSheet } from './PageSheet';

interface Props {
  pages: PageRef[];
  sources: ReadonlyMap<string, Source>;
  assets: ReadonlyMap<string, Asset>;
  change: Change;
  selected: Set<string>;
  setSelected: (ids: Set<string>) => void;
  onOpen: (pageId: string) => void;
  onAdd: () => void;
  /** The page last looked at, here or while signing. */
  current: string | null;
  onCurrent: (pageId: string) => void;
}

/** Which gap between pages the pointer is closest to. */
function gapAt(e: DragEvent<HTMLElement>, index: number) {
  const r = e.currentTarget.getBoundingClientRect();
  return e.clientX < r.left + r.width / 2 ? index : index + 1;
}

export function ArrangeView({ pages, sources, assets, change, selected, setSelected, onOpen, onAdd, current, onCurrent }: Props) {
  const anchor = useRef(0);
  const list = useRef<HTMLUListElement>(null);
  const focusId = useRef<string | null>(null);
  const [drag, setDrag] = useState<Set<string> | null>(null);
  const [gap, setGap] = useState<number | null>(null);
  const picked = pages.filter((p) => selected.has(p.id));
  const here = pages.find((p) => p.id === current) ?? pages[0];
  const tileOf = (id: string) => list.current?.querySelector<HTMLElement>(`[data-page="${id}"]`);
  const merging = new Set(pages.map((p) => p.sourceId)).size > 1;

  useEffect(() => {
    if (current) tileOf(current)?.scrollIntoView({ block: 'center' });
  }, []); // only on arrival

  useEffect(() => {
    // Moving a page re-inserts its element, which would otherwise drop keyboard focus.
    if (!focusId.current) return;
    tileOf(focusId.current)?.focus();
    focusId.current = null;
  }, [pages]);

  const pick = (i: number, e: MouseEvent | KeyboardEvent) => {
    if (e.shiftKey) {
      const [a, b] = [Math.min(anchor.current, i), Math.max(anchor.current, i)];
      setSelected(new Set(pages.slice(a, b + 1).map((p) => p.id)));
      return;
    }
    anchor.current = i;
    if (e.ctrlKey || e.metaKey) {
      const next = new Set(selected);
      if (!next.delete(pages[i].id)) next.add(pages[i].id);
      setSelected(next);
    } else {
      setSelected(new Set([pages[i].id]));
    }
  };

  const rotate = (by: number) =>
    change((all) => all.map((p) => (selected.has(p.id) ? { ...p, turn: mod360(p.turn + by) } : p)));
  const remove = () => {
    // Keyboard users carry on from the next page instead of being sent back to the start.
    const last = pages.findLastIndex((p) => selected.has(p.id));
    const next = pages[last + 1] ?? pages.findLast((p) => !selected.has(p.id));
    if (next) {
      focusId.current = next.id;
      onCurrent(next.id);
    }
    change((all) => all.filter((p) => !selected.has(p.id)));
    setSelected(new Set());
  };

  const onKey = (e: KeyboardEvent, i: number) => {
    const tiles = [...list.current!.children] as HTMLElement[];
    const perRow = tiles.filter((t) => t.offsetTop === tiles[0].offsetTop).length;
    const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -perRow, ArrowDown: perRow, Home: -i, End: pages.length - 1 - i }[e.key] ?? 0;
    if (e.altKey && Math.abs(step) === 1 && e.key.length > 4) {
      e.preventDefault();
      const id = pages[i].id;
      const to = i + step;
      if (to < 0 || to >= pages.length) return;
      focusId.current = id;
      change((all) => movePages(all, new Set([id]), step < 0 ? to : to + 1));
    } else if (step) {
      e.preventDefault();
      const next = pages[i + step];
      if (next) tileOf(next.id)?.focus();
    } else if (e.key === ' ') {
      e.preventDefault();
      pick(i, e);
    } else if (e.key === 'Enter') {
      onOpen(pages[i].id);
    } else if (e.key === 'Delete' && picked.length) {
      remove();
    } else if (e.key.toLowerCase() === 'a' && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      setSelected(new Set(pages.map((p) => p.id)));
    }
  };

  return (
    <section className="desk" aria-label="Arrange pages">
      <FileRow
        pages={pages}
        sources={sources}
        change={change}
        onAdd={onAdd}
        onPick={(id) => setSelected(new Set(pages.filter((p) => p.sourceId === id).map((p) => p.id)))}
      />
      <ul
        ref={list}
        className="grid"
        role="listbox"
        aria-multiselectable="true"
        aria-label="Pages"
        onClick={(e) => {
          if (e.target === e.currentTarget) setSelected(new Set());
        }}
        onDragLeave={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node)) setGap(null);
        }}
      >
        {pages.map((page, i) => {
          const source = sources.get(page.sourceId)!;
          const state = [
            'tile',
            drag?.has(page.id) && 'is-dragging',
            drag && gap === i && 'gap-before',
            drag && gap === pages.length && i === pages.length - 1 && 'gap-after',
          ].filter(Boolean).join(' ');
          return (
            <li
              key={page.id}
              data-page={page.id}
              role="option"
              aria-selected={selected.has(page.id)}
              aria-label={`Page ${merging ? `${source.letter} ` : ''}${i + 1}, from ${source.name}`}
              title={`${source.name}, page ${page.index + 1}`}
              tabIndex={page === here ? 0 : -1}
              onFocus={() => onCurrent(page.id)}
              draggable
              className={state}
              style={{ '--file': source.color } as CSSProperties}
              onClick={(e) => pick(i, e)}
              onDoubleClick={() => onOpen(page.id)}
              onKeyDown={(e) => onKey(e, i)}
              onDragStart={(e) => {
                const ids = selected.has(page.id) ? selected : new Set([page.id]);
                if (ids !== selected) setSelected(ids);
                e.dataTransfer.setData('text/plain', `Page ${i + 1}`);
                e.dataTransfer.effectAllowed = 'move';
                setDrag(ids);
              }}
              onDragEnd={() => {
                setDrag(null);
                setGap(null);
              }}
              onDragOver={(e) => {
                if (!drag) return;
                e.preventDefault();
                setGap(gapAt(e, i));
              }}
              onDrop={(e) => {
                if (!drag) return;
                e.preventDefault();
                const before = gapAt(e, i);
                change((all) => movePages(all, drag, before));
              }}
            >
              <PageSheet page={page} source={source} assets={assets} width={156} />
              <span className="tile-number">{merging && <span className="badge">{source.letter}</span>}{merging && ' '}{i + 1}</span>
            </li>
          );
        })}
      </ul>
      <div className="dock">
        <div className="options">
          {picked.length ? (
            <>
              <p>{picked.length === 1 ? '1 page selected' : `${picked.length} pages selected`}</p>
              <div className="group">
                <button onClick={() => rotate(-90)}><Icon name="left" />Rotate left</button>
                <button onClick={() => rotate(90)}><Icon name="right" />Rotate right</button>
                <button onClick={remove}><Icon name="trash" />Remove</button>
              </div>
              <form
                key={[...selected].join()}
                className="move-to"
                onSubmit={(e) => {
                  e.preventDefault();
                  const to = Number.parseInt(String(new FormData(e.currentTarget).get('position')), 10);
                  if (Number.isFinite(to)) change((all) => movePagesTo(all, selected, to));
                }}
              >
                <label>Move to position <input name="position" inputMode="numeric" autoComplete="off" defaultValue={pages.indexOf(picked[0]) + 1} /></label>
                <button>Move</button>
              </form>
            </>
          ) : (
            <p>Drag pages to reorder them. Click to select, double-click to sign or edit.</p>
          )}
        </div>
      </div>
    </section>
  );
}
