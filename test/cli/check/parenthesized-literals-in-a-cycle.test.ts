import { expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "../../aot/harness/run";

async function check(main: string, threads: number) {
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
  using dir = tempDir("check-literals-in-a-cycle", { "tsconfig.json": tsconfig, "main.ts": main });
  const command = [bunExe(), "check", "--no-pretty", "--all", `--threads=${threads}`];
  const { stdout, stderr, exitCode } = await run(command, String(dir), { ...bunEnv, NO_COLOR: "1" }, 60_000);
  const errors = Array.from(
    (stdout + stderr).matchAll(/main\.ts\((\d+),\d+\): error (TS\d+: .*)/g),
    m => `${m[1]} ${m[2].trim()}`,
  );
  return { errors, exitCode };
}

const program = (first: string) => `function useOrders() {
  function all() {
    return orders;
  }
  const orders = [${first}];
  return { all, orders };
}
class Billing {
  total = useOrders().all().reduce((sum, order) => sum + order.id, 0);
}
`;
const total = `(null! as Pick<Billing, "total">).total`;
const circular = `5 TS2615: Type of property 'total' circularly references itself in mapped type 'Pick<Billing, "total">'.`;

// TypeScript requests the contextual type of the parentheses as well, so `all().find()` is checked again, and the cycle ends there.
test.each([
  [`all().find(order => order.id) ?? ({ id: ${total} })`, [], 0],
  [`all().find(order => order.id) || ([${total}])`, [], 0],
  [`all().find(order => order.id) ?? { id: ${total} }`, [circular], 1],
  [`all().find(order => order.id) || [${total}]`, [circular], 1],
])("%s", async (first, errors, exitCode) => {
  for (const threads of [1, 8]) {
    expect(await check(program(first), threads)).toEqual({ errors, exitCode });
  }
});
