"""Closed disposable fault fixture and fixed N10-v2 host schedule; never auto-run."""

import base64
import hashlib
import json
import os
import subprocess
import sys
import time
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

from research.scenario_harness.contracts import SECOND, Budget, Timeline
from research.scenario_harness.lease import RuntimeLease
from scripts.research.native_runtime.cost.action_cost import GameActionCost
from scripts.research.native_runtime.cost.game_thread_fault import read_marker, write_marker
from scripts.research.observations.native.cadence_compatibility import (
    CompatibilityNativeScreen,
    _directory,
    bind_stage,
    namespace,
    publish_trace,
    read_trace,
)
from scripts.research.observations.native.fault_cadence_binding import (
    METHOD,
    PHASES,
    bind_pacing_stage,
    bind_pressure_fault,
)

CONDITIONS = ("host_contention", "stage_pacing")
MODES = ("engineering-game-unchanged-cost-v2", "engineering-game-action-cost-v2")


def selection(environment, mode):
    value = environment.get("N11_FAULT_CADENCE_FIXTURE")
    if value is None:
        return None
    revision = environment.get("N11_CADENCE_PRODUCER_REVISION", "")
    if (
        value not in CONDITIONS
        or mode not in MODES
        or type(revision) is not str
        or len(revision) != 40
        or any(c not in "0123456789abcdef" for c in revision)
        or any(
            k in environment
            for k in (
                "N11_CADENCE_COMPATIBILITY",
                "N11_STAGE_OBSERVER_CONTRAST",
                "N11_SHORT_EFFECT_FIXTURE",
            )
        )
    ):
        raise ValueError("exclusive closed fault-cadence fixture required")
    return value


def marker(directory, generation, suffix, *, short_effect=False):
    from research.live_probe_control.control.contracts import Generation

    generation = Generation(**generation)
    if suffix not in ("start", "stop", "state", *PHASES):
        raise ValueError("closed fixture marker required")
    return Path(directory) / (
        ("n11-short-effect-" if short_effect else "n11-fault-")
        + generation.pipeline
        + "-"
        + suffix
        + ".json"
    )


def intent(generation, action, *, short_effect=False):
    from scripts.research.observations.native.short_effect_fixture import METHOD as SHORT_METHOD

    return {
        "method": SHORT_METHOD if short_effect else METHOD,
        "generation": generation,
        "action": action,
    }


def peer_subprocess_proxy(*, short_effect=False):
    from scripts.research.observations.native.short_effect_fixture import (
        selection as short_selection,
    )

    condition = (short_selection if short_effect else selection)(
        os.environ, os.environ.get("N10_BROWSER_ACCEPTANCE_MODE")
    )
    if condition is None:
        raise ValueError("explicit fixture launcher required")
    original = subprocess.Popen

    def launch(argv, **kwargs):
        if argv != [
            sys.executable,
            "-u",
            "-m",
            "research.live_probe_control.peers.peer_worker",
            "--dedicated-peer-worker",
        ]:
            raise ValueError("exact dedicated fixture worker command required")
        environment = dict(kwargs.get("env", {}))
        for key in (
            "N11_SHORT_EFFECT_FIXTURE" if short_effect else "N11_FAULT_CADENCE_FIXTURE",
            "N11_CADENCE_PRODUCER_REVISION",
            "N10_BROWSER_ACCEPTANCE_MODE",
        ):
            environment[key] = os.environ[key]
        kwargs["env"] = environment
        code = (
            "from scripts.research.observations.native.fault_cadence_fixture import child_main; raise SystemExit(child_main(short_effect="
            + repr(short_effect)
            + "))"
        )
        return original(
            [sys.executable, "-u", "-c", code, "--dedicated-peer-worker"], **kwargs
        )

    return SimpleNamespace(
        Popen=launch, PIPE=subprocess.PIPE, TimeoutExpired=subprocess.TimeoutExpired
    )


