"""Build Optitex batch (.btf) scripts and validate them against the .sbc schemas.

A script is built from steps, never from free text, so every command and
argument written to the file exists in the official schema:

    {"command": "@OPEN", "args": {"/FILE": "C:\\\\patterns\\\\shirt.pds"}}

- "command" is a command name or variant id from the schema ("@CHANGESEAM#2").
- "args" maps argument keys ("/FILE", "/FILE=", "/FILE = " are all the same
  key) to values. A positional argument (@UNIT) uses the key "" or "_".

Line format written: '<command> /KEY=VALUE /KEY2=VALUE2', one command a line.
Booleans are written YES/NO (the form used in the schema itself, e.g.
"@OPEN /MERGE = YES"); a Boolean flagged ShowOnlyIfValueIsTrue is left out
when false.
"""
from __future__ import annotations

import hashlib
import math
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

from .sbc import AppSchema, ArgSpec, CommandSpec, SchemaCatalog, canonical_app

_TRUE = {"YES", "Y", "TRUE", "1", "ON"}
_FALSE = {"NO", "N", "FALSE", "0", "OFF"}


@dataclass
class StepResult:
    index: int
    command: str | None
    line: str | None
    errors: list[str] = field(default_factory=list)
    warnings: list[str] = field(default_factory=list)

    def to_dict(self) -> dict:
        return {
            "index": self.index,
            "command": self.command,
            "line": self.line,
            "errors": self.errors,
            "warnings": self.warnings,
        }


@dataclass
class BuiltScript:
    app: str
    lines: list[str]
    steps: list[StepResult]
    errors: list[str]
    warnings: list[str]

    @property
    def valid(self) -> bool:
        return not self.errors and all(not s.errors for s in self.steps)

    @property
    def text(self) -> str:
        return "\r\n".join(self.lines) + "\r\n" if self.lines else ""

    @property
    def script_id(self) -> str:
        return hashlib.sha256(f"{self.app}\n{self.text}".encode("utf-8")).hexdigest()[:16]

    def to_dict(self) -> dict:
        return {
            "valid": self.valid,
            "app": self.app,
            "script_id": self.script_id if self.valid else None,
            "script_text": self.text,
            "line_count": len(self.lines),
            "errors": self.errors,
            "warnings": self.warnings,
            "steps": [s.to_dict() for s in self.steps],
        }


def _as_text(value: Any) -> str:
    if isinstance(value, bool):
        return "YES" if value else "NO"
    if isinstance(value, float) and value.is_integer():
        return str(int(value))
    return str(value).strip()


def _check_text_safety(text: str, label: str, errors: list[str]) -> None:
    if any(ch in text for ch in "\r\n\x00"):
        errors.append(f"{label}: value may not contain line breaks")
    if " /" in text:
        errors.append(f"{label}: value may not contain ' /', which starts a new argument")


def _format_value(arg: ArgSpec, value: Any, label: str, errors: list[str], warnings: list[str]) -> str | None:
    """Return the text to write, None to leave the argument out."""
    t = arg.type
    if t == "Boolean":
        if isinstance(value, bool):
            flag = value
        else:
            s = _as_text(value).upper()
            if s in _TRUE:
                flag = True
            elif s in _FALSE:
                flag = False
            else:
                errors.append(f"{label}: expected YES/NO (boolean), got {value!r}")
                return None
        if arg.show_only_if_true and not flag:
            return None
        return "YES" if flag else "NO"

    if t in ("Integer", "Float"):
        if isinstance(value, bool):
            errors.append(f"{label}: expected a number, got a boolean")
            return None
        try:
            num = float(_as_text(value).replace(",", "."))
        except ValueError:
            errors.append(f"{label}: expected a number, got {value!r}")
            return None
        if not math.isfinite(num):
            errors.append(f"{label}: number must be finite")
            return None
        if t == "Integer" and not num.is_integer():
            errors.append(f"{label}: expected an integer, got {value!r}")
            return None
        if arg.min_value is not None and num < arg.min_value:
            errors.append(f"{label}: {num:g} is below the minimum {arg.min_value:g}")
        if arg.max_value is not None and num > arg.max_value:
            errors.append(f"{label}: {num:g} is above the maximum {arg.max_value:g}")
        return str(int(num)) if t == "Integer" or num.is_integer() else f"{num:g}"

    text = _as_text(value)
    _check_text_safety(text, label, errors)

    if t == "Values":
        wanted = text.upper()
        for v in arg.values:
            if v.name.upper() == wanted or (v.label and v.label.upper() == wanted):
                return v.name
        allowed = ", ".join(v.name for v in arg.values)
        errors.append(f"{label}: {text!r} is not one of: {allowed}")
        return None

    if not text:
        errors.append(f"{label}: value is empty")
        return None

    if t == "File":
        ext = Path(text).suffix.lstrip(".").upper()
        if arg.file_extensions and ext not in arg.file_extensions:
            errors.append(
                f"{label}: file extension .{ext or '?'} not allowed; expected one of "
                + ", ".join("." + e for e in arg.file_extensions)
            )
        elif not Path(text).is_absolute():
            warnings.append(f"{label}: path is not absolute: {text}")
        elif not Path(text).exists():
            warnings.append(f"{label}: file does not exist yet: {text}")
    elif t == "DynamicFile":
        if not Path(text).is_absolute():
            warnings.append(f"{label}: output path is not absolute: {text}")
    return text


