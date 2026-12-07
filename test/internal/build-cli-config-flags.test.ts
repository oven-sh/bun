/**
 * `scripts/build.ts` config flags: every `PartialConfig` field is a `--flag`, parsed by the kind the field's type
 * gives it. Driven through the script itself; no case builds anything.
 */
import { expect, test } from "bun:test";
import { bunEnv, bunExe, isDebug, tempDir } from "harness";
import { readdirSync } from "node:fs";
import { join } from "node:path";

const buildScript = join(import.meta.dirname, "..", "..", "scripts", "build.ts");
// A debug build takes seconds to glob the sources.
const runtime = (isDebug && Bun.which("bun")) || bunExe();

async function build(...args: string[]): Promise<{ stdout: string; stderr: string; exitCode: number }> {
  await using proc = Bun.spawn({
    cmd: [runtime, buildScript, ...args],
    env: bunEnv,
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout, stderr, exitCode };
}

test.concurrent.each(["abc", "", "-1", "0x1c", "1e1", "2.5"])(
  "a number field takes a non-negative decimal integer, not %j",
  async value => {
    const { stderr, exitCode } = await build(`--android-api-level=${value}`);
    expect(stderr).toBe(`error: --android-api-level takes a non-negative integer, got: ${JSON.stringify(value)}\n`);
    expect(exitCode).toBe(1);
  },
);

test.concurrent("an unknown field is an error that lists the fields", async () => {
  const { stderr, exitCode } = await build("--ltoo=on");
  expect(stderr).toContain("Unknown config field: --ltoo");
  expect(stderr).toContain("hint: Known fields: ");
  for (const field of ["lto", "androidApiLevel", "freebsdVersion", "nodejsV8Version"]) {
    expect(stderr).toMatch(new RegExp(`Known fields: .*\\b${field}\\b`));
  }
  expect(exitCode).toBe(1);
});

test.concurrent("every spelling of a field is accepted", async () => {
  // Flags are parsed left to right; `--help` prints the usage and exits 0 once everything before it parsed.
  const { stderr, exitCode } = await build(
    "--freebsd-version=14.3",
    "--nodejsV8Version=13.6.233.10",
    "--android-api-level=28",
    "--lto=off",
    "--help",
  );
  expect(stderr).toStartWith("Usage: bun scripts/build.ts");
  expect(exitCode).toBe(0);
});

// mode=codegen has no binary to run: it would refuse what is left for one.
test.concurrent.each(["-n", "-nv", "-vn", "-nj4", "-vk0"])("%s is the build's", async flag => {
  const { stderr, exitCode } = await build("--mode=codegen", flag, "--help");
  expect(stderr).toStartWith("Usage: bun scripts/build.ts");
  expect(exitCode).toBe(0);
});

test.concurrent.each(["-", "-e", "-nope"])("%s is the binary's", async flag => {
  const { stderr, exitCode } = await build("--mode=codegen", flag, "--help");
  expect(stderr).toContain("mode=codegen builds no binary to run");
  expect(exitCode).toBe(1);
});

test.concurrent("-t refuses a tool it does not have", async () => {
  const { stderr, exitCode } = await build("--mode=codegen", "-t", "browse");
  expect(stderr).toStartWith("error: Unknown tool: -t browse");
  expect(exitCode).toBe(1);
});

test.concurrent.skipIf(!Bun.which("perl")).each([
  [["-t", "targets"], "codegen: phony\n"],
  [["-n"], "] gen ErrorCode+*.h\n"],
])("%p answers while a build has the directory, and writes nothing", async (question, answer) => {
  using dir = tempDir("build-cli", { ".build-lock/1": String(process.pid) });
  const { stdout, stderr, exitCode } = await build("--mode=codegen", `--build-dir=${dir}`, ...question);
  expect(stderr).not.toContain("waiting for");
  expect(stdout).toContain(answer);
  expect(readdirSync(String(dir), { recursive: true }).sort()).toEqual([".build-lock", join(".build-lock", "1")]);
  expect(exitCode).toBe(0);
});
