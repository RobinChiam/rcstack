# Research brief for reject impossible directory and link combinations in preflight

## Goal

A dry run reported success when a required directory doubled as a planned link, or when a file or dangling ancestor blocked directory creation.

## Grounded Facts

- The relevant logic is in `adapters/install.sh:207`. A dry run reported success when a required directory doubled as a planned link, or when a file or dangling ancestor blocked directory creation.
- The ancestor conflict fixture reproduced this behavior on the audit base. Reject a CLI or skill link that must become a directory, and reject an unusable existing ancestor.

## Constraints

DEC-001 and DEC-010 require a verified source, isolated destinations, collision checks before mutation and a read-only preview.

## Open Questions

Approve rejection of conflicting destination graphs, including configurations with no existing final path?

## Recommended Approach

Check planned parent directories against required link and file leaves, and inspect existing ancestors before staging. Individual leaf checks do not account for another planned destination occupying an ancestor.
