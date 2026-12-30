# Spec: rcstack animated guide, second revision

Status: Draft for human review.
Parent: [the system spec](../initialization-build/spec.md), which this spec never contradicts.

## Goal

`docs/rcstack-animated-guide.html` is one self-contained page whose centre is a single diagram that
plays by itself and loops forever. A person who has never seen rcstack should be able to watch one
loop and say where a request starts, what happens to it in the middle, how it ends, and why some
requests take a shorter or stricter route.

## Acceptance criteria

1. The diagram plays on load and cycles through all four risk tiers without stopping, then repeats.
2. Start, middle and end are visibly separate, and the active one is highlighted.
3. The diagram shows the shortcuts for Tiers 0 and 1, the Tier 3 sign-off pause, the return to Build
   after a failed check or a blocker, and the run log that `rc-retro` can use.
4. Every claim matches the router, the playbooks and the contracts in this repository. Tiers 0 and 1
   never show a run log, an audit or a Review Map. No concrete model name appears.
5. A visible control pauses the motion. With `prefers-reduced-motion: reduce` the page starts paused
   on a completed route.
6. The page works at 320, 390, 728 and 1100 CSS pixels and in phone landscape, in light and dark,
   without horizontal page scrolling. Controls are at least 44 pixels high.
7. The same workflows are available as text. Meaning never depends on colour alone.
8. No dependency, build step, external resource or network request.
