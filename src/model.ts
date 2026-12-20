import type { PDFDocumentProxy } from 'pdfjs-dist';
import type { FileTarget } from './files';

export type FontId = 'sans' | 'serif' | 'mono';

/**
 * Coordinates are PDF points measured from the top-left of the page as it is
 * before any rotation, y pointing down. `x,y` is the item's own top-left corner
 * and `angle` turns it clockwise around that corner, which keeps things
 * upright when they are added to a page that is displayed rotated.
 */
interface ItemBase {
  id: string;
  x: number;
  y: number;
  w: number;
  h: number;
  angle: number;
}
export interface TextItem extends ItemBase {
  kind: 'text';
  text: string;
  font: FontId;
  bold: boolean;
  size: number;
  color: string;
}
export interface ImageItem extends ItemBase {
  kind: 'image';
  assetId: string;
}
export interface FillItem extends ItemBase {
  kind: 'highlight' | 'cover';
  color: string;
}
export interface BoxItem extends ItemBase {
  kind: 'box';
  color: string;
  stroke: number;
}
export interface PenItem extends ItemBase {
  kind: 'pen';
  points: [number, number][];
  color: string;
  stroke: number;
}
export type Item = TextItem | ImageItem | FillItem | BoxItem | PenItem;

export interface Source {
  id: string;
  name: string;
  /** Gives the original file. Asked for only when saving, so it isn't held in memory twice. */
  read: () => Promise<Uint8Array>;
  password?: string;
  doc: PDFDocumentProxy;
  pageCount: number;
  color: string;
  /** A, B, C… so files can be told apart without relying on colour. */
  letter: string;
  /** Holds a certificate signature, which any change to the file would break. */
  certified: boolean;
  /** Where Save writes back to, when the browser gave us access. */
  target?: FileTarget;
}
export interface PageRef {
  id: string;
  sourceId: string;
  index: number;
  /** Rotation already stored in the file, and the extra turn added here. */
  baseRotation: number;
  turn: number;
  /** Lower-left corner of the visible area in PDF space, and its size. */
  originX: number;
  originY: number;
  width: number;
  height: number;
  items: Item[];
}
export interface Asset {
  id: string;
  url: string;
  bytes: Uint8Array;
  width: number;
  height: number;
}

export interface Point {
  x: number;
  y: number;
}

/** White lettering on each of these has a contrast of at least 6 to 1. */
export const FILE_COLORS = ['#805300', '#1f5fbf', '#a8324a', '#2f6f35', '#6a4bb0', '#9c4a12'];
export function fileLetter(n: number): string {
  return (n >= 26 ? fileLetter(Math.floor(n / 26) - 1) : '') + String.fromCharCode(65 + (n % 26));
}

export const uid = () => crypto.randomUUID();
export const mod360 = (n: number) => ((n % 360) + 360) % 360;
export const rotationOf = (p: PageRef) => mod360(p.baseRotation + p.turn);

export function viewSize(p: PageRef) {
  return rotationOf(p) % 180 === 0
    ? { width: p.width, height: p.height }
    : { width: p.height, height: p.width };
}

/** SVG transform that takes unrotated page space to the page as displayed. */
export function viewTransform(p: PageRef): string {
  switch (rotationOf(p)) {
    case 90:
      return `translate(${p.height} 0) rotate(90)`;
    case 180:
      return `translate(${p.width} ${p.height}) rotate(180)`;
    case 270:
      return `translate(0 ${p.width}) rotate(270)`;
    default:
      return '';
  }
}

export function turnPoint(p: Point, degrees: number): Point {
  const a = (degrees * Math.PI) / 180;
  const c = Math.round(Math.cos(a) * 1e12) / 1e12;
  const s = Math.round(Math.sin(a) * 1e12) / 1e12;
  return { x: p.x * c - p.y * s, y: p.x * s + p.y * c };
}

/** A point inside an item, expressed in page space. */
export function itemToPage(item: ItemBase, lx: number, ly: number): Point {
  const t = turnPoint({ x: lx, y: ly }, item.angle);
  return { x: item.x + t.x, y: item.y + t.y };
}
export function pageToItem(item: ItemBase, p: Point): Point {
  return turnPoint({ x: p.x - item.x, y: p.y - item.y }, -item.angle);
}

