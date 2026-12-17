"""Read and edit DXF-AAMA pattern files (the open apparel-pattern DXF format).

Optitex exports a PDS file to AAMA with `@EXPORT /FORMAT=AAMA` and imports one
with `@IMPORT /FORMAT=AAMA`. This module only works on those plain-text DXF
files; it never reads or writes Optitex's own PDS format.

AAMA layout used here (DXF R12): every pattern piece is one BLOCK whose
entities carry AAMA layer numbers: "1" = piece boundary, "8" = internal
lines, "7" = grain line, TEXT "Piece Name: <name>" names the piece. The
ENTITIES section INSERTs each block.
"""
from __future__ import annotations

import re
from dataclasses import dataclass, field
from pathlib import Path

Pair = tuple[int, str]
Point = tuple[float, float]

BOUNDARY_LAYER = "1"
INTERNAL_LAYER = "8"
_PIECE_NAME = re.compile(r"^\s*piece\s*name\s*:\s*(.+?)\s*$", re.I)
_UNITS = re.compile(r"^\s*units\s*:\s*(\w+)", re.I)


class AamaError(ValueError):
    pass


def read_pairs(text: str) -> list[Pair]:
    lines = text.splitlines()
    if len(lines) % 2:
        lines = lines[:-1] if not lines[-1].strip() else lines
    if len(lines) % 2:
        raise AamaError("not a DXF file: odd number of lines")
    pairs: list[Pair] = []
    for i in range(0, len(lines), 2):
        try:
            code = int(lines[i].strip())
        except ValueError as exc:
            raise AamaError(f"not a DXF file: bad group code on line {i + 1}") from exc
        pairs.append((code, lines[i + 1].strip()))
    return pairs


def write_pairs(pairs: list[Pair]) -> str:
    return "".join(f"{code:>3}\r\n{value}\r\n" for code, value in pairs)


def _entities(pairs: list[Pair]) -> list[list[Pair]]:
    """Split a run of pairs into entities, each starting at a (0, TYPE) pair."""
    out: list[list[Pair]] = []
    for pair in pairs:
        if pair[0] == 0:
            out.append([pair])
        elif out:
            out[-1].append(pair)
    return out


def _value(entity: list[Pair], code: int, default: str = "") -> str:
    for c, v in entity:
        if c == code:
            return v
    return default


@dataclass
class Piece:
    block_name: str
    name: str
    entities: list[list[Pair]]  # entities between BLOCK header and ENDBLK
    header: list[Pair]  # the BLOCK entity itself
    boundary: list[Point] = field(default_factory=list)

    @property
    def bbox(self) -> tuple[float, float, float, float] | None:
        pts = self.boundary or [p for g in _group_polylines(self.entities) for p in group_points(g)]
        if not pts:
            return None
        xs, ys = [p[0] for p in pts], [p[1] for p in pts]
        return min(xs), min(ys), max(xs), max(ys)

    def size(self) -> tuple[float, float] | None:
        b = self.bbox
        return (b[2] - b[0], b[3] - b[1]) if b else None


@dataclass
class AamaDoc:
    pairs: list[Pair]
    pieces: list[Piece]
    units: str | None
    blocks_span: tuple[int, int]  # pair index of first block content .. ENDSEC of BLOCKS

    def piece(self, name: str) -> Piece:
        want = name.strip().lower()
        for p in self.pieces:
            if p.name.lower() == want or p.block_name.lower() == want:
                return p
        matches = [p for p in self.pieces if want in p.name.lower()]
        if len(matches) == 1:
            return matches[0]
        names = ", ".join(p.name for p in self.pieces)
        if not matches:
            raise AamaError(f"no piece named {name!r}; pieces: {names}")
        raise AamaError(f"{name!r} matches several pieces: {', '.join(p.name for p in matches)}")


def _points(entity: list[Pair]) -> list[Point]:
    pts: list[Point] = []
    x: float | None = None
    for code, value in entity:
        if code == 10:
            x = float(value)
        elif code == 20 and x is not None:
            pts.append((x, float(value)))
            x = None
    return pts


