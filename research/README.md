# Research fault cases

The actual testbed fault implementations are grouped here, by case. Shared recording, export and lifecycle remain in `scripts/research/acquisition/`; browser/engine hooks call these implementations rather than duplicating their logic.

| Case | Implementation |
| --- | --- |
| Healthy playback | Direct playback with zero presentation hold. The pass-through relay schedule is a transport control only. |
| Client delay | `cases/client-delay/presentationHold.ts` |
| Fixed network delay | `cases/fixed-network-delay/schedule.mjs` |
| Variable network delay | `cases/variable-network-delay/schedule.mjs` |
| Sender queue buildup | `cases/sender-queue-buildup/schedule.mjs` |
| Host frame production slowdown | `cases/host-frame-production/hostPublication.h`, `verifyPublication.mjs` |
| Capture-to-encoder delay | `cases/capture-pre-encode/captureDelay.py`, `stageCamera.py`, `verifyDelay.mjs` |

`shared/relay/` contains the shared UDP transport and witness aggregation for the network cases.
`cases/registry.mjs` defines the case-to-runner bindings; the host and capture cases contain their own runtime eligibility and witness checks.
The isolated host/capture image Dockerfile is `shared/runtime/researchRuntime.Dockerfile`; use the `research/` directory as its Docker build context (with the same explicit base image arguments as before).
Use [paired background qualification](../docs/research/README.md#paired-background-qualification)
for all seven cases. The CLI planner `npm run research:native` does not manage
paired image switching. Network cases require isolated relay instances.
Each validated native receipt is a software and release check. Analyzer
preflight, compatibility review and independent label review remain separate.

## Browser-initiated qualification

The paired local desktop accepts the seven allowlisted cases at the authenticated loopback research-start route. The desktop starts the same native acquisition receiver and selects a locally qualified engine image if an idle engine needs to change. It does not pull arbitrary images or stop an active session. The new desktop build is required; the previously installed binary cannot handle this route. The local research preview remains the engineering qualification origin.

### Background capture (local macOS engineering qualification)

Select **Run in background** and **Start experiment** to use the same native capture protocol in a dedicated installed-Chrome profile. The visible mode remains available. The background worker uses the local Node.js installation and requires a one-time Pixelated sign-in in the dedicated research Chrome profile. Each desktop launch redeems a one-use local pairing ticket automatically; it retains the dedicated browser’s Pixelated account sign-in. In macOS Privacy & Security → Local Network, allow Pixelated Studio if access is requested, and quit/relaunch Studio after granting access. No changes to the normal Chrome profile are required.

The background profile is separate from the visible qualification context; compare measurements before combining final datasets. The historical 12-feature permission-and-relaunch qualification completed a 15-second warm-up, 60-second recording, six valid windows with twelve scoring features each, and verified engine release. Automatic switches from baseline to host slowdown, host slowdown to pre-encoder delay, and pre-encoder delay back to baseline were qualified through the paired desktop in background mode; each produced six valid windows with twelve scoring features and verified release. Current native acquisitions additionally require the game process RSS metric (MiB), for thirteen scoring inputs. Earlier archives are unchanged; their original qualification receipts are not reevaluated or relabeled by the producer.

The versioned [research configuration](config/README.md) centralizes the fixed producer protocol, case catalogue and origin allowlist.
