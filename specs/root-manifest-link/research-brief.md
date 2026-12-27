# Research brief for reject a linked dependency manifest without reading its target

## Goal

A root dependency manifest failed as a regular file but passed when linked to the same bytes.

## Grounded Facts

- The relevant operation is in `scripts/verify.mjs:1428`. A root dependency manifest failed as a regular file but passed when linked to the same bytes.
- The package-link fixture reproduced the behavior on the audit base. Linked and nonregular manifests fail without reading outside bytes.

## Constraints

DEC-007 and the repository root exception for dependency checks still forbid npm dependencies.

## Open Questions

Approve reserving manifest entry types under the otherwise open root?

## Recommended Approach

Validate the manifest entry type before reading it. If present, require a regular file and refuse links, pipes and directories. Treating an unsafe existing manifest as absent drops a required check.