def group_points(group: list[list[Pair]]) -> list[Point]:
    """Points of one drawn item. A POLYLINE header carries a dummy 0,0 point: only VERTEXes count."""
    if group[0][0][1] == "POLYLINE":
        return [p for e in group[1:] if e[0][1] == "VERTEX" for p in _points(e)]
    return _points(group[0])


def _group_polylines(ents: list[list[Pair]]) -> list[list[list[Pair]]]:
    """Group POLYLINE + VERTEX... + SEQEND into one item; other entities stay single."""
    out: list[list[list[Pair]]] = []
    i = 0
    while i < len(ents):
        kind = ents[i][0][1]
        if kind == "POLYLINE":
            group = [ents[i]]
            i += 1
            while i < len(ents) and ents[i][0][1] in ("VERTEX", "SEQEND"):
                group.append(ents[i])
                i += 1
                if group[-1][0][1] == "SEQEND":
                    break
            out.append(group)
        else:
            out.append([ents[i]])
            i += 1
    return out


def parse(text: str) -> AamaDoc:
    pairs = read_pairs(text)
    start = end = None
    for i in range(len(pairs) - 1):
        if pairs[i] == (0, "SECTION") and pairs[i + 1] == (2, "BLOCKS"):
            start = i + 2
        elif start is not None and end is None and i >= start and pairs[i] == (0, "ENDSEC"):
            end = i
    if start is None or end is None:
        raise AamaError("no BLOCKS section: this is not a DXF-AAMA pattern file")
    units = None
    for code, value in pairs:
        if code == 1 and (m := _UNITS.match(value)):
            units = m.group(1).upper()
            break
    pieces: list[Piece] = []
    ents = _entities(pairs[start:end])
    i = 0
    while i < len(ents):
        if ents[i][0][1] != "BLOCK":
            i += 1
            continue
        header = ents[i]
        body: list[list[Pair]] = []
        i += 1
        while i < len(ents) and ents[i][0][1] != "ENDBLK":
            body.append(ents[i])
            i += 1
        i += 1  # ENDBLK
        block_name = _value(header, 2)
        name = block_name
        for e in body:
            if e[0][1] == "TEXT" and (m := _PIECE_NAME.match(_value(e, 1))):
                name = m.group(1)
                break
        piece = Piece(block_name=block_name, name=name, entities=body, header=header)
        for group in _group_polylines(body):
            first = group[0]
            if _value(first, 8) == BOUNDARY_LAYER and first[0][1] in ("POLYLINE", "LWPOLYLINE"):
                pts = group_points(group)
                if len(pts) > len(piece.boundary):
                    piece.boundary = pts
        if block_name.startswith("*"):  # anonymous / model-space blocks are not pieces
            continue
        pieces.append(piece)
    return AamaDoc(pairs=pairs, pieces=pieces, units=units, blocks_span=(start, end))


def load(path: str | Path) -> AamaDoc:
    raw = Path(path).read_bytes()
    for enc in ("utf-8", "mbcs", "latin-1"):
        try:
            return parse(raw.decode(enc))
        except (UnicodeDecodeError, LookupError):
            continue
    raise AamaError("cannot decode the DXF file")


def _perimeter(poly: list[Point]) -> float:
    n = len(poly)
    return sum(((poly[i][0] - poly[(i + 1) % n][0]) ** 2 + (poly[i][1] - poly[(i + 1) % n][1]) ** 2) ** 0.5
               for i in range(n)) if n > 1 else 0.0


def _area(poly: list[Point]) -> float:
    n = len(poly)
    return abs(sum(poly[i][0] * poly[(i + 1) % n][1] - poly[(i + 1) % n][0] * poly[i][1] for i in range(n))) / 2


def cm_per_unit(units: str | None) -> float:
    """Centimetres in one drawing unit. AAMA/ASTM 'Units: METRIC' files are in millimetres
    (checked on a real Optitex 25 AAMA export: a 97.5 cm front leg is drawn 975 long);
    'ENGLISH' files are in inches. Unknown units are taken as cm."""
    u = (units or "").upper()
    if u == "METRIC":
        return 0.1
    if u == "ENGLISH":
        return 2.54
    return 1.0


