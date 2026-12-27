# Scan text in time proportional to its size

## Problem Statement

Four scans of the validator take quadratic time on input that repeats one token: the import scan
(420 KB of one repeated keyword runs past 20 seconds), the heading scan, the reference scan of code
spans, and the plain scalar reader of the YAML parser, which every other script imports. One such
file stalls validation, the installer and the release builder.

## Non-Goals

- A size limit for owned files. Every scan stays exact, whatever the size.
- Any change to what a scan accepts, reports or returns.
- The model-name scan, which is already linear.

## Data Shapes & Interfaces

- The import scan reads tables that hold, for each position, where a gap, a string and a `from` clause
  end. They are filled once, from the end of the text, so a repeated keyword is one lookup.
- The heading scan finds the open list items a line belongs to by halving, not by counting.
- The reference scan trims punctuation and slashes with a loop, and folds "." and ".." itself.
- The number pattern of `parseScalar` has one way to read a run of digits.

No exported function changes its signature or its results.

## Non-Overlapping File Slices

| Slice | Owns | Depends on | Capability |
| :--- | :--- | :--- | :--- |
| S1 scans | `scripts/verify.mjs`, `tests/verify.test.mjs`, `specs/linear-text-scans/**` | — | `security_builder` |

## Failure Modes

- A rewritten scan misses a load that the old grammar found → both are compared on every file of the
  repository and on generated token sequences, and the existing cases stay as they are.
- A load after a long run is skipped to save time → the timing test looks for one behind every run.
- A timing test fails on a busy machine → the limit is 60 seconds for work that needs about one.

## Acceptance Criteria

- [ ] 60,000 repeats of a keyword, open comment, open string or escaped quote pass slice 1 in seconds.
- [ ] 200,000 repeated characters in a heading, a list, a code span or a scalar take well under a second.
- [ ] Results are identical to the previous version on the repository and on generated input.

## Verification Plan

- Command: `node scripts/verify.mjs`, `node --test tests/*.test.mjs`, `bash adapters/install.sh --dry-run`
- Behavioral: the timing inputs above, each in a child process that is killed at the limit.
- Hardened: a differential run against the previous scans; path folding compared with Node's own.
