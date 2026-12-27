# Distinguish explicit model version components in consensus

## Problem Statement

Removing separators collapses different multi-component versions whose digits happen to concatenate to the same string.

## Non-Goals

Keep the shared matcher and every non-consensus playbook unchanged. Retain conservative equality with compact catalog spellings and whole-word effort normalization.

## Data Shapes & Interfaces

Retain the shared comparison for moved versions and provider names. For labels equal only after separator removal, compare numeric runs separated by words. Treat an eight-digit snapshot label, compact or grouped as four, two and two digits, as its own run anywhere in the name, including next to a variant suffix. Align each run by its start and end in the common digit sequence. A compacted date or version must never shift comparisons across words. Different explicit component lists identify distinct versions only when both spellings provide multiple components over the same span. Keep uncertain compact aliases equivalent. Use one comparison for every consensus role and count owner.

## Non-Overlapping File Slices

| Slice | Files | Depends on | Capability |
| --- | --- | --- | --- |
| Plan | `specs/consensus-version-components/**` | Confirmed reproduction | architect_blueprint |
| Policy | `docs/decisions.md`, `specs/initialization-build/spec.md` | Plan | architect_blueprint |
| Regression and fix | `scripts/rc-log.mjs`, `tests/rc-log.test.mjs` | Policy | primary_builder |

## Failure Modes

Conflating explicit versions rejects a valid panel. Treating a compact spelling as conclusively different can invent an additional panel member or allow self-review.

## Acceptance Criteria

1. Versions 1.11 and 11.1 remain distinct for participation, independent review and finding ownership.
2. Equivalent effort, reordered display and compact aliases still cannot inflate a panel or supply review.
3. Ordinary playbook identity behavior remains unchanged. Rejections preserve prior bytes.

## Verification Plan

Run the logger suite with positive and negative CLI checks covering seat count, reviewer separation, count attribution and compatibility. Run `node scripts/verify.mjs` and `bash adapters/install.sh --dry-run`. The full gate `node --test tests/*.test.mjs` remains blocked while its installer calls are prohibited. Record the exact focused results and obtain fresh independent review of the verified revision.
