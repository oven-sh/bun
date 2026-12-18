import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "bun:test";
import { bunEnv, bunExe, isLinux, isWindows, tempDir } from "harness";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

function noop() {}
describe("fs.opendir", () => {
  // TODO: validatePath
  // it.each([1, 0, null, undefined, function foo() {}, Symbol.for("foo")])(
  //   "throws if the path is not a string: %p",
  //   (path: any) => {
  //     expect(() => fs.opendir(path, noop)).toThrow(/The "path" argument must be of type string/);
  //   },
  // );

  it("throws if callback is not provided", () => {
    // @ts-expect-error
    expect(() => fs.opendir("foo")).toThrow(/The "callback" argument must be of type function/);
  });

  it("opendirSync on a file throws ENOTDIR with libuv's platform errno", () => {
    const file = path.join(os.tmpdir(), "opendir-enotdir-" + String(Math.random() * 100).substring(0, 6) + ".txt");
    fs.writeFileSync(file, "not a directory");
    try {
      let err: any;
      try {
        fs.opendirSync(file);
      } catch (e) {
        err = e;
      }
      expect(err?.code).toBe("ENOTDIR");
      expect(err?.errno).toBe(process.platform === "win32" ? -4052 : -20);
      expect(err?.syscall).toBe("opendir");
    } finally {
      fs.rmSync(file, { force: true });
    }
  });

  // As in node, the type of the options and the encoding are checked before the directory is opened, and `bufferSize`
  // after it: that one alone loses to what the open reports.
  it("opendirSync checks `bufferSize` after the open, and the other options before it", () => {
    using root = tempDir("opendir-options-order", {});
    const missing = path.join(String(root), "missing");
    const open = (options: unknown) => () => fs.opendirSync(missing, options as fs.OpenDirOptions);
    expect(open(42)).toThrow(expect.objectContaining({ code: "ERR_INVALID_ARG_TYPE" }));
    expect(open("bogus")).toThrow(expect.objectContaining({ code: "ERR_INVALID_ARG_VALUE" }));
    expect(open({ encoding: "bogus" })).toThrow(expect.objectContaining({ code: "ERR_INVALID_ARG_VALUE" }));
    expect(open({ bufferSize: -1 })).toThrow(expect.objectContaining({ code: "ENOENT", syscall: "opendir" }));
  });

  // `recursive` is checked as `fs.readdir` checks it, and when the Dir is read. Node takes what is truthy:
  // https://github.com/nodejs/node/blob/v26.3.0/lib/internal/fs/dir.js#L135
  it.each([1, 0, "yes", "", null, {}])("refuses a `recursive` of %p at each read, not at the open", async recursive => {
    using root = tempDir("opendir-recursive-type", { "top.txt": "", sub: { "inner.txt": "" } });
    const options = { recursive } as unknown as fs.OpenDirOptions;
    const refused = expect.objectContaining({
      name: "TypeError",
      code: "ERR_INVALID_ARG_TYPE",
      message: `The "recursive" property must be of type boolean, got ${typeof recursive}`,
    });
    using dir = fs.opendirSync(String(root), options);
    expect(() => dir.readSync()).toThrow(refused);
    await expect(dir.read()).rejects.toEqual(refused);
    const { promise, resolve } = Promise.withResolvers<unknown>();
    dir.read(resolve);
    expect(await promise).toEqual(refused);
    // The handle has what each refused read took from it: this is not ERR_DIR_CONCURRENT_OPERATION.
    expect(() => dir.readSync()).toThrow(refused);
    await using iterated = await fs.promises.opendir(String(root), options);
    await expect(Array.fromAsync(iterated)).rejects.toEqual(refused);
  });
});

