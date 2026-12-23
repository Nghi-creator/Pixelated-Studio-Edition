# Research launchers and acquisition tools

These tools are explicit research entry points. Python modules use the
`engine/runtime` package root; invoke them from that directory with `python -m`
or use the documented launcher. Package scripts resolve the current locations.

| Directory | Responsibility |
| --- | --- |
| `scenario_fixtures/` | Contained scenario preflight/pilot and private healthy capture helpers |
| `native_runtime/browser/` | Native browser acceptance host/relay, receiver page and quality/continuity checks |
| `native_runtime/cost/` | Process/container/browser costs and fault lifetimes |
| `native_runtime/lifecycle/` | Browser/relay shutdown, camera-death supervision and fault-mode helpers |
| `native_runtime/observers/` | Native sampling, moving/static observer checks and base control disturbance |
| `native_runtime/shared/` | Recursive source custody inventory and atomic completion markers |
| `observations/acquisition/` | Raw, condition and resource acquisition; historical challenge launcher in legacy |
| `observations/browser/` | Raw/paired browser sampling assets and telemetry bridge |
| `observations/native/` | Contained Python paired, pacing, pressure and condition observers |
| `observations/protocols/` | Owned condition/resource declarations and pacing variants |
| `observations/receipts/` | Source/phase/resource inspection, receipt arithmetic and synthetic receipt fixtures |
| `observations/export/` | Source-bound raw observation and condition phase export |

JavaScript tests live beside their corresponding tools and fixtures.
`npm test` discovers tests in all three research script trees.
Python regression tests remain in `tests/python/qualification/` and
`tests/python/live_probes/`. The source inventory includes both script trees,
including native Python helpers copied into the contained runtime.

Condition witnesses still use multiple phases and the original receipt
format. Their writer lives in `observations/export/conditionPhases.mjs`. The standalone
paired plan launcher and historical studies are in the
[archive](../../../../legacy/README.md). Source changes invalidate earlier
source hashes. Never regenerate historical receipts against a new checkout.
