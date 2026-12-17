/**
 * The errors that node:fs makes in JS for rm and fs.watch had the caller's URL or Buffer in `err.path`.
 * Node has a string there, and keeps the caller's value in `err.info.path` or `err.filename`:
 * https://github.com/nodejs/node/blob/v26.12.1/lib/internal/errors.js#L349-L384 (SystemError)
 * https://github.com/nodejs/node/blob/v26.12.1/lib/internal/errors.js#L646-L677 (UVException)
 *
 * This file uses node:test/node:assert so the identical file also runs under
 * `node --test`, which is where the expected values come from. It cannot import
 * from "harness" for the same reason, so it manages its own temporary directory.
 */
import assert from "node:assert";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before, describe, test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { getSystemErrorMap } from "node:util";

let root: string;
let fixtures = 0;
before(() => {
  root = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "fs-error-path-string-"));
});
after(() => {
  fs.rmSync(root, { recursive: true, force: true });
});
function fixture() {
  const dir = path.join(root, String(fixtures++));
  fs.mkdirSync(path.join(dir, "sub"), { recursive: true });
  fs.writeFileSync(path.join(dir, "sub", "a.txt"), "");
  return dir;
}

describe("rm refuses a directory without `recursive` with a string in err.path", () => {
  const forms: [string, (path: any) => unknown][] = [
    [
      "rmSync",
      path => {
        try {
          fs.rmSync(path);
        } catch (error) {
          return error;
        }
      },
    ],
    ["rm", path => new Promise(resolve => fs.rm(path, resolve))],
    ["promises.rm", path => fs.promises.rm(path).catch(error => error)],
  ];
  const bytes = (sub: string) => new Uint8Array(Buffer.from(sub));
  // [what the path is, the argument, the text in `path` and at the end of the message]
  const paths: [string, (sub: string) => any, (form: string, sub: string, path: any) => string][] = [
    ["a string", sub => sub, (_, sub) => sub],
    // rmSync checks the directory before it converts the URL, so only rmSync has the href:
    // https://github.com/nodejs/node/blob/v26.12.1/lib/fs.js#L1592-L1593
    ["a URL", sub => pathToFileURL(sub), (form, _, url) => (form === "rmSync" ? url.href : fileURLToPath(url))],
    ["a Buffer", sub => Buffer.from(sub), (_, sub) => sub],
    // Uint8Array.prototype.toString
    ["a Uint8Array", bytes, (_, sub) => bytes(sub).join(",")],
  ];

  for (const [form, remove] of forms) {
    for (const [what, make, text] of paths) {
      test(`${form} of ${what}`, async () => {
        const sub = path.join(fixture(), "sub");
        const argument = make(sub);
        const expected = text(form, sub, argument);

        const error: any = await remove(argument);
        assert.deepStrictEqual(
          { code: error?.code, path: error?.path, message: error?.message },
          {
            code: "ERR_FS_EISDIR",
            path: expected,
            message: `Path is a directory: rm returned EISDIR (is a directory) ${expected}`,
          },
        );
        // The two asynchronous forms convert a URL before the check, so `info.path` is the file path there.
        assert.strictEqual(error.info.path, form !== "rmSync" && argument instanceof URL ? expected : argument);
        assert.ok(fs.existsSync(path.join(sub, "a.txt")));
      });
    }
  }
});

