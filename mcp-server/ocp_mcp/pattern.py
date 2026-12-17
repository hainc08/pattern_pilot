"""Pattern workflow: read a PDS file's pieces, and make a new PDS from it with
another size and an optional motif drawn on one piece.

Only official batch commands touch the PDS files (checked against the .sbc
schema by build_script). Piece data and the motif go through DXF-AAMA, an
open format: Optitex exports a piece, this module draws the motif into it as
internal lines, Optitex imports it back. The source file is never written:
every output gets a new name in <work_dir>/results.
"""
from __future__ import annotations

import datetime as _dt
import re
from dataclasses import dataclass, field
from pathlib import Path

from . import aama, motif
from .batch import BuiltScript, build_script
from .config import OptitexConfig
from .sbc import SchemaCatalog

PDS_EXTS = {".pds", ".dsn"}
# Export/import unit for the DXF round trip; motif sizes are given in cm.
DXF_UNIT = "CM"


class PatternError(ValueError):
    pass


def check_source(path: str) -> Path:
    p = Path(path)
    if not p.is_absolute():
        raise PatternError(f"give the full path of the PDS file, not {path!r}")
    if p.suffix.lower() not in PDS_EXTS:
        raise PatternError(f"{p.name} is not a PDS/DSN file")
    if not p.is_file():
        raise PatternError(f"file not found: {p}")
    return p


def results_dir(cfg: OptitexConfig) -> Path:
    return cfg.work_dir / "results"


def job_dir(cfg: OptitexConfig, stem: str) -> Path:
    stamp = _dt.datetime.now().strftime("%Y%m%d-%H%M%S")
    return cfg.work_dir / "jobs" / f"{stamp}-{_safe(stem)}"


def _safe(name: str) -> str:
    return re.sub(r"[^\w\-+]+", "_", name, flags=re.UNICODE).strip("_") or "pattern"


def unique_path(folder: Path, stem: str, ext: str) -> Path:
    candidate = folder / f"{_safe(stem)}{ext}"
    n = 2
    while candidate.exists():
        candidate = folder / f"{_safe(stem)}-{n}{ext}"
        n += 1
    return candidate


def read_info_script(catalog: SchemaCatalog, src: Path, dxf_out: Path) -> BuiltScript:
    return build_script(catalog, "PDS", [
        {"command": "@UNIT", "args": {"_": DXF_UNIT}},
        {"command": "@OPEN", "args": {"/FILE": str(src)}},
        {"command": "@EXPORT", "args": {"/FILE": str(dxf_out), "/FORMAT": "AAMA"}},
    ], append_exit=True)


@dataclass
class VariantRequest:
    source: Path
    scale_percent: float | None = None  # e.g. 5 = 5% bigger, -3 = 3% smaller
    size: str | None = None  # existing size name to make the base size
    motif_shape: str | None = None
    motif_piece: str | None = None
    motif_width_cm: float = 10.0
    motif_height_cm: float = 10.0
    motif_offset_x_cm: float = 0.0
    motif_offset_y_cm: float = 0.0
    output_name: str | None = None

    def validate(self) -> None:
        if self.scale_percent is not None and not -50 <= float(self.scale_percent) <= 100:
            raise PatternError("scale_percent must be between -50 and 100")
        if self.motif_shape and not self.motif_piece:
            raise PatternError("say which piece gets the motif (motif_piece), e.g. the back pocket")
        if self.motif_shape and self.motif_shape.lower() not in motif.SHAPES:
            raise PatternError(f"motif must be one of: {', '.join(motif.SHAPES)}")
        if not (self.scale_percent or self.size or self.motif_shape):
            raise PatternError("nothing to change: give scale_percent, size or a motif")

    @property
    def factor(self) -> float:
        return 1.0 + float(self.scale_percent or 0) / 100.0


@dataclass
class VariantPlan:
    request: VariantRequest
    job: Path
    output: Path
    source_dxf: Path
    motif_dxf: Path
    export_script: BuiltScript | None
    build: BuiltScript
    summary: list[str] = field(default_factory=list)
    steps: list[dict] = field(default_factory=list)  # the same plan as data, for the app to translate


