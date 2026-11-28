/**
 * `bun run rust:miri` (scripts/rust-miri.ts) runs `cargo miri test` once or
 * twice per crate of its tables, each time with the flags that run needs, and
 * fails when a path of a table matches no test. It only runs `cargo`, which is
 * replaced here by a shell script on PATH: it prints its arguments and its
 * MIRIFLAGS, then a test line for each path it was given, as libtest does.
 * Shell-script fakes don't resolve as executables on Windows, hence the skip.
 *
 * The script runs from a copy, in a directory that has the files it looks for
 * before it builds anything.
 */
import { describe, expect, test } from "bun:test";
import { bunEnv, bunExe, isWindows, tempDir } from "harness";
import { chmodSync, readFileSync } from "node:fs";
import { join } from "node:path";

const script = readFileSync(join(import.meta.dir, "..", "..", "scripts", "rust-miri.ts"), "utf8");

const fakeCargo = [
  "#!/bin/sh",
  'echo "cargo $* [$MIRIFLAGS]"',
  "paths=",
  'for arg in "$@"; do',
  '  case "$paths$arg" in 1--*) ;; "1$FAKE_NO_TEST_OF") echo "test $FAKE_OTHER_TEST ... ok" ;; 1*) echo "test $arg::it ... ok" ;; esac',
  '  [ "$arg" = "--" ] && paths=1',
  "done",
  "exit 0",
  "",
].join("\n");

interface Fakes {
  /** The path that no test is under any more. */
  noTestOf?: string;
  /** The test that runs in its place. */
  otherTest?: string;
  /** MIRIFLAGS of the caller. */
  flags?: string;
}

async function runMiri(args: string[], fakes: Fakes = {}) {
  using dir = tempDir("rust-miri", {
    "scripts/rust-miri.ts": script,
    "build/debug/codegen/build_options.rs": "",
    "vendor/lolhtml/Cargo.toml": "",
    "vendor/rust-argon2/Cargo.toml": "",
    "bin/cargo": fakeCargo,
  });
  const bin = join(String(dir), "bin");
  chmodSync(join(bin, "cargo"), 0o755);

  const { MIRIFLAGS: _, ...env } = bunEnv;
  await using proc = Bun.spawn({
    cmd: [bunExe(), join(String(dir), "scripts", "rust-miri.ts"), ...args],
    env: {
      ...env,
      ...(fakes.flags === undefined ? {} : { MIRIFLAGS: fakes.flags }),
      PATH: `${bin}:${bunEnv.PATH}`,
      GITHUB_ACTIONS: "",
      FAKE_NO_TEST_OF: fakes.noTestOf ?? "",
      FAKE_OTHER_TEST: fakes.otherTest ?? "",
    },
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  const [lines, errors] = [stdout, stderr].map(text =>
    text
      .replace(/\x1b\[[0-9;]*m/g, "")
      .trimEnd()
      .split("\n"),
  );
  // One entry per run of the tests of a crate: its arguments after the name of the crate, and its flags.
  const runs = lines.flatMap(line => {
    const run = /^cargo miri test -p (\S+) --color always ?(.*) \[(.*)\]$/.exec(line);
    return run ? [{ crate: run[1], args: run[2], flags: run[3] }] : [];
  });
  return { lines, errors, runs, exitCode };
}

const strict = "-Zmiri-tree-borrows -Zmiri-strict-provenance";

describe.skipIf(isWindows)("rust:miri", () => {
  test.concurrent(
    "runs each crate with strict provenance, and the tests that need an exposed pointer without it",
    async () => {
      const { lines, errors, runs, exitCode } = await runMiri([]);
      expect(errors).toEqual([""]);
      expect(runs.find(run => run.crate === "bun_ptr")).toEqual({ crate: "bun_ptr", args: "", flags: strict });
      expect(runs.filter(run => run.crate === "bun_threading")).toEqual([
        { crate: "bun_threading", args: "-- --skip=thread_pool::node", flags: strict },
        { crate: "bun_threading", args: "--lib -- thread_pool::node", flags: "-Zmiri-tree-borrows" },
      ]);
      const core = runs.filter(run => run.crate === "bun_core");
      expect(core).toEqual([
        { crate: "bun_core", args: expect.stringMatching(/^--lib -- .*\bstring::tests\b/), flags: strict },
      ]);
      // Nothing else runs without the strict flag.
      expect(runs.filter(run => run.flags !== strict).map(run => `${run.crate} ${run.args}`)).toEqual([
        "bun_threading --lib -- thread_pool::node",
      ]);
      expect(lines).toContain(`[miri] all ${new Set(runs.map(run => run.crate)).size} crates passed`);
      expect(exitCode).toBe(0);
    },
  );

  test.concurrent("fails when no test is under a path of a table any more", async () => {
    // `mutable_string::tests` has the text of the path, but not at the start of a segment.
    const { lines, errors, exitCode } = await runMiri([], {
      noTestOf: "string::tests",
      otherTest: "string::mutable_string::tests::it",
    });
    expect(lines).toContain("[miri] no test of bun_core ran under string::tests");
    expect(errors).toEqual(["[miri] failed: bun_core"]);
    expect(exitCode).toBe(1);

    const exposed = await runMiri([], { noTestOf: "thread_pool::node", otherTest: "thread_pool::tests::it" });
    expect(exposed.lines).toContain("[miri] no test of bun_threading ran under thread_pool::node");
    expect(exposed.errors).toEqual(["[miri] failed: bun_threading"]);
    expect(exposed.exitCode).toBe(1);
  });

  test.concurrent(
    "with arguments, runs one `cargo miri test` with the same rule and the caller's flags last",
    async () => {
      const one = await runMiri(["-p", "bun_core", "--lib", "--", "string::tests"], { flags: "-Zmiri-seed=7" });
      expect(one.lines.filter(line => line.startsWith("cargo "))).toEqual([
        `cargo miri test -p bun_core --lib -- string::tests [${strict} -Zmiri-seed=7]`,
      ]);
      expect(one.exitCode).toBe(0);

      const exposed = await runMiri(["-p", "bun_threading"]);
      expect(exposed.lines.filter(line => line.startsWith("cargo "))).toEqual([
        "cargo miri test -p bun_threading [-Zmiri-tree-borrows]",
      ]);
      expect(exposed.exitCode).toBe(0);
    },
  );
});
