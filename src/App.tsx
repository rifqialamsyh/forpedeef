import { useCallback, useEffect, useRef, useState } from 'react';
import { isUntouched, sourceOrder, type Asset, type PageRef, type Source } from './model';
import { usePages } from './history';
import { PasswordNeeded, openPdf, verifyPdf } from './pdf';
import {
  SaveRefused, checkTarget, download, droppedFiles, isCancelled, pickNewFile, pickPdfs, targetFor, writeFile,
  type FileTarget, type OpenedFile,
} from './files';
import { buildPdf } from './export';
import { readImage, type SignatureImage } from './images';
import { onClosing, ownWindow, tellWindow } from './shell';
import { Icon } from './components/Icon';
import { PasswordDialog, QuestionDialog, type PasswordAsk, type Question } from './components/Dialogs';
import { ArrangeView } from './components/ArrangeView';
import { MarkupView } from './components/MarkupView';

/**
 * Asks the browser to contact an address that cannot exist and watches for the
 * security policy to refuse it, so the message on screen reflects a real check.
 */
function useGuardCheck() {
  const [guarded, setGuarded] = useState<boolean | null>(null);
  useEffect(() => {
    let blocked = false;
    const seen = (e: SecurityPolicyViolationEvent) => {
      if (e.disposition === 'enforce' && e.effectiveDirective === 'connect-src') blocked = true;
    };
    document.addEventListener('securitypolicyviolation', seen);
    fetch('https://blocked.invalid/').catch(() => {}).finally(() => {
      setTimeout(() => {
        setGuarded(blocked);
        document.removeEventListener('securitypolicyviolation', seen);
      }, 100);
    });
  }, []);
  return guarded;
}

const NO_PAGES: PageRef[] = [];

/** Leaving a text box adds what was typed to the page. */
const finishTyping = () => (document.activeElement as Element | null)?.closest<HTMLElement>('input, textarea')?.blur();

