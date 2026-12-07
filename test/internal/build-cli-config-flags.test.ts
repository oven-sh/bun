/**
 * `scripts/build.ts` config flags: every `PartialConfig` field is a `--flag`, parsed by the kind the field's type
 * gives it. Driven through the script itself; each case ends before anything is configured.
 */
import { expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { optionsOf } from "../../scripts/build/configure.ts";

const buildScript = join(import.meta.dirname, "..", "..", "scripts", "build.ts");

async function build(...args: string[]): Promise<{ stderr: string; exitCode: number }> {
  await using proc = Bun.spawn({
    cmd: [bunExe(), buildScript, ...args],
    env: bunEnv,
    stdout: "ignore",
    stderr: "pipe",
  });
  const [stderr, exitCode] = await Promise.all([proc.stderr.text(), proc.exited]);
  return { stderr, exitCode };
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

test.concurrent("-t refuses at once a tool it does not have, and options other than the directory's", async () => {
  using dir = tempDir("build-cli", { ".options": "--asan=false", ".build-lock/1": String(process.pid) });
  const ask = (tool: string) => build("--mode=codegen", `--build-dir=${dir}`, "-t", tool);
  const [unknown, other] = await Promise.all([ask("browse"), ask("targets")]);
  expect(unknown.stderr).toStartWith("error: Unknown tool: -t browse");
  expect(other.stderr).toStartWith(`error: ${dir} was configured with other options: --asan=false`);
  expect([unknown.exitCode, other.exitCode]).toEqual([1, 1]);
});

test.concurrent("-t waits for a build before it configures", async () => {
  using dir = tempDir("build-cli", {
    ".options": optionsOf({ profile: "debug", overrides: { mode: "codegen" } }),
    ".build-lock/1": String(process.pid),
  });
  await using proc = Bun.spawn({
    cmd: [bunExe(), buildScript, "--mode=codegen", `--build-dir=${dir}`, "-t", "targets"],
    env: bunEnv,
    stdout: "ignore",
    stderr: "pipe",
  });
  let stderr = "";
  for await (const chunk of proc.stderr.pipeThrough(new TextDecoderStream())) {
    const waiting = stderr.includes("waiting for");
    stderr += chunk;
    if (waiting || !stderr.includes("waiting for")) continue;
    expect(readdirSync(String(dir))).not.toContain("codegen");
    writeFileSync(join(String(dir), ".options"), "--asan=false");
    writeFileSync(join(String(dir), ".build-lock", "1"), "over");
  }
  expect(stderr).toStartWith(`waiting for process ${process.pid}, which is building ${dir}`);
  expect(stderr).toContain(`error: ${dir} was configured with other options: --asan=false`);
  expect(await proc.exited).toBe(1);
});

test.concurrent("a configure that fails does not count as the last one", async () => {
  using dir = tempDir("build-cli", { ".options": "--asan=false" });
  await using proc = Bun.spawn({
    cmd: [bunExe(), buildScript, "--mode=codegen", `--build-dir=${dir}`, "--configure-only"],
    env: { ...bunEnv, PATH: String(dir), VSINSTALLDIR: String(dir) },
    stdout: "ignore",
    stderr: "pipe",
  });
  const [stderr, exitCode] = await Promise.all([proc.stderr.text(), proc.exited]);
  expect(stderr).toContain("error: perl not found in PATH");
  expect(readFileSync(join(String(dir), ".options"), "utf8")).toBe("--asan=false");
  expect(exitCode).toBe(1);
});
