"""Read the private launcher's pinned execution from an inherited local socket."""

import json
import socket


def native_execution_reader(fd):
    channel = socket.socket(fileno=fd)
    channel.settimeout(1)
    stream = channel.makefile("rb")

    def snapshot():
        try:
            channel.sendall(b"\x01")
            line = stream.readline(2049)
            if len(line) > 2048 or not line.endswith(b"\n"):
                raise ValueError("invalid native execution response")
            return json.loads(line)
        except (OSError, ValueError):
            stream.close()
            channel.close()
            raise

    return snapshot
