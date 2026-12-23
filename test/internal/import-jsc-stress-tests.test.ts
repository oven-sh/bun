/** How scripts/import-jsc-stress-tests.ts picks fixtures for test/js/bun/jsc-stress from a range of WebKit commits. */
import { expect, test } from "bun:test";
import { autoInstallTempDir, bunEnv, bunExe, isWindows, tempDir } from "harness";
import { chmodSync, existsSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { importStressTests } from "../../scripts/import-jsc-stress-tests.ts";

const script = join(import.meta.dir, "../../scripts/import-jsc-stress-tests.ts");

async function run(cmd: string[], cwd?: string, env = bunEnv) {
  await using proc = Bun.spawn({ cmd, cwd, env, stdout: "pipe", stderr: "pipe" });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout, stderr, exitCode };
}

/** Commits the files of `dir`/WebKit, then `changes` to them. `null` removes a file. */
async function webkit(dir: string, changes: Record<string, string | null>) {
  const repository = join(dir, "WebKit");
  const git = async (...args: string[]) => {
    const identity = ["-c", "user.name=Test", "-c", "user.email=test@example.com", "-c", "commit.gpgsign=false"];
    const { stdout, stderr, exitCode } = await run(["git", ...identity, ...args], repository);
    if (exitCode !== 0) throw new Error(`git ${args.join(" ")}: ${stderr}`);
    return stdout.trim();
  };
  await git("init", "--quiet");
  await git("add", ".");
  await git("commit", "--quiet", "-m", "before");
  const from = await git("rev-parse", "HEAD");
  for (const [path, text] of Object.entries(changes)) {
    if (text === null) rmSync(join(repository, path));
    else await Bun.write(join(repository, path), text);
  }
  await git("add", ".");
  await git("commit", "--quiet", "-m", "after");
  const to = await git("rev-parse", "HEAD");
  return { webkit: repository, from, to, range: `${from.slice(0, 12)}..${to.slice(0, 12)}` };
}

function filesOf(dir: string) {
  const files = readdirSync(dir, { withFileTypes: true }).filter(entry => entry.isFile());
  return Object.fromEntries(files.map(({ name }) => [name, readFileSync(join(dir, name), "utf8")]));
}

// The names that are not JavaScript's come from test/js/bun/jsc-stress/preload.js. A fixture runs in UTC.
const passes =
  "function f() {}\nnoInline(f);\nfor (let i = 0; i < testLoopCount; i++) f();\n" +
  'if (new Date(2024, 0, 1).getTimezoneOffset() !== 0) throw new Error("not in UTC");\n';
// Behind "// @bun" the two bytes of é are two characters.
const notAscii = 'if ("é".length !== 1 || "é".charCodeAt(0) !== 0xe9) throw new Error("read as " + escape("é"));\n';
// numberOfDFGCompiles() of a function that ran is 1000000 when the JIT is off.
const noJIT =
  '//@ runNoJIT\nfunction f() {}\nf();\nif (numberOfDFGCompiles(f) !== 1000000) throw new Error("the JIT is on");\n';
const fails = 'throw new Error("bad value: 1");\n';
// A file that upstream moved is a new file.
const moved = "noInline(function moved() {});\n";
// $vm is there in a build with assertions only, so a file that needs it fails on the other lanes of CI.
const needsDollarVM = '//@ requireOptions("--useDollarVM=1")\nvoid $vm;\n';
const namesDollarVM = '//@ runDefault("--useDollarVM=1", "--useConcurrentJIT=false")\n' + passes;
// Three lines that ask for nothing that the run of a fixture lacks.
const jitOnly = "//@ skip if not $jitTests\n//@ $skipModes << :lockdown\n//@ defaultNoEagerRun\n" + passes;
const otherMode = "//@ if $jitTests then defaultNoEagerRun(*NO_CJIT_OPTIONS) else skip end\n" + passes;
const marked = "//@ runDefault\n//@ slow!\n" + passes;
const condition = '//@ requireOptions("--useJIT=false") if $memoryLimited\n' + passes;
const belowTheCode = passes + "//@ skip\n";
const licensed = "// Copyright 2013 the V8 project authors. All rights reserved.\n" + passes;
const importsAPackage = 'await import("a-package-that-no-test-installs").catch(() => {});\n';

