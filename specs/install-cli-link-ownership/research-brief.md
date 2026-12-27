# Research brief for check the actual owner of a cli link before repointing

## Goal

A CLI link spelling that began with the distribution path but resolved outside it was accepted for repointing.

## Grounded Facts

- The relevant logic is in `adapters/install.sh:220`. A CLI link spelling that began with the distribution path but resolved outside it was accepted for repointing.
- The cli-dotdot fixture reproduced this behavior on the audit base. An unrelated target containing parent steps fails before any change.

## Constraints

DEC-001 and DEC-010 require a verified source, isolated destinations, collision checks before mutation and a read-only preview.

## Open Questions

Should an otherwise correct relative link be accepted or conservatively refused?

## Recommended Approach

Require a validated installed target using complete path components and a checked parent. Reject escapes even when the lexical link text begins with the distribution path. A string prefix can include a later parent step that leads to a different tool.
