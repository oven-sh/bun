// TypeScript drops an error that it finds two messages deep, and reports one that it finds in fewer. How deep the first check of an expression is may not depend on the threads.
import { expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "../../aot/harness/run";

const compilerOptions = {
  strict: true,
  target: "esnext",
  module: "preserve",
  moduleResolution: "bundler",
  noEmit: true,
  lib: ["esnext"],
  types: [],
};

// The errors are those of TypeScript 7.0.2.
const programs: Record<string, { files: Record<string, string>; names: string[]; errors: string[] }> = {
  // `satisfies` asks for the return types of what doesn't satisfy the type, before it writes a message.
  "satisfies inside a message": {
    files: {
      "m0.ts": `declare function takes(a: number): string;
declare function needs(a: 1): 2;
const q = takes(a11);
function a11(b = a20) { return {}; }
function a20(a = "a") { return a00 satisfies null; }
function a00() { return needs(); }
`,
    },
    names: ["m0.ts"],
    errors: ["m0.ts(3,17) TS2345", "m0.ts(5,36) TS1360", "m0.ts(6,25) TS2554"],
  },
  // The check of m3.ts is before the one of m2.ts, and finds the error one message deep.
  "an error that an earlier file finds": {
    files: {
      "m0.ts": `import { a20 } from "./m2";
export const a00 = a20;
`,
      "m1.ts": `import "./m3";
export class K11 { m() {} }
`,
      "m2.ts": `import { K11 } from "./m1";
export const a20 = () => new K11(1);
const a21 = () => a20;
class K20 extends K11 { m(a: string) { return a21 satisfies 1; } }
`,
      "m3.ts": `import { a00 } from "./m0";
a00 > [];
`,
    },
    names: ["m2.ts", "m0.ts", "m1.ts", "m3.ts"],
    errors: ["m2.ts(2,34) TS2554", "m2.ts(4,25) TS2416", "m2.ts(4,51) TS1360", "m3.ts(2,1) TS2365"],
  },
  // The check of m4.ts is before the one of m3.ts, and finds the name one message deep.
  "a name that an earlier file finds": {
    files: {
      "m0.ts": `import { R3_0 } from "./m3";
export function D0_0(a = R3_0) {}
`,
      "m2.ts": `import { D0_0 } from "./m0";
export = [missing(1)({ k: D0_0[0] })];
`,
      "m3.ts": `import { v2_0 } from "./m2";
import "./m4";
function D3_0() { return nowhere; }
export const { R3_0 } = { D3_0 };
`,
      "m4.ts": `import { R3_0 } from "./m3";
R3_0;
`,
    },
    names: ["m2.ts", "m3.ts", "m0.ts", "m4.ts"],
    errors: [
      "m2.ts(2,11) TS2304",
      "m2.ts(2,27) TS7053",
      "m3.ts(1,10) TS2305",
      "m3.ts(3,26) TS2304",
      "m3.ts(4,16) TS2339",
      "m3.ts(4,27) TS2353",
    ],
  },
};

for (const [name, { files, names, errors }] of Object.entries(programs)) {
  test.concurrent.each([1, 2, 8])(`${name}, %d threads`, async threads => {
    using dir = tempDir("check-errors-behind-types", {
      ...files,
      "tsconfig.json": JSON.stringify({ compilerOptions, files: names }),
    });
    for (let i = 0; i < 8; i++) {
      const { stdout, exitCode } = await run(
        [bunExe(), "check", "--no-pretty", "--all", "--threads", String(threads)],
        String(dir),
        { ...bunEnv, NO_COLOR: "1" },
      );
      const found = [...stdout.matchAll(/^(m\d\.ts\(\d+,\d+\)): error (TS\d+)/gm)].map(
        ([, at, code]) => `${at} ${code}`,
      );
      expect(found.sort()).toEqual(errors);
      expect(exitCode).toBe(1);
    }
  });
}
