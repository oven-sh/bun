import { exposedInternals } from "bun:internal-for-testing";
import { describe, expect, it, jest } from "bun:test";
import { bunEnv, bunExe, bunRun, isGlibcVersionAtLeast, isMacOS, tempDir, tmpdirSync } from "harness";
import { EventEmitter } from "node:events";
import { createReadStream, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import {
  Duplex,
  duplexPair,
  finished,
  PassThrough,
  pipeline,
  Readable,
  Stream,
  Transform,
  Writable,
} from "node:stream";
import { text } from "node:stream/consumers";
import { finished as finishedP } from "node:stream/promises";
import { join } from "path";

describe("Readable", () => {
  it("should be able to be created without _construct method defined", done => {
    const readable = new Readable({
      read() {
        this.push("Hello World!\n");
        this.push(null);
      },
    });
    expect(readable instanceof Readable).toBe(true);
    let data = "";
    readable.on("data", chunk => {
      data += chunk.toString();
    });
    readable.on("end", () => {
      expect(data).toBe("Hello World!\n");
      done();
    });
  });

  it("should be able to be piped via .pipe", done => {
    const readable = new Readable({
      read() {
        this.push("Hello World!");
        this.push(null);
      },
    });

    const writable = new Writable({
      write(chunk, encoding, callback) {
        expect(chunk.toString()).toBe("Hello World!");
        callback();
        done();
      },
    });

    readable.pipe(writable);
  });

  it("should be able to be piped via .pipe, issue #3607", done => {
    const path = `${tmpdir()}/${Date.now()}.testReadStreamEmptyFile.txt`;
    writeFileSync(path, "");
    const stream = createReadStream(path);
    stream.on("error", err => {
      done(err);
    });

    let called = false;
    const writable = new Writable({
      write(chunk, encoding, callback) {
        called = true;
        callback();
      },
    });
    writable.on("finish", () => {
      try {
        expect(called).toBeFalse();
      } catch (err) {
        return done(err);
      }
      done();
    });

    stream.pipe(writable);
  });

  it("should be able to be piped via .pipe, issue #3668", done => {
    const path = `${tmpdir()}/${Date.now()}.testReadStream.txt`;
    writeFileSync(path, "12345");
    const stream = createReadStream(path, { start: 0, end: 4 });

    const writable = new Writable({
      write(chunk, encoding, callback) {
        try {
          expect(chunk.toString()).toBe("12345");
        } catch (err) {
          done(err);
          return;
        }
        callback();
        done();
      },
    });

    stream.on("error", err => {
      done(err);
    });

    stream.pipe(writable);
  });

  it("should be able to be piped via .pipe, both start and end are 0", done => {
    const path = `${tmpdir()}/${Date.now()}.testReadStream2.txt`;
    writeFileSync(path, "12345");
    const stream = createReadStream(path, { start: 0, end: 0 });

    const writable = new Writable({
      write(chunk, encoding, callback) {
        try {
          // Both start and end are inclusive and start counting at 0.
          expect(chunk.toString()).toBe("1");
        } catch (err) {
          done(err);
          return;
        }
        callback();
        done();
      },
    });

    stream.on("error", err => {
      done(err);
    });

    stream.pipe(writable);
  });

  it("should be able to be piped via .pipe with a large file", done => {
    const data = Buffer.allocUnsafe(768 * 1024)
      .fill("B")
      .toString();
    const length = data.length;
    const path = `${tmpdir()}/${Date.now()}.testReadStreamLargeFile.txt`;
    writeFileSync(path, data);
    const stream = createReadStream(path, { start: 0, end: length - 1 });

    let res = "";
    let count = 0;
    const writable = new Writable({
      write(chunk, encoding, callback) {
        count += 1;
        res += chunk;
        callback();
      },
    });
    writable.on("finish", () => {
      try {
        expect(res).toEqual(data);
        expect(count).toBeGreaterThan(1);
      } catch (err) {
        return done(err);
      }
      done();
    });
    stream.on("error", err => {
      done(err);
    });
    stream.pipe(writable);
  });

  it.todo("should have the correct fields in _events", () => {
    const s = Readable({});
    expect(s._events).toHaveProperty("close");
    expect(s._events).toHaveProperty("error");
    expect(s._events).toHaveProperty("prefinish");
    expect(s._events).toHaveProperty("finish");
    expect(s._events).toHaveProperty("drain");
  });
});

describe("createReadStream", () => {
  it("should allow the options argument to be omitted", done => {
    const testData = "Hello world";
    const path = join(tmpdir(), `${Date.now()}-testNoOptions.txt`);
    writeFileSync(path, testData);
    const stream = createReadStream(path);

    let data = "";
    stream.on("data", chunk => {
      data += chunk.toString();
    });
    stream.on("end", () => {
      expect(data).toBe(testData);
      done();
    });
  });

  it("should interpret the option argument as encoding if it's a string", done => {
    const testData = "Hello world";
    const path = join(tmpdir(), `${Date.now()}-testEncodingArgument.txt`);
    writeFileSync(path, testData);
    const stream = createReadStream(path);

    let data = "";
    stream.on("data", chunk => {
      data += chunk.toString("base64");
    });
    stream.on("end", () => {
      expect(data).toBe(btoa(testData));
      done();
    });
  });

  it("should emit readable on end", async () => {
    expect(await bunRun(join(import.meta.dir, "emit-readable-on-end.js"))).toSpawn();
  });
});

describe("Writable", () => {
  it.todo("should have the correct fields in _events", () => {
    const s = Writable({});
    expect(s._events).toHaveProperty("close");
    expect(s._events).toHaveProperty("error");
    expect(s._events).toHaveProperty("prefinish");
    expect(s._events).toHaveProperty("finish");
    expect(s._events).toHaveProperty("drain");
  });
});

describe("Duplex", () => {
  it("should allow subclasses to be derived via .call() on class", () => {
    function Subclass(opts) {
      if (!(this instanceof Subclass)) return new Subclass(opts);
      Duplex.call(this, opts);
    }

    Object.setPrototypeOf(Subclass.prototype, Duplex.prototype);
    Object.setPrototypeOf(Subclass, Duplex);

    const subclass = new Subclass();
    expect(subclass instanceof Duplex).toBe(true);
  });

  it.todo("should have the correct fields in _events", () => {
    const s = Duplex({});
    expect(s._events).toHaveProperty("close");
    expect(s._events).toHaveProperty("error");
    expect(s._events).toHaveProperty("prefinish");
    expect(s._events).toHaveProperty("finish");
    expect(s._events).toHaveProperty("drain");
    expect(s._events).toHaveProperty("data");
    expect(s._events).toHaveProperty("end");
    expect(s._events).toHaveProperty("readable");
  });
});

describe("Transform", () => {
  it("should allow subclasses to be derived via .call() on class", () => {
    function Subclass(opts) {
      if (!(this instanceof Subclass)) return new Subclass(opts);
      Transform.call(this, opts);
    }

    Object.setPrototypeOf(Subclass.prototype, Transform.prototype);
    Object.setPrototypeOf(Subclass, Transform);

    const subclass = new Subclass();
    expect(subclass instanceof Transform).toBe(true);
  });

  it.todo("should have the correct fields in _events", () => {
    const s = Transform({});
    expect(s._events).toHaveProperty("close");
    expect(s._events).toHaveProperty("error");
    expect(s._events).toHaveProperty("prefinish");
    expect(s._events).toHaveProperty("finish");
    expect(s._events).toHaveProperty("drain");
    expect(s._events).toHaveProperty("data");
    expect(s._events).toHaveProperty("end");
    expect(s._events).toHaveProperty("readable");
  });
});

describe("PassThrough", () => {
  it("should allow subclasses to be derived via .call() on class", () => {
    function Subclass(opts) {
      if (!(this instanceof Subclass)) return new Subclass(opts);
      PassThrough.call(this, opts);
    }

    Object.setPrototypeOf(Subclass.prototype, PassThrough.prototype);
    Object.setPrototypeOf(Subclass, PassThrough);

    const subclass = new Subclass();
    expect(subclass instanceof PassThrough).toBe(true);
  });

  it.todo("should have the correct fields in _events", () => {
    const s = PassThrough({});
    expect(s._events).toHaveProperty("close");
    expect(s._events).toHaveProperty("error");
    expect(s._events).toHaveProperty("prefinish");
    expect(s._events).toHaveProperty("finish");
    expect(s._events).toHaveProperty("drain");
    expect(s._events).toHaveProperty("data");
    expect(s._events).toHaveProperty("end");
    expect(s._events).toHaveProperty("readable");
  });
});

const processStdInTest = `
const { Transform } = require("node:stream");

let totalChunkSize = 0;
const transform = new Transform({
  transform(chunk, _encoding, callback) {
    totalChunkSize += chunk.length;
    callback(null, "");
  },
});

process.stdin.pipe(transform).pipe(process.stdout);
process.stdin.on("end", () => console.log(totalChunkSize));
`;
describe("process.stdin", () => {
  it("should pipe correctly", async () => {
    const dir = join(tmpdir(), "process-stdin-test");
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "process-stdin-test.js"), processStdInTest, {});

    // A sufficiently large input to make at least four chunks
    const ARRAY_SIZE = 8_388_628;
    const typedArray = new Uint8Array(ARRAY_SIZE).fill(97);

    const { stdout, exited, stdin } = Bun.spawn({
      cmd: [bunExe(), "process-stdin-test.js"],
      cwd: dir,
      env: bunEnv,
      stdin: "pipe",
      stdout: "pipe",
      stderr: "inherit",
    });

    stdin.write(typedArray);
    await stdin.end();

    expect(await exited).toBe(0);
    expect(await stdout.text()).toBe(`${ARRAY_SIZE}\n`);
  });
});

it.if(isMacOS || isGlibcVersionAtLeast("2.36.0"))("TTY streams", () => {
  const { stdout, stderr, exitCode } = Bun.spawnSync({
    cmd: [bunExe(), "test", join(import.meta.dir, "tty-streams.fixture.js")],
    env: bunEnv,
    stdio: ["ignore", "pipe", "pipe"],
  });

  expect(stdout.toString()).toEqual(expect.stringContaining("bun test v1."));
  try {
    expect(stderr.toString()).toContain("0 fail");
  } catch (error) {
    throw new Error(stderr.toString());
  }
  expect(exitCode).toBe(0);
});

it("Readable.toWeb", async () => {
  const readable = new Readable({
    read() {
      this.push("Hello ");
      this.push("World!\n");
      this.push(null);
    },
  });

  const webReadable = Readable.toWeb(readable);
  expect(webReadable).toBeInstanceOf(ReadableStream);

  const result = await new Response(webReadable).text();
  expect(result).toBe("Hello World!\n");
});

it("Readable.fromWeb", async () => {
  const readable = Readable.fromWeb(
    new ReadableStream({
      start(controller) {
        controller.enqueue("Hello ");
        controller.enqueue("World!\n");
        controller.close();
      },
    }),
  );
  expect(readable).toBeInstanceOf(Readable);

  const chunks = [];
  for await (const chunk of readable) {
    chunks.push(chunk);
  }
  expect(Buffer.concat(chunks).toString()).toBe("Hello World!\n");
});

