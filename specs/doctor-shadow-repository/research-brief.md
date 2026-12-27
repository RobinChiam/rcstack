# Investigation of an incorrect healthy Git result

## Goal

Identify a broken shadow repository without repairing or changing it.

## Grounded Facts

- Doctor treats an unsuccessful Git remote listing as empty output (`adapters/rcstack.sh:563`). It can print a healthy verdict on that path (`adapters/rcstack.sh:567`).
- An empty .git directory produced exit 128 from Git but doctor reported eight successful checks and exited zero.

## Constraints

The installed doctor contract requires a real runtime shadow Git repository and no remotes. Diagnosis is read-only under DEC-051.

## Open Questions

The full suite exercises activation. The operator must separately authorize those fixture operations before the full gate can run.

## Recommended Approach

Report a healthy shadow repository only after successful remote inspection of its own Git directory. Ignoring the command failure makes a broken installation look like a successful empty listing.
