import { describe, expect, jest, test } from "bun:test";
import fs from "fs";
import { bunEnv, bunExe, bunRun, type DirectoryTree, isLinux, isPosix, isWindows, tempDir } from "harness";
import { mkfifo } from "mkfifo";
import { isAbsolute, join } from "path";

const impls = [
  ["cpSync", fs.cpSync],
  ["cp", fs.promises.cp],
] as const;

for (const [name, copy] of impls) {
  async function copyShouldThrow(...args: Parameters<typeof copy>) {
    try {
      await (copy as any)(...args);
    } catch (e: any) {
      if (e?.code?.toUpperCase() === "TODO") {
        throw new Error("Expected " + name + "() to throw non TODO error");
      }
      return e;
    }
    throw new Error("Expected " + name + "() to throw");
  }

  function assertContent(path: string, content: string) {
    expect(fs.readFileSync(path, "utf8")).toBe(content);
  }

  describe("fs." + name, () => {
    test("single file", async () => {
      await using basename = tempDir("cp", {
        "from/a.txt": "a",
      });

      await copy(basename + "/from/a.txt", basename + "/to.txt");

      expect(fs.readFileSync(basename + "/to.txt", "utf8")).toBe("a");
    });

    test("refuse to copy directory with 'recursive: false'", async () => {
      await using basename = tempDir("cp", {
        "from/a.txt": "a",
      });

      const e = await copyShouldThrow(basename + "/from", basename + "/result");
      expect(e.code).toBe("ERR_FS_EISDIR");
      // The path field echoes the caller's string verbatim (node does not
      // resolve or normalize it), so expect the same concatenation we passed.
      expect(e.path).toBe(basename + "/from");
    });

    test("recursive directory structure - no destination", async () => {
      await using basename = tempDir("cp", {
        "from/a.txt": "a",
        "from/b/e.txt": "e",
        "from/c.txt": "c",
        "from/w/y/x/z.txt": "z",
      });

      await copy(basename + "/from", basename + "/result", { recursive: true });

      assertContent(basename + "/result/a.txt", "a");
      assertContent(basename + "/result/b/e.txt", "e");
      assertContent(basename + "/result/c.txt", "c");
      assertContent(basename + "/result/w/y/x/z.txt", "z");
    });

    test("recursive directory structure - overwrite existing files by default", async () => {
      await using basename = tempDir("cp", {
        "from/a.txt": "a",
        "from/b/e.txt": "e",
        "from/c.txt": "c",
        "from/w/y/x/z.txt": "z",

        "result/a.txt": "fail",
        "result/w/y/x/z.txt": "lose",
        "result/w/y/v.txt": "keep this",
      });

      await copy(basename + "/from", basename + "/result", { recursive: true });

      assertContent(basename + "/result/a.txt", "a");
      assertContent(basename + "/result/b/e.txt", "e");
      assertContent(basename + "/result/c.txt", "c");
      assertContent(basename + "/result/w/y/x/z.txt", "z");
      assertContent(basename + "/result/w/y/v.txt", "keep this");
    });

    test("recursive directory structure - 'force: false' does not overwrite existing files", async () => {
      await using basename = tempDir("cp", {
        "from/a.txt": "lose",
        "from/b/e.txt": "e",
        "from/c.txt": "c",
        "from/w/y/x/z.txt": "lose",

        "result/a.txt": "win",
        "result/w/y/x/z.txt": "win",
        "result/w/y/v.txt": "keep this",
      });

      await copy(basename + "/from", basename + "/result", { recursive: true, force: false });

      assertContent(basename + "/result/a.txt", "win");
      assertContent(basename + "/result/b/e.txt", "e");
      assertContent(basename + "/result/c.txt", "c");
      assertContent(basename + "/result/w/y/x/z.txt", "win");
      assertContent(basename + "/result/w/y/v.txt", "keep this");
    });

    test("'force: false' on a single file doesn't override", async () => {
      await using basename = tempDir("cp", {
        "from/a.txt": "lose",
        "result/a.txt": "win",
      });

      await copy(basename + "/from/a.txt", basename + "/result/a.txt", { force: false });

      assertContent(basename + "/result/a.txt", "win");
    });

    test("'force: true' on a single file does override", async () => {
      await using basename = tempDir("cp", {
        "from/a.txt": "win",
        "result/a.txt": "lose",
      });

      await copy(basename + "/from/a.txt", basename + "/result/a.txt", { force: true });

      assertContent(basename + "/result/a.txt", "win");
    });

    test("'force: false' + 'errorOnExist: true' can throw", async () => {
      await using basename = tempDir("cp", {
        "from/a.txt": "lose",
        "result/a.txt": "win",
      });

      const e = await copyShouldThrow(basename + "/from/a.txt", basename + "/result/a.txt", {
        force: false,
        errorOnExist: true,
      });
      expect(e.code).toBe("ERR_FS_CP_EEXIST");
      // As above, the path field carries the caller's string verbatim.
      expect(e.path).toBe(basename + "/result/a.txt");

      assertContent(basename + "/result/a.txt", "win");
    });

    test("symlinks - single file", async () => {
      await using basename = tempDir("cp", {
        "from/a.txt": "a",
      });

      fs.symlinkSync(basename + "/from/a.txt", basename + "/from/a_symlink.txt");

      await copy(basename + "/from/a_symlink.txt", basename + "/result.txt");
      await copy(basename + "/from/a_symlink.txt", basename + "/result2.txt", { recursive: false });

      const stats = fs.lstatSync(basename + "/result.txt");
      expect(stats.isSymbolicLink()).toBe(true);
      expect(fs.readFileSync(basename + "/result.txt", "utf8")).toBe("a");

      const stats2 = fs.lstatSync(basename + "/result2.txt");
      expect(stats2.isSymbolicLink()).toBe(true);
      expect(fs.readFileSync(basename + "/result2.txt", "utf8")).toBe("a");
    });

    test("symlinks - single file recursive", async () => {
      await using basename = tempDir("cp", {
        "from/a.txt": "a",
      });

      fs.symlinkSync(basename + "/from/a.txt", basename + "/from/a_symlink.txt");

      await copy(basename + "/from/a_symlink.txt", basename + "/result.txt", { recursive: true });

      const stats = fs.lstatSync(basename + "/result.txt");
      expect(stats.isSymbolicLink()).toBe(true);
      expect(fs.readFileSync(basename + "/result.txt", "utf8")).toBe("a");
    });

    test("symlinks - directory recursive", async () => {
      await using basename = tempDir("cp", {
        "from/a.txt": "a",
        "from/b.txt": "b",
        "from/dir/c.txt": "c",
      });

      fs.symlinkSync(basename + "/from/a.txt", basename + "/from/a_symlink.txt");
      fs.symlinkSync(basename + "/from/dir", basename + "/from/dir_symlink");

      await copy(basename + "/from", basename + "/result", { recursive: true });

      const statsFile = fs.lstatSync(basename + "/result/a_symlink.txt");
      expect(statsFile.isSymbolicLink()).toBe(true);
      expect(fs.readFileSync(basename + "/result/a_symlink.txt", "utf8")).toBe("a");

      const statsDir = fs.lstatSync(basename + "/result/dir_symlink");
      expect(statsDir.isSymbolicLink()).toBe(true);
      expect(fs.readdirSync(basename + "/result/dir_symlink")).toEqual(["c.txt"]);
    });

    test("symlinks - directory recursive 2", async () => {
      await using basename = tempDir("cp", {
        "from/a.txt": "a",
        "from/b.txt": "b",
        "from/dir/c.txt": "c",
      });

      fs.symlinkSync(basename + "/from/a.txt", basename + "/from/a_symlink.txt");
      fs.symlinkSync(basename + "/from/dir", basename + "/from/dir_symlink");
      fs.mkdirSync(basename + "/result");

      await copy(basename + "/from", basename + "/result", { recursive: true });

      const statsFile = fs.lstatSync(basename + "/result/a_symlink.txt");
      expect(statsFile.isSymbolicLink()).toBe(true);
      expect(fs.readFileSync(basename + "/result/a_symlink.txt", "utf8")).toBe("a");

      const statsDir = fs.lstatSync(basename + "/result/dir_symlink");
      expect(statsDir.isSymbolicLink()).toBe(true);
      expect(fs.readdirSync(basename + "/result/dir_symlink")).toEqual(["c.txt"]);
    });

    test("symlinks - copied link target is the original target, not the source link path", async () => {
      // Previously the ELOOP fallback on Linux/FreeBSD called symlink(src, dest),
      // so the copied link's target string was the path of the *source* symlink
      // and every copied link pointed back into the source tree.
      await using basename = tempDir("cp", {
        "target.txt": "hello",
        "from/keep": "",
      });

      const origTarget = join(String(basename), "target.txt");

      // Absolute target — exercises the isAbsolute fast path.
      const srcAbs = join(String(basename), "from", "abs_link");
      fs.symlinkSync(origTarget, srcAbs);

      // Relative target — exercises the dirname(src) resolve path.
      const srcRel = join(String(basename), "from", "rel_link");
      fs.symlinkSync(join("..", "target.txt"), srcRel);

      await copy(basename + "/from", basename + "/to", { recursive: true });

      for (const [which, srcLink] of [
        ["abs_link", srcAbs],
        ["rel_link", srcRel],
      ] as const) {
        const copiedLink = join(String(basename), "to", which);
        expect(fs.lstatSync(copiedLink).isSymbolicLink()).toBe(true);

        // The copied link's target string must not be the path of the source
        // symlink. With the bug, readlink(copiedLink) returned srcLink.
        expect(fs.readlinkSync(copiedLink)).not.toBe(srcLink);
        expect(fs.realpathSync(copiedLink)).toBe(fs.realpathSync(origTarget));
      }

      // Deleting the source tree must not break the absolute link, since its
      // target lives outside the source tree. With the bug, the copied link
      // pointed at from/abs_link and would dangle once from/ was removed.
      fs.rmSync(join(String(basename), "from"), { recursive: true, force: true });
      expect(fs.readFileSync(join(String(basename), "to", "abs_link"), "utf8")).toBe("hello");
    });

    test("symlinks - relative target inside the tree is resolved against the source tree", async () => {
      // node resolves a relative link target against the directory of the
      // source link and writes the absolute result into the copy. A verbatim
      // copy of the link (e.g. a whole-tree clonefile) would keep "../a.txt".
      await using basename = tempDir("cp", {
        "from/a.txt": "a",
        "from/sub/keep.txt": "keep",
      });
      fs.symlinkSync(join("..", "a.txt"), join(String(basename), "from", "sub", "link"));

      await copy(join(String(basename), "from"), join(String(basename), "result"), { recursive: true });

      const copiedLink = join(String(basename), "result", "sub", "link");
      expect(fs.lstatSync(copiedLink).isSymbolicLink()).toBe(true);
      expect(fs.readlinkSync(copiedLink)).toBe(join(String(basename), "from", "a.txt"));
      expect(fs.readFileSync(copiedLink, "utf8")).toBe("a");
    });

    test.skipIf(isWindows)("recursive - file and directory modes are preserved into a fresh destination", async () => {
      await using basename = tempDir("cp", {
        "from/d/f.txt": "x",
      });
      fs.chmodSync(join(String(basename), "from", "d", "f.txt"), 0o600);
      fs.chmodSync(join(String(basename), "from", "d"), 0o700);

      await copy(join(String(basename), "from"), join(String(basename), "result"), { recursive: true });

      expect({
        dirMode: fs.statSync(join(String(basename), "result", "d")).mode & 0o777,
        fileMode: fs.statSync(join(String(basename), "result", "d", "f.txt")).mode & 0o777,
        content: fs.readFileSync(join(String(basename), "result", "d", "f.txt"), "utf8"),
      }).toEqual({
        dirMode: 0o700,
        fileMode: 0o600,
        content: "x",
      });
    });

    test.skipIf(isWindows)("recursive - FIFO inside the tree is rejected with ERR_FS_CP_FIFO_PIPE", async () => {
      await using basename = tempDir("cp", {
        "from/a.txt": "a",
      });
      mkfifo(join(String(basename), "from", "pipe"), 0o666);
      expect(fs.lstatSync(join(String(basename), "from", "pipe")).isFIFO()).toBe(true);

      const e = await copyShouldThrow(join(String(basename), "from"), join(String(basename), "result"), {
        recursive: true,
      });
      expect(e.code).toBe("ERR_FS_CP_FIFO_PIPE");
    });

    test("filter - works", async () => {
      await using basename = tempDir("cp", {
        "from/a.txt": "a",
        "from/b.txt": "b",
      });

      await copy(basename + "/from", basename + "/result", {
        filter: (src: string) => {
          // cp joins child paths with the platform separator, so on Windows
          // the filter sees backslash-separated paths; normalize for the
          // assertion.
          src = src.replaceAll("\\", "/");
          return src.endsWith("/from") || src.includes("a.txt");
        },
        recursive: true,
      });

      expect(fs.existsSync(basename + "/result/a.txt")).toBe(true);
      expect(fs.existsSync(basename + "/result/b.txt")).toBe(false);
    });

    test("filter - paths given are correct and relative", async () => {
      await using basename = tempDir("cp", {
        "from/a.txt": "a",
        "from/b.txt": "b",
      });

      const filter = jest.fn<(src: string, dest: string) => boolean>((src: string) => true);

      let prev = process.cwd();
      process.chdir(String(basename));

      await copy(join(String(basename), "from"), join(String(basename), "result"), {
        filter,
        recursive: true,
      });

      process.chdir(prev);

      expect(filter.mock.calls.sort((a, b) => a[0].localeCompare(b[0]))).toEqual([
        [join(String(basename), "from"), join(String(basename), "result")],
        [join(String(basename), "from", "a.txt"), join(String(basename), "result", "a.txt")],
        [join(String(basename), "from", "b.txt"), join(String(basename), "result", "b.txt")],
      ]);
    });

    test("trailing slash", async () => {
      await using basename = tempDir("cp", {
        "from/a.txt": "a",
        "from/b.txt": "b",
      });

      await copy(basename + "/from/", basename + "/result/", { recursive: true });

      assertContent(basename + "/result/a.txt", "a");
      assertContent(basename + "/result/b.txt", "b");
    });

    test("copy directory will ensure directory exists", async () => {
      await using basename = tempDir("cp", {
        "from/a.txt": "a",
        "from/b.txt": "b",
      });

      fs.mkdirSync(basename + "/result/");

      await copy(basename + "/from/", basename + "/hello/world/", { recursive: true });

      assertContent(basename + "/hello/world/a.txt", "a");
      assertContent(basename + "/hello/world/b.txt", "b");
    });

    test("relative paths for directories", async () => {
      await using basename = tempDir("cp", {
        "from/a.txt": "a",
        "from/b.txt": "b",
        "from/a.dir": { "c.txt": "c" },
      });

      const filter = jest.fn((src: string) => true);

      let prev = process.cwd();
      process.chdir(String(basename));

      await copy("from", "result", {
        recursive: true,
      });

      process.chdir(prev);

      assertContent(basename + "/result/a.dir/c.txt", "c");
    });

    test.if(process.platform === "win32")("should not throw EBUSY when copying the same file on windows", async () => {
      await using basename = tempDir("cp", {
        "hey": "hi",
      });

      // node rejects copying a file onto itself with ERR_FS_CP_EINVAL;
      // the regression this guards against is throwing EBUSY instead.
      let err: any;
      try {
        await copy(basename + "/hey", basename + "/hey");
      } catch (e) {
        err = e;
      }
      expect(err?.code).toBe("ERR_FS_CP_EINVAL");
    });
  });
}

