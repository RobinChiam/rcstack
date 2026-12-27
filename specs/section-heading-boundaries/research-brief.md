# Research brief for compare the ordered headings as distinct entries

## Goal

One combined heading passed as two required sections because validation compared joined strings.

## Grounded Facts

- The relevant operation is in `scripts/verify.mjs:1613`. One combined heading passed as two required sections because validation compared joined strings.
- The heading fixture reproduced the behavior on the audit base. Reject a single combined heading, swapped headings and missing headings.

## Constraints

The skill and playbook contracts in §2 require exact section boundaries and order.

## Open Questions

Approve a structural comparison for all skill, playbook and contract heading lists?

## Recommended Approach

Compare arrays by count and exact position. Reserve joining for diagnostics only. A list delimiter can occur inside a legitimate Markdown heading.
