// SPDX-License-Identifier: Apache-2.0
// The parts every form of the workflow is made of: fields that say what is wrong with them, a
// form that sends one intent, and a notice of what became of it.
import { type ReactNode, useContext, useEffect, useId, useRef, useState } from "react";

import type { Intent } from "../useIntent";
import { RefreshContext } from "../useResource";
import { Failure } from "./ui";

// The lengths that backend/app/schemas/requests.py accepts, in characters and not in UTF-16 units.
const LONGEST = { name: 200, text: 5000 };

/** Text is never cut or changed. If the API would refuse it, the person has to know. */
export function textProblem(value: string, kind: keyof typeof LONGEST): string | undefined {
  if (kind === "name" && value.trim() === "") return "Enter a name.";
  if (value.includes("\0")) return "Remove the NUL character. It cannot be stored.";
  const length = Array.from(value).length;
  const longest = LONGEST[kind];
  return length > longest ? `Use at most ${longest} characters. This has ${length}.` : undefined;
}

export type FieldState = { value: string; problem: string | undefined; change: (value: string) => void };

/** The values of a form. Problems are shown from the first attempt to send it. */
export function useFields<K extends string>(
  initial: Record<K, string>, check: (values: Record<K, string>) => Partial<Record<K, string | undefined>>,
) {
  const [values, setValues] = useState(initial);
  const [tried, setTried] = useState(false);
  const problems = check(values);
  const change = (some: Partial<Record<K, string>>) => { setValues((all) => ({ ...all, ...some })); };
  return {
    values,
    /** For fields that depend on each other. */
    change,
    field: (name: K): FieldState => ({
      value: values[name],
      problem: tried ? problems[name] : undefined,
      change: (value) => { change({ [name]: value } as Partial<Record<K, string>>); },
    }),
    /** Whether everything can be sent. Shows what is wrong if not. */
    ready: () => {
      setTried(true);
      return Object.values(problems).every((problem) => problem === undefined);
    },
  };
}

function Problem({ id, children }: { id: string; children: string }) {
  return <p className="problem" id={id}><span aria-hidden="true">✕</span> {children}</p>;
}

function Labelled({ label, optional, hint, problem, children }: {
  label: string;
  optional: boolean;
  hint: ReactNode;
  problem: string | undefined;
  children: (attributes: { id: string; "aria-describedby": string | undefined; "aria-invalid": true | undefined }) => ReactNode;
}) {
  const id = useId();
  const described = [hint ? `${id}-hint` : "", problem ? `${id}-problem` : ""].filter(Boolean).join(" ");
  return (
    <div className="field">
      <label htmlFor={id}>{label}{optional && <span className="optional"> (optional)</span>}</label>
      {hint && <p className="hint" id={`${id}-hint`}>{hint}</p>}
      {children({ id, "aria-describedby": described || undefined, "aria-invalid": problem ? true : undefined })}
      {problem && <Problem id={`${id}-problem`}>{problem}</Problem>}
    </div>
  );
}

type Common = { label: string; of: FieldState; hint?: ReactNode; optional?: boolean };

export function TextField({ label, of, hint, optional = false, lines = 1 }: Common & { lines?: number }) {
  return (
    <Labelled label={label} optional={optional} hint={hint} problem={of.problem}>
      {(attributes) => lines > 1
        ? <textarea {...attributes} rows={lines} value={of.value} onChange={(e) => { of.change(e.target.value); }} />
        : (
          <input
            {...attributes} type="text" autoComplete="off" required={!optional}
            value={of.value} onChange={(e) => { of.change(e.target.value); }}
          />
        )}
    </Labelled>
  );
}

