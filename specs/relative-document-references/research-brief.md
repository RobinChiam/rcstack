# Research brief for validate explicitly relative references to owned paths

## Goal

The extractor ignored a missing owned reference with a leading current-directory component while recognizing the bare form.

## Grounded Facts

- The relevant operation is in `scripts/verify.mjs:849`. The extractor ignored a missing owned reference with a leading current-directory component while recognizing the bare form.
- The dot-refs fixture reproduced the behavior on the audit base. The two equivalent spellings yield the same owned paths and missing-path failure.

## Constraints

The full verifier requires owned cross-references to resolve.

## Open Questions

Which Markdown contexts should be treated as literal paths as opposed to example text?

## Recommended Approach

Normalize a leading current-directory component for otherwise recognized owned references before extracting them. Preserve containment and ignore custom workspace names. Ignoring every dotted prefix treats two equivalent references differently.
