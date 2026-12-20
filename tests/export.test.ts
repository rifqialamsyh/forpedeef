import { describe, expect, test } from 'vitest';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { PDFDocument, PDFName } from '@cantoo/pdf-lib';
import { buildPdf, type ExportSource } from '../src/export';
import {
  FONTS, copyToPage, fileLetter, fromView, itemToPage, mod360, movePages, movePagesTo, orderBySource, resizeItem, rotationOf,
  splitSupported, toView, viewSize, type Item, type PageRef, type TextItem,
} from '../src/model';
import * as fixtures from './fixtures.mjs';

const source = (id: string, bytes: Uint8Array, pageCount: number, password?: string): ExportSource => ({ id, read: async () => bytes, pageCount, password });
const page = (sourceId: string, index: number, more: Partial<PageRef> = {}): PageRef => ({
  id: `${sourceId}${index}`, sourceId, index, baseRotation: 0, turn: 0, originX: 0, originY: 0, width: 595, height: 842, items: [], ...more,
});
const text = (more: Partial<TextItem>): TextItem => ({
  id: 't', kind: 'text', text: 'MARK', x: 100, y: 200, w: 50, h: 24, angle: 0, font: 'sans', bold: false, size: 20, color: '#2440c4', ...more,
});
async function read(bytes: Uint8Array) {
  const doc = await getDocument({ data: bytes.slice(), verbosity: 0 }).promise;
  const pages = [];
  for (let i = 1; i <= doc.numPages; i++) {
    const p = await doc.getPage(i);
    const items = (await p.getTextContent()).items as { str: string; transform: number[] }[];
    pages.push({ page: p, rotate: p.rotate, items: items.filter((t) => t.str.trim()), title: items[0]?.str });
  }
  return pages;
}

describe('merge', () => {
  test('keeps the chosen order across files', async () => {
    const sources = new Map([['a', source('a', await fixtures.contract(), 3)], ['b', source('b', await fixtures.invoice(), 2)]]);
    const out = await read(await buildPdf([page('b', 1), page('a', 2), page('a', 0), page('b', 0)], sources, new Map()));
    expect(out.map((p) => p.title)).toEqual(['Invoice 2', 'Contract 3', 'Contract 1', 'Invoice 1']);
  });
  test('opens a locked file with its password and saves without one', async () => {
    const sources = new Map([['a', source('a', await fixtures.locked(), 1, 'rahasia')], ['b', source('b', await fixtures.invoice(), 2)]]);
    const alone = await buildPdf([page('a', 0)], sources, new Map());
    expect((await read(alone))[0].title).toBe('Locked 1');
    expect((await PDFDocument.load(alone)).isEncrypted).toBe(false);
    expect(Buffer.from(await (await PDFDocument.load(alone)).save({ useObjectStreams: false })).toString('latin1')).not.toMatch(/Encrypt|StdCF/);
    expect((await read(await buildPdf([page('b', 0), page('a', 0)], sources, new Map()))).map((p) => p.title)).toEqual(['Invoice 1', 'Locked 1']);
  });
  test('keeps document features when pages are not rearranged', async () => {
    const doc = await PDFDocument.load(await fixtures.contract());
    doc.getForm().createTextField('name').addToPage(doc.getPage(0), { x: 50, y: 50 });
    const bytes = await doc.save();
    const out = await buildPdf([0, 1, 2].map((i) => page('a', i)), new Map([['a', source('a', bytes, 3)]]), new Map());
    expect((await PDFDocument.load(out)).catalog.has(PDFName.of('AcroForm'))).toBe(true);
  });
});

test('saving over a locked file keeps it locked', async () => {
  const sources = new Map([['a', source('a', await fixtures.locked(), 1, 'rahasia')]]);
  const out = await buildPdf([page('a', 0, { turn: 90 })], sources, new Map(), 'rahasia');
  await expect(getDocument({ data: out.slice(), verbosity: 0 }).promise).rejects.toThrow(/password/i);
  const doc = await getDocument({ data: out.slice(), password: 'rahasia', verbosity: 0 }).promise;
  expect(((await (await doc.getPage(1)).getTextContent()).items[0] as { str: string }).str).toBe('Locked 1');
  expect((await doc.getPage(1)).rotate).toBe(90);
});

test('the viewer gives back the original file unchanged, even after showing it', async () => {
  // Saving relies on this: the app keeps no copy of its own.
  for (const [make, password] of [[fixtures.contract, undefined], [fixtures.locked, 'rahasia']] as const) {
    const original = new Uint8Array(await make());
    const doc = await getDocument({ data: original.slice(), password, verbosity: 0 }).promise;
    for (let n = 1; n <= doc.numPages; n++) await (await doc.getPage(n)).getOperatorList();
    expect(Buffer.from(await doc.getData()).equals(Buffer.from(original))).toBe(true);
  }
});

