"""MCP server (stdio) exposing Optitex 25 to an AI assistant.

Engines:
1. Batch engine (primary): schema-validated .btf scripts run by Optitex's
   own executables (dry run by default).
2. Live UI engine (secondary): pywinauto on open PDS / Marker windows; any
   input needs confirm=True.
"""
from __future__ import annotations

import logging
from pathlib import Path
from typing import Any

from mcp.server.mcpserver import MCPServer
from mcp.types import ToolAnnotations

from . import __version__, aama, live, pattern
from .batch import BuiltScript, build_script
from .config import APP_EXECUTABLES, CONVERTER_EXECUTABLES, load_config
from .runner import run_script
from .sbc import SchemaCatalog, canonical_app

log = logging.getLogger("ocp_mcp")

CONFIG = load_config()
CATALOG = SchemaCatalog(CONFIG.pds_sbc, CONFIG.marker_sbc)
_SCRIPTS: dict[str, BuiltScript] = {}
# Piece sizes (cm) from the last read_pattern_info / resize_pattern run of each file,
# so cm-based resizes can compute per-piece factors without guessing.
_PIECE_SIZES: dict[str, list[dict]] = {}
_MAX_SCRIPTS = 200

READ_ONLY = ToolAnnotations(readOnlyHint=True, destructiveHint=False, openWorldHint=False)
MUTATING = ToolAnnotations(readOnlyHint=False, destructiveHint=True, openWorldHint=False)

mcp = MCPServer(
    name="optitex-mcp",
    version=__version__,
    instructions=(
        "Tools for Optitex 25 (PDS pattern design and Marker). Always search the "
        "official command schema before building a batch script, never invent "
        "commands or arguments. run_optitex_batch is a dry run unless dry_run=false; "
        "live UI actions need confirm=true. The user must approve both in the app. "
        "For a PDS file the user drops in: read_pattern_info lists its pieces and sizes; "
        "make_pattern_variant saves a new PDS with another size and/or a motif drawn on a piece. "
        "resize_pattern saves a new PDS made longer/shorter or wider/narrower (cm or %), "
        "then measures the new file. "
        "All are dry runs unless dry_run=false, and never overwrite the source file."
    ),
)


def _err(exc: Exception) -> dict:
    return {"ok": False, "error": str(exc)}


def _size_key(file: str | Path) -> str:
    return str(Path(file).resolve()).lower()


def _remember(built: BuiltScript) -> None:
    if built.valid:
        if len(_SCRIPTS) >= _MAX_SCRIPTS:
            _SCRIPTS.pop(next(iter(_SCRIPTS)))
        _SCRIPTS[built.script_id] = built


@mcp.tool(annotations=READ_ONLY)
def check_optitex_environment() -> dict:
    """Check the Optitex 25 install: executables, the PDS/Marker command schemas (.sbc) and open PDS/Marker windows."""
    binaries = {
        name: (CONFIG.app_dir / name).is_file() for name in APP_EXECUTABLES
    }
    converters = {name: (CONFIG.converters_dir / name).is_file() for name in CONVERTER_EXECUTABLES}
    schemas = CATALOG.status()
    try:
        processes = live.optitex_processes()
        windows = live.list_windows()
        live_error = None
    except Exception as exc:  # noqa: BLE001 - report, never crash the health check
        processes, windows, live_error = [], [], str(exc)
    runner_exe = CONFIG.shell_exe if CONFIG.runner == "shell" else None
    ready = all(binaries[n] for n in ("PDS.exe", "Mark.exe")) and all(s["loaded"] for s in schemas.values())
    return {
        "ok": True,
        "ready": ready,
        "optitex_version": "25",
        "config": CONFIG.to_dict(),
        "binaries": binaries,
        "converters": converters,
        "schemas": schemas,
        "batch_runner": {
            "mode": CONFIG.runner,
            "executable": str(runner_exe) if runner_exe else "PDS.exe / Mark.exe with /s",
        },
        "processes": processes,
        "windows": windows,
        "live_error": live_error,
    }