def child_main(*, short_effect=False):
    if sys.argv[1:] != ["--dedicated-peer-worker"]:
        raise ValueError("explicit disposable worker required")
    from scripts.research.observations.native.short_effect_fixture import (
        METHOD as SHORT_METHOD,
    )
    from scripts.research.observations.native.short_effect_fixture import (
        selection as short_selection,
    )

    condition = (short_selection if short_effect else selection)(
        os.environ, os.environ.get("N10_BROWSER_ACCEPTANCE_MODE")
    )
    method = SHORT_METHOD if short_effect else METHOD
    if condition is None:
        raise ValueError("explicit fault fixture required")
    from research.live_probe_control.peers import peer_worker

    original_init, original_poll, original_close = (
        peer_worker.PeerMedia.__init__,
        peer_worker.PeerMedia.poll,
        peer_worker.PeerMedia.close,
    )
    revision = os.environ["N11_CADENCE_PRODUCER_REVISION"]

    def publish(media):
        os.close(_directory(media._compat_directory, media._compat_directory_identity))
        binding = media._compat_stage
        media._fault_sequence += 1
        value = {
            "method": method,
            "generation": media.bootstrap["generation"],
            "sequence": media._fault_sequence,
            "observed_at_ns": time.monotonic_ns(),
            "time_namespace": namespace(),
            "sleep_time_us": binding.element.get_property("sleep-time"),
            "started": binding.pacer.started,
            "expired": binding.pacer.expired,
            "failed": binding.pacer.failed or binding.fault_failed,
            "closed": binding.closed,
            "fault_restored": binding.fault_restored,
            "samples": binding.samples,
        }
        target = marker(
            media._compat_directory,
            media.bootstrap["generation"],
            "state",
            short_effect=short_effect,
        )
        pending = target.with_suffix(".pending")
        with pending.open("x") as stream:
            os.chmod(pending, 0o600)
            stream.write(json.dumps(value, allow_nan=False))
        os.replace(pending, target)

    def initialize(media, bootstrap, emit):
        original_init(media, bootstrap, emit)
        (
            bind_pacing_stage
            if short_effect or condition == "stage_pacing"
            else bind_stage
        )(media, bootstrap)
        media._fault_sequence, media._fault_next = 0, 0

    def poll(media):
        original_poll(media)
        if not short_effect and condition != "stage_pacing":
            return
        os.close(_directory(media._compat_directory, media._compat_directory_identity))
        binding, generation = media._compat_stage, media.bootstrap["generation"]
        for action in ("start", "stop") if short_effect else ("start", *PHASES, "stop"):
            path = marker(
                media._compat_directory, generation, action, short_effect=short_effect
            )
            if action in getattr(media, "_fault_seen", set()) or not path.exists():
                continue
            if read_marker(path) != intent(
                generation, action, short_effect=short_effect
            ):
                raise ValueError("foreign fault fixture intent")
            if action == "start":
                binding.start_fault()
            elif action == "stop":
                binding.fault_restored = binding.pacer.stop()
                if not binding.fault_restored:
                    raise ValueError("pacing stop unverified")
            else:
                binding.witness(action)
            media._fault_seen = getattr(media, "_fault_seen", set()) | {action}
        if (
            binding.pacer.started
            and "stop" not in getattr(media, "_fault_seen", set())
            and (
                not binding.owns()
                or binding.pacer.expired
                or binding.pacer.failed
                or binding.element.get_property("sleep-time") != 50000
            )
        ):
            raise ValueError("pacing mechanism lost")
        if time.monotonic_ns() >= media._fault_next:
            publish(media)
            media._fault_next = time.monotonic_ns() + 100_000_000

    def close(media):
        if hasattr(media, "_fault_close_ok"):
            return media._fault_close_ok
        media._fault_close_ok = False
        ok = False
        try:
            if hasattr(media, "_compat_stage"):
                binding = media._compat_stage
                binding.close()
                if short_effect or condition == "stage_pacing":
                    publish(media)
                receipt = binding.receipt(media, revision)
                applied = (
                    bool(binding.pacer.started)
                    if short_effect
                    else bool(condition == "stage_pacing" and binding.pacer.started)
                )
                receipt.update(
                    method=method,
                    fault_condition=condition,
                    producer_revision=revision,
                    worker_fault_applied=applied,
                    fault_activations=int(applied),
                )
                publish_trace(
                    media._compat_directory,
                    media.bootstrap["generation"],
                    receipt,
                    directory_identity=media._compat_directory_identity,
                )
            ok = True
        finally:
            media._fault_close_ok = bool(original_close(media) and ok)
        return media._fault_close_ok

    with (
        patch.object(peer_worker.PeerMedia, "__init__", initialize),
        patch.object(peer_worker.PeerMedia, "poll", poll),
        patch.object(peer_worker.PeerMedia, "close", close),
    ):
        return peer_worker.main()


