// Serves the built app to this computer only, then opens it in its own window.
// No dependencies: everything that runs here is in this file.
import { createServer } from 'node:http';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { extname, join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import { once } from 'node:events';

const HOST = '127.0.0.1';
const args = process.argv.slice(2);
const PORT = Number(args.find((a) => a.startsWith('--port='))?.slice(7) ?? 47113);
const openWindow = !args.includes('--no-open');
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const dist = join(root, 'dist');
const profiles = join(process.env.LOCALAPPDATA ?? dist, 'forpedeef');

if (!existsSync(join(dist, 'index.html'))) {
  console.error('The app has not been built yet. Run: npm ci, then npm run build');
  process.exit(1);
}

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript',
  '.css': 'text/css', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.wasm': 'application/wasm',
};
const HEADERS = {
  // Pages may only talk to this server, which accepts no uploads.
  'Content-Security-Policy': [
    "default-src 'none'", "script-src 'self' 'wasm-unsafe-eval'", "worker-src 'self'",
    "style-src 'self' 'unsafe-inline'", "img-src 'self' blob: data:", "font-src 'self' data:",
    "connect-src 'self'", "form-action 'none'", "frame-ancestors 'none'", "base-uri 'none'",
  ].join('; '),
  'Referrer-Policy': 'no-referrer',
  'X-Content-Type-Options': 'nosniff',
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Resource-Policy': 'same-origin',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), usb=(), serial=()',
  'Cache-Control': 'no-store',
  'X-Forpedeef': '1',
};

// Only files listed at startup can ever be requested.
const files = new Map(
  readdirSync(dist, { recursive: true, withFileTypes: true })
    .filter((f) => f.isFile())
    .map((f) => {
      const path = join(f.parentPath, f.name);
      return ['/' + path.slice(dist.length + 1).replaceAll('\\', '/'), path];
    }),
);
files.set('/', join(dist, 'index.html'));

const server = createServer((req, res) => {
  const end = (code) => res.writeHead(code, HEADERS).end();
  // A different Host means another website is trying to reach this server.
  if (req.headers.host !== `${HOST}:${PORT}`) return end(403);
  if (req.method !== 'GET' && req.method !== 'HEAD') return end(405);
  const path = files.get(req.url.split('?')[0]);
  if (!path) return end(404);
  const type = TYPES[extname(path)] ?? 'application/octet-stream';
  res.writeHead(200, { ...HEADERS, 'Content-Type': type });
  res.end(req.method === 'HEAD' ? undefined : readFileSync(path));
});

// Refuses attempts to use this server as a tunnel to other sites.
server.on('connect', (_req, socket) => {
  socket.on('error', () => {}); // the browser may hang up first; that must not stop the server
  socket.end('HTTP/1.1 403 Forbidden\r\n\r\n');
});

server.on('error', async (e) => {
  if (e.code !== 'EADDRINUSE') throw e;
  const running = await fetch(`http://${HOST}:${PORT}/`, { method: 'HEAD' }).catch(() => null);
  if (running?.headers.get('x-forpedeef') && openWindow) {
    await launch(); // already running: just open another window
  } else {
    console.error(`Port ${PORT} is in use. Try: npm start -- --port=47200`);
    process.exit(1);
  }
});

server.listen(PORT, HOST, () => {
  console.log(`forpedeef is running at http://${HOST}:${PORT}`);
  if (openWindow) launch().then((opened) => opened && process.exit(0));
});

/** Opens the app and waits until it is closed. False if there was nothing to open it with. */
async function launch() {
  const own = join(root, 'node_modules', 'electron', 'dist', 'electron.exe');
  if (existsSync(own)) {
    const window = spawn(own, [join(root, 'window', 'main.mjs'), String(PORT), join(profiles, 'window')], { stdio: 'ignore' });
    const [code] = await once(window, 'exit').catch(() => [1]);
    if (code === 0) return true;
  }
  console.log('The app window can’t be used here, so a browser is used instead. Some questions will look like the browser’s.');
  const browser = launchBrowser();
  if (browser) await once(browser, 'exit');
  return !!browser;
}

function launchBrowser() {
  const env = process.env;
  const browser = [
    [env.ProgramFiles, 'Google/Chrome/Application/chrome.exe'],
    [env['ProgramFiles(x86)'], 'Google/Chrome/Application/chrome.exe'],
    [env.LOCALAPPDATA, 'Google/Chrome/Application/chrome.exe'],
    [env['ProgramFiles(x86)'], 'Microsoft/Edge/Application/msedge.exe'],
    [env.ProgramFiles, 'Microsoft/Edge/Application/msedge.exe'],
  ].flatMap(([base, rest]) => (base ? [join(base, rest)] : [])).find(existsSync);
  if (!browser) {
    console.log('Chrome or Edge was not found. Open the address above yourself.');
    return null;
  }
  return spawn(browser, [
    `--app=http://${HOST}:${PORT}/`,
    // A separate profile: no extensions, no account, no history shared with your usual browser.
    `--user-data-dir=${join(profiles, 'browser')}`,
    '--no-first-run', '--no-default-browser-check', '--disable-extensions', '--disable-sync',
    '--disable-background-networking', '--disable-component-update', '--disable-background-mode',
    // Anything this window sends elsewhere goes to this server instead, which refuses it.
    `--proxy-server=http://${HOST}:${PORT}`,
    '--window-size=1360,900',
  ], { stdio: 'ignore' });
}
