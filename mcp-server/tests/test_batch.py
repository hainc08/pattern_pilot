"""Build and validate batch scripts against the real schemas."""
from dataclasses import replace

from ocp_mcp.batch import build_script
from ocp_mcp.runner import build_command_line, run_script


def test_valid_pds_script(catalog):
    b = build_script(catalog, "PDS", [
        {"command": "@UNIT", "args": {"_": "cm"}},
        {"command": "@OPEN", "args": {"/FILE": r"C:\patterns\shirt.pds"}},
        {"command": "@SAVE", "args": {"/FILE = ": r"C:\out\shirt2.pds", "/FORMAT": "PDS", "/SEP": False}},
    ], append_exit=True)
    assert b.valid, b.to_dict()
    assert b.lines == [
        "@UNIT CM",
        r"@OPEN /FILE=C:\patterns\shirt.pds",
        r"@SAVE /FILE=C:\out\shirt2.pds /FORMAT=PDS",  # /SEP is ShowOnlyIfValueIsTrue: left out when false
        "@EXIT",
    ]
    assert b.text.endswith("\r\n")
    assert b.script_id


def test_unknown_command(catalog):
    b = build_script(catalog, "PDS", [{"command": "@MAKEMEASHIRT"}])
    assert not b.valid
    assert "unknown PDS command" in b.steps[0].errors[0]


def test_unknown_argument(catalog):
    b = build_script(catalog, "PDS", [{"command": "@OPEN", "args": {"/NOPE": 1}}])
    assert not b.valid
    assert "unknown argument" in b.steps[0].errors[0]


def test_enum_value_checked(catalog):
    b = build_script(catalog, "PDS", [{"command": "@UNIT", "args": {"_": "parsecs"}}])
    assert not b.valid
    assert "not one of" in b.steps[0].errors[0]


def test_file_extension_checked(catalog):
    b = build_script(catalog, "Marker", [{"command": "@OPEN", "args": {"/FILE": r"C:\a\b.pds"}}])
    assert not b.valid
    assert ".MRK" in b.steps[0].errors[0]


def test_min_value_checked(catalog):
    b = build_script(catalog, "PDS", [{"command": "@CHNOTCH", "args": {"/ANGLE": -5}}])
    assert not b.valid
    assert "below the minimum" in b.steps[0].errors[0]


def test_integer_checked(catalog):
    b = build_script(catalog, "Marker", [{"command": "@NEST", "args": {"/TIME": 2.5}}])
    assert not b.valid
    assert "integer" in b.steps[0].errors[0]


def test_boolean_show_only_if_true(catalog):
    b = build_script(catalog, "PDS", [{"command": "@CHNOTCH", "args": {"/PIECE": "FRONT", "/DELETE": False}}])
    assert b.valid
    assert b.lines == ["@CHNOTCH /PIECE=FRONT"]
    b = build_script(catalog, "PDS", [{"command": "@CHNOTCH", "args": {"/PIECE": "FRONT", "/DELETE": "yes"}}])
    assert b.lines == ["@CHNOTCH /PIECE=FRONT /DELETE=YES"]


def test_line_break_injection_blocked(catalog):
    b = build_script(catalog, "PDS", [{"command": "@CHNOTCH", "args": {"/PIECE": "A\n@EXIT"}}])
    assert not b.valid


def test_argument_injection_blocked(catalog):
    b = build_script(catalog, "PDS", [{"command": "@CHNOTCH", "args": {"/PIECE": "A /DELETE=YES"}}])
    assert not b.valid


def test_variant_required_for_duplicates(catalog):
    b = build_script(catalog, "PDS", [{"command": "@CHANGESEAM"}])
    assert not b.valid and "variants" in b.steps[0].errors[0]
    b = build_script(catalog, "PDS", [{"command": "@CHANGESEAM", "variant": "@CHANGESEAM#2"}])
    assert b.valid


def test_marker_preset_and_values(catalog):
    b = build_script(catalog, "Marker", [
        {"command": "@NEST /ALGORITHM = QUICK"},
        {"command": "@SAVE", "args": {"/FILE": r"C:\out\m.mrk", "/FORMAT": "MRK", "/OVERWRITE": True}},
    ])
    assert b.valid, b.to_dict()
    assert b.lines == ["@NEST /ALGORITHM = QUICK", r"@SAVE /FILE=C:\out\m.mrk /FORMAT=MRK /OVERWRITE=YES"]


def test_bad_app(catalog):
    b = build_script(catalog, "Excel", [{"command": "@OPEN"}])
    assert not b.valid


def test_dry_run_starts_nothing(catalog, config, tmp_path):
    cfg = replace(config, work_dir=tmp_path)
    b = build_script(catalog, "Marker", [{"command": "@OPEN", "args": {"/FILE": r"C:\a\m.mrk"}}])
    res = run_script(cfg, b, dry_run=True)
    assert res["ok"] and res["dry_run"] and not res["executed"]
    assert res["command_line"][0].lower().endswith("mark.exe")
    assert res["command_line"][1] == "/s"
    assert res["script_text"] == "@OPEN /FILE=C:\\a\\m.mrk\r\n"
    assert not any(tmp_path.iterdir()), "dry run must not write files"


def test_invalid_script_not_run(catalog, config, tmp_path):
    cfg = replace(config, work_dir=tmp_path)
    b = build_script(catalog, "PDS", [{"command": "@NOPE"}])
    res = run_script(cfg, b, dry_run=False)
    assert not res["ok"] and res["error"] == "script is not valid"
    assert not any(tmp_path.iterdir())


def test_shell_runner_command_line(config, tmp_path):
    cfg = replace(config, runner="shell", shell_args_template='/batch "{script}"')
    cl = build_command_line(cfg, "PDS", tmp_path / "a b.btf")
    assert cl[0].lower().endswith("shell.exe")
    assert cl[1:] == ["/batch", str(tmp_path / "a b.btf")]
    cl = build_command_line(replace(config, runner="auto"), "PDS", tmp_path / "x.btf")
    assert cl[0].lower().endswith("pds.exe") and cl[1] == "/s"
