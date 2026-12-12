import { expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "../../aot/harness/run";

const tsconfig = JSON.stringify({
  compilerOptions: {
    strict: true,
    noEmit: true,
    target: "esnext",
    module: "esnext",
    moduleResolution: "bundler",
    types: [],
  },
});

async function check(files: Record<string, string>, threads: number) {
  using dir = tempDir("check-index-signatures-of-this", { "tsconfig.json": tsconfig, ...files });
  const command = [bunExe(), "check", "--no-pretty", "--all", `--threads=${threads}`];
  const { stdout, stderr, exitCode } = await run(command, String(dir), { ...bunEnv, NO_COLOR: "1" }, 60_000);
  const errors = Array.from((stdout + stderr).matchAll(/(\w+\.ts\(\d+,\d+\)): error (TS\d+)/g), m => `${m[1]} ${m[2]}`);
  return { errors: errors.sort(), exitCode: exitCode === 0 ? 0 : 1 };
}

// The type of an index signature is instantiated before the type that declares it has members, so a type that needs the
// members of `this` never ends.
// [title, program, errors]
const programs: [string, string | Record<string, string>, string[]][] = [
  ["keyof this in a class", `class C { [k: number]: keyof this }`, ["a.ts(1,7) TS2589"]],
  ["keyof this in an interface", `interface I { [k: string]: keyof this }`, ["a.ts(1,11) TS2589"]],
  [
    "keyof this in a class with a base class",
    `class B<T, V> {}
class C extends B<any, any> { [k: number]: keyof this }`,
    ["a.ts(2,7) TS2589"],
  ],
  ["keyof this in a union", `interface I { [k: string]: keyof this | boolean }`, ["a.ts(1,11) TS2589"]],
  ["keyof this in an array", `interface I { [k: string]: (keyof this)[] }`, ["a.ts(1,11) TS5114"]],
  ["keyof this in a tuple", `interface I { [k: string]: [keyof this] }`, ["a.ts(1,11) TS2589"]],
  ["keyof this in a template", "interface I { [k: string]: `x${keyof this & string}` }", ["a.ts(1,11) TS2589"]],
  ["keyof this in an alias", `interface I { [k: string]: Record<string, keyof this> }`, ["a.ts(1,11) TS5114"]],
  ["a property of this", `interface I { a: 1; [k: string]: this["a"] }`, ["a.ts(1,11) TS2589"]],
  ["two index signatures", `interface I { [k: string]: keyof this; [k: number]: keyof this }`, ["a.ts(1,11) TS2589"]],
  [
    "each reference to a generic interface",
    `interface I<T> { [k: string]: keyof this }
declare const i: I<string>; export const s: boolean = i.q;
declare const j: I<number>; j.q;`,
    ["a.ts(1,11) TS2589", "a.ts(2,42) TS2322", "a.ts(2,55) TS2589", "a.ts(3,29) TS2589"],
  ],
  [
    "a use before the declaration",
    `declare const i: I;
i.y;
export const a: boolean = i[0];
interface I { [k: number]: keyof this }`,
    ["a.ts(2,1) TS2589", "a.ts(2,3) TS2339", "a.ts(3,14) TS2322"],
  ],
  [
    "a declaration in a later file",
    {
      "a.ts": `declare const i: I;
i.y;
export {};
`,
      "b.ts": `declare const i: I;
i.y;
export {};
`,
      "z.ts": `interface I { [k: number]: keyof this; a: 1 }`,
    },
    ["a.ts(2,1) TS2589", "a.ts(2,3) TS2339", "b.ts(2,3) TS2339"],
  ],
  [
    "types that are not instantiated at once",
    `interface F { [k: string]: () => keyof this }
interface M { [k: string]: { [P in keyof this]: 1 } }
interface P { [k: string]: Partial<this> }
interface T { [k: string]: this }
interface X { m(): keyof this; a: keyof this }
class B { a!: keyof this }
class C extends B { [k: string]: any }`,
    [],
  ],
];

const cases = programs.flatMap(([title, program, errors]) =>
  [1, 8].map(threads => [`${title}, --threads=${threads}`, program, errors, threads] as const),
);
test.concurrent.each(cases)("%s", async (_title, program, errors, threads) => {
  const files = typeof program === "string" ? { "a.ts": program } : program;
  expect(await check(files, threads)).toEqual({ errors, exitCode: errors.length ? 1 : 0 });
});
