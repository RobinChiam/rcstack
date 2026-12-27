# Compare model names in every script

## Problem Statement

Model identity drops every character outside ASCII before it compares. Two different names in another
script are then one model: a valid profile is refused as self-review, and telemetry merges them. A
bound name in another script is not found in documents, and one with a digit reports every bare digit.

## Non-Goals

- Transliteration, or any judgement that two spellings in different scripts are one model.
- Any change to how two ASCII names compare.
- What the receipt gate admits, which is printable ASCII only.

## Data Shapes & Interfaces

`normalizeModelName`, `sameModel` and the document matcher share one tokenizer: runs of letters with
their marks, and runs of digits, in lower case and canonical composition. Names that differ in any
letter or digit outside ASCII are different, also when it belongs to a word in front of the name.
Names without a letter or digit are equal only when they are identical.

## Non-Overlapping File Slices

| Slice | Owns | Depends on | Capability |
| :--- | :--- | :--- | :--- |
| S1 matcher | `scripts/verify.mjs`, `tests/verify.test.mjs`, `specs/model-name-scripts/**` | — | `security_builder` |

## Failure Modes

- An ASCII name changes identity → the existing cases stay, and old and new results are compared.
- A mark that tells two words apart is dropped → marks are part of a word.
- A name inside running text without spaces is missed → only ASCII letters and digits bound a match.

## Acceptance Criteria

- [ ] Names that differ in a letter, mark or digit of any script are different models, both ways round.
- [ ] Case, punctuation and a moved version do not distinguish names in any script.
- [ ] A bound name in another script is found in a document, and its bare digit is not reported.
- [ ] The telemetry, receipt and command-line suites pass unchanged.

## Verification Plan

- Command: `node scripts/verify.mjs`, `node --test tests/*.test.mjs`, `bash adapters/install.sh --dry-run`
- Behavioral: pairs of names in both orders, two profiles, and documents that hold a bound name.
- Hardened: look-alike letters, combining marks, digits of other scripts and names of symbols only.
