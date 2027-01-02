import { bunRun, isWindows, tempDir, tempDirWithFiles } from "harness";
import { mkfifo } from "mkfifo";
import { join } from "path";
const assert = require("assert");
const os = require("os");
const fs = require("fs");
const fsPromises = require("fs/promises");
const access = fsPromises.access;
const open = fsPromises.open;
const copyFile = fsPromises.copyFile;
const statfs = fsPromises.statfs;
const unlink = fsPromises.unlink;
const readFile = fsPromises.readFile;

//
//
//

async function expectReject(fprom, obj) {
  try {
    await fprom();
    expect.unreachable();
  } catch (e) {
    for (const key of Object.keys(obj)) {
      expect(e[key]).toBe(obj[key]);
    }
  }
}

async function executeOnHandle(func) {
  let dest;
  let handle;
  try {
    [dest, handle] = await getHandle();
    await func([dest, handle]);
  } finally {
    if (handle) {
      await handle.close();
    }
  }
}

async function getHandle() {
  const d = await tmpDir();
  const p = join(d, "baz.fixture.js");
  await copyFile(join(import.meta.dir, "baz.fixture.js"), p);
  await access(p);
  return [p, await open(p, "r+")];
}

let fsPromisesTestIndex = 0;
async function tmpDir() {
  return tempDirWithFiles(`fspromisestest-${fsPromisesTestIndex++}`, {
    "hello.txt": "",
  });
}

function verifyStatObject(stat) {
  expect(typeof stat).toBe("object");
  expect(typeof stat.dev).toBe("number");
  expect(typeof stat.mode).toBe("number");
}

function verifyStatFsObject(stat, isBigint = false) {
  const valueType = isBigint ? "bigint" : "number";

  expect(typeof stat).toBe("object");
  expect(typeof stat.type).toBe(valueType);
  expect(typeof stat.bsize).toBe(valueType);
  expect(typeof stat.blocks).toBe(valueType);
  expect(typeof stat.bfree).toBe(valueType);
  expect(typeof stat.bavail).toBe(valueType);
  expect(typeof stat.files).toBe(valueType);
  expect(typeof stat.ffree).toBe(valueType);
}

//
//
//

it("should exist", () => {
  assert.strictEqual(fsPromises, fs.promises);
  assert.strictEqual(fsPromises.constants, fs.constants);
});

it("should be enumerable", () => {
  assert.strictEqual(Object.prototype.propertyIsEnumerable.call(fs, "promises"), true);
});

describe("access", () => {
  it("should work", async () => {
    await access(__filename, 0);
  });

  it("should fail on non-existant files", async () => {
    await expectReject(() => access("this file does not exist", 0), {
      code: "ENOENT",
    });
  });

  it.skip("should fail on non-existant modes", async () => {
    await expectReject(() => access(__filename, 8), {
      code: "ERR_OUT_OF_RANGE",
    });
  });

  it.skip("should fail on object as the 2nd argument", async () => {
    await expectReject(
      () =>
        access(__filename, {
          [Symbol.toPrimitive]() {
            return 5;
          },
        }),
      {
        code: "ERR_INVALID_ARG_TYPE",
      },
    );
  });
});

describe("open", () => {
  it("should work", async () => {
    await using _ = await open(__filename);
  });

  it("should return an object", async () => {
    await using fh = await open(__filename);
    assert.strictEqual(typeof fh, "object");
    assert.strictEqual(typeof fh.fd, "number");
  });

  it("should be closable", async () => {
    const fh = await open(__filename);
    await fh.close();
  });
});

describe("more", () => {
  it("is an object", async () => {
    await executeOnHandle(async ([_, handle]) => {
      assert.strictEqual(typeof handle, "object");
    });
  });

  it("stat", async () => {
    await executeOnHandle(async ([_, handle]) => {
      let stats = await handle.stat();
      verifyStatObject(stats);
      assert.strictEqual(stats.size, 35);

      await handle.truncate(1);

      stats = await handle.stat();
      verifyStatObject(stats);
      assert.strictEqual(stats.size, 1);

      stats = await handle.stat();
      verifyStatObject(stats);

      await handle.datasync();
      await handle.sync();
    });
  });

  it.skip("statfs", async () => {
    await executeOnHandle(async ([dest, _]) => {
      const statFs = await statfs(dest);
      verifyStatFsObject(statFs);
    });
  });

  it.skip("statfs bigint", async () => {
    await executeOnHandle(async ([dest, _]) => {
      const statFs = await statfs(dest, { bigint: true });
      verifyStatFsObject(statFs, true);
    });
  });

  it.skip("", async () => {
    await executeOnHandle(async ([dest, handle]) => {
      const buf = Buffer.from("DAWGS WIN");
      const bufLen = buf.length;
      await handle.write(buf);
      const ret = await handle.read(Buffer.alloc(bufLen), 0, 0, 0);
      assert.strictEqual(ret.bytesRead, 0);
      await unlink(dest);
    });
  });
});

