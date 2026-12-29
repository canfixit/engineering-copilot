# Technical debt

Known and not blocking. Each has a reason to wait. Decisions that block something are in
[the reviews](reviews/STATUS.md).

## Gateway of the assistant

From [ADR 0005](adr/0005-responses-gateway.md), 29 December 2026.

- **CI does not run `scripts/test-gateway.sh`.** It needs a job of its own, or a step in the job of the
  workbench.
- **Positions are asked of the model.** Version 1 wants UTF-16 positions, which models count badly. A wrong
  one is refused, so this costs usefulness and not safety. Quotes that the gateway looks up would be
  more robust, and need another version of the schema. Measure it first, with an approved live evaluation.
- **The prompt repeats the rules of `grammar.ts` in words.** Nothing checks that they still agree.
- **`gpt-5.4-mini` is an alias.** The provider can point it to another snapshot. Pin one before a live
  evaluation, so that its result means something.
- **A reasoning item is refused**, as ADR 0003 says about extra items. With effort `none` there should be
  none. If a live answer has one, every request fails, and the rule needs a decision.
- **The count of attempts is lost with a restart.** The spending limit at the provider has to hold.
- **`scripts/web.sh up` and `scripts/copilot.sh` share a project.** The first takes the workbench off the
  gateway's network and leaves the gateway running. `scripts/copilot.sh stop` removes it.
- **`AGENTS.md` and `docs/roadmap.md` say that there is no AI**, and `AGENTS.md` does not list the gateway as an
  exception to offline containers.
