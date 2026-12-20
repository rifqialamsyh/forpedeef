// Drives the real app window (window/main.mjs) with a real file on disk:
// saving and closing must ask with the app's own dialogs and never lose anything.
import { execFile, spawn } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { once } from 'node:events';
import { promisify } from 'node:util';
import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
import { PDFDocument } from '@cantoo/pdf-lib';
import * as fixtures from './fixtures.mjs';

const PORT = 47197, DEBUG = 47196;
const dir = fileURLToPath(new URL('./output/window/', import.meta.url));
rmSync(dir, { recursive: true, force: true });
mkdirSync(dir, { recursive: true });
const file = `${dir}contract.pdf`;
const reset = async () => writeFileSync(file, await fixtures.contract());
const turned = async () => (await PDFDocument.load(readFileSync(file))).getPage(0).getRotation().angle;
const powershell = async (command) => (await promisify(execFile)('powershell', ['-NoProfile', '-Command', command])).stdout.trim();

const server = spawn(process.execPath, ['server/serve.mjs', '--no-open', `--port=${PORT}`], { stdio: ['ignore', 'pipe', 'inherit'] });
await once(server.stdout, 'data');
const running = new Set();
function launch() {
  const app = spawn('node_modules/electron/dist/electron.exe', [`--remote-debugging-port=${DEBUG}`, 'window/main.mjs', String(PORT), `${dir}profile`], { stdio: 'ignore' });
  running.add(app);
  app.done = once(app, 'exit').then(([code]) => { running.delete(app); return code; });
  return app;
}
/** Waits until the page is up: connecting while the window is being made can hang the test tool. */
async function connect() {
  const ready = () => fetch(`http://127.0.0.1:${DEBUG}/json`).then((r) => r.json()).then((all) => all.some((p) => p.type === 'page' && p.title.includes('forpedeef')), () => false);
  for (let i = 0; !(await ready()); i++) {
    assert.ok(i < 100, 'the window opens');
    await new Promise((r) => setTimeout(r, 150));
  }
  const browser = await chromium.connectOverCDP(`http://127.0.0.1:${DEBUG}`, { timeout: 10_000 });
  const page = browser.contexts()[0].pages()[0];
  page.setDefaultTimeout(8000);
  await page.getByText('Blocked from the internet').waitFor();
  return page;
}
/** Opens the app with the file dropped on it, as from Explorer. */
async function open() {
  const app = launch();
  const page = await connect();
  const cdp = await page.context().newCDPSession(page);
  const data = { items: [], files: [file], dragOperationsMask: 1 };
  for (const type of ['dragEnter', 'dragOver', 'drop']) await cdp.send('Input.dispatchDragEvent', { type, x: 400, y: 300, data });
  await page.locator('.tile').first().waitFor();
  return { app, page };
}
const rotate = async (page) => {
  await page.locator('.tile').first().click();
  await page.getByRole('button', { name: 'Rotate right' }).click();
};
/** Same as clicking the X of the window. */
const clickX = (app) => powershell(`(Get-Process -Id ${app.pid}).CloseMainWindow()`);
const within = (promise, ms, what) => Promise.race([promise, new Promise((_, no) => setTimeout(() => no(new Error(`${what} took too long`)), ms))]);
const button = (page, name) => page.getByRole('dialog').getByRole('button', { name, exact: true });
/** The window may be gone before it confirms the very action that closed it. */
const ignoreClosed = (action) => action.catch((e) => { if (!/closed/i.test(e.message)) throw e; });
const shot = (page, name) => page.screenshot({ path: `${dir}../${name}.png` });

