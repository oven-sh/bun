import { expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "../../aot/harness/run";

async function check(text: string) {
  const compilerOptions = {
    strict: true,
    noEmit: true,
    target: "esnext",
    module: "preserve",
    types: [],
    noUnusedLocals: true,
  };
  using dir = tempDir("check-import-type-arguments", {
    "a.ts":
      "export interface I { a: 1 }\nexport interface G<T> { g: T }\nexport interface D<T, U = 1> { d: [T, U] }\nexport type A<T> = T[];\nexport enum E { x }\nexport default { m<T>(t: T): T { return t; } };\nexport namespace N { export const o = { m<T>(t: T): T { return t; } } }\n",
    "b.ts": "export interface X { x: 1 }\nexport interface Y { y: 1 }\n",
    "c.ts": text,
    "tsconfig.json": JSON.stringify({ compilerOptions }),
  });
  const command = [bunExe(), "check", "--no-pretty", "--all"];
  const { stdout, stderr, exitCode } = await run(command, String(dir), { ...bunEnv, NO_COLOR: "1" }, 60_000);
  const errors = Array.from(
    (stdout + stderr).matchAll(/(\w+\.ts)\((\d+),(\d+)\): error (TS\d+)/g),
    m => `${m[1]}:${m[2]}:${m[3]} ${m[4]}`,
  );
  return { errors: errors.sort(), exitCode };
}

const unused = "c.ts:1:10 TS6133";
test.each([
  ["import('./a').G<X>", []],
  ["import('./a').D<X>", []],
  ["import('./a').A<X>", []],
  ["import('./a').G<import('./a').A<X>>", []],
  ["import('./a').None<X>", [unused, "c.ts:2:29 TS2694"]],
  ["import('./a').I<X>", [unused, "c.ts:2:15 TS2315"]],
  ["import('./a').E<X>", [unused, "c.ts:2:15 TS2315"]],
  ["import('./a').G<X, X>", [unused, "c.ts:2:15 TS2314"]],
  ["import('./a').G<import('./a').None<X>>", [unused, "c.ts:2:45 TS2694"]],
  ["import('./a').None<import('./none').A<X>>", [unused, "c.ts:2:29 TS2694"]],
  ["typeof import('./a').default.m<X>", []],
  ["typeof import('./a').default.m<Wrong>", [unused, "c.ts:2:46 TS2304"]],
  ["typeof import('./a').default.none<X>", [unused, "c.ts:2:44 TS2694"]],
  ["typeof import('./a').N.o.m<X>", []],
  ["typeof import('./a').N.o.m<Wrong>", [unused, "c.ts:2:42 TS2304"]],
  ["import('./a').G<{ t: X }>", [unused]],
  ["import('./a').G<{ t: Wrong }>", [unused]],
  ["import('./a').G<(x: Wrong) => Wrong>", [unused]],
  ["import('./a').G<[{ t: Wrong }, X]>", []],
  ["import('./a').G<import('./a').A<{ t: import('./none').A }>>", [unused]],
  ["import('./a').G<{ t: Wrong } | Wrong>", [unused, "c.ts:2:46 TS2304"]],
])("%s", async (type, errors) => {
  expect(await check(`import { X } from "./b";\nexport let x: ${type};\n`)).toEqual({
    errors,
    exitCode: errors.length ? 1 : 0,
  });
});

test("a member of an object type that the file reads", async () => {
  const text = `import { X } from "./b";\nexport declare const x: import('./a').G<{ t: Wrong; u: Wrong }>;\nexport const t: X = x.g.t;\n`;
  expect(await check(text)).toEqual({ errors: ["c.ts:2:46 TS2304"], exitCode: 1 });
});
