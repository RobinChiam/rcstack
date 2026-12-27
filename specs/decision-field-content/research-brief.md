# Research brief for require meaningful values in every decision field

## Goal

Closing bold punctuation supplied the only nonempty characters for required decision fields, and the malformed decision passed.

## Grounded Facts

- The relevant operation is in `scripts/verify.mjs:1349`. Closing bold punctuation supplied the only nonempty characters for required decision fields, and the malformed decision passed.
- The empty-field fixture reproduced the behavior on the audit base. Reject each individually empty field, including the currently accepted bold-label form.

## Constraints

Section 4.7 and DEC-021 require five meaningful fields per decision.

## Open Questions

Allow multiline values starting on the following indented line, or require same-line content?

## Recommended Approach

Recognize the label and closing markup separately from the field content. Validate a nonempty value for each supported label form without scanning the next field as content. An optional bold marker followed by a non-space match can backtrack into the marker itself.
