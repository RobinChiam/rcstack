# Research brief for reserve private release staging files

## Goal

A temporary output name already linked to an unrelated fixture file redirected a copy and changed its permissions from 0600 to 0755.

## Grounded Facts

- The relevant logic is in `adapters/build-release.sh:258`. A temporary output name already linked to an unrelated fixture file redirected a copy and changed its permissions from 0600 to 0755.
- The staging fixture reproduced this behavior on the audit base. A preexisting staging entry cannot modify the linked sample or change its mode.

## Constraints

DEC-023 binds release assets to the tagged source and its verified digest. The builder must keep generated files outside the source.

## Open Questions

Approve private staging under a validated output directory with refusal of collisions?

## Recommended Approach

Create unpredictable, exclusive staging objects in the validated output filesystem and keep temporary cleanup scoped to those objects. Check the final payload types before publication. A predictable name based only on the process ID is neither an exclusive reservation nor proof of ownership.
