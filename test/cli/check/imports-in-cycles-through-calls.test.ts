// A call in a cycle can lead to an import that is still being resolved, and then its type is resolved once more, inside. The import has the type that the outer
// resolution finds. It had the one that the inner resolution finds, which is `any`, and errors were lost.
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
};
const variable = (name: string) =>
  `error TS7022: '${name}' implicitly has type 'any' because it does not have a type annotation and is referenced directly or indirectly in its own initializer.`;
const missing = (type: string) =>
  `error TS2741: Property 'name' is missing in type '${type}' but required in type '{ name: string; }'.`;

const first =
  'import { second } from "./b";\ndeclare const call: any;\nexport const first = { value: call(second) };\n';
const second =
  'import { first } from "./a";\nexport const second = first;\nexport const other: { name: string } = first;\n';

// The files, and what TypeScript reports for them.
const programs: Record<string, { files: Record<string, string>; errors: string[]; noImplicitAny?: boolean }> = {
  "an argument of a call": {
    files: { "a.ts": first, "b.ts": second },
    errors: [`b.ts(3,14): ${missing("{ value: any; }")}`],
  },
  "an argument of a call, with noImplicitAny": {
    files: { "a.ts": first, "b.ts": second },
    errors: [
      `a.ts(3,14): ${variable("first")}`,
      `b.ts(2,14): ${variable("second")}`,
      `b.ts(3,14): ${missing("{ value: any; }")}`,
    ],
    noImplicitAny: true,
  },
  "a property of an argument of a generic function": {
    files: {
      "a.ts":
        'import { second } from "./b";\ndeclare function id<T>(x: T): T;\nexport const first = id({ second, get() {} });\n',
      "b.ts": second,
    },
    errors: [`b.ts(3,14): ${missing("{ second: any; get(): void; }")}`],
  },
  "an export of an import": {
    files: {
      "a.ts": first,
      "b.ts": second.replace("./a", "./c"),
      "c.ts": 'export { first } from "./a";\n',
    },
    errors: [`b.ts(3,14): ${missing("{ value: any; }")}`],
  },
  "a property of the import": {
    files: {
      "a.ts": first,
      "b.ts": 'import { first } from "./a";\nexport const second = first;\nfirst.missing;\n',
    },
    errors: ["b.ts(3,7): error TS2339: Property 'missing' does not exist on type '{ value: any; }'."],
  },
  "no call": {
    files: {
      "a.ts": 'import { second } from "./b";\nexport const first = { value: second };\n',
      "b.ts": second,
    },
    errors: [],
  },
};

test.concurrent.each(Object.keys(programs))("%s", async name => {
  const { files, errors, noImplicitAny = false } = programs[name];
  using dir = tempDir("check-imports-in-cycles-through-calls", {
    "tsconfig.json": JSON.stringify({
      compilerOptions: { ...compilerOptions, noImplicitAny },
      files: Object.keys(files),
    }),
    ...files,
  });
  for (const threads of [1, 2, 8, 64]) {
    const command = [bunExe(), "check", "--no-pretty", "--all", `--threads=${threads}`, "-p", "."];
    const { stdout, exitCode } = await run(command, String(dir), { ...bunEnv, NO_COLOR: "1" });
    const found = stdout
      .split("\n")
      .filter(line => line.includes("error TS"))
      .sort();
    expect({ threads, errors: found, exitCode }).toEqual({ threads, errors, exitCode: errors.length ? 1 : 0 });
  }
});
