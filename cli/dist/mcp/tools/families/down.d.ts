/** The `down` tool's arguments, bound to the `flisk down` spec. */
export declare const downArgs: import("../../spec-args.js").ArgSpec;
/**
 * `down` stops every service and removes the stack's networks, which can take minutes on a large stack: allow 10 minutes
 * instead of the 2 minute default, so a slow teardown is not stopped half way.
 */
export declare const DOWN_TIMEOUT_MS = 600000;
/** `flisk down [--dry-run] --json`. */
export declare function buildDownArgs(args: Record<string, unknown>): string[];
