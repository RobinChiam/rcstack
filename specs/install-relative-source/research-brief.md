# Research brief for make source discovery independent of the caller directory search path

## Goal

A relative dry-run invocation failed in a valid checkout with CDPATH enabled. The source path contained two lines.

## Grounded Facts

- The relevant logic is in `adapters/install.sh:146`. A relative dry-run invocation failed in a valid checkout with CDPATH enabled. The source path contained two lines.
- The cdpath-dot fixture reproduced this behavior on the audit base. The same relative invocation succeeds with CDPATH empty, set to a dot, or pointing at another directory.

## Constraints

DEC-001 and DEC-010 require a verified source, isolated destinations, collision checks before mutation and a read-only preview.

## Open Questions

Approve isolating CDPATH for portable installer path resolution?

## Recommended Approach

Disable directory-search path effects in source discovery and any helper that captures a physical directory. Keep the calling process environment unchanged. Capturing both directory-search output and pwd can create a path that names no directory.
