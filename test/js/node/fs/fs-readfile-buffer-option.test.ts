/**
 * The `buffer` option of fs.readFileSync, fs.readFile, fsPromises.readFile and
 * FileHandle.readFile (https://github.com/nodejs/node/pull/63634, Node 26.4 and 24.19).
 *
 * This file uses node:test/node:assert so the identical file also runs under
 * `node --test`, which is where the expected values (including the exact error
 * messages) come from. It cannot import from "harness" for the same reason.
 * What Bun does where Node has no contract is in fs.test.ts.
 */
import assert from "node:assert";
import { AsyncLocalStorage } from "node:async_hooks";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before, describe, test } from "node:test";

const content = "hello world";
type Read = (path: string | number, options?: any) => Promise<string | Buffer>;
const forms: Record<string, Read> = {
  "readFileSync": async (path, options) => fs.readFileSync(path, options),
  "readFile": (path, options) =>
    new Promise((resolve, reject) => fs.readFile(path, options, (err, data) => (err ? reject(err) : resolve(data)))),
  "promises.readFile": (path, options) => fs.promises.readFile(path, options),
  "FileHandle.readFile": async (path, options) => {
    const handle = await fs.promises.open(path as string);
    try {
      return await handle.readFile(options);
    } finally {
      await handle.close();
    }
  },
};

const tooSmall = (name: string, reason: string, received: number) => ({
  name: "TypeError",
  code: "ERR_INVALID_ARG_VALUE",
  message: `The property '${name}' ${reason}. Received ${received}`,
});
const notAView = (received: string) => ({
  name: "TypeError",
  code: "ERR_INVALID_ARG_TYPE",
  message: `The "options.buffer" property must be of type function or an instance of Buffer, TypedArray, or DataView. Received ${received}`,
});

let dir: string;
let file: string;
let empty: string;
before(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "readfile-buffer-"));
  file = path.join(dir, "f.txt");
  empty = path.join(dir, "empty.txt");
  fs.writeFileSync(file, content);
  fs.writeFileSync(empty, "");
});
after(() => fs.rmSync(dir, { recursive: true, force: true }));

