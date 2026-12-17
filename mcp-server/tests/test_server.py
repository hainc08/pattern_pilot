"""MCP tool registration, in-process calls and a real stdio round trip."""
import asyncio
import json
import sys
from pathlib import Path

import pytest

from ocp_mcp import server

EXPECTED_TOOLS = {
    "check_optitex_environment",
    "search_optitex_commands",
    "get_command_schema",
    "build_batch_script",
    "run_optitex_batch",
    "optitex_live_window",
    "optitex_live_action",
    "read_pattern_info",
    "make_pattern_variant",
    "add_motif_to_dxf",
    "compare_patterns",
    "resize_pattern",
}


def call(name, args=None):
    res = asyncio.run(server.mcp.call_tool(name, args or {}))
    assert not getattr(res, "is_error", False), res
    return json.loads(res.content[0].text)


def test_tools_registered():
    tools = asyncio.run(server.mcp.list_tools())
    assert {t.name for t in tools} == EXPECTED_TOOLS
    by_name = {t.name: t for t in tools}
    assert by_name["search_optitex_commands"].annotations.read_only_hint is True
    assert by_name["run_optitex_batch"].annotations.destructive_hint is True


def test_check_environment():
    out = call("check_optitex_environment")
    assert out["ok"]
    assert out["schemas"]["PDS"]["loaded"] and out["schemas"]["Marker"]["loaded"]
    assert out["schemas"]["PDS"]["command_count"] > 0
    assert isinstance(out["windows"], list)


def test_search_and_schema():
    out = call("search_optitex_commands", {"query": "save", "app": "PDS"})
    assert out["ok"] and out["results"][0]["id"] == "@SAVE"
    sch = call("get_command_schema", {"command": "@SAVE", "app": "PDS"})
    keys = [a["key"] for a in sch["variants"][0]["args"]]
    assert keys == ["/FILE", "/FORMAT", "/XML", "/SEP"]
    bad = call("get_command_schema", {"command": "@NOPE", "app": "PDS"})
    assert bad["ok"] is False


def test_build_then_dry_run():
    built = call("build_batch_script", {"app": "PDS", "steps": [
        {"command": "@OPEN", "args": {"/FILE": r"C:\p\a.pds"}}]})
    assert built["ok"] and built["script_id"]
    run = call("run_optitex_batch", {"script_id": built["script_id"]})
    assert run["dry_run"] is True and run["executed"] is False
    assert run["script_text"].startswith("@OPEN /FILE=")


def test_run_defaults_to_dry_run_with_steps():
    run = call("run_optitex_batch", {"app": "Marker", "steps": [{"command": "@EXIT"}]})
    assert run["ok"] and run["dry_run"] and not run["executed"]


def test_live_action_needs_valid_window():
    out = call("optitex_live_action", {"action": "shortcut", "handle": 1, "keys": "^s"})
    assert out["ok"] is False and "not an open PDS/Marker window" in out["error"]
    out = call("optitex_live_action", {"action": "format_disk", "handle": 1})
    assert out["ok"] is False


def test_live_window_list():
    out = call("optitex_live_window", {"action": "list"})
    assert out["ok"] and isinstance(out["windows"], list)


def test_stdio_smoke():
    """Start the server as a subprocess and talk MCP over stdio."""
    from mcp import ClientSession
    from mcp.client.stdio import StdioServerParameters, stdio_client

    root = Path(__file__).resolve().parents[1]

    async def run():
        params = StdioServerParameters(command=sys.executable, args=["-m", "ocp_mcp"], cwd=str(root))
        async with stdio_client(params) as (r, w):
            async with ClientSession(r, w) as s:
                await s.initialize()
                tools = await s.list_tools()
                env = await s.call_tool("check_optitex_environment", {})
                found = await s.call_tool("search_optitex_commands", {"query": "open"})
                return tools, env, found

    tools, env, found = asyncio.run(asyncio.wait_for(run(), 60))
    assert {t.name for t in tools.tools} == EXPECTED_TOOLS
    assert json.loads(env.content[0].text)["ok"] is True
    assert json.loads(found.content[0].text)["count"] > 0
