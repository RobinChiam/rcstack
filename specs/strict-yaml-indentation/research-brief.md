# Research brief for require literal spaces for yaml indentation

## Goal

Two nonbreaking spaces were accepted as structural indentation in the strict YAML subset.

## Grounded Facts

- The relevant operation is in `scripts/verify.mjs:535`. Two nonbreaking spaces were accepted as structural indentation in the strict YAML subset.
- The yaml-indent fixture reproduced the behavior on the audit base. Reject nonbreaking whitespace at a mapping or sequence indentation boundary.

## Constraints

Section 3.1 requires two-space indentation.

## Open Questions

Approve strict indentation rejection while preserving non-ASCII content inside strings?

## Recommended Approach

Count literal ASCII spaces at indentation boundaries and reject unsupported leading whitespace with a line diagnostic. Do not rewrite quoted content. General Unicode whitespace tests hide visually ambiguous indentation.
