// The app's own window. It shows the page from the local server and leaves every question
// to the page, so no browser pop-up appears. server/serve.mjs starts it like this:
// electron window/main.mjs PORT PROFILE_FOLDER
import { app, BrowserWindow, Menu, dialog, screen, session } from 'electron';
import { fileURLToPath } from 'node:url';

const [port, profile] = process.argv.slice(-2);
const origin = `http://127.0.0.1:${Number(port)}`;
const isOurs = (url) => URL.canParse(url) && new URL(url).origin === origin;

app.setPath('userData', profile);
app.setAppUserModelId('forpedeef'); // its own icon and group in the taskbar
Menu.setApplicationMenu(null); // also removes the shortcuts for reload and developer tools

// Anything sent elsewhere goes to the local server instead, which refuses it.
app.commandLine.appendSwitch('proxy-server', origin);
for (const name of ['disable-background-networking', 'disable-component-update', 'disable-domain-reliability']) {
  app.commandLine.appendSwitch(name);
}

// A second start asks the first one for another window, so both share one local server.
if (!app.requestSingleInstanceLock()) app.exit(0);
app.on('second-instance', open);
app.on('window-all-closed', () => app.quit());
app.whenReady().then(() => {
  protect(session.defaultSession);
  open();
});

function protect(ses) {
  // A second lock besides the page's own policy: only the local server can be contacted.
  ses.webRequest.onBeforeRequest(({ url }, done) => done({ cancel: !isOurs(url) && !/^(blob|data):/.test(url) }));
  ses.setSpellCheckerEnabled(false);
  // The page can only reach files the person opened, and asks before replacing one.
  // Everything else (camera, location, notifications...) is refused.
  ses.setPermissionRequestHandler((_contents, permission, done, { requestingUrl }) => {
    done(permission === 'fileSystem' && isOurs(requestingUrl));
  });
  ses.setPermissionCheckHandler((_contents, permission, from) => permission === 'fileSystem' && isOurs(from));
}

function open() {
  const room = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workAreaSize;
  const window = new BrowserWindow({
    width: Math.min(1360, room.width), height: Math.min(900, room.height), minWidth: 340, minHeight: 400,
    title: 'forpedeef', backgroundColor: '#e3e9ee',
    icon: fileURLToPath(new URL('./forpedeef.ico', import.meta.url)),
    webPreferences: {
      preload: fileURLToPath(new URL('./preload.cjs', import.meta.url)),
      sandbox: true, contextIsolation: true, nodeIntegration: false,
      devTools: false, spellcheck: false, webviewTag: false,
    },
  });
  const page = window.webContents;
  /** The page is running and will answer when asked whether it may be closed. */
  let listening = false;
  let patience;

  page.setWindowOpenHandler(() => ({ action: 'deny' }));
  // Leaving the page would lose the work in it, so only the first load is allowed.
  page.on('will-navigate', (e) => e.preventDefault());
  page.on('context-menu', (_e, { isEditable }) => {
    if (isEditable) Menu.buildFromTemplate([{ role: 'cut' }, { role: 'copy' }, { role: 'paste' }, { role: 'selectAll' }]).popup({ window });
  });
  const zoom = (factor) => page.setZoomFactor(Math.max(0.5, Math.min(5, factor)));
  page.on('zoom-changed', (_e, direction) => zoom(page.getZoomFactor() * (direction === 'in' ? 1.1 : 1 / 1.1)));

  page.ipc.on('tell', (e, message) => {
    if (!isOurs(e.senderFrame?.url ?? '')) return;
    if (message === 'listening') listening = true;
    else if (message === 'asking') clearTimeout(patience);
    else if (message === 'close') window.destroy();
    else if (message === 'zoom-in') zoom(page.getZoomFactor() * 1.25);
    else if (message === 'zoom-out') zoom(page.getZoomFactor() / 1.25);
    else if (message === 'zoom-reset') zoom(1);
  });

  window.on('close', (e) => {
    if (!listening) return;
    // The page decides: it answers "close" at once, or asks about unsaved changes first.
    e.preventDefault();
    if (window.isMinimized()) window.restore();
    clearTimeout(patience);
    patience = setTimeout(notAnswering, 5000);
    page.send('closing');
  });
  window.on('closed', () => clearTimeout(patience));

  // The page can't show its own question while it is stuck or gone, so Windows has to.
  async function notAnswering() {
    const { response } = await dialog.showMessageBox(window, {
      type: 'warning', title: 'forpedeef', buttons: ['Wait', 'Close anyway'], defaultId: 0, cancelId: 0, noLink: true,
      message: 'forpedeef is still busy.', detail: 'Changes that aren’t saved will be lost if you close it now.',
    });
    if (response === 1 && !window.isDestroyed()) window.destroy();
  }
  page.on('render-process-gone', async (_e, { reason }) => {
    if (reason === 'clean-exit' || window.isDestroyed()) return;
    await dialog.showMessageBox(window, {
      type: 'error', title: 'forpedeef', message: 'forpedeef stopped working and has to close.', detail: 'Files you already saved are safe.',
    });
    if (!window.isDestroyed()) window.destroy();
  });

  window.loadURL(origin + '/');
}