// fromWeb assigns stream.$bunNativePtr on the node Readable. When user code grafts
// ReadableStream.prototype into the node stream prototype chain, that put used to
// reach ReadableStream's private custom setter with the Readable as the receiver,
// writing a JSValue through a type-confused pointer into the Readable's own
// property storage (observable below as a clobbered Symbol(kCapture) slot).
it("Readable.fromWeb with ReadableStream.prototype grafted into the prototype chain", async () => {
  await using proc = Bun.spawn({
    cmd: [
      bunExe(),
      "-e",
      `
        const { Readable } = require("node:stream");
        const { EventEmitter } = require("node:events");
        const snap = o => Object.fromEntries(Reflect.ownKeys(o).map(k => [String(k), Object.prototype.toString.call(o[k])]));
        const before = snap(Readable.fromWeb(new Response("x").body));
        Object.setPrototypeOf(EventEmitter.prototype, ReadableStream.prototype);
        const stream = Readable.fromWeb(new Response("y").body);
        const after = snap(stream);
        for (const key in before) {
          if (before[key] !== after[key]) throw new Error("clobbered own slot " + key + ": " + before[key] + " -> " + after[key]);
        }
        const chunks = [];
        for await (const chunk of stream) chunks.push(chunk);
        console.log("read:" + Buffer.concat(chunks).toString());
      `,
    ],
    env: bunEnv,
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect(stderr).toBe("");
  expect(stdout).toBe("read:y\n");
  expect(exitCode).toBe(0);
});

// An error from the underlying web stream must surface on the node Readable as an
// 'error' event (and destroy it), not as a global unhandled rejection.
it("Readable.fromWeb propagates web stream errors to 'error' and destroys", async () => {
  await using proc = Bun.spawn({
    cmd: [
      bunExe(),
      "-e",
      `
        const { Readable } = require("node:stream");
        process.on("unhandledRejection", e => {
          console.log("UNHANDLED:" + (e && e.message));
        });
        const web = new ReadableStream({
          start(c) { c.enqueue(new Uint8Array([1, 2, 3])); },
          pull() { throw new Error("boom"); },
        });
        const r = Readable.fromWeb(web);
        r.on("data", d => console.log("DATA:" + d.length));
        r.on("end", () => console.log("END"));
        r.on("error", e => console.log("ERROR:" + e.message));
        r.on("close", () => {
          console.log("CLOSE errored=" + (r.errored && r.errored.message) + " destroyed=" + r.destroyed);
        });
      `,
    ],
    env: bunEnv,
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ out: stdout.trim().split("\n"), err: stderr }).toEqual({
    out: ["DATA:3", "ERROR:boom", "CLOSE errored=boom destroyed=true"],
    err: "",
  });
  expect(exitCode).toBe(0);
});

it("Readable.fromWeb on an already-errored web stream emits 'error' and destroys", async () => {
  const web = new ReadableStream({
    start(c) {
      c.error(new Error("start-boom"));
    },
  });
  const r = Readable.fromWeb(web);
  const { promise, resolve, reject } = Promise.withResolvers();
  r.on("error", resolve);
  r.on("end", () => reject(new Error("should not end")));
  r.resume();
  const err = await promise;
  expect(err.message).toBe("start-boom");
  expect(r.destroyed).toBe(true);
  expect(r.errored?.message).toBe("start-boom");
});

// Delivering a 64 KiB file chunk re-enters the native reader: push() over the
// highWaterMark pauses it, and the next _read unpauses it mid-delivery. On
// Windows that used to free the buffer an in-flight file read was still
// writing into, corrupting the heap (#39890).
it("Readable.fromWeb(Bun.file().stream()) survives pause/unpause during chunk delivery (#39890)", async () => {
  using dir = tempDir("fromweb-file-39890", {
    "repro.ts": `
      import { Readable } from "node:stream";
      const big = Buffer.alloc(1024 * 1024, 0x61);
      await Bun.write("big.bin", big);
      const parts = [];
      for await (const chunk of Readable.fromWeb(Bun.file("big.bin").stream())) {
        parts.push(chunk);
      }
      const out = Buffer.concat(parts);
      if (!out.equals(big)) throw new Error("round-trip mismatch: " + out.length);
      console.log("OK");
    `,
  });
  await using proc = Bun.spawn({
    cmd: [bunExe(), "repro.ts"],
    env: bunEnv,
    cwd: String(dir),
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ stdout, stderr }).toEqual({ stdout: "OK\n", stderr: "" });
  expect(exitCode).toBe(0);
});

it("Readable.fromWeb piped to a Writable surfaces web stream errors on the destination", async () => {
  await using proc = Bun.spawn({
    cmd: [
      bunExe(),
      "-e",
      `
        const { Readable, Writable, pipeline } = require("node:stream");
        process.on("unhandledRejection", e => {
          console.log("UNHANDLED:" + (e && e.message));
        });
        const web = new ReadableStream({
          start(c) { c.enqueue(new Uint8Array([1, 2, 3, 4, 5])); },
          pull() { return Promise.reject(new Error("net-fail")); },
        });
        let written = 0;
        const dest = new Writable({
          write(chunk, enc, cb) { written += chunk.length; cb(); },
        });
        pipeline(Readable.fromWeb(web), dest, err => {
          console.log("PIPELINE err=" + (err && err.message) + " written=" + written);
        });
      `,
    ],
    env: bunEnv,
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ out: stdout.trim(), err: stderr }).toEqual({
    out: "PIPELINE err=net-fail written=5",
    err: "",
  });
  expect(exitCode).toBe(0);
});

it("Readable.fromWeb async iteration rejects with the web stream error", async () => {
  const web = new ReadableStream({
    start(c) {
      c.enqueue(new Uint8Array([9]));
    },
    pull() {
      throw new Error("iter-boom");
    },
  });
  const r = Readable.fromWeb(web);
  let err;
  try {
    for await (const _ of r) {
    }
  } catch (e) {
    err = e;
  }
  expect(err?.message).toBe("iter-boom");
  expect(r.destroyed).toBe(true);
});

it("Readable.fromWeb destroyed before the first read cancels the web stream", async () => {
  let cancelReason;
  const web = new ReadableStream({
    cancel(reason) {
      cancelReason = reason;
    },
  });
  const r = Readable.fromWeb(web);
  const { promise, resolve } = Promise.withResolvers();
  r.on("error", () => {});
  r.on("close", resolve);
  r.destroy(new Error("user-destroy"));
  await promise;
  expect(cancelReason?.message).toBe("user-destroy");
  expect(r.destroyed).toBe(true);
});

it("Readable.fromWeb: breaking out of for-await cancels the web source with ABORT_ERR", async () => {
  let cancelReason;
  const web = new ReadableStream({
    start(c) {
      for (let i = 0; i < 6; i++) c.enqueue(new Uint8Array(64).fill(i));
      c.close();
    },
    cancel(reason) {
      cancelReason = reason;
    },
  });
  const r = Readable.fromWeb(web);
  r.on("error", () => {});
  const closed = new Promise(resolve => r.once("close", resolve));
  let seen = 0;
  for await (const chunk of r) {
    seen++;
    break;
    void chunk;
  }
  await closed;
  expect(seen).toBe(1);
  expect({ code: cancelReason?.code, name: cancelReason?.name }).toEqual({ code: "ABORT_ERR", name: "AbortError" });
});

it("Readable.fromWeb: destroy(err) after consuming a chunk cancels the web source with that error", async () => {
  let cancelReason;
  const web = new ReadableStream({
    start(c) {
      for (let i = 0; i < 6; i++) c.enqueue(new Uint8Array(64).fill(i));
      c.close();
    },
    cancel(reason) {
      cancelReason = reason;
    },
  });
  const r = Readable.fromWeb(web);
  r.on("error", () => {});
  const closed = new Promise(resolve => r.once("close", resolve));
  const gotData = new Promise(resolve => r.once("data", resolve));
  const first = await gotData;
  expect(first.length).toBe(64);
  r.destroy(new RangeError("consumer-gone"));
  await closed;
  expect({ name: cancelReason?.name, message: cancelReason?.message }).toEqual({
    name: "RangeError",
    message: "consumer-gone",
  });
});

it.each(["before the first read", "after a chunk"])(
  "Readable.fromWeb: destroy() %s emits no 'error' if the source's cancel() rejects, as in Node",
  async when => {
    const web = new ReadableStream({
      pull(c) {
        c.enqueue(new Uint8Array(1));
      },
      cancel() {
        return Promise.reject(new Error("cancel failed"));
      },
    });
    const r = Readable.fromWeb(web);
    const events = [];
    r.on("error", err => events.push(err.message));
    const closed = new Promise(resolve => r.once("close", resolve));
    if (when === "after a chunk") await new Promise(resolve => r.once("data", resolve));
    r.destroy();
    await closed;
    expect({ events, errored: r.errored }).toEqual({ events: [], errored: null });
  },
);

// Like Node's modules, the adapter never calls a reportError that the program has put on globalThis.
it("Readable.fromWeb: what a _destroy() callback throws is an uncaught exception for a program with a reportError of its own", async () => {
  await using proc = Bun.spawn({
    cmd: [
      bunExe(),
      "-e",
      `
        const { Readable } = require("node:stream");
        const log = [];
        globalThis.reportError = error => void log.push("reportError of the program: " + error.message);
        process.on("uncaughtException", error => void log.push("uncaughtException: " + error.message));
        const readable = Readable.fromWeb(new ReadableStream({ pull(controller) { controller.enqueue("a"); } }));
        readable._destroy(null, () => {});
        setImmediate(() => {
          // Nothing is left to cancel: the callback runs inside _destroy().
          readable._destroy(null, () => {
            throw new Error("from the callback");
          });
          // Here something is, and the callback runs once cancel() has settled.
          Readable.fromWeb(new ReadableStream())._destroy(null, () => {
            throw new Error("from the callback after cancel()");
          });
          setImmediate(() => console.log(JSON.stringify(log)));
        });
      `,
    ],
    env: bunEnv,
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ log: JSON.parse(stdout.trim() || "null"), stderr }).toEqual({
    log: ["uncaughtException: from the callback", "uncaughtException: from the callback after cancel()"],
    stderr: "",
  });
  expect(exitCode).toBe(0);
});

it("Readable.fromWeb: destroy() returns before what its callback throws ends the process", async () => {
  await using proc = Bun.spawn({
    cmd: [
      bunExe(),
      "-e",
      `
        const { Readable } = require("node:stream");
        const readable = Readable.fromWeb(new ReadableStream({ start(controller) { controller.close(); } }));
        readable.resume().on("end", () => {
          readable.destroy(null, () => {
            throw new Error("from the callback");
          });
          console.log("returned");
        });
      `,
    ],
    env: bunEnv,
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect(stdout).toBe("returned\n");
  expect(stderr).toContain("error: from the callback");
  expect(exitCode).toBe(1);
});

describe("Readable.fromWeb() of a native stream that something has started", () => {
  // Each block has its own fill byte, so a chunk that is missing, repeated or out of order shows.
  const payload = Buffer.concat(Array.from({ length: 16 }, (_, i) => Buffer.alloc(64 * 1024, i)));
  const collect = async readable => Buffer.concat(await Array.fromAsync(readable));
  const failure = readable =>
    finishedP(readable).then(
      () => undefined,
      error => error,
    );
  const sources = {
    "Bun.file().stream()": path => Bun.file(path).stream(),
    "new Response(Bun.file()).body": path => new Response(Bun.file(path)).body,
    "new Blob().stream()": () => new Blob([payload]).stream(),
    "new Response(bytes).body": () => new Response(payload).body,
  };

  describe.each(Object.keys(sources))("%s", name => {
    const make = () => {
      const dir = tempDir("fromweb-started", { "payload.bin": payload });
      return { web: sources[name](join(String(dir), "payload.bin")), [Symbol.dispose]: () => dir[Symbol.dispose]() };
    };

    it("reads everything after a reader that read nothing", async () => {
      using made = make();
      made.web.getReader().releaseLock();
      expect((await collect(Readable.fromWeb(made.web))).equals(payload)).toBe(true);
    });

    it("reads the rest after a reader that read one chunk", async () => {
      using made = make();
      const reader = made.web.getReader();
      const { value } = await reader.read();
      reader.releaseLock();
      expect(Buffer.concat([value, await collect(Readable.fromWeb(made.web))]).equals(payload)).toBe(true);
    });

    it("ends without data after a reader that read to the end", async () => {
      using made = make();
      expect((await collect(made.web)).equals(payload)).toBe(true);
      expect((await collect(Readable.fromWeb(made.web))).length).toBe(0);
    });

    it("ends without data after cancel()", async () => {
      using made = make();
      await made.web.cancel();
      expect((await collect(Readable.fromWeb(made.web))).length).toBe(0);
    });

    it("reads everything if a getter in the options starts the stream", async () => {
      using made = make();
      let reads = 0;
      const readable = Readable.fromWeb(made.web, {
        get highWaterMark() {
          reads++;
          made.web.getReader().releaseLock();
          return 64 * 1024;
        },
      });
      expect(reads).toBe(1);
      expect((await collect(readable)).equals(payload)).toBe(true);
    });

    it("is locked from the call on, and still after 'end'", async () => {
      using made = make();
      made.web.getReader().releaseLock();
      const readable = Readable.fromWeb(made.web);
      const atTheCall = made.web.locked;
      expect(() => Readable.fromWeb(made.web)).toThrow(expect.objectContaining({ code: "ERR_INVALID_STATE" }));
      expect((await collect(readable)).equals(payload)).toBe(true);
      expect({ atTheCall, afterEnd: made.web.locked }).toEqual({ atTheCall: true, afterEnd: true });
    });

    it("fails with an AbortError if the signal is already aborted, and stays locked", async () => {
      using made = make();
      made.web.getReader().releaseLock();
      const reason = new Error("stop");
      const error = await failure(Readable.fromWeb(made.web, { signal: AbortSignal.abort(reason) }));
      expect({ name: error?.name, code: error?.code, cause: error?.cause, locked: made.web.locked }).toEqual({
        name: "AbortError",
        code: "ABORT_ERR",
        cause: reason,
        locked: true,
      });
    });

    it.each([
      ["highWaterMark", { highWaterMark: -1 }, "ERR_INVALID_ARG_VALUE"],
      ["signal", { signal: {} }, "ERR_INVALID_ARG_TYPE"],
    ])("stays locked if an invalid %s makes the Readable constructor throw", (_, options, code) => {
      using made = make();
      made.web.getReader().releaseLock();
      expect(() => Readable.fromWeb(made.web, options)).toThrow(expect.objectContaining({ code }));
      expect(made.web.locked).toBe(true);
    });
  });

  // The stream stays locked in each of these, so nothing else could close its source.
  // The child writes more than a pipe holds, so the result doesn't depend on when the pipe closes.
  describe.each([
    ["nothing has started", false],
    ["something has started", true],
  ])("a child's stdout that %s", (_, started) => {
    it.each([
      ["the Readable constructor throws", true],
      ["the signal is already aborted", false],
    ])("closes the source if %s", async (_, throws) => {
      const child = `
        const fs = require("fs");
        process.stdin.once("data", () => {
          let result = "written";
          try {
            for (let rest = Buffer.alloc(1024 * 1024, "x"); rest.length; ) rest = rest.subarray(fs.writeSync(1, rest));
          } catch (error) {
            result = "failed:" + error.code;
          }
          fs.writeSync(2, result);
          process.exit(0);
        });
      `;
      await using proc = Bun.spawn({
        cmd: [bunExe(), "-e", child],
        env: bunEnv,
        stdin: "pipe",
        stdout: "pipe",
        stderr: "pipe",
      });
      if (started) proc.stdout.getReader().releaseLock();
      if (throws) {
        const signal = {
          get aborted() {
            throw new Error("boom");
          },
          addEventListener() {},
          removeEventListener() {},
        };
        expect(() => Readable.fromWeb(proc.stdout, { signal })).toThrow("boom");
      } else {
        const error = await failure(Readable.fromWeb(proc.stdout, { signal: AbortSignal.abort() }));
        expect(error?.name).toBe("AbortError");
      }
      expect(proc.stdout.locked).toBe(true);
      proc.stdin.write("go");
      await proc.stdin.end();
      const [stderr, exitCode] = await Promise.all([proc.stderr.text(), proc.exited]);
      expect({ stderr, exitCode }).toEqual({ stderr: "failed:EPIPE", exitCode: 0 });
    });
  });

  // process.stdin reads from the stream that Bun.stdin.stream() returns, and pauses its source when it lets go of it.
  it.each([
    ["pause()", `process.stdin.pause();`],
    ["resume() and pause()", `process.stdin.resume(); process.stdin.pause();`],
    [
      "one 'data' event and pause()",
      `await new Promise(resolve => process.stdin.once("data", chunk => { head = chunk.length; process.stdin.pause(); resolve(); }));`,
    ],
  ])("reads the rest of Bun.stdin.stream() after process.stdin's %s", async (_, before) => {
    // More than the pipe and the reader can buffer, so most of it is still unread when process.stdin pauses.
    const size = 4 * 1024 * 1024;
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        `
          const { Readable } = require("node:stream");
          let head = 0, rest = 0;
          ${before}
          // process.stdin lets go of the stream a tick after pause().
          await new Promise(resolve => setImmediate(resolve));
          for await (const chunk of Readable.fromWeb(Bun.stdin.stream())) rest += chunk.length;
          // What process.stdin read before it let go is in its own buffer.
          console.log(head + process.stdin.readableLength + rest);
        `,
      ],
      env: bunEnv,
      stdin: "pipe",
      stdout: "pipe",
      stderr: "pipe",
    });
    proc.stdin.write(Buffer.alloc(size, "x"));
    await proc.stdin.end();
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout, stderr, exitCode }).toEqual({ stdout: size + "\n", stderr: "", exitCode: 0 });
  });
});