class RemotePacing:
    def __init__(self, service, *, short_effect=False, peer="first"):
        if peer not in ("first", "second"):
            raise ValueError("closed fixture peer required")
        from scripts.research.observations.native.short_effect_fixture import (
            METHOD as SHORT_METHOD,
        )

        self.short_effect, self.peer, self.method = (
            short_effect,
            peer,
            SHORT_METHOD if short_effect else METHOD,
        )
        self.service = service
        self.slot = service.active[peer]
        self.owner = self.slot.owner
        self.child = self.owner.child
        self.generation = vars(self.owner.generation).copy()
        self.directory = service.control.directory
        self.directory_identity = (service.control.device, service.control.inode)
        self.requested = []
        self.stopping = False
        self.last_sequence = 0

    def command(self, action):
        os.close(_directory(self.directory, self.directory_identity))
        write_marker(
            marker(
                self.directory, self.generation, action, short_effect=self.short_effect
            ),
            intent(self.generation, action, short_effect=self.short_effect),
        )

    def start(self, budget):
        budget.check()
        self.command("start")

    def read_state(self):
        if (
            self.service.active.get(self.peer) is not self.slot
            or self.slot.owner is not self.owner
            or self.owner.child is not self.child
            or vars(self.owner.generation) != self.generation
            or self.child.poll() is not None
        ):
            raise ValueError("pacing target replaced")
        os.close(_directory(self.directory, self.directory_identity))
        value = read_marker(
            marker(
                self.directory, self.generation, "state", short_effect=self.short_effect
            )
        )
        if (
            value["method"] != self.method
            or value["generation"] != self.generation
            or value["time_namespace"] != namespace()
            or type(value["sequence"]) is not int
            or value["sequence"] < self.last_sequence
            or value["closed"]
            or value["failed"]
            or value["expired"]
            or not 0 <= time.monotonic_ns() - value["observed_at_ns"] <= 300_000_000
        ):
            raise ValueError("fresh exact pacing state required")
        self.last_sequence = value["sequence"]
        return value

    def observe(self, *, stopping=False):
        value = self.read_state()
        expected = 0 if stopping else 50000
        if not value["started"] or value["sleep_time_us"] != expected:
            raise ValueError("pacing state not acknowledged")
        return value

    def witness(self, phase):
        if phase != PHASES[len(self.requested)]:
            raise ValueError("ordered fault phase required")
        self.command(phase)
        self.requested.append(phase)

    def stop(self, budget):
        budget.check()
        if not self.stopping:
            self.command("stop")
            self.stopping = True
        value = self.observe(stopping=True)
        return value["fault_restored"] is True

    def receipt(self):
        value = self.observe(stopping=True)
        return {
            "method": METHOD,
            "condition": "stage_pacing",
            "generation": self.generation,
            "samples": value["samples"],
            "operation_failed": value["failed"],
            "fault_restoration": "verified"
            if value["fault_restored"]
            else "unverified",
            "live_authority": False,
            "scientific_acceptance": False,
        }


