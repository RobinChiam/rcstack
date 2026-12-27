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

A record read from history sets evidence aside instead of failing when only its names are refused. The optional JSON field
`stale_evidence` holds `open`, `reason`, `achieved_assurance` (the original credit), `audit` (the
whole original record) and `refused_contributors`. Then:

- `audit` is null, `achieved_assurance` is at most A1, `historical_assurance` keeps the original level
  unless an older one is there, and an undecided gap disclosure ends.
- While `open`, a derived blocker names the reviewer and the reason. It stops `AWAITING_REVIEW` and
  `SHIPPED` in every phase, also after new commits. Only an admitted audit of the whole task clears it.
- Refused contributor names leave the roster but stay on record. A reviewer that may be the same name is
  not accepted for the task. The rules decide nothing about a name they refuse, so it is compared here:
  - Case, accents, invisible characters and compatibility forms are ignored.
  - In a word with plain letters a remaining foreign character matches any one character. A word without
    plain letters matches only itself and letters that look like its own.
  - Names match when all words of one are in the other, or the joined words are equal, and one version
    begins with the other. A name without a version stands for every version.
  - A plain, complete spelling must also pass the ordinary overlap check.
- A recorded slice finding keeps its effect whatever its names are; it can only hold a task back.

`show` and `reconcile` report this in JSON and on stderr and write nothing. The next successful
transition stores the field. Every other defect stays corrupt: broken JSON, an audit or `stale_evidence`
with missing, extra or invalid fields, another range, a degraded task with an audit, and credit without one.

The authors of the audit must be those of the task, one by one. This is settled before any name is judged,
by the equality of DEC-057, never by the broader overlap check. That equality decides nothing about a
character outside ASCII. The plain part of two names is therefore compared by it, and their other letters
and digits must be the same. A missing or extra author, or a repeated one in place of another, is corrupt.

## Non-Overlapping File Slices

| Slice | Owns | Depends on | Capability |
| :--- | :--- | :--- | :--- |
| S1 loader | `scripts/rc-state.mjs`, `tests/rc-state.test.mjs` | none | `security_builder` |

## Failure Modes

- An adverse audit vanishes together with its refused reviewer. It is set aside open, so it holds.
- A damaged record passes as an old one. Its shape, range and authors are checked before its names.
- A foreign author hides behind a repeated or an accented one. Every author needs a partner of its own.
- One refused name shuts out every reviewer. It is never handed to the identity rules as it is.
- The allowance leaks into new records. It applies only to text read from history; candidates are strict.
- A refused author returns as the reviewer. The names stay on record, also after a fresh audit.

## Acceptance Criteria

- [ ] `show`, `reconcile`, `transition` and `close --abandon` work, at A1 or below, with the reason.
- [ ] Review, shipping and `rcstack gate` refuse until a fresh audit of the whole task is admitted.
- [ ] Reads and failed commits leave the original bytes; a SHIPPED task still closes.

## Verification Plan

- Mechanical: `node scripts/verify.mjs`, `bash adapters/install.sh --dry-run`
- Behavioral and hardened: `node --test tests/rc-state.test.mjs tests/rc-cli.test.mjs`