it("Readable.fromWeb() with an already aborted signal fails with an AbortError and cancels the stream", async () => {
  let cancelledWith;
  const web = new ReadableStream({
    cancel(reason) {
      cancelledWith = reason;
    },
  });
  const error = await finishedP(Readable.fromWeb(web, { signal: AbortSignal.abort() })).then(
    () => undefined,
    error => error,
  );
  expect({ name: error?.name, code: error?.code, cancelledWithIt: cancelledWith === error }).toEqual({
    name: "AbortError",
    code: "ABORT_ERR",
    cancelledWithIt: true,
  });
});

// A native-backed Readable pushes its pull results synchronously, so while it flows Readable has the next chunk
// buffered when a 'data' listener runs, and it pushes EOF a tick after the last chunk. destroy() stopped neither: flow()
// emitted the buffered chunk with `destroyed === true`, and 'end' followed. Node's fromWeb pushes asynchronously, so
// nothing is buffered or due at that point, and it emits only 'close'.
describe.each([
  ["Blob.stream()", size => new Blob([Buffer.alloc(size, "x")]).stream()],
  ["Response.body", size => new Response(Buffer.alloc(size, "x")).body],
])("Readable.fromWeb(%s): destroy() inside a 'data' listener", (_, makeWeb) => {
  // With today's chunking, 100 bytes are the only chunk and EOF is due a tick later, 16484 bytes are two chunks with
  // the last one buffered behind the first, and 1 MiB has more buffered behind every chunk.
  it.each([100, 16384 + 100, 1024 * 1024])("of a %d byte body stops 'data' and 'end'", async size => {
    const r = Readable.fromWeb(makeWeb(size));
    const events = [];
    const { promise: closed, resolve } = Promise.withResolvers();
    r.on("data", () => {
      events.push(`data destroyed=${r.destroyed}`);
      r.destroy();
    });
    r.on("end", () => events.push("end"));
    r.on("close", () => {
      events.push("close");
      resolve();
    });
    await closed;
    expect(events).toEqual(["data destroyed=false", "close"]);
  });
});

describe.each([
  ["Blob.stream()", () => new Blob(["hello"]).stream()],
  ["Response.body", () => new Response("hello").body],
  ["Bun.file().stream()", dir => Bun.file(`${dir}/hello`).stream()],
])("Readable.fromWeb(%s) with two readers", (_, makeWeb) => {
  const readers = {
    async data(stream) {
      let text = "";
      await finishedP(stream.on("data", chunk => (text += chunk)));
      return text;
    },
    async iterator(stream) {
      let text = "";
      for await (const chunk of stream) text += chunk;
      return text;
    },
    toArray: async stream => (await stream.toArray()).join(""),
  };

  it.each([
    ["data", "iterator"],
    ["iterator", "data"],
    ["data", "toArray"],
    ["toArray", "data"],
  ])("gives everything to %s and then %s", async (first, second) => {
    using dir = tempDir("from-web-two-readers", { hello: "hello" });
    const stream = Readable.fromWeb(makeWeb(dir));
    // From a callback, ticks run ahead of microtasks. From a test's body they may not.
    const texts = await new Promise(resolve =>
      setImmediate(() => resolve(Promise.all([readers[first](stream), readers[second](stream)]))),
    );
    expect(texts).toEqual(["hello", "hello"]);
  });

  it("does not flow ahead of the tick of resume() after a read(0)", async () => {
    using dir = tempDir("from-web-two-readers", { hello: "hello" });
    await new Promise(resolve => setImmediate(resolve));
    const stream = Readable.fromWeb(makeWeb(dir));
    stream.read(0);
    expect(await Promise.all([readers.data(stream), readers.toArray(stream)])).toEqual(["hello", "hello"]);
  });
});

it("Readable.fromWeb: a Blob flows on after each uncaught exception of a 'data' listener", async () => {
  const script = `
    let bytes = 0, unreported = 0;
    process.on("uncaughtException", (error, origin) => origin === "uncaughtException" && unreported--);
    require("stream").Readable.fromWeb(new Blob([Buffer.alloc(1e6)]).stream())
      .on("data", chunk => { bytes += chunk.length; unreported++; throw new Error("boom"); })
      .on("end", () => console.log(bytes + " " + unreported));
  `;
  await using proc = Bun.spawn({ cmd: [bunExe(), "-e", script], env: bunEnv, stderr: "pipe" });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ stdout, stderr, exitCode }).toEqual({ stdout: "1000000 0\n", stderr: "", exitCode: 0 });
});

it("Readable.fromWeb: destroy() on a paused stream keeps the buffered chunk for read(), as in Node", async () => {
  const r = Readable.fromWeb(new Blob([Buffer.alloc(1024, "x")]).stream());
  const { promise, resolve } = Promise.withResolvers();
  r.once("readable", () => {
    r.destroy();
    resolve(r.read());
  });
  const chunk = await promise;
  expect(chunk?.length).toBe(1024);
});

// Once the source has ended, what is buffered is all that is left. Node delivers it after destroy(), and to drop it
// would let 'end' follow data that never arrived.
it("Readable.fromWeb: a stream that ended while paused still delivers every byte after destroy(), as in Node", async () => {
  const size = 16384 + 100;
  const r = Readable.fromWeb(new Blob([Buffer.alloc(size, "x")]).stream());
  let bytes = 0;
  r.on("data", chunk => {
    bytes += chunk.length;
    r.destroy();
  });
  r.pause();
  const closed = new Promise(resolve => r.once("close", resolve));
  r.read(0);
  while (!r._readableState.ended) await new Promise(resolve => setImmediate(resolve));
  r.resume();
  await closed;
  expect(bytes).toBe(size);
});

it("Readable.toWeb(Readable.fromWeb(rs)).cancel(reason) propagates to the web source", async () => {
  let cancelReason;
  const web = new ReadableStream({
    start(c) {
      for (let i = 0; i < 6; i++) c.enqueue(new Uint8Array(64).fill(i));
      c.close();
    },
    cancel(reason) {
      cancelReason = reason;
    },
  });
  const inner = Readable.fromWeb(web);
  inner.on("error", () => {});
  const innerClosed = new Promise(resolve => inner.once("close", resolve));
  const outer = Readable.toWeb(inner);
  const reader = outer.getReader();
  const first = await reader.read();
  expect(first.done).toBe(false);
  await reader.cancel(new RangeError("consumer-gone")).catch(() => {});
  await innerClosed;
  expect({ name: cancelReason?.name, message: cancelReason?.message }).toEqual({
    name: "RangeError",
    message: "consumer-gone",
  });
});

it("#9242.5 Stream has constructor", () => {
  const s = new Stream({});
  expect(s.constructor).toBe(Stream);
});
it("#9242.6 Readable has constructor", () => {
  const r = new Readable({});
  expect(r.constructor).toBe(Readable);
});
it("#9242.7 Writable has constructor", () => {
  const w = new Writable({});
  expect(w.constructor).toBe(Writable);
});
it("#9242.8 Duplex has constructor", () => {
  const d = new Duplex({});
  expect(d.constructor).toBe(Duplex);
});
it("#9242.9 Transform has constructor", () => {
  const t = new Transform({});
  expect(t.constructor).toBe(Transform);
});
it("#9242.10 PassThrough has constructor", () => {
  const pt = new PassThrough({});
  expect(pt.constructor).toBe(PassThrough);
});

it("should send Readable events in the right order", async () => {
  const package_dir = tmpdirSync();
  const fixture_path = join(package_dir, "fixture.js");

  await Bun.write(
    fixture_path,
    String.raw`
    function patchEmitter(emitter, prefix) {
      var oldEmit = emitter.emit;

      emitter.emit = function () {
        console.log([prefix, arguments[0]]);
        oldEmit.apply(emitter, arguments);
      };
    }

    const stream = require("node:stream");

    const readable = new stream.Readable({
      read() {
        this.push("Hello ");
        this.push("World!\n");
        this.push(null);
      },
    });
    patchEmitter(readable, "readable");

    const webReadable = stream.Readable.toWeb(readable);

    const result = await new Response(webReadable).text();
    console.log([1, result]);
    `,
  );

  const { stdout, stderr } = Bun.spawn({
    cmd: [bunExe(), "run", fixture_path],
    stdout: "pipe",
    stdin: "ignore",
    stderr: "pipe",
    env: bunEnv,
  });
  const err = await stderr.text();
  expect(err).toBeEmpty();
  const out = await stdout.text();
  expect(out.split("\n")).toEqual([
    `[ "readable", "pause" ]`,
    `[ "readable", "resume" ]`,
    `[ "readable", "data" ]`,
    `[ "readable", "data" ]`,
    `[ "readable", "readable" ]`,
    `[ "readable", "end" ]`,
    `[ "readable", "close" ]`,
    `[ 1, "Hello World!\\n" ]`,
    ``,
  ]);
});

