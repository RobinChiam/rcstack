# Research brief for validate expanded release paths before normalization

## Goal

A relative output from a directory containing a line break was truncated to a sibling path. A temporary unrelated installer was overwritten.

## Grounded Facts

- The relevant logic is in `adapters/build-release.sh:81`. A relative output from a directory containing a line break was truncated to a sibling path. A temporary unrelated installer was overwritten.
- The newline fixture reproduced this behavior on the audit base. An expanded newline path must fail before publication or honor the entire requested destination.

## Constraints

DEC-023 binds release assets to the tagged source and its verified digest. The builder must keep generated files outside the source.

## Open Questions

Reject all expanded paths containing line breaks rather than supporting them as filenames?

## Recommended Approach

Check fully expanded path components before line-oriented processing. Reject unsupported control characters in both the supplied and derived path, preserving ordinary spaces. Validating the argument text alone misses invalid characters contributed by the working directory.