test("writing to file in append mode works", async () => {
  const tempFile = os.tmpdir() + "/" + Date.now() + ".txt";

  const f = await open(tempFile, "a");

  await f.writeFile("test\n");
  await f.appendFile("test\n");
  await f.write("test\n");
  await f.datasync();

  await f.close();

  expect((await readFile(tempFile)).toString()).toEqual("test\ntest\ntest\n");
});

test("appendFile with flag 'ax' rejects with EEXIST on an existing file", async () => {
  const dir = tempDirWithFiles("appendfile-exclusive-flag", { "existing.txt": "keep" });
  const existing = join(dir, "existing.txt");
  await expectReject(() => fsPromises.appendFile(existing, "more", { flag: "ax" }), {
    code: "EEXIST",
    syscall: "open",
  });
  expect(await readFile(existing, "utf8")).toEqual("keep");

  const fresh = join(dir, "fresh.txt");
  await fsPromises.appendFile(fresh, "first", { flag: "ax" });
  await fsPromises.appendFile(fresh, "second", { flag: "a" });
  expect(await readFile(fresh, "utf8")).toEqual("firstsecond");
});

test("errors from fs.promises include async stack frames", async () => {
  async function level3() {
    await readFile("/nonexistent-path/does-not-exist.txt");
  }
  async function level2() {
    await level3();
  }
  async function level1() {
    await level2();
  }

  let caught;
  try {
    await level1();
  } catch (e) {
    caught = e;
  }

  expect(caught).toBeDefined();
  expect(caught.code).toBe("ENOENT");
  expect(caught.stack).toContain("at async level3");
  expect(caught.stack).toContain("at async level2");
  expect(caught.stack).toContain("at async level1");
});

test("errors from fs.promises include async stack frames with and after an async hook", async () => {
  const script = `
    async function caller() {
      await require("fs/promises").readFile("/nonexistent-path/x.txt");
    }
    const print = error => console.log(error.stack.includes("at async caller"));
    const hook = require("async_hooks").createHook({ init() {} }).enable();
    await caller().catch(print);
    hook.disable();
    await caller().catch(print);`;
  expect(await bunRun(["-e", script])).toSpawn("true\ntrue");
});

test("fs.promises async stack through Promise subclass", async () => {
  class MyPromise extends Promise {}

  async function caller() {
    await MyPromise.resolve().then(() => readFile("/nonexistent-path/x.txt"));
  }

  let caught;
  try {
    await caller();
  } catch (e) {
    caught = e;
  }

  expect(caught).toBeDefined();
  expect(caught.code).toBe("ENOENT");
  // Subclass .then() may not preserve the reaction chain — must not crash.
  expect(typeof caught.stack === "string" || caught.stack === undefined).toBe(true);
});

test("fs.promises async stack through custom thenable", async () => {
  async function caller() {
    const thenable = {
      then(onFulfilled, onRejected) {
        return readFile("/nonexistent-path/x.txt").then(onFulfilled, onRejected);
      },
    };
    await thenable;
  }

  let caught;
  try {
    await caller();
  } catch (e) {
    caught = e;
  }

  expect(caught).toBeDefined();
  expect(caught.code).toBe("ENOENT");
  // Custom thenables break the direct reaction chain — must not crash.
  expect(typeof caught.stack === "string" || caught.stack === undefined).toBe(true);
});

test("fs.promises async stack with Promise.all", async () => {
  async function caller() {
    await Promise.all([readFile("/nonexistent-path/a.txt"), readFile("/nonexistent-path/b.txt")]);
  }

  let caught;
  try {
    await caller();
  } catch (e) {
    caught = e;
  }

  expect(caught).toBeDefined();
  expect(caught.code).toBe("ENOENT");
  // Promise.all uses combinator context — must not crash.
  expect(typeof caught.stack === "string" || caught.stack === undefined).toBe(true);
});

