#!/usr/bin/env node
// Copyright (c) 2026 Flisk Landscape contributors
// SPDX-License-Identifier: MIT
// Fails when cli/biome.json's "$schema" version is not the exact @biomejs/biome version in bun.lock.
// A mismatch makes biome report a deserialize error on the config, so the Lint job fails on every PR
// (#787 hit it after merging main). Reads bun.lock, not node_modules, so it needs no install.
//   node scripts/check-biome-schema.mjs [--root <repo dir>]
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const SCHEMA = /"\$schema":\s*"https:\/\/biomejs\.dev\/schemas\/([^/"]+)\/schema\.json"/;
const LOCKED = /"@biomejs\/biome":\s*\["@biomejs\/biome@([^"]+)"/;

// Pure: the text of cli/biome.json and bun.lock in, a list of problems out.
export function problems({ biomeJson, lockText }) {
	const schema = SCHEMA.exec(biomeJson)?.[1];
	const locked = LOCKED.exec(lockText)?.[1];
	if (!schema) return ["cli/biome.json has no $schema URL of the form https://biomejs.dev/schemas/<version>/schema.json"];
	if (!locked) return ["bun.lock has no @biomejs/biome entry"];
	if (schema !== locked)
		return [`cli/biome.json $schema is ${schema} but bun.lock installs @biomejs/biome ${locked}; set the schema URL to ${locked}`];
	return [];
}

function main() {
	const i = process.argv.indexOf("--root");
	const root = i > -1 ? path.resolve(process.argv[i + 1]) : path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
	const found = problems({
		biomeJson: readFileSync(path.join(root, "cli/biome.json"), "utf8"),
		lockText: readFileSync(path.join(root, "bun.lock"), "utf8"),
	});
	for (const p of found) console.error(`check-biome-schema: ${p}`);
	if (found.length) process.exit(1);
	console.log("check-biome-schema: cli/biome.json schema matches bun.lock");
}

if (import.meta.url === `file://${process.argv[1]}`) main();
