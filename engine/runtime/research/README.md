# Latency-fingerprinting research runtime

These opt-in modules support trace collection, bounded experiments and offline
qualification. Gameplay entry points remain in the runtime root. Moving these
modules does not enable probes or change the current qualification scope.

| Directory | Responsibility |
| --- | --- |
| `tracing/` | Camera stage trace configuration, hooks, recording and export |
| `resource_observation/` | Candidate independent private-cgroup CPU reads and opt-in condition observer seam |
| `scenario_harness/` | Bounded N5 workloads, campaign lifecycle and evidence export |
| `live_probe_control/control/` | Contracts, cadence controller, ownership/binding, transport, journal and watchdog |
| `live_probe_control/peers/` | Camera workers, peer protocol/supervision/lifetime and receiver bridge |
| `live_probe_control/capture/` | Owned game capture, browser message validation and dedicated WebRTC helpers |
| `live_probe_control/qualification/` | Action-cost protocol shared by the native browser harness |

`private_journal.py` supplies shared private journal I/O to N5 and live probes.
The `research.live_probe_control` package still exports its lifecycle controller
and contract types. Other modules use their owning subpackages directly.

Camera workers and receiver observations default to off. The contained N11
acquisition tools use the N10 browser harness to enable them for an owned
session. Keep their controller, journal, watchdog and cleanup dependencies
together. See the [archive](../../../legacy/README.md) for retired trials.

Research drivers are grouped in [`scripts/research/`](../scripts/research/README.md).
Root-level [research scripts](../../../scripts/research/) include synthetic
trace and scenario fixture exporters and a private approval transport preflight.
They are not the independent passive acquisition pipeline.

Both runtime images copy this entire package. The native acquisition driver
recursively hashes its Python sources and its own harness sources. Changing these files
changes the source context and requires fresh qualification.

The native browser driver uses the same directory list for source hashing and
checkout mounts: `research/`, `scripts/research/native_runtime/` and `scripts/research/observations/`,
plus camera/input bridge packages and root Python entry modules. Current N11 helpers are therefore included explicitly
in its Python source mounts. This source change requires fresh qualification.

The [resource observation contract](../../../docs/research/observations/resource-observation.md)
describes its separate controller clock, bounded reads and pending launcher/
inspection integration. It does not enable a fixture acquisition.

For an isolated-game worker with `N11_RECEIVER_DELIVERY_DIAGNOSTICS=1`, the
cadence operation checkpoint also retains `admission_progress` using
`n11-native-admission-progress-trace-v2` (the reader also accepts archived v1).
It brackets the existing native reads
during fresh-source admission and records previous/current capture and encoder
counts, each counter's last observed advance, their oldest timestamp, and health decisions. Its timestamps
are worker-local monotonic values; do not subtract controller or browser times.
The last 32 completed reads are retained with a total and explicit truncation
flag. A getter that throws does not produce a completed-read row.

This opt-in trace adds no native reads, retries, admission time or control
authority. It stops before journal/controller execution; ordinary workers do
not collect it. The 150 ms admission budget and 750 ms health lease remain in
force. Trace collection adds clock reads and serialization overhead, so its
source version must be qualified separately from earlier frozen evidence.

Native health requires capture and encoded counts each to have advanced within
the unchanged 750 ms lease. They may advance on different reads; advancing only
one counter never establishes health. Any counter regression remains invalid for
the port's lifetime. Admission rechecks its original deadline after each native
read, so a slow healthy getter cannot authorize journal/controller execution
after the 150 ms budget or request expiry. An in-flight getter is not preempted;
this check prevents late admission rather than bounding getter execution time.

The historical mixed/transition challenge package, launcher, and observer-only
measurement screens are in [legacy](../../../legacy/README.md).
