// The types of `admin.ts` and `posts.ts` lead back to each other through `api`. TypeScript 7.0 finds the names that `posts.ts` doesn't declare while it prints
// a type inside two messages, and loses the errors unless another of its checkers reports them. They're always reported here.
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
const module = (name: string, result: string) => `import { query } from "./library";
import { ${name} } from "./api";
export const list = query({ handler: async c => { return ${result}; } });
`;

test.concurrent.each([1, 2, 8, 64])("names that aren't declared, on %d threads", async threads => {
  using dir = tempDir("check-undeclared-names-in-messages", {
    "tsconfig.json": JSON.stringify({ compilerOptions, include: ["*.ts"] }),
    "library.ts": `type Expand<T extends Record<any, any>> = T extends Record<any, any> ? { [K in keyof T]: T[K] } : never;
export interface Reference<R = any> { result: R }
export interface Registered<R> { run: () => R }
export interface Context { run<Q extends Reference>(query: Q): Promise<Q["result"]> }
export declare function query<R>(options: { handler: (c: Context) => R }): Registered<R>;
type ReferenceTo<F> = F extends Registered<infer R> ? Reference<Awaited<R>> : never;
export type Filter<Api, Kind> = Expand<{
  [M in keyof Api as Api[M] extends Kind ? M : Api[M] extends Reference ? never : M]: Api[M] extends Kind ? Api[M] : Filter<Api[M], Kind>;
}>;
export type ApiOf<Modules extends Record<string, object>> = Filter<
  { [M in keyof Modules]: { [F in keyof Modules[M]]: ReferenceTo<Modules[M][F]> } },
  Reference
>;
`,
    "api.ts": `import type { ApiOf, Filter, Reference } from "./library";
import type * as admin from "./admin";
import type * as users from "./users";
import type * as posts from "./posts";
declare const all: ApiOf<{ admin: typeof admin; users: typeof users; posts: typeof posts }>;
export declare const api: Filter<typeof all, Reference>;
export declare const internal: Filter<typeof all, Reference>;
`,
    "admin.ts": module("api", "{ posts: await c.run(api.posts.list) }"),
    "posts.ts":
      module("internal", "{ admin: await c.run(internal.admin.list) }") +
      "export const first = query({ handler: async () => ({ id: missing }) });\n" +
      "export const second = query({ handler: async () => ({ absent }) });\n",
    "users.ts": module("api", "await c.run(api.posts.list)"),
  });
  const { stdout } = await run([bunExe(), "check", "--no-pretty", `--threads=${threads}`, "-p", "."], String(dir), {
    ...bunEnv,
    NO_COLOR: "1",
  });
  const lines = stdout.split("\n").filter(line => /^posts\.ts\(\d+,\d+\): error TS(2304|18004):/.test(line));
  expect(lines.sort()).toEqual([
    "posts.ts(4,58): error TS2304: Cannot find name 'missing'.",
    "posts.ts(5,55): error TS18004: No value exists in scope for the shorthand property 'absent'. Either declare one or provide an initializer.",
  ]);
});

// Printing the type of `f` inside two messages finds that `missing` isn't declared. The search for a similar name to suggest used to resolve `other` there,
// where errors are discarded.
test.concurrent.each([1, 2, 8, 64])("an alias in reach of a name that isn't declared, on %d threads", async threads => {
  const program = `class C { static { function f<T extends string = (typeof f)["a"]>(x: T) { return missing; } import other = nothing.a; } }`;
  using dir = tempDir("check-alias-in-reach-of-undeclared-name", {
    "tsconfig.json": JSON.stringify({ compilerOptions, files: ["a.ts"] }),
    "a.ts": program,
  });
  const { stdout } = await run([bunExe(), "check", "--no-pretty", `--threads=${threads}`, "-p", "."], String(dir), {
    ...bunEnv,
    NO_COLOR: "1",
  });
  expect(stdout.split("\n")).toContain(
    `a.ts(1,${program.indexOf("nothing") + 1}): error TS2503: Cannot find namespace 'nothing'.`,
  );
});