describe('added text lands where it was placed', () => {
  for (const baseRotation of [0, 90, 180, 270]) for (const turn of [0, 90]) {
    test(`file rotation ${baseRotation}, turned ${turn}`, async () => {
      const ref = page('a', 0, { baseRotation, turn });
      const angle = mod360(-rotationOf(ref));
      const at = fromView(ref, { x: 120, y: 160 });
      ref.items = [text({ ...at, angle })];
      const bytes = baseRotation ? await fixtures.rotated(baseRotation) : await fixtures.invoice();
      const [out] = await read(await buildPdf([ref], new Map([['a', source('a', bytes, 1)]]), new Map()));
      expect(out.rotate).toBe(rotationOf(ref));
      const mark = out.items.find((t) => t.str === 'MARK')!;
      const [x, y] = out.page.getViewport({ scale: 1 }).convertToViewportPoint(mark.transform[4], mark.transform[5]);
      expect(x).toBeCloseTo(120, 1);
      expect(y).toBeCloseTo(160 + FONTS.sans.baseline * 20, 1);
    });
  }
  test('page whose visible area does not start at zero', async () => {
    const ref = page('a', 0, { originX: 40, originY: 40, items: [text({})] });
    const [out] = await read(await buildPdf([ref], new Map([['a', source('a', await fixtures.cropped(), 1)]]), new Map()));
    const mark = out.items.find((t) => t.str === 'MARK')!;
    const [x, y] = out.page.getViewport({ scale: 1 }).convertToViewportPoint(mark.transform[4], mark.transform[5]);
    expect([x, y].map(Math.round)).toEqual([100, 219]);
  });
});

describe('page and item helpers', () => {
  const pages = ['a0', 'a1', 'b0', 'b1'].map((s) => page(s[0], Number(s[1])));
  const ids = (p: PageRef[]) => p.map((x) => x.id).join(' ');
  test('moving pages', () => {
    expect(ids(movePages(pages, new Set(['a0']), 3))).toBe('a1 b0 a0 b1');
    expect(ids(movePages(pages, new Set(['b1', 'a1']), 0))).toBe('a1 b1 a0 b0');
    expect(movePages(pages, new Set(['a1']), 2)).toBe(pages);
    expect(ids(movePagesTo(pages, new Set(['a0']), 3))).toBe('a1 b0 a0 b1');
    expect(ids(movePagesTo(pages, new Set(['b0', 'b1']), 1))).toBe('b0 b1 a0 a1');
    expect(ids(movePagesTo(pages, new Set(['a0']), 99))).toBe('a1 b0 b1 a0');
    expect([0, 25, 26, 27].map(fileLetter)).toEqual(['A', 'Z', 'AA', 'AB']);
    expect(ids(orderBySource(pages, ['b', 'a']))).toBe('b0 b1 a0 a1');
  });
  test('view conversion is reversible', () => {
    for (const turn of [0, 90, 180, 270]) {
      const p = page('a', 0, { turn });
      const v = toView(p, { x: 30, y: 70 });
      expect(fromView(p, v)).toEqual({ x: 30, y: 70 });
      expect(v.x).toBeLessThanOrEqual(viewSize(p).width);
    }
  });
  test('resizing keeps the opposite corner still', () => {
    for (const angle of [0, 90, 180, 270]) {
      const box: Item = { id: 'b', kind: 'box', x: 200, y: 200, w: 80, h: 40, angle, color: '#000000', stroke: 1 };
      const fixed = itemToPage(box, 80, 40);
      const next = resizeItem(box, 'nw', itemToPage(box, -20, -10));
      expect([next.w, next.h].map(Math.round)).toEqual([100, 50]);
      const after = itemToPage(next, next.w, next.h);
      expect(after.x).toBeCloseTo(fixed.x);
      expect(after.y).toBeCloseTo(fixed.y);
    }
  });
  test('copying to a rotated page keeps it level and in the same spot', () => {
    const a = page('a', 0);
    const b = page('b', 0, { turn: 90 });
    const copy = copyToPage(text({}), a, b);
    expect(mod360(copy.angle + rotationOf(b))).toBe(0);
    const v = toView(b, copy);
    expect(v.x / viewSize(b).width).toBeCloseTo(100 / 595);
    expect(v.y / viewSize(b).height).toBeCloseTo(200 / 842);
  });
  test('characters the PDF fonts lack are reported', () => {
    expect(splitSupported('Rp 5.000 – “ok” é€ 😀漢')).toEqual({ kept: 'Rp 5.000 – “ok” é€ ', dropped: ['😀', '漢'] });
  });
});