@mcp.tool(annotations=READ_ONLY)
def search_optitex_commands(query: str, app: str | None = None, limit: int = 20) -> dict:
    """Search the official Optitex batch commands by name, label, tooltip or argument.

    app: 'PDS' or 'Marker' (both when omitted). Returns command ids to pass to get_command_schema.
    """
    try:
        results = CATALOG.search(query, app=app, limit=max(1, min(int(limit), 200)))
    except ValueError as exc:
        return _err(exc)
    return {"ok": True, "query": query, "app": app, "count": len(results), "results": results}


@mcp.tool(annotations=READ_ONLY)
def get_command_schema(command: str, app: str) -> dict:
    """Return the exact syntax of one command: every argument with its type, allowed values, limits and file types.

    command: '@OPEN', or a variant id such as '@CHANGESEAM#2'. app: 'PDS' or 'Marker'.
    """
    try:
        schema = CATALOG.get(canonical_app(app))
    except ValueError as exc:
        return _err(exc)
    if schema is None:
        return _err(RuntimeError(CATALOG.error(app) or f"{app} schema not loaded"))
    matches = schema.find(command)
    if not matches:
        return {"ok": False, "error": f"{command!r} is not a {schema.app} command",
                "suggestions": CATALOG.search(command, app=schema.app, limit=5)}
    return {"ok": True, "app": schema.app, "variants": [m.to_dict() for m in matches]}


@mcp.tool(annotations=READ_ONLY)
def build_batch_script(app: str, steps: list[dict[str, Any]], append_exit: bool = False) -> dict:
    """Build a batch script from steps and validate it against the .sbc schema. Nothing is run.

    steps: [{"command": "@OPEN", "args": {"/FILE": "C:\\\\work\\\\shirt.pds"}, "variant": optional id}].
    Positional arguments (e.g. @UNIT) use the key "_". Returns script_id when valid.
    """
    built = build_script(CATALOG, app, steps, append_exit=append_exit)
    _remember(built)
    return {"ok": built.valid, **built.to_dict()}


@mcp.tool(annotations=MUTATING)
def run_optitex_batch(
    script_id: str | None = None,
    app: str | None = None,
    steps: list[dict[str, Any]] | None = None,
    dry_run: bool = True,
    timeout_s: float | None = None,
    append_exit: bool = False,
) -> dict:
    """Run a validated batch script with Optitex. dry_run=true (default) only shows the script and command line.

    Give script_id from build_batch_script, or app + steps. A real run (dry_run=false)
    changes Optitex files and must be approved by the user first.
    """
    if script_id:
        built = _SCRIPTS.get(script_id)
        if built is None:
            return _err(KeyError(f"unknown script_id {script_id!r}; build the script again"))
    elif app and steps:
        built = build_script(CATALOG, app, steps, append_exit=append_exit)
        _remember(built)
    else:
        return _err(ValueError("give script_id, or app and steps"))
    if timeout_s is not None:
        timeout_s = max(1.0, min(float(timeout_s), 3600.0))
    return run_script(CONFIG, built, dry_run=bool(dry_run), timeout_s=timeout_s)


@mcp.tool(annotations=ToolAnnotations(readOnlyHint=False, destructiveHint=False, openWorldHint=False))
def optitex_live_window(action: str = "list", handle: int | None = None, max_depth: int = 3,
                        confirm: bool = False) -> dict:
    """List open PDS/Marker windows, inspect a window's UI controls, or bring one to the front.

    action: 'list' | 'inspect' | 'focus'. 'inspect' and 'focus' need handle from 'list'.
    'focus' changes the screen, so it needs confirm=true.
    """
    action = (action or "list").lower()
    try:
        if action == "list":
            wins = live.list_windows()
            return {"ok": True, "windows": wins, "count": len(wins)}
        if handle is None:
            raise ValueError(f"'{action}' needs a window handle; call action='list' first")
        if action == "inspect":
            return {"ok": True, **live.inspect_window(handle, max_depth=max(0, min(int(max_depth), 8)))}
        if action == "focus":
            plan = live.plan_action("focus", handle, {})
            if not confirm:
                return {"ok": True, "performed": False, "needs_confirm": True, "plan": plan}
            return {"ok": True, "performed": True, **live.perform_action(plan)}
        raise ValueError("action must be 'list', 'inspect' or 'focus'")
    except Exception as exc:  # noqa: BLE001
        return _err(exc)


