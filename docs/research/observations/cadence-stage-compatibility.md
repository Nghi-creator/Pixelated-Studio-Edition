# Opt-in cadence/stage compatibility fixture

This fixture adds bounded stage observations to the existing N10 owned-game v2
unchanged/action acquisition. It leaves normal camera/dedicated-peer behavior,
the N4/N5 mode guard, production dispatch, controller journal, receiver leases,
watchdogs and IPC limits unchanged. It injects no CPU load or pacing fault.

The host API accepts only `engineering-game-unchanged-cost-v2` and
`engineering-game-action-cost-v2`, with the explicit option
`cadenceCompatibility: {producerRevision: "<40-hex-base-revision>"}`. Original
calls without this option retain their previous behavior. The option enables
the fixture-only exact-worker launcher, never an arbitrary pipeline or setter.
The normal child-environment filter stays unchanged; only the three validated
fixture declarations are forwarded by this launcher.

Before any offer, the owned worker's pipeline is observed NULL, the existing N4
bounded trace binding is installed, then the pipeline returns READY. The original
generation and pinned game/display capture lease remain in force. Trace collection
preserves segments/PTS instead of remapping frames around caps changes. On close,
probes are removed and the frozen trace is published to an exclusive private
generation-bound file before the ordinary media teardown. Failed trace closure
cannot become successful worker cleanup.

After both workers exit cleanly, the native fixture retains their trace receipts
as ordered hashed chunks below the existing line budget. Native window samples
also retain exact source-counter read brackets, receipt times and generations.
The existing 1024-event observer is not enlarged or used as a long-window prefix.
The collector retains its 2000-frame/10000-event total limits.

## Historical reviewed operator

The standalone study launcher was retired. The [original operator guide](../../../legacy/docs/research/n11/cadence-stage-compatibility.md) preserves its invocation, review, source custody and evidence constraints. The contained worker contract above remains a reference for the shared implementation.

Each fresh case reuses the original 640×480 owned Frozen-Bubble source, balanced
30 FPS/1500 kbps profile, two native workers/browser viewers and original v2
schedule: baseline at script 3s, boundary at 6s, comparison at 8s and restored
window at 14s; measured native windows last 2.5s. The action case requests 24 FPS
for five seconds with the unchanged seven-second reservation. The unchanged case
creates no action intent. These short windows are not N5's 30-second phases.
Existing 32/36-second completion/outer limits, receiver lease and cleanup budgets
remain. No source, scene complexity, dose or threshold search is performed.

The existing native operator uses two container CPUs/768 MiB, a loopback-only
published relay and the host Chromium receiver. This differs from the one-CPU
N5 internal-network/Gst-receiver pilot. Freeze the exact cached image, browser,
runtime versions and source hashes; do not claim old qualification transferred.
Local VPN/network changes can affect this transport and must be retained as
possible context, not silently blamed or erased after a failure.

Every attempted raw report survives in a private complete two-slot ledger.
Independent consumer inspection runs after each case. A failed/uncertain case,
negative screen, missing inspection, source drift or unconfirmed cleanup stops
the suffix without retry/replacement. SIGINT/SIGTERM stops admission of another
case while the current bounded operator finishes its own cleanup; it does not
refund a reservation or manufacture cancellation/restoration proof.

The sibling `latency_fingerprinting` checkout and its `.venv/bin/python` previously supplied
the historical detached `inspect-cadence-compatibility` command. It is not a current core CLI command; use the matching historical checkout to reproduce prior evidence. Keep the inspected source
and raw reports with the review. A met screen establishes only this short healthy
binding compatibility. Fault coexistence, new-context mechanism qualification,
N6/N7/N8/N9 inputs, diagnostic utility and production authority remain separate.
