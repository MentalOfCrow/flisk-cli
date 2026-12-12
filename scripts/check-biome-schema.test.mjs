#!/usr/bin/env node
// Copyright (c) 2026 Flisk Landscape contributors
// SPDX-License-Identifier: MIT
import assert from "node:assert/strict";
import { test } from "node:test";
import { problems } from "./check-biome-schema.mjs";

const biomeJson = (v) => `{\n  "$schema": "https://biomejs.dev/schemas/${v}/schema.json",\n  "files": {}\n}\n`;
const lock = (v) => `{\n  "packages": {\n    "@biomejs/biome": ["@biomejs/biome@${v}", "", {}, "sha512-x"],\n  },\n}\n`;

test("passes when the schema version equals the locked biome version", () => {
	assert.deepEqual(problems({ biomeJson: biomeJson("2.6.10"), lockText: lock("2.6.10") }), []);
});

test("flags a schema version that differs from the lock (the #787 failure)", () => {
	const [p] = problems({ biomeJson: biomeJson("2.6.8"), lockText: lock("2.6.10") });
	assert.match(p, /\$schema is 2\.6\.8 but bun\.lock installs @biomejs\/biome 2\.6\.10/);
});

test("flags a config with no $schema URL", () => {
	const [p] = problems({ biomeJson: "{}", lockText: lock("2.6.10") });
	assert.match(p, /no \$schema URL/);
});

test("flags a lockfile with no biome entry", () => {
	assert.deepEqual(problems({ biomeJson: biomeJson("2.6.10"), lockText: "{}" }), ["bun.lock has no @biomejs/biome entry"]);
});

test("the real repository passes", async () => {
	const { readFileSync } = await import("node:fs");
	const url = new URL("..", import.meta.url);
	assert.deepEqual(
		problems({ biomeJson: readFileSync(new URL("cli/biome.json", url), "utf8"), lockText: readFileSync(new URL("bun.lock", url), "utf8") }),
		[],
	);
});
