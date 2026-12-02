"""Bounded startup state only; no SDP, candidate addresses, identities or media."""

STATES = frozenset((
    "new", "connecting", "connected", "disconnected", "failed", "closed",
    "checking", "completed", "gathering", "complete", "stable",
    "have-local-offer", "have-remote-offer", "have-local-pranswer", "have-remote-pranswer",
    "null", "ready", "paused", "playing", "void-pending", "unavailable", "none",
    "pipeline_error", "pipeline_eos", "decoder_pad_link_failed", "sdp_parse_failed",
))
BOOLEANS = ("offer_created", "offer_sent", "answer_received", "remote_description_requested",
            "has_local_description", "has_remote_description", "video_pad_linked", "audio_pad_linked")
ENUMS = ("connection_state", "ice_connection_state", "ice_gathering_state", "signaling_state",
         "pipeline_state", "receiver_error")
COUNTERS = ("video_frames", "audio_buffers", "pad_callbacks", "ice_in", "ice_out")


def cpu_budget_snapshot():
    from research.scenario_harness.camera_runtime import cpu_budget_context
    try:
        return cpu_budget_context()
    except (OSError, ValueError, AttributeError):
        return dict(state="unavailable", reason="cpu_budget_unavailable")


def same_cpu_budget(start, end):
    return (type(start) is dict and type(end) is dict and
            start.get("state") == end.get("state") == "observed" and start == end)


def state(value):
    name = getattr(value, "value_nick", None)
    return name if name in STATES else "unavailable"


def property_state(element, name):
    try:
        return state(element.get_property(name))
    except Exception:
        return "unavailable"


def description_present(element, name):
    try:
        return element.get_property(name) is not None
    except Exception:
        return None


def sanitize_receiver(value):
    if type(value) is not dict:
        return {}
    result = {k: value[k] for k in BOOLEANS if type(value.get(k)) is bool}
    result.update({k: value[k] for k in ENUMS if type(value.get(k)) is str and value[k] in STATES})
    result.update({k: value[k] for k in COUNTERS if type(value.get(k)) is int and 0 <= value[k] <= 65536})
    return result


def readiness_snapshot(camera, progress, children, now):
    peers = getattr(camera, "peers", {})
    peer = next(iter(peers.values())) if len(peers) == 1 else {}
    transport = property_state(peer.get("webrtcbin"), "connection-state")
    encoded = peer.get("frames_out_total")
    encoded = encoded if type(encoded) is int and 0 <= encoded <= 65536 else None
    received = progress.get("received", 0)
    frames = progress.get("video_frames", 0)
    checks = dict(one_camera_peer=len(peers) == 1,
                  decoded_receiver_progress=frames >= 10,
                  fresh_receiver_report=received > 0 and 0 <= now - received < 1,
                  transport_connected=transport == "connected",
                  encoder_progress=encoded is not None and encoded >= 10,
                  owned_source_children_alive=all(c.poll() is None for c in children))
    try:
        pipeline_state = state(peer["pipeline"].get_state(0)[1])
    except Exception:
        pipeline_state = "unavailable"
    return dict(checks=checks, failed_checks=[k for k, v in checks.items() if not v],
                camera_peer_count=len(peers), encoder_frames=encoded, transport_state=transport,
                pipeline_state=pipeline_state, receiver_frames=frames,
                receiver_report_age_ms=round((now - received) * 1000) if received else None,
                receiver=sanitize_receiver(progress.get("receiver_status")))
