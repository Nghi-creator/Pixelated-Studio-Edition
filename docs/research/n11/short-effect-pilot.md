# Short owned-effect pilot

`n11-owned-short-effect-witness-2.0.0` evaluates a fixed engineering effect and
recovery on the dedicated owned-game source. It does not provide N5/N6 labels,
classifier support, intervention utility or a physical capture-latency measurement.

The separate `shortEffect:{condition,producerRevision}` acquisition option accepts
only `control`, `host_contention` or `stage_pacing` in the unchanged-cost-v2 mode.
It is mutually exclusive with the healthy, observer and fault/cadence fixture
options. All source caps stay30FPS, with zero cadence requests/reservations and an
absent cadence journal. No production path or normal worker protocol changes.

All cases contain the same idle identity and five-stage observer on both media
pipelines. Construction happens whileNULL before offers. The fixed source remains
seed1,640x480,balanced1500kbps,two viewers,2CPU/768MiB. CPU uses one existing
pidfd-owned pressure child; pacing activates only the first worker's50000µs identity.
There are no dose,quota,worker-count or arbitrary pipeline options.

The existing script windows remain baseline3–5.5s,during8–10.5s,restored14–16.5s.
On/no-op request is at6s and off/no-op request at11s,within the existing150ms
boundary allowance. Actual acknowledgements must arrive within500ms and be settled
at least500ms before the relevant measured window. Pressure's existing2s operation
budget does not waive that acknowledgement check. All32/36s limits,40s mechanism
failsafes,source/receiver guards and separate cleanup requirements remain intact.
Late transitions or unknown cleanup stop the acquisition; windows are never shifted.

The sidecar retains at most192 slow-path reads with a60000-byte serialization
limit. To stay within the unchanged relay budget,`short-effect-packed-read-v1`
rows have the fixed layout:

- `[read_start_ns,read_end_ns,first_pacing,second_pacing,pressure]`.
- Pacing: `[sequence,observed_at_ns,sleep_us,started,restored,failed,expired]`.
- Pressure: `[state,active_owned_workers,cpu_ns_or_null,observed_at_ns]`.

Idle/absent/stopped pressure state requires explicit inventory or reaped-child
verification;null CPU is explicitly inapplicable outside activation. It is never
a substitute for missing active CPU evidence. Both actual worker pacing states
must be present and fresh. Sampling is100ms on the slow path,not per-frame I/O.

The separate four-slot operator orders control,CPU,pacing,control. It binds exact
source/plan/review hashes and requires an exclusive new output directory. It rejects
source/browser/context drift,generation reuse,missing measurement and unknown
restoration/cleanup. Valid weak effects and valid unstable controls remain in the
planned ledger;they do not trigger retries or cancel another predeclared mechanism.
At most four attempts,no replacement,resumption or automatic fifth case.

```sh
node engine/runtime/scripts/research/n11/shortEffectStudy.mjs \
  --validate-only /absolute/plan.json /absolute/review.json
# Only after separate exact collection review:
node engine/runtime/scripts/research/n11/shortEffectStudy.mjs \
  --execute-reviewed-study /absolute/plan.json /absolute/review.json /absolute/NEW_OUTPUT
```

Use core `inspect-short-effect-case` for each raw report and
`inspect-short-effect-study` for the full denominator/control comparison. The study
inspector recomputes every case from raw inputs,not saved per-case inspection text.
See the [detached method contract](../../../../latency_fingerprinting/docs/evaluation/methods/N11_SHORT_EFFECT_WITNESS.md)
for the frozen numerical predicates. Validate-only/import/inspection never starts
media or grants collection authority. These short windows cannot satisfy the
legacy30-second effect phases;original N5/N6/N11 requirements remain unchanged.

## CPU accounting semantics

The current source emits v2 plus the explicit
`cpu_contract=process-cpu-clock-per-monotonic-elapsed-v1` in root metadata and its
packed state sidecar. It uses the same exact owned child and existing process CPU
clock; the50% screen now names CPU accounting per monotonic elapsed, not calibrated
physical occupancy. All CPU readings are retained. The detached inspector reports
cross-clock discrepancies rather than clamping or choosing an error allowance.
Missing/reset/foreign evidence still fails. No workload, cadence, duration, action,
media/recovery threshold or cleanup rule changed.

V1 historical evidence remains readable under its original strict clock check;
it cannot be upgraded by relabeling. Mixed-method studies are rejected. V2 plans
exclude at least37 prior IDs and require an exact new collection review. Method
implementation and software checks start no media collection. See the detached
method contract for accounting bounds and the unqualified physical-CPU claim.
