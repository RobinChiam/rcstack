# Research brief for validate imports with unicode bindings and the actual built-in set

## Goal

A non-ASCII binding hid an external static import. An unknown name with a built-in prefix also passed the import check.

## Grounded Facts

- The relevant operation is in `scripts/verify.mjs:1400`. A non-ASCII binding hid an external static import. An unknown name with a built-in prefix also passed the import check.
- The unicode-import and builtin fixture reproduced the behavior on the audit base. Reject a third-party specifier for ASCII and Unicode names and a missing built-in.

## Constraints

DEC-007 limits runtime code to built-ins and local scripts.

## Open Questions

Should a missing built-in fail against the executing supported Node version even when a different version might include it?

## Recommended Approach

Recognize valid Unicode identifiers in static import forms and check built-in names against the running supported Node distribution. Never execute an inspected module. Accepting any prefixed label or restricting identifiers to ASCII misses valid JavaScript syntax and nonexistent built-ins.
