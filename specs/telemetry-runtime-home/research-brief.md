# Investigation of a missing event after successful logging

## Goal

Make a default append visible to statistics under the selected runtime.

## Grounded Facts

- The launcher selects an installed logger through the runtime variable (`adapters/rcstack.sh:170`), but the logger derives its data path from the user home (`scripts/rc-log.mjs:293`). Statistics read the selected runtime (`scripts/rc-cli.mjs:50`).
- A real append to a synthetic second installation completed successfully, then its statistics reported zero events.

## Constraints

DEC-026 and the CLI guide document the runtime environment override. The source and real installed home must remain untouched during tests.

## Open Questions

The full suite exercises activation. The operator must separately authorize those fixture operations before the full gate can run.

## Recommended Approach

Derive the implicit log destination from a nonempty runtime override just as the statistics reader does. Keep explicit destination flags first. Using the override only for script selection writes an event that the same installation cannot find.
