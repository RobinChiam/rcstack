# Research brief for preserve links resolving outside the selected distribution

## Goal

A harness link containing a parent component was removed even though its target was outside the selected distribution. A second spelling of the same target was preserved.

## Grounded Facts

- The relevant logic is in `adapters/rcstack.sh:1064`. A harness link containing a parent component was removed even though its target was outside the selected distribution. A second spelling of the same target was preserved.
- The uninstall fixture reproduced this behavior on the audit base. Both synthetic links to the same unrelated file survive preview and actual fixture cleanup.

## Constraints

DEC-026 and DEC-027 require consistent read-only diagnostics, safe profile recovery and removal limited to owned links.

## Open Questions

May removal be limited to the exact 26 expected targets, or should all links resolving anywhere inside the selected distribution remain eligible?

## Recommended Approach

Check complete targets against owned paths using a path-aware policy and reject ambiguous escapes. Recheck the link itself before any removal. Preserve nonlinks and external targets. Matching the beginning of the raw link text does not establish where the path resolves.
