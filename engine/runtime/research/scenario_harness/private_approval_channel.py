"""One inherited Unix stream per attempt. No listener, issuer, or default wiring."""

import hashlib
import hmac
import socket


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
