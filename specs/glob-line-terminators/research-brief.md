# Research brief for match complete path segments in recursive globs

## Goal

A recursive wildcard missed a filename containing a newline even though a single-segment wildcard matched it.

## Grounded Facts

- The relevant operation is in `scripts/verify.mjs:761`. A recursive wildcard missed a filename containing a newline even though a single-segment wildcard matched it.
- The glob fixture reproduced the behavior on the audit base. The recursive and single-component patterns agree for a direct child containing a newline.

## Constraints

Tier 3 routing and receipt scope depend on consistent path matching.

## Open Questions

Approve recursive matching for all valid filename bytes representable by the existing text interface?

## Recommended Approach

Match all filename characters in a recursive wildcard, including line terminators. Retain anchored, component-aware matching for the other wildcard forms. A normal regular-expression dot can leave a valid path outside a protected pattern.
