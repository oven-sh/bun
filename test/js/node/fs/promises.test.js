import { AsyncLocalStorage } from "async_hooks";
import { bunEnv, bunExe, isWindows, tempDir, tempDirWithFiles } from "harness";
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

// Nothing can create a path under a file.
const missingUnderThisFile = join(import.meta.path, "missing");

// The names of the `at async` frames of an error. The tests below also print this function into the scripts of their children.
const asyncFrameNames = e =>
  String(e.stack)
    .split("\n")
    .filter(line => line.includes("at async "))
    .map(line => line.trim().split(" ")[2]);

// The syscall of the error that `fn` rejects with, and the names of its leading `at async` frames down to this helper.
async function rejectionOf(fn, run) {
  try {
    await run(fn);
  } catch (e) {
    const names = asyncFrameNames(e);
    return { syscall: e.syscall, asyncFrames: names.slice(0, names.indexOf("rejectionOf") + 1) };
  }
  expect.unreachable();
}

// An AsyncLocalStorage turns the tracking of async contexts on for the rest of the process.
const trackedContexts = [
  ["outside AsyncLocalStorage.run()", fn => (new AsyncLocalStorage(), fn())],
  ["inside AsyncLocalStorage.run()", fn => new AsyncLocalStorage().run({}, fn)],
];

describe("fs.promises async stack through finally()", () => {
  const missing = missingUnderThisFile;

  describe.each(trackedContexts)("%s", (_, run) => {
    test("on the promise that rejects", async () => {
      async function finallyOnRejected() {
        await readFile(missing).finally(() => {});
      }
      expect(await rejectionOf(finallyOnRejected, run)).toEqual({
        syscall: "open",
        asyncFrames: ["finallyOnRejected", "rejectionOf"],
      });
    });

    test("further up the await chain", async () => {
      async function inner() {
        await readFile(missing);
      }
      async function finallyFurtherUp() {
        await inner().finally(() => {});
      }
      expect(await rejectionOf(finallyFurtherUp, run)).toEqual({
        syscall: "open",
        asyncFrames: ["inner", "finallyFurtherUp", "rejectionOf"],
      });
    });

    test("twice", async () => {
      async function finallyTwice() {
        await readFile(missing)
          .finally(() => {})
          .finally(() => {});
      }
      expect(await rejectionOf(finallyTwice, run)).toEqual({
        syscall: "open",
        asyncFrames: ["finallyTwice", "rejectionOf"],
      });
    });

    // Node lists no user frame here. Bun follows the newest reaction of a promise.
    test("as the newest reaction, after a catch()", async () => {
      async function finallyAfterCatch() {
        const promise = readFile(missing);
        promise.catch(() => {});
        await promise.finally(() => {});
      }
      expect(await rejectionOf(finallyAfterCatch, run)).toEqual({
        syscall: "open",
        asyncFrames: ["finallyAfterCatch", "rejectionOf"],
      });
    });
  });

  // These reactions have no promise and no record to read the next promise from.
  test("a Promise subclass still rejects with the error", async () => {
    class MyPromise extends Promise {}
    async function catchOnSubclass() {
      await MyPromise.resolve(readFile(missing)).catch(e => {
        throw e;
      });
    }
    async function finallyOnSubclass() {
      await MyPromise.resolve(readFile(missing)).finally(() => {});
    }
    expect(await catchOnSubclass().catch(e => e.syscall)).toBe("open");
    expect(await finallyOnSubclass().catch(e => e.syscall)).toBe("open");
  });
});

// A streaming reaction has no cell either: its context holds the promise that was returned.
describe.each(["compileStreaming", "instantiateStreaming"])(
  "fs.promises async stack through WebAssembly.%s()",
  method => {
    test.each(trackedContexts)("%s", async (_, run) => {
      async function streams() {
        await WebAssembly[method](readFile(missingUnderThisFile), {});
      }
      expect(await rejectionOf(streams, run)).toEqual({ syscall: "open", asyncFrames: ["streams", "rejectionOf"] });
    });
  },
);

