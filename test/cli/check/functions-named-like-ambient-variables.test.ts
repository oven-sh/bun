// A script's function has the name of a variable that's declared earlier, as lib.dom.d.ts declares `TreeWalker`. That's an error, and the name means the variable: what's
// assigned to a property of it, and `this` in there, has the type that the variable declares. The errors below are TypeScript's.
import { expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "../../aot/harness/run";

test("the prototype of a function named like a variable", async () => {
  using dir = tempDir("check-functions-named-like-variables", {
    "tsconfig.json": JSON.stringify({
      compilerOptions: { strict: true, noEmit: true, allowJs: true, checkJs: true, lib: ["esnext"], types: [] },
      files: ["walker.d.ts", "walker.js"],
    }),
    "walker.d.ts": `interface Walker {
  depth: number;
}
declare var Walker: { prototype: Walker; new (): Walker };
`,
    "walker.js": `function Walker() {}
Walker.prototype = {
  depth: 1,
  enter: function () {
    return this.enter;
  },
};
`,
  });
  const { stdout, stderr, exitCode } = await run([bunExe(), "check", "--no-pretty", "--all"], String(dir), {
    ...bunEnv,
    NO_COLOR: "1",
  });
  expect((stdout + stderr).split("\n").filter(line => line.includes(": error TS"))).toEqual([
    "walker.d.ts(1,11): error TS2300: Duplicate identifier 'Walker'.",
    "walker.d.ts(4,13): error TS2300: Duplicate identifier 'Walker'.",
    "walker.js(1,10): error TS2300: Duplicate identifier 'Walker'.",
    "walker.js(4,3): error TS2353: Object literal may only specify known properties, and 'enter' does not exist in type 'Walker'.",
    "walker.js(5,17): error TS2339: Property 'enter' does not exist on type 'Walker'.",
  ]);
  expect(exitCode).toBe(1);
});