it("an unused FileHandle.writer() does not prevent close()", async () => {
  await using dir = tempDir("unused-writer", { "x.txt": "hello" });
  const fh = await fsPromises.open(join(String(dir), "x.txt"), "r+");
  fh.writer(); // never written to, never ended
  // must not hang: the writer only refs the handle once a write happens
  await fh.close();
  expect(fh.fd).toBe(-1);
});

it("a failed write fails what follows it on a FileHandle.writer()", async () => {
  await using dir = tempDir("failed-writer", { "x.txt": "hello" });
  await using fh = await fsPromises.open(join(String(dir), "x.txt"), "r");
  const w = fh.writer({ start: 0 });
  const [failed, queued] = await Promise.allSettled([w.write("a"), w.write("b")]);
  expect(failed.reason).toBeInstanceOf(Error);
  expect(queued.reason).toBe(failed.reason);
  await expect(w.write("c")).rejects.toBe(failed.reason);
  await expect(w.end()).rejects.toBe(failed.reason);
});

it("a write that is aborted in the queue of a FileHandle.writer() leaves no hole", async () => {
  await using dir = tempDir("aborted-writer", { "x.txt": "" });
  const file = join(String(dir), "x.txt");
  const w = (await fsPromises.open(file, "w")).writer({ start: 0, autoClose: true });
  const controller = new AbortController();
  const calls = [w.write("a"), w.write("b", { signal: controller.signal }), w.write("c"), w.end()];
  controller.abort();
  const results = await Promise.allSettled(calls);
  expect(results.map(it => it.reason?.name)).toEqual([undefined, "AbortError", "AbortError", undefined]);
  expect(await fsPromises.readFile(file, "utf8")).toBe("a");
});

it("sources created before close() refuse to use the stale fd", async () => {
  await using dir = tempDir("stale-fd", { "x.txt": "hello" });
  const file = join(String(dir), "x.txt");

  // writer
  {
    const fh = await fsPromises.open(file, "r+");
    const w = fh.writer();
    await fh.close();
    await expect(w.write(Buffer.from("a"))).rejects.toMatchObject({ code: "ERR_INVALID_STATE" });
    expect(() => w.writeSync(Buffer.from("a"))).toThrow(expect.objectContaining({ code: "ERR_INVALID_STATE" }));
  }
  // pull
  {
    const fh = await fsPromises.open(file, "r");
    const src = fh.pull();
    await fh.close();
    await expect(
      (async () => {
        for await (const _ of src);
      })(),
    ).rejects.toMatchObject({ code: "ERR_INVALID_STATE" });
  }
  // pullSync
  {
    const fh = await fsPromises.open(file, "r");
    const src = fh.pullSync();
    await fh.close();
    expect(() => {
      for (const _ of src);
    }).toThrow(expect.objectContaining({ code: "ERR_INVALID_STATE" }));
  }
});

it("rm and promises.rm report ERR_FS_EISDIR for directories like rmSync", async () => {
  await using dir = tempDir("rm-eisdir", { "sub/a.txt": "x" });
  const target = join(String(dir), "sub");
  await expect(fsPromises.rm(target)).rejects.toMatchObject({ code: "ERR_FS_EISDIR" });
  const { promise, resolve } = Promise.withResolvers();
  fs.rm(target, err => resolve(err));
  expect((await promise)?.code).toBe("ERR_FS_EISDIR");
  // directory is still removable the supported way
  await fsPromises.rm(target, { recursive: true });
  expect(fs.existsSync(target)).toBe(false);
});

it("close() while an operation is in flight actually closes the fd", async () => {
  await using dir = tempDir("deferred-close", { "x.txt": "hello" });
  const fh = await fsPromises.open(join(String(dir), "x.txt"), "r");
  const fd = fh.fd;
  const identity = () => (({ dev, ino }) => ({ dev, ino }))(fs.fstatSync(fd, { bigint: true }));
  const opened = identity();
  // take an extra ref so close() defers, then release it
  const read = fh.read(Buffer.alloc(5), 0, 5, 0);
  const closed = fh.close();
  await read;
  await closed;
  expect(fh.fd).toBe(-1);
  // the deferred path must have issued the real close, after which anything may have taken the number
  let now;
  try {
    now = identity();
  } catch (error) {
    now = error.code;
    expect(now).toBe("EBADF");
  }
  expect(now).not.toEqual(opened);
});

