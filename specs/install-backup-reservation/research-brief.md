# Research brief for reserve a unique backup before profile synchronization

## Goal

A sync preview selected the name of an existing backup. The audit kept both files intact and did not run promotion.

## Grounded Facts

- The relevant logic is in `adapters/install.sh:382`. A sync preview selected the name of an existing backup. The audit kept both files intact and did not run promotion.
- The backup-exists fixture reproduced this behavior on the audit base. Under a fixed clock, the plan refuses the collision or selects an unused name.

## Constraints

DEC-001 and DEC-010 require a verified source, isolated destinations, collision checks before mutation and a read-only preview.

## Open Questions

Approve a numeric suffix for occupied timestamps and deterministic latest-backup selection?

## Recommended Approach

Choose an unused backup name, reserve it exclusively and preserve rollback compatibility with the existing timestamp and optional numeric suffix grammar. Reject an occupied or substituted destination. A timestamp at second resolution can collide with another recovery point.
