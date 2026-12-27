# Research brief for require independent audit inputs outside the target tree

## Goal

An ignored audit named ..audit.json inside the repository earned A3 even though an ordinary in-tree audit was refused.

## Grounded Facts

- The relevant operation is in `scripts/rc-receipt.mjs:87`. An ignored audit named ..audit.json inside the repository earned A3 even though an ordinary in-tree audit was refused.
- The inside fixture reproduced the behavior on the audit base. Reject both an ignored ..proof.json and a nested ..history/document.json within the target.

## Constraints

DEC-053 and the deterministic enforcement spec require the audit file to be outside the target repository.

## Open Questions

Approve the same segment-based containment rule for the target, common Git directory and linked worktree metadata?

## Recommended Approach

Test for a parent path component, including a separator when more components follow. Apply the containment rule to every lexical and physical root before and after opening the file. A two-dot prefix can also be part of a normal child filename.
