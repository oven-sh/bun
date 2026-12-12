// Services that call each other, as with Effect's `Tag` and `Effect.gen`. A call in a cycle keeps its signature, and the return type of the signature is
// requested again where the cycle isn't visible. TypeScript reports no errors.
import { expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "../../aot/harness/run";

const files = {
  "effect.ts": `export declare const EffectTypeId: unique symbol;
export declare class YieldWrap<T> { #value: T; constructor(value: T) }
export declare namespace YieldWrap { type Get<T> = T extends YieldWrap<infer A> ? A : never }
export interface EffectGenerator<T extends YieldWrap<any>> { next(...args: ReadonlyArray<any>): IteratorResult<T, Success<YieldWrap.Get<T>>> }
export interface Effect<out A, out E = never, out R = never> { readonly [EffectTypeId]: { readonly _A: () => A; readonly _E: () => E; readonly _R: () => R }; [Symbol.iterator](): EffectGenerator<YieldWrap<Effect<A, E, R>>> }
export type Success<T extends Effect<any, any, any>> = [T] extends [Effect<infer A, infer _E, infer _R>] ? A : never;
export declare const succeed: <A>(a: A) => Effect<A>;
export declare const gen: <Eff extends YieldWrap<Effect<any, any, any>>, AEff>(f: () => Generator<Eff, AEff, never>) => Effect<AEff>;
export declare const Tag: <const Id extends string>(id: Id) => <Self, Shape>() => Effect<Shape> & (new () => { id: Id; self: Self });
`,
  "teams.ts": `import * as Effect from "./effect";
import { Tag } from "./effect";
import { Billing } from "./billing";
import { Orders } from "./orders";
const list0 = (n: number) => Effect.gen(function* () { return { id: 1, ok: true, v0: (yield* find2(1)) }; });
const sum1 = (n: number) => Effect.gen(function* () { return { id: 1, ok: true, v0: n > 1 ? (yield* (yield* Billing).sync1(2)) : null }; });
const find2 = (n: number) => Effect.gen(function* () { const c1 = (yield* (yield* Orders).find0(2)); if (!c1) throw 1; return { id: 1, ok: true, v0: (yield* (yield* Billing).sync1(2)).id, v1: [c1].map(x => x.ok) }; });
const makeTeams = Effect.succeed({ list0, sum1, find2 });
export class Teams extends Tag('teams')<Teams, Effect.Success<typeof makeTeams>>() {}
`,
  "billing.ts": `import * as Effect from "./effect";
import { Tag } from "./effect";
import { Orders } from "./orders";
import { Teams } from "./teams";
const makeBilling = Effect.gen(function* () {
  const sync1 = (n: number) => Effect.gen(function* () { return (yield* (yield* Orders).find0(2)); });
  return { sync1 };
});
export class Billing extends Tag('billing')<Billing, Effect.Success<typeof makeBilling>>() {}
`,
  "orders.ts": `import * as Effect from "./effect";
import { Tag } from "./effect";
import { Teams } from "./teams";
const makeOrders = Effect.gen(function* () {
  const find0 = (n: number) => Effect.gen(function* () { const c1 = (yield* (yield* Teams).sum1(2)); if (!c1) throw 1; return { ...(yield* (yield* Teams).find2(2)), id: n, ok: true, v1: [c1].map(x => x.id) }; });
  return { find0 };
});
export class Orders extends Tag('orders')<Orders, Effect.Success<typeof makeOrders>>() {}
`,
  "a.ts": `import type * as Effect from "./effect"; import { Billing } from "./billing"; import { Orders } from "./orders"; import { Teams } from "./teams";
export const k2: { id: number; ok: boolean } = (null! as Effect.Success<ReturnType<(Effect.Success<typeof Teams>)['sum1']>>);
`,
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
};

test.concurrent.each([1, 8])("services that call each other, with %d threads", async threads => {
  using dir = tempDir("check-services", files);
  const command = [bunExe(), "check", "--no-pretty", "--all", `--threads=${threads}`];
  const { stdout, stderr, exitCode } = await run(command, String(dir), { ...bunEnv, NO_COLOR: "1" });
  const told = (stdout + stderr).split("\n").filter(line => line.includes("error TS"));
  expect({ told, exitCode }).toEqual({ told: [], exitCode: 0 });
});