test.each(impls)(
  "%s keeps an empty directory that is where a dereferenced link to a file would go",
  async (_, copy) => {
    using dir = tempDir("cp-dereference-onto-directory", { "file.txt": "x", "from": {}, "to/entry": {} });
    fs.symlinkSync(join(String(dir), "file.txt"), join(String(dir), "from", "entry"));
    const options = { recursive: true, dereference: true, force: true };
    await expect(async () => copy(join(String(dir), "from"), join(String(dir), "to"), options)).toThrow(
      expect.objectContaining({ code: "ERR_FS_CP_NON_DIR_TO_DIR" }),
    );
    expect(fs.lstatSync(join(String(dir), "to", "entry")).isDirectory()).toBe(true);
  },
);

test("cp with missing callback throws", () => {
  expect(() => {
    // @ts-expect-error
    fs.cp("a", "b" as any);
  }).toThrow(/"cb"/);
});

// On Windows, _copySingleFileSync's reparse-point branch opens a handle to the
// source symlink to resolve its target via GetFinalPathNameByHandleW. Previously
// that handle was never closed, leaking one OS handle per symlink copied. Over a
// large tree (e.g. node_modules with junctions) this eventually exhausts the
// process handle table.
test.skipIf(!isWindows)("cpSync over symlinks does not leak Windows handles", () => {
  const { dlopen } = require("bun:ffi");
  const k32 = dlopen("kernel32.dll", {
    GetCurrentProcess: { args: [], returns: "ptr" },
    GetProcessHandleCount: { args: ["ptr", "ptr"], returns: "i32" },
  });
  const out = new Uint32Array(1);
  const handleCount = () => {
    if (k32.symbols.GetProcessHandleCount(k32.symbols.GetCurrentProcess(), out) === 0) {
      throw new Error("GetProcessHandleCount failed");
    }
    return out[0];
  };

  const N = 64;
  using basename = tempDir("cp-symlink-leak", {
    "from/target.txt": "hello",
  });
  for (let i = 0; i < N; i++) {
    fs.symlinkSync(join(String(basename), "from", "target.txt"), join(String(basename), "from", `link${i}.txt`));
  }

  // Warm up once so any lazy init (thread pool, path buffers, etc.) doesn't
  // count against the measured delta.
  fs.cpSync(join(String(basename), "from"), join(String(basename), "warmup"), { recursive: true });

  const before = handleCount();
  fs.cpSync(join(String(basename), "from"), join(String(basename), "result"), { recursive: true });
  const after = handleCount();

  // Without the fix every symlink leaks a handle, so `after - before` is >= N.
  // With the fix the delta is ~0; allow generous slack for unrelated background
  // activity while still catching a per-symlink leak.
  expect(after - before).toBeLessThan(N / 2);
});

