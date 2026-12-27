# Investigation of invalid consensus identities

## Goal

Count only meaningful participants and reviewers in consensus records.

## Grounded Facts

- At the parent revision the tokenizer stopped stripping effort labels while one remained (`scripts/rc-log.mjs:34`). Contributor count and reviewer separation then treat the remaining value as a participant (`scripts/rc-log.mjs:95`).
- The logger admitted a panel with two actual names and punctuation as a third member. An effort word alone also filled a seat and punctuation alone qualified as a reviewer. The CLI regression exercises all three inputs (`tests/rc-log.test.mjs:915`).

## Constraints

DEC-035 and DEC-037 mandate distinct consensus contributors, one independent reviewer when audited, and a preserved degraded exception.

## Open Questions

The full suite exercises activation. The operator must separately authorize those fixture operations before the full gate can run.

## Recommended Approach

Reject a consensus contributor or reviewer whose identity has no tokens after recognized effort suffixes are removed. Use this same rule throughout the consensus event. Retaining a final effort marker permits one real participant and two effort settings to appear as a complete panel.
