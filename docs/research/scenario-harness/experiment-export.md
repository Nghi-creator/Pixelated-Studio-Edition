# N5 experiment bundle export

[adapters](adapters.md), [current handoff](scenario-harness.md).

The stdlib-only `scenario_harness` package exports these functions:

```python
from research.scenario_harness import (
    experiment_bundle_bytes, unsupported_bundle_bytes, write_experiment_bundle,
)

payload = experiment_bundle_bytes(
    manifest, plan, execution,
    recordings=recordings, observation_windows=observation_windows,
)
write_experiment_bundle(output_path, payload)
```

The campaign owner supplies sanitized frozen manifest metadata, the validated
`RunPlan`, and the `Execution` returned after lifecycle cleanup. `recordings` is
an iterable of `(phase, frozen HostTraceRecording)` pairs for healthy, degraded,
probe and recovery. Use the actual fresh objects returned by recording control;
foreign/reused phases reject. An unfrozen/unavailable snapshot is missing evidence,
not a substituted warm-up or shutdown trace. `observation_windows` is an iterable
of `(N5_phase, sanitized_existing_v2_window_dict)` pairs. Existing v2 aliases,
phase and clock fields remain unchanged. Nested observation validity is checked by
detached core inspection; callers must supply already sanitized closed v2 roots.

### Browser observations in a campaign

Both campaign export paths currently supply frozen stage recordings. Neither
collects the browser research bundle for a trial. The generic writer can carry
a caller-supplied window, and detached inspection checks its schema, hash and
provenance class. Those checks do not establish who observed the trial.

For prospective adoption, start with the healthy phase. A source contract must
bind the exact browser peer/session and raw bundle digest to the campaign
source ID, run ID, producer and core revisions, workload and observed settings.
It must record that acquisition started and finished inside the actual healthy
phase, with ordering evidence from the acquisition lifecycle and the browser's
own sample bounds. The runner uses monotonic nanoseconds and the reader retains
source elapsed milliseconds. Matching timestamps, phase names or run IDs alone
cannot establish containment. The separate contained-browser exporter has its
own acquisition plan and does not supply this campaign evidence.

Until that binding exists, a trial with only stage traces, receiver samples or
phase counters supplies no N2 window. Recovery has no N2 relief mapping.

#### Draft receipt and collection decision

`n5-healthy-browser-receipt-draft-v1` is an external sidecar proposal. Its
test-only verifier accepts synthetic inputs. The executable examples live in
`engine/runtime/scripts/research/observations/export/rawObservationExport.test.mjs`.

| Record | Fields and origin |
|---|---|
| Trial | Frozen campaign ID, source ID, run ID, exact core/producer Git revisions, workload ID, stream profile, observed encoder target FPS and bitrate. Retain completed healthy phase start/end offsets from the runner. |
| Binding | Trial identity, revisions, workload and settings above, literal healthy phase, sanitized session alias, opaque peer-generation alias and fresh single-use challenge. The engine must resolve the connected browser session to the same peer and pipeline objects it checks in `LinuxCameraRuntime._snapshot`. A reconnect invalidates the challenge. |
| Runner issue | `{kind: "challenge_issued", binding, runner_ns}`. Issue on the bound session after the runner has sampled its actual healthy start. Starting N4 recording precedes that sample. |
| Browser receipt | `{schema_version, evidence_kind, binding, bundle_sha256, browser_elapsed_ms}`. For this draft the only accepted evidence kind is synthetic. Collect fresh rows only after receiving the challenge on the bound connection. Freeze the capture, export the exact tar bytes, then return the challenge, SHA-256 of those bytes and first/last browser sample elapsed milliseconds. |
| Runner completion | `{kind: "completion_observed", binding, runner_ns, bundle_sha256}`. Record once on receiving the reply from the still-owned peer/session, using the same runner timeline as issue. Retain both records independently of the browser receipt. |

