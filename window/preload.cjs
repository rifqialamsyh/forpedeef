// The only connection between the page and its window: a few fixed words, see src/shell.ts.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('appWindow', {
  tell: (message) => ipcRenderer.send('tell', String(message)),
  onClosing: (handler) => {
    const hear = () => handler();
    ipcRenderer.on('closing', hear);
    return () => ipcRenderer.off('closing', hear);
  },
});
