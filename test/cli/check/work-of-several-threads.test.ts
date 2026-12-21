// Several threads that need the same type at about the same time must not all work it out.
import { afterAll, expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { endChildren, longLimit, spawn } from "../children";

afterAll(endChildren);

const tsconfig = JSON.stringify({
  compilerOptions: {
    strict: true,
    noEmit: true,
    target: "esnext",
    module: "esnext",
    moduleResolution: "bundler",
    lib: ["esnext"],
    types: [],
  },
});

async function check(files: Record<string, string>, threads: number) {
  using dir = tempDir("check-work-of-several-threads", { "tsconfig.json": tsconfig, ...files });
  await using proc = spawn({
    cmd: [bunExe(), "check", `--threads=${threads}`],
    cwd: String(dir),
    env: { ...bunEnv, NO_COLOR: "1" },
    timeout: longLimit,
    stdout: "pipe",
    stderr: "inherit",
  });
  const [stdout, exitCode] = await Promise.all([proc.stdout.text(), proc.exited]);
  const errors = stdout.split("\n").filter(line => line.includes("error TS"));
  return { errors: errors.sort(), exitCode, milliseconds: Number(proc.resourceUsage()!.cpuTime.total) / 1000 };
}

// A call has the type of a union of all that the function returns, each member compared with the others.
const returning = (name: string, count: number) => {
  const returns = Array.from(
    { length: count },
    (_, i) => `  if (n === ${i}) return { name: "n${i}", size: n, next: { ${name}${i}: ${i} } };`,
  );
  return `export function ${name}(n: number) {\n${returns.join("\n")}\n  return null;\n}\n`;
};
const callers = Object.fromEntries(
  Array.from({ length: 16 }, (_, i) => [
    `caller${i + 10}.ts`,
    `import { costly } from "./costly";\nexport const name: number | undefined = costly(${i})?.name;\n`,
  ]),
);

// Without it, 16 threads took 30 times the processor time of one. With it they take twice as much.
test.each([
  ["", returning("costly", 400)],
  // The check of the file itself gets to the function after one of the callers, whose last statement is the call.
  [", first in one of them", `${returning("before", 200)}${returning("costly", 600)}`],
])("16 threads work out the type of a function that 16 files call about as often as one%s", async (_, costly) => {
  const files = { "costly.ts": costly, ...callers };
  const one = await check(files, 1);
  expect({ errors: one.errors, exitCode: one.exitCode }).toEqual({
    errors: Object.keys(callers).map(file =>
      expect.stringContaining(
        `${file}(2,14): error TS2322: Type 'string | undefined' is not assignable to type 'number`,
      ),
    ),
    exitCode: 1,
  });
  const several = () => check(files, 16);
  let many = await several();
  // A run on the slow cores of a processor that has two kinds takes more of it.
  for (let run = 1; run < 4 && many.milliseconds / one.milliseconds >= 5; run++) many = await several();
  expect(many.errors).toEqual(one.errors);
  expect(many.milliseconds / one.milliseconds).toBeLessThan(5);
});

test.concurrent.each([
  ["string[] | Own[]", "map(it => it)"],
  ["Promise<string> | Promise<Own>", "then(it => it)"],
  ["Box<string> | Box<Own>", "zip(1)"],
])("files that call a generic method of %s are checked once", async (type, call) => {
  const file = `interface Own { own: 1 }
export function f(list: number[], union: ${type}) {
${Array.from({ length: 30 }, (_, i) => `  list.map(it => it + ${i});`).join("\n")}
  union.${call};
}`;
  using dir = tempDir("check-work-of-several-threads", {
    "tsconfig.json": tsconfig,
    "box.ts": `interface Box<T> { zip<U>(other: U, own?: T): [U, T] }`,
    ...Object.fromEntries(Array.from({ length: 24 }, (_, i) => [`file${i}.ts`, file])),
  });
  async function queries(threads: number) {
    await using proc = spawn({
      cmd: [bunExe(), "check", "--timing", "--skipLibCheck", `--threads=${threads}`],
      cwd: String(dir),
      env: { ...bunEnv, NO_COLOR: "1" },
      timeout: longLimit,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout, stderr, exitCode }).toEqual({
      stdout: "",
      stderr: expect.stringMatching(/\d+ queries/),
      exitCode: 0,
    });
    return Number(/(\d+) queries/.exec(stderr)![1]);
  }
  const [one, several] = await Promise.all([queries(1), queries(4)]);
  expect(several / one).toBeLessThan(1.5);
});

// The type of `rest` comes after a ring of methods, and the check of any file but the first is thrown away at the ring.
const ring = (i: number) => `import type { Any } from "./index";
export class Ring${i} {
  even(n: number) { if (n === 0) return true; const odd = this.odd(n - 1) as boolean; return odd; }
  odd(n: number) { if (n === 0) return false; const even = this.even(n - 1) as boolean; return even; }
  rest(n: number) { if (n === ${i}) return { of: this.even(n), any: null as Any | null }; return this.odd(n); }
}
export const wrong${i}: string = new Ring${i}().rest(1);
`;
const rings = Object.fromEntries(Array.from({ length: 12 }, (_, i) => [`ring${i + 10}.ts`, ring(i)]));
const index = `${Object.keys(rings)
  .map((file, i) => `import { Ring${i} } from "./${file.replace(".ts", "")}";`)
  .join("\n")}\nexport type Any = ${Object.keys(rings)
  .map((_, i) => `Ring${i}`)
  .join(" | ")};\n`;

test("a check that's thrown away at a ring of methods costs no error", async () => {
  const files = { "index.ts": index, ...rings };
  const one = await check(files, 1);
  expect(one.errors).toHaveLength(12);
  expect(one.errors.every(it => /^ring\d\d\.ts\(7,14\): error TS2322: /.test(it))).toBe(true);
  const runs = await Promise.all([2, 4, 8, 16].map(threads => check(files, threads)));
  for (const { errors } of runs) expect(errors).toEqual(one.errors);
});
