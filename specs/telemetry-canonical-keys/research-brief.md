# Investigation of schema-dependent telemetry data loss

## Goal

Preserve complete telemetry when a compatible schema is expressed in a different way.

## Grounded Facts

- The logger uses the root schema required list to select and order output fields (`scripts/rc-log.mjs:270`). The canonical list already exists in `scripts/verify.mjs:142`.
- An equivalent schema placing the requirements in an allOf clause retained validation of all 17 fields but emitted just schema_version. Revalidating the emitted row produced 16 missing-field errors.

## Constraints

The system spec §4.6 defines the event shape. Field order follows the exported TELEMETRY_REQUIRED_FIELDS list.

## Open Questions

The full suite exercises activation. The operator must separately authorize those fixture operations before the full gate can run.

## Recommended Approach

Use the canonical telemetry field list for serialization. A supplied schema may constrain the input without changing the stored event shape. Deriving output keys from the root required property silently drops requirements expressed in equivalent nested clauses.
