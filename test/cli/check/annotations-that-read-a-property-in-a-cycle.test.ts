import { expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "../../aot/harness/run";

async function check(main: string, noImplicitAny: boolean, threads: number) {
  const tsconfig = JSON.stringify({
    compilerOptions: { strict: true, noImplicitAny, noEmit: true, target: "esnext", module: "preserve", types: [] },
  });
  using dir = tempDir("check-annotations-in-a-cycle", { "tsconfig.json": tsconfig, "main.ts": main });
  const command = [bunExe(), "check", "--no-pretty", "--all", `--threads=${threads}`];
  const { stdout, stderr, exitCode } = await run(command, String(dir), { ...bunEnv, NO_COLOR: "1" }, 60_000);
  const errors = Array.from(
    (stdout + stderr).matchAll(/main\.ts\((\d+),\d+\): error (TS\d+: (?:'\w+'|Return type annotation))/g),
    m => `${m[1]} ${m[2]}`,
  );
  return { errors: errors.sort(), exitCode };
}

const program = (total: string) => `declare function inject<T>(type: new () => T): T;
class Billing {
  total(): Orders["total"] {
    return null!;
  }
  static last() {
    return inject(Orders).total;
  }
}
class Orders {
  billing = inject(Billing);
  get total() {
    return ${total};
  }
}
`;
const read = program("Math.random() > 0.5 ? Billing.last() : this.billing.total()");
const annotated = program("Math.random() > 0.5 ? this.billing.total() : Billing.last()");

// `Billing.last` has read `total` through its class, which stores a type for the class. So `Orders["total"]` gets that type.
test.each([1, 8])(
  "an annotation gets the type that a property in a cycle was read with, at %d threads",
  async threads => {
    expect(await check(read, false, threads)).toEqual({ errors: [], exitCode: 0 });
    expect(await check(read, true, threads)).toEqual({
      errors: ["12 TS7023: 'total'", "6 TS7023: 'last'"],
      exitCode: 1,
    });
  },
);

test.each([1, 8])("an annotation that reads a property in a cycle first is circular, at %d threads", async threads => {
  expect(await check(annotated, false, threads)).toEqual({
    errors: ["3 TS2577: Return type annotation"],
    exitCode: 1,
  });
});
