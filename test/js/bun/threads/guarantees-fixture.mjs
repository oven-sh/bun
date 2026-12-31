// Each case races one guarantee of docs/runtime/threads.mdx and has an exact outcome.
const threads = 4;
const gates = new Int32Array(new SharedArrayBuffer(1024));
const someFile = "some-file";
await Bun.write(someFile, "text");

const me = () => Thread.current.id;
const times = (length, f) => Array.from({ length }, (_, i) => f(i));
const pick = list => list[rand(list.length)];
const repeat = (text, count) => Buffer.alloc(Buffer.byteLength(text) * count, text).toString();

const seed = new ThreadLocal();
function rand(limit) {
  seed.value = (Math.imul(seed.value ?? Math.imul(me(), 0x9e3779b9), 1664525) + 1013904223) >>> 0;
  return Math.floor((seed.value / 2 ** 32) * limit);
}

/** Does not throw: the cases catch errors, and some listen for uncaught ones. */
function fail(...details) {
  console.error(...details);
  process.reallyExit(1);
}
function same(actual, expected, what) {
  if (actual !== expected) fail(what, { actual, expected });
}
function caught(f) {
  try {
    f();
  } catch (error) {
    return error;
  }
}

// These three only vary the schedule. No outcome depends on them.
function spin() {
  for (let i = rand(1 << rand(10)); i--;) Atomics.load(gates, 0);
}
const hop = () => (rand(2) ? spin() : rand(3) ? new Promise(resolve => setImmediate(resolve)) : Bun.sleep(rand(2)));
function meet(place) {
  Atomics.add(gates, place + 2, 1);
  for (let n = 0; n < 2e4 && Atomics.load(gates, place + 2) < threads; n++);
  spin();
}

const all = f => Promise.all(times(threads, k => new Thread(() => (meet(-1), f(k))).asyncJoin()));

async function here(promise, what) {
  const id = me();
  try {
    return await promise;
  } finally {
    same(me(), id, what + " settles on its thread");
  }
}

async function until(f, what) {
  for (const end = Date.now() + 60_000; !(await f()); await Bun.sleep(1)) if (Date.now() > end) fail("never:", what);
}

/** Runs the same case in a child process. */
const again = options =>
  Bun.spawn([process.execPath, ...(Bun.isStandaloneExecutable ? [] : ["--useJSThreads", Bun.main]), process.argv[2]], {
    stderr: "inherit",
    ...options,
  });

