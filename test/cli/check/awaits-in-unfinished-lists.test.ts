// A statement that begins with `await` ends the class or interface that it stands in.
import { expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "../../aot/harness/run";

const tsconfig = JSON.stringify({
  compilerOptions: { strict: true, noEmit: true, target: "esnext", module: "esnext", lib: ["esnext"], types: [] },
});

// The errors are those of TypeScript 7.0.2.
test.concurrent.each<[string, string, string[]]>([
  [
    "a statement in a class",
    `declare const f: any;
class C {
  one() {}
  await f(1, async () => {});
  two() {}
}
export {};
`,
    ["(4,3) TS1068", "(5,9) TS1005", "(6,1) TS1128"],
  ],
  [
    "an operand that is not a name, in a class",
    `declare const f: any;
class C {
  one() {}
  await (f);
  two() {}
}
export {};
`,
    ["(4,3) TS7010", "(4,10) TS7006", "(5,3) TS2389"],
  ],
  [
    "in an interface",
    `declare const f: any;
interface I {
  one: 1;
  await f(1);
  two: 2;
}
export {};
`,
    ["(4,3) TS1131", "(6,1) TS1128"],
  ],
  [
    "in front of an error",
    `declare const f: any;
await f(new Array<const number>(1)) g;
export {};
`,
    ["(2,19) TS1109", "(2,31) TS1005", "(2,35) TS1005"],
  ],
  [
    "a base class",
    `declare const f: any;
class C extends Object await f {}
export {};
`,
    ["(2,24) TS1005"],
  ],
  [
    "in the default of a parameter, in a script",
    `var foo = async (a = await => await): Promise<void> => {
}
`,
    ["(1,37) TS1005", "(1,46) TS1005", "(1,53) TS1109"],
  ],
  [
    "a statement in a class, in a script",
    `declare const f: any;
class C {
  one() {}
  await f(1, async () => {});
  two() {}
}
`,
    ["(4,3) TS1068", "(5,9) TS1005", "(6,1) TS1128"],
  ],
  [
    "in an arrow function behind an unfinished method, in a script",
    `class C { async m() a = await => await { } }
`,
    ["(1,21) TS1144", "(1,40) TS1005", "(1,44) TS1128"],
  ],
])("%s", async (_, program, errors) => {
  using dir = tempDir("check-awaits-in-unfinished-lists", { "tsconfig.json": tsconfig, "main.ts": program });
  const { stdout, stderr, exitCode } = await run([bunExe(), "check", "--no-pretty", "--all"], String(dir), {
    ...bunEnv,
    NO_COLOR: "1",
  });
  const told = (stdout + stderr).matchAll(/^main\.ts(\(\d+,\d+\)): error (TS\d+)/gm);
  expect({ told: [...told].map(([, at, code]) => `${at} ${code}`), exitCode }).toEqual({ told: errors, exitCode: 1 });
});
