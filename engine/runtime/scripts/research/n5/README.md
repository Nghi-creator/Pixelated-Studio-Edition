# N5 operator checks

`fixture_preflight.py` runs the explicit
[experimental setup fixture](../../../research/scenario_harness/fixture/README.md).
It requires an immutable image and exclusive output directory, starts no fault
campaign, and retains unavailable/cleanup outcomes. Ordinary engine startup does
not invoke it.

The offline healthy-capture test calls `retainHealthyBrowserCapture` with a
trusted private trial directory, a current-generation/deadline predicate, and a
fresh recorder callback. Each challenge reserves one slot. A successful handoff
retains `bundle.tar`, `context.json`, and `browser-capture.json` there before
returning a provisional relay reply. A failed attempt may retain partial files.
Window adoption requires the independent runner records and raw-reader checks.
The campaign and player do not invoke this component automatically.

With the existing in-process camera receipt opt-in, the runner writes private,
create-only `receipt-<bindingId>-challenge_issued.json` and
`receipt-<bindingId>-completion_observed.json` in its campaign directory.
Issue is recorded before relay dispatch. Completion requires a still-owned
peer, matching archive bytes, and receipt within the supplied healthy bounds.
These timestamps use the camera monotonic clock. Comparing them to campaign
offsets requires the runner's corresponding timeline origin.

The player controller can reset and start browser/engine sampling, but its
export hook downloads a TAR from UI state. A live handoff still needs a frozen
snapshot tied to the accepted peer generation, the phase-local declaration and
context, and an approved transfer to the capture owner's private archive slot.
