// `await` and `Awaited` stop at the same depth: at 1,000 promises, each of which is a promise of the next one.
import { expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "../../aot/harness/run";

const tsconfig = JSON.stringify({
  compilerOptions: { strict: true, noEmit: true, target: "esnext", module: "esnext", lib: ["esnext"], types: [] },
});

const promises = (name: string, count: number) =>
  Array.from({ length: count }, (_, i) => {
    const value = i + 1 < count ? `${name}${i + 1}` : `"end"`;
    return `export interface ${name}${i} { then(f: (value: ${value}) => void): void }\n`;
  }).join("");

test.concurrent.each([
  [999, ["(3,14) TS2322", "(4,14) TS2322", "(6,49) TS2322", "(8,78) TS2322"]],
  [1000, ["(3,21) TS2589", "(4,17) TS2589", "(5,23) TS2589", "(6,49) TS2589", "(7,42) TS2589", "(8,65) TS2589"]],
])("`await` stops at the same depth as `Awaited`: %d promises", async (count, errors) => {
  using dir = tempDir("check-await-depth", {
    "tsconfig.json": tsconfig,
    "promises.ts": promises("P", count),
    "main.ts": `import type { P0 } from "./promises";
declare const p: P0;
export const a: 1 = await p;
export const b: Awaited<P0> = 1;
export async function returned() { return p; }
export async function annotated(): Promise<1> { return p; }
export async function* yielded() { yield p; }
export async function looped(all: P0[]) { for await (const x of all) { const y: 1 = x; } }
`,
  });
  const { stdout, stderr } = await run([bunExe(), "check", "--no-pretty"], String(dir), { ...bunEnv, NO_COLOR: "1" });
  const told = (stdout + stderr).matchAll(/^main\.ts(\(\d+,\d+\)): error (TS\d+)/gm);
  expect([...told].map(([, at, code]) => `${at} ${code}`)).toEqual(errors);
});
