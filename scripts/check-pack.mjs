import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

const npm = process.platform === "win32" ? "npm.cmd" : "npm";
const output = execFileSync(npm, ["pack", "--dry-run", "--json"], {
	encoding: "utf8",
	shell: process.platform === "win32",
});
const [pack] = JSON.parse(output);
assert.ok(pack, "npm pack returned no package entry");

const packageJson = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
assert.equal(pack.name, packageJson.name);
assert.equal(pack.version, packageJson.version);

const files = pack.files.map((file) => file.path).sort();
const expected = [
	"CHANGELOG.md",
	"LICENSE",
	"README.md",
	"extensions/list-models-core.ts",
	"extensions/list-models.ts",
	"package.json",
];
assert.deepEqual(files, expected, "npm pack file list changed; update package.json files or this check");
console.log(`npm pack would include ${files.length} files (${pack.size} bytes).`);
