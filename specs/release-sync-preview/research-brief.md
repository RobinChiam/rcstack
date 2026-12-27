# Research brief for show synchronization effects in release previews

## Goal

The rendered preview was identical with and without the profile synchronization flag. The execution path forwards that flag.

## Grounded Facts

- The relevant logic is in `adapters/release-install.sh:100`. The rendered preview was identical with and without the profile synchronization flag. The execution path forwards that flag.
- The sync fixture reproduced this behavior on the audit base. A synchronization preview shows the flag and its effect. Ordinary preview makes no overwrite claim.

## Constraints

DEC-023 and DEC-025 require a pinned verified archive and explicit shipped-profile synchronization.

## Open Questions

Approve identifying the requested overwrite policy in the standalone preview without inspecting live destinations?

## Recommended Approach

Generate the preview and the forwarded arguments from the same selection. State when shipped names may be replaced and custom profiles preserved. A byte-identical preview conceals the difference between preservation and an explicit synchronization request.
