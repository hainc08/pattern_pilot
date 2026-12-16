"""Entry point for the packaged MCP server (PyInstaller builds ocp-mcp.exe from this)."""
from ocp_mcp.server import main

if __name__ == "__main__":
    main()
