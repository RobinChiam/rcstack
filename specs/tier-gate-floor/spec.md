# Hold every risk-tier gate at its required level

## Problem Statement

The profile validator holds only four of the seven Tier 2 and Tier 3 gates. A profile that sets
`require_spec`, `require_review_map` or `log_telemetry` to `false` at either tier passes, and its
printed projection tells the router to skip the spec, the Review Map or the telemetry row.

## Non-Goals

- New gates, new tiers, or any change to `profiles/schema.json` or to the shipped profile.
- Refusing a profile that is stricter than its tier requires.
- The registered `study/socratic-session` exemption, which belongs to the playbook.

## Data Shapes & Interfaces

`checkProfileInvariants` reports `risk_tiers["<tier>"].<gate> must be true` for each lowered gate.
The required level per tier is:

| Tier | Gates that must be `true` |
| :--- | :--- |
| 0 | none |
| 1 | `require_verify` |
| 2 and 3 | all seven gate flags of the profile |

The Tier 2 and 3 list is the same table the playbook check uses, so a new gate joins both at once.

## Non-Overlapping File Slices

| Slice | Owns | Depends on | Capability |
| :--- | :--- | :--- | :--- |
| S1 floor | `scripts/verify.mjs`, `tests/verify.test.mjs`, `specs/tier-gate-floor/**` | — | `security_builder` |

## Failure Modes

- A machine-local profile lowers a gate to skip a step → validation fails and prints no projection.
- A legacy single-domain file avoids the check → both formats run the same invariants.
- A stricter profile is refused → every gate below its floor is tested when raised.

## Acceptance Criteria

- [ ] Lowering any required gate at any tier fails for all three domains and for a legacy file.
- [ ] Raising any optional gate at Tier 0 or 1 stays valid and reaches the projection.
- [ ] The shipped profile is still valid.

## Verification Plan

- Command: `node scripts/verify.mjs`, `node --test tests/*.test.mjs`, `bash adapters/install.sh --dry-run`
- Behavioral: every tier and gate, lowered and raised, through the library; one case through the CLI.
- Hardened: the expected table is written out in the test, not imported from the validator.
