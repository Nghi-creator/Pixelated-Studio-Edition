"""Shared fixture bootstrap; the default entrypoint performs read-only preflight."""

import importlib.util
import json
import os
import signal
from pathlib import Path
import subprocess
import sys
import tempfile
import time

from research.scenario_harness.fixture.readiness import (
    readiness_snapshot, sanitize_receiver, cpu_budget_snapshot, same_cpu_budget)

def private_environment(directory):
    """Keep PulseAudio configuration/cache off the read-only home filesystem."""
    values = {"XDG_RUNTIME_DIR": str(directory)}
    for key, name in [("XDG_CONFIG_HOME", "config"), ("XDG_CACHE_HOME", "cache"),
                      ("XDG_STATE_HOME", "state")]:
        path = Path(directory) / name
        path.mkdir(mode=0o700)
        values[key] = str(path)
    return values


def private_audio(directory):
    """Use exactly one named sink instead of the default auto-null plus a second one."""
    runtime = Path(directory) / "pulse"
    runtime.mkdir(mode=0o700)
    socket = runtime / "native"
    return ["pulseaudio", "-n", "--daemonize=no", "--use-pid-file=no",
            "--exit-idle-time=-1", "--disable-shm",
            f"--load=module-native-protocol-unix socket={socket} auth-anonymous=0",
            "--load=module-null-sink sink_name=auto_null"], {"PULSE_SERVER": "unix:" + str(socket)}


def monitor_ready(environment):
    result = subprocess.run(["pactl", "--server", environment["PULSE_SERVER"],
                             "list", "short", "sources"], capture_output=True,
                            text=True, timeout=2, check=False)
    return result.returncode == 0 and any(
        len(fields) >= 2 and fields[1] == "auto_null.monitor"
        for fields in (line.split("\t") for line in result.stdout.splitlines())
    )


def adapter_preflights(camera, pressure_workers=2):
    from research.scenario_harness.camera_runtime import LinuxCameraRuntime
    from research.scenario_harness.pacing_runtime import PacingCameraRuntime
    from research.scenario_harness.contracts import Budget, RunPlan, SECOND, Timeline
    from research.tracing.camera_trace_config import TraceConfig
    if len(camera.peers) != 1:
        raise ValueError("one owned camera peer required")
    rows = []
    for i, (name, factory, workers) in enumerate([
        ("healthy", LinuxCameraRuntime, 0), ("host_contention", LinuxCameraRuntime, pressure_workers),
        ("render_capture_slowdown", PacingCameraRuntime, 0),
    ], 1):
        runtime = factory(camera, next(iter(camera.peers)), None, camera.N5_WORKLOAD_DECLARATION)
        plan = RunPlan(f"run-{i}", "host_contention" if workers else "healthy", 7,
                       tuple(t * SECOND for t in (10, 30, 30, 30, 30, 10)), workers,
                       TraceConfig(budget_ns=50_000_000))
        timeline = Timeline(time.monotonic_ns)
        result = runtime.preflight(plan, Budget(timeline, timeline.now() + 2 * SECOND))
        if runtime.resources is not None or getattr(runtime.pacer if hasattr(runtime, "pacer") else None, "started", False):
            raise ValueError("preflight mutated runtime")
        rows.append(dict(scenario=name, state=result.state, reason=result.reason, runtime=dict(result.runtime)))
    return rows


def main():
    if (sys.argv[1:] != ["--preflight-only"] or os.environ.get("N11_N5_FIXTURE_PREFLIGHT") != "1"
        or os.environ.get("N11_N5_FIXTURE_PILOT") == "1"):
        raise ValueError("explicit preflight-only fixture invocation required")
    return run_fixture()


