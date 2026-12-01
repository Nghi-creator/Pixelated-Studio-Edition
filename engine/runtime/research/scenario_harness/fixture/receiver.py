"""Local GStreamer receiver for setup readiness only; no browser timing claim."""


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
    peer.set_property("bundle-policy", "max-bundle")
    pipeline.add(peer)
    sio = socketio.Client()
    counts = dict(video_frames=0, audio_buffers=0)
    decoded = set()
    pending = []
    remote = False
    envelope = dict(sessionId="n11_n5_fixture", peerId="fixture_receiver")

    def pad_added(_peer, pad):
        if pad.get_direction() != Gst.PadDirection.SRC:
            return
        caps = pad.get_current_caps() or pad.query_caps(None)
        media = caps.get_structure(0).get_string("media")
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
            loop.quit()
    peer.connect("pad-added", pad_added)

    def offer_ready(promise, *_):
        offer = promise.get_reply().get_value("offer").copy()
        peer.emit("set-local-description", offer, None)
        sio.emit("webrtc-offer", {**envelope, "type": "offer", "sdp": offer.sdp.as_text()})

    @sio.on("fixture-joined")
    def joined(_payload):
        def negotiate():
            for kind, codec, payload, rate in [("video", "VP8", 96, 90000), ("audio", "OPUS", 97, 48000)]:
                caps = Gst.Caps.from_string(f"application/x-rtp,media={kind},encoding-name={codec},payload={payload},clock-rate={rate}")
                peer.emit("add-transceiver", GstWebRTC.WebRTCRTPTransceiverDirection.RECVONLY, caps)
            peer.emit("create-offer", None, Gst.Promise.new_with_change_func(offer_ready, None))
            return False
        GLib.idle_add(negotiate)

    @sio.on("webrtc-answer")
    def answered(body):
        def apply():
            nonlocal remote
            result, sdp = GstSdp.SDPMessage.new_from_text(body["sdp"])
            if result != GstSdp.SDPResult.OK:
                loop.quit()
                return False
            peer.emit("set-remote-description", GstWebRTC.WebRTCSessionDescription.new(GstWebRTC.WebRTCSDPType.ANSWER, sdp), None)
            remote = True
            for index, value in pending:
                peer.emit("add-ice-candidate", index, value)
            pending.clear()
            return False
        GLib.idle_add(apply)

    @sio.on("webrtc-ice-candidate-backend")
    def ice(body):
        def apply():
            if remote:
                peer.emit("add-ice-candidate", body["sdpMLineIndex"], body["candidate"])
            elif len(pending) < 64:
                pending.append((body["sdpMLineIndex"], body["candidate"]))
            return False
        GLib.idle_add(apply)
    peer.connect("on-ice-candidate", lambda _peer, index, candidate: sio.emit("webrtc-ice-candidate", {**envelope, "sdpMLineIndex": index, "candidate": candidate}))

    @sio.event
    def connect():
        sio.emit("join-session", dict(sessionId="n11_n5_fixture", role="browser"))

    def progress():
        if sio.connected:
            sio.emit("fixture-progress", counts.copy())
        return True
    GLib.timeout_add(200, progress)
    GLib.timeout_add_seconds(45, lambda: (loop.quit(), False)[1])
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
