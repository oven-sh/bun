// Runs alone: macOS checks new executables one at a time, and these scripts waited over 30 seconds behind those of other files.
/**
 * `bun run rust:test` (scripts/rust-test.ts) is the cargo-test step of CI. On Buildkite it says each failure in an
 * annotation of the build and then marks the job, so that .buildkite/hooks/pre-exit has nothing to add.
 *
 * The script starts `bun`, `node`, `rustc`, `cargo`, the test programs that cargo names and `buildkite-agent`. Shell
 * scripts stand in for all of them here. Those of the tools write down what they are called with. Shell scripts are
 * not found as executables on Windows, hence the skip: one case runs the script as it runs there.
 * test/internal/rust-test-report.test.ts holds what is read and said, and where rust-test-records/ comes from.
 *
 * Each run starts the script in a process of its own, and that starts eight or more: about a second beside the other
 * runs in a debug build, and more where a machine checks each new executable. Hence the time limits.
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { bunEnv, bunExe, isWindows, tempDir } from "harness";
import { chmodSync, existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

const repo = join(import.meta.dir, "..", "..");
const script = join(repo, "scripts", "rust-test.ts");
const records = (name: string) => join(import.meta.dir, "rust-test-records", `${name}.jsonl`);

const failedReport = [
  "running 3 tests",
  "test tests::breaks ... FAILED",
  "",
  "failures:",
  "",
  "---- tests::breaks stdout ----",
  "",
  "thread 'tests::breaks' (4242) panicked at src/malloc/lib.rs:7:9:",
  "assertion `left == right` failed",
  "  left: 1",
  " right: 2",
  "",
  "",
  "failures:",
  "    tests::breaks",
  "",
  "test result: FAILED. 2 passed; 1 failed; 0 ignored; 0 measured; 0 filtered out; finished in 0.01s",
];

const files = {
  // Each call: its arguments, one a line, and what an annotation reads.
  "bin/buildkite-agent": [
    "#!/bin/sh",
    "{",
    '  echo "--- call"',
    "  printf '%s\\n' \"$@\"",
    '  if [ "$1" = annotate ]; then echo "--- stdin"; cat; fi',
    '} >> "$FAKE_AGENT_LOG"',
    'if [ "$1" = annotate ] && [ -n "$FAKE_AGENT_REFUSES" ]; then exit 1; fi',
    "exit 0",
  ],
  // `bun install`, and the Bun under test that runs test/aot/library-sweeps.
  "bin/bun": [
    "#!/bin/sh",
    'case "$1" in',
    '  install) echo "bun $*" >> "$FAKE_TOOLS_LOG"; exit "${FAKE_INSTALL_STATUS:-0}" ;;',
    '  test/aot/run-parallel.ts) echo "what the sweeps print"; exit "${FAKE_SWEEPS_STATUS:-0}" ;;',
    "esac",
  ],
  // scripts/build.ts
  "bin/node": ["#!/bin/sh", 'echo "node $*" >> "$FAKE_TOOLS_LOG"', "exit 0"],
  "bin/rustc": ["#!/bin/sh", '[ "$1" = -vV ] && echo "host: x86_64-unknown-linux-gnu"', "exit 0"],
  // The test build names the programs of FAKE_PROGRAMS, each as a target of a package of the repository, and prints
  // the records of FAKE_RECORDS. Any other call runs tests itself.
  "bin/cargo": [
    "#!/bin/sh",
    'echo "cargo $*" >> "$FAKE_TOOLS_LOG"',
    'case " $* " in',
    '  *" --no-run "*)',
    "    for name in $FAKE_PROGRAMS; do",
    '      case "$name" in',
    "        passes) target=src/iocp/bun_iocp ;;",
    "        fails) target=src/malloc/bun_malloc ;;",
    "        killed) target=src/malloc/allocator ;;",
    "        missing) target=src/malloc/own_process ;;",
    "      esac",
    '      printf \'{"reason":"compiler-artifact","manifest_path":"%s/%s/Cargo.toml","target":{"name":"%s"},"profile":{"test":true},"executable":"%s/programs/%s"}\\n\' "$FAKE_REPO" "${target%/*}" "${target##*/}" "$FAKE_DIR" "$name"',
    "    done",
    '    [ -n "$FAKE_RECORDS" ] && sed "s#\\$REPO#$FAKE_REPO#g" "$FAKE_RECORDS"',
    '    exit "${FAKE_BUILD_STATUS:-0}" ;;',
    '  *) echo "what cargo prints"; exit "${FAKE_CARGO_STATUS:-0}" ;;',
    "esac",
  ],
  "programs/passes": [
    "#!/bin/sh",
    "printf '\\nrunning 1 test\\ntest tests::holds ... ok\\n\\ntest result: ok. 1 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out; finished in 0.00s\\n\\n'",
  ],
  "programs/fails": ["#!/bin/sh", 'cat "$0.txt"', "exit 101"],
  "programs/fails.txt": ["", failedReport[0]!, "test tests::holds ... ok", ...failedReport.slice(1), ""],
  // A signal ends it in the middle of a test, so libtest writes no report. This one leaves no core file.
  "programs/killed": ["#!/bin/sh", "printf '\\nrunning 2 tests\\ntest fine ... '", "kill -KILL $$"],
  // Where the script runs cargo's list for Windows.
  "as-windows.ts": ['Object.defineProperty(process, "platform", { value: "win32" });'],
};