def _resolve_command(schema: AppSchema, step: dict, res: StepResult) -> CommandSpec | None:
    name = str(step.get("command") or "").strip()
    if not name:
        res.errors.append("missing 'command'")
        return None
    matches = schema.find(name)
    if not matches:
        res.errors.append(f"unknown {schema.app} command {name!r} (not in {schema.path.name})")
        return None
    if len(matches) > 1:
        variant = step.get("variant")
        if variant is not None:
            pick = [m for m in matches if m.id.upper() == str(variant).upper()]
            if pick:
                return pick[0]
        ids = ", ".join(f"{m.id} ({m.label})" for m in matches)
        res.errors.append(f"{name!r} has several variants; use one of: {ids}")
        return None
    return matches[0]


def build_script(catalog: SchemaCatalog, app: str, steps: list[dict], append_exit: bool = False) -> BuiltScript:
    errors: list[str] = []
    try:
        app = canonical_app(app)
    except ValueError as exc:
        return BuiltScript(app=str(app), lines=[], steps=[], errors=[str(exc)], warnings=[])
    schema = catalog.get(app)
    if schema is None:
        return BuiltScript(
            app=app, lines=[], steps=[],
            errors=[f"{app} schema not available: {catalog.error(app)}"], warnings=[],
        )
    if not isinstance(steps, list) or not steps:
        errors.append("'steps' must be a non-empty list")
        steps = []

    results: list[StepResult] = []
    lines: list[str] = []
    for i, step in enumerate(steps):
        res = StepResult(index=i, command=None, line=None)
        results.append(res)
        if not isinstance(step, dict):
            res.errors.append("step must be an object with 'command' and 'args'")
            continue
        cmd = _resolve_command(schema, step, res)
        if cmd is None:
            continue
        res.command = cmd.id
        raw_args = step.get("args") or {}
        if not isinstance(raw_args, dict):
            res.errors.append("'args' must be an object")
            continue
        parts = [cmd.name]
        given = {}
        for k, v in raw_args.items():
            key = "" if str(k).strip() in ("", "_") else str(k)
            spec = cmd.arg(key)
            if spec is None:
                known = ", ".join(a.key or "<positional>" for a in cmd.args) or "none"
                res.errors.append(f"{cmd.id}: unknown argument {k!r}; known: {known}")
                continue
            if spec.key in given:
                res.errors.append(f"{cmd.id}: argument {spec.key or '<positional>'} given twice")
                continue
            given[spec.key] = (spec, v)
        # keep schema order
        for spec in cmd.args:
            if spec.key not in given:
                continue
            _, v = given[spec.key]
            label = f"{cmd.id} {spec.key or '<positional>'}"
            if v is None:
                continue
            text = _format_value(spec, v, label, res.errors, res.warnings)
            if text is None:
                continue
            parts.append(text if spec.positional else f"{spec.key}={text}")
        if not res.errors:
            res.line = " ".join(parts)
            lines.append(res.line)

    if append_exit and lines and not lines[-1].upper().startswith("@EXIT"):
        if schema.find("@EXIT"):
            lines.append("@EXIT")
    warnings = [w for r in results for w in r.warnings]
    return BuiltScript(app=app, lines=lines, steps=results, errors=errors, warnings=warnings)
