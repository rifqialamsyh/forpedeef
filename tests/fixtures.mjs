// Small PDFs with the awkward features real files have.
import { PDFDocument, StandardFonts, degrees, rgb } from '@cantoo/pdf-lib';

async function make(label, count, { size = [595, 842], rotate = 0, offset = 0, password } = {}) {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (let i = 1; i <= count; i++) {
    const page = doc.addPage([size[0] + offset * 2, size[1] + offset * 2]);
    if (offset) page.setCropBox(offset, offset, size[0], size[1]);
    page.drawText(`${label} ${i}`, { x: offset + 60, y: offset + size[1] - 90, size: 28, font });
    for (let n = 0; n < 14; n++) {
      page.drawRectangle({ x: offset + 60, y: offset + size[1] - 140 - n * 22, width: 300 + ((n * 53) % 150), height: 7, color: rgb(0.72, 0.75, 0.78) });
    }
    if (rotate) page.setRotation(degrees(rotate));
  }
  if (password) doc.encrypt({ userPassword: password, ownerPassword: password + 'x' });
  return Buffer.from(await doc.save());
}

export const contract = () => make('Contract', 3);
export const long = () => make('Long', 25);
export const invoice = () => make('Invoice', 2);
export const rotated = (by) => make(`Turned${by}`, 1, { rotate: by });
export const cropped = () => make('Cropped', 1, { offset: 40 });
export const locked = () => make('Locked', 1, { password: 'rahasia' });
