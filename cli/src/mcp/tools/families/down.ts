// Copyright (c) 2026 Flisk Landscape contributors
// SPDX-License-Identifier: MIT
import { argSpec, option } from "../../spec-args.js";

/** The `down` tool's arguments, bound to the `flisk down` spec. */
export const downArgs = argSpec(["down"], ["--json", option("--dry-run", { arg: "dryRun" })]);

/**
 * `down` stops every service and removes the stack's networks, which can take minutes on a large stack: allow 10 minutes
 * instead of the 2 minute default, so a slow teardown is not stopped half way.
 */
export const DOWN_TIMEOUT_MS = 600_000;

/** `flisk down [--dry-run] --json`. */
export function buildDownArgs(args: Record<string, unknown>): string[] {
  return downArgs.build(args);
}
