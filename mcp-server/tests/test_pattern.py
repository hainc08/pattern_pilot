"""DXF-AAMA reading, motif drawing and the PDS variant plan."""
import asyncio
import json
from pathlib import Path

import pytest

from ocp_mcp import aama, motif, pattern, server
from ocp_mcp.batch import build_script
from ocp_mcp.runner import output_conflicts

from aama_fixture import aama_text


def test_parse_pieces():
    doc = aama.parse(aama_text())
    assert [p.name for p in doc.pieces] == ["BACK POCKET", "FRONT"]
    assert doc.units == "METRIC"
    assert doc.piece("back pocket").size() == (140, 150)  # drawn in mm
    assert doc.piece("pocket").name == "BACK POCKET"
    info = aama.summarize(doc)
    front = info["pieces"][1]
    assert (front["name"], front["width"], front["height"]) == ("FRONT", 30, 100)
    assert front["perimeter"] == 260 and front["area"] == 3000 and front["has_grain_line"]


def test_unknown_piece_lists_names():
    with pytest.raises(aama.AamaError, match="BACK POCKET, FRONT"):
        aama.parse(aama_text()).piece("sleeve")


@pytest.mark.parametrize("shape", motif.SHAPES)
def test_motif_fits_requested_box(shape):
    lines = motif.make(shape, 10, 8, center=(5, 5))
    pts = [p for line in lines for p in line]
    xs, ys = [p[0] for p in pts], [p[1] for p in pts]
    assert max(xs) - min(xs) == pytest.approx(10)
    assert max(ys) - min(ys) == pytest.approx(8)
    assert (max(xs) + min(xs)) / 2 == pytest.approx(5)


def test_flower_on_pocket_round_trips():
    doc = aama.parse(aama_text())
    out = pattern.add_motif(doc, "BACK POCKET", "flower", 10, 10)
    assert out["warnings"] == []
    new = aama.parse(out["dxf"])
    assert [p.name for p in new.pieces] == ["BACK POCKET"]
    piece = new.pieces[0]
    assert piece.size() == (140, 150)  # boundary unchanged (mm)
    internals = [g for g in aama._group_polylines(piece.entities)
                 if aama._value(g[0], 8) == aama.INTERNAL_LAYER]
    assert len(internals) == 2  # petals outline + centre circle
    pts = [p for g in internals for p in aama.group_points(g)]
    xs, ys = [p[0] for p in pts], [p[1] for p in pts]
    assert max(xs) - min(xs) == pytest.approx(100, abs=1e-3)  # 10 cm in a mm file
    assert (max(xs) + min(xs)) / 2 == pytest.approx(1070, abs=1e-3)
    assert (max(ys) + min(ys)) / 2 == pytest.approx(1075, abs=1e-3)
    assert out["preview_svg"].startswith("<svg")


def test_motif_too_big_warns():
    out = pattern.add_motif(aama.parse(aama_text()), "BACK POCKET", "flower", 20, 20)
    assert out["warnings"]


def test_scaled_piece():
    out = pattern.add_motif(aama.parse(aama_text()), "BACK POCKET", "star", 5, 5, scale=1.05)
    piece = aama.parse(out["dxf"]).pieces[0]
    w, h = piece.size()
    assert w == pytest.approx(140 * 1.05) and h == pytest.approx(150 * 1.05)
    assert out["piece_size"] == [14.7, 15.75]


def test_plan_variant_scripts_valid(config, catalog, tmp_path):
    src = tmp_path / "quan_bo.pds"
    src.write_bytes(b"test")
    req = pattern.VariantRequest(source=src, scale_percent=5, motif_shape="flower", motif_piece="BACK POCKET")
    plan = pattern.plan_variant(config, catalog, req)
    assert plan.export_script.valid, plan.export_script.to_dict()
    assert plan.build.valid, plan.build.to_dict()
    text = plan.build.text
    assert "@TRANSFORM /XSCALE=1.05 /YSCALE=1.05" in text
    assert "@DELETEPIECE /PIECE=BACK POCKET" in text
    assert "/FORMAT=AAMA" in text and "/MERGE=YES" in text
    assert plan.output.name == "quan_bo_+5pct_flower.pds"
    assert plan.output.parent == config.work_dir / "results"
    assert str(src) not in text.split("@SAVE")[1]


def test_plan_variant_needs_a_change(config, catalog, tmp_path):
    src = tmp_path / "a.pds"
    src.write_bytes(b"x")
    with pytest.raises(pattern.PatternError):
        pattern.plan_variant(config, catalog, pattern.VariantRequest(source=src))
    with pytest.raises(pattern.PatternError, match="motif_piece"):
        pattern.plan_variant(config, catalog, pattern.VariantRequest(source=src, motif_shape="flower"))


