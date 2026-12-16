"""Parse the real Optitex 25 .sbc files installed on this machine."""
import json

import pytest

from ocp_mcp.sbc import SIMPLE_TYPES, canonical_app, load_sbc, normalize_arg_key


def test_real_pds_schema_loads(catalog, config):
    pds = catalog.get("PDS")
    assert pds is not None, catalog.error("PDS")
    raw = json.loads(config.pds_sbc.read_text(encoding="utf-8-sig"))
    assert pds.app == raw["ApplicationName"] == "PDS"
    assert len(pds.commands) == len(raw["Commands"])
    assert sum(len(c.args) for c in pds.commands) == sum(len(c["Arguments"]) for c in raw["Commands"])


def test_real_marker_schema_loads(catalog, config):
    mk = catalog.get("Marker")
    assert mk is not None, catalog.error("Marker")
    raw = json.loads(config.marker_sbc.read_text(encoding="utf-8-sig"))
    assert mk.app == raw["ApplicationName"] == "Marker"
    assert len(mk.commands) == len(raw["Commands"])


def test_every_argument_type_is_known(catalog):
    for schema in catalog.apps():
        for cmd in schema.commands:
            assert cmd.name.startswith("@")
            for a in cmd.args:
                assert a.type in SIMPLE_TYPES


def test_command_ids_are_unique(catalog):
    for schema in catalog.apps():
        ids = [c.id for c in schema.commands]
        assert len(ids) == len(set(ids))


def test_pds_open_matches_file(catalog):
    (cmd,) = catalog.get("PDS").find("@OPEN")
    arg = cmd.arg("/FILE")
    assert arg.type == "File"
    assert arg.file_extensions == ["PDS", "DSN", "CUS"]


def test_marker_preset_command_parsed(catalog):
    mk = catalog.get("Marker")
    (cmd,) = mk.find("@NEST /ALGORITHM = QUICK")
    assert cmd.keyword == "@NEST"
    assert cmd.preset == "/ALGORITHM = QUICK"


def test_positional_argument(catalog):
    (unit,) = catalog.get("PDS").find("@UNIT")
    assert unit.args[0].positional
    assert "CM" in [v.name for v in unit.args[0].values]


def test_duplicate_names_become_variants(catalog):
    variants = catalog.get("PDS").find("@CHANGESEAM")
    assert [v.id for v in variants] == ["@CHANGESEAM", "@CHANGESEAM#2"]
    assert len(variants[0].args) != len(variants[1].args)


def test_trailing_spaces_normalized(catalog):
    # '@APPLYRULESBYNAMES ' has a trailing space in the file
    assert catalog.get("PDS").find("@applyrulesbynames")


def test_tooltip_images_not_kept(catalog):
    (cmd,) = catalog.get("PDS").find("@OPEN")
    assert cmd.has_tooltip_image
    assert "Tooltip" not in json.dumps(cmd.to_dict()).replace("tooltip", "")


def test_search(catalog):
    res = catalog.search("nest", app="Marker")
    assert res and res[0]["id"].startswith("@NEST")
    assert all(r["app"] == "Marker" for r in res)


def test_normalize_arg_key():
    assert normalize_arg_key("/FILE = ") == "/FILE"
    assert normalize_arg_key("/DELETE= ") == "/DELETE"
    assert normalize_arg_key(None) == ""
    assert normalize_arg_key("") == ""


def test_canonical_app():
    assert canonical_app("pds") == "PDS"
    assert canonical_app("Mark.exe") == "Marker"
    with pytest.raises(ValueError):
        canonical_app("excel")


def test_bad_file_rejected(tmp_path):
    p = tmp_path / "x.sbc"
    p.write_text('{"foo": 1}', encoding="utf-8")
    with pytest.raises(ValueError):
        load_sbc(p)


def test_missing_file_reported(tmp_path):
    from ocp_mcp.sbc import SchemaCatalog

    cat = SchemaCatalog(tmp_path / "none.sbc", tmp_path / "none2.sbc")
    st = cat.status()
    assert st["PDS"]["loaded"] is False and st["PDS"]["error"]