// Junctions are the one link type Windows lets unprivileged processes create, so
// node_modules trees from npm/pnpm/bun contain them. cpSync must copy them as
// links (Node's dereference:false default), and creating the copied link must not
// require symlink privilege (junction fallback).
test.skipIf(!isWindows)("cpSync recursive copies a junction as a link to the original target", () => {
  using basename = tempDir("cp-junction", {
    "from/real/inner.txt": "inner",
  });
  fs.symlinkSync(join(String(basename), "from", "real"), join(String(basename), "from", "junction"), "junction");

  fs.cpSync(join(String(basename), "from"), join(String(basename), "result"), { recursive: true });

  const copied = join(String(basename), "result", "junction");
  expect(fs.lstatSync(copied).isSymbolicLink()).toBe(true);
  // Pin the stored link target, not just that creation succeeded: a relative or
  // otherwise wrong target still produces a link that lstat reports as a symlink.
  const copiedTarget = fs.readlinkSync(copied);
  expect(isAbsolute(copiedTarget)).toBe(true);
  expect(fs.realpathSync(copiedTarget)).toBe(fs.realpathSync(join(String(basename), "from", "real")));
  expect(fs.realpathSync(copied)).toBe(fs.realpathSync(join(String(basename), "from", "real")));
  expect(fs.readFileSync(join(copied, "inner.txt"), "utf8")).toBe("inner");
});

