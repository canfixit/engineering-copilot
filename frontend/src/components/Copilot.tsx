// SPDX-License-Identifier: Apache-2.0
// The optional assistant of docs/adr/0003-advisory-copilot.md. Next to the form for a new proposal it
// reads one written request and can put what that states into the form. Next to records it reads one
// question and quotes them. It saves, checks and decides nothing, and nothing it was told outlives a
// change of the page. Three of the four assistants send anything: the words of one request, to the gateway of
// docs/adr/0005-responses-gateway.md, after a person has seen and confirmed exactly those. Behind it are made-up answers,
// the rehearsal of docs/adr/0006-rehearsal-sender.md, or OpenAI as docs/adr/0007-live-sender.md allows it.
import { createContext, useContext, useEffect, useId, useRef, useState } from "react";

import type { Case } from "../api/client";
import { type Field as Name, GATEWAY, type Mode, type Outcome, type Provider, STEPS } from "../copilot/contract";
import { type Projection, templateViews, type Views } from "../copilot/facts";
import { offline } from "../copilot/offline";
import { approved, openai, outgoing, rehearsal, synthetic } from "../copilot/openai";
import { ask, type Offer, offerOf, requestProblem, transferOf } from "../copilot/validate";
import { useMoves } from "../selection";
import { type Choice, type Understood, written } from "../template";
import { RefreshContext } from "../useResource";
import { Explained } from "./Explained";
import { CheckField, TextField } from "./forms";
import { Badge, Empty, Hash, LOCAL, Table, type Tone } from "./ui";

/** The offline one. Null if there is none. The form does not need it. */
export const ProviderContext = createContext<Provider | null>(offline);

type Suggestion = Extract<Outcome, { kind: "suggest" }>;
type Answer = Outcome | { kind: "idle" } | { kind: "preview" } | { kind: "reading" } | { kind: "cancelled" } | { kind: "used" };
/** Which assistant reads the request. Offline until a person chooses another one, and again after closing. */
type Which = "offline" | "synthetic" | "rehearsal" | "openai";
const NAMES: Record<Which, string> = { offline: "Offline", synthetic: "Synthetic test", rehearsal: "OpenAI rehearsal", openai: "OpenAI" };
/** Those that take only the approved requests, each of them once, and whose answers are only read. */
type Stepwise = "rehearsal" | "openai";
const isStepwise = (which: Which): which is Stepwise => which === "rehearsal" || which === "openai";
const SERIES: Record<Stepwise, string> = { rehearsal: "rehearsal", openai: "live check" };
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
  const [which, setWhich] = useState<Which>("offline");
  const context = `${version} ${moves} ${pin}`;
  return (
    <details
      className="assistant" aria-label={name} open={open}
      onToggle={(event) => {
        setOpen(event.currentTarget.open);
        setAsked(null);
        if (!event.currentTarget.open) setWhich("offline");
      }}
    >
      <summary>{name} (optional) · <strong>{NAMES[which]} · advisory</strong></summary>
      {open && (typeof of === "string" ? <Empty>{of}</Empty> : (
        // Another context starts with nothing of the last: no words, no answer, and nothing on its way.
        <Request
          key={context} of={of} pin={pin} which={which} onWhich={setWhich} discarded={asked !== null && asked !== context}
          onAsked={(waiting) => { setAsked(waiting ? context : null); }}
        />
      ))}
    </details>
  );
}

/** Each approved request belongs to one place, and is only asked as it was approved. */
const wordsFor = (of: Use, pin: string) => STEPS.filter(({ at }) => at === (of.offer ? "proposal" : pin)).map(({ text }): string => text);

/** Why these words are not an approved request. */
function stepProblem(text: string, words: string[]): string | undefined {
  if (words.length === 0) return "None of the approved requests belongs here.";
  return words.includes(text) ? undefined : `Write exactly: ${words.join(" Or: ")}`;
}

