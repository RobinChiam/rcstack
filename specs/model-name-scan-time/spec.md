# Bound the time of the bound-name matcher

## Problem Statement

The matcher that finds a profile-bound name with its version moved uses a repeated digit group between
two words. A family word followed by a long digit run, or by five dates separated by spaces, makes it
try every way of splitting the digits. One such line in a scanned file hangs slices 2 and 3 and the
validation the installer runs before it plans anything.

## Non-Goals

- The quadratic scans of imports, headings and code spans, and any limit on file or line size.
- Any change to which text names a model.

## Data Shapes & Interfaces

`findModelNames` is unchanged. Inside the second pattern, the gap between two words of a name becomes
one character class of whitespace, `_`, `.`, `-` and digits. It accepts the same strings as the old
group, because that group already allowed any mix of separators and digits.

## Non-Overlapping File Slices

| Slice | Owns | Depends on | Capability |
| :--- | :--- | :--- | :--- |
| S1 matcher | `scripts/verify.mjs`, `tests/verify.test.mjs`, `specs/model-name-scan-time/**` | — | `security_builder` |

## Failure Modes

- The new pattern accepts less or more than the old one → both are compared on every short gap.
- A regression hangs the test suite → the adversarial scan runs in a child process that is killed at a limit.

## Acceptance Criteria

- [ ] Digit, separator, date and address runs up to 100,000 characters after a family word finish well within the limit.
- [ ] Every existing positive and negative spelling classifies as before.
- [ ] The pattern agrees with the earlier one on every gap of up to four characters, matching or not.

## Verification Plan

- Command: `node scripts/verify.mjs`, `node --test tests/*.test.mjs`, `bash adapters/install.sh --dry-run`
- Behavioral: the existing model-name cases and the bounded adversarial scan with all shipped names.
- Hardened: exhaustive comparison with the earlier pattern on short gaps.
