import { describe, expect, test } from "bun:test";
import { realpathSync } from "fs";
import { bunEnv, bunExe, isWindows, tempDir } from "harness";
import { join } from "path";

const files = {
  "main.mjs": `
    import statement from "./lib/x.cjs?a/b";
    import other from "./lib/x.cjs?c";
    const call = await import("./lib/x.cjs?d/e/f");
    console.log(JSON.stringify([statement, other, call.default]));
  `,
  "main.cjs": `
    const required = ["./lib/x.cjs?a/b", "./lib/x.cjs?c", "./lib/x.cjs?d/e/f"].map(path => require(path));
    console.log(JSON.stringify(required));
  `,
  "lib/x.cjs": `module.exports = __dirname;`,
};

async function run(cwd: string, ...cmd: string[]) {
  await using proc = Bun.spawn({ cmd, cwd, env: bunEnv, stdout: "pipe", stderr: "pipe" });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout, stderr, exitCode };
}

describe.concurrent("__dirname of a CommonJS file that is loaded with a query with a slash", () => {
  const each = (folder: string) => ({
    stdout: JSON.stringify([folder, folder, folder]) + "\n",
    stderr: "",
    exitCode: 0,
  });

  test("bun run", async () => {
    using dir = tempDir("query-with-a-slash", files);
    const cwd = realpathSync(String(dir));
    expect(await run(cwd, bunExe(), "main.mjs")).toEqual(each(join(cwd, "lib")));
  });

  test("bun run, with require()", async () => {
    using dir = tempDir("query-with-a-slash-required", files);
    const cwd = realpathSync(String(dir));
    expect(await run(cwd, bunExe(), "main.cjs")).toEqual(each(join(cwd, "lib")));
  });

  test("bun build", async () => {
    using dir = tempDir("query-with-a-slash-bundled", files);
    const cwd = realpathSync(String(dir));
    const built = await run(cwd, bunExe(), "build", "--target=bun", "main.mjs", "--outfile=out.mjs");
    expect(built.exitCode).toBe(0);
    expect(await run(cwd, bunExe(), "out.mjs")).toEqual(each(join(cwd, "lib")));
  });

  test("bun build --compile", async () => {
    using dir = tempDir("query-with-a-slash-compiled", files);
    const cwd = realpathSync(String(dir));
    const outfile = join(cwd, isWindows ? "out.exe" : "out");
    const built = await run(cwd, bunExe(), "build", "--compile", "main.mjs", "--outfile", outfile);
    expect(built.exitCode).toBe(0);
    expect(await run(cwd, outfile)).toEqual(each(join(cwd, "lib")));
  });
});
