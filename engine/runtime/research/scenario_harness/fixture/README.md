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

Before another setup attempt, review its bounded scope and inspect the previous
receipt. Source or recipe changes need a new identity before any research use.
Successful setup alone would not demonstrate an actual fault, an N6 label, an
independent group, diagnostic utility or N11 acceptance.
