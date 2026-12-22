import { describe, expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { join } from "node:path";

const tsconfig = JSON.stringify({
  compilerOptions: { strict: true, noEmit: true, types: [], lib: ["ESNext"], skipLibCheck: true },
});
const use = `import { build } from "./build";
export const result: { readonly probe: 1 } = null! as ReturnType<typeof build>;
`;
const importsUse = `import { result } from "./use";
export const again = result;
`;

/** The place, the code and the types of each error. */
async function check(cwd: string, ...args: string[]) {
  await using proc = Bun.spawn({
    cmd: [bunExe(), "check", "--no-pretty", ...args],
    cwd,
    env: bunEnv,
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr] = await Promise.all([proc.stdout.text(), proc.stderr.text()]);
  await proc.exited;
  const errors = [...(stdout + stderr).matchAll(/^(\S+\.ts\(\d+),\d+\): error (TS\d+): .*?(?:[Tt]ype|an) '([^']*)'/gm)];
  return errors.map(([, place, code, type]) => `${place}) ${code} ${type}`).sort();
}

// What TypeScript finds for the list depends on which question about it comes first. The expected errors are those that
// TypeScript reports for both files.
const programs: Record<string, { imports?: string; body: string; errors: string[] }> = {
  "adds an earlier value if there is one": {
    body: "const seen = []; let last = null; for (const name of names) { if (last) seen.push(last); last = name + seen.length; } return seen;",
    errors: ["build.ts(1) TS7005 any[]", "build.ts(1) TS7034 any[]", "use.ts(2) TS2741 any[]"],
  },
  "adds an earlier value at the start": {
    body: "const rows = []; let height; for (const name of names) { if (height) rows.unshift(height); height = rows.length + name.length; } return rows;",
    errors: ["build.ts(1) TS7005 any[]", "build.ts(1) TS7034 any[]", "use.ts(2) TS2741 any[]"],
  },
  "is returned in an object": {
    body: "const parts = []; let part; for (const name of names) { if (part) parts.push(part); part = parts.join(name); } return { parts, part };",
    errors: [
      "build.ts(1) TS7005 any[]",
      "build.ts(1) TS7005 any[]",
      "build.ts(1) TS7034 any[]",
      "use.ts(2) TS2741 { parts: any[]; part: string | undefined; }",
    ],
  },
  "gets its own copy, in files that import each other": {
    imports: importsUse,
    body: "const visits = []; let rest; while (isOpen) { while (isOpen) rest = visits.slice(); visits.push(rest); } return rest;",
    errors: ["use.ts(2) TS2322 undefined[] | undefined"],
  },
  "gets two of its values, in files that import each other": {
    imports: importsUse,
    body: "const visits = []; let first; let rest; for (const name of names) { for (const letter of name) rest = visits.slice(); for (const letter of name) { first = visits[0]; visits.push(first, rest); } } return rest;",
    errors: ["build.ts(3) TS7005 any[]", "build.ts(3) TS7034 any[]", "use.ts(2) TS2322 any[] | undefined"],
  },
};

describe.concurrent("a list in a loop that", () => {
  test.each(Object.entries(programs))("%s", async (_, { imports = "", body, errors }) => {
    using dir = tempDir("check-order-of-questions", {
      "tsconfig.json": tsconfig,
      "build.ts": `${imports}export function build(names: string[], isOpen: boolean) { ${body} }\n`,
      "use.ts": use,
    });
    const cwd = String(dir);
    expect(await check(cwd, "--threads=1")).toEqual(errors);
    for (let i = 0; i < 4; i++) {
      expect(await check(cwd, "--threads=4")).toEqual(errors);
    }
    expect(await check(cwd, "--incremental")).toEqual(errors);
    for (const edit of ["// edited\n", "// edited again\n"]) {
      await Bun.write(join(cwd, "use.ts"), use + edit);
      expect(await check(cwd, "--incremental")).toEqual(errors);
    }
  });
});
