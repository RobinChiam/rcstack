# Investigation of a missing active profile

## Goal

Give a consistent account of which routing file can actually be selected.

## Grounded Facts

- The active-profile description assumes the shipped fallback is present (`adapters/rcstack.sh:278`). Doctor treats any local YAML as a reason to omit the fallback check (`adapters/rcstack.sh:568`). The listing labels the conventional name without checking that it was selected (`adapters/rcstack.sh:676`).
- A custom file and no fallback led to a healthy doctor result and a nonexistent active profile, while route failed. A linked main name was shown as primary even when the fallback was selected.

## Constraints

The consolidated-profile spec defines local consolidated, applicable legacy and shipped precedence. A custom name is not a selector.

## Open Questions

The full suite exercises activation. The operator must separately authorize those fixture operations before the full gate can run.

## Recommended Approach

Check that the selected fallback exists before describing it as active. Trigger fallback diagnosis when only unrelated custom files exist. Label only the actual local selection as primary. Counting all YAML files treats unrelated custom notes as a substitute for a usable route.
