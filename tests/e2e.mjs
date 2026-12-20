// Drives the built app in Chrome through its real server. Cases are independent and run together.
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
import { PDFDocument } from '@cantoo/pdf-lib';
import * as fixtures from './fixtures.mjs';
import axe from 'axe-core';

const PORT = 47199;
const URL_ = `http://127.0.0.1:${PORT}/`;
const OUT = new URL('./output/', import.meta.url);
mkdirSync(OUT, { recursive: true });
const shot = (page, name) => page.screenshot({ path: new URL(`${name}.png`, OUT).pathname.replace(/^\/(\w:)/, '$1') });

const server = spawn(process.execPath, ['server/serve.mjs', '--no-open', `--port=${PORT}`], { stdio: ['ignore', 'pipe', 'inherit'] });
await new Promise((ok, no) => { server.stdout.once('data', ok); server.once('exit', () => no(new Error('server stopped'))); });
const browser = await chromium.launch({
  channel: 'chrome',
  args: [`--proxy-server=http://127.0.0.1:${PORT}`], // the same block the launcher uses
});

const pdf = (name, buffer) => ({ name, mimeType: 'application/pdf', buffer });
async function start(files, { picker = false, ownWindow = false } = {}) {
  const context = await browser.newContext({ viewport: { width: 1360, height: 900 }, acceptDownloads: true });
  const page = await context.newPage();
  page.setDefaultTimeout(10_000);
  page.problems = [];
  page.on('pageerror', (e) => page.problems.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error' && !/blocked\.invalid|Content Security Policy/.test(m.text())) page.problems.push(m.text()); });
  // Chrome announces a request before the page policy refuses it, so count those that were not refused.
  const refused = (r) => /csp|BLOCKED_BY_CSP/i.test(r.failure()?.errorText ?? '');
  const outside = [];
  page.refused = () => outside.filter(refused).map((r) => r.url());
  page.escaped = () => outside.filter((r) => !refused(r)).map((r) => `${r.url()} (${r.failure()?.errorText})`);
  page.on('request', (r) => { if (!r.url().startsWith(URL_) && !/^(blob:|data:)/.test(r.url())) outside.push(r); });
  if (!picker) await page.addInitScript(() => { delete window.showSaveFilePicker; });
  // Stands in for the app's own window; tests/window.mjs uses the real one.
  if (ownWindow) await page.addInitScript(() => {
    window.told = [];
    window.appWindow = { tell: (m) => told.push(m), onClosing: (f) => { window.clickX = f; return () => {}; } };
  });
  await page.goto(URL_);
  if (files) {
    await page.getByTestId('pdf-input').setInputFiles(files);
    await page.locator('.tile').first().waitFor();
    await page.waitForFunction(() => !document.querySelector('.notice'));
  }
  return page;
}
const drawn = (page, n) => page.waitForFunction((n) => document.querySelectorAll('canvas[data-ready]').length >= n, n);
async function save(page) {
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Save', exact: true }).click()]);
  const chunks = [];
  for await (const c of await download.createReadStream()) chunks.push(c);
  return { name: download.suggestedFilename(), bytes: Buffer.concat(chunks) };
}
const order = (page) => page.locator('.tile').evaluateAll((t) => t.map((x) => x.title));
const markup = (page) => page.getByRole('button', { name: 'Sign and edit' }).click();
const tool = (page, name) => page.getByRole('group', { name: 'Tools' }).getByRole('button', { name }).click();
async function drag(page, from, to, steps = 8) {
  await page.mouse.move(...from);
  await page.mouse.down();
  await page.mouse.move(...to, { steps });
  await page.mouse.up();
}
/** A signature "photo": ink on greyish paper with a shadow across it. */
const signaturePhoto = async (page) => Buffer.from(await page.evaluate(() => {
  const c = Object.assign(document.createElement('canvas'), { width: 900, height: 500 });
  const x = c.getContext('2d');
  const g = x.createLinearGradient(0, 0, 900, 500);
  g.addColorStop(0, '#f1ede2'); g.addColorStop(1, '#a9a498');
  x.fillStyle = g; x.fillRect(0, 0, 900, 500);
  x.strokeStyle = '#1c2f9c'; x.lineWidth = 9; x.lineCap = 'round';
  x.beginPath(); x.moveTo(220, 300); x.bezierCurveTo(300, 60, 400, 80, 360, 300); x.bezierCurveTo(340, 420, 470, 180, 520, 260);
  x.bezierCurveTo(560, 340, 600, 180, 690, 250); x.stroke();
  return c.toDataURL('image/jpeg', 0.92).split(',')[1];
}), 'base64');
const addSignature = async (page) => page.getByTestId('image-input').setInputFiles({ name: 'ttd.jpg', mimeType: 'image/jpeg', buffer: await signaturePhoto(page) });

/** Largest average colour difference between two screenshots over any 12px square. */
const difference = (page, a, b) => page.evaluate(async ([a, b]) => {
  const load = async (s) => {
    const img = new Image(); img.src = 'data:image/png;base64,' + s; await img.decode();
    const c = Object.assign(document.createElement('canvas'), { width: img.width, height: img.height });
    c.getContext('2d').drawImage(img, 0, 0);
    return c.getContext('2d').getImageData(0, 0, c.width, c.height);
  };
  const [p, q] = [await load(a), await load(b)];
  if (p.width !== q.width || Math.abs(p.height - q.height) > 1) return Infinity;
  let worst = 0;
  for (let y = 0; y + 12 <= Math.min(p.height, q.height); y += 6) for (let x = 0; x + 12 <= p.width; x += 6) {
    let pa = 0, qa = 0;
    for (let j = 0; j < 12; j++) for (let i = 0; i < 12; i++) for (let k = 0; k < 3; k++) {
      const n = ((y + j) * p.width + x + i) * 4 + k; pa += p.data[n]; qa += q.data[n];
    }
    worst = Math.max(worst, Math.abs(pa - qa) / 432);
  }
  return worst;
}, [a.toString('base64'), b.toString('base64')]);

async function compareWithScreen(label, make, turnLast) {
  const page = await start([pdf('a.pdf', await make())]);
  if (turnLast) {
    await page.locator('.tile').last().click();
    await page.getByRole('button', { name: 'Rotate right' }).click();
  }
  await markup(page);
  const count = await page.locator('.stack-page').count();
  for (let i = 0; i < count; i++) {
    const sheet = page.locator('.stack-page .sheet').nth(i);
    await sheet.evaluate((e) => e.scrollIntoView({ block: 'start' }));
    const b = await sheet.boundingBox();
    const at = (x, y) => [b.x + x, b.y + y];
    await tool(page, 'Highlight');
    await drag(page, at(80, 100), at(330, 150));
    await tool(page, 'Cover');
    await drag(page, at(90, 190), at(260, 240));
    await tool(page, 'Box');
    await drag(page, at(400, 80), at(560, 170));
    await tool(page, 'Pen');
    await drag(page, at(420, 220), at(600, 300));
    await tool(page, 'Text');
    await page.mouse.click(...at(110, 330));
    await page.keyboard.type('Disetujui, 20/12/2026\nÉlan “ok” € 5');
    await page.getByRole('button', { name: 'Serif' }).click();
    await page.getByRole('button', { name: 'Increase size' }).click();
    await page.keyboard.press('Escape');
    if (i === 0) await addSignature(page);
    else { await tool(page, 'Signature'); await page.getByRole('button', { name: 'Place ttd.jpg' }).click(); }
    await page.locator('.handle').first().waitFor();
    if (i === 0) await shot(page, `3-markup-${label}`);
    await page.keyboard.press('Escape');
  }
  const sheets = async (p) => {
    const list = [];
    for (let i = 0; i < count; i++) {
      const s = p.locator('.stack-page .sheet').nth(i);
      await s.evaluate((e) => e.scrollIntoView({ block: 'start' }));
      await s.locator('canvas[data-ready]').waitFor();
      const b = await s.boundingBox();
      list.push(await p.screenshot({ clip: { x: b.x, y: b.y, width: b.width, height: 480 } }));
    }
    return list;
  };
  await page.waitForFunction(() => !document.querySelector('.notice'), null, { timeout: 12_000 });
  const before = await sheets(page);
  const out = await save(page);
  const again = await start([pdf('again.pdf', out.bytes)]);
  await markup(again);
  const after = await sheets(again);
  const found = [];
  for (let i = 0; i < count; i++) {
    writeFileSync(new URL(`compare-${label}-${i}-screen.png`, OUT), before[i]);
    writeFileSync(new URL(`compare-${label}-${i}-saved.png`, OUT), after[i]);
    found.push(Math.round(await difference(page, before[i], after[i])));
  }
  console.log(`   ${label}: worst local colour difference per page (0-255): ${found.join(', ')}`);
  assert.ok(Math.max(...found) < 40, `screen and file differ: ${found}`);
  return page;
}

/** Opens files through the browser's file access, on a private disk inside the test browser. */
async function startWithDisk(files, beforePages = async () => {}, options = {}) {
  const page = await start(null, { picker: true, ...options });
  await page.evaluate(async (files) => {
    window.disk = async (name, data) => {
      const handle = await (await navigator.storage.getDirectory()).getFileHandle(name, { create: true });
      const out = await handle.createWritable();
      await out.write(Uint8Array.from(atob(data), (c) => c.charCodeAt(0)));
      await out.close();
      return handle;
    };
    const handles = [];
    for (const [name, data] of files) handles.push(await disk(name, data));
    window.asked = [];
    window.showOpenFilePicker = async () => handles;
    window.showSaveFilePicker = async ({ suggestedName }) => {
      asked.push(suggestedName);
      return (await navigator.storage.getDirectory()).getFileHandle(suggestedName, { create: true });
    };
  }, Object.entries(files).map(([name, data]) => [name, data.toString('base64')]));
  await page.getByRole('button', { name: 'Choose PDFs' }).click();
  await beforePages(page);
  await page.locator('.tile').first().waitFor();
  await page.waitForFunction(() => !document.querySelector('.notice'));
  return page;
}
const bytesOnDisk = async (page, name) => Buffer.from(await page.evaluate(async (name) => {
  const file = await (await (await navigator.storage.getDirectory()).getFileHandle(name)).getFile();
  return [...new Uint8Array(await file.arrayBuffer())];
}, name));
const onDisk = async (page, name) => PDFDocument.load(await bytesOnDisk(page, name));
async function rotateFirst(page) {
  await page.locator('.tile').first().click();
  await page.getByRole('button', { name: 'Rotate right' }).click();
}

/** Runs the axe checker for WCAG 2.0 to 2.2, levels A and AA, plus minimum text size. */
async function audit(page, where) {
  if (!(await page.evaluate(() => 'axe' in window))) await page.evaluate(axe.source);
  const found = await page.evaluate(async () => {
    const result = await axe.run(document, { runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] });
    const small = [...document.querySelectorAll('.app *')].filter((e) => !e.closest('svg') && [...e.childNodes].some((n) => n.nodeType === 3 && n.data.trim()) && parseFloat(getComputedStyle(e).fontSize) < 16);
    return [
      ...result.violations.map((v) => `${v.id}: ${v.nodes.slice(0, 3).map((n) => n.target + ' ' + (n.any[0]?.message ?? '')).join(' | ')}`),
      ...small.map((e) => `small text: ${e.className || e.tagName} ${getComputedStyle(e).fontSize}`),
    ];
  });
  assert.deepEqual(found, [], `accessibility on "${where}"`);
}
/** The width WCAG uses for reflow: a 1280 pixel window zoomed to 400%. */
async function narrow(page, where) {
  await page.setViewportSize({ width: 320, height: 720 });
  await page.waitForTimeout(150);
  const cut = await page.evaluate(() => [...document.querySelectorAll('button, input:not([hidden]), p, h1')].filter((e) => {
    if (e.closest('svg, .page-list') || !e.offsetParent) return false;
    const r = e.getBoundingClientRect();
    return r.width && (r.left < -1 || r.right > innerWidth + 1);
  }).map((e) => e.getAttribute('aria-label') || e.textContent));
  await shot(page, `8-320px-${where}`);
  assert.deepEqual(cut, [], `cut off at 320 pixels on "${where}"`);
}

