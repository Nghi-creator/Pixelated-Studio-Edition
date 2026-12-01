# N5 operator checks

`fixture_preflight.py` runs the explicit
[experimental setup fixture](../../../research/scenario_harness/fixture/README.md).
It requires an immutable image and exclusive output directory, starts no fault
campaign, and retains unavailable/cleanup outcomes. Ordinary engine startup does
not invoke it.
