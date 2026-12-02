import { expect } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { join } from "node:path";
import { run } from "./harness/run";
import { test } from "./supported";

const counted = `
globalThis.runs = (globalThis.runs ?? 0) + 1;
export const run = globalThis.runs;
export const url = import.meta.url;
`;

const files: Record<string, string> = {
  "package.json": `{ "name": "project", "type": "module" }`,
  "x.mjs": counted,
  "alone.mjs": counted,
  "main.ts": `
import * as plain from "./x.mjs";
import * as typed from "./x.mjs" with { type: "ts" };
import * as underQuery from "./x.mjs?ts";
import * as underOtherQuery from "./x.mjs?type=ts";
import * as alone from "./alone.mjs?type=js";
const typedLater = await import("./x.mjs", { with: { type: "ts" } });
const modules = [plain, typed, underQuery, underOtherQuery, alone];
const ends = modules.map(it => it.url.slice(it.url.lastIndexOf("/")));
const runs = modules.map(it => it.run);
console.log(JSON.stringify({ ends, runs, same: (typedLater as unknown) === typed }));
`,
};

test("a file that is imported plainly, with a type and with the same word as a query", async () => {
  using dir = tempDir("aot-typed-import-beside-query", files);
  const directory = String(dir);
  const expected = {
    ends: ["/x.mjs", "/x.mjs", "/x.mjs?ts", "/x.mjs?type=ts", "/alone.mjs?type=js"],
    runs: [1, 2, 3, 4, 5],
    same: true,
  };
  const plain = await run([bunExe(), "main.ts"], directory, bunEnv);
  expect(JSON.parse(plain.stdout)).toEqual(expected);
  const program = join(directory, "program");
  const built = await run([bunExe(), "build", "--compile", "--aot", "main.ts", "--outfile", program], directory);
  expect(built.stderr).not.toContain("internal compiler error");
  expect(built.exitCode).toBe(0);
  const compiled = await run([program], directory, bunEnv);
  expect(JSON.parse(compiled.stdout)).toEqual(expected);
  expect(compiled.exitCode).toBe(0);
}, 180_000);
