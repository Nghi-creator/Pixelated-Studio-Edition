"""Contained read-only observer-cost sampling; clocks/PIDs never become live authority."""

import os
import copy
from dataclasses import asdict
import time
from pathlib import Path


class NativeScreen:
    def __init__(self, service, scene, *, record_phase=False, control_phase=None, during_fps=24, raw_observations=False):
        self.service, self.scene = service, scene
        self.raw_observations = raw_observations
        if control_phase not in (None, "baseline", "during", "restored"):
            raise ValueError("closed control measurement phase required")
        if type(during_fps) is not int or during_fps not in (24, 30):
            raise ValueError("closed measurement cadence required")
        self.during_fps = during_fps
        self.control_phase = control_phase
        self.record_phase = record_phase
        self.identities, self.samples = {}, []
        self.started = self.next_at = None

    def process(self, label, child=None, *, parent=False):
        if child is not None and child.poll() is not None:
            raise ValueError("owned measurement process exited")
        pid = os.getppid() if parent else (os.getpid() if child is None else child.pid)
        fields = Path(f"/proc/{pid}/stat").read_text().rsplit(")", 1)[1].split()
        identity = (pid, fields[19])
        if self.identities.setdefault(label, identity) != identity:
            raise ValueError("measurement process lifetime changed")
        return {"cpu_ticks": int(fields[11]) + int(fields[12]), "rss_bytes": int(fields[21]) * os.sysconf("SC_PAGE_SIZE")}

    def sample(self):
        now = time.monotonic_ns()
        if self.next_at is not None and now < self.next_at:
            return False
        if self.started is None:
            self.started = now
        start = time.monotonic_ns()
        workers = {}
        for peer_id in ("first", "second"):
            slot = self.service.active.get(peer_id)
            if slot is None or slot.owner is None or slot.failure or slot.stop.is_set() or slot.done.is_set():
                raise ValueError("measurement worker unavailable")
            observation = slot.owner.last_observation
            if observation is None or not 0 <= time.monotonic_ns() - observation[1] <= 1500000000:
                raise ValueError("native measurement observation stale")
            body = observation[0]
            if not body or body["connection_state"] != "connected" or body["ice_connection_state"] not in ("connected", "completed"):
                raise ValueError("measurement connection unavailable")
            fps = self.during_fps if self.control_phase == "during" and peer_id == "first" else 30
            if any(body[k] != v for k, v in {"configured_fps": fps, "negotiated_fps": fps, "width": 640, "height": 480, "target_bitrate": 1500000, "cpu_used": 6, "max_quantizer": 48}.items()):
                raise ValueError("measurement profile/caps changed")
            workers[peer_id] = {**self.process(peer_id, slot.owner.child), "capture_buffers": body["capture_buffers"], "encoded_buffers": body["encoded_buffers"]}
            workers[peer_id]["settings"] = {key: body[key] for key in (
                "configured_fps", "negotiated_fps", "width", "height", "target_bitrate", "cpu_used", "max_quantizer")}
            if self.raw_observations:
                workers[peer_id]["native_observation"] = dict(sequence=observation[2], received_ns=observation[1], body=copy.deepcopy(body))
                workers[peer_id]["native_generation"] = asdict(slot.owner.generation)
        parent, relay, game = self.process("parent"), self.process("relay", parent=True), self.scene.resources()
        self.samples.append({"read_start_ns": start, "read_end_ns": time.monotonic_ns(), "parent": parent, "relay": relay, "workers": workers, "game": game, **({"game_phase": self.scene.phase()} if self.record_phase else {})})
        if len(self.samples) > 24:
            raise ValueError("native screen sample bound")
        self.next_at = now + 250000000
        return now - self.started >= (2500000000 if self.control_phase is not None else 4500000000)

    def report(self):
        return {"basis": "linux_monotonic_brackets_exact_owned_process_ticks", "ticks_per_second": os.sysconf("SC_CLK_TCK"), "samples": self.samples}
