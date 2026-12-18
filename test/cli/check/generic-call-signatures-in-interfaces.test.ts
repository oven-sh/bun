// The call signatures of an interface that doesn't mention `this` are the declared ones. They used to be instantiated for the `this` type that it doesn't
// have, with copies of their type parameters. Then a constraint named the copy of another one, and what it's compared with named the declared one.
import { expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "../../aot/harness/run";

const get = "<T, K extends keyof T>(object: T, key: K): T[K]";
const getter = (name: string, heritage = "") => `interface ${name} ${heritage}{ ${get} }\n`;

// What TypeScript 7.2 reports. Until TypeScript 7.1 the generic interfaces had TS2322 at 4,14: `getCanonicalSignature` put the declared
// type parameters into the signature of `B<1>`, and its constraint still named their copies (microsoft/TypeScript#65777).
test.concurrent.each([
  ["a function", `${getter("Get")}function get${get} { return object[key]; }\nexport const same: Get = get;\n`, []],
  [
    "an argument",
    `${getter("Get")}declare function use(get: Get): void;\ndeclare function get${get};\nuse(get);\n`,
    [],
  ],
  ["another interface", `${getter("A")}${getter("B")}declare const a: A;\nexport const b: B = a;\n`, []],
  [
    "interfaces with a base type",
    `interface Base { name?: string }\n${getter("A", "extends Base ")}${getter("B", "extends Base ")}declare const a: A;\nexport const b: B = a;\n`,
    [],
  ],
  [
    "construct signatures",
    "interface A { new <T, K extends T>(of: T, part: K): { part: K } }\ninterface B { new <T, K extends T>(of: T, part: K): { part: K } }\ndeclare const a: A;\nexport const b: B = a;\n",
    [],
  ],
  [
    "a function with another constraint",
    `${getter("Get")}declare function get<T, K extends string>(object: T, key: K): K;\nexport const same: Get = get;\n`,
    ["3,14 TS2322"],
  ],
  [
    "generic interfaces",
    `interface A<X> { ${get}; x?: X }\ninterface B<X> { ${get}; x?: X }\ndeclare const a: A<1>;\nexport const b: B<1> = a;\n`,
    [],
  ],
] as [string, string, string[]][])("a generic call signature in an interface: %s", async (_, source, expected) => {
  using dir = tempDir("check-generic-signature-in-interface", {
    "tsconfig.json": JSON.stringify({ compilerOptions: { strict: true, noEmit: true, lib: ["esnext"], types: [] } }),
    "main.ts": source.includes("export ") ? source : `${source}export {};\n`,
  });
  const { stdout, stderr } = await run([bunExe(), "check", "--no-pretty", "--all"], String(dir), {
    ...bunEnv,
    NO_COLOR: "1",
  });
  const errors = (stdout + stderr).matchAll(/^main\.ts\((\d+,\d+)\): error (TS\d+)/gm);
  expect([...errors].map(([, at, code]) => `${at} ${code}`)).toEqual(expected);
});
