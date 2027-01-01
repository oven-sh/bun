// A private name starts a parameter, which is an error of its own (TS18009).
import { expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "../../aot/harness/run";

const tsconfig = JSON.stringify({
  compilerOptions: { strict: true, noEmit: true, target: "esnext", module: "esnext", lib: ["esnext"], types: [] },
});

// The errors are those of TypeScript 7.0.2.
test.concurrent.each<[string, string, string[]]>([
  [
    "the first parameter",
    `class C { one(#a) {} }
export {};
`,
    ["(1,15) TS18009"],
  ],
  [
    "behind a parameter",
    `class C { one(a #b) {} }
export {};
`,
    ["(1,17) TS1005"],
  ],
  [
    "a statement in a class",
    `class C {
  #a = [1];
  if (this.#a[0] === 1) { }
}
export {};
`,
    [
      "(3,11) TS1005",
      "(3,12) TS18009",
      "(3,14) TS1005",
      "(3,15) TS1181",
      "(3,16) TS1005",
      "(3,18) TS1068",
      "(3,23) TS1005",
      "(4,1) TS1128",
    ],
  ],
  [
    "a function type",
    `class C {
  #a = 1;
  one: (#a) => void;
}
export {};
`,
    ["(3,13) TS1442"],
  ],
])("%s", async (_, program, errors) => {
  using dir = tempDir("check-private-names-as-parameters", { "tsconfig.json": tsconfig, "main.ts": program });
  const { stdout, stderr, exitCode } = await run([bunExe(), "check", "--no-pretty", "--all"], String(dir), {
    ...bunEnv,
    NO_COLOR: "1",
  });
  const told = (stdout + stderr).matchAll(/^main\.ts(\(\d+,\d+\)): error (TS\d+)/gm);
  expect({ told: [...told].map(([, at, code]) => `${at} ${code}`), exitCode }).toEqual({ told: errors, exitCode: 1 });
});