Check actual healthy start ≤ issue < completion ≤ actual healthy end in runner
offset nanoseconds. Independently check increasing elapsed milliseconds in the
browser rows and exact receipt endpoints. Recompute the archive digest including
tar framing; the N2 reader also has a separate packaging-independent content
hash. Match raw manifest phase/run/revision, session/workload, profile and
observed encoder settings to their independent records. This draft covers the
fixture's fixed profile and encoder targets. A live method must freeze all
settings used for its comparison and preserve unavailable sources.

The existing `collectChallengePhase` demonstrates ordered start, fresh page
collection, and owned completion marker for challenge phases. It has no healthy
arm. The N5 runner records healthy start after trace rotation and end at the
last counter sample, before trace finalization. Neither component delivers
the proposed issue/reply over a connection bound to that N5 peer generation.

**Collection decision: no-go.** The transport supplies offer ownership and
single-use delivery. Browser acquisition and independent custody of the frozen
archive still require an approved method. Before a collection, exercise that implementation with a fake
peer and runner through the campaign entry point, including replay, reconnect,
timeout, and an absent or late reply. Preserve the normal phase deadline and
unavailable result. The synthetic verifier exercises record consistency only.

The offline campaign test exercises issue during the healthy counter loop,
single-use completion, wrong trial/peer/phase, replay, reconnect, timeout and
a reply in the next phase. It runs the campaign and runner against a fake
runtime and compares delivery offsets to the exported healthy bounds. Session
delivery and browser elapsed bounds are fixtures. The archive is synthetic and
contains no observation window.

The [receiver relay](../native-runtime/measurement/browser-observations.md) already
routes an offer-bound challenge to the owning session socket. Its bridge pins a
dedicated worker generation and its report schema admits playback counters.
The worker configuration rejects N5 campaign mode, which owns an in-process
peer/pipeline. The opt-in transport below extends relay ownership checks to the in-process
generation and uses a separate receipt message. Before
collection, verify actual sender stamping, invalidation on disconnect or offer
replacement, single-use challenge consumption and digest binding through that
route under the existing deadline.

#### In-process receipt transport

The camera and authenticated relay have an opt-in transport seam controlled by
`PIXELATED_N5_BROWSER_RECEIPT` (default off). Camera registration requires an
N5 campaign and in-process peers. A local controller can issue one pending
challenge against the negotiated peer and pipeline. The relay validates the
camera's accepted offer hash, addresses the current browser socket, and stamps
that socket's identity on a single bounded reply. A changed offer invalidates
camera custody on arrival, including callbacks already queued on GLib. The
camera uses its own monotonic deadline and checks actual healthy phase bounds
when consuming the provisional reply. Browser elapsed milliseconds stay local.
The socket identifier is private control data.

Collection is default-off. The dedicated private single-trial submission arms
a fresh capture on the bound browser generation and retains the frozen bytes
for independent validation. A matching digest
establishes byte identity only. Before emitting any N2 window, pass those bytes
through the raw reader and verify run, phase, revision, observed settings and
browser interval against the trial. The receipt channel carries no archive.

The manifest uses the sibling core's frozen `experiment-manifest-v1` contract.
Declare real runtime/tool/workload versions explicitly; export does not infer them
or claim synthetic versions were measured. Exact public fields are required;
private paths, notes, worker identities, journal generations and diagnostic output
are excluded. Run/seed/scenario/workers/durations/trace policy must agree with the
plan. Unavailable adapters use `unsupported_bundle_bytes(manifest)` without
starting runtime work, and produce no phases, actions, artifacts or rates.

Export builds canonical manifest/evidence/result JSON, preserves actual frozen
N4 snapshots, assigns ordered artifact aliases and hashes the exact exported
bytes. The result binds the manifest and each referenced artifact. Gzip USTAR
bytes are deterministic. No core import, network access or I/O enters frame hooks.
Export happens after collectors freeze and cleanup finishes on the control thread.

Missing traces or raw phase evidence retain an aborted source-error result with
unavailable effect. Cancellation and failed effects retain their observed evidence.
Unknown stop/cleanup offsets remain null and cleanup unverified; private final
watchdog timestamps cannot become runner-relative proof. No action startup becomes
verified ground truth. Export trusts the runner's private execution objects;
detached inspection is required before accepting the public claims.

