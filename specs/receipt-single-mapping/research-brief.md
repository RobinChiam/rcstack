# Research brief for require exactly one fenced receipt

## Goal

Conflicting receipts can earn A3 when the passing mapping comes first.

## Grounded Facts

- The parser takes the first matching fence at scripts/rc-receipt.mjs:167–183. Reversing the two inputs flipped the result.
- The independent reproduction used disposable local inputs and a separate control.

## Constraints

Retain the documented command outputs, offline operation and the existing repository boundaries.

## Open Questions

Should any second recognized receipt fence invalidate the document even when contents match?

## Recommended Approach

Check all recognized receipt fences before parsing. Reject multiple receipt mappings in either order. Leaving the current behavior in place preserves the reproduced inconsistency.
