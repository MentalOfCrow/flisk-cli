# ADR: Native Windows engine portability, one call site at a time

**Status:** Proposed
**Date:** 2026-12-11
**Related:** [Maintainers' decision: native Windows runtime execution](native-windows-runtime-decision.md) (the gates G1–G6 are defined there), ADR: Customer growth and the local-only scope (not in this repository)

## Context

The maintainers' decision keeps `flisk up` on native Windows refused for container stacks. It asks for evidence on G1–G6 before that changes. The stated blocker is the engine, not the CLI: `runtime/` Starlark runs POSIX commands (`sh -c`, `test -f`, `mkdir -p`, `date +%s`) through `local()` and `local_resource()`. On native Windows, Tilt runs those strings through `cmd /S /C`, where they fail.

Progress so far (from the decision doc's G1 note):

- Discovery answers file checks, `find`, globs, `mkdir`, reads and writes, `date` and `sleep` through `runtime/discovery/native_windows.star`, which branches on `IS_NATIVE_WINDOWS`.
- Many host scripts have PowerShell bodies in `runtime/engine/topologies/tilt/common/windows_scripts.star`, passed as `cmd_bat`.
- None of it has run on a real Windows machine. The Windows CI cannot run Linux containers, so G2–G6 need a real or self-hosted machine.

What was not known is how much is left. A static count (this ADR's change) gives it:

| Measure | Count |
| --- | --- |
| `local()` and `local_resource()` call sites in `runtime/engine` and `runtime/discovery` | 70 |
| Calls with a Windows branch inside the call (`cmd_bat`, `command_bat`, `serve_cmd_bat`, `IS_NATIVE_WINDOWS`) | 31 |
| Calls without one | 39 |
| …of which the POSIX fallback inside `native_windows.star` | 4 |
| …of which `watchers.star`, not wired into the generated Tiltfile | 13 |
| …of which in a function that already returns early on `IS_NATIVE_WINDOWS` (checked by reading each one) | 21 |
| …of which a real host-side POSIX path on Windows (fixed in this change: `l2_dependency_layers.star` `normalize_res_path` ran `python3`) | 1 |

An earlier draft of this ADR said 22 calls could run on Windows today. Reading each one showed that was wrong: the discovery and manifest callers already branch before the POSIX call, so those paths never reach it on Windows. The parser cannot see a guard in the enclosing function, which is why it counts them. Only the `l2` call was a live gap.

## Decision (proposed)

1. **Keep the refusal.** This ADR does not lift the native Windows refusal for container stacks. Lifting it needs G1–G6 evidence on a real machine and a new maintainers' decision.
2. **Ratchet the gap.** `tests/tilt-engine/test_windows_variant_ratchet.py` pins the unbranched count per file. It fails when a new call has no Windows path, and fails again when a conversion leaves its pin too high. The count can only go down.
3. **Convert in small steps.** Each step converts a group of call sites that share one idiom, and adds a PowerShell body or a `native_windows.star` helper with a Python-based test of its rules. Off Windows the POSIX command stays exactly as it is.
4. **Watchers stay out of scope until wired.** `watchers.star` is not in the generated Tiltfile. Its 13 call sites get a Windows path in the same change that wires it in.
5. **Real-machine evidence comes last.** Run one sample container stack on Windows 11 AMD64 with Docker Desktop in Linux mode, then go through G2–G6 in the decision doc.

## Options considered

| Option | Verdict |
| --- | --- |
| **A. Lift the refusal now** | Rejected. Nothing has run on a Windows machine. It would turn "refused" into "broken" for users. |
| **B. Keep the refusal, ratchet the gap, convert in steps (chosen)** | Measurable progress, a check that runs on every OS, and no change to any shipped behaviour. |
| C. Git Bash or MSYS2 as the Windows shell | Rejected, as the decision doc says. Its `usr\bin` shadows Windows `find.exe` and `sort.exe` with different behaviour. |
| D. Rewrite the engine's host commands in Node or Python | Clean, but a large change to the engine's contract. Reconsider after the real-machine run if PowerShell proves too fragile. |

## Consequences

- Each conversion lowers a number that the CI check keeps honest, so the gap is visible in every PR.
- The check is static. A passing ratchet does not show that the PowerShell works. It only shows no new POSIX-only call was added.
- Maintainers who want to lift the refusal sooner need a Windows machine and the G2–G6 evidence. This ADR does not supply that.

- Known limitation in the drive-letter branch of `normalize_res_path` (l2_dependency_layers.star): `os.path.relpath` raises when a resource sits on a different drive from the project root. Projects normally live on one drive, so this is left as is and noted here. A fix would return the absolute path when the two drives differ, instead of raising.
- Tested off Windows only: `tests/tilt-engine/test_l2_normalize_res_path.py` forces the branch with `FLISK_DISCOVERY_PORTABLE=1` and checks the relpath result. It does not prove the real Windows behaviour.

## Follow-ups

- Make the ratchet understand a guard in the enclosing function, so its count matches real Windows reachability. Until then, read each new unbranched call against its caller.
- Wire `watchers.star` only together with its Windows path (13 calls).
- Real-machine verification of the discovery and manifest paths, which read correctly but have never run on Windows.
- Record the first real-machine run of one sample stack in `native-windows-runtime-decision.md`, under G1–G6.

## Revisit

After the first real-machine run, or when `watchers.star` is wired in, whichever comes first.