// `GetFinalPathNameByHandleW(VOLUME_NAME_DOS)` spells targets on a network share as
// `\\?\UNC\server\share\...`. The copied link's target must come out as the absolute
// `\\server\share\...` form (libuv `fs__realpath_handle`), not a dangling relative path.
test.skipIf(!isWindows)("cpSync recursive copies a directory symlink to a UNC target as a working link", () => {
  using basename = tempDir("cp-unc-link", {
    "from/keep.txt": "keep",
    "real/inner.txt": "inner",
  });
  // Administrative-share spelling of `real`, like the "windows path handling"
  // suite in fs.test.ts relies on.
  const real = fs.realpathSync(join(String(basename), "real"));
  const uncReal = `\\\\localhost\\${real[0]}$\\${real.slice(3)}`;
  expect(fs.readFileSync(join(uncReal, "inner.txt"), "utf8")).toBe("inner");
  fs.symlinkSync(uncReal, join(String(basename), "from", "link"), "dir");

  fs.cpSync(join(String(basename), "from"), join(String(basename), "result"), { recursive: true });

  const copied = join(String(basename), "result", "link");
  expect(fs.lstatSync(copied).isSymbolicLink()).toBe(true);
  const copiedTarget = fs.readlinkSync(copied);
  expect(isAbsolute(copiedTarget)).toBe(true);
  expect(copiedTarget).toStartWith("\\\\");
  expect(fs.readFileSync(join(copied, "inner.txt"), "utf8")).toBe("inner");
});

// On Windows the OS path buffer is 32768 wide chars, which is impractical to exceed
// with on-disk directories, so this test targets POSIX where MAX_PATH_BYTES is small
// enough to reach via relative mkdir + chdir.
describe.skipIf(isWindows).each(["cp", "cpSync"] as const)(
  "fs.%s recursive returns ENAMETOOLONG instead of overflowing path buffer",
  which => {
    test(which, async () => {
      using dir = tempDir("cp-enametoolong", { s: {}, d: {} });
      const base = String(dir);
      const src = join(base, "s");
      const dst = join(base, "d");

      // Build a directory tree whose full path exceeds MAX_PATH_BYTES by creating each
      // level with a short relative path from a shell; the kernel never sees the whole
      // path so it never rejects it. We do this in /bin/sh rather than via process.chdir
      // so the test process's cwd is unaffected.
      //
      // The same tree is mirrored under dst so that on macOS — where both cpSyncInner and
      // _cpAsyncDirectory retry clonefile() at every recursion level — clonefile hits
      // EEXIST at every level and falls through to the manual iteration path containing
      // the bounds check (clonefile would otherwise clone the whole subtree at the vnode
      // level without ever building interior path strings).
      const seg = Buffer.alloc(200, "a").toString();
      for (const root of [src, dst]) {
        await using mktree = Bun.spawn({
          cmd: [
            "/bin/sh",
            "-c",
            `cd "$1" && i=0 && while [ $i -lt 64 ]; do mkdir "$2" && cd "$2" || exit 0; i=$((i+1)); done`,
            "sh",
            root,
            seg,
          ],
          env: bunEnv,
          stdout: "pipe",
          stderr: "pipe",
        });
        await mktree.exited;
      }

      // Run the cp in a subprocess: before the fix this corrupts the stack and segfaults.
      const script = `
        const fs = require("fs");
        const src = ${JSON.stringify(src)};
        const dst = ${JSON.stringify(dst)};
        const done = e => {
          if (e && e.code === "ENAMETOOLONG") {
            console.log("ENAMETOOLONG");
          } else if (e) {
            console.log("ERR:" + (e.code || e.message));
          } else {
            console.log("OK");
          }
        };
        if (${JSON.stringify(which)} === "cpSync") {
          try { fs.cpSync(src, dst, { recursive: true }); done(); } catch (e) { done(e); }
        } else {
          fs.promises.cp(src, dst, { recursive: true }).then(() => done(), done);
        }
      `;
      await using proc = Bun.spawn({
        cmd: [bunExe(), "-e", script],
        env: bunEnv,
        stdout: "pipe",
        stderr: "pipe",
      });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      expect(stderr).toBe("");
      expect(stdout.trim()).toBe("ENAMETOOLONG");
      expect(exitCode).toBe(0);
    });
  },
);

