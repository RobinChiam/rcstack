# Research brief for check the physically selected verifier input

## Goal

A linked directory followed by a parent component can redirect validation to an unrelated valid file.

## Grounded Facts

- The verifier folds path segments before inspecting the target at scripts/verify.mjs:1289,2026,2036.
- The independent reproduction used disposable local inputs and a separate control.

## Constraints

Retain the documented command outputs, offline operation and the existing repository boundaries.

## Open Questions

Should ambiguous traversal be rejected outright or verified at the physical destination?

## Recommended Approach

Resolve existing inputs in filesystem traversal order without relaxing leaf link rules. Refuse an unresolved path. Leaving the current behavior in place preserves the reproduced inconsistency.
