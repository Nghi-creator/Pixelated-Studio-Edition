"""Opt-in stage witness on the existing dedicated N10 fixture, without faults."""
import base64
import hashlib
import json
import os
from pathlib import Path
import re
import stat
import subprocess
import sys
from types import SimpleNamespace
from unittest.mock import patch

from research.live_probe_control.control.contracts import Generation
from research.tracing.camera_trace import HostTraceRecording
from research.tracing.camera_trace_config import TraceConfig
from research.tracing.camera_trace_hooks import install_host_trace

METHOD = "n11-cadence-stage-compatibility-v1"
MODES = ("engineering-game-unchanged-cost-v2", "engineering-game-action-cost-v2")
MAX_BYTES = 2 * 1024 * 1024


def compatibility_enabled(environment, mode):
    flag = environment.get("N11_CADENCE_COMPATIBILITY")
    if flag is None:
        return False
    if (flag != "1" or mode not in MODES or
        re.fullmatch(r"[0-9a-f]{40}", environment.get("N11_CADENCE_PRODUCER_REVISION", "")) is None):
        raise ValueError("explicit cadence compatibility mode/revision required")
    return True


def namespace():
    value = os.stat("/proc/self/ns/time")
    return dict(device=value.st_dev, inode=value.st_ino)


def trace_name(generation):
    value = Generation(**generation)
    return "n11-cadence-" + value.pipeline + ".json"


