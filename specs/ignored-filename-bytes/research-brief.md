# Research brief for keep tracked paths visible across decoding collisions

## Goal

An ignored filename with different raw bytes caused the verifier to overlook a tracked document.

## Grounded Facts

- scripts/verify.mjs:1194–1196,1295 compares decoded ignored names. Removing the second file restored the failure.
- An ignored filename with different raw bytes caused the verifier to overlook a tracked document.

## Constraints

Preserve prior supported inputs, the source boundary and the deterministic verification contract.

## Open Questions

Should names outside valid UTF-8 be rejected or compared as raw byte sequences?

## Recommended Approach

Compare exact path bytes or fail closed on ambiguous encodings before applying ignore rules. Retaining the current interpretation leaves the observed discrepancy unresolved.
