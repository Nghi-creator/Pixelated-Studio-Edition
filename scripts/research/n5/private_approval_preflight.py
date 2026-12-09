"""Run the private approval transport in a disposable, recorder-off guest."""

import argparse
import json
import os
import re
import select
import socket
import subprocess
import sys
import threading
import time
import uuid
from pathlib import Path

# The guest never imports the camera, starts the campaign thread, or uses a real scope.
GUEST = """
import os
import socket
import sys
import threading

from research.scenario_harness.campaign import CampaignService
from research.scenario_harness.private_approval_channel import _read_exact

if os.getuid() != 65534 or any(os.path.exists(p) for p in ("/var/run/docker.sock", "/dev/video0")):
    raise RuntimeError("unexpected guest privileges or device")
scope = ("synthetic:" + sys.argv[1]).encode()
runner, relay = socket.socketpair()
service = CampaignService.from_private_approval_stream(object(), "/unused-preflight", runner)
consume = service.consume_private_grant
result = []
with relay:
    relay.settimeout(3)
    thread = threading.Thread(target=lambda: result.append(consume(scope)), daemon=True)
    thread.start()
    sys.stdout.buffer.write(_read_exact(relay, 32))
    sys.stdout.buffer.flush()
    if sys.stdin.buffer.read(1) == b"Y":
        relay.sendall(b"Y")
    relay.shutdown(socket.SHUT_WR)
    thread.join(3)
    if len(result) != 1 or consume(scope) or service.thread.is_alive():
        raise RuntimeError("synthetic consumer was not single-use")
    sys.stdout.buffer.write(b"Y" if result[0] else b"N")
    sys.stdout.buffer.flush()
"""


def docker_call(docker, *args):
    return subprocess.run([docker, *args], capture_output=True, check=True, timeout=12)


def read_digest(output):
    digest = bytearray()
    deadline = time.monotonic() + 12
    while len(digest) < 32:
        remaining = deadline - time.monotonic()
        if remaining <= 0 or not select.select([output], [], [], remaining)[0]:
            raise TimeoutError("synthetic guest sent no complete digest")
        data = os.read(output.fileno(), 32 - len(digest))
        if not data:
            raise ValueError("synthetic guest closed before handshake")
        digest.extend(data)
    return bytes(digest)


def owner_answer(approval, digest, read_exact):
    if approval is None:
        return b""
    owner, relay = socket.socketpair()
    thread = threading.Thread(target=approval.serve, args=(owner,), daemon=True)
    thread.start()
    with relay:
        relay.settimeout(3)
        relay.sendall(digest)
        relay.shutdown(socket.SHUT_WR)
        response = read_exact(relay, 2)
    thread.join(3)
    if thread.is_alive() or response not in (b"Y", b"N"):
        raise RuntimeError("synthetic owner decision unavailable")
    return response


def attempt(docker, image, name, scope_suffix, approval, expected, read_exact):
    cmd = [
        docker, "run", "--rm", "--pull=never", "--name", name, "-i",
        "--network=none", "--read-only", "--cap-drop=ALL", "--no-healthcheck",
        "--security-opt=no-new-privileges", "--pids-limit=32", "--memory=256m",
        "--user", "65534:65534", "--workdir", "/app", "--entrypoint", "/usr/bin/python3",
        image, "-B", "-c", GUEST, scope_suffix,
    ]
    process = subprocess.Popen(
        cmd, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE, bufsize=0,
    )
    try:
        digest = read_digest(process.stdout)
        response = owner_answer(approval, digest, read_exact)
        output, _ = process.communicate(input=response, timeout=8)
        if process.returncode != 0 or output != expected:
            raise RuntimeError("synthetic guest returned an unexpected decision")
    finally:
        try:
            if process.poll() is None:
                process.kill()
                process.communicate(timeout=5)
        finally:
            selector = ("-aq", "--filter", f"name=^/{name}$")
            if docker_call(docker, "ps", *selector).stdout.strip():
                docker_call(docker, "rm", "-f", name)
            if docker_call(docker, "ps", *selector).stdout.strip():
                raise RuntimeError("synthetic guest cleanup was not verified")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--docker", default="docker")
    parser.add_argument("--image", required=True, help="Local immutable sha256 image ID")
    args = parser.parse_args()
    if not re.fullmatch(r"sha256:[0-9a-f]{64}", args.image):
        parser.error("an immutable local image ID is required")

    sys.path.insert(0, str(Path(__file__).resolve().parents[3] / "engine/runtime"))
    from research.scenario_harness.private_approval_channel import OwnerApproval, _read_exact

    (known,) = json.loads(docker_call(args.docker, "image", "inspect", args.image).stdout)
    if known["Id"] != args.image or known["Config"].get("Volumes"):
        raise ValueError("local image must match the pinned ID and declare no volumes")

    scope = b"synthetic:match"
    good = OwnerApproval(scope, time.monotonic_ns() + 90_000_000_000)
    expired = OwnerApproval(scope, time.monotonic_ns() - 1)
    revoked = OwnerApproval(scope, time.monotonic_ns() + 90_000_000_000)
    revoked.revoke()
    cases = (
        ("wrong scope", "wrong", good, b"N"),
        ("exact scope", "match", good, b"Y"),
        ("replay", "match", good, b"N"),
        ("expired", "match", expired, b"N"),
        ("revoked", "match", revoked, b"N"),
        ("missing authority", "match", None, b"N"),
    )
    prefix = "n11-dry-" + uuid.uuid4().hex[:10]
    for index, (description, suffix, approval, expected) in enumerate(cases, 1):
        attempt(args.docker, args.image, f"{prefix}-{index}", suffix, approval, expected, _read_exact)
        print(f"{description}: {expected.decode()}; guest exited and removed", flush=True)


if __name__ == "__main__":
    main()
