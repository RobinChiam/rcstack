# Research brief for publish only complete state records

## Goal

A short write silently removed a blocker and allowed review.

## Grounded Facts

- The state writer ignores the returned count at scripts/rc-state.mjs:555. A 1024-byte limit truncated a 1040-byte record.
- The independent reproduction used disposable local inputs and a separate control.

## Constraints

Retain the documented command outputs, offline operation and the existing repository boundaries.

## Open Questions

Approve rejecting a short write before any shadow history or counter change?

## Recommended Approach

Require the complete UTF-8 payload before rename. Abort on zero progress or error and remove the incomplete temporary file. Leaving the current behavior in place preserves the reproduced inconsistency.
