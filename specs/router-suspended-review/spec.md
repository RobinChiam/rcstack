# State where a suspended review may return

## Problem Statement

`scripts/rc-state.mjs` lets a task that was suspended in `AWAITING_REVIEW` return to `EXECUTING` as
well as to review (DEC-111). The router skill still says that `BLOCKED` returns only to the phase it
left. An agent that follows it takes changed work back to review, where its evidence cannot be renewed,
instead of taking the step the script offers.

## Non-Goals

- Any change to the state script, its transitions or its messages.
- Other wording of the router, the diagram included.

## Data Shapes & Interfaces

One sentence in step 5 of `skills/rc-router/SKILL.md`: `BLOCKED` returns only to the phase it left; a
task suspended from `AWAITING_REVIEW` may instead return to `EXECUTING`.

## Non-Overlapping File Slices

| Slice | Owns | Depends on | Capability |
| :--- | :--- | :--- | :--- |
| S1 wording | `skills/rc-router/SKILL.md`, `tests/verify.test.mjs`, `specs/router-suspended-review/**` | — | `security_builder` |

## Failure Modes

- The sentence promises more than the script accepts → every return was tried from all seven phases that can be blocked.
- The rule is repeated elsewhere without its exception → the test refuses the old sentence.

## Acceptance Criteria

- [ ] The sentence names the one exception and no other.
- [ ] The Tier 3 escalation step, which relies on the exception, is unchanged.

## Verification Plan

- Command: `node scripts/verify.mjs`, `node --test tests/*.test.mjs`, `bash adapters/install.sh --dry-run`
- Behavioral: suspend a throwaway task in each of them and try all eight targets.
- Hardened: the old sentence without its exception fails the test.