it("fail()/end() with autoClose defer the close past an in-flight write", async () => {
  await using dir = tempDir("writer-teardown", { "a.bin": "", "b.bin": "" });
  // fail() while a large write is on the threadpool must not close the fd
  // under it; the write completes, then the handle closes.
  {
    const fh = await fsPromises.open(join(String(dir), "a.bin"), "w");
    const w = fh.writer({ autoClose: true });
    const big = Buffer.alloc(8 << 20, 65);
    const closed = new Promise(resolve => fh.once("close", resolve));
    const pending = w.write(big);
    await Promise.resolve(); // the write starts
    w.fail(new Error("stop"));
    await expect(pending).rejects.toThrow("stop");
    await closed;
    expect(fs.statSync(join(String(dir), "a.bin")).size).toBe(big.byteLength);
    expect(fh.fd).toBe(-1); // deferred teardown closed the handle
  }
  // end() while a write is pending waits for it and reports all bytes
  {
    const fh = await fsPromises.open(join(String(dir), "b.bin"), "w");
    const w = fh.writer({ autoClose: true });
    const big = Buffer.alloc(8 << 20, 66);
    const pending = w.write(big);
    const total = await w.end();
    await pending;
    expect(total).toBe(big.byteLength);
    expect(fs.statSync(join(String(dir), "b.bin")).size).toBe(big.byteLength);
    expect(fh.fd).toBe(-1);
  }
});

it("fail() drops the writes that have not started", async () => {
  await using dir = tempDir("writer-concurrent", { "a.bin": "" });
  const fh = await fsPromises.open(join(String(dir), "a.bin"), "w");
  const w = fh.writer({ autoClose: true, start: 0 });
  const big = Buffer.alloc(4 << 20, 65);
  const closed = new Promise(resolve => fh.once("close", resolve));
  const writes = Promise.allSettled([w.write(big), w.write(big)]);
  await Promise.resolve(); // the first write starts
  w.fail(new Error("stop"));
  expect((await writes).map(write => write.reason.message)).toEqual(["stop", "stop"]);
  await closed;
  expect(fs.statSync(join(String(dir), "a.bin")).size).toBe(big.byteLength);
  expect(fh.fd).toBe(-1);
});

