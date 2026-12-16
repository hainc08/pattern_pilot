"""Run a validated batch script with an Optitex 25 executable.

Default runner ("auto"/"app"): the target app's documented silent batch
mode, e.g. `Mark.exe /s "C:\\...\\script.btf"` or `PDS.exe /s "..."`.
Optional runner ("shell"): `shell.exe` with OPTITEX_SHELL_ARGS, where
"{script}" stands for the .btf path.

dry_run=True (the default) writes nothing and starts nothing: it returns the
script text and the exact command line that a real run would use.
"""
from __future__ import annotations

import datetime as _dt
import os
import re
import shlex
import subprocess
import time
from pathlib import Path

from .batch import BuiltScript
from .config import OptitexConfig

MAX_OUTPUT_CHARS = 20000
# Commands whose /FILE is written by Optitex, and the ones whose /FILE is read.
_WRITES = ("@SAVE", "@EXPORT", "@REPORT")
_READS = ("@OPEN", "@MERGE", "@IMPORT")
_FILE_ARG = re.compile(r"\s/FILE\s*=\s*(.+?)(?=\s/[A-Z]|$)", re.I)

# Shown when Optitex exits with an error at once: in testing, PDS.exe /s
# exited with code 1 within seconds on a machine where Optitex had no license.
LICENSE_HINT = (
    "Optitex stopped right away without a result. The most common cause is that Optitex is not "
    "activated (no license) on this computer: open PDS once by hand and check it starts normally."
)
QUICK_FAIL_S = 60.0


def _file_args(built: BuiltScript, commands: tuple[str, ...]) -> list[Path]:
    out = []
    for line in built.lines:
        if line.split(" ", 1)[0].upper() in commands:
            m = _FILE_ARG.search(line)
            if m:
                out.append(Path(m.group(1).strip().strip('"')))
    return out


def output_conflicts(built: BuiltScript) -> list[str]:
    """Reasons a real run would overwrite a file: an output that already exists or is an input."""
    reads = {p.resolve() for p in _file_args(built, _READS)}
    problems = []
    for target in _file_args(built, _WRITES):
        if target.resolve() in reads:
            problems.append(f"{target} is also opened by this script; save under a new name")
        elif target.exists():
            problems.append(f"{target} already exists; choose a new file name")
    return problems


def build_command_line(cfg: OptitexConfig, app: str, script_path: Path, runner: str | None = None) -> list[str]:
    runner = (runner or cfg.runner or "auto").lower()
    if runner == "shell":
        args = shlex.split(cfg.shell_args_template, posix=False)
        filled = [a.replace("{script}", str(script_path)) for a in args]
        if not any("{script}" in a for a in args):
            filled.append(str(script_path))
        return [str(cfg.shell_exe), *[a.strip('"') for a in filled]]
    exe = cfg.pds_exe if app == "PDS" else cfg.marker_exe
    return [str(exe), "/s", str(script_path)]


def _trim(text: str) -> str:
    if len(text) <= MAX_OUTPUT_CHARS:
        return text
    return text[:MAX_OUTPUT_CHARS] + f"\n... [{len(text) - MAX_OUTPUT_CHARS} more characters cut]"


def run_script(
    cfg: OptitexConfig,
    built: BuiltScript,
    dry_run: bool = True,
    timeout_s: float | None = None,
    runner: str | None = None,
) -> dict:
    if not built.valid:
        return {"ok": False, "dry_run": dry_run, "error": "script is not valid", "validation": built.to_dict()}

    stamp = _dt.datetime.now().strftime("%Y%m%d-%H%M%S")
    scripts_dir = cfg.work_dir / "scripts"
    script_path = scripts_dir / f"{stamp}-{built.app}-{built.script_id}.btf"
    log_path = cfg.work_dir / "logs" / f"{stamp}-{built.app}-{built.script_id}.log"
    cmdline = build_command_line(cfg, built.app, script_path, runner)
    timeout = float(timeout_s or cfg.default_timeout_s)
    base = {
        "app": built.app,
        "script_id": built.script_id,
        "script_text": built.text,
        "script_path": str(script_path),
        "command_line": cmdline,
        "runner": (runner or cfg.runner),
        "timeout_s": timeout,
        "warnings": built.warnings,
    }
    if dry_run:
        return {"ok": True, "dry_run": True, "executed": False, **base,
                "note": "Dry run: no file written and no process started."}

    conflicts = output_conflicts(built)
    if conflicts:
        return {"ok": False, "dry_run": False, "executed": False, **base,
                "error": "this run would overwrite files: " + "; ".join(conflicts)}

    exe = Path(cmdline[0])
    if not exe.is_file():
        return {"ok": False, "dry_run": False, "executed": False, **base, "error": f"executable not found: {exe}"}

    # Optitex is a Windows ANSI program: write the script in the system ANSI
    # code page and refuse characters it cannot hold rather than mangle them.
    encoding = "mbcs" if os.name == "nt" else "utf-8"
    try:
        data = built.text.encode(encoding, errors="strict")
    except UnicodeEncodeError as exc:
        return {"ok": False, "dry_run": False, "executed": False, **base,
                "error": f"script has characters the Windows code page cannot hold: {exc}"}
    scripts_dir.mkdir(parents=True, exist_ok=True)
    log_path.parent.mkdir(parents=True, exist_ok=True)
    script_path.write_bytes(data)

    started = time.monotonic()
    timed_out = False
    try:
        proc = subprocess.run(
            cmdline,
            capture_output=True,
            text=True,
            errors="replace",
            timeout=timeout,
            cwd=str(scripts_dir),
        )
        rc, out, err = proc.returncode, proc.stdout or "", proc.stderr or ""
    except subprocess.TimeoutExpired as exc:
        timed_out = True
        rc = None
        out = exc.stdout.decode(errors="replace") if isinstance(exc.stdout, bytes) else (exc.stdout or "")
        err = exc.stderr.decode(errors="replace") if isinstance(exc.stderr, bytes) else (exc.stderr or "")
    except OSError as exc:
        return {"ok": False, "dry_run": False, "executed": False, **base, "error": f"could not start: {exc}"}
    elapsed = round(time.monotonic() - started, 3)

    log_path.write_text(
        f"command: {cmdline}\nreturn_code: {rc}\ntimed_out: {timed_out}\nelapsed_s: {elapsed}\n"
        f"--- script ---\n{built.text}\n--- stdout ---\n{out}\n--- stderr ---\n{err}\n",
        encoding="utf-8",
    )
    ok = (rc == 0) and not timed_out
    hint = LICENSE_HINT if (not ok and not timed_out and elapsed < QUICK_FAIL_S) else None
    return {
        "ok": ok,
        "hint": hint,
        "dry_run": False,
        "executed": True,
        **base,
        "return_code": rc,
        "timed_out": timed_out,
        "elapsed_s": elapsed,
        "stdout": _trim(out),
        "stderr": _trim(err),
        "log_path": str(log_path),
    }
