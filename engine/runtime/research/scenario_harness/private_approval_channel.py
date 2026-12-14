"""One inherited Unix stream per attempt. No listener, issuer, or default wiring."""

import hashlib
import hmac
import socket
import threading
import time


def _read_exact(channel, count):
    data = bytearray()
    while len(data) < count:
        chunk = channel.recv(count - len(data))
        if not chunk:
            break
        data.extend(chunk)
    return bytes(data)


def _local_stream(channel):
    return channel.family == socket.AF_UNIX and channel.getsockopt(
        socket.SOL_SOCKET, socket.SO_TYPE) == socket.SOCK_STREAM


def consume_once(channel, scope):
    """Runner side: consume the descriptor, including on denial or lost reply."""
    with channel:
        try:
            if not _local_stream(channel) or not isinstance(scope, bytes) or not scope:
                return False
            channel.settimeout(2)
            channel.sendall(hashlib.sha256(scope).digest())
            channel.shutdown(socket.SHUT_WR)
            return _read_exact(channel, 2) == b"Y"
        except OSError:
            return False


def serve_once(channel, approved_scope, spend):
    """Owner side: spend checks expiry/revocation and commits before returning True.

    The owner binds both the exact scope and the ledger operation locally. The
    runner has no operation selector, grant identifier, or owner-state path.
    """
    with channel:
        try:
            if not _local_stream(channel) or not isinstance(approved_scope, bytes) or not approved_scope:
                return
            channel.settimeout(2)
            request = _read_exact(channel, 33)
            matches = hmac.compare_digest(request, hashlib.sha256(approved_scope).digest())
            allowed = matches and spend() is True
            channel.sendall(b"Y" if allowed else b"N")
        except OSError:
            # A failed acknowledgement cannot undo the owner-side transaction.
            return


class OwnerApproval:
    """An in-memory, owner-side approval for one exact scope and deadline.

    The owner creates this explicitly; no expiry, issuance or revocation
    operation is available on the runner descriptor. Restarting the owner
    process loses the approval, rather than restoring an unspent grant.
    """

    def __init__(self, scope, deadline_ns, *, clock_ns=time.monotonic_ns):
        if type(scope) is not bytes or not scope or type(deadline_ns) is not int:
            raise ValueError("exact approval scope and deadline required")
        self._scope = scope
        self._clock_ns = clock_ns
        self._deadline_ns = deadline_ns
        self._lock = threading.Lock()
        self._state = "ready"

    def revoke(self):
        with self._lock:
            if self._state == "ready":
                self._state = "revoked"

    def _spend(self):
        with self._lock:
            if self._state != "ready" or self._clock_ns() >= self._deadline_ns:
                return False
            self._state = "spent"
            return True

    def serve(self, channel):
        serve_once(channel, self._scope, self._spend)


class PrivateApprovalConsumer:
    """Use an operator-supplied connection once, even on denial or failure."""

    def __init__(self, channel):
        if not isinstance(channel, socket.socket) or not _local_stream(channel):
            raise ValueError("connected local approval stream required")
        try:
            channel.getpeername()
        except OSError as error:
            raise ValueError("connected local approval stream required") from error
        self._channel = channel
        self._lock = threading.Lock()

    def __call__(self, scope):
        with self._lock:
            channel, self._channel = self._channel, None
        return channel is not None and consume_once(channel, scope)

    def close(self):
        with self._lock:
            channel, self._channel = self._channel, None
        if channel is not None:
            channel.close()
