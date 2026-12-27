// SPDX-License-Identifier: Apache-2.0
// The form of the two decisions that are recorded here: about a configuration, and about a plan.
import { type ReactNode, useState } from "react";

import { CheckField, IntentForm, isOpen, SelectField, TextField, textProblem, useFields } from "./forms";
import { LOCAL } from "./ui";

/**
 * Asks for a decision, and for a confirmation that names the decision, the record and the
 * digest. It is gone as soon as one of the three changes, and does not come back with it.
 */
export function DecisionForm<D extends string>({ about, record, digest, choices, sent, intent, blocked, last, onSubmit }: {
  /** Such as "configuration". */
  about: string;
  record: { label: string; id: string };
  digest: string;
  /** What each decision is called, and what it does and does not do. */
  choices: Record<D, { label: string; effect: ReactNode }>;
  /** The decision that `intent` is about, if it is one about this record. */
  sent: { decision: D; comment: string | null | undefined } | undefined;
  intent: Parameters<typeof isOpen>[0]["state"];
  blocked: string | undefined;
  /** What a decision ends. */
  last: string;
  onSubmit: (decision: D, comment: { comment?: string }) => void;
}) {
  const inView = `${record.id} ${digest}`;
  const confirmation = (decision: string) => `${decision} ${inView}`;
  const open = isOpen({ state: intent }) ? sent : undefined;
  const { values, field, change, ready } = useFields(
    {
      // After a refusal the decision has to be made again. Only the words are kept.
      decision: open?.decision ?? "",
      confirmed: open ? confirmation(open.decision) : "",
      comment: sent?.comment ?? "",
    },
    ({ decision, comment, confirmed }) => ({
      decision: decision ? undefined : "Choose a decision.",
      comment: textProblem(comment, "text"),
      confirmed: decision && confirmed !== confirmation(decision) ? "Confirm what you reviewed." : undefined,
    }),
  );
  const [reviewed, setReviewed] = useState(inView);
  if (reviewed !== inView) {
    setReviewed(inView);
    change({ confirmed: "" });
  }
  const all = Object.keys(choices) as D[];
  const chosen = all.find((decision) => decision === values.decision);
  const title = about.charAt(0).toUpperCase() + about.slice(1);
  return (
    <IntentForm
      label={`Decision about the ${about}`}
      action={chosen ? `${choices[chosen].label} this ${about}` : "Record the decision"}
      intent={intent}
      blocked={blocked}
      onSubmit={() => {
        if (ready() && chosen) onSubmit(chosen, values.comment.trim() ? { comment: values.comment } : {});
      }}
    >
      <h4>Decision about the {about}</h4>
      <p className="local">
        <strong>{LOCAL}.</strong> The API records the decision under its own local label. Nobody signs in, and nobody
        is verified.
      </p>
      <SelectField
        label="Decision" unset="Choose a decision"
        of={{ ...field("decision"), change: (decision) => { change({ decision, confirmed: "" }); } }}
        options={all.map((value) => ({ value, label: choices[value].label }))}
      />
      {chosen && choices[chosen].effect}
      <TextField label="Comment" of={field("comment")} optional lines={2} hint="Kept word for word with the decision." />
      {chosen && (
        <CheckField of={field("confirmed")} value={confirmation(chosen)}>
          I reviewed this {about} and want to <strong>{chosen}</strong> it.<br />
          {record.label} <code>{record.id}</code><br />
          {title} SHA-256 <code>{digest}</code>
        </CheckField>
      )}
      <p className="hint">{last}</p>
    </IntentForm>
  );
}
