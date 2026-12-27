# Research brief for read digest results independently of temporary path spelling

## Goal

A literal backslash in a valid temporary pathname changed the digest utility output prefix. Both the builder and the standalone installer rejected valid bytes.

## Grounded Facts

- The relevant logic is in `adapters/build-release.sh:135`. A literal backslash in a valid temporary pathname changed the digest utility output prefix. Both the builder and the standalone installer rejected valid bytes.
- The tmp-path and filename fixture reproduced this behavior on the audit base. Ordinary and backslash-containing temp directories yield identical digest values for the same bytes.

## Constraints

DEC-023 binds release assets to the tagged source and its verified digest. The builder must keep generated files outside the source.

## Open Questions

Approve using the same input and result handling in the builder and release template?

## Recommended Approach

Compute the digest from the file byte stream without a filename in the output. Require a successful utility result and exactly the expected digest grammar in each supported backend. Splitting a filename-bearing utility display can retain its filename escape prefix as part of the digest.