@mcp.tool(annotations=MUTATING)
def optitex_live_action(
    action: str,
    handle: int,
    path: str | None = None,
    keys: str | None = None,
    menu_path: str | None = None,
    confirm: bool = False,
) -> dict:
    """Do one bounded action in an open PDS/Marker window. Without confirm=true it only returns a preview.

    action: 'focus' | 'open_file' (path) | 'shortcut' (keys, e.g. '^s', '{F5}') | 'menu' (menu_path, e.g. 'File->Save').
    The user must approve before confirm=true is sent.
    """
    try:
        plan = live.plan_action(action, handle, {"path": path, "keys": keys, "menu_path": menu_path})
        if not confirm:
            return {"ok": True, "performed": False, "needs_confirm": True, "plan": plan}
        return {"ok": True, "performed": True, **live.perform_action(plan)}
    except Exception as exc:  # noqa: BLE001
        return _err(exc)


def _write_new(path: Path, text: str) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    with open(path, "x", encoding="utf-8", newline="") as fh:  # "x": never overwrite
        fh.write(text)


@mcp.tool(annotations=MUTATING)
def read_pattern_info(file: str, dry_run: bool = True, timeout_s: float | None = None) -> dict:
    """List the pieces of a PDS file with their width and height (cm).

    Optitex exports the file to DXF-AAMA in a work folder and the pieces are read
    from there; the PDS file is not changed. dry_run=true (default) only shows the plan.
    """
    try:
        src = pattern.check_source(file)
        job = pattern.job_dir(CONFIG, src.stem)
        dxf = job / "info-aama.dxf"
        built = pattern.read_info_script(CATALOG, src, dxf)
        _remember(built)
        summary = [f"open {src.name} (the file itself is not changed)",
                   "export its pieces to a DXF-AAMA file in the work folder", "read piece names and sizes"]
        if dry_run:
            steps = [{"do": "open", "file": src.name}, {"do": "read"}]
            return {"ok": built.valid, "dry_run": True, "summary": summary, "steps": steps,
                    "script_text": built.text,
                    "validation": built.to_dict()}
        job.mkdir(parents=True, exist_ok=True)
        run = run_script(CONFIG, built, dry_run=False, timeout_s=timeout_s)
        if not dxf.is_file():
            return {**run, "ok": False, "summary": summary,
                    "error": run.get("error") or "Optitex did not produce the DXF export"}
        info = aama.summarize(aama.load(dxf))
        _PIECE_SIZES[_size_key(src)] = info["pieces"]
        return {"ok": True, "dry_run": False, "file": str(src), "unit": "cm", **info,
                "dxf_path": str(dxf), "log_path": run.get("log_path")}
    except (pattern.PatternError, aama.AamaError) as exc:
        return _err(exc)


