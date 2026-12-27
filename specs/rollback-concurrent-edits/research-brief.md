# Research brief for preserve a concurrent profile edit during recovery

## Goal

A normal edit after the pre-restore backup but before rename disappeared from both the live profile and its backups.

## Grounded Facts

- The relevant logic is in `adapters/rcstack.sh:994`. A normal edit after the pre-restore backup but before rename disappeared from both the live profile and its backups.
- The race fixture reproduced this behavior on the audit base. Schedule a second save after backup. The edit must remain current or appear in a named recovery copy.

## Constraints

DEC-026 and DEC-027 require consistent read-only diagnostics, safe profile recovery and removal limited to owned links.

## Open Questions

Should a concurrent save abort recovery or retain a separate copy of the displaced edit? What guarantee is required on platforms without exchange?

## Recommended Approach

Preserve the displaced version or detect a conflict before replacement. Coordinate overlapping writers and define a recoverable fallback for platforms without an atomic exchange operation. An earlier backup and a final file-type check cannot detect a newer edit to the same target.
