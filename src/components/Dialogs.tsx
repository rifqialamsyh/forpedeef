import { useId, useLayoutEffect, useRef, type FormEvent, type ReactNode } from 'react';

function Dialog({ title, onCancel, describedBy, children }: { title: string; onCancel: () => void; describedBy?: string; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  const id = useId();
  useLayoutEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    dialog.querySelector<HTMLElement>('input, .button')!.focus();
    return () => dialog.close(); // puts the focus back where it was
  }, []);
  return (
    <dialog
      ref={ref}
      aria-labelledby={id}
      aria-describedby={describedBy}
      onKeyDown={(e) => {
        // Handled here because the browser lets a second Escape close a dialog without asking.
        if (e.key !== 'Escape') return;
        e.preventDefault();
        onCancel();
      }}
      onCancel={(e) => {
        e.preventDefault();
        onCancel();
      }}
    >
      <h2 id={id}>{title}</h2>
      {children}
    </dialog>
  );
}

export interface Question {
  title: string;
  text: string;
  /** The main choice comes last and has the focus. */
  choices: { label: string; value: string }[];
  /** Null means cancelled. */
  answer: (value: string | null) => void;
}

export function QuestionDialog({ question }: { question: Question }) {
  const id = useId();
  const last = question.choices.length - 1;
  return (
    <Dialog title={question.title} describedBy={id} onCancel={() => question.answer(null)}>
      <p id={id}>{question.text}</p>
      <div className="dialog-actions">
        <button className="text-button" onClick={() => question.answer(null)}>Cancel</button>
        {question.choices.map((c, i) => (
          <button key={c.value} className={i === last ? 'button' : 'text-button'} onClick={() => question.answer(c.value)}>{c.label}</button>
        ))}
      </div>
    </Dialog>
  );
}

export interface PasswordAsk {
  name: string;
  wrong: boolean;
  answer: (password: string | null) => void;
}

export function PasswordDialog({ ask }: { ask: PasswordAsk }) {
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    ask.answer(String(new FormData(e.currentTarget).get('password')));
  };
  return (
    <Dialog title="This PDF is locked" onCancel={() => ask.answer(null)}>
      <form onSubmit={submit}>
        <label>
          Password for {ask.name}
          <input name="password" type="password" autoComplete="off" aria-invalid={ask.wrong} aria-describedby={ask.wrong ? 'password-error' : undefined} />
        </label>
        {ask.wrong && <p className="dialog-error" id="password-error" role="alert">That password didn’t open the file. Try again.</p>}
        <div className="dialog-actions">
          <button type="button" className="text-button" onClick={() => ask.answer(null)}>Skip this file</button>
          <button className="button">Open</button>
        </div>
      </form>
    </Dialog>
  );
}
