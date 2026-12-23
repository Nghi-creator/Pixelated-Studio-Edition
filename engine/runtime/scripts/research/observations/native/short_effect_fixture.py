"""Fixed short off/on/off engineering witness; no cadence action or auto collection."""

import json
import time
from pathlib import Path

from research.scenario_harness.lease import RuntimeLease
from scripts.research.native_runtime.cost.action_cost import GameActionCost
from scripts.research.observations.native.cadence_compatibility import (
    CompatibilityNativeScreen,
    namespace,
)
from scripts.research.observations.native.fault_cadence_binding import bind_pressure_fault
from scripts.research.observations.native.fault_cadence_fixture import (
    FaultCadenceSchedule,
    RemotePacing,
)

METHOD = "n11-owned-short-effect-witness-2.0.0"
CPU_CONTRACT = "process-cpu-clock-per-monotonic-elapsed-v1"
MODE = "engineering-game-unchanged-cost-v2"
CONDITIONS = ("control", "host_contention", "stage_pacing")
LAYOUT = "short-effect-packed-read-v1"


def selection(environment, mode):
    value = environment.get("N11_SHORT_EFFECT_FIXTURE")
    if value is None:
        return None
    revision = environment.get("N11_CADENCE_PRODUCER_REVISION", "")
    if (
        value not in CONDITIONS
        or mode != MODE
        or type(revision) is not str
        or len(revision) != 40
        or any(c not in "0123456789abcdef" for c in revision)
        or any(
            k in environment
            for k in (
                "N11_CADENCE_COMPATIBILITY",
                "N11_STAGE_OBSERVER_CONTRAST",
                "N11_FAULT_CADENCE_FIXTURE",
            )
        )
    ):
        raise ValueError("exclusive unchanged-only short-effect fixture required")
    return value


