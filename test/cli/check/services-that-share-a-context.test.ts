// A misspelled method of a service, in a context whose type has all the services.
import { expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "../../aot/harness/run";

test.concurrent.each([true, false])("noImplicitAny: %p", async noImplicitAny => {
  using dir = tempDir("check-services-that-share-a-context", {
    "a.ts": `type Context = { orders: ReturnType<typeof createOrders>; teams: ReturnType<typeof createTeams> };
export function createOrders(context: Context) {
  return {
    find: (id: number) => {
      const team = context.teams.get(1);
      const { name, items } = context.orders.fnid(id);
      return { team, name, items };
    },
  };
}
export function createTeams(context: Context) {
  return {
    get: (id: number) => {
      return { order: context.orders.find(id) };
    },
  };
}
`,
    "tsconfig.json": JSON.stringify({
      compilerOptions: {
        strict: true,
        noImplicitAny,
        noEmit: true,
        target: "esnext",
        module: "esnext",
        moduleResolution: "bundler",
        lib: ["esnext"],
        types: [],
      },
    }),
  });
  const { stdout, stderr, exitCode } = await run([bunExe(), "check", "--no-pretty", "--all"], String(dir), {
    ...bunEnv,
    NO_COLOR: "1",
  });
  expect(stdout + stderr).toMatch(/^a\.ts\(6,46\): error TS2339: Property 'fnid' does not exist on type/m);
  expect(exitCode).toBe(1);
});