def plan_variant(cfg: OptitexConfig, catalog: SchemaCatalog, req: VariantRequest) -> VariantPlan:
    req.validate()
    src = req.source
    job = job_dir(cfg, src.stem)
    stem = req.output_name or _default_name(req)
    output = unique_path(results_dir(cfg), Path(stem).stem, ".pds")
    if output.resolve() == src.resolve():
        raise PatternError("the new file must not replace the source file")
    source_dxf = job / "source-aama.dxf"
    piece_tag = _safe(req.motif_piece or "piece")
    motif_dxf = job / f"{piece_tag}-motif.dxf"

    export_script = None
    if req.motif_shape:
        steps = [{"command": "@UNIT", "args": {"_": DXF_UNIT}},
                 {"command": "@OPEN", "args": {"/FILE": str(src)}}]
        if req.size:
            steps.append({"command": "@SETBASESIZE", "args": {"/SIZE": req.size}})
        steps.append({"command": "@EXPORT", "args": {"/FILE": str(source_dxf), "/FORMAT": "AAMA"}})
        export_script = build_script(catalog, "PDS", steps, append_exit=True)

    steps = [{"command": "@OPEN", "args": {"/FILE": str(src)}}]
    if req.size:
        steps.append({"command": "@SETBASESIZE", "args": {"/SIZE": req.size}})
    if req.scale_percent:
        f = f"{req.factor:.4f}".rstrip("0").rstrip(".")
        steps.append({"command": "@TRANSFORM", "args": {"/XSCALE": f, "/YSCALE": f}})
    if req.motif_shape:
        steps.append({"command": "@DELETEPIECE", "args": {"/PIECE": req.motif_piece}})
        steps.append({"command": "@IMPORT", "args": {"/FILE": str(motif_dxf), "/FORMAT": "AAMA",
                                                      "/UNIT": DXF_UNIT, "/MERGE": True}})
    steps.append({"command": "@SAVE", "args": {"/FILE": str(output), "/FORMAT": "PDS"}})
    build = build_script(catalog, "PDS", steps, append_exit=True)

    summary = [f"open {src.name} (the file itself is not changed)"]
    if req.size:
        summary.append(f"switch to size {req.size}")
    if req.scale_percent:
        summary.append(f"scale every piece by {req.scale_percent:+g}%")
    if req.motif_shape:
        summary.append(f"draw a {req.motif_width_cm:g} x {req.motif_height_cm:g} cm {req.motif_shape} "
                       f"in the middle of piece '{req.motif_piece}'")
    summary.append(f"save as {output.name} in {output.parent}")
    plan_steps: list[dict] = [{"do": "open", "file": src.name}]
    if req.size:
        plan_steps.append({"do": "size", "size": req.size})
    if req.scale_percent:
        plan_steps.append({"do": "scale", "percent": float(req.scale_percent)})
    if req.motif_shape:
        plan_steps.append({"do": "motif", "shape": req.motif_shape.lower(), "piece": req.motif_piece,
                           "width_cm": req.motif_width_cm, "height_cm": req.motif_height_cm})
    plan_steps.append({"do": "save", "file": output.name, "folder": str(output.parent)})
    return VariantPlan(req, job, output, source_dxf, motif_dxf, export_script, build, summary, plan_steps)


def _default_name(req: VariantRequest) -> str:
    parts = [req.source.stem]
    if req.size:
        parts.append(f"size-{req.size}")
    if req.scale_percent:
        parts.append(f"{req.scale_percent:+g}pct")
    if req.motif_shape:
        parts.append(req.motif_shape)
    return "_".join(parts)


def add_motif(doc: aama.AamaDoc, piece_name: str, shape: str, width: float, height: float,
              offset: tuple[float, float] = (0.0, 0.0), scale: float = 1.0) -> dict:
    """Return the single-piece DXF text with the motif drawn as internal lines, plus a preview."""
    piece = doc.piece(piece_name)
    cm = aama.cm_per_unit(doc.units)  # sizes are given in cm; the file may be in mm or inches
    cx, cy = aama.center_of(piece)
    lines = motif.make(shape, width / cm, height / cm, (cx + offset[0] / cm, cy + offset[1] / cm))
    warnings = []
    outline = piece.boundary
    if scale != 1.0 and outline:
        outline = [(cx + (x - cx) * scale, cy + (y - cy) * scale) for x, y in outline]
    if not aama.fits_inside([p for line in lines for p in line], outline):
        warnings.append(f"the {shape} does not fit fully inside '{piece.name}'; it will cross the edge")
    extra = [e for line in lines for e in aama.polyline_entities(line)]
    text = aama.single_piece_dxf(doc, piece, extra=extra, scale=(scale, scale))
    preview = aama.svg_preview([outline] if outline else [], lines)
    size = piece.size()
    return {"dxf": text, "preview_svg": preview, "piece": piece.name, "warnings": warnings,
            "piece_size": [round(size[0] * scale * cm, 2), round(size[1] * scale * cm, 2)] if size else None}


def motif_preview(shape: str, width: float, height: float) -> str:
    lines = motif.make(shape, width, height)
    frame = aama.rect(0, 0, width * 1.6, height * 1.6)
    return aama.svg_preview([frame], lines)


# --- Phase 1: lengthen / widen ---------------------------------------------

# Which @TRANSFORM axis is the length of a piece. Pieces are normally drawn with the
# grain line vertical, so length = Y. Not yet checked on a real Optitex run: if a
# "lengthen" makes pieces wider, set this to "X".
LENGTH_AXIS = "Y"
PERCENT_RANGE = (-50.0, 100.0)
CM_RANGE = (-50.0, 50.0)


