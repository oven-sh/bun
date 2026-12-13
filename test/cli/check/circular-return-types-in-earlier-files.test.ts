// `wrap(f)(a)` in `f` leads back to the return type of `f` through the return type annotation of `wrap`. TypeScript reports TS2577 at that annotation.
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
};
const wrap =
  "export declare function wrap<F extends (...a: any[]) => any>(f: F): (...a: Parameters<F>) => ReturnType<F>;\n";
const implicit = (name: string) =>
  `error TS7023: '${name}' implicitly has return type 'any' because it does not have a return type annotation and is referenced directly or indirectly in one of its return expressions.`;
const circular = "error TS2577: Return type annotation circularly references itself.";

test.concurrent.each([
  [
    "in the same file",
    { "m.ts": wrap + "export function f(a: any) { return wrap(f)(a); }\n" },
    [`m.ts(1,94): ${circular}`, `m.ts(2,17): ${implicit("f")}`],
  ],
  [
    "in a later file",
    {
      "m.ts": `import { f } from "./n";\n${wrap}export const q: string = f(1);\n`,
      "n.ts": `import { wrap } from "./m";\nexport function f(a: any) { return wrap(f)(a); }\n`,
    },
    [`m.ts(2,94): ${circular}`, `n.ts(2,17): ${implicit("f")}`],
  ],
  [
    "in an earlier file that doesn't import the later one",
    {
      "m.ts": `import { pick } from "./n";\nexport class A {\n  static a = pick(A, "a");\n}\n`,
      "n.ts": "export declare function pick<T, K extends keyof T>(x: T, k: K): T[K];\n",
    },
    [
      "m.ts(3,10): error TS7022: 'a' implicitly has type 'any' because it does not have a type annotation and is referenced directly or indirectly in its own initializer.",
    ],
  ],
  [
    "in an earlier file that imports the later one",
    {
      "m.ts": `import { invoke } from "./n";\nexport const handlers = { a: () => ({ v: invoke("a") }) };\n`,
      "n.ts":
        `import { handlers } from "./m";\ntype Handlers = typeof handlers;\n` +
        "export declare function invoke<K extends keyof Handlers>(name: K): ReturnType<Handlers[K]>;\n",
    },
    [`m.ts(2,27): ${implicit("a")}`],
  ],
] as const)("%s", async (_, files, expected) => {
  using dir = tempDir("check-circular-return-types", {
    "tsconfig.json": JSON.stringify({ compilerOptions, files: ["m.ts"] }),
    ...files,
  });
  for (const threads of [1, 2, 8, 64]) {
    const { stdout } = await run([bunExe(), "check", "--no-pretty", `--threads=${threads}`, "-p", "."], String(dir), {
      ...bunEnv,
      NO_COLOR: "1",
    });
    expect(
      stdout
        .split("\n")
        .filter(line => line.includes("error TS"))
        .sort(),
    ).toEqual([...expected]);
  }
});