// node rejects abortable fs APIs with an AbortError (an Error whose code is the
// string "ABORT_ERR", whose message has no trailing period, and whose cause is
// signal.reason), never with the raw DOMException held in signal.reason (whose
// .code is the number 20 and whose message ends in a period).
describe("AbortSignal rejections use node's AbortError shape", () => {
  function expectNodeAbortError(err, reason) {
    expect(err).toBeInstanceOf(Error);
    expect(err).not.toBeInstanceOf(DOMException);
    expect({ name: err.name, code: err.code, message: err.message }).toEqual({
      name: "AbortError",
      code: "ABORT_ERR",
      message: "The operation was aborted",
    });
    expect(err.cause).toBe(reason);
  }

  test("readFile with a pre-aborted signal", async () => {
    await using dir = tempDir("fs-abort-readfile", { "f.txt": "hello" });
    const signal = AbortSignal.abort();
    expect.assertions(4);
    try {
      await fsPromises.readFile(join(String(dir), "f.txt"), { signal });
    } catch (err) {
      expectNodeAbortError(err, signal.reason);
    }
  });

  test("readFile with a custom abort reason", async () => {
    await using dir = tempDir("fs-abort-readfile-reason", { "f.txt": "hello" });
    const reason = new Error("my reason");
    expect.assertions(4);
    try {
      await fsPromises.readFile(join(String(dir), "f.txt"), { signal: AbortSignal.abort(reason) });
    } catch (err) {
      expectNodeAbortError(err, reason);
    }
  });

  test("readFile aborted while in flight", async () => {
    await using dir = tempDir("fs-abort-readfile-inflight", { "f.txt": "hello" });
    const ac = new AbortController();
    const reason = new Error("stop");
    const promise = fsPromises.readFile(join(String(dir), "f.txt"), { signal: ac.signal });
    ac.abort(reason);
    expect.assertions(4);
    try {
      await promise;
    } catch (err) {
      expectNodeAbortError(err, reason);
    }
  });

  // abort() with no reason stores the signal's lazily-created DOMException in a
  // common-reason slot; the cause must still be that exact object, not a copy.
  test("readFile aborted while in flight with the default abort reason", async () => {
    await using dir = tempDir("fs-abort-readfile-inflight-default", { "f.txt": "hello" });
    const ac = new AbortController();
    const promise = fsPromises.readFile(join(String(dir), "f.txt"), { signal: ac.signal });
    ac.abort();
    expect.assertions(4);
    try {
      await promise;
    } catch (err) {
      expectNodeAbortError(err, ac.signal.reason);
    }
  });

  test("appendFile with a pre-aborted signal", async () => {
    await using dir = tempDir("fs-abort-appendfile", {});
    const signal = AbortSignal.abort();
    expect.assertions(4);
    try {
      await fsPromises.appendFile(join(String(dir), "f.txt"), "data", { signal });
    } catch (err) {
      expectNodeAbortError(err, signal.reason);
    }
  });

  test("writeFile with a pre-aborted signal", async () => {
    await using dir = tempDir("fs-abort-writefile", {});
    const signal = AbortSignal.abort();
    expect.assertions(4);
    try {
      await fsPromises.writeFile(join(String(dir), "f.txt"), "data", { signal });
    } catch (err) {
      expectNodeAbortError(err, signal.reason);
    }
  });

  test("writeFile of an async iterable with a pre-aborted signal", async () => {
    await using dir = tempDir("fs-abort-writefile-iter", {});
    const signal = AbortSignal.abort();
    expect.assertions(4);
    try {
      await fsPromises.writeFile(
        join(String(dir), "f.txt"),
        (async function* () {
          yield "a";
        })(),
        { signal },
      );
    } catch (err) {
      expectNodeAbortError(err, signal.reason);
    }
  });

  test("writeFile of an async iterable aborted between chunks", async () => {
    await using dir = tempDir("fs-abort-writefile-iter-inflight", {});
    const ac = new AbortController();
    expect.assertions(4);
    try {
      await fsPromises.writeFile(
        join(String(dir), "f.txt"),
        (async function* () {
          yield "a";
          ac.abort();
          yield "b";
        })(),
        { signal: ac.signal },
      );
    } catch (err) {
      expectNodeAbortError(err, ac.signal.reason);
    }
  });

  test("callback readFile and writeFile with a pre-aborted signal", async () => {
    await using dir = tempDir("fs-abort-callback", { "f.txt": "hello" });
    const signal = AbortSignal.abort();
    const readErr = await new Promise(resolve => fs.readFile(join(String(dir), "f.txt"), { signal }, resolve));
    expectNodeAbortError(readErr, signal.reason);
    const writeErr = await new Promise(resolve => fs.writeFile(join(String(dir), "o.txt"), "x", { signal }, resolve));
    expectNodeAbortError(writeErr, signal.reason);
  });
});