def _fmt_factor(f: float) -> str:
    return f"{f:.4f}".rstrip("0").rstrip(".")


@dataclass
class ResizeRequest:
    source: Path
    length_cm: float | None = None
    width_cm: float | None = None
    length_percent: float | None = None
    width_percent: float | None = None
    pieces: list[str] | None = None  # None = every piece
    output_name: str | None = None

    def validate(self) -> None:
        for axis, cm, pct in (("length", self.length_cm, self.length_percent),
                              ("width", self.width_cm, self.width_percent)):
            if cm is not None and pct is not None:
                raise PatternError(f"give the {axis} change in cm or in %, not both")
            if pct is not None and not PERCENT_RANGE[0] <= float(pct) <= PERCENT_RANGE[1]:
                raise PatternError(f"{axis}_percent must be between {PERCENT_RANGE[0]:g} and {PERCENT_RANGE[1]:g}")
            if cm is not None and not CM_RANGE[0] <= float(cm) <= CM_RANGE[1]:
                raise PatternError(f"{axis}_cm must be between {CM_RANGE[0]:g} and {CM_RANGE[1]:g}")
        if not any((self.length_cm, self.width_cm, self.length_percent, self.width_percent)):
            raise PatternError("nothing to change: give length_cm, width_cm, length_percent or width_percent")
        if self.pieces is not None and not [p for p in self.pieces if str(p).strip()]:
            raise PatternError("pieces is empty: leave it out to change every piece")

    @property
    def uses_cm(self) -> bool:
        return bool(self.length_cm or self.width_cm)

    def change(self, axis: str) -> tuple[str, float] | None:
        """('cm', 3.0) / ('percent', 5.0) / None for 'length' or 'width'."""
        cm = self.length_cm if axis == "length" else self.width_cm
        pct = self.length_percent if axis == "length" else self.width_percent
        if cm:
            return "cm", float(cm)
        if pct:
            return "percent", float(pct)
        return None


def _match_pieces(wanted: list[str], sizes: list[dict]) -> list[dict]:
    by_name = {str(s["name"]).strip().lower(): s for s in sizes}
    out = []
    for w in wanted:
        hit = by_name.get(str(w).strip().lower())
        if hit is None:
            names = ", ".join(str(s["name"]) for s in sizes)
            raise PatternError(f"no piece named {w!r}; pieces in this file: {names}")
        if hit not in out:
            out.append(hit)
    return out


def _axis_factor(change: tuple[str, float] | None, size: float | None, piece: str) -> tuple[float, float | None]:
    """Return (factor, new size) for one axis of one piece."""
    if change is None:
        return 1.0, size
    kind, value = change
    if kind == "percent":
        f = 1.0 + value / 100.0
        return f, (round(size * f, 2) if size is not None else None)
    if not size:
        raise PatternError(f"size of piece '{piece}' is unknown; call read_pattern_info again")
    new = size + value
    if new <= 0:
        raise PatternError(f"piece '{piece}' is only {size:g} cm; it cannot change by {value:g} cm")
    return new / size, round(new, 2)


def resize_factors(req: ResizeRequest, piece_sizes: list[dict] | None) -> list[dict]:
    """Scale factors per piece. piece=None means one command for every piece."""
    req.validate()
    if req.uses_cm and piece_sizes is None:
        raise PatternError("cm changes need the piece sizes: call read_pattern_info on this file first")
    length, width = req.change("length"), req.change("width")
    if req.pieces is None and not req.uses_cm:
        fl = 1.0 + (length[1] / 100.0 if length else 0.0)
        fw = 1.0 + (width[1] / 100.0 if width else 0.0)
        fx, fy = (fw, fl) if LENGTH_AXIS == "Y" else (fl, fw)
        return [{"piece": None, "fx": fx, "fy": fy, "before": None, "after": None}]
    if piece_sizes is None:
        raise PatternError("naming pieces needs the piece list: call read_pattern_info on this file first")
    targets = _match_pieces(req.pieces, piece_sizes) if req.pieces is not None else list(piece_sizes)
    out = []
    for s in targets:
        name = str(s["name"])
        w, h = s.get("width"), s.get("height")
        len_size, wid_size = (h, w) if LENGTH_AXIS == "Y" else (w, h)
        fl, new_len = _axis_factor(length, len_size, name)
        fw, new_wid = _axis_factor(width, wid_size, name)
        if LENGTH_AXIS == "Y":
            fx, fy, after = fw, fl, [new_wid, new_len]
        else:
            fx, fy, after = fl, fw, [new_len, new_wid]
        before = [w, h] if w is not None and h is not None else None
        out.append({"piece": name, "fx": fx, "fy": fy, "before": before,
                    "after": after if None not in after else None})
    return out


