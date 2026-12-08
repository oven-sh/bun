// A variable in a cycle can have one type for the first expression that asks for it and `any` for every later one. The errors that the first expression finds
// were lost if it was in another cycle itself.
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
const returnType =
  "error TS7024: Function implicitly has return type 'any' because it does not have a return type annotation and is referenced directly or indirectly in one of its return expressions.";

const generate = "declare function generate<T>(f: () => Generator): T;\n";
const second = "const second = generate(function* () {\n  yield second;\n});\n";
const load = "declare function call<T>(f: () => T): T;\ndeclare function load<T>(): { id: number };\n";
const loaded = "const second = load<typeof second>();\n";
const property = `${generate}const first = generate(function* () {\n  yield second.name;\n  return first;\n});\n${second}export {};\n`;

// The file, and what TypeScript reports for it.
const programs: Record<string, { text: string; imported?: string; errors: string[]; noImplicitAny?: boolean }> = {
  "a property": {
    text: property,
    errors: ["a.ts(3,9): error TS18046: 'second' is of type 'unknown'."],
  },
  "a property, with noImplicitAny": {
    text: property,
    errors: [
      `a.ts(2,24): ${returnType}`,
      `a.ts(2,7): ${variable("first")}`,
      "a.ts(3,9): error TS18046: 'second' is of type 'unknown'.",
      `a.ts(6,25): ${returnType}`,
      `a.ts(6,7): ${variable("second")}`,
    ],
    noImplicitAny: true,
  },
  "a property in an array": {
    text: `${generate}const first = generate(function* () {\n  yield [second.name];\n  return first;\n});\n${second}export {};\n`,
    errors: ["a.ts(3,10): error TS18046: 'second' is of type 'unknown'."],
  },
  "an iteration": {
    text: `${generate}const first = generate(function* () {\n  yield* second;\n  return first;\n});\n${second}export {};\n`,
    errors: [
      "a.ts(3,10): error TS2488: Type 'unknown' must have a '[Symbol.iterator]()' method that returns an iterator.",
    ],
  },
  "a property of an object": {
    text: `${generate}const first = {\n  a: generate(function* () {\n    yield second.name;\n    return first;\n  }),\n};\nconst second = {\n  b: generate(function* () {\n    yield second;\n  }),\n};\nexport {};\n`,
    errors: ["a.ts(4,18): error TS2339: Property 'name' does not exist on type '{ b: unknown; }'."],
  },
  "a property of a conditional expression": {
    text: `${load}const first = call(() => [(1 > 0 ? second : null).name, first]);\n${loaded}export {};\n`,
    errors: [
      "a.ts(3,27): error TS2531: Object is possibly 'null'.",
      "a.ts(3,51): error TS2339: Property 'name' does not exist on type '{ id: number; }'.",
    ],
  },
  "a property that is destructured": {
    text: `${load}const first = call(() => {\n  const { name } = second;\n  return [first, name];\n});\n${loaded}export {};\n`,
    errors: ["a.ts(4,11): error TS2339: Property 'name' does not exist on type '{ id: number; }'."],
  },
  "a property of an import": {
    text: `import "./b";\n${load}export ${loaded}`,
    imported: `import { second } from "./a";\n${load}const first = call(() => [first, second.name]);\n`,
    errors: ["b.ts(4,41): error TS2339: Property 'name' does not exist on type '{ id: number; }'."],
  },
  "an expression that satisfies a type": {
    text: `${load}const first = call(() => {\n  return second satisfies string;\n});\n${loaded}export {};\n`,
    errors: ["a.ts(4,17): error TS1360: Type '{ id: number; }' does not satisfy the expected type 'string'."],
  },
  "an assertion that is checked again": {
    text: `${load}const first = call(() => {\n  return second as string;\n});\n${loaded}export {};\n`,
    errors: [],
  },
  "an expression that isn't in a cycle": {
    text: `${generate}const first = generate(function* () {\n  yield second.name;\n});\n${second}export {};\n`,
    errors: ["a.ts(3,9): error TS18046: 'second' is of type 'unknown'."],
  },
  "an import that the cycle resolves twice": {
    text: `import { third } from "./b";
type Task<R> = { result: R };
declare function task<R>(run: () => R): Task<R>;
export const first = task(() => ({ id: 1, value: third.result }));
export const second = task(() => [third.result]);
`,
    imported: `import { first, second } from "./a";
type Task<R> = { result: R };
declare function task<R>(run: () => R): Task<R>;
declare function start<T extends Task<any>>(task: T): T extends Task<infer R> ? R : never;
export const third = task(() => ({ a: second.result, b: first.result }));
export const id = task(() => start(first).id);
`,
    errors: [],
  },
  "handlers that are called by name": {
    text: `type Handlers = typeof handlers;
declare function invoke<K extends keyof Handlers>(k: K, n: number): Promise<Awaited<ReturnType<Handlers[K]>>>;
const handlers = {
  load: async (n: number) => ({ id: n, ok: true }),
  find: async (n: number) => {
    const { id: first, ...other } = await invoke("load", n);
    const { id: second, ...rest } = await invoke("load", 1);
    return { first, other, second, rest };
  },
};
export const found: string = (null! as Awaited<ReturnType<Handlers["find"]>>).second;
`,
    errors: [],
  },
  "recursive schemas": {
    text: `type Output<T> = T extends { _zod: { output: any } } ? T["_zod"]["output"] : unknown;
type Input<T> = T extends { _zod: { input: any } } ? T["_zod"]["input"] : unknown;
interface Internals<O, I> { output: O; input: I; optional?: true }
interface OptionalInternals<T> extends Internals<Output<T> | undefined, Input<T> | undefined> { optional: true }
interface Schema<N> { _zod: N }
type SomeSchema = { _zod: { output: any; input: any } };
interface ArrayOf<T> extends Schema<Internals<Output<T>[], Input<T>[]>> {}
interface Optional<T> extends Schema<OptionalInternals<T>> {}
type IsOptional = { _zod: { optional: true } };
type Prettify<T> = { [K in keyof T]: T[K] } & {};
type Members<T extends Record<string, any>, N extends "output" | "input"> = Prettify<
  { [K in keyof T as T[K] extends IsOptional ? never : K]: T[K]["_zod"][N] } & {
    [K in keyof T as T[K] extends IsOptional ? K : never]?: T[K]["_zod"][N];
  }
>;
interface ObjectInternals<S extends Record<string, any>> { output: Members<S, "output">; input: Members<S, "input"> }
interface ObjectOf<S extends Record<string, any>> extends Schema<ObjectInternals<S>> {}
declare const z: {
  object<T extends Record<string, any>>(shape: T): ObjectOf<{ -readonly [K in keyof T]: T[K] } & {}>;
  array<T extends SomeSchema>(element: T): ArrayOf<T>;
  optional<T extends SomeSchema>(schema: T): Optional<T>;
};
export const Team = z.object({
  get parent() {
    return z.optional(Team);
  },
  get children() {
    return z.optional(z.array(Team));
  },
});
export type Team = Output<typeof Team>;
`,
    errors: [],
    noImplicitAny: true,
  },
  "a variable that is declared before": {
    text: `${generate}${second}const first = generate(function* () {\n  yield second.name;\n  return first;\n});\nexport {};\n`,
    errors: [],
  },
};

