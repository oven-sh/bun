import { expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "../../aot/harness/run";

test.each([
  ["class C<T> { a!: T }\ntype A<U> = typeof C<string>;\nconst x: never = null! as A<1>;\n", "typeof C<string>"],
  [
    "declare function f<T>(x: T): T;\ntype A<U> = typeof f<string>;\nconst x: never = null! as A<1>;\n",
    "typeof f<string>",
  ],
  ["declare function f<T>(x: T): T;\ntype A<U> = typeof f<U>;\nconst x: never = null! as A<1>;\n", "(x: 1) => 1"],
])("a generic alias of a type query with type arguments %#", async (text, printed) => {
  using dir = tempDir("check-type-query-with-type-arguments", {
    "tsconfig.json": JSON.stringify({ compilerOptions: { strict: true, noEmit: true, lib: ["esnext"], types: [] } }),
    "a.ts": text,
  });
  const command = [bunExe(), "check", "--no-pretty", "--all"];
  const { stdout } = await run(command, String(dir), { ...bunEnv, NO_COLOR: "1" });
  expect(stdout.split("\n").filter(line => line.includes("error TS"))).toEqual([
    `a.ts(3,7): error TS2322: Type '${printed}' is not assignable to type 'never'.`,
  ]);
});
