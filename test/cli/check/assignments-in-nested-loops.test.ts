// While a loop is analyzed, the types found in it aren't kept. An expression that a loop assigns was checked after its type was known, and for that the
// type of each part of it was found again, along with the types of all that the loop assigns. A few assignments in loops inside one another didn't end.
import { expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "../../aot/harness/run";

const loops = (count: number, body: string): string =>
  "for (;;) {\n".repeat(count) + body + "\nif (first.ok) break;\n}".repeat(count);
const assignments = `
  for (const item of second?.list ?? []) {
    third = 1;
    second = await load(start);
  }
  for (;;) {
    switch (second?.kind) {
      case "one":
        fourth = { ...first, size: 1 };
      case "two":
        third = { ok: true, value: third, kind: "three", list: [second] };
      default:
        second = await load(second, fourth);
    }
    second = third?.ok ? { ok: true, value: 1 } : await load(first);
    if (second.ok) break;
  }
  if (fourth.ok) break;`;

test("assignments in loops inside one another", async () => {
  using dir = tempDir("check-assignments-in-nested-loops", {
    "tsconfig.json": JSON.stringify({ compilerOptions: { strict: true, noEmit: true, lib: ["esnext"], types: [] } }),
    "main.ts": [
      "declare function load(from: any, other?: any): Promise<any>;",
      "export async function follow(start: any) {",
      "let first, second, third, fourth;",
      loops(4, assignments),
      "}",
      "",
    ].join("\n"),
  });
  const { stdout, stderr } = await run([bunExe(), "check", "--no-pretty", "--all"], String(dir), {
    ...bunEnv,
    NO_COLOR: "1",
  });
  const errors = (stdout + stderr).matchAll(/^main\.ts\((\d+,\d+)\): error (TS\d+)/gm);
  expect([...errors].map(([, at, code]) => `${at} ${code}`)).toEqual([
    "16,20 TS2698",
    "22,21 TS2339",
    "26,5 TS18048",
    "28,5 TS18048",
    "30,5 TS18048",
    "32,5 TS18048",
  ]);
});
