import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "bun:test";
import { bunExe, dtUnknownReaddir, isWindows, tempDir } from "harness";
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

// node's Dir recurses only where dirent.isDirectory() is true, so a symlink to
// a directory is listed and not entered. Recursive fs.readdir enters it.
describe("recursive opendir and symlinks to directories", () => {
  function makeTree(prefix: string) {
    const dir = tempDir(prefix, {
      "root/inside.txt": "x",
      "root/sub/a.txt": "x",
      "outside/secret.txt": "x",
      "follow/inside.txt": "x",
    });
    const base = String(dir);
    const root = path.join(base, "root");
    // On Windows a junction is a link to a directory that needs no privilege. Elsewhere the type is ignored.
    fs.symlinkSync(path.join(base, "outside"), path.join(root, "link"), "junction");
    fs.symlinkSync(root, path.join(root, "sub", "up"), "junction"); // a cycle
    fs.symlinkSync(root, path.join(base, "rootlink"), "junction");
    fs.symlinkSync(path.join(base, "outside"), path.join(base, "follow", "link"), "junction");
    if (!isWindows) {
      fs.symlinkSync("self", path.join(root, "self"));
      fs.symlinkSync("missing", path.join(root, "dangling"));
      fs.symlinkSync("inside.txt", path.join(root, "filelink"));
    }
    return {
      root,
      rootLink: path.join(base, "rootlink"),
      // No cycle below this one, so a walk that enters symlinks ends.
      follow: path.join(base, "follow"),
      [Symbol.dispose]: () => dir[Symbol.dispose](),
    };
  }
  const expected = isWindows
    ? ["inside.txt", "link", "sub", "sub/a.txt", "sub/up"]
    : ["dangling", "filelink", "inside.txt", "link", "self", "sub", "sub/a.txt", "sub/up"];

  // With `encoding: "buffer"` an entry is a Buffer of the path below the root.
  const relative = (root: string) => (entry: fs.Dirent | Buffer) =>
    (Buffer.isBuffer(entry)
      ? entry.toString()
      : path.relative(root, path.join(entry.parentPath, entry.name))
    ).replaceAll("\\", "/");

  const openers: Record<string, (root: string, options: fs.OpenDirOptions) => Promise<fs.Dir>> = {
    "opendirSync": async (root, options) => fs.opendirSync(root, options),
    "opendir": (root, options) =>
      new Promise((resolve, reject) => fs.opendir(root, options, (err, dir) => (err ? reject(err) : resolve(dir)))),
    "promises.opendir": (root, options) => fs.promises.opendir(root, options),
    "new Dir": async (root, options) => new (fs.Dir as any)(1, root, options),
  };
  const readers: Record<string, (dir: fs.Dir) => Promise<(fs.Dirent | Buffer)[]>> = {
    "readSync": async dir => {
      const entries: fs.Dirent[] = [];
      for (let entry; (entry = dir.readSync());) entries.push(entry);
      dir.closeSync();
      return entries;
    },
    "read()": async dir => {
      const entries: fs.Dirent[] = [];
      for (let entry; (entry = await dir.read());) entries.push(entry);
      await dir.close();
      return entries;
    },
    "read(cb)": async dir => {
      const entries: fs.Dirent[] = [];
      for (;;) {
        const { promise, resolve, reject } = Promise.withResolvers<fs.Dirent | null>();
        dir.read((err, entry) => (err ? reject(err) : resolve(entry)));
        const entry = await promise;
        if (!entry) break;
        entries.push(entry);
      }
      dir.closeSync();
      return entries;
    },
    "for await": async dir => {
      const entries: fs.Dirent[] = [];
      for await (const entry of dir) entries.push(entry);
      return entries;
    },
  };

  async function walkEveryForm(root: string, options: fs.OpenDirOptions) {
    const found: Record<string, string[] | string> = {};
    for (const [openName, open] of Object.entries(openers)) {
      for (const [readName, read] of Object.entries(readers)) {
        found[`${openName} + ${readName}`] = await open(root, options)
          .then(read)
          .then(
            entries => entries.map(relative(root)).sort(),
            err => String(err?.code ?? err),
          );
      }
    }
    return found;
  }
  const everyForm = (value: string[]) =>
    Object.fromEntries(
      Object.keys(openers).flatMap(openName =>
        Object.keys(readers).map(readName => [`${openName} + ${readName}`, value]),
      ),
    );

  it("lists a symlink to a directory and does not enter it", async () => {
    using tree = makeTree("opendir-recursive-symlink");
    expect(await walkEveryForm(tree.root, { recursive: true })).toEqual(everyForm(expected));
  });

  // This pins the walk alone, not the shape of an entry. Bun returns a Buffer of each path here. node returns Dirents
  // with Buffer names and throws ERR_INVALID_ARG_TYPE at the first subdirectory (path.join of a Buffer in its Dir).
  it("does the same with `encoding: 'buffer'`", async () => {
    using tree = makeTree("opendir-recursive-symlink-buffer");
    expect(await walkEveryForm(tree.root, { recursive: true, encoding: "buffer" })).toEqual(everyForm(expected));
  });

  it("reports the symlink as a symlink", () => {
    using tree = makeTree("opendir-recursive-symlink-type");
    using dir = fs.opendirSync(tree.root, { recursive: true });
    const types: Record<string, string> = {};
    for (let entry; (entry = dir.readSync());) {
      if (entry.isSymbolicLink()) types[relative(tree.root)(entry)] = entry.isDirectory() ? "directory" : "symlink";
    }
    expect(types).toEqual(
      isWindows
        ? { "link": "symlink", "sub/up": "symlink" }
        : { "dangling": "symlink", "filelink": "symlink", "link": "symlink", "self": "symlink", "sub/up": "symlink" },
    );
  });

  it("read() and readSync() on one Dir walk by the same rule", async () => {
    using tree = makeTree("opendir-recursive-symlink-mixed");
    const found: Record<string, string[]> = {};
    {
      const dir = fs.opendirSync(tree.root, { recursive: true });
      const entries = [(await dir.read())!];
      for (let entry; (entry = dir.readSync());) entries.push(entry);
      dir.closeSync();
      found["read() first"] = entries.map(relative(tree.root)).sort();
    }
    {
      const dir = fs.opendirSync(tree.root, { recursive: true });
      const entries = [dir.readSync()!];
      for (let entry; (entry = await dir.read());) entries.push(entry);
      await dir.close();
      found["readSync() first"] = entries.map(relative(tree.root)).sort();
    }
    expect(found).toEqual({ "read() first": expected, "readSync() first": expected });
  });

  // Windows: the thread-pool walker opens the root with `no_follow` (`readdir_open` in node_fs.rs), which opens the
  // junction and not its target. The sync walker opens the target, so the read forms differ there.
  it.skipIf(isWindows)("enters a root that is a symlink to a directory", async () => {
    using tree = makeTree("opendir-recursive-symlink-root");
    expect(await walkEveryForm(tree.rootLink, { recursive: true })).toEqual(everyForm(expected));
  });

  it("without `recursive` lists the directory alone", async () => {
    using tree = makeTree("opendir-symlink-flat");
    expect(await walkEveryForm(tree.root, {})).toEqual(everyForm(expected.filter(name => !name.includes("/"))));
  });

  // Where readdir reports no entry types the walker asks lstat for the kind of each entry.
  describe.skipIf(!dtUnknownReaddir.available)("on a filesystem whose readdir reports DT_UNKNOWN", () => {
    let env: NodeJS.Dict<string>;
    // Compiles the shim.
    beforeAll(async () => {
      env = await dtUnknownReaddir.env();
    }, 30_000);

    it("lists a symlink to a directory and does not enter it", async () => {
      using tree = makeTree("opendir-recursive-symlink-dt-unknown");
      await using proc = Bun.spawn({
        cmd: [
          bunExe(),
          "-e",
          `
            const fs = require("fs");
            const path = require("path");
            const [root, follow] = process.argv.slice(1);
            const below = from => entry => path.relative(from, path.join(entry.parentPath, entry.name));
            const viaReadSync = [];
            const dir = fs.opendirSync(root, { recursive: true });
            for (let entry; (entry = dir.readSync()); ) viaReadSync.push(entry);
            dir.closeSync();
            const viaIterator = [];
            for await (const entry of await fs.promises.opendir(root, { recursive: true })) viaIterator.push(entry);
            console.log(JSON.stringify({
              "readSync": viaReadSync.map(below(root)).sort(),
              "for await": viaIterator.map(below(root)).sort(),
              "readdirSync": fs.readdirSync(follow, { recursive: true }).sort(),
              "promises.readdir": (await fs.promises.readdir(follow, { recursive: true })).sort(),
            }));
          `,
          tree.root,
          tree.follow,
        ],
        env,
        stdout: "pipe",
        stderr: "pipe",
      });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      expect(stderr).toContain(dtUnknownReaddir.marker);
      const followed = ["inside.txt", "link", "link/secret.txt"];
      expect({ result: JSON.parse(stdout || "null"), exitCode }).toEqual({
        result: { "readSync": expected, "for await": expected, "readdirSync": followed, "promises.readdir": followed },
        exitCode: 0,
      });
    });
  });
});
