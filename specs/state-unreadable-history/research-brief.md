# Research brief for distinguish empty and unreadable shadow history

## Goal

A missing commit object was treated as an idle repository. The next write orphaned the last known task file.

## Grounded Facts

- The relevant operation is in `scripts/rc-state.mjs:736`. A missing commit object was treated as an idle repository. The next write orphaned the last known task file.
- The broken_history fixture reproduced the behavior on the audit base. A missing referenced commit fails inspection and transition without renaming the working state.

## Constraints

DEC-005 makes the last shadow commit authoritative and forbids relying on an uncommitted file.

## Open Questions

May reconciliation return a nonzero diagnostic for broken history even when ordinary idle branches remain successful?

## Recommended Approach

Distinguish a genuinely unborn reference from an unreadable referenced commit. Treat missing Git objects and unexpected inspection failures as errors before any recovery. A failed commit lookup alone cannot prove the shadow repository has never had a commit.
