"""Explicit fault lifecycle bindings; no launcher, collection, or activation on import."""

import os
import re
import time
from types import SimpleNamespace
from uuid import uuid4

from research.live_probe_control.control.contracts import Generation
from research.scenario_harness.contracts import SECOND, Resource
from research.scenario_harness.pacing_runtime import CapturePacer
from research.scenario_harness.pressure import PressureWorkers
from scripts.research.observations.native.cadence_compatibility import (
    StageBinding,
    bind_stage,
    prepare_null,
)

METHOD = "n11-owned-fault-cadence-binding-v1"
PHASES = ("baseline", "during", "restored")


def next_phase(samples, phase):
    if len(samples) >= len(PHASES) or phase != PHASES[len(samples)]:
        raise ValueError("ordered actual fault witnesses required")


class PressureFault:
    """One existing pressure worker with a separate caller-held durable lease.

    Caller must stop in finally with a fresh bounded cleanup budget, before
    releasing the lease, including a partially failed start. Cadence restoration
    and this fault's cleanup are independent outcomes.
    """

    def __init__(self, lease, run_id, generation, owns, *, processes=None):
        if (
            not isinstance(generation, Generation)
            or not callable(owns)
            or not isinstance(run_id, str)
            or re.fullmatch(r"run-[1-9][0-9]{0,9}", run_id) is None
            or int(run_id[4:]) > 2**31 - 1
            or lease.fd is None
            or lease.journal is not None
        ):
            raise ValueError("fresh separate fault lease and exact generation required")
        self.lease, self.run_id, self.generation, self.owns = (
            lease,
            run_id,
            generation,
            owns,
        )
        self.resources = (Resource("pressure", uuid4().hex, generation.pipeline),)
        self.manager = PressureWorkers(lease, self.resources, processes)
        self.used = self.failed = self.closed = self.restored = False
        self.samples = []

    def start(self, budget):
        if self.used or self.closed or self.owns() is not True:
            raise ValueError("fresh owned pressure fixture required")
        self.used = True
        try:
            self.lease.begin(SimpleNamespace(run_id=self.run_id), self.resources)
            self.manager.start(40 * SECOND, budget)
        except BaseException:
            self.failed = True
            raise

    def observe(self):
        if not self.used or self.closed or self.failed or self.owns() is not True:
            self.failed = True
            raise ValueError("pressure fixture ownership lost")
        try:
            active, cpu = self.manager.counters()
            if active != 1:
                raise ValueError("exact pressure child unavailable")
            return {
                "observed_at_ns": time.monotonic_ns(),
                "active_workers": active,
                "worker_cpu_ns": cpu,
            }
        except BaseException:
            self.failed = True
            raise

    def witness(self, phase):
        try:
            next_phase(self.samples, phase)
            row = dict(phase=phase, **self.observe())
            self.samples.append(row)
            return dict(row)
        except BaseException:
            self.failed = True
            raise

    def stop(self, budget):
        if self.closed:
            return self.restored
        # Capture loss must not prevent cleanup of our exact pidfd-owned child.
        try:
            ok = self.manager.stop(budget) is True
            if ok:
                ok = self.manager.counters()[0] == 0
        except Exception:  # noqa: BLE001 - retain unverified cleanup for any hook failure.
            ok = False
        if self.lease.journal is not None:
            try:
                self.lease.finish(ok)
            except Exception:  # noqa: BLE001 - a failed durable finish cannot prove clean.
                ok = False
        self.restored = ok
        self.closed = ok  # Keep exact handles available after failed cleanup.
        return ok

    def receipt(self):
        return {
            "method": METHOD,
            "condition": "host_contention",
            "generation": dict(vars(self.generation)),
            "samples": [dict(s) for s in self.samples],
            "started": self.used,
            "active_workers_requested": 1,
            "child_failsafe_ns": 40 * SECOND,
            "operation_failed": self.failed,
            "fault_restoration": "verified" if self.restored else "unverified",
            "fault_lease_state": self.lease.journal["state"]
            if self.lease.journal
            else "absent",
            "live_authority": False,
            "scientific_acceptance": False,
        }


