// `new` on something that isn't a constructor has type `any` in TypeScript, also where the function that has it is resolved in a cycle.
// The programs have no errors in TypeScript.
import { expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "../../aot/harness/run";

const compilerOptions = {
  strict: true,
  noImplicitAny: false,
  noImplicitThis: false,
  allowJs: true,
  checkJs: true,
  noEmit: true,
  target: "esnext",
  module: "esnext",
  moduleResolution: "bundler",
  lib: ["esnext"],
  types: [],
};

const files = {
  a: `import * as c from "./c";
import * as d from "./d";
export function list() { return [d.number()()]; }
`,
  b: `import * as d from "./d";
export function Order() { this.lines = []; }
export function pick() { switch (Math.random()) { case 1: return d.number(); default: return d.make(); } }
export const order = d.make();
order.load();
`,
  c: `import * as a from "./a";
import * as b from "./b";
export function* all() { yield a.list(); }
`,
  d: `import * as b from "./b";
import * as c from "./c";
export const number = () => { const x = b.pick(); return [x]; };
export function text() { return String(c.all()); }
export function make() { return new b.Order(); }
`,
};

test.concurrent.each(["ts", "js"])("new on a function in a cycle, .%s", async extension => {
  const named = Object.entries(files).map(([name, text]) => [`${name}.${extension}`, text]);
  using dir = tempDir("check-new-on-functions", {
    ...Object.fromEntries(named),
    "tsconfig.json": JSON.stringify({ compilerOptions }),
  });
  for (const threads of [1, 8]) {
    const command = [bunExe(), "check", "--no-pretty", "--all", `--threads=${threads}`];
    const { stdout, stderr, exitCode } = await run(command, String(dir), { ...bunEnv, NO_COLOR: "1" });
    const told = (stdout + stderr).match(/^\S+\(\d+,\d+\): error TS\d+/gm);
    expect({ told, exitCode }).toEqual({ told: null, exitCode: 0 });
  }
});
