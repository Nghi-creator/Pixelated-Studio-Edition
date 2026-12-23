# Contained engineering controller dispatch

The dedicated peer worker can run the existing cadence controller through an
explicit local engineering configuration. It supports `isolated_synthetic` media and an explicitly pinned
`isolated_game` experiment. Normal `production` x99/Pulse workers reject the configuration
in the camera adapter, bootstrap protocol and child runner. The normal camera
worker option does not enable it. There is no network or browser mutation endpoint.

This exercises ownership, bounded action execution and restoration; it does not
qualify a live relief family. Results retain `live_authority=false`. Receiver
observations in contained tests come from native Gst sinks or the actual Chromium
collector through the authenticated relay. Both retain declared engineering
semantics; neither supplies perceptual quality proof.

## Explicit configuration and local calls

The host first opens an `EngineeringControl` for one existing private directory
and typed policy:

```python
from research.live_probe_control.control.probe_transport import EngineeringControl
from research.live_probe_control.peers.camera_workers import CameraWorkers

control = EngineeringControl.open(private_directory, policy)
workers = CameraWorkers(
    profile, "[]", 2, source="isolated_synthetic", control=control,
)
```

The directory is selected once for the owner/session. Configuration pins its
path, device/inode and policy. Every child generation uses that same directory;
peer IDs and requests cannot choose another one. `CadenceJournal` retains its
private-file, no-follow, nonblocking exclusive lease and durable intent rules.
No new persistent budget format is introduced.

After establishing a current receiver binding and fresh native/declared progress
with [local admission](local-owner.md), the owner prepares a draft and calls
`dispatch(owner, draft)`. Dispatch rechecks the issued draft, binding, expiry,
policy and configured directory. It returns a process-local `ProbeOperation`.
Only one operation may be active per owner scope and per worker slot. Separate
scopes/peers still contend on the same controller journal lease; they cannot
reserve independent per-peer budgets. Repeating dispatch with the same issued
draft returns its original generation-bound handle without issuing another action.

Immutable draft flags describe the preparation receipt and stay false; a draft
is not an execution permission. Engineering dispatch additionally requires the
explicit configuration above. The operation's `status` becomes `running`, then
`observed`, `rejected` or `worker_lost`. `observed` means a typed result arrived;
inspect its outcome/restoration fields rather than assuming success. Loss without
a result leaves `result=None`. Cached handles retain their original request and
generation and never describe a replacement peer.

The owner must keep polling the camera service and supplying fresh scoped
receiver observations while waiting. `cancel(owner, operation)` requests
cancellation without requiring an unexpired admission draft. Continue supplying
receiver progress until restoration/result completes. Receiver capabilities,
foreign owner capabilities and unissued operation handles cannot cancel actions.
Closing a scope requests cancellation but stops its observation stream; teardown
and retained dirty intent may follow if independent restoration cannot be proved.
Always close the camera service as part of owned host cleanup.

## Private transport and child execution

Private IPC version `n10-peer-ipc-v3` adds closed `probe`, `probe_heartbeat` and
`probe_cancel` commands and `probe_result` replies. Bootstrap optionally carries
the fixed engineering configuration; it cannot be enabled later by a probe
message. Previous IPC versions are rejected. There is no generic property setter,
caller pipeline expression or executable payload. Replies retain the original
command hash and generation, and the result's request ID is checked before an
operation handle is updated.

The adapter reserves protocol headroom before starting an action and coalesces
the latest receiver observation at intervals of at least 150 ms. It does not
synthesize progress when no new report arrives. All private buffers, outstanding
requests, counts and deadlines remain bounded. Cancellation and result handling
run on the peer control thread, off GLib/media callbacks.

The child also keeps its main IPC/media loop responsive. A separate controller
thread performs the synchronous action under the existing exclusive journal
lease. Only the dedicated CLI worker may construct an eligible controller port;
importing the module cannot make the camera process eligible for its process-
killing watchdog. Actual source progress is checked before reserving an action.
The controller writes intent/full reservation and arms its exact-worker watchdog
before the setter. Only the request's target cadence and captured baseline are
permitted; a foreign configured cadence is never overwritten during cleanup.

A child receiver lease requires advancing observation sequence/counters and
fresh host receipt stamps. It expires after 750 ms of missing report/progress.

The browser observation sender allows one report in flight. The relay acknowledges
the exact binding ID and sequence only after forwarding to the issuing camera;
this receipt is not camera health or control authority. A 250 ms receipt timeout,
rejection or mismatched receipt stops reporting without retry. The next 200 ms
poll starts after acknowledgment, so delayed delivery cannot bunch two reports
inside the relay's unchanged 100 ms arrival gate. Camera delivery and the existing
750 ms health checks remain independently required. New senders require a relay
that supports these receipts; legacy fire-and-forget senders remain accepted.

An invalidated observation binding sends one matching
`webrtc-receiver-unbind` with `reason: "observation_invalidated"` to its browser.
The binding remains revoked and later reports cannot resume it. Normal camera
cleanup retains its unbind without a reason. The research browser records
revocation as a failure, so it cannot satisfy successful cleanup by silently
treating a rejected receiver as healthy.