class PacingStageBinding(StageBinding):
    """Insert one fixed idle identity on the known edge while NULL, then trace.

    No pipeline strings, arbitrary elements or live relinking. CapturePacer owns
    the exact element and keeps its original 40-second minimum watchdog.
    """

    def __init__(self, pipeline, gst, owns, *, timer=None):
        self.external_owns = owns
        self.fault_restored = False
        self.fault_failed = False
        self.samples = []
        result, state, pending = pipeline.get_state(0)
        if (
            result == gst.StateChangeReturn.FAILURE
            or state not in (gst.State.NULL, gst.State.READY)
            or pending != gst.State.VOID_PENDING
        ):
            raise ValueError("pre-offer idle fixture pipeline required")
        prepare_null(pipeline, gst)
        before, after = (
            pipeline.get_by_name("captured"),
            pipeline.get_by_name("pre_encoder_queue"),
        )
        if (
            before is None
            or after is None
            or pipeline.get_by_name("n11_cadence_fault_pacer") is not None
        ):
            raise ValueError("exact unused fixture pacing edge required")
        src, sink = before.get_static_pad("src"), after.get_static_pad("sink")
        if src.get_peer() != sink:
            raise ValueError("foreign fixture pacing edge")
        element = gst.ElementFactory.make("identity", "n11_cadence_fault_pacer")
        if element is None:
            raise ValueError("fixed pacing identity unavailable")
        for name, value in (
            ("sleep-time", 0),
            ("sync", False),
            ("drop-probability", 0.0),
            ("signal-handoffs", False),
        ):
            element.set_property(name, value)
        added = pipeline.add(element)
        if added is False:
            raise ValueError("pacing element admission failed")
        unlinked = False
        try:
            before.unlink(after)
            unlinked = src.get_peer() is None and sink.get_peer() is None
            if not unlinked or not before.link(element) or not element.link(after):
                raise ValueError("fixed pacing link failed")
        except BaseException:
            before.unlink(element)
            element.unlink(after)
            pipeline.remove(element)
            if unlinked and not before.link(after):
                raise ValueError("pacing construction rollback unverified")
            raise
        self.element, self.before, self.after = element, before, after
        self.pipeline = pipeline
        self.pacer = CapturePacer(
            element, self.owns, **({"timer": timer} if timer else {})
        )
        try:
            super().__init__(pipeline, gst)
        except BaseException:
            # StageBinding closes any installed probes before propagating.
            self.pacer.stop()
            raise

    def owns(self):
        return (
            self.external_owns() is True
            and self.pipeline.get_by_name("n11_cadence_fault_pacer") == self.element
            and self.before.get_static_pad("src").get_peer()
            == self.element.get_static_pad("sink")
            and self.element.get_static_pad("src").get_peer()
            == self.after.get_static_pad("sink")
        )

    def start_fault(self):
        if self.closed:
            raise ValueError("closed pacing fixture")
        self.pacer.start(40 * SECOND)

    def witness(self, phase):
        try:
            next_phase(self.samples, phase)
            if (
                self.closed
                or self.fault_failed
                or not self.pacer.started
                or self.pacer.expired
                or self.pacer.failed
                or not self.owns()
                or self.element.get_property("sleep-time") != 50000
            ):
                raise ValueError("active exact pacing witness unavailable")
            row = {
                "phase": phase,
                "observed_at_ns": time.monotonic_ns(),
                "sleep_time_us": 50000,
            }
            self.samples.append(row)
            return dict(row)
        except BaseException:
            self.fault_failed = True
            raise

    def close(self):
        if getattr(self, "closed", False):
            return
        # Stop the fault before freezing stage evidence or tearing down media.
        try:
            self.fault_restored = self.pacer.stop()
        finally:
            super().close()

    def receipt(self, media, revision):
        value = super().receipt(media, revision)
        value.update(
            method=METHOD,
            condition="stage_pacing",
            samples=[dict(s) for s in self.samples],
            fault_restoration="verified" if self.fault_restored else "unverified",
            operation_failed=self.fault_failed,
            pacing_failed=self.pacer.failed,
            pacing_expired=self.pacer.expired,
            scientific_acceptance=False,
        )
        return value


def bind_pacing_stage(media, bootstrap):
    """Reuse the existing parent/capture/directory pins on the explicit fixture seam."""
    if media.closed or media.offer is not None or media.bootstrap != bootstrap:
        raise ValueError("exact pre-offer media bootstrap required")
    generation = dict(bootstrap["generation"])
    pipeline = media.pipeline

    def owns():
        return (
            not media.closed
            and media.pipeline is pipeline
            and media.bootstrap["generation"] == generation
            and media.capture_lease is not None
            and media.capture_lease.healthy(force=True) is True
        )

    bind_stage(media, bootstrap, factory=lambda p, g: PacingStageBinding(p, g, owns))


def bind_pressure_fault(service, lease, run_id, *, processes=None):
    """Pin both existing host slots and require a different fault lease directory."""
    from research.live_probe_control.control.probe_transport import EngineeringControl

    control = service.control
    if (
        not isinstance(control, EngineeringControl)
        or service.source != "isolated_game"
        or not control.matches_source("isolated_game")
        or set(service.active) != {"first", "second"}
    ):
        raise ValueError("exact owned two-peer game fixture required")
    info = os.fstat(lease.directory_fd)
    if (info.st_dev, info.st_ino) == (control.device, control.inode):
        raise ValueError("fault lease must be separate from cadence journal")
    slots = dict(service.active)
    owners = {peer: slot.owner for peer, slot in slots.items()}
    children = {peer: owner.child for peer, owner in owners.items()}
    generations = {peer: owner.generation for peer, owner in owners.items()}

    def owns():
        try:
            if (
                service.control is not control
                or service.source != "isolated_game"
                or set(service.active) != set(slots)
            ):
                return False
            for peer, slot in slots.items():
                if (
                    service.active[peer] is not slot
                    or slot.owner is not owners[peer]
                    or slot.owner.child is not children[peer]
                    or slot.failure is not None
                    or slot.owner.generation != generations[peer]
                    or slot.owner.child.poll() is not None
                ):
                    return False
            control.check_capture()
            return True
        except (ValueError, OSError):
            return False

    if not owns():
        raise ValueError("live exact game capture and workers required")
    return PressureFault(lease, run_id, generations["first"], owns, processes=processes)
