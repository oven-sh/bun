/**
 * These tests are derived from the [deno_task_shell](https://github.com/denoland/deno_task_shell/) rm tests, which are developed and maintained by the Deno authors.
 * Copyright 2018-2023 the Deno authors.
 *
 * This code is licensed under the MIT License: https://opensource.org/licenses/MIT
 */
import { $ } from "bun";
import { beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { bunEnv, bunExe, isLinux, isWindows, libcPathForDlopen, tempDir } from "harness";
import { existsSync, mkdirSync, readdirSync, renameSync, symlinkSync, writeFileSync } from "node:fs";
import path from "path";
import { TestRegistry } from "registry";
import { createTestBuilder, findUnshare, sortedShellOutput } from "../util";
const TestBuilder = createTestBuilder(import.meta.path);

const fileExists = async (path: string): Promise<boolean> =>
  $`ls -d ${path}`.then(o => o.stdout.toString() === `${path}\n`);

$.nothrow();

beforeAll(() => {
  setDefaultTimeout(1000 * 60 * 5);
});

describe.concurrent("bunshell rm", () => {
  test("node_modules", async () => {
    using registry = new TestRegistry().start();
    using temp = tempDir("rm-node_modules", {
      "package.json": JSON.stringify({
        dependencies: {
          "@scoped/has-bin-entry": "1.0.0",
          "dep-with-directory-bins": "1.0.0",
          "no-deps": "2.0.0",
          "one-range-dep": "1.0.0",
        },
      }),
    });
    const dir = String(temp);
    const env = { ...bunEnv, BUN_CONFIG_REGISTRY: registry.url, BUN_INSTALL_CACHE_DIR: path.join(dir, ".cache") };
    await $`${bunExe()} install --linker hoisted`.cwd(dir).env(env).quiet().throws(true);
    expect(existsSync(path.join(dir, "node_modules/one-range-dep/node_modules/no-deps/package.json"))).toBeTrue();
    expect(readdirSync(path.join(dir, "node_modules/.bin"))).not.toBeEmpty();
    for (let i = 0; i < 100; i++) {
      let nested = path.join(dir, "node_modules");
      for (const name of [`package-${i}`, "lib", ".hidden", "nested"]) {
        mkdirSync((nested = path.join(nested, name)));
        for (const file of ["index.js", ".npmignore"]) writeFileSync(path.join(nested, file), "");
      }
    }

    const { stdout, stderr, exitCode } = await $`rm -rf node_modules/`.cwd(dir).quiet();
    expect({ stdout: stdout.toString(), stderr: stderr.toString(), exitCode }).toEqual({
      stdout: "",
      stderr: "",
      exitCode: 0,
    });
    expect(readdirSync(dir).sort()).toEqual([".cache", "bun.lock", "package.json"]);
  });

  test("force", async () => {
    const files = {
      "existent.txt": "",
    };
    await using tempdir = tempDir("rmforce", files);

    expect(await $`rm -f ${tempdir}/non_existent.txt`.then(o => o.exitCode)).toBe(0);

    {
      const { stderr, exitCode } = await $`rm ${tempdir}/non_existent.txt`;
      expect(stderr.toString()).toEqual(`rm: ${tempdir}/non_existent.txt: No such file or directory\n`);
      expect(exitCode).toBe(1);
    }

    {
      expect(await fileExists(`${tempdir}/existent.txt`)).toBeTrue();
      const { stdout, exitCode } = await $`rm -v ${tempdir}/existent.txt`;
      expect(stdout.toString()).toEqual(`${tempdir}/existent.txt\n`);
      expect(exitCode).toBe(0);
      expect(await fileExists(`${tempdir}/existent.txt`)).toBeFalse();
    }
  });

  test("recursive", async () => {
    const files = {
      "existent.txt": "",
    };

    await using tempdir = tempDir("rmrecursive", files);

    // test on a file
    {
      expect(await fileExists(`${tempdir}/existent.txt`)).toBeTrue();
      const { stdout, stderr, exitCode } = await $`rm -rv ${tempdir}/existent.txt`;
      expect(stderr.length).toBe(0);
      expect(stdout.toString()).toEqual(`${tempdir}/existent.txt\n`);
      expect(exitCode).toBe(0);
      expect(await fileExists(`${tempdir}/existent.txt`)).toBeFalse();
    }

    // test on a directory
    {
      let subDir = path.join(String(tempdir), "folder", "sub");
      mkdirSync(subDir, { recursive: true });
      let subFile = path.join(subDir, "file.txt");
      writeFileSync(subFile, "test");
      const { stdout, exitCode } = await $`rm -rv ${path.join(String(tempdir), "folder")}`;
      expect(sortedShellOutput(stdout.toString())).toEqual(
        sortedShellOutput(`${subFile}\n${subDir}\n${path.join(String(tempdir), "folder")}\n`),
      );
      expect(exitCode).toBe(0);

      expect(await fileExists(subDir)).toBeFalse();
      expect(await fileExists(subFile)).toBeFalse();
      {
        const { stdout, stderr, exitCode } = await $`ls ${tempdir}`;
        console.log("NICE", stdout.toString(), exitCode);
        console.log("NICE", stderr.toString());
      }
      expect(await fileExists(tempdir)).toBeTrue();
    }

    // test with cwd
    {
      const tmpdir = TestBuilder.tmpdir();
      const { stdout, stderr } =
        await $`mkdir foo; touch ./foo/lol ./foo/nice ./foo/lmao; mkdir foo/bar; touch ./foo/bar/great; touch ./foo/bar/wow; rm -rfv foo/`.cwd(
          tmpdir,
        );
      expect(sortedShellOutput(stdout.toString())).toEqual(
        sortedShellOutput(
          `foo/lol
foo/nice
foo/lmao
foo/bar
foo/bar/great
foo/bar/wow
foo/
`,
        ),
      );
    }
  });

  test("dir", async () => {
    const files = {
      "existent.txt": "",
      "sub_dir": {},
      "sub_dir_files/file.txt": "",
    };

    await using tempdir = tempDir("rmdir", files);

    {
      const { stdout, stderr, exitCode } = await $`rm -d ${tempdir}/existent.txt`;
      expect(exitCode).toBe(0);
      expect(await fileExists(`${tempdir}/existent.txt`)).toBeFalse();
    }

    {
      const { stdout, stderr, exitCode } = await $`rm -d ${tempdir}/sub_dir`;
      console.log(stderr.toString());
      expect(exitCode).toBe(0);
      expect(await fileExists(`${tempdir}/sub_dir`)).toBeFalse();
    }

    {
      const { stdout, stderr, exitCode } = await $`rm -d ${tempdir}/sub_dir_files`;
      console.log(exitCode, "STDOUT", stdout.toString());
      expect(stderr.toString()).toEqual(`rm: ${tempdir}/sub_dir_files: Directory not empty\n`);
      expect(exitCode).toBe(1);
      expect(await fileExists(`${tempdir}/sub_dir_files`)).toBeTrue();
    }
  });

  test("-dv prints the directory it removed", async () => {
    using dir = tempDir("rm-dv", { captured: {}, redirected: {} });
    const captured = await $`rm -dv captured`.cwd(String(dir)).quiet();
    const redirected = await $`rm -dv redirected > out`.cwd(String(dir)).quiet();
    expect({
      captured: { output: captured.stdout.toString(), exitCode: captured.exitCode },
      redirected: { output: await Bun.file(path.join(String(dir), "out")).text(), exitCode: redirected.exitCode },
      left: readdirSync(String(dir)),
    }).toEqual({
      captured: { output: "captured\n", exitCode: 0 },
      redirected: { output: "redirected\n", exitCode: 0 },
      left: ["out"],
    });
  });

  // The DirTask parent/child hand-off had a lost-wakeup window: the last
  // child could finish before the parent had said that it was waiting,
  // stranding the parent DirTask forever. A directory with exactly one
  // subdirectory is the minimal trigger; the window is a few instructions
  // so this is a stress probe rather than a deterministic repro.
  test("recursive rm never hangs on the DirTask hand-off", async () => {
    using base = tempDir("rm-handoff", {});
    const fixture = /* ts */ `
      import { $ } from "bun";
      import { mkdirSync, writeFileSync } from "node:fs";
      import { join } from "node:path";

      const base = ${JSON.stringify(String(base))};

      function tree(n: number): string {
        const d = join(base, "t" + n);
        mkdirSync(join(d, "foo", "bar"), { recursive: true });
        writeFileSync(join(d, "foo", "a"), "");
        writeFileSync(join(d, "foo", "bar", "b"), "");
        return d;
      }

      const ITERS = 100;
      const PAR = 8;
      for (let it = 0; it < ITERS; it++) {
        const dirs = Array.from({ length: PAR }, (_, i) => tree(it * PAR + i));
        let watchdogTimer!: ReturnType<typeof setTimeout>;
        const watchdog = new Promise<"hang">(r => (watchdogTimer = setTimeout(() => r("hang"), 10_000)));
        const results = await Promise.all(
          dirs.map(d =>
            Promise.race([
              $\`rm -rfv \${d}/foo\`.quiet().nothrow().then(r => r.exitCode),
              watchdog,
            ]),
          ),
        );
        clearTimeout(watchdogTimer);
        for (const r of results) {
          if (r === "hang") {
            console.error("rm -rfv hung at iteration", it);
            process.exit(1);
          }
          if (r !== 0) {
            console.error("rm -rfv exited", r, "at iteration", it);
            process.exit(1);
          }
        }
      }
      console.log("ok", ITERS * PAR);
      process.exit(0);
    `;
    await using proc = Bun.spawn({
      cmd: [bunExe(), "-e", fixture],
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout: stdout.trim(), stderr: stderr.trim() }).toEqual({
      stdout: "ok 800",
      stderr: "",
    });
    expect(exitCode).toBe(0);
  }, 120_000);
});

// Recursive `rm -rf` classifies each entry as a directory from readdir, then
// later re-opens it by path on a worker thread. If that path is replaced by a
// symlink between classification and open, the open must not follow the link
// into an unrelated tree. Each iteration races a batch of directory->symlink
// swaps against the walker; the file behind the symlink must survive every
// time. The legitimate case (real directories that are not swapped in time)
// is exercised by the same loop: those entries are simply deleted.
test.skipIf(process.platform === "win32")(
  "recursive rm does not follow a directory entry replaced by a symlink during deletion",
  async () => {
    const ENTRIES = 64;
    const FILLER = 8;
    const ITERATIONS = 10;

    for (let iter = 0; iter < ITERATIONS; iter++) {
      const files: Record<string, string> = {
        "victim/keep.txt": "important",
        "stash/.keep": "",
      };
      for (let i = 0; i < ENTRIES; i++) {
        for (let j = 0; j < FILLER; j++) {
          files[`target/d${i}/f${j}.txt`] = "";
        }
      }
      await using root = tempDir(`rm-swap-${iter}`, files);
      const victimDir = path.join(String(root), "victim");
      const victimFile = path.join(victimDir, "keep.txt");
      const target = path.join(String(root), "target");

      // Start the recursive delete on the worker pool, then immediately
      // replace each subdirectory with a symlink pointing at the victim
      // directory while the walk is in flight.
      const running = ($`rm -rf ${target}`.nothrow().quiet() as any).run();
      for (let i = 0; i < ENTRIES; i++) {
        const entry = path.join(target, `d${i}`);
        try {
          renameSync(entry, path.join(String(root), "stash", `d${i}`));
          symlinkSync(victimDir, entry);
        } catch {
          // The walker may have already deleted this entry; that's fine.
        }
      }
      await running;

      // The contents of the directory behind the symlink must never be
      // deleted, no matter when the swap landed relative to the walk.
      expect(existsSync(victimFile)).toBeTrue();
      expect(existsSync(victimDir)).toBeTrue();
    }
  },
);

// The recursive walk joined every entry onto its directory's path inside a
// fixed-size path buffer on the worker thread, so a tree deeper than PATH_MAX
// aborted the whole process instead of failing that entry. Files and
// directories take different joins, so one tree of each. Runs in a child
// process so the abort shows up as a failed assertion. Windows has a
// different path limit, and its shell rm is bounded differently.
test.skipIf(process.platform === "win32")(
  "recursive rm reports an entry deeper than PATH_MAX instead of crashing",
  async () => {
    // Linux PATH_MAX is 4096, every other POSIX platform Bun runs on has 1024.
    const PATH_MAX = process.platform === "linux" ? 4096 : 1024;
    using base = tempDir("rm-deep-walk", {});
    const fixture = /* ts */ `
      import { $ } from "bun";
      import { existsSync, mkdirSync, writeFileSync } from "node:fs";
      import { join } from "node:path";
      $.nothrow();

      const base = process.env.BASE!;
      // Long enough that a 100 byte entry inside the directory is past
      // PATH_MAX, short enough that the directory itself is still well inside.
      const deepLength = Number(process.env.PATH_MAX) - 64;
      const component = Buffer.alloc(100, "d").toString();
      // <base>/<tag>/ddd.../ddd... with an absolute path of deepLength bytes.
      function deepDir(tag: string): string {
        let dir = join(base, tag);
        while (Buffer.byteLength(dir) + 1 + component.length <= deepLength) dir = join(dir, component);
        const rest = deepLength - Buffer.byteLength(dir) - 1;
        if (rest > 0) dir = join(dir, Buffer.alloc(rest, "e").toString());
        mkdirSync(dir, { recursive: true });
        return dir;
      }

      // An entry whose full path is longer than PATH_MAX can only be created
      // relative to its directory.
      const fileDir = deepDir("file");
      const fileName = Buffer.alloc(100, "f").toString();
      process.chdir(fileDir);
      writeFileSync(fileName, "");

      const dirDir = deepDir("dir");
      const dirName = Buffer.alloc(100, "s").toString();
      process.chdir(dirDir);
      mkdirSync(dirName);

      process.chdir(base);
      mkdirSync(join(base, "plain", "sub"), { recursive: true });

      const run = async (operand: string) => {
        const { exitCode, stderr } = await $\`rm -rf \${operand}\`.cwd(base).quiet();
        return { exitCode, stderr: stderr.toString() };
      };
      console.log(
        JSON.stringify({
          file: { ...(await run(join(base, "file"))), entry: join(fileDir, fileName), dirKept: existsSync(fileDir) },
          dir: { ...(await run(join(base, "dir"))), entry: join(dirDir, dirName), dirKept: existsSync(dirDir) },
          plain: { ...(await run(join(base, "plain"))), removed: !existsSync(join(base, "plain")) },
        }),
      );
    `;
    await using proc = Bun.spawn({
      cmd: [bunExe(), "-e", fixture],
      env: { ...bunEnv, BASE: String(base), PATH_MAX: String(PATH_MAX) },
      cwd: String(base),
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect(stderr).toBe("");
    const results = JSON.parse(stdout);
    // The entries are what rm could not remove, and this is why: a path of
    // PATH_MAX bytes has no room left for its NUL.
    expect(Buffer.byteLength(results.file.entry)).toBeGreaterThanOrEqual(PATH_MAX);
    expect(Buffer.byteLength(results.dir.entry)).toBeGreaterThanOrEqual(PATH_MAX);
    expect(results).toEqual({
      file: {
        exitCode: 1,
        stderr: `rm: ${results.file.entry}: File name too long\n`,
        entry: expect.stringMatching(/\/f{100}$/),
        dirKept: true,
      },
      dir: {
        exitCode: 1,
        stderr: `rm: ${results.dir.entry}: File name too long\n`,
        entry: expect.stringMatching(/\/s{100}$/),
        dirKept: true,
      },
      plain: { exitCode: 0, stderr: "", removed: true },
    });
    expect(exitCode).toBe(0);
  },
);

test.skipIf(process.platform === "win32")(
  "relative operands are resolved against the shell cwd, not the process cwd",
  async () => {
    using dir = tempDir("rm-shell-cwd", {
      "work/file.txt": "content",
      "work/sub/inner.txt": "content",
      "keep.txt": "keep",
    });
    const base = String(dir);
    const shellCwd = path.join(base, "work");

    const fixture = /* ts */ `
      import { $ } from "bun";
      const shellCwd = process.env.SHELL_CWD!;
      const { exitCode, stderr } = await $\`rm -rf .\`.cwd(shellCwd).quiet().nothrow();
      const left = require("node:fs").readdirSync(shellCwd).sort();
      await $\`rm -rf sub file.txt\`.cwd(shellCwd);
      console.log(JSON.stringify({ exitCode, stderr: stderr.toString(), left }));
    `;
    await using proc = Bun.spawn({
      cmd: [bunExe(), "-e", fixture],
      env: { ...bunEnv, SHELL_CWD: shellCwd },
      cwd: "/",
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    const result = JSON.parse(stdout.trim());
    expect(result).toEqual({
      exitCode: 1,
      stderr: 'rm: ".": "." and ".." may not be removed\n',
      left: ["file.txt", "sub"],
    });
    expect(existsSync(path.join(base, "work", "file.txt"))).toBeFalse();
    expect(existsSync(path.join(base, "work", "sub"))).toBeFalse();
    expect(existsSync(path.join(base, "work"))).toBeTrue();
    expect(existsSync(path.join(base, "keep.txt"))).toBeTrue();
    expect(exitCode).toBe(0);
  },
);

// The preserve-root check resolved every operand through the fixed-size
// thread-local path buffers (1024 bytes for normalizing, 4096 for joining),
// so an operand longer than either crashed the process before rm ever
// touched the filesystem. Runs in a child process so the crash shows up as a
// failed assertion rather than taking the test runner down with it.
test("operands longer than the path scratch buffers are reported, not a crash", async () => {
  using dir = tempDir("rm-long-operand", { "short.txt": "" });
  const long = Buffer.alloc(1100, "a").toString();
  const longer = Buffer.alloc(8192, "b").toString();
  const absolute = path.join(String(dir), long);
  // Joins back down to "/" no matter how long it is, so it still has to be refused.
  const upToRoot = Buffer.alloc(6000, "../").toString();

  const fixture = /* ts */ `
    import { $ } from "bun";
    import { existsSync } from "node:fs";
    $.nothrow();
    const { LONG, LONGER, ABSOLUTE, UP_TO_ROOT } = process.env;
    const run = async (...args: string[]) => {
      const { exitCode, stderr } = await $\`rm \${args}\`.quiet();
      return { exitCode, stderr: stderr.toString() };
    };
    const results = {
      relative: await run(LONG!),
      absolute: await run(ABSOLUTE!),
      overJoinBuffer: await run(LONGER!),
      mixed: { ...(await run(LONG!, "short.txt")), shortRemoved: !existsSync("short.txt") },
      upToRoot: UP_TO_ROOT ? await run(UP_TO_ROOT) : undefined,
    };
    console.log(JSON.stringify(results));
  `;
  await using proc = Bun.spawn({
    cmd: [bunExe(), "-e", fixture],
    env: {
      ...bunEnv,
      LONG: long,
      LONGER: longer,
      ABSOLUTE: absolute,
      // The check is effectively a no-op for drive-rooted paths on Windows.
      ...(isWindows ? {} : { UP_TO_ROOT: upToRoot }),
    },
    cwd: String(dir),
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect(stderr).toBe("");

  // Which errno an over-long name produces is up to the OS; what matters is
  // that each operand fails on its own and the others are still processed.
  const tooLong = (operand: string) =>
    isWindows ? expect.stringMatching(/^rm: /) : `rm: ${operand}: File name too long\n`;
  expect(JSON.parse(stdout)).toEqual({
    relative: { exitCode: 1, stderr: tooLong(long) },
    absolute: { exitCode: 1, stderr: tooLong(absolute) },
    overJoinBuffer: { exitCode: 1, stderr: tooLong(longer) },
    mixed: { exitCode: 1, stderr: tooLong(long), shortRemoved: true },
    ...(isWindows ? {} : { upToRoot: { exitCode: 1, stderr: 'rm: "/" may not be removed\n' } }),
  });
  expect(exitCode).toBe(0);
});

test.skipIf(isWindows)("the root check reads a backslash as part of a name, as the removal does", async () => {
  // Without -r no directory can be removed, whatever the check decides.
  const { exitCode, stderr } = await $`rm ${"/no-such-dir\\x\\y/.."}`.quiet();
  expect(stderr.toString()).toBe('rm: "/no-such-dir\\x\\y/.." may not be removed\n');
  expect(exitCode).toBe(1);
});

test("an empty operand names nothing", async () => {
  using dir = tempDir("rm-empty-operand", { "a.txt": "", "sub/b.txt": "" });
  const { exitCode } = await $`rm -rf ${""}`.cwd(String(dir)).quiet();
  expect(readdirSync(String(dir), { recursive: true }).sort()).toEqual(["a.txt", "sub", path.join("sub", "b.txt")]);
  expect(exitCode).toBe(0);
});

test.skipIf(isWindows)("removes an empty directory that can't be searched", async () => {
  using dir = tempDir("rm-not-searchable", {});
  mkdirSync(path.join(String(dir), "sub"), { mode: 0o444 });
  const { stderr, exitCode } = await $`rm -r sub`.cwd(String(dir)).quiet();
  expect({ left: readdirSync(String(dir)), stderr: stderr.toString(), exitCode }).toEqual({
    left: [],
    stderr: "",
    exitCode: 0,
  });
});

const unshare = findUnshare();
test.skipIf(!unshare)("the root, and what is directly in it, is refused under any name", async () => {
  const refused = ["bound", "bound/", "./bound//", "/w/bound", "bound/w/../../bound"];
  refused.push("bound/usr", "root/usr", "root/usr/", "root/usr/bin/../../usr");
  refused.push("root/top", "bound/top", "/w/root/top", "root/usr/../top");
  using dir = tempDir("rm-root", {});
  const script = `
    const fs = require("node:fs"), { dirname } = require("node:path"), { execFileSync } = require("node:child_process");
    const jail = ${JSON.stringify(String(dir))};
    execFileSync("mount", ["-t", "tmpfs", "-o", "size=1m", "tmpfs", jail]);
    fs.mkdirSync(jail + "/w/bound", { recursive: true });
    execFileSync("mount", ["--bind", jail, jail + "/w/bound"]);
    // From here on the root is the tmpfs, in which nothing else is mounted.
    const libc = require("bun:ffi").dlopen(${JSON.stringify(isLinux && libcPathForDlopen())}, { chroot: { args: ["ptr"], returns: "int" } });
    if (libc.symbols.chroot(Buffer.from(jail + "\\0")) !== 0) throw new Error("chroot() failed");
    process.chdir("/");
    if (fs.readdirSync("/").join() !== "w") throw new Error("the root is not the tmpfs");

    const files = ["/top", "/usr/f", "/usr/bin/f", "/w/other/f"], results = {};
    for (const operand of ${JSON.stringify([...refused, "root/", "root/usr/bin", "bound/usr/bin"])}) {
      for (const file of files) fs.mkdirSync(dirname(file), { recursive: true }), fs.writeFileSync(file, "");
      if (!fs.existsSync("/w/root")) fs.symlinkSync("/", "/w/root");
      const others = operand === "root/" ? [] : ["other"];
      const { stderr, exitCode } = await Bun.$\`rm -rf \${operand} \${others}\`.cwd("/w").nothrow().quiet();
      results[operand] = { removed: files.filter(file => !fs.existsSync(file)), stderr: String(stderr), exitCode };
    }
    console.log(JSON.stringify(results));
  `;
  // LeakSanitizer needs /proc, which the jail does not have.
  const env = { ...bunEnv, ASAN_OPTIONS: [bunEnv.ASAN_OPTIONS, "detect_leaks=0"].filter(Boolean).join(":") };
  await using proc = Bun.spawn({ cmd: [...unshare!, bunExe(), "-e", script], env, stderr: "pipe" });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect(stderr).toBe("");
  const refusal = (operand: string) => ({
    removed: ["/w/other/f"],
    stderr: `rm: "${operand}": the root and what is directly in it may not be removed\n`,
    exitCode: 1,
  });
  const deeper = { removed: ["/usr/bin/f", "/w/other/f"], stderr: "", exitCode: 0 };
  expect(JSON.parse(stdout)).toEqual({
    ...Object.fromEntries(refused.map(operand => [operand, refusal(operand)])),
    "root/": { removed: [], stderr: "rm: root/: Not a directory\n", exitCode: 1 },
    "root/usr/bin": deeper,
    "bound/usr/bin": deeper,
  });
  expect(exitCode).toBe(0);
});

test.skipIf(!unshare)("removes a directory whose parent has left its bind mount", async () => {
  using dir = tempDir("rm-left-mount", { src: { pkg: { dist: { "a.js": "", sub: { "b.js": "" } } } }, mnt: {} });
  // From then on the stat of `dist/..` fails with ENOENT.
  const script = `
    const base = ${JSON.stringify(String(dir))};
    require("node:child_process").execFileSync("mount", ["--bind", base + "/src", base + "/mnt"]);
    await Bun.$\`mv \${base + "/src/pkg"} \${base + "/moved"} && rm -rf dist\`.cwd(base + "/mnt/pkg");
  `;
  const cmd = [...unshare!, bunExe(), "-e", script];
  await using proc = Bun.spawn({ cmd, env: bunEnv, stdout: "ignore", stderr: "pipe" });
  const [stderr, exitCode] = await Promise.all([proc.stderr.text(), proc.exited]);
  expect({ left: readdirSync(path.join(String(dir), "moved")), stderr, exitCode }).toEqual({
    left: [],
    stderr: "",
    exitCode: 0,
  });
});

test.skipIf(!unshare)("link/../in is refused if it is another mount of the directory in", async () => {
  using dir = tempDir("rm-other-mount", {
    work: { in: { f: "", volume: {} } },
    target: { in: {}, inner: {} },
    data: { precious: "" },
  });
  symlinkSync("../target/inner", path.join(String(dir), "work", "link"));
  const script = `
    const mount = (from, to) => require("node:child_process").execFileSync("mount", ["--bind", from, to]);
    mount("work/in", "target/in");
    mount("data", "work/in/volume");
    process.exitCode = (await Bun.$\`rm -r \${process.cwd() + "/work/link/../in"}\`.nothrow()).exitCode;
  `;
  const cmd = [...unshare!, bunExe(), "-e", script];
  await using proc = Bun.spawn({ cmd, cwd: String(dir), env: bunEnv, stdout: "ignore", stderr: "pipe" });
  const [stderr, exitCode] = await Promise.all([proc.stderr.text(), proc.exited]);
  expect({ left: readdirSync(path.join(String(dir), "data")), stderr, exitCode }).toEqual({
    left: ["precious"],
    stderr: `rm: "${dir}/work/link/../in": ".." after a symbolic link is not supported\n`,
    exitCode: 1,
  });
});

test.concurrent.skipIf(!unshare).each([
  ["", []],
  [", and no real path can be read", ["-t", "tmpfs", "tmpfs", "/proc"]],
])("link/../in is refused if link/.. is another mount of the directory above in%s", async (_, hideProcMountArgs) => {
  using dir = tempDir("rm-other-parent", { work: { in: { volume: {} }, sub: {} }, target: {}, data: { precious: "" } });
  symlinkSync("../target/sub", path.join(String(dir), "work", "link"));
  const script = `
    const mount = (from, to) => require("node:child_process").execFileSync("mount", ["--bind", from, to]);
    mount("work", "target");
    mount("data", "work/in/volume");
    const hideProcMountArgs = ${JSON.stringify(hideProcMountArgs)};
    if (hideProcMountArgs.length) require("node:child_process").execFileSync("mount", hideProcMountArgs);
    process.exitCode = (await Bun.$\`rm -r \${process.cwd() + "/work/link/../in"}\`.nothrow()).exitCode;
  `;
  // LeakSanitizer needs /proc.
  const env = { ...bunEnv, ASAN_OPTIONS: [bunEnv.ASAN_OPTIONS, "detect_leaks=0"].filter(Boolean).join(":") };
  const cmd = [...unshare!, bunExe(), "-e", script];
  await using proc = Bun.spawn({ cmd, cwd: String(dir), env, stdout: "ignore", stderr: "pipe" });
  const [stderr, exitCode] = await Promise.all([proc.stderr.text(), proc.exited]);
  expect({ left: readdirSync(path.join(String(dir), "data")), stderr, exitCode }).toEqual({
    left: ["precious"],
    stderr: `rm: "${dir}/work/link/../in": ".." after a symbolic link is not supported\n`,
    exitCode: 1,
  });
});

test.concurrent.each(["-v", "-d", "-r"])("rm %s of an empty operand leaves an empty working directory", async flag => {
  using dir = tempDir("rm-empty-operand", { empty: {} });
  const { exitCode, stderr } = await $`rm ${flag} ${""}`.cwd(path.join(String(dir), "empty")).quiet();
  expect(readdirSync(String(dir))).toEqual(["empty"]);
  expect(stderr.toString()).toBe("rm: No such file or directory\n");
  expect(exitCode).toBe(1);
});

test("removes a directory that is written with ./", async () => {
  using dir = tempDir("rm-dot-slash", { "sub/b.txt": "" });
  const { exitCode } = await $`rm -r ./sub`.cwd(String(dir)).quiet();
  expect(readdirSync(String(dir))).toEqual([]);
  expect(exitCode).toBe(0);
});

describe.concurrent("an operand that ends in . or ..", () => {
  const files = {
    "outer/beside.txt": "",
    "outer/target/inner/t.txt": "",
    "outer/work/a.txt": "",
    "outer/work/sub/b.txt": "",
    "outer/work/sub/deep/c.txt": "",
  };

  /** Runs in `outer/work`, so that `..` is still in the temporary directory. `<work>` is its absolute path. */
  async function rm(args: string[], prepare?: (work: string) => void) {
    using dir = tempDir("rm-dot-operand", files);
    const work = path.join(String(dir), "outer", "work");
    mkdirSync(path.join(work, "empty"));
    prepare?.(work);
    const list = () =>
      readdirSync(String(dir), { recursive: true }).map(name => String(name).replaceAll(path.sep, "/"));
    const before = list();
    const { stdout, stderr, exitCode } = await $`rm ${args.map(arg => arg.replace("<work>", () => work))}`
      .cwd(work)
      .quiet();
    const after = list();
    return {
      removed: before.filter(name => !after.includes(name)).sort(),
      stdout: stdout.toString(),
      stderr: stderr.toString().replaceAll(work, "<work>"),
      exitCode,
    };
  }

  const refusal = (operand: string) => `rm: "${operand}": "." and ".." may not be removed\n`;
  const refused = (operand: string) => ({ removed: [], stdout: "", stderr: refusal(operand), exitCode: 1 });

  const operands = [".", "..", "./", "..//", "sub/.", "sub/..", "sub/./", "sub/..//", "sub/deep/../..", "empty/."];
  operands.push("<work>/.", "<work>/sub/../");
  if (isWindows) operands.push(".\\", "..\\", "sub\\.", "sub\\..", "sub\\..\\/", "<work>\\sub\\..");

  describe.each(["-r", "-Rf", "-rdv", "-d", "-df"])("%s", flags => {
    test.each(operands)("refuses %s", async operand => {
      expect(await rm([flags, operand])).toEqual(refused(operand));
    });
  });

  test.each([".", "..", "empty/.", "empty/./", "empty/.."])("without -r or -d, %s fails too", async operand => {
    expect(await rm(["-f", operand])).toEqual({
      ...refused(operand),
      stderr: expect.stringContaining(`rm: ${operand}: `),
    });
  });

  test.skipIf(isWindows).each(["link/.", "link/./", "link/.."])("is refused behind a symlink: %s", async operand => {
    const link = (work: string) => symlinkSync("../target/inner", path.join(work, "link"));
    expect(await rm(["-r", operand], link)).toEqual(refused(operand));
  });

  test("the other operands are removed", async () => {
    const { stderr, ...rest } = await rm(["-r", ".", "a.txt", "../target/..", "sub"]);
    expect(stderr.split(/(?<=\n)/).sort()).toEqual([refusal("."), refusal("../target/..")].sort());
    expect(rest).toEqual({
      removed: ["a.txt", "sub", "sub/b.txt", "sub/deep", "sub/deep/c.txt"].map(name => "outer/work/" + name),
      stdout: "",
      exitCode: 1,
    });
  });

  test.each(["missing/.", "missing/.."])("only -f passes over %s", async operand => {
    expect(await rm(["-rf", operand])).toEqual({ removed: [], stdout: "", stderr: "", exitCode: 0 });
    expect(await rm(["-r", operand])).toEqual({
      ...refused(operand),
      stderr: `rm: ${operand}: No such file or directory\n`,
    });
  });

  // Without -r no directory can be removed, whatever the check decides.
  test.skipIf(isWindows).each(["/.", "/..", "/./", "/../"])("%s is the root", async operand => {
    expect(await rm(["-f", operand])).toEqual({
      ...refused(operand),
      stderr: `rm: "${operand}" may not be removed\n`,
    });
  });

  test.each(isWindows ? ["..a", ".a"] : ["..a", ".a", "a.", "a..", "...", "a\\.", "a\\.."])(
    "%s is an ordinary name",
    async name => {
      expect(await rm(["-r", name], work => mkdirSync(path.join(work, name)))).toEqual({
        removed: ["outer/work/" + name],
        stdout: "",
        stderr: "",
        exitCode: 0,
      });
    },
  );

  test("only the last component counts", async () => {
    expect(await rm(["-r", "./sub/../sub/./deep"])).toEqual({
      removed: ["outer/work/sub/deep", "outer/work/sub/deep/c.txt"],
      stdout: "",
      stderr: "",
      exitCode: 0,
    });
  });
});

// Windows resolves `..` in the text of a path.
describe.concurrent.skipIf(isWindows)("an operand with .. after a symlink", () => {
  /** Runs in `work`, where `link` is `../target/inner` and `near` is `real`. Both have an `in`, and `only` is the target's. */
  async function rm(flags: string, ...operands: string[]) {
    const twin = { "f.txt": "", sub: { "g.txt": "" } };
    using dir = tempDir("rm-link-dot-dot", {
      outer: {
        work: { in: twin, real: {}, "other.txt": "" },
        target: { in: twin, only: twin, empty: {}, "file.txt": "", inner: { in: twin, deep: {} } },
      },
    });
    const outer = path.join(String(dir), "outer");
    const work = path.join(outer, "work");
    symlinkSync("../target/inner", path.join(work, "link"));
    symlinkSync("real", path.join(work, "near"));
    symlinkSync("../target/only", path.join(work, "only"));
    const list = () => [...new Bun.Glob("**").scanSync({ cwd: outer, onlyFiles: false })];
    const before = list();
    const args = operands.map(operand => operand.replace("<work>", () => work));
    const { stderr, exitCode } = await $`rm ${flags} ${args}`.cwd(work).quiet();
    const after = list();
    return {
      removed: before.filter(name => !after.includes(name)).sort(),
      stderr: stderr.toString().replaceAll(work, "<work>"),
      exitCode,
    };
  }
  const tree = (root: string) => ["", "/f.txt", "/sub", "/sub/g.txt"].map(name => root + name);

  describe.each(["-r", "-rf"])("%s", flags => {
    test.each([
      "link/../in",
      "link/../in/sub",
      "link/../inner",
      "./link/.././in/",
      "link/./../in",
      "link//..//in",
      "real/../link/../in",
      "link/deep/../../in",
      "link/../inner/../in",
      "<work>/link/../in",
    ])("refuses %s, which is another directory without the link", async operand => {
      expect(await rm(flags, operand, "other.txt")).toEqual({
        removed: ["work/other.txt"],
        stderr: `rm: "${operand}": ".." after a symbolic link is not supported\n`,
        exitCode: 1,
      });
    });
  });

  test.each([
    ["real/../in", tree("work/in")],
    ["<work>/real/../in", tree("work/in")],
    ["../work/in", tree("work/in")],
    ["near/../in", tree("work/in")],
    ["link/deep/../in", tree("target/inner/in")],
    ["link/../../target/in", tree("target/in")],
    // As in a workspace, where the siblings in node_modules lead to siblings.
    ["link/../only/sub", ["target/only/sub", "target/only/sub/g.txt"]],
    ["<work>/link/../only/sub", ["target/only/sub", "target/only/sub/g.txt"]],
    ["link/../empty", ["target/empty"]],
    ["link/../file.txt", ["target/file.txt"]],
    ["link/../missing", []],
  ])("does not refuse %s", async (operand, removed) => {
    expect(await rm("-rf", operand)).toEqual({ removed, stderr: "", exitCode: 0 });
  });
});

test.skipIf(!isWindows)("-f forgives a name that ends in . or .. only if its parent is not there", async () => {
  using dir = tempDir("rm-dot", { "sub/b.txt": "" });
  const results: Record<string, [string, number]> = {};
  for (const operand of [".", "sub/.", "sub/b.txt/.", "sub/b.txt/..", "missing/.", "missing/..", "sub/missing/."]) {
    const { exitCode, stderr } = await $`rm -rf ${operand}`.cwd(String(dir)).quiet();
    results[operand] = [stderr.toString(), exitCode];
  }
  expect(results).toEqual({
    ".": ['rm: ".": "." and ".." may not be removed\n', 1],
    "sub/.": ['rm: "sub/.": "." and ".." may not be removed\n', 1],
    "sub/b.txt/.": ['rm: "sub/b.txt/.": "." and ".." may not be removed\n', 1],
    "sub/b.txt/..": ['rm: "sub/b.txt/..": "." and ".." may not be removed\n', 1],
    "missing/.": ["", 0],
    "missing/..": ["", 0],
    "sub/missing/.": ["", 0],
  });
  expect(existsSync(path.join(String(dir), "sub", "b.txt"))).toBe(true);
});

test.skipIf(!isWindows)("refuses an operand that starts with two slashes", async () => {
  using dir = tempDir("rm-two-slashes", { "sub/deep/b.txt": "" });
  const operand = "//./" + path.join(String(dir), "sub").replaceAll("\\", "/");
  const { exitCode, stderr } = await $`rm -rf ${operand}`.quiet();
  expect(stderr.toString()).toBe(`rm: ${operand}: Invalid argument\n`);
  expect(existsSync(path.join(String(dir), "sub", "deep", "b.txt"))).toBe(true);
  expect(exitCode).toBe(1);
});
