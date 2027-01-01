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
    (stdout + stderr).matchAll(/main\.ts\((\d+),\d+\): error (TS\d+: [^'\n]*'[^'\n]+')/g),
    m => `${m[1]} ${m[2]}`,
  );
  return { errors: errors.sort(), exitCode };
}

const declarations = `declare function inject<T>(type: new () => T): T;
declare function signal<T>(value: T): () => T;
`;

// Comparing two types `Billing<T>` reads the members of both classes, among them the one that's being resolved.
// The errors are those of TypeScript 7.1. When the variances of a class are requested while they're measured, it
// starts again from the first-declared class of the cycle, which evaluates once more what is still being resolved.
// TypeScript 7.0.2 reports no error in the first six programs, and TS7022 for both fields in the last one.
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
    ["5 TS7022: 'billing'"],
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
    ["5 TS7023: 'billing'"],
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
    ["5 TS7022: 'billing'"],
  ],
  [
    "a field that is made from an instance type",
    `function start() {
  inject(Orders);
}
class Billing<T> {
  item!: T;
  orders!: Orders<T>;
  total = 1;
}
class Orders<T> {
  item!: T;
  total = signal((null! as InstanceType<typeof Billing>).total);
}
`,
    [],
  ],
  [
    "a member of a mapped type",
    `declare function computed<T>(compute: () => T): () => T;
type Methods<T> = { [K in keyof T as T[K] extends () => unknown ? K : never]: T[K] };
class Orders<T> {
  item!: T;
  billing = inject(Billing);
  users = computed(() => this.billing.users);
}
class Users<T> {
  item!: T;
  orders() {
    return (null! as Methods<Orders<string>>).users;
  }
}
class Billing<T> {
  item!: T;
  users = inject(Users<T>);
}
`,
    ["13 TS2339: Property 'users'"],
  ],
  [
    "the name of a member",
    `declare function computed<T>(compute: () => T): () => T;
class Orders<T> {
  item!: T;
  billing = inject(Billing);
  users = computed(() => this.billing.users);
}
class Users<T> {
  item!: T;
  on<K extends keyof Orders<string>>(key: K, listener: (value: Orders<string>[K]) => void) {
    return this;
  }
  onUsers() {
    return this.on("users", value => void value);
  }
}
class Billing<T> {
  item!: T;
  users = inject(Users<T>);
}
`,
    [`15 TS2345: Argument of type '"users"'`],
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
    ["5 TS7022: 'total'"],
  ],
])("%s", async (_, main, errors) => {
  for (const threads of [1, 8]) {
    expect(await check(declarations + main, threads)).toEqual({ errors, exitCode: errors.length ? 1 : 0 });
  }
});