for (const [form, read] of Object.entries(forms)) {
  describe(`${form} with the buffer option`, () => {
    test("fills the view and answers a Buffer over its bytes", async () => {
      const target = Buffer.alloc(32, 0x78);
      const data = (await read(file, { buffer: target })) as Buffer;
      assert.ok(Buffer.isBuffer(data));
      assert.strictEqual(data.buffer, target.buffer);
      assert.strictEqual(data.byteOffset, target.byteOffset);
      assert.strictEqual(data.toString(), content);
      // The bytes after the file stay.
      assert.strictEqual(target.toString(), content + Buffer.alloc(32 - content.length, 0x78).toString());
    });

    test("takes a TypedArray and a DataView at an offset", async () => {
      const backing = new ArrayBuffer(64);
      for (const view of [new Uint16Array(backing, 8, 8), new DataView(backing, 8, 16)]) {
        new Uint8Array(backing).fill(0);
        const data = (await read(file, { buffer: view })) as Buffer;
        assert.ok(Buffer.isBuffer(data));
        assert.deepStrictEqual(
          { shared: data.buffer === backing, byteOffset: data.byteOffset, text: data.toString() },
          { shared: true, byteOffset: 8, text: content },
        );
        assert.strictEqual(Buffer.from(backing).toString("latin1", 8, 8 + content.length), content);
      }
    });

    test("takes a view of a SharedArrayBuffer", async () => {
      const shared = new SharedArrayBuffer(64);
      const data = (await read(file, { buffer: new Uint8Array(shared, 4, 32) })) as Buffer;
      assert.deepStrictEqual(
        { shared: data.buffer === shared, byteOffset: data.byteOffset, text: data.toString() },
        { shared: true, byteOffset: 4, text: content },
      );
      assert.strictEqual(await read(file, { buffer: new DataView(shared), encoding: "utf8" }), content);
    });

    test("answers a string for an encoding, and still fills the view", async () => {
      const target = Buffer.alloc(32);
      assert.strictEqual(await read(file, { buffer: target, encoding: "utf8" }), content);
      assert.strictEqual(target.toString("utf8", 0, content.length), content);
      assert.strictEqual(await read(file, { buffer: target, encoding: "hex" }), Buffer.from(content).toString("hex"));
    });

    test("reads an empty file and a file of exactly the size of the view", async () => {
      const target = Buffer.alloc(8, 0x78);
      const none = (await read(empty, { buffer: target })) as Buffer;
      assert.deepStrictEqual(
        { length: none.length, shared: none.buffer === target.buffer },
        { length: 0, shared: true },
      );
      assert.ok(target.every(byte => byte === 0x78));
      assert.strictEqual(await read(empty, { buffer: target, encoding: "utf8" }), "");

      const exact = Buffer.alloc(content.length);
      assert.strictEqual(((await read(file, { buffer: exact })) as Buffer).toString(), content);
    });

    test("calls a function once with the size of the file, and reads into what it returns", async () => {
      const storage = new AsyncLocalStorage<string>();
      const calls: unknown[] = [];
      let target!: Buffer;
      const options = {
        buffer(...args: unknown[]) {
          calls.push({ thisIsOptions: this === options, args, store: storage.getStore() });
          return (target = Buffer.alloc(content.length + 8));
        },
      };
      const data = (await storage.run("of the caller", () => read(file, options))) as Buffer;
      assert.deepStrictEqual(calls, [{ thisIsOptions: true, args: [content.length], store: "of the caller" }]);
      assert.strictEqual(data.buffer, target.buffer);
      assert.strictEqual(data.toString(), content);

      // It is not called for a file that does not open.
      await assert.rejects(read(path.join(dir, "missing.txt"), options), { code: "ENOENT" });
      assert.strictEqual(calls.length, 1);
    });

    test("rejects a view that is smaller than the file", async () => {
      await assert.rejects(
        read(file, { buffer: Buffer.alloc(3) }),
        tooSmall("options.buffer.byteLength", "is smaller than the file size of 11 bytes", 3),
      );
      await assert.rejects(
        read(file, { buffer: () => new Uint8Array(4) }),
        tooSmall("options.buffer().byteLength", "is smaller than the file size of 11 bytes", 4),
      );
    });

    test("rejects what is neither a view nor a function", async () => {
      for (const [buffer, received] of [
        [42, "type number (42)"],
        [null, "null"],
        ["", "type string ('')"],
        [false, "type boolean (false)"],
        [new ArrayBuffer(32), "an instance of ArrayBuffer"],
      ] as const) {
        await assert.rejects(read(file, { buffer }), notAView(received));
      }
      // `undefined` is the same as no option.
      assert.strictEqual(((await read(file, { buffer: undefined })) as Buffer).toString(), content);
    });

    test("rejects a function that does not return a view", async () => {
      for (const [returned, received] of [
        [undefined, "undefined"],
        [42, "type number (42)"],
        [new ArrayBuffer(32), "an instance of ArrayBuffer"],
      ] as const) {
        await assert.rejects(read(file, { buffer: () => returned }), {
          name: "TypeError",
          code: "ERR_INVALID_ARG_TYPE",
          message: `The "options.buffer()" property must be an instance of Buffer, TypedArray, or DataView. Received ${received}`,
        });
      }
      const thrown = new RangeError("from the function");
      await assert.rejects(
        read(file, {
          buffer() {
            throw thrown;
          },
        }),
        error => error === thrown,
      );
    });

    test("checks the encoding and the signal before the buffer, and the buffer before the flag", async () => {
      await assert.rejects(read(file, { buffer: 42, encoding: "nope" }), { code: "ERR_INVALID_ARG_VALUE" });
      await assert.rejects(read(file, { buffer: 42, signal: 1 }), (error: any) => /signal/.test(error.message));
      await assert.rejects(read(file, { buffer: 42, flag: "zz" }), notAView("type number (42)"));
    });

    test("a view that the getter of the flag detaches is too small", async () => {
      const target = Buffer.from(new ArrayBuffer(32));
      const options = {
        buffer: target,
        get flag() {
          target.buffer.transfer();
          return "r";
        },
      };
      await assert.rejects(
        read(file, options),
        tooSmall("options.buffer.byteLength", "is smaller than the file size of 11 bytes", 0),
      );
    });

    test("reads a file that has no size until it ends", { skip: process.platform !== "linux" }, async () => {
      assert.strictEqual(fs.statSync("/proc/self/status").size, 0);
      const sizes: number[] = [];
      const data = (await read("/proc/self/status", {
        buffer: (size: number) => (sizes.push(size), Buffer.alloc(65536)),
      })) as Buffer;
      assert.deepStrictEqual(sizes, [0]);
      assert.ok(data.length > 16);
      assert.ok(data.toString().startsWith("Name:"));

      await assert.rejects(
        read("/proc/self/status", { buffer: Buffer.alloc(16) }),
        tooSmall("options.buffer.byteLength", "is too small to contain the entire file", 16),
      );
      await assert.rejects(
        read("/proc/self/status", { buffer: () => Buffer.alloc(16) }),
        tooSmall("options.buffer().byteLength", "is too small to contain the entire file", 16),
      );
    });

    test(
      "a view that is too small for a file without a size holds the part that fits",
      { skip: process.platform !== "linux" },
      async () => {
        for (const view of [Buffer.alloc(16, 0x78), new Uint8Array(new ArrayBuffer(16, { maxByteLength: 64 }))]) {
          await assert.rejects(
            read("/proc/self/status", { buffer: view }),
            tooSmall("options.buffer.byteLength", "is too small to contain the entire file", 16),
          );
          assert.strictEqual(Buffer.from(view.buffer, view.byteOffset, 5).toString(), "Name:");
        }
      },
    );

    test("reads a FIFO until the writer closes it", { skip: process.platform === "win32" }, async () => {
      const fifo = path.join(dir, `fifo-${form}`);
      assert.strictEqual(spawnSync("mkfifo", [fifo]).status, 0);
      const write = () =>
        new Promise<void>((resolve, reject) =>
          fs.writeFile(fifo, Buffer.alloc(20, "x"), err => (err ? reject(err) : resolve())),
        );
      {
        const written = write();
        const target = Buffer.alloc(20);
        const data = (await read(fifo, { buffer: target })) as Buffer;
        assert.strictEqual(data.toString(), Buffer.alloc(20, "x").toString());
        assert.strictEqual(data.buffer, target.buffer);
        await written;
      }
      {
        const written = write();
        await assert.rejects(
          read(fifo, { buffer: Buffer.alloc(8) }),
          tooSmall("options.buffer.byteLength", "is too small to contain the entire file", 8),
        );
        await written;
      }
    });

    test(
      "calls the function with 0 for a directory, and does not read it",
      { skip: process.platform === "win32" },
      async () => {
        const sizes: number[] = [];
        await assert.rejects(read(dir, { buffer: (size: number) => (sizes.push(size), Buffer.alloc(32)) }), {
          code: "EISDIR",
        });
        assert.deepStrictEqual(sizes, [0]);
      },
    );
  });
}

