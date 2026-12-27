# Research brief for reject ambiguous installer directory arguments

## Goal

An empty runtime flag fell back to the default home. A second preview flag was consumed as a path while a separate leading preview kept the test safe.

## Grounded Facts

- The relevant logic is in `adapters/install.sh:64`. An empty runtime flag fell back to the default home. A second preview flag was consumed as a path while a separate leading preview kept the test safe.
- The missing-path and dry-arg fixture reproduced this behavior on the audit base. Both malformed inputs return a usage error in a command with an independently supplied leading dry-run.

## Constraints

DEC-001 and DEC-010 require a verified source, isolated destinations, collision checks before mutation and a read-only preview.

## Open Questions

Reserve following option tokens and require an explicit relative form for literal option-like directory names?

## Recommended Approach

Reject empty directory arguments and missing values followed by another option before deriving defaults. Keep an explicit relative path spelling for unusual literal names. Consuming an option as a path can change which mode will run. A real activation was never exercised.
