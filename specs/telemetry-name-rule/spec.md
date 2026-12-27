# Hold telemetry names to the receipt rule

## Problem Statement

The receipt gate refuses a model identity that is not printable ASCII, names no model and version, or
holds an opaque identifier. Telemetry does not, so a reviewer named `?` certifies an A2 row and is
credited with findings. The consensus comparison also drops letters outside ASCII, so two different
names of that kind are one seat.

## Non-Goals

- Any change to the receipt gate or to the shared `sameModel` comparison.
- Refusing stored rows: the schema and `rcstack stats` still read them.

## Data Shapes & Interfaces

`semanticErrors` in `scripts/rc-log.mjs` passes every entry of `builders` and `reviewers` and every key
of `audit_accepted` and `audit_dismissed` through the gate, for every playbook. An error reads
`<field>: model identity ...`. The gate exports no check for one name, so `evaluateReceipt` is called
with an empty receipt and that one contributor: it judges the list first and touches neither git nor files.
A name counts only when the gate returns it as accepted. For names outside ASCII, which only stored
rows hold, the consensus comparison removes trailing effort words and leaves the rest to `sameModel`.

## Non-Overlapping File Slices

| Slice | Owns | Depends on | Capability |
| :--- | :--- | :--- | :--- |
| S1 rule | `scripts/rc-log.mjs`, `contracts/telemetry-event.schema.json` (description), `tests/rc-log.test.mjs`, `specs/telemetry-name-rule/**` | — | `security_builder` |

## Failure Modes

- The gate stops answering for an empty receipt → every name is refused, none passes unchecked.
- A degraded A1 row with a name outside ASCII is refused → intended; use the profile's ASCII name.
- An unversioned label such as `Builder One` is refused → intended; the gate refuses it as well.

## Acceptance Criteria

- [ ] Each refused kind of name is rejected in all four fields, for every playbook.
- [ ] Every model name of the shipped profile, provider prefixes and effort suffixes stay valid.
- [ ] Rows with such names that are already stored are still counted by `rcstack stats`.
- [ ] Two different names outside ASCII are different in a consensus row.

## Verification Plan

- Command: `node scripts/verify.mjs`, `node --test tests/*.test.mjs`, `bash adapters/install.sh --dry-run`
- Behavioral: append rows through the command line and compare the log bytes.
- Hardened: read refused names back through statistics; look-alike letters still match their model.
