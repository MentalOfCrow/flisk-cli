import type { McpToolResult } from "../server.js";
export type RunFlisk = (args: string[], options?: {
    timeoutMs?: number;
    cwd?: string;
}) => Promise<FliskRun>;
export interface FliskRun {
    exitCode: number | null;
    stdout: string;
    stderr: string;
    /** Set when the run hit its timeout and was stopped: the result is an error whatever was printed. */
    timedOut?: boolean;
}
/** How long a timed-out command gets after SIGTERM before SIGKILL, and again before the call gives up waiting. */
export declare const MCP_CLI_KILL_GRACE_MS = 5000;
/** Characters kept per stream. The `--json` envelope ends stdout, so the tail is kept and the head is dropped. */
export declare const MCP_CLI_MAX_OUTPUT_CHARS: number;
export interface RunProcessOptions {
    cwd?: string;
    env?: NodeJS.ProcessEnv;
    timeoutMs?: number;
    killGraceMs?: number;
    maxOutputChars?: number;
    /** Names the command in the timeout message. */
    label?: string;
}
/**
 * Run a command, capture its output and always settle. On timeout the whole process tree gets SIGTERM, then SIGKILL
 * after `killGraceMs`; if its pipes are still open after another `killGraceMs` (held by a process that escaped the
 * group), the call resolves anyway, with `timedOut` set.
 */
export declare function runProcess(command: string, args: string[], options?: RunProcessOptions): Promise<FliskRun>;
/** Runs this same CLI (`flisk <args>`) so every tool behaves exactly like its command. */
export declare const runFliskCli: RunFlisk;
/**
 * Turn a command's `--json` stdout into a tool result. A parseable envelope with errors, or `ok: false` (in `data`, or at
 * the top level for `runtime --check-assets --json`, which prints no envelope), is an error result.
 */
export declare function toToolResult(run: FliskRun): McpToolResult;
/**
 * Turn the output of a command that has no `--json` (the scaffolding commands) into a tool result: its text output, and an
 * error result when it exits non-zero. Failures are printed to stderr, so it is returned too.
 */
export declare function toTextResult(run: FliskRun): McpToolResult;
/**
 * The generic handler for a table row whose tool maps to one `flisk` command with a `--json` envelope: build the
 * arguments, run the CLI through the injected runner and convert its output. Per family, not per tool.
 */
export declare const viaCli: (build: (args: Record<string, unknown>) => string[], options?: {
    timeoutMs?: number;
}) => ({ run }: {
    run: RunFlisk;
}) => (args: Record<string, unknown>) => Promise<McpToolResult>;
/** For a command without `--json`: returns its text output. */
export declare const viaCliText: (build: (args: Record<string, unknown>) => string[], options?: {
    timeoutMs?: number;
}) => ({ run }: {
    run: RunFlisk;
}) => (args: Record<string, unknown>) => Promise<McpToolResult>;