class FaultCadenceSchedule(GameActionCost):
    """Unchanged v2 action/window schedule; faults start in the existing warmup."""

    sampler_factory = CompatibilityNativeScreen

    def __init__(self, *args, fault_condition, **kwargs):
        if fault_condition not in CONDITIONS or kwargs.get("version", "v2") != "v2":
            raise ValueError("fixed v2 fault fixture required")
        super().__init__(
            *args, version="v2", **{k: v for k, v in kwargs.items() if k != "version"}
        )
        self.fault_condition = fault_condition
        self.fault = self.lease = None
        self.fault_rows = []
        self.pending_until = self.stop_deadline = None
        self.cost_done = self.fault_closed = False
        self.next_fault_read = 0

    def budget(self, seconds):
        return Budget(
            Timeline(time.monotonic_ns), time.monotonic_ns() + seconds * SECOND
        )

    def begin_window(self, phase, age):
        if self.fault is None:
            raise ValueError("fault missing at phase boundary")
        self.fault.witness(phase)
        super().begin_window(phase, age)

    def collect_fault(self, *, force=False):
        now = time.monotonic_ns()
        if not force and now < self.next_fault_read:
            return
        if len(self.fault_rows) >= 192:
            raise ValueError("fault sample bound")
        start = time.monotonic_ns()
        value = self.fault.observe()
        if self.fault_condition == "stage_pacing":
            value = {
                k: value[k]
                for k in (
                    "sequence",
                    "observed_at_ns",
                    "sleep_time_us",
                    "started",
                    "failed",
                    "expired",
                )
            }
        self.fault_rows.append(
            {"read_start_ns": start, "read_end_ns": time.monotonic_ns(), "value": value}
        )
        self.next_fault_read = now + 100_000_000

    def start_fault(self):
        if self.fault_condition == "stage_pacing":
            self.fault = RemotePacing(self.service)
        else:
            directory = Path(self.local.directory) / "fault-lease"
            directory.mkdir(mode=0o700)
            self.lease = RuntimeLease(directory).__enter__()
            self.fault = bind_pressure_fault(self.service, self.lease, "run-120309")
        self.fault.start(self.budget(2))
        self.pending_until = time.monotonic_ns() + 500_000_000

    def tick(self):
        if self.fault_closed:
            raise ValueError("fault acquisition already complete")
        if self.cost_done:
            try:
                stopped = self.fault.stop(self.budget(2))
            except (FileNotFoundError, ValueError):
                if time.monotonic_ns() < self.stop_deadline:
                    return False
                raise
            if not stopped:
                raise ValueError("fault cleanup unverified")
            receipt = self.fault.receipt()
            if [s["phase"] for s in receipt["samples"]] != list(PHASES):
                raise ValueError("fault phase acknowledgements missing")
            payload = {
                "method": METHOD,
                "fault_condition": self.fault_condition,
                "native_origin_ns": self.origin,
                "time_namespace": namespace(),
                "rows": self.fault_rows,
                "receipt": receipt,
                "live_authority": False,
            }
            if len(json.dumps(payload).encode()) > 60000:
                raise ValueError("fault sidecar byte bound")
            self.emit("n11_fault_cadence_result", **payload)
            self.fault_closed = True
            return True
        if self.fault is not None:
            try:
                self.collect_fault()
            except (FileNotFoundError, ValueError):
                if time.monotonic_ns() < self.pending_until:
                    return False
                raise
        done = super().tick()
        if self.fault is None and self.gate.warmup is not None:
            self.start_fault()
        if done:
            self.collect_fault(force=True)
            self.cost_done = True
            self.stop_deadline = time.monotonic_ns() + SECOND
        return False

    def close(self):
        try:
            if (
                self.fault is not None
                and not self.fault_closed
                and self.fault.stop(self.budget(2)) is not True
            ):
                raise ValueError("aborted fault cleanup unverified")
        finally:
            if self.lease is not None:
                self.lease.__exit__()


def emit_receipts(directory, slots, emit, origin_ns, *, short_condition=None):
    from scripts.research.observations.native.short_effect_fixture import METHOD as SHORT_METHOD

    method = SHORT_METHOD if short_condition is not None else METHOD
    emit(
        "n11_short_effect_context"
        if short_condition is not None
        else "n11_fault_cadence_context",
        method=method,
        native_origin_ns=origin_ns,
        time_namespace=namespace(),
        fault_activations=int(short_condition != "control"),
        live_authority=False,
    )
    for slot in slots:
        value = read_trace(directory, vars(slot.owner.generation))
        if value.get("method") != method or value.get("time_namespace") != namespace():
            raise ValueError("fault trace context mismatch")
        raw = json.dumps(value, separators=(",", ":"), allow_nan=False).encode()
        chunks = [raw[i : i + 12000] for i in range(0, len(raw), 12000)]
        for i, chunk in enumerate(chunks):
            emit(
                "n11_short_effect_stage_chunk"
                if short_condition is not None
                else "n11_fault_cadence_stage_chunk",
                method=method,
                peer=slot.peer_id,
                index=i,
                count=len(chunks),
                sha256=hashlib.sha256(raw).hexdigest(),
                payload=base64.b64encode(chunk).decode(),
                live_authority=False,
            )
