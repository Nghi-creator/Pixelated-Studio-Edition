# Experimental N5 setup fixture

This is a replacement, separately identified seeded workload/bootstrap. It is not
the historical N5 launcher or a dataset collector. Full media startup is not yet
qualified; an unavailable preflight must remain unavailable.

The host command runs one disposable two-CPU / 768 MiB non-root container with a
private internal Docker network, read-only repository sources and private runtime
filesystems. It exposes no host ports. Supply an immutable image ID and a new
output directory:

```sh
npm run build -w @pixelated/engine-runtime
python3 engine/runtime/scripts/research/n5/fixture_preflight.py \
  --image sha256:IMAGE_ID_FROM_DOCKER_INSPECT \
  --output /absolute/path/to/new-preflight-directory
```

The scene has a fixed seed of 7, 512 moving 32-pixel rectangles and 1280x720/30
presentation schedule. Its explicit alias is `workload-1201`; do not relabel it as
the lost historical `workload-4` bytes. The local GStreamer receiver drains video
and audio; it does not supply browser, presentation-quality or latency evidence.
Authentication and WebRTC routing reuse the ordinary producer handlers.

`preflight.py` starts the normal traced camera and invokes only the existing
healthy, two-worker contention and pacing adapters' **read-only preflight**.
It never calls `prepare`, `ScenarioRunner.run`, a pressure/pacing setter, or campaign
submission. The campaign inbox starts empty in a private tmpfs. The named N5
`probe` interval is not an N10 capture-cadence intervention.

The execution watchdog is 60 seconds on the host and 45 seconds in the relay,
followed by bounded cleanup. Runtime logs and a result receipt stay in the supplied
directory. A media error, timeout, nonzero exit or unconfirmed cleanup cannot pass.
The helper stops only its directly owned processes/container/network; no existing
research container is restarted or removed. Importing these modules starts nothing.

Startup receipts contain a bounded series of readiness snapshots and a terminal
snapshot before cleanup. They distinguish encoder progress, transport connection,
fresh decoded receiver progress and owned process status without recording SDP,
ICE candidate addresses, credentials or media. These observations do not change
the existing readiness gates. Keep GStreamer promise replies alive while copying
their borrowed session descriptions; copying from a temporary reply can silently
produce an invalid offer.
Receiver pad routing matches fixed RTP caps against the supported VP8/video and
Opus/audio templates directly, avoiding GI StructureWrapper accessor differences.
The offer uses the normal camera's unbundled transport policy and fixed RTP
payloads (VP8 96, Opus 111); bundle-only audio is disabled by that answerer.

Before another setup attempt, review its bounded scope and inspect the previous
receipt. Source or recipe changes need a new identity before any research use.
Successful setup alone would not demonstrate an actual fault, an N6 label, an
independent group, diagnostic utility or N11 acceptance.

## Explicit engineering pilot mode

`engine/runtime/scripts/research/n5/fixture_pilot.py` is a separate operator for
one reviewed schedule: healthy, two-worker contention and 50,000us stage pacing,
engineering assignment only, seed 7 and workload-1201. It reuses the ordinary
campaign service, runner, action watchdogs, export and restoration checks. It
accepts exactly three cases with fresh plan identities; no retries or resume.

First validate the plan and current source pins without Docker or acquisition:

```sh
python3 engine/runtime/scripts/research/n5/fixture_pilot.py --validate-only \
  --plan /absolute/path/to/campaign-plan.pending.json \
  --review /absolute/path/to/review.json
```

Execution requires the separate `--execute-reviewed-pilot` mode, a new `--output`
directory, and an exact review with `state: reviewed_for_execution` and
`acquisition_authority: true`. The plan hash, immutable image and all required
execution source hashes must match. A pending draft cannot launch. Never mark
authority merely to bypass a pending research-scope decision.

Pilot-only bounds are 480 seconds after submission plus 12 seconds cancellation
grace, a 540-second scene/receiver/relay lifetime and a 600-second host execution
cap. The unchanged phases total 420 nominal seconds for three cases. Scene
positions use the same deterministic motion beyond the short setup window;
that longer lifetime is a new source context requiring review. The setup-only
60-second scene, 45-second relay and 60-second host limits remain unchanged.
Source readiness loss or deadline requests existing cooperative cancellation;
remaining slots stop under the existing campaign runner's rules.

