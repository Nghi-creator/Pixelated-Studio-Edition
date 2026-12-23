"""Exact negotiated capture caps validation shared by contained worker regressions."""

from contextlib import nullcontext


def exact_fps(caps, dimensions=(640, 360)):
    if caps is None or caps.get_size() != 1:
        raise ValueError("caps unavailable")
    structure = caps.get_structure(0)
    with (
        structure
        if hasattr(structure, "__enter__")
        else nullcontext(structure) as fields
    ):
        ok, numerator, denominator = fields.get_fraction("framerate")
        if (
            not ok
            or denominator != 1
            or numerator not in (24, 30)
            or fields.get_value("width") != dimensions[0]
            or fields.get_value("height") != dimensions[1]
        ):
            raise ValueError("unexpected caps")
        return numerator
