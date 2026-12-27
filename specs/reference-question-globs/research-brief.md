# Research brief for keep wildcard references out of literal path checks

## Goal

Question-mark globs are truncated into bogus literal references.

## Grounded Facts

- The helper returned scripts/rc-l for a pattern matching the logger at scripts/verify.mjs:844–852.
- The independent reproduction used disposable local inputs and a separate control.

## Constraints

Retain the documented command outputs, offline operation and the existing repository boundaries.

## Open Questions

Should question-mark patterns follow the same reference exclusions as stars?

## Recommended Approach

Recognize the complete glob before extracting literal references. Preserve checks on actual literal paths. Leaving the current behavior in place preserves the reproduced inconsistency.