Caller-reported browser elapsed time is not used as host freshness. These control
stamps use the shared Linux kernel monotonic clock of the parent and its direct
child; they are separate from child-relative trace timestamps and receiver clocks.
Readback checks native connection, source progress, profile settings and cadence.
During an issued operation, the parent admits only that operation's explicit
baseline/target transitions; arbitrary setting changes still invalidate the
binding. New drafts wait for baseline observations after completion.

Restoration requires configured and negotiated baseline cadence, unchanged
non-cadence settings, fresh source progress and at least two new receiver updates
with advancing decoded/presented counts after cleanup begins. This is a bounded
engineering restoration proof, not a quality or rate-effect assessment.

## Failure, budget and recovery

Cancellation with continuing valid receiver progress can return a verified abort.
Receiver loss, blocked native work, partial setter failure or uncertain journal
completion cannot be reported as verified restoration. Unknown results retain
dirty intent and trigger exact-worker SIGKILL by the supervisor, including failure
after a watchdog was disarmed. A hung worker that cannot reply remains bounded
by the independent watchdog, parent snapshot/reply deadlines and lifetime lease.
The game and sibling workers are outside these termination targets.

Reservations are not refunded on abort or teardown. A replacement uses the same
ledger and cannot reset action count, cumulative reservation or cooldown. Recovery
uses the existing `CadenceController.recover_after_teardown()` local procedure:
prove the exact recorded old lifetime is gone, acquire the same private lease,
retain spent budget, and label recovery `not_verified_teardown`. There is no remote
recovery command. Teardown recovery does not assert that the previous live stream
was restored.

Typed operation results are local lifecycle receipts. They are not standalone
cadence/game-browser evidence bundles and must not be presented as qualified probe
exports. Existing offline evidence roots and byte pins remain unchanged.

## Verification and remaining scope

Software protocol/owner/lease checks:

```sh
python3 -m unittest discover -s engine/runtime/tests/python \
  -p 'test_live_probe_dispatch*.py' -v
```

Inside the contained Linux native runtime, from `engine/runtime`, opt in with
`N10_NATIVE_PEER_TESTS=1` and use `-s tests/python`. The native tests exercise
completion/restoration, cancellation, repeated dispatch, budget exhaustion after
worker replacement, receiver-loss teardown, a SIGSTOP-blocked worker, and exact
old-lifetime recovery. A second decoding peer and separately owned Frozen-Bubble
game must survive. Use the [peer-worker isolation procedure](peer-workers.md)
for read-only mounts, internal-only networking and resource/deadline bounds.
Software fault tests also cover partial native setter changes, foreign cadence,
unknown results after watchdog disarm, and intent persisted before its in-memory
copy updates.

The [scoped browser observation relay](../measurement/browser-observations.md) now supplies
authenticated connection identity while retaining declared-counter semantics.
The [browser/native acceptance runner](../experiments/browser-native-acceptance.md) verifies
integrated completion/restoration and real browser observation loss, including
replacement budget retention and dirty-intent blocking. Production activation
still requires desktop acceptance, supported quality/disturbance bounds and
qualification through the actual production path. This engineering option does
not satisfy those conditions or close N10.


The [integrated synthetic disturbance screen (historical)](../../../../legacy/docs/research/n10/experiments/n10-control-disturbance.md) adds
baseline/active/restored measurements for both the controlled peer and its
unchanged sibling, plus continuous presentation traces across the setters. It
uses the same synthetic-only local dispatch boundary and does not enable real
game capture control or establish perceptual/audio/desktop qualification.


## Explicitly owned game capture

The [contained game disturbance procedure (historical)](../../../../legacy/docs/research/n10/experiments/n10-contained-game-control.md) uses
`EngineeringControl.open(private_directory, policy, scene=owned_scene)` only for
an actual live `GameScene` with its private X99 display. That creates a closed
capture descriptor for the owner, game, display and X11 socket. The matching
source is `isolated_game`; it is not interchangeable with `production` or
`isolated_synthetic`. Bootstrap rejects absent/mismatched capture descriptors.
The existing synthetic wire format remains unchanged when no scene is supplied.

The host checks scene identity before dispatch. The child pins owner/game/display
lifetimes with read-only pidfds and verifies start times, parentage, UID and
socket identity before connecting its capture pipeline. Periodic socket checks
are limited to four per second on the control path; setters force a fresh check.
Source loss invalidates the binding permanently. Loss during an action can leave
restoration unknown and the journal dirty; the exact-worker watchdog remains the
fallback. Game/display lifetime descriptors never become watchdog kill targets.
There is still no network setter, production control flag or live qualification.

The current private source bundle uses IPC v4, retaining the engineering dispatch
commands/results and adding bounded optional counter-specific timing metadata.
It does not grant new control authority or change admission, budgets or restoration.
Old bundles/receipts keep their original version; mixed live endpoints fail closed.
