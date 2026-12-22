// A cycle that leads through a function whose parameters are being assigned their types. Where it's entered doesn't depend on the threads.
import { expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "../../aot/harness/run";

const files = {
  "m0.ts": `import { a10 } from "./m1";
import { K20 } from "./m2";
n01.i;
export function g02<T>() { return nowhere((() => K20.s)()); }
namespace n01 { export const i = [a10]; }
export const a00 = g02<1>();
`,
  "m1.ts": `import { a00, g02 } from "./m0";
const a11 = (b = g02()) => 1;
export class K10 { m() { return a00; } }
export const a10 = a11;
`,
  "m2.ts": `import { K10, a10 } from "./m1";
new K10().m.i;
export class K20 { static s = [].map(x => a10); }
`,
  "tsconfig.json": JSON.stringify({
    compilerOptions: {
      strict: true,
      target: "esnext",
      module: "preserve",
      moduleResolution: "bundler",
      noEmit: true,
      lib: ["esnext"],
      types: [],
    },
    files: ["m1.ts", "m2.ts", "m0.ts"],
  }),
};

// The errors are those of TypeScript 7.1. Up to 7.0.2, the cycle was entered by the message of TS2339, with six more errors.
const expected = ["m0.ts(4,35) TS2304", "m2.ts(2,13) TS2339"];

test.concurrent.each([1, 2, 8])("%d threads", async threads => {
  using dir = tempDir("check-cycles-through-functions", files);
  for (let i = 0; i < 8; i++) {
    const { stdout, exitCode } = await run(
      [bunExe(), "check", "--no-pretty", "--all", "--threads", String(threads)],
      String(dir),
      { ...bunEnv, NO_COLOR: "1" },
    );
    const errors = [...stdout.matchAll(/^(m\d\.ts\(\d+,\d+\)): error (TS\d+)/gm)].map(
      ([, at, code]) => `${at} ${code}`,
    );
    expect(errors.sort()).toEqual(expected);
    expect(exitCode).toBe(1);
  }
});