/** `unset` is what the empty choice means. */
export function SelectField({ label, of, hint, optional = false, unset, options }: Common & {
  unset: string;
  options: { value: string; label: string }[];
}) {
  return (
    <Labelled label={label} optional={optional} hint={hint} problem={of.problem}>
      {(attributes) => (
        <select {...attributes} required={!optional} value={of.value} onChange={(e) => { of.change(e.target.value); }}>
          <option value="">{unset}</option>
          {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
        </select>
      )}
    </Labelled>
  );
}

/** A statement to confirm. It is confirmed only while the field holds exactly this `value`. */
export function CheckField({ of, value, children }: { of: FieldState; value: string; children: ReactNode }) {
  const id = useId();
  return (
    <div className="field">
      <label className="confirm">
        <input
          type="checkbox" required checked={of.value === value}
          aria-invalid={of.problem ? true : undefined} aria-describedby={of.problem ? `${id}-problem` : undefined}
          onChange={(e) => { of.change(e.target.checked ? value : ""); }}
        />
        <span>{children}</span>
      </label>
      {of.problem && <Problem id={`${id}-problem`}>{of.problem}</Problem>}
    </div>
  );
}

/**
 * Sends nothing by itself: `onSubmit` checks the fields and hands over the intent. While `blocked`
 * says why nothing can be sent, or an outcome is open, nothing can be.
 */
export function IntentForm({ label, action, intent, blocked, onSubmit, children }: {
  label: string;
  action: string;
  intent: Intent<never, unknown>["state"];
  blocked: string | undefined;
  onSubmit: () => void;
  children: ReactNode;
}) {
  const form = useRef<HTMLFormElement>(null);
  const [attempts, setAttempts] = useState(0);
  // After the problems of this attempt are in the page.
  useEffect(() => {
    if (attempts > 0) form.current?.querySelector<HTMLElement>("[aria-invalid=true]")?.focus();
  }, [attempts]);
  const open = isOpen({ state: intent });
  return (
    <form
      ref={form}
      className="intent"
      aria-label={label}
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        if (open || blocked !== undefined) return;
        setAttempts((n) => n + 1);
        onSubmit();
      }}
    >
      <fieldset disabled={open}>
        {children}
        <button type="submit" className="primary" disabled={blocked !== undefined}>
          {intent === "pending" ? "Sending…" : action}
        </button>
        {blocked !== undefined && !open && <p className="hint">{blocked}</p>}
      </fieldset>
    </form>
  );
}

/** Said by every form whose records were not read since the last outcome. */
export const NOT_CURRENT = "The records are being read. Nothing can be sent until they have been.";
/** Whether it may still be recorded, so that nothing that depends on it can follow yet. */
export const isOpen = ({ state }: { state: Intent<never, unknown>["state"] }) => state === "pending" || state === "unknown";

/** A record that was not there before and has exactly what was sent. */
export type Match = { id: string; label: string; open: () => void };

/**
 * What became of an intent. It stays in view while the record moves on, so `done` may say only what
 * happened, and never what the record is now. It gets the focus, because the button that sent it may be gone.
 */
export function Outcome<B, T>({ of, what, done, current, matches = [], found, bad = false, onRepeat, onDismiss }: {
  of: Intent<B, T>;
  /** Such as "The project". */
  what: string;
  done: (value: T) => ReactNode;
  /** Whether the records were read again since. */
  current: boolean;
  /** For a request that creates a record: the ones it could have created. */
  matches?: Match[];
  /** For a request that changes one: what the records say about it now. */
  found?: string;
  /** Whether what was recorded is bad news, such as a proposal that is invalid. */
  bad?: boolean;
  onRepeat: () => void;
  onDismiss: () => void;
}) {
  const { refresh } = useContext(RefreshContext);
  const box = useRef<HTMLDivElement>(null);
  const before = useRef(of.state);
  useEffect(() => {
    const wasPending = before.current === "pending";
    before.current = of.state;
    if (!wasPending || of.state === "pending") return;
    // Not if the person has gone on to something else.
    const active = document.activeElement;
    if (!active || active === document.body || active.closest("form.intent, .outcome-of")) box.current?.focus();
  }, [of.state]);
  if (of.state === "idle") return null;
  return (
    <div className="outcome-of" ref={box} tabIndex={-1}>
      {of.state === "pending" && <p role="status" className="loading">Sending. Nothing else can be sent here until the API answers.</p>}
      {of.state === "refused" && <Failure title={`${what} was not recorded.`} error={of.error} />}
      {of.state === "done" && (
        <div role="status" className={bad ? "recorded withheld" : "recorded"}>
          {done(of.value)}
          {of.replayed && <p>The API had already recorded it, and repeated its first answer. Nothing was recorded twice.</p>}
        </div>
      )}
      {of.state === "unknown" && (
        <Failure title={`It is not known whether ${what.charAt(0).toLowerCase() + what.slice(1)} was recorded.`} error={of.error}>
          <p>
            {!current && "The records have not been read again yet. "}
            {current && found}
            {current && found === undefined && matches.length === 0 && "The records were read again and do not have it. It could still arrive. "}
            {current && matches.length > 0 && "The records were read again. This one is new and has what was sent: "}
          </p>
          {current && matches.length > 0 && (
            <ul>
              {matches.map((match) => (
                <li key={match.id}>
                  <button type="button" onClick={() => { onDismiss(); match.open(); }}>Open {match.label}</button>{" "}
                  <code>{match.id}</code>
                </li>
              ))}
            </ul>
          )}
          <p>
            Sending the same request again is safe once the records have been read. It keeps its key, and the API acts
            only once on a key.
          </p>
          <div className="actions">
            <button type="button" disabled={!current} onClick={onRepeat}>Send the same request again</button>
            {!current && <button type="button" onClick={refresh}>Read the records again</button>}
            <button type="button" disabled={!current} onClick={onDismiss}>Stop following it</button>
          </div>
        </Failure>
      )}
    </div>
  );
}