class ShortEffectSchedule(GameActionCost):
    sampler_factory = CompatibilityNativeScreen
    budget = FaultCadenceSchedule.budget

    def __init__(self, *args, effect_condition, **kwargs):
        if effect_condition not in CONDITIONS or kwargs.get("condition") != "unchanged":
            raise ValueError("fixed short effect without cadence required")
        super().__init__(*args, version="v2", **kwargs)
        self.effect_condition = effect_condition
        self.actors = self.pressure = self.lease = None
        self.rows, self.transitions = [], []
        self.next_read = 0
        self.on_request = self.off_request = self.on_ack = self.off_ack = None
        self.finished = False

    def initialize_fault(self):
        self.actors = {
            p: RemotePacing(self.service, short_effect=True, peer=p)
            for p in ("first", "second")
        }
        if self.effect_condition == "host_contention":
            directory = Path(self.local.directory) / "short-effect-lease"
            directory.mkdir(mode=0o700)
            self.lease = RuntimeLease(directory).__enter__()
            self.pressure = bind_pressure_fault(self.service, self.lease, "run-120311")

    def pressure_state(self):
        now = time.monotonic_ns()
        if self.pressure is None:
            return ["absent", 0, None, now]
        p = self.pressure
        if not p.used:
            if p.manager.children or p.manager.handles or p.lease.journal is not None:
                raise ValueError("unproven idle pressure inventory")
            return ["idle", 0, None, now]
        if p.closed:
            if (
                not p.restored
                or p.lease.journal["state"] != "clean"
                or p.manager.handles
                or any(c.poll() is None for c in p.manager.children.values())
            ):
                raise ValueError("pressure child removal unverified")
            return ["stopped", 0, None, now]
        value = p.observe()
        return [
            "active",
            value["active_workers"],
            value["worker_cpu_ns"],
            value["observed_at_ns"],
        ]

    def collect(self, *, force=False):
        now = time.monotonic_ns()
        if not force and now < self.next_read:
            return
        if len(self.rows) >= 192:
            raise ValueError("short effect sample bound")
        start = time.monotonic_ns()
        states = {p: a.read_state() for p, a in self.actors.items()}
        pressure = self.pressure_state()
        end = time.monotonic_ns()
        active = self.on_request is not None and self.off_request is None
        expected_pressure = int(active and self.effect_condition == "host_contention")
        matches = pressure[1] == expected_pressure
        for peer, value in states.items():
            expected = (
                50000
                if active
                and self.effect_condition == "stage_pacing"
                and peer == "first"
                else 0
            )
            matches = matches and value["sleep_time_us"] == expected
            if (
                not active
                and self.off_request is not None
                and self.effect_condition == "stage_pacing"
                and peer == "first"
            ):
                matches = (
                    matches
                    and value["started"] is True
                    and value["fault_restored"] is True
                )
            elif expected == 50000:
                matches = matches and value["started"] is True
            else:
                matches = matches and value["started"] is False
        if matches:
            if self.on_request is not None and self.on_ack is None:
                if end - self.on_request > 500_000_000:
                    raise ValueError("late fault-on acknowledgement")
                self.on_ack = end
                self.transitions.append({"kind": "on_ack", "at_ns": end})
            if self.off_request is not None and self.off_ack is None:
                if end - self.off_request > 500_000_000:
                    raise ValueError("late fault-off acknowledgement")
                self.off_ack = end
                self.transitions.append({"kind": "off_ack", "at_ns": end})
        else:
            pending = (
                self.off_request
                if self.off_request is not None and self.off_ack is None
                else self.on_request
                if self.on_ack is None
                else None
            )
            if pending is None or now - pending > 500_000_000:
                raise ValueError("short effect state/readback mismatch")

        def packed(v):
            return [
                v[k]
                for k in (
                    "sequence",
                    "observed_at_ns",
                    "sleep_time_us",
                    "started",
                    "fault_restored",
                    "failed",
                    "expired",
                )
            ]

        self.rows.append(
            [start, end, packed(states["first"]), packed(states["second"]), pressure]
        )
        self.next_read = now + 100_000_000

    def apply_boundary(self, slots, now, age):
        super().apply_boundary(
            slots, now, age
        )  # unchanged: records a no-op, never dispatches
        self.on_request = time.monotonic_ns()
        self.transitions.append(
            {
                "kind": "on_request",
                "at_ns": self.on_request,
                "script_age_ns": self.scene.phase()["script_age_ns"],
            }
        )
        if self.effect_condition == "host_contention":
            self.pressure.start(self.budget(2))
        elif self.effect_condition == "stage_pacing":
            self.actors["first"].start(self.budget(1))

    def begin_window(self, phase, age):
        self.collect(force=True)
        now = time.monotonic_ns()
        if phase == "baseline" and self.on_request is not None:
            raise ValueError("fault activated before baseline completed")
        if phase == "during" and (
            self.on_ack is None
            or now - self.on_ack < 500_000_000
            or self.off_request is not None
        ):
            raise ValueError("fault not settled before degraded window")
        if phase == "restored" and (
            self.off_ack is None or now - self.off_ack < 500_000_000
        ):
            raise ValueError("fault removal not settled before recovery")
        super().begin_window(phase, self.scene.phase()["script_age_ns"])

    def stop_fault(self, age):
        if (
            not 0 <= age - 11_000_000_000 <= 150_000_000
            or "during" not in self.completed_phases
        ):
            raise ValueError("short effect fixed stop boundary missed")
        self.off_request = time.monotonic_ns()
        self.transitions.append(
            {"kind": "off_request", "at_ns": self.off_request, "script_age_ns": age}
        )
        if self.effect_condition == "host_contention":
            if self.pressure.stop(self.budget(2)) is not True:
                raise ValueError("pressure cleanup unverified")
        elif self.effect_condition == "stage_pacing":
            self.actors["first"].command("stop")

    def tick(self):
        if self.finished:
            raise ValueError("short effect acquisition complete")
        if self.actors is not None:
            self.collect()
            now = time.monotonic_ns()
            for request, ack in (
                (self.on_request, self.on_ack),
                (self.off_request, self.off_ack),
            ):
                if request is not None and ack is None and now - request > 500_000_000:
                    raise ValueError("short effect acknowledgement deadline")
            age = self.scene.phase()["script_age_ns"]
            if (
                self.on_request is not None
                and self.off_request is None
                and age >= 11_000_000_000
            ):
                self.stop_fault(age)
        done = super().tick()
        if self.actors is None and self.gate.warmup is not None:
            self.initialize_fault()
        if done:
            self.collect(force=True)
            if self.off_ack is None:
                raise ValueError("missing fault-off recovery")
            payload = {
                "method": METHOD,
                "cpu_contract": CPU_CONTRACT,
                "effect_condition": self.effect_condition,
                "native_origin_ns": self.origin,
                "time_namespace": namespace(),
                "layout": LAYOUT,
                "rows": self.rows,
                "transitions": self.transitions,
                "pressure_receipt": self.pressure.receipt() if self.pressure else None,
                "live_authority": False,
                "scientific_acceptance": False,
            }
            if len(json.dumps(payload).encode()) > 60000:
                raise ValueError("short effect sidecar byte bound")
            self.emit("n11_short_effect_result", **payload)
            self.finished = True
            return True
        return False

    def close(self):
        try:
            if (
                self.pressure is not None
                and not self.pressure.closed
                and not self.pressure.stop(self.budget(2))
            ):
                raise ValueError("pressure cleanup unverified")
            if (
                self.effect_condition == "stage_pacing"
                and self.on_request is not None
                and self.off_ack is None
            ):
                if self.off_request is None:
                    self.actors["first"].command("stop")
                value = self.actors["first"].read_state()
                if value["sleep_time_us"] != 0 or not value["fault_restored"]:
                    raise ValueError("pacing cleanup unverified")
        finally:
            if self.lease is not None:
                self.lease.__exit__()
