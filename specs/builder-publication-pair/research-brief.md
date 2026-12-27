# Research brief for prevent partial or mixed release asset pairs

## Goal

Two overlapping builds succeeded but left a mismatched installer and archive. A separate failure on the second move replaced the prior archive and left a staged executable.

## Grounded Facts

- The relevant logic is in `adapters/build-release.sh:264`. Two overlapping builds succeeded but left a mismatched installer and archive. A separate failure on the second move replaced the prior archive and left a staged executable.
- The pair-race and partial fixture reproduced this behavior on the audit base. Concurrent builds must produce one coherent pair or reject the contending writer. A failed second move must preserve earlier assets.

## Constraints

DEC-023 binds release assets to the tagged source and its verified digest. The builder must keep generated files outside the source.

## Open Questions

Should an occupied release directory be immutable, or should rebuilding a previously generated pair support transactional replacement?

## Recommended Approach

Serialize publication per destination, preflight the pair together, verify the installed pin against the actual output and restore the prior pair on a failed second step. Scope cleanup to owned files. Two independent atomic renames do not publish a consistent pair when publishers interleave.
