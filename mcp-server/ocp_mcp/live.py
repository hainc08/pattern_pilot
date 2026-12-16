"""Live UI engine: find and drive open Optitex 25 PDS / Marker windows.

Listing uses psutil plus the Win32 EnumWindows API (fast, read-only).
Inspection and actions use pywinauto (UI Automation backend), imported only
when needed. Every action that sends input needs confirm=True; without it the
call only returns a preview of what would happen.
"""
from __future__ import annotations

import ctypes
import os
import re
import time
from ctypes import wintypes
from pathlib import Path

import psutil

PROCESS_APPS = {"pds.exe": "PDS", "mark.exe": "Marker"}
OPEN_EXTENSIONS = {
    "PDS": {".pds", ".dsn", ".cus"},
    "Marker": {".mrk", ".dsp", ".mrkml"},
}
# One key with optional modifiers, pywinauto send_keys syntax:
# ^ = Ctrl, % = Alt, + = Shift. e.g. "^s", "^+s", "{F5}", "%{F4}" is refused.
_SHORTCUT = re.compile(r"^[\^%+]{0,3}(\{(F([1-9]|1[0-2])|ENTER|ESC|TAB|DEL|HOME|END|PGUP|PGDN|UP|DOWN|LEFT|RIGHT)\}|[A-Za-z0-9])$")
_BLOCKED_SHORTCUTS = {"%{F4}"}

LIVE_ACTIONS = ("focus", "open_file", "shortcut", "menu")


def optitex_processes() -> list[dict]:
    procs = []
    for p in psutil.process_iter(["pid", "name", "exe"]):
        name = (p.info.get("name") or "").lower()
        if name in PROCESS_APPS:
            procs.append({"pid": p.info["pid"], "name": p.info["name"], "app": PROCESS_APPS[name],
                          "exe": p.info.get("exe")})
    return procs


def _enum_windows(pids: set[int]) -> list[dict]:
    if os.name != "nt" or not pids:
        return []
    user32 = ctypes.windll.user32
    out: list[dict] = []
    proto = ctypes.WINFUNCTYPE(wintypes.BOOL, wintypes.HWND, wintypes.LPARAM)

    def cb(hwnd, _lparam):
        if not user32.IsWindowVisible(hwnd):
            return True
        pid = wintypes.DWORD()
        user32.GetWindowThreadProcessId(hwnd, ctypes.byref(pid))
        if pid.value not in pids:
            return True
        length = user32.GetWindowTextLengthW(hwnd)
        buf = ctypes.create_unicode_buffer(length + 1)
        user32.GetWindowTextW(hwnd, buf, length + 1)
        if not buf.value:
            return True
        out.append({"handle": int(hwnd), "title": buf.value, "pid": pid.value,
                    "minimized": bool(user32.IsIconic(hwnd)),
                    "foreground": int(user32.GetForegroundWindow() or 0) == int(hwnd)})
        return True

    user32.EnumWindows(proto(cb), 0)
    return out


def list_windows() -> list[dict]:
    procs = optitex_processes()
    by_pid = {p["pid"]: p for p in procs}
    wins = _enum_windows(set(by_pid))
    for w in wins:
        w["app"] = by_pid[w["pid"]]["app"]
        w["process"] = by_pid[w["pid"]]["name"]
    return wins


def _get_window(handle: int):
    known = {w["handle"] for w in list_windows()}
    if int(handle) not in known:
        raise ValueError(f"window {handle} is not an open PDS/Marker window; call list first")
    from pywinauto import Desktop  # imported lazily: it loads COM

    return Desktop(backend="uia").window(handle=int(handle))


def _describe(ctrl) -> dict:
    info = ctrl.element_info
    r = info.rectangle
    return {
        "control_type": info.control_type,
        "name": info.name,
        "automation_id": info.automation_id,
        "class_name": info.class_name,
        "enabled": info.enabled,
        "rect": [r.left, r.top, r.right, r.bottom] if r else None,
    }