function Request({ of, pin, which, onWhich, discarded, onAsked }: {
  of: Use;
  pin: string;
  which: Which;
  onWhich: (which: Which) => void;
  /** Whether an answer was given up because of what changed since. */
  discarded: boolean;
  onAsked: (waiting: boolean) => void;
}) {
  const local = useContext(ProviderContext);
  const provider = which === "offline" ? local : { synthetic, rehearsal, openai }[which];
  const [text, setText] = useState("");
  const [tried, setTried] = useState(false);
  const [answer, setAnswer] = useState<Answer>({ kind: "idle" });
  /** What the gateway said about the answer. */
  const [mode, setMode] = useState<Mode | null>(null);
  const running = useRef<AbortController>(null);
  const status = useRef<HTMLDivElement>(null);
  const name = useId();
  useEffect(() => () => { running.current?.abort(); }, []);

  const words = wordsFor(of, pin);
  const problem = isStepwise(which) ? stepProblem(text, words) : requestProblem(text);

  /** Gives up whatever is on its way or shown. */
  const stop = (next: Answer) => {
    running.current?.abort();
    running.current = null;
    setAnswer(next);
    setMode(null);
    onAsked(false);
  };
  const change = (next: string) => {
    // An approved request that is given up ends its series, so that is not passed over in silence.
    stop({ kind: isStepwise(which) && running.current ? "cancelled" : "idle" });
    setText(next);
    setTried(false);
  };
  const show = () => {
    setTried(true);
    stop({ kind: problem === undefined ? "preview" : "idle" });
  };
  const interpret = () => {
    setTried(true);
    // One at a time, however fast somebody clicks.
    if (problem !== undefined || running.current) return;
    const controller = new AbortController();
    running.current = controller;
    setAnswer({ kind: "reading" });
    setMode(null);
    onAsked(true);
    void ask(provider, text, of.offer, controller.signal, setMode).then((outcome) => {
      if (running.current !== controller) return;
      running.current = null;
      setAnswer(outcome);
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
      <fieldset className="modes">
        <legend>Which assistant</legend>
        {(["offline", "synthetic", "rehearsal", "openai"] as const).map((one) => (
          <label key={one}>
            <input
              type="radio" name={name} checked={which === one} disabled={isStepwise(which) && answer.kind === "reading"}
              onChange={() => { stop({ kind: "idle" }); onWhich(one); }}
            />
            {one === "offline" || one === "openai" ? `${NAMES[one]} assistant` : NAMES[one]}
          </label>
        ))}
      </fieldset>
      {which === "rehearsal" ? <p className="hint">
        Provider: {rehearsal.name}. This tries the way to OpenAI with three approved requests, in one order and once each. A stand-in
        answers, no model is asked and nothing leaves this computer. If anything goes wrong, the rehearsal ends. {LOCAL}.
      </p> : which === "synthetic" ? <p className="hint">
        Provider: {synthetic.name}. What you write here stays in the memory of this page until you send it. Then your words, and
        nothing else of yours, go to that gateway. No model is asked, and a gateway that could ask OpenAI refuses them. Write only public
        or synthetic text. An answer counts only if it agrees exactly with what this page reads in your words itself. {LOCAL}.
      </p> : which === "openai" ? <p className="hint">
        Provider: {openai.name}. This is the real service, which costs money. Only three approved requests can go, in one order and once
        each. None goes before you have seen all of it, confirmed it and pressed <strong>Send to OpenAI</strong>. It works only while
        somebody runs the live gateway, which needs an approval of its own. No record, result, ID or choice in the form is sent. An answer
        counts only if it agrees exactly with what this page reads in those words itself. If anything goes wrong, nothing more is sent. {LOCAL}.
      </p> : <p className="hint">
        Provider: {provider?.name ?? "none is available"}. What you write here stays in the memory of this page until
        something changes or you close this. It is not sent or stored. {of.offer
          ? "A draft that you save later records the choices of the form and your original request there, and nothing from here."
          : `${LOCAL}.`}
      </p>}
      <TextField
        label="Request for the assistant" lines={2} hint={isStepwise(which)
          ? `Approved here: ${words.join(" Or: ") || "none"}` : `Such as: ${of.offer ? "5 degrees at 30 m/s" : of.example}`}
        of={{ value: text, problem: tried ? problem : undefined, change }}
      />
      <div className="actions">
        {provider?.outbound
          ? <button type="button" className="secondary" disabled={answer.kind === "reading"} onClick={show}>Show what would be sent</button>
          : <button type="button" className="secondary" disabled={answer.kind === "reading"} onClick={interpret}>Read the request</button>}
        {provider?.outbound && answer.kind === "reading" && (
          <button type="button" className="secondary" onClick={() => { stop({ kind: "cancelled" }); status.current?.focus(); }}>Cancel</button>
        )}
        <button type="button" className="secondary" onClick={() => { change(""); }}>Clear</button>
      </div>
      <div role="status" ref={status} tabIndex={-1}>
        <Said of={shown} use={of} explained={explained} which={which} />
        {mode && <Heard mode={mode} />}
      </div>
      {answer.kind === "preview" && provider?.outbound &&
        <Outbound body={provider.outbound(text)} which={which} text={text} onSend={() => { interpret(); status.current?.focus(); }} />}
      {answer.kind === "explain" && explained && <Explained topic={answer.topic} of={explained} />}
      {of.offer && answer.kind === "suggest" &&
        <Preview {...of.form} of={answer} offer={of.offer} text={text} only={isStepwise(which) ? SERIES[which] : undefined} onUse={() => { use(of, answer); }} />}
    </>
  );
}

const ANYTHING = "Nothing was put in the form, which works without the assistant.";
type Cause = Extract<Outcome, { kind: "unavailable" }>["cause"];
const FAILED: Record<Cause, string> = {
  timeout: "The assistant did not answer in time.",
  invalid: "The answer was not valid or did not agree with the request, so it was discarded.",
  offline: "The assistant is not available.",
  stale: "The page changed since the request was read, so the answer was discarded. Write it again if you still need it.",
  disabled: "The gateway to OpenAI is not enabled on this computer.",
  busy: "The gateway is answering another request, so this one was not sent on.",
  spent: "The gateway has sent as many requests as it may until somebody starts it again.",
  refused: "The model refused to answer.",
  another: "The assistant is not available, because another gateway runs than the one that this needs. The request was not sent on.",
  unapproved: "This is not one of the approved requests, so it was not sent on.",
  order: "This is not the next request, or it was already sent. It was not sent again.",
  stopped: "It has stopped, because a request did not end as expected or its record is missing. Nothing more can be sent.",
  unreceived: "The answer arrived, but nothing confirms that its receipt was recorded, so it is not used. Send nothing more.",
};
/** After these it is certain that the request went no further than the gateway. */
const UNSENT: ReadonlySet<Cause> = new Set(["disabled", "busy", "spent", "another", "unapproved", "order"]);
const CHARGED = "The request may have reached OpenAI, and can cost money. Do not send it again. The log of the sender says whether it went.";

function failed(cause: Cause, which: Which): string {
  if (!isStepwise(which)) return FAILED[cause];
  const text = {
    ...FAILED,
    stale: "The page changed before the answer counted, so it was discarded. Nothing more can be sent.",
    stopped: FAILED.stopped.replace("It has", `The ${SERIES[which]} has`),
    unreceived: FAILED.unreceived.replace("more.", `more in this ${SERIES[which]}.`),
  }[cause];
  return which === "openai" && !UNSENT.has(cause) ? `${text} ${CHARGED}` : text;
}

function Heard({ mode }: { mode: Mode }) {
  if (mode === "rehearsal")
    return <p><Badge tone="warn">Synthetic answer</Badge> From the rehearsal, where a stand-in takes the place of OpenAI. No model was asked, and nothing was sent to OpenAI.</p>;
  return mode === "fake"
    ? <p><Badge tone="warn">Synthetic answer</Badge> Made up by the test gateway. No model was asked, and nothing was sent to OpenAI.</p>
    : <p><Badge tone="info">Live gateway</Badge> It is set to ask OpenAI, model {GATEWAY.model}. Every sentence here is written by this page, and none by the model.</p>;
}

/** What sending means with each of them, said before it happens. */
const SENDING: Record<Exclude<Which, "offline">, { tone: Tone; title: string; text: string; to: string; button: string }> = {
  synthetic: {
    tone: "warn", title: "Synthetic test", text: "Nothing leaves this computer. The test gateway makes the answer up.",
    to: "to the test gateway", button: "Send to the test gateway",
  },
  rehearsal: {
    tone: "warn", title: "Synthetic rehearsal", text: "Nothing leaves this computer. A stand-in takes the place of OpenAI, with a made-up credential.",
    to: "in the rehearsal", button: "Send in the rehearsal",
  },
  openai: {
    tone: "info", title: "Actual OpenAI", text: "This leaves this computer for a paid service, and cannot be taken back.",
    to: "to OpenAI", button: "Send to OpenAI",
  },
};
const count = (of: number) => of.toLocaleString("en");

/** Everything that would leave the page, before it does. The confirmation is for one sending of exactly this. */
function Outbound({ body, which, text, onSend }: { body: string; which: Which; text: string; onSend: () => void }) {
  const [confirmed, setConfirmed] = useState("");
  const [tried, setTried] = useState(false);
  if (which === "offline") return null;
  const agreed = confirmed === body;
  const series = isStepwise(which) ? SERIES[which] : undefined;
  const step = series && approved(text);
  const { tone, title, text: meaning, to, button } = SENDING[which];
  return (
    <section aria-label="What would be sent">
      <p><Badge tone={tone}>{title}</Badge> {meaning}</p>
      <p>This page would send exactly this to its gateway, <code>POST {GATEWAY.route}</code>:</p>
      <pre className="verbatim">{body}</pre>
      {step && <>
        <p>
          It is request {step.step} of {STEPS.length}, and goes once. From its number and SHA-256 a sender on this computer
          makes <code>POST {GATEWAY.address}</code> {which === "openai" ? "to OpenAI" : "for the stand-in"} with
          exactly these {count(new TextEncoder().encode(outgoing(text)).length)} bytes, which have that SHA-256:
        </p>
        <pre className="verbatim outgoing" tabIndex={0} role="region" aria-label="Request of the sender, scrollable">{outgoing(text)}</pre>
        <p>
          {which === "openai"
            ? "OpenAI also gets the credential of its account, which this page does not have, technical headers that are the same each time, and " +
              "the public network address of this computer. "
            : "The stand-in also gets the made-up credential and technical headers that are the same each time. "}
          No record, result, ID or choice in the form is in it. The model
          is {GATEWAY.model}, with at most {count(GATEWAY.inputTokens)} input and {count(GATEWAY.outputTokens)} output tokens.
          {which === "openai" && " It asks OpenAI not to store it. OpenAI can still keep it, by default for up to 30 days, to detect abuse. " +
            "A request that fails or is cancelled can cost money too."}
        </p>
        <p>
          When the expected answer is here, this page tells the sender so, with this number, this SHA-256 and a receipt from the answer. That asks
          nobody else, and only it lets the next request go. One that fails, takes too long, is cancelled or whose answer is lost ends
          the {series}.
        </p>
      </>}
      <CheckField
        value={body} of={{ value: confirmed, problem: tried && !agreed ? "Confirm this first, or send nothing." : undefined, change: setConfirmed }}
      >
        This text is public or synthetic, and may be sent {to} once.
      </CheckField>
      <button type="button" className="primary" onClick={() => { if (agreed) onSend(); else setTried(true); }}>{button}</button>
    </section>
  );
}

/** Every sentence is fixed here. A provider can only select one of them. */
function said(
  of: Exclude<Answer, { kind: "idle" } | { kind: "reading" }>, use: Use, explained: Projection | undefined, which: Which,
): [Tone, string, string] {
  if (of.kind === "preview") return ["info", "Not sent", "Read below what would be sent. Then send it, or change it."];
  if (of.kind === "cancelled")
    return ["info", "Cancelled", [
      "The answer will not be used.",
      which === "openai" && "What was already sent cannot be taken back, and can still cost money.",
      isStepwise(which) && `Nothing more can be sent in this ${SERIES[which]}.`,
    ].filter(Boolean).join(" ")];
  if (explained?.state === "available") return ["info", "From the records", "Every value is quoted from the API's answers, with its place."];
  if (explained?.state === "withheld")
    return ["warn", "Withheld", "The API does not compare these runs. No value is given. Its reasons are below by kind, and complete under Comparison."];
  const rest = use.offer ? ANYTHING : "The page works without the assistant.";
  if (explained) return ["bad", "Unavailable", `${explained.reason} ${rest}`];
  if (of.kind === "suggest") return ["warn", "Unvalidated suggestion", "Compare it with the form. Nothing has changed yet."];
  if (of.kind === "used")
    return ["info", "Put in the form", "The choices are in the form below. Nothing was saved or checked. Look at them, then save the draft yourself."];
  if (of.kind === "unavailable") return ["bad", "Unavailable", [
    failed(of.cause, which), rest, which !== "offline" && of.cause !== "stale" && "The offline assistant reads the same words without sending them.",
  ].filter(Boolean).join(" ")];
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

function Said({ of, use, explained, which }: { of: Answer; use: Use; explained: Projection | undefined; which: Which }) {
  if (of.kind === "idle") return null;
  if (of.kind === "reading") return <p className="loading">{which !== "offline" ? "Waiting for the gateway…" : "Reading the request…"}</p>;
  const [tone, title, text] = said(of, use, explained, which);
  return <p><Badge tone={tone}>{title}</Badge> {text}</p>;
}

function Preview({ of, offer: { template, choices }, text, item, values, blocked, only, onUse }: Omit<Shared, "onUse"> & {
  of: Suggestion;
  offer: Offer;
  text: string;
  /** Whose answers are only to be read, if they are. */
  only: string | undefined;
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
      {only ? <p className="hint">A {only} puts nothing in the form.</p> : <>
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
      </>}
    </>
  );
}