const cases = {
  async 'merge and reorder'() {
    const page = await start();
    await shot(page, '1-welcome');
    await page.getByTestId('pdf-input').setInputFiles([pdf('contract.pdf', await fixtures.contract()), pdf('invoice.pdf', await fixtures.invoice())]);
    await drawn(page, 5);
    await page.locator('.tile').nth(4).dragTo(page.locator('.tile').nth(0), { targetPosition: { x: 15, y: 60 } });
    assert.deepEqual((await order(page))[0], 'invoice.pdf, page 2');
    await page.keyboard.press('Control+z');
    assert.deepEqual((await order(page))[0], 'contract.pdf, page 1');
    await page.getByRole('button', { name: 'Move invoice.pdf earlier' }).click();
    assert.deepEqual((await order(page)).slice(0, 3), ['invoice.pdf, page 1', 'invoice.pdf, page 2', 'contract.pdf, page 1']);
    await page.locator('.tile').nth(0).click();
    await page.getByRole('button', { name: 'Rotate right' }).click();
    await page.locator('.tile').nth(1).click();
    await page.keyboard.press('Delete');
    await page.locator('.tile').nth(1).focus();
    await page.keyboard.press('Alt+ArrowRight');
    assert.equal(await page.evaluate(() => document.activeElement.title), 'contract.pdf, page 1');
    assert.deepEqual(await order(page), ['invoice.pdf, page 1', 'contract.pdf, page 2', 'contract.pdf, page 1', 'contract.pdf, page 3']);
    await drawn(page, 4);
    await shot(page, '2-arrange');
    const out = await save(page);
    assert.equal(out.name, 'invoice-merged.pdf');
    const doc = await PDFDocument.load(out.bytes);
    assert.equal(doc.getPageCount(), 4);
    assert.equal(doc.getPage(0).getRotation().angle, 90);
    return page;
  },

  'saved file looks like the screen (plain, then turned)': () => compareWithScreen('plain', fixtures.invoice, true),
  'saved file looks like the screen (stored rotated)': () => compareWithScreen('rotated', () => fixtures.rotated(90), true),
  'saved file looks like the screen (cropped)': () => compareWithScreen('cropped', fixtures.cropped, false),

  async 'edit, move, resize, copy and undo'() {
    const page = await start([pdf('contract.pdf', await fixtures.contract())]);
    await markup(page);
    const b = await page.locator('.stack-page .sheet').first().boundingBox();
    const at = (x, y) => [b.x + x, b.y + y];
    await tool(page, 'Text');
    await page.mouse.click(...at(200, 300));
    await page.keyboard.type('Hello 😀');
    await page.getByText('left out').waitFor();
    await page.keyboard.press('Escape');
    const label = page.getByRole('button', { name: 'Text: Hello' });
    const first = await label.boundingBox();
    await drag(page, [first.x + 10, first.y + 8], [first.x + 110, first.y + 58]);
    const moved = await label.boundingBox();
    assert.ok(Math.abs(moved.x - first.x - 100) < 2 && Math.abs(moved.y - first.y - 50) < 2);
    const h = await page.locator('[data-corner=se]').first().boundingBox();
    await drag(page, [h.x + h.width / 2, h.y + h.height / 2], [h.x + 80, h.y + 40]);
    assert.ok((await label.boundingBox()).width > moved.width * 1.5);
    await label.dblclick();
    await page.keyboard.type('there');
    await page.mouse.click(...at(30, 30));
    await page.getByRole('button', { name: 'Text: Hello there' }).click();
    await page.getByRole('button', { name: 'Copy to every page' }).click();
    assert.equal(await page.locator('[data-item]').count(), 3);
    await page.keyboard.press('Control+z');
    assert.equal(await page.locator('[data-item]').count(), 1);
    await page.keyboard.press('Delete');
    assert.equal(await page.locator('[data-item]').count(), 0);
    // Saving in the middle of typing must include the text.
    await tool(page, 'Text');
    await page.mouse.click(...at(200, 300));
    await page.keyboard.type('Unfinished');
    const [download] = await Promise.all([page.waitForEvent('download'), page.keyboard.press('Control+s')]);
    assert.equal(download.suggestedFilename(), 'contract-edited.pdf');
    assert.equal(await page.getByRole('button', { name: 'Text: Unfinished' }).count(), 1);
    return page;
  },

  async 'signature: add, drag, change page, background'() {
    const page = await start([pdf('contract.pdf', await fixtures.contract())]);
    await markup(page);
    const [chooser] = await Promise.all([page.waitForEvent('filechooser'), tool(page, 'Signature')]);
    await chooser.setFiles({ name: 'ttd.jpg', mimeType: 'image/jpeg', buffer: await signaturePhoto(page) });
    const item = page.locator('[data-item]');
    await item.waitFor();
    assert.equal(await page.locator('.handle').count(), 4, 'selected as soon as it appears');
    const middle = async () => { const r = await item.boundingBox(); return [r.x + r.width / 2, r.y + r.height / 2]; };
    const near = (p, q, what) => assert.ok(Math.hypot(p[0] - q[0], p[1] - q[1]) < 3, `${what}: ${p} vs ${q}`);
    const go = async (dx, dy) => { const m = await middle(); await drag(page, m, [m[0] + dx, m[1] + dy]); near(await middle(), [m[0] + dx, m[1] + dy], 'drag'); };
    await go(120, 90);
    await go(-200, -60);
    // A stray text selection must not turn the next move into a browser drag.
    await page.evaluate(() => getSelection().selectAllChildren(document.body));
    await go(60, 40);
    // Pushed far outside, it stays reachable.
    const m = await middle();
    await drag(page, m, [5, m[1]]);
    const edge = await middle();
    const sheet = await page.locator('.stack-page .sheet').first().boundingBox();
    assert.ok(edge[0] >= sheet.x - 1, 'middle stays on the page');
    await page.keyboard.press('Control+z');
    // Dropped on the next page, it belongs to that page.
    const zoomOut = page.getByRole('button', { name: 'Zoom out' });
    await zoomOut.click();
    await zoomOut.click();
    await page.locator('.stack').evaluate((e) => e.scrollTo(0, 200));
    await page.waitForTimeout(150);
    const second = await page.locator('.stack-page .sheet').nth(1).boundingBox();
    const target = [second.x + 200, second.y + 130];
    assert.ok(target[1] < 720 && (await middle())[1] > 80, 'both ends of the drag are on screen');
    await drag(page, await middle(), target);
    assert.equal(await page.locator('.stack-page').nth(1).locator('[data-item]').count(), 1);
    near(await middle(), target, 'lands under the cursor on page 2');
    // Changing the background keeps the ink where it is.
    const width = async () => (await item.boundingBox()).width;
    const trimmed = await width();
    const pixels = await page.locator('.stack-page .marks image').evaluate(async (node) => {
      const img = new Image(); img.src = node.getAttribute('href'); await img.decode();
      const c = Object.assign(document.createElement('canvas'), { width: img.naturalWidth, height: img.naturalHeight });
      const x = c.getContext('2d'); x.drawImage(img, 0, 0);
      const d = x.getImageData(0, 0, c.width, c.height).data;
      let clear = 0, solid = 0;
      for (let i = 3; i < d.length; i += 4) { if (d[i] < 10) clear++; if (d[i] > 200) solid++; }
      return { w: c.width, h: c.height, clear: clear / (d.length / 4), solid: solid / (d.length / 4) };
    });
    assert.ok(pixels.w < 560 && pixels.h < 330 && pixels.clear > 0.85 && pixels.solid > 0.02, JSON.stringify(pixels));
    await shot(page, '6-signature');
    const toggle = page.getByRole('switch', { name: 'Remove paper background' });
    await toggle.click();
    assert.ok((await width()) > trimmed * 1.5);
    await toggle.click();
    assert.ok(Math.abs((await width()) - trimmed) < 1);
    near(await middle(), target, 'after switching the background twice');
    // Placing it again takes one click.
    await tool(page, 'Signature');
    await page.getByRole('button', { name: 'Place ttd.jpg' }).click();
    assert.equal(await item.count(), 2);
    return page;
  },

  async 'arrow keys: tap, hold, undo'() {
    const page = await start([pdf('contract.pdf', await fixtures.contract())]);
    await markup(page);
    await addSignature(page);
    const item = page.locator('[data-item]');
    await item.waitFor();
    const x = async () => (await item.boundingBox()).x;
    const first = await x();
    await page.keyboard.press('ArrowRight');
    const tap = (await x()) - first;
    assert.ok(tap > 0.8 && tap < 4, `a tap is a small step: ${tap}`);
    // One key press with no repeat events at all: the movement must not depend on them.
    const start_ = await x();
    // Timed inside the page, so a busy computer running the tests makes no difference.
    await page.evaluate(() => addEventListener('keydown', () => {
      const began = performance.now(), from = document.querySelector('[data-item]').getBoundingClientRect().x;
      window.path = [];
      const look = () => {
        path.push([performance.now() - began, from - document.querySelector('[data-item]').getBoundingClientRect().x]);
        if (path.at(-1)[0] < 1100) requestAnimationFrame(look);
      };
      requestAnimationFrame(look);
    }, { once: true }));
    await page.keyboard.down('ArrowLeft');
    await page.waitForFunction(() => window.path?.at(-1)?.[0] >= 1100);
    await page.keyboard.up('ArrowLeft');
    const [half, full] = await page.evaluate(() => [500, 1000].map((t) => path.find((p) => p[0] >= t)[1]));
    const end = await x();
    console.log(`   held left: ${Math.round(half)} px after 0.5 s, ${Math.round(full)} px after 1 s`);
    assert.ok(half > 8 && full > 80 && full - half > half, 'glides and speeds up');
    await page.waitForTimeout(150);
    assert.ok(Math.abs((await x()) - end) < 1, 'stops on release');
    await page.keyboard.press('Control+z');
    assert.ok(Math.abs((await x()) - start_) < 1, 'one undo reverses the whole hold');
    // Two keys together move diagonally, and the edge stops it.
    const y = (await item.boundingBox()).y;
    await page.keyboard.down('ArrowDown');
    await page.keyboard.down('ArrowRight');
    await page.waitForTimeout(600);
    await page.keyboard.up('ArrowDown');
    await page.keyboard.up('ArrowRight');
    assert.ok((await x()) > start_ + 8 && (await item.boundingBox()).y > y + 8);
    await page.keyboard.press('Delete');
    assert.equal(await item.count(), 0);
    return page;
  },

  async 'locked and damaged files'() {
    const page = await start();
    await page.getByTestId('pdf-input').setInputFiles([pdf('locked.pdf', await fixtures.locked()), pdf('broken.pdf', Buffer.from('not a pdf'))]);
    const field = page.getByLabel('Password for locked.pdf');
    await field.fill('salah');
    await page.keyboard.press('Enter');
    await page.getByText('didn’t open the file').waitFor();
    await shot(page, '4-password');
    await field.fill('rahasia');
    await page.keyboard.press('Enter');
    await page.getByText('broken.pdf can’t be opened').waitFor();
    await drawn(page, 1);
    const out = await save(page);
    assert.equal((await PDFDocument.load(out.bytes)).getPageCount(), 1);
    await page.getByText('This file has no password').waitFor();
    page.problems = page.problems.filter((p) => !/Could not open broken\.pdf/.test(p)); // expected for the damaged file
    return page;
  },

  async 'save: overwrites the opened file, copy leaves it alone'() {
    const page = await startWithDisk({ 'contract.pdf': await fixtures.contract() });
    const state = (text) => page.locator('.save-state').getByText(text, { exact: true }).waitFor();
    await state('No changes');
    await page.keyboard.press('Control+s');
    await page.getByText('contract.pdf is already up to date').waitFor();
    await rotateFirst(page);
    await state('Unsaved changes');
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await state('Saved');
    assert.equal((await onDisk(page, 'contract.pdf')).getPage(0).getRotation().angle, 90);
    // Saving again starts from the original, so nothing is applied twice.
    await rotateFirst(page);
    await page.keyboard.press('Control+s');
    await state('Saved');
    assert.equal((await onDisk(page, 'contract.pdf')).getPage(0).getRotation().angle, 180);
    assert.deepEqual(await page.evaluate(() => asked), [], 'never asked for a name');
    await rotateFirst(page);
    await page.getByRole('button', { name: 'Save a copy' }).click();
    await page.getByText('Saved contract-copy.pdf').waitFor();
    assert.equal((await onDisk(page, 'contract-copy.pdf')).getPage(0).getRotation().angle, 270);
    assert.equal((await onDisk(page, 'contract.pdf')).getPage(0).getRotation().angle, 180);
    await state('Unsaved changes');
    return page;
  },

  async 'save: refuses when it would lose something'() {
    const page = await startWithDisk({ 'contract.pdf': await fixtures.contract() });
    await rotateFirst(page);
    await page.evaluate(() => { window.real = FileSystemFileHandle.prototype.queryPermission;
      FileSystemFileHandle.prototype.queryPermission = async () => 'prompt'; FileSystemFileHandle.prototype.requestPermission = async () => 'denied'; });
    await page.keyboard.press('Control+s');
    await page.getByText('saving to it wasn’t allowed').waitFor();
    assert.equal((await onDisk(page, 'contract.pdf')).getPage(0).getRotation().angle, 0);
    await page.evaluate(() => { FileSystemFileHandle.prototype.queryPermission = async () => 'granted'; });
    await page.evaluate(([name, data]) => disk(name, data), ['contract.pdf', (await fixtures.invoice()).toString('base64')]);
    await page.keyboard.press('Control+s');
    await page.getByText('changed by another program').waitFor();
    assert.equal((await onDisk(page, 'contract.pdf')).getPageCount(), 2, 'the other program’s version is intact');
    await page.evaluate(async () => (await navigator.storage.getDirectory()).removeEntry('contract.pdf'));
    await page.keyboard.press('Control+s');
    await page.getByText('moved or deleted').waitFor();
    return page;
  },

  async 'save: merged files get a new name once'() {
    const contract = await fixtures.contract(), invoice = await fixtures.invoice();
    const page = await startWithDisk({ 'contract.pdf': contract, 'invoice.pdf': invoice });
    await page.keyboard.press('Control+s');
    await page.getByText('Saved contract-merged.pdf').waitFor();
    await rotateFirst(page);
    await page.keyboard.press('Control+s');
    await page.locator('.save-state').getByText('Saved', { exact: true }).waitFor();
    assert.deepEqual(await page.evaluate(() => asked), ['contract-merged.pdf'], 'asked once');
    const merged = await onDisk(page, 'contract-merged.pdf');
    assert.deepEqual([merged.getPageCount(), merged.getPage(0).getRotation().angle], [5, 90]);
    assert.ok(contract.equals(await bytesOnDisk(page, 'contract.pdf')) && invoice.equals(await bytesOnDisk(page, 'invoice.pdf')), 'originals untouched');
    return page;
  },

  async 'save: locked and digitally signed originals'() {
    const page = await startWithDisk({ 'locked.pdf': await fixtures.locked() }, async (p) => {
      await p.getByLabel('Password for locked.pdf').fill('rahasia');
      await p.keyboard.press('Enter');
    });
    await rotateFirst(page);
    await page.keyboard.press('Control+s');
    await page.getByText('Saved locked.pdf').waitFor();
    const bytes = await bytesOnDisk(page, 'locked.pdf');
    await assert.rejects(PDFDocument.load(bytes), /encrypted/);
    assert.equal((await PDFDocument.load(bytes, { password: 'rahasia' })).getPage(0).getRotation().angle, 90);
    const signed = Buffer.concat([await fixtures.contract(), Buffer.from('\n% /ByteRange [0 1 2 3]\n')]);
    const other = await startWithDisk({ 'signed.pdf': signed });
    await rotateFirst(other);
    await other.keyboard.press('Control+s');
    await other.getByText('would break its digital signature').waitFor();
    assert.ok(signed.equals(await bytesOnDisk(other, 'signed.pdf')));
    page.problems.push(...other.problems);
    return page;
  },

  async 'questions look like the app'() {
    const page = await startWithDisk({ 'contract.pdf': await fixtures.contract() }, undefined, { ownWindow: true });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    const close = () => page.evaluate(() => clickX());
    const told = () => page.evaluate(() => told.splice(0).join(' '));
    const dialog = (name) => page.getByRole('dialog', { name });
    const choose = (name) => page.getByRole('dialog').getByRole('button', { name, exact: true }).click();
    const focused = () => page.evaluate(() => document.activeElement.textContent);
    assert.equal(await told(), 'listening');
    await close();
    await page.waitForFunction(() => told.includes('close'));
    assert.equal(await told(), 'asking close', 'nothing to ask without changes');

    await rotateFirst(page);
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await dialog('Save over contract.pdf?').waitFor();
    assert.equal(await focused(), 'Save');
    await audit(page, 'save over');
    await page.keyboard.press('Escape');
    await dialog('Save over contract.pdf?').waitFor({ state: 'detached' });
    assert.equal(await page.evaluate(() => document.activeElement.className), 'button', 'focus goes back to the Save button');
    assert.equal((await onDisk(page, 'contract.pdf')).getPage(0).getRotation().angle, 0);
    await page.keyboard.press('Control+s');
    await choose('Save a copy');
    await page.getByText('Saved contract-copy.pdf').waitFor();
    assert.equal((await onDisk(page, 'contract.pdf')).getPage(0).getRotation().angle, 0);

    // The copy holds everything, so closing is fine until something changes again.
    await rotateFirst(page);
    await page.keyboard.press('Control+s');
    await dialog('Save over contract.pdf?').waitFor();
    await close(); // replaces the question that is open
    await dialog('Save before closing?').waitFor();
    assert.equal(await page.getByRole('dialog').count(), 1);
    await audit(page, 'closing');
    await close(); // clicking the X twice asks once
    await page.waitForTimeout(200);
    assert.equal(await page.getByRole('dialog').count(), 1);
    await choose('Cancel');
    await page.waitForTimeout(100);
    assert.equal(await told(), 'asking asking', 'still open');

    // Text being typed counts as a change and is part of the save.
    await markup(page);
    await tool(page, 'Text');
    await page.locator('.stack-page .sheet').first().click({ position: { x: 200, y: 200 } });
    await page.keyboard.type('Setuju');
    await close();
    await dialog('Save before closing?').waitFor();
    await page.setViewportSize({ width: 320, height: 720 });
    await shot(page, '8-320px-closing');
    await page.setViewportSize({ width: 1360, height: 900 });
    await choose('Save');
    await page.waitForFunction(() => told.includes('close'));
    const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs');
    const doc = await getDocument({ data: new Uint8Array(await bytesOnDisk(page, 'contract.pdf')), verbosity: 0 }).promise;
    assert.ok((await (await doc.getPage(1)).getTextContent()).items.some((i) => i.str === 'Setuju'));

    // Closing while a password is asked, and a save that fails, must not lose the open pages.
    await told();
    await page.evaluate(() => { FileSystemFileHandle.prototype.getFile = async () => { throw new DOMException('gone', 'NotFoundError'); }; });
    await page.getByRole('button', { name: 'Arrange' }).click();
    await rotateFirst(page);
    await page.getByTestId('pdf-input').setInputFiles([pdf('locked.pdf', await fixtures.locked())]);
    await dialog('This PDF is locked').waitFor();
    await close();
    await dialog('Save before closing?').waitFor();
    await choose('Save');
    await page.getByText('moved or deleted').waitFor();
    assert.equal(await told(), 'asking', 'a failed save keeps the window open');
    await page.keyboard.press('Control+=');
    assert.equal(await told(), 'zoom-in');
    return page;
  },

  async 'keeps your page between views'() {
    const page = await start([pdf('long.pdf', await fixtures.long())]);
    const field = page.getByRole('textbox', { name: /Page number/ });
    const showing = async (n, what) => {
      await page.waitForFunction((n) => document.querySelector('.page-field input')?.value === String(n), n);
      const [top, box] = await page.evaluate((n) => [document.querySelectorAll('.stack-page')[n - 1].getBoundingClientRect(), document.querySelector('.stack').getBoundingClientRect()].map((r) => [r.top, r.bottom]), n);
      assert.ok(top[0] < box[0] + 350 && top[1] > box[0] + 50, `${what}: page ${n} is in view`);
      assert.equal(await page.locator('.page-list [aria-current]').getAttribute('aria-label'), `Page ${n}`);
    };
    await page.locator('.tile').nth(20).click();
    await markup(page);
    await showing(21, 'arrange to sign');
    await page.locator('.stack-page').nth(20).locator('canvas[data-ready]').waitFor();
    await page.locator('.page-list [aria-current] canvas[data-ready]').waitFor();
    await shot(page, '7-page-21');
    await page.getByRole('button', { name: 'Zoom in' }).click();
    await page.waitForTimeout(150);
    await showing(21, 'after zooming');
    await page.getByRole('button', { name: /fit to window/ }).click();
    await page.locator('.page-list').getByRole('button', { name: 'Page 19', exact: true }).click();
    await showing(19, 'page list');
    await page.keyboard.press('ArrowDown');
    await showing(20, 'arrow key in the list');
    await field.fill('7');
    await page.keyboard.press('Enter');
    await showing(7, 'typed number');
    await page.locator('.stack').hover();
    await page.mouse.wheel(0, 2400);
    await page.waitForFunction(() => document.querySelector('.page-field input').value === '9');
    await page.getByRole('button', { name: 'Arrange' }).click();
    assert.ok(await page.locator('.tile').nth(8).evaluate((t) => { const r = t.getBoundingClientRect(), g = t.parentElement.getBoundingClientRect(); return r.top >= g.top - 1 && r.bottom <= g.bottom; }), 'same page when going back');
    // A signature goes on the page being viewed.
    await page.locator('.tile').nth(20).dblclick();
    await addSignature(page);
    await page.locator('.stack-page').nth(20).locator('[data-item]').waitFor();
    return page;
  },

  async 'everything works without dragging'() {
    const page = await start([pdf('long.pdf', await fixtures.long())]);
    await page.locator('.tile').nth(0).focus();
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('Space');
    await page.getByLabel('Move to position').fill('5');
    await page.keyboard.press('Enter');
    assert.equal((await order(page))[4], 'long.pdf, page 2');
    await markup(page);
    const item = page.locator('[data-item]');
    const size = async () => { const r = await item.boundingBox(); return [r.x, r.y, r.width, r.height]; };
    await page.getByRole('button', { name: 'Box' }).first().focus();
    await page.keyboard.press('Enter');
    await item.waitFor();
    const one = await size();
    await page.keyboard.press('Alt+ArrowRight');
    const two = await size();
    assert.ok(two[2] > one[2] + 3 && Math.abs(two[3] - one[3]) < 1, 'Alt + arrow resizes');
    await page.getByRole('button', { name: 'Adjust' }).click();
    await page.getByRole('button', { name: 'Move down' }).click();
    await page.getByRole('button', { name: 'Taller' }).click();
    const three = await size();
    assert.ok(three[1] > two[1] + 3 && three[3] > two[3] + 3, 'buttons move and resize');
    await page.keyboard.press('Delete');
    await tool(page, 'Highlight');
    await page.locator('.stack-page').nth(4).locator('.sheet').click({ position: { x: 300, y: 300 } });
    assert.equal(await page.getByRole('button', { name: 'Highlight', pressed: true }).count(), 1, 'one click adds and selects');
    await page.keyboard.press('Delete');
    await page.getByRole('button', { name: 'Text' }).first().focus();
    await page.keyboard.press('Enter');
    await page.keyboard.type('Hai');
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'Text: Hai' }).waitFor();
    return page;
  },

  async 'WCAG 2.2 AA: arranging and dialogs'() {
    const page = await start();
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await audit(page, 'welcome');
    await page.getByTestId('pdf-input').setInputFiles([pdf('contract.pdf', await fixtures.contract()), pdf('invoice.pdf', await fixtures.invoice()), pdf('locked.pdf', await fixtures.locked()), pdf('broken.pdf', Buffer.from('no'))]);
    await page.getByLabel('Password for locked.pdf').fill('salah');
    await page.keyboard.press('Enter');
    await page.getByText('didn’t open the file').waitFor();
    await audit(page, 'password');
    await page.getByRole('button', { name: 'Skip this file' }).click();
    await page.getByText('broken.pdf can’t be opened').waitFor();
    await audit(page, 'arrange with error');
    await page.getByRole('button', { name: 'Dismiss' }).click();
    await page.locator('.tile').nth(1).click();
    await drawn(page, 5);
    await audit(page, 'arrange with selection');
    await shot(page, '2-arrange');
    await narrow(page, 'arrange');
    page.problems = page.problems.filter((p) => !/Could not open broken\.pdf/.test(p));
    return page;
  },

  async 'WCAG 2.2 AA: signing'() {
    const page = await start([pdf('contract.pdf', await fixtures.contract()), pdf('invoice.pdf', await fixtures.invoice())]);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await markup(page);
    await audit(page, 'sign, nothing selected');
    for (const name of ['Text', 'Pen', 'Highlight', 'Box', 'Cover']) {
      await tool(page, name);
      await audit(page, name);
    }
    await addSignature(page);
    await page.locator('[data-item]').waitFor();
    await page.getByRole('button', { name: 'Adjust' }).click();
    await drawn(page, 3);
    await audit(page, 'signature selected');
    await shot(page, '6-signature');
    await tool(page, 'Signature');
    await audit(page, 'signature tray');
    // What a checker can't tell: controls and states that rely on colour.
    const pairs = await page.evaluate(() => {
      const v = (n) => getComputedStyle(document.documentElement).getPropertyValue('--' + n).trim().replace(/^#(.)(.)(.)$/, '#$1$1$2$2$3$3');
      const lum = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)).reduce((s, c, i) => s + c * [0.2126, 0.7152, 0.0722][i], 0);
      const ratio = (a, b) => { const [x, y] = [lum(v(a)), lum(v(b))].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
      return Object.fromEntries([['edge', 'paper'], ['edge', 'mist'], ['pen', 'mist'], ['pen', 'paper'], ['ink', 'paper'], ['alert', 'paper']].map(([a, b]) => [`${a} on ${b}`, ratio(a, b)]));
    });
    for (const [name, value] of Object.entries(pairs)) assert.ok(value >= 3, `${name}: ${value.toFixed(2)}`);
    await narrow(page, 'sign');
    return page;
  },

  async 'nothing can leave the computer'() {
    const page = await start([pdf('contract.pdf', await fixtures.contract())]);
    await page.getByText('Blocked from the internet').waitFor();
    const tries = await page.evaluate(async () => {
      const failed = (p) => p.then(() => false, () => true);
      const img = new Promise((ok, no) => { const i = new Image(); i.onload = ok; i.onerror = no; i.src = 'https://example.com/a.png'; });
      const script = new Promise((ok, no) => { const s = document.createElement('script'); s.onload = ok; s.onerror = no; s.src = 'https://example.com/a.js'; document.head.append(s); });
      return {
        fetch: await failed(fetch('https://example.com/', { method: 'POST', body: 'x', mode: 'no-cors' })),
        beacon: !navigator.sendBeacon('https://example.com/', 'x') || 'queued',
        image: await failed(img), script: await failed(script),
      };
    });
    assert.equal(tries.fetch, true);
    assert.equal(tries.image, true);
    assert.equal(tries.script, true);
    await page.waitForTimeout(300);
    console.log('   refused by the page policy:', page.refused().join(', '));
    assert.deepEqual(page.escaped(), []);
    const ask = (options) => new Promise((ok) => request({ host: '127.0.0.1', port: PORT, ...options }, (r) => { r.resume(); ok(r.statusCode); }).end());
    assert.equal(await ask({ method: 'POST', path: '/' }), 405);
    assert.equal(await ask({ path: '/', headers: { host: 'evil.example' } }), 403);
    assert.equal(await ask({ path: '/../package.json' }), 404);
    assert.equal(await ask({ path: '/..%5cpackage.json' }), 404);
    // Even without the page policy, the browser itself cannot reach other sites.
    const bare = await browser.newPage();
    await assert.rejects(bare.goto('https://example.com/'), /ERR_TUNNEL_CONNECTION_FAILED/);
    await assert.rejects(bare.goto('http://example.com/'), /ERR_HTTP_RESPONSE_CODE_FAILURE/); // our empty 403
    return page;
  },

  async 'narrow window'() {
    const page = await start([pdf('contract.pdf', await fixtures.contract())]);
    await page.setViewportSize({ width: 420, height: 800 });
    await markup(page);
    await drawn(page, 1);
    await shot(page, '5-narrow');
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    return page;
  },
};

let failed = 0;
try {
  await Promise.all(Object.entries(cases).map(async ([name, run]) => {
    const t = Date.now();
    try {
      const page = await run();
      assert.deepEqual(page.problems, [], 'errors in the browser console');
      assert.deepEqual(page.escaped(), [], 'requests to other addresses');
      console.log(`ok   ${name} (${Date.now() - t} ms)`);
    } catch (e) {
      failed++;
      console.log(`FAIL ${name}\n${e.stack.split('\n').slice(0, 14).join('\n')}`);
    }
  }));
} finally {
  await browser.close();
  server.kill();
}
process.exit(failed ? 1 : 0);
