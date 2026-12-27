# Validate receipts against the real commits

## Problem Statement

Git substitutes objects named by `refs/replace/*` and rewrites parents from `.git/info/grafts`. The
receipt gate ran git with both enabled. One local ref made it diff a substitute commit and admit, at
A3, a head whose real diff also changes an unlisted file outside `--allowed-paths`. Push, fetch and
an ordinary clone deliver the real commit, not the substitute.

## Non-Goals

- No change to `scripts/rc-state.mjs`, `scripts/rc-cli.mjs` or the release builder; each needs its own fix.
- No defense against other local tampering with the object database, the index or the git executable.
- No removal or reporting of replace refs or grafts, and no change to the receipt format.

## Data Shapes & Interfaces

The single git helper in `scripts/rc-receipt.mjs` passes `--no-replace-objects` and sets
`GIT_GRAFT_FILE` to an empty value. Flags, output fields and exit statuses are unchanged.

## Non-Overlapping File Slices

| Slice | Owns | Depends on | Capability |
| :--- | :--- | :--- | :--- |
| S1 gate and spec | `scripts/rc-receipt.mjs`, `tests/rc-receipt.test.mjs`, `specs/receipt-real-commits/**` | — | `security_builder` |

## Failure Modes

- A replace ref on the head or base hides a changed file → the real objects are compared.
- A graft invents ancestry between unrelated commits → the graft file is not read.
- A repository uses replace refs for its own reasons → a receipt describing the real commits still passes.

## Acceptance Criteria

- [ ] A receipt hiding a changed file is `REJECTED` with a replace ref on either the head or the base.
- [ ] A base that is an ancestor of the head only through a graft is `REJECTED`.
- [ ] A receipt that lists the real diff is `ADMITTED` at its earned level beside replace refs and grafts.

## Verification Plan

- Command: `node scripts/verify.mjs`
- Behavioral: `node --test tests/rc-receipt.test.mjs tests/rc-cli.test.mjs tests/rc-state.test.mjs`
- Mechanical: `bash adapters/install.sh --dry-run`
- Hardened: the base substitution, forged ancestry and honest receipt cases above, at A3.
