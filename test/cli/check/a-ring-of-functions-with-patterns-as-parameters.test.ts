import { expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "../../aot/harness/run";

const tsconfig = JSON.stringify({
  compilerOptions: { strict: true, noEmit: true, target: "esnext", module: "preserve", types: [] },
});

// The time and the memory that a ring took doubled with each function: 16 took a second and 200 MB.
async function check(size: number, parameter: (next: string) => string, result: string, threads: number) {
  const link = (i: number) => {
    const next = `f${(i + 1) % size}`;
    return i % 2 === 0
      ? `export function f${i}(a: number, { ${parameter(next)} } = {}) { return ${result}; }\n`
      : `export const f${i} = (a: number) => a === 2 ? 1 : ${next}(a);\n`;
  };
  const program = Array.from({ length: size }, (_, i) => link(i)).join("");
  using dir = tempDir("check-ring-with-patterns", { "tsconfig.json": tsconfig, "main.ts": program });
  const command = [bunExe(), "check", "--no-pretty", "--all", `--threads=${threads}`];
  const { stdout, stderr, exitCode } = await run(command, String(dir), { ...bunEnv, NO_COLOR: "1" }, 60_000);
  const errors = Array.from(
    (stdout + stderr).matchAll(/main\.ts\((\d+),\d+\): error (TS\d+)/g),
    m => `${m[1]} ${m[2]}`,
  );
  return { errors, ranOutOfStack: stderr.includes("ran out of stack"), exitCode };
}

const sizes = [32, 64].flatMap(size => [1, 8].map(threads => [size, threads] as const));

test.each(sizes)(
  "a ring of %d functions, every other one with a pattern as a parameter, at %d threads",
  async (size, threads) => {
    const expected = Array.from({ length: size }, (_, i) =>
      i % 2 === 0 ? [`${i + 1} TS7023`, `${i + 1} TS7022`] : [`${i + 1} TS7023`],
    ).flat();
    expect(await check(size, next => `q = ${next}(1)`, "q", threads)).toEqual({
      errors: expected,
      ranOutOfStack: false,
      exitCode: 1,
    });
  },
);

test.each(sizes)(
  "a ring of %d functions whose patterns have a default that reads another name, at %d threads",
  async (size, threads) => {
    const { errors, ranOutOfStack, exitCode } = await check(
      size,
      next => `q = ${next}(1), r = q`,
      "a ? q : r",
      threads,
    );
    expect({ errors: errors.filter(error => error.endsWith("TS7023")), ranOutOfStack, exitCode }).toEqual({
      errors: Array.from({ length: size }, (_, i) => `${i + 1} TS7023`),
      ranOutOfStack: false,
      exitCode: 1,
    });
  },
);
