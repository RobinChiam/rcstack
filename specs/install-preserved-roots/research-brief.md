# Research brief for keep preserved data out of the replacement distribution

## Goal

The dry run reported zero collisions when the replacement distribution contained source, harness home or data reached through a profile or runtime alias. No promotion was attempted.

## Grounded Facts

- The relevant logic is in `adapters/install.sh:150`. The dry run reported zero collisions when the replacement distribution contained source, harness home or data reached through a profile or runtime alias. No promotion was attempted.
- The source, home, profile and runtime overlap fixture reproduced this behavior on the audit base. All four overlapping plans fail before staging, preserving the source and existing data.

## Constraints

DEC-001 and DEC-010 require a verified source, isolated destinations, collision checks before mutation and a read-only preview.

## Open Questions

Should any overlap between a replacement and a preserved root block promotion, including deliberate aliases?

## Recommended Approach

Reject a planned distribution equal to or containing the physical source, home, runtime or profiles. Resolve existing parents and verify the identities again before a swap. Checking only whether the destination is below the source misses the opposite direction and aliases into the replacement.
