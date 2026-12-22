import { describe, expect } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "./harness/run";
import { test } from "./supported";

const env = { ...bunEnv, NO_COLOR: "1" };

const texts = {
  "a unique string": {
    line: "type Id = unique string;",
    message: 'Expected ";" but found "string"',
    place: "2:18",
  },
  "an assertion that is no return type": {
    line: "type Checked = asserts value;",
    message: 'Expected ";" but found "value"',
    place: "2:24",
  },
  "a type import with a default name and others": {
    line: 'import type first, { second } from "./types.ts";',
    message: 'Expected "from" but found ","',
    place: "2:18",
  },
};

describe.concurrent.each(Object.entries(texts))("%s", (_, { line, message, place }) => {
  const text = `// @ts-nocheck\n${line}\nexport const text = "ran";\n`;
  const types = { "types.ts": "export default interface First {}\nexport interface Second {}\n" };

  test("in a file of the project", async () => {
    using dir = tempDir("bun-run-does-not-parse", {
      ...types,
      "main.ts": 'import { text } from "./other.ts";\nconsole.log(text);\n',
      "other.ts": text,
    });
    const cwd = String(dir);
    const plain = await run([bunExe(), "main.ts"], cwd, env);
    expect(plain.stderr).toContain(`error: ${message}`);
    const built = await run([bunExe(), "build", "--compile", "--aot", "main.ts", "--outfile", "app"], cwd, env);
    expect(built.stderr).toContain(`error: TS100311: ${message}`);
    expect(built.stderr.replaceAll("\\", "/")).toContain(`other.ts:${place}`);
    expect(built.exitCode).toBe(1);
  });

  test("in a file of a package", async () => {
    using dir = tempDir("bun-run-does-not-parse", {
      "node_modules/other/types.ts": types["types.ts"],
      "main.ts": 'import { text } from "other";\nconsole.log(text);\n',
      "node_modules/other/package.json": JSON.stringify({ name: "other", version: "1.0.0", exports: "./index.ts" }),
      "node_modules/other/index.ts": text,
    });
    const cwd = String(dir);
    const built = await run([bunExe(), "build", "--compile", "--aot", "main.ts", "--outfile", "app"], cwd, env);
    expect(built.stderr).toContain(`error: TS100311: ${message}`);
    expect(built.stderr.replaceAll("\\", "/")).toContain(`node_modules/other/index.ts:${place}`);
    expect(built.exitCode).toBe(1);
  });
});

test.concurrent("a type error is reported first", async () => {
  using dir = tempDir("bun-run-does-not-parse", {
    "main.ts": "type Id = unique string;\nconst count: number = 'text';\nconsole.log(count);\n",
  });
  const built = await run([bunExe(), "build", "--compile", "--aot", "main.ts", "--outfile", "app"], String(dir), env);
  expect(built.stderr).toContain("TS2322");
  expect(built.stderr).not.toContain("TS100311");
  expect(built.exitCode).toBe(1);
});

// As with any other syntax error.
test.concurrent("a load in a try block stops the build too", async () => {
  using dir = tempDir("bun-run-does-not-parse", {
    "main.cjs": 'try {\n  require("./other.ts");\n} catch {\n  console.log("caught");\n}\n',
    "other.ts": "// @ts-nocheck\ntype Id = unique string;\n",
  });
  const cwd = String(dir);
  expect((await run([bunExe(), "main.cjs"], cwd, env)).stdout).toBe("caught\n");
  const built = await run([bunExe(), "build", "--compile", "--aot", "main.cjs", "--outfile", "app"], cwd, env);
  expect(built.stderr).toContain('error: TS100311: Expected ";" but found "string"');
  expect(built.exitCode).toBe(1);
});

test.concurrent("a test file fails, and the others run", async () => {
  using dir = tempDir("bun-run-does-not-parse", {
    "a.test.ts": `// @ts-nocheck\nimport { test } from "bun:test";\ntype Id = unique string;\ntest("a", () => {});\n`,
    "b.test.ts": `import { test } from "bun:test";\ntest("b", () => {});\n`,
  });
  const { stderr, exitCode } = await run([bunExe(), "test", "--aot"], String(dir), env);
  expect(stderr).toContain('Expected ";" but found "string"');
  expect(stderr).toContain("(pass) b");
  expect(stderr).toContain("1 pass");
  expect(exitCode).toBe(1);
});
