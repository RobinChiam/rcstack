# Research brief for preserve trailing characters when comparing installed link targets

## Goal

A dangling skill link ending in a newline was reported as correct because the readback lost the final byte.

## Grounded Facts

- The relevant logic is in `adapters/install.sh:457`. A dangling skill link ending in a newline was reported as correct because the readback lost the final byte.
- The link-newline fixture reproduced this behavior on the audit base. Do not print a keep action for a dangling link with a trailing newline.

## Constraints

DEC-001 and DEC-010 require a verified source, isolated destinations, collision checks before mutation and a read-only preview.

## Open Questions

Refuse ambiguous existing links or repair them when the skill destination is otherwise owned?

## Recommended Approach

Compare complete link contents without deleting trailing line breaks. Use an unambiguous read boundary for both harness and CLI checks. Command substitution discards a run of trailing newlines whether or not they belong to the filename.
