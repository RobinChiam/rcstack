# Brief C036-01: explaining retry delays

This is a live, read-only protocol walkthrough for the approved rcstack v0.3.6 release spec at source commit 30ecf5b0e74f2971b6d823f74c64b137eee03dae. It is not authorization to implement the resulting recommendation or an audit of release code.

Decision: Which presentation should a standalone interactive HTML retry explainer use to help novices distinguish each retry's delay from total elapsed waiting time?

Shared facts and constraints:
- A user changes base delay (25-2000 milliseconds) and retry count (1-6). Waiting delays are base*2^i for i=0..count-1; total waiting time is their sum. Execution time, jitter, networking, and scheduling overhead are excluded and labelled as such.
- Independent expected example: base100/count4 => delays100,200,400,800 milliseconds; total1500 milliseconds.
- The explainer works offline, is read-only, uses no external runtime/resources, and resets to the default example.
- It must remain legible at 360 CSS pixels and be operable with a keyboard. Motion is optional and cannot be required for comprehension.
- The audience is new to exponential backoff. Available space and cognitive load matter as well as mathematical accuracy.

Options:
A. Per-retry bars plus a numeric total: emphasize individual delays; cumulative timing appears only as a total.
B. A cumulative timeline with labelled retry boundaries: emphasize elapsed waiting time; individual delay values are available in labels.
C. A compact numeric table exposing both individual delay and cumulative time, with one secondary visualization.

Evaluation criteria: conceptual clarity; numerical accuracy; narrow-screen and keyboard usability; implementation/verification cost; risk of confusing different quantities. None is preselected. You may qualify an option or explain why evidence is insufficient, but keep the alternatives and constraints fixed.

Round budget: one independent initial position (maximum 300 words per member), one challenge/final round (maximum 400 words per member), then report-author synthesis and a separate formal reviewer. Final labels: unanimous, conditional, majority-with-dissent, unresolved. No further rounds in this exercise. No requirement to agree or manufacture dissent.

Initial response format: preferred option; evidence from this brief; assumptions; strongest downside; what would change your recommendation. Use concise explanations, not private chain-of-thought.
