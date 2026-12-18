/**
 * Copies the tests that upstream added to JSTests/stress between two of its commits to
 * test/js/bun/jsc-stress/fixtures, and lists them in jsc-stress.test.ts. The fork's CI runs JSTests on Linux with
 * glibc only, and a fixture runs on every platform of Bun's CI. A step of .claude/commands/upgrade-webkit.md:
 *
 *   bun run import-jsc-stress-tests $OLD_BASE upstream/main
 *
 * The build of Bun that runs this script runs each new file the way jsc-stress.test.ts runs a fixture. A file that
 * exits 0 every time is kept. The others are printed with the reason:
 *
 *   failed    the first line that the file wrote to stderr. A fixture is a strict module that has what preload.js
 *             defines. Upstream runs a sloppy script in the `jsc` shell, so a file can fail for that alone.
 *   skipped   the file has a license notice of its own, or a `//@` line that the run of a fixture does not apply:
 *             parseJSCFlags() does not read that form, or the line is below the first line of another kind.
 *   changed, removed   upstream edited or deleted the file that a fixture is a copy of. The fixture stays as it is.
 *
 * Three runs find a file that fails often, not one that fails one time in a hundred. Tests of JSTests/wasm/stress
 * are ported by hand. The clone of WebKit is $BUN_WEBKIT_PATH, or vendor/WebKit.
 *
 *   --out <directory>   copy the files that pass there, and leave the fixtures and jsc-stress.test.ts as they are
 */
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { availableParallelism, tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { withoutInstallingPackages } from "../test/aot/harness/without-installing-packages.ts";
import { canHaveBunPragma, fixtureTimeout, parseJSCDirectives } from "../test/js/bun/jsc-stress/jsc-flags.ts";

const bunRepo = dirname(import.meta.dir);
const suite = join(bunRepo, "test", "js", "bun", "jsc-stress");
const preload = join(suite, "preload.js");
const runs = 3;

// The part of bunEnv of test/harness.ts that changes what a fixture of jsc-stress.test.ts does or prints. Without
// BUN_DEBUG_QUIET_LOGS the first line that a debug build prints is a log of a system call.
const fixtureEnv = {
  ...process.env,
  TZ: "Etc/UTC",
  FORCE_COLOR: undefined,
  BUN_DEBUG_QUIET_LOGS: "1",
  ASAN_OPTIONS: process.env.ASAN_OPTIONS ?? "allow_user_segv_handler=1:disable_coredump=0",
};

export interface ImportOptions {
  /** A clone of WebKit that has both commits. */
  webkit: string;
  /** Two commits of upstream. The new tests are the files that `to` has in JSTests/stress and `from` does not. */
  from: string;
  to: string;
  /** The build of Bun that runs them. */
  execPath: string;
  /** Where the ones that pass go. */
  fixturesDir: string;
  /** The test file whose `jsFixtures` array gets their names. */
  testFile?: string;
  /** How long one run of a file may take. Without it, as long as jsc-stress.test.ts gives a fixture. */
  timeoutSeconds?: number;
}

type Reasons = [name: string, reason: string][];

export interface ImportResult {
  /** `from..to`, as git abbreviates the two commits. */
  range: string;
  kept: string[];
  alreadyFixtures: string[];
  changed: string[];
  removed: string[];
  skipped: Reasons;
  failed: Reasons;
}

function git(webkit: string, ...args: string[]): Buffer {
  const { exitCode, stdout, stderr } = Bun.spawnSync(["git", "-C", webkit, ...args], { stderr: "pipe" });
  if (exitCode !== 0) throw new Error(`git ${args.join(" ")} failed in ${webkit}: ${stderr.toString().trim()}`);
  return stdout;
}

/** Bun prints the lines of source around an uncaught error above its message, and a row of `=` above a crash. */
function firstLine(stderr: string): string | undefined {
  const lines = stderr.split(/\r?\n/).map(line => line.trim());
  return lines.find(line => /\w/.test(line) && !/^\d+ \|/.test(line));
}

/** `undefined` when the fixture exits 0. */
async function failureOf(execPath: string, fixture: string, env: Record<string, string>, timeoutSeconds: number) {
  const stderr = `${fixture}.stderr`;
  const proc = Bun.spawn({
    cmd: [execPath, "--preload", preload, fixture],
    cwd: bunRepo,
    env: { ...fixtureEnv, ...env },
    stdin: "ignore",
    stdout: "ignore",
    // Not a pipe: a process that the file started could hold one open after the file is killed.
    stderr: Bun.file(stderr),
  });
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = proc.exitCode === null && proc.signalCode === null;
    proc.kill("SIGKILL");
  }, timeoutSeconds * 1000);
  const exitCode = await proc.exited;
  clearTimeout(timer);
  if (exitCode === 0) return undefined;
  if (timedOut) return `no exit after ${timeoutSeconds} seconds`;
  const line = firstLine(readFileSync(stderr, "utf8"));
  if (proc.signalCode) return `${proc.signalCode}: ${line ?? "nothing on stderr"}`;
  return line ?? `exit code ${exitCode}`;
}

