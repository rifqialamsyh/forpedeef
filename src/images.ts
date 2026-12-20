import { uid, type Asset } from './model';

export interface SignatureImage {
  id: string;
  name: string;
  full: Asset;
  /** The same image with its paper made transparent and the edges trimmed. */
  cut: Asset | null;
  /** Where the trimmed version sits inside the full image, in pixels. */
  cutAt: { x: number; y: number };
}

const MAX_SIDE = 2000;

async function toAsset(canvas: HTMLCanvasElement): Promise<Asset> {
  const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, 'image/png'));
  if (!blob) throw new Error('The image could not be read.');
  return {
    id: uid(),
    url: URL.createObjectURL(blob),
    bytes: new Uint8Array(await blob.arrayBuffer()),
    width: canvas.width,
    height: canvas.height,
  };
}

export async function readImage(file: File): Promise<SignatureImage> {
  // Re-encoding applies the photo's rotation and drops metadata such as GPS location.
  const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
  const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();

  const full = await toAsset(canvas);
  const image = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const box = hasTransparency(image.data) ? null : clearPaper(image.data, canvas.width, canvas.height);
  if (!box) return { id: uid(), name: file.name, full, cut: null, cutAt: { x: 0, y: 0 } };
  const out = document.createElement('canvas');
  out.width = box.w;
  out.height = box.h;
  out.getContext('2d')!.putImageData(image, -box.x, -box.y);
  return { id: uid(), name: file.name, full, cut: await toAsset(out), cutAt: { x: box.x, y: box.y } };
}

function hasTransparency(d: Uint8ClampedArray) {
  let clear = 0;
  for (let i = 3; i < d.length; i += 4) if (d[i] < 128) clear++;
  return clear > d.length / 4 / 50;
}

/**
 * Makes paper transparent in place and returns the bounds of the ink. Each
 * pixel is compared with the average around it rather than a fixed white, so
 * shadows and yellowish light in phone photos still count as paper.
 */
export function clearPaper(d: Uint8ClampedArray, w: number, h: number) {
  const stride = w + 1;
  const sums = new Float64Array(stride * (h + 1));
  const lum = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    let row = 0;
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      const l = d[i] * 0.299 + d[i + 1] * 0.587 + d[i + 2] * 0.114;
      lum[y * w + x] = l;
      row += l;
      sums[(y + 1) * stride + x + 1] = sums[y * stride + x + 1] + row;
    }
  }
  const r = Math.max(12, Math.round(Math.max(w, h) / 8));
  let minX = w, minY = h, maxX = -1, maxY = -1;
  for (let y = 0; y < h; y++) {
    const y0 = Math.max(0, y - r), y1 = Math.min(h, y + r + 1);
    for (let x = 0; x < w; x++) {
      const x0 = Math.max(0, x - r), x1 = Math.min(w, x + r + 1);
      const sum = sums[y1 * stride + x1] - sums[y0 * stride + x1] - sums[y1 * stride + x0] + sums[y0 * stride + x0];
      const around = sum / ((x1 - x0) * (y1 - y0));
      const ratio = lum[y * w + x] / Math.max(1, around);
      const t = Math.min(1, Math.max(0, (0.86 - ratio) / 0.26));
      const alpha = Math.round(t * t * (3 - 2 * t) * 255);
      d[(y * w + x) * 4 + 3] = alpha;
      if (alpha > 90) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  if (maxX < 0) return null;
  const pad = 4;
  const x = Math.max(0, minX - pad), y = Math.max(0, minY - pad);
  return { x, y, w: Math.min(w, maxX + pad + 1) - x, h: Math.min(h, maxY + pad + 1) - y };
}
