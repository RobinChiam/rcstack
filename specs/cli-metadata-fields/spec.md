# Validate installation metadata before shell field splitting

## Problem Statement

Missing or malformed required fields can be shifted into adjacent positions and trigger a false healthy result.

## Non-Goals

Preserve the metadata format and valid local and release records. Do not change the release source, installer, promotion or removal procedures.

## Data Shapes & Interfaces

Check required nonblank version, commit_sha and source fields before writing the shell record. Reject embedded control delimiters and unsupported sources. Keep dirty optional and boolean when present, and support the existing local unknown commit marker. Reject reserved version tokens and padded values. Local labels remain visible in diagnostics, but update comparison requires a numeric triplet or truly missing metadata. Preserve the missing and symlink classifications.

## Non-Overlapping File Slices

| Slice | Files | Depends on | Capability |
| --- | --- | --- | --- |
| Plan | `specs/cli-metadata-fields/**` | Confirmed reproduction | architect_blueprint |
| Policy | `docs/decisions.md`, `specs/initialization-build/spec.md` | Plan | architect_blueprint |
| Regression and fix | `adapters/rcstack.sh`, `tests/install.test.mjs` | Policy | primary_builder |

## Failure Modes

A malformed record must not look healthy, display user-controlled extra lines or make a different field become the installed version. Invalid records must not trigger a new automatic update.

## Acceptance Criteria

1. Missing, blank, non-string and control-contaminated fields fail diagnostics with clear errors.
2. Valid local and release metadata preserve all positions, including an omitted dirty flag and a local unknown commit.
3. Valid offline update checks retain their prior behavior. Invalid metadata cannot authorize an update or removal.

## Verification Plan

Exercise diagnostics against private copies of metadata and a manually staged distribution. Use only local release JSON and read-only lifecycle previews as controls. Run `node scripts/verify.mjs` and `bash adapters/install.sh --dry-run`. The full gate `node --test tests/*.test.mjs` remains blocked while its installer calls are prohibited. Record the exact focused results and obtain fresh independent review of the verified revision.
