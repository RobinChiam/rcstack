# Check every installed skill name in doctor

## Problem Statement

Hidden entries in the installed skills directory escape the current membership test.

## Non-Goals

Inspect names only. Leave installation, activation, link creation, removal and profile handling unchanged.

## Data Shapes & Interfaces

Compare each visible and hidden directory entry by exact name against the five approved skills. Preserve the checks for missing SKILL.md files and the existing summary format.

## Non-Overlapping File Slices

| Slice | Files | Depends on | Capability |
| --- | --- | --- | --- |
| Plan | `specs/doctor-skill-names/**` | Confirmed reproduction | architect_blueprint |
| Policy | `docs/decisions.md`, `specs/initialization-build/spec.md` | Plan | architect_blueprint |
| Regression and fix | `adapters/rcstack.sh`, `tests/install.test.mjs` | Policy | primary_builder |

## Failure Modes

A wildcard can omit hidden files. Comparing an entire space-separated list as a string can confuse one filename containing spaces with several adjacent permitted names.

## Acceptance Criteria

1. A sixth hidden file, hidden directory or visible directory fails with its name.
2. One filename formed by joining adjacent allowed names also fails.
3. A clean fixture passes before and after the extra entry. The diagnostic never changes the tree.

## Verification Plan

Run the disposable shell fixture with ordinary, hidden, double-dot-prefixed and space-containing entries. Compare snapshots before and after each diagnosis. Run `node scripts/verify.mjs` and `bash adapters/install.sh --dry-run`. The full gate `node --test tests/*.test.mjs` remains blocked while its installer calls are prohibited. Record the exact focused results and obtain fresh independent review of the verified revision.
