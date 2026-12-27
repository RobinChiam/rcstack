# Investigation of undefined route fields in status

## Goal

Display the active task's actual route, tier and assurance even when the checkout has drifted.

## Grounded Facts

- Status formats profile, playbook, tier and required assurance from the reconciliation summary (`adapters/rcstack.sh:365`). That summary supplies none of these fields (`scripts/rc-state.mjs:1135`).
- The public show command exposes the complete committed metadata (`scripts/rc-state.mjs:1090`). A real research task showed T2 and a raised A3 floor there, while status printed undefined for all four fields.

## Constraints

Section 2 of the Phase 1 CLI spec requires all four fields and ordinary drift must still give a successful status report.

## Open Questions

The full suite exercises activation. The operator must separately authorize those fixture operations before the full gate can run.

## Recommended Approach

Use the full read-only state view for dashboard details and match it to the current reconciliation before display. Keep private task content out of diagnostics. Guessing the floor from the tier is incorrect for raised floors and relying on the summary alone leaves required fields undefined.
