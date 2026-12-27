# Research brief for retain review restrictions through a suspension

## Goal

Suspending a task in review let an evidence change go through on resume despite direct rejection.

## Grounded Facts

- The relevant operation is in `scripts/rc-state.mjs:993`. Suspending a task in review let an evidence change go through on resume despite direct rejection.
- The blocked_review fixture reproduced the behavior on the audit base. An attempted evidence change during or on return from suspension must be rejected without advancing the review revision.

## Constraints

DEC-009 forbids routing around verification through BLOCKED.

## Open Questions

How should changed work resume from a review suspension without weakening the return-only transition?

## Recommended Approach

When suspended from review, apply the same restrictions to in-place and resume changes as in review. Define recovery through execution for changed work before re-verification. Checking only the literal current phase drops the restrictions while suspended.
