# Research brief for distinguish an unreadable file from a changed profile during synchronization

## Goal

An unreadable but identical profile triggered an overwrite plan because a comparison error was treated as a content difference. No files were promoted.

## Grounded Facts

- The relevant logic is in `adapters/install.sh:379`. An unreadable but identical profile triggered an overwrite plan because a comparison error was treated as a content difference. No files were promoted.
- The compare-unreadable fixture reproduced this behavior on the audit base. An unreadable existing profile yields an error with no overwrite action.

## Constraints

DEC-001 and DEC-010 require a verified source, isolated destinations, collision checks before mutation and a read-only preview.

## Open Questions

Should a profile read failure stop the entire synchronized update before staging?

## Recommended Approach

Perform a successful comparison before planning or making a replacement. Report comparison errors and stop before the live swap if the mandatory synchronization plan cannot be determined. A nonzero comparison status can mean an I/O failure rather than different bytes.