test.concurrent("a new file that exits 0 every time becomes a fixture", async () => {
  using dir = tempDir("import-jsc-stress-tests", {
    "WebKit/JSTests/stress/before.js": "",
    "WebKit/JSTests/stress/changed.js": "",
    "WebKit/JSTests/stress/changed-elsewhere.js": "",
    "WebKit/JSTests/stress/old-name.js": moved,
    "WebKit/JSTests/stress/removed.js": "",
    "fixtures/already.js": "// a fixture\n",
    "fixtures/changed.js": "// a fixture\n",
    "fixtures/removed.js": "// a fixture\n",
    "fixtures/ffi/in-another-list.js": "// a fixture\n",
    "jsc-stress.test.ts": 'const jsFixtures = [\n  // Builtins\n  "already.js",\n];\n\nconst wasmFixtures = [\n];\n',
  });
  const ran = join(String(dir), "ran");
  const commits = await webkit(String(dir), {
    "JSTests/stress/already.js": passes,
    "JSTests/stress/below-the-code.js": belowTheCode,
    "JSTests/stress/changed.js": passes,
    "JSTests/stress/changed-elsewhere.js": passes,
    "JSTests/stress/condition.js": condition,
    "JSTests/stress/exits-3.js": "process.exit(3);\n",
    "JSTests/stress/fails.js": fails,
    "JSTests/stress/in-another-list.js": passes,
    "JSTests/stress/jit-only.js": jitOnly,
    "JSTests/stress/licensed.js": licensed,
    "JSTests/stress/marked.js": marked,
    "JSTests/stress/names-dollar-vm.js": namesDollarVM,
    "JSTests/stress/needs-dollar-vm.js": needsDollarVM,
    "JSTests/stress/needs-the-shell.js": 'checkModuleSyntax("export default 1;");\n',
    "JSTests/stress/new-name.js": moved,
    "JSTests/stress/no-jit.js": noJIT,
    "JSTests/stress/not-ascii.js": notAscii,
    "JSTests/stress/old-name.js": null,
    "JSTests/stress/other-mode.js": otherMode,
    "JSTests/stress/passes.js": passes,
    "JSTests/stress/passes-once.js":
      `import { existsSync, writeFileSync } from "node:fs";\n` +
      `if (existsSync(${JSON.stringify(ran)})) throw new Error("the second run");\n` +
      `writeFileSync(${JSON.stringify(ran)}, "");\n`,
    "JSTests/stress/removed.js": null,
    "JSTests/stress/resources/helper.js": passes,
  });
  const fixturesDir = join(String(dir), "fixtures");
  const testFile = join(String(dir), "jsc-stress.test.ts");

  expect(await importStressTests({ ...commits, execPath: bunExe(), fixturesDir, testFile })).toEqual({
    range: commits.range,
    kept: ["jit-only.js", "names-dollar-vm.js", "new-name.js", "no-jit.js", "not-ascii.js", "passes.js"],
    alreadyFixtures: ["already.js", "in-another-list.js"],
    changed: ["changed.js"],
    removed: ["removed.js"],
    skipped: [
      ["below-the-code.js", 'the run of a fixture does not apply "//@ skip"'],
      ["condition.js", 'the run of a fixture does not apply "//@ requireOptions("--useJIT=false") if $memoryLimited"'],
      ["licensed.js", "it has a copyright or license notice"],
      ["marked.js", 'the run of a fixture does not apply "//@ slow!"'],
      [
        "other-mode.js",
        'the run of a fixture does not apply "//@ if $jitTests then defaultNoEagerRun(*NO_CJIT_OPTIONS) else skip end"',
      ],
    ],
    failed: [
      ["exits-3.js", "exit code 3"],
      ["fails.js", "error: bad value: 1"],
      ["needs-dollar-vm.js", "ReferenceError: $vm is not defined"],
      ["needs-the-shell.js", "ReferenceError: checkModuleSyntax is not defined"],
      ["passes-once.js", "error: the second run"],
    ],
  });
  expect(filesOf(fixturesDir)).toEqual({
    "already.js": "// a fixture\n",
    "changed.js": "// a fixture\n",
    "jit-only.js": "// @bun\n" + jitOnly,
    "names-dollar-vm.js": "// @bun\n" + namesDollarVM,
    "new-name.js": "// @bun\n" + moved,
    "no-jit.js": "// @bun\n" + noJIT,
    "not-ascii.js": notAscii,
    "passes.js": "// @bun\n" + passes,
    "removed.js": "// a fixture\n",
  });
  expect(readFileSync(testFile, "utf8")).toBe(
    "const jsFixtures = [\n" +
      '  // Builtins\n  "already.js",\n' +
      `  // JSTests/stress, new in WebKit ${commits.range}\n` +
      '  "jit-only.js",\n  "names-dollar-vm.js",\n  "new-name.js",\n  "no-jit.js",\n  "not-ascii.js",\n  "passes.js",\n' +
      "];\n\nconst wasmFixtures = [\n];\n",
  );
});

test.concurrent("a test file without the jsFixtures array stops the import before a file is copied", async () => {
  using dir = tempDir("import-jsc-stress-tests", {
    "WebKit/JSTests/stress/before.js": "",
    "fixtures/already.js": "// a fixture\n",
    "jsc-stress.test.ts": "const wasmFixtures = [\n];\n",
  });
  const commits = await webkit(String(dir), { "JSTests/stress/passes.js": passes });
  const fixturesDir = join(String(dir), "fixtures");
  const testFile = join(String(dir), "jsc-stress.test.ts");

  await expect(importStressTests({ ...commits, execPath: bunExe(), fixturesDir, testFile })).rejects.toThrow(
    `${testFile} has no \`const jsFixtures = [\` with a \`];\` below it`,
  );
  expect(filesOf(fixturesDir)).toEqual({ "already.js": "// a fixture\n" });
});

