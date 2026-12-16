"""Load the official Optitex ScriptBuilder schemas (.sbc).

Verified format (Optitex 25, read-only inspection of PDSCommands.sbc and
MarkerCommands.sbc):

    {"ApplicationName": "PDS" | "Marker",
     "Commands": [{"UserFriendlyName", "ToolTip", "TooltipImageFileName",
                   "TooltipImageContent", "Name", "Arguments", "IsResetAppData"}]}

    Argument: {"UserFriendlyName", "ToolTip", "Name", "SimpleType", "Values",
               "MinValue", "MaxValue", "IsAdvanced", "FileExtensions",
               "ShowOnlyIfValueIsTrue"}
    Value:    {"UserFriendlyName", "ToolTip", "Name"}

Quirks handled here, all seen in the real files:
- command and argument names carry stray spaces ("@CHANGESEAM ", "/FILE = ");
- some command names repeat with different arguments (they become variants
  "@CHANGESEAM" and "@CHANGESEAM#2");
- some Marker entries carry preset arguments in the name
  ("@NEST  /ALGORITHM = QUICK");
- positional arguments have a null or empty Name (@UNIT);
- TooltipImageContent holds large base64 images, which are dropped.
"""
from __future__ import annotations

import json
import re
import threading
from dataclasses import dataclass, field
from pathlib import Path

SIMPLE_TYPES = ("Values", "File", "DynamicFile", "Boolean", "Text", "Float", "Integer")


def _clean(text: str | None) -> str | None:
    if text is None:
        return None
    text = " ".join(str(text).split())
    return text or None


def normalize_arg_key(name: str | None) -> str:
    """'/FILE = ' -> '/FILE', '/DELETE= ' -> '/DELETE', None/'' -> '' (positional)."""
    if not name:
        return ""
    key = "".join(name.split()).rstrip("=")
    return key.upper()


def normalize_command_id(name: str) -> str:
    return " ".join(name.split()).upper()


@dataclass
class ValueSpec:
    name: str
    label: str | None
    tooltip: str | None

    def to_dict(self) -> dict:
        return {"name": self.name, "label": self.label, "tooltip": self.tooltip}


@dataclass
class ArgSpec:
    key: str
    raw_name: str | None
    label: str | None
    tooltip: str | None
    type: str
    values: list[ValueSpec]
    min_value: float | None
    max_value: float | None
    advanced: bool
    file_extensions: list[str]
    show_only_if_true: bool

    @property
    def positional(self) -> bool:
        return self.key == ""

    def to_dict(self) -> dict:
        return {
            "key": self.key or None,
            "raw_name": self.raw_name,
            "positional": self.positional,
            "label": self.label,
            "tooltip": self.tooltip,
            "type": self.type,
            "values": [v.to_dict() for v in self.values],
            "min_value": self.min_value,
            "max_value": self.max_value,
            "advanced": self.advanced,
            "file_extensions": self.file_extensions,
            "show_only_if_true": self.show_only_if_true,
        }


@dataclass
class CommandSpec:
    app: str
    id: str
    name: str
    keyword: str
    preset: str
    label: str | None
    tooltip: str | None
    resets_app_data: bool
    has_tooltip_image: bool
    args: list[ArgSpec] = field(default_factory=list)

    def arg(self, key: str) -> ArgSpec | None:
        k = normalize_arg_key(key)
        for a in self.args:
            if a.key == k:
                return a
        return None

    def summary(self) -> dict:
        return {
            "app": self.app,
            "id": self.id,
            "name": self.name,
            "label": self.label,
            "tooltip": self.tooltip,
            "arg_count": len(self.args),
        }

    def to_dict(self) -> dict:
        return {
            "app": self.app,
            "id": self.id,
            "name": self.name,
            "keyword": self.keyword,
            "preset": self.preset or None,
            "label": self.label,
            "tooltip": self.tooltip,
            "resets_app_data": self.resets_app_data,
            "has_tooltip_image": self.has_tooltip_image,
            "args": [a.to_dict() for a in self.args],
        }


def _num(v) -> float | None:
    return None if v is None else float(v)


def _parse_arg(raw: dict) -> ArgSpec:
    stype = raw.get("SimpleType") or "Text"
    if stype not in SIMPLE_TYPES:
        raise ValueError(f"Unknown SimpleType {stype!r}")
    values = [
        ValueSpec(
            name=(v.get("Name") or "").strip(),
            label=_clean(v.get("UserFriendlyName")),
            tooltip=_clean(v.get("ToolTip")),
        )
        for v in raw.get("Values") or []
    ]
    return ArgSpec(
        key=normalize_arg_key(raw.get("Name")),
        raw_name=raw.get("Name"),
        label=_clean(raw.get("UserFriendlyName")),
        tooltip=_clean(raw.get("ToolTip")),
        type=stype,
        values=values,
        min_value=_num(raw.get("MinValue")),
        max_value=_num(raw.get("MaxValue")),
        advanced=bool(raw.get("IsAdvanced")),
        file_extensions=[str(e).strip().upper() for e in raw.get("FileExtensions") or []],
        show_only_if_true=bool(raw.get("ShowOnlyIfValueIsTrue")),
    )


