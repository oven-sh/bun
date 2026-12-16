// An executable that loads no .env and no tsconfig.json does not list the directory that it runs in.
import { expect } from "bun:test";
import { bunEnv, bunExe, isASAN, isWindows, tempDirWithBunTypes as tempDir } from "harness";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "../aot/supported";

async function run(cmd: string[], cwd: string) {
  await using proc = Bun.spawn({ cmd, cwd, env: bunEnv, stderr: "pipe" });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout, stderr, exitCode };
}

test.skipIf(isWindows || isASAN).each([
  ["new Bun.Transpiler()", ["--aot"], `new Bun.Transpiler({ loader: "js" }).transformSync("1");`],
  ["a data: import", ["--aot"], `const url = "data:text/javascript,export default 1"; await import(url);`],
  ["an import of a file", ["--no-compile-autoload-dotenv"], `await import(process.argv[2]!);`],
])(
  "%s in an executable does not list the working directory",
  async (_, flags, code) => {
    using dir = tempDir("compile-working-directory", {
      "src/entry.ts": `
      const before = process.memoryUsage.rss();
      ${code}
      console.log(process.memoryUsage.rss() - before);
      export {};
    `,
      "module/module.mjs": `export default 1;`,
    });
    const root = String(dir);
    mkdirSync(join(root, "empty"), { recursive: true });
    mkdirSync(join(root, "full"), { recursive: true });
    for (let i = 0; i < 20_000; i++) writeFileSync(join(root, "full", String(i).padStart(200, "f")), "");

    const executable = join(root, "executable");
    const build = await run(
      [bunExe(), "build", "--compile", ...flags, "entry.ts", "--outfile", executable],
      join(root, "src"),
    );
    expect(build).toMatchObject({ exitCode: 0 });

    const growth: number[] = [];
    for (const name of ["empty", "full"]) {
      const { stdout, stderr, exitCode } = await run([executable, join(root, "module/module.mjs")], join(root, name));
      expect(stderr).toBe("");
      expect(exitCode).toBe(0);
      growth.push(Number(stdout));
    }
    // The names alone are 4 MB, and the listing of them takes 12 MB.
    expect(growth[1]! - growth[0]!).toBeLessThan(4 * 1024 * 1024);
  },
  60_000,
);
