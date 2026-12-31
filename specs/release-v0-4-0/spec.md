# rcstack v0.4.0

## Problem Statement

Package the changes since v0.3.6 with the animated guide. Users must be able to
identify the installed version and prepare for the task state migration.

## Non-Goals

Keep existing names, installation paths, guardrails and runtime behavior.
Exclude local activation and changes to historical release documentation.

## Data Shapes & Interfaces

Tag `v0.4.0` identifies the commit for `install.sh` and `rcstack-0.4.0.tar.gz`.
The installer embeds the archive URL, SHA-256 digest and source commit.

## Non-Overlapping File Slices

| Slice | Owns | Depends on | Capability |
| --- | --- | --- | --- |
| Guide | `docs/rcstack-animated-guide.html`, `specs/rcstack-animated-guide/spec.md` | None | security_builder |
| Version | `adapters/install.sh`, `tests/install.test.mjs` | None | security_builder |
| Changelog check | `docs/decisions.md`, `tests/verify.test.mjs` | Release information | security_builder |
| Release information | `README.md`, `CHANGELOG.md`, `specs/initialization-build/spec.md`, `specs/release-v0-4-0/**` | Guide, Version | security_builder |

## Failure Modes

- A mistagged checkout could advertise an incompatible version. Preserve the
  builder's mismatch refusal and change only the installer version constant.
- A stale or substituted archive could reach users. Compare the embedded digest
  and commit with the built archive and reviewed revision.
- An upgrade can strand a task. Link the recovery instructions before installation.

## Acceptance Criteria

- [ ] The candidate includes the guide from ad15819 and the README links to it.
- [ ] The changelog summarizes upgrades and limitations. Current version references agree.
- [ ] Both release assets pass the checks below before publication.
- [ ] The routing test checks DEC-040, DEC-041 and DEC-042 in 0.4.0 and keeps the Unreleased heading.

## Verification Plan

Run `node scripts/verify.mjs`, `node --test tests/*.test.mjs` and
`bash adapters/install.sh --dry-run`. Check the diff for whitespace errors.
Build twice from a temporary tagged clone, compare both assets byte for byte,
verify the pinned digest, URL and commit, and confirm a mismatched tag fails.
