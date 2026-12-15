import { expect } from "bun:test";
import { bunEnv, bunExe, isWindows } from "harness";
import { join } from "node:path";
import { tempDirForAotBuilds } from "../bundler/compile-trim-features";
import { without } from "./harness/capabilities";
import { spawned, unsupported } from "./harness/commands";
import { test } from "./harness/default-timeout";

// --trim leaves out the JIT compilers, the ahead-of-time compiler and the type checker. A program that asks Bun.build for them
// keeps them.
const env = { ...bunEnv, NO_COLOR: "1" };
const hello = `console.log("hello" as string);\n`;
const build = (options: string) =>
  `const result = await Bun.build({ entrypoints: ["./hello.ts"], target: "bun", ${options} });\nconsole.log(result.success);\n`;
const outfile = isWindows ? "hello.exe" : "hello";
const cases: Record<string, { options: string; writes?: true }> = {
  "compile": { options: `compile: { outfile: "./${outfile}" }`, writes: true },
  "compile.aot": { options: `compile: { aot: true, outfile: "./${outfile}" }`, writes: true },
  "check": { options: `check: true` },
};

test.concurrent.skipIf(!!without("--trim support") || !!unsupported).each(Object.entries(cases))(
  "a trimmed executable keeps what its Bun.build asks for: %s",
  async (_, { options, writes }) => {
    using dir = tempDirForAotBuilds("aot-trimmed-executable-builds", { "main.ts": build(options), "hello.ts": hello });
    const folder = String(dir);
    const program = join(folder, isWindows ? "program.exe" : "program");
    const command = [bunExe(), "build", "--compile", "--aot", "--trim", "main.ts", "--outfile", program];
    const built = await spawned(command, folder, env);
    expect(built.exitCode, built.stderr).toBe(0);
    expect(await spawned([program], folder, env)).toMatchObject({ stdout: "true\n", exitCode: 0 });
    if (!writes) return;
    expect(await spawned([join(folder, outfile)], folder, env)).toMatchObject({ stdout: "hello\n", exitCode: 0 });
  },
  600_000,
);
