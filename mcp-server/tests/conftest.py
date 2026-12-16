from pathlib import Path

import pytest

from ocp_mcp.config import load_config
from ocp_mcp.sbc import SchemaCatalog

# pyproject's --basetemp points into <repo>/runtime, which git does not track:
# make sure it exists on a fresh clone.
(Path(__file__).resolve().parents[2] / "runtime").mkdir(exist_ok=True)


@pytest.fixture(scope="session")
def config():
    return load_config()


@pytest.fixture(scope="session")
def catalog(config):
    cat = SchemaCatalog(config.pds_sbc, config.marker_sbc)
    if not (config.pds_sbc.is_file() and config.marker_sbc.is_file()):
        pytest.fail(f"Optitex .sbc schemas not found in {config.sbc_dir}; set OPTITEX_SBC_DIR")
    return cat
