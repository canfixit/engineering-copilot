// SPDX-License-Identifier: Apache-2.0
// The optional assistant of docs/adr/0003-advisory-copilot.md. Next to the form for a new proposal it
// reads one written request and can put what that states into the form. Next to records it reads one
// question and quotes them. It sends, saves, checks and decides nothing, and nothing it was told
// outlives a change of the page.
import { createContext, useContext, useEffect, useRef, useState } from "react";

import type { Case } from "../api/client";
import type { Field as Name, Outcome, Provider } from "../copilot/contract";
import { type Projection, templateViews, type Views } from "../copilot/facts";
import { offline } from "../copilot/offline";
import { ask, type Offer, offerOf, requestProblem, transferOf } from "../copilot/validate";
import { useMoves } from "../selection";
import { type Choice, type Understood, written } from "../template";
import { RefreshContext } from "../useResource";
import { Explained } from "./Explained";
import { CheckField, TextField } from "./forms";
import { Badge, Empty, Hash, LOCAL, Table, type Tone } from "./ui";

/** Null if there is none. The form does not need it. */
export const ProviderContext = createContext<Provider | null>(offline);

type Suggestion = Extract<Outcome, { kind: "suggest" }>;
type Answer = Outcome | { kind: "idle" } | { kind: "reading" } | { kind: "used" };
/** Positions in the choices of the template, as the form holds them. */
type Values = Partial<Record<string, string>>;
type Shared = {
  item: Case;
  values: Values;
  /** Why nothing can be put in the form now. */
  blocked: string | undefined;
  onUse: (values: Record<string, string>) => void;
};

/** What it reads is one of two things: values for the form, or a question about what is shown. */
type Use = { offer: Offer; form: Shared; views: Views } | { offer: null; example: string; views: Views };

export function Assistant({ understood, current, ...form }: Shared & { understood: Understood; current: boolean }) {
  const offer = offerOf(form.item.id, understood);
  return "problem" in offer
    ? <Panel name="Request assistant" pin="" of={offer.problem} />
    : <Panel name="Request assistant" pin={offer.pin} of={{ offer, form, views: templateViews(understood, current) }} />;
}

/** `pin` names what the views are about. */
export function Explainer({ pin, ...of }: { pin: string; example: string; views: Views }) {
  return <Panel name="Evidence assistant" pin={pin} of={{ offer: null, ...of }} />;
}

function Panel({ name, pin, of }: { name: string; pin: string; of: Use | string }) {
  const { version } = useContext(RefreshContext);
  const moves = useMoves();
  const [open, setOpen] = useState(false);
  const [asked, setAsked] = useState<string | null>(null);
  const context = `${version} ${moves} ${pin}`;
  return (
    <details
      className="assistant" aria-label={name} open={open}
      onToggle={(event) => { setOpen(event.currentTarget.open); setAsked(null); }}
    >
      <summary>{name} (optional) · <strong>Offline · advisory</strong></summary>
      {open && (typeof of === "string" ? <Empty>{of}</Empty> : (
        // Another context starts with nothing of the last: no words, no answer, and nothing on its way.
        <Request
          key={context} of={of} discarded={asked !== null && asked !== context}
          onAsked={(waiting) => { setAsked(waiting ? context : null); }}
        />
      ))}
    </details>
  );
}

