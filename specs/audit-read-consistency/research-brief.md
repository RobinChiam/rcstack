# Research brief for reject in-place changes during bounded audit reads

## Goal

Two rejected complete audit records yielded an admitted combination when an in-place rewrite was scheduled between chunks.

## Grounded Facts

- The relevant operation is in `scripts/rc-receipt.mjs:409`. Two rejected complete audit records yielded an admitted combination when an in-place rewrite was scheduled between chunks.
- The mid-read fixture reproduced the behavior on the audit base. A scheduled in-place rewrite between chunks must never combine a reviewer from one record with approval from another.

## Constraints

DEC-053 requires a single bounded regular audit input. Deterministic enforcement specifies fail-closed handling of competing writers.

## Open Questions

Is rejection on any detected change acceptable even when a concurrent rewrite produces identical content?

## Recommended Approach

Bind reads to one descriptor, compare identity, size and high-resolution change metadata before and after the entire bounded read, and refuse observed mutation. Describe limits on filesystems with coarse timestamps. Checking only the initial identity does not detect a rewrite on the same inode.
