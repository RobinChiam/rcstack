# Research brief for protect special files during profile recovery

## Goal

A named pipe was replaced by a regular file without a backup. The preview also proposed restoring it.

## Grounded Facts

- The relevant logic is in `adapters/rcstack.sh:957`. A named pipe was replaced by a regular file without a backup. The preview also proposed restoring it.
- The rollback fixture reproduced this behavior on the audit base. Both preview and execution reject the pipe and preserve its file type and location.

## Constraints

DEC-026 and DEC-027 require consistent read-only diagnostics, safe profile recovery and removal limited to owned links.

## Open Questions

Approve refusal of nonregular profile targets even when the candidate backup is valid?

## Recommended Approach

Allow an absent target or an existing regular nonlink only. Apply the same refusal in preview, before backup and immediately before publishing the validated staged profile. Rejecting just directories and links leaves other nonregular entries eligible for replacement.
