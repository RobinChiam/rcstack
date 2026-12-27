# Research brief for reject unsupported characters after directory expansion

## Goal

A relative target expanded below a directory containing a newline lost its suffix, and dry-run inspected the wrong location for collisions.

## Grounded Facts

- adapters/install.sh:99–110,136–148 checks the original input before expanding it.
- A relative target expanded below a directory containing a newline lost its suffix, and dry-run inspected the wrong location for collisions.

## Constraints

Preserve prior supported inputs, the source boundary and the deterministic verification contract.

## Open Questions

Approve rejection of an implicit working directory containing a newline when a relative destination is requested?

## Recommended Approach

Reject newlines in each expanded absolute path before any line-oriented normalization or collision checks. Retaining the current interpretation leaves the observed discrepancy unresolved.
