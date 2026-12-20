/**
 * The app's own window (window/main.mjs). It never shows browser pop-ups and leaves the
 * questions to this page. In an ordinary browser it's absent and the browser asks instead.
 */
type Message = 'listening' | 'asking' | 'close' | 'zoom-in' | 'zoom-out' | 'zoom-reset';
export interface AppWindow {
  tell: (message: Message) => void;
  onClosing: (handler: () => void) => () => void;
}

export const ownWindow = !!window.appWindow;
export const tellWindow = (message: Message) => window.appWindow?.tell(message);

/** Runs when the person tries to close the window. It stays open until told to close. */
export function onClosing(handler: () => void) {
  const stop = window.appWindow?.onClosing(() => {
    tellWindow('asking');
    handler();
  });
  tellWindow('listening');
  return stop;
}