describe("fs.promises async stack in a child process", () => {
  // FileHandle.prototype.close() awaits the native close through finally() itself. Node lists no frame here.
  test.concurrent("through FileHandle.close()", async () => {
    const script = `
      const { closeSync } = require("fs");
      const { open } = require("fs/promises");
      async function closer() {
        const handle = await open(process.execPath, "r");
        closeSync(handle.fd);
        await handle.close();
      }
      closer().catch(e => console.log(e.syscall, (${asyncFrameNames})(e).join(" ")));
    `;
    await using proc = Bun.spawn({ cmd: [bunExe(), "-e", script], env: bunEnv, stdout: "pipe", stderr: "pipe" });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    // A build with debug assertions warns on stderr when a closed descriptor is closed.
    expect({ stdout, stderr, exitCode }).toEqual({ stdout: "close closer\n", stderr: expect.any(String), exitCode: 0 });
  });

  // This child makes no AsyncLocalStorage, so it never tracks async contexts.
  test.concurrent("through finally() and WebAssembly streaming without async context tracking", async () => {
    const script = `
      const { readFile } = require("fs/promises");
      const missing = ${JSON.stringify(missingUnderThisFile)};
      async function viaFinally() {
        await readFile(missing).finally(() => {});
      }
      async function viaCompileStreaming() {
        await WebAssembly.compileStreaming(readFile(missing));
      }
      async function viaInstantiateStreaming() {
        await WebAssembly.instantiateStreaming(readFile(missing), {});
      }
      async function main() {
        for (const shape of [viaFinally, viaCompileStreaming, viaInstantiateStreaming]) {
          const e = await shape().catch(e => e);
          console.log(e.syscall, (${asyncFrameNames})(e).join(" "));
        }
      }
      main();
    `;
    await using proc = Bun.spawn({ cmd: [bunExe(), "-e", script], env: bunEnv, stdout: "pipe", stderr: "pipe" });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout, stderr, exitCode }).toEqual({
      stdout: "open viaFinally main\nopen viaCompileStreaming main\nopen viaInstantiateStreaming main\n",
      stderr: "",
      exitCode: 0,
    });
  });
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
  expect(asyncFrameNames(caught)[0]).toBe("caller");
});

