# Research brief for enforce the documented quoted receipt identifiers

## Goal

Bare alphanumeric commit identifiers passed the YAML receipt parser despite the quoting requirement.

## Grounded Facts

- The relevant operation is in `scripts/rc-receipt.mjs:201`. Bare alphanumeric commit identifiers passed the YAML receipt parser despite the quoting requirement.
- The unquoted fixture reproduced the behavior on the audit base. Decide the same outcome for bare hexadecimal strings whether their contents are alphabetic or numeric.

## Constraints

The Work Receipt contract requires double-quoted SHAs.

## Open Questions

Should the double-quote rule be enforced at admission or remain an authoring requirement only?

## Recommended Approach

Check the scalar form for the two receipt SHA fields before YAML parsing removes representation details, or pin a compatible contract amendment before changing enforcement. Checking the parsed value alone makes acceptance depend on whether an identifier happens to look numeric.