def _directory(path, identity=None):
    fd = os.open(path, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
    info = os.fstat(fd)
    if (info.st_uid != os.getuid() or info.st_mode & 0o077 or
        identity is not None and (info.st_dev, info.st_ino) != identity):
        os.close(fd)
        raise ValueError("private owned directory required")
    return fd


def publish_trace(directory, generation, value, *, directory_identity=None):
    raw = json.dumps(value, allow_nan=False, separators=(",", ":")).encode()
    if not 0 < len(raw) <= MAX_BYTES:
        raise ValueError("bounded stage receipt required")
    fd = _directory(directory, directory_identity)
    pending = trace_name(generation) + ".pending"
    try:
        with os.fdopen(os.open(pending, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW,
                               0o600, dir_fd=fd), "wb") as stream:
            stream.write(raw); stream.flush(); os.fsync(stream.fileno())
        try:
            os.link(pending, trace_name(generation), src_dir_fd=fd, dst_dir_fd=fd, follow_symlinks=False)
            os.fsync(fd)
        finally:
            os.unlink(pending, dir_fd=fd)
    finally:
        os.close(fd)


def read_trace(directory, generation):
    fd = _directory(directory)
    try:
        child = os.open(trace_name(generation), os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK, dir_fd=fd)
        with os.fdopen(child, "rb") as stream:
            info = os.fstat(stream.fileno())
            if (not stat.S_ISREG(info.st_mode) or info.st_uid != os.getuid() or
                info.st_mode & 0o077 or not 0 < info.st_size <= MAX_BYTES):
                raise ValueError("bounded owned trace required")
            raw = stream.read(MAX_BYTES + 1)
            if len(raw) != info.st_size:
                raise ValueError("stage receipt changed")
        value = json.loads(raw)
        if value.get("generation") != generation or value.get("closed") is not True:
            raise ValueError("stage receipt ownership/closure mismatch")
        return value
    finally:
        os.close(fd)


class StageBinding:
    """Install on NULL before any offer; retain segments instead of remapping PTS."""
    def __init__(self, pipeline, gst):
        self.pipeline, self.gst = pipeline, gst
        self.recording = HostTraceRecording(TraceConfig(budget_ns=50_000_000))
        self.binding = None
        self.closed = False
        if pipeline.set_state(gst.State.NULL) == gst.StateChangeReturn.FAILURE:
            raise ValueError("fixture NULL transition failed")
        result, state, pending = pipeline.get_state(gst.SECOND)
        if result == gst.StateChangeReturn.FAILURE or state != gst.State.NULL or pending != gst.State.VOID_PENDING:
            raise ValueError("fixture not NULL")
        try:
            self.binding = install_host_trace(pipeline, self.recording, gst)
            if self.binding is None or pipeline.set_state(gst.State.READY) == gst.StateChangeReturn.FAILURE:
                raise ValueError("fixture stage binding unavailable")
        except BaseException:
            self.close()
            raise

    def close(self):
        if self.closed:
            return
        if self.binding is not None:
            self.binding.close("completed")
        self.recording.finish()
        self.closed = True

    def receipt(self, media, revision):
        if not self.closed:
            raise ValueError("freeze trace before receipt")
        return dict(method=METHOD, generation=media.bootstrap["generation"],
                    worker_origin_ns=media.origin, time_namespace=namespace(),
                    stream_origins_ns=[s.origin for s in self.recording.streams],
                    trace=self.recording.snapshot(revision), closed=True,
                    live_authority=False, fault_activations=0)


def bind_stage(media, bootstrap, *, factory=StageBinding):
    """The dedicated child reuses pins already verified against its real parent."""
    from research.live_probe_control.control.probe_transport import EngineeringControl
    if bootstrap["body"]["source"] != "isolated_game" or media.capture_lease is None:
        raise ValueError("owned isolated game required")
    config = EngineeringControl.from_wire(bootstrap["body"]["control"])
    if (not config.matches_source("isolated_game") or config.capture.owner_pid != os.getppid()
        or media.capture_lease.context != config.capture
        or media.capture_lease.healthy(force=True) is not True):
        raise ValueError("existing exact parent-owned capture pins required")
    directory_fd = _directory(config.directory, (config.device, config.inode))
    os.close(directory_fd)
    media._compat_directory = config.directory
    media._compat_directory_identity = (config.device, config.inode)
    media._compat_stage = factory(media.pipeline, media.gst)


def child_main():
    if sys.argv[1:] != ["--dedicated-peer-worker"]:
        raise ValueError("explicit disposable worker required")
    from research.live_probe_control.peers import peer_worker
    revision = os.environ.get("N11_CADENCE_PRODUCER_REVISION", "")
    if not compatibility_enabled(os.environ, os.environ.get("N10_BROWSER_ACCEPTANCE_MODE")):
        raise ValueError("explicit compatibility fixture required")
    original_init, original_close = peer_worker.PeerMedia.__init__, peer_worker.PeerMedia.close

    def initialize(media, bootstrap, emit):
        original_init(media, bootstrap, emit)
        bind_stage(media, bootstrap)

    def close(media):
        if hasattr(media, "_compat_close_ok"):
            return media._compat_close_ok
        media._compat_close_ok = False
        ok = False
        try:
            if hasattr(media, "_compat_stage"):
                media._compat_stage.close()
                publish_trace(media._compat_directory, media.bootstrap["generation"],
                              media._compat_stage.receipt(media, revision),
                              directory_identity=media._compat_directory_identity)
            ok = True
        finally:
            closed = original_close(media)
            media._compat_close_ok = bool(closed and ok)
        return media._compat_close_ok

    with patch.object(peer_worker.PeerMedia, "__init__", initialize), patch.object(peer_worker.PeerMedia, "close", close):
        return peer_worker.main()


def peer_subprocess_proxy():
    mode = os.environ.get("N10_BROWSER_ACCEPTANCE_MODE")
    if not compatibility_enabled(os.environ, mode):
        raise ValueError("explicit compatibility launcher required")
    revision = os.environ["N11_CADENCE_PRODUCER_REVISION"]
    original = subprocess.Popen
    def launch(argv, **kwargs):
        if argv != [sys.executable, "-u", "-m", "research.live_probe_control.peers.peer_worker", "--dedicated-peer-worker"]:
            raise ValueError("exact fixture worker command required")
        code = "from scripts.research.n11.native.cadence_compatibility import child_main; raise SystemExit(child_main())"
        kwargs["env"] = dict(kwargs.get("env", {}), N11_CADENCE_COMPATIBILITY="1",
                             N11_CADENCE_PRODUCER_REVISION=revision, N10_BROWSER_ACCEPTANCE_MODE=mode)
        return original([sys.executable, "-u", "-c", code, "--dedicated-peer-worker"], **kwargs)
    return SimpleNamespace(Popen=launch, PIPE=subprocess.PIPE, TimeoutExpired=subprocess.TimeoutExpired)


def emit_receipts(directory, slots, emit, origin_ns):
    emit("n11_cadence_binding_context", method=METHOD, native_origin_ns=origin_ns,
         time_namespace=namespace(), fault_activations=0, live_authority=False)
    for slot in slots:
        generation = vars(slot.owner.generation)
        value = read_trace(directory, generation)
        if value.get("time_namespace") != namespace():
            raise ValueError("different native time namespace")
        raw = json.dumps(value, separators=(",", ":"), allow_nan=False).encode()
        chunks = [raw[i:i+12000] for i in range(0, len(raw), 12000)]
        for number, chunk in enumerate(chunks):
            emit("n11_cadence_stage_chunk", method=METHOD, peer=slot.peer_id,
                 index=number, count=len(chunks), sha256=hashlib.sha256(raw).hexdigest(),
                 payload=base64.b64encode(chunk).decode(), live_authority=False)


from scripts.research.n10.observers.observer_native_screen import NativeScreen


class CompatibilityNativeScreen(NativeScreen):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, **kwargs, raw_observations=True)