@mcp.tool(annotations=MUTATING)
def make_pattern_variant(
    file: str,
    scale_percent: float | None = None,
    size: str | None = None,
    motif: str | None = None,
    motif_piece: str | None = None,
    motif_width_cm: float = 10.0,
    motif_height_cm: float = 10.0,
    motif_offset_x_cm: float = 0.0,
    motif_offset_y_cm: float = 0.0,
    output_name: str | None = None,
    dry_run: bool = True,
    timeout_s: float | None = None,
) -> dict:
    """Save a NEW PDS file made from `file`: another size and/or a motif drawn on one piece.

    scale_percent: e.g. 5 = every piece 5% bigger. size: an existing size name to use.
    motif: 'flower' | 'star' | 'heart' | 'circle', drawn as internal lines centred on motif_piece
    (a piece name from read_pattern_info, e.g. the back pocket), motif_width_cm x motif_height_cm,
    moved by the offsets. The source file is never changed; the result goes to the results folder.
    dry_run=true (default) only shows the plan and a preview of the motif.
    """
    try:
        req = pattern.VariantRequest(
            source=pattern.check_source(file), scale_percent=scale_percent, size=size,
            motif_shape=motif, motif_piece=motif_piece, motif_width_cm=float(motif_width_cm),
            motif_height_cm=float(motif_height_cm), motif_offset_x_cm=float(motif_offset_x_cm),
            motif_offset_y_cm=float(motif_offset_y_cm), output_name=output_name)
        plan = pattern.plan_variant(CONFIG, CATALOG, req)
    except (pattern.PatternError, ValueError) as exc:
        return _err(exc)
    scripts = [b for b in (plan.export_script, plan.build) if b is not None]
    invalid = [b.to_dict() for b in scripts if not b.valid]
    base = {"summary": plan.summary, "steps": plan.steps, "output": str(plan.output),
            "script_text": "\r\n".join(b.text for b in scripts)}
    if invalid:
        return {"ok": False, "dry_run": dry_run, **base, "error": "script is not valid", "validation": invalid}
    if dry_run:
        preview = pattern.motif_preview(motif, req.motif_width_cm, req.motif_height_cm) if motif else None
        return {"ok": True, "dry_run": True, **base, "preview_svg": preview,
                "note": "Dry run: nothing written, Optitex not started."}

    plan.job.mkdir(parents=True, exist_ok=True)
    steps_done = []
    warnings: list[str] = []
    preview = None
    if plan.export_script is not None:
        run = run_script(CONFIG, plan.export_script, dry_run=False, timeout_s=timeout_s)
        steps_done.append({"step": "export", **{k: run.get(k) for k in ("ok", "return_code", "log_path", "hint")}})
        if not plan.source_dxf.is_file():
            return {**base, "ok": False, "dry_run": False, "steps": steps_done, "hint": run.get("hint"),
                    "error": run.get("error") or "Optitex did not produce the DXF export"}
        try:
            drawn = pattern.add_motif(aama.load(plan.source_dxf), req.motif_piece or "", motif or "flower",
                                      req.motif_width_cm, req.motif_height_cm,
                                      (req.motif_offset_x_cm, req.motif_offset_y_cm), scale=req.factor)
        except (aama.AamaError, ValueError) as exc:
            return {**base, "ok": False, "dry_run": False, "steps": steps_done, "error": str(exc)}
        _write_new(plan.motif_dxf, drawn["dxf"])
        preview = drawn["preview_svg"]
        _write_new(plan.job / "preview.svg", preview)
        warnings += drawn["warnings"]
    run = run_script(CONFIG, plan.build, dry_run=False, timeout_s=timeout_s)
    steps_done.append({"step": "build", **{k: run.get(k) for k in ("ok", "return_code", "log_path", "hint")}})
    ok = bool(run.get("ok")) and plan.output.is_file()
    return {**base, "ok": ok, "dry_run": False, "steps": steps_done, "warnings": warnings,
            "preview_svg": preview, "hint": run.get("hint"),
            "error": None if ok else (run.get("error") or "Optitex did not save the new file")}


