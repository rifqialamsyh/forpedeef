import { memo, useEffect, useRef, useState, type ReactNode } from 'react';
import {
  FONTS, LINE_HEIGHT, boxPath, layerOf, penPath, rotationOf, viewSize, viewTransform,
  type Asset, type Item, type PageRef, type Source,
} from '../model';
import { drawPage, keptThumb } from '../render';

interface Props {
  page: PageRef;
  source: Source;
  assets: ReadonlyMap<string, Asset>;
  width: number;
  items?: Item[];
  children?: ReactNode;
}

/** One page: the PDF itself with everything added on top. */
export function PageSheet({ page, source, assets, width, items = page.items, children }: Props) {
  const size = viewSize(page);
  const height = (width * size.height) / size.width;
  const layers: Item[][] = [[], [], []];
  for (const item of items) layers[layerOf(item)].push(item);
  return (
    <div className="sheet" style={{ width, height }}>
      <PageCanvas source={source} index={page.index} rotation={rotationOf(page)} width={width} height={height} />
      {layers.map((list, i) =>
        list.length ? (
          <svg
            key={i}
            className={i === 1 ? 'marks marks-highlight' : 'marks'}
            viewBox={`0 0 ${size.width} ${size.height}`}
            aria-hidden="true"
          >
            <g transform={viewTransform(page)}>
              {list.map((item) => <Mark key={item.id} item={item} assets={assets} />)}
            </g>
          </svg>
        ) : null,
      )}
      {children}
    </div>
  );
}

export const placeItem = (i: Pick<Item, 'x' | 'y' | 'angle'>) => `translate(${i.x} ${i.y}) rotate(${i.angle})`;

export function Mark({ item, assets }: { item: Item; assets: ReadonlyMap<string, Asset> }) {
  const transform = placeItem(item);
  switch (item.kind) {
    case 'text': {
      const font = FONTS[item.font];
      return (
        <g
          transform={transform}
          fill={item.color}
          style={{ fontFamily: font.css, fontSize: item.size, fontWeight: item.bold ? 700 : 400, whiteSpace: 'pre' }}
        >
          {item.text.split('\n').map((line, n) => (
            <text key={n} y={(font.baseline + n * LINE_HEIGHT) * item.size}>{line}</text>
          ))}
        </g>
      );
    }
    case 'image':
      return (
        <image transform={transform} href={assets.get(item.assetId)?.url} width={item.w} height={item.h} preserveAspectRatio="none" />
      );
    case 'cover':
    case 'highlight':
      return <path transform={transform} d={boxPath(item.w, item.h)} fill={item.color} />;
    case 'box':
    case 'pen':
      return (
        <path
          transform={transform}
          d={item.kind === 'box' ? boxPath(item.w, item.h) : penPath(item.points)}
          fill="none"
          stroke={item.color}
          strokeWidth={item.stroke}
          strokeLinecap="round"
        />
      );
  }
}

interface CanvasProps {
  source: Source;
  index: number;
  rotation: number;
  width: number;
  height: number;
}

const PageCanvas = memo(function PageCanvas({ source, index, rotation, width, height }: CanvasProps) {
  const ref = useRef<HTMLCanvasElement>(null);
  const [near, setNear] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const watch = new IntersectionObserver((entries) => setNear(entries.at(-1)!.isIntersecting), { rootMargin: '900px' });
    watch.observe(ref.current!);
    return () => watch.disconnect();
  }, []);

  useEffect(() => {
    const canvas = ref.current!;
    if (!near) {
      canvas.width = canvas.height = 0; // long documents would otherwise hold every page in memory
      delete canvas.dataset.ready;
      return;
    }
    const ratio = Math.min(window.devicePixelRatio || 1, 2);
    const show = (from: HTMLCanvasElement) => {
      canvas.width = Math.round(width * ratio);
      canvas.height = Math.round(height * ratio);
      const to = canvas.getContext('2d')!;
      to.imageSmoothingQuality = 'high';
      to.drawImage(from, 0, 0, canvas.width, canvas.height);
      canvas.dataset.ready = 'true';
      setFailed(false);
    };
    const kept = keptThumb(source, index, rotation, width, ratio);
    if (kept) {
      show(kept);
      return;
    }
    const drawing = drawPage(source, index, rotation, width, ratio);
    let stopped = false;
    drawing.done.then(
      (drawn) => {
        if (drawn && !stopped) show(drawn);
      },
      (e) => {
        if (stopped) return;
        console.error(e);
        setFailed(true);
      },
    );
    return () => {
      stopped = true;
      drawing.cancel();
    };
  }, [source, index, rotation, width, height, near]);

  return (
    <>
      <canvas ref={ref} style={{ width, height }} />
      {failed && <p className="sheet-failed">This page can’t be displayed, but it will still be saved.</p>}
    </>
  );
});
