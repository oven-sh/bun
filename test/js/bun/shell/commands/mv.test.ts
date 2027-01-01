import { $ } from "bun";
import { describe, expect, test } from "bun:test";
import { bunEnv, bunExe, isLinux, isPosix, isRoot, isWindows, tempDir } from "harness";
import {
  accessSync,
  chmodSync,
  constants,
  existsSync,
  lstatSync,
  lutimesSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "path";
import { createTestBuilder } from "../test_builder";
import { sortedShellOutput } from "../util";
const TestBuilder = createTestBuilder(import.meta.path);

$.nothrow();

describe("mv", async () => {
  TestBuilder.command`echo foo > a; mv a b`.ensureTempDir().fileEquals("b", "foo\n").runAsTest("move file -> file");

  TestBuilder.command`touch a; mkdir foo; mv a foo; ls foo`
    .ensureTempDir()
    .stdout("a\n")
    .doesNotExist("a")
    .runAsTest("move single file into a directory");

  TestBuilder.command`mkdir d; mv a b c d/; ls d/`
    .stdout(str => expect(sortedShellOutput(str)).toEqual(["a", "b", "c"]))
    .ensureTempDir()
    .file("a", "file")
    .file("b", "file")
    .file("c", "file")
    .doesNotExist("a")
    .doesNotExist("b")
    .doesNotExist("c")
    .runAsTest("move multiple files into a directory");

  TestBuilder.command`mv file1.txt file2.txt does_not_exist/`
    .exitCode(1)
    .stderr("mv: does_not_exist/: No such file or directory\n")
    .ensureTempDir()
    .file("file1.txt", "hi")
    .file("file1.txt", "hello")
    .runAsTest("fails if destination folder does not exist");

  TestBuilder.command`mkdir -p foo; mkdir -p bar; echo hi > foo/inside_foo; echo hi > bar/inside_bar; mv foo bar; ls -R bar`
    .ensureTempDir()
    .stdout(str =>
      expect(sortedShellOutput(str)).toEqual(
        sortedShellOutput(["inside_bar", "foo", join("bar", "foo") + ":", "inside_foo"]),
      ),
    )
    .runAsTest("move dir -> dir");

  TestBuilder.command`touch a; mkdir -p foo; mv foo/ a`
    .ensureTempDir()
    .exitCode(20 /* ENOTDIR */)
    .stderr("mv: a: Not a directory\n")
    .runAsTest("move dir -> file fails");

  test("-n does not overwrite an existing destination", async () => {
    using dir = tempDir("mv-n", { a: "new a", b: "new b", c: "new c", dst: "old", d: { a: "old a" } });
    const read = (name: string) => readFileSync(join(String(dir), name), "utf8");
    const mv = async (args: string) => {
      const { exitCode, stdout, stderr } = await $`mv ${{ raw: args }}`.cwd(String(dir)).quiet();
      return { exitCode, output: stdout.toString() + stderr.toString() };
    };
    const silent = { exitCode: 0, output: "" };

    expect(await mv("-n a dst")).toEqual(silent);
    expect(await mv("-f -n a dst")).toEqual(silent);
    expect({ a: read("a"), dst: read("dst") }).toEqual({ a: "new a", dst: "old" });

    // `d/a` exists, `d/b` does not.
    expect(await mv("-n a b d")).toEqual(silent);
    expect({ a: read("a"), "d/a": read("d/a"), "d/b": read("d/b") }).toEqual({
      a: "new a",
      "d/a": "old a",
      "d/b": "new b",
    });
    expect(existsSync(join(String(dir), "b"))).toBe(false);

    expect((await mv("-n missing dst")).exitCode).not.toBe(0);

    expect(await mv("-n c fresh")).toEqual(silent);
    expect(read("fresh")).toBe("new c");

    // The last of -n and -f wins.
    expect(await mv("-n -f a dst")).toEqual(silent);
    expect(read("dst")).toBe("new a");
  });

  test.each(["d/.", "d/sub/.."])("-n %s fails", async source => {
    using dir = tempDir("mv-n-dot", { d: { sub: {}, a: "a" }, out: {} });
    const { exitCode } = await $`mv -n ${source} out`.cwd(String(dir)).quiet();
    expect(existsSync(join(String(dir), "d", "a"))).toBe(true);
    expect(exitCode).not.toBe(0);
  });

  test.concurrent.each([
    [["d/a", ""], 2],
    [["-n", "d/a", ""], 2],
    [["d/a", "d/b", ""], 1],
    [["", "../moved"], 2],
    [["", "../out"], 2],
    [["-n", "", "../out"], 2],
  ])("an empty operand is not the working directory: %j", async (args, code) => {
    using dir = tempDir("mv-empty-operand", { cwd: { d: { a: "a", b: "b" } }, out: {} });
    const { exitCode, stderr } = await $`mv ${args}`.cwd(join(String(dir), "cwd")).quiet();
    expect(readdirSync(String(dir), { recursive: true }).sort()).toEqual([
      "cwd",
      join("cwd", "d"),
      join("cwd", "d", "a"),
      join("cwd", "d", "b"),
      "out",
    ]);
    expect(stderr.toString()).toEndWith("No such file or directory\n");
    expect(exitCode).toBe(code);
  });

  test("fails when a source name is longer than the path buffers", async () => {
    const segment = Buffer.alloc(240, "d").toString();
    const deep = join(segment, segment);
    using dir = tempDir("mv-long-source", { "target": {}, [segment]: { [segment]: {} } });
    // Longer than PATH_MAX on every POSIX platform.
    const overPathMax = Buffer.alloc(5000, "a").toString();
    // Shorter than the Linux path buffer, but `deep/` + this name overflows the 4096-byte join buffer.
    const overJoinBuffer = Buffer.alloc(3700, "b").toString();

    const fixture = /* ts */ `
      import { $ } from "bun";
      $.nothrow();
      const { OVER_PATH_MAX, OVER_JOIN_BUFFER, DEEP } = process.env;
      const run = async (...args: string[]) => {
        const { exitCode, stderr } = await $\`mv \${args}\`.quiet();
        return { failed: exitCode !== 0, stderr: stderr.toString() };
      };
      console.log(
        JSON.stringify({
          intoDir: await run(OVER_PATH_MAX!, "target"),
          intoDeepDir: await run(OVER_JOIN_BUFFER!, DEEP!),
        }),
      );
    `;
    await using proc = Bun.spawn({
      cmd: [bunExe(), "-e", fixture],
      env: { ...bunEnv, OVER_PATH_MAX: overPathMax, OVER_JOIN_BUFFER: overJoinBuffer, DEEP: deep },
      cwd: String(dir),
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect(stderr).toBe("");

    // Windows reports a different errno for a name that's too long.
    const tooLong = (path: string) =>
      isWindows ? expect.stringMatching(/^mv: /) : `mv: ${path}: File name too long\n`;
    expect(JSON.parse(stdout)).toEqual({
      intoDir: { failed: true, stderr: tooLong(`target/${overPathMax}`) },
      intoDeepDir: { failed: true, stderr: tooLong(`${deep}/${overJoinBuffer}`) },
    });
    expect(exitCode).toBe(0);
  });

  // POSIX `mv` must fall back to copy+unlink when `rename()` returns EXDEV
  // (source and destination on different filesystems). Requires a writable
  // mount on a different device from the harness temp dir.
  describe("cross-device (EXDEV)", () => {
    const tmp = tmpdir();
    function findCrossDeviceDir(): string | undefined {
      if (!isPosix) return undefined;
      const refDev = statSync(tmp).dev;
      for (const candidate of ["/dev/shm", "/tmp"]) {
        try {
          if (statSync(candidate).dev === refDev) continue;
          accessSync(candidate, constants.W_OK | constants.X_OK);
          return candidate;
        } catch {}
      }
      return undefined;
    }
    const other = findCrossDeviceDir();
    const skip = other === undefined;

    function crossDevicePair(name: string): [src: string, dst: string] {
      const base = `bun-mv-xdev-${process.pid}-${name}`;
      const a = join(tmp, base);
      const b = join(other!, base);
      for (const d of [a, b]) {
        rmSync(d, { recursive: true, force: true });
        mkdirSync(d, { recursive: true });
      }
      return [a, b];
    }

    test.skipIf(skip)("file -> file across devices", async () => {
      const [src, dst] = crossDevicePair("file");
      try {
        const srcFile = join(src, "f.txt");
        const dstFile = join(dst, "f.txt");
        writeFileSync(srcFile, "payload\n");
        chmodSync(srcFile, 0o640);

        const r = await $`mv ${srcFile} ${dstFile}`.quiet();
        expect(r.stderr.toString()).toBe("");
        expect(r.exitCode).toBe(0);
        expect(existsSync(srcFile)).toBe(false);
        expect(readFileSync(dstFile, "utf8")).toBe("payload\n");
        expect(statSync(dstFile).mode & 0o777).toBe(0o640);
      } finally {
        rmSync(src, { recursive: true, force: true });
        rmSync(dst, { recursive: true, force: true });
      }
    });

    test.skipIf(skip)("file -> directory across devices", async () => {
      const [src, dst] = crossDevicePair("into-dir");
      try {
        const srcFile = join(src, "g.txt");
        writeFileSync(srcFile, "into-dir\n");

        const r = await $`mv ${srcFile} ${dst}`.quiet();
        expect(r.stderr.toString()).toBe("");
        expect(r.exitCode).toBe(0);
        expect(existsSync(srcFile)).toBe(false);
        expect(readFileSync(join(dst, "g.txt"), "utf8")).toBe("into-dir\n");
      } finally {
        rmSync(src, { recursive: true, force: true });
        rmSync(dst, { recursive: true, force: true });
      }
    });

    test.skipIf(skip)("symlink across devices", async () => {
      const [src, dst] = crossDevicePair("symlink");
      try {
        const srcLink = join(src, "link");
        symlinkSync("does-not-exist", srcLink);

        const r = await $`mv ${srcLink} ${dst}`.quiet();
        expect(r.stderr.toString()).toBe("");
        expect(r.exitCode).toBe(0);
        expect(lstatSync(srcLink, { throwIfNoEntry: false })).toBeUndefined();
        expect(readlinkSync(join(dst, "link"))).toBe("does-not-exist");
      } finally {
        rmSync(src, { recursive: true, force: true });
        rmSync(dst, { recursive: true, force: true });
      }
    });

    test.skipIf(skip)("timestamps across devices", async () => {
      const [src, dst] = crossDevicePair("timestamps");
      try {
        mkdirSync(join(src, "tree", "sub"), { recursive: true });
        writeFileSync(join(src, "file"), "A\n");
        writeFileSync(join(src, "tree", "sub", "read-only"), "B\n", { mode: 0o444 });
        symlinkSync("does-not-exist", join(src, "tree", "link"));
        const names = ["file", "tree", "tree/sub", "tree/sub/read-only", "tree/link"];
        names.forEach((name, i) => lutimesSync(join(src, name), 1.1e9 + i, 1e9 + i + 0.5));
        const times = (root: string) =>
          names.map(name => {
            const { atimeMs, mtimeMs } = lstatSync(join(root, name));
            return { name, atimeMs, mtimeMs };
          });
        const before = times(src);
        expect(before[0]).toEqual({ name: "file", atimeMs: 1.1e12, mtimeMs: 1e12 + 500 });

        const r = await $`mv ${join(src, "file")} ${join(src, "tree")} ${dst}`.quiet();
        expect(r.stderr.toString()).toBe("");
        expect(times(dst)).toEqual(before);
        expect(r.exitCode).toBe(0);
      } finally {
        rmSync(src, { recursive: true, force: true });
        rmSync(dst, { recursive: true, force: true });
      }
    });

    test.skipIf(skip)("directory tree across devices", async () => {
      const [src, dst] = crossDevicePair("tree");
      try {
        const srcDir = join(src, "tree");
        mkdirSync(join(srcDir, "sub"), { recursive: true });
        writeFileSync(join(srcDir, "a.txt"), "A\n");
        writeFileSync(join(srcDir, "sub", "b.txt"), "B\n");

        const r = await $`mv ${srcDir} ${dst}`.quiet();
        expect(r.stderr.toString()).toBe("");
        expect(r.exitCode).toBe(0);
        expect(existsSync(srcDir)).toBe(false);
        expect(readFileSync(join(dst, "tree", "a.txt"), "utf8")).toBe("A\n");
        expect(readFileSync(join(dst, "tree", "sub", "b.txt"), "utf8")).toBe("B\n");
      } finally {
        rmSync(src, { recursive: true, force: true });
        rmSync(dst, { recursive: true, force: true });
      }
    });

    test.skipIf(skip)("directory onto non-empty directory across devices fails", async () => {
      const [src, dst] = crossDevicePair("notempty");
      try {
        const srcDir = join(src, "d");
        mkdirSync(srcDir);
        writeFileSync(join(srcDir, "f.txt"), "new\n");
        mkdirSync(join(dst, "d"));
        writeFileSync(join(dst, "d", "f.txt"), "precious\n");

        const r = await $`mv ${srcDir} ${dst}`.quiet();
        expect(r.stderr.toString()).toContain("not empty");
        expect(r.exitCode).not.toBe(0);
        expect(readFileSync(join(dst, "d", "f.txt"), "utf8")).toBe("precious\n");
        expect(readFileSync(join(srcDir, "f.txt"), "utf8")).toBe("new\n");
      } finally {
        rmSync(src, { recursive: true, force: true });
        rmSync(dst, { recursive: true, force: true });
      }
    });

    test.skipIf(skip || isRoot)(
      "unreadable directory across devices fails without creating the destination",
      async () => {
        const [src, dst] = crossDevicePair("unreadable");
        const srcDir = join(src, "tree");
        try {
          mkdirSync(srcDir);
          writeFileSync(join(srcDir, "a.txt"), "A\n");
          chmodSync(srcDir, 0o000);

          const r = await $`mv ${srcDir} ${dst}`.quiet();
          expect(r.stderr.toString()).toBe(`mv: ${join(dst, "tree")}: Permission denied\n`);
          expect(lstatSync(join(dst, "tree"), { throwIfNoEntry: false })).toBeUndefined();
          chmodSync(srcDir, 0o700);
          expect(readFileSync(join(srcDir, "a.txt"), "utf8")).toBe("A\n");
          expect(r.exitCode).toBe(13);
        } finally {
          if (existsSync(srcDir)) chmodSync(srcDir, 0o700);
          rmSync(src, { recursive: true, force: true });
          rmSync(dst, { recursive: true, force: true });
        }
      },
    );

    test.skipIf(skip)("FIFO across devices fails fast", async () => {
      const [src, dst] = crossDevicePair("fifo");
      try {
        const fifo = join(src, "pipe");
        const { exitCode: mk } = Bun.spawnSync({ cmd: ["mkfifo", fifo] });
        expect(mk).toBe(0);

        const r = await $`mv ${fifo} ${dst}`.quiet();
        expect(r.stderr.toString()).toContain("not supported");
        expect(r.exitCode).not.toBe(0);
        expect(lstatSync(fifo).isFIFO()).toBe(true);
        expect(lstatSync(join(dst, "pipe"), { throwIfNoEntry: false })).toBeUndefined();
      } finally {
        rmSync(src, { recursive: true, force: true });
        rmSync(dst, { recursive: true, force: true });
      }
    });

    // The fixture creates its mounts in a private mount namespace, either as root or in a user namespace.
    function findUnshare(): string[] | undefined {
      const unshare = isLinux ? Bun.which("unshare") : null;
      if (!unshare) return undefined;
      using probe = tempDir("mv-unshare-probe", { a: {}, b: {} });
      const mounts = 'mount -t tmpfs -o size=1m tmpfs "$1" && mount --bind "$1" "$2"';
      for (const namespaces of ["-Urm", "-m"]) {
        const cmd = [unshare, namespaces, "--propagation", "private"];
        const { exitCode } = Bun.spawnSync({
          cmd: [...cmd, "sh", "-c", mounts, "sh", join(String(probe), "a"), join(String(probe), "b")],
          stdout: "ignore",
          stderr: "ignore",
        });
        if (exitCode === 0) return cmd;
      }
      return undefined;
    }
    const unshare = findUnshare();

    // rename(2) only rejects moving a directory into itself when both paths are on the same mount.
    test.skipIf(!unshare)("doesn't copy a directory into itself across mounts", async () => {
      using dir = tempDir("mv-with-mounts", {});
      await using proc = Bun.spawn({
        cmd: [...unshare!, bunExe(), join(import.meta.dir, "mv-into-itself-fixture.ts"), String(dir)],
        env: bunEnv,
        stdout: "pipe",
        stderr: "pipe",
      });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      expect(stderr).toBe("");
      expect(
        Object.fromEntries(
          stdout
            .split("\n")
            .filter(Boolean)
            .map(line => JSON.parse(line)),
        ),
      ).toEqual({
        mountPointOperand: { stderr: "mv: out/out: Invalid argument\n", tree: ["out", "out/f1", "out/f2"] },
        mountInsideNewPath: { stderr: "mv: a/sub: Invalid argument\n", tree: ["sub", "sub/mnt", "sub/top"] },
        mountOfChild: { stderr: "mv: b/sub: Invalid argument\n" },
        betweenTwoMounts: { stderr: "", tree: ["x", "x/sub", "x/sub/deep", "x/sub/deep/file", "x/sub/file"] },
      });
      expect(exitCode).toBe(0);
    });
  });
});

test.skipIf(!isWindows)("refuses a target that starts with two slashes", async () => {
  using dir = tempDir("mv-two-slashes", { "new.txt": "new", "keep.txt": "keep" });
  const slashes = "//./" + String(dir).replaceAll("\\", "/");
  const { exitCode, stderr } = await $`mv -n new.txt ${slashes}/keep.txt`.cwd(String(dir)).quiet();
  expect(stderr.toString()).toBe(`mv: ${slashes}/keep.txt: Invalid argument\n`);
  expect(readFileSync(join(String(dir), "keep.txt"), "utf8")).toBe("keep");
  expect(exitCode).not.toBe(0);

  // The system alone reads a source.
  await $`mv ${slashes}/new.txt moved.txt`.cwd(String(dir)).throws(true);
  expect(readFileSync(join(String(dir), "moved.txt"), "utf8")).toBe("new");
});

test.concurrent.skipIf(!isWindows).each([
  ["keep.txt/.", "Invalid argument\n"],
  ["missing/.", "No such file or directory\n"],
])("refuses the target %s", async (target, message) => {
  using dir = tempDir("mv-dot", { "new.txt": "new", "keep.txt": "keep" });
  const { exitCode, stderr } = await $`mv new.txt ${target}`.cwd(String(dir)).quiet();
  expect(stderr.toString()).toEndWith(message);
  expect(readFileSync(join(String(dir), "keep.txt"), "utf8")).toBe("keep");
  expect(readFileSync(join(String(dir), "new.txt"), "utf8")).toBe("new");
  expect(exitCode).not.toBe(0);
});