@dataclass
class AppSchema:
    app: str
    path: Path
    commands: list[CommandSpec]

    def find(self, command: str) -> list[CommandSpec]:
        """Exact id first ('@CHANGESEAM#2'), else every variant of a name/keyword."""
        cid = normalize_command_id(command)
        if "#" in cid:
            return [c for c in self.commands if c.id.upper() == cid]
        by_name = [c for c in self.commands if normalize_command_id(c.name) == cid]
        if by_name:
            return by_name
        return [c for c in self.commands if c.keyword.upper() == cid and not c.preset]


def load_sbc(path: Path) -> AppSchema:
    data = json.loads(Path(path).read_text(encoding="utf-8-sig"))
    if not isinstance(data, dict) or "Commands" not in data:
        raise ValueError(f"{path} is not a ScriptBuilder .sbc file")
    app = str(data.get("ApplicationName") or "").strip()
    commands: list[CommandSpec] = []
    seen: dict[str, int] = {}
    for raw in data["Commands"]:
        name = " ".join(str(raw.get("Name") or "").split())
        if not name.startswith("@"):
            raise ValueError(f"Command name {name!r} does not start with '@'")
        keyword, _, preset = name.partition(" ")
        base_id = name
        seen[base_id] = seen.get(base_id, 0) + 1
        cid = base_id if seen[base_id] == 1 else f"{base_id}#{seen[base_id]}"
        commands.append(
            CommandSpec(
                app=app,
                id=cid,
                name=name,
                keyword=keyword,
                preset=preset.strip(),
                label=_clean(raw.get("UserFriendlyName")),
                tooltip=_clean(raw.get("ToolTip")),
                resets_app_data=bool(raw.get("IsResetAppData")),
                has_tooltip_image=bool(raw.get("TooltipImageContent")),
                args=[_parse_arg(a) for a in raw.get("Arguments") or []],
            )
        )
    return AppSchema(app=app, path=Path(path), commands=commands)


_WORD = re.compile(r"[\w@/]+", re.UNICODE)


class SchemaCatalog:
    """Both schemas, cached and reloaded when a file's mtime changes."""

    def __init__(self, pds_path: Path, marker_path: Path):
        self.paths = {"PDS": Path(pds_path), "Marker": Path(marker_path)}
        self._cache: dict[str, tuple[float, AppSchema]] = {}
        self._errors: dict[str, str] = {}
        self._lock = threading.Lock()

    def get(self, app: str) -> AppSchema | None:
        app = canonical_app(app)
        path = self.paths[app]
        with self._lock:
            try:
                mtime = path.stat().st_mtime
            except OSError as exc:
                self._errors[app] = f"{path}: {exc.strerror or exc}"
                self._cache.pop(app, None)
                return None
            cached = self._cache.get(app)
            if cached and cached[0] == mtime:
                return cached[1]
            try:
                schema = load_sbc(path)
            except (ValueError, json.JSONDecodeError, OSError) as exc:
                self._errors[app] = f"{path}: {exc}"
                return None
            self._errors.pop(app, None)
            self._cache[app] = (mtime, schema)
            return schema

    def error(self, app: str) -> str | None:
        return self._errors.get(canonical_app(app))

    def apps(self, app: str | None = None) -> list[AppSchema]:
        names = [canonical_app(app)] if app else ["PDS", "Marker"]
        return [s for s in (self.get(n) for n in names) if s is not None]

    def status(self) -> dict:
        out = {}
        for app in ("PDS", "Marker"):
            s = self.get(app)
            out[app] = {
                "path": str(self.paths[app]),
                "loaded": s is not None,
                "command_count": len(s.commands) if s else 0,
                "argument_count": sum(len(c.args) for c in s.commands) if s else 0,
                "error": self.error(app),
            }
        return out

    def search(self, query: str, app: str | None = None, limit: int = 20) -> list[dict]:
        terms = [t.upper() for t in _WORD.findall(query or "")]
        results = []
        for schema in self.apps(app):
            for cmd in schema.commands:
                score = _score(cmd, terms)
                if score > 0 or not terms:
                    results.append((score, cmd))
        results.sort(key=lambda r: (-r[0], r[1].app, r[1].id))
        return [dict(c.summary(), score=s) for s, c in results[: max(1, limit)]]


def canonical_app(app: str) -> str:
    a = (app or "").strip().lower()
    if a in ("pds", "pattern", "pds.exe"):
        return "PDS"
    if a in ("marker", "mark", "mark.exe", "mrk"):
        return "Marker"
    raise ValueError(f"Unknown Optitex application {app!r}; use 'PDS' or 'Marker'")


def _score(cmd: CommandSpec, terms: list[str]) -> int:
    if not terms:
        return 0
    name = cmd.name.upper()
    label = (cmd.label or "").upper()
    tip = (cmd.tooltip or "").upper()
    arg_text = " ".join(
        f"{a.key} {a.label or ''} {a.tooltip or ''} " + " ".join(v.name for v in a.values)
        for a in cmd.args
    ).upper()
    score = 0
    for t in terms:
        bare = t.lstrip("@")
        if name == t or cmd.keyword.upper() == t or cmd.keyword.upper() == "@" + bare:
            score += 50
        elif bare and bare in name:
            score += 20
        if bare and bare in label:
            score += 10
        if bare and bare in tip:
            score += 4
        if bare and bare in arg_text:
            score += 2
    return score