describe("fs.Dir", () => {
  describe("given an empty temp directory", () => {
    let dirname: string;

    beforeAll(() => {
      const name = "dir-sync.test." + String(Math.random() * 100).substring(0, 6);
      dirname = path.join(os.tmpdir(), name);
      fs.mkdirSync(dirname);
    });

    afterAll(() => {
      fs.rmSync(dirname, { recursive: true, force: true });
    });

    describe("when an empty directory is opened", () => {
      let dir: fs.Dir;

      beforeEach(() => {
        dir = fs.opendirSync(dirname);
      });

      afterEach(() => {
        try {
          dir.closeSync();
        } catch {
          /* suppress */
        }
      });

      it("returns a Dir instance", () => {
        expect(dir).toBeDefined();
        expect(dir).toBeInstanceOf(fs.Dir);
      });

      describe("reading from the directory", () => {
        it.each([0, 1, false, "foo", {}])("throws if passed a non-function callback (%p)", badCb => {
          expect(() => dir.read(badCb as any)).toThrow(/The "callback" argument must be of type function/);
        });

        it("it can be read synchronously, even though no entries exist", () => {
          for (let i = 0; i < 5; i++) {
            const actual = dir.readSync();
            expect(actual).toBeNull();
          }
        });

        it("can be read asynchronously, even though no entries exist", async () => {
          const actual = await dir.read();
          expect(actual).toBeNull();
        });

        it("can be read asynchronously with callbacks, even though no entries exist", async () => {
          const actual = await new Promise((resolve, reject) => {
            dir.read((err, ent) => {
              if (err) reject(err);
              else resolve(ent);
            });
          });
          expect(actual).toBeNull();
        });
      }); // </reading from the directory>

      it("can be closed asynchronously", async () => {
        const actual = await dir.close();
        expect(actual).toBeUndefined();
      });

      it("can be closed asynchronously with callbacks", async () => {
        const actual = await new Promise<void>((resolve, reject) => {
          dir.close(err => {
            if (err) reject(err);
            else resolve();
          });
        });
        expect(actual).toBeUndefined();
      });

      it("can be closed synchronously", () => {
        expect(dir.closeSync()).toBeUndefined();
      });

      describe("when closed", () => {
        beforeEach(async () => {
          await dir.close();
        });

        it('attempts to close again will throw "Directory handle was closed"', () => {
          expect(() => dir.closeSync()).toThrow("Directory handle was closed");
          expect(() => dir.close()).toThrow("Directory handle was closed");
        });

        it("attempts to read will throw", () => {
          expect(() => dir.readSync()).toThrow("Directory handle was closed");
          expect(() => dir.read()).toThrow("Directory handle was closed");
        });
      }); // </when closed>
    }); // </when an empty directory is opened>
  }); // </given an empty temp directory>
}); // </fs.Dir>

describe("fs.opendir async validation", () => {
  it("does not invoke the callback synchronously", async () => {
    const dirname = path.join(os.tmpdir(), "opendir-async-" + String(Math.random() * 100).substring(0, 6));
    fs.mkdirSync(dirname);
    try {
      let sync = true;
      const { promise, resolve } = Promise.withResolvers<boolean>();
      fs.opendir(dirname, (err, dir) => {
        resolve(sync);
        dir?.close(() => {});
      });
      sync = false;
      expect(await promise).toBe(false);
    } finally {
      fs.rmSync(dirname, { recursive: true, force: true });
    }
  });

  it("reports ENOTDIR through the callback, not a synchronous throw", async () => {
    const file = path.join(os.tmpdir(), "opendir-async-file-" + String(Math.random() * 100).substring(0, 6));
    fs.writeFileSync(file, "x");
    try {
      const { promise, resolve } = Promise.withResolvers<any>();
      fs.opendir(file, err => resolve(err));
      const err = await promise;
      expect(err?.code).toBe("ENOTDIR");
      expect(err?.syscall).toBe("opendir");
    } finally {
      fs.rmSync(file, { force: true });
    }
  });
});

describe("opendirSync string encoding shorthand", () => {
  it("validates a string options argument as an encoding", () => {
    const dirname = path.join(os.tmpdir(), "opendir-enc-" + String(Math.random() * 100).substring(0, 6));
    fs.mkdirSync(dirname);
    try {
      // an invalid encoding passed as the shorthand is validated like node
      // @ts-expect-error
      expect(() => fs.opendirSync(dirname, "nope")).toThrow(expect.objectContaining({ code: "ERR_INVALID_ARG_VALUE" }));
    } finally {
      fs.rmSync(dirname, { recursive: true, force: true });
    }
  });

  // On Windows the native readdir always emits UTF-8 names (a pre-existing
  // gap: fs.readdirSync ignores the encoding option there too), so the
  // byte-reinterpretation is only observable on POSIX.
  it.skipIf(process.platform === "win32")("applies the encoding to entry names", () => {
    const dirname = path.join(os.tmpdir(), "opendir-enc-" + String(Math.random() * 100).substring(0, 6));
    fs.mkdirSync(dirname);
    // latin1 makes the shorthand observable: the utf8 bytes of the name are
    // reinterpreted per-byte. (encoding: "buffer" dirents are a pre-existing
    // native readdir gap unrelated to the shorthand.)
    fs.writeFileSync(path.join(dirname, "na\u00efve.txt"), "x");
    try {
      const dir = fs.opendirSync(dirname, "latin1" as any);
      const entry = dir.readSync();
      expect(entry?.name).toBe(Buffer.from("na\u00efve.txt", "utf8").toString("latin1"));
      dir.closeSync();
    } finally {
      fs.rmSync(dirname, { recursive: true, force: true });
    }
  });
});

