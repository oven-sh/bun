import { describe, expect, test } from "bun:test";
import { bunEnv, bunExe, isGlibc } from "harness";
import { delimiter, dirname, join } from "node:path";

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

// https://github.com/oven-sh/bun/issues/2503
describe.concurrent.each([
  ["bun.bash", [], /GLOBAL_OPTIONS\[LONG_OPTIONS\]="(.*?)"/g, ["--watch"]],
  ["bun.bash", ["run"], /^ +run\)\r?\n.*\r?\n.* -W "(.*?)"/gm, ["--watch"]],
  ["bun.bash", ["test"], /^ +test\)\r?\n.* -W "(.*?)"/gm, ["--watch", "--update-snapshots", "-u"]],
  ["bun.fish", [], /-n \$flag_applies .*-l '([\w-]+)'/g, ["--watch"]],
  ["bun.fish", ["run"], /-n \$flag_applies .*-l '([\w-]+)'/g, ["--watch"]],
  [
    "bun.fish",
    ["test"],
    /-n "__fish_seen_subcommand_from test" (?:-s "(\w)" )?-l "([\w-]+)"/g,
    ["--watch", "--update-snapshots", "-u"],
  ],
  // -A '-*' keeps the flags of bun from being offered after a subcommand.
  ["bun.zsh", [], /_arguments -s -A '-\*' \\\r?\n +'(--[\w-]+)\[.*\r?\n +'1: :->cmd'/g, ["--watch"]],
  [
    "bun.zsh",
    ["test"],
    /'(--?[\w-]+)\[(?:Update snapshot files|Automatically restart bun'"'"'s JavaScript runtime on file change)\]'/g,
    ["--watch", "--update-snapshots", "-u"],
  ],
] as const)("%s after bun %j", (file, command, offeredFlags, flags) => {
  test(`offers ${flags.join(", ")}`, async () => {
    // bun test takes the runtime's flags, like --watch, and its help lists only its own.
    const helps = await Promise.all(
      [command, []].map(async words => {
        await using help = Bun.spawn({
          cmd: [bunExe(), ...words, "--help"],
          env: bunEnv,
          stdout: "pipe",
          stderr: "pipe",
        });
        return await Promise.all([help.stdout.text(), help.stderr.text(), help.exited]);
      }),
    );
    const inHelp = new Set(helps.join("\n").match(/(?<=^\s+(?:-\w, )?)--?[\w-]+|(?<=^\s+)-\w(?=, --)/gm));
    expect(flags.filter(flag => !inHelp.has(flag))).toEqual([]);
    const completions = await Bun.file(join(import.meta.dir, "..", "..", "completions", file)).text();
    const offered = new Set(
      [...completions.matchAll(offeredFlags)].flatMap(([, ...groups]) =>
        groups.flatMap(group =>
          !group
            ? []
            : /\s/.test(group) || group[0] === "-"
              ? group.split(" ")
              : `${group.length === 1 ? "-" : "--"}${group}`,
        ),
      ),
    );
    expect(flags.filter(flag => !offered.has(flag))).toEqual([]);
    expect(helps.map(([, , exitCode]) => exitCode)).toEqual([0, 0]);
  });

  // The bash of macOS has no associative arrays, and Alpine comes without bash.
  test.skipIf(file !== "bun.bash" || !isGlibc)("bash completes them from their first letters", async () => {
    const words = ["bun", ...command];
    const script = `source "$0"; for flag in ${flags.join(" ")}; do COMP_WORDS=(${words.join(" ")} "\${flag:0:3}"); COMP_CWORD=${words.length}; COMPREPLY=(); _bun_completions; echo "\${COMPREPLY[*]}"; done`;
    await using bash = Bun.spawn({
      cmd: ["bash", "-c", script, join(import.meta.dir, "..", "..", "completions", "bun.bash")],
      env: bunEnv,
      stdout: "pipe",
    });
    const [stdout, exitCode] = await Promise.all([bash.stdout.text(), bash.exited]);
    const replies = stdout.trimEnd().split("\n");
    expect(flags.filter((flag, index) => !replies[index]?.split(" ").includes(flag))).toEqual([]);
    expect(exitCode).toBe(0);
  });

  test.skipIf(file !== "bun.fish" || !Bun.which("fish"))("fish completes them from their first letters", async () => {
    const script = `source $argv[1]; for start in $argv[2..]; complete -C "bun ${command.join(" ")} $start"; echo; end`;
    await using fish = Bun.spawn({
      cmd: [
        "fish",
        "--no-config",
        "-c",
        script,
        join(import.meta.dir, "..", "..", "completions", "bun.fish"),
        ...flags.map(flag => flag.slice(0, flag.length > 2 ? 3 : 1)),
      ],
      env: { ...bunEnv, PATH: `${dirname(bunExe())}${delimiter}${bunEnv.PATH}` },
      stdout: "pipe",
    });
    const [stdout, exitCode] = await Promise.all([fish.stdout.text(), fish.exited]);
    const replies = stdout.split("\n\n").map(reply => reply.split("\n").map(line => line.split("\t")[0]));
    expect(flags.filter((flag, index) => !replies[index]?.includes(flag))).toEqual([]);
    expect(exitCode).toBe(0);
  });
});
