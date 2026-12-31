// The error about an instantiation expression like `f<string>` prints the type of `f`, which can lead back to the expression. Its type is known by then,
// so that isn't a cycle. It was reported as one.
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
const noSignatures = (type: string) =>
  `error TS2635: Type '${type}' has no signatures for which the type argument list is applicable.`;
const variable = (name: string) =>
  `error TS7022: '${name}' implicitly has type 'any' because it does not have a type annotation and is referenced directly or indirectly in its own initializer.`;
const returned = (name: string) =>
  `error TS7023: '${name}' implicitly has return type 'any' because it does not have a return type annotation and is referenced directly or indirectly in one of its return expressions.`;

// The files, and what TypeScript reports for them.
const programs: Record<string, { files: Record<string, string>; errors: string[] }> = {
  "in a function that a call receives": {
    files: {
      "a.ts": "export const list = [1].map(x => first<string>);\nexport function first() { return list; }\n",
    },
    errors: [`a.ts(1,40): ${noSignatures("() => {}[]")}`],
  },
  "of an arrow function": {
    files: { "a.ts": "export const list = [1].map(x => first<string>);\nconst first = () => list;\n" },
    errors: [`a.ts(1,40): ${noSignatures("() => {}[]")}`],
  },
  "with too many type arguments": {
    files: {
      "a.ts":
        "export const list = [1].map(x => first<string, number>);\nexport function first<T>(x: T) { return list; }\n",
    },
    errors: [`a.ts(1,40): ${noSignatures("<T>(x: T) => {}[]")}`],
  },
  "in an object that a call receives": {
    files: {
      "a.ts":
        "declare function id<T>(x: T): T;\nexport const value = id({ get: read<string> });\nexport function read() { return value; }\n",
    },
    errors: [`a.ts(2,37): ${noSignatures("() => { get: {}; }")}`],
  },
  "as the tag of a template": {
    files: { "a.ts": "export const text = (tag<string>)`a`;\nexport function tag() { return text; }\n" },
    errors: ["a.ts(1,21): error TS2349: This expression is not callable.", `a.ts(1,26): ${noSignatures("() => any")}`],
  },
  "in a type alias": {
    files: {
      "a.ts": "export type Read = typeof read<string>;\nexport function read() { return null! as Read; }\n",
    },
    errors: [`a.ts(1,32): ${noSignatures("() => typeof read<string>")}`],
  },
  "in the type of a variable": {
    files: {
      "a.ts": "export const value: typeof read<string> = null!;\nexport function read() { return value; }\n",
    },
    errors: [`a.ts(1,33): ${noSignatures("() => typeof read<string>")}`],
  },
  "of an import that calls the variable": {
    files: {
      "a.ts": 'import { read } from "./b";\nexport const value = { self: () => value, read: read<string> };\n',
      "b.ts": 'import { value } from "./a";\nexport function read(x?: string) { return value(); }\n',
    },
    errors: [
      `a.ts(2,14): ${variable("value")}`,
      `a.ts(2,54): ${noSignatures("(x?: string | undefined) => any")}`,
      `b.ts(2,17): ${returned("read")}`,
    ],
  },
  // This is in a cycle without the message, too.
  "of a function that returns the variable": {
    files: { "a.ts": "export const value = (read<string>);\nexport function read() { return value; }\n" },
    errors: [
      `a.ts(1,14): ${variable("value")}`,
      `a.ts(1,28): ${noSignatures("() => any")}`,
      `a.ts(2,17): ${returned("read")}`,
    ],
  },
  // TypeScript 7.1 checks the returned expression before it asks for the return type of the function, so the type is
  // known here too. TypeScript 7.0 asked for the return type first, and this was a cycle.
  "of a function that returns it": {
    files: { "a.ts": "export function read() { return read<string>; }\n" },
    errors: [`a.ts(1,38): ${noSignatures("() => {}")}`],
  },
};

test.concurrent.each(Object.keys(programs))("%s", async name => {
  const { files, errors } = programs[name];
  using dir = tempDir("check-instantiation-expressions-in-cycles", {
    "tsconfig.json": JSON.stringify({ compilerOptions, files: Object.keys(files) }),
    ...files,
  });
  for (const threads of [1, 2, 8, 64]) {
    const command = [bunExe(), "check", "--no-pretty", "--all", `--threads=${threads}`, "-p", "."];
    const { stdout, exitCode } = await run(command, String(dir), { ...bunEnv, NO_COLOR: "1" });
    const found = stdout
      .split("\n")
      .filter(line => line.includes("error TS"))
      .sort();
    expect({ threads, errors: found, exitCode }).toEqual({ threads, errors, exitCode: 1 });
  }
});