it("emits newListener event _before_ adding the listener", () => {
  const cb = jest.fn(event => {
    expect(stream.listenerCount(event)).toBe(0);
  });
  const stream = new Stream();
  stream.on("newListener", cb);
  stream.on("foo", () => {});
  expect(cb).toHaveBeenCalled();
});

it("reports error", () => {
  expect(() => {
    const dup = new Duplex({
      read() {
        this.push("Hello World!\n");
        this.push(null);
      },
      write(chunk, encoding, callback) {
        callback(new Error("test"));
      },
    });

    dup.emit("error", new Error("test"));
  }).toThrow("test");
});

it("should correctly call removed listeners", () => {
  const s = new Stream();
  let l2Called = false;
  const l1 = () => {
    s.removeListener("x", l2);
  };
  const l2 = () => {
    l2Called = true;
  };
  s.on("x", l1);
  s.on("x", l2);

  s.emit("x");
  expect(l2Called).toBeTrue();
});

it("should emit prefinish on current tick", done => {
  class UpperCaseTransform extends Transform {
    _transform(chunk, encoding, callback) {
      this.push(chunk.toString().toUpperCase());
      callback();
    }
  }

  const upperCaseTransform = new UpperCaseTransform();

  let prefinishCalled = false;
  upperCaseTransform.on("prefinish", () => {
    prefinishCalled = true;
  });

  let finishCalled = false;
  upperCaseTransform.on("finish", () => {
    finishCalled = true;
  });

  upperCaseTransform.end("hi");

  expect(prefinishCalled).toBeTrue();

  const res = upperCaseTransform.read();
  expect(res.toString()).toBe("HI");

  expect(finishCalled).toBeFalse();

  process.nextTick(() => {
    expect(finishCalled).toBeTrue();
    done();
  });
});