Limits are 20 regular members, 10 MiB per JSON, 64 MiB compressed/expanded bundle.
The private atomic writer pins parents without following symlinks, preserves old
output on failure and publishes mode 0600. N4's standalone writer/32 MiB bounds
and prior research exports are unchanged.

Inspect in the sibling core:

```sh
latency-fingerprint inspect-experiment --bundle experiment.tar.gz --output result.json
```

The core checks exact membership, hashes/lengths, ownership, timing and trace
policy, independently recomputes integer effect thresholds, and writes canonical
`ExperimentResult` silently. Fixed errors do not echo supplied paths or data.
Generic model validation alone does not verify linked evidence. Inspecting hashes
cannot establish fresh source runs, held-out independence or scientific causality.

#### Private player handoff for one healthy trial

The research player accepts an optional in-memory `healthyRecorder` capability.
The shipped route supplies none. A private acquisition owner would bind the
already accepted challenge, run, workload and session using
`bindHealthyPlayerRecorder`, before a fresh recording starts. Its
`isCurrent` check must cover the runner deadline, peer/pipeline and offer
generation. Forward each original browser row and paired engine poll through
the player callbacks. Only a completed player recording may be sealed once.
Cancel, disconnect, replacement, unavailable compute or identity mismatch
invalidate the generation. The receipt transport alone cannot supply this
acquisition owner.

Proposed approval text (fill in every bracketed value before collection):

> I authorize [operator] on [private machine/session] to run exactly one
> healthy trial for [campaign, source alias, run ID, workload, profile,
> producer SHA, core SHA, healthy interval and deadline]. Enable the receipt
> path only for this process and this accepted peer generation. Retain the
> original research-v2 TAR, context, private issuance/completion records and
> failed-attempt evidence in [private directory] for [retention period].
> Permit [named reviewer] to read those artifacts there and run the offline
> raw reader. Stop after this attempt. Any transfer requires separate approval
> naming the files, recipient and private destination.

The private operator passes the exact frozen TAR to the runner for its
byte-digest check. The relay carries only the bounded receipt. The independent
reviewer checks phase containment, aliases, settings, elapsed bounds and the
core raw reader against those bytes. Preserve the runner's TAR SHA-256 and the
reader's sorted-member checksum separately. A failed attempt consumes its
challenge. The operator must obtain fresh approval before another attempt.

For the synthetic preflight, install the web workspace and root test dependencies,
headless Chromium (Playwright installation or system Chromium) and the sibling
core's Python dependencies. From the Pixelated repository run

```sh
PYTHONPATH=../latency_fingerprinting/src N11_SYNTHETIC_PLAYER_TEST=1 \
  python -m unittest discover -s engine/runtime/tests/python/scenarios -p test_healthy_capture_handoff.py
```

The harness mounts the research player in an isolated browser with synthetic
WebRTC state, engine replies and a controlled clock. It checks both recorders,
the player completion control, exclusive private writer, independent Python
runner and the core raw reader. Its fixture-only exporter supplies the context
and phase declaration. Actual relay delivery and real provenance require a
separate authorized trial.

#### Unattended local operator preflight

Use the preparation-only campaign command `prepare-one-healthy` with the
predeclared 32-hex source ID, both Git revisions, campaign/workload aliases,
observed Node version and a fresh private output path. It writes one engineering
trial, `run-1`, and refuses to replace an existing plan. Ordinary `prepare`
builds a multi-trial schedule.

A private player host imports `preparePrivateHealthyPlayer` from
`engine/runtime/scripts/research/scenario_fixtures/privateHealthyPlayer.mjs`. Mount
`PlayerExperience` once with its waiting props. On the authenticated runner
challenge, match the approved trial and the already connected peer, offer and
session. Call `accept` with the current-generation/deadline predicate and
re-render that same component with the returned props. Await its `finished` signal
under the runner deadline and call `seal` only on successful completion. The controller waits for
readiness and records the performance profile (30 fps, 700 kbps nominal) for eight seconds, then completes automatically. Consume
the sealed snapshot once for the private export. Disconnect, timeout or host
teardown invalidates the lease. Rerun the synthetic preflight above to exercise
waiting, one-use admission, automatic completion and independent raw reading.

