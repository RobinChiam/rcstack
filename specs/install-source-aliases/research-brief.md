# Research brief for check every actual installation destination against the source

## Goal

Redirected parents made the preview plan writes inside a disposable source despite the initial root checks.

## Grounded Facts

- The relevant logic is in `adapters/install.sh:199`. Redirected parents made the preview plan writes inside a disposable source despite the initial root checks.
- The profile, harness and CLI aliases fixture reproduced this behavior on the audit base. Redirecting a protected destination into the source must fail with no success plan.

## Constraints

DEC-001 and DEC-010 require a verified source, isolated destinations, collision checks before mutation and a read-only preview.

## Open Questions

Permit unrelated, intentional directory aliases outside protected roots, or require physical directories at every owned destination?

## Recommended Approach

Check physically resolved parents for profile, runtime, harness and CLI destinations against the source before planning. Revalidate the selected parents before writing. Checking the top-level home alone misses redirected descendants.
