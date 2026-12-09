"""Dedicated camera entry for an operator-supplied, connected local approval channel.

Ordinary engine startup runs camera.py directly. This entry never issues a grant
and does not open a listener, read credentials from disk, or start a trial itself.
"""

import runpy
import socket
import sys
from pathlib import Path

from research.scenario_harness.campaign import CampaignService


def run_private_camera(channel):
    """Run the camera with a private-only campaign factory for this lifetime."""
    with channel:
        # Validate the descriptor before camera initialization (including signaling).
        if channel.family != socket.AF_UNIX or channel.getsockopt(
                socket.SOL_SOCKET, socket.SO_TYPE) != socket.SOCK_STREAM:
            raise ValueError("connected local approval stream required")
        channel.getpeername()
        camera_path = str(Path(__file__).with_name("camera.py"))
        previous = sys.argv
        sys.argv = [camera_path, "--private-native-witness-fd=3"]
        try:
            def new_service(camera, directory):
                return CampaignService.from_private_approval_stream(camera, directory, channel)

            runpy.run_path(
                camera_path,
                init_globals={"_operator_private_campaign_factory": new_service},
                run_name="__main__",
            )
        finally:
            sys.argv = previous


if __name__ == "__main__":
    if len(sys.argv) != 1:
        raise SystemExit("private camera takes only the inherited witness and approval sockets")
    run_private_camera(socket.socket(fileno=4))