describe.skipIf(isWindows)("rust:test on Buildkite", () => {
  let dir: ReturnType<typeof tempDir>;
  let runs = 0;

  beforeAll(() => {
    dir = tempDir(
      "rust-test",
      Object.fromEntries(Object.entries(files).map(([path, lines]) => [path, lines.join("\n") + "\n"])),
    );
    for (const path of Object.keys(files)) {
      if (/^(bin|programs)\/[^.]+$/.test(path)) chmodSync(join(String(dir), path), 0o755);
    }
  });
  afterAll(() => dir[Symbol.dispose]());

  const job = 'on <a href="https://buildkite.com/bun/bun/builds/1#job-1">:debian: 13 x64 - cargo-test</a></summary>';
  const block = (summary: string, lines: string[]) =>
    `<details><summary>${summary} ${job}\n\n\`\`\`terminal\n${lines.join("\n").replaceAll("`", "\\`")}\n\`\`\`\n\n\n</details>\n\n`;
  const annotation = (context: string, priority: number, stdin: string) => ({
    args: ["annotate", "--append", "--style", "error", "--context", context, "--priority", `${priority}`],
    stdin,
  });
  const marker = { args: ["meta-data", "set", "reported-job-1", "1"] };
  const failedProgram = annotation(
    "src/malloc bun_malloc",
    3,
    block("src/malloc bun_malloc - 1 test failed", failedReport),
  );
  // rustc's text of the error of rust-test-records/lib-error.jsonl, which the library and its tests both say.
  const mismatchedTypes: string = JSON.parse(readFileSync(records("lib-error"), "utf8").split("\n")[0]!).message
    .rendered;
  const buildError = annotation(
    "[E0308] mismatched types",
    10,
    block(
      '<a href="https://github.com/oven-sh/bun/blob/0123456789abcdef0123456789abcdef01234567/src/sample/src/lib.rs#L2"><code>src/sample/src/lib.rs</code></a> - [E0308] mismatched types',
      mismatchedTypes.trimEnd().split("\n"),
    ),
  );

  async function runRustTest(fakes: Record<string, string | undefined>, args: string[] = [], preload: string[] = []) {
    const bin = join(String(dir), "bin");
    const run = runs++;
    const agentLog = join(String(dir), `agent-${run}.log`);
    const toolsLog = join(String(dir), `tools-${run}.log`);
    await using proc = Bun.spawn({
      cmd: [bunExe(), ...preload, script, ...args],
      env: {
        ...bunEnv,
        PATH: `${bin}:${bunEnv.PATH}`,
        // harness.ts takes the variables of a Buildkite job out of bunEnv.
        BUILDKITE: "true",
        BUILDKITE_JOB_ID: "job-1",
        BUILDKITE_BUILD_URL: "https://buildkite.com/bun/bun/builds/1",
        BUILDKITE_LABEL: ":debian: 13 x64 - cargo-test",
        BUILDKITE_REPO: "https://github.com/oven-sh/bun.git",
        BUILDKITE_COMMIT: "0123456789abcdef0123456789abcdef01234567",
        // bunEnv says CI, and there the script asks for both.
        TESTAOT: join(bin, "bun"),
        BUN_UNDER_TEST: join(bin, "bun"),
        FAKE_DIR: String(dir),
        FAKE_REPO: repo,
        FAKE_AGENT_LOG: agentLog,
        FAKE_TOOLS_LOG: toolsLog,
        ...fakes,
      },
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    const calls = (existsSync(agentLog) ? readFileSync(agentLog, "utf8") : "")
      .split("--- call\n")
      .slice(1)
      .map(call => {
        const [args, stdin] = call.split("\n--- stdin\n");
        return { args: args!.trimEnd().split("\n"), ...(stdin !== undefined && { stdin }) };
      });
    const plain = (output: string) => output.replace(/\x1b\[[0-9;]*m/g, "").split("\n");
    // Not from the start of a line: a program that a signal ended leaves the last line of the log without an end.
    const [, passed, all] = /\[test\] (\d+) of (\d+) test programs pass$/m.exec(plain(stdout).join("\n")) ?? [];
    return {
      stdout: plain(stdout),
      stderr: plain(stderr),
      exitCode,
      calls,
      tools: readFileSync(toolsLog, "utf8").trimEnd().split("\n"),
      // The doc tests, the sweeps and, on Linux, the allocator with its other flags run beside what cargo names.
      failed: Number(all) - Number(passed),
    };
  }
  const build = (format: string) => `cargo test --no-run --no-fail-fast --message-format=${format} -p bun_aot -p `;

  test.concurrent(
    "a run in which every program passes calls no agent, and prints what rustc says once",
    async () => {
      const { stdout, stderr, exitCode, calls, tools, failed } = await runRustTest({
        FAKE_PROGRAMS: "passes",
        FAKE_RECORDS: records("passes-with-records"),
      });
      // On Buildkite the script prints the diagnostics, in rustc's colours. What a macro printed is none.
      expect(tools.find(tool => tool.startsWith("cargo test --no-run"))).toStartWith(
        build("json-diagnostic-rendered-ansi"),
      );
      expect(stderr.filter(line => /unused variable|by a macro/.test(line))).toEqual([
        "warning: unused variable: `unused`",
      ]);
      expect(stdout).toContain("test tests::holds ... ok");
      expect(failed).toBe(0);
      expect(calls).toEqual([]);
      expect(exitCode).toBe(0);
    },
    30_000,
  );

  test.concurrent(
    "a program whose tests fail is an annotation with the end of what it printed, and the job is marked",
    async () => {
      const { stdout, stderr, exitCode, calls, failed } = await runRustTest({ FAKE_PROGRAMS: "passes fails" });
      expect(stderr).toContain("[test] src/malloc bun_malloc ended with 101");
      // The log of the job has everything that both programs printed.
      expect(stdout).toContain("test tests::holds ... ok");
      expect(stdout.join("\n")).toContain(readFileSync(join(String(dir), "programs/fails.txt"), "utf8"));
      expect(failed).toBe(1);
      expect(calls).toEqual([failedProgram, marker]);
      expect(exitCode).toBe(1);
    },
    30_000,
  );

  test.concurrent(
    "each failed program has an annotation: one that a signal ended, one that did not start, one that libtest did not write",
    async () => {
      const { exitCode, calls, failed } = await runRustTest({
        FAKE_PROGRAMS: "fails killed missing",
        FAKE_SWEEPS_STATUS: "1",
      });
      const [sweeps, fails, killed, missing, ...others] = calls;
      expect([sweeps, fails, killed]).toEqual([
        annotation(
          "test/aot/library-sweeps",
          3,
          block("test/aot/library-sweeps - ended with 1", ["what the sweeps print"]),
        ),
        failedProgram,
        annotation(
          "src/malloc allocator",
          3,
          block("src/malloc allocator - ended with SIGKILL", ["running 2 tests", "test fine ..."]),
        ),
      ]);
      expect(missing!.args).toEqual(annotation("src/malloc own_process", 3, "").args);
      expect(missing!.stdin).toStartWith(`<details><summary>src/malloc own_process - ended with 1 ${job}`);
      expect(missing!.stdin).toContain("ENOENT");
      expect(others).toEqual([marker]);
      expect(failed).toBe(4);
      expect(exitCode).toBe(1);
    },
    30_000,
  );

  test.concurrent(
    "an error of the test build is an annotation as an error of a build of Bun is, beside that of a failed program",
    async () => {
      const { stderr, exitCode, calls } = await runRustTest({
        FAKE_PROGRAMS: "passes fails",
        FAKE_RECORDS: records("lib-error"),
        FAKE_BUILD_STATUS: "101",
      });
      // The library and its tests both say the error. It is printed once, as cargo prints it.
      expect(stderr.join("\n")).toContain(
        [
          ...Bun.stripANSI(mismatchedTypes).split("\n").slice(0, -1),
          "For more information about this error, try `rustc --explain E0308`.",
          "[test] src/malloc bun_malloc ended with 101",
          "[test] cargo ended with 101",
        ].join("\n"),
      );
      expect(stderr.filter(line => line.startsWith("error[E0308]"))).toHaveLength(1);
      expect(calls).toEqual([buildError, failedProgram, marker]);
      expect(exitCode).toBe(1);
    },
    30_000,
  );

  test.concurrent(
    "a test build that fails with no error of rustc leaves the job to the hook",
    async () => {
      const { stderr, exitCode, calls } = await runRustTest({ FAKE_PROGRAMS: "passes", FAKE_BUILD_STATUS: "101" });
      expect(stderr).toContain("[test] cargo ended with 101");
      expect(calls).toEqual([]);
      expect(exitCode).toBe(1);
    },
    30_000,
  );

  test.concurrent(
    "a program that failed beside such a build is said, and the job is not marked",
    async () => {
      const { exitCode, calls } = await runRustTest({ FAKE_PROGRAMS: "fails", FAKE_BUILD_STATUS: "101" });
      expect(calls).toEqual([failedProgram]);
      expect(exitCode).toBe(1);
    },
    30_000,
  );

  test.concurrent(
    "an agent that takes no annotation is asked twice and no more, and the job is not marked",
    async () => {
      const { stderr, exitCode, calls } = await runRustTest({
        FAKE_PROGRAMS: "fails killed",
        FAKE_SWEEPS_STATUS: "1",
        FAKE_AGENT_REFUSES: "1",
      });
      expect(stderr).toContain(
        "buildkite-agent annotate failed for 'test/aot/library-sweeps' after retry (exit code 1), giving up",
      );
      expect(calls.map(call => call.args.slice(0, 6).join(" "))).toEqual([
        "annotate --append --style error --context test/aot/library-sweeps",
        "annotate --append --style error --context test/aot/library-sweeps",
      ]);
      expect(exitCode).toBe(1);
    },
    30_000,
  );

  test.concurrent(
    "what ends the script before the tests is left to the hook",
    async () => {
      const { stdout, exitCode, calls } = await runRustTest({ FAKE_PROGRAMS: "fails", FAKE_INSTALL_STATUS: "1" });
      expect(stdout).toEqual(["[test] bun install --frozen-lockfile", ""]);
      expect(calls).toEqual([]);
      expect(exitCode).toBe(1);
    },
    30_000,
  );

  test.concurrent(
    "anywhere but on Buildkite no agent is called, and cargo prints what rustc says",
    async () => {
      const { stderr, exitCode, calls, tools } = await runRustTest({ FAKE_PROGRAMS: "fails", BUILDKITE: "false" });
      expect(tools.find(tool => tool.startsWith("cargo test --no-run"))).toStartWith(build("json-render-diagnostics"));
      expect(stderr).toContain("[test] src/malloc bun_malloc ended with 101");
      expect(calls).toEqual([]);
      expect(exitCode).toBe(1);
    },
    30_000,
  );

  test.concurrent(
    "with arguments cargo runs the tests itself, and its failure is left to the hook",
    async () => {
      const { stdout, exitCode, calls, tools } = await runRustTest({ FAKE_CARGO_STATUS: "101" }, ["-p", "bun_paths"]);
      expect(tools.at(-1)).toBe("cargo test --no-fail-fast -p bun_paths");
      expect(stdout).toContain("what cargo prints");
      expect(calls).toEqual([]);
      expect(exitCode).toBe(101);
    },
    30_000,
  );

  test.concurrent(
    "on Windows the script starts the tests of the libraries of its list for Windows, and no other program",
    async () => {
      const { stdout, exitCode, calls, tools } = await runRustTest(
        // There the script asks for neither.
        { FAKE_PROGRAMS: "passes fails", TESTAOT: undefined, BUN_UNDER_TEST: undefined },
        [],
        ["--preload", join(String(dir), "as-windows.ts")],
      );
      expect(tools).toEqual([
        "bun install --frozen-lockfile",
        "node scripts/build.ts --target=clone-lolhtml --target=clone-rust-argon2",
        "cargo test --no-run --no-fail-fast --message-format=json-diagnostic-rendered-ansi --lib -p bun_iocp -p bun_malloc",
      ]);
      expect(stdout).toContain("[test] 1 of 2 test programs pass");
      expect(calls).toEqual([failedProgram, marker]);
      expect(exitCode).toBe(1);
    },
    30_000,
  );
});
