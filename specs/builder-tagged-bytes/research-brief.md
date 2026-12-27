# Research brief for package the same tagged content independently of local preferences

## Goal

Process-local attribute settings omitted a tracked license and changed line endings. A different tar mode mask changed the digest for the same tag.

## Grounded Facts

- The relevant logic is in `adapters/build-release.sh:188`. Process-local attribute settings omitted a tracked license and changed line endings. A different tar mode mask changed the digest for the same tag.
- The tag-content and reproducible fixture reproduced this behavior on the audit base. Identical tagged input yields matching bytes and modes across the differing local preferences.

## Constraints

DEC-023 binds release assets to the tagged source and its verified digest. The builder must keep generated files outside the source.

## Open Questions

Should the release use raw tagged blobs or honor only attributes committed at the selected tag?

## Recommended Approach

Isolate packaging from machine-specific Git conversion and archive settings. Define a deterministic mode mask and compare selected paths, bytes and file modes to the approved tagged inputs before emitting the installer. Verifying only a materialized archive does not detect locally excluded optional files or transformed text.
