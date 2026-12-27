# Research brief for recognize a single receipt after prose

## Goal

Leading prose that begins with a brace can prevent a valid fenced receipt from being parsed.

## Grounded Facts

- The raw JSON path wins before fence recognition at scripts/rc-receipt.mjs:170–173.
- The independent reproduction used disposable local inputs and a separate control.

## Constraints

Retain the documented command outputs, offline operation and the existing repository boundaries.

## Open Questions

Approve recognizing unambiguous fences after leading brace text?

## Recommended Approach

Recognize a single supported fence after ordinary prose while keeping malformed raw JSON and ambiguous mappings rejected. Leaving the current behavior in place preserves the reproduced inconsistency.
