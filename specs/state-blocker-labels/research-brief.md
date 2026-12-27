# Research brief for keep user blockers separate from internal suspension markers

## Goal

A user blocker beginning with the internal suspension label remained listed while the task reached SHIPPED.

## Grounded Facts

- The relevant operation is in `scripts/rc-state.mjs:420`. A user blocker beginning with the internal suspension label remained listed while the task reached SHIPPED.
- The blocker_prefix fixture reproduced the behavior on the audit base. Reject review or reject the ambiguous input while preserving a valid user blocker until explicit resolution.

## Constraints

DEC-009 and DEC-055 forbid shipping with an unresolved blocker.

## Open Questions

Should previously committed ambiguous labels require explicit resolution rather than being discarded on resume?

## Recommended Approach

Reserve the internal tag for an actual transition to BLOCKED. Reject ambiguous new input or escape it reversibly, and count all blockers outside that phase. Classifying arbitrary free text by a prefix can erase unresolved work on resume or skip it at the review gate.
