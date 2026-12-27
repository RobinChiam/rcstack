# Research brief for fail closed on unreadable owned files and directories

## Goal

Removing read access from a malformed decisions file or the root directory converted validation failures to success.

## Grounded Facts

- The relevant operation is in `scripts/verify.mjs:1170`. Removing read access from a malformed decisions file or the root directory converted validation failures to success.
- The skip-read and skip-list fixture reproduced the behavior on the audit base. An unreadable decisions file and unlistable root cannot yield PASS.

## Constraints

DEC-014, DEC-015 and DEC-021 require real owned documents and boundaries while leaving custom roots alone.

## Open Questions

Approve treating an inconclusive read or traversal as verification failure for required inputs?

## Recommended Approach

Distinguish a missing optional input from inspection failure. Collect an actionable failure on unreadable required inputs and owned directory listings. Avoid extra reads of custom root entries. An empty list or null value on every filesystem error hides files and skips required checks.
