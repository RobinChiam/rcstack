# Bound the participants of one telemetry row

## Problem Statement

A telemetry row may list any number of builders and reviewers. Every pair of names is compared, so
2,000 builders take several seconds to validate, and one row can grow without limit. No honest run
comes near this: the shipped profile names eight models.

## Non-Goals

- A limit on the size of the payload or of the log file.
- A faster pairwise comparison, or any change to the shared schema validator.
- Rewriting rows that are already stored.

## Data Shapes & Interfaces

`contracts/telemetry-event.schema.json` sets `maxItems: 32` on `builders` and `reviewers` and
`maxProperties: 32` on `model_counts`, which both audit count maps use. The shared validator already
implements both keywords, so `scripts/rc-log.mjs` needs no code. The schema is checked before any names
are compared.

## Non-Overlapping File Slices

| Slice | Owns | Depends on | Capability |
| :--- | :--- | :--- | :--- |
| S1 bound | `contracts/telemetry-event.schema.json`, `tests/rc-log.test.mjs`, `specs/telemetry-participant-bound/**` | telemetry-name-rule | `security_builder` |

## Failure Modes

- A stored row over the bound → `rcstack stats` uses the same schema, so it counts the row as malformed
  and warns with its line number; the log itself is unchanged.
- The bound is off by one → tested at 32 and 33 in all four fields.

## Acceptance Criteria

- [ ] 32 names are accepted and 33 refused in `builders`, `reviewers` and both count maps.
- [ ] 2,000 builders are refused by the bound alone, and nothing is written.
- [ ] Statistics count a stored row with 33 builders as malformed and one with 32 as a run.

## Verification Plan

- Command: `node scripts/verify.mjs`, `node --test tests/*.test.mjs`, `bash adapters/install.sh --dry-run`
- Behavioral: append rows at and over the bound through the command line.
- Hardened: read rows at and over the bound back through statistics.