The isolated browser entry `mountPrivateHealthyOperator` mounts the waiting
player through `mountPrivateHealthyHost`. Its handler attaches to the negotiated socket and
pins the connection generation, peer connection, socket identity and offer
digest. The local orchestrator supplies the independent challenge/deadline
predicate and synthetic workload, session, tool-version and profile declarations. Install `bindPrivateHealthyWriter` on the dedicated Playwright page,
bound to its exact loopback URL and main frame. The private writer reserves one
challenge slot. After publication the player sends only the bounded digest and
elapsed bounds over the issuing socket. The relay stamps sender identity.

The synthetic operator test exercises `submit-one-healthy` through a separate
create-only inbox. The offline test injects a fake runtime and single-use test authority. The normal
service rejects private acquisition before constructing a camera runtime.
The camera requires its process-scoped receipt capability and its private
runner directory. Provision a private `browser` subdirectory there for the
writer. The runner issues after it samples healthy start, enforces a deadline
of at most 15 seconds, and consumes the exact private TAR against the measured
healthy bounds. Cancellation consumes a pending challenge. A missing or
mismatched archive fails the trial. The normal campaign schedule lasts 140 seconds, with a
30-second healthy phase and zero stress workers for a healthy trial. Budget
the full schedule and cleanup even though player collection lasts eight seconds.
Use a separate headless browser profile and an owner-approved Mac-local private
directory mounted in the runner. Verify local-only services, permissions,
storage and backup/sync policy before admitting a real trial.

Run only the unattended operator preflight from the Pixelated checkout:

```sh
PYTHONPATH=engine/runtime/tests/python:engine/runtime:../latency_fingerprinting/src \
  N11_SYNTHETIC_PLAYER_TEST=1 python -m unittest \
  scenarios.test_healthy_capture_handoff.HealthyHandoffTests.test_unattended_operator_handoff
```

The synthetic runner uses an artificial clock. Its issue and completion records
exercise ordering and custody. They cannot establish a Mac latency budget.


To exercise the complete private host entry with synthetic inputs, run the
following from the producer checkout. The fixture submits only to its temporary
inbox. It uses the real campaign service, runner, signaling relay, player
recorder, private writer and core reader with a simulated camera and socket
transport. The headless browser loads an in-memory document.

```sh
PYTHONPATH=engine/runtime/tests/python:engine/runtime:../latency_fingerprinting/src \
  N11_SYNTHETIC_PLAYER_TEST=1 python -m unittest scenarios.test_private_healthy_host
```

Before real admission verify the tested revisions and image, camera declaration
and paired receiver, an owner-only Mac-local mount with compatible UID and
permissions, and local-only handling of Chromium state, logs and artifacts.
The host's issue/deadline predicate must reflect the runner's current lease.
The browser clock cannot establish the runner deadline.

### Proposed private acquisition v1

The isolated entry retains the accepted challenge, negotiated session, browser
rows, paired engine rows, original decoded engine poll responses (including
cached and pre-start snapshots), and browser events from recording start through
completion. Poll delivery occurs inside the lease. An engine timestamp can
predate the first delivery. Each source retains its own origin in milliseconds:
browser recording start, engine recorder start, or event run start. Runner
issuance, deadline and healthy bounds remain separate monotonic nanoseconds.

The proposed phase preimage is the exact UTF-8 content of `acquisition.json`,
produced with two-space JSON indentation and a final newline. The private writer
hashes those bytes and places the digest in the TAR's
`privateHealthyAcquisition` declaration. The runner independently hashes the
exact TAR against the receipt. The poll objects preserve the decoded JSON fields;
HTTP framing and wire encoding are outside this proposal. The workload and
versions in the preflight are synthetic operator declarations.

The offline path carries `synthetic_preflight`. The contained evidence format and its
`sourceLocalPhase` declaration remain separate. Before any live attempt, review
this private mapping, identify and verify the independent local source of each
operator declaration, and approve a single Mac-local trial and its retention
window. The synthetic command above exercises the privately mounted player;
the public player route has no entry for private acquisition.