@dataclass
class ResizePlan:
    request: ResizeRequest
    job: Path
    output: Path
    factors: list[dict]
    build: BuiltScript
    summary: list[str] = field(default_factory=list)
    steps: list[dict] = field(default_factory=list)


def _resize_name(req: ResizeRequest) -> str:
    parts = [req.source.stem]
    for label, axis in (("dai", "length"), ("rong", "width")):
        ch = req.change(axis)
        if ch:
            parts.append(f"{label}{ch[1]:+g}{'cm' if ch[0] == 'cm' else 'pct'}")
    return "_".join(parts)


def _change_text(axis: str, change: tuple[str, float]) -> str:
    kind, value = change
    verb = ("lengthen" if value > 0 else "shorten") if axis == "length" else ("widen" if value > 0 else "narrow")
    return f"{verb} by {abs(value):g}{' cm' if kind == 'cm' else '%'}"


def plan_resize(cfg: OptitexConfig, catalog: SchemaCatalog, req: ResizeRequest,
                piece_sizes: list[dict] | None) -> ResizePlan:
    factors = resize_factors(req, piece_sizes)
    src = req.source
    stem = req.output_name or _resize_name(req)
    output = unique_path(results_dir(cfg), Path(stem).stem, ".pds")
    if output.resolve() == src.resolve():
        raise PatternError("the new file must not replace the source file")

    steps = [{"command": "@OPEN", "args": {"/FILE": str(src)}}]
    for f in factors:
        args: dict = {}
        if f["piece"] is not None:
            args["/NAME"] = f["piece"]
        args["/XSCALE"] = _fmt_factor(f["fx"])
        args["/YSCALE"] = _fmt_factor(f["fy"])
        steps.append({"command": "@TRANSFORM", "args": args})
    steps.append({"command": "@SAVE", "args": {"/FILE": str(output), "/FORMAT": "PDS"}})
    build = build_script(catalog, "PDS", steps, append_exit=True)

    changes = [(a, req.change(a)) for a in ("length", "width") if req.change(a)]
    what = " and ".join(_change_text(a, c) for a, c in changes)
    summary = [f"open {src.name} (the file itself is not changed)"]
    if factors[0]["piece"] is None:
        summary.append(f"every piece: {what}")
    else:
        for f in factors:
            line = f"piece '{f['piece']}': {what}"
            if f["before"] and f["after"]:
                line += f" ({f['before'][0]:g} x {f['before'][1]:g} -> {f['after'][0]:g} x {f['after'][1]:g} cm)"
            summary.append(line)
    summary.append(f"save as {output.name} in {output.parent}")

    plan_steps: list[dict] = [{"do": "open", "file": src.name}]
    for f in factors:
        st: dict = {"do": "resize", "piece": f["piece"]}
        for axis, ch in changes:
            st[f"{axis}_{'delta_cm' if ch[0] == 'cm' else 'percent'}"] = ch[1]
        if f["before"] is not None:
            st["before"] = f["before"]
        if f["after"] is not None:
            st["after"] = f["after"]
        plan_steps.append(st)
    plan_steps.append({"do": "save", "file": output.name, "folder": str(output.parent)})
    return ResizePlan(req, job_dir(cfg, src.stem), output, factors, build, summary, plan_steps)


def verify_resize(expected: list[dict], new_doc: aama.AamaDoc, tolerance_cm: float = 0.1) -> dict:
    """Measure the new file's pieces against the sizes the plan expected.

    ok is True when every expected piece is within tolerance, False when any is off
    or missing, None when there was nothing to compare against (sizes unknown).
    """
    actual = {p["name"].strip().lower(): p for p in aama.summarize(new_doc)["pieces"]}
    rows = []
    ok: bool | None = True
    known = [e for e in expected if e.get("piece") is not None and e.get("after")]
    if not known:
        for p in actual.values():
            rows.append({"piece": p["name"], "expected": None, "actual": [p["width"], p["height"]], "diff_cm": None})
        return {"ok": None, "tolerance_cm": tolerance_cm, "pieces": rows}
    for e in known:
        p = actual.get(str(e["piece"]).strip().lower())
        exp = [round(float(v), 2) for v in e["after"]]
        if p is None or p["width"] is None:
            rows.append({"piece": e["piece"], "expected": exp, "actual": None, "diff_cm": None})
            ok = False
            continue
        act = [p["width"], p["height"]]
        diff = [round(act[0] - exp[0], 2), round(act[1] - exp[1], 2)]
        if max(abs(diff[0]), abs(diff[1])) > tolerance_cm:
            ok = False
        rows.append({"piece": e["piece"], "expected": exp, "actual": act, "diff_cm": diff})
    return {"ok": ok, "tolerance_cm": tolerance_cm, "pieces": rows}