// The reaction of an element has the context of the combinator as its cell. The promise that the combinator returned is in that context.
describe("fs.promises async stack through Promise.all(), allSettled() and any()", () => {
  const missing = missingUnderThisFile;
  const again = e => {
    throw e;
  };
  const firstReason = e => {
    throw e.errors[0];
  };
  // Each gives a promise that rejects with the error of `element`.
  const shapes = {
    "Promise.all()": element => Promise.all([element]),
    "Promise.all(), as the second element": element => Promise.all([new Promise(() => {}), element]),
    "Promise.all(), as both elements": element => Promise.all([element, element]),
    "Promise.all() inside Promise.all()": element => Promise.all([Promise.all([element])]),
    "Promise.all(), then then()": element => Promise.all([element]).then(values => values),
    "Promise.all() that an async function returns": element => (async () => Promise.all([element]))(),
    "Promise.all(), then finally()": element => Promise.all([element]).finally(() => {}),
    "finally(), then Promise.all()": element => Promise.all([element.finally(() => {})]),
    "Promise.allSettled()": element =>
      Promise.allSettled([element]).then(results => {
        throw results[0].reason;
      }),
    "Promise.any()": element => Promise.any([element]).catch(firstReason),
    // The second element is still pending when the first rejects. Node lists no user frame here. Bun follows the newest reaction of a promise.
    "Promise.any(), while another element is pending": element =>
      Promise.any([element, element.catch(again)]).catch(firstReason),
    "Promise.allKeyed()": element => Promise.allKeyed({ key: element }),
    "Promise.allSettledKeyed()": element =>
      Promise.allSettledKeyed({ key: element }).then(results => {
        throw results.key.reason;
      }),
    // Never lost: the cell of this reaction is the promise that race() returned.
    "Promise.race()": element => Promise.race([element]),
  };

  describe.each(trackedContexts)("%s", (_, run) => {
    // An option of the engine turns the keyed combinators on.
    test.each(Object.keys(shapes).filter(name => !name.includes("Keyed") || Promise.allKeyed))("%s", async name => {
      const behind = shapes[name];
      async function inner() {
        await readFile(missing);
      }
      async function onTheOperation() {
        await behind(readFile(missing));
      }
      async function onAFunction() {
        await behind(inner());
      }
      // The reactions of a promise with more than one are a list, not a field of the promise.
      async function asTheNewestReaction() {
        const promise = readFile(missing);
        promise.catch(() => {});
        await behind(promise);
      }
      expect({
        onTheOperation: await rejectionOf(onTheOperation, run),
        onAFunction: await rejectionOf(onAFunction, run),
        asTheNewestReaction: await rejectionOf(asTheNewestReaction, run),
      }).toEqual({
        onTheOperation: { syscall: "open", asyncFrames: ["onTheOperation", "rejectionOf"] },
        onAFunction: { syscall: "open", asyncFrames: ["inner", "onAFunction", "rejectionOf"] },
        asTheNewestReaction: { syscall: "open", asyncFrames: ["asTheNewestReaction", "rejectionOf"] },
      });
    });
  });

  // Each function of a ring waits for the next. The walk ends where it meets one again.
  test("a ring of promises lists each function once", async () => {
    const script = `
      const { stat } = require("fs/promises");
      Error.stackTraceLimit = 400;
      let whole;
      async function inner() {
        await 0;
        await stat(${JSON.stringify(missing)});
      }
      async function waits() {
        await 0;
        await whole;
      }
      async function owns() {
        await Promise.all([inner(), waits()]);
      }
      whole = owns();
      whole.catch(e => console.log(e.syscall, (${asyncFrameNames})(e).join(" ")));
    `;
    await using proc = Bun.spawn({ cmd: [bunExe(), "-e", script], env: bunEnv, stdout: "pipe", stderr: "pipe" });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout, stderr, exitCode }).toEqual({ stdout: "stat inner owns waits\n", stderr: "", exitCode: 0 });
  });

  // A hook is on for the whole process.
  test("with an async hook enabled", async () => {
    const script = `
      const { readFile } = require("fs/promises");
      require("async_hooks").createHook({ init() {}, promiseResolve() {} }).enable();
      async function awaits() {
        await Promise.all([readFile(${JSON.stringify(missing)})]);
      }
      awaits().catch(e => console.log(e.syscall, (${asyncFrameNames})(e).join(" ")));
    `;
    await using proc = Bun.spawn({ cmd: [bunExe(), "-e", script], env: bunEnv, stdout: "pipe", stderr: "pipe" });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout, stderr, exitCode }).toEqual({ stdout: "open awaits\n", stderr: "", exitCode: 0 });
  });

  describe("an error that a script gives to a stream", () => {
    // The read of the stream rejects with `error` while `consumer` waits for it behind the combinator.
    async function consumer(behind, error) {
      let controller;
      const stream = new ReadableStream({
        start(c) {
          controller = c;
        },
      });
      const read = behind(stream.getReader().read());
      queueMicrotask(() => controller.error(error));
      await read;
    }
    const combinators = ["Promise.all()", "Promise.allSettled()", "Promise.any()"];

    test.each(combinators)("keeps its own frames behind %s", async name => {
      function makes() {
        return new Error("made by a script");
      }
      const error = makes();
      expect(await consumer(shapes[name], error).catch(e => e)).toBe(error);
      expect(error.stack.split("\n")[1]).toStartWith("    at makes (");
    });

    // The attach takes an error with no frames for one that native code made: the stack becomes "Error: made by a script\n    at async consumer".
    // It does so behind a plain await already. https://github.com/oven-sh/bun/pull/46445 has the check.
    test.todo.each(combinators)("keeps the stack that the script assigned behind %s", async name => {
      const limit = Error.stackTraceLimit;
      Error.stackTraceLimit = 0;
      const error = new Error("made by a script");
      Error.stackTraceLimit = limit;
      const assigned = "Failure: made by a script\n    at fiber (library.js:1:1)";
      error.stack = assigned;
      expect(await consumer(shapes[name], error).catch(e => e)).toBe(error);
      expect(error.stack).toBe(assigned);
    });
  });
});

