"""Decorative motifs drawn as closed outlines (lists of points), centred on (0, 0).

Each motif is scaled to fit exactly inside width x height (same units as the
pattern). Outlines become AAMA internal lines on a pattern piece.
"""
from __future__ import annotations

import math

Point = tuple[float, float]

SHAPES = ("flower", "star", "heart", "circle")


def _fit(lines: list[list[Point]], width: float, height: float) -> list[list[Point]]:
    pts = [p for line in lines for p in line]
    minx, maxx = min(p[0] for p in pts), max(p[0] for p in pts)
    miny, maxy = min(p[1] for p in pts), max(p[1] for p in pts)
    sx = width / ((maxx - minx) or 1)
    sy = height / ((maxy - miny) or 1)
    cx, cy = (minx + maxx) / 2, (miny + maxy) / 2
    return [[((x - cx) * sx, (y - cy) * sy) for x, y in line] for line in lines]


def _circle(r: float, n: int = 48, cx: float = 0.0, cy: float = 0.0) -> list[Point]:
    return [(cx + r * math.cos(2 * math.pi * i / n), cy + r * math.sin(2 * math.pi * i / n)) for i in range(n)]


def flower(petals: int = 5, samples: int = 360) -> list[list[Point]]:
    """Outline of a flower (rounded petals) plus its centre circle."""
    outline = []
    for i in range(samples):
        t = 2 * math.pi * i / samples
        # Rounded petals: radius swings between 0.45 and 1.0.
        r = 0.45 + 0.55 * abs(math.cos(petals * t / 2)) ** 0.8
        outline.append((r * math.cos(t + math.pi / 2), r * math.sin(t + math.pi / 2)))
    return [outline, _circle(0.22)]


def star(points: int = 5) -> list[list[Point]]:
    pts = []
    for i in range(points * 2):
        r = 1.0 if i % 2 == 0 else 0.45
        t = math.pi / 2 + math.pi * i / points
        pts.append((r * math.cos(t), r * math.sin(t)))
    return [pts]


def heart(samples: int = 200) -> list[list[Point]]:
    pts = []
    for i in range(samples):
        t = 2 * math.pi * i / samples
        pts.append((16 * math.sin(t) ** 3, 13 * math.cos(t) - 5 * math.cos(2 * t) - 2 * math.cos(3 * t) - math.cos(4 * t)))
    return [pts]


def make(shape: str, width: float, height: float, center: Point = (0.0, 0.0)) -> list[list[Point]]:
    shape = (shape or "flower").strip().lower()
    if width <= 0 or height <= 0:
        raise ValueError("motif width and height must be greater than 0")
    builders = {"flower": flower, "star": star, "heart": heart, "circle": lambda: [_circle(1.0, 72)]}
    if shape not in builders:
        raise ValueError(f"unknown motif {shape!r}; choose one of: {', '.join(SHAPES)}")
    lines = _fit(builders[shape](), width, height)
    cx, cy = center
    return [[(x + cx, y + cy) for x, y in line] for line in lines]