### Private runner witness and proposed genuine handoff

The isolated operator now emits an owner-only, create-only
`receipt-<binding>-runner_witness.json` after successful runner custody.
`n11-private-runner-witness-v3` names the camera signaling session, accepted
challenge, campaign declaration, runner times, actual receiver socket, and
SHA-256 of the retained phase and TAR. The runner freezes its own campaign
declaration before healthy start, compares its signaling session and challenge
with the retained phase, hashes the exact phase bytes against the private
writer's digest, and consumes the TAR through the existing camera receipt.
A failed comparison prevents witness publication. A witness is required in
addition to issuance and completion for this private handoff. The witness preserves the admitted purpose.

A proposed genuine handoff would join three independently owned records for
one approved attempt, entirely on the operator machine:

| Source | Required binding |
| --- | --- |
| Native workload launcher and local operator | Bind the approved workload alias and seed to the launched game ID, package version and arguments, image digest, producer/core revisions and observed Node/Chromium versions. Bind this declaration to the same dedicated session and one-shot launch. The game package lock identifies an intended executable; the camera's workload declaration supplies an alias and seed. Neither alone proves which process ran. |
| Camera and runner | Match the approved session to the accepted offer and peer/pipeline generation; retain one run/source/challenge, issued/deadline/receipt times, healthy bounds, observed GStreamer/runtime and fixed encoder profile. The current witness records the runtime declaration. Verification of the encoder profile must also use the underlying camera evidence. |
| Receiver and independent reviewer | Match negotiated session and socket to the runner, preserve unfiltered decoded polls, emitted events, per-source origins and bytes. Hash the phase against its writer declaration in the TAR and the independent witness. Hash the exact TAR against runner completion. Inspect the raw bundle and verify whole-phase coverage without translating browser wall-clock times into runner monotonic time. |

The private route requires an execution record from the native launcher. The
isolated host can inject a PrivateNativeExecution capability into its process
manager. It checks the configured executable against the installed Debian
package owner, version and package file checksum, and retains its SHA-256.
A successful child spawn with the exact executable and arguments establishes
a fresh launch identity. Session cleanup, stream restart, process replacement,
child error or exit invalidates it. This assumes the approved native image and
its executable and package database remain immutable through the trial.

Only an opted-in camera child inherits the local execution-query descriptor.
It is pinned to the launch present when that camera starts. Runner witness v3
requires the same launcher record before issuance and at completion, and joins
it to the dedicated camera session and the healthy player game ID. Both the
witness and the private TAR remain synthetic in preflight. Before a genuine
trial, verify the exact native image and tools on the Mac and review a separate
one-attempt live capability. A launcher receipt attests process execution;
frame contents and the gameplay scene require their own evidence if claimed.

#### Admission and final private export

The ordinary service installs no grant consumer. The isolated host must supply
an external authority that atomically spends one unexpired grant for the exact
scope, including native launch, session, approved plan and revisions, profile,
private directories and SHA-256 of the exact approved context bytes. The
authority must enforce expiry, revocation and replay protection across restarts.
An inbox request, the local consumption record, or a browser callback cannot
authorize an attempt. Consumption precedes runtime creation; failure does not
refund the grant. There is no grant issuer or saved activation setting here.

The dedicated page resolves export inputs against the runner's current
challenge. The exporter retains the admitted context bytes verbatim and binds
their digest and the phase digest into the TAR. Injected runtimes always
produce synthetic preflights. The native branch requires pinned Node, Chromium,
GStreamer, native image and checkout versions. Its private artifacts carry
`private_pending_review`; public real-observation adoption rejects the private
marker under either purpose.

Witness v3 binds the admitted scope to runner custody. A completed export also
requires a finished campaign index and `private-trial-export.json`. This last
record links the witness digest to the exact N5 experiment digest after owned
cleanup, complete N5 evidence and a comparison of healthy phase bounds using
the runner's monotonic origin. Independently inspect the retained N5 bytes with
`inspect-experiment` and the browser TAR with the raw reader. Preserve partial
files and the consumed attempt on failure.
