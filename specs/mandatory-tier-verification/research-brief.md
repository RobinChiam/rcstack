# Research brief for preserve mandatory tier 1 verification

## Goal

An ordinary activity missing verification passed when its profile disabled the flag or when the unrelated identifier verifyLater appeared.

## Grounded Facts

- The relevant operation is in `scripts/verify.mjs:962`. An ordinary activity missing verification passed when its profile disabled the flag or when the unrelated identifier verifyLater appeared.
- The tier-flag and tier-mention fixture reproduced the behavior on the audit base. An ordinary Tier 1 activity must fail if its profile disables verification or its only mention is part of an identifier.

## Constraints

DEC-018 and DEC-047 reserve exactly one verification exception.

## Open Questions

Should invalid local Tier 1 profiles fail validation immediately, with guidance to enable verification?

## Recommended Approach

Pin mandatory verification in ordinary Tier 1 profiles. Match a real verification instruction in the workflow or exit section without accepting substrings in unrelated names. Treating the flag or an isolated identifier as sufficient permits an additional verification exemption.
