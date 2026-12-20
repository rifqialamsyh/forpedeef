import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  FONTS, copyToPage, fitText, fromView, itemToPage, keepOnPage, mod360, resizeItem, rotationOf, splitSupported, standardMark,
  turnPoint, uid, viewSize,
  type Asset, type FontId, type ImageItem, type Item, type PageRef, type Point, type Source, type TextItem,
} from '../model';
import type { Change } from '../history';
import type { SignatureImage } from '../images';
import { Icon, type IconName } from './Icon';
import { PageField, PageList } from './PageList';
import { PageEditor, type PageActions, type Style, type Tool } from './PageEditor';

const TOOLS: [Tool, string, IconName][] = [
  ['select', 'Select', 'select'],
  ['sign', 'Signature', 'sign'],
  ['text', 'Text', 'text'],
  ['pen', 'Pen', 'pen'],
  ['highlight', 'Highlight', 'highlight'],
  ['box', 'Box', 'box'],
  ['cover', 'Cover', 'cover'],
];
const TOOL_KIND: Record<Tool, Item['kind'] | null> = {
  select: null, sign: null, text: 'text', pen: 'pen', highlight: 'highlight', box: 'box', cover: 'cover',
};
const INKS = [['#1b1b1f', 'Black'], ['#2440c4', 'Blue'], ['#c4262e', 'Red'], ['#1c7548', 'Green']];
const MARKERS = [['#ffe45c', 'Yellow'], ['#b6f09c', 'Green'], ['#ffb3c7', 'Pink'], ['#aee0ff', 'Blue']];
const ARROWS: Record<string, Point> = {
  ArrowLeft: { x: -1, y: 0 }, ArrowRight: { x: 1, y: 0 }, ArrowUp: { x: 0, y: -1 }, ArrowDown: { x: 0, y: 1 },
};

interface Props {
  pages: PageRef[];
  sources: ReadonlyMap<string, Source>;
  assets: ReadonlyMap<string, Asset>;
  change: Change;
  signatures: SignatureImage[];
  onAddSignature: () => void;
  /** A signature that was just added and should appear on the page in view. */
  toPlace: SignatureImage | null;
  onPlaced: () => void;
  notify: (text: string) => void;
  /** The page being looked at. */
  current: string | null;
  onCurrent: (pageId: string) => void;
}
interface Editing {
  pageId: string;
  item: TextItem;
}
interface Glide {
  page: PageRef;
  item: Item;
  keys: Set<string>;
  fast: boolean;
  since: number;
  last: number;
  frame: number;
}

/** How far down the window the reader is assumed to be looking. */
const LOOK = 0.42;

const sheetOf = (pageId: string) => document.querySelector<HTMLElement>(`#sheet-${CSS.escape(pageId)} .sheet`);

