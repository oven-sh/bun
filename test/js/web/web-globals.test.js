import { spawn } from "bun";
import { describe, expect, it, test } from "bun:test";
import { bunEnv, bunExe, isLinux, isMacOS, isWindows, tempDir, withoutAggressiveGC } from "harness";
import { spawn as nodeSpawn } from "node:child_process";
import { once } from "node:events";
import { connect } from "node:net";
import { join } from "node:path";
import { text } from "node:stream/consumers";
import storesThatEndInADefinition from "../bun/jsc/stores-that-end-in-a-definition-fixture.js";

test("exists", () => {
  expect(typeof URL !== "undefined").toBe(true);
  expect(typeof URLSearchParams !== "undefined").toBe(true);
  expect(typeof DOMException !== "undefined").toBe(true);
  expect(typeof Event !== "undefined").toBe(true);
  expect(typeof EventTarget !== "undefined").toBe(true);
  expect(typeof AbortController !== "undefined").toBe(true);
  expect(typeof AbortSignal !== "undefined").toBe(true);
  expect(typeof CustomEvent !== "undefined").toBe(true);
  expect(typeof Headers !== "undefined").toBe(true);
  expect(typeof ErrorEvent !== "undefined").toBe(true);
  expect(typeof CloseEvent !== "undefined").toBe(true);
  expect(typeof MessageEvent !== "undefined").toBe(true);
  expect(typeof TextEncoder !== "undefined").toBe(true);
  expect(typeof WebSocket !== "undefined").toBe(true);
  expect(typeof Blob !== "undefined").toBe(true);
  expect(typeof FormData !== "undefined").toBe(true);
  expect(typeof Worker !== "undefined").toBe(true);
  expect(typeof File !== "undefined").toBe(true);
  expect(typeof Performance !== "undefined").toBe(true);
  expect(typeof PerformanceEntry !== "undefined").toBe(true);
  expect(typeof PerformanceMark !== "undefined").toBe(true);
  expect(typeof PerformanceMeasure !== "undefined").toBe(true);
  expect(typeof PerformanceObserver !== "undefined").toBe(true);
  expect(typeof PerformanceObserverEntryList !== "undefined").toBe(true);
  expect(typeof PerformanceResourceTiming !== "undefined").toBe(true);
  expect(typeof PerformanceServerTiming !== "undefined").toBe(true);
  expect(typeof PerformanceTiming !== "undefined").toBe(true);
  expect(typeof Math.sumPrecise !== "undefined").toBe(true);
});

const globalSetters = [
  [ErrorEvent, "onerror", "error", "error"],
  [MessageEvent, "onmessage", "message", "data"],
];

for (const [Constructor, name, eventName, prop] of globalSetters) {
  test(`self.${name}`, () => {
    var called = false;
    console.log("name", name);

    const callback = ({ [prop]: data }) => {
      expect(data).toBe("hello");
      called = true;
    };

    try {
      globalThis[name] = callback;
      expect(globalThis[name]).toBe(callback);
      dispatchEvent(new Constructor(eventName, { data: "hello", error: "hello" }));
      expect(called).toBe(true);
    } finally {
      globalThis[name] = null;

      called = false;
      dispatchEvent(new Constructor(eventName, { data: "hello", error: "hello" }));
      expect(called).toBe(false);
    }
  });

  test(`self.addEventListener(${name})`, () => {
    var called = false;

    const callback = ({ [prop]: data }) => {
      expect(data).toBe("hello");
      called = true;
    };

    try {
      addEventListener(eventName, callback);
      dispatchEvent(new Constructor(eventName, { data: "hello", error: "hello" }));
      expect(called).toBe(true);
    } finally {
      globalThis[name] = null;
      removeEventListener(eventName, callback);
      called = false;
      dispatchEvent(new Constructor(eventName, { data: "hello", error: "hello" }));
      expect(called).toBe(false);
    }
  });
}

