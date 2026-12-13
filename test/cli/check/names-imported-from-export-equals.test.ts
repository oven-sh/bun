// A name imported from a module with `export = f` is a property of `f` before it's one of the module's other exports. Where that property is a class, an enum or a
// namespace, the name means nothing else. The errors below are TypeScript's.
import { expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "../../aot/harness/run";

const compilerOptions = {
  strict: true,
  noEmit: true,
  target: "esnext",
  module: "preserve",
  moduleResolution: "bundler",
  lib: ["esnext"],
  types: [],
  skipLibCheck: true,
};

test.concurrent.each<[string, Record<string, string>, string[]]>([
  [
    "a class of the namespace beside a namespace",
    {
      "a.d.ts":
        "declare namespace f {\n  class B {\n    a: 1;\n  }\n}\nexport declare namespace B {\n  type t = 1;\n}\nexport = f;\n",
      "u.ts":
        'import { B as Im } from "./a";\nexport let b: Im;\nexport const s: string = new Im();\nexport let t: Im.t;\n',
    },
    [
      "u.ts(3,14): error TS2322: Type 'B' is not assignable to type 'string'.",
      "u.ts(4,15): error TS2702: 'Im' only refers to a type, but is being used as a namespace here.",
    ],
  ],
  [
    "an enum of the namespace beside a namespace",
    {
      "a.d.ts":
        "declare class f {}\ndeclare namespace f {\n  enum B {\n    p,\n  }\n}\nexport declare namespace B {\n  type t = 1;\n}\nexport = f;\n",
      "u.ts": 'import { type B as Im } from "./a";\nexport let b: Im;\nexport const s: string = b!;\n',
    },
    ["u.ts(3,14): error TS2322: Type 'f.B' is not assignable to type 'string'."],
  ],
  [
    "a namespace of the namespace beside an interface",
    {
      "a.d.ts":
        "declare namespace f {\n  namespace B {\n    const p: 1;\n  }\n}\nexport interface B {\n  a: 1;\n}\nexport = f;\n",
      "u.ts": 'import { B as Im } from "./a";\nexport let b: Im;\n',
    },
    ["u.ts(2,15): error TS2709: Cannot use namespace 'Im' as a type."],
  ],
  [
    "a class of another module",
    {
      "a.d.ts": 'declare const f: typeof import("./k");\nexport = f;\n',
      "k.d.ts": "export declare class B {\n  a: 1;\n}\n",
      "u.ts":
        'import { B as Im } from "./a";\nexport let b: Im;\nexport const s: string = b!;\nexport class C implements Im {}\n',
    },
    [
      "u.ts(3,14): error TS2322: Type 'B' is not assignable to type 'string'.",
      "u.ts(4,14): error TS2720: Class 'C' incorrectly implements class 'B'. Did you mean to extend 'B' and inherit its members as a subclass?",
    ],
  ],
  [
    "a class of another module, re-exported",
    {
      "a.d.ts": 'declare const f: typeof import("./k");\nexport = f;\n',
      "k.d.ts": "export declare class B {\n  a: 1;\n}\n",
      "r.ts": 'export { B as Im } from "./a";\n',
      "u.ts": 'import type { Im } from "./r";\nexport const s: string = null! as Im;\n',
    },
    ["u.ts(2,14): error TS2322: Type 'B' is not assignable to type 'string'."],
  ],
  [
    "a class that is re-exported beside a namespace",
    {
      "a.d.ts": 'declare const f: typeof import("./k");\nexport declare namespace B {\n  type t = 1;\n}\nexport = f;\n',
      "k.d.ts": 'export { K as B } from "./l";\n',
      "l.d.ts": "export declare class K {\n  a: 1;\n}\n",
      "u.ts": 'import { B as Im } from "./a";\nexport const s: string = null! as Im;\n',
    },
    ["u.ts(2,14): error TS2322: Type 'K' is not assignable to type 'string'."],
  ],
  [
    "a class that is re-exported beside an interface",
    {
      "a.d.ts": 'declare const f: typeof import("./k");\nexport interface B {\n  b: 1;\n}\nexport = f;\n',
      "k.d.ts": 'export { K as B } from "./l";\n',
      "l.d.ts": "export declare class K {\n  a: 1;\n}\n",
      "u.ts":
        'import { B as Im } from "./a";\nexport const s: { c: 1 } = null! as Im;\nexport const k: string = new Im();\n',
    },
    [
      "u.ts(2,14): error TS2741: Property 'c' is missing in type 'B' but required in type '{ c: 1; }'.",
      "u.ts(3,14): error TS2322: Type 'K' is not assignable to type 'string'.",
    ],
  ],
  [
    "the default beside a function that is exported as the default",
    {
      "a.d.ts": "declare namespace f {\n  const p: 1;\n}\nexport = f;\nexport default function g(): void;\n",
      "r.ts": 'export { default as Im } from "./a";\n',
      "u.ts":
        'import D from "./a";\nimport { Im } from "./r";\nexport const s: string = D.p;\nexport const t: string = Im.p;\n',
    },
    [
      "u.ts(3,14): error TS2322: Type 'number' is not assignable to type 'string'.",
      "u.ts(4,14): error TS2322: Type 'number' is not assignable to type 'string'.",
    ],
  ],
])("%s", async (_, files, errors) => {
  using dir = tempDir("check-export-equals", { ...files, "tsconfig.json": JSON.stringify({ compilerOptions }) });
  for (const threads of [1, 2, 8]) {
    const command = [bunExe(), "check", "--no-pretty", "--all", `--threads=${threads}`];
    const { stdout, stderr, exitCode } = await run(command, String(dir), { ...bunEnv, NO_COLOR: "1" });
    const told = (stdout + stderr).split("\n").filter(line => line.includes("error TS"));
    expect({ told: told.sort(), exitCode }).toEqual({ told: errors, exitCode: errors.length ? 1 : 0 });
  }
});
