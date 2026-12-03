"""Local GStreamer receiver for setup readiness only; no browser timing claim."""

# The normal camera's RTP payloader/caps pin these payload types.
RECEIVE_CODECS = (("video", "VP8", 96, 90000), ("audio", "OPUS", 111, 48000))
# camera.py uses webrtcbin's unbundled default. A bundle-only audio offer is
# rejected by that answerer.
RECEIVER_BUNDLE_POLICY = "none"


def copy_offer(promise):
    # GI's offer value borrows storage from the reply. Keep the structure alive
    # until the boxed session description has been copied into owned storage.
    reply = promise.get_reply()
    return reply.get_value("offer").copy()


def receiver_media(caps, gst):
    """Match owned caps directly; some GI StructureWrappers lack get_string."""
    if caps is None or not caps.is_fixed():
        return None
    for media, codec in [("video", "VP8"), ("audio", "OPUS")]:
        supported = gst.Caps.from_string(
            f"application/x-rtp,media={media},encoding-name={codec}")
        if caps.is_subset(supported):
            return media
    return None


def main():
    import os
    import signal
    import gi
    import socketio
    gi.require_version("Gst", "1.0")
    gi.require_version("GstWebRTC", "1.0")
    gi.require_version("GstSdp", "1.0")
    from gi.repository import Gst, GstWebRTC, GstSdp, GLib
    Gst.init(None)
    loop = GLib.MainLoop()
    pipeline = Gst.Pipeline.new("fixture-draining-receiver")
    peer = Gst.ElementFactory.make("webrtcbin", "receiver")
    peer.set_property("bundle-policy", RECEIVER_BUNDLE_POLICY)
    pipeline.add(peer)
    sio = socketio.Client()
    counts = dict(video_frames=0, audio_buffers=0)
    flags = dict(offer_created=False, offer_sent=False, answer_received=False,
                 remote_description_requested=False, video_pad_linked=False,
                 audio_pad_linked=False, pad_callbacks=0, ice_in=0, ice_out=0,
                 receiver_error="none")
    decoded = set()
    pending = []
    remote = False
    envelope = dict(sessionId="n11_n5_fixture", peerId="fixture_receiver")

    def pad_added(_peer, pad):
        if pad.get_direction() != Gst.PadDirection.SRC:
            return
        flags["pad_callbacks"] += 1
        caps = pad.get_current_caps() or pad.query_caps(None)
        media = receiver_media(caps, Gst)
        if media not in ("video", "audio") or media in decoded:
            return
        decoded.add(media)
        chain = "rtpvp8depay ! vp8dec" if media == "video" else "rtpopusdepay ! opusdec"
        decoder = Gst.parse_bin_from_description(chain + " ! fakesink name=drain sync=false signal-handoffs=true", True)
        sink = decoder.get_by_name("drain")
        field = "video_frames" if media == "video" else "audio_buffers"
        sink.connect("handoff", lambda *_: counts.__setitem__(field, counts[field] + 1))
        pipeline.add(decoder)
        decoder.sync_state_with_parent()
        if pad.link(decoder.get_static_pad("sink")) != Gst.PadLinkReturn.OK:
            flags["receiver_error"] = "decoder_pad_link_failed"
            loop.quit()
        else:
            flags[media + "_pad_linked"] = True
    peer.connect("pad-added", pad_added)

    def offer_ready(promise, *_):
        offer = copy_offer(promise)
        flags["offer_created"] = True
        peer.emit("set-local-description", offer, None)
        sio.emit("webrtc-offer", {**envelope, "type": "offer", "sdp": offer.sdp.as_text()})
        flags["offer_sent"] = True

    @sio.on("fixture-joined")
    def joined(_payload):
        def negotiate():
            for kind, codec, payload, rate in RECEIVE_CODECS:
                caps = Gst.Caps.from_string(f"application/x-rtp,media={kind},encoding-name={codec},payload={payload},clock-rate={rate}")
                peer.emit("add-transceiver", GstWebRTC.WebRTCRTPTransceiverDirection.RECVONLY, caps)
            peer.emit("create-offer", None, Gst.Promise.new_with_change_func(offer_ready, None))
            return False
        GLib.idle_add(negotiate)

    @sio.on("webrtc-answer")
    def answered(body):
        flags["answer_received"] = True
        def apply():
            nonlocal remote
            result, sdp = GstSdp.SDPMessage.new_from_text(body["sdp"])
            if result != GstSdp.SDPResult.OK:
                flags["receiver_error"] = "sdp_parse_failed"
                loop.quit()
                return False
            peer.emit("set-remote-description", GstWebRTC.WebRTCSessionDescription.new(GstWebRTC.WebRTCSDPType.ANSWER, sdp), None)
            flags["remote_description_requested"] = True
            remote = True
            for index, value in pending:
                peer.emit("add-ice-candidate", index, value)
            pending.clear()
            return False
        GLib.idle_add(apply)

    @sio.on("webrtc-ice-candidate-backend")
    def ice(body):
        flags["ice_in"] += 1
        def apply():
            if remote:
                peer.emit("add-ice-candidate", body["sdpMLineIndex"], body["candidate"])
            elif len(pending) < 64:
                pending.append((body["sdpMLineIndex"], body["candidate"]))
            return False
        GLib.idle_add(apply)
    def local_ice(_peer, index, candidate):
        flags["ice_out"] += 1
        sio.emit("webrtc-ice-candidate", {**envelope, "sdpMLineIndex": index, "candidate": candidate})
    peer.connect("on-ice-candidate", local_ice)

    @sio.event
    def connect():
        sio.emit("join-session", dict(sessionId="n11_n5_fixture", role="browser"))

    def progress():
        from research.scenario_harness.fixture.readiness import description_present, property_state, state, sanitize_receiver
        status = {**flags, **counts}
        status.update({name.replace("-", "_"): property_state(peer, name) for name in
                       ["connection-state", "ice-connection-state", "ice-gathering-state", "signaling-state"]})
        status["pipeline_state"] = state(pipeline.get_state(0)[1])
        for field in ["local", "remote"]:
            status[f"has_{field}_description"] = description_present(peer, f"{field}-description")
        message = pipeline.get_bus().pop_filtered(Gst.MessageType.ERROR | Gst.MessageType.EOS)
        if message is not None:
            flags["receiver_error"] = "pipeline_error" if message.type == Gst.MessageType.ERROR else "pipeline_eos"
            status["receiver_error"] = flags["receiver_error"]
        if sio.connected:
            sio.emit("fixture-progress", {**counts, "receiver_status": sanitize_receiver(status)})
        return True
    GLib.timeout_add(200, progress)
    GLib.timeout_add_seconds(240 if os.environ.get("N11_N5_WITNESS_CASE") == "1" else 540 if os.environ.get("N11_N5_FIXTURE_PILOT") == "1" else 45,
                             lambda: (loop.quit(), False)[1])
    GLib.unix_signal_add(GLib.PRIORITY_DEFAULT, signal.SIGTERM, lambda: (loop.quit(), False)[1])
    try:
        pipeline.set_state(Gst.State.PLAYING)
        sio.connect("http://127.0.0.1:8080", auth=dict(token=os.environ["PIXELATED_ENGINE_TOKEN"]))
        loop.run()
    finally:
        pipeline.set_state(Gst.State.NULL)
        if sio.connected:
            sio.disconnect()


if __name__ == "__main__":
    main()
