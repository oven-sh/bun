import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "bun:test";
import { isWindows, tempDir } from "harness";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

function noop() {}
describe("fs.opendir", () => {
  const pathTypeError = {
    code: "ERR_INVALID_ARG_TYPE",
    message: expect.stringContaining('The "path" argument must be of type string or an instance of Buffer or URL.'),
  };
  // The bytes of ".", so that a value which is accepted as a path opens the working directory.
  const dot = new TextEncoder().encode(".");
  const sharedDot = new Uint8Array(new SharedArrayBuffer(1));
  sharedDot.set(dot);

  it.each<[string, unknown]>([
    ["a number", 1],
    ["null", null],
    ["undefined", undefined],
    ["a plain object", {}],
    ["a function", function foo() {}],
    ["a symbol", Symbol.for("foo")],
    ["a String object", new String(".")],
    ["an instance of a String subclass", new (class extends String {})(".")],
    ["an ArrayBuffer", dot.buffer],
    ["a SharedArrayBuffer", sharedDot.buffer],
    ["a DataView", new DataView(dot.buffer)],
  ])("rejects %s as the path, as node does", async (_kind, value: any) => {
    expect(() => fs.opendirSync(value)).toThrow(expect.objectContaining(pathTypeError));
    expect(() => fs.opendir(value, noop)).toThrow(expect.objectContaining(pathTypeError));
    await expect(fs.promises.opendir(value)).rejects.toMatchObject(pathTypeError);
  });

  it("checks the path before the options, as node does", () => {
    expect(() => fs.opendirSync(1 as any, "not-an-encoding" as any)).toThrow(expect.objectContaining(pathTypeError));
    expect(() => fs.opendir(1 as any, { bufferSize: -1 }, noop)).toThrow(expect.objectContaining(pathTypeError));
  });

  it("checks the callback before the path, as node does", () => {
    // @ts-expect-error
    expect(() => fs.opendir(1)).toThrow(/The "callback" argument must be of type function/);
  });

  // A file: URL of an absolute path, with the drive on Windows.
  const tmpdirHref = pathToFileURL(os.tmpdir()).href;
  const invalidPaths: [string, () => any, Record<string, unknown>][] = [
    [
      "a URL that is not a file: URL",
      () => new URL("https://example.com/dir"),
      { code: "ERR_INVALID_URL_SCHEME", message: "The URL must be of scheme file" },
    ],
    [
      "a file: URL with an encoded slash",
      () => new URL(`${tmpdirHref}/a%2Fb`),
      { code: "ERR_INVALID_FILE_URL_PATH", message: expect.stringContaining("File URL path must not include encoded") },
    ],
    [
      "a file: URL with a NUL byte",
      () => new URL(`${tmpdirHref}/a%00b`),
      { code: "ERR_INVALID_ARG_VALUE", message: expect.stringContaining("without null bytes") },
    ],
    [
      "a Buffer with a NUL byte",
      () => Buffer.from("a\0b"),
      {
        code: "ERR_INVALID_ARG_VALUE",
        message:
          "The argument 'path' must be a string, Uint8Array, or URL without null bytes. Received <Buffer 61 00 62>",
      },
    ],
  ];
  // On Windows a host makes a UNC path.
  if (!isWindows) {
    invalidPaths.push([
      "a file: URL with a host",
      () => new URL("file://host/dir"),
      { code: "ERR_INVALID_FILE_URL_HOST", message: expect.stringContaining("File URL host must be") },
    ]);
  }
  it.each(invalidPaths)("throws the error of node for %s", async (_what, make, expected) => {
    expect(() => fs.opendirSync(make())).toThrow(expect.objectContaining(expected));
    expect(() => fs.opendir(make(), noop)).toThrow(expect.objectContaining(expected));
    await expect(fs.promises.opendir(make())).rejects.toMatchObject(expected);
  });

  // On Windows the converter replaces bytes that are not UTF-8 with U+FFFD and returns a path.
  it.todoIf(isWindows)("throws a URIError for a file: URL whose escapes are not UTF-8, as node does", async () => {
    const url = new URL(`${tmpdirHref}/%FF`);
    const uriError = { name: "URIError", message: "URI malformed", code: undefined };
    const shape = (error: any) => ({ name: error?.name, message: error?.message, code: error?.code });
    const thrownBy = (open: () => unknown) => {
      try {
        open();
      } catch (error) {
        return shape(error);
      }
    };
    expect(thrownBy(() => fs.opendirSync(url))).toEqual(uriError);
    expect(thrownBy(() => fs.opendir(url, noop))).toEqual(uriError);
    expect(await fs.promises.opendir(url).then(noop, shape)).toEqual(uriError);
  });

  it("takes a string that starts with file: as a path, not as a URL", () => {
    using dir = tempDir("opendir-href-string", {});
    expect(() => fs.opendirSync(pathToFileURL(String(dir)).href)).toThrow(expect.objectContaining({ code: "ENOENT" }));
  });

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

const openers: Record<string, (dirPath: any) => Promise<fs.Dir>> = {
  "opendirSync": async dirPath => fs.opendirSync(dirPath),
  "opendir": dirPath => {
    const { promise, resolve, reject } = Promise.withResolvers<fs.Dir>();
    fs.opendir(dirPath, (err, dir) => (err ? reject(err) : resolve(dir)));
    return promise;
  },
  "promises.opendir": dirPath => fs.promises.opendir(dirPath),
};

describe.each(Object.keys(openers))("fs.%s path argument", name => {
  const open = openers[name];

  it("a file: URL makes Dir.path the path that the URL names", async () => {
    using root = tempDir("opendir-url", { "sp ace \u00e9": { "entry.txt": "x" } });
    const dirname = path.join(String(root), "sp ace \u00e9");
    await using dir = await open(pathToFileURL(dirname));
    expect(dir.path).toBe(dirname);
    const files: string[] = [];
    for await (const entry of dir) files.push(path.join(dir.path, entry.name));
    expect(files).toEqual([path.join(dirname, "entry.txt")]);
  });

  it("an object that node takes as a URL makes Dir.path the path that it names", async () => {
    using root = tempDir("opendir-url-like", {});
    const { href, protocol, hostname, pathname, search, hash } = pathToFileURL(String(root));
    await using dir = await open({ href, protocol, hostname, pathname, search, hash });
    expect(dir.path).toBe(String(root));
  });

  it("a URL that changes after the call does not change the directory that the Dir reads", async () => {
    using root = tempDir("opendir-url-changed", { first: { "in-first.txt": "" }, second: { "in-second.txt": "" } });
    const url = pathToFileURL(path.join(String(root), "first"));
    const opening = open(url);
    url.pathname = pathToFileURL(path.join(String(root), "second")).pathname;
    await using dir = await opening;
    expect(dir.readSync()?.name).toBe("in-first.txt");
  });

  it.each([
    ["Buffer", (text: string) => Buffer.from(text)],
    ["Uint8Array", (text: string) => new Uint8Array(Buffer.from(text))],
  ])("a %s stays the same object in Dir.path", async (_kind, bytesOf) => {
    using root = tempDir("opendir-bytes", {});
    const bytes = bytesOf(String(root));
    await using dir = await open(bytes);
    expect<fs.PathLike>(dir.path).toBe(bytes);
  });

  it.each([
    ["ENOTDIR", "file.txt"],
    ["ENOENT", "missing"],
  ])("a URL, a Buffer and a Uint8Array report the same %s as the string path", async (code, basename) => {
    using root = tempDir("opendir-path-error", { "file.txt": "x" });
    const target = path.join(String(root), basename);
    const errorFrom = (dirPath: unknown) =>
      open(dirPath).then(
        dir => {
          dir.closeSync();
          throw new Error("opendir did not fail");
        },
        err => ({ code: err.code, syscall: err.syscall, path: err.path, message: err.message }),
      );

    const expected = await errorFrom(target);
    expect(expected).toMatchObject({ code, syscall: "opendir" });
    expect(await errorFrom(pathToFileURL(target))).toEqual(expected);
    expect(await errorFrom(Buffer.from(target))).toEqual(expected);
    expect(await errorFrom(new Uint8Array(Buffer.from(target)))).toEqual(expected);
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
