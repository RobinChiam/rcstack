# Research brief for preserve earlier recovery copies

## Goal

Recovering another uncommitted state file silently replaced the prior orphan copy.

## Grounded Facts

- The relevant operation is in `scripts/rc-state.mjs:762`. Recovering another uncommitted state file silently replaced the prior orphan copy.
- The orphan_preservation fixture reproduced the behavior on the audit base. A second recovery preserves both original sets of bytes or fails before touching either.

## Constraints

DEC-005 gives history precedence and the writer’s recovery contract promises to set uncommitted bytes aside.

## Open Questions

Approve unique suffixes for subsequent recovery copies?

## Recommended Approach

Choose an unused orphan name without replacing an existing file. Retain the historical first-choice name when available. A single fixed backup name loses the first recovery copy.