const cases = {
  async "every join gives the result, after the thread's callbacks"() {
    const ids = new Set(),
      jobs = times(60, i => {
        const j = { left: 2, value: { i }, throws: !rand(3), self: null, t: null },
          done = () => {
            same(Thread.current, j.self, "callback thread");
            Atomics.sub(j, "left", 1);
          };
        j.t = new Thread(() => {
          j.self = Thread.current;
          ids.add(me());
          if (j.throws) {
            spin();
            throw j.value;
          }
          for (let n = 2; n--;)
            pick([
              f => setTimeout(f, rand(4)),
              f => setImmediate(() => setImmediate(f)),
              queueMicrotask,
              f => process.nextTick(f),
              f => Bun.file(someFile).text().then(f),
              f => new Thread(spin).asyncJoin().then(f),
              f => crypto.subtle.digest("SHA-1", new Uint8Array(999)).then(f),
            ])(done);
          return j.value;
        });
        if (j.throws) j.t.asyncJoin().catch(() => {});
        return j;
      });
    await all(async k => {
      for (const j of jobs) {
        let v,
          threw = false;
        try {
          v = rand(2) ? j.t.join() : await here(j.t.asyncJoin(), "asyncJoin");
        } catch (e) {
          ((v = e), (threw = true));
        }
        same(v, j.value, "result");
        same(threw, j.throws, "threw");
        same(j.self, j.t, "current");
        if (!threw) same(j.left, 0, "finished before its work");
      }
    });
    same(ids.size, 60, "ids");
    same(ids.has(0), false, "id 0");
  },

  async "an error is reported once, unless its thread is joined"() {
    const made = [];
    process.on("uncaughtException", e => {
      same(me(), 0, "listener thread");
      same(e.joined, false, "reported although joined");
      same(e.reports++, 0, "reported twice");
    });
    await all(async k => {
      for (let i = 0; i < 20; i++) {
        const e = Object.assign(new Error("x"), { joined: !rand(2), reports: 0 }),
          t = new Thread(
            rand(2)
              ? () => {
                  spin();
                  throw e;
                }
              : async () => {
                  await hop();
                  throw e;
                },
          );
        made.push([t, e]);
        spin();
        if (!e.joined) await hop();
        else
          try {
            await (rand(2) ? t.join() : rand(2) ? t.asyncJoin() : new Thread(() => t.join()).join());
            fail("no error");
          } catch (x) {
            same(x, e, "error");
          }
      }
    });
    await until(() => made.every(([, e]) => e.joined || e.reports), "uncaught error");
    for (const [t, e] of made)
      try {
        await t.join();
        fail("later join");
      } catch (x) {
        same(x, e, "later error");
      }
  },

  async "a chain of threads keeps the process alive"() {
    const c = { ends: 0 };
    process.on("exit", () => same(c.ends, threads, "process ended before its threads"));
    const link = n => {
      spin();
      if (!n) return void Atomics.add(c, "ends", 1);
      pick([
        f => f(),
        f => f(),
        setImmediate,
        f => setTimeout(f, 1),
        queueMicrotask,
        f => Bun.file(someFile).text().then(f),
      ])(() => void new Thread(link, n - 1));
    };
    times(threads, () => link(rand(30)));
  },

  async "console"() {
    const sizes = [5, 5000, 70000],
      ways = [0, 1, 2, 3, 4];
    await all(async k => {
      for (let i = 0; i < 30; i++) {
        const n = pick(sizes),
          head = `L ${k} ${i} ${n}`,
          body = repeat(String.fromCharCode(97 + k), n),
          id = me();
        switch (pick(ways)) {
          case 0:
            console.log(head, body);
            break;
          case 1:
            process.stdout.write(`${head} ${body}\n`);
            break;
          case 2:
            console.info("%s %s", head, body);
            break;
          case 3:
            await new Promise(r => process.stdout.write(Buffer.from(`${head} ${body}\n`), r));
            break;
          case 4:
            console.log(head, { [Symbol.for("nodejs.util.inspect.custom")]: () => (spin(), body) });
        }
        if (i % 3 == 0) console.count("C");
        if (!rand(8)) await hop();
      }
    });
  },

  async "a lock has one holder"() {
    const lock = new Lock(),
      s = { inside: 0, n: 0 },
      enter = () => {
        same(Atomics.add(s, "inside", 1), 0, "two holders");
        s.n++;
        spin();
      },
      leave = () => {
        Atomics.sub(s, "inside", 1);
        if (!rand(5)) throw 7;
      };
    await all(async k => {
      const id = me(),
        lanes = k & 1 ? 3 : 1;
      await Promise.all(
        times(lanes, async () => {
          for (let i = 0; i < 90 / lanes; i++)
            try {
              switch (rand(lanes > 1 ? 3 : 4)) {
                case 3:
                  lock.hold(() => {
                    enter();
                    if (!rand(9) && !caught(() => lock.hold(() => {}))) fail("taken twice");
                    leave();
                  });
                  break;
                case 0:
                  await here(
                    lock.asyncHold(() => {
                      same(me(), id, "holder thread");
                      enter();
                      leave();
                    }),
                    "asyncHold",
                  );
                  break;
                case 1:
                  await here(
                    lock.asyncHold(async () => {
                      enter();
                      await hop();
                      if (!caught(() => lock.hold(() => {}))) fail("hold under asyncHold");
                      if (!rand(6)) await new Promise(r => new Thread(r));
                      leave();
                    }),
                    "asyncHold of a promise",
                  );
                  break;
                case 2: {
                  const release = await here(lock.asyncHold(), "asyncHold()");
                  try {
                    enter();
                    await hop();
                    leave();
                  } finally {
                    release();
                  }
                }
              }
            } catch (e) {
              same(e, 7, "error");
            }
        }),
      );
    });
    same(s.n, threads * 90, "count");
  },

  async "a condition loses no notification"() {
    const lock = new Lock(),
      some = new Condition(),
      room = new Condition(),
      queue = [],
      got = new Set(),
      cap = 2,
      P = threads >> 1;
    await all(async k => {
      if (k >= 2 * P) return;
      for (let i = 0; i < 80; i++) {
        const [blocked, on, other, act] =
            k < P
              ? [() => queue.length >= cap, room, some, () => same(queue.push(k * 100 + i) <= cap, true, "capacity")]
              : [() => !queue.length, some, room, () => got.add(queue.shift())],
          tell = () => other.notify(),
          late = rand(2);
        if (rand(2))
          lock.hold(() => {
            while (blocked()) on.wait(lock);
            act();
            late || tell();
          });
        else
          await lock.asyncHold(async () => {
            while (blocked()) await here(on.asyncWait(lock), "asyncWait");
            act();
            late || tell();
          });
        late && tell();
        if (!rand(20) && !caught(() => on.wait(lock))) fail("wait without the lock");
      }
    });
    same(got.size, P * 80, "items");
    same(got.has(undefined), false, "empty");
  },

  async "notify() counts the waiters that it wakes"() {
    const [o, key, v] = [{ w: 0 }, "w", 0],
      c = { told: 0, woken: 0 };
    await all(async k => {
      for (let i = 0; i < 80; i++) {
        if (rand(2)) {
          spin();
          Atomics.add(c, "told", Atomics.notify(o, key, pick([1, 2, Infinity])));
          continue;
        }
        const ms = pick([0.01, 0.1, 1]),
          r = rand(2) ? Atomics.wait(o, key, v, ms) : await here(Atomics.waitAsync(o, key, v, ms).value, "waitAsync");
        if (r === "ok") Atomics.add(c, "woken", 1);
        else same(r, "timed-out", "answer");
      }
    });
    same(c.woken, c.told, "woken and told");
  },

  async "a promise has one outcome and runs each reaction once"() {
    const { AsyncLocalStorage } = require("node:async_hooks");
    const als = new AsyncLocalStorage(),
      ds = times(150, () => ({ ...Promise.withResolvers(), seen: [] }));
    await all(k => {
      const id = me();
      ds.forEach((d, i) => {
        const store = {},
          see = v => {
            same(als.getStore(), store, "store follows");
            if (me() !== id) same(me(), v, "runs on the settler");
            d.seen.push(v);
          },
          settle = () => (rand(4) ? d.resolve : d.reject)(id),
          p = d.promise;
        meet(i);
        als.run(
          store,
          pick([
            () => p.then(see, see),
            async () => {
              let v;
              try {
                v = await p;
              } catch (e) {
                v = e;
              }
              see(v);
            },
            () => p.finally(() => {}).then(see, see),
            () => Promise.all([p, p]).then(l => see(l[1]), see),
            () => Promise.race([p]).then(see, see),
          ]),
        );
        if (k == i % threads || !rand(3)) settle();
      });
    });
    for (const d of ds) {
      same(d.seen.length, threads, "reactions");
      same(new Set(d.seen).size, 1, "one outcome");
    }
  },

  async "callbacks keep their thread and their store"() {
    const { AsyncLocalStorage } = require("node:async_hooks");
    const fs = require("node:fs");
    const common = new AsyncLocalStorage(),
      local = new ThreadLocal();
    async function go(als, depth) {
      same(local.value, undefined, "fresh ThreadLocal");
      const id = me(),
        mine = (local.value = {});
      await Promise.all(
        times(3, () => {
          const store = {},
            ok = w => {
              same(als.getStore(), store, "store " + w);
              same(me(), id, "thread " + w);
              same(local.value, mine, "ThreadLocal " + w);
            };
          return als.run(store, async () => {
            for (let i = 0; i < 6; i++) {
              const way = rand(7);
              await new Promise(r =>
                [
                  process.nextTick,
                  setImmediate,
                  f => setTimeout(f, 1),
                  queueMicrotask,
                  f => fs.stat("/", f),
                  f => fs.promises.readFile(someFile).then(f),
                  f => {
                    const t = new Thread(() => {
                      same(als.getStore(), store, "inherited store");
                      als.enterWith(1);
                      return depth && go(als, depth - 1);
                    });
                    rand(2) ? t.asyncJoin().then(f) : (t.join(), f());
                  },
                ][way](() => r(ok("in callback " + way))),
              );
              ok("after await");
            }
          });
        }),
      );
    }
    await all(() => go(common, 1));
  },

  async "an emitter calls a once() listener once"() {
    const { EventEmitter } = require("node:events");
    const list = times(80, () => ({
      e: pick([
        () => new EventEmitter().setMaxListeners(0),
        () => new (class extends EventEmitter {})().setMaxListeners(0),
        () => Object.create(EventEmitter.prototype).setMaxListeners(0),
        () => (process.setMaxListeners(0), process),
      ])(),
      once: 0,
      kept: 0,
    }));
    await all(k =>
      list.forEach((x, i) => {
        const { e } = x,
          a = "a" + i,
          b = "b" + i,
          mine = { n: 0 },
          f = from => {
            same(from, me(), "listener thread");
            if (from === id) mine.n++;
          },
          id = me();
        meet(i);
        e[pick(["on", "prependListener"])](a, f);
        e[pick(["once", "prependOnceListener"])](b, () => Atomics.add(x, "once", 1));
        e.emit(a, id);
        e.off(a, f);
        e.emit(a, id);
        same(mine.n, 1, "own listener");
        e.on("own" + k, f);
        e.removeAllListeners("own" + k);
        if (!rand(4)) (e.on("c" + i, () => {}), Atomics.add(x, "kept", 1));
        e.emit(b, id);
      }),
    );
    list.forEach((x, i) => {
      same(x.once, threads, "once");
      same(x.e.listenerCount("a" + i) + x.e.listenerCount("b" + i), 0, "removed");
      same(x.e.listenerCount("c" + i), x.kept, "kept");
      same(x.e.eventNames().includes("c" + i), x.kept > 0, "names");
    });
  },

  async "servers share a port"() {
    const c = { served: 0, up: 0, done: 0 },
      read = async r =>
        r.headers.get("x") +
        new URL(r.url).pathname +
        (await pick([
          () => r.text(),
          async () => JSON.stringify(await r.json()),
          async () => Buffer.from(await r.bytes()),
          async () => (await r.blob()).text(),
        ])()),
      start = port => {
        const id = me();
        return Bun.serve({
          port,
          hostname: "127.0.0.1",
          reusePort: true,
          idleTimeout: 0,
          fetch(r) {
            same(me(), id, "handler thread");
            Atomics.add(c, "served", 1);
            const f = async () => new Response(await read(r), { headers: { y: r.method } });
            return rand(2) ? new Thread(f).asyncJoin() : f();
          },
        });
      },
      first = start(0);
    await all(async k => {
      const own = k & 1 && start(first.port);
      same(caught(() => first.stop())?.name, "ConcurrentAccessError", "stop");
      await Promise.all(
        times(3, async l => {
          for (let i = 0; i < 5; i++) {
            const body = JSON.stringify(repeat(`${k}.${l}.${i}`, pick([1, 99, 4e4]))),
              r = await here(
                fetch(first.url + "p" + i, { method: "POST", body, headers: { x: k }, keepalive: !rand(2) }),
                "fetch",
              );
            same(r.headers.get("y"), "POST", "header");
            same(await (rand(3) ? r.text() : new Thread(() => r.text()).asyncJoin()), `${k}/p${i}${body}`, "echo");
          }
        }),
      );
      Atomics.add(c, "done", 1);
      await until(() => Atomics.load(c, "done") == threads, "clients");
      if (own) await own.stop(true);
    });
    same(c.served, threads * 15, "requests");
    await first.stop(true);
  },

  async "node:http serves and requests on every thread"() {
    const c = { done: 0 },
      ports = [];
    await all(async k => {
      const http = require("node:http"),
        { text } = require("node:stream/consumers"),
        id = me(),
        s = http.createServer(async (q, r) => {
          same(me(), id, "handler thread");
          const b = await text(q);
          r.setHeader("x-k", q.headers["x-k"]);
          r.end(
            await new Thread(() => {
              same(caught(() => r.end("no"))?.name, "ConcurrentAccessError", "foreign end");
              return q.url + b;
            }).asyncJoin(),
          );
        });
      s.keepAliveTimeout = 0;
      await new Promise(r => s.listen(0, "127.0.0.1", r));
      ports.push(s.address().port);
      await Promise.all(
        times(3, async l => {
          for (let i = 0; i < 4; i++) {
            const b = repeat(`${k}.${l}.${i}`, pick([1, 2e4])),
              r = await here(
                new Promise((ok, no) =>
                  http
                    .request(
                      { host: "127.0.0.1", port: pick(ports), path: "/" + i, method: "POST", headers: { "x-k": k } },
                      ok,
                    )
                    .on("error", no)
                    .end(b),
                ),
                "request",
              );
            same(r.headers["x-k"], "" + k, "header");
            same(await text(r), "/" + i + b, "echo");
          }
        }),
      );
      Atomics.add(c, "done", 1);
      await until(() => Atomics.load(c, "done") == threads, "clients");
      s.close();
      s.closeAllConnections();
    });
  },

  async "the first uses of a built-in module agree"() {
    const uses = [
        [() => require("node:util"), m => m.inspect({ a: [1, new Map([[1, new Date(0)]])] }, { colors: true })],
        [() => require("node:querystring"), m => m.parse(m.stringify({ a: ["é", 2] }))],
        [() => require("node:zlib"), m => m.gunzipSync(m.gzipSync("abc"))],
        [
          () => require("node:stream"),
          m =>
            m.Readable.from([1, 2])
              .map(x => x * 2)
              .toArray(),
        ],
        [() => require("node:assert"), m => caught(() => m.deepStrictEqual({ a: [1] }, { a: [2] })).message],
      ],
      got = await all(async k => {
        const l = [];
        for (let i = 0; i < uses.length; i++) {
          meet(i);
          const m = uses[i][0]();
          l[i] = [m, Object.keys(m).sort().join(), JSON.stringify(await uses[i][1](m))];
        }
        return l;
      });
    for (const [i, u] of uses.entries()) {
      const m = u[0](),
        want = JSON.stringify(await u[1](m));
      for (const l of got) {
        same(l[i][0], m, "same module " + i);
        same(l[i][1], Object.keys(m).sort().join(), "exports of " + i);
        same(l[i][2], want, "first use of " + i);
      }
    }
  },

  async "a signal has one reason and calls each listener once"() {
    const cs = times(50, () => new AbortController());
    await all(async k => {
      const id = me(),
        notes = cs.map((c, i) => {
          meet(i);
          const s = rand(2) ? c.signal : AbortSignal.any([c.signal]),
            n = { s, runs: 0 },
            gone = () => fail("removed listener");
          s.addEventListener("abort", () => {
            // One that its thread has not waited for runs on a new thread once that has ended.
            if (!n.isLeft || me() <= threads) same(me(), id, "listener thread");
            same(s.aborted, true, "aborted in listener");
            same(n.runs++, 0, "ran twice");
          });
          n.due = !s.aborted;
          s.addEventListener("abort", gone);
          s.removeEventListener("abort", gone);
          if (k == i % threads || !rand(3)) {
            c.abort({ k });
            same(c.signal.aborted, true, "aborted at once");
            n.reason = c.signal.reason;
          }
          return n;
        });
      await until(() => notes.every(n => !n.due || n.runs), "abort listener");
      notes.forEach((n, i) => {
        n.isLeft = true;
        same(n.s.reason, cs[i].signal.reason, "reason");
        if ("reason" in n) same(n.reason, cs[i].signal.reason, "first reason");
      });
    });
  },

  async "another thread aborts what is just starting"() {
    const { setTimeout: sleep } = require("node:timers/promises");
    const { once, EventEmitter } = require("node:events");
    const server = Bun.serve({ port: 0, hostname: "127.0.0.1", idleTimeout: 0, fetch: () => new Promise(() => {}) });
    await all(async k => {
      for (let i = 0; i < 25; i++) {
        const way = i % 4,
          c = new AbortController(),
          { signal } = c,
          go = { at: 0 },
          t = new Thread(() => {
            Atomics.store(go, "at", 1);
            spin();
            c.abort();
          });
        for (let n = 0; n < 1e5 && !Atomics.load(go, "at"); n++);
        spin();
        let over = false;
        (async () =>
          [
            () => fetch(server.url, { signal }),
            () => sleep(1e6, 0, { signal }),
            () => once(new EventEmitter(), "x", { signal }),
            () => new ReadableStream().pipeTo(new WritableStream(), { signal }),
          ][way]())().then(
          () => fail("not aborted"),
          e => {
            same(e.name, "AbortError", "error");
            over = true;
          },
        );
        t.join();
        await until(() => over, "abort of " + ["fetch", "timers/promises", "events.once", "pipeTo"][way]);
      }
    });
    server.stop(true);
  },

  async "headers, parameters and cookies lose no entry"() {
    const make = () =>
        pick([
          () => new Headers(),
          () => new Response("").headers,
          () => new URLSearchParams(),
          () => new URL("http://a/"),
          () => new FormData(),
          () => new Bun.CookieMap(),
          () => process.env,
        ])(),
      list = times(30, make),
      view = (o, i) =>
        o === process.env
          ? { set: (k, v) => (o[`Z${i}_${k}`] = v), get: k => o[`Z${i}_${k}`], delete: k => delete o[`Z${i}_${k}`] }
          : (o.searchParams ?? o);
    await all(k =>
      list.forEach((o, i) => {
        meet(i);
        const t = view(o, i);
        for (let n = 0; n < 6; n++) {
          const key = `k${k}-${n}`;
          t.set(key, "v" + key);
          same(t.get(key), "v" + key, "own entry");
          t.append?.("all", key);
          if (n & 1) (t.delete(key), same(t.get(key) ?? null, null, "deleted"));
          if (o instanceof URL) ((o.hash = key), same(o.href.includes("all=" + key), true, "href"));
          if (!rand(9)) (t.sort?.(), JSON.stringify(o));
        }
      }),
    );
    list.forEach((o, i) => {
      const t = view(o instanceof URL ? new URL(o.href) : o, i);
      times(threads, k => times(6, n => same(t.get(`k${k}-${n}`) ?? null, n & 1 ? null : `vk${k}-${n}`, "entry")));
      if (t.append)
        same(new Set(o instanceof Headers ? t.get("all").split(", ") : t.getAll("all")).size, threads * 6, "appends");
    });
  },

  async "a hash takes every update"() {
    const nc = require("node:crypto");
    const chunk = repeat("abc", 33),
      make = () => nc.createHash("sha256"),
      list = times(20, () => make()),
      step = h => h.update(chunk),
      end = h => h.digest("hex"),
      key = await crypto.subtle.generateKey({ name: "HMAC", hash: "SHA-256" }, true, ["sign"]),
      ids = new Set();
    const macs = await all(async k => {
      list.forEach((x, i) => {
        meet(i);
        times(10, () => {
          step(x);
          ids.add(
            pick([
              () => nc.randomUUID(),
              () => crypto.randomUUID(),
              () => Bun.randomUUIDv7(),
              () => nc.randomBytes(16).toString("hex"),
              () => nc.randomInt(2 ** 47) + "." + nc.randomInt(2 ** 47),
            ])(),
          );
        });
      });
      return Buffer.from(await here(crypto.subtle.sign("HMAC", key, Buffer.from(chunk)), "sign")).toString("hex");
    });
    const alone = make();
    times(threads * 10, () => step(alone));
    const want = end(alone);
    for (const x of list) same(end(x), want, "digest");
    same(new Set(macs).size, 1, "mac");
    same(ids.size, threads * 200, "random ids");
  },

  async "one reader gets a body"() {
    const text = repeat("é€x", 3),
      bytes = new TextEncoder().encode(text),
      decoder = new TextDecoder();
    await Bun.write("body", text);
    const stream = () => {
        let n = 0;
        return new ReadableStream({
          async pull(c) {
            await hop();
            n++ ? (c.enqueue(bytes.slice(4)), c.close()) : c.enqueue(bytes.slice(0, 4));
          },
        });
      },
      make = () =>
        new Response(pick([() => text, () => bytes, () => new Blob([text]), () => Bun.file("body"), () => stream()])()),
      list = times(30, () => ({
        r: pick([() => make(), () => new Thread(make).join()])(),
        blob: pick([() => new Blob([text]), () => new File([bytes], "a"), () => Bun.file("body")])(),
        wins: 0,
      })),
      read = b =>
        pick([
          () => b.text(),
          async () => decoder.decode(await b.bytes()),
          async () => decoder.decode(await b.arrayBuffer()),
        ])();
    await all(async k => {
      for (const [i, x] of list.entries()) {
        meet(i);
        let v;
        try {
          v = await here(read(x.r), "body");
          Atomics.add(x, "wins", 1);
          same(v, text, "body");
        } catch (e) {
          if (!/used|locked/.test(e.message)) fail("loser's error " + e.message);
        }
        same(x.blob.size, bytes.length, "size");
        same(await here(read(rand(2) ? x.blob : x.blob.slice(0)), "blob"), text, "blob");
      }
    });
    for (const x of list) same(x.wins, 1, "readers that got the body");
  },

  async "a join that a body waits for is reported"() {
    await all(async k => {
      for (let i = 0; i < 20; i++) {
        const r = new Response(
            new ReadableStream({
              async pull(c) {
                await Bun.sleep(1);
                c.enqueue(new Uint8Array([65]));
                c.close();
              },
            }),
          ),
          chain = n => (spin(), n ? new Thread(chain, n - 1).join() : r.text().catch(e => e.message.slice(0, 8))),
          t = new Thread(chain, rand(3));
        spin();
        if (rand(2)) same(await t.join(), "Deadlock", "join on the reader");
        else same(await t.asyncJoin(), "A", "asyncJoin on the reader");
      }
    });
  },

  async "a FileHandle keeps every write"() {
    const fs = require("node:fs");
    for (let round = 0; round < 4; round++) {
      fs.writeFileSync("log", "");
      const h = await fs.promises.open("log", "a+"),
        wrote = [],
        closes = rand(2);
      await all(async k => {
        for (let i = 0; i < 12; i++) {
          const line = `${k}.${i}`,
            own = "f" + k;
          try {
            await here(
              pick([
                () => h.write(line + "\n"),
                () => h.appendFile(line + "\n"),
                () => h.writev([Buffer.from(line + "\n")]),
              ])(),
              "FileHandle",
            );
            wrote.push(line);
          } catch (e) {
            same(closes && e.code, "EBADF", "write");
          }
          if (closes && i > 5 && !rand(4)) await h.close();
          await here(rand(2) ? Bun.write(own, line) : fs.promises.writeFile(own, line), "write");
          same(
            await here(
              pick([
                () => Bun.file(own).text(),
                () => fs.promises.readFile(own, "utf8"),
                async () => (await fs.createReadStream(own).toArray()).join(""),
              ])(),
              "read",
            ),
            line,
            "own file",
          );
        }
      });
      await h.close();
      same(fs.readFileSync("log", "utf8").trim().split("\n").sort().join(), wrote.sort().join(), "lines");
    }
  },

  async "each thread gets the output of its child"() {
    await all(async k => {
      for (let i = 0; i < 4; i++) {
        const text = repeat(`${k}.${i}`, pick([1, 3e4])),
          input = Buffer.from(text),
          args = ["-c", `cat; exit ${k + 1}`],
          way = rand(5),
          [out, code] = await here(
            [
              async () => {
                const p = Bun.spawn(["sh", ...args], { stdin: "pipe" });
                p.stdin.write(input);
                p.stdin.end();
                return [await p.stdout.text(), await p.exited];
              },
              () => {
                const p = Bun.spawnSync(["sh", ...args], { stdin: input });
                return [p.stdout, p.exitCode];
              },
              async () => {
                const p = await Bun.$`sh ${args} < ${input}`.nothrow().quiet();
                return [p.stdout, p.exitCode];
              },
              () =>
                new Promise(r =>
                  require("node:child_process")
                    .execFile("sh", args, (e, o) => r([o, e.code]))
                    .stdin.end(input),
                ),
              () => {
                const p = require("node:child_process").spawnSync("sh", args, { input });
                return [p.stdout, p.status];
              },
            ][way](),
            "spawn",
          );
        same("" + out, text, "output " + way);
        same(code, k + 1, "code");
      }
    });
  },

  async "a refused use does not disturb the owner"() {
    const kinds = {
      restrict() {
        const o = Thread.restrict(
          pick([
            {},
            [],
            new Map(),
            new (class {
              n = 0;
            })(),
          ]),
        );
        return [
          n => ((o.n = n), o.n),
          () =>
            pick([
              () => o.n,
              () => (o.n = -1),
              () => delete o.n,
              () => "n" in o,
              () => ({ ...o }),
              () => Object.freeze(o),
            ])(),
        ];
      },
      stream() {
        let c;
        const r = new ReadableStream({
          start: x => {
            c = x;
          },
        }).getReader();
        return [
          async n => (c.enqueue(n), (await r.read()).value),
          () => pick([() => c.enqueue(-1), () => c.close(), () => r.read(), () => r.cancel()])(),
        ];
      },
      nodeStream() {
        const s = new (require("node:stream").PassThrough)({ objectMode: true });
        return [
          n => (s.write(n), s.read()),
          () =>
            pick([
              () => s.write(-1),
              () => s.read(),
              () => s.end(),
              () => s.destroy(),
              () => s.push(-1),
              () => s.resume(),
            ])(),
        ];
      },
      sqlite() {
        const db = new (require("bun:sqlite").Database)(":memory:"),
          q = db.query("select ? n");
        return [
          n => q.get(n).n,
          () =>
            pick([
              () => q.get(-1),
              () => q.finalize(),
              () => db.close(),
              () => db.run("select 1"),
              () => db.query("select 2").get(),
            ])(),
        ];
      },
      target() {
        const t = new EventTarget();
        let v;
        t.addEventListener("x", e => (v = e.detail));
        return [
          detail => (t.dispatchEvent(new CustomEvent("x", { detail })), v),
          () => (rand(2) ? t.dispatchEvent(new Event("x")) : t.addEventListener("x", () => (v = -1))),
        ];
      },
      port() {
        const { port1: a, port2: b } = new MessageChannel();
        return [
          n => (a.postMessage(n), require("node:worker_threads").receiveMessageOnPort(b).message),
          () => (rand(2) ? a.postMessage(-1) : b.close()),
        ];
      },
      sink() {
        const w = Bun.file("sink" + me()).writer();
        return [async n => (await w.write("x"), n), () => (rand(2) ? w.write("y") : w.end())];
      },
      transpiler() {
        const t = new Bun.Transpiler();
        return [n => +t.transformSync("x=" + n).match(/\d+/), () => t.transformSync("y")];
      },
      table() {
        const t = new WebAssembly.Table({ element: "externref", initial: 1 });
        return [n => (t.set(0, n), t.get(0)), () => (rand(2) ? t.set(0, -1) : t.grow(9))];
      },
    };
    for (const [name, make] of Object.entries(kinds)) {
      const board = new Map();
      const finished = new Set();
      await all(async k => {
        const [own, foreign] = make();
        board.set(k, foreign);
        await until(() => board.size == threads, "owners");
        const other = board.get((k + 1) % threads);
        for (let n = 1; n < 20; n++) {
          same(await own(n), n, "owner of " + name);
          same(await (async () => other())().catch(e => e.name), "ConcurrentAccessError", name);
        }
        // A push() to a stream whose owner has ended is not refused.
        finished.add(k);
        await until(() => finished.size == threads, "others");
      });
    }
  },

  async "SQLite rolls back what an ended thread has left open"() {
    const { Database } = require("bun:sqlite");
    const file = `db${process.pid}`,
      open = () => {
        const db = new Database(file);
        db.run("PRAGMA busy_timeout = 60000; PRAGMA synchronous = OFF");
        return db;
      },
      db = open(),
      leaked = [];
    db.run("PRAGMA journal_mode = WAL; create table t (n); insert into t values (0)");
    await all(async k => {
      for (let r = 0; r < 3; r++) {
        const t = new Thread(() => {
          const db = open(),
            add = db.transaction(() => {
              const { n } = db.query("select n from t").get();
              if (!rand(4)) Atomics.wait(gates, 0, 0, 0.1);
              db.run("update t set n = ?", [n + 1]);
            });
          times(5, () => add.immediate());
          if (rand(2)) db.close();
          else (leaked.push(db), db.run("begin immediate; update t set n = -999"));
        });
        rand(2) ? t.join() : await t.asyncJoin();
      }
    });
    same(db.query("select n from t").get().n, threads * 15, "count");
    db.close();
  },

  async "exit"() {
    for (let i = 0; i < 3; i++)
      process.on("exit", code => {
        spin();
        console.log("X", i, code, me());
      });
    await all(k => {
      console.log("B", 50 + k, me());
      meet(0);
      pick([f => f(), setImmediate, queueMicrotask])(() => {
        process.exit(50 + k);
        fail("ran on after exit");
      });
    });
  },

  async "a name has one diagnostics channel"() {
    const dc = require("node:diagnostics_channel");
    const kept = await all(k => {
      const l = times(60, i => {
        meet(i);
        const c = dc.channel("c" + i);
        let n = 0;
        const f = m => {
          if (m === k) n++;
        };
        rand(2) ? c.subscribe(f) : dc.subscribe("c" + i, f);
        same(c.hasSubscribers, true, "subscribed");
        c.publish(k);
        same(c.unsubscribe(f), true, "unsubscribe");
        c.publish(k);
        same(n, 1, "messages");
        performance.mark("m", { detail: k });
        return c;
      });
      same(
        performance
          .getEntriesByName("m")
          .map(m => m.detail)
          .join(),
        l.map(() => k).join(),
        "own marks",
      );
      return l;
    });
    kept[0].forEach((c, i) => {
      same(c.hasSubscribers, false, "left");
      for (const l of kept) same(l[i], c, "one channel");
    });
  },

  async "signal listeners run on the main thread"() {
    process.setMaxListeners(0);
    await all(async k => {
      for (let i = 0; i < 8; i++) {
        const c = { n: 0 },
          f = () => {
            same(me(), 0, "listener thread");
            Atomics.add(c, "n", 1);
          };
        meet(i);
        process.on("SIGWINCH", f);
        process.kill(process.pid, "SIGWINCH");
        await until(() => Atomics.load(c, "n"), "signal");
        process.off("SIGWINCH", f);
      }
    });
    same(process.listenerCount("SIGWINCH"), 0, "left");
  },

  async "process.send() keeps the order of each thread"() {
    if (process.send) {
      const c = { n: 0 };
      await all(k => {
        const m = { k, i: 0, s: "" };
        for (; m.i < 30; m.i++)
          ((m.s = repeat("x", pick([1, 9e4]))),
            process.send(m, () => {
              same(me(), 0, "callback thread");
              c.n++;
            }));
      });
      await until(() => c.n == threads * 30, "callbacks");
    } else {
      const next = times(threads, () => 0),
        p = again({ serialization: "advanced", ipc: m => same(m.i, next[m.k]++, "order") });
      same(await p.exited, 0, "child");
      await until(() => next.every(n => n == 30), "messages");
    }
  },

  async "WebSockets stay on their threads"() {
    const c = { done: 0, opened: 0, closed: 0 },
      servers = [],
      board = [],
      deflate = true,
      refused = (f, w) => same(caught(f)?.name, "ConcurrentAccessError", w);
    await all(async k => {
      const id = me(),
        server = Bun.serve({
          port: 0,
          hostname: "127.0.0.1",
          fetch: (r, s) => void s.upgrade(r, { data: { topic: new URL(r.url).pathname } }),
          websocket: {
            perMessageDeflate: deflate,
            idleTimeout: 0,
            open(ws) {
              same(me(), id, "open thread");
              ws.subscribe(ws.data.topic);
              board.push([id, ws]);
              Atomics.add(c, "opened", 1);
            },
            message(ws, m) {
              same(me(), id, "message thread");
              ws.data.last = (async last => {
                const echo = rand(2)
                  ? m
                  : await new Thread(
                      () => (
                        refused(() => ws.send("no"), "foreign send"),
                        refused(() => server.publish("/", "no"), "foreign publish"),
                        m
                      ),
                    ).asyncJoin();
                await last;
                rand(2) ? ws.send(echo, deflate) : server.publish(ws.data.topic, echo, deflate);
              })(ws.data.last);
            },
            close() {
              same(me(), id, "close thread");
              Atomics.add(c, "closed", 1);
            },
          },
        });
      servers.push(server);
      await Promise.all(
        times(3, async l => {
          const ws = new (l ? WebSocket : require("ws"))(`ws://127.0.0.1:${pick(servers).port}/${k}.${l}`),
            sent = times(8, i => repeat(`${k}.${l}.${i}é`, pick([1, 99, 2e4]))),
            got = [],
            on = type =>
              new Promise(r =>
                ws.addEventListener(type, e => {
                  same(me(), id, type + " listener thread");
                  r(e);
                }),
              ),
            closed = on("close");
          ws.addEventListener("error", e => fail("error", e.message));
          ws.addEventListener("message", e => {
            same(me(), id, "client thread");
            if (got.push(String(e.data)) == sent.length) ws.close(4000 + k);
          });
          await on("open");
          if (ws instanceof WebSocket) board.push([id, ws]);
          for (const m of sent) {
            ws.send(rand(2) ? m : Buffer.from(m));
            const [owner, other] = pick(board) ?? [id];
            if (owner !== id)
              refused(
                pick([() => other.send("no"), () => other.close(), () => other.ping(), () => other.terminate()]),
                "foreign socket",
              );
            await hop();
          }
          same((await closed).code, 4000 + k, "close code");
          sent.forEach((m, i) => same(got[i], m, "echo"));
        }),
      );
      Atomics.add(c, "done", 1);
      await until(() => Atomics.load(c, "done") == threads && Atomics.load(c, "closed") == threads * 3, "clients");
      await server.stop(true);
    });
    same(c.opened, threads * 3, "opened");
  },

  async "maxSockets counts for each thread"() {
    const http = require("node:http");
    const { text } = require("node:stream/consumers");
    const limit = 2,
      options = { keepAlive: true, maxSockets: limit, scheduling: "lifo" },
      agent = new http.Agent(options),
      active = times(threads, () => 0),
      full = Promise.withResolvers();
    const server = http.createServer(async (q, r) => {
      const k = +q.headers["x-k"];
      same((q.socket.owner ??= k), k, "thread of the connection");
      same(++active[k] <= limit, true, "maxSockets");
      if (active.every(n => n == limit)) full.resolve();
      await full.promise;
      await hop();
      active[k]--;
      if (!rand(6)) r.setHeader("connection", "close");
      r.end(q.url);
    });
    server.keepAliveTimeout = 0;
    await new Promise(r => server.listen(0, "127.0.0.1", r));
    const { port } = server.address(),
      count = table => Object.values(table).flat().length;
    await all(async k => {
      const id = me();
      await Promise.all(
        times(6, async l => {
          for (let i = 0; i < 3; i++) {
            const path = `/${k}.${l}.${i}`,
              r = await here(
                new Promise((ok, no) =>
                  http
                    .get({ host: "127.0.0.1", port, path, agent, headers: { "x-k": k } }, ok)
                    .on("socket", () => same(me(), id, "socket thread"))
                    .on("error", no),
                ),
                "request",
              );
            same(count(agent.sockets) <= limit, true, "own sockets");
            same(await text(r), path, "answer");
          }
        }),
      );
      same(count(agent.requests), 0, "queued");
      if (rand(2)) agent.destroy();
    });
    same(count(agent.sockets) + count(agent.freeSockets), 0, "sockets of the main thread");
    await until(() => !server._connections, "connections of ended threads closed");
    server.close();
  },

  async "Redis answers the thread that asked"() {
    if (!process.env.REDIS_URL) {
      const values = new Map(),
        topics = new Map(),
        bulk = s => `$${s.length}\r\n${s}\r\n`;
      let ids = 0,
        count = 0,
        open = 0;
      const server = require("node:net").createServer(s => {
        const id = ++ids;
        let input = "";
        open++;
        s.setNoDelay()
          .on("error", () => {})
          .on("close", () => open--);
        const commands = {
          HELLO: () => "+OK\r\n",
          CLIENT: () => `:${id}\r\n`,
          DBSIZE: () => `:${open}\r\n`,
          INCR: () => `:${++count}\r\n`,
          SET: (k, v) => (values.set(k, v), "+OK\r\n"),
          GET: k => bulk(values.get(k)),
          SUBSCRIBE: t => (topics.set(t, s), `>3\r\n${bulk("subscribe")}${bulk(t)}:1\r\n`),
          PUBLISH: (t, m) => (topics.get(t).write(`>3\r\n${bulk("message")}${bulk(t)}${bulk(m)}`), ":1\r\n"),
          UNSUBSCRIBE: t => `>3\r\n${bulk("unsubscribe")}${bulk(t)}:0\r\n`,
        };
        s.on("data", d => {
          const lines = (input + d).split("\r\n");
          while (lines.length > 1 + 2 * lines[0].slice(1)) {
            const [name, ...l] = lines.splice(0, 1 + 2 * lines[0].slice(1)).filter((_, i) => i && !(i & 1));
            s.write(commands[name]?.(...l) ?? `-ERR ${name}\r\n`);
          }
          input = lines.join("\r\n");
        });
      });
      await new Promise(r => server.listen(0, "127.0.0.1", r));
      same(
        await again({ env: { ...process.env, REDIS_URL: "redis://127.0.0.1:" + server.address().port } }).exited,
        0,
        "child",
      );
      server.close();
    } else {
      const common = new Thread(() => Bun.redis).join(),
        counts = new Set(),
        board = [],
        ids = await all(async k => {
          const id = me(),
            own = new Bun.RedisClient(),
            connection = await common.send("CLIENT", ["ID"]),
            sub = await pick([own, common]).duplicate(),
            next = times(threads, () => 0);
          await sub.subscribe("t" + k, m => {
            same(me(), id, "subscriber thread");
            const [from, i] = m.split(".");
            same(+i, next[from]++, "order");
          });
          board.push([id, own]);
          await Promise.all(
            times(3, async l => {
              for (let i = 0; i < 8; i++) {
                const r = pick([own, common, Bun.redis]),
                  key = `${k}.${l}`,
                  v = repeat(key + i, pick([1, 2e4])),
                  [, got, n] = await here(Promise.all([r.set(key, v), r.get(key), r.incr("n")]), "command");
                same(got, v, "value");
                counts.add(n);
                if (!rand(4)) same(await r.send("X" + key, []).catch(e => e.message), "ERR X" + key, "error");
                const [owner, other] = pick(board);
                if (owner !== id)
                  same(
                    await (async () =>
                      pick([() => other.incr("n"), () => other.close(), () => other.connect()])())().catch(e => e.name),
                    "ConcurrentAccessError",
                    "foreign client",
                  );
              }
            }),
          );
          await until(() => board.length == threads, "subscribers");
          for (let i = 0; i < 3; i++) await Promise.all(times(threads, to => common.publish("t" + to, `${k}.${i}`)));
          await until(() => next.every(n => n == 3), "messages");
          same(await Bun.redis.send("CLIENT", ["ID"]), connection, "same connection");
          if (rand(2)) await sub.unsubscribe("t" + k);
          sub.close();
          if (rand(2)) own.close();
          if (rand(2)) common.close();
          return connection;
        });
      same(new Set(ids).size, threads, "connections");
      same(counts.size, threads * 24, "counts");
      same(await Bun.redis.incr("n"), threads * 24 + 1, "total");
      await until(async () => (await Bun.redis.send("DBSIZE", [])) === 1, "connections of ended threads closed");
    }
  },

  async "SQL transactions stay on their threads"() {
    const url = (process.env.DATABASE_URL = "sqlite://sql.db"),
      name = "t",
      first = new Bun.SQL(url, { max: 1 }),
      common = new Thread(() => Bun.sql).join(),
      board = [];
    await first`PRAGMA journal_mode = WAL`;
    await first`create table ${first(name)} (k integer primary key, n integer)`;
    await first`insert into ${first(name)} values (-1, 0)`;
    await all(async k => {
      const id = me(),
        own = new Bun.SQL(url, { max: 2 });
      board.push([id, own]);
      for (const sql of [own, common])
        (await sql.unsafe("PRAGMA busy_timeout = 60000"), await sql.unsafe("PRAGMA synchronous = OFF"));
      for (let i = 0; i < 9; i++) {
        const sql = pick([own, common]),
          v = repeat(`${k}.${i}é`, pick([1, 9e3])),
          column = "c" + rand(4),
          rows = await here(sql`select ${v} as ${sql(column)}, n from ${sql(name)} where k = -1`, "query");
        same(rand(2) ? rows[0][column] : new Thread(() => rows[0][column]).join(), v, "row");
        await here(
          sql.begin(async tx => {
            same(me(), id, "transaction thread");
            await tx`update ${tx(name)} set n = n + 1 where k = -1`;
            await tx`insert into ${tx(name)} ${tx({ k: k * 100 + i, n: 1 })}`;
            if (!rand(3))
              same(
                await tx
                  .savepoint(async sp => {
                    await sp`update ${sp(name)} set n = -999 where k = -1`;
                    throw 7;
                  })
                  .catch(e => e),
                7,
                "rollback",
              );
            if (!rand(4))
              same(
                await new Thread(async () => await tx`update ${tx(name)} set n = -999`).asyncJoin().catch(e => e.name),
                "ConcurrentAccessError",
                "foreign transaction",
              );
          }),
          "transaction",
        );
        if (!rand(4)) same(await sql`select * from missing`.catch(e => e instanceof Bun.SQL.SQLError), true, "error");
        const [owner, other] = pick(board),
          way = rand(4);
        if (owner !== id)
          same(
            await (async () =>
              await [
                () => other`select 1`,
                () => other.unsafe("select 1"),
                () => other.close(),
                () => other.begin(() => {}),
              ][way]())().catch(e => e.name),
            "ConcurrentAccessError",
            "foreign client " + way,
          );
      }
      if (rand(2)) await own.close();
      if (rand(2)) await common.close();
    });
    same(Number((await first`select sum(n) as n from ${first(name)}`)[0].n), threads * 18, "sum");
    await first`drop table ${first(name)}`;
    await first.close();
  },

  async "one thread gets all of stdin"() {
    const text = repeat("é€x\n", 3e4);
    if (!process.env.IS_CHILD)
      same(await again({ env: { ...process.env, IS_CHILD: "1" }, stdin: Buffer.from(text) }).exited, 0, "child");
    else {
      const got = await all(async k => {
        meet(0);
        try {
          const reading = [
            async () => Buffer.concat(await Array.fromAsync(process.stdin)),
            () =>
              new Promise(r => {
                const l = [];
                process.stdin.on("data", d => l.push(d)).on("end", () => r(Buffer.concat(l)));
              }),
            async () =>
              (await Array.fromAsync(require("node:readline").createInterface(process.stdin))).join("\n") + "\n",
          ][k % 3]();
          for (Atomics.add(gates, 9, 1); Atomics.load(gates, 9) < threads;) Atomics.wait(gates, 0, 0, 0.1);
          return await here(reading, "stdin");
        } catch (e) {
          same(e.name, "ConcurrentAccessError", "loser's error");
        }
      });
      same(got.filter(Boolean).length, 1, "readers");
      same("" + got.find(Boolean), text, "input");
    }
  },

  async "file watchers stay on their threads"() {
    const fs = require("node:fs");
    const file = "watched" + process.pid;
    fs.writeFileSync(file, "");
    await all(async k => {
      const id = me();
      for (let i = 0; i < 3; i++) {
        let seen = 0,
          isOver = false;
        const f = () => {
            same(me(), id, "listener thread");
            same(isOver, false, "ran after its removal");
            seen++;
          },
          polls = rand(2);
        meet(i);
        const w = polls ? fs.watchFile(file, { interval: 5 }, f) : fs.watch(file, f);
        await until(() => (fs.appendFileSync(file, "x"), seen > 1), "change");
        if (!polls) w.close();
        else rand(2) ? fs.unwatchFile(file) : fs.unwatchFile(file, f);
        isOver = true;
      }
    });
  },

  async "a mock records every call"() {
    const { mock, spyOn } = require("bun:test");
    const list = times(20, () => ({
      fn: mock(x => (spin(), x)),
      target: pick([
        () => ({ f: x => x }),
        () =>
          new (class {
            f(x) {
              return x;
            }
          })(),
        () => Object.assign([1], { f: x => x }),
      ])(),
      spies: new Set(),
      once: [],
    }));
    await all(k =>
      list.forEach((x, i) => {
        meet(i);
        x.spies.add(spyOn(x.target, "f"));
        same(x.target.f(k), k, "spy");
        x.fn.mockReturnValueOnce("once" + k);
        times(5, n => {
          const r = x.fn.call(x, k * 10 + n);
          typeof r == "string" ? x.once.push(r) : same(r, k * 10 + n, "result");
        });
      }),
    );
    for (const x of list) {
      const { calls, results, contexts, invocationCallOrder } = x.fn.mock;
      same(new Set(calls.flat()).size, threads * 5, "calls");
      same(contexts.length, threads * 5, "contexts");
      same(new Set(invocationCallOrder).size, threads * 5, "order");
      results.forEach((r, i) => {
        same(r.type, "return", "finished");
        if (typeof r.value != "string") same(r.value, calls[i][0], "result of its call");
      });
      same(x.once.length, threads, "once");
      same(new Set(x.once).size, threads, "each once");
      same(x.spies.size, 1, "one spy");
      same(x.target.f.mock.calls.length, threads, "spied calls");
    }
  },

  async "threads share a vm.Script and a context"() {
    const vm = require("node:vm");
    const list = times(6, i => ({
      script: new vm.Script(
        `(function f${i}(c) { Atomics.add(c, "n", 1); return [typeof mine == "undefined" ? -1 : mine, /a(.)/.exec("a${i}")[1]].join(); })`,
      ),
      context: vm.createContext({ mine: -2 }),
      n: 0,
    }));
    await all(k =>
      list.forEach((x, i) => {
        meet(i);
        const way = rand(3);
        same(
          [
            () => x.script.runInThisContext(),
            () => x.script.runInContext(x.context),
            () => x.script.runInNewContext({ mine: k }),
          ][way]()(x),
          [[-1, -2, k][way], i].join(),
          "result",
        );
        vm.runInContext(`var v${k} = ${k}; let l${k} = ${k}`, x.context);
        if (!rand(4)) x.script.createCachedData();
        if (!rand(9))
          same(
            caught(() => vm.runInThisContext("for (;;);", { timeout: 1 }))?.code,
            "ERR_SCRIPT_EXECUTION_TIMEOUT",
            "timeout",
          );
      }),
    );
    for (const x of list) {
      same(x.n, threads, "runs");
      times(threads, k => same(x.context["v" + k] + vm.runInContext("l" + k, x.context), 2 * k, "declarations"));
    }
  },

  async "a thread keeps its errno"() {
    const { dlopen, read } = require("bun:ffi");
    const { symbols: c } = dlopen("libc.so.6", {
      __errno_location: { returns: "ptr" },
      close: { args: ["i32"], returns: "i32" },
      socket: { args: ["i32", "i32", "i32"], returns: "i32" },
      gettid: { returns: "i32" },
      usleep: { args: ["u32"] },
    });
    await all(async k => {
      const tid = c.gettid();
      for (let i = 0; i < 60; i++) {
        same(k & 1 ? c.close(-1) : c.socket(-1, 1, 0), -1, "result");
        spin();
        const errno = read.i32(c.__errno_location()),
          { EBADF, EAFNOSUPPORT } = require("node:os").constants.errno;
        same(errno, k & 1 ? EBADF : EAFNOSUPPORT, "errno");
        if (!rand(9)) c.usleep(200);
        await hop();
        same(c.gettid(), tid, "native thread");
      }
    });
  },

  async "threads share an Archive and an S3Client"() {
    const stored = new Map(),
      server = Bun.serve({
        port: 0,
        hostname: "127.0.0.1",
        idleTimeout: 0,
        async fetch(r) {
          const key = new URL(r.url).pathname;
          same(/Credential=id\//.test(r.headers.get("authorization") ?? decodeURIComponent(r.url)), true, "signed");
          if (r.method == "PUT") stored.set(key, await r.bytes());
          return new Response(r.method == "PUT" ? "" : stored.get(key));
        },
      }),
      text = repeat("é€x", 3),
      make = () => ({
        s3: new Bun.S3Client({ endpoint: server.url.origin, bucket: "b", accessKeyId: "id", secretAccessKey: "key" }),
        archive: new Bun.Archive({ "a.txt": text, "d/b": new Blob(["b"]) }, { compress: "gzip" }),
      }),
      list = times(4, () => pick([() => make(), () => new Thread(make).join()])());
    stored.set("/b/common", text);
    for (const x of list) x.file = x.s3.file("common");
    await all(async k => {
      for (const [i, { s3, archive, file }] of list.entries()) {
        meet(i);
        const key = `${k}.${i}`;
        same(await here(rand(2) ? file.text() : new Response(file.stream()).text(), "S3 read"), text, "common file");
        same(await (await here(archive.files(), "files")).get("a.txt").text(), text, "entry");
        await here(s3.write(key, await pick([() => archive.bytes(), () => archive.blob()])()), "S3 write");
        const back = new Bun.Archive(await (rand(2) ? s3.file(key) : await fetch(s3.presign(key))).bytes());
        await here(pick([back, archive]).extract("x" + key), "extract");
        same(await Bun.file(`x${key}/a.txt`).text(), text, "extracted");
      }
    });
    await server.stop(true);
  },

  async "what is for the main thread refuses the others"() {
    const { jest } = require("bun:test");
    const cwd = process.cwd(),
      ways = {
        chdir: () => process.chdir(".."),
        addon: () => process.dlopen({ exports: {} }, "missing.node"),
        cluster: () => require("node:cluster").fork(),
        inspector: () => new (require("node:inspector").Session)().post("Profiler.enable"),
        message: () => require("node:worker_threads").postMessageToThread(9, 1),
        timers: () => jest.useFakeTimers(),
      };
    await all(async k => {
      for (const [i, [name, f]] of Object.entries(ways).entries()) {
        meet(i);
        const e = await (async () => void (await f()))().catch(e => e);
        same(/main thread/i.test(e?.message) || e, true, "refusal of " + name);
      }
    });
    same(process.cwd(), cwd, "directory");
    await new Promise(r => setTimeout(r, 1));
    const session = new (require("node:inspector").Session)();
    session.connect();
    session.disconnect();
  },
};

if (process.argv[2]) {
  await cases[process.argv[2]]();
  console.log("done");
} else console.log(JSON.stringify(Object.keys(cases)));
