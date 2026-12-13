// The generated `api` of a Convex project has the type of every module, and the modules call each other through it. The type of
// a property of `api` is asked for again while it's being resolved, and whichever answer comes first stays.
import { expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "../../aot/harness/run";

const convex = `type Expand<T extends Record<any, any>> = T extends Record<any, any> ? { [K in keyof T]: T[K] } : never;
export interface Reference<A = any, R = any> {
  readonly args: A;
  readonly returns: R;
}
export interface Registered<A, R> {
  isConvexFunction: true;
  handler: (args: A) => R;
}
interface Context {
  runQuery<Q extends Reference>(query: Q): Promise<Q["returns"]>;
}
export declare function query<R>(definition: { handler: (ctx: Context) => R }): Registered<1, R>;
type FromExport<E> = E extends Registered<infer A, infer R> ? Reference<A, Awaited<R>> : never;
type FromModule<M extends Record<string, any>> = {
  [K in keyof M as M[K]["isConvexFunction"] extends true ? K : never]: FromExport<M[K]>;
};
type ExpandDirectories<O> = O extends Reference ? O : { [K in keyof O]: ExpandDirectories<O[K]> };
export type FilterApi<API, P> = Expand<{
  [M in keyof API as API[M] extends P
    ? M
    : API[M] extends Reference
      ? never
      : FilterApi<API[M], P> extends Record<string, never>
        ? never
        : M]: API[M] extends P ? API[M] : FilterApi<API[M], P>;
}>;
export type ApiFromModules<A extends Record<string, object>> = FilterApi<
  ExpandDirectories<{ [M in keyof A]: FromModule<A[M]> }>,
  Reference
>;
`;
const api = `import type { ApiFromModules, FilterApi, Reference } from "./convex";
import type * as admin from "./admin";
import type * as users from "./users";
declare const fullApi: ApiFromModules<{ admin: typeof admin; users: typeof users }>;
export declare const api: FilterApi<typeof fullApi, Reference>;
`;
const users = `import { api } from "./api";
import { query } from "./convex";
export const load = query({ handler: async () => ({ id: 1 }) });
export const sync = query({ handler: async ctx => ({ user: await ctx.runQuery(api.users.load) }) });
`;

// The errors are those of TypeScript 7.0.2.
const errors = [
  "api.ts(4,15): error TS2502: 'fullApi' is referenced directly or indirectly in its own type annotation.",
  "api.ts(5,22): error TS2502: 'api' is referenced directly or indirectly in its own type annotation.",
  "api.ts(5,44): error TS2615: Type of property 'admin' circularly references itself in mapped type '{ admin: any; users: any; }'.",
  "api.ts(5,44): error TS2615: Type of property 'users' circularly references itself in mapped type '{ admin: any; users: any; }'.",
];
test.concurrent.each([
  ["one function", `export const a = query({ handler: async ctx => ctx.runQuery(api.users.load) });\n`],
  [
    "two functions",
    `export const a = query({ handler: async ctx => ctx.runQuery(api.users.load) });
export const b = query({ handler: async ctx => ctx.runQuery(api.users.load) });
`,
  ],
  [
    "a function that calls two",
    `export const a = query({
  handler: async ctx => [await ctx.runQuery(api.users.load), await ctx.runQuery(api.users.load)],
});
`,
  ],
])("a module of %s", async (_, admin) => {
  using dir = tempDir("check-generated-apis", {
    "a.ts": `import { api } from "./api";\nexport const users = api.users;\n`,
    "admin.ts": `import { api } from "./api";\nimport { query } from "./convex";\n${admin}`,
    "api.ts": api,
    "convex.ts": convex,
    "users.ts": users,
    "tsconfig.json": JSON.stringify({
      compilerOptions: {
        strict: true,
        noImplicitAny: false,
        noEmit: true,
        target: "esnext",
        module: "esnext",
        moduleResolution: "bundler",
        lib: ["esnext", "dom"],
        types: [],
      },
    }),
  });
  const { stdout, stderr, exitCode } = await run([bunExe(), "check", "--no-pretty", "--all"], String(dir), {
    ...bunEnv,
    NO_COLOR: "1",
  });
  const told = (stdout + stderr).match(/^\w+\.ts\(\d+,\d+\): error .*$/gm) ?? [];
  expect(told.sort()).toEqual(errors);
  expect(exitCode).toBe(1);
});
