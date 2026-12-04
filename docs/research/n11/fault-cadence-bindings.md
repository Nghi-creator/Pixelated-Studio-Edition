# Owned fault/cadence lifecycle bindings

`engine/runtime/scripts/research/n11/native/fault_cadence_binding.py` provides
explicit fixture building blocks for the dedicated N10 owned-game source. Importing
it does not create processes, install probes, mutate a pipeline or start a study.
The production path is unchanged. The host acquisition API accepts a separate closed
`faultCadence: {condition, producerRevision}` option only for the unchanged/action
v2 owned-game modes; it is exclusive with healthy compatibility/observer contrast.

`bind_pressure_fault(service, lease, run_id)` pins both existing game slots,
supervisor/child identities and generations. It rechecks the existing host capture
pins and requires a fresh, separately entered `RuntimeLease` directory, distinct
from the cadence journal. It returns `PressureFault`, which uses the existing
`PressureWorkers` implementation for exactly one pressure child. Durable parked
ownership precedes GO; the existing child failsafe is 40 seconds. This is a fixed
fixture mechanism, not a dose search or transfer of prior fault qualification.

Call `start(budget)` once, then `witness("baseline")`, `witness("during")` and
`witness("restored")` at actual observation boundaries while pressure remains active.
The three snapshots retain active-worker counts and owned CPU clocks; labels do
not dispatch a cadence action or prove that one occurred. The host driver and detached inspector match them to the existing
action journal, actual result timestamp and native phase windows.
Missing phases remain missing. Capture/peer loss invalidates witnesses, but must
not prevent cleanup of the independently owned pressure child.

Always call `stop(fresh_cleanup_budget)` in `finally`, including after a partially
failed `start`, before releasing the fault lease. Successful cleanup verifies zero
active owned workers and marks only the fault lease clean. Failed cleanup retains
dirty intent/exact handles for explicit cleanup recovery; it cannot be reported as
verified restoration merely because the cadence journal is clean. `receipt()`
retains the failure and cleanup states separately. Do not reopen/reuse this lease
as a new fixture; recovery and empirical retries are different operations.

`bind_pacing_stage(media, bootstrap)` is the worker-side pre-offer seam. It reuses
the existing parent-owned capture/directory checks and rejects a live offer or
changed bootstrap. `PacingStageBinding` requires an idle NULL/READY pipeline and
inserts one named identity on the exact `captured`→`pre_encoder_queue` edge while
NULL. It does not modify pipeline strings or relink live media. The original five
stage probes are installed afterward. `start_fault()` applies the existing
`CapturePacer` fixed 50,000µs setting with its unchanged 40-second watchdog.

Take the same ordered witness snapshots while the cadence action and its
restoration run. `close()` stops pacing before freezing stage evidence or tearing
down media. Foreign settings/edges/capture ownership are never overwritten to
force restoration; the receipt reports unverified cleanup. A trace can be closed
even when fault cleanup is unverified. Native frame progress and canonical stage
correlation still require independent checks.

Receipts use `n11-owned-fault-cadence-binding-v1`, with
`scientific_acceptance=false`. They are not legacy cadence-compatibility receipts
and must not be sent through its old receipt emitter or accepted by its inspector.
`fault_cadence_fixture.py` supplies the exact-command worker launcher and
`FaultCadenceSchedule`. It preserves GameActionCost v2 windows at script ages
3/8/14 seconds and the boundary at 6 seconds, with one unchanged or five-second
30→24→30 action and the existing seven-second reservation. The selected fault
starts in the existing warmup, stays active through all three windows, then stops
before disconnect. Both workers have stage evidence; pacing affects only the first.
Pressure uses one existing worker with a separate fault lease. No dose options.

Mechanism reads occur on the slow host path at most every100ms, plus the final
window endpoint, with at most192 retained rows and a60000-byte sidecar limit.
Pacing state is published by the exact worker every100ms; phase markers and state
are private, generation-bound and checked against the pinned directory. No new
peer IPC command, callback filesystem I/O or source/receiver lease relaxation.
A pending initial pacing acknowledgement has a500ms deadline inside the existing
warmup; fault-stop acknowledgement has a1s deadline. Existing32/36s acquisition
limits are unchanged. Missing acknowledgements stop the acquisition.

The detached core command `inspect-fault-cadence --report RAW --output INSPECTION`
validates raw trace, phase/action, sampled mechanism and independent cleanup
receipts. Valid poor performance is reported separately from coexistence; it does
not qualify an impairment. The original healthy inspector refuses this method.

`faultCadenceStudy.mjs` is a separate reviewed four-slot operator:pressure
unchanged/action, then pacing unchanged/action. It requires exact plan/source/
review pins and a new output directory; it refuses an existing directory. Source,
browser/context drift, generation reuse, invalid/unavailable mechanism or stage
support, execution and cleanup errors stop the suffix. Valid performance negatives
remain in the ledger. No retries, replacement, resumption or fifth case.

```sh
node engine/runtime/scripts/research/n11/faultCadenceStudy.mjs \
  --validate-only /absolute/plan.json /absolute/review.json
# Collection requires an exact separately reviewed plan and true authority.
node engine/runtime/scripts/research/n11/faultCadenceStudy.mjs \
  --execute-reviewed-study /absolute/plan.json /absolute/review.json /absolute/NEW_OUTPUT
```

Validation/import/inspection never grants collection authority or starts media.
No game/browser fault acquisition, fault-effect qualification, N6 label or
classifier support follows from these lifecycle APIs or finite native tests.

Opt-in finite tests (Linux/GStreamer, no game or browser):

```sh
PYTHONPATH=.:tests/python N11_FAULT_BINDING_NATIVE_TESTS=1 \
  python3 -m unittest discover -s tests/python/qualification \
  -p test_fault_cadence_binding.py
```

Normal producer discovery exercises ownership/cancellation/failure tests and skips
the finite native cases unless explicitly enabled. No normal controller policy,
receiver lease, IPC allowance, restoration budget or production guard changes.