describe("webstreams adapters (Node v26 sync)", () => {
  // Upstream: test-whatwg-webstreams-adapters-to-writablestream.js
  // (nodejs/node#61197, fixes nodejs/node#61145)
  it("Writable.toWeb does not hang when 'drain' is emitted synchronously during write()", async () => {
    const writable = new Writable({
      write(chunk, encoding, callback) {
        callback();
      },
    });

    // Force synchronous 'drain' emission during write() to simulate a
    // stream that doesn't have Node.js's built-in kSync protection.
    writable.write = function (chunk) {
      this.emit("drain");
      return false;
    };

    const writableStream = Writable.toWeb(writable);
    const writer = writableStream.getWriter();
    await writer.write(new Uint8Array([1, 2, 3]));
    await writer.write(new Uint8Array([4, 5, 6]));
  });

  // Upstream: nodejs/node#62986 (fixes nodejs/node#56269, oven-sh/bun#34588) —
  // non-object-mode Writable.toWeb must size chunks in bytes so desiredSize
  // reflects the byte-based highWaterMark.
  it("Writable.toWeb desiredSize is byte-based for non-object-mode writables", () => {
    const writable = new Writable({
      highWaterMark: 1024,
      write(chunk, encoding, callback) {
        // hold the write in flight so the chunk stays queued
      },
    });

    const writer = Writable.toWeb(writable).getWriter();
    expect(writer.desiredSize).toBe(1024);
    void writer.write(new Uint8Array(64 * 1024));
    // 1024 - 65536; without byte sizing this would be 1023.
    expect(writer.desiredSize).toBe(1024 - 64 * 1024);
  });

  it("pipeTo into Writable.toWeb applies backpressure instead of buffering the whole source (#34588)", async () => {
    const TOTAL = 20;
    let writes = 0;
    let writeArrived = Promise.withResolvers();
    const writable = new Writable({
      highWaterMark: 1024,
      write(chunk, encoding, callback) {
        writes++;
        writeArrived.resolve(callback);
      },
    });

    let pulled = 0;
    const chunk = new Uint8Array(64 * 1024);
    const source = new ReadableStream(
      {
        pull(controller) {
          pulled++;
          if (pulled > TOTAL) return controller.close();
          controller.enqueue(chunk.slice());
        },
      },
      { highWaterMark: 1, size: c => c.byteLength },
    );

    const pipe = source.pipeTo(Writable.toWeb(writable));

    // Hold the first write in flight and let pending microtasks drain; with
    // backpressure the source is only a few chunks ahead, without it the
    // whole source (TOTAL + 1 pulls) is buffered while the sink is blocked.
    const firstCallback = await writeArrived.promise;
    await new Promise(resolve => setImmediate(resolve));
    expect(pulled).toBeLessThanOrEqual(4);

    writeArrived = Promise.withResolvers();
    firstCallback();
    while (writes < TOTAL) {
      const callback = await writeArrived.promise;
      writeArrived = Promise.withResolvers();
      callback();
    }
    await pipe;
    expect(writes).toBe(TOTAL);
  });

  // newStreamWritableFromWritableStream's write() decodes string chunks that
  // reach _write undecoded, using TypedArrayPrototypeGetBuffer/ByteOffset/
  // ByteLength from internal/primordials. Those three were missing from
  // Bun's primordials, so this path threw "TypedArrayPrototypeGetBuffer is
  // not a function" where Node hands the sink a plain Uint8Array.
  it("Writable.fromWeb _write decodes non-utf8 string chunks like Node", async () => {
    const chunks = [];
    const ws = new WritableStream({
      write(chunk) {
        chunks.push(chunk);
      },
    });
    const w = Writable.fromWeb(ws);
    await new Promise((resolve, reject) => {
      w._write("68656c6c6f", "hex", err => (err ? reject(err) : resolve()));
    });
    expect(chunks).toHaveLength(1);
    expect(chunks[0].constructor).toBe(Uint8Array);
    expect(chunks[0]).toEqual(new Uint8Array([0x68, 0x65, 0x6c, 0x6c, 0x6f]));
  });

  it("Duplex.fromWeb _write decodes non-utf8 string chunks like Node", async () => {
    const chunks = [];
    const pair = {
      readable: new ReadableStream({
        start(controller) {
          controller.close();
        },
      }),
      writable: new WritableStream({
        write(chunk) {
          chunks.push(chunk);
        },
      }),
    };
    const d = Duplex.fromWeb(pair);
    await new Promise((resolve, reject) => {
      d._write("aGVsbG8=", "base64", err => (err ? reject(err) : resolve()));
    });
    expect(chunks).toHaveLength(1);
    expect(chunks[0].constructor).toBe(Uint8Array);
    expect(chunks[0]).toEqual(new Uint8Array([0x68, 0x65, 0x6c, 0x6c, 0x6f]));
  });

  // Upstream: v26 newStreamWritableFromWritableStream writev done() shape —
  // a rejected chunk write during a corked writev must error the stream with
  // the original error and must not produce an unhandled rejection.
  it("Writable.fromWeb writev rejection errors the stream with the original error", async () => {
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        `
          const { Writable } = require("node:stream");
          const theError = new Error("boom");
          const ws = new WritableStream({
            write() {
              return Promise.reject(theError);
            },
          });
          const w = Writable.fromWeb(ws);
          process.on("unhandledRejection", () => {
            console.log("UNHANDLED");
            process.exit(2);
          });
          w.on("error", e => {
            console.log("error-is-original:" + (e === theError));
          });
          w.cork();
          w.write("a");
          w.write("b");
          process.nextTick(() => w.uncork());
        `,
      ],
      env: bunEnv,
    });

    const [stdout, exitCode] = await Promise.all([proc.stdout.text(), proc.exited]);
    expect(stdout.trim()).toBe("error-is-original:true");
    expect(exitCode).toBe(0);
  });

  // Upstream: test-stream-readable-to-web.js (v26) — options.type: 'bytes'
  it("Readable.toWeb supports options.type: 'bytes' (BYOB)", async () => {
    const readable = Readable.from([new Uint8Array([1, 2, 3])]);
    const rs = Readable.toWeb(readable, { type: "bytes" });
    const reader = rs.getReader({ mode: "byob" });

    const first = await reader.read(new Uint8Array(10));
    expect(first.done).toBe(false);
    expect(Array.from(first.value)).toEqual([1, 2, 3]);

    const second = await reader.read(new Uint8Array(10));
    expect(second.done).toBe(true);
  });

  it("Readable.toWeb validates options", () => {
    const readable = Readable.from(["x"]);
    expect(() => Readable.toWeb(readable, null)).toThrow();
    try {
      Readable.toWeb(readable, null);
    } catch (e) {
      expect(e.code).toBe("ERR_INVALID_ARG_TYPE");
    }
    try {
      Readable.toWeb(readable, { type: "banana" });
      expect.unreachable();
    } catch (e) {
      expect(e.code).toBe("ERR_INVALID_ARG_VALUE");
    }
    readable.destroy();
  });

  // Upstream: test-stream-readable-to-web-termination.js (v26) — a readable
  // already destroyed with an error must produce an errored ReadableStream,
  // not a canceled empty one.
  it("Readable.toWeb propagates the destroy error of an already-destroyed readable", async () => {
    const readable = new Readable({ read() {} });
    const theError = new Error("destroy-err");
    readable.on("error", () => {});
    readable.destroy(theError);
    await new Promise(resolve => readable.on("close", resolve));

    const rs = Readable.toWeb(readable);
    await expect(rs.getReader().read()).rejects.toBe(theError);
  });

  it("Readable.toWeb closes cleanly for an already-ended readable", async () => {
    const readable = new Readable({ read() {} });
    readable.push(null);
    readable.read();
    await new Promise(resolve => readable.on("close", resolve));

    const rs = Readable.toWeb(readable);
    const { done } = await rs.getReader().read();
    expect(done).toBe(true);
  });

  // The toWeb adapter's pull() calls resume() on the source. After 'end' and
  // autoDestroy, Node 26's resume() is a no-op on destroyed streams, so the
  // source is left paused / non-flowing. We narrow that guard (see the
  // fd-slicer test below) but must still match Node's resting state here.
  it("Readable.toWeb leaves the source paused / non-flowing after EOF", async () => {
    const src = Readable.from([Buffer.from("a"), Buffer.from("b")], { objectMode: false });
    const reader = Readable.toWeb(src).getReader();
    const chunks = [];
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      chunks.push(value);
    }
    await new Promise(resolve => (src.closed ? resolve() : src.once("close", resolve)));
    expect(Buffer.concat(chunks).toString()).toBe("ab");
    expect({
      readableEnded: src.readableEnded,
      destroyed: src.destroyed,
      readableFlowing: src.readableFlowing,
      isPaused: src.isPaused(),
    }).toEqual({
      readableEnded: true,
      destroyed: true,
      readableFlowing: false,
      isPaused: true,
    });
  });

  // Upstream: v26 adapters use eos(stream, { writable: false }) so a Duplex
  // readable side completes without waiting for the half-open writable side.
  it("Readable.toWeb of a half-open Duplex closes when the readable side ends", async () => {
    const duplex = new Duplex({
      read() {
        this.push(null);
      },
      write(chunk, encoding, callback) {
        callback();
      },
    });
    const rs = Readable.toWeb(duplex);
    const { done } = await rs.getReader().read();
    expect(done).toBe(true);
    expect(duplex.writable).toBe(true);
  });

  // Upstream: Duplex.toWeb(duplex, { readableType: 'bytes' })
  it("Duplex.toWeb supports options.readableType: 'bytes'", async () => {
    const duplex = new PassThrough();
    const pair = Duplex.toWeb(duplex, { readableType: "bytes" });
    duplex.end(new Uint8Array([5, 6]));

    const reader = pair.readable.getReader({ mode: "byob" });
    const { value } = await reader.read(new Uint8Array(4));
    expect(Array.from(value)).toEqual([5, 6]);
  });

  // Upstream: DEP0201 — options.type is a deprecated alias for options.readableType
  it("Duplex.toWeb emits DEP0201 for the deprecated options.type alias", async () => {
    const warning = new Promise(resolve => process.once("warning", resolve));
    const duplex = new PassThrough();
    Duplex.toWeb(duplex, { type: "bytes" });
    const w = await warning;
    expect(w.name).toBe("DeprecationWarning");
    expect(w.code).toBe("DEP0201");
    duplex.destroy();
  });

  it("Readable.fromWeb(Readable.toWeb()) preserves chunk order", async () => {
    const src = Readable.from(["A", "B", "C", "D", "E", "F"]);
    const chunks = [];
    for await (const chunk of Readable.fromWeb(Readable.toWeb(src))) {
      chunks.push(chunk.toString());
    }
    expect(chunks.join("")).toBe("ABCDEF");
  });

  it("Readable.fromWeb(Readable.toWeb()) preserves chunk order in object mode", async () => {
    const expected = Array.from({ length: 30 }, (_, i) => `chunk-${i}`);
    const src = Readable.from(expected);
    const chunks = [];
    for await (const chunk of Readable.fromWeb(Readable.toWeb(src), { objectMode: true })) {
      chunks.push(chunk);
    }
    expect(chunks).toEqual(expected);
  });

  it("Readable.fromWeb(Readable.toWeb()) preserves chunk order under backpressure", async () => {
    const expected = Array.from({ length: 25 }, (_, i) => `x${i}`);
    const src = Readable.from(expected);
    const dst = Readable.fromWeb(Readable.toWeb(src), { objectMode: true, highWaterMark: 2 });
    const chunks = [];
    for await (const chunk of dst) {
      chunks.push(chunk);
      await null;
    }
    expect(chunks).toEqual(expected);
  });

  // Paused mode drains inside the 'readable' handler, so no microtask runs
  // between read() calls. _read() has to be able to start the next pump on
  // every one of them or the stream stalls with kReading stuck on.
  it.each([1, 2, 16])(
    "Readable.fromWeb(Readable.toWeb()) preserves chunk order in paused mode (highWaterMark: %i)",
    async highWaterMark => {
      const expected = Array.from({ length: 30 }, (_, i) => `p${i}`);
      const src = Readable.from(expected);
      const dst = Readable.fromWeb(Readable.toWeb(src), { objectMode: true, highWaterMark });

      const { promise, resolve, reject } = Promise.withResolvers();
      const chunks = [];
      dst.on("readable", () => {
        let chunk;
        while ((chunk = dst.read()) !== null) chunks.push(chunk);
      });
      dst.on("end", resolve);
      dst.on("error", reject);
      await promise;

      expect(chunks).toEqual(expected);
    },
  );

  it("Readable.fromWeb(Readable.toWeb()) preserves chunk order in flowing mode", async () => {
    const expected = Array.from({ length: 30 }, (_, i) => `f${i}`);
    const src = Readable.from(expected);
    const dst = Readable.fromWeb(Readable.toWeb(src), { objectMode: true, highWaterMark: 1 });

    const { promise, resolve, reject } = Promise.withResolvers();
    const chunks = [];
    dst.on("data", chunk => chunks.push(chunk));
    dst.on("end", resolve);
    dst.on("error", reject);
    await promise;

    expect(chunks).toEqual(expected);
  });

  // Upstream: v26 Writable.toWeb wraps (Shared)ArrayBuffer chunks in a
  // Uint8Array before writing to the Node stream.
  it("Writable.toWeb accepts ArrayBuffer chunks", async () => {
    const chunks = [];
    const writable = new Writable({
      write(chunk, encoding, callback) {
        chunks.push(chunk);
        callback();
      },
    });
    const writer = Writable.toWeb(writable).getWriter();
    await writer.write(new TextEncoder().encode("ab").buffer);
    await writer.close();
    expect(chunks.length).toBe(1);
    expect(Buffer.concat(chunks).toString()).toBe("ab");
  });

  // Upstream: v26 end-of-stream only snapshots the AsyncLocalStorage context
  // when one is active at registration time; a callback registered outside
  // any context observes the context active when the stream settles.
  it("finished() callback registered outside an ALS context observes the firing context", async () => {
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        `
          const { Readable, finished } = require("node:stream");
          const { AsyncLocalStorage } = require("node:async_hooks");
          const als = new AsyncLocalStorage();
          const r = new Readable({ read() {} });
          finished(r, () => {
            console.log("store:" + als.getStore());
          });
          als.run("ctx", () => r.destroy());
        `,
      ],
      env: bunEnv,
    });

    const [stdout, exitCode] = await Promise.all([proc.stdout.text(), proc.exited]);
    expect(stdout.trim()).toBe("store:ctx");
    expect(exitCode).toBe(0);
  });

  it("finished() callback registered inside an ALS context observes the registration context", async () => {
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        `
          const { Readable, finished } = require("node:stream");
          const { AsyncLocalStorage } = require("node:async_hooks");
          const als = new AsyncLocalStorage();
          const r = new Readable({ read() {} });
          als.run("reg-ctx", () => {
            finished(r, () => {
              console.log("store:" + als.getStore());
            });
          });
          r.destroy();
        `,
      ],
      env: bunEnv,
    });

    const [stdout, exitCode] = await Promise.all([proc.stdout.text(), proc.exited]);
    expect(stdout.trim()).toBe("store:reg-ctx");
    expect(exitCode).toBe(0);
  });

  // Node supports finished() on WHATWG streams since v19. It must observe the terminal state
  // without locking the stream.
  describe("finished() on WHATWG streams", () => {
    it("ReadableStream that closes", async () => {
      let close;
      const rs = new ReadableStream({
        start(c) {
          close = () => c.close();
        },
      });
      const { promise, resolve } = Promise.withResolvers();
      expect(() => finished(rs, err => resolve(err))).not.toThrow();
      close();
      expect(await promise).toBeUndefined();
    });

    it("ReadableStream that errors", async () => {
      let error;
      const rs = new ReadableStream({
        start(c) {
          error = e => c.error(e);
        },
      });
      const { promise, resolve } = Promise.withResolvers();
      expect(() => finished(rs, err => resolve(err))).not.toThrow();
      error(new Error("rs-boom"));
      const err = await promise;
      expect(err?.message).toBe("rs-boom");
    });

    it("ReadableStream already closed", async () => {
      const rs = new ReadableStream({
        start(c) {
          c.close();
        },
      });
      await expect(finishedP(rs)).resolves.toBeUndefined();
    });

    it("ReadableStream already errored", async () => {
      const rs = new ReadableStream({
        start(c) {
          c.error(new Error("already"));
        },
      });
      await expect(finishedP(rs)).rejects.toThrow("already");
    });

    it("WritableStream that closes", async () => {
      const ws = new WritableStream({});
      const { promise, resolve } = Promise.withResolvers();
      expect(() => finished(ws, err => resolve(err))).not.toThrow();
      ws.close();
      expect(await promise).toBeUndefined();
    });

    it("WritableStream that errors", async () => {
      const ws = new WritableStream({});
      const { promise, resolve } = Promise.withResolvers();
      expect(() => finished(ws, err => resolve(err))).not.toThrow();
      ws.abort(new Error("ws-boom"));
      const err = await promise;
      expect(err?.message).toBe("ws-boom");
    });

    it("WritableStream already closed", async () => {
      const ws = new WritableStream({});
      await ws.close();
      await expect(finishedP(ws)).resolves.toBeUndefined();
    });

    it("WritableStream already errored", async () => {
      const ws = new WritableStream({});
      await ws.abort(new Error("already-ws"));
      await expect(finishedP(ws)).rejects.toThrow("already-ws");
    });

    it("ReadableStream cancelled", async () => {
      const rs = new ReadableStream({});
      const { promise, resolve } = Promise.withResolvers();
      finished(rs, err => resolve(err));
      await rs.cancel();
      expect(await promise).toBeUndefined();
    });

    it("does not lock the stream", async () => {
      const rs = new ReadableStream({
        start(c) {
          c.enqueue(new Uint8Array([1, 2]));
          c.close();
        },
      });
      finished(rs, () => {});
      expect(rs.locked).toBe(false);
      expect((await new Response(rs).arrayBuffer()).byteLength).toBe(2);
    });

    // Exercises the direct-stream close path, which writes the terminal state itself rather
    // than going through readableStreamClose().
    it("type: 'direct' ReadableStream consumed by a native sink (Bun.serve)", async () => {
      await using proc = Bun.spawn({
        cmd: [
          bunExe(),
          "-e",
          `
            const { finished } = require("node:stream");
            using server = Bun.serve({
              port: 0,
              fetch() {
                const rs = new ReadableStream({
                  type: "direct",
                  pull(c) { c.write(new Uint8Array([1, 2, 3])); c.end(); },
                });
                finished(rs, err => console.log("FINISHED:" + (err ? err.message : "ok")));
                return new Response(rs);
              },
            });
            const ab = await fetch(server.url).then(r => r.arrayBuffer());
            console.log("BYTES:" + ab.byteLength);
          `,
        ],
        env: bunEnv,
        stderr: "pipe",
      });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      expect({ out: stdout.trim().split("\n").sort(), err: stderr }).toEqual({
        out: ["BYTES:3", "FINISHED:ok"],
        err: "",
      });
      expect(exitCode).toBe(0);
    });
  });

  it("Duplex.toWeb doesn't throw when the duplex is destroyed with an error after the writer closed", async () => {
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        `
          import { Duplex } from "node:stream";
          const duplex = new Duplex({
            allowHalfOpen: false,
            read() {},
            write(chunk, encoding, callback) { callback(); },
            final(callback) { setImmediate(callback); },
          });
          const { readable, writable } = Duplex.toWeb(duplex);
          duplex.on("error", e => console.log("duplex error:" + e.message));
          duplex.on("close", () => console.log("close event, errored:" + duplex.errored?.message));
          duplex.push(null);
          const { done } = await readable.getReader().read();
          await writable.getWriter().close();
          console.log("close resolved, done:" + done);
          duplex.destroy(new Error("boom"));
        `,
      ],
      env: bunEnv,
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ out: stdout, err: stderr }).toEqual({
      out: "close resolved, done:true\nduplex error:boom\nclose event, errored:boom\n",
      err: "",
    });
    expect(exitCode).toBe(0);
  });
});

for (const size of [0x10, 0xffff, 0x10000, 0x1f000, 0x20000, 0x20010, 0x7ffff, 0x80000, 0xa0000, 0xa0010]) {
  it(`should emit 'readable' with null data and 'close' exactly once each, 0x${size.toString(16)} bytes`, async () => {
    const path = `${tmpdir()}/${Date.now()}.readable_and_close.txt`;
    writeFileSync(path, new Uint8Array(size));
    const stream = createReadStream(path);
    const close_resolvers = Promise.withResolvers();
    const readable_resolvers = Promise.withResolvers();

    stream.on("close", () => {
      close_resolvers.resolve();
    });

    stream.on("readable", () => {
      const data = stream.read();
      if (data === null) {
        readable_resolvers.resolve();
      }
    });

    await Promise.all([close_resolvers.promise, readable_resolvers.promise]);
  });
}