describe("a call that takes a FileHandle", () => {
  it("does not let it be collected", async () => {
    using dir = tempDir("fs-promises-handle-held", {});
    const { promise: gate, resolve: openGate } = Promise.withResolvers();
    const start = async index => {
      const handle = await open(join(String(dir), "file" + index), "w");
      async function* chunks() {
        await gate;
        yield "chunk";
      }
      return { weak: new WeakRef(handle), call: fsPromises.writeFile(handle, chunks()) };
    };
    const started = await Promise.all(Array.from({ length: 20 }, (_, index) => start(index)));
    for (let turn = 0; turn < 3; turn++) {
      await new Promise(resolve => setImmediate(resolve));
      Bun.gc(true);
    }
    const handles = started.map(({ weak }) => weak.deref());
    openGate();
    const results = await Promise.allSettled(started.map(({ call }) => call));
    await Promise.all(handles.map(handle => handle?.close()));
    expect(handles.filter(Boolean).length).toBe(20);
    expect(results.filter(({ status }) => status === "rejected")).toEqual([]);
  });

  // Each call waits for the other end of a FIFO.
  const data = Buffer.alloc(1024 * 1024, "x");
  it.skipIf(isWindows).each([
    ["readFile", "r", []],
    ["writeFile", "w", [data]],
    ["appendFile", "w", [data]],
  ])("does not let it be collected: %s of a FIFO", async (name, flags, args) => {
    using dir = tempDir("fs-promises-handle-fifo", {});
    const path = join(String(dir), "fifo");
    mkfifo(path);
    // Non-blocking, so that draining it ends once the call settles, even if it fails early.
    const otherEnd = fs.openSync(path, fs.constants.O_RDWR | fs.constants.O_NONBLOCK);
    let otherEndIsOpen = true;
    let handle;
    let result;
    let drained = 0;
    try {
      const start = async () => {
        const handle = await open(path, flags);
        return { weak: new WeakRef(handle), call: fsPromises[name](handle, ...args) };
      };
      const { weak, call } = await start();
      let settled = false;
      const outcome = Promise.allSettled([call]).finally(() => {
        settled = true;
      });
      for (let turn = 0; turn < 3; turn++) {
        await new Promise(resolve => setImmediate(resolve));
        Bun.gc(true);
      }
      handle = weak.deref();

      if (name === "readFile") {
        fs.writeSync(otherEnd, "x");
        fs.closeSync(otherEnd);
        otherEndIsOpen = false;
      } else {
        const buffer = Buffer.alloc(64 * 1024);
        while (true) {
          const last = settled;
          try {
            drained += fs.readSync(otherEnd, buffer);
          } catch (error) {
            if (error.code !== "EAGAIN") throw error;
            // Nothing left to read, and the call had already settled.
            if (last) break;
            await new Promise(resolve => setImmediate(resolve));
          }
        }
      }
      [result] = await outcome;
    } finally {
      if (otherEndIsOpen) fs.closeSync(otherEnd);
      await handle?.close();
    }
    expect(handle).toBeDefined();
    expect(result).toEqual({
      status: "fulfilled",
      value: name === "readFile" ? Buffer.from("x") : undefined,
    });
    expect(drained).toBe(name === "readFile" ? 0 : data.length);
  });

  it("does not make close() wait for it", async () => {
    using dir = tempDir("fs-promises-handle-closed", {});
    const path = join(String(dir), "file");
    const handle = await open(path, "w");
    // The write goes to a duplicate of the descriptor.
    async function* chunks() {
      try {
        yield "chunk";
      } finally {
        await handle.close();
      }
    }
    await fsPromises.writeFile(handle, chunks());
    expect(handle.fd).toBe(-1);
    expect(fs.readFileSync(path, "utf8")).toBe("chunk");
  });
});

describe("FileHandle's close() is not an async function", () => {
  const error = new Error("from a listener");
  const fail = () => {
    throw error;
  };

  it("returns one promise while an operation is in flight", async () => {
    await using handle = await fsPromises.open(import.meta.path);
    const stat = handle.stat();
    expect(handle.close()).toBe(handle.close());
    await stat;
  });

  it("throws what a 'close' listener throws", async () => {
    await using handle = await fsPromises.open(import.meta.path);
    assert.throws(handle.on("close", fail).close, error);
    expect(handle.fd).toBe(-1);
  });

  it.each([false, true])("a stream emits what a 'close' listener throws (flush: %p)", async flush => {
    using dir = tempDir("handle-close-listener", {});
    await using handle = await fsPromises.open(join(String(dir), "file"), "w");
    const stream = handle.on("close", fail).createWriteStream({ flush }).end("data");
    expect(await new Promise(resolve => stream.on("error", resolve).on("close", resolve))).toBe(error);
    expect([stream.fd, handle.fd]).toEqual([null, -1]);
  });
});

it.each([
  ["URL", Bun.pathToFileURL],
  ["Buffer", path => Buffer.from(path)],
])("appendFile() appends an iterable to a path given as a %s", async (_, convert) => {
  using dir = tempDir("append-iterable", { "file.txt": "0123" });
  const path = join(String(dir), "file.txt");
  await fs.promises.appendFile(convert(path), ["a", "b"]);
  expect(fs.readFileSync(path, "utf8")).toBe("0123ab");
});

it("FileHandle's close() is bound to its handle", async () => {
  await using first = await fsPromises.open(import.meta.path);
  await using second = await fsPromises.open(import.meta.path);

  await first.close.call(second);
  expect([first.fd === -1, second.fd === -1]).toEqual([true, false]);

  await second.stat().finally(second.close);
  expect(second.fd).toBe(-1);
});