/** Puts `names` at the end of the `jsFixtures` array of jsc-stress.test.ts, below `comment`. */
function listJsFixtures(testFile: string, names: string[], comment: string): string {
  const source = readFileSync(testFile, "utf8");
  const start = source.indexOf("const jsFixtures = [\n");
  const end = source.indexOf("\n];\n", start);
  if (start === -1 || end === -1) throw new Error(`${testFile} has no \`const jsFixtures = [\` with a \`];\` below it`);
  const lines = [`  // ${comment}`, ...names.map(name => `  ${JSON.stringify(name)},`)];
  return `${source.slice(0, end)}\n${lines.join("\n")}${source.slice(end)}`;
}

export async function importStressTests(options: ImportOptions): Promise<ImportResult> {
  const { webkit, from, to, execPath, fixturesDir, testFile } = options;
  // CI gives a test 90 seconds on a build that is not a debug build.
  const timeoutSeconds = options.timeoutSeconds ?? (fixtureTimeout ?? 90_000) / 1000;
  const range = [from, to]
    .map(commit => git(webkit, "rev-parse", "--short=12", `${commit}^{commit}`).toString().trim())
    .join("..");
  // --no-renames: a file is new when `from` has no file of that name, however alike another file of it is.
  const diff = git(webkit, "diff", "--no-renames", "--name-status", "-z", from, to, "--", "JSTests/stress");
  const names: Record<string, string[]> = { A: [], M: [], D: [] };
  const fields = diff.toString().split("\0");
  for (let i = 0; i + 1 < fields.length; i += 2) {
    const name = /^JSTests\/stress\/([^/]+\.js)$/.exec(fields[i + 1])?.[1];
    if (name !== undefined) names[fields[i]]?.push(name);
  }
  // ffi/ and wasm/ count too: a range that ends at a commit of the fork adds the fork's own tests, which are there.
  const isFixture = (name: string) => ["", "ffi", "wasm"].some(dir => existsSync(join(fixturesDir, dir, name)));
  const result: ImportResult = {
    range,
    kept: [],
    alreadyFixtures: names.A.filter(isFixture).sort(),
    changed: names.M.filter(isFixture).sort(),
    removed: names.D.filter(isFixture).sort(),
    skipped: [],
    failed: [],
  };
  const candidates = names.A.filter(name => !isFixture(name)).sort();

  // Not below the fixtures: a run of this script that is killed would leave files there. Bun asks the registry for a
  // package that a file imports unless a folder above the file has node_modules, as every fixture has.
  const candidatesDir = withoutInstallingPackages(mkdtempSync(join(tmpdir(), "jsc-stress-candidates-")));
  try {
    const verdicts: ({ skipped: string } | { failed: string } | undefined)[] = [];
    const judge = async (name: string) => {
      const source = git(webkit, "show", `${to}:JSTests/stress/${name}`);
      const text = source.toString();
      // test/js/bun/jsc-stress/LICENSE covers a file under WebKit's terms for new code.
      if (/copyright|licen[cs]e/i.test(text)) return { skipped: "it has a copyright or license notice" };
      const candidate = join(candidatesDir, name);
      writeFileSync(candidate, canHaveBunPragma(text) ? Buffer.concat([Buffer.from("// @bun\n"), source]) : source);
      const { env, notApplied } = parseJSCDirectives(candidate);
      if (notApplied.length > 0) return { skipped: `the run of a fixture does not apply "${notApplied[0]}"` };
      // $vm is there only in a build with assertions, and CI has lanes with and without them.
      const { BUN_JSC_useDollarVM, ...withoutDollarVM } = env;
      for (const each of BUN_JSC_useDollarVM === undefined ? [env] : [env, withoutDollarVM]) {
        for (let run = 0; run < runs; run++) {
          const failed = await failureOf(execPath, candidate, each, timeoutSeconds);
          if (failed !== undefined) return { failed };
        }
      }
    };
    let next = 0;
    const worker = async () => {
      while (next < candidates.length) {
        const index = next++;
        verdicts[index] = await judge(candidates[index]);
      }
    };
    // When a worker throws, the others end the file that they run and take no other: no process outlives this call.
    const workers = Array.from({ length: availableParallelism() }, () =>
      worker().finally(() => {
        next = candidates.length;
      }),
    );
    for (const end of await Promise.allSettled(workers)) if (end.status === "rejected") throw end.reason;

    for (const [index, name] of candidates.entries()) {
      const verdict = verdicts[index];
      if (verdict === undefined) result.kept.push(name);
      else if ("skipped" in verdict) result.skipped.push([name, verdict.skipped]);
      else result.failed.push([name, verdict.failed]);
    }
    if (result.kept.length > 0) {
      // Before a file is copied: a test file without the array stops the import.
      const listed = testFile && listJsFixtures(testFile, result.kept, `JSTests/stress, new in WebKit ${range}`);
      mkdirSync(fixturesDir, { recursive: true });
      for (const name of result.kept) copyFileSync(join(candidatesDir, name), join(fixturesDir, name));
      if (testFile && listed) writeFileSync(testFile, listed);
    }
    return result;
  } finally {
    rmSync(candidatesDir, { recursive: true, force: true });
  }
}

