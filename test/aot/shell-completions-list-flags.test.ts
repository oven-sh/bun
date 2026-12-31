import { expect, test } from "bun:test";
import { bunEnv, bunExe, isGlibc, tempDir } from "harness";
import { join } from "node:path";

test("the table of flags for shell completions lists every --aot flag of bun build", async () => {
  await using build = Bun.spawn({ cmd: [bunExe(), "build", "--help"], env: bunEnv, stdout: "pipe", stderr: "pipe" });
  const [help, errors, exitCode] = await Promise.all([build.stdout.text(), build.stderr.text(), build.exited]);
  const inHelp = [
    ...new Set(
      [
        ...(help + errors).matchAll(
          /^\s+--(aot[a-z-]*|dts|library|explain|no-compile-function-source|no-compile-runtime|compile-in-place|compile-inspector|obfuscate|trim(?:-locales)?)(?![a-z-])/gm,
        ),
      ].map(match => match[1]),
    ),
  ];
  expect(inHelp).toEqual(expect.arrayContaining(["aot", "aot-huge-heap", "dts", "explain", "compile-inspector"]));
  const table = await Bun.file(join(import.meta.dir, "..", "..", "completions", "bun-cli.json")).json();
  const inTable: string[] = table.commands.build.flags.map((flag: { name: string }) => flag.name);
  expect(inHelp.filter(name => !inTable.includes(name))).toEqual([]);
  const removed = ["admit", "aot-type-errors", "aot-audit", "aot-log-type-mismatches"];
  expect(inTable.filter(name => removed.includes(name))).toEqual([]);
  expect(exitCode).toBe(0);
});

test.each([
  ["bun.bash", /(?<=^ +compile\)\r?\n.*[ "])--([\w-]+)(?=[ "])/gm],
  ["bun.fish", / -l "([\w-]+)"/g],
  ["bun.zsh", /'--([\w-]+)\[/g],
])("%s offers every --aot flag of bun compile", async (file, offeredFlag) => {
  await using compile = Bun.spawn({
    cmd: [bunExe(), "compile", "--help"],
    env: bunEnv,
    stdout: "pipe",
    stderr: "pipe",
  });
  const [help, errors, exitCode] = await Promise.all([compile.stdout.text(), compile.stderr.text(), compile.exited]);
  const inHelp = [...new Set([...(help + errors).matchAll(/^\s+--(aot-[a-z-]+)(?![a-z-])/gm)].map(match => match[1]))];
  expect(inHelp).toContain("aot-huge-heap");
  const completions = await Bun.file(join(import.meta.dir, "..", "..", "completions", file)).text();
  const offered = new Set([...completions.matchAll(offeredFlag)].map(match => match[1]));
  expect(inHelp.filter(name => !offered.has(name))).toEqual([]);
  expect(completions).not.toContain("aot-log-type-mismatches");
  expect(exitCode).toBe(0);
});

test.concurrent("bun.bash offers every flag of bun build", async () => {
  await using build = Bun.spawn({ cmd: [bunExe(), "build", "--help"], env: bunEnv, stdout: "pipe", stderr: "pipe" });
  const [help, errors, exitCode] = await Promise.all([build.stdout.text(), build.stderr.text(), build.exited]);
  const inHelp = [...(help + errors).matchAll(/^\s+(?:-\w, )?(--(?!debug-)[A-Za-z-]+)/gm)].map(match => match[1]);
  expect(inHelp).toEqual(expect.arrayContaining(["--library", "--external", "--watch", "--runExternalCode"]));
  const shared = ["--define", "--loader", "--tsconfig-override", "--env-file", "--main-fields", "--jsx-runtime"];
  const completions = await Bun.file(join(import.meta.dir, "..", "..", "completions", "bun.bash")).text();
  const offered = completions.match(/^\s+build\)\r?\n.* -W "(.*?)"/m)![1].split(" ");
  expect([...inHelp, ...shared].filter(name => !offered.includes(name))).toEqual([]);
  expect(exitCode).toBe(0);
});

// The bash of macOS has no associative arrays, and Alpine comes without bash.
test.concurrent.skipIf(!isGlibc).each(["build", "compile"])("bun.bash completes the word %s", async word => {
  const script = `source "$0"; COMP_WORDS=(bun ${word}); COMP_CWORD=1; _bun_completions; echo "\${COMPREPLY[*]}"`;
  await using bash = Bun.spawn({
    cmd: ["bash", "-c", script, join(import.meta.dir, "..", "..", "completions", "bun.bash")],
    env: bunEnv,
    stdout: "pipe",
  });
  const [stdout, exitCode] = await Promise.all([bash.stdout.text(), bash.exited]);
  expect(stdout.trim().split(" ")).toContain(word);
  expect(exitCode).toBe(0);
});

test.concurrent.skipIf(!Bun.which("zsh") || !Bun.which("jq"))(
  "bun.zsh completes removal in a project with only devDependencies",
  async () => {
    using dir = tempDir("zsh-remove-completion", {
      "package.json": JSON.stringify({ devDependencies: { "@fixture/dev": "1.0.0" } }),
    });
    const script = `
      autoload -Uz compinit
      compinit -D
      source "$1"
      _alternative() {
        local candidates=\${1##* }
        print -rl -- "\${(@P)candidates}"
      }
      _bun_remove_param_package_completion
    `;
    await using zsh = Bun.spawn({
      cmd: ["zsh", "-f", "-c", script, "zsh", join(import.meta.dir, "..", "..", "completions", "bun.zsh")],
      cwd: String(dir),
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([zsh.stdout.text(), zsh.stderr.text(), zsh.exited]);
    expect(stdout.trim()).toBe("@fixture/dev");
    expect(stderr).toBe("");
    expect(exitCode).toBe(0);
  },
);
