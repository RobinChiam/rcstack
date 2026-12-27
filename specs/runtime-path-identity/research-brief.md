# Research brief for compare equivalent runtime spellings before planning removal

## Goal

A trailing slash left all 26 owned links dangling after fixture removal. A directory link rejected by its ordinary spelling passed the preview with a trailing separator.

## Grounded Facts

- The relevant logic is in `adapters/rcstack.sh:1039`. A trailing slash left all 26 owned links dangling after fixture removal. A directory link rejected by its ordinary spelling passed the preview with a trailing separator.
- The spelling and guards fixture reproduced this behavior on the audit base. The same root under equivalent spellings gives the same diagnostic and complete teardown plan. A linked root is refused in every spelling.

## Constraints

DEC-026 and DEC-027 require consistent read-only diagnostics, safe profile recovery and removal limited to owned links.

## Open Questions

Should relative paths and repeated separators normalize to the selected installation, with refusal for any ambiguous root?

## Recommended Approach

Resolve a consistent absolute directory identity before inspection while retaining the final-component link check. Validate ownership against that same identity before teardown. A raw spelling comparison misidentifies links and can obscure a linked directory behind a trailing separator.
