#!/usr/bin/env python3
"""Audit booklet-reader crop geometry; synthetic tests only, no reader/model dependencies."""
from __future__ import annotations

from dataclasses import dataclass
import math
from typing import Any

EDGE_TOLERANCE = 0.02
Box = tuple[float, float, float, float]


@dataclass(frozen=True)
class BoxCheck:
    state: str
    reason: str | None = None
    box: Box | None = None


def _finite_number(value: Any) -> bool:
    # JS Number.isFinite does not coerce strings, booleans or null.
    if type(value) not in (int, float):
        return False
    try:
        return math.isfinite(value)
    except OverflowError:
        return False


def check_crop(crop: Any) -> BoxCheck:
    """Mirror the lens adapter's none case, then geometry.ts checkNormalizedBox in order."""
    if crop is None:
        return BoxCheck("none")
    values = tuple(crop.get(key) for key in "xywh") if isinstance(crop, dict) else ()
    if len(values) == 4 and all(type(v) in (int, float) and v == 0 for v in values):
        return BoxCheck("none")
    if len(values) != 4 or not all(_finite_number(v) for v in values):
        return BoxCheck("invalid", "not_finite")
    x, y, width, height = map(float, values)
    if not (width > 0) or not (height > 0):
        return BoxCheck("invalid", "not_positive")
    if (x < -EDGE_TOLERANCE or y < -EDGE_TOLERANCE
            or x + width > 1 + EDGE_TOLERANCE or y + height > 1 + EDGE_TOLERANCE):
        return BoxCheck("invalid", "out_of_bounds")
    if x >= 0 and y >= 0 and x + width <= 1 and y + height <= 1:
        return BoxCheck("usable", box=(x, y, width, height))

    def clamp_axis(start: float, size: float) -> tuple[float, float] | None:
        if start < 0:
            size += start
            start = 0.0
        if start + size > 1:
            size = 1 - start
        return (start, size) if size > 0 else None

    cx, cy = clamp_axis(x, width), clamp_axis(y, height)
    if cx is None or cy is None:
        return BoxCheck("invalid", "out_of_bounds")
    return BoxCheck("usable", box=(cx[0], cy[0], cx[1], cy[1]))


def intersection_over_union(a: Box, b: Box) -> float:
    """IoU of two checked/clamped boxes; touching edges have no intersection."""
    x, y, w, h = a
    bx, by, bw, bh = b
    iw = max(0.0, min(x + w, bx + bw) - max(x, bx))
    ih = max(0.0, min(y + h, by + bh) - max(y, by))
    intersection = iw * ih
    union = w * h + bw * bh - intersection
    return min(1.0, max(0.0, intersection / union)) if union > 0 else 0.0


def overlapping_boxes(boxes: list[Box]) -> int:
    """Count boxes with at least one IoU > 0.5 neighbour, once each, within one response."""
    overlapping = set()
    for i, box in enumerate(boxes):
        for j in range(i + 1, len(boxes)):
            if intersection_over_union(box, boxes[j]) > 0.5:
                overlapping.update((i, j))
    return len(overlapping)