it("an unused FileHandle.writer() does not prevent close()", async () => {
  await using dir = tempDir("unused-writer", { "x.txt": "hello" });
  const fh = await fsPromises.open(join(dir, "x.txt"), "r+");
  fh.writer(); // never written to, never ended
  // must not hang: the writer only refs the handle once a write happens
  await fh.close();
  expect(fh.fd).toBe(-1);
});

it("sources created before close() refuse to use the stale fd", async () => {
  await using dir = tempDir("stale-fd", { "x.txt": "hello" });
  const file = join(dir, "x.txt");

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
  const target = join(dir, "sub");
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
  const fh = await fsPromises.open(join(dir, "x.txt"), "r");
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
    const fh = await fsPromises.open(join(dir, "a.bin"), "w");
    const w = fh.writer({ autoClose: true });
    const big = Buffer.alloc(8 << 20, 65);
    const pending = w.write(big);
    w.fail(new Error("stop"));
    await pending; // must not reject with EBADF
    expect(fs.statSync(join(dir, "a.bin")).size).toBe(big.byteLength);
    expect(fh.fd).toBe(-1); // deferred teardown closed the handle
  }
  // end() while a write is pending waits for it and reports all bytes
  {
    const fh = await fsPromises.open(join(dir, "b.bin"), "w");
    const w = fh.writer({ autoClose: true });
    const big = Buffer.alloc(8 << 20, 66);
    const pending = w.write(big);
    const total = await w.end();
    await pending;
    expect(total).toBe(big.byteLength);
    expect(fs.statSync(join(dir, "b.bin")).size).toBe(big.byteLength);
    expect(fh.fd).toBe(-1);
  }
});

it("teardown waits for every concurrent in-flight write", async () => {
  await using dir = tempDir("writer-concurrent", { "a.bin": "" });
  const fh = await fsPromises.open(join(dir, "a.bin"), "w");
  const w = fh.writer({ autoClose: true, start: 0 });
  const big = Buffer.alloc(4 << 20, 65);
  // two unawaited writes in flight; the first one finishing must not run the
  // deferred teardown while the second is still on the threadpool
  const p1 = w.write(big);
  const p2 = w.write(big);
  w.fail(new Error("stop"));
  await p1;
  await p2; // must not reject with EBADF
  expect(fs.statSync(join(dir, "a.bin")).size).toBe(big.byteLength * 2);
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
      await fsPromises.readFile(join(dir, "f.txt"), { signal });
    } catch (err) {
      expectNodeAbortError(err, signal.reason);
    }
  });

  test("readFile with a custom abort reason", async () => {
    await using dir = tempDir("fs-abort-readfile-reason", { "f.txt": "hello" });
    const reason = new Error("my reason");
    expect.assertions(4);
    try {
      await fsPromises.readFile(join(dir, "f.txt"), { signal: AbortSignal.abort(reason) });
    } catch (err) {
      expectNodeAbortError(err, reason);
    }
  });

  test("readFile aborted while in flight", async () => {
    await using dir = tempDir("fs-abort-readfile-inflight", { "f.txt": "hello" });
    const ac = new AbortController();
    const reason = new Error("stop");
    const promise = fsPromises.readFile(join(dir, "f.txt"), { signal: ac.signal });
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
    const promise = fsPromises.readFile(join(dir, "f.txt"), { signal: ac.signal });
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
      await fsPromises.appendFile(join(dir, "f.txt"), "data", { signal });
    } catch (err) {
      expectNodeAbortError(err, signal.reason);
    }
  });

  test("writeFile with a pre-aborted signal", async () => {
    await using dir = tempDir("fs-abort-writefile", {});
    const signal = AbortSignal.abort();
    expect.assertions(4);
    try {
      await fsPromises.writeFile(join(dir, "f.txt"), "data", { signal });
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
        join(dir, "f.txt"),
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
        join(dir, "f.txt"),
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
    const readErr = await new Promise(resolve => fs.readFile(join(dir, "f.txt"), { signal }, resolve));
    expectNodeAbortError(readErr, signal.reason);
    const writeErr = await new Promise(resolve => fs.writeFile(join(dir, "o.txt"), "x", { signal }, resolve));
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
