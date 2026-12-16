// An executable that loads no .env and no tsconfig.json does not list the directory that it runs in.
import { afterAll, expect } from "bun:test";
import { bunEnv, bunExe, isASAN, isWindows, tempDirWithBunTypes as tempDir } from "harness";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { beforeAll, test } from "../aot/supported";

// Windows: names this long are over its limit for a path. ASan: what it keeps of freed memory hides what the listing takes.
const isSkipped = isWindows || isASAN;

let dir: ReturnType<typeof tempDir> | undefined;

beforeAll(() => {
  if (isSkipped) return;
  dir = tempDir("compile-working-directory", { "module/module.mjs": `export default 1;` });
  mkdirSync(join(String(dir), "empty"));
  mkdirSync(join(String(dir), "full"));
  for (let i = 0; i < 20_000; i++) writeFileSync(join(String(dir), "full", String(i).padStart(200, "f")), "");
});

afterAll(() => dir?.[Symbol.dispose]());

async function run(cmd: string[], cwd: string) {
  await using proc = Bun.spawn({ cmd, cwd, env: bunEnv, stderr: "pipe" });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout, stderr, exitCode };
}

test.concurrent.skipIf(isSkipped).each([
  ["new Bun.Transpiler()", "transpiler", ["--aot"], `new Bun.Transpiler({ loader: "js" }).transformSync("1");`],
  ["a data: import", "data-url", ["--aot"], `const url = "data:text/javascript,export default 1"; await import(url);`],
  ["an import of a file", "file", ["--no-compile-autoload-dotenv"], `await import(process.argv[2]!);`],
])(
  "%s in an executable does not list the working directory",
  async (_, name, flags, code) => {
    const root = String(dir);
    writeFileSync(
      join(root, `${name}.ts`),
      `
        const before = process.memoryUsage.rss();
        ${code}
        console.log(process.memoryUsage.rss() - before);
        export {};
      `,
    );
    const executable = join(root, name);
    const build = await run([bunExe(), "build", "--compile", ...flags, `${name}.ts`, "--outfile", executable], root);
    expect(build).toMatchObject({ exitCode: 0 });

    const growth: number[] = [];
    for (const cwd of ["empty", "full"]) {
      const command = [executable, join(root, "module/module.mjs")];
      const { stdout, stderr, exitCode } = await run(command, join(root, cwd));
      expect(stderr).toBe("");
      expect(exitCode).toBe(0);
      growth.push(Number(stdout));
    }
    // The names alone are 4 MB, and the listing of them takes 12 MB.
    expect(growth[1]! - growth[0]!).toBeLessThan(4 * 1024 * 1024);
  },
  60_000,
);