// Node's Dir implements Symbol.dispose / Symbol.asyncDispose so it composes
// with `using` / `await using`. Disposing an already-closed Dir is a no-op.
describe("Dir explicit resource management", () => {
  let dirname: string;
  beforeEach(() => {
    dirname = path.join(os.tmpdir(), "opendir-dispose-" + String(Math.random() * 100).substring(0, 6));
    fs.mkdirSync(dirname);
    fs.writeFileSync(path.join(dirname, "entry.txt"), "x");
  });
  afterEach(() => {
    fs.rmSync(dirname, { recursive: true, force: true });
  });

  it("`using` closes the directory at scope exit", () => {
    let dir!: fs.Dir;
    {
      using d = fs.opendirSync(dirname);
      dir = d;
      expect(d.readSync()?.name).toBe("entry.txt");
    }
    expect(() => dir.readSync()).toThrow(expect.objectContaining({ code: "ERR_DIR_CLOSED" }));
  });

  it("`await using` closes the directory at scope exit", async () => {
    let dir!: fs.Dir;
    {
      await using d = await fs.promises.opendir(dirname);
      dir = d;
    }
    expect(() => dir.readSync()).toThrow(expect.objectContaining({ code: "ERR_DIR_CLOSED" }));
  });

  it("disposing an already-closed Dir does not throw", async () => {
    const dir = fs.opendirSync(dirname);
    dir.closeSync();
    expect(() => dir[Symbol.dispose]()).not.toThrow();
    await expect(dir[Symbol.asyncDispose]()).resolves.toBeUndefined();
  });
});

