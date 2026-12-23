"""Opt-in contained test host. Real camera/socket/media; local hooks never exposed on the network."""

import faulthandler
import json
import os
import runpy
import signal
import subprocess
import sys
import tempfile
import threading
import time
from collections import deque
from contextlib import ExitStack
from pathlib import Path
from unittest.mock import patch

ACCEPTANCE_PROFILE = {"id": "balanced", "fps": 30, "bitrateKbps": 1500}

RUNTIME = Path(__file__).resolve().parents[4]
sys.path.insert(0, str(RUNTIME))


def main():
    if sys.argv[1:] != ["--isolated-browser-acceptance"] or os.environ.get("N10_BROWSER_ACCEPTANCE") != "1":
        raise ValueError("explicit disposable acceptance opt-in required")
    from scripts.research.native_runtime.cost.game_failure_acceptance import MODES as GAME_FAILURE_MODES
    from scripts.research.native_runtime.cost.fault_cost import COST_MODES as FAULT_COST_MODES
    from research.live_probe_control.qualification.action_cost_protocol import MODES, MODES_V2, MODES_V3
    ACTION_COST_MODES = {**MODES, **MODES_V2, **MODES_V3}

    import re
    mode = os.environ.get("N10_BROWSER_ACCEPTANCE_MODE", "production-admission")
    from scripts.research.observations.native.cadence_compatibility import compatibility_enabled
    cadence_compatibility = compatibility_enabled(os.environ, mode)
    from scripts.research.observations.native.stage_observer_protocol import contrast_arm
    observer_arm = contrast_arm(os.environ, mode)
    from scripts.research.observations.native.fault_cadence_fixture import selection as fault_selection
    fault_condition = fault_selection(os.environ, mode)
    from scripts.research.observations.native.short_effect_fixture import selection as short_selection
    short_condition = short_selection(os.environ, mode)
    observer_fixture = cadence_compatibility or observer_arm is not None or fault_condition is not None or short_condition is not None
    from research.resource_observation.modes import condition_mode, condition_observer_class
    from research.physical_challenges.modes import physical_challenge_mode
    physical_recipe = physical_challenge_mode(mode)
    selected_condition=condition_mode(mode)
    condition_match=selected_condition is not None
    condition_name=selected_condition["condition"] if condition_match else None
    resource_condition=selected_condition["resource"] if condition_match else False
    timing_flag=os.environ.get("N11_RESOURCE_TIMING_DIAGNOSTICS")
    if timing_flag not in (None,"1") or timing_flag and not resource_condition:
        raise ValueError("explicit resource timing diagnostic mode required")
    resource_timing=timing_flag=="1"
    trace_flag = os.environ.get("N11_ENCODED_EVENT_DIAGNOSTICS")
    if trace_flag not in (None, "1") or trace_flag and not (resource_condition or physical_recipe):
        raise ValueError("explicit resource encoded event diagnostic mode required")
    encoded_trace = trace_flag == "1"
    control_flag = os.environ.get("N11_ENCODED_EVENT_CONTROL")
    if control_flag not in (None, "1") or control_flag and (not resource_condition or encoded_trace):
        raise ValueError("exclusive resource encoded event control required")
    delivery_flag = os.environ.get("N11_RECEIVER_DELIVERY_DIAGNOSTICS")
    if delivery_flag not in (None, "1") or delivery_flag and not (resource_condition or physical_recipe):
        raise ValueError("explicit resource receiver delivery diagnostic required")
    delivery_trace = delivery_flag == "1"
    if physical_recipe and not (encoded_trace and delivery_trace):
        raise ValueError("physical challenge requires receiver delivery and encoded event diagnostics")
    event_timing = encoded_trace or control_flag == "1"
    capacity = re.fullmatch(r"engineering-n11-capacity-(calibration|confirmation)-([0-7])",mode)
    if not capacity and not condition_match and not physical_recipe and mode not in ("production-admission", "engineering-complete", "engineering-receiver-loss", "observer-off", "observer-on", "observer-static-diagnostic", "observer-moving-off", "observer-moving-on", "engineering-disturbance", "engineering-game-disturbance", "n11-raw-observation", "engineering-n11-paired-observation", "engineering-n11-contention-paired", "engineering-n11-pacing-paired", "engineering-n11-pacing-contrast", *GAME_FAILURE_MODES, *FAULT_COST_MODES, *ACTION_COST_MODES):
        raise ValueError("closed acceptance mode required")
    capacity_index=int(capacity.group(2)) if capacity else None
    capacity_confirmation=bool(capacity and capacity.group(1)=="confirmation")
    contrast_mode = mode == "engineering-n11-pacing-contrast"
    pacing_mode = bool(condition_match) or bool(capacity) or contrast_mode or mode == "engineering-n11-pacing-paired"
    contention_mode = mode == "engineering-n11-contention-paired"
    paired_mode = bool(physical_recipe) or pacing_mode or contention_mode or mode == "engineering-n11-paired-observation"
    raw_mode = mode == "n11-raw-observation"
    fault_cost = mode in FAULT_COST_MODES
    game_failure = mode in GAME_FAILURE_MODES or fault_cost
    cost_mode = mode in ACTION_COST_MODES
    game_control = paired_mode or mode == "engineering-game-disturbance" or game_failure or cost_mode
    control_mode = paired_mode or mode in ("engineering-disturbance", "engineering-game-disturbance") or cost_mode
    moving_mode = mode in ("observer-moving-off", "observer-moving-on")
    observer_off = mode in ("observer-off", "observer-moving-off")
    diagnostic_mode = mode == "observer-static-diagnostic"
    screen_mode = paired_mode or raw_mode or mode in ("observer-off", "observer-on") or diagnostic_mode or moving_mode or control_mode
    import gi
    import socketio
    from scripts.research.native_runtime.observers.observer_native_screen import NativeScreen

    gi.require_version("GLib", "2.0")
    from gi.repository import GLib
    from research.live_probe_control.peers.camera_workers import CameraWorkers
    from research.live_probe_control.control.contracts import Policy
    from research.live_probe_control.control.controller import GRACE_NS
    from research.live_probe_control.capture.game_scene import FIXTURE_SEED, GameScene
    from research.live_probe_control.control.journal import CadenceJournal
    from research.live_probe_control.control.local_owner import LocalProbeOwner
    from research.live_probe_control.control.probe_transport import EngineeringControl
    from research.live_probe_control.peers.receiver_bridge import BrowserReceiverBridge

    captured, state = {}, {"phase": "startup", "scopes": {}, "failure": None}
    worker_media = deque(maxlen=128)
    worker_observation = None
    origin = time.monotonic()

    def emit(kind, **values):
        print("N10_ACCEPTANCE " + json.dumps({"kind": kind, **values}), flush=True)

    with ExitStack() as cleanup:
        def finish_container_cost():
            if state.get("container_cost"):
                service = captured.get("workers")
                state["container_cost"].finish(scene_closed=state.get("scene_closed", False),
                    pulse_reaped=pulse.poll() is not None, workers_closed=bool(service and service.closed),
                    active_peers=len(service.active) if service else -1)
        cleanup.callback(finish_container_cost)
        scene = GameScene(defer_script=moving_mode or cost_mode, fixed_seed=True)
        def close_scene():
            emit("host_shutdown", stage="scene_close_start")
            if not scene.close():
                raise ValueError("owned game/display cleanup unconfirmed")
            state["scene_closed"] = True
            emit("host_shutdown", stage="scene_closed")
        cleanup.callback(close_scene)
        original_popen = subprocess.Popen

        def private_x99(argv, *args, **kwargs):
            if argv[0] == "/usr/bin/Xvfb":
                argv = [argv[0], ":99", *argv[1:]]
            return original_popen(argv, *args, **kwargs)

        with patch("research.live_probe_control.capture.game_scene.subprocess.Popen", side_effect=private_x99):
            scene.start()
        if scene.number != 99:
            raise ValueError("owned production display mismatch")
        directory = cleanup.enter_context(tempfile.TemporaryDirectory())
        cleanup.enter_context(patch.dict(os.environ, {
            "PULSE_SERVER": "127.0.0.1", "XDG_RUNTIME_DIR": directory,
            "XDG_CONFIG_HOME": directory + "/config", "PIXELATED_DEDICATED_PEER_WORKERS": "1",
            "PIXELATED_RECEIVER_OBSERVATIONS": "0" if observer_off else "1", "PIXELATED_MAX_STREAM_PEERS": "3",
            "PIXELATED_SESSION_ID": "native_acceptance", "PIXELATED_STREAM_PROFILE": json.dumps(ACCEPTANCE_PROFILE),
            "PIXELATED_CAMERA_PEER_STATE_PATH": directory + "/peers.json",
            "PIXELATED_CAMERA_TELEMETRY_STATE_PATH": directory + "/telemetry.json",
        }))
        pulse = subprocess.Popen([
            "pulseaudio", "--daemonize=no", "--exit-idle-time=-1", "--disable-shm=yes",
            "--use-pid-file=no", "--log-level=error", "--load=module-native-protocol-tcp auth-anonymous=1",
        ], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        cleanup.callback(lambda: pulse.wait(timeout=3))
        cleanup.callback(lambda: pulse.terminate() if pulse.poll() is None else None)
        deadline = time.monotonic() + 3
        while time.monotonic() < deadline:
            ready = subprocess.run(["pactl", "list", "short", "sources"], capture_output=True, timeout=1, check=False)
            if ready.returncode == 0 and b"auto_null.monitor" in ready.stdout:
                break
            time.sleep(0.05)
        else:
            raise ValueError("owned Pulse monitor unavailable")

        original_workers = CameraWorkers.__init__
        original_bridge = BrowserReceiverBridge.__init__
        original_connect = socketio.Client.connect

        def workers_init(instance, *args, **kwargs):
            if mode.startswith("engineering-"):
                kwargs.update(source="isolated_game" if game_control else "isolated_synthetic",
                              control=EngineeringControl.open(ledger, policy, scene=scene if game_control else None))
            original_workers(instance, *args, **kwargs)
            captured["workers"] = instance

        def bridge_init(instance, *args, **kwargs):
            if delivery_trace:
                kwargs["delivery_trace"] = True
            original_bridge(instance, *args, **kwargs)
            captured["bridge"] = instance

        def camera_connect(instance, *args, **kwargs):
            captured["client"] = instance
            return original_connect(instance, *args, **kwargs)

        ledger = cleanup.enter_context(tempfile.TemporaryDirectory())
        if short_condition is not None:
            from scripts.research.observations.native.fault_cadence_fixture import peer_subprocess_proxy
            cleanup.enter_context(patch("research.live_probe_control.peers.peer_supervisor.subprocess", peer_subprocess_proxy(short_effect=True)))
        elif fault_condition is not None:
            from scripts.research.observations.native.fault_cadence_fixture import peer_subprocess_proxy
            cleanup.enter_context(patch("research.live_probe_control.peers.peer_supervisor.subprocess", peer_subprocess_proxy()))
        elif observer_fixture:
            from scripts.research.observations.native.cadence_compatibility import peer_subprocess_proxy
            cleanup.enter_context(patch("research.live_probe_control.peers.peer_supervisor.subprocess", peer_subprocess_proxy(stage_observer=observer_arm)))
        if mode in ("engineering-game-controller-thread-exit-cost", "engineering-game-controller-thread-block-cost"):
            from scripts.research.native_runtime.cost.game_thread_fault import peer_subprocess_proxy
            kind = "block" if mode == "engineering-game-controller-thread-block-cost" else "exit"
            cleanup.enter_context(patch("research.live_probe_control.peers.peer_supervisor.subprocess", peer_subprocess_proxy(kind)))
        if physical_recipe:
            from research.physical_challenges.worker import peer_subprocess_proxy
            cleanup.enter_context(patch("research.live_probe_control.peers.peer_supervisor.subprocess", peer_subprocess_proxy(physical_recipe)))
        elif pacing_mode:
            from scripts.research.observations.native.pacing_fixture import peer_subprocess_proxy
            cleanup.enter_context(patch("research.live_probe_control.peers.peer_supervisor.subprocess",peer_subprocess_proxy(contrast=contrast_mode,calibration_index=capacity_index,confirmation=capacity_confirmation,condition=condition_name)))
        policy = Policy(24, 60, (5 if control_mode else 2) * 10**9, 3, 12 * 10**9, 10**9, 20, 100000000)

        def step():
            nonlocal worker_observation
            try:
                if not (state.get("diagnostic") and state["diagnostic"].frozen):
                    scene.tick()
                if time.monotonic() - origin > (30 if diagnostic_mode else 26):
                    raise ValueError("integrated acceptance deadline: " + state["phase"])
                service, bridge = captured.get("workers"), captured.get("bridge")
                if service is None or (bridge is None and not observer_off):
                    return True
                if state["phase"] == "startup":
                    if not observer_off and not raw_mode:
                        state["local"] = cleanup.enter_context(LocalProbeOwner(service, ledger, policy, enabled=True))
                        state["capability"] = state["local"].claim()
                    state["phase"] = "paired" if paired_mode else "raw-warmup" if raw_mode else "game-failure" if game_failure else ("control-screen" if control_mode else ("observer-diagnostic" if diagnostic_mode else ("observer-warmup" if screen_mode else "admission")))
                    if mode in MODES_V3 or fault_cost or event_timing:
                        from scripts.research.native_runtime.cost.container_cost import ContainerCost
                        state["container_cost"] = ContainerCost(emit)
                    emit("camera_ready", mode=mode, source=service.source, profile=service.profile,
                         fixture_randomness={"method": "fixed_perl_srand_v1", "seed": FIXTURE_SEED})
                local, capability = state.get("local"), state.get("capability")
                if state["phase"] == "paired":
                    if "paired" not in state:
                        slot = service.active.get("first")
                        if slot is None or slot.owner is None or not slot.owner.last_observation:
                            return True
                        from scripts.research.observations.native.paired_observation import PairedObservation
                        if physical_recipe:
                            from research.physical_challenges.observer import ChallengeObservation
                            from research.physical_challenges.trace import ChallengeEncodedPhaseTrace
                            state["encoded_phase_trace"] = ChallengeEncodedPhaseTrace(emit)
                            state["paired"] = ChallengeObservation(service, scene, bridge, local, capability,
                                                                   state["encoded_phase_trace"].observe,
                                                                   recipe=physical_recipe)
                            cleanup.callback(state["paired"].stop_challenge)
                        elif pacing_mode:
                            from scripts.research.observations.native.pacing_observation import PacingObservation, PacingContrastObservation, PacingCapacityObservation
                            if condition_match:
                                Observer=condition_observer_class(resource_condition,timing=resource_timing)
                                observer_emit = emit
                                if encoded_trace:
                                    from research.resource_observation.encoded_phase_trace import EncodedPhaseTrace
                                    state["encoded_phase_trace"] = EncodedPhaseTrace(emit)
                                    observer_emit = state["encoded_phase_trace"].observe
                                state['paired']=Observer(service,scene,bridge,local,capability,observer_emit,condition=condition_name, **({'encoded_event_trace': True} if event_timing else {}))
                            elif capacity:
                                state["paired"] = PacingCapacityObservation(service,scene,bridge,local,capability,emit,calibration_index=capacity_index,confirmation=capacity_confirmation)
                            else:
                                state["paired"] = (PacingContrastObservation if contrast_mode else PacingObservation)(service, scene, bridge, local, capability, emit)
                            cleanup.callback(state["paired"].stop_pacing)
                        elif contention_mode:
                            from scripts.research.observations.native.contention_observation import ContentionObservation
                            state["paired"] = ContentionObservation(service, scene, bridge, local, capability, emit)
                            cleanup.callback(state["paired"].stop_pressure)
                        else:
                            state["paired"] = PairedObservation(service, scene, bridge, local, capability, emit)
                        emit("n11_raw_identity", game_pid=scene.game.pid,
                             telemetry_path=os.environ["PIXELATED_CAMERA_TELEMETRY_STATE_PATH"])
                    if delivery_trace:
                        slot = state["delivery_slot"] = service.active.get("first")
                        owner = slot.owner if slot is not None else None
                        latest = owner.last_observation if owner is not None else None
                        if latest is not None and latest is not worker_observation:
                            snapshot, received_ns, sequence = latest
                            worker_observation = latest
                            worker_media.append(dict(
                                sequence=sequence,
                                controller_received_ns=received_ns,
                                **{key: snapshot.get(key) for key in (
                                    "read_start_ns", "read_end_ns", "configured_fps",
                                    "negotiated_fps", "capture_buffers", "encoded_buffers",
                                    "queue_overruns_total", "pre_encoder_queue_level",
                                    "post_encoder_queue_level",
                                )},
                            ))
                    if not state.get("encoded_trace_pending") and not state["paired"].tick():
                        return True
                    if event_timing and "encoded_observation_cost_end" not in state:
                        sample = state["container_cost"].sample()
                        state["encoded_observation_cost_end"] = sample
                        emit("n11_encoded_observation_cost_end", sample=sample,
                             observer_enabled=encoded_trace, live_authority=False)
                    if event_timing:
                        if not state.get("encoded_trace_pending"):
                            from research.resource_observation.encoded_phase_trace import SUFFIX_WAIT_NS

                            state["encoded_trace_pending"] = time.monotonic_ns() + SUFFIX_WAIT_NS
                            return True
                        if time.monotonic_ns() < state["encoded_trace_pending"]:
                            return True
                    if encoded_trace:
                        slot = service.active["first"]
                        slot.encoded_trace_requested = True
                        if slot.owner.encoded_trace_reply is None:
                            if slot.owner.state != "playing":
                                raise ValueError("encoded trace worker unavailable")
                            return True
                        report = state["encoded_phase_trace"].report(
                            slot.owner.encoded_trace_reply,
                            generation=slot.owner.generation,
                            controller_origin_ns=state["paired"].origin,
                            controller_namespace=os.readlink("/proc/self/ns/time"),
                        )
                        emit("n11_encoded_event_trace", **report)
                    if physical_recipe:
                        from research.physical_challenges.receiver_quiescence import ReceiverQuiescence

                        state["receiver_quiescence"] = ReceiverQuiescence("/acceptance")
                        state["phase"] = "receiver-quiescing"
                        emit("n11_challenge_receiver_quiescence_requested", live_authority=False)
                        return True
                    state["slots"] = list(service.active.values())
                    state["phase"] = "disconnected"
                    state["disconnect_thread"] = threading.Thread(target=captured["client"].disconnect, daemon=True)
                    state["disconnect_thread"].start()
                    return True
                if state["phase"] == "receiver-quiescing":
                    receipt = state["receiver_quiescence"].poll(bridge)
                    if receipt is None:
                        return True
                    emit("n11_challenge_receiver_quiesced", receipt=receipt, live_authority=False)
                    state["slots"] = list(service.active.values())
                    state["phase"] = "disconnected"
                    state["disconnect_thread"] = threading.Thread(target=captured["client"].disconnect, daemon=True)
                    state["disconnect_thread"].start()
                    return True
                if state["phase"] == "raw-warmup":
                    slot = service.active.get("first")
                    if slot is None or slot.owner is None or not slot.owner.last_snapshot:
                        return True
                    body = slot.owner.last_snapshot
                    if len(service.active) != 1 or body["connection_state"] != "connected" or not body["encoded_buffers"]:
                        return True
                    state["raw_token"] = slot.token
                    state["raw_start"] = time.monotonic()
                    state["phase"] = "raw-measuring"
                    emit("n11_raw_identity", game_pid=scene.game.pid,
                         telemetry_path=os.environ["PIXELATED_CAMERA_TELEMETRY_STATE_PATH"])
                if state["phase"] == "raw-measuring":
                    slot = service.active.get("first")
                    if len(service.active) != 1 or slot is None or slot.token != state["raw_token"] or slot.failure or scene.game.poll() is not None:
                        raise ValueError("raw observation source lifetime changed")
                    if time.monotonic() - state["raw_start"] > 13:
                        raise ValueError("raw observation deadline")
                    marker = Path("/acceptance/n11-complete.json")
                    if not marker.is_file():
                        return True
                    if marker.stat().st_size > 128 or marker.read_text() != '{"complete":true}':
                        raise ValueError("invalid raw completion marker")
                    if (Path(ledger) / "journal.json").exists():
                        raise ValueError("raw observation created action journal")
                    emit("n11_raw_complete", action_journal_created=False)
                    state["slots"] = [slot]
                    state["phase"] = "disconnected"
                    state["disconnect_thread"] = threading.Thread(target=captured["client"].disconnect, daemon=True)
                    state["disconnect_thread"].start()
                    return True
                if state["phase"] == "game-failure":
                    if "game_failure" not in state:
                        from scripts.research.native_runtime.cost.game_failure_acceptance import GameFailureAcceptance
                        if fault_cost:
                            from scripts.research.native_runtime.cost.fault_cost import FaultCostAcceptance, StalledWorkerCost
                            if mode == "engineering-game-camera-death-cost":
                                from scripts.research.native_runtime.cost.camera_death import CameraDeathCost
                                fault_class = CameraDeathCost
                            elif mode in ("engineering-game-controller-thread-exit-cost", "engineering-game-controller-thread-block-cost"):
                                from scripts.research.native_runtime.cost.game_thread_fault import ControllerThreadExitCost, ControllerThreadBlockCost
                                fault_class = ControllerThreadBlockCost if mode == "engineering-game-controller-thread-block-cost" else ControllerThreadExitCost
                            else:
                                fault_class = StalledWorkerCost if mode == "engineering-game-worker-stall-cost" else FaultCostAcceptance
                            state["game_failure"] = fault_class(service, scene, bridge, local, capability, emit, captured["client"], FAULT_COST_MODES[mode], container_cost=state["container_cost"], **({"pulse": pulse} if mode == "engineering-game-camera-death-cost" else {}))
                        else:
                            state["game_failure"] = GameFailureAcceptance(service, scene, bridge, local, capability, emit, captured["client"], mode)
                        cleanup.callback(state["game_failure"].close)
                    if not state["game_failure"].tick():
                        return True
                    state["old"] = state["game_failure"].old
                    state["slots"] = list(service.active.values())
                    state["phase"] = "disconnected"
                    state["disconnect_thread"] = threading.Thread(target=captured["client"].disconnect, daemon=True)
                    state["disconnect_thread"].start()
                    return True
                if state["phase"] == "control-screen":
                    if "control_screen" not in state:
                        from scripts.research.native_runtime.observers.control_disturbance import ControlDisturbance, GameControlDisturbance
                        if cost_mode:
                            from scripts.research.native_runtime.cost.action_cost import GameActionCost
                            if short_condition is not None:
                                from scripts.research.observations.native.short_effect_fixture import ShortEffectSchedule
                                state["control_screen"] = ShortEffectSchedule(service, scene, bridge, local, capability, emit,
                                    condition="unchanged", effect_condition=short_condition)
                                cleanup.callback(state["control_screen"].close)
                            elif fault_condition is not None:
                                from scripts.research.observations.native.fault_cadence_fixture import FaultCadenceSchedule
                                state["control_screen"] = FaultCadenceSchedule(service, scene, bridge, local, capability, emit,
                                    condition=ACTION_COST_MODES[mode], fault_condition=fault_condition)
                                cleanup.callback(state["control_screen"].close)
                            elif mode in MODES_V3:
                                from scripts.research.native_runtime.cost.action_span import GameActionSpan
                                state["control_screen"] = GameActionSpan(service, scene, bridge, local, capability, emit,
                                    condition=ACTION_COST_MODES[mode], pulse=pulse, container_cost=state["container_cost"],
                                    inject_failure=mode == "engineering-game-action-span-failure")
                            else:
                                state["control_screen"] = GameActionCost(service, scene, bridge, local, capability, emit,
                                                                      condition=ACTION_COST_MODES[mode],
                                                                      version="v2" if mode in MODES_V2 else "v1")
                            if observer_fixture:
                                from scripts.research.observations.native.cadence_compatibility import CompatibilityNativeScreen
                                state["control_screen"].sampler_factory = CompatibilityNativeScreen
                        else:
                            screen_class = GameControlDisturbance if game_control else ControlDisturbance
                            state["control_screen"] = screen_class(service, scene, bridge, local, capability, emit)
                    if not state["control_screen"].tick():
                        return True
                    state["slots"] = list(service.active.values())
                    state["phase"] = "disconnected"
                    state["disconnect_thread"] = threading.Thread(target=captured["client"].disconnect, daemon=True)
                    state["disconnect_thread"].start()
                    return True
                if state["phase"] == "observer-diagnostic":
                    if "diagnostic" not in state:
                        from scripts.research.native_runtime.observers.observer_static_diagnostic import ObserverStaticDiagnostic
                        state["diagnostic"] = ObserverStaticDiagnostic(service, scene, bridge, local, capability, emit, captured["client"])
                        cleanup.callback(state["diagnostic"].close)
                    if not state["diagnostic"].tick():
                        return True
                    if (Path(ledger) / "journal.json").exists():
                        raise ValueError("diagnostic created action journal")
                    state["slots"] = list(service.active.values())
                    state["phase"] = "disconnected"
                    state["disconnect_thread"] = threading.Thread(target=captured["client"].disconnect, daemon=True)
                    state["disconnect_thread"].start()
                    return True
                if state["phase"] == "observer-warmup" and moving_mode:
                    from scripts.research.native_runtime.observers.observer_moving_gate import MovingObserverGate
                    if "moving_gate" not in state:
                        state["moving_gate"] = MovingObserverGate(scene, emit)
                    slots = [service.active.get(peer) for peer in ("first", "second")]
                    ready = all(slot is not None and slot.owner is not None and slot.owner.last_snapshot
                                and slot.owner.last_snapshot["connection_state"] == "connected"
                                and slot.owner.last_snapshot["encoded_buffers"] > 0
                                and slot.owner.last_observation is not None
                                and 0 <= time.monotonic_ns() - slot.owner.last_observation[1] <= 1500000000 for slot in slots)
                    if ready and not observer_off:
                        for peer, slot in zip(("first", "second"), slots, strict=True):
                            record = bridge.records.get(peer)
                            if record is None or not record.receiver_socket_id:
                                ready = False
                                continue
                            if peer not in state["scopes"]:
                                state["scopes"][peer] = bridge.attach(local, capability, peer, slot.token)
                        ready = ready and len(state["scopes"]) == 2 and all(
                            local.inspect(scope)["status"] == "ready_for_dry_run" for scope in state["scopes"].values())
                    if not state["moving_gate"].tick(ready):
                        return True
                    state["screen"] = NativeScreen(service, scene, record_phase=True)
                    state["phase"] = "observer-measuring"
                    emit("screen_started")
                if state["phase"] == "observer-warmup":
                    slots = [service.active.get(peer_id) for peer_id in ("first", "second")]
                    if any(slot is None or slot.owner is None or slot.owner.last_snapshot is None for slot in slots):
                        return True
                    if any(slot.owner.last_snapshot["connection_state"] != "connected" or not slot.owner.last_snapshot["encoded_buffers"] for slot in slots):
                        return True
                    if mode == "observer-on":
                        for peer_id, slot in zip(("first", "second"), slots, strict=True):
                            record = bridge.records.get(peer_id)
                            if record is None or not record.receiver_socket_id:
                                return True
                            if peer_id not in state["scopes"]:
                                state["scopes"][peer_id] = bridge.attach(local, capability, peer_id, slot.token)
                    state.setdefault("warmup_start", time.monotonic_ns())
                    if time.monotonic_ns() - state["warmup_start"] < 3 * 10**9:
                        return True
                    if mode == "observer-on" and any(local.inspect(scope)["status"] != "ready_for_dry_run" for scope in state["scopes"].values()):
                        raise ValueError("observer local admission unavailable after fixed warmup")
                    state["screen"] = NativeScreen(service, scene)
                    state["phase"] = "observer-measuring"
                    emit("screen_started")
                if state["phase"] == "observer-measuring":
                    if not state["screen"].sample():
                        return True
                    if (Path(ledger) / "journal.json").exists():
                        raise ValueError("read-only screen created action journal")
                    emit("screen_native", **state["screen"].report())
                    if moving_mode:
                        emit("moving_phase", **state["moving_gate"].report())
                    state["slots"] = list(service.active.values())
                    state["phase"] = "disconnected"
                    state["disconnect_thread"] = threading.Thread(target=captured["client"].disconnect, daemon=True)
                    state["disconnect_thread"].start()
                    return True
                required = ("first", "second") if state["phase"] == "admission" else ("replacement", "second")
                if state["phase"] in ("admission", "replacement"):
                    for peer_id in required:
                        record = bridge.records.get(peer_id)
                        if peer_id not in state["scopes"] and record and record.receiver_socket_id:
                            slot = service.active.get(peer_id)
                            if slot is not None:
                                state["scopes"][peer_id] = bridge.attach(local, capability, peer_id, slot.token)
                    if not all(peer_id in state["scopes"] and local.inspect(state["scopes"][peer_id])["status"] == "ready_for_dry_run" for peer_id in required):
                        return True
                    if state["phase"] == "admission":
                        duration = 2 * 10**9 if mode == "engineering-receiver-loss" else 10**9
                        draft = local.prepare(capability, state["scopes"]["first"], "browser-native-request", 24, duration)
                        if draft.dispatch_available or draft.budget_reserved or draft.live_authority or (Path(ledger) / "journal.json").exists():
                            raise ValueError("production admission granted mutation authority")
                        state["duration"] = duration
                        state["draft"], state["old"] = draft, service.active["first"]
                        state["sibling_before"] = service.active["second"].owner.last_snapshot["encoded_buffers"]
                        state["game_before"] = scene.resources()["cpu_ticks"]
                        emit("admitted", live_authority=False, budget_reserved=False)
                        if mode == "production-admission":
                            try:
                                local.dispatch(capability, draft)
                            except ValueError as exc:
                                if "explicit contained engineering configuration required" not in str(exc):
                                    raise ValueError("production dispatch rejected for an unrelated reason") from exc
                            else:
                                raise ValueError("production worker accepted controller dispatch")
                            signal.pidfd_send_signal(state["old"].owner.pidfd, signal.SIGKILL)
                            state["phase"] = "replacement"
                        else:
                            state["operation"] = local.dispatch(capability, draft)
                            if local.dispatch(capability, draft) is not state["operation"]:
                                raise ValueError("dispatch retry created another operation")
                            state["phase"] = "probe"
                    else:
                        if service.active["replacement"].token == state["old"].token:
                            raise ValueError("replacement reused worker token")
                        try:
                            local.recheck(capability, state["draft"])
                        except ValueError:
                            pass
                        else:
                            raise ValueError("old draft survived worker death")
                        try:
                            local.inspect(state["scopes"]["first"])
                        except ValueError:
                            pass
                        else:
                            raise ValueError("retired receiver capability survived worker death")
                        if service.active["second"].owner.last_snapshot["encoded_buffers"] <= state["sibling_before"]:
                            raise ValueError("sibling source stopped")
                        if scene.resources()["cpu_ticks"] <= state["game_before"] or scene.game.poll() is not None:
                            raise ValueError("owned game did not survive")
                        if mode != "production-admission":
                            with CadenceJournal(ledger) as store:
                                journal = store.journal
                            if journal["actions"] != 1 or journal["reserved_ns"] != state["duration"] + GRACE_NS:
                                raise ValueError("replacement reset durable action budget")
                            if mode == "engineering-receiver-loss":
                                try:
                                    local.prepare(capability, state["scopes"]["replacement"], "after-dirty-replacement", 24, 10**9)
                                except ValueError as exc:
                                    if "dirty owner/session ledger" not in str(exc):
                                        raise ValueError("replacement rejected for an unrelated reason") from exc
                                else:
                                    raise ValueError("replacement bypassed dirty intent")
                        emit("replacement_admitted", old_draft_rejected=True, sibling_progress=True, game_progress=True)
                        state["slots"] = list(service.active.values())
                        state["phase"] = "disconnected"
                        # Socket teardown can wait for its transport reader. Inject
                        # from a socket-side thread, as real transport loss does;
                        # never block the GLib owner lease with a test action.
                        state["disconnect_thread"] = threading.Thread(target=captured["client"].disconnect, daemon=True)
                        state["disconnect_thread"].start()
                elif state["phase"] == "probe":
                    operation = state["operation"]
                    slot = state["old"]
                    snapshot = slot.owner.last_snapshot
                    if mode == "engineering-receiver-loss" and not state.get("loss_requested") and snapshot and snapshot["configured_fps"] == 24:
                        state["loss_requested"] = True
                        emit("stop_first_observations")
                    if not operation.done.is_set():
                        return True
                    result = operation.result
                    if result is None or result.live_authority:
                        raise ValueError("missing or authoritative engineering result")
                    with CadenceJournal(ledger) as store:
                        journal = store.journal
                    if mode == "engineering-complete":
                        if result.outcome != "completed" or result.restoration != "verified_by_port" or journal["state"] != "clean":
                            raise ValueError("integrated action did not complete with verified restoration")
                        signal.pidfd_send_signal(slot.owner.pidfd, signal.SIGKILL)
                    elif result.restoration != "unknown" or journal["state"] != "dirty" or not state.get("loss_requested"):
                        raise ValueError("receiver loss did not retain uncertain restoration/dirty intent")
                    emit("probe_finished", outcome=result.outcome, restoration=result.restoration, ledger_state=journal["state"], live_authority=False)
                    state["phase"] = "replacement"
                elif state["phase"] == "disconnected":
                    if service.active or not all(slot.done.is_set() for slot in state["slots"]):
                        return True
                    if not all(slot.cleanup_ok and slot.owner.exit_code == 0 for slot in state["slots"]):
                        raise ValueError("graceful disconnect cleanup unavailable: " + json.dumps([
                            {"peer": slot.peer_id, "cleanup": slot.cleanup_ok, "failure": slot.failure,
                             "state": slot.owner.state, "reason": slot.owner.reason, "exit": slot.owner.exit_code,
                             "reply": slot.owner.closed_reply} for slot in state["slots"]
                        ]))
                    if not screen_mode and (not state["old"].done.is_set() or not state["old"].cleanup_ok):
                        raise ValueError("failed worker not reaped")
                    state["phase"] = "complete"
                    if short_condition is not None:
                        from scripts.research.observations.native.fault_cadence_fixture import emit_receipts
                        emit_receipts(ledger, state["slots"], emit, state["control_screen"].origin, short_condition=short_condition)
                    elif fault_condition is not None:
                        from scripts.research.observations.native.fault_cadence_fixture import emit_receipts
                        emit_receipts(ledger, state["slots"], emit, state["control_screen"].origin)
                    elif observer_fixture:
                        from scripts.research.observations.native.cadence_compatibility import emit_receipts
                        emit_receipts(ledger, state["slots"], emit, state["control_screen"].origin, stage_observer=observer_arm)
                    emit("complete", live_authority=False, worker_cleanup=True, game_alive=scene.game.poll() is None)
                    state["timer_finished"] = True
                    os.kill(os.getpid(), signal.SIGTERM)
                    return False
                return True
            except Exception as exc:  # noqa: BLE001 -- fail the owned acceptance run, never repair observations
                state["failure"] = type(exc).__name__ + ": " + str(exc)
                if state.get("diagnostic"):
                    emit("diagnostic_trace", **state["diagnostic"].trace())
                if delivery_trace and state["phase"] == "paired":
                    workers = captured.get("workers")
                    slot = workers.active.get("first") if workers is not None else None
                    owner = slot.owner if slot is not None else None
                    snapshot = (owner.last_snapshot or {}) if owner is not None else {}
                    paired = state.get("paired")
                    emit(
                        "n11_worker_observation_checkpoint",
                        owner_state=owner.state if owner is not None else None,
                        reference_stage=getattr(paired, "pacing_stage", None),
                        phase=getattr(paired, "phase", None),
                        phase_stage=getattr(paired, "stage", None),
                        reference_sample_count=len(getattr(paired, "reference_rows", ())),
                        slot_failure=getattr(paired, "last_slot_failure", None),
                        snapshot={key: snapshot.get(key) for key in (
                            "state", "connection_state", "ice_connection_state",
                            "capture_buffers", "encoded_buffers",
                        )},
                        live_authority=False,
                    )
                emit("failed", reason=state["failure"])
                state["timer_finished"] = True
                os.kill(os.getpid(), signal.SIGTERM)
                return False

        timer = GLib.timeout_add(25, step)
        try:
            with patch.object(CameraWorkers, "__init__", workers_init), patch.object(BrowserReceiverBridge, "__init__", bridge_init), patch.object(socketio.Client, "connect", camera_connect):
                runpy.run_path(str(RUNTIME / "camera.py"), run_name="__main__")
                emit("host_shutdown", stage="camera_loop_returned")
        finally:
            if state.get("paired"):
                try:
                    state["paired"].checkpoint()
                except Exception as exc:
                    emit("n11_pair_journal", state="unavailable", reason=type(exc).__name__)
                    state["failure"] = state["failure"] or "paired journal checkpoint unavailable"
            if delivery_trace:
                slot = state.get("delivery_slot")
                bridge = captured.get("bridge")
                operation = getattr(state.get("paired"), "operation", None)
                emit(
                    "n11_worker_media_progress",
                    basis="worker_read_brackets_and_controller_receipt_separate_from_browser_clock",
                    rows=list(worker_media),
                    live_authority=False,
                )
                emit(
                    "n11_receiver_delivery",
                    bridge=list(bridge.delivery) if bridge is not None else [],
                    owner=list(slot.receiver_delivery_sent or ()) if slot is not None else [],
                    worker=getattr(operation, "receiver_delivery", None),
                    basis="browser_elapsed_separate_from_linux_monotonic",
                    live_authority=False,
                )
            if state.get("disconnect_thread"):
                state["disconnect_thread"].join(timeout=3)
                if state["disconnect_thread"].is_alive():
                    state["failure"] = "injected signaling disconnect did not finish"
            emit("host_shutdown", stage="disconnect_thread_joined")
            if captured.get("client"):
                captured["client"].disconnect()
            emit("host_shutdown", stage="socket_closed")
            if state["phase"] not in ("complete",) and not state["failure"]:
                state["failure"] = "camera exited before acceptance completion"
            if not state.get("timer_finished"):
                GLib.source_remove(timer)
        if state["failure"]:
            raise ValueError(state["failure"])

    emit("host_shutdown", stage="scope_closed")


if __name__ == "__main__":
    # Disposable harness diagnosis only: leave stacks before the outer 42s kill.
    faulthandler.enable()
    faulthandler.dump_traceback_later(35)
    # Keep the dump armed through interpreter shutdown too: main() can return
    # while a non-daemon dependency thread still prevents process exit.
    main()
