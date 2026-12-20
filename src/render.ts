import type { Source } from './model';

/* Draws PDF pages while keeping the app light: a few at a time, the largest (the page being
   read) first, and nothing is kept afterwards except small thumbnails. */

/** Thumbnails are drawn once at this width and scaled down where they are shown smaller. */
export const THUMB = 156;
const KEPT_THUMBS = 200; // about 40 MB at most

interface Job {
  width: number;
  run: () => Promise<void>;
}
/** Fewer on modest computers, where drawing many at once uses up memory and slows everything. */
const AT_ONCE = Math.min(4, Math.max(2, Math.floor(navigator.hardwareConcurrency / 2)));
const waiting: Job[] = [];
let running = 0;

function next() {
  while (running < AT_ONCE && waiting.length) {
    const job = waiting.reduce((a, b) => (b.width > a.width ? b : a));
    waiting.splice(waiting.indexOf(job), 1);
    running++;
    job.run().finally(() => {
      running--;
      next();
    });
  }
}

const thumbs = new Map<string, HTMLCanvasElement>();
const thumbKey = (source: Source, index: number, rotation: number, ratio: number) => `${source.id} ${index} ${rotation} ${ratio}`;

export interface Drawing {
  /** Null when it was cancelled. */
  done: Promise<HTMLCanvasElement | null>;
  cancel: () => void;
}

/** A page already drawn as a thumbnail, if it's still kept. */
export function keptThumb(source: Source, index: number, rotation: number, width: number, ratio: number) {
  if (width > THUMB) return null;
  const key = thumbKey(source, index, rotation, ratio);
  const kept = thumbs.get(key);
  if (!kept) return null;
  thumbs.delete(key); // move to the end: the one unused the longest goes first
  thumbs.set(key, kept);
  return kept;
}

export function drawPage(source: Source, index: number, rotation: number, width: number, ratio: number): Drawing {
  const isThumb = width <= THUMB;
  const across = isThumb ? THUMB : width;
  let cancelled = false;
  let stop = () => {};
  const { promise, resolve, reject } = Promise.withResolvers<HTMLCanvasElement | null>();

  const run = async () => {
    try {
      const page = await source.doc.getPage(index + 1);
      if (cancelled) return resolve(null);
      const base = page.getViewport({ scale: 1, rotation });
      const viewport = page.getViewport({ scale: (across * ratio) / base.width, rotation });
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(viewport.width);
      canvas.height = Math.round(viewport.height);
      const task = page.render({ canvas, viewport });
      stop = () => task.cancel();
      try {
        await task.promise;
      } finally {
        page.cleanup(); // a scanned page holds tens of megabytes of decoded image
      }
      if (isThumb) {
        thumbs.set(thumbKey(source, index, rotation, ratio), canvas);
        if (thumbs.size > KEPT_THUMBS) thumbs.delete(thumbs.keys().next().value!);
      }
      resolve(canvas);
    } catch (e) {
      if (cancelled) resolve(null);
      else reject(e);
    }
  };
  const job: Job = { width, run };
  waiting.push(job);
  next();

  return {
    done: promise,
    cancel: () => {
      cancelled = true;
      const at = waiting.indexOf(job);
      if (at >= 0) {
        waiting.splice(at, 1);
        resolve(null);
      }
      stop();
    },
  };
}
