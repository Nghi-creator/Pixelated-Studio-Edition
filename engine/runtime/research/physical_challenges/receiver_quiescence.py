"""Terminal-only receiver drain; never sleeps on the GLib thread or drops reports."""

import json
import os
import re
import stat
import time
from pathlib import Path

METHOD = "n11-challenge-receiver-quiescence-v1"
MARKER = "n11-receiver-quiesced.json"
ERROR = "challenge receiver quiescence unavailable"


class ReceiverQuiescence:
    def __init__(self, directory, *, clock=time.monotonic_ns):
        self.path = Path(directory) / MARKER
        self.clock = clock
        self.started = clock()

    def poll(self, bridge):
        try:
            if not 0 <= self.clock() - self.started < 750_000_000:
                raise ValueError(ERROR)
            try:
                fd = os.open(self.path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
            except FileNotFoundError:
                return None
            with os.fdopen(fd, "rb") as stream:
                if not stat.S_ISREG(os.fstat(stream.fileno()).st_mode):
                    raise ValueError(ERROR)
                raw = stream.read(513)
            if len(raw) > 512:
                raise ValueError(ERROR)

            def unique(pairs):
                value = {}
                for key, item in pairs:
                    if key in value:
                        raise ValueError(ERROR)
                    value[key] = item
                return value

            receipt = json.loads(raw, object_pairs_hook=unique)
            if (
                type(receipt) is not dict
                or set(receipt) != {"method", "binding_id", "sequence"}
                or receipt["method"] != METHOD
                or type(receipt["binding_id"]) is not str
                or re.fullmatch(r"[a-f0-9]{64}", receipt["binding_id"]) is None
                or type(receipt["sequence"]) is not int
                or not 0 <= receipt["sequence"] < 256
            ):
                raise ValueError(ERROR)
            record = bridge.records.get("first")
            if record is None or record.binding_id != receipt["binding_id"]:
                raise ValueError(ERROR)
            rows = list(bridge.delivery)
            if any(row["accepted"] is not True for row in rows):
                raise ValueError(ERROR)
            if rows and rows[-1]["sequence"] > receipt["sequence"]:
                raise ValueError(ERROR)
            if not 0 <= self.clock() - self.started < 750_000_000:
                raise ValueError(ERROR)
            if not rows or rows[-1]["sequence"] < receipt["sequence"]:
                return None
            if [row["sequence"] for row in rows] != list(range(receipt["sequence"] + 1)):
                raise ValueError(ERROR)
            return receipt
        except (OSError, ValueError, KeyError, TypeError, AttributeError):
            raise ValueError(ERROR) from None