function fail(message: string): never {
  console.error(message);
  process.exit(1);
}

if (import.meta.main) {
  const { values, positionals } = parseArgs({
    args: process.argv.slice(2),
    options: { out: { type: "string" } },
    allowPositionals: true,
    strict: true,
  });
  const [from, to] = positionals;
  if (positionals.length !== 2)
    fail(
      "usage: bun run import-jsc-stress-tests [--out <directory>] <old commit of upstream> <new commit of upstream>",
    );
  // The build reads the variable with this function, so both take the same clone.
  const { expandLocalPath } = await import("./build/config.ts");
  const webkit = expandLocalPath(process.env.BUN_WEBKIT_PATH || join(bunRepo, "vendor", "WebKit"), bunRepo);
  if (!existsSync(webkit))
    fail(`no clone of WebKit at ${webkit}\nnote: clone oven-sh/WebKit there, or set BUN_WEBKIT_PATH`);

  const fixturesDir = values.out === undefined ? join(suite, "fixtures") : resolve(values.out);
  const testFile = values.out === undefined ? join(suite, "jsc-stress.test.ts") : undefined;
  const result = await importStressTests({ webkit, from, to, execPath: process.execPath, fixturesDir, testFile });

  for (const name of result.alreadyFixtures) console.log(`fixture  ${name}`);
  for (const name of result.kept) console.log(`kept     ${name}`);
  for (const name of result.changed) console.log(`changed  ${name}`);
  for (const name of result.removed) console.log(`removed  ${name}`);
  for (const [name, reason] of result.skipped) console.log(`skipped  ${name}: ${reason}`);
  for (const [name, reason] of result.failed) console.log(`failed   ${name}: ${reason}`);
  const counts = [result.kept, result.alreadyFixtures, result.skipped, result.failed].map(list => list.length);
  console.log(
    `\nWebKit ${result.range} adds ${counts.reduce((sum, count) => sum + count)} tests to JSTests/stress: ` +
      `${counts[0]} kept, ${counts[1]} already a fixture, ${counts[2]} skipped, ${counts[3]} failed.`,
  );
}
