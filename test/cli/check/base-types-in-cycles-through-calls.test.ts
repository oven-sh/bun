// The base types of an interface lead back to it through calls. TypeScript keeps the members that it resolves on the way until it has the base types, so a second
// call doesn't find the cycle again. The errors below are TypeScript's.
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

const ring = `export interface Plugin<N extends string, R> { name: N; setup: (ctx: any) => R }
export declare function definePlugin<const N extends string, R>(p: { name: N; setup: (ctx: any) => R }): Plugin<N, R>;
type UTI<U> = (U extends any ? (k: U) => void : never) extends (k: infer I) => void ? I : never;
export type PluginCtx<P extends readonly Plugin<any, any>[]> = UTI<P[number] extends infer X ? X extends Plugin<infer N, infer R> ? { [K in N]: R } : never : never>;
`;

const admin = `import { definePlugin } from "./ring";
import type { Ctx } from "./app";
export const adminPlugin = definePlugin({ name: "admin", setup: (c: Ctx) => ({}) });
`;

test.concurrent.each<[string, Record<string, string>, string[]]>([
  [
    "a context of all plugins",
    {
      "ring.ts": ring,
      "admin.ts": admin,
      "orders.ts": `import { definePlugin } from "./ring";
import type { Ctx } from "./app";
export const ordersPlugin = definePlugin({ name: "orders", setup: (c: Ctx) => ({ get: (n: number) => c }) });
`,
      "app.ts": `import type { PluginCtx } from "./ring";
import { ordersPlugin } from "./orders";
import { adminPlugin } from "./admin";
const plugins = [ordersPlugin, adminPlugin] as const;
export interface Ctx extends PluginCtx<typeof plugins> {}
`,
    },
    ["app.ts(4,7) TS7022", "app.ts(5,18) TS2310", "orders.ts(3,14) TS7022"],
  ],
  [
    "a plugin that calls another one",
    {
      "ring.ts": ring,
      "admin.ts": admin,
      "orders.ts": `import { definePlugin } from "./ring";
import type { Ctx } from "./app";
export const ordersPlugin = definePlugin({ name: "orders", setup: (c: Ctx) => ({
  sync: (n: number) => c.admin.list(1) }) });
`,
      "app.ts": `import type { PluginCtx } from "./ring";
import { ordersPlugin } from "./orders";
import { adminPlugin } from "./admin";
const plugins = [ordersPlugin, adminPlugin] as const;
export interface Ctx extends PluginCtx<typeof plugins> {}
`,
    },
    ["app.ts(4,7) TS7022", "app.ts(5,18) TS2310", "orders.ts(3,14) TS7022", "orders.ts(4,24) TS18046"],
  ],
])("%s", async (_, files, errors) => {
  using dir = tempDir("check-base-types", { ...files, "tsconfig.json": JSON.stringify({ compilerOptions }) });
  for (const threads of [1, 8]) {
    const command = [bunExe(), "check", "--no-pretty", "--all", `--threads=${threads}`];
    const { stdout, stderr, exitCode } = await run(command, String(dir), { ...bunEnv, NO_COLOR: "1" });
    const told = (stdout + stderr).matchAll(/^(\S+\(\d+,\d+\)): error (TS\d+)/gm);
    expect({ told: [...told].map(([, at, code]) => `${at} ${code}`).sort(), exitCode }).toEqual({
      told: errors,
      exitCode: 1,
    });
  }
});
