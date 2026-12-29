// TypeScript doesn't know the type of an array that's still empty when a loop searches it. `bun check` reported nothing.
import { expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "../../aot/harness/run";

const source = `export function unique(values: string[]) {
  const seen = [];
  for (const value of values) {
    if (!seen.includes(value)) seen.push(value);
  }
  return seen;
}
export function skipping(values: string[]) {
  const seen = [];
  while (values.length) {
    const value = values.pop()!;
    if (seen.some(other => other === value)) continue;
    seen.push(value);
  }
}
export function filledBefore(values: string[]) {
  const seen = [];
  seen.push("");
  for (const value of values) {
    if (!seen.includes(value)) seen.push(value);
  }
}
export function filledByAnInnerLoop(rows: string[][]) {
  const seen = [];
  for (const row of rows) {
    for (const value of row) seen.push(value);
    if (seen?.includes("") === true) break;
  }
}
export function annotated(values: string[]) {
  const seen: string[] = [];
  for (const value of values) {
    if (!seen.includes(value)) seen.push(value);
  }
}
`;

test("an array that a loop searches before it has an element", async () => {
  using dir = tempDir("check-arrays-searched-in-loops", {
    "tsconfig.json": JSON.stringify({
      compilerOptions: { strict: true, noEmit: true, target: "es2022", lib: ["esnext"], types: [] },
    }),
    "a.ts": source,
  });
  for (const threads of [1, 8]) {
    const command = [bunExe(), "check", "--no-pretty", `--threads=${threads}`, "-p", "."];
    const { stdout } = await run(command, String(dir), { ...bunEnv, NO_COLOR: "1" });
    expect(stdout.split("\n").filter(line => line.includes("error TS"))).toEqual([
      "a.ts(2,9): error TS7034: Variable 'seen' implicitly has type 'any[]' in some locations where its type cannot be determined.",
      "a.ts(4,10): error TS7005: Variable 'seen' implicitly has an 'any[]' type.",
      "a.ts(9,9): error TS7034: Variable 'seen' implicitly has type 'any[]' in some locations where its type cannot be determined.",
      "a.ts(12,9): error TS7005: Variable 'seen' implicitly has an 'any[]' type.",
    ]);
  }
});
