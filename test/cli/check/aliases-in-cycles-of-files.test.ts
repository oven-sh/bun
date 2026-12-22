// The value of a type alias that a cycle of declarations asks for first is what later files get too, at any number of threads. TypeScript keeps it in the alias. The thread
// that checks a later file evaluated it again, after the cycle, to another type, and lost an error.
import { expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "../../aot/harness/run";

const files = {
  "m0.ts": `import { f2_1 } from "./m2";
import { C4_1, f4_1 } from "./m4";
export function f0_1(a = \`\${new C4_1().g}\`) { return f4_1(true); }
export class C0_0 { get g() { return f2_1({ q: 1 } as any); } }
`,
  "m1.ts": `import { A5_0 } from "./m5";
export function f1_0(a: ReturnType<typeof A5_0>) { let l: any = 11; for (const z of [1]) { l = l.any; } return l; }
`,
  "m2.ts": `import { C0_0 } from "./m0";
import { f1_0 } from "./m1";
export function f2_1(a?: ReturnType<typeof f1_0>) { let l: any = 1; for (const z of [1]) { l = l.any; } return 1; }
export class C2_1 { x = \`\${(() => new C0_0().g)()}\`; }
`,
  "m3.ts": `import { f0_1 } from "./m0";
import { C2_1 } from "./m2";
export function f3_0(a: any) { if (a) return (() => f0_1(undefined))(); return 1; }
export const A3_0 = (a: any) => [new C2_1().x];
`,
  "m4.ts": `import { f3_0 } from "./m3";
import { A5_0, C5_0 } from "./m5";
export class C4_1 { get g() { return [(true ? true : A5_0(true))].filter(x => f3_0(1)); } }
export function f4_1(a: any) { return (\`\${new C5_0().x}\` ?? 1); }
export function f4_0() { return "a" as ReturnType<typeof A5_0>; }
`,
  "m5.ts": `import { A3_0 } from "./m3";
import { C4_1 } from "./m4";
export class C5_0 { x = A3_0(1); get g() { return 1; } }
export const A5_0 = (a: unknown) => [new C4_1().g, 1];
`,
};
const tsconfig = JSON.stringify({
  compilerOptions: {
    strict: true,
    target: "esnext",
    module: "preserve",
    moduleResolution: "bundler",
    noEmit: true,
    lib: ["esnext"],
    types: [],
  },
  files: Object.keys(files),
});

// The errors are those of TypeScript 7.0.2.
const expected = [
  "m0.ts(3,22) TS7022",
  "m3.ts(3,17) TS7023",
  "m3.ts(3,47) TS7024",
  "m4.ts(3,25) TS7023",
  "m4.ts(4,40) TS2869",
  "m4.ts(5,33) TS2352",
  "m5.ts(4,14) TS7023",
];

test.concurrent.each([1, 2, 8])("an alias in a cycle of files, %d threads", async threads => {
  using dir = tempDir("check-aliases-in-cycles", { ...files, "tsconfig.json": tsconfig });
  const told = async () => {
    const { stdout, stderr } = await run(
      [bunExe(), "check", "--no-pretty", "--all", "--threads", String(threads)],
      String(dir),
      { ...bunEnv, NO_COLOR: "1" },
    );
    return [...(stdout + stderr).matchAll(/^(m\d\.ts\(\d+,\d+\)): error (TS\d+)/gm)]
      .map(([, at, code]) => `${at} ${code}`)
      .sort();
  };
  for (let i = 0; i < 8; i++) expect(await told()).toEqual(expected);
});
