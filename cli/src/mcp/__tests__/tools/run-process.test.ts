// Copyright (c) 2026 Flisk Landscape contributors
// SPDX-License-Identifier: MIT
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { runProcess, toTextResult, toToolResult } from "../../tools/run.js";

const node = process.execPath;
const POSIX = process.platform !== "win32";

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
  } catch {
    return false;
  }
  // A killed orphan stays a zombie until its new parent reaps it, which a container's init may never do.
  try {
    return !/^\d+ \(.*\) Z/.test(readFileSync(`/proc/${pid}/stat`, "utf8"));
  } catch {
    return true;
  }
}

describe("runProcess timeout (#889)", () => {
  it("kills a child that ignores SIGTERM and returns an error result", async () => {
    const started = Date.now();
    const run = await runProcess(
      node,
      [
        "-e",
        "process.on('SIGTERM', () => {}); console.log('started'); setInterval(() => {}, 1000);",
      ],
      { timeoutMs: 300, killGraceMs: 300 },
    );
    expect(Date.now() - started).toBeLessThan(5_000);
    expect(run.timedOut).toBe(true);
    expect(run.stdout).toContain("started");
    expect(run.stderr).toContain("timed out");
    const result = toToolResult(run);
    expect(result.isError).toBe(true);
    expect(result.data).toEqual({
      errors: [{ code: "TIMEOUT", message: expect.stringContaining("timed out") }],
    });
    expect(toTextResult(run).isError).toBe(true);
  });

  it("a JSON envelope printed before the timeout does not make the call a success", async () => {
    const run = await runProcess(
      node,
      [
        "-e",
        "console.log(JSON.stringify({ ok: true, data: { ok: true } })); setInterval(() => {}, 1000);",
      ],
      { timeoutMs: 300, killGraceMs: 300 },
    );
    expect(toToolResult(run).isError).toBe(true);
  });

  it.runIf(POSIX)("leaves no grandchild running after a timeout", async () => {
    const grandchild = "process.on('SIGTERM', () => {}); setInterval(() => {}, 1000);";
    const script = [
      "const { spawn } = require('node:child_process');",
      `const g = spawn(process.execPath, ['-e', ${JSON.stringify(grandchild)}], { stdio: 'inherit' });`,
      "console.log(g.pid);",
      "process.on('SIGTERM', () => {});",
      "setInterval(() => {}, 1000);",
    ].join("\n");
    const run = await runProcess(node, ["-e", script], { timeoutMs: 500, killGraceMs: 300 });
    const pid = Number(run.stdout.trim());
    expect(pid).toBeGreaterThan(0);
    // The kernel reaps a SIGKILLed orphan asynchronously: give it a moment.
    for (let i = 0; i < 20 && alive(pid); i++) await new Promise((r) => setTimeout(r, 50));
    expect(alive(pid)).toBe(false);
    expect(run.timedOut).toBe(true);
  });
});

describe("runProcess output capture (#889)", () => {
  it("caps the captured output, keeps the end and says it was truncated", async () => {
    const run = await runProcess(
      node,
      ["-e", "process.stdout.write('x'.repeat(50000) + '\\n{\"ok\":true}\\n')"],
      { maxOutputChars: 1000 },
    );
    expect(run.stdout.length).toBeLessThan(1200);
    expect(run.stdout).toMatch(
      /^\[flisk mcp: stdout truncated, the first \d+ characters were dropped\]/,
    );
    expect(run.stdout.endsWith('{"ok":true}\n')).toBe(true);
    expect(toToolResult(run)).toEqual({ data: { ok: true }, isError: false });
  });

  it("keeps a multibyte character that is split across two chunks", async () => {
    // "é" is 0xC3 0xA9: write the two bytes separately, with a pause so they arrive as two chunks.
    const script =
      "process.stdout.write(Buffer.from([0x63, 0x61, 0x66, 0xc3]));" +
      "setTimeout(() => process.stdout.write(Buffer.from([0xa9, 0x0a])), 100);";
    const run = await runProcess(node, ["-e", script]);
    expect(run.stdout).toBe("café\n");
    expect(run.exitCode).toBe(0);
    expect(run.timedOut).toBeUndefined();
  });
});