def test_output_conflicts(catalog, tmp_path):
    src = tmp_path / "a.pds"
    src.write_bytes(b"x")
    same = build_script(catalog, "PDS", [{"command": "@OPEN", "args": {"/FILE": str(src)}},
                                          {"command": "@SAVE", "args": {"/FILE": str(src), "/FORMAT": "PDS"}}])
    assert output_conflicts(same) and "opened" in output_conflicts(same)[0]
    other = tmp_path / "b.pds"
    other.write_bytes(b"y")
    exists = build_script(catalog, "PDS", [{"command": "@SAVE", "args": {"/FILE": str(other), "/FORMAT": "PDS"}}])
    assert "already exists" in output_conflicts(exists)[0]
    fresh = build_script(catalog, "PDS", [{"command": "@SAVE", "args": {"/FILE": str(tmp_path / "c.pds"), "/FORMAT": "PDS"}}])
    assert output_conflicts(fresh) == []


def _call(name, args):
    res = asyncio.run(server.mcp.call_tool(name, args))
    return json.loads(res.content[0].text)


def test_tool_make_variant_dry_run(tmp_path):
    src = tmp_path / "quan_bo.pds"
    src.write_bytes(b"test")
    out = _call("make_pattern_variant", {"file": str(src), "scale_percent": 5, "motif": "flower",
                                         "motif_piece": "BACK POCKET"})
    assert out["ok"] and out["dry_run"]
    assert out["preview_svg"].startswith("<svg")
    assert any("flower" in s for s in out["summary"])
    assert [s["do"] for s in out["steps"]] == ["open", "scale", "motif", "save"]
    assert out["steps"][2]["piece"] == "BACK POCKET"
    assert not Path(out["output"]).exists()


def test_tool_read_info_dry_run(tmp_path):
    src = tmp_path / "quan_bo.pds"
    src.write_bytes(b"test")
    out = _call("read_pattern_info", {"file": str(src)})
    assert out["ok"] and "@EXPORT" in out["script_text"] and "/FORMAT=AAMA" in out["script_text"]


def test_tool_add_motif_to_dxf(tmp_path):
    dxf = tmp_path / "jeans.dxf"
    dxf.write_bytes(aama_text().encode("utf-8"))
    out = _call("add_motif_to_dxf", {"dxf_file": str(dxf), "piece": "pocket"})
    try:
        assert out["ok"], out
        assert Path(out["output"]).is_file() and out["piece_size_cm"] == [14, 15]
        assert aama.load(out["output"]).pieces[0].name == "BACK POCKET"
        assert dxf.read_bytes() == aama_text().encode("utf-8")  # input untouched
    finally:
        for key in ("output", "preview_path"):
            if out.get(key):
                Path(out[key]).unlink(missing_ok=True)


def test_compare_detects_changes(tmp_path):
    base = aama_text()
    # New style: front 2 cm longer, pocket unchanged, plus an extra yoke piece.
    import aama_fixture as fx
    doc_a = aama.parse(base)
    lines = ["0", "SECTION", "2", "BLOCKS"] + fx._block("BACK POCKET", fx.POCKET) + \
        fx._block("FRONT", [(0, 0), (30, 0), (30, 102), (0, 102)]) + fx._block("YOKE", [(0, 0), (20, 0), (20, 6), (0, 6)]) + \
        ["0", "ENDSEC", "0", "SECTION", "2", "ENTITIES", "0", "TEXT", "8", "1", "1", "UNITS: METRIC",
         "0", "ENDSEC", "0", "EOF"]
    doc_b = aama.parse("\r\n".join(lines) + "\r\n")
    out = aama.compare(doc_a, doc_b)
    by = {r["piece"]: r for r in out["pieces"]}
    assert by["BACK POCKET"]["status"] == "same"
    assert by["FRONT"]["status"] == "changed" and by["FRONT"]["delta"]["height"] == 2
    assert by["YOKE"]["status"] == "added"
    assert out["counts"] == {"same": 1, "changed": 1, "added": 1, "removed": 0}


def test_tool_compare_dxf(tmp_path):
    a = tmp_path / "a.dxf"
    a.write_bytes(aama_text().encode())
    out = _call("compare_patterns", {"base_file": str(a), "new_file": str(a), "dry_run": False})
    assert out["ok"] and out["counts"]["same"] == 2


def test_tool_compare_pds_dry_run(tmp_path):
    a, b = tmp_path / "7730.pds", tmp_path / "7736.pds"
    a.write_bytes(b"x")
    b.write_bytes(b"y")
    out = _call("compare_patterns", {"base_file": str(a), "new_file": str(b)})
    assert out["ok"] and out["dry_run"] and out["script_text"].count("@EXPORT") == 2


def test_metric_aama_is_millimetres():
    """Optitex 25 AAMA exports say 'Units: METRIC' and are drawn in mm (checked on a real export of
    style 7736: the front leg is 975.24 long = 97.5 cm). Sizes are reported in cm."""
    assert aama.cm_per_unit("METRIC") == 0.1 and aama.cm_per_unit("ENGLISH") == 2.54
    assert aama.cm_per_unit(None) == 1.0
    info = aama.summarize(aama.parse(aama_text()))
    assert info["size_unit"] == "cm"
    pocket = info["pieces"][0]
    assert (pocket["width"], pocket["height"]) == (14, 15)