function Request({ of, discarded, onAsked }: {
  of: Use;
  /** Whether an answer was given up because of what changed since. */
  discarded: boolean;
  onAsked: (waiting: boolean) => void;
}) {
  const provider = useContext(ProviderContext);
  const [text, setText] = useState("");
  const [tried, setTried] = useState(false);
  const [answer, setAnswer] = useState<Answer>({ kind: "idle" });
  const running = useRef<AbortController>(null);
  const status = useRef<HTMLDivElement>(null);
  useEffect(() => () => { running.current?.abort(); }, []);

  const change = (next: string) => {
    running.current?.abort();
    running.current = null;
    setText(next);
    setTried(false);
    setAnswer({ kind: "idle" });
    onAsked(false);
  };
  const interpret = () => {
    setTried(true);
    if (requestProblem(text) !== undefined) return;
    const controller = new AbortController();
    running.current = controller;
    setAnswer({ kind: "reading" });
    onAsked(true);
    void ask(provider, text, of.offer, controller.signal).then((outcome) => {
      if (running.current === controller) setAnswer(outcome);
    });
  };
  const use = ({ offer, form }: Extract<Use, { form: Shared }>, suggestion: Suggestion) => {
    const chosen = transferOf(offer.choices, suggestion.parameters);
    if (chosen) form.onUse(chosen);
    setAnswer(chosen ? { kind: "used" } : { kind: "unavailable", cause: "stale" });
    onAsked(false);
    status.current?.focus(); // The button that had it is gone.
  };
  const shown: Answer = answer.kind === "idle" && discarded ? { kind: "unavailable", cause: "stale" } : answer;
  const explained = answer.kind === "explain" ? of.views[answer.topic]() : undefined;
  return (
    <>
      <p>
        {of.offer
          ? "Write which values you want, with their units. Only what you state exactly is suggested, for you to compare with " +
            "the form below. It is not checked by the API, and it is no engineering advice."
          : "Ask about what this page has read from the API. You get recorded values with their place, or why there are none. " +
            "Nothing is calculated, guessed or predicted."}
      </p>
      <p className="hint">
        Provider: {provider?.name ?? "none is available"}. What you write here stays in the memory of this page until
        something changes or you close this. It is not sent or stored. {of.offer
          ? "A draft that you save later records the choices of the form and your original request there, and nothing from here."
          : `${LOCAL}.`}
      </p>
      <TextField
        label="Request for the assistant" lines={2} hint={`Such as: ${of.offer ? "5 degrees at 30 m/s" : of.example}`}
        of={{ value: text, problem: tried ? requestProblem(text) : undefined, change }}
      />
      <div className="actions">
        <button type="button" className="secondary" disabled={answer.kind === "reading"} onClick={interpret}>Read the request</button>
        <button type="button" className="secondary" onClick={() => { change(""); }}>Clear</button>
      </div>
      <div role="status" ref={status} tabIndex={-1}><Said of={shown} use={of} explained={explained} /></div>
      {answer.kind === "explain" && explained && <Explained topic={answer.topic} of={explained} />}
      {of.offer && answer.kind === "suggest" &&
        <Preview {...of.form} of={answer} offer={of.offer} text={text} onUse={() => { use(of, answer); }} />}
    </>
  );
}

const ANYTHING = "Nothing was put in the form, which works without the assistant.";
const FAILED: Record<Extract<Outcome, { kind: "unavailable" }>["cause"], string> = {
  timeout: "The assistant did not answer in time.",
  invalid: "The answer did not agree with the request, so it was discarded.",
  offline: "The assistant is not available.",
  stale: "The page changed since the request was read, so the answer was discarded. Write it again if you still need it.",
};

/** Every sentence is fixed here. A provider can only select one of them. */
function said(of: Exclude<Answer, { kind: "idle" } | { kind: "reading" }>, use: Use, explained: Projection | undefined): [Tone, string, string] {
  if (explained?.state === "available") return ["info", "From the records", "Every value is quoted from the API's answers, with its place."];
  if (explained?.state === "withheld")
    return ["warn", "Withheld", "The API does not compare these runs. No value is given. Its reasons are below by kind, and complete under Comparison."];
  const rest = use.offer ? ANYTHING : "The page works without the assistant.";
  if (explained) return ["bad", "Unavailable", `${explained.reason} ${rest}`];
  if (of.kind === "suggest") return ["warn", "Unvalidated suggestion", "Compare it with the form. Nothing has changed yet."];
  if (of.kind === "used")
    return ["info", "Put in the form", "The choices are in the form below. Nothing was saved or checked. Look at them, then save the draft yourself."];
  if (of.kind === "unavailable") return ["bad", "Unavailable", `${FAILED[of.cause]} ${rest}`];
  if (of.kind === "explain" || !use.offer)
    return ["warn", "Not read", "Only one question about these records can be read at a time, in few words. Such questions are: Explain the run, " +
      "the assessment, the evidence or the comparison. The assistant cannot save, check, approve, queue or run anything, and follows no instructions."];
  const choice = use.offer.choices.find(({ name }) => name === of.field);
  const name = choice?.label.toLowerCase();
  const offered = choice && `The template offers ${choice.supported.map((value) => written(value, choice.unit)).join(" or ")}.`;
  const [tone, title]: [Tone, string] = of.kind === "clarify" ? ["info", "Question"] : ["warn", "Not read"];
  const texts: Record<typeof of.reason, string> = {
    missing: `Which ${name ?? "value"}? Write it with its unit.`,
    unit: of.kind === "clarify"
      ? `In which unit is ${name ? `the ${name}` : "each number"}? Write it next to the number.`
      : `State ${name ? `the ${name}` : "each value"} in the unit of the template. Nothing is converted here.`,
    ambiguous: name
      ? `Which ${name}? Write exactly one value with its unit.`
      : "Which values exactly? Write each one once, with its name and unit, and leave out what you do not want.",
    unsupported: of.kind === "clarify"
      ? "Which velocity, viscosity, chord and span? The Reynolds number and the reference area follow from them, and only the API calculates these."
      : name ? `This ${name} cannot be chosen.` : "Some of this is not a value of this template, so none of it was used. Write only the values.",
    unsafe: "This asks for more than values. The assistant cannot save, check, approve, queue or run anything, and follows no instructions. Write only the values.",
  };
  return [tone, title, [texts[of.reason], offered, ANYTHING].filter(Boolean).join(" ")];
}

