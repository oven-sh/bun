// The members of a union are compared with each other, and comparing two classes may need the return type that the union is for. TypeScript
// reports that cycle. `bun check` didn't compare classes if neither derives from the other, and whether it reported a cycle through several
// files depended on the number of threads.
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
const returned = (name: string) =>
  `error TS7023: '${name}' implicitly has return type 'any' because it does not have a return type annotation and is referenced directly or indirectly in one of its return expressions.`;

const base = "export class Base { clone() { return clone(this); } }\n";
const clone = "export function clone(x: unknown) { return x ? new A() : new B(); }\n";
const both = [`a.ts(1,21): ${returned("clone")}`, `a.ts(4,17): ${returned("clone")}`];

// The files, and what TypeScript reports for them.
const programs: Record<string, { files: Record<string, string>; errors: string[] }> = {
  "classes that don't derive from each other": {
    files: { "a.ts": `${base}class A extends Base {}\nclass B extends Base { b() {} }\n${clone}` },
    errors: both,
  },
  "a class that derives from the other": {
    files: { "a.ts": `${base}class A extends Base {}\nclass B extends A { b() {} }\n${clone}` },
    errors: both,
  },
  "a class that lacks a property of the other": {
    files: { "a.ts": `${base}class A extends Base { a = 1; }\nclass B extends Base { b = 1; }\n${clone}` },
    errors: [],
  },
  "a return type that is written": {
    files: {
      "a.ts": `${base.replace("clone()", "clone(): Base")}class A extends Base {}\nclass B extends Base { b() {} }\n${clone}`,
    },
    errors: [],
  },
  "several files": {
    files: {
      "base.ts": `import { clone } from "./clone";\n${base}`,
      "classes.ts":
        'import { Base } from "./base";\nexport class A extends Base {}\nexport class B extends Base { b() {} }\n',
      "clone.ts": `import { A, B } from "./classes";\n${clone}`,
      "one.ts": 'import { clone } from "./clone";\nexport const one = clone(1);\n',
      "all.ts": 'import { A, B } from "./classes";\nexport const all = [new A(), new B()].map(x => x.clone());\n',
    },
    errors: [`base.ts(2,21): ${returned("clone")}`, `clone.ts(2,17): ${returned("clone")}`],
  },
};

test.concurrent.each(Object.keys(programs))("%s", async name => {
  const { files, errors } = programs[name];
  using dir = tempDir("check-classes-compared-in-cycles", {
    "tsconfig.json": JSON.stringify({ compilerOptions, files: Object.keys(files) }),
    ...files,
  });
  for (const threads of [1, 2, 3, 8, 64]) {
    const command = [bunExe(), "check", "--no-pretty", "--all", `--threads=${threads}`, "-p", "."];
    const { stdout, exitCode } = await run(command, String(dir), { ...bunEnv, NO_COLOR: "1" });
    const found = stdout
      .split("\n")
      .filter(line => line.includes("error TS"))
      .sort();
    expect({ threads, errors: found, exitCode }).toEqual({ threads, errors, exitCode: errors.length ? 1 : 0 });
  }
});
