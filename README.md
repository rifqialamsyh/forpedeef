# forpedeef

forpedeef is a Windows app for merging, signing and marking up PDFs. Your files stay on your computer, and the app blocks its own window from the internet.

## Features

- Merge PDFs, then reorder, rotate or remove pages
- Sign with a PNG or JPG photo of your signature; the app can remove the paper background
- Add text, pen drawings, highlights, boxes and cover-ups
- Save over the original or make a copy
- Open password-protected PDFs
- Work by keyboard, with colours and text sizes that follow WCAG 2.2 AA

## Prerequisites

- Windows 10 or 11, 64-bit
- [Node.js](https://nodejs.org) 22.13 or newer (pick the LTS version)
- 600 MB of free disk space
- An internet connection for the first start

You need Google Chrome if you plan to run the browser tests.

## Install

1. Install Node.js.
2. Download the project. With [Git](https://git-scm.com), run:

   ```
   git clone https://github.com/rifqialamsyh/forpedeef.git
   ```

   Without Git, open the [project page](https://github.com/rifqialamsyh/forpedeef), click **Code**, then **Download ZIP**, and extract it.
3. Open the folder and double-click `forpedeef.cmd`.

On the first start, the script downloads the packages and Electron, then builds the app. Later starts skip this step and work offline.

To install from a terminal instead, run these commands in the folder:

```
npm ci
npm run build
npm run window
npm start
```

## Use

Double-click `forpedeef.cmd`. A small console window opens next to the app; leave it open while you work. Both close when you close the app.

### Open and arrange

1. Drop PDFs on the window, or click **Choose PDFs**.
2. Drag pages into order. With two or more files open, you can drag a whole file in the top row.
3. Click a page to rotate, remove or move it. Hold Ctrl or Shift to select more pages.

### Sign and edit

1. Open **Sign and edit**, or double-click a page.
2. Click **Signature** and add a photo of your signature. You'll see it on the current page.
3. Drag it into place and pull a corner to resize it.

For the other tools, pick one and click or drag on the page. Double-click text to change it.

### Save

| Button | Shortcut | Result |
|---|---|---|
| **Save** | Ctrl+S | Replaces the file you opened. The app asks you the first time. |
| **Save a copy** | Ctrl+Shift+S | Makes a new file and leaves the original alone. |

After a merge, the first Save asks you for a file name. If you close the app with unsaved changes, it asks whether to save them.

### Keyboard

| Key | Action |
|---|---|
| Arrow keys | Move between pages, or move the selected item (hold to glide, add Shift to go faster) |
| Alt + arrow keys | Reorder the page, or resize the selected item |
| Enter on a tool | Add it to the middle of the page |
| Delete | Remove the selected page or item |
| Ctrl+Z, Ctrl+Y | Undo, redo |

## Limits

- **Cover** hides text from view, but anyone can still copy that text out of the file. Don't use it to hide secrets.
- Your signature is an image. It has no digital certificate behind it.
- If a PDF has a certificate signature, Save asks you for a new file name, because editing breaks that signature.
- You lose bookmarks when you merge or reorder pages, and some form fields may stop working.
- Copies and merged files have no password, even if the original had one.
- You need to add your signature image again each time you open the app.

## Privacy

The app runs a small server on `127.0.0.1`, which other devices can't reach. It has no upload feature, and the window can contact that server and nothing else. You'll see "Blocked from the internet" at the top after the app tests this.

If you save into a OneDrive or Google Drive folder, that service uploads the file as usual.

## Troubleshooting

- **"npm is not recognized":** install Node.js, then start the app again.
- **The first start fails:** check your internet connection and double-click `forpedeef.cmd` again.
- **The app opens in Chrome or Edge:** Electron is missing or can't start. Close the app and run `npm run window`.
- **"Port 47113 is in use":** another program uses that port. Run `npm start -- --port=47200`.

## Development

```
npm run build    check types and build the app (run it after you change src/)
npm test         run the unit tests
npm run e2e      run the browser and app window tests
```

Electron has no automatic updates here. Every few months, run:

```
npm install -D electron@latest
npm run window
npm run e2e
```

The app uses Electron for its window because Microsoft's WebView2 bypassed the internet block in our tests and connected to Microsoft.