@mcp.tool(annotations=MUTATING)
def compare_patterns(base_file: str, new_file: str, dry_run: bool = True, timeout_s: float | None = None) -> dict:
    """Compare two patterns piece by piece: which pieces are the same, which changed (width, height,
    perimeter in cm), which were added or removed (e.g. a piece split into two).

    Each file is a .pds/.dsn (Optitex exports it to DXF-AAMA in a work folder; needs dry_run=false and
    the user's approval) or an already exported DXF-AAMA .dxf (read directly). Nothing is changed.
    """
    try:
        docs, steps, runs = [], [], []
        for label, file in (("base", base_file), ("new", new_file)):
            p = Path(file)
            if p.suffix.lower() == ".dxf":
                if not p.is_absolute() or not p.is_file():
                    raise pattern.PatternError(f"give the full path of an existing file, not {file!r}")
                steps.append({"do": "read_dxf", "file": p.name})
                docs.append(p)
                continue
            src = pattern.check_source(file)
            job = pattern.job_dir(CONFIG, f"compare-{label}-{src.stem}")
            dxf = job / "aama.dxf"
            built = pattern.read_info_script(CATALOG, src, dxf)
            steps += [{"do": "open", "file": src.name}, {"do": "read"}]
            runs.append((built, job, dxf))
            docs.append(dxf)
        scripts = "\r\n".join(b.text for b, _, _ in runs)
        if dry_run:
            return {"ok": all(b.valid for b, _, _ in runs), "dry_run": True, "steps": steps,
                    "summary": [f"compare {Path(base_file).name} (base) with {Path(new_file).name}"],
                    "script_text": scripts}
        for built, job, dxf in runs:
            job.mkdir(parents=True, exist_ok=True)
            run = run_script(CONFIG, built, dry_run=False, timeout_s=timeout_s)
            if not dxf.is_file():
                return {**run, "ok": False, "error": run.get("error") or "Optitex did not produce the DXF export"}
        result = aama.compare(aama.load(docs[0]), aama.load(docs[1]))
        return {"ok": True, "dry_run": False, "base": base_file, "new": new_file, **result,
                "dxf_paths": [str(d) for d in docs]}
    except (pattern.PatternError, aama.AamaError) as exc:
        return _err(exc)


@mcp.tool(annotations=MUTATING)
def resize_pattern(
    file: str,
    length_cm: float | None = None,
    width_cm: float | None = None,
    length_percent: float | None = None,
    width_percent: float | None = None,
    pieces: list[str] | None = None,
    output_name: str | None = None,
    dry_run: bool = True,
    timeout_s: float | None = None,
) -> dict:
    """Save a NEW PDS file made from `file` with pieces longer/shorter and/or wider/narrower.

    length_cm / width_cm: change in cm per piece (+ longer/wider, - shorter/narrower); needs
    read_pattern_info on this file first, so the piece sizes are known.
    length_percent / width_percent: change in %. Give cm or % for an axis, not both.
    pieces: exact piece names from read_pattern_info; leave out to change every piece.
    Each piece is scaled evenly along that axis (@TRANSFORM). After a real run the new file
    is exported again and measured: `verify` lists expected vs actual sizes per piece.
    The source file is never changed. dry_run=true (default) only shows the plan.
    """
    try:
        req = pattern.ResizeRequest(
            source=pattern.check_source(file), length_cm=length_cm, width_cm=width_cm,
            length_percent=length_percent, width_percent=width_percent,
            pieces=list(pieces) if pieces is not None else None, output_name=output_name)
        plan = pattern.plan_resize(CONFIG, CATALOG, req, _PIECE_SIZES.get(_size_key(req.source)))
    except (pattern.PatternError, ValueError) as exc:
        return _err(exc)
    base = {"summary": plan.summary, "steps": plan.steps, "output": str(plan.output),
            "script_text": plan.build.text}
    if not plan.build.valid:
        return {"ok": False, "dry_run": dry_run, **base, "error": "script is not valid",
                "validation": plan.build.to_dict()}
    _remember(plan.build)
    if dry_run:
        return {"ok": True, "dry_run": True, **base, "note": "Dry run: nothing written, Optitex not started."}

    plan.job.mkdir(parents=True, exist_ok=True)
    run = run_script(CONFIG, plan.build, dry_run=False, timeout_s=timeout_s)
    steps_done = [{"step": "resize", **{k: run.get(k) for k in ("ok", "return_code", "log_path", "hint")}}]
    if not (run.get("ok") and plan.output.is_file()):
        return {**base, "ok": False, "dry_run": False, "steps_done": steps_done, "hint": run.get("hint"),
                "error": run.get("error") or "Optitex did not save the new file"}

    dxf = plan.job / "result-aama.dxf"
    check = pattern.read_info_script(CATALOG, plan.output, dxf)
    run2 = run_script(CONFIG, check, dry_run=False, timeout_s=timeout_s)
    steps_done.append({"step": "measure", **{k: run2.get(k) for k in ("ok", "return_code", "log_path", "hint")}})
    if not dxf.is_file():
        return {**base, "ok": False, "dry_run": False, "steps_done": steps_done, "hint": run2.get("hint"),
                "error": "the new file was saved but could not be measured: "
                         + (run2.get("error") or "Optitex did not produce the DXF export")}
    try:
        new_doc = aama.load(dxf)
    except aama.AamaError as exc:
        return {**base, "ok": False, "dry_run": False, "steps_done": steps_done,
                "error": f"the new file was saved but could not be measured: {exc}"}
    expected = plan.factors
    sizes = _PIECE_SIZES.get(_size_key(req.source))
    if expected and expected[0]["piece"] is None and sizes:
        # one command for every piece: expected size = old size x factor
        f = expected[0]
        expected = [{"piece": s["name"], "after": [round(s["width"] * f["fx"], 2), round(s["height"] * f["fy"], 2)]}
                    for s in sizes if s.get("width") is not None and s.get("height") is not None]
    verify = pattern.verify_resize(expected, new_doc)
    _PIECE_SIZES[_size_key(plan.output)] = aama.summarize(new_doc)["pieces"]
    ok = verify["ok"] is not False
    return {**base, "ok": ok, "dry_run": False, "steps_done": steps_done, "verify": verify,
            "error": None if ok else "the new file does not have the expected sizes (see verify)"}