describe("readFileSync of a file descriptor with the buffer option", () => {
  test("reads from its position, and leaves it open", () => {
    const fd = fs.openSync(file, "r");
    try {
      assert.strictEqual(fs.readSync(fd, Buffer.alloc(6), 0, 6, null), 6);
      // The size of the whole file is what the view has to hold.
      assert.throws(
        () => fs.readFileSync(fd, { buffer: Buffer.alloc(5) } as any),
        tooSmall("options.buffer.byteLength", "is smaller than the file size of 11 bytes", 5),
      );
      const data = fs.readFileSync(fd, { buffer: Buffer.alloc(11) } as any) as unknown as Buffer;
      assert.strictEqual(data.toString(), "world");
      assert.strictEqual(fs.fstatSync(fd).size, content.length);
    } finally {
      fs.closeSync(fd);
    }
  });

  test("the function can read files", () => {
    const inner: string[] = [];
    const data = fs.readFileSync(file, {
      buffer(size: number) {
        inner.push(fs.readFileSync(empty, "utf8"));
        inner.push(fs.readFileSync(file, { buffer: (size: number) => Buffer.alloc(size) } as any).toString());
        return Buffer.alloc(size);
      },
    } as any) as unknown as Buffer;
    assert.deepStrictEqual(inner, ["", content]);
    assert.strictEqual(data.toString(), content);
  });
});