test.concurrent.each(Object.keys(programs))("%s", async name => {
  const { text, imported = "", errors, noImplicitAny = false } = programs[name];
  using dir = tempDir("check-errors-about-types-that-a-cycle-replaces", {
    "tsconfig.json": JSON.stringify({ compilerOptions: { ...compilerOptions, noImplicitAny }, files: ["a.ts"] }),
    "a.ts": text,
    "b.ts": imported,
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

// `files` has a type in the cycle that has no property `id`, but by then `id` has another one.
test.concurrent.each([1, 8])("a pattern that is resolved twice, at %d threads", async threads => {
  using dir = tempDir("check-pattern-that-is-resolved-twice", {
    "tsconfig.json": JSON.stringify({ compilerOptions: { ...compilerOptions, noImplicitAny: false } }),
    "api.ts": `interface Query<R, A> {}
interface Api<E> { use(key: string): [] extends Query<infer R, any> ? R : never }
interface Builder { query<R, A>(options: { load: (a: any) => Promise<R> }): Query<R, A> }
export declare function createApi<E extends Record<string, Query<any, any>>>(endpoints: (b: Builder) => E): Api<E>;
`,
    "billing.ts": `import { createApi } from "./api";
import { files } from "./files";
import { teams } from "./teams";
export const billing = createApi(b => ({
  find: b.query({
    load: async () => {
      const { id } = files.use("get")!;
      return { ...teams, id };
    },
  }),
}));
`,
    "files.ts": `import { createApi } from "./api";
import { billing } from "./billing";
import "./teams";
export const files = createApi(b => ({
  find: b.query({
    load: async () => {
      return { files };
    },
  }),
  get: b.query({
    load: async () => {
      const value = billing;
      return { value };
    },
  }),
}));
`,
    "teams.ts": `import { createApi } from "./api";
import { orders } from "./orders";
export const teams = createApi(b => ({
  list: b.query({
    load: async () => {
      return { orders };
    },
  }),
}));
`,
    "orders.ts": `import { createApi } from "./api";
import { billing } from "./billing";
export const orders = createApi(b => ({
  list: b.query({
    load: async () => {
      return { billing };
    },
  }),
}));
`,
  });
  const command = [bunExe(), "check", "--no-pretty", "--all", `--threads=${threads}`, "-p", "."];
  const { stdout, exitCode } = await run(command, String(dir), { ...bunEnv, NO_COLOR: "1" });
  expect({ errors: stdout.split("\n").filter(line => line.includes("error TS")), exitCode }).toEqual({
    errors: [],
    exitCode: 0,
  });
});
