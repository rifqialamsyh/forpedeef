import * as pdfjs from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { FILE_COLORS, fileLetter, uid, type PageRef, type Source } from './model';

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;

export class PasswordNeeded extends Error {
  constructor(readonly wrong: boolean) {
    super('password');
  }
}

/** The worker takes the bytes over: they can't be used here afterwards. */
const load = (bytes: Uint8Array, password?: string) =>
  pdfjs.getDocument({
    data: bytes,
    password,
    cMapUrl: '/pdfjs/cmaps/',
    cMapPacked: true,
    standardFontDataUrl: '/pdfjs/standard_fonts/',
    wasmUrl: '/pdfjs/wasm/',
    iccUrl: '/pdfjs/iccs/',
  });

/** Opens a finished file again before it replaces anything. */
export async function verifyPdf(bytes: Uint8Array, pageCount: number, password?: string) {
  const task = load(bytes, password);
  try {
    const doc = await task.promise;
    if (doc.numPages !== pageCount) throw new Error('page count');
    await doc.getPage(pageCount);
  } catch {
    throw new Error('The new version didn’t open correctly, so nothing was overwritten.');
  } finally {
    await task.destroy();
  }
}

/** Certificate signatures record which bytes they cover; nothing else in a PDF uses this word. */
function hasCertificate(bytes: Uint8Array) {
  const word = [...'/ByteRange'].map((c) => c.charCodeAt(0));
  for (let i = bytes.indexOf(word[0]); i >= 0; i = bytes.indexOf(word[0], i + 1)) {
    if (word.every((c, n) => bytes[i + n] === c)) return true;
  }
  return false;
}

export async function openPdf(
  name: string,
  bytes: Uint8Array,
  order: number,
  password?: string,
): Promise<{ source: Source; pages: PageRef[] }> {
  const certified = hasCertificate(bytes);
  let doc: pdfjs.PDFDocumentProxy;
  try {
    doc = await load(bytes, password).promise;
  } catch (e) {
    if (e instanceof Error && e.name === 'PasswordException') {
      throw new PasswordNeeded(password !== undefined);
    }
    throw e;
  }
  const source: Source = {
    id: uid(), name, read: () => doc.getData(), password, doc, pageCount: doc.numPages, color: FILE_COLORS[order % FILE_COLORS.length],
    letter: fileLetter(order), certified,
  };
  const opened = await Promise.all(Array.from({ length: doc.numPages }, (_, i) => doc.getPage(i + 1)));
  const pages = opened.map((page, i): PageRef => {
    const [x0, y0, x1, y1] = page.view;
    return {
      id: uid(),
      sourceId: source.id,
      index: i,
      baseRotation: page.rotate,
      turn: 0,
      originX: Math.min(x0, x1),
      originY: Math.min(y0, y1),
      width: Math.abs(x1 - x0),
      height: Math.abs(y1 - y0),
      items: [],
    };
  });
  return { source, pages };
}
