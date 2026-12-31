import { cc } from "bun:ffi";
import { estimateShallowMemoryUsageOf, profile } from "bun:jsc";
import { Database } from "bun:sqlite";
import { mock, vi } from "bun:test";
import assert from "node:assert/strict";
import { AsyncLocalStorage } from "node:async_hooks";
import { KeyObject, createCipheriv, createHash, createHmac } from "node:crypto";
import { subscribe } from "node:diagnostics_channel";
import { Stats, closeSync, mkdirSync, openSync, statSync, writeFileSync, writeSync } from "node:fs";
import { createRequire } from "node:module";
import { devNull } from "node:os";
import { resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { StringDecoder } from "node:string_decoder";
import { ReadStream } from "node:tty";
import { MIMEType, isDeepStrictEqual } from "node:util";
import vm from "node:vm";

const THREADS = 4;
const STEPS = Number(process.env.STEPS ?? 300);

/** Runs `fn` on several threads, which all start at the same moment. */
function race<T>(fn: (thread: number) => T): T[] {
  const gate = { arrived: 0 };
  return Array.from(
    { length: THREADS },
    (_, thread) =>
      new Thread(() => {
        Atomics.add(gate, "arrived", 1);
        Atomics.notify(gate, "arrived");
        for (let seen; (seen = Atomics.load(gate, "arrived")) < THREADS;) Atomics.wait(gate, "arrived", seen);
        return fn(thread);
      }),
  ).map(it => it.join());
}

function repeat(fn: (thread: number, step: number) => unknown) {
  race(thread => {
    for (let step = 0; step < STEPS; step++) fn(thread, step);
  });
}

const elsewhere = <T>(value: T) => new Promise<T>(resolve => setImmediate(() => new Thread(() => resolve(value))));

/** Makes promises. Once there is one for each thread, the threads settle them at the same moment. */
function settledTogether() {
  const settlers: (() => void)[] = [];
  return <T>(value: T) =>
    new Promise<T>(resolve => {
      if (settlers.push(() => resolve(value)) === THREADS) setImmediate(() => race(thread => settlers[thread]()));
    });
}

const buildWith = (text: string, setup: Bun.BunPlugin["setup"], options?: Partial<Bun.BuildConfig>) =>
  Bun.build({
    entrypoints: ["/entry.js"],
    files: { "/entry.js": text },
    throw: false,
    plugins: [{ name: "plugin", setup }],
    ...options,
  });

/** All threads make the first `read` of each object at the same moment, and have to get what a later one does. */
function agreeOnFirstReads<T>(objects: T[], read: (object: T) => unknown) {
  const gate = { arrived: 0 };
  const lists = race(() =>
    objects.map((object, round) => {
      Atomics.add(gate, "arrived", 1);
      for (let spins = 0, seen; (seen = Atomics.load(gate, "arrived")) < THREADS * (round + 1); spins++) {
        if (spins > 20_000) Atomics.wait(gate, "arrived", seen, 0.1);
      }
      return read(object);
    }),
  );
  assert.equal(objects.filter((object, i) => lists.some(list => list[i] !== read(object))).length, 0);
}

/** Each changes a property, and returns a test of whether the change is still there. */
const changesOfProperty: Record<string, (object: any, key: string) => () => boolean> = {
  store(object, key) {
    object[key] = "changed";
    return () => object[key] === "changed";
  },
  accessor(object, key) {
    Object.defineProperty(object, key, { get: () => "changed" });
    return () => object[key] === "changed";
  },
  readOnly(object, key) {
    Object.defineProperty(object, key, { writable: false });
    return () => !Object.getOwnPropertyDescriptor(object, key)!.writable;
  },
};

/** One thread calls `change` for as long as the others call `read`. */
function whileChanging(change: (step: number) => unknown, read: () => unknown) {
  const readers = { left: THREADS - 1 };
  race(thread => {
    if (thread === 0) {
      for (let step = 0; Atomics.load(readers, "left"); step++) change(step);
      return;
    }
    try {
      for (let step = 0; step < STEPS; step++) read();
    } finally {
      Atomics.sub(readers, "left", 1);
    }
  });
}

function refusedElsewhere(...uses: (() => unknown)[]) {
  new Thread(() => {
    for (const use of uses) assert.throws(use, ConcurrentAccessError, String(use));
  }).join();
}

async function collectUntil(isDone: () => boolean) {
  for (let collections = 0; !isDone(); collections++) {
    assert.ok(collections < 1000, String(isDone));
    Bun.gc(true);
    await new Promise(setImmediate);
  }
}

/** An object and an array whose storage `change` keeps replacing. Every property holds its own name. */
function shifting() {
  const object: Record<string, string> = {};
  const array: unknown[] = [];
  function change(step: number) {
    const name = "k" + (step % 40);
    if (step % 80 < 40) object[name] = name;
    else delete object[name];
    if (step % 50 === 49) array.length = 0;
    else if (step % 7 === 6) array.shift();
    else array.push(step % 50 < 20 ? 1 : step % 50 < 35 ? 1.5 : "s");
  }
  return { object, array, change };
}

const cases: Record<string, () => unknown> = {
  "classes are made once"() {
    const seen = race(() =>
      [new URL("a:b"), new Headers().keys(), new FormData(), new URLSearchParams().keys()].map(Object.getPrototypeOf),
    );
    for (const prototypes of seen) prototypes.forEach((it, i) => assert.equal(it, seen[0][i]));
  },

  "URL and its searchParams"() {
    const url = new URL("https://example.com/");
    repeat((thread, step) => {
      url.searchParams.append("t" + thread, String(step));
      if (step % 20 === 0) url.pathname = "/p" + thread;
      if (step % 20 === 0) assert.match(url.href, /^https:\/\/example\.com\/p\d\?t\d=/);
    });
    assert.equal(new URL(url.href).searchParams.size, THREADS * STEPS);
  },

  "Headers"() {
    const headers = new Headers({ "content-type": "text/0" });
    repeat((thread, step) => {
      headers.append("x-all", "v");
      headers.set("content-type", "text/" + step);
      headers[step % 2 ? "delete" : "set"]("x-" + thread, "v");
      assert.match(new Response("", { headers }).headers.get("content-type")!, /^text\/\d+$/);
      for (const [name] of headers) assert.match(name, /^(x-|content-type)/);
    });
    assert.equal(headers.get("x-all")!.split(", ").length, THREADS * STEPS);
  },

  async "Headers that change while they are sent"() {
    using server = Bun.serve({ port: 0, fetch: request => new Response(request.headers.get("x-a")) });
    const headers = new Headers({ "x-a": "a" });
    const control = { stop: false };
    const writer = new Thread(() => {
      for (let step = 0; !Atomics.load(control, "stop"); step++) {
        headers.set("x-a", Buffer.alloc(1 + (step % 500), "a").toString());
        headers[step % 16 < 8 ? "set" : "delete"]("x-" + (step % 8), "v");
      }
    });
    try {
      for (let step = 0; step < STEPS / 10; step++)
        assert.match(await (await fetch(server.url, { headers })).text(), /^a+$/);
    } finally {
      Atomics.store(control, "stop", true);
    }
    await writer.asyncJoin();
  },

  "one iterator gives each entry once"() {
    const entries = Array.from({ length: STEPS * 5 }, (_, i): [string, string] => ["k" + i, "v"]);
    for (const Collection of [URLSearchParams, Headers, Bun.CookieMap]) {
      const iterator = new Collection(entries).keys();
      const keys = race(() => [...iterator]).flat();
      assert.deepEqual([keys.length, new Set(keys).size], [entries.length, entries.length]);
    }
  },

  "FormData and cookies"() {
    const form = new FormData();
    const cookies = new Bun.CookieMap();
    const cookie = new Bun.Cookie("shared", "v0");
    cookies.set(cookie);
    repeat((thread, step) => {
      form.append("k", "v");
      cookie.value = "v" + step;
      cookies.set("t" + thread, "v" + step);
      for (const header of cookies.toSetCookieHeaders()) assert.match(header, /^\w+=v\d+;/);
    });
    assert.deepEqual([form.getAll("k").length, cookies.size], [THREADS * STEPS, THREADS + 1]);
  },

  async "FormData that changes while it is encoded"() {
    const form = new FormData();
    const parsed: ReturnType<Response["formData"]>[] = [];
    whileChanging(
      step => {
        const name = "k" + (step % 5);
        if (step % 10 < 5) form.set(name, step % 2 ? name : new Blob([name]));
        else form.delete(name);
      },
      () => parsed.push(new Response(form).formData()),
    );
    for (const copy of await Promise.all(parsed))
      for (const [name, value] of copy.entries()) assert.equal(await new Response(value).text(), name);
  },

  "hashes and ciphers"() {
    const key = Buffer.alloc(16);
    const [hash, hmac, cipher] = [createHash("sha1"), createHmac("sha1", key), createCipheriv("aes-128-cbc", key, key)];
    repeat(() => [hash, hmac, cipher].map(it => it.update("aaaaaaa")) && hash.copy().digest());
    const all = Buffer.alloc(THREADS * STEPS * 7, "a");
    const serial = createCipheriv("aes-128-cbc", key, key);
    serial.update(all);
    assert.deepEqual(
      [hash.digest(), hmac.digest(), cipher.final()],
      [createHash("sha1").update(all).digest(), createHmac("sha1", key).update(all).digest(), serial.final()],
    );
  },

  async "crypto.subtle"() {
    const key = await crypto.subtle.generateKey({ name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
    const sign = async () => Buffer.from(await crypto.subtle.sign("HMAC", key, new Uint8Array(1000))).toString("hex");
    const expected = await sign();
    for (let round = 0; round < 2; round++) {
      const results = await Promise.all(race(() => Promise.all(Array.from({ length: 10 }, sign))));
      assert.deepEqual(new Set(results.flat()), new Set([expected]));
    }
  },

  async "a CryptoKey of a thread that has ended"() {
    const generate = () => crypto.subtle.generateKey({ name: "HMAC", hash: "SHA-256" }, true, ["sign"]);
    const keys = await new Thread(() => Promise.all(Array.from({ length: STEPS }, generate))).asyncJoin();
    agreeOnFirstReads(keys, key => key.algorithm);
    agreeOnFirstReads(keys, key => key.usages);
    const expected = Buffer.from(await crypto.subtle.exportKey("raw", keys[0]));
    race(() => assert.deepEqual(KeyObject.from(structuredClone(keys[0])).export(), expected));
  },

  "StringDecoder and MIMEType"() {
    const decoder = new StringDecoder();
    const type = new MIMEType("a/b");
    repeat((thread, step) => {
      decoder.write(Buffer.from("😀😀").subarray(step % 4, 4 + thread));
      type.subtype = "s" + step;
      type.params.set("t" + thread, "v");
      assert.match(String(type), /^a\/s\d+(;t\d=v)+$/);
    });
  },

  "a StringDecoder neither loses nor repeats a byte"() {
    const [decoder, writes] = [new StringDecoder("base64"), STEPS * 50];
    const texts = race(thread => {
      const byte = Buffer.of(thread + 1);
      return Array.from({ length: writes }, () => decoder.write(byte)).join("");
    });
    const counts: Record<number, number> = {};
    for (const byte of Buffer.from(texts.join("") + decoder.end(), "base64")) counts[byte] = (counts[byte] ?? 0) + 1;
    assert.deepEqual(counts, { 1: writes, 2: writes, 3: writes, 4: writes });
  },

  "bytes that change while they are decoded"() {
    const bytes = Buffer.alloc(3000, "a");
    whileChanging(
      step => bytes.fill(step % 2 ? "€" : "a"),
      () => {
        for (const text of [bytes.toString(), new StringDecoder().end(bytes), new TextDecoder().decode(bytes)])
          assert.match(text, /^[a€�]+$/);
      },
    );
  },

  "structuredClone of what is changing"() {
    const { object, array, change } = shifting();
    whileChanging(change, () => {
      // An Error takes the clone through the serializer.
      for (const copy of [structuredClone({ object, array }), structuredClone({ object, array, e: new Error() })]) {
        for (const name in copy.object) assert.equal(copy.object[name], name);
        copy.array.forEach(it => assert.ok(it === 1 || it === 1.5 || it === "s"));
      }
    });
  },

  "inspect, deepEquals and conversions of what is changing"() {
    const { object, array, change } = shifting();
    whileChanging(change, () => {
      for (const [, name, value] of Bun.inspect(object).matchAll(/(k\d+): "(.*?)"/g)) assert.equal(value, name);
      for (const [name, value] of new URLSearchParams(object)) assert.ok(value === name || value === "undefined");
      Bun.inspect(array);
      Bun.deepEquals([object, array], [{ ...object }, [...array]]);
      isDeepStrictEqual([{ ...object }, [...array]], [object, array]);
      new Blob(array as string[]);
    });
  },

  "process.env"() {
    repeat((thread, step) => {
      process.env[`THREAD_${thread}_${step % 30}`] = step as never;
      assert.equal(process.env[`THREAD_${thread}_${step % 30}`], String(step));
      if (step % 2) delete process.env[`THREAD_${thread}_${step % 30}`];
    });
    assert.equal(Object.keys(process.env).filter(it => it.startsWith("THREAD_")).length, THREADS * 15);
  },

  "process.env.TZ is every thread's"() {
    process.env.TZ = "UTC";
    const date = new Date(0);
    assert.equal(date.getHours(), 0);
    new Thread(() => (process.env.TZ = "Asia/Tokyo")).join();
    assert.deepEqual([date.getHours(), ...race(() => new Date(0).getHours())], [9, 9, 9, 9, 9]);
  },

  "events of process"() {
    const count = { always: 0, once: 0 };
    process.on("custom", () => Atomics.add(count, "always", 1));
    repeat(() => {
      process.once("custom", () => Atomics.add(count, "once", 1));
      process.emit("custom" as never);
    });
    assert.deepEqual(count, { always: THREADS * STEPS, once: THREADS * STEPS });
    assert.equal(process.listenerCount("custom"), 1);
  },

  async "a thread listens for a signal"() {
    const { promise, resolve } = Promise.withResolvers();
    const keepAlive = setInterval(() => {}, 1 << 30);
    new Thread(() => {
      process.on("SIGUSR2", () => resolve(Thread.current.id));
      process.kill(process.pid, "SIGUSR2");
    }).join();
    assert.equal(await promise, 0);
    clearInterval(keepAlive);
  },

  "what only the main thread does"() {
    refusedElsewhere(
      () => process.chdir("."),
      () => process.dlopen({ exports: {} }, "addon.node"),
      () => new Bun.WebView({ width: 1, height: 1 }),
      () => Bun.WebView.prototype.loading,
      () => Bun.WebView.prototype.onNavigated,
      () => Bun.WebView.prototype.onNavigationFailed,
      () => (Bun.WebView.prototype.onNavigated = null),
      () => (Bun.WebView.prototype.onNavigationFailed = null),
      () => vi.stubEnv("A", "a"),
    );
    assert.deepEqual(new Set(race(() => process.cwd())), new Set([process.cwd()]));
  },

  "stack traces"() {
    const errors = Array.from({ length: STEPS }, function made() {
      const error = new Error();
      Error.captureStackTrace(error);
      return error;
    });
    repeat((thread, step) => assert.match(thread % 2 ? errors[step].stack! : Bun.inspect(errors[step]), /made/));
    Error.prepareStackTrace = () => "prepared";
    repeat(() => assert.equal(new Error().stack, "prepared"));
  },

  async "garbage is collected while Error.prepareStackTrace waits"() {
    const objects: (object | null)[] = Array.from({ length: 100 }, () => ({}));
    const references = objects.map(it => new WeakRef(it!));
    await new Promise(setImmediate);
    const lock = new Lock();
    const state = { isInside: 0 };
    Error.prepareStackTrace = () => {
      Atomics.store(state, "isInside", 1);
      Atomics.notify(state, "isInside");
      return lock.hold(() => "prepared");
    };
    const [thread, collected] = lock.hold(() => {
      const thread = new Thread(() => new Error().stack);
      Atomics.wait(state, "isInside", 0);
      objects.fill(null);
      Bun.gc(true);
      return [thread, references.some(it => !it.deref())] as const;
    });
    assert.deepEqual([thread.join(), collected], ["prepared", true]);
  },

  async "the stack of an SQL error is changed while another thread makes it"() {
    // An ErrorResponse. sql/wire-frames.ts would load node:net and node:tls for every case.
    const refusal = Buffer.from("E....SFATAL\0C28000\0Mrefused\0\0");
    refusal.writeInt32BE(refusal.length - 1, 1);
    using server = Bun.listen({ hostname: "127.0.0.1", port: 0, socket: { data: it => void it.end(refusal) } });
    async function makeError() {
      await using sql = new Bun.SQL({ url: `postgres://user@127.0.0.1:${server.port}/db`, max: 1 });
      return await sql.connect().catch(it => it);
    }
    const deletion = (object: any, key: string) => (delete object[key], () => !Object.hasOwn(object, key));

    for (const [name, change] of Object.entries({ ...changesOfProperty, deletion })) {
      for (const moment of ["getter found", "header", "formatter"]) {
        const error = await makeError();
        let isStillChanged!: () => boolean;
        const reach = (it: string) =>
          it === moment && (isStillChanged = new Thread(() => change(error, "stack")).join());
        Object.defineProperty(error, "message", { get: () => (reach("header"), "refused") });
        Error.prepareStackTrace = it => (it === error && reach("formatter"), "prepared");
        const { get } = Object.getOwnPropertyDescriptor(error, "stack")!;
        reach("getter found");
        get!.call(error);
        assert.ok(isStillChanged(), `${name}, ${moment}`);
      }
    }

    const listed = await makeError();
    const list = () => Object.defineProperty(listed, "stack", { enumerable: true });
    list();
    Error.prepareStackTrace = it => (new Thread(list).join(), `prepared ${it.stack}`);
    assert.equal(listed.stack, "prepared PostgresError: refused");
    assert.deepEqual(Object.getOwnPropertyDescriptor(listed, "stack"), {
      value: "prepared PostgresError: refused",
      writable: true,
      enumerable: true,
      configurable: true,
    });

    const captured = await makeError();
    function capture() {
      captured.stack = "changed";
      Error.captureStackTrace(captured);
    }
    const captureElsewhere = () => new Thread(() => void capture()).join();
    Error.prepareStackTrace = ({ stack }, frames) => (frames.length || captureElsewhere(), stack);
    Reflect.get(captured, "stack");
    assert.match(captured.stack, /at capture /);

    const failed = await makeError();
    Error.prepareStackTrace = () => {
      throw 1;
    };
    assert.throws(() => failed.stack);
    assert.equal(failed.stack, "PostgresError: refused");
  },

  "an error gets frames after a thread has found its lazy stack"() {
    const error = new Error();
    Error.captureStackTrace(error, race);
    const { get } = Object.getOwnPropertyDescriptor(error, "stack")!;
    Error.captureStackTrace(error);
    const state = { isInside: 0, willStore: 0, didStore: 0 };
    const writer = new Thread(() => {
      Atomics.wait(state, "isInside", 0);
      Atomics.store(state, "willStore", 1);
      Atomics.notify(state, "willStore");
      error.stack = "changed";
      Atomics.store(state, "didStore", 1);
      Atomics.notify(state, "didStore");
    });
    Error.prepareStackTrace = () => {
      Atomics.store(state, "isInside", 1);
      Atomics.notify(state, "isInside");
      Atomics.wait(state, "willStore", 0);
      // The store has to wait for this function, so this times out.
      return Atomics.wait(state, "didStore", 0, 100);
    };
    get!.call(error);
    writer.join();
    assert.equal(error.stack, "changed");
  },

  "mocks"() {
    const double = mock((it: number) => it * 2);
    repeat((_, step) => assert.equal(double(step), step * 2));
    assert.equal(new Set(double.mock.invocationCallOrder).size, THREADS * STEPS);
    assert.deepEqual(
      double.mock.results.map(it => it.value),
      double.mock.calls.map(([it]) => it * 2),
    );
  },

  "a mock is constructed while its records are emptied"() {
    const Class: any = mock(class {} as any);
    const { contexts, instances } = Class.mock;
    const state = { isDone: false };
    race(thread => {
      if (thread) while (!state.isDone) contexts.length = instances.length = 0;
      else for (let step = 0; step < 100 * STEPS; step++) new Class();
      state.isDone = true;
    });
    contexts.length = instances.length = 0;
    assert.deepEqual([Object.keys(contexts), Object.keys(instances)], [[], []]);
  },

  "the prototype of a mock is made once"() {
    const mocks = Array.from({ length: 3 * STEPS }, () => mock(function () {}));
    agreeOnFirstReads(mocks, it => Object.getOwnPropertyDescriptors(it).prototype.value);
  },

  "SQLite connections belong to their thread"() {
    // Except those of bun:sqlite on the main thread: see sqlite.test.ts.
    new Thread(check, Database).join();
    check(DatabaseSync);
    function check(Connection: typeof Database | typeof DatabaseSync) {
      const db = new Connection(":memory:");
      const statement = db.prepare("select 1 as one");
      refusedElsewhere(
        () => db.exec("select 1"),
        () => db.prepare("select 1"),
        () => statement.get(),
        () => [...statement.iterate()],
        () => db.close(),
      );
      assert.deepEqual({ ...statement.get()! }, { one: 1 });
      const rows = race(thread => {
        using own = new Connection(":memory:");
        return (own.prepare("select ? as thread").get(thread) as any).thread;
      });
      assert.deepEqual(rows, [0, 1, 2, 3]);
    }
  },

  "a thread collects while another waits for its transaction"() {
    for (const Connection of [Database, DatabaseSync]) {
      const file = Connection.name + ".db";
      using db = new Connection(file);
      db.exec("create table t (n); insert into t values (0)");
      race(() => {
        using own = new Connection(file);
        own.exec("pragma busy_timeout = 1000000; pragma synchronous = off; begin immediate");
        Bun.gc(true);
        own.exec("update t set n = n + 1; commit");
      });
      assert.deepEqual({ ...db.prepare("select n from t").get()! }, { n: THREADS });
    }
  },

  "the connections of a thread are closed when it ends"() {
    for (const Connection of [Database, DatabaseSync]) {
      const file = Connection.name + ".db";
      const left = new Thread(() => {
        const own = new Connection(file);
        own.exec("begin exclusive");
        return own;
      }).join();
      using db = new Connection(file);
      db.exec("create table t (n)");
      assert.throws(() => left.exec("commit"), ConcurrentAccessError);
    }
  },

  async "Node-API stays on the main thread"() {
    const compile = () =>
      cc({
        source: "addon.c",
        symbols: {
          make_counter: { args: ["napi_env"], returns: "napi_value" },
          make_external: { args: ["napi_env"], returns: "napi_value" },
          watch: { args: ["napi_env", "napi_value"], returns: "napi_value" },
        },
      });
    const { make_counter, make_external, watch } = compile().symbols as any;
    const counter = make_counter();
    refusedElsewhere(compile, make_counter, counter);

    const objects = race(() => Array.from({ length: 25 }, () => ({}))).flatMap(it => it.splice(0));
    for (const object of objects) assert.equal(watch(null, object), object);
    Bun.gc(true);
    await new Promise(setImmediate);
    assert.equal(counter(), 0);
    objects.fill(0);
    await collectUntil(() => counter() >= objects.length);

    // The last reference to the contents goes on another thread.
    const externals: ArrayBuffer[] = Array.from({ length: 4 * objects.length }, () => make_external());
    new Thread(() => externals.forEach(it => it.transfer(0))).join();
    externals.length = 0;
    await collectUntil(() => counter() >= 4 * objects.length);
  },

  async "a string of Node-API that another thread drops is finalized on the main thread"() {
    const signature = { args: ["napi_env"], returns: "napi_value" } as const;
    const symbols = { make_counter: signature, make_external_string: signature };
    const { make_counter, make_external_string } = cc({ source: "addon.c", symbols }).symbols as any;
    const counter = make_counter();

    // Headers hold the characters without the cell.
    const holders = Array.from({ length: 100 }, () => new Headers({ name: make_external_string() }));
    Bun.gc(true);
    await new Promise(setImmediate);
    assert.equal(counter(), 0);
    race(thread => holders.forEach((it, i) => i % THREADS === thread && it.delete("name")));
    await collectUntil(() => counter() >= holders.length / 2);
  },

  "Node-API reports whether it has detached a buffer that another thread pins"() {
    const [ok, detachableExpected] = [0, 20];
    const symbols = { detach: { args: ["napi_env", "napi_value"], returns: "int" } } as const;
    const { detach } = cc({ source: "addon.c", symbols }).symbols as any;
    const views = Array.from({ length: STEPS }, () => new Uint8Array(new ArrayBuffer(64)));
    const state = { wanted: 0, started: -1 };

    // Each write pins the buffer while it lasts.
    const writer = new Thread(() => {
      try {
        const fd = openSync(devNull, "w");
        for (let step; (step = Atomics.load(state, "wanted")) < STEPS;) {
          if (Atomics.exchange(state, "started", step) !== step) Atomics.notify(state, "started");
          writeSync(fd, views[step]);
        }
        closeSync(fd);
      } finally {
        Atomics.store(state, "started", STEPS);
        Atomics.notify(state, "started");
      }
    });
    const statuses = views.map(({ buffer }, step) => {
      for (let seen; (seen = Atomics.load(state, "started")) < step;) Atomics.wait(state, "started", seen);
      const status = detach(null, buffer);
      Atomics.add(state, "wanted", 1);
      return status;
    });
    writer.join();

    views.forEach(({ buffer }, step) => assert.equal(statuses[step], buffer.detached ? ok : detachableExpected));
    for (const { buffer } of [...views, new Uint8Array(64)])
      assert.deepEqual([detach(null, buffer), buffer.detached, detach(null, buffer)], [ok, true, ok]);
  },

  async "the metafile of a build is parsed once"() {
    writeFileSync("exports.js", Array.from({ length: 300 }, (_, i) => `export const name${i} = ${i};`).join(""));
    const builds = Array.from({ length: 10 }, () => Bun.build({ entrypoints: ["./exports.js"], metafile: true }));
    agreeOnFirstReads(await Promise.all(builds), it => it.metafile);
  },

  async "the metafile of a build stays deleted"() {
    writeFileSync("empty.js", "");
    const builds = Array.from({ length: 200 }, () => Bun.build({ entrypoints: ["./empty.js"], metafile: true }));
    const results = await Promise.all(builds);
    const calls = { count: 0 };
    agreeOnFirstReads(results, it => {
      const call = Atomics.add(calls, "count", 1);
      if (call < THREADS * results.length && call % THREADS === 1) delete it.metafile;
      else Reflect.get(it, "metafile");
    });
    assert.equal(results.filter(it => "metafile" in it).length, 0);
  },

  "the dates of fs.Stats are made once"() {
    const stats = Array.from({ length: STEPS }, (_, i) => statSync(".", { bigint: i % 2 === 1 })!);
    Object.defineProperty(stats[0], "mtime", Object.getOwnPropertyDescriptor(Stats.prototype, "mtime")!);
    for (const key of ["atime", "mtime", "ctime", "birthtime"] as const) agreeOnFirstReads(stats, it => it[key]);
  },

  "a date of fs.Stats is changed while another thread makes it"() {
    for (const bigint of [false, true]) {
      for (const [name, change] of Object.entries(changesOfProperty)) {
        const stats = statSync(".", { bigint })!;
        const { mtimeMs } = stats;
        let isStillChanged!: () => boolean;
        Object.defineProperty(stats, "mtimeMs", {
          get: () => ((isStillChanged = new Thread(() => change(stats, "mtime")).join()), mtimeMs),
        });
        assert.ok(stats.mtime instanceof Date);
        assert.ok(isStillChanged(), name);
      }
    }
  },

  async "a bundler plugin's promise is settled by another thread"() {
    const { outputs } = await Bun.build({
      entrypoints: ["virtual"],
      plugins: [
        {
          name: "elsewhere",
          setup(build) {
            build.onResolve({ filter: /virtual/ }, ({ path }) => elsewhere({ path, namespace: "virtual" }));
            build.onLoad({ filter: /./, namespace: "virtual" }, () => elsewhere({ contents: "use(42)", loader: "js" }));
          },
        },
      ],
    });
    assert.match(await outputs[0].text(), /use\(42\)/);
  },

  async "threads call a bundler plugin's resolve() while the thread of the build is blocked"() {
    writeFileSync("found.js", "");
    const paths: string[] = [];
    await buildWith("", build => {
      build.onLoad({ filter: /entry/ }, () => {
        const options = { resolveDir: resolve(), kind: "import-statement" } as const;
        race(async () => paths.push((await build.resolve("./found", options)).path.slice(-8)));
        return { contents: "" };
      });
    });
    assert.deepEqual(paths, Array(THREADS).fill("found.js"));
  },

  async "a build ends while other threads call its plugin's resolve()"() {
    // These keep each call in the options of the build for long.
    const external = Array.from({ length: STEPS * 200 }, (_, i) => `package${i}/*`);
    const ends: Promise<void>[] = [];
    for (let round = 0; round < STEPS / 30; round++) {
      function setup(build: Bun.PluginBuilder) {
        const state = { hasResolved: 0 };
        async function keepResolving() {
          for (let i = 0; i < 10; i++) {
            await build.resolve("./missing.js?query", { resolveDir: resolve(), kind: "import-statement" });
            Atomics.store(state, "hasResolved", 1);
            Atomics.notify(state, "hasResolved");
          }
        }
        build.onLoad({ filter: /entry/ }, async () => {
          for (let i = 0; i < 2 * THREADS; i++) {
            const run = () => keepResolving().catch(error => assert.equal(error.code, "ERR_INVALID_STATE"));
            ends.push(new Thread(run).asyncJoin());
          }
          await Atomics.waitAsync(state, "hasResolved", 0).value;
          throw new Error("given up");
        });
      }
      assert.equal((await buildWith("", setup, { external })).success, false);
    }
    await Promise.all(ends);
  },

  async "no message or pluginData is lost when threads settle a bundler plugin's promises"() {
    const names = Array.from({ length: THREADS }, (_, i) => `part${i}`);
    const many = (text: string) => ({ warnings: Array.from({ length: 200 }, (_, i) => ({ text: `${text} ${i}` })) });
    for (let round = 0; round < STEPS / 30; round++) {
      const [started, resolved, loaded, ended] = Array.from({ length: 4 }, settledTogether);
      const data: unknown[] = [];
      const { logs } = await buildWith(names.map(name => `import "${name}";`).join(""), build => {
        for (const name of names) {
          build.onStart(() => started(many(`start ${name}`)));
          build.onEnd(() => ended(many(`end ${name}`)));
        }
        build.onResolve({ filter: /^part/ }, ({ path }) =>
          resolved({ path, namespace: "parts", pluginData: path, ...many(`resolve ${path}`) }),
        );
        build.onLoad({ filter: /./, namespace: "parts" }, ({ path, pluginData }) => {
          data.push(pluginData);
          return loaded({ contents: `import "below";`, pluginData: path, ...many(`load ${path}`) });
        });
        build.onResolve({ filter: /^below/ }, ({ path, pluginData }) => {
          data.push(pluginData);
          return { path, external: true };
        });
      });
      assert.deepEqual([logs.length, data.sort()], [4 * THREADS * 200, names.flatMap(name => [name, name])]);
    }
  },

  async "threads answer a bundler plugin's requests while more of them arrive"() {
    const count = STEPS * 5;
    const text = Array.from({ length: count }, (_, i) => `import "part${i}";`).join("");
    for (let round = 0; round < 5; round++) {
      const { logs } = await buildWith(text, build => {
        build.onResolve({ filter: /^part/ }, ({ path }) => ({ path, namespace: "parts" }));
        build.onLoad(
          { filter: /./, namespace: "parts" },
          ({ path }) => new Promise(resolve => new Thread(() => resolve({ contents: "", warnings: [{ text: path }] }))),
        );
      });
      assert.equal(logs.length, count);
    }
  },

  async "a thread's resolve() finds a file while the requests of its bundler plugin are answered"() {
    writeFileSync("found.js", "");
    const text = Array.from({ length: STEPS * 5 }, (_, i) => `import "part${i}";`).join("");
    const state = { isOver: 0 };
    const errors: unknown[] = [];
    const { success } = await buildWith(`import "held";${text}`, build => {
      // Outside a callback, resolve() borrows the newest request.
      const outsideCallback = AsyncLocalStorage.snapshot();
      async function keepResolving() {
        const options = { resolveDir: resolve(), kind: "import-statement" } as const;
        while (!Atomics.load(state, "isOver")) errors.push(...(await build.resolve("./found", options)).errors);
      }
      build.onResolve({ filter: /^(held|part)/ }, ({ path }) => ({ path, namespace: "parts" }));
      build.onLoad({ filter: /./, namespace: "parts" }, async ({ path, defer }) => {
        if (path === "held") {
          const thread = new Thread(() => outsideCallback(keepResolving));
          await defer();
          Atomics.store(state, "isOver", 1);
          await thread.asyncJoin();
        }
        return { contents: "" };
      });
    });
    assert.deepEqual([success, errors], [true, []]);
  },

  async "threads that call resolve() outside a callback skip the answered requests together"() {
    writeFileSync("found.js", "");
    const text = Array.from({ length: STEPS * 2 }, (_, i) => `import "part${i}";`).join("");
    for (let round = 0; round < 5; round++) {
      const paths: string[] = [];
      await buildWith(`import "held";`, build => {
        const outsideCallback = AsyncLocalStorage.snapshot();
        const find = () =>
          outsideCallback(() => build.resolve("./found", { resolveDir: resolve(), kind: "import-statement" }));
        const indexed = Promise.withResolvers<void>();
        build.onResolve({ filter: /^(held|first|rest|part)/ }, ({ path }) => ({ path, namespace: "parts" }));
        build.onLoad({ filter: /./, namespace: "parts" }, async ({ path, defer }) => {
          if (path === "held") return { contents: `import "first"; import "rest";` };
          if (path === "rest") return indexed.promise.then(() => ({ contents: text }));
          if (path === "first") {
            // From this call on, each request is added to a list, and stays there once it is answered.
            await find();
            indexed.resolve();
            await defer();
            await Promise.all(race(async () => paths.push((await find()).path.slice(-8))));
          }
          return { contents: "" };
        });
      });
      assert.deepEqual(paths, Array(THREADS).fill("found.js"));
    }
  },

  async "a thread's resolve() finds a request while those for the server and the browser take turns"() {
    writeFileSync("found.js", "");
    writeFileSync("server.js", `import page from "./index.html"; import "part-server"; console.log(page);`);
    writeFileSync("index.html", `<script type="module" src="./client.js"></script>`);
    writeFileSync("client.js", `import "part-client";`);
    const state = { left: STEPS * 8 };
    const results = new Set<string>();
    const setup: Bun.BunPlugin["setup"] = build => {
      const outsideCallback = AsyncLocalStorage.snapshot();
      async function keepResolving() {
        const options = { resolveDir: resolve(), kind: "import-statement" } as const;
        do results.add(await build.resolve("./found", options).then(it => it.path.slice(-8), String));
        while (Atomics.load(state, "left") > 0);
      }
      let threads: Promise<void>[] | undefined;
      let answerPrevious = () => {};
      build.onResolve({ filter: /^part/ }, ({ path }) => ({ path, namespace: "parts" }));
      // Each returns only once the next has started, so one is always running.
      build.onLoad({ filter: /./, namespace: "parts" }, async () => {
        threads ??= [0, 1].map(() => new Thread(() => outsideCallback(keepResolving)).asyncJoin());
        const left = Atomics.sub(state, "left", 1) - 1;
        if (left <= 0) await Promise.all(threads);
        answerPrevious();
        if (left <= 0) return { contents: "" };
        await new Promise<void>(resolve => (answerPrevious = resolve));
        return { contents: `import "part${left}";` };
      });
    };
    const { success } = await buildWith("", setup, { entrypoints: ["./server.js"], target: "bun" });
    assert.deepEqual([success, [...results]], [true, ["found.js"]]);
  },

  async "pluginData holds up no other thread while a resolve() reads a FIFO"() {
    mkdirSync("slow");
    writeFileSync("slow/found.js", "");
    writeFileSync("slow/tsconfig.json", `{ "extends": "./base.json" }`);
    assert(Bun.spawnSync(["mkfifo", "slow/base.json"]).success);
    const state = { step: 0 };
    const reach = (step: number) => void Atomics.store(state, "step", step);
    const waitFor = (step: number) => {
      for (const end = Date.now() + 60_000; Atomics.load(state, "step") < step; Bun.sleepSync(1))
        if (Date.now() > end) (console.error(`step ${step} was not reached`), process.exit(1));
    };
    const writer = new Thread(() => {
      // The first round is so that nothing in the second has to stop the threads that are blocked by then.
      for (const path of ["first.json", "slow/base.json"]) {
        const fd = openSync(path, "w");
        if (path !== "first.json") (reach(2), waitFor(3));
        for (let i = 0; i < 20; i++) (subscribe(path + i, String), Bun.sleepSync(1));
        writeFileSync(fd, "{}");
        closeSync(fd);
        if (path === "first.json") (Bun.gc(true), reach(1));
      }
    });
    let found: Promise<{ path: string }>;
    const { success } = await buildWith("", build => {
      const find = (dir: string) => build.resolve("./found", { resolveDir: resolve(dir), kind: "import-statement" });
      build.onLoad({ filter: /entry/ }, async () => {
        await find(".");
        waitFor(1);
        found = new Thread(find, "slow").asyncJoin();
        waitFor(2);
        reach(3);
        return { contents: "", pluginData: 1 };
      });
    });
    writer.join();
    assert.deepEqual([success, (await found!).path], [true, resolve("slow/found.js")]);
  },

  async "a bundler plugin's onDispose() runs on the thread of the build"() {
    const disposed = Promise.withResolvers();
    await buildWith("", build => {
      build.onEnd(() => elsewhere(undefined));
      build.onDispose(() => disposed.resolve(Thread.current.id));
    });
    assert.equal(await disposed.promise, 0);
  },

  "restricted objects are not cloned or compared elsewhere"() {
    for (const make of [() => ({ a: 1 }), () => [1], () => new Map([[1, 1]]), () => new Set([1])]) {
      const restricted = Thread.restrict(make());
      refusedElsewhere(
        () => structuredClone(restricted),
        () => structuredClone({ restricted }),
        () => isDeepStrictEqual(make(), restricted),
      );
      // The entries of a Map or a Set are not properties.
      if (!("size" in restricted)) refusedElsewhere(() => Bun.deepEquals(restricted, make()));
      assert.deepEqual(structuredClone(restricted), make());
      assert.deepEqual(restricted, make());
      assert.equal(Bun.inspect(restricted), Bun.inspect(make()));
    }
  },

  "restricted objects are not read as options elsewhere"() {
    const literal = { type: "a/b", fatal: true };
    for (const options of [JSON.parse(JSON.stringify(literal)), Object.assign(Object.create(null), literal), literal]) {
      const reads = [() => Bun.file("a", options).type, () => new TextDecoder("utf-8", options).fatal];
      const readAll = () => reads.map(read => read());
      assert.deepEqual(new Thread(readAll).join(), ["a/b", true]);
      Thread.restrict(options);
      refusedElsewhere(...reads);
      assert.deepEqual(readAll(), ["a/b", true]);
    }
  },

  async "streams belong to their thread"() {
    let controller!: ReadableStreamDefaultController;
    const readable = new ReadableStream({ start: it => void (controller = it) });
    const writable = new WritableStream();
    const transform = new TransformStream();
    refusedElsewhere(
      () => controller.enqueue("lost"),
      () => readable.getReader(),
      () => readable.tee(),
      () => new ReadableStreamDefaultReader(readable),
      () => new Response(readable),
      () => Bun.readableStreamToText(readable),
      () => writable.getWriter(),
      () => new ReadableStream().pipeTo(writable),
      () => new ReadableStream().pipeThrough(transform),
    );
    controller.enqueue("kept");
    controller.close();
    assert.equal(await readable.text(), "kept");

    const texts = race(thread =>
      new Blob(["thread " + thread])
        .stream()
        .pipeThrough(new CompressionStream("gzip"))
        .pipeThrough(new DecompressionStream("gzip"))
        .text(),
    );
    assert.deepEqual(await Promise.all(texts), ["thread 0", "thread 1", "thread 2", "thread 3"]);
  },

  async "a stream goes on on its own thread when another settles its promise"() {
    const writtenOn: number[] = [];
    const threads: Promise<unknown>[] = [];
    const writer = new WritableStream({
      write() {
        writtenOn.push(Thread.current.id);
        const { promise, resolve } = Promise.withResolvers<void>();
        setImmediate(() => threads.push(new Thread(resolve).asyncJoin()));
        return promise;
      },
    }).getWriter();
    await Promise.all([writer.write(1), writer.write(2), writer.write(3), writer.close()]);
    await Promise.all(threads);
    assert.deepEqual(writtenOn, [0, 0, 0]);
  },

  "require() of a Node-API addon"() {
    writeFileSync("addon.node", "");
    race(() => assert.throws(() => createRequire(resolve("a.js"))("./addon.node"), ConcurrentAccessError));
  },

  "require.resolve() of a file that has just been written"() {
    const require = createRequire(resolve("a.js"));
    const gate = { arrived: 0, notFound: 0 };
    repeat((thread, step) => {
      if (!thread) writeFileSync(`${step}.js`, "");
      Atomics.add(gate, "arrived", 1);
      Atomics.notify(gate, "arrived");
      for (let seen, spins = 0; (seen = Atomics.load(gate, "arrived")) < THREADS * (step + 1);) {
        if (++spins > 2000) Atomics.wait(gate, "arrived", seen);
      }
      try {
        require.resolve(`./${step}.js`);
      } catch {
        Atomics.add(gate, "notFound", 1);
      }
    });
    assert.equal(gate.notFound, 0);
  },

  "an array argument that has or inherits an element at every moment"() {
    const holder = { __proto__: Array.prototype, 2: "+c" };
    const make = () => Array.of("+a", "+b", "+c");
    const hunk = { oldStart: 1, lines: make() };
    whileChanging(
      step => {
        const lines = make();
        Atomics.store(hunk, "lines", lines);
        for (let delay = step % 32; delay; delay--) Atomics.load(hunk, "oldStart");
        Object.setPrototypeOf(lines, holder);
        delete lines[2];
      },
      () => {
        for (let i = 0; i < 30; i++) assert.equal(Bun.diff.applyPatch("", [hunk]), "a\nb\nc\n");
      },
    );
  },

  "FormData.from() of bytes that change"() {
    const bytes = Buffer.alloc(1 << 14, "a");
    whileChanging(
      step => bytes.fill(step % 2 ? "\u20aca" : "\u00e9aa"),
      () => assert.equal([...(FormData as any).from(bytes)].length, 1),
    );
  },

  "new Blob() of parts that change"() {
    const parts: any[] = [new Uint8Array(1 << 16), "a"];
    const detaching = { toString: () => (parts[0].buffer.detached || parts[0].buffer.transfer(0), "a") };
    whileChanging(
      step => (step % 2 ? (parts[1] = step % 4 === 1 ? "a" : new Blob(["a"])) : (parts[0] = new Uint8Array(1 << 16))),
      () => assert.equal(new Blob(parts).size, (1 << 16) + 1),
    );
    parts[1] = detaching;
    assert.equal(new Blob(parts).size, (1 << 16) + 1);
    assert.equal(new Blob(["a", , "b"] as any).size, 2);
  },

  "estimateShallowMemoryUsageOf() of what another thread uses"() {
    const [timeline, state] = [performance, { isDone: false }];
    const thread = new Thread(() => {
      for (let step = 0; step < STEPS * 10; step++) estimateShallowMemoryUsageOf(timeline);
      Atomics.store(state, "isDone", true);
    });
    for (let step = 0; !Atomics.load(state, "isDone"); step++) {
      step % 30 ? timeline.mark("mark " + step) : timeline.clearMarks();
    }
    thread.join();
  },

  async "profile() of a promise that another thread settles"() {
    const [good, bad] = [Promise.withResolvers<void>(), Promise.withResolvers<void>()];
    const results = Promise.allSettled([profile(() => good.promise), profile(() => bad.promise)]);
    new Thread(() => (good.resolve(), bad.reject("reason"))).join();
    const [fulfilled, rejected] = (await results) as any[];
    assert.deepEqual([typeof fulfilled.value.functions, rejected.reason], ["string", "reason"]);
  },

  "setRawMode() of a pty"() {
    const fd = openSync("/dev/ptmx", "r+");
    const settings = () => Bun.spawnSync(["stty", "-g"], { stdin: fd }).stdout.toString();
    const [stream, before] = [new ReadStream(fd), settings()];
    stream.setRawMode(true);
    assert.notEqual(settings(), before);
    repeat(() => stream.setRawMode(true).setRawMode(false));
    assert.equal(settings(), before);
  },

  async "the status of a vm.Module is read on another thread"() {
    async function linked(source: string) {
      const module = new vm.SourceTextModule(source);
      await module.link(() => module);
      return module;
    }
    for (const [source, status] of Object.entries({ "await 0": "evaluated", "await 0; throw 7": "errored" })) {
      const module = await linked(source);
      await module.evaluate().catch(() => {});
      assert.deepEqual([new Thread(() => module.status).join(), module.status], [status, status]);
    }

    const watched: { module?: vm.Module } = { module: await linked("") };
    const reader = new Thread(() => {
      for (let module; (module = Atomics.load(watched, "module"));) assert.notEqual(module.status, "evaluated");
    });
    try {
      for (let step = 0; step < 5 * STEPS; step++) {
        const module = await linked("await 0; throw 7");
        Atomics.store(watched, "module", module);
        module.evaluate().catch(() => {});
        while (module.status === "evaluating") await 0;
        assert.equal(module.error, 7);
      }
    } finally {
      Atomics.store(watched, "module", undefined);
      reader.join();
    }
  },

  "the console of a node:vm context"() {
    const context = vm.createContext({});
    race(() => vm.runInContext("console.log(1), console.count()", context));
  },

  async "threads run a vm.Script that imports with the default loader"() {
    const importModuleDynamically = vm.constants.USE_MAIN_CONTEXT_DEFAULT_LOADER;
    const script = new vm.Script(`import("node:path")`, { filename: resolve("script.js"), importModuleDynamically });
    const run = async () => (await script.runInNewContext()).resolve;
    const imports = race(run);
    // From source, this is called inside of the main thread's import().
    subscribe("tracing:module.import:start", () => void (Thread.current.id || imports.push(...race(run))));
    assert.equal(await run(), resolve);
    assert.deepEqual([...new Set(await Promise.all(imports))], [resolve]);
  },

  async "import() in an afterEvaluate context handles a promise that another thread rejects"() {
    for (const rejectsBeforeImport of [false, true]) {
      const state = { step: 0, load: undefined as any };
      const reach = (step: number) => (Atomics.store(state, "step", step), Atomics.notify(state, "step"));
      const loader = new Thread(() => {
        const { promise, reject } = Promise.withResolvers();
        state.load = promise;
        if (rejectsBeforeImport) reject("not found");
        reach(1);
        Atomics.wait(state, "step", 1);
        reject("not found");
        // By then it has reported its unhandled rejections.
        setImmediate(() => setImmediate(reach, 3));
      });
      Atomics.wait(state, "step", 0);
      const waitForLoader = () => (reach(2), Atomics.wait(state, "step", 2));
      const context = vm.createContext({ waitForLoader }, { microtaskMode: "afterEvaluate" });
      const text = `import("a").catch(error => (globalThis.caught = error)); waitForLoader();`;
      const module = new vm.SourceTextModule(text, { context, importModuleDynamically: () => state.load });
      await module.link(() => assert.fail());
      await Promise.all([module.evaluate(), loader.asyncJoin()]);
      for (let turn = 0; turn < 100 && !vm.runInContext("globalThis.caught", context); turn++)
        await new Promise(setImmediate);
      assert.equal(context.caught, "not found");
    }
  },

  "node:vm"() {
    const script = new vm.Script("Atomics.add(count, 'n', 1), thread");
    const count = { n: 0 };
    const shared = vm.createContext({ count, thread: -1 });
    const results = race(thread => {
      for (let step = 0; step < 20; step++) assert.equal(script.runInContext(shared), -1);
      script.createCachedData();
      return script.runInNewContext({ count, thread });
    });
    assert.deepEqual([results, count.n], [[0, 1, 2, 3], THREADS * 21]);

    const withQueue = vm.createContext({}, { microtaskMode: "afterEvaluate" });
    refusedElsewhere(() => script.runInContext(withQueue));
    race(() =>
      assert.throws(() => vm.runInThisContext("for (;;);", { timeout: 5 }), { code: "ERR_SCRIPT_EXECUTION_TIMEOUT" }),
    );
  },
};

export const names = Object.keys(cases);

if (import.meta.main) {
  await cases[process.argv[2]]();
  console.log("done");
}
