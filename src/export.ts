import {
  BlendMode, LineCapStyle, PDFDict, PDFDocument, PDFInvalidObject, PDFName, StandardFonts, degrees, rgb,
  type PDFFont, type PDFImage, type PDFPage,
} from '@cantoo/pdf-lib';
import {
  FONTS, LINE_HEIGHT, boxPath, itemToPage, layerOf, penPath, rotationOf,
  type Asset, type FontId, type Item, type PageRef, type Source,
} from './model';

export type ExportSource = Pick<Source, 'id' | 'read' | 'password' | 'pageCount'>;

const STANDARD: Record<FontId, [StandardFonts, StandardFonts]> = {
  sans: [StandardFonts.Helvetica, StandardFonts.HelveticaBold],
  serif: [StandardFonts.TimesRoman, StandardFonts.TimesRomanBold],
  mono: [StandardFonts.Courier, StandardFonts.CourierBold],
};

const hex = (c: string) =>
  rgb(parseInt(c.slice(1, 3), 16) / 255, parseInt(c.slice(3, 5), 16) / 255, parseInt(c.slice(5, 7), 16) / 255);

/**
 * The library decrypts a locked file but keeps two leftovers: the old index,
 * which still says "encrypted", and the record holding the password hashes.
 */
function dropOldLock(doc: PDFDocument) {
  for (const [ref, object] of doc.context.enumerateIndirectObjects()) {
    if (object instanceof PDFInvalidObject) {
      const bytes = new Uint8Array(object.sizeInBytes());
      object.copyBytesInto(bytes, 0);
      if (/\/Type\s*\/XRef\b/.test(new TextDecoder('latin1').decode(bytes))) doc.context.delete(ref);
    } else if (
      object instanceof PDFDict &&
      object.get(PDFName.of('Filter')) === PDFName.of('Standard') &&
      ['V', 'R', 'O', 'U', 'P'].every((key) => object.has(PDFName.of(key)))
    ) {
      doc.context.delete(ref);
    }
  }
}

export async function buildPdf(
  pages: PageRef[],
  sources: ReadonlyMap<string, ExportSource>,
  assets: ReadonlyMap<string, Asset>,
  /** Locks the result with this password. */
  lock?: string,
): Promise<Uint8Array> {
  if (!pages.length) throw new Error('There are no pages to save.');
  const open = async (s: ExportSource) => {
    const doc = await PDFDocument.load(await s.read(), { password: s.password ?? '', updateMetadata: false });
    dropOldLock(doc);
    return doc;
  };

  const first = sources.get(pages[0].sourceId)!;
  const untouchedOrder =
    pages.length === first.pageCount && pages.every((p, i) => p.sourceId === first.id && p.index === i);

  let out: PDFDocument;
  let targets: PDFPage[];
  if (untouchedOrder) {
    // Editing the original document keeps its bookmarks, links and form fields.
    out = await open(first);
    targets = out.getPages();
  } else {
    out = await PDFDocument.create({ updateMetadata: false });
    targets = new Array(pages.length);
    for (const id of new Set(pages.map((p) => p.sourceId))) {
      const slots = pages.flatMap((p, i) => (p.sourceId === id ? [i] : []));
      // One call per file, so fonts and images shared between its pages are stored once.
      const copied = await out.copyPages(await open(sources.get(id)!), slots.map((i) => pages[i].index));
      slots.forEach((slot, n) => (targets[slot] = copied[n]));
    }
    targets.forEach((t) => out.addPage(t));
  }

  const fonts = new Map<string, PDFFont>();
  const images = new Map<string, PDFImage>();
  for (const [i, page] of pages.entries()) {
    if (page.turn) targets[i].setRotation(degrees(rotationOf(page)));
    for (const item of page.items.toSorted((a, b) => layerOf(a) - layerOf(b))) {
      await draw(item, page, targets[i]);
    }
  }
  if (lock) out.encrypt({ userPassword: lock, ownerPassword: lock });
  return out.save();

  async function draw(item: Item, page: PageRef, target: PDFPage) {
    const at = (lx: number, ly: number) => {
      const p = itemToPage(item, lx, ly);
      return { x: page.originX + p.x, y: page.originY + page.height - p.y };
    };
    const rotate = degrees(-item.angle);
    switch (item.kind) {
      case 'text': {
        const name = STANDARD[item.font][item.bold ? 1 : 0];
        let font = fonts.get(name);
        if (!font) fonts.set(name, (font = await out.embedFont(name)));
        item.text.split('\n').forEach((line, n) => {
          if (!line) return;
          const y = (FONTS[item.font].baseline + n * LINE_HEIGHT) * item.size;
          target.drawText(line, { ...at(0, y), rotate, font, size: item.size, color: hex(item.color) });
        });
        return;
      }
      case 'image': {
        let image = images.get(item.assetId);
        if (!image) images.set(item.assetId, (image = await out.embedPng(assets.get(item.assetId)!.bytes)));
        target.drawImage(image, { ...at(0, item.h), width: item.w, height: item.h, rotate });
        return;
      }
      case 'cover':
      case 'highlight':
        target.drawSvgPath(boxPath(item.w, item.h), {
          ...at(0, 0), rotate, color: hex(item.color),
          blendMode: item.kind === 'highlight' ? BlendMode.Multiply : undefined,
        });
        return;
      case 'box':
      case 'pen':
        target.drawSvgPath(item.kind === 'box' ? boxPath(item.w, item.h) : penPath(item.points), {
          ...at(0, 0), rotate, borderColor: hex(item.color), borderWidth: item.stroke,
          borderLineCap: LineCapStyle.Round,
        });
    }
  }
}
