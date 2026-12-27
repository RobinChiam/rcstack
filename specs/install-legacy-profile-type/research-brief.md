# Research brief for require a usable legacy profile before suppressing a seed

## Goal

A directory with a legacy profile filename caused the installer to promise preservation and suppress the consolidated seed.

## Grounded Facts

- The relevant logic is in `adapters/install.sh:361`. A directory with a legacy profile filename caused the installer to promise preservation and suppress the consolidated seed.
- The legacy-dir and sync-legacy fixture reproduced this behavior on the audit base. Ordinary and synchronization previews reject a directory in place of a legacy profile.

## Constraints

DEC-001 and DEC-010 require a verified source, isolated destinations, collision checks before mutation and a read-only preview.

## Open Questions

Should unsupported entries abort preflight or leave the profile unavailable with a diagnostic?

## Recommended Approach

Refuse incompatible existing shipped or legacy entries before deciding to keep, seed or synchronize profiles. Preserve user-owned contents. Presence alone can mistake a directory for a usable profile.