test.concurrent("a file that does not exit is stopped", async () => {
  using dir = tempDir("import-jsc-stress-tests", { "WebKit/JSTests/stress/before.js": "" });
  const commits = await webkit(String(dir), { "JSTests/stress/hangs.js": "for (;;) {}\n" });
  const fixturesDir = join(String(dir), "fixtures");

  const { failed } = await importStressTests({ ...commits, execPath: bunExe(), fixturesDir, timeoutSeconds: 1 });
  expect(failed).toEqual([["hangs.js", "no exit after 1 seconds"]]);
});

test.concurrent.skipIf(isWindows)("a file that a signal ends fails with the name of the signal", async () => {
  using dir = tempDir("import-jsc-stress-tests", { "WebKit/JSTests/stress/before.js": "" });
  const commits = await webkit(String(dir), { "JSTests/stress/killed.js": 'process.kill(process.pid, "SIGKILL");\n' });
  const fixturesDir = join(String(dir), "fixtures");

  const { failed } = await importStressTests({ ...commits, execPath: bunExe(), fixturesDir });
  expect(failed).toEqual([["killed.js", "SIGKILL: nothing on stderr"]]);
});

test.concurrent("a file that git cannot read ends the import after the runs of the other files", async () => {
  using dir = tempDir("import-jsc-stress-tests", { "WebKit/JSTests/stress/before.js": "" });
  const ran = join(String(dir), "ran");
  const commits = await webkit(String(dir), {
    "JSTests/stress/a-runs.js": `import { writeFileSync } from "node:fs";\nwriteFileSync(${JSON.stringify(ran)}, "");\n`,
    "JSTests/stress/b-is-lost.js": "// git has the name of this file and not its text\n",
  });
  const lost = await run(["git", "rev-parse", `${commits.to}:JSTests/stress/b-is-lost.js`], commits.webkit);
  const object = join(commits.webkit, ".git", "objects", lost.stdout.slice(0, 2), lost.stdout.trim().slice(2));
  chmodSync(object, 0o666);
  rmSync(object);
  const fixturesDir = join(String(dir), "fixtures");

  const result = importStressTests({ ...commits, execPath: bunExe(), fixturesDir });
  await expect(result).rejects.toThrow("JSTests/stress/b-is-lost.js failed");
  expect({ ran: existsSync(ran), copied: existsSync(fixturesDir) }).toEqual({ ran: true, copied: false });
});

test.concurrent("the command prints what became of each file", async () => {
  using dir = tempDir("import-jsc-stress-tests", { "WebKit/JSTests/stress/before.js": "" });
  // No folder above this one has node_modules: there Bun asks the registry for a package that a file imports.
  using temporary = autoInstallTempDir("import-jsc-stress-tests", {});
  const asked: string[] = [];
  await using registry = Bun.serve({
    port: 0,
    fetch(request) {
      asked.push(request.url);
      return new Response("{}", { status: 404 });
    },
  });
  const commits = await webkit(String(dir), {
    "JSTests/stress/fails.js": fails,
    "JSTests/stress/imports-a-package.js": importsAPackage,
    "JSTests/stress/marked.js": marked,
    "JSTests/stress/passes.js": passes,
  });
  const out = join(String(dir), "out");
  // The command gives the files the time zone of a fixture, and no colors around the line it prints. It reads
  // BUN_WEBKIT_PATH as the build does, which puts the home directory in the place of a first `~`.
  const env = {
    ...bunEnv,
    HOME: String(dir),
    USERPROFILE: String(dir),
    BUN_WEBKIT_PATH: "~/WebKit",
    TZ: "America/New_York",
    FORCE_COLOR: "1",
    BUN_CONFIG_REGISTRY: registry.url.href,
    TMPDIR: String(temporary),
    TEMP: String(temporary),
    TMP: String(temporary),
  };
  const cmd = [bunExe(), script, "--out", out, commits.from, commits.to];
  const { stdout, stderr, exitCode } = await run(cmd, undefined, env);

  expect(stderr).toBe("");
  expect(stdout.split(/\r?\n/)).toEqual([
    "kept     imports-a-package.js",
    "kept     passes.js",
    'skipped  marked.js: the run of a fixture does not apply "//@ slow!"',
    "failed   fails.js: error: bad value: 1",
    "",
    `WebKit ${commits.range} adds 4 tests to JSTests/stress: 2 kept, 0 already a fixture, 1 skipped, 1 failed.`,
    "",
  ]);
  expect(asked).toEqual([]);
  expect(filesOf(out)).toEqual({
    "imports-a-package.js": "// @bun\n" + importsAPackage,
    "passes.js": "// @bun\n" + passes,
  });
  expect(exitCode).toBe(0);
});
