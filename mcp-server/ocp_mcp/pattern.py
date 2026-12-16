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
        {"command": "@OPEN", "args": {"/FILE": str(src)}},
        {"command": "@EXPORT", "args": {"/FILE": str(dxf_out), "/EXPORT": "AAMA", "/UNIT": DXF_UNIT}},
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
        steps = [{"command": "@OPEN", "args": {"/FILE": str(src)}}]
        if req.size:
            steps.append({"command": "@SETBASESIZE", "args": {"/SIZE": req.size}})
        steps.append({"command": "@EXPORT", "args": {"/FILE": str(source_dxf), "/EXPORT": "AAMA", "/UNIT": DXF_UNIT}})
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
    cx, cy = aama.center_of(piece)
    lines = motif.make(shape, width, height, (cx + offset[0], cy + offset[1]))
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
            "piece_size": [round(size[0] * scale, 2), round(size[1] * scale, 2)] if size else None}


def motif_preview(shape: str, width: float, height: float) -> str:
    lines = motif.make(shape, width, height)
    frame = aama.rect(0, 0, width * 1.6, height * 1.6)
    return aama.svg_preview([frame], lines)
