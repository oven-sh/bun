// A file that imports from itself resolves what it exports, also in a block, before its other statements are checked. The
// exported name isn't found, so the aliases of the file are resolved with it.
import { expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "../../aot/harness/run";

const compilerOptions = {
  strict: true,
  noEmit: true,
  target: "esnext",
  module: "esnext",
  moduleResolution: "bundler",
  lib: ["esnext"],
  types: [],
  skipLibCheck: true,
};

const block = `{
  class C extends Missing {}
  import x = C.a;
}
`;
const first = [
  "a.ts(3,9): error TS2310: Type 'C' recursively references itself as a base type.",
  "a.ts(3,9): error TS2506: 'C' is referenced directly or indirectly in its own base expression.",
];
const missing = "a.ts(3,19): error TS2304: Cannot find name 'Missing'.";
const misplaced =
  "a.ts(4,3): error TS1232: An import declaration can only be used at the top level of a namespace or module.";
const circular = "a.ts(4,3): error TS2303: Circular definition of import alias 'x'.";
const type = "a.ts(4,14): error TS2702: 'C' only refers to a type, but is being used as a namespace here.";
const resolved = [missing, misplaced, type];
const notResolved = [...first, missing, misplaced, circular, type];

const assignment = (column: number) =>
  `a.ts(6,${column}): error TS1231: An export assignment must be at the top level of a file or module declaration.`;
const byDefault = "a.ts(6,3): error TS1258: A default export must be at the top level of a file or module declaration.";
const named =
  "a.ts(6,3): error TS1233: An export declaration can only be used at the top level of a namespace or module.";
const inNamespace = [
  "a.ts(6,15): error TS1194: Export declarations are not permitted in a namespace.",
  "a.ts(6,24): error TS2303: Circular definition of import alias 'y'.",
];
const y = (column: number) => `a.ts(6,${column}): error TS2304: Cannot find name 'y'.`;

// The errors are those of TypeScript 7.0.2.
test.concurrent.each([
  ["import * as own", "if (1) { export = y }", [...resolved, assignment(10), y(19)]],
  ["import * as own", "{ export default y }", [...resolved, byDefault, y(18)]],
  ["import own", "{ export default y }", [...resolved, byDefault, y(18)]],
  ["import own", "{ export default y.z }", [...resolved, byDefault, y(18)]],
  ["import { z }", "{ export { y as z } }", [...resolved, named, y(12)]],
  ["import", "{ export default y }", [...notResolved, byDefault, y(18)]],
  ["import * as own", "namespace N { export { y } }", [...notResolved, ...inNamespace]],
])("%s and %s", async (clause, exported, expected) => {
  using dir = tempDir("check-exports-of-missing-names", {
    "a.ts": `${clause}${clause === "import" ? "" : " from"} "./a";\n${block}${exported}\n`,
    "b.ts": 'import "./a";\n',
    "tsconfig.json": JSON.stringify({ compilerOptions }),
  });
  const { stdout, stderr, exitCode } = await run([bunExe(), "check", "--no-pretty", "--all"], String(dir), {
    ...bunEnv,
    NO_COLOR: "1",
  });
  const told = [...(stdout + stderr).matchAll(/^a\.ts\((\d+),(\d+)\): error .*$/gm)];
  const sorted = told.sort((x, y) => +x[1] - +y[1] || +x[2] - +y[2] || (x[0] < y[0] ? -1 : 1));
  expect(sorted.map(([line]) => line)).toEqual(expected);
  expect(exitCode).toBe(1);
});