/** Box spanned by a drag between two page points, upright at `angle`. */
export function dragBox(from: Point, to: Point, angle: number) {
  const a = turnPoint(from, -angle);
  const b = turnPoint(to, -angle);
  const corner = turnPoint({ x: Math.min(a.x, b.x), y: Math.min(a.y, b.y) }, angle);
  return { x: corner.x, y: corner.y, w: Math.abs(a.x - b.x), h: Math.abs(a.y - b.y), angle };
}

export function penFromPoints(points: Point[], angle: number) {
  const local = points.map((p) => turnPoint(p, -angle));
  const minX = Math.min(...local.map((p) => p.x));
  const minY = Math.min(...local.map((p) => p.y));
  const corner = turnPoint({ x: minX, y: minY }, angle);
  return {
    x: corner.x,
    y: corner.y,
    angle,
    w: Math.max(...local.map((p) => p.x)) - minX,
    h: Math.max(...local.map((p) => p.y)) - minY,
    points: local.map((p) => [round(p.x - minX), round(p.y - minY)] as [number, number]),
  };
}

const round = (n: number) => Math.round(n * 100) / 100;

export function penPath(points: [number, number][]): string {
  if (points.length === 1) {
    const [x, y] = points[0];
    return `M${x} ${y}L${x + 0.01} ${y}`;
  }
  if (points.length === 2) return `M${points[0].join(' ')}L${points[1].join(' ')}`;
  let d = `M${points[0].join(' ')}`;
  for (let i = 1; i < points.length - 1; i++) {
    const [x, y] = points[i];
    const [nx, ny] = points[i + 1];
    d += `Q${x} ${y} ${round((x + nx) / 2)} ${round((y + ny) / 2)}`;
  }
  return d + `L${points[points.length - 1].join(' ')}`;
}
export const boxPath = (w: number, h: number) => `M0 0L${w} 0L${w} ${h}L0 ${h}Z`;

export type Corner = 'nw' | 'ne' | 'se' | 'sw';

/** Resizes from a corner while the opposite corner stays where it is. */
export function resizeItem(item: Item, corner: Corner, to: Point): Item {
  const p = pageToItem(item, to);
  const left = corner === 'nw' || corner === 'sw';
  const top = corner === 'nw' || corner === 'ne';
  const min = item.kind === 'pen' ? 2 : 6;
  let w = Math.max(min, left ? item.w - p.x : p.x);
  let h = Math.max(min, top ? item.h - p.y : p.y);
  if (item.kind === 'image' || item.kind === 'text') {
    const scale = Math.max(w / item.w, h / item.h, 6 / Math.min(item.w, item.h));
    w = item.w * scale;
    h = item.h * scale;
  }
  const at = itemToPage(item, left ? item.w - w : 0, top ? item.h - h : 0);
  const next = { ...item, x: at.x, y: at.y, w, h } as Item;
  if (next.kind === 'text' && item.kind === 'text') next.size = (item.size * w) / item.w;
  if (next.kind === 'pen' && item.kind === 'pen') {
    const sx = item.w > 0.5 ? w / item.w : 1;
    const sy = item.h > 0.5 ? h / item.h : 1;
    next.points = item.points.map(([x, y]) => [x * sx, y * sy]);
    if (sx === 1) next.w = item.w;
    if (sy === 1) next.h = item.h;
  }
  return next;
}

/** A standard-sized mark centred on a spot, for adding one without drawing it. */
export function standardMark(
  kind: 'highlight' | 'box' | 'cover', page: PageRef, at: Point, look: { ink: string; marker: string; stroke: number },
): Item {
  const [w, h] = kind === 'box' ? [160, 90] : [170, 20];
  const angle = mod360(-rotationOf(page));
  const t = turnPoint({ x: -w / 2, y: -h / 2 }, angle);
  const base = { id: uid(), x: at.x + t.x, y: at.y + t.y, w, h, angle };
  if (kind === 'box') return { ...base, kind, color: look.ink, stroke: look.stroke };
  return { ...base, kind, color: kind === 'cover' ? '#ffffff' : look.marker };
}

/** Stops an item from being pushed off the page: its middle stays inside. */
export function keepOnPage<T extends ItemBase>(item: T, page: PageRef): T {
  const c = itemToPage(item, item.w / 2, item.h / 2);
  const dx = Math.min(page.width, Math.max(0, c.x)) - c.x;
  const dy = Math.min(page.height, Math.max(0, c.y)) - c.y;
  return dx || dy ? { ...item, x: item.x + dx, y: item.y + dy } : item;
}

/** Covers sit lowest, then highlights, then everything else. Export uses the same order. */
export const layerOf = (i: Item) => (i.kind === 'cover' ? 0 : i.kind === 'highlight' ? 1 : 2);