The host stops only its owned container, attempts to copy all campaign control
outputs **before** removal, and retains partial results even after errors. It
uses a private Docker volume so outputs survive container stop. A bounded
non-root check verifies the image-seeded UID 10001 ownership, private mode and
empty contents; all capabilities remain dropped. Failed or uncertain runs retain
the named volume for evidence recovery; successful verified exports remove it.
The volume has no imposed tmpfs byte cap; per-export byte bounds still apply.
The host checks three exact plan-bound export names, byte counts and hashes before
reporting `exported`. Missing terminal evidence stays unresolved. Failed cleanup
cannot pass. Export integrity is distinct from fault validity: inspect retained
bundles with the consumer's existing validators/effect criteria before reporting
any effect, restoration or scientific acceptance. The operator does not extract
archives, assess perceptual/audio quality or infer independent support groups.

SIGINT and SIGTERM cancel active host execution once. During bounded cleanup,
further interrupts are recorded without skipping output copying, removal or the
result receipt. Interrupted runs cannot report overall success; outputs whose
integrity is unverified keep their recovery volume. Original signal handlers
are restored when the operator returns.

## Separately reviewed single-core profile

The original two-CPU/two-worker profile remains the default. A one-CPU/one-worker
pilot requires review profile `one_cpu_one_worker_v1` and `runtime_cpus: 1`.
The host binds that CPU quota, and the in-container entrypoint verifies actual
allocation matches the plan. The existing worker-count/allocation guard is intact.
All three cases share the chosen resource context; do not pool profiles or label
the original two-worker negative as a media fault.

The separate setup command accepts `--single-core` for a read-only availability
check with one worker in the contention preflight; it never starts a worker.
Passing that short check does not demonstrate a sustained 27 FPS baseline or a
CPU-driven media effect. New collection requires an exact source/schedule decision
with the same phases, thresholds, three-case cap and no-retry rules.

## Observed CPU budget context

New receipts include `cpu_budget_start`, `cpu_budget_end` and
`cpu_budget_endpoints_match`. Each observed snapshot records the admission CPU
allocation, affinity CPU count and every visible cgroup-v2 ancestor quota/period
in microseconds. Unlimited quota is null; ancestor depth replaces private cgroup
paths. Equal CPU counts with different periods remain distinguishable.

Unavailable startup context prevents setup/collection. Missing, changed or
unavailable endpoint context prevents a successful fixture/export result and
keeps unverified pilot evidence for recovery. Endpoint agreement is not a
continuous history or proof that policy never changed between observations;
hidden host policies, scheduler weights and physical CPU identities are outside
this receipt. Existing allocation admission, worker guards and effect rules are
unchanged. This observes scheduling configuration and does not change it.
Closed receipts lacking these fields remain unchanged and cannot be backfilled
from today's defaults.

## Separate matched-control witness study

`scripts/research/n5/fixture_contention_study.py` is the bounded four-slot operator
for `n11-owned-contention-witness-1.0.0`. It validates one frozen control/load,
load/control schedule with fresh single-case campaigns, prior-source/archive
exclusions, one CPU/one load worker and explicit100000us quota/period.

`--validate-only --plan STUDY --review REVIEW` starts nothing. The separate
`--execute-reviewed-study ... --output NEW_DIRECTORY` requires the exact four-
acquisition execution review and current source pins, including the study operator.
This is not enabled by the older three-case review. Child reviews bind the parent
study hash, exact slot/role, single plan hash and one-case limit. Ordinary pilot
admission still requires all three original cases. Single-case mode checks actual
CPU quota/period again before submission and never accepts stage-pacing cases.

Each slot uses a new owned container and renderer process, retaining startup
timing rather than assuming pixel/frame alignment. Single-case budgets are180s
after submission plus12s cancellation grace,240s scene/receiver/relay and300s host
execution, with bounded setup/copy/removal calls. The group admits no new case
with less than500s remaining in its2400s outer budget. Original three-case and
short preflight budgets remain unchanged; action watchdogs stay70s.

The four-case ledger is written atomically before/after every attempt. Native
execution/export/cleanup failure or interruption stops the suffix without retry;
unresolved attempts remain uncertain and recovery volumes remain retained. A
valid negative N5 effect does not adapt the schedule or dose. Detached semantic
validation can make the final study unavailable; it never authorizes replacement.
No fault case runs on import or from a pending review. The core's separate
`inspect-contention-witness` command validates retained campaigns and evaluates
the new witness without changing any N5 effect or scientific acceptance gate.
