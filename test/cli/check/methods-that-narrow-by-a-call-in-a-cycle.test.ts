import { expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "../../aot/harness/run";

async function check(source: string, threads: number) {
  const tsconfig = JSON.stringify({
    compilerOptions: {
      strict: true,
      noImplicitAny: false,
      noEmit: true,
      target: "esnext",
      module: "preserve",
      types: [],
    },
  });
  using dir = tempDir("check-methods-in-a-cycle", { "tsconfig.json": tsconfig, "main.ts": source });
  const command = [bunExe(), "check", "--no-pretty", "--all", `--threads=${threads}`];
  const { stdout, stderr, exitCode } = await run(command, String(dir), { ...bunEnv, NO_COLOR: "1" }, 60_000);
  const errors = Array.from((stdout + stderr).matchAll(/main\.ts\((\d+),\d+\): error (TS\d+: .*)/g), m => [
    Number(m[1]),
    m[2].trim(),
  ]);
  return { errors, exitCode };
}

// `this.users` is narrowed by `found`, so it matters whether `list` is a type guard. That checks the body of `list`,
// which calls `load` while its return type is being inferred. The type that this call infers is the one that stays.
const services = (list: string) => `class Alerts {
  constructor(readonly users: Users) {}
  load(n: number) {
    const found = this.users.list(n);
    if (!found) throw 1;
    return { id: 1, found, name: this.users.name(n) };
  }
}
class Users {
  constructor(readonly alerts: Alerts) {}
  name(n: number): string {
    return String(n);
  }
  ${list}
}
export const missing = (null! as Alerts).load(1).missing;
`;

test.each([1, 8])("a method that narrows by a call that leads back to it, at %d threads", async threads => {
  const text = "TS2339: Property 'missing' does not exist on type '{ id: number; found: any; name: string; }'.";
  const method = "list(n: number) { return { id: 1, alert: this.alerts.load(n).id }; }";
  expect(await check(services(method), threads)).toEqual({ errors: [[16, text]], exitCode: 1 });
  const property = "list = (n: number) => ({ id: 1, alert: this.alerts.load(n).id });";
  expect(await check(services(property), threads)).toEqual({ errors: [[16, text]], exitCode: 1 });
  // An async function is no type guard.
  const promise = "list = async (n: number) => ({ id: 1, alert: this.alerts.load(n).id });";
  expect(await check(services(promise), threads)).toEqual({ errors: [], exitCode: 0 });
});
