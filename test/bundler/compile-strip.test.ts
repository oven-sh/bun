// Packages strip the executables that they are made of.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { bunEnv, bunExe, isLinux, tempDir } from "harness";
import { copyFileSync } from "node:fs";
import { join } from "node:path";

const commands = [
  ["strip"],
  ["strip", "-g"],
  ["strip", "--strip-unneeded"],
  ["objcopy", "--strip-debug"],
  ["llvm-strip"],
  ["eu-strip"],
].filter(([tool]) => isLinux && Bun.which(tool));

async function run(...cmd: string[]) {
  await using proc = Bun.spawn({ cmd, env: bunEnv, stdout: "pipe", stderr: "pipe" });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout, stderr, exitCode };
}

describe.skipIf(commands.length === 0).each([
  ["bun build --compile", []],
  ["bun build --compile --aot", ["--aot"]],
  ["bun build --compile --aot --aot-symbols", ["--aot", "--aot-symbols"]],
])("an executable of %s keeps its program", (_, flags) => {
  let dir: ReturnType<typeof tempDir>;
  let app: string;

  beforeAll(async () => {
    dir = tempDir("compile-strip", { "main.ts": `console.log("program", process.argv.slice(2).join());` });
    app = join(String(dir), "app");
    const main = join(String(dir), "main.ts");
    const built = await run(bunExe(), "build", "--compile", ...flags, main, "--outfile", app);
    expect(built).toMatchObject({ exitCode: 0 });
  });
  afterAll(() => dir[Symbol.dispose]());

  test.concurrent.each(commands.map(command => [command.join(" "), command] as const))(
    "after %s",
    async (_, command) => {
      const stripped = join(String(dir), command.join("").replaceAll("-", "_"));
      copyFileSync(app, stripped);
      expect(await run(...command, stripped)).toMatchObject({ exitCode: 0 });
      expect(await run(stripped, "one", "two")).toEqual({ stdout: "program one,two\n", stderr: "", exitCode: 0 });
    },
  );
});