def inspect_window(handle: int, max_depth: int = 3, max_controls: int = 300) -> dict:
    win = _get_window(handle)
    wrapper = win.wrapper_object()
    count = 0

    def walk(ctrl, depth):
        nonlocal count
        node = _describe(ctrl)
        count += 1
        if depth < max_depth:
            kids = []
            for child in ctrl.children():
                if count >= max_controls:
                    node["truncated"] = True
                    break
                kids.append(walk(child, depth + 1))
            if kids:
                node["children"] = kids
        return node

    tree = walk(wrapper, 0)
    return {"handle": int(handle), "control_count": count, "tree": tree}


def focus_window(handle: int) -> dict:
    win = _get_window(handle)
    w = win.wrapper_object()
    if w.is_minimized():
        w.restore()
    w.set_focus()
    return {"focused": True, "handle": int(handle)}


def plan_action(action: str, handle: int, params: dict) -> dict:
    """Validate an action and describe it, without touching the UI."""
    action = (action or "").strip().lower()
    if action not in LIVE_ACTIONS:
        raise ValueError(f"unknown action {action!r}; allowed: {', '.join(LIVE_ACTIONS)}")
    wins = {w["handle"]: w for w in list_windows()}
    win = wins.get(int(handle)) if handle is not None else None
    if win is None:
        raise ValueError(f"window {handle} is not an open PDS/Marker window")
    plan = {"action": action, "handle": int(handle), "window_title": win["title"], "app": win["app"]}
    if action == "focus":
        plan["description"] = f"Bring '{win['title']}' to the front."
    elif action == "open_file":
        path = str(params.get("path") or "").strip()
        p = Path(path)
        if not path or not p.is_absolute():
            raise ValueError("open_file needs an absolute 'path'")
        if p.suffix.lower() not in OPEN_EXTENSIONS[win["app"]]:
            raise ValueError(f"{win['app']} opens {sorted(OPEN_EXTENSIONS[win['app']])}, not {p.suffix}")
        if not p.is_file():
            raise ValueError(f"file not found: {path}")
        plan["path"] = str(p)
        plan["description"] = f"Press Ctrl+O in '{win['title']}', type the path and press Enter."
    elif action == "shortcut":
        keys = str(params.get("keys") or "").strip()
        if not _SHORTCUT.match(keys) or keys.upper() in _BLOCKED_SHORTCUTS:
            raise ValueError("shortcut must be one key with optional ^ % + modifiers, e.g. '^s' or '{F5}'")
        plan["keys"] = keys
        plan["description"] = f"Send the keys {keys} to '{win['title']}'."
    elif action == "menu":
        path = str(params.get("menu_path") or "").strip()
        if not path or len(path) > 200 or any(ch in path for ch in "\r\n"):
            raise ValueError("menu needs 'menu_path' like 'File->Save'")
        plan["menu_path"] = path
        plan["description"] = f"Select the menu item {path} in '{win['title']}'."
    return plan


def perform_action(plan: dict) -> dict:
    from pywinauto import keyboard

    handle = plan["handle"]
    focus_window(handle)
    action = plan["action"]
    if action == "focus":
        return {"done": True, **plan}
    if action == "shortcut":
        keyboard.send_keys(plan["keys"], pause=0.05)
        return {"done": True, **plan}
    if action == "menu":
        from pywinauto import Application

        app = Application(backend="win32").connect(handle=handle)
        app.window(handle=handle).menu_select(plan["menu_path"])
        return {"done": True, **plan}
    if action == "open_file":
        keyboard.send_keys("^o", pause=0.05)
        time.sleep(1.0)
        from pywinauto import Application

        pid = next(w["pid"] for w in list_windows() if w["handle"] == handle)
        app = Application(backend="win32").connect(process=pid)
        dlg = app.window(class_name="#32770")
        dlg.wait("visible", timeout=10)
        edit = dlg.child_window(class_name="Edit", found_index=0)
        edit.set_edit_text(plan["path"])
        keyboard.send_keys("{ENTER}", pause=0.05)
        return {"done": True, **plan}
    raise ValueError(f"unknown action {action}")
