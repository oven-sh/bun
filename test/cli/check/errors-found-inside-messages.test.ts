// While a type is printed inside the message of an error that was found while a type was printed inside a message, TypeScript drops the errors that it finds.
// So whether an error in `a.ts` is told depends on which file comes there first: the first file of the program, which finds it inside one message. On two
// threads the check of `a.ts` itself came there first, inside two messages, dropped the error, and left what it had found to the check of `b.ts`, which then
// looked no further: no check told the error.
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

async function check(dir: string, threads: number) {
  const { stdout } = await run([bunExe(), "check", "--no-pretty", `--threads=${threads}`, "-p", "."], dir, {
    ...bunEnv,
    NO_COLOR: "1",
  });
  return stdout
    .split("\n")
    .filter(line => line.includes("error TS"))
    .sort();
}

const places = {
  "the result of a method": (e: string) =>
    `export const o = { m() { return ${e}; } };\nexport const f2 = (a: typeof o) => o;`,
  "a function in a result": (e: string) => `export const f2 = (a: number) => ({ r: () => ${e} });`,
  "a parameter's default": (e: string) =>
    `export const f2 = (a = () => ${e}, b = C0.s(null!)) => { if (a) return { r: 1 }; return b; };`,
};
const errors = [
  ["TS2304", "nowhere"],
  ["TS2322", `((o: { r: number }) => o)({ r: "a" })`],
  ["TS2345", `C0.s("a")`],
  ["TS2554", "C0.s()"],
  ["TS2769", "C0.o(null!, 2n)"],
];

test.concurrent.each(
  errors.flatMap(([code, e]) => Object.entries(places).map(([name, place]) => [code, name, place(e)] as const)),
)("%s in %s", async (code, _, declarations) => {
  using dir = tempDir("check-errors-inside-messages", {
    "tsconfig.json": JSON.stringify({ compilerOptions, files: ["a.ts", "b.ts"] }),
    "a.ts": `import { C0, f1 } from "./b";\n${declarations}\nexport const q0: never = [f1(1)];\n`,
    "b.ts": `import { f2 } from "./a";
export class C0 {
  static s(a: number): number { return a; }
  static o(a: string, b: number): number;
  static o(a: number, b: string): string;
  static o(a: any, b: any): any { return a; }
}
export function f1(a: number) { return () => [2n].map(f2)[0]; }
`,
  });
  const expected = await check(String(dir), 1);
  expect(expected.some(line => line.startsWith("a.ts(2,") && line.includes(code))).toBe(true);
  for (let i = 0; i < 6; i++) expect(await check(String(dir), 2)).toEqual(expected);
});

// The cycle of `internal` and the one of `list` in `posts.ts` are found while a type is printed inside two messages.
test.concurrent("cycles in other files", async () => {
  const module = (name: string, result: string) => `import { query } from "./library";
import { ${name} } from "./api";
export const list = query({ handler: async c => { return ${result}; } });
`;
  using dir = tempDir("check-cycles-inside-messages", {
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
    "posts.ts": module("internal", "{ admin: await c.run(internal.admin.list) }"),
    "users.ts": module("api", "await c.run(api.posts.list)"),
  });
  for (const threads of [1, 2, 8, 64]) {
    const lines = await check(String(dir), threads);
    expect(lines.map(line => line.match(/^.*?: error TS\d+/)?.[0])).toEqual([
      "admin.ts(3,14): error TS7022",
      "admin.ts(3,29): error TS7023",
      "admin.ts(3,79): error TS2615",
      "admin.ts(3,79): error TS2615",
      "admin.ts(3,79): error TS2615",
      "api.ts(6,22): error TS2502",
      "users.ts(3,14): error TS7022",
      "users.ts(3,29): error TS7023",
    ]);
  }
});
