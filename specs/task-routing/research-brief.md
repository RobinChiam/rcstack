# Routing several outcomes from one prompt

## Goal

Let one person request several outcomes without choosing the workflows or assigning models by hand.

## Grounded Facts

- The router currently maps a whole request to one playbook, even though a completed visual can require a handoff (`skills/rc-router/SKILL.md:23`, `skills/rc-router/SKILL.md:147` at v0.3.6).
- Feature research, tests and review already belong to one delivery workflow (`skills/rc-router/playbooks/engineering/feature-build.md:41`). Separate outcomes need different treatment from those phases.
- The CLI accepts an already chosen playbook (`scripts/rc-cli.mjs:197`). The active state belongs to a repository and branch (`scripts/rc-state.mjs:248`), and evidence applies to one base through the current head (`scripts/rc-state.mjs:841`).

## Constraints

Keep one state writer and each playbook's existing approvals and gates (`specs/initialization-build/spec.md:190`). Resolve capabilities on the current device. Keep prompts and runtime metadata out of source control.

## Open Questions

- Does a queue need to survive a change of device? Future user testing can answer this. It does not block a chat plan with ordinary active-task recovery.

## Recommended Approach

Split by independently verifiable outcome. Check dependencies and consequential assumptions before dispatch, pass only relevant evidence forward and verify the user's requested outcomes at the end. Sequential execution reuses existing review boundaries. Concurrent branch writers would need isolation and new integration semantics.

## Routing trials

Use these as dry runs. Compare the route and stopping point with the expected result before executing anything.

| Request or event | Expected result |
| --- | --- |
| Fix the CSV parser and add a regression test. | One `engineering/bug-root-cause` task. Reproduction and verification stay inside the fix. |
| Fix the parser, then give me a separate plain-English explanation of the final diff. | `engineering/bug-root-cause` T2/A2 then `study/tldr-brief` T0/A0. Wait for the fix to clear human review. Summarize the accepted diff. |
| Summarize these notes, then quiz me on them. | `study/tldr-brief` then `study/recall-and-drill` with trusted source notes. No task state. |
| Explain a change, then modify the installer. | The explanation grants no permission to bypass `engineering/security-critical` T3/A3 and human spec sign-off. |
| A provider refuses the first task. | Report the limitation and hold dependents. Do not retry a refusal as an outage or mark the request complete. |
| Resume on another device with a different model catalogue. | Reconcile available state and Git, confirm any missing plan and resolve roles locally. Never infer completion from a proposed route. |
| A provisional research task turns out to require a finished interactive comparison instead of a written report. | Change from `research/research-report` T2/A2 to `engineering/artifact-build` T2/A2. Reload engineering context, check the tier and floor, then resolve models before dispatch. |
