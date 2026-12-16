"""Phase 1: lengthen / widen a PDS file (resize_pattern)."""
import asyncio
import json
from pathlib import Path

import pytest

from ocp_mcp import aama, pattern, server
from ocp_mcp.pattern import ResizeRequest

from aama_fixture import aama_text

SIZES = [{"name": "BACK POCKET", "width": 14, "height": 15},
         {"name": "FRONT", "width": 30, "height": 100}]


@pytest.fixture
def src(tmp_path):
    p = tmp_path / "quan_bo.pds"
    p.write_bytes(b"test")
    return p


def call(name, args=None):
    res = asyncio.run(server.mcp.call_tool(name, args or {}))
    assert not getattr(res, "is_error", False), res
    return json.loads(res.content[0].text)


# --- Task 1: factors and script -------------------------------------------

def test_percent_all_pieces_one_command(src):
    f = pattern.resize_factors(ResizeRequest(src, length_percent=5), None)
    assert f == [{"piece": None, "fx": 1.0, "fy": 1.05, "before": None, "after": None}]


def test_percent_with_sizes_still_one_command(src):
    f = pattern.resize_factors(ResizeRequest(src, width_percent=10), SIZES)
    assert len(f) == 1 and f[0]["piece"] is None and f[0]["fx"] == pytest.approx(1.1)


def test_cm_per_piece(src):
    f = pattern.resize_factors(ResizeRequest(src, length_cm=3), SIZES)
    assert [x["piece"] for x in f] == ["BACK POCKET", "FRONT"]
    front = f[1]
    assert front["fy"] == pytest.approx(103 / 100) and front["fx"] == 1.0
    assert front["before"] == [30, 100] and front["after"] == [30, 103]


def test_cm_only_named_pieces(src):
    f = pattern.resize_factors(ResizeRequest(src, width_cm=2, pieces=["front"]), SIZES)
    assert [x["piece"] for x in f] == ["FRONT"]
    assert f[0]["fx"] == pytest.approx(32 / 30) and f[0]["after"] == [32, 100]


def test_percent_named_piece_has_before_after(src):
    f = pattern.resize_factors(ResizeRequest(src, length_percent=10, pieces=["FRONT"]), SIZES)
    assert f[0]["piece"] == "FRONT" and f[0]["after"] == [30, 110]


def test_cm_needs_piece_sizes(src):
    with pytest.raises(pattern.PatternError, match="read_pattern_info"):
        pattern.resize_factors(ResizeRequest(src, length_cm=3), None)


def test_shrink_past_zero_rejected(src):
    with pytest.raises(pattern.PatternError, match="BACK POCKET"):
        pattern.resize_factors(ResizeRequest(src, length_cm=-20), SIZES)


def test_unknown_piece_lists_names(src):
    with pytest.raises(pattern.PatternError, match="BACK POCKET, FRONT"):
        pattern.resize_factors(ResizeRequest(src, length_cm=1, pieces=["sleeve"]), SIZES)


@pytest.mark.parametrize("kw", [{}, {"length_cm": 0}, {"length_cm": 1, "length_percent": 2},
                                {"width_cm": 1, "width_percent": 2}, {"width_percent": 150},
                                {"length_percent": -60}, {"length_cm": 60}, {"width_cm": -51}])
def test_validate_rejects(src, kw):
    with pytest.raises(pattern.PatternError):
        ResizeRequest(src, **kw).validate()


def test_length_axis_switch(src, monkeypatch):
    monkeypatch.setattr(pattern, "LENGTH_AXIS", "X")
    f = pattern.resize_factors(ResizeRequest(src, length_cm=3), SIZES)
    assert f[1]["fx"] == pytest.approx(33 / 30) and f[1]["fy"] == 1.0
    assert f[1]["after"] == [33, 100]


def test_plan_script_valid_and_new_name(config, catalog, src):
    plan = pattern.plan_resize(config, catalog, ResizeRequest(src, length_cm=3), SIZES)
    assert plan.build.valid, plan.build.to_dict()
    text = plan.build.text
    assert text.count("@TRANSFORM") == 2 and "@SAVE" in text and "@EXIT" in text
    assert "/YSCALE=1.03" in text
    assert plan.output.parent == pattern.results_dir(config) and plan.output != src
    assert "dai+3cm" in plan.output.name
    resize_steps = [s for s in plan.steps if s["do"] == "resize"]
    assert resize_steps[1] == {"do": "resize", "piece": "FRONT", "length_delta_cm": 3.0,
                               "before": [30, 100], "after": [30, 103]}


def test_plan_percent_all_pieces_no_name(config, catalog, src):
    plan = pattern.plan_resize(config, catalog, ResizeRequest(src, length_percent=5), None)
    assert plan.build.valid and "/NAME" not in plan.build.text
    assert plan.build.text.count("@TRANSFORM") == 1


