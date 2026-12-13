// Copyright (c) 2026 Flisk Landscape contributors
// SPDX-License-Identifier: MIT
import { type ChildProcess, spawn } from "node:child_process";
import { StringDecoder } from "node:string_decoder";
import { cliInvocation } from "../../utils/cli-invocation.js";
import { DEFAULT_MCP_CLI_TIMEOUT_MS } from "../../utils/container-restart.js";
import type { McpToolResult } from "../server.js";
import { projectPath } from "./shared.js";

export type RunFlisk = (
  args: string[],
  options?: { timeoutMs?: number; cwd?: string },
) => Promise<FliskRun>;

export interface FliskRun {
  exitCode: number | null;
  stdout: string;
  stderr: string;
  /** Set when the run hit its timeout and was stopped: the result is an error whatever was printed. */
  timedOut?: boolean;
}

/** How long a timed-out command gets after SIGTERM before SIGKILL, and again before the call gives up waiting. */
export const MCP_CLI_KILL_GRACE_MS = 5_000;
/** Characters kept per stream. The `--json` envelope ends stdout, so the tail is kept and the head is dropped. */
export const MCP_CLI_MAX_OUTPUT_CHARS = 4 * 1024 * 1024;

export interface RunProcessOptions {
  cwd?: string;
  env?: NodeJS.ProcessEnv;
  timeoutMs?: number;
  killGraceMs?: number;
  maxOutputChars?: number;
  /** Names the command in the timeout message. */
  label?: string;
}

/** Collects one output stream: decodes UTF-8 across chunk edges and keeps at most `max` characters. */
class Capture {
  private readonly decoder = new StringDecoder("utf8");
  private text = "";
  private dropped = 0;

  constructor(
    private readonly name: string,
    private readonly max: number,
  ) {}

  push(chunk: Buffer | string): void {
    this.add(typeof chunk === "string" ? chunk : this.decoder.write(chunk));
  }

  finish(): string {
    this.add(this.decoder.end());
    if (this.dropped === 0) return this.text;
    return `[flisk mcp: ${this.name} truncated, the first ${this.dropped} characters were dropped]\n${this.text}`;
  }

  private add(part: string): void {
    if (!part) return;
    this.text += part;
    if (this.text.length <= this.max) return;
    let cut = this.text.length - this.max;
    // Never start on the second half of a surrogate pair.
    const code = this.text.charCodeAt(cut);
    if (code >= 0xdc00 && code <= 0xdfff) cut++;
    this.dropped += cut;
    this.text = this.text.slice(cut);
  }
}

/**
 * Stop the child and everything it started. On POSIX the child leads its own process group (it is spawned detached), so
 * the group signal reaches the docker and tilt processes too. On Windows `child.kill()` ends only that PID, so
 * `taskkill /T /F` ends the tree.
 */
function killTree(child: ChildProcess, signal: NodeJS.Signals): void {
  const pid = child.pid;
  if (pid === undefined) return;
  if (process.platform === "win32") {
    const taskkill = spawn("taskkill", ["/pid", String(pid), "/T", "/F"], {
      stdio: "ignore",
      windowsHide: true,
    });
    taskkill.once("error", () => child.kill(signal));
    return;
  }
  try {
    process.kill(-pid, signal);
  } catch {
    // The group is gone already, or the child did not lead one: signal the child alone.
    try {
      child.kill(signal);
    } catch {
      // Already exited.
    }
  }
}

/**
 * Run a command, capture its output and always settle. On timeout the whole process tree gets SIGTERM, then SIGKILL
 * after `killGraceMs`; if its pipes are still open after another `killGraceMs` (held by a process that escaped the
 * group), the call resolves anyway, with `timedOut` set.
 */
export function runProcess(
  command: string,
  args: string[],
  options: RunProcessOptions = {},
): Promise<FliskRun> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      cwd: options.cwd,
      stdio: ["ignore", "pipe", "pipe"],
      env: options.env,
      detached: process.platform !== "win32",
      windowsHide: true,
    });
    const max = options.maxOutputChars ?? MCP_CLI_MAX_OUTPUT_CHARS;
    const stdout = new Capture("stdout", max);
    const stderr = new Capture("stderr", max);
    child.stdout?.on("data", (chunk: Buffer | string) => stdout.push(chunk));
    child.stderr?.on("data", (chunk: Buffer | string) => stderr.push(chunk));
    const timeoutMs = options.timeoutMs ?? DEFAULT_MCP_CLI_TIMEOUT_MS;
    const graceMs = options.killGraceMs ?? MCP_CLI_KILL_GRACE_MS;
    const timers: NodeJS.Timeout[] = [];
    let timedOut = false;
    let settled = false;
    const settle = (exitCode: number | null) => {
      if (settled) return;
      settled = true;
      for (const timer of timers) clearTimeout(timer);
      let err = stderr.finish();
      if (timedOut) {
        const note = `${options.label ?? command} timed out after ${Math.round(timeoutMs / 1000)}s and was stopped`;
        err = err ? `${err.trimEnd()}\n${note}` : note;
      }
      resolve({
        exitCode,
        stdout: stdout.finish(),
        stderr: err,
        ...(timedOut ? { timedOut } : {}),
      });
    };
    timers.push(
      setTimeout(() => {
        timedOut = true;
        killTree(child, "SIGTERM");
        timers.push(
          setTimeout(() => {
            killTree(child, "SIGKILL");
            timers.push(setTimeout(() => settle(null), graceMs));
          }, graceMs),
        );
      }, timeoutMs),
    );
    child.once("error", (error) => {
      if (settled) return;
      settled = true;
      for (const timer of timers) clearTimeout(timer);
      reject(error);
    });
    child.once("close", (exitCode) => settle(exitCode));
  });
}

