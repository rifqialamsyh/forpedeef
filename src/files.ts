/** A file on disk that Save writes back to, and how it looked when last read or written. */
export interface FileTarget {
  handle: FileSystemFileHandle;
  modified: number;
  size: number;
  /** The person said yes to replacing this file, or picked it in the save dialog. */
  agreed?: boolean;
}
export interface OpenedFile {
  file: File;
  handle?: FileSystemFileHandle;
}

/** A problem worth explaining to the person in full. Nothing has been written. */
export class SaveRefused extends Error {}

const PDF_TYPE = [{ description: 'PDF', accept: { 'application/pdf': ['.pdf'] } }];

export const isCancelled = (e: unknown) => e instanceof DOMException && e.name === 'AbortError';

/** Returns null when this browser can't open files for writing. */
export async function pickPdfs(): Promise<OpenedFile[] | null> {
  if (!window.showOpenFilePicker) return null;
  const handles = await window.showOpenFilePicker({ multiple: true, types: PDF_TYPE });
  return Promise.all(handles.map(async (handle) => ({ handle, file: await handle.getFile() })));
}

export async function pickNewFile(suggestedName: string, near?: FileSystemFileHandle) {
  return window.showSaveFilePicker!({ suggestedName, types: PDF_TYPE, ...(near && { startIn: near }) });
}

/** Must be called while the drop event is being handled; the browser clears it right after. */
export function droppedFiles(data: DataTransfer): Promise<OpenedFile[]> {
  const entries = [...data.items].filter((i) => i.kind === 'file').map((item) => ({
    file: item.getAsFile(),
    handle: item.getAsFileSystemHandle?.().catch(() => null),
  }));
  return Promise.all(entries.map(async ({ file, handle }) => {
    const h = await handle;
    return file && { file, handle: h?.kind === 'file' ? (h as FileSystemFileHandle) : undefined };
  })).then((all) => all.filter((f) => f !== null));
}

export const targetFor = (handle: FileSystemFileHandle, file: File): FileTarget => ({
  handle, modified: file.lastModified, size: file.size,
});

/** Asks for permission if needed and makes sure nobody else changed the file. */
export async function checkTarget(target: FileTarget) {
  const { handle } = target;
  const mode = { mode: 'readwrite' } as const;
  if ((await handle.queryPermission?.(mode)) !== 'granted' && (await handle.requestPermission?.(mode)) !== 'granted') {
    throw new SaveRefused(`${handle.name} was not changed, because saving to it wasn’t allowed. Save again to be asked once more, or use Save a copy.`);
  }
  let now: File;
  try {
    now = await handle.getFile();
  } catch {
    throw new SaveRefused(`${handle.name} was moved or deleted. Use Save a copy to keep your work.`);
  }
  if (now.lastModified !== target.modified || now.size !== target.size) {
    throw new SaveRefused(`${handle.name} was changed by another program after you opened it, so it was left alone. Use Save a copy to keep your work.`);
  }
}

/** The browser writes to a temporary file and swaps it in at the end, so a failure leaves the original whole. */
export async function writeFile(handle: FileSystemFileHandle, blob: Blob): Promise<FileTarget> {
  let out: FileSystemWritableFileStream | undefined;
  try {
    out = await handle.createWritable();
    await out.write(blob);
    await out.close();
    return targetFor(handle, await handle.getFile());
  } catch (e) {
    console.error(`Writing ${handle.name}:`, e);
    await out?.abort().catch(() => {});
    throw new SaveRefused(
      e instanceof DOMException && e.name === 'SecurityError'
        ? `The browser doesn’t allow saving into the folder where ${handle.name} is. Use Save a copy and choose another folder.`
        : `${handle.name} couldn’t be replaced. If it’s open in another program, close it there and save again, or use Save a copy.`,
    );
  }
}

export function download(name: string, blob: Blob) {
  const url = URL.createObjectURL(blob);
  Object.assign(document.createElement('a'), { href: url, download: name }).click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
