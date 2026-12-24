"""Private, opt-in GStreamer component. Never loaded by ordinary playback."""
import time


class CaptureDelay:
    # Decouple acquisition so one frame's hold does not stall subsequent reads.
    element = "queue name=research_capture_hold max-size-buffers=12 max-size-bytes=0 max-size-time=0 !"

    def __init__(self):
        self.pending = {}
        self.samples = []
        self.failed = False

    def bind(self, pipeline, gst, witness_path=None):
        witness = open(witness_path, "x", buffering=1) if witness_path else None
        hold = pipeline.get_by_name("research_capture_hold")
        encoder = pipeline.get_by_name("video_encoder")

        def observe(_pad, info, stage):
            buffer = info.get_buffer()
            now = time.monotonic_ns()
            if buffer is None or buffer.pts == gst.CLOCK_TIME_NONE:
                self.failed = True
                return gst.PadProbeReturn.OK
            key = buffer.pts
            if stage == "capture":
                if key in self.pending or len(self.pending) >= 32:
                    self.failed = True
                else:
                    self.pending[key] = now
            elif key not in self.pending:
                self.failed = True
            elif stage == "release":
                deadline = self.pending[key] + 80_000_000
                while now < deadline:
                    time.sleep((deadline - now) / 1e9)
                    now = time.monotonic_ns()
            else:
                elapsed = now - self.pending.pop(key)
                row = (time.time_ns(), elapsed / 1e6, key)
                if len(self.samples) >= 12_000:
                    self.failed = True
                else:
                    self.samples.append(row)
                    if witness:
                        print(*row, int(self.failed), sep=",", file=witness)
            return gst.PadProbeReturn.OK

        for element, pad, stage in (
            (hold, "sink", "capture"), (hold, "src", "release"), (encoder, "sink", "admission")
        ):
            element.get_static_pad(pad).add_probe(gst.PadProbeType.BUFFER, observe, stage)
