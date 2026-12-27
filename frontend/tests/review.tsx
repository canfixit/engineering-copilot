// SPDX-License-Identifier: Apache-2.0
// Opens Review & Execute on the recorded workflow and finds its parts.
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import type { Case, Project, Proposal, Template } from "../src/api/client";
import { App } from "../src/components/App";
import { bodyOf, LIST, type Override, serve, withWorkflow } from "./api";

export const PROJECT = bodyOf("project") as Project;
export const EMPTY_PROJECT = bodyOf("emptyProject") as Project;
export const CASE = bodyOf("case") as Case;
export const EMPTY_CASE = bodyOf("emptyCase") as Case;
export const DRAFT = bodyOf("draft") as Proposal;
export const APPROVED = bodyOf("approve-approved") as Proposal;
export const INVALID = bodyOf("validate-invalid") as Proposal;
export const TEMPLATES = `/templates${LIST}`;
export const PROJECTS = `/projects${LIST}`;
export const CASES = `/cases${LIST}`;
export const proposalsOf = (caseId: string) => `/proposals?case_id=${caseId}&limit=100&offset=0`;

type List<T> = { status: number; body: { items: T[]; total: number } };
const listIn = <T,>(answers: Record<string, Override>, path: string) => answers[path] as List<T>;
/** The API has recorded one more. */
export function add(answers: Record<string, Override>, path: string, item: unknown): void {
  const { body } = listIn<unknown>(answers, path);
  body.items.push(item);
  body.total += 1;
}
export const template = (answers: Record<string, Override>) => {
  const [found] = listIn<Template>(answers, TEMPLATES).body.items;
  if (!found) throw new Error("No recorded template");
  return found;
};

export const address = (steps: { project?: string; workflow_case?: string; proposal?: string; execution?: string } = {}) =>
  `?${new URLSearchParams({ view: "review", ...steps })}`;
export const atCase = address({ project: PROJECT.id, workflow_case: CASE.id });
export const atEmptyCase = address({ project: PROJECT.id, workflow_case: EMPTY_CASE.id });

/** `answers` can be changed while the test runs, as the records behind the API do. */
export function open(search = address(), answers = withWorkflow()) {
  window.history.replaceState(null, "", `/${search}`);
  const requests = serve(answers);
  render(<App />);
  return { requests, answers };
}

export const region = async (name: string) => within(await screen.findByRole("region", { name }));
export const form = async (name: string) => within(await screen.findByRole("form", { name }));
/** Open one of the two forms that are folded away. */
export async function unfold(step: "Project" | "Case") {
  const part = await region(step);
  await userEvent.click(await part.findByText(`New ${step.toLowerCase()}`));
  return form(`New ${step.toLowerCase()}`);
}
