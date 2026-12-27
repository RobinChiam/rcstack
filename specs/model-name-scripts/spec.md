# Compare model names in every script

## Problem Statement

Model identity drops every character outside ASCII before it compares. Two different names in another
script are then one model: a valid profile is refused as self-review, and telemetry merges them. A
bound name in another script is not found in documents, and one with a digit reports every bare digit.

## Non-Goals

- Transliteration, or any judgement that two spellings in different scripts are one model.
- Any change to how two ASCII names compare.
- What the receipt gate admits, which is printable ASCII only. Profiles now follow the same rule.

## Data Shapes & Interfaces

Profile validation refuses a bound model name with a character outside printable ASCII and names the
model and the character. This covers every slot, both file formats and aliases that nothing uses.

`normalizeModelName`, `sameModel` and the document matcher share one tokenizer: runs of letters, each
with the marks after it, and runs of digits, in lower case and compatibility composition. Characters
that show nothing are dropped. Telemetry cannot refuse a name, so `sameModel` errs towards "same":

| Pair | Result |
| :--- | :--- |
| two different words outside ASCII | different |
| a name, and that name behind words of any script | same |
| an ASCII word, and a word that keeps some of its letters in order and has a foreign or accented letter in place of others or in addition | same |
| an ASCII word, and a word without any ASCII letter | different |
| names without a letter or digit | same only when identical |

## Non-Overlapping File Slices

| Slice | Owns | Depends on | Capability |
| :--- | :--- | :--- | :--- |
| S1 matcher | `scripts/verify.mjs`, `tests/verify.test.mjs`, `specs/model-name-scripts/**` | — | `security_builder` |

## Failure Modes

- A foreign prefix, a look-alike letter, a mark or an invisible character makes a model its own
  reviewer → a profile refuses the character, and telemetry sees one model.
- An ASCII name changes identity → the existing cases stay, and old and new results are compared.
- A name in another script written wholly in look-alike letters is a different name to `sameModel` → a
  profile and the receipt gate refuse it; a telemetry row alone does not prove independence.

## Acceptance Criteria

- [ ] No disguise of a shipped name (prefix, mark, invisible character, look-alike, accented, wide or
      extra letter) is accepted as its reviewer, by a profile or by an A3 telemetry row, either way round.
- [ ] Different ASCII names, and different names in another script, stay different.
- [ ] A bound name in another script is found in a document, and its bare digit is not reported.
- [ ] The telemetry, receipt and command-line suites pass unchanged.

## Verification Plan

- Command: `node scripts/verify.mjs`, `node --test tests/*.test.mjs`, `bash adapters/install.sh --dry-run`
- Behavioral: pairs of names in both orders, profiles in both formats, and documents that hold a bound name.
- Hardened: every disguise at every position of every shipped name, through each consumer.
