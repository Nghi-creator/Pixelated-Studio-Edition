"""Camera opt-in checks shared by startup and the dedicated worker adapters."""


def workers_enabled(environment):
    value = environment.get("PIXELATED_DEDICATED_PEER_WORKERS", "0")
    if value not in ("0", "1"):
        raise ValueError("PIXELATED_DEDICATED_PEER_WORKERS requires 0 or 1")
    if value == "0":
        return False
    if environment.get("PIXELATED_STAGE_TRACE", "0") != "0" or environment.get(
        "PIXELATED_N5_CAMPAIGN_DIRECTORY"
    ):
        raise ValueError("dedicated peers do not yet support N4/N5 tracing")
    return True


def observation_enabled(environment, workers):
    flag = environment.get("PIXELATED_RECEIVER_OBSERVATIONS", "0")
    if flag not in ("0", "1") or (flag == "1" and workers is None):
        raise ValueError("receiver observations require explicit dedicated workers")
    return flag == "1"