/* Text. The screen fonts share their metrics with the PDF's built-in fonts. */
export const LINE_HEIGHT = 1.2;
export const FONTS: Record<FontId, { label: string; css: string; baseline: number }> = {
  sans: { label: 'Sans', css: 'Arial, Helvetica, sans-serif', baseline: 0.9465 },
  serif: { label: 'Serif', css: '"Times New Roman", Times, serif', baseline: 0.9375 },
  mono: { label: 'Mono', css: '"Courier New", Courier, monospace', baseline: 0.8665 },
};

const EXTRA = '€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ';
/** The built-in PDF fonts cover Western European characters only. */
export function splitSupported(text: string) {
  let kept = '';
  const dropped = new Set<string>();
  for (const ch of text.replace(/\r\n?/g, '\n').replace(/\t/g, '    ').normalize('NFC')) {
    const code = ch.codePointAt(0)!;
    const ok =
      ch === '\n' || (code >= 32 && code < 127) || (code >= 160 && code < 256) || EXTRA.includes(ch);
    if (ok) kept += ch;
    else dropped.add(ch);
  }
  return { kept, dropped: [...dropped] };
}

let ruler: CanvasRenderingContext2D | null = null;
export function fitText<T extends Pick<TextItem, 'text' | 'font' | 'bold' | 'size'>>(item: T): T & { w: number; h: number } {
  ruler ??= document.createElement('canvas').getContext('2d')!;
  ruler.font = `${item.bold ? 'bold ' : ''}100px ${FONTS[item.font].css}`;
  const lines = item.text.split('\n');
  const widest = Math.max(...lines.map((l) => ruler!.measureText(l).width));
  return {
    ...item,
    w: Math.max((widest * item.size) / 100, item.size * 0.5),
    h: lines.length * item.size * LINE_HEIGHT,
  };
}

/* Page list operations. */
export function movePages(pages: PageRef[], ids: Set<string>, before: number): PageRef[] {
  const moving = pages.filter((p) => ids.has(p.id));
  const head = pages.slice(0, before).filter((p) => !ids.has(p.id));
  const tail = pages.slice(before).filter((p) => !ids.has(p.id));
  const next = [...head, ...moving, ...tail];
  return next.every((p, i) => p === pages[i]) ? pages : next;
}
/** Moves pages so the first of them becomes page number `position`. */
export function movePagesTo(pages: PageRef[], ids: Set<string>, position: number): PageRef[] {
  const rest = pages.filter((p) => !ids.has(p.id));
  const at = Math.min(rest.length, Math.max(0, position - 1));
  return [...rest.slice(0, at), ...pages.filter((p) => ids.has(p.id)), ...rest.slice(at)];
}
/** True while the pages are exactly one file as it was opened. */
export function isUntouched(pages: PageRef[], source: Source): boolean {
  return pages.length === source.pageCount &&
    pages.every((p, i) => p.sourceId === source.id && p.index === i && !p.turn && !p.items.length);
}
export function sourceOrder(pages: PageRef[]): string[] {
  return [...new Set(pages.map((p) => p.sourceId))];
}
/** Puts whole files in the given order, keeping each file's pages together. */
export function orderBySource(pages: PageRef[], order: string[]): PageRef[] {
  return order.flatMap((id) => pages.filter((p) => p.sourceId === id));
}

/** Converts between unrotated page space and the page as displayed. */
export function toView(p: PageRef, { x, y }: Point): Point {
  switch (rotationOf(p)) {
    case 90: return { x: p.height - y, y: x };
    case 180: return { x: p.width - x, y: p.height - y };
    case 270: return { x: y, y: p.width - x };
    default: return { x, y };
  }
}
export function fromView(p: PageRef, { x, y }: Point): Point {
  switch (rotationOf(p)) {
    case 90: return { x: y, y: p.height - x };
    case 180: return { x: p.width - x, y: p.height - y };
    case 270: return { x: p.width - y, y: x };
    default: return { x, y };
  }
}
/** The same item at the matching spot on another page, whatever its size or rotation. */
export function copyToPage(item: Item, from: PageRef, to: PageRef): Item {
  const a = viewSize(from);
  const b = viewSize(to);
  const v = toView(from, item);
  const at = fromView(to, { x: (v.x / a.width) * b.width, y: (v.y / a.height) * b.height });
  return { ...item, ...at, id: uid(), angle: mod360(item.angle + rotationOf(from) - rotationOf(to)) };
}