def run_fixture(pilot=None):
    sys.dont_write_bytecode = True
    import gi
    gi.require_version("Gst", "1.0")
    from gi.repository import GLib
    from research.scenario_harness.fixture.scene import WIDTH, HEIGHT
    children = []
    result = dict(state="unavailable", reason="setup_deadline", acquisitions=0,
                  pressure_activations=0, pacing_activations=0,
                  receiver="local_gstreamer_not_browser", replacement_recipe=True)
    result["fixture_started_ns"] = time.monotonic_ns()
    with tempfile.TemporaryDirectory(prefix="n5-fixture-") as temporary:
        os.chmod(temporary, 0o700)
        os.environ.update(private_environment(temporary))
        os.environ["DISPLAY"] = ":99"
        os.environ["PIXELATED_SESSION_ID"] = "n11_n5_fixture"
        os.environ["PIXELATED_N5_CAMPAIGN_DIRECTORY"] = "/n5/control"
        os.environ["PIXELATED_N5_WORKLOAD_ID"] = "workload-1201"
        os.environ["PIXELATED_N5_WORKLOAD_SEED"] = "7"
        os.environ["PIXELATED_N5_NODE_VERSION"] = subprocess.check_output(["node", "-p", "process.versions.node"], text=True).strip()
        os.environ["PIXELATED_STAGE_TRACE"] = "1"
        os.environ["PIXELATED_STAGE_TRACE_BUDGET_NS"] = "50000000"
        os.environ["PIXELATED_STREAM_PROFILE"] = '{"fps":30,"id":"balanced","bitrateKbps":1000}'
        os.environ["PIXELATED_DEDICATED_PEER_WORKERS"] = "0"
        if any(Path("/n5/control").iterdir()):
            raise ValueError("fresh empty fixture control directory required")
        def start(args):
            child = subprocess.Popen(args, stdout=subprocess.DEVNULL, stderr=sys.stderr)
            children.append(child)
            return child
        def interrupted(*_):
            raise KeyboardInterrupt
        signal.signal(signal.SIGTERM, interrupted)
        try:
            result["cpu_budget_start"] = cpu_budget_snapshot()
            if result["cpu_budget_start"]["state"] != "observed":
                raise ValueError("CPU budget context unavailable")
            start(["Xvfb", ":99", "-screen", "0", f"{WIDTH}x{HEIGHT}x24", "-nolisten", "tcp", "-ac"])
            audio_args, audio_environment = private_audio(temporary)
            os.environ.update(audio_environment)
            start(audio_args)
            deadline = time.monotonic() + 5
            while not Path("/tmp/.X11-unix/X99").is_socket() or not (Path(temporary) / "pulse/native").is_socket():
                if time.monotonic() >= deadline or any(c.poll() is not None for c in children):
                    raise ValueError("display_or_audio_unavailable")
                time.sleep(0.05)
            if not monitor_ready(os.environ):
                raise ValueError("private_audio_monitor_unavailable")
            result.update(private_audio_server_pinned=True, private_audio_monitor_verified=True)
            result["scene_launch_ns"] = time.monotonic_ns()
            start([sys.executable, "-m", "research.scenario_harness.fixture.scene"])
            camera_path = Path(__file__).resolve().parents[3] / "camera.py"
            spec = importlib.util.spec_from_file_location("n5_fixture_camera", camera_path)
            camera = importlib.util.module_from_spec(spec)
            sys.modules[spec.name] = camera
            progress = dict(video_frames=0, received=0)
            snapshots = []
            last_snapshot = 0
            listening = False
            deadline = time.monotonic() + 30
            def poll():
                nonlocal listening, last_snapshot
                if hasattr(camera, "sio") and not listening:
                    def received(body):
                        if type(body) is dict and type(body.get("video_frames")) is int and 0 <= body["video_frames"] <= (16384 if pilot else 4096):
                            progress.update(video_frames=body["video_frames"], received=time.monotonic())
                            progress["receiver_status"] = sanitize_receiver(body.get("receiver_status"))
                    camera.sio.on("fixture-progress", received)
                    listening = True
                now = time.monotonic()
                if len(snapshots) < 12 and now - last_snapshot >= 3:
                    snapshots.append(readiness_snapshot(camera, progress, children, now))
                    last_snapshot = now
                if pilot is not None and pilot.started:
                    snapshot = readiness_snapshot(camera, progress, children, now)
                    try:
                        if snapshot["failed_checks"]:
                            pilot.cancel(now, "source_readiness_lost")
                        status = pilot.poll(now)
                    except (OSError, ValueError, KeyError, TypeError):
                        status = dict(state="unavailable", reason="pilot_supervision_failed",
                                      acquisition_outcome_uncertain=True)
                    if status is not None:
                        result.update(status)
                        result["terminal_readiness"] = snapshot
                        camera.loop.quit()
                        return False
                    return True
                if time.monotonic() > deadline or any(c.poll() is not None for c in children):
                    result["terminal_readiness"] = readiness_snapshot(camera, progress, children, time.monotonic())
                    camera.loop.quit()
                    return False
                peers = getattr(camera, "peers", {})
                if len(peers) == 1 and progress["video_frames"] >= 10 and time.monotonic() - progress["received"] < 1:
                    peer = next(iter(peers.values()))
                    transport = peer.get("webrtcbin")
                    if transport is not None and transport.get_property("connection-state").value_nick == "connected" and peer.get("frames_out_total", 0) >= 10:
                        result["terminal_readiness"] = readiness_snapshot(camera, progress, children, time.monotonic())
                        try:
                            workers = pilot.plan["host_workers"] if pilot else (1 if os.environ.get("N11_N5_FIXTURE_SINGLE_CORE") == "1" else 2)
                            rows = adapter_preflights(camera, workers)
                        except Exception as error:
                            result.update(state="unavailable", reason="adapter_preflight_" + type(error).__name__)
                            camera.loop.quit()
                            return False
                        result.update(state="available" if all(r["state"] == "available" for r in rows) else "unavailable",
                                      reason=None, adapters=rows, receiver_video_frames=progress["video_frames"])
                        if pilot is not None and result["state"] == "available":
                            result["readiness_observed_ns"] = time.monotonic_ns()
                            try:
                                pilot.submit(now)
                            except (OSError, ValueError):
                                result.update(state="unavailable", reason="pilot_submission_failed")
                            else:
                                result.update(state="running", reason=None, acquisitions=None)
                                return True
                        camera.loop.quit()
                        return False
                return True
            GLib.timeout_add(100, poll)
            spec.loader.exec_module(camera)
            result["readiness_snapshots"] = snapshots
        except (Exception, KeyboardInterrupt) as error:
            result.update(state="unavailable", reason=type(error).__name__)
        finally:
            result["cpu_budget_end"] = cpu_budget_snapshot()
            result["cpu_budget_endpoints_match"] = same_cpu_budget(
                result.get("cpu_budget_start"), result["cpu_budget_end"])
            if not result["cpu_budget_endpoints_match"]:
                result.update(state="unavailable", reason="cpu_budget_unavailable_or_changed")
            if pilot is not None and pilot.started:
                try:
                    pilot.cancel(time.monotonic(), "fixture_closed")
                except (OSError, ValueError):
                    result.update(state="unavailable", reason="pilot_cancel_unconfirmed",
                                  acquisition_outcome_uncertain=True)
                result["campaign_submitted"] = True
            for child in reversed(children):
                if child.poll() is None:
                    child.terminate()
                try:
                    child.wait(timeout=2)
                except subprocess.TimeoutExpired:
                    child.kill()
                    child.wait(timeout=2)
            result["owned_setup_children_exited"] = all(c.poll() is not None for c in children)
    prefix = "N11_FIXTURE_PILOT " if pilot is not None else "N11_FIXTURE_PREFLIGHT "
    print(prefix + json.dumps(result), flush=True)
    return 0 if result["state"] == "available" and result["owned_setup_children_exited"] else 1


if __name__ == "__main__":
    raise SystemExit(main())
