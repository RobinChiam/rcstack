# Research brief for reject invalid schema roots before checking dependent documents

## Goal

A null telemetry schema skipped playbook alignment and passed slice 2. A null profile schema printed a pass before a later internal error.

## Grounded Facts

- The relevant operation is in `scripts/verify.mjs:1511`. A null telemetry schema skipped playbook alignment and passed slice 2. A null profile schema printed a pass before a later internal error.
- The null and bad-schema-shape fixture reproduced the behavior on the audit base. Null telemetry and profile schemas both fail before use and neither receives a success label.

## Constraints

Section 5.1 requires usable schemas and aligned telemetry playbooks.

## Open Questions

Approve explicit schema-shape failures for null, scalar and array roots?

## Recommended Approach

Distinguish a successful parse from a usable schema object. Require a supported root, emit a failed schema diagnostic and skip only checks whose prerequisite already failed. Testing the truthiness of a parsed value can silently omit mandatory validation.
