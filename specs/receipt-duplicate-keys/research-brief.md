# Research brief for require unambiguous json receipt fields

## Goal

A JSON receipt with two different exit codes was admitted when the last code was zero. Reversing the fields produced rejection.

## Grounded Facts

- The relevant operation is in `scripts/rc-receipt.mjs:183`. A JSON receipt with two different exit codes was admitted when the last code was zero. Reversing the fields produced rejection.
- The duplicate fixture reproduced the behavior on the audit base. Both orders of conflicting exit codes or counts fail from a file and from stdin.

## Constraints

The 11-field receipt and DEC-053 reject malformed and contradictory evidence.

## Open Questions

Approve strict duplicate-key rejection for JSON receipts, matching audit and YAML behavior?

## Recommended Approach

Apply the duplicate-key check already used for audit JSON to valid JSON receipts before interpreting the fields, including escaped key spellings. Preserve the strict YAML route. Keeping the last value silently discards contradictory command evidence.
