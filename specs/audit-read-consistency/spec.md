# Reject in-place changes during bounded audit reads

Proposed Tier 3 design, awaiting human sign-off. This branch changes no runtime behavior.

## Problem Statement

Two rejected complete audit records yielded an admitted combination when an in-place rewrite was scheduled between chunks.

## Non-Goals

No machine activation, changes to target repositories, new dependencies or changes to existing history. Keep the change within the boundary below.

## Data Shapes & Interfaces

Bind reads to one descriptor, compare identity, size and high-resolution change metadata before and after the entire bounded read, and refuse observed mutation. Describe limits on filesystems with coarse timestamps. Keep diagnostics actionable and preserve the existing interfaces except where this proposal explicitly narrows accepted input.

## Non-Overlapping File Slices

| Work | Files | Depends on | Capability |
| --- | --- | --- | --- |
| Proposal | `specs/audit-read-consistency/**` | Confirmed reproduction | architect_blueprint |
| Contract and decision | `specs/initialization-build/spec.md`, `docs/decisions.md` | Human sign-off | security_builder |
| Regression and behavior | `tests/rc-receipt.test.mjs`, `scripts/rc-receipt.mjs` | Approved contract | security_builder |

## Failure Modes

- Two rejected complete audit records yielded an admitted combination when an in-place rewrite was scheduled between chunks.
- Checking only the initial identity does not detect a rewrite on the same inode.

## Acceptance Criteria

1. A scheduled in-place rewrite between chunks must never combine a reviewer from one record with approval from another.
2. Check same-size rewrites, replacement by rename, ordinary multi-chunk input and the maximum permitted input. Never infer frequency from the scheduling test.
3. A rejection leaves every unrelated file and the last committed task history unchanged.

## Verification Plan

Extend the existing suite with the mid-read reproduction, a valid control and the nearest rejected boundary. Check same-size rewrites, replacement by rename, ordinary multi-chunk input and the maximum permitted input. Never infer frequency from the scheduling test. Extend only the named suites and record failing and passing results. Run `node scripts/verify.mjs`, `node --test tests/*.test.mjs` and `bash adapters/install.sh --dry-run` when authorized. The full suite includes fixture promotions that are outside this audit's authorization. A fresh cross-family review must cover the full verified range with zero open Blockers and Majors.

## Implementation Note

The device, inode, size, modification time and change time of the open file are compared before and
after the read, at nanosecond resolution. After the final repository check the file is read a second
time, and its metadata and text must equal the first read. That second look yields no data. It refuses a
record replaced in between, and it catches a single mixed read on file systems whose times are too coarse
to show the rewrite. Any observed change is refused, even one that writes the same bytes. Limits: a writer
that alternates two records in step with both reads on such a file system, and a record that was already
half written when reading began and stayed so, look stable. Writers should create the record elsewhere
and rename it into place before admission starts.
