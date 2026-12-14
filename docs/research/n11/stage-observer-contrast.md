# Fixed stage-observer contrast

This separate diagnostic compares only the added N4 stage-observation bundle.
It does not execute a cadence action or inject a fault. Normal source defaults,
the dedicated-peer/N4/N5 guard, capture pins, controller, journal, receiver leases,
watchdogs and IPC limits retain their original behavior.

The explicit host option is
`stageObserverContrast: {arm: "off" | "on", producerRevision: "<40-hex>"}`,
restricted to `engineering-game-unchanged-cost-v2`. It cannot be combined with
`cadenceCompatibility`. The existing observer-off modes are unsuitable because
they disable receiver observations too; this diagnostic never selects them.

Both arms verify the same parent-bound capture lease/directory and perform the
same NULL/readback/READY preparation. ON installs the existing bounded five-pad
stage recorder. OFF constructs no recorder and installs no stage probes. Both
retain raw native read brackets and receiver/browser sampling. Worker closure
publishes a generation-bound receipt of the actual treatment; OFF has a null
trace and zero installed stage probes, not an invented stage measurement.

```sh
node engine/runtime/scripts/research/n11/stageObserverStudy.mjs \
  --validate-only /absolute/plan.json /absolute/review.json
node engine/runtime/scripts/research/n11/stageObserverStudy.mjs \
  --execute-reviewed-study /absolute/plan.json /absolute/review.json \
  /absolute/new-private-output-directory
```

The plan fixes four fresh cases: OFF/ON then ON/OFF, with all earlier IDs excluded.
The review binds the exact plan/operator, native software identity and complete
consumer source pins, caps acquisition at four and requires explicit collection
authority. A pending or verification-pending review cannot execute. Every case
uses the same owned 640×480 seeded game, two workers/viewers, balanced 30 FPS/
1500 kbps, two container CPUs/768 MiB and fixed v2 script windows at 3, 8 and 14s.
Native windows remain 2.5s and existing 32/36s acquisition deadlines remain.
Startup, inspection and cleanup are additional bounded work; 144s is not a total
wall-time promise. Freeze image/browser/source context before collection.

Independent sibling-core inspection follows every retained raw report. Valid
low-FPS/freeze outcomes are retained as `verified_negative` and the fixed schedule
continues. Execution, common-evidence, source-drift, ON-trace or cleanup failures
stop the suffix. OFF's missing stage trace is expected and must have a verified
disabled receipt. No retry, replacement, resume or automatic fifth case. Signals
stop admission after the current bounded operator finishes cleanup; they do not
manufacture an immediate cancellation or restoration proof.

After at most four cases, inspect the complete ledger with
`inspect-stage-observer-study` in the sibling `latency_fingerprinting` checkout.
Report both pairs, every viewer/window and shared health failures. These are
correlated engineering cases, not independently validated groups. Any observed
direction concerns the marginal stage-observer bundle only. Old compatibility
failures stay failed; this diagnostic supplies no N6 truth, probe utility,
fault qualification or full N11 acceptance.
