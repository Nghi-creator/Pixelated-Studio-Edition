"""Delivery of already admitted operations on a dedicated peer's owner thread."""

import time


class ProbeDelivery:
    """Keep cancellation and receiver heartbeat state local to a single slot."""

    def __init__(self):
        self.operation = None
        self.last_sequence = None
        self.last_sent_ns = 0
        self.cancel_sent = False

    @staticmethod
    def _record(slot, receiver):
        if slot.receiver_delivery_sent is not None:
            slot.receiver_delivery_sent.append({
                "sequence": receiver["sequence"],
                "observed_ns": receiver["observed_ns"],
                "queued_ns": time.monotonic_ns(),
            })

    def poll(self, slot, owner, now):
        if slot.operation is not None and slot.operation is not self.operation:
            self.operation = operation = slot.operation
            self.cancel_sent = False
            if now > operation.expires_ns or operation.cancelled.is_set():
                operation.finish({
                    "request_id": operation.request.request_id,
                    "result": None,
                    "rejection": "preconditions",
                })
            else:
                receiver = operation.lease()
                self._record(slot, receiver)
                owner.probe(dict(operation.body, receiver=receiver))
                self.last_sequence = receiver["sequence"]
                self.last_sent_ns = now
                operation.status = "running"

        operation = self.operation
        if operation is None or operation.done.is_set():
            return
        if operation.cancelled.is_set() and not self.cancel_sent:
            owner.probe_cancel(operation.request.request_id)
            self.cancel_sent = True
        receiver = operation.lease()
        if receiver["sequence"] != self.last_sequence and now - self.last_sent_ns >= 150_000_000:
            self._record(slot, receiver)
            owner.probe_heartbeat(operation.request.request_id, receiver)
            self.last_sequence = receiver["sequence"]
            self.last_sent_ns = now

    def finish(self, body):
        if self.operation is None:
            raise ValueError("unbound engineering result")
        self.operation.finish(body)
