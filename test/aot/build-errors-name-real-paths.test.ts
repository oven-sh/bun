import { expect } from "bun:test";
import { bunExe, isLinux, isWindows, tempDir } from "harness";
import { existsSync } from "node:fs";
import { basename, join } from "node:path";
import { run } from "./harness/run";
import { test } from "./supported";

// What the build refuses it names by file and line. The file has to be named as the system names it: on Windows
// "/C:/a/main.mjs:2" is how the type checker writes a path and nothing that can be opened.
test("an error of an --aot build names the file by a path that can be opened", async () => {
  using dir = tempDir("aot-build-error-paths", {
    "main.mjs": `console.log("first line");\nimport { a } from "./absent.mjs";\nconsole.log(a);\n`,
  });
  const outfile = join(String(dir), isWindows ? "program.exe" : "program");
  const { stderr, exitCode } = await run(
    [bunExe(), "build", "--compile", "--aot", "main.mjs", "--outfile", outfile],
    String(dir),
  );
  expect(stderr).toContain('Could not resolve: "./absent.mjs"');
  const place = stderr.split(/\r?\n/).find(line => /^\s+at .*:2:\d+$/.test(line)) ?? "";
  const path = place
    .trim()
    .slice("at ".length)
    .replace(/:2:\d+$/, "");
  expect({ name: basename(path), canBeOpened: existsSync(path) }).toEqual({ name: "main.mjs", canBeOpened: true });
  expect(exitCode).toBe(1);
}, 120_000);

async function messagesOfBuild(files: Record<string, string>, entry: string) {
  using dir = tempDir("aot-build-error-places", files);
  const outfile = join(String(dir), isWindows ? "program.exe" : "program");
  const command = [bunExe(), "build", "--compile", "--aot", entry, "--outfile", outfile];
  const { stderr, exitCode } = await run(command, String(dir));
  return { stderr: stderr.replaceAll("\\", "/"), exitCode };
}

test("a module that isn't found is pointed at where it's named, not at the start of the statement", async () => {
  const { stderr, exitCode } = await messagesOfBuild(
    { "main.ts": `import {\n  add,\n} from "./absent";\nconsole.log(add);\nexport * from "not-installed";\n` },
    "main.ts",
  );
  expect(stderr).toMatch(/Could not resolve: "\.\/absent"\s+at .*main\.ts:3:8/);
  expect(stderr).toMatch(/Could not resolve: "not-installed".*\s+at .*main\.ts:5:15/);
  expect(exitCode).toBe(1);
}, 120_000);

test("JSX in a project without react says to install it", async () => {
  const { stderr, exitCode } = await messagesOfBuild({ "main.tsx": `console.log(<b>hi</b>);\n` }, "main.tsx");
  expect(stderr).toMatch(/Could not resolve: "react\/jsx-(dev-)?runtime"\. Maybe you need to "bun install"\?/);
  expect(exitCode).toBe(1);
}, 120_000);

test.skipIf(!isLinux)(
  "a file whose name is spelled in the wrong case can't be read",
  async () => {
    const { stderr, exitCode } = await messagesOfBuild(
      {
        "main.ts": `import { add } from "./Math";\nconsole.log(add(1, 2));\n`,
        "math.ts": `export const add = (a: number, b: number) => a + b;\n`,
      },
      "main.ts",
    );
    expect(stderr).toMatch(/Cannot read file '.*\/Math\.ts'/);
    expect(stderr).not.toContain("No matching export");
    expect(exitCode).toBe(1);
  },
  120_000,
);
