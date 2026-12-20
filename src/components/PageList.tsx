import { memo, useEffect, useRef, useState, type KeyboardEvent } from 'react';
import type { Asset, PageRef, Source } from '../model';
import { PageSheet } from './PageSheet';

interface ListProps {
  pages: PageRef[];
  sources: ReadonlyMap<string, Source>;
  assets: ReadonlyMap<string, Asset>;
  current: string;
  onGo: (pageId: string) => void;
}

/** Numbered thumbnails beside the document. One tab stop; arrow keys move between pages. */
export function PageList({ pages, sources, assets, current, onGo }: ListProps) {
  const list = useRef<HTMLOListElement>(null);
  const button = (id: string) => list.current?.querySelector<HTMLElement>(`[data-go="${CSS.escape(id)}"]`);

  useEffect(() => {
    const el = button(current);
    const box = list.current;
    if (!el || !box) return;
    const top = el.offsetTop - 12;
    const bottom = el.offsetTop + el.offsetHeight + 12;
    if (top < box.scrollTop) box.scrollTop = top;
    else if (bottom > box.scrollTop + box.clientHeight) box.scrollTop = bottom - box.clientHeight;
  }, [current]);

  const onKey = (e: KeyboardEvent) => {
    const at = pages.findIndex((p) => p.id === current);
    const to = { ArrowUp: at - 1, ArrowDown: at + 1, Home: 0, End: pages.length - 1 }[e.key];
    if (to === undefined) return;
    // These keys belong to the list here, not to the item selected on the page.
    e.preventDefault();
    e.stopPropagation();
    const page = pages[to];
    if (!page) return;
    onGo(page.id);
    button(page.id)?.focus({ preventScroll: true });
  };

  return (
    <nav className="page-list" aria-label="Pages">
      <ol ref={list} onKeyDown={onKey}>
        {pages.map((page, i) => (
          <li key={page.id}>
            <PageButton page={page} number={i + 1} source={sources.get(page.sourceId)!} assets={assets} current={page.id === current} onGo={onGo} />
          </li>
        ))}
      </ol>
    </nav>
  );
}

interface ButtonProps {
  page: PageRef;
  number: number;
  source: Source;
  assets: ReadonlyMap<string, Asset>;
  current: boolean;
  onGo: (pageId: string) => void;
}
const PageButton = memo(function PageButton({ page, number, source, assets, current, onGo }: ButtonProps) {
  return (
    <button data-go={page.id} aria-label={`Page ${number}`} aria-current={current ? 'page' : undefined} tabIndex={current ? 0 : -1} onClick={() => onGo(page.id)}>
      <PageSheet page={page} source={source} assets={assets} width={92} />
      <span className="page-number">{number}</span>
    </button>
  );
});

/** "Page [21] of 40": shows where you are, and takes a number to jump to. */
export function PageField({ number, count, onGo }: { number: number; count: number; onGo: (number: number) => void }) {
  const [typed, setTyped] = useState<string | null>(null);
  const go = () => {
    const n = Number.parseInt(typed ?? '', 10);
    if (Number.isFinite(n)) onGo(Math.min(count, Math.max(1, n)));
    setTyped(null);
  };
  return (
    <form
      className="page-field"
      onSubmit={(e) => {
        e.preventDefault();
        go();
      }}
    >
      <label>
        Page
        <input
          inputMode="numeric"
          autoComplete="off"
          aria-label={`Page number, 1 to ${count}`}
          value={typed ?? number}
          style={{ width: `${String(count).length + 2.2}ch` }}
          onFocus={(e) => e.target.select()}
          onChange={(e) => setTyped(e.target.value.replace(/\D/g, ''))}
          onBlur={go}
          onKeyDown={(e) => {
            if (e.key === 'Escape') setTyped(null);
          }}
        />
      </label>
      of {count}
    </form>
  );
}
