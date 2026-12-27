# Investigation of reviewer lookup across model spellings

## Goal

Keep static routing and reviewer lookup from recommending the same model that built the work.

## Grounded Facts

- The structured resolver selects the first matching matrix row and returns it without checking all reviewer choices against the supplied builder (`scripts/rc-cli.mjs:119`). The route projection also calls it (`scripts/rc-cli.mjs:279`).
- Two valid row orders yielded different reviewers for the same shortened name. Each proposed reviewer matched that name. A trailing effort label on the shipped default fallback made it appear unlisted and eligible to review itself.
- The receipt validator already exports normalized identity and reviewer-conflict comparisons (`scripts/rc-receipt.mjs:103`, `scripts/rc-receipt.mjs:114`).

## Constraints

DEC-006, DEC-011 and DEC-024 require independent review even on the fallback path. DEC-057 distinguishes roster equality from reviewer eligibility.

## Open Questions

The full suite exercises activation. The operator must separately authorize those fixture operations before the full gate can run.

## Recommended Approach

Require a unique match in static reviewer lookup, normalize recognized effort labels and reject any reviewer that conflicts with the requested builder. Fail the entire projection on an invalid review choice. The first matching key depends on profile order and can point to an alias of the actual builder.
