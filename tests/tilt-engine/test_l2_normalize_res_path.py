# Copyright (c) 2026 Flisk Landscape contributors
# SPDX-License-Identifier: MIT
"""
normalize_res_path in runtime/engine/topologies/platform/docker/layers/l2_dependency_layers.star.

On native Windows the function must turn a drive-letter path into a project-relative path with os.path.relpath,
because python3 is often only a Store alias there. The branch is forced with FLISK_DISCOVERY_PORTABLE=1 so it can run
on any OS. Off Windows and without the override, the POSIX path (python3 realpath/relpath) must be unchanged.
"""

import json
import os
import shutil
import subprocess
from pathlib import Path

import pytest

pytestmark = pytest.mark.skipif(shutil.which("tilt") is None, reason="tilt CLI not installed")

RUNTIME = Path(__file__).resolve().parents[2] / "runtime"

BODY = """
load('@RT/engine/topologies/platform/docker/layers/l2_dependency_layers.star', 'normalize_res_path')
fail('RESULT' + encode_json({'drive': normalize_res_path('C:/work/proj/svc'), 'rel': normalize_res_path('services/a'), 'empty': normalize_res_path('')}))
"""


def _run(tmp_path: Path, portable: bool, project_root: str = "") -> dict:
    project = tmp_path / "proj"
    (project / ".flisk").mkdir(parents=True)
    (project / ".flisk" / "project.json").write_text(json.dumps({"project": {"name": "proj"}}))
    (project / "Tiltfile").write_text(BODY.replace("@RT", str(RUNTIME)))
    env = {**os.environ, "FLISK_PROJECT_ROOT": project_root or str(project)}
    env.pop("FLISK_DISCOVERY_PORTABLE", None)
    if portable:
        env["FLISK_DISCOVERY_PORTABLE"] = "1"
    proc = subprocess.run(
        ["tilt", "alpha", "tiltfile-result", "-f", str(project / "Tiltfile")],
        capture_output=True, text=True, timeout=180, cwd=project, env=env,
    )
    out = proc.stdout + proc.stderr
    assert "Error in fail: RESULT" in out, out[-3000:]
    return json.loads(out.split("Error in fail: RESULT", 1)[1].strip())


def test_drive_letter_path_is_made_project_relative_on_windows_branch(tmp_path):
    # Both inputs use Windows drive letters, as they would on native Windows; relpath then stays on one drive.
    result = _run(tmp_path, portable=True, project_root="C:/work/proj")
    assert result["drive"] == "svc"
    assert "\\" not in result["drive"]
    assert result["rel"] == "services/a"
    assert result["empty"] == ""


def test_posix_path_without_override_is_unchanged(tmp_path):
    # Without the override on a POSIX host, relative paths return as they are, exactly as before this change.
    result = _run(tmp_path, portable=False)
    assert result["rel"] == "services/a"
    assert result["empty"] == ""