it("stream/iter consumers reject an unknown encoding with node's ERR_INVALID_ARG_VALUE RangeError", async () => {
  // Regression: ERR_INVALID_ARG_VALUE_RangeError had no case in
  // jsFunctionMakeErrorWithCode's switch, so the thrown error's message was
  // just the property name instead of node's formatted message.
  const script = `
    const { text, from } = require("node:stream/iter");
    text(from("hello"), { encoding: "not-a-real-encoding" }).then(
      () => console.log("FAIL: resolved"),
      err => console.log([err.name, err.code, err.message].join("|")),
    );
  `;
  await using proc = Bun.spawn({
    cmd: [bunExe(), "--experimental-stream-iter", "-e", script],
    env: bunEnv,
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect(stdout.trim()).toBe(
    "RangeError|ERR_INVALID_ARG_VALUE|The property 'options.encoding' is invalid. Received 'not-a-real-encoding'",
  );
  // Loading node:stream/iter emits an ExperimentalWarning to stderr.
  expect(stderr).toContain("ExperimentalWarning");
  expect(exitCode).toBe(0);
});

it("require.resolve.paths agrees with require about gated stream/iter specifiers", async () => {
  // Without the flag the introspection APIs must not report stream/iter as
  // a builtin (node returns a lookup-paths array there); with the flag they
  // must (null, like any builtin).
  const script = `
    const r = require.resolve.paths("stream/iter");
    console.log(Array.isArray(r) ? "array" : String(r));
  `;
  for (const [flags, expected] of [
    [[], "array"],
    [["--experimental-stream-iter"], "null"],
  ]) {
    await using proc = Bun.spawn({
      cmd: [bunExe(), ...flags, "-e", script],
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, , exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect(stdout.trim()).toBe(expected);
    expect(exitCode).toBe(0);
  }
});

// Node.js v26 semver-major stream semantics.
describe("node v26 stream semantics", () => {
  // Upstream: v26 howMuchToRead() fast path; covered upstream by the updated
  // test-stream2-readable-non-empty-end.js / test-stream-readable-emittedReadable.js.
  it("read() with no size returns one buffered chunk at a time in paused mode", async () => {
    const r = new Readable({ read() {} });
    r.push(Buffer.from("abc"));
    r.push(Buffer.from("de"));
    r.push(null);
    await new Promise(resolve => setImmediate(resolve));
    expect(r.read().toString()).toBe("abc");
    expect(r.read().toString()).toBe("de");
    expect(r.read()).toBeNull();
  });

  it("read() with no size still concatenates when setEncoding is active", async () => {
    const r = new Readable({ read() {} });
    r.setEncoding("utf8");
    r.push("abc");
    r.push("de");
    r.push(null);
    await new Promise(resolve => setImmediate(resolve));
    expect(r.read()).toBe("abcde");
    expect(r.read()).toBeNull();
  });

  // Upstream: nodejs/node#62557 (test-stream-destroy.js).
  it("pause() is a no-op on a destroyed stream", async () => {
    const r = new Readable({ read() {} });
    r.resume();
    r.destroy();
    const emitted = [];
    r.on("pause", () => emitted.push("pause"));
    expect(r.pause()).toBe(r);
    expect(r.readableFlowing).toBe(true);
    expect(r.isPaused()).toBe(false);
    await new Promise(resolve => setImmediate(resolve));
    expect(emitted).toEqual([]);
  });

  // A completed pipe unpipes the source, and unpipe() calls source.pause().
  // On a source that autoDestroy'd itself at 'end', that pause() must no-op so
  // the post-pipe readable state matches a plain resume()'d stream.
  it("a source autoDestroyed by a completed pipe stays flowing", async () => {
    const sink = () =>
      new Writable({
        write(chunk, encoding, callback) {
          callback();
        },
      });
    // 'unpipe' on the destination is emitted by Readable.prototype.unpipe right
    // after it calls source.pause(), so it is the exact point to assert on.
    const unpiped = dest => new Promise(resolve => dest.on("unpipe", resolve));

    const resumed = new PassThrough();
    resumed.resume();
    resumed.end("x");

    const pipedDest = sink();
    const piped = new PassThrough();
    piped.pipe(pipedDest);
    piped.end("x");

    // autoDestroy: false keeps the source alive, so unpipe() does pause it.
    const aliveDest = sink();
    const pipedAlive = new PassThrough({ autoDestroy: false });
    pipedAlive.pipe(aliveDest);
    pipedAlive.end("x");

    await Promise.all([new Promise(resolve => resumed.on("close", resolve)), unpiped(pipedDest), unpiped(aliveDest)]);

    const state = s => ({ readableFlowing: s.readableFlowing, isPaused: s.isPaused(), destroyed: s.destroyed });
    expect(state(resumed)).toEqual({ readableFlowing: true, isPaused: false, destroyed: true });
    expect(state(piped)).toEqual({ readableFlowing: true, isPaused: false, destroyed: true });
    expect(state(pipedAlive)).toEqual({ readableFlowing: false, isPaused: true, destroyed: false });
  });

  // Deliberate divergence from Node 26 (nodejs/node#62557 also made resume() a
  // no-op on destroyed streams): legacy Readable subclasses like fd-slicer
  // (yauzl → extract-zip → puppeteer/electron tooling) assign
  // `this.destroyed = true` via the prototype setter right before push(null).
  // With the upstream guard, a piped destination's drain can no longer resume
  // the source, so the final buffered chunk is silently dropped and the
  // pipeline never finishes. We keep the Node 24 behavior: a destroyed-flagged
  // stream still flushes its buffered data to a piped destination.
  it("drain still resumes a source that flagged itself destroyed before EOF (fd-slicer pattern)", async () => {
    const chunks = [Buffer.alloc(65536, 1), Buffer.alloc(65536, 2), Buffer.alloc(40000, 3)];
    const src = new Readable({
      read() {
        const chunk = chunks.shift();
        if (chunk) {
          this.push(chunk);
        } else {
          // fd-slicer's ReadStream._read: sets the destroyed flag (which hits
          // the prototype setter on modern streams) and then pushes EOF.
          this.destroyed = true;
          this.push(null);
        }
      },
    });
    // Small writableHighWaterMark forces write() to return false so the pipe
    // pauses and must be revived by 'drain' → src.resume().
    const slow = new Transform({
      writableHighWaterMark: 1024,
      transform(chunk, encoding, callback) {
        setImmediate(() => callback(null, chunk));
      },
    });
    let received = 0;
    slow.on("data", c => (received += c.length));
    const ended = new Promise((resolve, reject) => {
      slow.on("end", resolve);
      slow.on("error", reject);
    });
    src.pipe(slow);
    await ended;
    expect(received).toBe(65536 * 2 + 40000);
  });

  // Upstream: nodejs/node#60907 (test-stream-compose-operator.js).
  it("compose returns the composed Duplex directly", () => {
    expect(Object.hasOwn(Readable.prototype, "compose")).toBe(true);
    const composed = Readable.from(["a"]).compose(
      new Transform({
        transform(chunk, encoding, callback) {
          callback(null, chunk);
        },
      }),
    );
    expect(composed).toBeInstanceOf(Duplex);
  });

  it("compose rejects a non-writable destination with the streams[1] arg name", () => {
    let err;
    try {
      Readable.from(["a"]).compose(new Readable({ read() {} }));
    } catch (e) {
      err = e;
    }
    expect(err?.code).toBe("ERR_INVALID_ARG_VALUE");
    expect(err?.message).toContain("streams[1]");
  });

  it("compose validates the options argument", () => {
    let err;
    try {
      Readable.from(["a"]).compose(new PassThrough(), 42);
    } catch (e) {
      err = e;
    }
    expect(err?.code).toBe("ERR_INVALID_ARG_TYPE");
  });

  it("compose with an already-aborted signal errors the composed stream", async () => {
    const controller = new AbortController();
    controller.abort();
    const composed = Readable.from(["a"]).compose(new PassThrough(), { signal: controller.signal });
    const { promise, resolve } = Promise.withResolvers();
    composed.on("error", resolve);
    composed.resume();
    const err = await promise;
    expect(err.name).toBe("AbortError");
    expect(err.code).toBe("ABORT_ERR");
  });

  // Upstream: v26 test-stream-writable-decoded-encoding.js.
  it("write(string, 'buffer') throws ERR_UNKNOWN_ENCODING", () => {
    for (const opts of [{ decodeStrings: false }, {}]) {
      const w = new Writable({
        ...opts,
        write(chunk, encoding, callback) {
          callback();
        },
      });
      let err;
      try {
        w.write("hi", "buffer");
      } catch (e) {
        err = e;
      }
      expect(err?.code).toBe("ERR_UNKNOWN_ENCODING");

      // Buffer chunks with 'buffer' encoding still work.
      const w2 = new Writable({
        ...opts,
        write(chunk, encoding, callback) {
          callback();
        },
      });
      expect(w2.write(Buffer.from("x"), "buffer")).toBe(true);
    }
  });
});

describe("fromList string chunk boundary (nodejs/node#61884)", () => {
  it("read(n) with setEncoding does not over-read when n equals the buffered array length", () => {
    const r = new Readable({ read() {} });
    r.setEncoding("utf8");
    r.push("a");
    r.push("bcd");
    // With the v24 bug (`n === buf.length` instead of `n === str.length`),
    // read(3) returned "abcd".
    expect(r.read(3)).toBe("abc");
    expect(r.read(1)).toBe("d");
  });
});

it.each([
  ["base64", "YWJjZA=="],
  ["base64url", "YWJjZA"],
  ["hex", "61626364"],
])("setEncoding(%j) after the end keeps what the decoder holds back", (encoding, expected) => {
  const r = new Readable({ read() {} });
  r.push(Buffer.from("abcd"));
  r.push(null);
  r.setEncoding(encoding);
  expect(r.read()).toBe(expected);
});

describe("maybeReadMore is a no-op while a read is in flight (nodejs/node#60454)", () => {
  it("does not schedule a redundant _read while kReading is set", async () => {
    let reads = 0;
    const r = new Readable({
      highWaterMark: 1024,
      read() {
        reads++;
      },
    });

    r.read(10); // _read #1 is now in flight (kReading set, no sync push)
    expect(reads).toBe(1);

    // Old gate ((kReadingMore | kConstructed) === kConstructed) scheduled
    // maybeReadMore_ HERE, while the read was still in flight.
    r.unshift("x");

    // Queued between the buggy (unshift-time) and fixed (push-time) schedule
    // points: with the old gate maybeReadMore_ ran BEFORE this tick, saw the
    // read completed and the stream not yet ended, and issued a redundant
    // stream.read(0) -> _read #2. With the v26 gate the schedule happens at
    // push("y") below, so this tick ends the stream first and no extra _read
    // is issued. Verified against node v26.3.0 (reads === 1) and the old
    // gate (reads === 2).
    process.nextTick(() => r.push(null));

    r.push("y"); // completes the in-flight read; v26 schedules maybeReadMore_ here

    // All process.nextTick callbacks (including maybeReadMore_) run before
    // setImmediate fires, so this is a deterministic ordering, not a timeout.
    await new Promise(resolve => setImmediate(resolve));
    expect(reads).toBe(1);
  });
});

describe("Duplex.from(blob)", () => {
  it("reads a File", async () => {
    expect(await text(Duplex.from(new File(["from a File"], "file.txt")))).toBe("from a File");
  });

  it("reads an S3 file", async () => {
    using server = Bun.serve({
      port: 0,
      fetch: req => new Response("from " + new URL(req.url).pathname),
    });
    const s3 = new Bun.S3Client({
      accessKeyId: "test",
      secretAccessKey: "test",
      bucket: "bucket",
      endpoint: server.url.href,
    });
    expect(await text(Duplex.from(s3.file("key.txt")))).toBe("from /bucket/key.txt");
  });
});

describe("Duplex.from({ readable, writable }) destroy propagation (nodejs/node#62824)", () => {
  it("destroys the writable side when the readable side errors", async () => {
    const r = new Readable({ read() {} });
    const w = new Writable({
      write(chunk, enc, cb) {
        cb();
      },
    });
    const d = Duplex.from({ readable: r, writable: w });

    const writableError = Promise.withResolvers();
    const writableClose = Promise.withResolvers();
    const duplexError = Promise.withResolvers();
    w.on("error", writableError.resolve);
    w.on("close", writableClose.resolve);
    d.on("error", duplexError.resolve);

    const err = new Error("boom");
    r.destroy(err);

    expect(await writableError.promise).toBe(err);
    await writableClose.promise;
    expect(w.destroyed).toBe(true);
    expect(await duplexError.promise).toBe(err);
  });
});

describe("pipeline real error overrides AbortError (nodejs/node#62113)", () => {
  it("reports the real error when a destroy callback errors after abort", async () => {
    const ac = new AbortController();
    const r = new Readable({ read() {} });
    const w = new Writable({
      write(chunk, enc, cb) {
        cb();
      },
      destroy(err, cb) {
        cb(new Error("realboom"));
      },
    });
    const p = Stream.promises.pipeline(r, w, { signal: ac.signal });
    setImmediate(() => ac.abort());
    let caught;
    await p.catch(e => {
      caught = e;
    });
    expect(caught.name).toBe("Error");
    expect(caught.message).toBe("realboom");
  });
});

// Symbol.asyncDispose destroys an unfinished stream with `new AbortError()`:
// node's default message has no trailing period and, with no signal involved,
// no cause (https://github.com/nodejs/node/blob/v26.3.0/lib/internal/errors.js#L980).
describe("Symbol.asyncDispose destroys with node's default AbortError", () => {
  const cases = [
    ["Readable", () => new Readable({ read() {} })],
    [
      "Writable",
      () =>
        new Writable({
          write(chunk, encoding, cb) {
            cb();
          },
        }),
    ],
  ];

  it.each(cases)("%s", async (_, create) => {
    const stream = create();
    const errored = new Promise(resolve => stream.once("error", resolve));
    await stream[Symbol.asyncDispose]();
    const err = await errored;
    expect(err).toBeInstanceOf(Error);
    expect({ name: err.name, code: err.code, message: err.message, hasCause: "cause" in err }).toEqual({
      name: "AbortError",
      code: "ABORT_ERR",
      message: "The operation was aborted",
      hasCause: false,
    });
  });
});

describe("stream operators before node:stream is loaded", () => {
  it.concurrent.each([
    [
      "a worker's stdout",
      `new (require("node:worker_threads").Worker)("process.stdout.write('d')", { eval: true, stdout: true }).stdout`,
    ],
    [
      "a child's stdout",
      `require("node:child_process").spawn(process.execPath, ["-p", "'d'"], { stdio: ["ignore", "pipe", "ignore"] }).stdout`,
    ],
    ["a socket", `filled(new (require("node:net").Socket)())`],
    ["a TLS socket", `filled(new (require("node:tls").TLSSocket)())`],
    ["a hash", `require("node:crypto").createHash("sha1").setEncoding("hex").end()`],
  ])("%s", async (_, make) => {
    using dir = tempDir("stream-operators", {
      "main.cjs": `
        const filled = stream => (stream.push("d"), stream.push(null), stream);
        const stream = ${make};
        const names = "drop filter flatMap map take every forEach reduce toArray some find".split(" ");
        const operators = names.map(name => stream[name]);
        stream.map(chunk => String(chunk)[0]).toArray().then(([first]) => {
          const { prototype } = require("node:stream").Readable;
          console.log(first, operators.every(operator => prototype[operator.name] === operator));
          console.log(operators.map(({ name, length }) => name + length).join());
        });`,
    });
    await using proc = Bun.spawn({ cmd: [bunExe(), "main.cjs"], cwd: String(dir), env: bunEnv, stderr: "pipe" });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout, stderr, exitCode }).toEqual({
      stdout: "d true\ndrop1,filter2,flatMap2,map2,take1,every1,forEach2,reduce3,toArray1,some1,find2\n",
      stderr: "",
      exitCode: 0,
    });
  });
});

describe("stream operators argument validation (nodejs/node#59529)", () => {
  it("map/filter throw synchronously with the validateFunction message", () => {
    for (const method of ["map", "filter"]) {
      const r = Readable.from([1]);
      expect(() => r[method](123)).toThrow(
        expect.objectContaining({
          code: "ERR_INVALID_ARG_TYPE",
          message: 'The "fn" argument must be of type function. Received type number (123)',
        }),
      );
      r.destroy();
    }
  });

  it("forEach/every/reduce reject asynchronously with the validateFunction message", async () => {
    for (const [method, name] of [
      ["forEach", "fn"],
      ["every", "fn"],
      ["reduce", "reducer"],
    ]) {
      const r = Readable.from([1]);
      let caught;
      await r[method](123).catch(e => {
        caught = e;
      });
      expect(caught.code).toBe("ERR_INVALID_ARG_TYPE");
      expect(caught.message).toBe(`The "${name}" argument must be of type function. Received type number (123)`);
      r.destroy();
    }
  });
});

describe("duplexPair teardown (test-duplex-error.js)", () => {
  const once = (emitter, event) => new Promise(resolve => emitter.once(event, resolve));

  it("destroying one side with an error destroys the peer without re-emitting the error", async () => {
    const [a, b] = duplexPair();
    const aError = jest.fn();
    const bError = jest.fn();
    a.on("error", aError);
    b.on("error", bError);
    const bClosed = once(b, "close");
    a.resume();
    b.resume();
    a.destroy(new Error("boom"));
    await bClosed;
    expect({ a: a.destroyed, b: b.destroyed }).toEqual({ a: true, b: true });
    expect(aError).toHaveBeenCalledTimes(1);
    expect(aError.mock.calls[0][0].message).toBe("boom");
    expect(bError).not.toHaveBeenCalled();
  });

  it("destroying one side without an error ends the peer's readable", async () => {
    const [a, b] = duplexPair();
    const bEnded = once(b, "end");
    b.resume();
    a.destroy();
    await bEnded;
    expect(a.destroyed).toBe(true);
  });
});

it("internal FixedQueue backing list is not holey (test-fixed-queue.js)", () => {
  // Reachable via exposedInternals["internal/fixed_queue"]; without the src/
  // change that entry (and the .fill()) is absent, so this test fails either way.
  const FixedQueue = exposedInternals["internal/fixed_queue"];
  expect(typeof FixedQueue).toBe("function");
  const q = new FixedQueue();
  const list = q.head.list;
  expect(list.length).toBeGreaterThan(0);
  let holes = 0;
  for (let i = 0; i < list.length; i++) if (!(i in list)) holes++;
  expect(holes).toBe(0);
});

it("stream/consumers do not read Blob and TextDecoder from globalThis", async () => {
  await using proc = Bun.spawn({
    cmd: [
      bunExe(),
      "-e",
      `globalThis.Blob = globalThis.TextDecoder = class {};
       const consumers = require("node:stream/consumers");
       const from = () => require("node:stream").Readable.from([Buffer.from("12")]);
       Promise.all([
         consumers.arrayBuffer(from()).then(arrayBuffer => arrayBuffer.byteLength),
         consumers.blob(from()).then(blob => blob.text()),
         consumers.buffer(from()).then(buffer => buffer.toString()),
         consumers.json(from()),
         consumers.text(from()),
       ]).then(results => console.log(JSON.stringify(results)));`,
    ],
    env: bunEnv,
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect(stderr).toBe("");
  expect(JSON.parse(stdout)).toEqual([2, "12", "12", 12, "12"]);
  expect(exitCode).toBe(0);
});

it("Readable.fromWeb's native source accepts pull(view) without the flags array", async () => {
  // The Blob source doesn't define setFlowing(), so the Readable calls this one with the native source as `this`.
  const { promise, resolve } = Promise.withResolvers();
  Object.defineProperty(Object.prototype, "setFlowing", {
    configurable: true,
    value() {
      delete Object.prototype.setFlowing;
      this.start(65536);
      const view = new Uint8Array(64);
      resolve(Buffer.from(view.subarray(0, this.pull(view))).toString());
    },
  });
  try {
    Readable.fromWeb(new Blob(["hello world"]).stream()).resume();
    expect(await promise).toBe("hello world");
  } finally {
    delete Object.prototype.setFlowing;
  }
});

// A write that fails in its own call makes write() return false, and no "drain" follows it.
describe("pipe() goes on for the other consumers once a destination that failed a write is gone (nodejs/node#64310)", () => {
  // These streams do all of their work in process.nextTick() callbacks and promise jobs, and all of those run
  // ahead of a setImmediate() callback: this waits for the pipe to come to rest, not for time to pass.
  const waitForIdle = () => new Promise(resolve => setImmediate(resolve));

  function source(events) {
    const chunks = ["a", "b", "c"];
    const readable = new Readable({
      read() {
        this.push(chunks.length ? chunks.shift() : null);
      },
    });
    readable.on("end", () => events.push("end"));
    return readable;
  }

  function sink(events, name = "good") {
    const writable = new Writable({
      write(chunk, encoding, callback) {
        events.push(`${name} got ${chunk}`);
        callback();
      },
    });
    writable.on("finish", () => events.push(`${name} finish`));
    return writable;
  }

  function failing(events, write = (chunk, encoding, callback) => callback(new Error("fail"))) {
    const writable = new Writable({ write });
    writable.on("error", err => events.push(`bad error: ${err.message}`));
    return writable;
  }

  const remainingEvents = ["good got b", "good got c", "end", "good finish"];

  // Each row is what Node v26.12.1 prints. Node v26.3.0 stops where the failing sink leaves, in all but the two controls.
  it.each([
    [
      "the failing sink is piped first",
      (readable, events) => {
        readable.pipe(failing(events));
        readable.pipe(sink(events));
      },
      ["good got a", "bad error: fail", ...remainingEvents],
    ],
    [
      "the failing sink is piped last",
      (readable, events) => {
        readable.pipe(sink(events));
        readable.pipe(failing(events));
      },
      ["good got a", "bad error: fail", ...remainingEvents],
    ],
    [
      "the sink destroys itself inside write()",
      (readable, events) => {
        readable.pipe(
          failing(events, function (chunk, encoding, callback) {
            this.destroy(new Error("fail"));
            callback();
          }),
        );
        readable.pipe(sink(events));
      },
      ["good got a", "bad error: fail", ...remainingEvents],
    ],
    [
      "the sink destroys itself inside write() with no error",
      (readable, events) => {
        const bad = new Writable({
          write(chunk, encoding, callback) {
            this.destroy();
            callback();
          },
        });
        bad.on("close", () => events.push("bad close"));
        readable.pipe(bad);
        readable.pipe(sink(events));
      },
      ["good got a", "bad close", ...remainingEvents],
    ],
    [
      "write() throws",
      (readable, events) => {
        readable.pipe(
          failing(events, () => {
            throw new Error("fail");
          }),
        );
        readable.pipe(sink(events));
      },
      ["good got a", "good got b", "bad error: fail", "good got c", "end", "good finish"],
    ],
    [
      "the second write fails",
      (readable, events) => {
        let writes = 0;
        readable.pipe(
          failing(events, (chunk, encoding, callback) => callback(++writes === 2 ? new Error("fail") : null)),
        );
        readable.pipe(sink(events));
      },
      ["good got a", "good got b", "bad error: fail", "good got c", "end", "good finish"],
    ],
    [
      "a sink whose own write() answers false, and that fails a tick later",
      (readable, events) => {
        const bad = failing(events);
        bad.write = () => {
          process.nextTick(() => bad.destroy(new Error("fail")));
          return false;
        };
        readable.pipe(bad);
        readable.pipe(sink(events));
      },
      ["good got a", "bad error: fail", ...remainingEvents],
    ],
    [
      "three sinks, the one in the middle fails",
      (readable, events) => {
        readable.pipe(sink(events, "first"));
        readable.pipe(failing(events));
        readable.pipe(sink(events, "last"));
      },
      [
        "first got a",
        "last got a",
        "bad error: fail",
        "first got b",
        "last got b",
        "first got c",
        "last got c",
        "end",
        "first finish",
        "last finish",
      ],
    ],
    [
      "a 'data' listener added ahead of pipe()",
      (readable, events) => {
        readable.on("data", chunk => events.push(`data ${chunk}`));
        readable.pipe(failing(events));
      },
      ["data a", "bad error: fail", "data b", "data c", "end"],
    ],
    [
      "a 'data' listener added behind pipe()",
      (readable, events) => {
        readable.pipe(failing(events));
        readable.on("data", chunk => events.push(`data ${chunk}`));
      },
      ["data a", "bad error: fail", "data b", "data c", "end"],
    ],
    [
      "pipeline(readable, sink, callback)",
      (readable, events) => {
        readable.pipe(failing(events));
        pipeline(readable, sink(events), err => events.push(`pipeline called back: ${err?.message ?? "no error"}`));
      },
      ["good got a", "bad error: fail", ...remainingEvents, "pipeline called back: no error"],
    ],
    [
      "an 'unpipe' listener that reads a chunk, so that nobody is on record as waited for",
      (readable, events) => {
        const bad = failing(events);
        bad.on("unpipe", () => readable.read());
        readable.pipe(bad);
        readable.pipe(sink(events));
      },
      ["good got a", "good got b", "bad error: fail", "good got c", "end", "good finish"],
    ],
    [
      "unpipe() in the failing sink's 'error' handler",
      (readable, events) => {
        const bad = failing(events);
        bad.on("error", () => readable.unpipe(bad));
        readable.pipe(bad);
        readable.pipe(sink(events));
      },
      ["good got a", "bad error: fail", ...remainingEvents],
    ],
    [
      "unpipe() with no argument in the tick of the failed write, beside a 'data' listener",
      (readable, events) => {
        readable.pipe(failing(events));
        readable.once("data", () => readable.unpipe());
        readable.on("data", chunk => events.push(`data ${chunk}`));
      },
      ["data a", "data b", "data c", "end", "bad error: fail"],
    ],
    [
      "control: resume() in the failing sink's 'error' handler",
      (readable, events) => {
        const bad = failing(events);
        bad.on("error", () => readable.resume());
        readable.pipe(bad);
        readable.pipe(sink(events));
      },
      ["good got a", "bad error: fail", ...remainingEvents],
    ],
    [
      "control: the failure comes one tick later",
      (readable, events) => {
        readable.pipe(failing(events, (chunk, encoding, callback) => process.nextTick(callback, new Error("fail"))));
        readable.pipe(sink(events));
      },
      ["good got a", "good got b", "good got c", "end", "bad error: fail", "good finish"],
    ],
  ])("%s", async (name, pipes, expected) => {
    const events = [];
    pipes(source(events), events);
    await waitForIdle();
    expect(events).toEqual(expected);
  });

  it("the source still waits for a sink that has not drained", async () => {
    const events = [];
    const readable = source(events);
    let drain;
    const slow = new Writable({
      highWaterMark: 1,
      write(chunk, encoding, callback) {
        events.push(`slow got ${chunk}`);
        drain = callback;
      },
    });
    slow.on("finish", () => events.push("slow finish"));
    readable.pipe(failing(events));
    readable.pipe(slow);

    await waitForIdle();
    expect(events.splice(0)).toEqual(["slow got a", "bad error: fail"]);
    drain();
    await waitForIdle();
    expect(events.splice(0)).toEqual(["slow got b"]);
    drain();
    await waitForIdle();
    expect(events.splice(0)).toEqual(["slow got c", "end"]);
    drain();
    await waitForIdle();
    expect(events.splice(0)).toEqual(["slow finish"]);
  });

  // process.stdout over a pipe answers false while the pipe is full and leaves needDrain clear, as the row of the
  // sink with its own write() does. When its reader goes away, as `head` does, the write fails later.
  it("a tee into process.stdout and a sink: the sink gets everything when the reader of stdout goes away", async () => {
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        `const { Readable, Writable } = require("node:stream");
        let left = 64;
        const source = new Readable({ read() { this.push(left-- > 0 ? Buffer.alloc(64 * 1024, "x") : null); } });
        let bytes = 0;
        const sink = new Writable({ write(chunk, encoding, callback) { bytes += chunk.length; callback(); } });
        sink.on("finish", () => console.error("sink finish"));
        process.stdout.on("error", () => {});
        process.on("exit", () => console.error("sink got " + bytes));
        source.pipe(process.stdout);
        source.pipe(sink);`,
      ],
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
    });
    const reader = proc.stdout.getReader();
    await reader.read();
    await reader.cancel();
    const [stderr, exitCode] = await Promise.all([proc.stderr.text(), proc.exited]);
    expect({ sink: stderr.split(/\r?\n/).filter(line => line.startsWith("sink ")), exitCode }).toEqual({
      sink: ["sink finish", "sink got 4194304"],
      exitCode: 0,
    });
  });

  const drainedOnce = () =>
    new Writable({
      highWaterMark: 1,
      write(chunk, encoding, callback) {
        process.nextTick(callback);
      },
    });

  // From the second pipe on the record of who waits for a drain is a Set, and an empty Set is truthy: the release
  // also runs for a destination that waits for nothing. These are the outputs of Node v26.12.1, not of v26.3.0.
  it.each([
    ["one of two pipes", { paused: false, events: ["good got a", "good got b"], buffered: 0 }],
    ["the only pipe", { paused: true, events: ["data a"], buffered: 1 }],
    ["the pipe that is left of two", { paused: false, events: ["data a", "data b"], buffered: 0 }],
  ])("a paused source after unpipe() of a destination that waited once: %s", async (pipes, expected) => {
    const events = [];
    const readable = new Readable({ read() {} });
    if (pipes !== "one of two pipes") readable.on("data", chunk => events.push(`data ${chunk}`));
    const waitedOnce = readable.pipe(drainedOnce());
    if (pipes === "one of two pipes") readable.pipe(sink(events));
    readable.push("a");
    await waitForIdle();
    if (pipes === "the pipe that is left of two") readable.unpipe(readable.pipe(sink(events)));
    readable.pause();
    readable.unpipe(waitedOnce);
    const paused = readable.isPaused();
    readable.push("b");
    await waitForIdle();
    expect({ paused, events, buffered: readable.readableLength }).toEqual(expected);
  });

  it.each([
    ["one destination", false],
    ["two destinations, the first one waited once", true],
  ])("a resume() in an 'unpipe' listener holds after unpipe() of every destination: %s", async (name, two) => {
    const events = [];
    const readable = new Readable({ read() {} });
    const first = two ? drainedOnce() : sink(events);
    readable.pipe(first);
    if (two) readable.pipe(sink(events));
    first.on("unpipe", source => source.resume());
    readable.push("a");
    await waitForIdle();
    readable.unpipe();
    readable.push("b");
    await waitForIdle();
    expect({ flowing: readable.readableFlowing, events, buffered: readable.readableLength }).toEqual({
      flowing: true,
      events: ["good got a"],
      buffered: 0,
    });
  });

  it("a failing sink that an 'unpipe' listener pipes beside a good one and removes does not stop the good one", async () => {
    const events = [];
    const readable = new Readable({ read() {} });
    const first = sink(events, "first");
    readable.pipe(first);
    readable.pipe(sink(events, "second"));
    first.on("unpipe", () => {
      const bad = failing(events);
      readable.pipe(bad);
      readable.pipe(sink(events));
      readable.push("b");
      readable.unpipe(bad);
    });
    readable.push("a");
    await waitForIdle();
    readable.unpipe();
    readable.push("c");
    await waitForIdle();
    expect({ flowing: readable.readableFlowing, events, buffered: readable.readableLength }).toEqual({
      flowing: true,
      events: ["first got a", "second got a", "second got b", "good got b", "good got c", "bad error: fail"],
      buffered: 0,
    });
  });

  // One or two destinations of five kinds, unpipe() a turn behind the first chunk or in its tick, and nobody, a 'data'
  // listener or two later destinations behind the call. The stored lines are the output of `node` v26.12.1.
  it("180 orders of unpipe() with no argument print what Node v26.12.1 prints", async () => {
    const { stdout, exitCode } = await bunRun(join(import.meta.dir, "node-stream-unpipe-orders.fixture.mjs"));
    const expected = await Bun.file(join(import.meta.dir, "node-stream-unpipe-orders.expected.txt")).text();
    expect(stdout.split("\n")).toEqual(expected.trim().split("\n"));
    expect(exitCode).toBe(0);
  });

  // Node's resume() does nothing on a destroyed stream. Ours still resumes one, so that a source which only flagged
  // itself destroyed right before push(null), as fd-slicer does, flushes its tail. So for a source that carries the
  // flag the release asks the destination, as it did before, and Node's statement is for a live source.
  describe("a source that carries the destroyed flag", () => {
    function teeInto(events, first, options) {
      const readable = new Readable({ read() {}, ...options });
      readable.pipe(first);
      readable.pipe(sink(events));
      return readable;
    }

    it.each([
      ["destroy()", {}, false],
      ["destroy() whose _destroy() has not called back", { destroy() {} }, false],
      ["destroy() behind push(null)", {}, true],
    ])("is left alone when a destination that failed a write is removed: %s", async (name, options, ended) => {
      const events = [];
      const readable = teeInto(events, failing(events), options);
      readable.once("data", () => {
        readable.destroy();
        readable.on("resume", () => events.push("resume"));
      });
      readable.push("a");
      readable.push("b");
      if (ended) readable.push(null);
      await waitForIdle();
      expect({ events, flowing: readable.readableFlowing, buffered: readable.readableLength }).toEqual({
        events: ["good got a", "bad error: fail"],
        flowing: false,
        buffered: 1,
      });
    });

    // Node v26.12.1 stops behind "good got a" in both.
    it.each([
      ["a Writable in backpressure", () => new Writable({ highWaterMark: 1, write() {} })],
      ["a destination with no state to ask", () => Object.assign(new EventEmitter(), { write: () => false, end() {} })],
    ])("still flushes its tail when it only flagged itself and %s is unpiped", async (name, destination) => {
      const events = [];
      const stuck = destination();
      const readable = teeInto(events, stuck);
      readable.on("end", () => events.push("end"));
      readable.push("a");
      await waitForIdle();
      readable.push("b");
      readable.destroyed = true;
      readable.push(null);
      readable.unpipe(stuck);
      await waitForIdle();
      expect(events).toEqual(["good got a", "good got b", "end", "good finish"]);
    });

    it("process.stdin is not taken back when a destination that failed a write is removed", async () => {
      // stdin stays open for the child's whole lifetime: it only exits if the pipe did not resume the stdin that
      // the program destroyed.
      await using proc = Bun.spawn({
        cmd: [
          bunExe(),
          "-e",
          `const { Writable } = require("node:stream");
          const bad = new Writable({ write(chunk, encoding, callback) { callback(new Error("fail")); } });
          bad.on("error", () => console.log("removed"));
          const other = new Writable({ write(chunk, encoding, callback) { console.log("other got " + chunk); callback(); } });
          process.stdin.pipe(bad);
          process.stdin.pipe(other);
          process.stdin.once("data", () => process.stdin.destroy());`,
        ],
        env: bunEnv,
        stdin: "pipe",
        stdout: "pipe",
        stderr: "pipe",
      });
      proc.stdin.write("a");
      const [stdout, , exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      proc.stdin.end();
      expect({ stdout, exitCode }).toEqual({ stdout: "other got a\nremoved\n", exitCode: 0 });
    });
  });

  // Nothing tears this pipe down: the destination emitted its last event before pipe(). Node holds the source too.
  it("a destination that was destroyed before pipe() still holds the source", async () => {
    const events = [];
    const readable = source(events);
    const dead = new Writable({ write() {} });
    dead.destroy();
    await waitForIdle();
    readable.pipe(dead);
    readable.pipe(sink(events));
    await waitForIdle();
    expect(events).toEqual(["good got a"]);
  });

  it("a failing sink without an 'error' listener ends the process at its error", async () => {
    const script = `const { Readable, Writable } = require("node:stream");
        const chunks = ["a", "b", "c"];
        const source = new Readable({ read() { this.push(chunks.length ? chunks.shift() : null); } });
        const good = new Writable({ write(chunk, encoding, callback) { console.log("good got " + chunk); callback(); } });
        source.pipe(new Writable({ write(chunk, encoding, callback) { callback(new Error("fail")); } }));
        source.pipe(good);`;
    expect(await bunRun(["-e", script])).toMatchObject({ stdout: "good got a", exitCode: 1 });
  });
});

it("reduce() hears a timeout signal that nothing else holds", async () => {
  function reduceUntilAborted() {
    const entered = Promise.withResolvers();
    const reducer = (_, __, { signal }) => {
      entered.resolve();
      return new Promise(resolve => signal.addEventListener("abort", () => resolve("aborted")));
    };
    return [entered.promise, Readable.from([1]).reduce(reducer, 0, { signal: AbortSignal.timeout(50) })];
  }
  const all = Array.from({ length: 10 }, reduceUntilAborted);
  await Promise.all(all.map(([entered]) => entered));
  await new Promise(setImmediate);
  Bun.gc(true);
  expect(await Promise.all(all.map(([, reduced]) => reduced))).toEqual(Array(10).fill("aborted"));
});

it.each([
  ["pushes", stream => stream.push(Buffer.from("e")), Buffer.from("ab"), 3],
  ["ends the stream", stream => stream.push(null), Buffer.from("ab"), 2],
  ["unshifts", stream => (stream.unshift("xyz"), stream.push("e")), Buffer.from("xyz"), 5],
  ["reads", stream => (stream.read(1), stream.push("e")), Buffer.from("b"), 3],
  ["sets an encoding", stream => stream.setEncoding("utf8").push("e"), "abcde", 0],
])("read() with chunks waiting, when _read() %s", (_, change, chunk, left) => {
  const stream = new Readable({ read: () => change(stream) });
  stream.push("ab");
  stream.push("cd");
  const result = [stream.read(), stream.readableLength];
  stream.destroy();
  expect(result).toEqual([chunk, left]);
});

it("a Writable behind a Proxy that prints its keys writes a batch", () => {
  const sizes = [];
  const writable = new Writable({ writev: (chunks, callback) => (sizes.push(chunks.length), callback()) });
  const proxy = new Proxy(writable, { get: (target, key) => target[`${key}`] });
  proxy.cork();
  proxy.write("a");
  proxy.write("b");
  proxy.uncork();
  expect(sizes).toEqual([2]);
});