def test_piece_name_with_space_in_script(config, catalog, src):
    plan = pattern.plan_resize(config, catalog, ResizeRequest(src, width_cm=1, pieces=["BACK POCKET"]), SIZES)
    assert plan.build.valid, plan.build.to_dict()
    assert "/NAME=BACK POCKET" in plan.build.text


# --- Task 2: tool and verification ----------------------------------------

def test_tool_resize_dry_run(src):
    out = call("resize_pattern", {"file": str(src), "length_percent": 5})
    assert out["ok"] and out["dry_run"] and "@TRANSFORM" in out["script_text"]
    assert not Path(out["output"]).exists()


def test_tool_resize_cm_without_read(src):
    out = call("resize_pattern", {"file": str(src), "length_cm": 3})
    assert out["ok"] is False and "read_pattern_info" in out["error"]


def test_tool_resize_cm_after_read(src, monkeypatch):
    monkeypatch.setitem(server._PIECE_SIZES, server._size_key(src), SIZES)
    out = call("resize_pattern", {"file": str(src), "length_cm": 3})
    assert out["ok"], out
    front = next(s for s in out["steps"] if s.get("piece") == "FRONT")
    assert front["before"] == [30, 100] and front["after"] == [30, 103]


def test_verify_ok():
    expected = [{"piece": "FRONT", "after": [30, 100]}, {"piece": "BACK POCKET", "after": [14, 15]}]
    v = pattern.verify_resize(expected, aama.parse(aama_text()))
    assert v["ok"] is True and len(v["pieces"]) == 2


def test_verify_flags_mismatch():
    expected = [{"piece": "FRONT", "after": [30, 103]}]
    v = pattern.verify_resize(expected, aama.parse(aama_text()))  # FRONT is still 30 x 100
    assert v["ok"] is False
    assert v["pieces"][0] == {"piece": "FRONT", "expected": [30, 103], "actual": [30, 100], "diff_cm": [0, -3]}


def test_verify_missing_piece():
    v = pattern.verify_resize([{"piece": "SLEEVE", "after": [10, 10]}], aama.parse(aama_text()))
    assert v["ok"] is False and v["pieces"][0]["actual"] is None


def test_verify_without_expectation_lists_actual():
    v = pattern.verify_resize([{"piece": None, "after": None}], aama.parse(aama_text()))
    assert v["ok"] is None and {p["piece"] for p in v["pieces"]} == {"BACK POCKET", "FRONT"}


def _fake_optitex(monkeypatch, save=True):
    """Stand-in for run_script: saves the @SAVE file and writes the fixture as the @EXPORT file."""
    def fake(cfg, built, dry_run=True, timeout_s=None):
        for line in built.text.splitlines():
            if line.startswith("@SAVE") and save:
                Path(line.split("/FILE=")[1].split(" /")[0]).parent.mkdir(parents=True, exist_ok=True)
                Path(line.split("/FILE=")[1].split(" /")[0]).write_bytes(b"pds")
            if line.startswith("@EXPORT"):
                Path(line.split("/FILE=")[1].split(" /")[0]).write_text(aama_text(), encoding="utf-8")
        return {"ok": save, "return_code": 0 if save else 1, "hint": None if save else "no license"}
    monkeypatch.setattr(server, "run_script", fake)


def test_tool_resize_real_run_measures(src, monkeypatch):
    _fake_optitex(monkeypatch)
    monkeypatch.setitem(server._PIECE_SIZES, server._size_key(src),
                        [{"name": "FRONT", "width": 30, "height": 97}])
    out = call("resize_pattern", {"file": str(src), "length_cm": 3, "pieces": ["FRONT"], "dry_run": False})
    assert out["ok"] is True, out
    assert out["verify"]["pieces"] == [{"piece": "FRONT", "expected": [30, 100], "actual": [30, 100],
                                        "diff_cm": [0, 0]}]
    assert src.read_bytes() == b"test"  # source untouched


def test_tool_resize_real_run_wrong_size_not_ok(src, monkeypatch):
    _fake_optitex(monkeypatch)
    monkeypatch.setitem(server._PIECE_SIZES, server._size_key(src), SIZES)
    out = call("resize_pattern", {"file": str(src), "length_percent": 10, "dry_run": False})
    assert out["ok"] is False and out["verify"]["ok"] is False
    assert "expected sizes" in out["error"]


def test_tool_resize_optitex_failure_not_ok(src, monkeypatch):
    _fake_optitex(monkeypatch, save=False)
    out = call("resize_pattern", {"file": str(src), "length_percent": 5, "dry_run": False})
    assert out["ok"] is False and out["hint"] == "no license"
