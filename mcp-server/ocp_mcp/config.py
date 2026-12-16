"""Locate Optitex 25 files.

Every path can be overridden with an environment variable. When a variable is
not set, the default Optitex 25 install locations are used. Nothing here
writes to the Optitex folders: they are only read.
"""
from __future__ import annotations

import os
from dataclasses import dataclass
from pathlib import Path

DEFAULT_APP_DIR = r"C:\Program Files\Optitex\Optitex 25\App"
DEFAULT_CONVERTERS_DIR = r"C:\Program Files\Optitex\Optitex 25\Converters"
DEFAULT_SBC_DIR = r"C:\Users\Public\Optitex\Optitex 25\ScriptBuilder"

# Where generated .btf scripts and run logs go. Defaults to <repo>/runtime so
# that development never writes outside the project folder.
DEFAULT_WORK_DIR = Path(__file__).resolve().parents[2] / "runtime"

APP_EXECUTABLES = (
    "shell.exe",
    "PDS.exe",
    "Mark.exe",
    "ConversionTool.exe",
    "OptiExtract.exe",
    "AutoNesterLM.exe",
)
CONVERTER_EXECUTABLES = (
    "PdsExport.exe",
    "Converter1.exe",
    "Converter2.exe",
    "Converter3.exe",
    "Converter4.exe",
    "Converter5.exe",
)

RUNNERS = ("auto", "app", "shell")


def _env_path(name: str, default: str | Path) -> Path:
    value = os.environ.get(name, "").strip()
    return Path(value) if value else Path(default)


@dataclass(frozen=True)
class OptitexConfig:
    app_dir: Path
    converters_dir: Path
    sbc_dir: Path
    work_dir: Path
    pds_exe: Path
    marker_exe: Path
    shell_exe: Path
    # "auto"/"app": run with PDS.exe /s or Mark.exe /s (documented silent mode).
    # "shell": run with shell.exe and shell_args_template.
    runner: str = "auto"
    # Arguments passed to shell.exe; "{script}" is replaced by the .btf path.
    shell_args_template: str = "{script}"
    default_timeout_s: float = 300.0

    @property
    def pds_sbc(self) -> Path:
        return self.sbc_dir / "PDSCommands.sbc"

    @property
    def marker_sbc(self) -> Path:
        return self.sbc_dir / "MarkerCommands.sbc"

    def to_dict(self) -> dict:
        return {
            "app_dir": str(self.app_dir),
            "converters_dir": str(self.converters_dir),
            "sbc_dir": str(self.sbc_dir),
            "work_dir": str(self.work_dir),
            "pds_exe": str(self.pds_exe),
            "marker_exe": str(self.marker_exe),
            "shell_exe": str(self.shell_exe),
            "pds_sbc": str(self.pds_sbc),
            "marker_sbc": str(self.marker_sbc),
            "runner": self.runner,
            "shell_args_template": self.shell_args_template,
            "default_timeout_s": self.default_timeout_s,
        }


def load_config() -> OptitexConfig:
    app_dir = _env_path("OPTITEX_APP_DIR", DEFAULT_APP_DIR)
    runner = os.environ.get("OPTITEX_RUNNER", "auto").strip().lower() or "auto"
    if runner not in RUNNERS:
        runner = "auto"
    try:
        timeout = float(os.environ.get("OPTITEX_TIMEOUT_S", "300"))
    except ValueError:
        timeout = 300.0
    return OptitexConfig(
        app_dir=app_dir,
        converters_dir=_env_path("OPTITEX_CONVERTERS_DIR", DEFAULT_CONVERTERS_DIR),
        sbc_dir=_env_path("OPTITEX_SBC_DIR", DEFAULT_SBC_DIR),
        work_dir=_env_path("OCP_WORK_DIR", DEFAULT_WORK_DIR),
        pds_exe=_env_path("OPTITEX_PDS_EXE", app_dir / "PDS.exe"),
        marker_exe=_env_path("OPTITEX_MARKER_EXE", app_dir / "Mark.exe"),
        shell_exe=_env_path("OPTITEX_SHELL_EXE", app_dir / "shell.exe"),
        runner=runner,
        shell_args_template=os.environ.get("OPTITEX_SHELL_ARGS", "{script}") or "{script}",
        default_timeout_s=max(1.0, timeout),
    )
