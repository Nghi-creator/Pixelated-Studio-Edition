"""Separate unchanged-cadence stage-observer contrast; no live authority."""
import re

METHOD="n11-stage-observer-contrast-1.0.0"
MODE="engineering-game-unchanged-cost-v2"


def contrast_arm(environment, mode):
    arm=environment.get("N11_STAGE_OBSERVER_CONTRAST")
    if arm is None:
        return None
    revision=environment.get("N11_CADENCE_PRODUCER_REVISION")
    if (arm not in ("off","on") or mode!=MODE or environment.get("N11_CADENCE_COMPATIBILITY") is not None
        or type(revision) is not str or re.fullmatch(r"[a-f0-9]{40}",revision) is None):
        raise ValueError("exclusive unchanged stage-observer contrast required")
    return arm
