import { copyFile, mkdir } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const repositoryRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const outputDirectory = resolve(repositoryRoot, "web");

await mkdir(outputDirectory, { recursive: true });
await copyFile(resolve(repositoryRoot, "src", "index.css"), resolve(outputDirectory, "index.css"));

// Package browser dependencies locally; installed generations never use a CDN.
const require = createRequire(import.meta.url);
const markedEntry = require.resolve("marked");
await mkdir(resolve(outputDirectory, "vendor"), { recursive: true });
await copyFile(markedEntry, resolve(outputDirectory, "vendor/marked.js"));
await copyFile(
  resolve(dirname(markedEntry), "../LICENSE"),
  resolve(outputDirectory, "vendor/marked.LICENSE.md"),
);
