import { expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "../../aot/harness/run";

async function check(main: string, threads: number) {
  const tsconfig = JSON.stringify({
    compilerOptions: { strict: true, noEmit: true, target: "esnext", module: "preserve", types: [] },
  });
  using dir = tempDir("check-generic-classes", { "tsconfig.json": tsconfig, "main.ts": main });
  const command = [bunExe(), "check", "--no-pretty", "--all", `--threads=${threads}`];
  const { stdout, stderr, exitCode } = await run(command, String(dir), { ...bunEnv, NO_COLOR: "1" }, 60_000);
  const errors = Array.from(
    (stdout + stderr).matchAll(/main\.ts\((\d+),\d+\): error (TS\d+: '\w+')/g),
    m => `${m[1]} ${m[2]}`,
  );
  return { errors: errors.sort(), exitCode };
}

const inject = "declare function inject<T>(type: new () => T): T;\n";

// Comparing two types `Billing<T>` reads the members of both classes, among them the one that's being resolved.
test.each([
  [
    "a field",
    `class Orders<T> {
  item!: T;
  billing = inject(Billing);
}
class Billing<T> {
  item!: T;
  orders!: Orders<T>;
}
`,
    [],
  ],
  [
    "a getter",
    `class Orders<T> {
  item!: T;
  get billing() {
    return inject(Billing);
  }
}
class Billing<T> {
  item!: T;
  orders!: Orders<T>;
}
`,
    [],
  ],
  [
    "fields of three classes",
    `class Orders<T> {
  item!: T;
  billing = inject(Billing);
}
class Users<T> {
  item!: T;
  orders = inject(Orders<T>);
}
class Billing<T> {
  item!: T;
  users = inject(Users<T>);
}
`,
    [],
  ],
  [
    "fields that are made from each other",
    `class Orders<T> {
  item!: T;
  total = inject(Billing).total;
}
class Billing<T> {
  item!: T;
  orders!: Orders<T>;
  total = inject(Orders).total;
}
`,
    ["4 TS7022: 'total'", "9 TS7022: 'total'"],
  ],
])("%s", async (_, main, errors) => {
  for (const threads of [1, 8]) {
    expect(await check(inject + main, threads)).toEqual({ errors, exitCode: errors.length ? 1 : 0 });
  }
});
