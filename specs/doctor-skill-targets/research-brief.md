# Research brief for check installed skill entries before following links

## Goal

A listed skill linked to a sibling outside the distribution satisfied the existence check and all eight diagnostic checks passed.

## Grounded Facts

- The relevant logic is in `adapters/rcstack.sh:443`. A listed skill linked to a sibling outside the distribution satisfied the existence check and all eight diagnostic checks passed.
- The doctor fixture reproduced this behavior on the audit base. A linked skill folder pointing at a valid external skill cannot pass doctor.

## Constraints

DEC-026 and DEC-027 require consistent read-only diagnostics, safe profile recovery and removal limited to owned links.

## Open Questions

Approve rejection of internal skill directory or document links as a corrupted installation?

## Recommended Approach

Verify each owned skill directory and required skill document as real entries inside the selected distribution before opening or reporting link health. A correct harness link string can still lead through a second link inside the distribution.
