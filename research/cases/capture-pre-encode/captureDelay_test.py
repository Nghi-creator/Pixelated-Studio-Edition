"""Offline component check inside the research image. No player data."""
import gi

gi.require_version("Gst", "1.0")
from gi.repository import Gst
from captureDelay import CaptureDelay

Gst.init(None)
trial = CaptureDelay()
pipeline = Gst.parse_launch(
    "videotestsrc is-live=true num-buffers=90 ! "
    "video/x-raw,width=160,height=120,framerate=60/1 ! "
    + trial.element
    + " videoconvert ! video/x-raw,format=I420 ! "
    "queue name=pre_encoder_queue max-size-buffers=1 leaky=downstream ! "
    "vp8enc name=video_encoder deadline=1 ! fakesink sync=false"
)
trial.bind(pipeline, Gst)
try:
    pipeline.set_state(Gst.State.PLAYING)
    message = pipeline.get_bus().timed_pop_filtered(5 * Gst.SECOND, Gst.MessageType.ERROR | Gst.MessageType.EOS)
    assert message and message.type == Gst.MessageType.EOS
    waits = [row[1] for row in trial.samples]
    print(len(waits), min(waits), max(waits))
    assert not trial.failed and len(waits) >= 80 and min(waits) >= 80 and max(waits) < 130
finally:
    pipeline.set_state(Gst.State.NULL)
