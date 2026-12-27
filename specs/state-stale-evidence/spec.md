# Keep a task readable when its stored evidence no longer validates

Tier 3 design, signed off in DEC-103 and implemented under DEC-127.

## Problem Statement

Every load of a task checks its stored audit with the current reviewer identity rules. When those
rules are tightened, a task that was recorded correctly under the older ones fails with
`CORRUPT_STATE` in every command, `close --abandon` included, and nothing can move it on.

## Non-Goals

- Accepting any new evidence that the current rules refuse. Admission is unchanged.
- Rewriting history, or reading a record that cannot be parsed at all.

## Data Shapes & Interfaces

A record read from history sets refused evidence aside instead of failing. The optional JSON field
`stale_evidence` holds `open`, `reason`, `achieved_assurance` (the original credit), `audit` (the
whole original record) and `refused_contributors`. Then:

- `audit` is null, `achieved_assurance` is at most A1, `historical_assurance` keeps the original level
  unless an older one is there, and an undecided gap disclosure ends.
- While `open`, a derived blocker names the reviewer and the reason. It stops `AWAITING_REVIEW` and
  `SHIPPED` in every phase, also after new commits. Only an admitted audit of the whole task clears it.
- Refused contributor names leave the roster but stay on record. No reviewer whose name holds every
  word and number of a refused name, or the reverse, is accepted for the task.
- A recorded slice finding keeps its effect whatever its names are; it can only hold a task back.

`show` and `reconcile` report this in JSON and on stderr and write nothing. The next successful
transition stores the field. Broken JSON, wrong shapes and credit without an audit stay corrupt.

## Non-Overlapping File Slices

| Slice | Owns | Depends on | Capability |
| :--- | :--- | :--- | :--- |
| S1 loader | `scripts/rc-state.mjs`, `tests/rc-state.test.mjs` | none | `security_builder` |

## Failure Modes

- An adverse audit vanishes together with its refused reviewer. It is set aside open, so it holds.
- The allowance leaks into new records. It applies only to text read from history; candidates are strict.
- A refused author returns as the reviewer. The names stay on record, also after a fresh audit.

## Acceptance Criteria

- [ ] `show`, `reconcile`, `transition` and `close --abandon` work, at A1 or below, with the reason.
- [ ] Review, shipping and `rcstack gate` refuse until a fresh audit of the whole task is admitted.
- [ ] Reads and failed commits leave the original bytes; a SHIPPED task still closes.

## Verification Plan

- Mechanical: `node scripts/verify.mjs`, `bash adapters/install.sh --dry-run`
- Behavioral and hardened: `node --test tests/rc-state.test.mjs tests/rc-cli.test.mjs`