// As in node, `opendir` opens the directory and the Dir owns that handle. What happens to the path
// afterwards does not change what the Dir reads.
describe("a Dir reads the directory that opendir opened", () => {
  const fixture = path.join(import.meta.dir, "dir-opened-directory-fixture.ts");

  /** One case of the fixture, in a process of its own. */
  async function runCase(name: string, root: string, ...flags: string[]) {
    await using proc = Bun.spawn({
      cmd: [bunExe(), ...flags, fixture, name, root],
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    let result: unknown;
    try {
      result = JSON.parse(stdout);
    } catch {
      result = { stdout, stderr };
    }
    return { result, exitCode };
  }

  const opens: [string, (target: fs.PathLike, options?: fs.OpenDirOptions) => Promise<fs.Dir>][] = [
    ["opendirSync", async (target, options) => fs.opendirSync(target, options)],
    [
      "opendir(cb)",
      (target, options) =>
        new Promise((resolve, reject) =>
          fs.opendir(target, options!, (err, dir) => (err ? reject(err) : resolve(dir))),
        ),
    ],
    ["promises.opendir", (target, options) => fs.promises.opendir(target, options)],
  ];

  const names = async (dir: fs.Dir) => {
    const found: string[] = [];
    for await (const entry of dir) found.push(entry.name);
    return found.sort();
  };

  it.concurrent("when the working directory changes after the open", async () => {
    using dir = tempDir("dir-chdir", { a: { sub: { "in-a.txt": "" } }, b: { sub: { "in-b.txt": "" } } });
    const { result, exitCode } = await runCase("chdir", String(dir));
    expect(result).toEqual({
      "opendirSync, readSync": "in-a.txt",
      "opendirSync, read()": "in-a.txt",
      "opendirSync, read(cb)": "in-a.txt",
      "opendirSync, for await": "in-a.txt",
      "opendir(cb), readSync": "in-a.txt",
      "opendir(cb), read()": "in-a.txt",
      "opendir(cb), read(cb)": "in-a.txt",
      "opendir(cb), for await": "in-a.txt",
      "promises.opendir, readSync": "in-a.txt",
      "promises.opendir, read()": "in-a.txt",
      "promises.opendir, read(cb)": "in-a.txt",
      "promises.opendir, for await": "in-a.txt",
    });
    expect(exitCode).toBe(0);
  });

  // node opens a folder of a recursive Dir by its path when the entry of the folder is read, and fails
  // here with ENOENT. The walk of a recursive Dir starts at the directory that was opened.
  it.concurrent("with `recursive`, when the working directory changes after the open", async () => {
    using dir = tempDir("dir-chdir-recursive", {
      a: { sub: { "in-a.txt": "", deep: { "deep-a.txt": "" } } },
      b: { sub: { "in-b.txt": "" } },
    });
    const { result, exitCode } = await runCase("chdir-recursive", String(dir));
    const tree = ["sub/deep", "sub/deep/deep-a.txt", "sub/in-a.txt"];
    expect(result).toEqual({
      "opendirSync, readSync": tree,
      "opendirSync, for await": tree,
      "opendir(cb), readSync": tree,
      "opendir(cb), for await": tree,
      "promises.opendir, readSync": tree,
      "promises.opendir, for await": tree,
    });
    expect(exitCode).toBe(0);
  });

  describe.each(opens)("%s", (_, open) => {
    it.concurrent("when the directory is renamed and another one is made at its path", async () => {
      using root = tempDir("dir-renamed", { d: { "old.txt": "" } });
      const target = path.join(String(root), "d");
      const dir = await open(target);
      fs.renameSync(target, path.join(String(root), "moved"));
      fs.mkdirSync(target);
      fs.writeFileSync(path.join(target, "new.txt"), "");
      expect(await names(dir)).toEqual(["old.txt"]);
    });

    // An open directory cannot be removed on Windows.
    it.skipIf(isWindows).concurrent("when the directory is removed, it has no entries", async () => {
      using root = tempDir("dir-removed", { d: { "old.txt": "" } });
      const target = path.join(String(root), "d");
      const dir = await open(target);
      fs.rmSync(target, { recursive: true });
      expect(await names(dir)).toEqual([]);
    });

    // With `recursive`, `readSync` walks the tree below the directory and `read` has the thread pool walk it.
    it.skipIf(isWindows).concurrent("with `recursive`, when the directory is removed, it has no entries", async () => {
      using root = tempDir("dir-removed-recursive", { d: { "old.txt": "", nested: { "inner.txt": "" } } });
      const target = path.join(String(root), "d");
      const sync = await open(target, { recursive: true });
      const iterated = await open(target, { recursive: true });
      fs.rmSync(target, { recursive: true });
      expect(sync.readSync()).toBeNull();
      sync.closeSync();
      expect(await names(iterated)).toEqual([]);
    });

    it.concurrent("when the bytes of a Buffer path change after the call", async () => {
      using root = tempDir("dir-buffer-path", { aa: { "in-aa.txt": "" }, bb: { "in-bb.txt": "" } });
      const target = Buffer.from(path.join(String(root), "aa"));
      const opening = open(target);
      target.write("bb", target.length - 2);
      const dir = await opening;
      expect(await names(dir)).toEqual(["in-aa.txt"]);
    });

    it.concurrent("with the options it was opened with", async () => {
      using root = tempDir("dir-options", { "old.txt": "", nested: { "inner.txt": "" } });
      const options: fs.OpenDirOptions = { encoding: "utf8", recursive: false };
      const dir = await open(String(root), options);
      options.encoding = "hex";
      options.recursive = true;
      expect(await names(dir)).toEqual(["nested", "old.txt"]);
    });
  });

  // What is read of a directory is the entries of one read of the operating system, not the whole directory.
  it.skipIf(!isLinux)("reads a part of the directory at a time", () => {
    const tree: Record<string, string> = {};
    // Names this long leave room for fewer than 40 entries in one read of the operating system.
    for (let i = 0; i < 200; i++) tree[Buffer.alloc(200, "f").toString() + i] = "";
    using root = tempDir("dir-bounded", tree);
    const dir = fs.opendirSync(String(root));
    expect(dir.readSync()).not.toBeNull();
    for (const name of Object.keys(tree)) fs.unlinkSync(path.join(String(root), name));
    let afterFirst = 0;
    while (dir.readSync() !== null) afterFirst++;
    dir.closeSync();
    expect(afterFirst).toBeLessThan(100);
  });

  /** How many entries a Dir of 200 such names still gives after its first `read()`, once the directory is emptied. */
  async function readsAfterFirst(options?: fs.OpenDirOptions) {
    const tree: Record<string, string> = {};
    for (let i = 0; i < 200; i++) tree[Buffer.alloc(200, "f").toString() + i] = "";
    using root = tempDir("dir-bounded-read", tree);
    const dir = await fs.promises.opendir(String(root), options);
    expect(await dir.read()).not.toBeNull();
    for (const name of Object.keys(tree)) fs.unlinkSync(path.join(String(root), name));
    let afterFirst = 0;
    while ((await dir.read()) !== null) afterFirst++;
    await dir.close();
    return afterFirst;
  }

  // A read on the thread pool gives the entries of one read of the operating system, and the first of the next one.
  it.skipIf(!isLinux).concurrent("reads a part of the directory at a time on the thread pool", async () => {
    expect(await readsAfterFirst()).toBeLessThan(100);
  });

  // Behind the first four entries is the rest of one read of the operating system. Without a `bufferSize` the read
  // on the thread pool takes all of it, and about 70 entries follow the first.
  it.skipIf(!isLinux).concurrent("reads no more than `bufferSize` entries at a time on the thread pool", async () => {
    expect(await readsAfterFirst({ bufferSize: 4 })).toBeLessThan(50);
  });

  // With a `bufferSize` of 1 every read asks the handle of the Dir for its entry. What one read of the operating
  // system gave and a read did not take is there for the next one, whether the thread pool or the caller makes it.
  it.concurrent("goes on where the read before it stopped, on the thread pool or not", async () => {
    const tree: Record<string, string> = {};
    for (let i = 0; i < 200; i++) tree[Buffer.alloc(200, "f").toString() + i] = "";
    using root = tempDir("dir-read-by-read", { d: tree });
    const target = path.join(String(root), "d");
    await using dir = await fs.promises.opendir(target, { bufferSize: 1 });
    // The path names another directory from here on: the 200 names can only come from the handle.
    fs.renameSync(target, path.join(String(root), "moved"));
    fs.mkdirSync(target);
    fs.writeFileSync(path.join(target, "new.txt"), "");
    const seen: string[] = [];
    let entry: fs.Dirent | null;
    // Two reads on the thread pool, then two by the caller: each kind of read follows itself and the other.
    while ((entry = seen.length % 4 < 2 ? await dir.read() : dir.readSync()) !== null) seen.push(entry.name);
    expect(seen.sort()).toEqual(Object.keys(tree).sort());
  });

  // Without a `bufferSize`, a read on the thread pool gives what one read of the operating system gave, and stops
  // after 32 folders: a program that opens each folder as it gets one has no more than those open at once.
  // With a `bufferSize` it gives that many entries, as in node.
  it.skipIf(!isLinux).concurrent("asks the thread pool once for each read of the operating system", async () => {
    const files: Record<string, string> = {};
    const folders: Record<string, Record<string, string>> = {};
    for (let i = 0; i < 100; i++) files[`file-${i}.txt`] = "";
    for (let i = 0; i < 40; i++) folders[`folder-${i}`] = {};
    using root = tempDir("dir-pool-reads", { files, folders });
    const { result, exitCode } = await runCase("pool-reads", String(root), "--expose-internals");
    expect(result).toEqual({
      "files": { entries: 100, reads: 1 },
      "folders": { entries: 40, reads: 2 },
      // Four reads of 25, and the one that finds the end.
      "files, bufferSize 25": { entries: 100, reads: 5 },
      "folders, bufferSize 64": { entries: 40, reads: 1 },
    });
    expect(exitCode).toBe(0);
  });

  // A folder that is open holds a descriptor, and the thread pool opens folders faster than a program reads them.
  it.concurrent("has the thread pool open no more than 64 directories at a time", async () => {
    const folders: Record<string, Record<string, string>> = {};
    for (let i = 0; i < 300; i++) folders[`folder-${i}`] = {};
    using root = tempDir("dir-opens-at-once", folders);
    const { result, exitCode } = await runCase("opens-at-once", String(root), "--expose-internals");
    expect(result).toEqual({ opened: 300, mostAtOnce: 64, refused: "ERR_INVALID_ARG_VALUE", withABuffer: 1 });
    expect(exitCode).toBe(0);
  });

  // `copy` of fs-extra opens a folder for each entry that it reads and waits for none of them: a level of this tree
  // is 1,728 folders, and the process may have 256 descriptors.
  it.skipIf(isWindows).concurrent("opens every folder of a wide tree with few descriptors", async () => {
    const level = (below: () => object) => Object.fromEntries(Array.from({ length: 12 }, (_, i) => [`d${i}`, below()]));
    using root = tempDir("dir-fan-out", level(() => level(() => level(() => ({})))));
    await using proc = Bun.spawn({
      cmd: ["sh", "-c", 'ulimit -n 256 && exec "$0" "$@"', bunExe(), fixture, "fan-out", String(root)],
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout: stdout.trim(), stderr }).toEqual({ stdout: "1884", stderr: "" });
    expect(exitCode).toBe(0);
  });

  it.skipIf(!isLinux).concurrent("holds one descriptor from the open until the end of the directory", async () => {
    using root = tempDir("dir-descriptors", { "1.txt": "", "2.txt": "", "3.txt": "", nested: { "4.txt": "" } });
    const { result, exitCode } = await runCase("descriptors", String(root));
    expect(result).toEqual({
      "opendirSync": 1,
      "first readSync of bufferSize 1": 1,
      "readSync that returned null": 0,
      "closeSync": 0,
      "closeSync of a Dir that was never read": 0,
      "close() of a Dir that was read in part": 0,
      "promises.opendir": 1,
      "for await": 0,
      "recursive opendirSync": 1,
      "recursive readSync that returned null": 0,
      "recursive closeSync": 0,
    });
    expect(exitCode).toBe(0);
  });

  it.concurrent("closes a Dir that is collected while it is open, with node's warning", async () => {
    using root = tempDir("dir-collected", { "entry.txt": "" });
    const { result, exitCode } = await runCase("collected-while-open", String(root));
    expect(result).toEqual(new Array(4).fill("Warning: Closing directory handle on garbage collection"));
    expect(exitCode).toBe(0);
  });

  it.skipIf(!isLinux).concurrent("closes the Dirs that a terminated Worker had open", async () => {
    using root = tempDir("dir-worker", { "entry.txt": "" });
    const { result, exitCode } = await runCase("worker-terminated", String(root));
    expect(result).toEqual({ whileOpen: 8, afterTerminate: 0 });
    expect(exitCode).toBe(0);
  });

  // node gives the Dir whatever it is constructed with, and fails when the Dir uses it as a handle.
  it("does not use a number it is constructed with as a descriptor", () => {
    using root = tempDir("dir-foreign-handle", { "file.txt": "x" });
    const fd = fs.openSync(path.join(String(root), "file.txt"), "r");
    try {
      const dir = new fs.Dir(fd as any, String(root));
      expect(() => dir.readSync()).toThrow(TypeError);
      expect(() => dir.closeSync()).toThrow(TypeError);
      expect(fs.fstatSync(fd).isFile()).toBe(true);
    } finally {
      fs.closeSync(fd);
    }
  });

  it("reports a path that is too long as a failure of opendir", async () => {
    // Longer than a path can be on any platform.
    const tooLong = (isWindows ? "C:\\" : "/") + Buffer.alloc(isWindows ? 100_000 : 5_000, "a").toString();
    const expected = { code: "ENAMETOOLONG", syscall: "opendir", path: tooLong };
    expect(() => fs.opendirSync(tooLong)).toThrow(expect.objectContaining(expected));
    const { promise, resolve } = Promise.withResolvers<unknown>();
    fs.opendir(tooLong, resolve);
    expect(await promise).toEqual(expect.objectContaining(expected));
    await expect(fs.promises.opendir(tooLong)).rejects.toEqual(expect.objectContaining(expected));
  });

  it("is a data property of node:fs", () => {
    expect(Object.getOwnPropertyDescriptor(fs, "Dir")).toEqual({
      value: expect.any(Function),
      writable: true,
      enumerable: true,
      configurable: true,
    });
  });
});
