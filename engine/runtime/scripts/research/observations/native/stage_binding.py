"""Shared owned stage binding, receipt custody and native observation helpers."""
import json
import os
import stat

from research.live_probe_control.control.contracts import Generation
from research.tracing.camera_trace import HostTraceRecording
from research.tracing.camera_trace_config import TraceConfig
from research.tracing.camera_trace_hooks import install_host_trace

METHOD = "n11-cadence-stage-compatibility-v1"
MAX_BYTES = 2 * 1024 * 1024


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
        self.installed_stage_probes = 0
        prepare_null(pipeline, gst)
        try:
            self.binding = install_host_trace(pipeline, self.recording, gst)
            if self.binding is None:
                raise ValueError("fixture stage binding unavailable")
            self.installed_stage_probes = len(self.binding.probes)
            prepare_ready(pipeline, gst)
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


def prepare_null(pipeline, gst):
    if pipeline.set_state(gst.State.NULL) == gst.StateChangeReturn.FAILURE:
        raise ValueError("fixture NULL transition failed")
    result, state, pending = pipeline.get_state(gst.SECOND)
    if result == gst.StateChangeReturn.FAILURE or state != gst.State.NULL or pending != gst.State.VOID_PENDING:
        raise ValueError("fixture not NULL")


def prepare_ready(pipeline, gst):
    if pipeline.set_state(gst.State.READY) == gst.StateChangeReturn.FAILURE:
        raise ValueError("fixture stage binding unavailable")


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


from scripts.research.native_runtime.observers.observer_native_screen import NativeScreen


class StageNativeScreen(NativeScreen):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, **kwargs, raw_observations=True)
