import { expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "../../aot/harness/run";

async function check(files: Record<string, string>, noImplicitAny: boolean, threads: number) {
  const tsconfig = JSON.stringify({
    compilerOptions: { strict: true, noImplicitAny, noEmit: true, target: "esnext", module: "preserve", types: [] },
  });
  using dir = tempDir("check-properties-in-a-cycle", { "tsconfig.json": tsconfig, ...files });
  const command = [bunExe(), "check", "--no-pretty", "--all", `--threads=${threads}`];
  const { stdout, stderr, exitCode } = await run(command, String(dir), { ...bunEnv, NO_COLOR: "1" }, 60_000);
  const errors = Array.from(
    (stdout + stderr).matchAll(/(\w+\.ts)\((\d+),\d+\): error (TS\d+: .*)/g),
    m => `${m[1]} ${m[2]} ${m[3].trim()}`,
  );
  return { errors: errors.sort(), exitCode };
}

const signals = `export interface Signal<T> {
  readonly value: T;
}
export declare function computed<T>(compute: () => T): Signal<T>;
`;
const billing = `export class Billing {
  declare readonly orders: Orders;
  total = computed(() => this.orders.sum);
}
`;
const orders = `export class Orders {
  declare readonly billing: Billing;
  total = computed(() => ({ total: this.billing.total }));
  sum = computed(() => ({ sum: this.total }));
}
`;
const use = `export const missing = (null! as Orders).sum.missing;
`;
const modules = {
  "signals.ts": signals,
  "billing.ts": `import { computed } from "./signals";\nimport { Orders } from "./orders";\n` + billing,
  "orders.ts": `import { computed } from "./signals";\nimport { Billing } from "./billing";\n` + orders,
  "use.ts": `import { Orders } from "./orders";\n` + use,
};
const text = "TS2339: Property 'missing' does not exist on type 'Signal<any>'.";

// A property that's in a cycle is any. What the first request for it through its class got is kept for the class.
test.each([1, 8])("a property of a class that's made from itself, at %d threads", async threads => {
  expect(await check({ "main.ts": signals + billing + orders + use }, false, threads)).toEqual({
    errors: [`main.ts 14 ${text}`],
    exitCode: 1,
  });
  expect(await check(modules, false, threads)).toEqual({ errors: [`use.ts 2 ${text}`], exitCode: 1 });
});

test.each([1, 8])("and the errors of the cycle, at %d threads", async threads => {
  const { errors, exitCode } = await check(modules, true, threads);
  expect({ errors: errors.filter(error => error.startsWith("use.ts")), exitCode }).toEqual({
    errors: [`use.ts 2 ${text}`],
    exitCode: 1,
  });
});
