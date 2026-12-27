# Research brief for check complete parent segments in runtime containment

## Goal

A child directory named ..sandbox was classified as outside the target. Initialization put task state in the target tree.

## Grounded Facts

- The relevant operation is in `scripts/rc-state.mjs:170`. A child directory named ..sandbox was classified as outside the target. Initialization put task state in the target tree.
- The dot_directory fixture reproduced the behavior on the audit base. Reject a direct or nested two-dot-prefixed child before creating the runtime.

## Constraints

DEC-005 excludes the target and all descendants from runtime storage.

## Open Questions

Approve segment-aware containment for ordinary two-dot-prefixed directory names?

## Recommended Approach

Distinguish a complete parent component from a name merely starting with two dots. Check resolved existing ancestors and the intended missing suffix before any mkdir. A string prefix test mistakes valid child names for traversal.
