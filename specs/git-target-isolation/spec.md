# Bind Git operations to the selected repository

Tier 3 design, signed off in DEC-103 and implemented under DEC-112.

## Problem Statement

An inherited Git index or worktree can redirect a shadow commit into the target or cause the gate to validate a different checkout.

## Non-Goals

No machine activation, changes to target repositories, new dependencies or changes to existing history. Keep the change within the boundary below.

## Data Shapes & Interfaces

Keep current flags, receipt shape, state keys and command output. Derive a fresh child environment using the verifier's exclusion list and review repository-local object lookup variables. Never mutate the parent process or Git configuration. Keep linked worktrees working.

State script part, DEC-112: the child environment drops the variables that select a git directory, work
tree, common directory, index, object store, alternates, namespace, search ceiling, prefix, shallow
file or replacement namespace. An inherited temporary index is ignored, not refused, so hooks keep
working and the target is judged by its ordinary index. Replace refs and grafts are ignored too. The
receipt, CLI and verifier parts land separately, under their own decisions.

## Non-Overlapping File Slices

| Work | Files | Depends on | Capability |
| --- | --- | --- | --- |
| Proposal | `specs/git-target-isolation/**` | Confirmed reproduction | architect_blueprint |
| Contract and decision | `specs/initialization-build/spec.md`, `docs/decisions.md` | Human sign-off | security_builder |
| Regression and behavior | `tests/rc-state.test.mjs`, `tests/rc-receipt.test.mjs`, `tests/rc-cli.test.mjs`, `tests/verify.test.mjs`, `scripts/rc-state.mjs`, `scripts/rc-receipt.mjs`, `scripts/rc-cli.mjs`, `scripts/verify.mjs` | Approved contract | security_builder |

## Failure Modes

- A hook selects a foreign index. Neither shadow commands nor cleanup may stage or remove paths there.
- A clean sibling shares commits with the dirty target. Admission must inspect the named checkout and fail even when the commit is present in both.
- An invocation may deliberately use a temporary index. Document how the selected policy handles it.

## Acceptance Criteria

1. The target index, working files and refs remain byte-identical after shadow init, transition, failure recovery and close.
2. Explicit gate and receipt modes reject the dirty target under each relevant variable, separately and together. A clean named target still works under the selected policy.
3. Repeat on a linked worktree and with a separate shadow repository. The verifier retains its existing isolation and ignore behavior.

## Verification Plan

Run two synthetic repositories with identical history, vary their working status and independently bind each Git variable. Compare index bytes and Git object visibility in the target and shadow before and after every command. Extend only the named suites and record failing and passing results. Run `node scripts/verify.mjs`, `node --test tests/*.test.mjs` and `bash adapters/install.sh --dry-run` when authorized. The full suite includes fixture promotions that are outside this audit's authorization. A fresh cross-family review must cover the full verified range with zero open Blockers and Majors.

## Implementation Note

The receipt part strips the variables in the one git helper of `scripts/rc-receipt.mjs`; the state,
gate and verifier parts land separately. Beyond the variables named above, the shallow file, the
implicit work tree and the replace ref base are dropped too. An invocation that sets a temporary index
is judged by the ordinary index of the named checkout. Identity and configuration variables pass through.
