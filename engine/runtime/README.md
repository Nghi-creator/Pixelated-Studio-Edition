# Pixelated Engine Runtime

Token-gated local runtime that runs inside Docker. It owns the local engine API, Socket.IO signaling, emulator process lifecycle, Local Vault storage, WebRTC relay, input forwarding, telemetry routes, and optional native Linux game launch.

Normal users should start this through `apps/desktop`; the desktop app generates the per-run token, chooses local or LAN exposure, starts the container, and configures the HTTPS companion.

## Runtime pieces

- Express HTTP routes for health, local vault, session control, display frames, and smoke telemetry.
- Socket.IO signaling for WebRTC offer/answer/ICE, engine events, lobby state, and input.
- RetroArch/libretro launch path for `.nes` catalog and Local Vault games.
- Optional native Linux launch path using engine-owned manifests.
- Xvfb, PulseAudio, GStreamer, and Python camera bridge for VP8/Opus WebRTC streaming.
- Docker volume `pixelated-roms` for Local Vault files.
- Backend session verification before cloud ROM boot.
- Revoked browser client/access identity enforcement.

## Code map

```text
src/clients/              Browser-client identity and revocation
src/http/                 Express health, vault, session, display, and telemetry routes
src/input/                Browser key/gamepad translation and persistent input bridges
src/roms/                 Approved cloud downloads and owner-scoped Local Vault storage
src/runtime/              Registry plus native/libretro launchers and host processes
src/sessions/             Active runtime-session state
src/signaling/            Socket.IO auth, relay, lobby, input, and start-game handlers
src/telemetry/            Health and resource snapshots
tests/                    Unit coverage by runtime area
camera.py                 GStreamer WebRTC sender
private_camera_entry.py   Approval-controlled camera launcher
camera_bridge/            Camera configuration, protocol, telemetry state
research/                 Opt-in tracing, scenarios, probes and qualification
scripts/research/native_runtime/     Contained research drivers and browser checks
input_bridge/             Persistent gamepad and X11/XTest keyboard bridges
server.ts                 Runtime process entry point
```

The [Python test inventory](tests/python/README.md) lists the runtime test groups
and focused discovery commands.

See the [research runtime layout](research/README.md) for opt-in collectors,
experiments, lifecycle control and qualification modules.

## Local commands

```sh
npm install
npm run build
npm run check
npm test
```

Build the default libretro Docker image:

```sh
docker build -t pixelated-engine .
```

Run manually only for low-level runtime work. For app development, prefer the desktop app.

## Cloud game boot

Cloud sessions are approved by `services/api` before the engine boots a catalog target:

1. Web opens `/play/:gameId`.
2. Web asks the API to create a cloud session.
3. Web sends `start-game` to the local engine with the session id/token and backend-approved boot metadata.
4. Engine verifies the session with the API.
5. Engine downloads the approved HTTPS ROM target under host, size, timeout,
   and integrity constraints when needed, then boots the selected runtime.

Set the API URL when running manually:

```txt
PIXELATED_API_URL=http://127.0.0.1:4000
```

## WebRTC and stream profiles

The browser asks the API for ICE servers before negotiation and forwards that config in `start-game`. The Node runtime passes it to `camera.py` as:

```txt
PIXELATED_ICE_SERVERS=<json>
```

The browser also forwards a stream profile. Node validates it and passes it to the camera bridge as:

```txt
PIXELATED_STREAM_PROFILE=<json>
```

The camera bridge applies the profile to GStreamer framerate caps and VP8 target bitrate.
It accepts at most eight concurrent peer pipelines by default. Override the bounded
limit with `PIXELATED_MAX_STREAM_PEERS` (1–16) for a known-capacity host.

## Manual runtime configuration

Desktop startup supplies these values automatically. Low-level manual runs
must provide at least a per-run token and trusted origins:

```txt
PIXELATED_ENGINE_TOKEN=<random per-run token>
PIXELATED_ALLOWED_ORIGINS=http://localhost:5173,http://127.0.0.1:5173
PIXELATED_API_URL=http://127.0.0.1:4000
```

Cloud download limits and allowed ROM hosts are configured with
`PIXELATED_MAX_CLOUD_ROM_SIZE_BYTES`,
`PIXELATED_CLOUD_ROM_DOWNLOAD_TIMEOUT_MS`, and
`PIXELATED_ALLOWED_ROM_HOSTS`. Cloud downloads fail closed when the host
allowlist is empty, reject hosts that resolve to private or reserved network
addresses, and use the timeout as a total download deadline. Local Vault uploads use
`PIXELATED_MAX_ROM_SIZE_BYTES`.

## Native Debian runtime

The native proof-of-concept image is separate from the libretro image. It installs only the pinned Debian `main` packages listed in `native-runtime.lock.json`, embeds that lock file at `/app/native-runtime.lock.json`, and launches games through engine-owned manifests instead of database-supplied commands. Debian binary rebuild suffixes can differ by architecture, so the Dockerfile selects the corresponding pinned Neverball build for `amd64` or `arm64` and rejects unsupported architectures.

```sh
npm run build:native
npm run smoke:native
```

`npm run build:native` tags the image from the lock hash, for example:

```txt
pixelated-engine-native:debian-native-v1-46d11e8650c8
```

`npm run smoke:native` verifies the embedded lock checksum, executable paths, Xvfb boot, and headless SDL audio for every package in the lock manifest.

## Desktop image controls

The desktop launcher builds this folder locally by default. Packaged releases can prefer a prebuilt image:

```txt
PIXELATED_ENGINE_IMAGE=ghcr.io/your-org/pixelated-engine:latest
PIXELATED_ENGINE_PULL=1
PIXELATED_ENGINE_BUILD_FALLBACK=1
```

Native runtime override:

```txt
PIXELATED_ENGINE_RUNTIME_KIND=native_linux
PIXELATED_ENGINE_NATIVE_IMAGE=pixelated-engine-native:debian-native-v1-...
```

## Optional stage tracing

[Host configuration and limitations](../../docs/research/stage-tracing/host-stage-tracing.md) and
[standalone export/integration](../../docs/research/stage-tracing/stage-trace-export.md) document N4.
Disabled mode installs no probes. Synthetic software integration passes; real
Linux capture and paired CPU/FPS overhead acceptance remain pending.
