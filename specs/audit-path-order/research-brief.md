# Research brief for do not collapse a link followed by a parent component before validation

## Goal

Path normalization selected an approving record even though opening the supplied name selected a record requesting changes.

## Grounded Facts

- The relevant operation is in `scripts/rc-receipt.mjs:360`. Path normalization selected an approving record even though opening the supplied name selected a record requesting changes.
- The link-parent fixture reproduced the behavior on the audit base. Reject the linked spelling before reading an alternative record. Reversing the two verdicts must also fail.

## Constraints

DEC-056 allows only trusted root aliases followed by a no-symlink walk.

## Open Questions

Should all ambiguous link-plus-parent paths be rejected, while still allowing ordinary parent traversal to an outside file?

## Recommended Approach

Check supplied path components in filesystem traversal order. Reject an untrusted link before interpreting a later parent step. Open and recheck the same bounded regular file. Lexically collapsing link and parent components first can silently select a different verdict.
