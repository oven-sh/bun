import { afterAll, describe, expect, test } from "bun:test";
import { bunEnv, bunExe, isWindows, tempDir } from "harness";
import { join } from "node:path";
import { unsupported } from "../../aot/harness/commands";
import { endChildren, longLimit, spawn } from "../children";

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

async function run(dir: string, cmd: string[]) {
  await using proc = spawn({ timeout: longLimit, cmd, cwd: dir, env: bunEnv, stdout: "pipe", stderr: "pipe" });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout, stderr, exitCode };
}

/** How many queries it takes to find the return type of a function in another file that has `count` such statements in a loop. */
async function countQueries(statement: string, count: number) {
  using dir = tempDir("check-list-filled-in-a-loop", {
    "tsconfig.json": JSON.stringify({ compilerOptions }),
    "report.ts": `export function report(depth: number, title: string) {
  const lines = [];
  const notes = [];
  let seen;
  while (depth-- > 0) {
    seen = title;
    ${Array(count).fill(statement).join("\n    ")}
  }
  return lines;
}
`,
    "main.ts": `import { report } from "./report";\nexport const isEmpty = report(2, "a").length === 0;\n`,
  });
  const args = ["check", "--no-follow-imports", "--timing", "--threads=1", "main.ts"];
  const { stdout, stderr, exitCode } = await run(String(dir), [bunExe(), ...args]);
  expect({ stdout, exitCode }).toEqual({ stdout: "", exitCode: 0 });
  return Number(/ (\d+) queries,/.exec(stderr)?.[1]);
}

describe.concurrent("twice as many statements in a loop take at most five times the queries", () => {
  test.each([
    "lines.push(title);",
    "lines.push(seen, depth);",
    "lines.push();",
    "lines.push(...[title, seen]);",
    "lines.push((width: number) => title.padEnd(width));",
    "lines.push({ above: lines });",
    "lines.unshift(`${depth}: ${title}`);",
    "notes.push(lines.length); lines.push(notes[0]);",
    "if (depth % 2 === 0) lines.push({ title, depth });",
    "{ const removed = lines.pop(); if (removed) lines.push(removed); }",
  ])("%s", async statement => {
    const [few, many] = await Promise.all([countQueries(statement, 7), countQueries(statement, 14)]);
    expect(few).toBeGreaterThan(0);
    expect(many / few).toBeLessThan(5);
  });
});

// The second run only checks main.js again, and asks for the type of `fill` in the other file.
test("twice as many statements in a JavaScript file take at most five times the queries with -i", async () => {
  async function countQueriesOfSecondRun(count: number) {
    const main = `import { fill } from "./fill";\nexport const isEmpty = fill([1]).length === 0;\n`;
    using dir = tempDir("check-list-filled-in-javascript", {
      "tsconfig.json": JSON.stringify({ compilerOptions: { ...compilerOptions, allowJs: true, checkJs: true } }),
      "fill.js": `/** @param {number[]} sizes */
export function fill(sizes) {
  const list = [];
  for (const size of sizes) {
${"    list.push(size);\n".repeat(count)}  }
  return list;
}
`,
      "main.js": main,
    });
    const cmd = [bunExe(), "check", "-i", "--timing", "--threads=1"];
    expect(await run(String(dir), cmd)).toMatchObject({ stdout: "", exitCode: 0 });
    await Bun.write(join(String(dir), "main.js"), main + "export const isFilled = !isEmpty;\n");
    const { stdout, stderr, exitCode } = await run(String(dir), cmd);
    expect({ stdout, exitCode }).toEqual({ stdout: "", exitCode: 0 });
    return Number(/ (\d+) queries,/.exec(stderr)?.[1]);
  }

  const [few, many] = await Promise.all([countQueriesOfSecondRun(7), countQueriesOfSecondRun(14)]);
  expect(few).toBeGreaterThan(0);
  expect(many / few).toBeLessThan(5);
});

// Each function calls itself in what it adds, so its return type depends on which mutation is resolved first.
describe.concurrent("a list that's filled with functions that call the one around the loop", () => {
  test.each([
    `export function fill(n: number) {
  const a = [];
  for (let i = 0; i < n; i++) {
    a.push(a);
    a.push(() => () => fill(1));
    a.push(() => () => a);
  }
  return a;
}
`,
    `export function fill(n: number) {
  let a = [];
  a.push(() => function () { return a.push(undefined); });
  while (n-- > 0) {
    for (const item of a) { a.push(a); }
    a.push(() => () => fill(1));
  }
  return a;
}
`,
    `export function fill(n: number) {
  const a = [];
  while (n-- > 0) {
    a.push(a);
    a.push(() => { const map = () => a.map(item => item); return map; });
    a.push(() => () => fill(1));
  }
  return a;
}
`,
  ])("%s", async fill => {
    const main = `import { fill } from "./fill";
export const count: number = fill(3) as any;
export const list: number = fill(3);
export const isEmpty = !!!count;
`;
    const files = {
      "tsconfig.json": JSON.stringify({ compilerOptions }),
      "bunfig.toml": `[lint.rules]\n"@typescript-eslint/no-unnecessary-type-assertion" = "error"\n`,
      "fill.ts": fill,
      "main.ts": main,
    };
    using dir = tempDir("check-list-filled-with-functions", files);
    const { stdout } = await run(String(dir), [bunExe(), "check", "--no-follow-imports", "--no-pretty", "main.ts"]);
    expect(stdout).toContain("main.ts(3,14): error TS2322");

    for (const named of [["main.ts"], []]) {
      using dir = tempDir("lint-list-filled-with-functions", files);
      await run(String(dir), [bunExe(), "lint", "--type-aware", "--fix", ...named]);
      expect(await Bun.file(join(String(dir), "main.ts")).text()).toBe(main.replace("!!!", "!"));
    }
  });
});

test.skipIf(!!unsupported)("a build of JavaScript with many calls in a loop", async () => {
  const rights = Array.from({ length: 30 }, (_, bit) => `right${bit}`);
  using dir = tempDir("build-list-filled-in-a-loop", {
    "rights.js": `export function describeRights(masks) {
  const names = [];
  let index = 0;
  while (index < masks.length) {
    const mask = masks[index++];
    ${rights.map((name, bit) => `if (mask & ${1 << bit}) names.push("${name}");`).join("\n    ")}
  }
  return names.join(" ");
}
`,
    "main.js": `import { describeRights } from "./rights";\nconsole.log(describeRights([5, 2 ** 29]));\n`,
  });
  const build = await run(String(dir), [bunExe(), "build", "--compile", "--aot", "main.js", "--outfile=main"]);
  expect(build).toMatchObject({ exitCode: 0 });
  const executable = join(String(dir), isWindows ? "main.exe" : "main");
  expect(await run(String(dir), [executable])).toEqual({ stdout: "right0 right2 right29\n", stderr: "", exitCode: 0 });
});
