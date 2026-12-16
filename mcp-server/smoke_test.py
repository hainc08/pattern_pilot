"""Stdio MCP smoke test: start the server, list tools, call two tools, print JSON.

Run:  .venv\\Scripts\\python.exe smoke_test.py
      .venv\\Scripts\\python.exe smoke_test.py --server build\\dist\\ocp-mcp\\ocp-mcp.exe   (packaged server)
"""
import asyncio
import json
import sys
from pathlib import Path

from mcp import ClientSession
from mcp.client.stdio import StdioServerParameters, stdio_client


async def main() -> int:
    root = Path(__file__).resolve().parent
    if "--server" in sys.argv:
        exe = Path(sys.argv[sys.argv.index("--server") + 1]).resolve()
        params = StdioServerParameters(command=str(exe), args=[], cwd=str(exe.parent))
    else:
        params = StdioServerParameters(command=sys.executable, args=["-m", "ocp_mcp"], cwd=str(root))
    async with stdio_client(params) as (r, w):
        async with ClientSession(r, w) as s:
            await s.initialize()
            tools = await s.list_tools()
            env = json.loads((await s.call_tool("check_optitex_environment", {})).content[0].text)
            found = json.loads(
                (await s.call_tool("search_optitex_commands", {"query": "nest", "limit": 3})).content[0].text
            )
    report = {
        "tools": [t.name for t in tools.tools],
        "environment": {
            "ready": env["ready"],
            "binaries": env["binaries"],
            "schemas": {k: {"loaded": v["loaded"], "commands": v["command_count"]} for k, v in env["schemas"].items()},
            "open_windows": [(w["app"], w["title"]) for w in env["windows"]],
        },
        "search_nest": [(r["app"], r["id"], r["label"]) for r in found["results"]],
    }
    print(json.dumps(report, indent=2, ensure_ascii=False))
    return 0 if env["ok"] and found["ok"] else 1


if __name__ == "__main__":
    sys.exit(asyncio.run(main()))