let failed = false;
try {
  await reset();
  let { app, page } = await open();

  await rotate(page);
  await page.keyboard.press('Control+s');
  await page.getByRole('dialog', { name: 'Save over contract.pdf?' }).waitFor();
  await shot(page, '9-save-over');
  await page.keyboard.press('Escape');
  assert.equal(await turned(), 0, 'cancelling leaves the file alone');
  await page.keyboard.press('Control+s');
  await button(page, 'Save').click();
  await page.getByText('Saved contract.pdf').waitFor();
  assert.equal(await turned(), 90);
  await rotate(page);
  await page.keyboard.press('Control+s');
  await page.locator('.notice', { hasText: 'Saved' }).waitFor();
  await page.waitForFunction(() => document.title.startsWith('contract.pdf'));
  assert.equal(await turned(), 180, 'the second save asks nothing');
  console.log('ok   window: saving asks once, in the app');

  await page.evaluate(() => { location.reload(); });
  await page.evaluate(() => { location.href = 'icon.svg'; }).catch(() => {});
  await page.waitForTimeout(400);
  page = await connect(); // the test tool keeps waiting for the navigation that was refused
  assert.equal(await page.locator('.tile').count(), 3, 'the page can’t be reloaded or left by accident');
  const width = await page.evaluate(() => innerWidth);
  await page.keyboard.press('Control+=');
  await page.waitForFunction((w) => innerWidth < w * 0.85, width);
  await page.keyboard.press('Control+0');
  await page.waitForFunction((w) => innerWidth === w, width);
  assert.equal(await page.evaluate(() => navigator.permissions.query({ name: 'geolocation' }).then(() => new Promise((ok) => navigator.geolocation.getCurrentPosition(() => ok('allowed'), () => ok('denied'))))), 'denied');
  console.log('ok   window: no reload, zoom keys work, other permissions refused');

  const second = launch();
  assert.equal(await within(second.done, 8000, 'the second start'), 0);
  const extra = page.context().pages().find((p) => p !== page) ?? await page.context().waitForEvent('page', { timeout: 8000 });
  await extra.getByText('Merge, sign and edit your PDFs').waitFor();
  await ignoreClosed(extra.evaluate(() => appWindow.tell('close')));
  await within(new Promise((r) => (extra.isClosed() ? r() : extra.once('close', r))), 5000, 'closing the second window');
  assert.equal(app.exitCode, null, 'the first window stays');
  console.log('ok   window: starting again opens a second window');

  const outside = await powershell(`$procs = @{}; Get-CimInstance Win32_Process -Filter "Name='electron.exe'" | Where-Object { $_.CommandLine -like '*tests\\output\\window\\profile*' } | ForEach-Object { $procs[[int]$_.ProcessId] = $_.CommandLine -replace '.*?--(utility-sub-)?type=(\\S+).*', '$2' }
    if (-not $procs.Count) { 'no processes found' }
    Get-NetTCPConnection -State Established, SynSent -ErrorAction SilentlyContinue | Where-Object { $procs.ContainsKey([int]$_.OwningProcess) -and $_.RemoteAddress -notin '127.0.0.1', '::1' } | ForEach-Object { "$($_.LocalAddress):$($_.LocalPort) to $($_.RemoteAddress):$($_.RemotePort) $($_.State) by $($procs[[int]$_.OwningProcess])" }; exit 0`);
  assert.equal(outside, '', 'connections to other computers');
  console.log('ok   window: no connections to other computers');

  await rotate(page);
  await clickX(app);
  await page.getByRole('dialog', { name: 'Save before closing?' }).waitFor();
  await shot(page, '9-closing');
  await button(page, 'Cancel').click();
  await page.waitForTimeout(5500); // longer than the window's patience
  assert.equal(app.exitCode, null, 'cancel keeps the window open');
  assert.equal(await turned(), 180);
  await clickX(app);
  await ignoreClosed(button(page, 'Save').click());
  assert.equal(await within(app.done, 8000, 'save and close'), 0);
  assert.equal(await turned(), 270, 'saved on the way out');
  console.log('ok   window: closing asks, Cancel stays, Save saves');

  ({ app, page } = await open());
  await rotate(page);
  await clickX(app);
  await ignoreClosed(button(page, 'Don’t save').click());
  await within(app.done, 8000, 'closing without saving');
  assert.equal(await turned(), 270, 'the file is as it was');
  ({ app, page } = await open());
  await clickX(app);
  await within(app.done, 8000, 'closing without changes');
  console.log('ok   window: Don’t save closes, and nothing is asked without changes');
} catch (e) {
  failed = true;
  console.log(`FAIL window\n${e.stack}`);
} finally {
  for (const app of running) app.kill();
  server.kill();
}
process.exit(failed ? 1 : 0);