// fs.promises.cp recursive: when one SingleTask copy fails while siblings are
// still in flight on the thread pool, the parent AsyncCpTask must not be
// destroyed until every subtask has dropped its reference. Before the fix,
// the failing subtask enqueued runFromJSThread immediately and the JS thread
// freed the parent while other subtasks were still dereferencing it
// (heap-use-after-free under ASAN).
//
// POSIX-only: uses a pre-existing directory at the destination path of one
// file so that its SingleTask fails with EISDIR. This works even when running
// as root. On macOS the pre-existing dst/ makes clonefile() fail with EEXIST
// and fall through to the per-file SingleTask path being tested.
test.skipIf(!isPosix)(
  "fs.promises.cp recursive does not free parent task while subtasks are in flight after an error",
  async () => {
    const files: DirectoryTree = {};
    // Enough siblings so several SingleTasks are running on the thread pool
    // when the failing one errors.
    for (let i = 0; i < 32; i++) files[`src/f${i}.txt`] = "x";
    files["src/000-bad.txt"] = "x";
    // The destination for 000-bad.txt is a directory → copying into it fails.
    files["dst/000-bad.txt"] = { ".keep": "" };
    using dir = tempDir("cp-uaf", files);
    const base = String(dir);

    // Run the copy in a subprocess: before the fix this is a
    // heap-use-after-free that ASAN aborts on. The subprocess loops to make
    // the race reliable. It must reject with EISDIR each iteration and exit 0.
    const script = `
      const fs = require("fs");
      const path = require("path");
      const base = ${JSON.stringify(base)};
      const src = path.join(base, "src");
      const dst = path.join(base, "dst");
      (async () => {
        for (let i = 0; i < 20; i++) {
          try {
            await fs.promises.cp(src, dst, { recursive: true });
            console.log("UNEXPECTED-SUCCESS");
            process.exit(1);
          } catch (e) {
            if (e?.code !== "ERR_FS_CP_NON_DIR_TO_DIR") {
              console.log("UNEXPECTED-ERROR:" + (e?.code ?? e?.message));
              process.exit(1);
            }
          }
        }
        console.log("ok");
      })();
    `;
    await using proc = Bun.spawn({
      cmd: [bunExe(), "-e", script],
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect(stderr).toBe("");
    expect(stdout.trim()).toBe("ok");
    expect(exitCode).toBe(0);
  },
);

describe.concurrent("fs.promises.cp recursive rejects an empty destination with ENOENT", () => {
  test.each([
    ["src is a directory", `fs.mkdirSync("src");`],
    // Outside macOS, JavaScript copies directories itself, so `src` becomes one after its last check.
    [
      "src becomes a directory",
      `fs.writeFileSync("src", "x");
      proto.isFile = () => {
        proto.isFile = isFile;
        fs.rmSync("src");
        fs.mkdirSync("src");
        return true;
      };`,
    ],
  ])("%s", async (_, createSrc) => {
    using dir = tempDir("cp-empty-dest", { file: "x" });
    const script = `
      import fs from "node:fs";
      let proto = fs.lstatSync("file", { bigint: true });
      while (!Object.hasOwn(proto, "isFile")) proto = Object.getPrototypeOf(proto);
      const { isFile } = proto;
      const results = new Set();
      for (let i = 0; i < 20; i++) {
        await fs.promises.cp("file", "earlier");
        fs.rmSync("earlier");
        ${createSrc}
        results.add(await fs.promises.cp("src", "", { recursive: true }).then(() => "copied", err => err.code));
        fs.rmdirSync("src");
        results.add(fs.readdirSync(".").join());
        fs.rmSync("earlier", { recursive: true, force: true });
      }
      console.log(JSON.stringify([...results]));
    `;
    // The earlier path is in a buffer of the thread that copied to it.
    expect(await bunRun(["--cwd", String(dir), "-e", script], { UV_THREADPOOL_SIZE: "2" })).toSpawn(
      '["ENOENT","file"]',
    );
  });
});

describe.concurrent("relative paths start at the cwd of the process", () => {
  const eachCopy = `
    import fs from "node:fs";
    import path from "node:path";
    const copies = [
      (src, dest) => fs.cpSync(src, dest, { recursive: true }),
      (src, dest) => fs.cpSync(src, dest, { recursive: true, filter: () => true }),
      (src, dest) => fs.promises.cp(src, dest, { recursive: true }),
    ];
    async function eachCopy(src, dest) {
      for (const [index, copy] of copies.entries()) {
        try {
          await copy(src, dest + index);
          console.log("copied");
        } catch (error) {
          console.log(error.code);
        }
      }
    }`;

  test("when process.cwd is replaced", async () => {
    using dir = tempDir("cp-replaced-cwd", { "real/src/file": "x", "other/file": "x" });
    const script = `${eachCopy}
      const src = path.resolve("src");
      const other = path.resolve("..", "other");
      process.cwd = () => other;
      await eachCopy(src, "src/inner");
      await eachCopy("src", path.join(src, "inner"));
      console.log(fs.readdirSync(src).join());`;
    expect(await bunRun(["--cwd", join(String(dir), "real"), "-e", script])).toSpawn(
      [...Array(6).fill("ERR_FS_CP_EINVAL"), "file"].join("\n"),
    );
  });

  test("when path.normalize is replaced", async () => {
    using dir = tempDir("cp-replaced-normalize", { "src/inner/file": "x" });
    const script = `${eachCopy}
      path.normalize = () => "replaced";
      await eachCopy("src", "dest");
      console.log([0, 1, 2].map(index => fs.readdirSync("dest" + index + "/inner")).join());`;
    expect(await bunRun(["--cwd", String(dir), "-e", script])).toSpawn("copied\ncopied\ncopied\nfile,file,file");
  });

  test.skipIf(isWindows)("when the cwd is removed, absolute paths do not need it", async () => {
    using dir = tempDir("cp-removed-cwd", { "removed": {}, "kept/file": "x" });
    const script = `${eachCopy}
      const kept = path.join(path.dirname(fs.realpathSync(".")), "kept");
      fs.rmdirSync("../removed");
      await eachCopy(path.join(kept, "file"), path.join(kept, "copy"));`;
    expect(await bunRun(["--cwd", join(String(dir), "removed"), "-e", script])).toSpawn("copied\ncopied\ncopied");
  });

  test.skipIf(!isLinux)("when the cwd is removed, `..` is still its parent", async () => {
    using dir = tempDir("cp-removed-cwd-parent", { "removed": {}, "kept/file": "x" });
    const script = `${eachCopy}
      process.cwd = () => "/";
      fs.rmdirSync("../removed");
      await eachCopy("../kept/file", "../kept/copy");
      await eachCopy("../kept", "../kept/a/b");`;
    expect(await bunRun(["--cwd", join(String(dir), "removed"), "-e", script])).toSpawn(
      [...Array(3).fill("copied"), ...Array(3).fill("ERR_FS_CP_EINVAL")].join("\n"),
    );
  });

  // Where names are UTF-8, a lone surrogate is written as U+FFFD.
  test.skipIf(isWindows)("a lone surrogate names the same directory as U+FFFD", async () => {
    using dir = tempDir("cp-lone-surrogate", { "d\ufffd/file": "x" });
    const script = `${eachCopy}
      await eachCopy("d\\ud800", "d\\ufffd/a/b");
      console.log(fs.readdirSync("d\\ufffd").join());`;
    expect(await bunRun(["--cwd", String(dir), "-e", script])).toSpawn(
      [...Array(3).fill("ERR_FS_CP_EINVAL"), "file"].join("\n"),
    );
  });
});

// Windows has no device files.
describe.skipIf(isWindows)("a device is copied as an empty file", () => {
  const copies = {
    "fs.copyFileSync": fs.copyFileSync,
    "fs.promises.copyFile": fs.promises.copyFile,
    "fs.cpSync": fs.cpSync,
    "fs.promises.cp": fs.promises.cp,
  };

  // /dev/zero never ends.
  test.each(Object.keys(copies).flatMap(name => ["/dev/null", "/dev/zero"].map(device => [name, device])))(
    "%s from %s",
    async (name, device) => {
      using dir = tempDir("cp-device", { "existing.txt": "keep" });
      for (const dest of [join(String(dir), "existing.txt"), join(String(dir), "new.txt")]) {
        await copies[name](device, dest);
        const stat = fs.statSync(dest);
        expect({ isFile: stat.isFile(), size: stat.size }).toEqual({ isFile: true, size: 0 });
      }
    },
  );

  test("COPYFILE_EXCL keeps an existing file", () => {
    using dir = tempDir("cp-device-excl", { "existing.txt": "keep" });
    const dest = join(String(dir), "existing.txt");
    expect(() => fs.copyFileSync("/dev/null", dest, fs.constants.COPYFILE_EXCL)).toThrow(
      expect.objectContaining({ code: "EEXIST" }),
    );
    expect(fs.readFileSync(dest, "utf8")).toBe("keep");
  });

  // Only Linux is known to refuse to truncate a device.
  test.skipIf(!isLinux)("a device is not copied onto a device", () => {
    expect(() => fs.copyFileSync("/dev/zero", "/dev/null")).toThrow(expect.objectContaining({ code: "EINVAL" }));
  });

  // A block device is readable by root and a group only.
  const unreadable = (isWindows ? [] : fs.readdirSync("/dev")).find(name => {
    try {
      const stat = fs.statSync("/dev/" + name);
      return stat.isBlockDevice() && (fs.accessSync("/dev/" + name, fs.constants.R_OK), false);
    } catch (err: any) {
      return err.code === "EACCES" && err.syscall === "access";
    }
  });
  test.skipIf(!unreadable)("a device that can't be read is not copied", () => {
    using dir = tempDir("cp-device-unreadable", { "existing.txt": "keep" });
    const dest = join(String(dir), "existing.txt");
    expect(() => fs.copyFileSync("/dev/" + unreadable, dest)).toThrow(expect.objectContaining({ code: "EACCES" }));
    expect(fs.readFileSync(dest, "utf8")).toBe("keep");
  });

  test("a device is not copied onto a directory", () => {
    using dir = tempDir("cp-device-directory", {});
    expect(() => fs.copyFileSync("/dev/null", String(dir))).toThrow(expect.objectContaining({ code: "EISDIR" }));
  });
});

test.skipIf(!isLinux)("fs.cp and fs.copyFile create the destination with the source file's mode", async () => {
  using dir = tempDir("cp-dest-mode", {});
  const destNames = ["dest-copyFile.bin", "dest-cp.bin"];
  const src = join(String(dir), "src.bin");
  fs.writeFileSync(src, "", { mode: 0o600 });
  fs.truncateSync(src, 1 << 26);
  fs.chmodSync(src, 0o600);

  const modeAtCreation = new Map<string, string>();
  const { promise: allCreated, resolve: onAllCreated, reject: onWatchError } = Promise.withResolvers<void>();
  const watcher = fs.watch(String(dir), (_event, filename) => {
    if (typeof filename !== "string" || !filename.startsWith("dest-") || modeAtCreation.has(filename)) {
      return;
    }
    try {
      modeAtCreation.set(filename, (fs.statSync(join(String(dir), filename)).mode & 0o777).toString(8));
    } catch (err) {
      onWatchError(err);
      return;
    }
    if (modeAtCreation.size === destNames.length) {
      onAllCreated();
    }
  });
  using _watcher = { [Symbol.dispose]: () => watcher.close() };
  watcher.on("error", onWatchError);

  const script = `
    const fs = require("node:fs");
    process.umask(0o022);
    fs.copyFileSync("src.bin", "dest-copyFile.bin");
    fs.cpSync("src.bin", "dest-cp.bin");
  `;
  await using proc = Bun.spawn({
    cmd: [bunExe(), "-e", script],
    env: {
      ...bunEnv,
      BUN_CONFIG_DISABLE_ioctl_ficlonerange: "1",
      BUN_CONFIG_DISABLE_COPY_FILE_RANGE: "1",
    },
    cwd: String(dir),
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([
    proc.stdout.text(),
    proc.stderr.text(),
    proc.exited,
    allCreated,
  ]);
  const finalMode = (name: string) => (fs.statSync(join(String(dir), name)).mode & 0o777).toString(8);
  expect({
    atCreation: Object.fromEntries(modeAtCreation),
    final: Object.fromEntries(destNames.map(name => [name, finalMode(name)])),
  }).toEqual({
    atCreation: { "dest-copyFile.bin": "600", "dest-cp.bin": "600" },
    final: { "dest-copyFile.bin": "600", "dest-cp.bin": "600" },
  });
  expect(stdout).toBe("");
  expect(exitCode).toBe(0);
});

test("copies a file within a mounted virtual file system", async () => {
  const script = `const fs = require("fs");
    const { join } = require("path");
    const vfs = require("node:vfs").create();
    vfs.writeFileSync("/source", "text");
    const mount = vfs.mount();
    for (const [name, cp] of Object.entries({ sync: fs.cpSync, promise: fs.promises.cp, callback: require("util").promisify(fs.cp) })) {
      await cp(join(mount, "source"), join(mount, name));
      console.log(name, fs.readFileSync(join(mount, name), "utf8"));
    }`;
  expect(await bunRun(["--no-warnings", "--experimental-vfs", "-e", script])).toSpawn(
    "sync text\npromise text\ncallback text",
  );
});

test.skipIf(isWindows).each([
  ["missing", "ENOENT"],
  ["src", "ELOOP"],
])("fs.promises.cp does not replace a link with a broken one (to %s)", async (target, code) => {
  using dir = tempDir("cp-broken-link", { real: "" });
  const [src, dest, real] = ["src", "dest", "real"].map(name => join(String(dir), name));
  fs.symlinkSync(join(String(dir), target), src);
  fs.symlinkSync(real, dest);
  await expect(fs.promises.cp(src, dest, { force: true })).rejects.toMatchObject({ code });
  expect(fs.readlinkSync(dest)).toBe(real);
});

describe.skipIf(isWindows).each(impls)("%s to a new directory", (_, copy) => {
  test("keeps modes and resolves links at every depth", async () => {
    using dir = tempDir("cp-new-tree", { "from/a/b/c/f": "1", "from/a/d/f": "2", "from/e/f": "3", "from/g": {} });
    const modes = { "": 0o750, "a": 0o555, "a/b": 0o700, "a/b/c": 0o500, "a/d": 0o777, "e/f": 0o477, "g": 0o711 };
    fs.symlinkSync("../d/", `${dir}/from/a/b/link`);
    fs.symlinkSync("/missing/../target", `${dir}/from/e/link`);
    for (const name in modes) fs.chmodSync(`${dir}/from/${name}`, modes[name]);
    try {
      await copy(`${dir}/from`, `${dir}/to/`, { recursive: true });
      const modeOf = (name: string) => [name, fs.statSync(`${dir}/to/${name}`).mode & 0o777];
      expect(Object.fromEntries(Object.keys(modes).map(modeOf))).toEqual(modes);
      expect(["a/b/c", "a/d", "e"].map(name => fs.readFileSync(`${dir}/to/${name}/f`, "utf8")).join()).toBe("1,2,3");
      expect(fs.readlinkSync(`${dir}/to/a/b/link`)).toBe(`${dir}/from/a/d`);
      expect(fs.readlinkSync(`${dir}/to/e/link`)).toBe("/missing/../target");
    } finally {
      for (const name of ["from/a", "from/a/b/c", "to/a", "to/a/b/c"]) {
        if (fs.existsSync(`${dir}/${name}`)) fs.chmodSync(`${dir}/${name}`, 0o700);
      }
    }
  });

  test.skipIf(!isLinux)("copies a file whose name is not UTF-8", async () => {
    using dir = tempDir("cp-new-tree", { from: {} });
    const fileIn = (name: string) => Buffer.concat([Buffer.from(`${dir}/${name}/`), Buffer.of(0xff)]);
    fs.writeFileSync(fileIn("from"), "a");
    await copy(`${dir}/from`, `${dir}/to`, { recursive: true });
    expect(fs.readFileSync(fileIn("to"), "utf8")).toBe("a");
  });
});

test.skipIf(!isLinux)("a copy to a new directory resolves links when the cwd is deleted", async () => {
  using dir = tempDir("cp-no-cwd", { "from/file": "a", "cwd": {} });
  fs.symlinkSync("file", `${dir}/from/link`);
  const script = `
    const fs = require("fs"), dir = process.argv[1];
    fs.rmdirSync(dir + "/cwd");
    fs.cpSync(dir + "/from", dir + "/sync", { recursive: true });
    fs.promises.cp(dir + "/from", dir + "/async", { recursive: true });`;
  await using proc = Bun.spawn({
    cmd: [bunExe(), "-e", script, String(dir)],
    cwd: `${dir}/cwd`,
    env: bunEnv,
    stderr: "pipe",
  });
  const [stderr, exitCode] = await Promise.all([proc.stderr.text(), proc.exited]);
  expect({ stderr, exitCode }).toEqual({ stderr: "", exitCode: 0 });
  expect(fs.readlinkSync(`${dir}/sync/link`)).toBe(`${dir}/from/file`);
  expect(fs.readlinkSync(`${dir}/async/link`)).toBe(`${dir}/from/file`);
});

describe.skipIf(isWindows)("cpSync with dereference, over a link to the same file", () => {
  test.each([
    ["replaces the link", "../file", {}, false],
    ["replaces the link that the source leads through", "../to/link", {}, false],
    ["replaces the link that a filter accepts", "../file", { filter: () => true }, false],
    ["keeps the link that a filter rejects", "../file", { filter: (src: string) => !src.endsWith("link") }, true],
    ["keeps the link without force", "../file", { force: false }, true],
  ])("%s", (_, target, options, staysLink) => {
    using dir = tempDir("cp-dereference", { file: "a", from: {}, to: {} });
    fs.symlinkSync(target, `${dir}/from/link`);
    fs.symlinkSync("../file", `${dir}/to/link`);
    fs.cpSync(`${dir}/from`, `${dir}/to`, { recursive: true, dereference: true, ...options });
    expect(fs.lstatSync(`${dir}/to/link`).isSymbolicLink()).toBe(staysLink);
    expect(["file", "to/link"].map(name => fs.readFileSync(`${dir}/${name}`, "utf8"))).toEqual(["a", "a"]);
  });

  test("never replaces that file itself", () => {
    using dir = tempDir("cp-dereference", { "from": {}, "to/file": "a" });
    fs.symlinkSync("../to/file", `${dir}/from/file`);
    expect(() => fs.cpSync(`${dir}/from`, `${dir}/to`, { recursive: true, dereference: true })).toThrow(
      expect.objectContaining({ code: "ERR_FS_CP_EINVAL" }),
    );
    expect(fs.readFileSync(`${dir}/to/file`, "utf8")).toBe("a");
  });
});

test.skipIf(isWindows).each([
  ["file/x", false, "lstat"],
  ["file/x", true, "stat"],
  ["link", true, "stat"],
])("cpSync to %s, which is below a file, with dereference: %p", (name, dereference, syscall) => {
  using dir = tempDir("cp-below-file", { source: "a", file: "b" });
  fs.symlinkSync("file/x", join(String(dir), "link"));
  const path = join(String(dir), name);
  expect(() => fs.cpSync(join(String(dir), "source"), path, { dereference })).toThrow(
    expect.objectContaining({ code: "ENOTDIR", syscall, path }),
  );
});

test.skipIf(isWindows)("cpSync with dereference reports a nested link that leads below a file", () => {
  using dir = tempDir("cp-below-file", { "from/link": "a", "to/file": "b" });
  const path = `${dir}/to/link`;
  fs.symlinkSync("file/x", path);
  expect(() => fs.cpSync(`${dir}/from`, `${dir}/to`, { recursive: true, dereference: true })).toThrow(
    expect.objectContaining({ code: "ENOTDIR", syscall: "stat", path }),
  );
});

const canMount =
  isLinux &&
  Bun.which("unshare") !== null &&
  Bun.spawnSync(["unshare", "-Urm", "mount", "--bind", "/dev/null", import.meta.path]).success;

describe.each(["cpSync", "promises.cp"])("%s to a new directory", method => {
  test.concurrent.skipIf(!canMount).each([
    ["fifo", "ERR_FS_CP_FIFO_PIPE"],
    ["socket", "ERR_FS_CP_SOCKET"],
    ["/dev/null", '""'],
    ["other", '"b"'],
  ])("with %s mounted over a file", async (mounted, expected) => {
    using dir = tempDir("cp-mount", { "from/file": "a", "other": "b" });
    mkfifo(`${dir}/fifo`, 0o666);
    using _listener = Bun.listen({ unix: `${dir}/socket`, socket: { data() {} } });
    const script = `
      try {
        await fs.${method}("from", "to", { recursive: true });
        console.log(JSON.stringify(fs.readFileSync("to/file", "utf8")));
      } catch (error) {
        console.log(error.code);
      }
    `;
    const shell = `mount --bind ${mounted} from/file && exec "$@"`;
    await using proc = Bun.spawn({
      cmd: ["unshare", "-Urm", "sh", "-c", shell, "sh", bunExe(), "-e", script],
      env: bunEnv,
      cwd: String(dir),
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout, stderr, exitCode }).toEqual({ stdout: expected + "\n", stderr: "", exitCode: 0 });
  });
});
