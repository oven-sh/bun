import { expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

async function coverageOf(name: string, source: string) {
  using dir = tempDir("v8-coverage", { [name]: source });
  await using proc = Bun.spawn({
    cmd: [bunExe(), name],
    cwd: String(dir),
    env: { ...bunEnv, NODE_V8_COVERAGE: "out" },
    stdout: "ignore",
    stderr: "pipe",
  });
  const [stderr, exitCode] = await Promise.all([proc.stderr.text(), proc.exited]);
  expect(stderr).toBe("");
  expect(exitCode).toBe(0);

  return readdirSync(join(String(dir), "out"))
    .sort()
    .map(file => {
      const { result } = JSON.parse(readFileSync(join(String(dir), "out", file), "utf8"));
      expect(result.map(script => script.url)).toEqual([pathToFileURL(join(String(dir), name)).href]);
      return result[0].functions.map(({ functionName, isBlockCoverage, ranges }) => [
        functionName,
        isBlockCoverage,
        ...ranges.map(range => `${range.count}: ${source.slice(range.startOffset, range.endOffset)}`),
      ]);
    });
}

// What Node.js v26.12.1 reports.
test.concurrent.each(["index.mjs", "index.cjs"])("NODE_V8_COVERAGE of %s", async name => {
  const never = `function never(a) {\n  // }\n  return \`é\${a}}\`;\n}`;
  const consequent = `{\n    return "}";\n  }`;
  const alternate = ` else {\n    /* } */\n  }`;
  const branches = `function branches(a) {\n  if (a) ${consequent}${alternate}\n}`;
  const body = `{\n  branches(1);\n}`;
  const source = `${never}\n${branches}\nfor (let i = 0; i < 3; i++) ${body}\nconst arrow = () => 1;\n`;
  expect(await coverageOf(name, source)).toEqual([
    [
      ["", true, `1: ${source}`, `3: ${body}`],
      ["never", false, `0: ${never}`],
      ["branches", true, `3: ${branches}`, `0: ${alternate}`],
      ["arrow", false, "0: () => 1"],
    ],
  ]);
});

test.concurrent("the offsets are those of the TypeScript", async () => {
  const never = `function never(a: A): { b: number } {\n  return a as { b: number };\n}`;
  const source = `interface A {\n  b: number;\n}\n${never}\nexport {};\n`;
  expect(await coverageOf("index.ts", source)).toEqual([
    [
      ["", true, `1: ${source}`],
      ["never", false, `0: ${never}`],
    ],
  ]);
});

test.concurrent("v8.takeCoverage() resets the counts", async () => {
  const fn = "function fn() {}";
  const source = `${fn}\nfn();\nrequire("v8").takeCoverage();\nBun.sleepSync(2);\nfn();\nfn();\n`;
  const files = await coverageOf("index.cjs", source);
  expect(files.map(functions => functions.find(it => it[0] === "fn"))).toEqual([
    ["fn", true, `1: ${fn}`],
    ["fn", true, `2: ${fn}`],
  ]);
});
