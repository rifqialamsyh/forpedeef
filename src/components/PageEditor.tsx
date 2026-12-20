import { memo, useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import {
  FONTS, LINE_HEIGHT, dragBox, fitText, itemToPage, layerOf, mod360, penFromPoints, penPath, resizeItem,
  rotationOf, standardMark, turnPoint, uid, viewSize, viewTransform,
  type Asset, type Corner, type FontId, type Item, type PageRef, type Point, type Source, type TextItem,
} from '../model';
import { PageSheet, placeItem } from './PageSheet';

export type Tool = 'select' | 'text' | 'sign' | 'pen' | 'highlight' | 'box' | 'cover';
export interface Style {
  ink: string;
  marker: string;
  size: number;
  font: FontId;
  bold: boolean;
  stroke: number;
}

type Gesture =
  | { type: 'move'; item: Item; from: Point }
  | { type: 'resize'; item: Item; corner: Corner; grab: Point }
  | { type: 'box'; from: Point }
  | { type: 'pen'; points: Point[] };

interface Props {
  page: PageRef;
  number: number;
  source: Source;
  assets: ReadonlyMap<string, Asset>;
  scale: number;
  tool: Tool;
  pickedId: string | null;
  editing: TextItem | null;
  /** The selected item while the arrow keys are moving it. */
  gliding: Item | null;
  style: Style;
  actions: PageActions;
}

export interface PageActions {
  pick: (pageId: string, itemId: string | null) => void;
  put: (pageId: string, item: Item) => void;
  /** Adds an item and selects it. */
  add: (pageId: string, item: Item) => void;
  edit: (pageId: string, item: TextItem) => void;
  type: (text: string) => void;
  /** Finishes typing or key movement before something else starts. */
  settle: () => void;
  /** Ends a move. `corner` is the item's own corner and `pointer` the cursor, both on screen. */
  drop: (pageId: string, item: Item, corner: Point, pointer: Point) => void;
}

const LABELS: Record<Item['kind'], string> = {
  text: 'Text', image: 'Signature', pen: 'Pen line', highlight: 'Highlight', box: 'Box', cover: 'Cover',
};
const CORNERS: Corner[] = ['nw', 'ne', 'se', 'sw'];
/** A corner in page space, moved `out` units away from the item. */
const cornerOf = (item: Item, c: Corner, out = 0) =>
  itemToPage(item, c.includes('w') ? -out : item.w + out, c.includes('n') ? -out : item.h + out);

export const PageEditor = memo(function PageEditor(props: Props) {
  const { page, number, source, assets, scale, tool, pickedId, editing, gliding, style, actions } = props;
  const selecting = tool === 'select' || tool === 'sign';
  const size = viewSize(page);
  const frame = useRef<SVGGElement>(null);
  const gesture = useRef<Gesture | null>(null);
  const [draft, setDraft] = useState<Item | null>(null);
  /** Angle that looks level on screen, whatever the page's rotation. */
  const level = mod360(-rotationOf(page));
  /** One screen pixel in page units. */
  const px = 1 / scale;

  const toPage = (e: { clientX: number; clientY: number }): Point => {
    const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(frame.current!.getScreenCTM()!.inverse());
    return { x: p.x, y: p.y };
  };

  const down = (e: PointerEvent<SVGSVGElement>) => {
    if (e.button !== 0) return;
    actions.settle();
    const p = toPage(e);
    const target = e.target as SVGElement;
    const corner = target.getAttribute('data-corner') as Corner | null;
    const itemId = corner ? pickedId : target.getAttribute('data-item');
    const item = page.items.find((i) => i.id === itemId);

    // The press is kept from selecting text (see onMouseDown), so focus is set here.
    if (item && !corner) target.focus({ preventScroll: true });
    else (document.activeElement as HTMLElement | null)?.blur();

    if (tool === 'text') {
      if (item?.kind === 'text') return actions.edit(page.id, item);
      const t = turnPoint({ x: 0, y: -style.size * 0.6 }, level);
      return actions.edit(
        page.id,
        fitText({
          id: uid(), kind: 'text', text: '', x: p.x + t.x, y: p.y + t.y, w: 0, h: 0, angle: level,
          font: style.font, bold: style.bold, size: style.size, color: style.ink,
        }),
      );
    }
    e.currentTarget.setPointerCapture(e.pointerId);
    if (tool === 'pen') gesture.current = { type: 'pen', points: [p] };
    else if (!selecting) gesture.current = { type: 'box', from: p };
    else if (item && corner) {
      // Remember where in the grip it was caught, so the corner doesn't jump to the pointer.
      const at = cornerOf(item, corner);
      gesture.current = { type: 'resize', item, corner, grab: { x: at.x - p.x, y: at.y - p.y } };
    }
    else if (item) {
      actions.pick(page.id, item.id);
      gesture.current = { type: 'move', item, from: p };
    } else actions.pick(page.id, null);
  };

  const move = (e: PointerEvent<SVGSVGElement>) => {
    const g = gesture.current;
    if (!g) return;
    const p = toPage(e);
    if (g.type === 'move') {
      setDraft({ ...g.item, x: g.item.x + p.x - g.from.x, y: g.item.y + p.y - g.from.y });
    } else if (g.type === 'resize') {
      setDraft(resizeItem(g.item, g.corner, { x: p.x + g.grab.x, y: p.y + g.grab.y }));
    } else if (g.type === 'box') {
      const base = { id: 'draft', ...dragBox(g.from, p, level) };
      if (tool === 'highlight') setDraft({ ...base, kind: 'highlight', color: style.marker });
      else if (tool === 'cover') setDraft({ ...base, kind: 'cover', color: '#ffffff' });
      else setDraft({ ...base, kind: 'box', color: style.ink, stroke: style.stroke });
    } else {
      const last = g.points.at(-1)!;
      if (e.shiftKey) g.points = [g.points[0], p];
      else if (Math.hypot(p.x - last.x, p.y - last.y) > 0.8) g.points.push(p);
      setDraft({ id: 'draft', kind: 'pen', color: style.ink, stroke: style.stroke, ...penFromPoints(g.points, level) });
    }
  };

  const up = (e: PointerEvent) => {
    const g = gesture.current;
    gesture.current = null;
    setDraft(null);
    if (!g) return;
    if (g.type === 'box' && (!draft || draft.w < 3 || draft.h < 3)) {
      // A click without dragging adds one of a standard size, so dragging is never required.
      if (tool === 'highlight' || tool === 'box' || tool === 'cover') actions.add(page.id, standardMark(tool, page, g.from, style));
      return;
    }
    if (!draft) return;
    if (g.type !== 'move') return actions.put(page.id, draft.id === 'draft' ? { ...draft, id: uid() } : draft);
    if (Math.hypot(draft.x - g.item.x, draft.y - g.item.y) < 0.5) return;
    const corner = new DOMPoint(draft.x, draft.y).matrixTransform(frame.current!.getScreenCTM()!);
    actions.drop(page.id, draft, { x: corner.x, y: corner.y }, { x: e.clientX, y: e.clientY });
  };

  const moving = draft ?? gliding;
  const items = page.items
    .filter((i) => i.id !== editing?.id)
    .map((i) => (i.id === moving?.id ? moving : i));
  if (draft?.id === 'draft') items.push(draft);
  const chosen = items.find((i) => i.id === pickedId);

  const hitArea = (item: Item) => {
    const shared = {
      'data-item': item.id,
      transform: placeItem(item),
      className: 'hit',
      tabIndex: 0,
      role: 'button',
      'aria-label': item.kind === 'text' ? `Text: ${item.text}` : LABELS[item.kind],
      'aria-pressed': item.id === pickedId,
      stroke: 'transparent',
      onFocus: () => {
        if (selecting && pickedId !== item.id) actions.pick(page.id, item.id);
      },
      onKeyDown: (e: KeyboardEvent) => {
        if (e.key !== 'Enter' || item.kind !== 'text') return;
        e.preventDefault();
        actions.edit(page.id, item);
      },
    };
    if (item.kind === 'pen' || item.kind === 'box') {
      const d = item.kind === 'pen' ? penPath(item.points) : `M0 0H${item.w}V${item.h}H0Z`;
      return <path key={item.id} {...shared} d={d} fill="none" strokeWidth={Math.max(item.stroke, 12 * px)} pointerEvents="stroke" />;
    }
    return <rect key={item.id} {...shared} width={item.w} height={item.h} fill="transparent" pointerEvents="all" />;
  };

  return (
    <div className={`stack-page${draft && draft.id !== 'draft' ? ' is-lifting' : ''}`} id={`sheet-${page.id}`}>
      <PageSheet page={page} source={source} assets={assets} width={size.width * scale} items={items}>
        <svg
          className={`marks surface tool-${selecting ? 'select' : tool}`}
          viewBox={`0 0 ${size.width} ${size.height}`}
          role="group"
          aria-label={`Page ${number}`}
          onPointerDown={down}
          onPointerMove={move}
          onPointerUp={up}
          onPointerCancel={() => {
            gesture.current = null;
            setDraft(null);
          }}
          // Otherwise the browser may select text or drag a picture, and cancel the move.
          onMouseDown={(e) => e.preventDefault()}
          onDragStart={(e) => e.preventDefault()}
          onDoubleClick={(e) => {
            // Capturing the pointer makes the page the target, so look up what is really there.
            const id = document.elementFromPoint(e.clientX, e.clientY)?.getAttribute('data-item');
            const item = page.items.find((i) => i.id === id);
            if (item?.kind === 'text' && selecting) actions.edit(page.id, item);
          }}
        >
          <g ref={frame} transform={viewTransform(page)}>
            <rect width={page.width} height={page.height} fill="transparent" />
            {items.filter((i) => i.id !== 'draft').toSorted((a, b) => layerOf(a) - layerOf(b)).map(hitArea)}
            {chosen && selecting && (
              <g>
                <rect className="outline" transform={placeItem(chosen)} width={chosen.w} height={chosen.h} />
                {CORNERS.map((c) => {
                  const at = cornerOf(chosen, c);
                  const grip = cornerOf(chosen, c, 5 * px);
                  return (
                    <g key={c}>
                      <circle className="handle" cx={at.x} cy={at.y} r={6 * px} />
                      {/* An invisible target 24 pixels across, set outward so small items can still be grabbed. */}
                      <circle data-corner={c} className="grip" cx={grip.x} cy={grip.y} r={12 * px} />
                    </g>
                  );
                })}
              </g>
            )}
            {editing && <TextEditor key={editing.id} item={editing} px={px} onType={actions.type} onFinish={actions.settle} />}
          </g>
        </svg>
      </PageSheet>
    </div>
  );
});

interface TextEditorProps {
  item: TextItem;
  px: number;
  onType: (text: string) => void;
  onFinish: () => void;
}

function TextEditor({ item, px, onType, onFinish }: TextEditorProps) {
  const ref = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    const el = ref.current!;
    el.focus({ preventScroll: true });
    el.setSelectionRange(el.value.length, el.value.length);
  }, []);
  const stop = (e: { stopPropagation: () => void }) => e.stopPropagation();
  return (
    <g transform={placeItem(item)}>
      <foreignObject width={item.w + item.size * 2} height={item.h + item.size * 0.1}>
        <textarea
          ref={ref}
          className="text-editor"
          aria-label="Text to add"
          value={item.text}
          spellCheck={false}
          wrap="off"
          style={{
            fontFamily: FONTS[item.font].css, fontSize: item.size, fontWeight: item.bold ? 700 : 400,
            lineHeight: LINE_HEIGHT, color: item.color, height: item.h,
          }}
          onChange={(e) => onType(e.target.value)}
          onBlur={onFinish}
          onPointerDown={stop}
          onMouseDown={stop}
          onDoubleClick={stop}
          onKeyDown={(e) => {
            if (e.key === 'Escape') onFinish();
          }}
        />
      </foreignObject>
      <path className="outline" d={`M0 ${item.h + 2 * px}H${item.w + item.size * 2}`} />
    </g>
  );
}
