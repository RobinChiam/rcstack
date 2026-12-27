# Validate imports with Unicode bindings and the actual built-in set

Proposed Tier 3 design, awaiting human sign-off. This branch changes no runtime behavior.

## Problem Statement

A non-ASCII binding hid an external static import. An unknown name with a built-in prefix also passed the import check. The same scan missed two more forms (V24): a loader made with `createRequire`, and an import with comments between its tokens in a file whose regex literal holds a quote or a backtick.

## Non-Goals

No machine activation, changes to target repositories, new dependencies or changes to existing history. Keep the change within the boundary below.

## Data Shapes & Interfaces

Recognize valid Unicode identifiers in static import forms and check built-in names against the running supported Node distribution. Never execute an inspected module. Treat a comment as a separator between tokens instead of stripping comments first, and refuse the loaders the scan cannot follow by name (`createRequire`, `getBuiltinModule`, `_load`, `import.meta.resolve`). Keep diagnostics actionable and preserve the existing interfaces except where this proposal explicitly narrows accepted input.

## Non-Overlapping File Slices

| Work | Files | Depends on | Capability |
| --- | --- | --- | --- |
| Proposal | `specs/script-import-checks/**` | Confirmed reproduction | architect_blueprint |
| Contract and decision | `specs/initialization-build/spec.md`, `docs/decisions.md` | Human sign-off | security_builder |
| Regression and behavior | `tests/verify.test.mjs`, `scripts/verify.mjs` | Approved contract | security_builder |

## Failure Modes

- A non-ASCII binding hid an external static import. An unknown name with a built-in prefix also passed the import check.
- Accepting any prefixed label or restricting identifiers to ASCII misses valid JavaScript syntax and nonexistent built-ins.

## Acceptance Criteria

1. Reject a third-party specifier for ASCII and Unicode names and a missing built-in.
2. Keep valid built-ins and local relative imports, harmless comment text and string examples working. Run against supported Node versions.
3. A rejection leaves every unrelated file and the last committed task history unchanged.
4. Every import statement the earlier scan reported is still reported, and comments between its tokens never hide it, whatever regex, string or template surrounds it.
5. A line continuation inside a specifier or an export name, with any line end the language allows, hides nothing: the specifier is judged without it.

## Verification Plan

Extend the existing suite with the unicode-import and builtin reproduction, a valid control and the nearest rejected boundary. Keep valid built-ins and local relative imports, harmless comment text and string examples working. Run against supported Node versions. Extend only the named suites and record failing and passing results. Run `node scripts/verify.mjs`, `node --test tests/*.test.mjs` and `bash adapters/install.sh --dry-run` when authorized. The full suite includes fixture promotions that are outside this audit's authorization. A fresh cross-family review must cover the full verified range with zero open Blockers and Majors.
