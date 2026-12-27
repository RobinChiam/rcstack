# Research brief for check each reviewer against the bound builder

## Goal

A matrix key and a selected reviewer each matched the bound capability model, while neither matched the other. The profile passed.

## Grounded Facts

- The relevant operation is in `scripts/verify.mjs:925`. A matrix key and a selected reviewer each matched the bound capability model, while neither matched the other. The profile passed.
- The alias fixture reproduced the behavior on the audit base. Reject the demonstrated three-way alias in both profile mode and full source validation.

## Constraints

DEC-006 and DEC-011 require independence by model identity.

## Open Questions

Approve rejection of a profile whenever a builder matches multiple matrix keys or its effective reviewer?

## Recommended Approach

Require one unambiguous matrix match per bound builder. Validate every reviewer slot against the actual model and the matched key. Preserve the effective fallback rule. Comparing only a matrix key to its reviewer assumes the loose alias matcher is transitive.
