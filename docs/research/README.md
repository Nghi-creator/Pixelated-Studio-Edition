# Latency-fingerprinting research guides

These guides describe the producer's opt-in research behavior, evidence
contracts and reusable operator procedures. Personal plans and acquisition
receipts belong in ignored `local/`.

| Area | Scope and starting points |
| --- | --- |
| [Stage tracing](stage-tracing/) | [Host tracing](stage-tracing/host-stage-tracing.md), [browser tracing](stage-tracing/browser-stage-tracing.md) and [standalone trace export](stage-tracing/stage-trace-export.md) |
| [Scenario harness](scenario-harness/) | [Scenario harness](scenario-harness/scenario-harness.md), [lifecycle](scenario-harness/lifecycle.md), [adapters](scenario-harness/adapters.md), [export](scenario-harness/experiment-export.md), [reproduction](scenario-harness/experiment-reproduction.md) and [live test procedure](scenario-harness/live-test-procedure.md) |
| [Native runtime](native-runtime/) | [Native acceptance](native-runtime/experiments/browser-native-acceptance.md), [dedicated workers](native-runtime/runtime/peer-workers.md), and [observations](native-runtime/measurement/browser-observations.md) reused by current contained acquisition. |

[Native runtime guide index](native-runtime/README.md) groups runtime, experiment, measurement and cost
procedures. [Observation results and contracts](observations/README.md) include the
[interim fixture evaluation](observations/results/interim-fixture-study.md), with its
single-session and abstention limits.
The observation index also identifies the canonical mixed/changing result in the core
and the [historical physical-challenge collector](../../legacy/docs/research/n11/physical-challenges.md).

Historical slice numbers remain in old evidence and versioned contracts.
The sibling Python core owns its calibration and matching contracts; the active
guide layout is organized by responsibility.

Runtime modules are indexed in the [research layout](../../engine/runtime/research/README.md),
and tests in the [Python test inventory](../../engine/runtime/tests/python/README.md).
Historical guides for retired trials and paired/action studies are preserved in the [legacy research documents](../../legacy/docs/research/). Do not use those historical launch commands against the current checkout. Moving guides does not change their evidence limits, acceptance requirements or control defaults.

The [N11 contained raw-observation collector](observations/raw-observation.md) records
read-only engineering samples through the existing camera/native fixture.
