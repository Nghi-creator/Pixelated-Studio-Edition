# Research fault cases

The actual testbed fault implementations are grouped here, by case. Shared recording, export and lifecycle remain in `scripts/research/acquisition/`; browser/engine hooks call these implementations rather than duplicating their logic.

| Case | Implementation |
| --- | --- |
| Healthy playback | `cases/healthy/schedule.mjs` (pass-through control) |
| Client delay | `cases/client-delay/presentationHold.ts` |
| Fixed network delay | `cases/fixed-network-delay/schedule.mjs` |
| Variable network delay | `cases/variable-network-delay/schedule.mjs` |
| Sender queue buildup | `cases/sender-queue-buildup/schedule.mjs` |
| Host frame production slowdown | `cases/host-frame-production/hostPublication.h`, `verifyPublication.mjs` |
| Capture-to-encoder delay | `cases/capture-pre-encode/captureDelay.py`, `stageCamera.py`, `verifyDelay.mjs` |

`shared/relay/` contains the shared UDP transport and witness aggregation for the network cases.
`cases/registry.mjs` defines the case-to-runner bindings; the host and capture cases contain their own runtime eligibility and witness checks.
The isolated host/capture image Dockerfile is `shared/runtime/researchRuntime.Dockerfile`; use the `research/` directory as its Docker build context (with the same explicit base image arguments as before).
The existing runner command remains `npm run research:native`.

## Browser-initiated qualification

The paired local desktop accepts the seven allowlisted cases at the authenticated loopback research-start route. The desktop starts the same native acquisition receiver only when the correct locally qualified engine image is ready and idle. Automatic runtime switching is not part of this checkpoint. The new desktop build is required; the previously installed binary cannot handle this route. The local research preview remains the engineering qualification origin.
