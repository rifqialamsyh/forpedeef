# forpedeef

Merge PDFs, sign them and write on them. Everything happens on this computer.

## Use it

Double-click **forpedeef.cmd**. It opens in its own window; closing that window stops it.

- **Arrange:** drag pages into order, or whole files in the row above them. Select pages to rotate or remove them; Ctrl or Shift selects several. Alt + arrow keys move the focused page.
- **Sign and edit:** signature (PNG or JPG), text, pen, highlight, box, cover. A new signature appears on the page in view, ready to drag. Arrow keys move what's selected: tap for a small step, hold to glide, add Shift to go faster. Double-click text to change it.
- **Save** (Ctrl+S) writes to the file you opened. The app asks once before replacing it. Merged files have no original, so the first Save asks for a name.
- **Save a copy** (Ctrl+Shift+S) makes a new file and leaves the open one alone.
- **Closing** with unsaved changes asks whether to save them first.

Save refuses to overwrite a file that another program changed, checks that the new version opens before replacing anything, and leaves a PDF with a digital signature alone by asking for a new name.

## Accessibility

Built to WCAG 2.2 level AA. Nothing needs dragging or a mouse:

- **Arrange:** arrow keys move between pages, Space selects, Enter opens. "Move to position" reorders.
- **Sign and edit:** press Enter on a tool to add it to the middle of the page. Arrows move, Alt + arrows resize, and **Adjust** has buttons for both. Clicking once with Highlight, Box or Cover adds a standard size.
- **Pages:** the list on the left works with the arrow keys; the page number field takes a number.

Freehand drawing with the pen needs a pointer.

## What keeps files private

- The app is served from `127.0.0.1`, so other devices can't reach it. The server only hands out the app's own files and refuses uploads.
- A content security policy stops the page from contacting any other address. "Blocked from the internet" at the top comes from a real check each time the app opens.
- The window is Electron (open source), with its own profile and no extensions or account. It may only contact the app's own server; everything else is refused, as are the camera, microphone, location and notifications.
- Edge's WebView2 was tried for the window and dropped: it connected to Microsoft by itself, past these blocks. `tests/window.mjs` checks that the window has no outside connections.
- Fonts and libraries are bundled. Versions are pinned in `package-lock.json`, and package install scripts are turned off. Electron's download is checked against its published checksums.

It can't protect against malware already on the computer, or a synced folder (OneDrive, Google Drive) you save into.

## Good to know

- **Cover** hides text from view only. The text is still in the file and can be copied out.
- Signatures are images. They are not certificate-based digital signatures, and editing a PDF that has one makes it invalid.
- Signature images are forgotten when the window closes.
- Save keeps the password of a locked PDF. Save a copy and merged files have none.
- The app can’t save into system folders such as AppData.
- Merging or rearranging pages drops bookmarks, and form fields may stop being fillable. Marking up a single file in its original order keeps both.
- Added text covers Western European characters, which includes Indonesian and English.

## Develop

```
npm ci              install exactly what the lockfile lists
npm run build       type-check and build into dist/
npm test            unit tests
npm run e2e         browser tests (needs Chrome), then tests of the real app window
npm run window      download the Electron program, if it is missing
```

Run `npm run build` after changing anything in `src/`; the launcher serves `dist/`.

Electron doesn't update itself. Every few months, run `npm install -D electron@latest`, then `npm run window` and `npm run e2e`.

Without Electron the launcher falls back to Chrome or Edge, which show their own questions when saving and closing.