export function MarkupView(props: Props) {
  const { pages, sources, assets, change, signatures, onAddSignature, toPlace, onPlaced, notify, current, onCurrent } = props;
  const here = pages.find((p) => p.id === current) ?? pages[0];
  const [tool, setTool] = useState<Tool>('select');
  const [picked, setPicked] = useState<{ pageId: string; itemId: string } | null>(null);
  const [editing, setEditingState] = useState<Editing | null>(null);
  const editingRef = useRef<Editing | null>(null);
  const [gliding, setGliding] = useState<{ pageId: string; item: Item } | null>(null);
  const glide = useRef<Glide | null>(null);
  const [zoom, setZoom] = useState(1);
  const [room, setRoom] = useState(800);
  const [placing, setPlacing] = useState(false);
  const scroller = useRef<HTMLDivElement>(null);
  const [style, setStyle] = useState<Style>({
    ink: INKS[0][0], marker: MARKERS[0][0], size: 14, font: 'sans', bold: false, stroke: 2,
  });

  const pickedPage = pages.find((p) => p.id === picked?.pageId);
  const pickedItem = pickedPage?.items.find((i) => i.id === picked?.itemId);
  const active: Item | undefined = editing?.item ?? pickedItem;

  useEffect(() => {
    const watch = new ResizeObserver((entries) => setRoom(entries.at(-1)!.contentRect.width));
    watch.observe(scroller.current!);
    return () => watch.disconnect();
  }, []);

  const setEditing = (e: Editing | null) => {
    editingRef.current = e;
    setEditingState(e);
  };

  const finishEditing = () => {
    const e = editingRef.current;
    if (!e) return;
    setEditing(null);
    const empty = !e.item.text.trim();
    change((all) => {
      const page = all.find((p) => p.id === e.pageId);
      if (!page) return all;
      const old = page.items.find((i) => i.id === e.item.id);
      if (old === e.item || (!old && empty)) return all;
      const rest = page.items.filter((i) => i !== old);
      const items = empty ? rest : old ? page.items.map((i) => (i === old ? e.item : i)) : [...rest, e.item];
      return all.map((p) => (p === page ? { ...p, items } : p));
    });
    setPicked(empty ? null : { pageId: e.pageId, itemId: e.item.id });
  };

  const putItem = useCallback((pageId: string, item: Item) => {
    change((all) => all.map((p) => {
      if (p.id !== pageId) return p;
      const known = p.items.some((i) => i.id === item.id);
      return { ...p, items: known ? p.items.map((i) => (i.id === item.id ? item : i)) : [...p.items, item] };
    }));
  }, [change]);

  const addItem = (pageId: string, item: Item) => {
    putItem(pageId, item);
    setTool('select');
    setPicked({ pageId, itemId: item.id });
  };

  /* Signatures */

  /** The spot on the current page that is nearest to where the reader is looking, as displayed. */
  const spotInView = (): Point => {
    const box = scroller.current!.getBoundingClientRect();
    const r = sheetOf(here.id)!.getBoundingClientRect();
    const y = Math.min(r.bottom, Math.max(r.top, box.top + box.height * LOOK));
    const size = viewSize(here);
    return { x: size.width / 2, y: ((y - r.top) / r.height) * size.height };
  };

  const placeSignature = (signature: SignatureImage) => {
    finishEditing();
    const asset = signature.cut ?? signature.full;
    const page = here;
    const at = spotInView();
    const size = viewSize(page);
    const fit = Math.min(Math.min(150, size.width * 0.4) / asset.width, (size.height * 0.3) / asset.height);
    const w = asset.width * fit;
    const h = asset.height * fit;
    const corner = {
      x: at.x - w / 2,
      y: Math.min(size.height - h - 8, Math.max(8, at.y - h / 2)),
    };
    const item: ImageItem = {
      id: uid(), kind: 'image', assetId: asset.id, ...fromView(page, corner), w, h, angle: mod360(-rotationOf(page)),
    };
    addItem(page.id, item);
  };

  useEffect(() => {
    if (!toPlace) return;
    placeSignature(toPlace);
    onPlaced();
  });

  const pickedSignature = pickedItem?.kind === 'image'
    ? signatures.find((s) => s.cut && (s.cut.id === pickedItem.assetId || s.full.id === pickedItem.assetId))
    : undefined;
  const paperRemoved = pickedItem?.kind === 'image' && pickedItem.assetId === pickedSignature?.cut?.id;

  /** Swaps between the two versions without the ink moving. */
  const togglePaper = () => {
    if (pickedItem?.kind !== 'image' || !picked || !pickedSignature?.cut) return;
    const { full, cut, cutAt } = pickedSignature;
    const scale = pickedItem.w / (paperRemoved ? cut : full).width;
    const next = paperRemoved ? full : cut;
    const shift = paperRemoved ? -scale : scale;
    putItem(picked.pageId, {
      ...pickedItem,
      ...itemToPage(pickedItem, cutAt.x * shift, cutAt.y * shift),
      assetId: next.id,
      w: next.width * scale,
      h: next.height * scale,
    });
  };

  /* Changing what is selected */

  /** Applies to whatever is being typed or is selected, and to the next thing added. */
  const restyle = (patch: Partial<Style>) => {
    setStyle((s) => ({ ...s, ...patch }));
    if (!active) return;
    let next: Item = { ...active };
    if (next.kind === 'highlight') {
      next.color = patch.marker ?? next.color;
    } else if (next.kind === 'text') {
      next = fitText({
        ...next,
        color: patch.ink ?? next.color, size: patch.size ?? next.size,
        font: patch.font ?? next.font, bold: patch.bold ?? next.bold,
      });
    } else if (next.kind === 'box' || next.kind === 'pen') {
      next.color = patch.ink ?? next.color;
      next.stroke = patch.stroke ?? next.stroke;
    }
    if (editing && next.kind === 'text') setEditing({ ...editing, item: next });
    else if (picked) putItem(picked.pageId, next);
  };

  const removePicked = () => {
    if (!picked) return;
    change((all) => all.map((p) => (
      p.id === picked.pageId ? { ...p, items: p.items.filter((i) => i.id !== picked.itemId) } : p
    )));
    setPicked(null);
  };

  const copyEverywhere = () => {
    if (!pickedPage || !pickedItem) return;
    change((all) => all.map((p) => (
      p.id === pickedPage.id ? p : { ...p, items: [...p.items, copyToPage(pickedItem, pickedPage, p)] }
    )));
    notify(`Copied to ${pages.length - 1} other ${pages.length === 2 ? 'page' : 'pages'}.`);
  };

  const moveBy = (x: number, y: number) => {
    if (!pickedPage || !pickedItem) return;
    const t = turnPoint({ x, y }, -rotationOf(pickedPage));
    putItem(pickedPage.id, keepOnPage({ ...pickedItem, x: pickedItem.x + t.x, y: pickedItem.y + t.y }, pickedPage));
  };
  const keepsShape = pickedItem?.kind === 'image' || pickedItem?.kind === 'text';
  /** Grows or shrinks from the lower right corner. Images and text keep their proportions. */
  const resizeBy = (w: number, h: number) => {
    if (!pickedPage || !pickedItem) return;
    const grow = w + h > 0 ? 1.1 : 1 / 1.1;
    const to = keepsShape
      ? itemToPage(pickedItem, pickedItem.w * grow, pickedItem.h * grow)
      : itemToPage(pickedItem, pickedItem.w + w, pickedItem.h + h);
    putItem(pickedPage.id, resizeItem(pickedItem, 'se', to));
  };

  const chooseTool = (next: Tool, byKeyboard: boolean) => {
    finishEditing();
    if (byKeyboard && (next === 'text' || next === 'highlight' || next === 'box' || next === 'cover')) {
      // There is no pointer to say where, so it goes in the middle of the page, ready for the arrow keys.
      const at = fromView(here, spotInView());
      if (next !== 'text') return addItem(here.id, standardMark(next, here, at, style));
      setPicked(null);
      setTool('select');
      setEditing({
        pageId: here.id,
        item: fitText({
          id: uid(), kind: 'text', text: '', ...at, w: 0, h: 0, angle: mod360(-rotationOf(here)),
          font: style.font, bold: style.bold, size: style.size, color: style.ink,
        }),
      });
      return;
    }
    if (next === 'sign' && !signatures.length) {
      onAddSignature();
      return;
    }
    setPicked(null);
    setTool(next);
  };

  const typeText = (text: string) => {
    const e = editingRef.current;
    if (!e) return;
    const { kept, dropped } = splitSupported(text);
    if (dropped.length) {
      notify(`These characters can’t be written in the PDF’s fonts and were left out: ${dropped.join(' ')}`);
    }
    setEditing({ ...e, item: fitText({ ...e.item, text: kept }) });
  };

  /* Arrow keys. A tap moves one point. Holding glides, gathering speed, and
     counts as one step for undo. It runs on its own clock rather than the
     keyboard's repeat rate, which differs between computers. */

  const nudge = (g: Glide, x: number, y: number) => {
    const t = turnPoint({ x, y }, -rotationOf(g.page));
    g.item = keepOnPage({ ...g.item, x: g.item.x + t.x, y: g.item.y + t.y }, g.page);
    setGliding({ pageId: g.page.id, item: g.item });
  };
  const stopGlide = () => {
    const g = glide.current;
    if (!g) return;
    glide.current = null;
    cancelAnimationFrame(g.frame);
    putItem(g.page.id, g.item);
    setGliding(null);
  };
  const runGlide = (now: number) => {
    const g = glide.current;
    if (!g) return;
    // Slow frames are made up for, so the speed is the same on a busy computer. After a real freeze it doesn't leap.
    const seconds = Math.min(250, Math.max(0, now - g.last)) / 1000;
    g.last = now;
    const held = now - g.since - 220;
    if (held > 0) {
      const distance = Math.min(420, 60 + held * 0.3) * (g.fast ? 2 : 1) * seconds;
      const way = [...g.keys].reduce((sum, k) => ({ x: sum.x + ARROWS[k].x, y: sum.y + ARROWS[k].y }), { x: 0, y: 0 });
      if (way.x || way.y) nudge(g, way.x * distance, way.y * distance);
    }
    g.frame = requestAnimationFrame(runGlide);
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if ((e.target as Element).closest('input, textarea, dialog')) return;
    const way = ARROWS[e.key];
    if (way && pickedItem && e.altKey) {
      e.preventDefault();
      stopGlide();
      resizeBy(way.x * (e.shiftKey ? 20 : 5), way.y * (e.shiftKey ? 20 : 5));
      return;
    }
    if (way && pickedPage && pickedItem && !e.ctrlKey && !e.metaKey && !e.altKey) {
      e.preventDefault();
      if (e.repeat || glide.current?.keys.has(e.key)) return;
      if (!glide.current) {
        const now = performance.now();
        glide.current = { page: pickedPage, item: pickedItem, keys: new Set(), fast: e.shiftKey, since: now, last: now, frame: 0 };
        glide.current.frame = requestAnimationFrame(runGlide);
      }
      const g = glide.current;
      g.keys.add(e.key);
      g.fast = e.shiftKey;
      nudge(g, way.x * (e.shiftKey ? 10 : 1), way.y * (e.shiftKey ? 10 : 1));
      return;
    }
    if (e.key === 'Shift') return;
    stopGlide();
    if (e.key === 'Escape') {
      setTool('select');
      setPicked(null);
    } else if ((e.key === 'Delete' || e.key === 'Backspace') && pickedItem) {
      e.preventDefault();
      removePicked();
    }
  };
  const onKeyUp = (e: KeyboardEvent) => {
    const g = glide.current;
    if (g?.keys.delete(e.key) && !g.keys.size) stopGlide();
  };

  const keyHandlers = useRef({ onKeyDown, onKeyUp, stopGlide });
  keyHandlers.current = { onKeyDown, onKeyUp, stopGlide };
  useEffect(() => {
    const down = (e: KeyboardEvent) => keyHandlers.current.onKeyDown(e);
    const up = (e: KeyboardEvent) => keyHandlers.current.onKeyUp(e);
    const stop = () => keyHandlers.current.stopGlide();
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    window.addEventListener('blur', stop);
    return () => {
      stop();
      window.removeEventListener('keydown', down);
      window.removeEventListener('keyup', up);
      window.removeEventListener('blur', stop);
    };
  }, []);

  /* What a page can ask for. The object never changes, so moving something on
     one page does not redraw all the others. */

  const latest = useRef<PageActions>(null!);
  latest.current = {
    pick: (pageId, itemId) => setPicked(itemId ? { pageId, itemId } : null),
    put: putItem,
    add: addItem,
    edit: (pageId, item) => {
      setPicked(null);
      setTool('select');
      setEditing({ pageId, item });
    },
    type: typeText,
    settle: () => {
      stopGlide();
      finishEditing();
    },
    drop: (pageId, item, corner, pointer) => {
      const from = pages.find((p) => p.id === pageId)!;
      const to = pages.find((p) => {
        const r = sheetOf(p.id)?.getBoundingClientRect();
        return r && pointer.x >= r.left && pointer.x <= r.right && pointer.y >= r.top && pointer.y <= r.bottom;
      });
      if (!to || to === from) return putItem(pageId, keepOnPage(item, from));
      const r = sheetOf(to.id)!.getBoundingClientRect();
      const perPixel = viewSize(to).width / r.width;
      const at = fromView(to, { x: (corner.x - r.left) * perPixel, y: (corner.y - r.top) * perPixel });
      const moved = keepOnPage({ ...item, ...at, angle: mod360(item.angle + rotationOf(from) - rotationOf(to)) }, to);
      change((all) => all.map((p) => {
        if (p.id === from.id) return { ...p, items: p.items.filter((i) => i.id !== item.id) };
        return p.id === to.id ? { ...p, items: [...p.items, moved] } : p;
      }));
      setPicked({ pageId: to.id, itemId: item.id });
    },
  };
  const actions = useMemo<PageActions>(() => ({
    pick: (...a) => latest.current.pick(...a),
    put: (...a) => latest.current.put(...a),
    add: (...a) => latest.current.add(...a),
    edit: (...a) => latest.current.edit(...a),
    type: (...a) => latest.current.type(...a),
    settle: () => latest.current.settle(),
    drop: (...a) => latest.current.drop(...a),
  }), []);

  const widest = Math.max(...pages.map((p) => viewSize(p).width));
  const scale = (Math.max(240, Math.min(room, 820)) / widest) * zoom;
  const nothingAdded = pages.every((p) => !p.items.length);

  /* Keeping your place. The spot being read stays put when the zoom or window
     changes, and `ratio: null` means "show this page from its top". */

  const anchor = useRef<{ pageId: string; ratio: number | null }>({ pageId: here.id, ratio: null });
  const ownScroll = useRef(false);
  const frameOf = (pageId: string) => document.getElementById(`sheet-${pageId}`);
  const align = () => {
    const box = scroller.current!;
    const { pageId, ratio } = anchor.current;
    const el = frameOf(pageId);
    if (!el) return;
    const before = box.scrollTop;
    box.scrollTop = ratio === null ? el.offsetTop - 8 : el.offsetTop + ratio * el.offsetHeight - box.clientHeight * LOOK;
    if (box.scrollTop !== before) ownScroll.current = true;
  };
  useLayoutEffect(align, [scale]);
  const goTo = useCallback((pageId: string) => {
    anchor.current = { pageId, ratio: null };
    align();
    onCurrent(pageId);
  }, [onCurrent]);
  const onScroll = () => {
    if (ownScroll.current) {
      ownScroll.current = false;
      return;
    }
    const box = scroller.current!;
    const look = box.scrollTop + box.clientHeight * LOOK;
    let best = { pageId: here.id, ratio: 0, gap: Infinity };
    for (const p of pages) {
      const el = frameOf(p.id);
      if (!el) continue;
      const gap = Math.max(el.offsetTop - look, look - el.offsetTop - el.offsetHeight, 0);
      if (gap < best.gap) best = { pageId: p.id, ratio: (look - el.offsetTop) / el.offsetHeight, gap };
    }
    anchor.current = { pageId: best.pageId, ratio: best.ratio };
    if (best.pageId !== here.id) onCurrent(best.pageId);
  };

  const kind = active?.kind ?? TOOL_KIND[tool];
  const textStyle = active?.kind === 'text' ? active : style;
  const inkNow = active?.kind === 'text' || active?.kind === 'box' || active?.kind === 'pen' ? active.color : style.ink;
  const strokeNow = active?.kind === 'box' || active?.kind === 'pen' ? active.stroke : style.stroke;
  const hint =
    tool === 'sign' ? null
    : active ? (kind === 'text' && editing ? 'Click outside the text when you’re done' : null)
    : tool === 'text' ? 'Click where the text should start'
    : tool === 'pen' ? 'Draw on the page. Hold Shift for a straight line'
    : tool === 'highlight' || tool === 'box' || tool === 'cover' ? 'Drag across the page, or click to add one'
    : tool === 'select' && nothingAdded ? 'Choose a tool to add something to the page'
    : null;
  const showOptions = kind !== null || tool === 'sign' || hint !== null;

  return (
    <section className="desk sign" aria-label="Sign and edit">
      {pages.length > 1 && <PageList pages={pages} sources={sources} assets={assets} current={here.id} onGo={goTo} />}
      <div className="canvas">
      <div className="stack" ref={scroller} onScroll={onScroll} tabIndex={0} role="region" aria-label="Document">
        {pages.map((page, i) => (
          <PageEditor
            key={page.id}
            page={page}
            number={i + 1}
            source={sources.get(page.sourceId)!}
            assets={assets}
            scale={scale}
            tool={tool}
            pickedId={picked?.pageId === page.id ? picked.itemId : null}
            editing={editing?.pageId === page.id ? editing.item : null}
            gliding={gliding?.pageId === page.id ? gliding.item : null}
            style={style}
            actions={actions}
          />
        ))}
      </div>

      <PageField number={pages.indexOf(here) + 1} count={pages.length} onGo={(n) => goTo(pages[n - 1].id)} />
      <div className="zoom" role="group" aria-label="Zoom">
        <button className="mini" aria-label="Zoom out" title="Zoom out" disabled={zoom <= 0.5} onClick={() => setZoom((z) => Math.max(0.5, z - 0.25))}>
          <Icon name="minus" />
        </button>
        <button title="Fit to window" aria-label={`${Math.round(zoom * 100)}%, fit to window`} onClick={() => setZoom(1)}>{Math.round(zoom * 100)}%</button>
        <button className="mini" aria-label="Zoom in" title="Zoom in" disabled={zoom >= 3} onClick={() => setZoom((z) => Math.min(3, z + 0.25))}>
          <Icon name="plus" />
        </button>
      </div>

      {/* Keeping focus in the text box lets its style change while typing. */}
      <div className="dock" onMouseDown={(e) => e.preventDefault()}>
        {showOptions && (
          <div className="options">
            {(kind === 'text' || kind === 'pen' || kind === 'box') && (
              <Swatches label="Ink" colors={INKS} value={inkNow} onPick={(ink) => restyle({ ink })} />
            )}
            {kind === 'highlight' && (
              <Swatches
                label="Highlight colour" colors={MARKERS}
                value={active?.kind === 'highlight' ? active.color : style.marker}
                onPick={(marker) => restyle({ marker })}
              />
            )}
            {kind === 'text' && (
              <>
                <div className="group" role="group" aria-label="Font">
                  {(Object.keys(FONTS) as FontId[]).map((f) => (
                    <button key={f} aria-pressed={textStyle.font === f} style={{ fontFamily: FONTS[f].css }} onClick={() => restyle({ font: f })}>
                      {FONTS[f].label}
                    </button>
                  ))}
                </div>
                <button aria-pressed={textStyle.bold} onClick={() => restyle({ bold: !textStyle.bold })}>Bold</button>
                <Stepper label="Size" value={Math.round(textStyle.size)} min={6} max={96} onChange={(size) => restyle({ size })} />
              </>
            )}
            {(kind === 'pen' || kind === 'box') && (
              <Stepper label="Width" value={strokeNow} min={1} max={12} onChange={(stroke) => restyle({ stroke })} />
            )}
            {kind === 'cover' && <p>Hides text from view only. It can still be copied out of the file.</p>}
            {tool === 'sign' && (
              <>
                {signatures.map((s) => (
                  <button key={s.id} className="signature" aria-label={`Place ${s.name}`} title={s.name} onClick={() => placeSignature(s)}>
                    <img src={(s.cut ?? s.full).url} alt="" draggable={false} />
                  </button>
                ))}
                <button onClick={onAddSignature}><Icon name="plus" />Add image</button>
              </>
            )}
            {pickedItem?.kind === 'image' && !pickedSignature && <p>Drag to move, pull a corner to resize</p>}
            {pickedSignature && (
              <button role="switch" aria-checked={paperRemoved} className="switch" onClick={togglePaper}>
                <span className="switch-track" />Remove paper background
              </button>
            )}
            {hint && <p>{hint}</p>}
            {pickedItem && !editing && (
              <div className="group">
                <button aria-expanded={placing} onClick={() => setPlacing((p) => !p)}><Icon name="move" />Adjust</button>
                {pages.length > 1 && <button onClick={copyEverywhere}><Icon name="copies" />Copy to every page</button>}
                <button onClick={removePicked}><Icon name="trash" />Delete</button>
              </div>
            )}
          </div>
        )}
        {pickedItem && !editing && placing && (
          <div className="options">
            <div className="group" role="group" aria-label="Move">
              <button className="mini" aria-label="Move left" onClick={() => moveBy(-5, 0)}><Icon name="left4" /></button>
              <button className="mini" aria-label="Move up" onClick={() => moveBy(0, -5)}><Icon name="up4" /></button>
              <button className="mini" aria-label="Move down" onClick={() => moveBy(0, 5)}><Icon name="down4" /></button>
              <button className="mini" aria-label="Move right" onClick={() => moveBy(5, 0)}><Icon name="right4" /></button>
            </div>
            <div className="group" role="group" aria-label="Resize">
              {keepsShape ? (
                <>
                  <button onClick={() => resizeBy(-1, 0)}>Smaller</button>
                  <button onClick={() => resizeBy(1, 0)}>Larger</button>
                </>
              ) : (
                <>
                  <button onClick={() => resizeBy(-5, 0)}>Narrower</button>
                  <button onClick={() => resizeBy(5, 0)}>Wider</button>
                  <button onClick={() => resizeBy(0, -5)}>Shorter</button>
                  <button onClick={() => resizeBy(0, 5)}>Taller</button>
                </>
              )}
            </div>
            <p>Keyboard: arrows move, Alt + arrows resize</p>
          </div>
        )}
        <div className="tools" role="group" aria-label="Tools">
          {TOOLS.map(([id, label, icon]) => (
            <button key={id} aria-pressed={tool === id} onClick={(e) => chooseTool(id, e.detail === 0)}><Icon name={icon} />{label}</button>
          ))}
        </div>
      </div>
      </div>
    </section>
  );
}

interface SwatchesProps {
  label: string;
  colors: string[][];
  value: string;
  onPick: (color: string) => void;
}
function Swatches({ label, colors, value, onPick }: SwatchesProps) {
  return (
    <div className="group" role="group" aria-label={label}>
      {colors.map(([color, name]) => (
        <button key={color} className="swatch" aria-label={name} title={name} aria-pressed={value === color} onClick={() => onPick(color)}>
          <span style={{ background: color }} />
        </button>
      ))}
    </div>
  );
}

interface StepperProps {
  label: string;
  value: number;
  min: number;
  max: number;
  onChange: (value: number) => void;
}
function Stepper({ label, value, min, max, onChange }: StepperProps) {
  return (
    <div className="group stepper" role="group" aria-label={label}>
      <span>{label}</span>
      <button className="mini" aria-label={`Decrease ${label.toLowerCase()}`} disabled={value <= min} onClick={() => onChange(value - 1)}><Icon name="minus" /></button>
      <output>{value}</output>
      <button className="mini" aria-label={`Increase ${label.toLowerCase()}`} disabled={value >= max} onClick={() => onChange(value + 1)}><Icon name="plus" /></button>
    </div>
  );
}
