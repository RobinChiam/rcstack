# Research brief for align command limits across receipt consumers

## Goal

Receipt admission and gate accepted a 301-character verification command but state rejected it.

## Grounded Facts

- The one-line state summary limits verify_cmd to 300 characters at scripts/rc-state.mjs:1035. The 300-character control passed everywhere.
- The independent reproduction used disposable local inputs and a separate control.

## Constraints

Retain the documented command outputs, offline operation and the existing repository boundaries.

## Open Questions

Should state use an explicitly abbreviated display or should all consumers share a documented length limit?

## Recommended Approach

Use a bounded display summary without changing admitted evidence or silently dropping the command. Leaving the current behavior in place preserves the reproduced inconsistency.
