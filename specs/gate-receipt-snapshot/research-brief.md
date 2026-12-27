# Investigation of receipt gate consistency

## Goal

Keep the explicit gate from authorizing a checkout that changed during validation.

## Grounded Facts

- The validator checks target cleanliness and allows an ancestor as a slice (`scripts/rc-receipt.mjs:654`). The explicit CLI gate separately reads HEAD after the child exits (`scripts/rc-cli.mjs:580`).
- A clean checkout with an older receipt failed, as did a dirty checkout matching the receipt head. Switching between those snapshots after successful slice admission returned PASS A2. Staging a change on the same head also passed.

## Constraints

DEC-053 requires the explicit CLI gate to cover current HEAD. The Git boundary in §5.3 also requires a clean worktree.

## Open Questions

The full suite exercises activation. The operator must separately authorize those fixture operations before the full gate can run.

## Recommended Approach

Recheck the target revision and cleanliness at the explicit CLI gate after admission. Reject an inconsistent view without carrying over assurance. Checking only the last HEAD can pair a later commit with an earlier clean status.
