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

describe.concurrent("twice as many statements in a loop take at most three times the queries", () => {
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
    expect(many / few).toBeLessThan(3);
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
