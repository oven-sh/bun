// `import.meta` makes a declaration file a module.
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

const importer = `v;
import * as a from "./a";
a.v;
export const g: string = globalThis.w;
`;
const isLocal = "b.ts(1,1): error TS2304: Cannot find name 'v'.";
const isMissing =
  "b.ts(4,37): error TS7017: Element implicitly has an 'any' type because type 'typeof globalThis' has no index signature.";
const isNumber = "b.ts(4,14): error TS2322: Type 'number' is not assignable to type 'string'.";

// The errors are those of TypeScript 7.0.2.
test.concurrent.each([
  ["a namespace", "declare namespace N { const meta = import.meta }", [isLocal, isMissing]],
  ["a class", "declare class C { meta = import.meta }", [isLocal, isMissing]],
  ["an enum", "declare enum E { A = import.meta.x }", [isLocal, isMissing]],
  ["an augmentation", 'declare module "./c" { const meta = import.meta }', [isLocal, isMissing]],
  ["a statement behind a misplaced export", "label: export {}\nimport.meta;", [isLocal, isMissing]],
  ["a statement behind a global declaration", "declare global { var w: number }\nimport.meta;", [isLocal, isNumber]],
])("import.meta in %s", async (_, declaration, expected) => {
  using dir = tempDir("check-import-meta-in-declaration-files", {
    "a.d.ts": `declare const v: number;\n${declaration}\n`,
    "b.ts": importer,
    "c.ts": "export const c = 1;\n",
    "tsconfig.json": JSON.stringify({ compilerOptions }),
  });
  const { stdout, stderr, exitCode } = await run([bunExe(), "check", "--no-pretty", "--all"], String(dir), {
    ...bunEnv,
    NO_COLOR: "1",
  });
  const told = (stdout + stderr).match(/^.*: error .*$/gm);
  expect(told).toEqual(expected);
  expect(exitCode).toBe(1);
});
