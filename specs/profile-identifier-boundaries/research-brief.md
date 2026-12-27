# Research brief for detect embedded provider identifiers in profile options

## Goal

A synthetic UUID was rejected alone but accepted after an underscore prefix.

## Grounded Facts

- The relevant operation is in `scripts/verify.mjs:342`. A synthetic UUID was rejected alone but accepted after an underscore prefix.
- The provider-id fixture reproduced the behavior on the audit base. Reject the same synthetic identifier after underscore and punctuation prefixes, including nested options.

## Constraints

DEC-011 prohibits machine-specific provider identifiers in portable profiles.

## Open Questions

Should embedded canonical UUID sequences always fail, including inside longer free-form values?

## Recommended Approach

Apply boundaries based on the identifier alphabet and inspect relevant option values and keys consistently. Use synthetic tokens in tests. A word boundary treats underscore as part of a word and misses the embedded identifier.
