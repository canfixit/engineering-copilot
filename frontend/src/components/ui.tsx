// SPDX-License-Identifier: Apache-2.0
// Small building blocks shared by the panels.
import { type KeyboardEvent, type ReactNode, useContext, useId, useRef } from "react";

import type { ApiError, Run } from "../api/client";
import { at, exact, MISSING, rounded, textAt } from "../format";
import { RefreshContext, type Resource } from "../useResource";

export type Tone = "neutral" | "info" | "good" | "warn" | "bad";
const MARK: Record<Tone, string> = { neutral: "○", info: "●", good: "✓", warn: "!", bad: "✕" };

/** Colour is never the only sign: each tone has its own mark, and the text says it all. */
export function Badge({ tone, children }: { tone: Tone; children: ReactNode }) {
  return (
    <span className={`badge ${tone}`}>
      <span aria-hidden="true">{MARK[tone]}</span> {children}
    </span>
  );
}

const ORIGIN: Record<Run["origin"], string> = {
  archived: "Archived",
  executed: "Executed",
  synthetic: "Synthetic",
};
export function OriginBadge({ origin }: { origin: Run["origin"] }) {
  return <span className={`origin ${origin}`}>{ORIGIN[origin]}</span>;
}

export function Panel({ title, anchor, children }: {
  title: string;
  anchor?: string;
  children: ReactNode;
}) {
  const id = useId();
  return (
    <section className="panel" id={anchor} aria-labelledby={id}>
      <h2 id={id}>{title}</h2>
      {children}
    </section>
  );
}

/** Whoever uses this computer is the reviewer. Shown wherever a decision is made or listed. */
export const LOCAL = "Local development · unauthenticated";

export function Empty({ children }: { children: ReactNode }) {
  return <p className="empty">{children}</p>;
}

/** One detail of an error, such as a field that the API refused and why. */
function detail(of: unknown): string {
  const [message, where] = [textAt(of, "message"), at(of, "location")];
  if (message === null) return JSON.stringify(of);
  return Array.isArray(where) ? `${where.join(".")}: ${message}` : message;
}

export function Failure({ title, error, children }: { title: string; error: ApiError; children?: ReactNode }) {
  return (
    <div className="error" role="alert">
      <strong>{title}</strong>
      <p>{error.message}</p>
      <p className="code">{error.code}</p>
      {error.details.length > 0 && (
        <ul className="reasons">{error.details.map((of, i) => <li key={i}>{detail(of)}</li>)}</ul>
      )}
      {children}
    </div>
  );
}

/** Shows what is known about a resource. Nothing stands in for data that is missing. */
export function Loaded<T>({ of, what, title, idle, children }: {
  of: Resource<T>;
  what: string;
  /** Instead of "Could not load" and what. */
  title?: string;
  idle?: ReactNode;
  children: (value: T) => ReactNode;
}) {
  const { refresh } = useContext(RefreshContext);
  switch (of.state) {
    case "idle":
      return idle ? <Empty>{idle}</Empty> : null;
    case "loading":
      return <p className="loading" role="status">Loading {what}…</p>;
    case "error":
      return (
        <Failure title={title ?? `Could not load ${what}.`} error={of.error}>
          <button type="button" onClick={refresh}>Try again</button>
        </Failure>
      );
    case "ready":
      return children(of.value);
  }
}

export function Table({ caption, head, children }: { caption: ReactNode; head: string[]; children: ReactNode }) {
  return (
    <table>
      <caption>{caption}</caption>
      <thead><tr>{head.map((h) => <th key={h} scope="col">{h}</th>)}</tr></thead>
      <tbody>{children}</tbody>
    </table>
  );
}

export function Fields({ children }: { children: ReactNode }) {
  return <dl className="fields">{children}</dl>;
}

export function Field({ label, children }: { label: string; children: ReactNode }) {
  const missing = children === null || children === undefined;
  return (
    <div>
      <dt>{label}</dt>
      <dd className={missing ? "missing" : undefined}>{missing ? MISSING : children}</dd>
    </div>
  );
}

/** A formatted number, with its exponent raised. Copied or read aloud, it keeps the "^". */
export function Digits({ children }: { children: string }) {
  const [base, exponent] = children.split("^");
  if (exponent === undefined) return <>{base}</>;
  return <span className="digits">{base}<span className="hidden">^</span><sup>{exponent}</sup></span>;
}

/** Degrees follow the number directly. Other units have a space. */
const suffix = (unit?: string) => (unit === undefined ? "" : unit === "°" ? unit : ` ${unit}`);

/** A computed value, rounded for reading. The exact one is in the tooltip. */
export function Value({ of, unit }: { of: number | null; unit?: string }) {
  if (of === null) return <span className="missing">{MISSING}</span>;
  return <span className="number" title={String(of)}><Digits>{rounded(of)}</Digits>{suffix(unit)}</span>;
}

/** An input or a limit, exactly as stated. */
export function Stated({ value, unit }: { value: number; unit?: string }) {
  return <span className="number"><Digits>{exact(value)}</Digits>{suffix(unit)}</span>;
}

/** A checksum, shortened for the eye and complete for copying from the tooltip. */
export function Hash({ value }: { value: string | null }) {
  if (value === null) return <span className="missing">{MISSING}</span>;
  const digits = value.replace(/^sha256:/, "");
  return <code className="hash" title={value}>{digits.slice(0, 12)}…</code>;
}

export type Tab = { id: string; label: string; content: () => ReactNode };
export function Tabs({ label, tabs, active, onChange, open, extra }: {
  label: string;
  tabs: Tab[];
  active: string;
  onChange: (id: string) => void;
  open: boolean;
  extra: ReactNode;
}) {
  const base = useId();
  const list = useRef<HTMLDivElement>(null);
  const move = (event: KeyboardEvent) => {
    const index = tabs.findIndex((t) => t.id === active);
    const target = { ArrowRight: index + 1, ArrowLeft: index - 1, Home: 0, End: tabs.length - 1 }[event.key];
    const next = target === undefined ? undefined : tabs[(target + tabs.length) % tabs.length];
    if (!next) return;
    event.preventDefault();
    onChange(next.id);
    list.current?.querySelector<HTMLElement>(`[data-tab="${next.id}"]`)?.focus();
  };
  const current = tabs.find((t) => t.id === active);
  return (
    <>
      <div className="tabbar">
        <div className="tabs" role="tablist" aria-label={label} ref={list} onKeyDown={move}>
          {tabs.map((tab) => (
            <button
              key={tab.id}
              type="button"
              role="tab"
              data-tab={tab.id}
              id={`${base}-${tab.id}`}
              aria-selected={tab.id === active}
              aria-controls={`${base}-panel`}
              tabIndex={tab.id === active ? 0 : -1}
              onClick={() => { onChange(tab.id); }}
            >
              {tab.label}
            </button>
          ))}
        </div>
        {extra}
      </div>
      <div
        hidden={!open}
        className="tabpanel"
        role="tabpanel"
        id={`${base}-panel`}
        aria-labelledby={`${base}-${active}`}
        tabIndex={0}
      >
        {current?.content()}
      </div>
    </>
  );
}
