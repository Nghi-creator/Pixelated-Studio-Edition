"""Build-time only. Instrument a copy of the native camera in a disposable image."""
from pathlib import Path

camera = Path("/app/camera.py")
source = camera.read_text()
for marker, replacement in (
    ("    pipeline_str = f", """    from captureDelay import CaptureDelay
    if N5_CAMPAIGN_DIRECTORY or peers:
        raise RuntimeError("Capture hold requires one isolated ordinary peer")
    capture_trial = CaptureDelay()
    pipeline_str = f"""),
    ("        {pacing_element}", "        {pacing_element}\n        {capture_trial.element}"),
    ("    pipeline = Gst.parse_launch(pipeline_str)", """    pipeline = Gst.parse_launch(pipeline_str)
    capture_trial.bind(pipeline, Gst, "/tmp/research-capture.csv")"""),
):
    if source.count(marker) != 1:
        raise RuntimeError("Camera source changed; inspect the instrumentation point")
    source = source.replace(marker, replacement)
compile(source, str(camera), "exec")
camera.write_text(source)