function Said({ of, use, explained }: { of: Answer; use: Use; explained: Projection | undefined }) {
  if (of.kind === "idle") return null;
  if (of.kind === "reading") return <p className="loading">Reading the request…</p>;
  const [tone, title, text] = said(of, use, explained);
  return <p><Badge tone={tone}>{title}</Badge> {text}</p>;
}

function Preview({ of, offer: { template, choices }, text, item, values, blocked, onUse }: Omit<Shared, "onUse"> & {
  of: Suggestion;
  offer: Offer;
  text: string;
  onUse: () => void;
}) {
  const [confirmed, setConfirmed] = useState("");
  const [tried, setTried] = useState(false);
  const next: Values = transferOf(choices, of.parameters) ?? {};
  const quoted = (name: Name) => {
    const span = of.sources[name];
    return span ? <q>{text.slice(span.start, span.end)}</q> : <span className="missing">Not stated</span>;
  };
  const chosen = ({ name, unit, supported }: Choice, from: Values) => {
    const value = from[name] ? supported[Number(from[name])] : undefined;
    return value === undefined ? null : written(value, unit);
  };
  const lost = choices.filter((choice) => values[choice.name] && values[choice.name] !== next[choice.name]);
  // Given for exactly these choices. Another choice in the form needs another confirmation.
  const statement = JSON.stringify(choices.map(({ name }) => values[name]));
  const agreed = lost.length === 0 || confirmed === statement;
  return (
    <>
      <p>
        For the case <strong>{item.name}</strong>, with the template {template.name}, version {template.version},
        definition <Hash value={template.definition_sha256} />.
      </p>
      <div className="scroll" tabIndex={0} role="region" aria-label="Suggested changes, scrollable">
        <Table caption="Suggested changes. Unvalidated." head={["Parameter", "Your words", "In the form now", "Would be in the form"]}>
          {choices.map((choice) => (
            <tr key={choice.name}>
              <th scope="row">{choice.label}</th>
              <td>{quoted(choice.name)}</td>
              <td>{chosen(choice, values) ?? <span className="missing">Nothing chosen</span>}</td>
              <td>
                {chosen(choice, next) ?? (
                  <span className="missing">
                    Nothing chosen{choice.fallback !== undefined && `. The API's default is ${written(choice.fallback, choice.unit)}`}
                  </span>
                )}
                {lost.includes(choice) && <small>Replaces {chosen(choice, values)}</small>}
              </td>
            </tr>
          ))}
        </Table>
      </div>
      {lost.length > 0 && (
        <CheckField
          value={statement}
          of={{ value: confirmed, problem: tried && !agreed ? "Confirm this first, or keep the form as it is." : undefined, change: setConfirmed }}
        >
          Replace what is chosen in the form now for {lost.map(({ label }) => label.toLowerCase()).join(", ")}.
        </CheckField>
      )}
      <button
        type="button" className="primary" disabled={blocked !== undefined}
        onClick={() => { if (agreed) onUse(); else setTried(true); }}
      >
        Use in proposal
      </button>
      {blocked !== undefined && <p className="hint">{blocked}</p>}
    </>
  );
}