def piece_info(p: Piece, cm: float = 1.0) -> dict:
    """Piece facts in centimetres; cm = cm_per_unit(doc.units)."""
    size = p.size()
    if size:
        size = (size[0] * cm, size[1] * cm)
    layers: dict[str, int] = {}
    for g in _group_polylines(p.entities):
        layer = _value(g[0], 8)
        if g[0][0][1] in ("POLYLINE", "LWPOLYLINE", "LINE") and layer != BOUNDARY_LAYER:
            layers[layer] = layers.get(layer, 0) + 1
    return {
        "name": p.name,
        "width": round(size[0], 2) if size else None,
        "height": round(size[1], 2) if size else None,
        "perimeter": round(_perimeter(p.boundary) * cm, 2),
        "area": round(_area(p.boundary) * cm * cm, 2),
        "internal_lines": layers.get(INTERNAL_LAYER, 0),
        "has_grain_line": layers.get("7", 0) > 0,
    }


def summarize(doc: AamaDoc) -> dict:
    cm = cm_per_unit(doc.units)
    pieces = [piece_info(p, cm) for p in doc.pieces]
    return {"units": doc.units, "size_unit": "cm", "piece_count": len(pieces), "pieces": pieces}


def compare(a: AamaDoc, b: AamaDoc, tolerance: float = 0.1) -> dict:
    """Piece-by-piece differences from pattern a (the base) to pattern b (the new style)."""
    ia = {p["name"].strip().lower(): p for p in summarize(a)["pieces"]}
    ib = {p["name"].strip().lower(): p for p in summarize(b)["pieces"]}
    rows = []
    for key in list(ia) + [k for k in ib if k not in ia]:
        pa, pb = ia.get(key), ib.get(key)
        if pa and not pb:
            rows.append({"piece": pa["name"], "status": "removed", "base": pa})
            continue
        if pb and not pa:
            rows.append({"piece": pb["name"], "status": "added", "new": pb})
            continue
        delta = {k: round(pb[k] - pa[k], 2) for k in ("width", "height", "perimeter", "area")
                 if pa[k] is not None and pb[k] is not None}
        changed = any(abs(v) > tolerance for k, v in delta.items() if k != "area") or \
            pa["internal_lines"] != pb["internal_lines"]
        rows.append({"piece": pa["name"], "status": "changed" if changed else "same", "base": pa, "new": pb,
                     "delta": delta, "internal_lines_delta": pb["internal_lines"] - pa["internal_lines"]})
    counts = {s: sum(r["status"] == s for r in rows) for s in ("same", "changed", "added", "removed")}
    return {"units": b.units or a.units, "counts": counts, "pieces": rows}


# ------------------------------------------------------------------ editing

def polyline_entities(points: list[Point], layer: str = INTERNAL_LAYER, closed: bool = True) -> list[list[Pair]]:
    ents: list[list[Pair]] = [[(0, "POLYLINE"), (8, layer), (66, "1"), (10, "0.0"), (20, "0.0"), (30, "0.0"),
                               (70, "1" if closed else "0")]]
    for x, y in points:
        ents.append([(0, "VERTEX"), (8, layer), (10, f"{x:.4f}"), (20, f"{y:.4f}"), (30, "0.0")])
    ents.append([(0, "SEQEND"), (8, layer)])
    return ents


def scaled_entities(entities: list[list[Pair]], fx: float, fy: float, origin: Point) -> list[list[Pair]]:
    """Scale every x/y coordinate (codes 10-18 / 20-28) of the entities about origin."""
    ox, oy = origin
    out: list[list[Pair]] = []
    for e in entities:
        new: list[Pair] = []
        for code, value in e:
            if 10 <= code <= 18:
                new.append((code, f"{ox + (float(value) - ox) * fx:.4f}"))
            elif 20 <= code <= 28:
                new.append((code, f"{oy + (float(value) - oy) * fy:.4f}"))
            else:
                new.append((code, value))
        out.append(new)
    return out