describe("fs.watch errors have a string in err.path", () => {
  const didNotThrow = "fs.watch did not throw";
  function watchError(filename: unknown, options?: object): any {
    try {
      fs.watch(filename as string, options as fs.WatchOptions).close();
    } catch (error) {
      return error;
    }
    return didNotThrow;
  }

  // https://github.com/nodejs/node/blob/v26.12.1/lib/internal/fs/watchers.js#L318-L332
  test("a missing path that is a Buffer", () => {
    const missing = path.join(fixture(), "missing", "404.txt");
    const filename = Buffer.from(missing);
    const error = watchError(filename);
    assert.deepStrictEqual(
      { code: error.code, path: error.path, message: error.message },
      { code: "ENOENT", path: missing, message: `ENOENT: no such file or directory, watch '${missing}'` },
    );
    assert.strictEqual(error.filename, filename);
    assert.strictEqual(watchError(filename, { throwIfNoEntry: false }), didNotThrow);
  });

  test("a missing path that is a string with a lone surrogate", () => {
    // Not path.join(): Bun's replaces the lone surrogate.
    const missing = fixture() + path.sep + "missing-\ud800-404.txt";
    const error = watchError(missing);
    assert.deepStrictEqual({ path: error.path, filename: error.filename }, { path: missing, filename: missing });
  });

  // Every platform has its own limit. On Linux both runtimes refuse these two lengths.
  for (const length of [4095, 4096]) {
    test(`a Buffer of ${length} bytes, which is too long`, { skip: process.platform !== "linux" }, () => {
      const filename = Buffer.alloc(length, "a");
      for (const options of [undefined, { throwIfNoEntry: false }]) {
        const error = watchError(filename, options);
        assert.deepStrictEqual(
          { code: error.code, path: error.path },
          { code: "ENAMETOOLONG", path: filename.toString() },
        );
        assert.strictEqual(error.filename, filename);
      }
    });
  }

  // Node checks the arguments before it starts the handle, so these errors have no path and no filename.
  for (const [code, what, filename, options] of [
    ["ERR_INVALID_ARG_TYPE", "the filename 123", 123],
    ["ERR_INVALID_ARG_TYPE", "the filename null", null],
    ["ERR_INVALID_ARG_TYPE", "the filename {}", {}],
    ["ERR_INVALID_ARG_VALUE", "a filename with a null byte", "a\0b"],
    ["ERR_INVALID_ARG_VALUE", "the encoding 'nope'", os.tmpdir(), { encoding: "nope" }],
    ["ERR_INVALID_ARG_TYPE", "recursive: 1", os.tmpdir(), { recursive: 1 }],
  ] as const) {
    test(`${code} for ${what} has no path and no filename`, () => {
      const error = watchError(filename, options);
      assert.deepStrictEqual(
        { code: error.code, path: "path" in error, filename: "filename" in error },
        { code, path: false, filename: false },
      );
    });
  }

  // Node reads the options before it starts the handle too.
  for (const value of [null, undefined, 5, "s", Object.freeze(new Error("frozen"))]) {
    test(`fs.watch throws what a getter of the options throws (${String(value)}) as it is`, () => {
      const dir = fixture();
      for (const throwIfNoEntry of [undefined, false]) {
        const options = {
          throwIfNoEntry,
          get persistent() {
            throw value;
          },
        };
        assert.strictEqual(watchError(dir, options), value);
      }
    });
  }

  // Node's test-fs-watch-enoent.js reports an error to a watcher this way:
  // https://github.com/nodejs/node/blob/v26.12.1/lib/internal/fs/watchers.js#L263-L275
  const UV_ENOENT = [...getSystemErrorMap()].find(([, [name]]) => name === "ENOENT")![0];
  for (const [what, filename, expectedPath] of [
    ["a string", "missing.txt", "missing.txt"],
    ["a Buffer", Buffer.from("missing.txt"), "missing.txt"],
    ["undefined", undefined, undefined],
    ["an empty string", "", undefined],
  ] as const) {
    test(`_handle.onchange with an error status and ${what} as the filename`, () => {
      const watcher = fs.watch(fixture());
      try {
        const errors: any[] = [];
        watcher.on("error", error => errors.push(error));
        (watcher as any)._handle.onchange(UV_ENOENT, "change", filename);
        assert.strictEqual(errors.length, 1);
        const [error] = errors;
        assert.deepStrictEqual(
          Object.keys(error),
          expectedPath === undefined
            ? ["errno", "syscall", "code", "filename"]
            : ["errno", "syscall", "code", "path", "filename"],
        );
        assert.deepStrictEqual(
          { ...error, message: error.message },
          {
            errno: UV_ENOENT,
            syscall: "watch",
            code: "ENOENT",
            ...(expectedPath === undefined ? {} : { path: expectedPath }),
            filename,
            message: `ENOENT: no such file or directory, watch${expectedPath === undefined ? "" : ` '${expectedPath}'`}`,
          },
        );
        assert.strictEqual(error.filename, filename);
      } finally {
        watcher.close();
      }
    });
  }
});