@mcp.tool(annotations=ToolAnnotations(readOnlyHint=False, destructiveHint=False, openWorldHint=False))
def add_motif_to_dxf(
    dxf_file: str,
    piece: str,
    motif: str = "flower",
    width_cm: float = 10.0,
    height_cm: float = 10.0,
    offset_x_cm: float = 0.0,
    offset_y_cm: float = 0.0,
) -> dict:
    """Draw a motif on one piece of a DXF-AAMA file (no Optitex needed) and save that piece as a NEW DXF.

    Use it to try a motif on an exported pattern. The input file is never changed.
    Coordinates are read as cm. Returns the new file path and an SVG preview.
    """
    try:
        src = Path(dxf_file)
        if not src.is_absolute() or src.suffix.lower() != ".dxf" or not src.is_file():
            raise pattern.PatternError(f"give the full path of an existing .dxf file, not {dxf_file!r}")
        doc = aama.load(src)
        drawn = pattern.add_motif(doc, piece, motif, float(width_cm), float(height_cm),
                                  (float(offset_x_cm), float(offset_y_cm)))
        out = pattern.unique_path(pattern.results_dir(CONFIG), f"{src.stem}_{drawn['piece']}_{motif}", ".dxf")
        _write_new(out, drawn["dxf"])
        svg = out.with_suffix(".svg")
        _write_new(svg, drawn["preview_svg"])
        return {"ok": True, "output": str(out), "preview_path": str(svg), "piece": drawn["piece"],
                "piece_size_cm": drawn["piece_size"], "warnings": drawn["warnings"],
                "preview_svg": drawn["preview_svg"]}
    except (pattern.PatternError, aama.AamaError, ValueError) as exc:
        return _err(exc)


def main() -> None:
    logging.basicConfig(level=logging.WARNING)
    mcp.run("stdio")


if __name__ == "__main__":
    main()
