// A type predicate is compared to its parameter while the type of the function's variable is resolved, so a type that the comparison requests may be in resolution.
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

const ring = (returned: string) => ({
  "guard.ts": `import type { I } from "./interface";\nexport const guard = (x: I): ${returned} => ${returned.startsWith("asserts") ? "{}" : "true"};\n`,
  "interface.ts": `import { C } from "./class";\nexport interface I extends C {}\n`,
  "class.ts": `import { guard } from "./guard";\nexport class C extends guard { c!: string }\n`,
});
const implicit =
  "guard.ts(2,14): error TS7022: 'guard' implicitly has type 'any' because it does not have a type annotation and is referenced directly or indirectly in its own initializer.";
const inRing = [
  "class.ts(2,14): error TS2310: Type 'C' recursively references itself as a base type.",
  "class.ts(2,14): error TS2506: 'C' is referenced directly or indirectly in its own base expression.",
  implicit,
  "interface.ts(2,18): error TS2310: Type 'I' recursively references itself as a base type.",
];
const ofItself = (type: string) => ({
  "guard.ts": `import * as self from "./guard";\nexport const guard = (x: typeof self): x is ${type} => true;\n`,
});
const notAssignable = (column: number) =>
  `guard.ts(2,${column}): error TS2677: A type predicate's type must be assignable to its parameter's type.`;

// The errors are those of TypeScript 7.0.2.
test.concurrent.each<[string, object, Record<string, string>, string[]]>([
  ["a predicate of any", {}, ring("x is any"), inRing],
  ["a predicate of never", {}, ring("x is never"), inRing],
  ["an assertion of any", {}, ring("asserts x is any"), inRing],
  [
    "a predicate of the parameter's own type",
    {},
    ring("x is I"),
    ["class.ts(2,24): error TS2507: Type '(x: I) => x is I' is not a constructor function type."],
  ],
  [
    "no predicate",
    {},
    ring("boolean"),
    ["class.ts(2,24): error TS2507: Type '(x: I) => boolean' is not a constructor function type."],
  ],
  ["a type without the property", { exactOptionalPropertyTypes: true }, ofItself("{}"), [implicit, notAssignable(45)]],
  ["a primitive type", { exactOptionalPropertyTypes: true }, ofItself("string"), [implicit, notAssignable(45)]],
  ["a type without the property, not exact", {}, ofItself("{}"), [notAssignable(45)]],
  [
    "a class whose property is the function",
    { exactOptionalPropertyTypes: true },
    {
      "alias.ts": `export type A = typeof import("./guard")["guard"];\n`,
      "guard.ts": `import type { C, G } from "./class";\nexport const guard = (x: C): x is G => true;\n`,
      "class.ts": `import type { A } from "./alias";\nexport class C { a: A }\nexport interface G {}\n`,
    },
    [
      "alias.ts(1,13): error TS2456: Type alias 'A' circularly references itself.",
      "class.ts(2,18): error TS2502: 'a' is referenced directly or indirectly in its own type annotation.",
      implicit,
      notAssignable(35),
    ],
  ],
])("%s", async (_, options, files, errors) => {
  using dir = tempDir("check-types-in-predicates", {
    ...files,
    "tsconfig.json": JSON.stringify({ compilerOptions: { ...compilerOptions, ...options } }),
  });
  const { stdout, stderr, exitCode } = await run([bunExe(), "check", "--no-pretty", "--all"], String(dir), {
    ...bunEnv,
    NO_COLOR: "1",
  });
  const told = (stdout + stderr).split("\n").filter(line => line.includes("error TS"));
  expect({ told: told.sort(), exitCode }).toEqual({ told: errors, exitCode: 1 });
});
