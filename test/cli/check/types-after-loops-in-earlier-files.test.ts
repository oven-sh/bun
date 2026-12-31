import { afterAll, expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { endChildren, spawn } from "../children";

afterAll(endChildren);

const compilerOptions = {
  strict: true,
  noEmit: true,
  target: "esnext",
  module: "esnext",
  moduleResolution: "bundler",
  lib: ["esnext"],
  types: [],
};

const padding = Array.from(
  { length: 400 },
  (_, i) => `export function pad${i}(a: number): number { return a * ${i} + 1; }\n`,
).join("");

const list = `export function find() {
  let list = [];
  for (const at of "a") list.push(1);
  if (flag) for (const at of "b") list = list.filter(Boolean);
  return list;
}
`;

const notAString = (type: string) => `main.ts(2,14): error TS2322: Type '${type}' is not assignable to type 'string'.`;

const programs: Record<string, { find: string; errors: string[] }> = {
  "a list that two loops fill": { find: list, errors: [notAString("number[]")] },
  "a list that its file uses before the function": {
    find: `export const early = find();\n${list}`,
    errors: [
      "find.ts(5,7): error TS7034: Variable 'list' implicitly has type 'any[]' in some locations where its type cannot be determined.",
      "find.ts(8,10): error TS7005: Variable 'list' implicitly has an 'any[]' type.",
      notAString("any[]"),
    ],
  },
  "a variable that a loop assigns": {
    find: `export function find() {
  let found: string | number | boolean = 1;
  for (const at of "a") if (flag) found = true;
  if (typeof found === "number") use();
  else use();
  return found;
}
`,
    errors: [notAString("number | true")],
  },
  "a property that a loop assigns": {
    find: `export function find() {
  const it: { a: string | number | boolean } = { a: 1 };
  it.a = 1;
  for (const at in it) if (flag) it.a = true;
  if (typeof it.a === "number") use;
  else use;
  return it.a;
}
`,
    errors: [notAString("number | true")],
  },
};

async function check(cwd: string, threads: number) {
  await using proc = spawn({
    cmd: [bunExe(), "check", "--threads", String(threads)],
    cwd,
    env: {
      ...bunEnv,
      AGENT: "0",
      CLAUDECODE: undefined,
      REPL_ID: undefined,
      GITHUB_ACTIONS: undefined,
      NO_COLOR: "1",
    },
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  const errors = stdout.match(/^[\w.]+\(\d+,\d+\): error TS\d+.*$/gm) ?? [];
  return { threads, errors: errors.sort(), stderr, exitCode };
}

test.each(Object.keys(programs))("a function that gets its type from loops, called in another file: %s", async name => {
  const { find, errors } = programs[name];
  using dir = tempDir("bun-check-loops", {
    "tsconfig.json": JSON.stringify({ compilerOptions, files: ["main.ts"] }),
    "find.ts": `declare const flag: boolean;\ndeclare function use(): void;\n${find}export {};\n`,
    "main.ts": `import { find } from "./find";\nexport const s: string = find();\n${padding}`,
  });
  const found = expect.stringContaining(`Found ${errors.length} error`);
  const runs = [1, 2, 2, 8, 8, 8];
  const results = await Promise.all(runs.map(threads => check(String(dir), threads)));
  expect(results).toEqual(runs.map(threads => ({ threads, errors, stderr: found, exitCode: 1 })));
});
