# Technical debt

Known and not blocking. Each has a reason to wait. Decisions that block something are in
[the reviews](reviews/STATUS.md).

## Gateway of the assistant

From [ADR 0005](adr/0005-responses-gateway.md) and its use in the page, 29 December 2026.

- **A model cannot read more than the grammar.** ADR 0003 accepts only an answer that equals what the page reads itself,
  so the OpenAI assistant can never do better than the offline one. That is safe, but there is little reason to pay for it.
  Decide after a live evaluation whether another version of the contract should let a person confirm more.
- **The page shows the fixed instructions only by description.** The words of a request are shown exactly. The instructions
  and the answer format are in `gateway/src/openai.js`, and a test compares only the model and the limits.
- **The page learns only from an answer whether a gateway runs.** There is no request that asks, as ADR 0005 wants. So it
  also asks for the confirmation where nothing or the test gateway would answer.
- **`scripts/copilot.sh` serves only the built workbench.** `scripts/test-browser.sh assistant` covers the development server.
- **CI does not run `scripts/test-gateway.sh` or `scripts/test-browser.sh assistant`.** It needs a job of its own, or a step in the job of the
  workbench.
- **Positions are asked of the model.** Version 1 wants UTF-16 positions, which models count badly. A wrong
  one is refused, so this costs usefulness and not safety. Quotes that the gateway looks up would be
  more robust, and need another version of the schema. Measure it first, with an approved live evaluation.
- **The prompt repeats the rules of `grammar.ts` in words.** Nothing checks that they still agree.
- **`gpt-5.4-mini` is an alias.** The provider can point it to another snapshot. Pin one before a live
  evaluation, so that its result means something.
- **A reasoning item is refused**, as ADR 0003 says about extra items. With effort `none` there should be
  none. If a live answer has one, every request fails, and the rule needs a decision.
- **Only the sender holds the path and the method** of a [live request](adr/0007-live-sender.md#what-the-relay-cannot-do). A relay that
  checks them would see the credential.
- **The page cannot use the live gateway yet.** It has to send `"mode":"live"` with a step, and take receipts in that mode.
- **OpenAI seems to call `truncation` deprecated.** Leaving it out changes the three approved hashes, so it needs a new review.
- **OpenAI rehearsal can be chosen where nothing answers it**, because the page cannot ask what runs.
- **`scripts/web.sh up` and `scripts/copilot.sh` share a project.** The first takes the workbench off the
  gateway's network and leaves the gateway running. `scripts/copilot.sh stop` removes it.
- **`AGENTS.md` and `docs/roadmap.md` say that there is no AI**, and `AGENTS.md` does not list the gateway as an
  exception to offline containers.

## Checks that depend on a quiet computer

- **`scripts/test-workflow.sh` can count reads of the page before.** `assisted` in `frontend/tests/browser/workflow.ts` starts to
  record without waiting until the new case has been read. Seen once, through the development server, next to another
  browser suite. It should wait for `settled` first.
- **`frontend/tests/copilot.evidence.test.ts` can pass its limit of 20 seconds** for one test if something else keeps the
  processors busy. Run `scripts/test-frontend.sh` alone.
