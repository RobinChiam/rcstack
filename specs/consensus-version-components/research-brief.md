# Investigation of version collisions in consensus telemetry

## Goal

Preserve distinct explicit version components in consensus records while keeping known aliases equivalent.

## Grounded Facts

- The consensus helper normalizes effort tokens, then calls the shared matcher (`scripts/rc-log.mjs:39`). Its fast equality check joins all alphanumeric characters (`scripts/verify.mjs:302`).
- In a disposable event, two explicit versions 1.11 and 11.1 were treated as one model. The three-contributor panel was rejected as having only two identities.

## Constraints

DEC-037 specifies version order preservation while limiting this comparison to consensus telemetry.

## Open Questions

The full suite exercises activation. The operator must separately authorize those fixture operations before the full gate can run.

## Recommended Approach

In consensus telemetry preserve the order and boundaries of numeric version tokens when both spellings explicitly supply multiple components. Keep the conservative comparison for compact aliases. Flattening every version into one digit run treats distinct versions as identical. Treating a compact alias as distinct can weaken independence.
