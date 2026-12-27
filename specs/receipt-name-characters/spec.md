# Refuse model names that cannot be compared

## Problem Statement

Identity comparison kept only ASCII letters and digits and silently dropped everything else, so a
reviewer spelled with one look-alike letter was admitted at A3 beside the builder it resembles. C1
controls and bidirectional overrides also passed the control-character check and reached the output.
Zero-width spellings were caught only by the separator collapse that `specs/receipt-roster-version`
removes from author matching, so both changes land together.

## Non-Goals

- No proof that a declared name is honest: a plain ASCII invented name is still a declaration.
- No transliteration, Unicode normalization or look-alike table.
- No change to `sameModel`, the telemetry logger or how scripts print other receipt fields.

## Data Shapes & Interfaces

Contributor and reviewer names in receipts, audits and stored state accept printable ASCII only. A
control or invisible formatting character and any other non-ASCII character give separate reasons,
and neither reason repeats the character. `sameContributor` returns false and `contributorConflict`
returns true for such a name.

## Non-Overlapping File Slices

| Slice | Owns | Depends on | Capability |
| :--- | :--- | :--- | :--- |
| S1 gate and specs | `scripts/rc-receipt.mjs`, `tests/rc-receipt.test.mjs`, `specs/receipt-name-characters/**`, `specs/receipt-roster-version/**` | — | `security_builder` |

## Failure Modes

- A name is normalized into a different one → it is refused, never rewritten.
- A caller skips validation and compares directly → no author proof, and a reviewer conflict.
- Stored state holds such a name → it is reported as invalid evidence instead of being trusted.

## Acceptance Criteria

- [ ] Invisible, control, look-alike, full-width and accented names are `REJECTED` as reviewer, supplied contributor and audit contributor.
- [ ] A reviewer that differs from the builder only by leading zeros in its version is `REJECTED`.
- [ ] Every model name in `profiles/rcstack-main.yaml` stays valid and keeps its reviewers.

## Verification Plan

- Command: `node scripts/verify.mjs`
- Behavioral: `node --test tests/rc-receipt.test.mjs tests/rc-cli.test.mjs tests/rc-state.test.mjs`
- Mechanical: `bash adapters/install.sh --dry-run`
- Hardened: zero-width names with the separator collapse gone, C1 and bidirectional characters, and
  direct calls to both comparison functions.
