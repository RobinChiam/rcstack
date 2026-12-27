# Research brief for reject lossy numeric command and finding counts

## Goal

A nonzero fractional value was rounded to zero by the JSON reader and accepted as a successful command or zero blockers.

## Grounded Facts

- The relevant operation is in `scripts/rc-receipt.mjs:531`. A nonzero fractional value was rounded to zero by the JSON reader and accepted as a successful command or zero blockers.
- The num fixture reproduced the behavior on the audit base. Reject underflowing nonzero input in the command code and audit counts. A literal zero stays valid.

## Constraints

DEC-053 requires nonnegative safe integer counts and exact agreement with the receipt.

## Open Questions

Are noncanonical but mathematically integral number spellings part of the supported JSON format?

## Recommended Approach

Validate the original numeric tokens for integer semantics before conversion can erase a fractional part. Preserve the 11 fields and scope this to the command and evidence counts. Checking only the parsed JavaScript number cannot distinguish underflow from an actual zero.
