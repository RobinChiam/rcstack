# Research brief for respect opening fence length and type in document scans

## Goal

A shorter nested fence ended an example early and exposed a false section heading and reference.

## Grounded Facts

- The relevant operation is in `scripts/verify.mjs:784`. A shorter nested fence ended an example early and exposed a false section heading and reference.
- The fence fixture reproduced the behavior on the audit base. The nested example contributes neither a heading nor a path reference.

## Constraints

Section 5.1 expects heading and reference scans to agree about examples.

## Open Questions

Approve matching closing fences of the same kind and at least the original length?

## Recommended Approach

Track the opening delimiter and minimum closing length consistently across the section and reference scanners. Toggling inside-code state on any fence treats nested sample code as live instructions.
