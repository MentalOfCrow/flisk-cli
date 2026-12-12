# Copyright (c) 2026 Flisk Landscape contributors
# SPDX-License-Identifier: MIT
"""
Ratchet: every engine `local()` / `local_resource()` call must have a Windows path, or be counted below.

On native Windows, Tilt runs `local()` strings through `cmd /S /C`, so a POSIX command (`sh -c`, `test -f`,
`mkdir -p`, `date +%s`) fails there. A call has a Windows path when its arguments mention `cmd_bat`,
`command_bat`, `serve_cmd_bat` or `IS_NATIVE_WINDOWS`. The call sites that still lack one are pinned per file in
UNBRANCHED below. The counts may only go down: a new unbranched call fails the test, and so does a converted call
that leaves its pin too high, so the pin is tightened in the same change.

This check is static. It parses the Starlark text and does not run Tilt, so it runs on every OS, including the
Windows CI. It does not show that the Windows branches work; see docs/design/adr-native-windows-engine-portability.md.
"""

import re
from pathlib import Path

import pytest

REPO = Path(__file__).resolve().parents[2]
SCAN_ROOTS = [REPO / "runtime" / "engine", REPO / "runtime" / "discovery"]

# Per file (repo-relative): how many call sites still have no Windows path. Keep this in step with the code.
UNBRANCHED = {
    "runtime/discovery/deterministic.star": 3,
    "runtime/discovery/discovery_orchestrator.star": 1,
    "runtime/discovery/json_manifest_scanner.star": 2,
    "runtime/discovery/libraries.star": 1,
    "runtime/discovery/manifest/normalize.star": 1,
    "runtime/discovery/native_windows.star": 4,
    "runtime/discovery/registry.star": 3,
    "runtime/discovery/resource_snapshot.star": 1,
    "runtime/engine/topologies/platform/docker/layers/l2_dependency_layers.star": 1,
    "runtime/engine/topologies/tilt/common/utils_deterministic.star": 3,
    "runtime/engine/topologies/tilt/resources/orchestrator/companion_resources.star": 1,
    "runtime/engine/topologies/tilt/resources/orchestrator/generators/manifest_resource.star": 5,
    # Not wired into the generated Tiltfile yet (see the decision doc, G1 progress).
    "runtime/engine/topologies/tilt/resources/watchers.star": 5,
}

CALL = re.compile(r"\b(local_resource|local)\(")
WINDOWS_MARK = re.compile(r"cmd_bat|command_bat|serve_cmd_bat|IS_NATIVE_WINDOWS")


def _call_body(src: str, open_paren: int) -> str:
    """The text between the call's parentheses, skipping string literals."""
    depth = 0
    j = open_paren
    while j < len(src):
        c = src[j]
        if c in "\"'":
            j += 1
            while j < len(src) and src[j] != c:
                j += 2 if src[j] == "\\" else 1
        elif c == "(":
            depth += 1
        elif c == ")":
            depth -= 1
            if depth == 0:
                return src[open_paren : j + 1]
        j += 1
    return src[open_paren:]


def unbranched_counts() -> dict:
    counts: dict = {}
    for root in SCAN_ROOTS:
        for path in sorted(root.rglob("*.star")):
            src = path.read_text(encoding="utf-8")
            rel = path.relative_to(REPO).as_posix()
            for match in CALL.finditer(src):
                line_start = src.rfind("\n", 0, match.start()) + 1
                if src[line_start : match.start()].lstrip().startswith("def "):
                    continue
                if WINDOWS_MARK.search(_call_body(src, match.end() - 1)):
                    continue
                counts[rel] = counts.get(rel, 0) + 1
    return counts


def test_unbranched_local_calls_do_not_grow():
    actual = unbranched_counts()
    grew = {f: (actual.get(f, 0), UNBRANCHED.get(f, 0)) for f in set(actual) | set(UNBRANCHED)
            if actual.get(f, 0) > UNBRANCHED.get(f, 0)}
    assert not grew, (
        "New engine local()/local_resource() calls have no Windows path (file: (actual, pinned)): "
        f"{grew}. Add cmd_bat/command_bat with a PowerShell body (runtime/engine/topologies/tilt/common/windows_scripts.star), "
        "or route the check through runtime/discovery/native_windows.star."
    )


def test_pins_are_tightened_when_calls_are_converted():
    actual = unbranched_counts()
    slack = {f: (actual.get(f, 0), pinned) for f, pinned in UNBRANCHED.items() if actual.get(f, 0) < pinned}
    assert not slack, (
        "Converted call sites: lower these pins in tests/tilt-engine/test_windows_variant_ratchet.py "
        f"(file: (actual, pinned)): {slack}"
    )


@pytest.mark.parametrize("call,has_windows_path", [
    ('local("sh -c \'test -f x\'")', False),
    ('local("x", command_bat="echo")', True),
    ('local_resource("n", cmd="a", cmd_bat="b")', True),
    ('local_resource("n", cmd="a (b) \\")\\"", serve_cmd_bat="c")', True),
    ('local("date +%s  # x)")', False),
])
def test_parser_classifies_calls(call, has_windows_path):
    open_paren = call.index("(")
    assert bool(WINDOWS_MARK.search(_call_body(call, open_paren))) is has_windows_path