describe("readFile with the buffer option", () => {
  test("a callback in the place of the options is no options", async () => {
    const { promise, resolve, reject } = Promise.withResolvers<unknown>();
    const callback = Object.assign((err: Error | null, data: unknown) => (err ? reject(err) : resolve(data)), {
      encoding: "utf8",
      buffer: 42,
    });
    fs.readFile(file, callback);
    assert.deepStrictEqual(await promise, Buffer.from(content));
  });

  test("promises.readFile does not call the function once the signal has aborted", async () => {
    const controller = new AbortController();
    let calls = 0;
    const pending = fs.promises.readFile(file, {
      signal: controller.signal,
      buffer: () => (calls++, Buffer.alloc(32)),
    } as any);
    controller.abort();
    await assert.rejects(pending, { name: "AbortError", code: "ABORT_ERR" });
    assert.strictEqual(calls, 0);
  });

  // The length of the view is taken once the file is open.
  for (const form of ["readFile", "promises.readFile"]) {
    test(`${form} reads into a view of a buffer that grows right after the call`, async () => {
      const resizable = new ArrayBuffer(4, { maxByteLength: 4096 });
      const pending = forms[form](file, { buffer: new Uint8Array(resizable) });
      resizable.resize(1024);
      const data = (await pending) as Buffer;
      assert.deepStrictEqual([data.buffer === resizable, data.toString()], [true, content]);

      const growable = new SharedArrayBuffer(4, { maxByteLength: 4096 });
      const shared = forms[form](file, { buffer: new Uint8Array(growable), encoding: "utf8" });
      growable.grow(1024);
      assert.strictEqual(await shared, content);
      assert.strictEqual(Buffer.from(growable, 0, content.length).toString(), content);

      // It is still too small if it has not grown enough.
      const short = new ArrayBuffer(4, { maxByteLength: 4096 });
      const refused = forms[form](file, { buffer: new Uint8Array(short) });
      short.resize(8);
      await assert.rejects(
        refused,
        tooSmall("options.buffer.byteLength", "is smaller than the file size of 11 bytes", 8),
      );
    });
  }

  // `grow()` detaches a view of a `WebAssembly.Memory`. The bytes are read into the memory, and no Buffer can lie over them.
  for (const form of ["readFile", "promises.readFile", "FileHandle.readFile"]) {
    for (const encoding of [undefined, "latin1"]) {
      test(`${form} rejects for a view that was detached while the file was read (encoding: ${encoding})`, async () => {
        const memory = new WebAssembly.Memory({ initial: 1, maximum: 4 });
        const options = {
          encoding,
          buffer() {
            queueMicrotask(() => memory.grow(1));
            return new Uint8Array(memory.buffer, 16, 32);
          },
        };
        await assert.rejects(
          forms[form](file, options),
          (error: any) => error.name === "TypeError" && !("code" in error),
        );
        assert.strictEqual(Buffer.from(memory.buffer, 16, content.length).toString(), content);
      });
    }
  }
});
