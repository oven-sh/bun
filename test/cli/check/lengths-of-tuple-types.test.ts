// Runs alone: it judges by the memory that a check holds.
// A type that counts makes one tuple type after another and requests their lengths. All members of each were made for that.
import { expect, test } from "bun:test";
import { bunEnv, bunExe, isASAN, isDebug, tempDir } from "harness";
import { run } from "../../aot/harness/run";

const tsconfig = JSON.stringify({ compilerOptions: { strict: true, noEmit: true, lib: ["esnext"], types: [] } });

// Each thread made the members, and 16 of them took a gigabyte. Debug and ASAN builds haven't been measured.
test.skipIf(isDebug || isASAN)("files that use a type that counts to 999", async () => {
  const count = 16;
  const files = Array.from({ length: count }, (_, i) => [
    `file${i}.ts`,
    `import type { Enumerate } from "./count";\nexport const wrong: Enumerate<999> = 999;\n`,
  ]);
  using dir = tempDir("check-lengths-of-tuples", {
    "tsconfig.json": tsconfig,
    "count.ts": `export type Enumerate<N extends number, List extends number[] = []> =
  List["length"] extends N ? List[number] : Enumerate<N, [...List, List["length"]]>;
`,
    ...Object.fromEntries(files),
  });
  await using proc = Bun.spawn({
    cmd: [bunExe(), "check", "--no-pretty", "--all", "--threads=16"],
    cwd: String(dir),
    env: { ...bunEnv, NO_COLOR: "1" },
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect([...(stdout + stderr).matchAll(/^file\d+\.ts\(2,14\): error TS2322/gm)]).toHaveLength(count);
  expect(proc.resourceUsage()!.maxRSS).toBeLessThan(600 * 1024 * 1024);
});

// The answers are those of TypeScript 7.0.2. The members of a tuple type count as instantiations, 5,000,000 of which are the limit.
test.concurrent.each([
  [12, ["6,14 TS2322"]],
  [13, ["6,14 TS2322", "6,38 TS2589"]],
] as [number, string[]][])("%d types that count to 900 in another type", async (count, expected) => {
  using dir = tempDir("check-instantiations-of-tuples", {
    "tsconfig.json": tsconfig,
    "main.ts": `type Count<N extends number, Item, List extends unknown[] = []> =
  List["length"] extends N ? List["length"] : Count<N, Item, [...List, Item]>;
type Repeat<Times extends number, N extends number, List extends unknown[] = []> =
  List["length"] extends Times ? "end"
  : Count<N, \`item \${List["length"] & number}\`> extends N ? Repeat<Times, N, [...List, 0]> : "no";
export const wrong: never = null! as Repeat<${count}, 900>;
`,
  });
  const { stdout, stderr } = await run([bunExe(), "check", "--no-pretty", "--all"], String(dir), {
    ...bunEnv,
    NO_COLOR: "1",
  });
  const errors = (stdout + stderr).matchAll(/^main\.ts\((\d+,\d+)\): error (TS\d+)/gm);
  expect([...errors].map(([, at, code]) => `${at} ${code}`)).toEqual(expected);
});
