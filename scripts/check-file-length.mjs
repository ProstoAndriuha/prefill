#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import { lstatSync, readFileSync } from "node:fs";
import { extname } from "node:path";

const sourceExtensions = new Set([
  ".js", ".mjs", ".cjs", ".jsx", ".ts", ".mts", ".cts", ".tsx",
  ".rs", ".py", ".sh", ".bash", ".zsh", ".css", ".sql",
]);
const files = execFileSync("git", ["ls-files", "-co", "--exclude-standard", "-z"], {
  encoding: "utf8",
  maxBuffer: 32 * 1024 * 1024,
}).split("\0").filter(Boolean);

let failures = 0;
for (const file of new Set(files)) {
  if (!sourceExtensions.has(extname(file)) || file.endsWith("/worker-configuration.d.ts") || file === "worker-configuration.d.ts") continue;
  let stat;
  try {
    stat = lstatSync(file);
  } catch (error) {
    if (error.code === "ENOENT") continue;
    throw error;
  }
  if (!stat.isFile()) continue;
  const contents = readFileSync(file, "utf8");
  const lines = contents.length === 0 ? 0 : contents.split("\n").length - Number(contents.endsWith("\n"));
  if (lines > 300) {
    console.error(`${file}: ${lines} lines`);
    failures++;
  }
}
if (failures) {
  console.error(`${failures} source file(s) exceed 300 lines.`);
  process.exitCode = 1;
} else {
  console.log("All source files are at most 300 lines.");
}
