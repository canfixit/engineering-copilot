// SPDX-License-Identifier: Apache-2.0
// The optional assistant of docs/adr/0003-advisory-copilot.md, next to the form for a new proposal.
// It reads one written request and can put what that states into the form. It sends, saves, checks
// and decides nothing, and nothing it was told outlives a change of the page.
import { createContext, useContext, useEffect, useRef, useState } from "react";

import type { Case } from "../api/client";
import type { Field as Name, Outcome, Provider } from "../copilot/contract";
import { offline } from "../copilot/offline";
import { ask, type Offer, offerOf, requestProblem, transferOf } from "../copilot/validate";
import { useMoves } from "../selection";
import { type Choice, type Understood, written } from "../template";
import { RefreshContext } from "../useResource";
import { CheckField, TextField } from "./forms";
import { Badge, Empty, Hash, Table, type Tone } from "./ui";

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

export function Assistant({ understood, ...shared }: Shared & { understood: Understood }) {
  const { version } = useContext(RefreshContext);
  const moves = useMoves();
  const [open, setOpen] = useState(false);
  const [asked, setAsked] = useState<string | null>(null);
  const offer = offerOf(shared.item.id, understood);
  const context = "problem" in offer ? "" : `${version} ${moves} ${offer.pin}`;
  return (
    <details
      className="assistant" aria-label="Request assistant" open={open}
      onToggle={(event) => { setOpen(event.currentTarget.open); setAsked(null); }}
    >
      <summary>Request assistant (optional) · <strong>Offline · advisory</strong></summary>
      {open && ("problem" in offer ? <Empty>{offer.problem}</Empty> : (
        // Another context starts with nothing of the last: no words, no answer, and nothing on its way.
        <Request
          key={context} {...shared} offer={offer} discarded={asked !== null && asked !== context}
          onAsked={(waiting) => { setAsked(waiting ? context : null); }}
        />
      ))}
    </details>
  );
}

function Request({ offer, discarded, onAsked, ...shared }: Shared & {
  offer: Offer;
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
    void ask(provider, text, offer, controller.signal).then((outcome) => {
      if (running.current === controller) setAnswer(outcome);
    });
  };
  const use = (suggestion: Suggestion) => {
    const chosen = transferOf(offer.choices, suggestion.parameters);
    if (chosen) shared.onUse(chosen);
    setAnswer(chosen ? { kind: "used" } : { kind: "unavailable", cause: "stale" });
    onAsked(false);
    status.current?.focus(); // The button that had it is gone.
  };
  const shown: Answer = answer.kind === "idle" && discarded ? { kind: "unavailable", cause: "stale" } : answer;
  return (
    <>
      <p>
        Write which values you want, with their units. Only what you state exactly is suggested, for you to compare with
        the form below. It is not checked by the API, and it is no engineering advice.
      </p>
      <p className="hint">
        Provider: {provider?.name ?? "none is available"}. What you write here stays in the memory of this page until
        something changes or you close this. It is not sent or stored. A draft that you save later records the choices
        of the form and your original request there, and nothing from here.
      </p>
      <TextField
        label="Request for the assistant" lines={2} hint="Such as: 5 degrees at 30 m/s"
        of={{ value: text, problem: tried ? requestProblem(text) : undefined, change }}
      />
      <div className="actions">
        <button type="button" className="secondary" disabled={answer.kind === "reading"} onClick={interpret}>Read the request</button>
        <button type="button" className="secondary" onClick={() => { change(""); }}>Clear</button>
      </div>
      <div role="status" ref={status} tabIndex={-1}><Said of={shown} choices={offer.choices} /></div>
      {answer.kind === "suggest" && <Preview {...shared} of={answer} offer={offer} text={text} onUse={() => { use(answer); }} />}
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
function said(of: Exclude<Answer, { kind: "idle" } | { kind: "reading" }>, choices: Choice[]): [Tone, string, string] {
  if (of.kind === "suggest") return ["warn", "Unvalidated suggestion", "Compare it with the form. Nothing has changed yet."];
  if (of.kind === "used")
    return ["info", "Put in the form", "The choices are in the form below. Nothing was saved or checked. Look at them, then save the draft yourself."];
  if (of.kind === "unavailable") return ["bad", "Unavailable", `${FAILED[of.cause]} ${ANYTHING}`];
  if (of.kind === "explain")
    return ["info", "A question about records", `Only values can be read here. Inspect and Compare show what was recorded. ${ANYTHING}`];
  const choice = choices.find(({ name }) => name === of.field);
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

function Said({ of, choices }: { of: Answer; choices: Choice[] }) {
  if (of.kind === "idle") return null;
  if (of.kind === "reading") return <p className="loading">Reading the request…</p>;
  const [tone, title, text] = said(of, choices);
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