def single_piece_dxf(doc: AamaDoc, piece: Piece, extra: list[list[Pair]] | None = None,
                     scale: tuple[float, float] = (1.0, 1.0)) -> str:
    """A new DXF holding only this piece (optionally scaled, with extra entities), keeping the original
    header sections so units and AAMA notes carry over."""
    start, end = doc.blocks_span
    origin = (0.0, 0.0)
    body = piece.entities
    if scale != (1.0, 1.0):
        b = piece.bbox
        origin = ((b[0] + b[2]) / 2, (b[1] + b[3]) / 2) if b else origin
        body = scaled_entities(body, scale[0], scale[1], origin)
    block: list[Pair] = [p for e in [piece.header, *body, *(extra or [])] for p in e]
    block += [(0, "ENDBLK"), (8, "0")]
    insert = [(0, "INSERT"), (8, "0"), (2, piece.block_name), (10, "0.0"), (20, "0.0"), (30, "0.0")]
    head = doc.pairs[:start]
    # Keep everything before BLOCKS (HEADER, TABLES), then our one block and one INSERT.
    pairs = head + block + [(0, "ENDSEC"), (0, "SECTION"), (2, "ENTITIES")] + insert + [
        (0, "ENDSEC"), (0, "EOF")]
    return write_pairs(pairs)


def center_of(piece: Piece) -> Point:
    b = piece.bbox
    if not b:
        raise AamaError(f"piece {piece.name!r} has no geometry")
    return (b[0] + b[2]) / 2, (b[1] + b[3]) / 2


def point_in_polygon(pt: Point, poly: list[Point]) -> bool:
    x, y = pt
    inside = False
    n = len(poly)
    for i in range(n):
        x1, y1 = poly[i]
        x2, y2 = poly[(i + 1) % n]
        if (y1 > y) != (y2 > y):
            xin = x1 + (y - y1) * (x2 - x1) / ((y2 - y1) or 1e-12)
            if x < xin:
                inside = not inside
    return inside


def fits_inside(points: list[Point], boundary: list[Point]) -> bool:
    if len(boundary) < 3:
        return True
    return all(point_in_polygon(p, boundary) for p in points)


def svg_preview(outlines: list[list[Point]], internals: list[list[Point]], size_px: int = 360) -> str:
    pts = [p for line in outlines + internals for p in line]
    if not pts:
        return ""
    minx, miny = min(p[0] for p in pts), min(p[1] for p in pts)
    maxx, maxy = max(p[0] for p in pts), max(p[1] for p in pts)
    w, h = max(maxx - minx, 1e-6), max(maxy - miny, 1e-6)
    pad = 0.05 * max(w, h)

    def path(line: list[Point]) -> str:
        # SVG y grows downwards: flip so the pattern reads as in CAD.
        return "M" + " L".join(f"{x - minx + pad:.2f},{maxy - y + pad:.2f}" for x, y in line) + " Z"

    vb = f"0 0 {w + 2 * pad:.2f} {h + 2 * pad:.2f}"
    stroke = max(w, h) / 250
    out = [f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="{vb}" width="{size_px}" height="{size_px}">',
           '<rect width="100%" height="100%" fill="#ffffff"/>']
    out += [f'<path d="{path(line)}" fill="#eef2f8" stroke="#1f2a44" stroke-width="{stroke * 1.6:.3f}"/>'
            for line in outlines]
    out += [f'<path d="{path(line)}" fill="none" stroke="#c0392b" stroke-width="{stroke:.3f}"/>'
            for line in internals]
    out.append("</svg>")
    return "".join(out)


def rect(cx: float, cy: float, w: float, h: float) -> list[Point]:
    return [(cx - w / 2, cy - h / 2), (cx + w / 2, cy - h / 2), (cx + w / 2, cy + h / 2), (cx - w / 2, cy + h / 2)]