export function App() {
  const { pages, canUndo, canRedo, change, undo, redo } = usePages();
  const [sources, setSources] = useState<ReadonlyMap<string, Source>>(new Map());
  const [assets, setAssets] = useState<ReadonlyMap<string, Asset>>(new Map());
  const [signatures, setSignatures] = useState<SignatureImage[]>([]);
  const [toPlace, setToPlace] = useState<SignatureImage | null>(null);
  const [view, setView] = useState<'arrange' | 'markup'>('arrange');
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ text: string; bad?: boolean } | null>(null);
  const [dropping, setDropping] = useState(false);
  const [ask, setAsk] = useState<PasswordAsk | null>(null);
  const [question, setQuestion] = useState<Question | null>(null);
  /** The person wants to close the window, and that hasn't been dealt with yet. */
  const [closing, setClosing] = useState(false);
  /** The pages as last saved to the file, and as last saved to a copy. */
  const [saved, setSaved] = useState(NO_PAGES);
  const [copied, setCopied] = useState(NO_PAGES);
  /** The file chosen the first time merged pages were saved. */
  const [mergedTo, setMergedTo] = useState<FileTarget | null>(null);
  /** The page being looked at, kept when switching between the two views. */
  const [current, setCurrent] = useState<string | null>(null);
  const openedCount = useRef(0);
  const pdfInput = useRef<HTMLInputElement>(null);
  const imageInput = useRef<HTMLInputElement>(null);
  const guarded = useGuardCheck();

  const used = sourceOrder(pages).map((id) => sources.get(id)!);
  const only = used.length === 1 ? used[0] : null;
  /** Save overwrites this. Merged files have nowhere to go until a name is chosen. */
  const target = mergedTo ?? (only && !only.certified ? only.target : undefined) ?? null;
  const neverSaved = saved === NO_PAGES;
  const unsaved = pages.length > 0 && pages !== saved && !(neverSaved && only && isUntouched(pages, only));
  const title = target?.handle.name ?? only?.name ?? (used.length ? 'New merged PDF' : null);
  /** Closing now would lose something. */
  const losing = unsaved && pages !== copied;
  const notify = useCallback((text: string) => setNotice({ text }), []);
  const confirm = async (title: string, text: string, choices: Question['choices']) => {
    const given = await new Promise<string | null>((answer) => setQuestion({ title, text, choices, answer }));
    setQuestion(null);
    return given;
  };

  useEffect(() => {
    if (!notice || notice.bad) return;
    const timer = setTimeout(() => setNotice(null), 10_000);
    return () => clearTimeout(timer);
  }, [notice]);

  useEffect(() => {
    if (!losing || ownWindow) return; // our own window asks with our own dialog
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [losing]);

  useEffect(() => {
    document.title = title ? `${unsaved ? 'Unsaved: ' : ''}${title} - forpedeef` : 'forpedeef';
  }, [title, unsaved]);

  useEffect(() => {
    if (pages.length) return;
    setMergedTo(null);
    setSaved(NO_PAGES);
    setCopied(NO_PAGES);
    setView('arrange');
  }, [pages.length]);

  const addImages = async (files: File[]) => {
    let last: SignatureImage | null = null;
    for (const file of files) {
      try {
        const s = await readImage(file);
        setAssets((old) => {
          const next = new Map(old).set(s.full.id, s.full);
          return s.cut ? next.set(s.cut.id, s.cut) : next;
        });
        setSignatures((all) => [...all, s]);
        last = s;
      } catch {
        setNotice({ bad: true, text: `${file.name} can’t be read. Use a PNG or JPG image.` });
      }
    }
    if (!last) return;
    // It lands on the page in view, already selected, so it can be dragged right away.
    setToPlace(last);
    setView('markup');
  };

  const addPdfs = async (files: OpenedFile[]) => {
    const problems: string[] = [];
    for (const { file, handle } of files) {
      setBusy(`Opening ${file.name}`);
      let password: string | undefined;
      for (;;) {
        try {
          const bytes = new Uint8Array(await file.arrayBuffer());
          const opened = await openPdf(file.name, bytes, openedCount.current, password);
          openedCount.current++;
          if (handle) opened.source.target = targetFor(handle, file);
          setSources((m) => new Map(m).set(opened.source.id, opened.source));
          change((p) => [...p, ...opened.pages]);
          break;
        } catch (e) {
          if (!(e instanceof PasswordNeeded)) {
            console.error(`Could not open ${file.name}:`, e instanceof Error ? e.message : e);
            problems.push(`${file.name} can’t be opened. It may be damaged or not a PDF.`);
            break;
          }
          const given = await new Promise<string | null>((answer) => setAsk({ name: file.name, wrong: e.wrong, answer }));
          setAsk(null);
          if (given === null) break;
          password = given;
        }
      }
    }
    setBusy(null);
    if (problems.length) setNotice({ bad: true, text: problems.join(' ') });
  };

  const choosePdfs = async () => {
    try {
      const files = await pickPdfs();
      if (files) await addPdfs(files);
      else pdfInput.current!.click();
    } catch (e) {
      if (!isCancelled(e)) throw e;
    }
  };

  const addDropped = async (files: OpenedFile[]) => {
    const images = files.map((f) => f.file).filter((f) => f.type === 'image/png' || f.type === 'image/jpeg');
    const rest = files.filter((f) => !images.includes(f.file));
    if (rest.length) await addPdfs(rest);
    if (images.length && (pages.length || rest.length)) await addImages(images);
    else if (images.length) setNotice({ bad: true, text: 'Open a PDF first, then add your signature to it.' });
  };

  /** True when the pages are safely in a file. `agreed` skips the question about replacing the original. */
  const write = async (asCopy: boolean, agreed = false): Promise<boolean> => {
    if (!pages.length || busy) return false;
    const to = asCopy ? null : target;
    if (to && !unsaved) {
      notify(`${to.handle.name} is already up to date.`);
      return true;
    }
    if (to && ownWindow && !agreed && !to.agreed) {
      const choice = await confirm(
        `Save over ${to.handle.name}?`,
        'Your changes replace the original file. To keep the original too, save a copy instead.',
        [{ label: 'Save a copy', value: 'copy' }, { label: 'Save', value: 'save' }],
      );
      if (!choice) return false;
      if (choice === 'copy') return write(true);
    }
    if (to) to.agreed = true;
    const base = (only ?? used[0]).name.replace(/\.pdf$/i, '');
    const name = `${base}-${asCopy ? 'copy' : only ? 'edited' : 'merged'}.pdf`;
    // Saving over a locked file keeps it locked. Anything new is left open.
    const lock = to && !mergedTo ? only?.password : undefined;
    let choosing = false;
    try {
      // Dialogs and permission must follow straight after the click, so they come before building the file.
      let handle: FileSystemFileHandle | undefined;
      if (to) await checkTarget(to);
      else if (window.showSaveFilePicker) {
        choosing = true;
        handle = await pickNewFile(name, (mergedTo ?? used[0].target)?.handle);
        choosing = false;
      }
      setBusy('Saving');
      await new Promise((r) => setTimeout(r, 30));
      const bytes = (await buildPdf(pages, sources, assets, lock)) as Uint8Array<ArrayBuffer>;
      const blob = new Blob([bytes], { type: 'application/pdf' });
      await verifyPdf(bytes, pages.length, lock);
      if (to) {
        Object.assign(to, await writeFile(to.handle, blob));
      } else if (handle) {
        const written = await writeFile(handle, blob);
        if (!asCopy) setMergedTo({ ...written, agreed: true });
      } else {
        download(name, blob);
      }
      if (asCopy) setCopied(pages);
      else setSaved(pages);
      const opened = !lock && used.some((s) => s.password);
      const kept = !asCopy && only?.certified && !to;
      notify([
        `Saved ${to?.handle.name ?? handle?.name ?? name}.`,
        opened && 'This file has no password.',
        kept && `${only.name} was left alone, because changing it would break its digital signature.`,
      ].filter(Boolean).join(' '));
      return true;
    } catch (e) {
      if (choosing && isCancelled(e)) return false;
      if (!(e instanceof SaveRefused)) console.error(e);
      setNotice({ bad: true, text: e instanceof SaveRefused ? e.message : `The PDF wasn’t saved. ${e instanceof Error ? e.message : ''}` });
      return false;
    } finally {
      setBusy(null);
    }
  };
  const latestWrite = useRef(write);
  latestWrite.current = write;

  const save = useCallback((asCopy: boolean) => {
    // Leaving the text box adds what was typed; the save must see the result.
    finishTyping();
    setTimeout(() => latestWrite.current(asCopy));
  }, []);

  useEffect(() => onClosing(() => {
    if (!document.querySelector('dialog[open]')) finishTyping();
    setTimeout(() => setClosing(true));
  }), []);

  useEffect(() => {
    if (!closing) return;
    // Put away whatever is being asked, let running work finish, then ask about closing.
    if (ask) ask.answer(null);
    else if (question) question.answer(null);
    else if (!busy) {
      setClosing(false);
      if (!losing) {
        tellWindow('close');
        return;
      }
      confirm(
        'Save before closing?',
        neverSaved && !target ? 'Your pages haven’t been saved to a file yet.' : `Your latest changes to ${title} aren’t saved yet.`,
        [{ label: 'Don’t save', value: 'discard' }, { label: 'Save', value: 'save' }],
      ).then(async (choice) => {
        if (choice === 'discard' || (choice === 'save' && (await latestWrite.current(false, true)))) tellWindow('close');
      });
    }
  }, [closing, ask, question, busy]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || document.querySelector('dialog[open]')) return;
      const key = e.key.toLowerCase();
      const zoom = ({ '+': 'zoom-in', '=': 'zoom-in', '-': 'zoom-out', '0': 'zoom-reset' } as const)[key];
      if (zoom && ownWindow) {
        e.preventDefault();
        tellWindow(zoom);
        return;
      }
      if (key === 's') {
        e.preventDefault();
        if (!e.repeat) save(e.shiftKey);
        return;
      }
      if ((e.target as Element).closest('input, textarea')) return;
      if (key === 'y' || (key === 'z' && e.shiftKey)) {
        e.preventDefault();
        redo();
      } else if (key === 'z') {
        e.preventDefault();
        undo();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [save, undo, redo]);

  const open = (pageId: string) => {
    setCurrent(pageId);
    setView('markup');
  };

  const empty = pages.length === 0;
  return (
    <div
      className="app"
      onDragOver={(e) => {
        if (!e.dataTransfer.types.includes('Files')) return;
        e.preventDefault();
        setDropping(true);
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node)) setDropping(false);
      }}
      onDrop={(e) => {
        if (!e.dataTransfer.types.includes('Files')) return;
        e.preventDefault();
        setDropping(false);
        droppedFiles(e.dataTransfer).then(addDropped);
      }}
    >
      <header className="bar">
        <div className="bar-start">
          <h1>forpedeef</h1>
          <Guard guarded={guarded} />
        </div>
        {!empty && (
          <>
            <nav className="views" aria-label="View">
              <button aria-current={view === 'arrange' ? 'page' : undefined} onClick={() => setView('arrange')}>Arrange</button>
              <button aria-current={view === 'markup' ? 'page' : undefined} onClick={() => setView('markup')}>Sign and edit</button>
            </nav>
            <div className="bar-end">
              <p className="save-state">{unsaved ? 'Unsaved changes' : neverSaved ? 'No changes' : 'Saved'}</p>
              <button className="icon-button" aria-label="Undo" title="Undo (Ctrl+Z)" disabled={!canUndo} onClick={undo}><Icon name="undo" /></button>
              <button className="icon-button" aria-label="Redo" title="Redo (Ctrl+Y)" disabled={!canRedo} onClick={redo}><Icon name="redo" /></button>
              <button className="text-button" title="Make a new file and leave this one as it is (Ctrl+Shift+S)" disabled={!!busy} onClick={() => save(true)}>Save a copy</button>
              <button className="button" title={target ? `Save to ${target.handle.name} (Ctrl+S)` : 'Choose a name and save (Ctrl+S)'} disabled={!!busy} onClick={() => save(false)}>Save</button>
            </div>
          </>
        )}
      </header>

      {empty ? (
        <main className="welcome">
          <div className={`blank${dropping ? ' is-over' : ''}`}>
            <h2>Merge, sign and edit your PDFs</h2>
            <p>Drop files on this page, or choose them. They are opened here and never uploaded.</p>
            <div className="blank-actions">
              <button className="button" disabled={!!busy} onClick={choosePdfs}>Choose PDFs</button>
              {canUndo && <button className="text-button" onClick={undo}>Bring back the last pages</button>}
            </div>
            <svg className="flourish" viewBox="0 0 320 110" aria-hidden="true">
              <path className="flourish-line" d="M0 92H320" />
              <path
                className="flourish-ink"
                pathLength={1}
                d="M34 84C52 60 78 18 70 10S44 44 46 72s18 10 28-8 12-14 12-2 8 10 16-4 10-10 10 0 10 8 18-6 12-10 11 2-12 40-18 38 8-34 32-42 18 14 28 2 10-12 12-2 12 6 20-4 14-8 34-8 40-4 62-12"
              />
            </svg>
          </div>
        </main>
      ) : (
        <main className="work">
          {view === 'arrange' ? (
            <ArrangeView
              pages={pages}
              sources={sources}
              assets={assets}
              change={change}
              selected={selected}
              setSelected={setSelected}
              onOpen={open}
              onAdd={choosePdfs}
              current={current}
              onCurrent={setCurrent}
            />
          ) : (
            <MarkupView
              pages={pages}
              sources={sources}
              assets={assets}
              change={change}
              signatures={signatures}
              onAddSignature={() => imageInput.current!.click()}
              toPlace={toPlace}
              onPlaced={() => setToPlace(null)}
              notify={notify}
              current={current}
              onCurrent={setCurrent}
            />
          )}
          {dropping && <div className="drop-cover">Drop to add</div>}
        </main>
      )}

      <input
        ref={pdfInput} type="file" accept="application/pdf,.pdf" multiple hidden data-testid="pdf-input"
        onChange={(e) => {
          addPdfs([...e.target.files!].map((file) => ({ file })));
          e.target.value = '';
        }}
      />
      <input
        ref={imageInput} type="file" accept="image/png,image/jpeg" hidden data-testid="image-input"
        onChange={(e) => {
          addImages([...e.target.files!]);
          e.target.value = '';
        }}
      />

      <div className="notices" role="status">
        {busy && <p className="notice">{busy}…</p>}
        {!busy && notice && (
          <p className={`notice${notice.bad ? ' is-bad' : ''}`} role={notice.bad ? 'alert' : undefined}>
            {notice.text}
            <button aria-label="Dismiss" onClick={() => setNotice(null)}><Icon name="close" /></button>
          </p>
        )}
      </div>
      {ask && <PasswordDialog ask={ask} />}
      {question && <QuestionDialog question={question} />}
    </div>
  );
}

/** The wording depends on a real check, see useGuardCheck. */
function Guard({ guarded }: { guarded: boolean | null }) {
  if (guarded === null) return null;
  return guarded ? (
    <p className="guard" title="This page is blocked from sending anything to other websites."><Icon name="lock" />Blocked from the internet</p>
  ) : (
    <p className="guard is-open"><Icon name="alert" />Not blocked from the internet. Open the app with forpedeef.cmd</p>
  );
}

