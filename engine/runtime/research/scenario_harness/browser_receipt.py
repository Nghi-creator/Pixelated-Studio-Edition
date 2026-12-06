"""Single-peer in-process custody. A relay reply is provisional until bytes match."""

import hashlib
import json
import re
import secrets
import threading
import time
from pathlib import Path

from .output import write_atomic


class BrowserReceipt:
    def __init__(self, clock=time.monotonic_ns, *, runner_directory=None):
        self.runner_directory = Path(runner_directory) if runner_directory is not None else None
        self.clock = clock
        self.lock = threading.RLock()
        self.reset()

    def _retain(self, kind, record):
        if self.runner_directory is not None:
            path = self.runner_directory / f"receipt-{record['binding_id']}-{kind}.json"
            write_atomic(path, json.dumps(dict(kind=kind, **record)).encode(), create_only=True)

    def reset(self, peer_id=None):
        with self.lock:
            if peer_id is None or peer_id == self.peer_id:
                self.peer_id = self.offer_hash = self.generation = None
                self.peer = self.pipeline = self.pending = self.reply = None

    def offer(self, peer_id, sdp):
        digest = hashlib.sha256(sdp.encode()).hexdigest()
        with self.lock:
            if (peer_id, digest) != (self.peer_id, self.offer_hash):
                self.reset()
                self.peer_id, self.offer_hash = peer_id, digest
                self.generation = object()
            return self.generation

    def answered(self, generation, peer):
        with self.lock:
            if generation is not None and generation is self.generation:
                self.peer, self.pipeline = peer, peer["pipeline"]

    def owns(self, peer):
        return (
            peer is not None
            and peer is self.peer
            and peer.get("pipeline") is self.pipeline
        )

    def is_current(self, peer, challenge, *, run_id, source_id):
        """Private operator lease check using the same monotonic clock as issue/receive."""
        with self.lock:
            return bool(self.pending and self.reply is None and self.owns(peer) and
                        self.pending[1:3] == (run_id, source_id) and self.clock() < self.pending[4] and
                        challenge == dict(peerId=self.peer_id, offerHash=self.offer_hash,
                                          bindingId=self.pending[0]))

    def issue(self, peer, *, run_id, source_id, phase, deadline_ns):
        """Control-thread seam for one already-open healthy phase; caller owns its end."""
        with self.lock:
            issued = self.clock()
            if (
                phase != "healthy"
                or not self.owns(peer)
                or self.pending
                or type(deadline_ns) is not int
                or issued >= deadline_ns
            ):
                raise ValueError("healthy receipt unavailable")
            nonce = secrets.token_hex(32)
            self._retain("challenge_issued", dict(
                run_id=run_id, source_id=source_id, phase=phase, peer_id=self.peer_id,
                offer_hash=self.offer_hash, binding_id=nonce, issued_ns=issued, deadline_ns=deadline_ns,
            ))
            self.pending = (nonce, run_id, source_id, issued, deadline_ns)
            return dict(peerId=self.peer_id, offerHash=self.offer_hash, bindingId=nonce)

    def receive(self, peer, payload):
        with self.lock:
            if not self.owns(peer) or not self.pending or self.reply is not None:
                return
            nonce, _, _, issued, deadline = self.pending
            if (
                payload.get("peerId"),
                payload.get("offerHash"),
                payload.get("bindingId"),
            ) != (self.peer_id, self.offer_hash, nonce):
                return
            stamp = self.clock()
            start, end = payload.get("elapsedStartMs"), payload.get("elapsedEndMs")
            digest = payload.get("bundleSha256")
            sender = payload.get("receiverSocketId")
            if (
                not issued < stamp < deadline
                or not isinstance(sender, str)
                or not sender
                or len(sender) > 128
                or not isinstance(digest, str)
                or not re.fullmatch("[a-f0-9]{64}", digest)
                or type(start) is not int
                or type(end) is not int
                or not 0 <= start < end < 2**53
            ):
                self.pending = None
                return
            self.reply = (digest, start, end, stamp, sender)

    def finish(self, peer, *, binding_id, run_id, source_id, raw_bytes, healthy_bounds_ns):
        """Consume once, including on timeout or mismatch. Never accepts a claimed digest alone."""
        digest = (
            hashlib.sha256(raw_bytes).hexdigest()
            if type(raw_bytes) is bytes and 0 < len(raw_bytes) <= 64 * 1024 * 1024
            else None
        )
        with self.lock:
            pending, reply = self.pending, self.reply
            if not pending or pending[0] != binding_id:
                return None
            self.pending = self.reply = None
            if not self.owns(peer) or not reply or pending[1:3] != (run_id, source_id):
                return None
            start_ns, end_ns = healthy_bounds_ns
            if not start_ns <= pending[3] < reply[3] <= end_ns or digest != reply[0]:
                return None
            result = {
                "run_id": run_id,
                "source_id": source_id,
                "phase": "healthy",
                "offer_hash": self.offer_hash,
                "binding_id": binding_id,
                "bundle_sha256": digest,
                "browser_elapsed_ms": (reply[1], reply[2]),
                "issued_ns": pending[3],
                "received_ns": reply[3],
                "receiver_socket_id": reply[4],
            }
            self._retain("completion_observed", dict(
                **result, peer_id=self.peer_id, healthy_bounds_ns=healthy_bounds_ns,
            ))
            return result
