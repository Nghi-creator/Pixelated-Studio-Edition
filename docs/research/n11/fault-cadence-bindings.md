# Owned fault/cadence lifecycle bindings

`engine/runtime/scripts/research/n11/native/fault_cadence_binding.py` provides
explicit fixture building blocks for the dedicated N10 owned-game source. Importing
it does not create processes, install probes, mutate a pipeline or start a study.
These APIs are not registered with the browser acquisition CLI or production path.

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
not dispatch a cadence action or prove that one occurred. Match them to the existing
action journal and native phase windows in the future host driver/inspector.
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
A fixed host schedule, explicit fixture launcher/sidecar custody and detached
fault-coexistence inspection are still required before any collection protocol.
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