// Assigning onmessage/onerror through a receiver that is not the global object
// (e.g. a Proxy of globalThis) used to crash with a type confusion.
test.concurrent("onmessage/onerror assignment through a Proxy of globalThis", async () => {
  const script = `
    const messages = [];
    const onMessage = e => messages.push(e.data);
    new Proxy(globalThis, {}).onmessage = onMessage;
    if (globalThis.onmessage !== onMessage) throw new Error("onmessage not installed through Proxy");
    dispatchEvent(new MessageEvent("message", { data: "hello" }));
    if (messages.join() !== "hello") throw new Error("onmessage not dispatched");
    new Proxy(globalThis, {}).onmessage = null;
    if (globalThis.onmessage !== null) throw new Error("onmessage not cleared through Proxy");

    const onError = () => {};
    new Proxy(globalThis, {}).onerror = onError;
    if (globalThis.onerror !== onError) throw new Error("onerror not installed through Proxy");
    new Proxy(globalThis, {}).onerror = null;
    if (globalThis.onerror !== null) throw new Error("onerror not cleared through Proxy");

    with (new Proxy(globalThis, {})) { onmessage = function () {} }
    if (typeof globalThis.onmessage !== "function") throw new Error("onmessage not installed through with scope");
    globalThis.onmessage = null;
    console.log("ok");
  `;
  await using proc = Bun.spawn({
    cmd: [bunExe(), "-e", script],
    env: bunEnv,
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect(stderr).toBe("");
  expect(stdout).toBe("ok\n");
  expect(exitCode).toBe(0);
});

test.concurrent("worker: onmessage assignment through a Proxy of self", async () => {
  using dir = tempDir("worker-proxy-onmessage", {
    "worker.js": `
      new Proxy(self, {}).onmessage = e => postMessage("echo:" + e.data);
      postMessage("ready");
    `,
    "main.js": `
      const worker = new Worker(new URL("./worker.js", import.meta.url).href);
      worker.onmessage = e => {
        if (e.data === "ready") {
          worker.postMessage("hi");
        } else {
          console.log(e.data);
          worker.terminate();
        }
      };
    `,
  });
  await using proc = Bun.spawn({
    cmd: [bunExe(), "main.js"],
    env: bunEnv,
    cwd: String(dir),
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect(stderr).toBe("");
  expect(stdout).toBe("echo:hi\n");
  expect(exitCode).toBe(0);
});

// Each store of the fixture ends in a definition of the value on the global object. The handler is installed, a
// later direct store replaces it, and a clear through a proxy removes it: nothing keeps the process or the worker
// alive after that.
const storesFixture = join(import.meta.dir, "..", "bun", "jsc", "stores-that-end-in-a-definition-fixture.js");

test.concurrent(
  "onmessage/onerror: every store that ends in a definition on globalThis installs the handler",
  async () => {
    const script = `
    const stores = require(${JSON.stringify(storesFixture)});
    const events = {
      onmessage: () => new MessageEvent("message", { data: "payload" }),
      onerror: () => new ErrorEvent("error", { error: "payload" }),
    };
    for (const [what, store] of Object.entries(stores)) {
      for (const [name, makeEvent] of Object.entries(events)) {
        const where = what + ", " + name;
        const seen = [];
        const first = event => seen.push("first:" + (event.data ?? event.error));
        const second = event => seen.push("second:" + (event.data ?? event.error));
        store(globalThis, name, first);
        if (globalThis[name] !== first) throw new Error(where + ": not read back");
        dispatchEvent(makeEvent());
        globalThis[name] = second;
        dispatchEvent(makeEvent());
        new Proxy(globalThis, {})[name] = null;
        if (globalThis[name] !== null) throw new Error(where + ": not cleared through a proxy");
        dispatchEvent(makeEvent());
        if (seen.join() !== "first:payload,second:payload") throw new Error(where + ": dispatched " + JSON.stringify(seen));
        const descriptor = Object.getOwnPropertyDescriptor(globalThis, name);
        if (JSON.stringify(descriptor) !== '{"value":null,"writable":true,"enumerable":true,"configurable":true}')
          throw new Error(where + ": descriptor " + JSON.stringify(descriptor));
      }
    }
    console.log("ok");
  `;
    await using proc = Bun.spawn({
      cmd: [bunExe(), "-e", script],
      env: bunEnv,
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect(stderr).toBe("");
    expect(stdout).toBe("ok\n");
    expect(exitCode).toBe(0);
  },
);

// The global of a node:vm context made from globalThis answers for the properties of globalThis. As the receiver of a
// Reflect.set it is what the native setter gets as its `this`, and it is no global object of Bun's own.
test.concurrent(
  "onmessage/onerror: Reflect.set with the global of a node:vm context of globalThis as the receiver",
  async () => {
    const script = `
    const vm = require("node:vm");
    const contextGlobal = vm.runInContext("globalThis", vm.createContext(globalThis));
    const events = {
      onmessage: () => new MessageEvent("message", { data: "payload" }),
      onerror: () => new ErrorEvent("error", { error: "payload" }),
    };
    const seen = [];
    for (const [name, makeEvent] of Object.entries(events)) {
      const handler = event => seen.push(name + ":" + (event.data ?? event.error));
      if (!Reflect.set({}, name, handler, contextGlobal)) throw new Error(name + ": Reflect.set answered false");
      if (globalThis[name] !== handler) throw new Error(name + ": not read back");
      dispatchEvent(makeEvent());
      if (!Reflect.set({}, name, null, contextGlobal)) throw new Error(name + ": Reflect.set answered false");
      if (globalThis[name] !== null) throw new Error(name + ": not cleared");
      dispatchEvent(makeEvent());
    }
    console.log(seen.join());
  `;
    await using proc = Bun.spawn({
      cmd: [bunExe(), "-e", script],
      env: bunEnv,
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect(stderr).toBe("");
    expect(stdout).toBe("onmessage:payload,onerror:payload\n");
    expect(exitCode).toBe(0);
  },
);

test.concurrent("worker: every store that ends in a definition on self installs onmessage", async () => {
  using dir = tempDir("worker-definition-onmessage", {
    "worker.js": `
      const stores = require(${JSON.stringify(storesFixture)});
      const forms = Object.keys(stores);
      const next = () => {
        const what = forms.shift();
        if (what === undefined) {
          new Proxy(self, {}).onmessage = null;
          return;
        }
        stores[what](self, "onmessage", e => {
          postMessage(what + ": " + e.data);
          next();
        });
        postMessage("ready");
      };
      next();
    `,
    "main.js": `
      const expected = Object.keys(require(${JSON.stringify(storesFixture)})).map(what => what + ": echo");
      const worker = new Worker(new URL("./worker.js", import.meta.url).href);
      const answers = [];
      worker.onmessage = e => {
        if (e.data === "ready") return worker.postMessage("echo");
        answers.push(e.data);
        // A store that did not install its handler leaves the one before it in place.
        if (e.data !== expected[answers.length - 1]) worker.terminate();
      };
      worker.onerror = event => {
        answers.push("error: " + event.message);
        worker.terminate();
      };
      worker.addEventListener("close", () => console.log(JSON.stringify(answers)));
    `,
  });
  await using proc = Bun.spawn({
    cmd: [bunExe(), "main.js"],
    env: bunEnv,
    cwd: String(dir),
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect(stderr).toBe("");
  expect(JSON.parse(stdout)).toEqual(Object.keys(storesThatEndInADefinition).map(what => what + ": echo"));
  expect(exitCode).toBe(0);
});

test("CloseEvent", () => {
  var event = new CloseEvent("close", { reason: "world" });
  expect(event.type).toBe("close");
  const target = new EventTarget();
  var called = false;
  target.addEventListener("close", ({ type, reason }) => {
    expect(type).toBe("close");
    expect(reason).toBe("world");
    called = true;
  });
  target.dispatchEvent(event);
  expect(called).toBe(true);
});

test("MessageEvent", () => {
  var event = new MessageEvent("message", { data: "world" });
  expect(event.type).toBe("message");
  const target = new EventTarget();
  var called = false;
  target.addEventListener("message", ({ type, data }) => {
    expect(type).toBe("message");
    expect(data).toBe("world");
    called = true;
  });
  target.dispatchEvent(event);
  expect(called).toBe(true);
});

test.each([Event, CustomEvent, ErrorEvent, CloseEvent, MessageEvent].map(C => [C.name, C]))(
  "new %s() without a type throws ERR_MISSING_ARGS",
  (_, C) => {
    expect(() => new C()).toThrow(
      expect.objectContaining({ name: "TypeError", code: "ERR_MISSING_ARGS", message: "Not enough arguments" }),
    );
  },
);

it("crypto.getRandomValues", () => {
  var foo = new Uint8Array(32);

  // run it once buffered and unbuffered
  {
    var array = crypto.getRandomValues(foo);
    expect(array).toBe(foo);
    expect(array.reduce((sum, a) => (sum += a === 0), 0) != foo.length).toBe(true);
  }

  // disable it for this block because it tends to get stuck here running the GC forever
  withoutAggressiveGC(() => {
    // run it again to check that the fast path works
    for (var i = 0; i < 9000; i++) {
      var array = crypto.getRandomValues(foo);
      expect(array).toBe(foo);
    }
  });

  // run it on a large input
  expect(!!crypto.getRandomValues(new Uint8Array(8192)).find(a => a > 0)).toBe(true);

  {
    // additional arguments are ignored
    var array = crypto.getRandomValues(foo, "unbuffered");
    expect(array).toBe(foo);
    expect(array.reduce((sum, a) => (sum += a === 0), 0) != foo.length).toBe(true);
  }
});

// not actually a web global
it("crypto.timingSafeEqual", () => {
  const crypto = import.meta.require("node:crypto");
  var uuidStr = crypto.randomUUID();
  expect(uuidStr.length).toBe(36);
  expect(uuidStr[8]).toBe("-");
  expect(uuidStr[13]).toBe("-");
  expect(uuidStr[18]).toBe("-");
  expect(uuidStr[23]).toBe("-");
  const uuid = Buffer.from(uuidStr);

  expect(crypto.timingSafeEqual(uuid, uuid)).toBe(true);
  expect(crypto.timingSafeEqual(uuid, uuid.slice())).toBe(true);
  try {
    crypto.timingSafeEqual(uuid, uuid.slice(1));
    expect.unreachable();
  } catch (e) {}

  try {
    crypto.timingSafeEqual(uuid, uuid.slice(0, uuid.length - 2));
    expect.unreachable();
  } catch (e) {
    expect(e.message).toBe("Input buffers must have the same byte length");
  }

  try {
    expect(crypto.timingSafeEqual(uuid, crypto.randomUUID())).toBe(false);
    expect.unreachable();
  } catch (e) {
    expect(e.name).toBe("TypeError");
  }

  var shorter = uuid.slice(0, 1);
  for (let i = 0; i < 9000; i++) {
    if (!crypto.timingSafeEqual(shorter, shorter)) throw new Error("fail");
  }
});

it("crypto.randomUUID", () => {
  var uuid = crypto.randomUUID();
  expect(uuid.length).toBe(36);
  expect(uuid[8]).toBe("-");
  expect(uuid[13]).toBe("-");
  expect(uuid[18]).toBe("-");
  expect(uuid[23]).toBe("-");

  withoutAggressiveGC(() => {
    // check that the fast path works
    // (45,000 expect() calls don't fit in the test budget on debug builds, so
    // check the predicate and call expect() on the first malformed UUID only)
    let malformed;
    for (let i = 0; i < 9000 && malformed === undefined; i++) {
      var uuid2 = crypto.randomUUID();
      if (uuid2.length !== 36 || uuid2[8] !== "-" || uuid2[13] !== "-" || uuid2[18] !== "-" || uuid2[23] !== "-") {
        malformed = uuid2;
      }
    }
    expect(malformed).toBeUndefined();
  });
});

it("crypto.randomUUID version, issues#3575", () => {
  var uuid = crypto.randomUUID();

  function validate(uuid) {
    const regex =
      /^(?:[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}|00000000-0000-0000-0000-000000000000)$/i;
    return typeof uuid === "string" && regex.test(uuid);
  }
  function version(uuid) {
    if (!validate(uuid)) {
      throw TypeError("Invalid UUID");
    }

    return parseInt(uuid.slice(14, 15), 16);
  }

  expect(version(uuid)).toBe(4);
});

it("URL.prototype.origin", () => {
  const url = new URL("https://html.spec.whatwg.org/");
  const { origin, host, hostname } = url;

  expect(hostname).toBe("html.spec.whatwg.org");
  expect(host).toBe("html.spec.whatwg.org");
  expect(origin).toBe("https://html.spec.whatwg.org");
});

test("navigator", () => {
  expect(globalThis.navigator !== undefined).toBe(true);
  const version = process.versions.bun;
  const userAgent = `Bun/${version}`;
  expect(navigator.hardwareConcurrency > 0).toBe(true);
  expect(navigator.userAgent).toBe(userAgent);
  if (isMacOS) {
    expect(navigator.platform).toBe("MacIntel");
  } else if (isWindows) {
    expect(navigator.platform).toBe("Win32");
  } else if (isLinux) {
    expect(navigator.platform).toBe("Linux x86_64");
  }
});

// https://github.com/oven-sh/bun/issues/21585
test.concurrent.each(["userAgent", "platform", "hardwareConcurrency"])(
  "navigator.%s is a getter-only accessor",
  async key => {
    // Spawn a fresh process so we don't mutate the test runner's own navigator object.
    const k = JSON.stringify(key);
    const src = `
    const nav = globalThis.navigator;
    const before = nav[${k}];
    const desc = Object.getOwnPropertyDescriptor(nav, ${k});
    let strictErr = null;
    try {
      (function () { "use strict"; nav[${k}] = "overwritten"; })();
    } catch (e) {
      strictErr = e.constructor.name;
    }
    // indirect eval for sloppy-mode assignment (bun -e is a module / strict by default)
    (0, eval)('globalThis.navigator[${k}] = "overwritten";');
    console.log(JSON.stringify({
      before,
      after: nav[${k}],
      desc: { get: typeof desc.get, set: typeof desc.set, enumerable: desc.enumerable, configurable: desc.configurable, hasWritable: "writable" in desc },
      strictErr,
    }));
  `;
    await using proc = Bun.spawn({
      cmd: [bunExe(), "-e", src],
      env: bunEnv,
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    const result = JSON.parse(stdout);
    expect({ ...result, stderr, exitCode }).toEqual({
      before: result.before,
      after: result.before,
      desc: { get: "function", set: "undefined", enumerable: true, configurable: true, hasWritable: false },
      strictErr: "TypeError",
      stderr: expect.any(String),
      exitCode: 0,
    });
    expect(result.after).not.toBe("overwritten");
  },
);

test("confirm (yes) unix newline", async () => {
  const proc = spawn({
    cmd: [bunExe(), require("path").join(import.meta.dir, "./confirm-fixture.js")],
    stdio: ["pipe", "pipe", "pipe"],
    env: bunEnv,
  });

  proc.stdin.write("Y");
  await proc.stdin.flush();

  proc.stdin.write("\n");
  await proc.stdin.flush();

  await proc.exited;

  expect(await proc.stderr.text()).toBe("Yes\n");
});

test("confirm (yes) windows newline", async () => {
  const proc = spawn({
    cmd: [bunExe(), require("path").join(import.meta.dir, "./confirm-fixture.js")],
    stdio: ["pipe", "pipe", "pipe"],
    env: bunEnv,
  });

  proc.stdin.write("Y");
  await proc.stdin.flush();

  proc.stdin.write("\r\n"); // Windows-style newline
  await proc.stdin.flush();

  await proc.exited;

  expect(await proc.stderr.text()).toBe("Yes\n");
});

test("confirm (no) unix newline", async () => {
  const proc = spawn({
    cmd: [bunExe(), require("path").join(import.meta.dir, "./confirm-fixture.js")],
    stdio: ["pipe", "pipe", "pipe"],
    env: bunEnv,
  });

  proc.stdin.write("poask\n");
  await proc.stdin.flush();
  await proc.exited;

  expect(await proc.stderr.text()).toBe("No\n");
});

test("confirm (no) windows newline", async () => {
  const proc = spawn({
    cmd: [bunExe(), require("path").join(import.meta.dir, "./confirm-fixture.js")],
    stdio: ["pipe", "pipe", "pipe"],
    env: bunEnv,
  });

  proc.stdin.write("poask\r\n");
  await proc.stdin.flush();
  await proc.exited;

  expect(await proc.stderr.text()).toBe("No\n");
});

test.skipIf(!isWindows)("prompt retries the read when it is cancelled", async () => {
  using dir = tempDir("prompt-cancelled", {
    "forward-fd.js": `process.exitCode = await Bun.spawn([process.execPath, "main.js"], { stdio: [3, "inherit", "inherit"] }).exited;`,
    "main.js": `
      new Worker("./cancel.js");
      console.log(JSON.stringify(prompt("Q?")));
      process.exit();`,
    "cancel.js": `
      const { GetStdHandle, CancelIoEx } = require("bun:ffi").dlopen("kernel32.dll", {
        GetStdHandle: { args: ["i32"], returns: "ptr" },
        CancelIoEx: { args: ["ptr", "ptr"], returns: "i32" },
      }).symbols;
      while (!CancelIoEx(GetStdHandle(-10), null)) Bun.sleepSync(1);
      require("fs").writeSync(2, "cancelled");`,
  });
  // fd 3 is overlapped. On a synchronous handle CancelIoEx() would block on the retried read.
  const child = nodeSpawn(bunExe(), ["forward-fd.js"], {
    cwd: String(dir),
    stdio: ["ignore", "pipe", "pipe", "pipe"],
    env: bunEnv,
  });
  child.stdio[3].on("error", () => {});
  child.stderr.once("data", () => child.stdio[3].write("yes\n"));
  const [stdout, [exitCode]] = await Promise.all([text(child.stdout), once(child, "close")]);
  expect({ stdout, exitCode }).toEqual({ stdout: 'Q? "yes"\n', exitCode: 0 });
});

// Only the CRLF terminator's `\r` is stripped. An earlier `\r` is part of the answer.
test.concurrent.each([
  ["hello\r\n", "hello"],
  ["x\r\r\n", "x\r"],
  ["\r\r\n", "\r"],
])("prompt with stdin %j returns %j", async (stdin, expected) => {
  await using proc = spawn({
    cmd: [bunExe(), "-e", `console.error(JSON.stringify(prompt("Q?")));`],
    stdio: ["pipe", "pipe", "pipe"],
    env: bunEnv,
  });

  proc.stdin.write(stdin);
  await proc.stdin.flush();
  proc.stdin.end();

  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);

  expect({ stdout, stderr, exitCode }).toEqual({
    stdout: "Q? ",
    stderr: JSON.stringify(expected) + "\n",
    exitCode: 0,
  });
});

// The child's end of an extra pipe is overlapped. `ReadFile` waits for the signal of such a handle, which the end of any request on it sets.
test.skipIf(!isWindows)("prompt waits on an overlapped stdin that another process writes to", async () => {
  const sharesItsPipe = `
    const asks = Bun.spawn({
      cmd: [process.execPath, "-e", 'console.error(JSON.stringify(prompt("Q?")))'],
      stdio: [3, "inherit", "inherit"],
    });
    setInterval(() => require("fs").writeSync(3, "x"), 1);
    process.exit(await asks.exited);
  `;
  await using proc = spawn({
    cmd: [bunExe(), "-e", sharesItsPipe],
    stdio: ["ignore", "pipe", "pipe", "pipe"],
    env: bunEnv,
  });

  let stdout = "";
  let writesSinceTheQuestion = 0;
  const pipe = connect({ fd: proc.stdio[3] });
  pipe.on("data", () => {
    if (stdout && ++writesSinceTheQuestion === 20) pipe.write("answer\n");
  });
  const readStdout = async () => {
    for await (const chunk of proc.stdout) stdout += Buffer.from(chunk);
  };

  const [, stderr, exitCode] = await Promise.all([readStdout(), proc.stderr.text(), proc.exited, once(pipe, "close")]);

  expect({ stdout, stderr, exitCode }).toEqual({ stdout: "Q? ", stderr: '"answer"\n', exitCode: 0 });
});

test("globalThis.self = 123 works", () => {
  expect(Object.getOwnPropertyDescriptor(globalThis, "self")).toMatchObject({
    configurable: true,
    enumerable: true,
    get: expect.any(Function),
    set: expect.any(Function),
  });
  const original = Object.getOwnPropertyDescriptor(globalThis, "self");
  try {
    globalThis.self = 123;
    expect(globalThis.self).toBe(123);
  } finally {
    Object.defineProperty(globalThis, "self", original);
  }
});

// Web IDL makes every operation and attribute of an interface configurable, unless it is [LegacyUnforgeable]:
// https://webidl.spec.whatwg.org/#js-operations and https://webidl.spec.whatwg.org/#js-attributes
describe("operations and attributes of the web interfaces", () => {
  // A case changes prototypes that the test runner itself uses, so it runs in a process of its own. It is a file: a
  // script given with -e also has the modules of Node.js as globals.
  async function seenBy(script) {
    using dir = tempDir("web-interfaces", { "script.mjs": script });
    await using proc = Bun.spawn({ cmd: [bunExe(), "script.mjs"], env: bunEnv, cwd: String(dir), stderr: "pipe" });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    return { seen: stdout.startsWith("{") || stdout.startsWith("[") ? JSON.parse(stdout) : stdout, stderr, exitCode };
  }

  test.concurrent("are configurable on every global interface, but for three that Bun reads by name", async () => {
    const script = `
      // Bun's own classes are no web interfaces.
      const classesOfBun = ["BuildError", "BuildMessage", "HTMLRewriter", "ResolveError", "ResolveMessage"];
      const locked = [];
      for (const name of Object.getOwnPropertyNames(globalThis)) {
        const constructor = globalThis[name];
        if (typeof constructor !== "function" || Object(constructor.prototype) !== constructor.prototype) continue;
        if (classesOfBun.includes(name)) continue;
        for (const [path, holder] of [[name, constructor], [name + ".prototype", constructor.prototype]]) {
          for (const key of Object.getOwnPropertyNames(holder)) {
            const descriptor = Object.getOwnPropertyDescriptor(holder, key);
            // A constant is a number. It stays locked, and so does the prototype of a constructor.
            const isMember = key !== "prototype" && ("get" in descriptor || typeof descriptor.value === "function");
            if (isMember && !descriptor.configurable) locked.push(path + "." + key);
          }
        }
      }
      console.log(JSON.stringify(locked.sort()));
    `;
    // No standard has these three, and Bun reads each by name, so no program can replace it.
    // Bun.readableStreamToFormData() calls the first, and console.log() of a FormData the second. node:worker_threads
    // reads the third from the Worker that it wraps, and routes the messages between threads by it.
    const readByBun = ["FormData.from", "FormData.prototype.toJSON", "Worker.prototype.threadId"];
    expect(await seenBy(script)).toEqual({ seen: readByBun, stderr: "", exitCode: 0 });
  });

  test.concurrent("can be redefined, deleted and put back", async () => {
    const script = `
      const attempt = work => {
        try {
          return work();
        } catch (error) {
          return error.name + ": " + error.message;
        }
      };
      const seen = {};
      for (const [name, instance, method, accessor] of [
        ["TextDecoder", new TextDecoder(), "decode", "encoding"],
        ["Blob", new Blob(["a"]), "text", "size"],
        ["Request", new Request("http://example.com/"), "clone", "url"],
        ["Response", new Response("a"), "clone", "status"],
        ["Crypto", crypto, "randomUUID", "subtle"],
        // The accessors of these three are Bun's own.
        ["Headers", new Headers(), "get", "count"],
        ["FormData", new FormData(), "get", "length"],
        ["URLSearchParams", new URLSearchParams(), "get", "length"],
      ]) {
        const prototype = globalThis[name].prototype;
        const real = [Object.getOwnPropertyDescriptor(prototype, method), Object.getOwnPropertyDescriptor(prototype, accessor)];
        seen[name] = {
          wrapped: attempt(() => {
            Object.defineProperty(prototype, method, { value: () => "wrapped", writable: true, configurable: true });
            return instance[method]();
          }),
          replaced: attempt(() => {
            Object.defineProperty(prototype, accessor, { get: () => "replaced", configurable: true });
            return instance[accessor];
          }),
          "made a value": attempt(() => {
            Object.defineProperty(prototype, accessor, { value: "value", configurable: true });
            return instance[accessor];
          }),
          "made not enumerable": attempt(() => {
            Object.defineProperty(prototype, method, { enumerable: false });
            return Object.keys(prototype).includes(method);
          }),
          deleted: attempt(() => [delete prototype[method], delete prototype[accessor], method in instance, accessor in instance]),
          "put back": attempt(() => {
            Object.defineProperty(prototype, method, real[0]);
            Object.defineProperty(prototype, accessor, real[1]);
            return [instance[method] === real[0].value, Object.getOwnPropertyDescriptor(prototype, accessor).get === real[1].get];
          }),
          // Object.freeze() still locks them.
          frozen: attempt(() => {
            Object.freeze(prototype);
            return [Reflect.defineProperty(prototype, method, { value() {} }), Reflect.deleteProperty(prototype, accessor)];
          }),
        };
      }
      const json = Object.getOwnPropertyDescriptor(Response, "json");
      seen["Response.json"] = attempt(() => {
        const deleted = [delete Response.json, typeof Response.json];
        Object.defineProperty(Response, "json", { ...json, value: () => "redefined" });
        return [...deleted, Response.json()];
      });
      console.log(JSON.stringify(seen));
    `;
    const ofAnInterface = {
      wrapped: "wrapped",
      replaced: "replaced",
      "made a value": "value",
      "made not enumerable": false,
      deleted: [true, true, false, false],
      "put back": [true, true],
      frozen: [false, false],
    };
    expect(await seenBy(script)).toEqual({
      seen: {
        TextDecoder: ofAnInterface,
        Blob: ofAnInterface,
        Request: ofAnInterface,
        Response: ofAnInterface,
        Crypto: ofAnInterface,
        Headers: ofAnInterface,
        FormData: ofAnInterface,
        URLSearchParams: ofAnInterface,
        "Response.json": [true, "undefined", "redefined"],
      },
      stderr: "",
      exitCode: 0,
    });
  });
});

// A constructor reads `new.target.prototype` for the prototype of the object it makes. The read can
// run script and throw, so it comes after the arguments convert and before the constructor steps.
describe("new.target.prototype", () => {
  function unreadableNewTarget() {
    const newTarget = function () {}.bind(null);
    Object.defineProperty(newTarget, "prototype", {
      get() {
        throw new Error("prototype getter");
      },
    });
    return newTarget;
  }

  test.each([
    ["AbortController", AbortController, []],
    ["Bun.Cookie", Bun.Cookie, ["name", "value"]],
    ["Bun.CookieMap", Bun.CookieMap, ["a=1"]],
    ["CloseEvent", CloseEvent, ["close"]],
    ["CustomEvent", CustomEvent, ["custom"]],
    ["DOMException", DOMException, ["message", "NotFoundError"]],
    ["ErrorEvent", ErrorEvent, ["error"]],
    ["Event", Event, ["event"]],
    ["EventEmitter (of process)", Object.getPrototypeOf(process).constructor, []],
    ["EventTarget", EventTarget, []],
    ["FormData", FormData, []],
    ["Headers (init)", Headers, [{ a: "1" }]],
    ["Headers (copy)", Headers, [new Headers({ a: "1" })]],
    ["MessageChannel", MessageChannel, []],
    ["MessageEvent", MessageEvent, ["message"]],
    ["PerformanceMark", PerformanceMark, ["mark"]],
    ["PerformanceObserver", PerformanceObserver, [() => {}]],
    ["TextEncoder", TextEncoder, []],
    ["URL", URL, ["http://example.com/"]],
    ["URLPattern (pattern, base)", URLPattern, ["/a", "http://example.com/"]],
    ["URLPattern (init)", URLPattern, [{ pathname: "/a" }]],
    ["URLSearchParams", URLSearchParams, ["a=1"]],
  ])("new %s reads it once and gives it to the object", (_name, Constructor, args) => {
    let reads = 0;
    const prototype = Object.create(Constructor.prototype);
    const newTarget = function () {}.bind(null);
    Object.defineProperty(newTarget, "prototype", {
      get() {
        reads++;
        return prototype;
      },
    });
    const object = Reflect.construct(Constructor, args, newTarget);
    expect({ reads, prototype: Object.getPrototypeOf(object) === prototype }).toEqual({ reads: 1, prototype: true });
  });

  test.each([
    ["URL", URL, ["not a url"]],
    ["URLPattern (pattern, base)", URLPattern, ["((", "http://example.com/"]],
    ["URLPattern (init)", URLPattern, [{ pathname: "((" }]],
    ["Headers", Headers, [{ "bad name": "1" }]],
    ["Bun.Cookie", Bun.Cookie, ["name", "value", { sameSite: "bogus" }]],
    ["WebSocket (url)", WebSocket, ["http://[bad"]],
    ["WebSocket (url, protocol)", WebSocket, ["http://[bad", "chat"]],
    ["WebSocket (url, options)", WebSocket, ["http://[bad", {}]],
  ])("new %s: a failed read wins over arguments that the constructor steps reject", (_name, Constructor, args) => {
    expect(() => new Constructor(...args)).toThrow();
    expect(() => Reflect.construct(Constructor, args, unreadableNewTarget())).toThrow("prototype getter");
  });

  test("arguments convert before the read", () => {
    expect(() => Reflect.construct(URL, [], unreadableNewTarget())).toThrow(TypeError);
    const url = {
      toString() {
        throw new RangeError("toString");
      },
    };
    expect(() => Reflect.construct(URL, [url], unreadableNewTarget())).toThrow(RangeError);
  });

  test("new PerformanceMark runs its steps before the read, as Node does", () => {
    expect(() => Reflect.construct(PerformanceMark, ["mark", { startTime: -1 }], unreadableNewTarget())).toThrow(
      TypeError,
    );
  });

  test("new Worker: a failed read leaves the transfer list alone", async () => {
    const script = "data:text/javascript,";
    const buffer = new ArrayBuffer(8);
    const options = { workerData: buffer, transferList: [buffer] };
    expect(() => Reflect.construct(Worker, [script, options], unreadableNewTarget())).toThrow("prototype getter");
    expect(buffer.byteLength).toBe(8);

    // A prototype that can be read: the worker starts, takes the buffer, and ends with its empty script.
    class Subclass extends Worker {}
    const worker = new Subclass(script, options);
    expect(Object.getPrototypeOf(worker)).toBe(Subclass.prototype);
    expect(buffer.byteLength).toBe(0);
    await new Promise(resolve => worker.addEventListener("close", resolve, { once: true }));
  });

  test("new ReadableStreamDefaultReader: a failed read leaves the stream alone", async () => {
    const response = new Response("hello");
    expect(() => Reflect.construct(ReadableStreamDefaultReader, [response.body], unreadableNewTarget())).toThrow(
      "prototype getter",
    );
    expect(response.bodyUsed).toBe(false);
    expect(await response.text()).toBe("hello");
  });
});

test("dispatchEvent skips a listener that is a WebAssembly GC object", () => {
  // (module (type $s (struct (field (mut i32))))
  //   (func (export "mk") (result (ref null $s)) struct.new_default $s))
  // prettier-ignore
  const bytes = new Uint8Array([
    0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00,
    0x01, 0x0a, 0x02, 0x5f, 0x01, 0x7f, 0x01, 0x60, 0x00, 0x01, 0x63, 0x00,
    0x03, 0x02, 0x01, 0x01,
    0x07, 0x06, 0x01, 0x02, 0x6d, 0x6b, 0x00, 0x00,
    0x0a, 0x07, 0x01, 0x05, 0x00, 0xfb, 0x01, 0x00, 0x0b,
  ]);
  const listener = new WebAssembly.Instance(new WebAssembly.Module(bytes)).exports.mk();
  const target = new EventTarget();
  let calls = 0;
  target.addEventListener("a", listener);
  target.addEventListener("a", () => calls++);
  target.dispatchEvent(new Event("a"));
  expect(calls).toBe(1);
});
