# Research brief for preserve significant whitespace in git paths

## Goal

A target whose name ends in a space inherited the neighboring directory’s HEAD and status.

## Grounded Facts

- The relevant operation is in `scripts/rc-state.mjs:202`. A target whose name ends in a space inherited the neighboring directory’s HEAD and status.
- The trailing_space fixture reproduced the behavior on the audit base. Select the intended HEAD for neighboring app and app-with-space repositories, or refuse an ambiguous input.

## Constraints

DEC-005 requires decisions on the selected Git repository.

## Open Questions

Should unsupported control characters produce an explicit path error?

## Recommended Approach

Remove only the Git output terminator for paths. Preserve leading and trailing filename whitespace and reject paths that cannot be represented safely. Trimming the entire output can name a different valid repository.