/** Runs this same CLI (`flisk <args>`) so every tool behaves exactly like its command. */
export const runFliskCli: RunFlisk = (args, options = {}) => {
  const [command, ...prefix] = cliInvocation();
  return runProcess(command, [...prefix, ...args], {
    cwd: options.cwd,
    env: { ...process.env, NO_COLOR: "1" },
    timeoutMs: options.timeoutMs,
    label: args[0] ? `flisk ${args[0]}` : "flisk",
  });
};

type Envelope = {
  data?: { ok?: boolean } | null;
  errors?: unknown[];
  ok?: boolean;
};

function parseObject(text: string): Envelope | undefined {
  try {
    const value: unknown = JSON.parse(text);
    return typeof value === "object" && value !== null && !Array.isArray(value)
      ? (value as Envelope)
      : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Turn a command's `--json` stdout into a tool result. A parseable envelope with errors, or `ok: false` (in `data`, or at
 * the top level for `runtime --check-assets --json`, which prints no envelope), is an error result.
 */
export function toToolResult(run: FliskRun): McpToolResult {
  if (run.timedOut) {
    return {
      data: { errors: [{ code: "TIMEOUT", message: run.stderr.trim() }] },
      isError: true,
    };
  }
  const lines = run.stdout.trim().split("\n");
  // The envelope ends stdout, on one line or pretty-printed from a "{" at column 0 (`projects`, `networks`); anything
  // before it is incidental output. Nested lines of a pretty-printed envelope are indented, so they never start one.
  let envelope: Envelope | undefined;
  for (let i = lines.length - 1; i >= 0 && !envelope; i--) {
    if (lines[i]?.startsWith("{")) envelope = parseObject(lines.slice(i).join("\n"));
  }
  // Otherwise the last JSON line, when something was printed after it.
  const lastLine = lines.filter((line) => line.trim().startsWith("{")).pop();
  envelope ??= lastLine === undefined ? undefined : parseObject(lastLine);
  if (!lastLine) {
    return {
      data: {
        errors: [
          {
            code: "NO_JSON",
            message: run.stderr.trim() || `flisk exited with code ${run.exitCode}`,
          },
        ],
      },
      isError: true,
    };
  }
  if (!envelope) {
    return {
      data: { errors: [{ code: "BAD_JSON", message: lastLine.slice(0, 200) }] },
      isError: true,
    };
  }
  const failed =
    (envelope.errors?.length ?? 0) > 0 || envelope.data?.ok === false || envelope.ok === false;
  return { data: envelope, isError: failed };
}

/**
 * Turn the output of a command that has no `--json` (the scaffolding commands) into a tool result: its text output, and an
 * error result when it exits non-zero. Failures are printed to stderr, so it is returned too.
 */
export function toTextResult(run: FliskRun): McpToolResult {
  const stderr = run.stderr.trim();
  return {
    data: {
      exitCode: run.exitCode,
      output: run.stdout.trim(),
      ...(stderr ? { stderr } : {}),
      ...(run.timedOut ? { timedOut: true } : {}),
    },
    isError: run.timedOut === true || run.exitCode !== 0,
  };
}

/**
 * The generic handler for a table row whose tool maps to one `flisk` command with a `--json` envelope: build the
 * arguments, run the CLI through the injected runner and convert its output. Per family, not per tool.
 */
export const viaCli =
  (build: (args: Record<string, unknown>) => string[], options: { timeoutMs?: number } = {}) =>
  ({ run }: { run: RunFlisk }) =>
  async (args: Record<string, unknown>) =>
    toToolResult(
      await run(build(args), {
        cwd: projectPath(args.projectPath),
        ...options,
      }),
    );

/** For a command without `--json`: returns its text output. */
export const viaCliText =
  (build: (args: Record<string, unknown>) => string[], options: { timeoutMs?: number } = {}) =>
  ({ run }: { run: RunFlisk }) =>
  async (args: Record<string, unknown>) =>
    toTextResult(
      await run(build(args), {
        cwd: projectPath(args.projectPath),
        ...options,
      }),
    );
