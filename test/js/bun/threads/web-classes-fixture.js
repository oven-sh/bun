// Run with --useJSThreads, or compiled: `web-classes-fixture.js <name of a case>`.
import { estimateShallowMemoryUsageOf } from "bun:jsc";
import assert from "node:assert";
import { writeFileSync } from "node:fs";
import { MIMEType, inspect } from "node:util";

const STEPS = Number(process.env.STEPS ?? 2000);
const THREADS = 4;
const same = assert.deepStrictEqual;

const times = (length, fn) => Array.from({ length }, (_, index) => fn(index));

/** Returns a function that returns once all threads have called it as often. */
function barrier() {
  const gate = { arrived: 0 };
  return () => {
    const all = (Math.floor(Atomics.add(gate, "arrived", 1) / THREADS) + 1) * THREADS;
    Atomics.notify(gate, "arrived");
    // A thread that has to be woken comes too late for a short race.
    for (let seen, spins = 0; (seen = Atomics.load(gate, "arrived")) < all;) {
      if (++spins > 1000) Atomics.wait(gate, "arrived", seen);
    }
  };
}

/** Calls `fn(thread)` on several threads, which start it together. */
function together(fn) {
  const meet = barrier();
  return Promise.all(times(THREADS, thread => new Thread(() => (meet(), fn(thread))).asyncJoin()));
}

const repeatedly = fn =>
  together(thread => {
    for (let step = 0; step < STEPS; step++) fn(thread, step);
  });

/** Another thread calls `change(step)` until `use()` has settled. */
async function whileChanging(change, use) {
  const state = { hasStarted: false, isOver: false };
  const changer = new Thread(() => {
    Atomics.store(state, "hasStarted", true);
    Atomics.notify(state, "hasStarted");
    for (let step = 0; !Atomics.load(state, "isOver"); step++) change(step);
  });
  Atomics.wait(state, "hasStarted", false);
  await Promise.all([use().finally(() => Atomics.store(state, "isOver", true)), changer.asyncJoin()]);
}

/** All threads call `read` on each item at the same moment, and have to get the same object. */
async function isMadeOnce(items, read) {
  const meet = barrier();
  const [first, ...others] = await together(thread => items.map(it => (meet(), read(it, thread))));
  for (const other of others) other.forEach((it, index) => assert(it === first[index]));
}

/** Makes a list grow and shrink. Each value is its name. */
function churn(list, step) {
  const name = "k" + (step % 8);
  if (step % 16 < 8) list.set(name, name);
  else list.delete(name);
}

function isChurned(entries) {
  for (const [name, value] of entries) assert(name === value);
}

const lists = {
  Headers: () => new Headers(),
  URLSearchParams: () => new URLSearchParams(),
  FormData: () => new FormData(),
  CookieMap: () => new Bun.CookieMap(),
  MIMEParams: () => new MIMEType("a/b").params,
};

const cases = {
  async "Headers are copied while they change"() {
    const response = new Response("", { headers: { k0: "k0" } });
    const { headers } = response;
    headers.delete("content-type");
    await whileChanging(
      step => churn(headers, step),
      () =>
        repeatedly((thread, step) => {
          if (step % 3 === 0) isChurned(new Headers(headers));
          else if (step % 3 === 1) isChurned(new Request("http://a/", { headers }).headers);
          else isChurned(response.clone().headers);
        }),
    );
  },

  async "Headers outlive the threads that have referred to them"() {
    const init = { headers: new Headers({ a: "a" }) };
    await repeatedly(() => {
      for (let i = 0; i < 10; i++) new Response(null, init);
    });
    Bun.gc(true);
    same([...init.headers], [["a", "a"]]);
  },

  async "Headers and cookies are sent while they change"() {
    const cookie = new Bun.Cookie("shared", "shared");
    const sent = new Headers();
    const current = { headers: new Headers(), cookies: new Bun.CookieMap() };
    const churned = headers => [...headers].filter(([name]) => /^k\d/.test(name));
    function handle(request) {
      isChurned(churned(request.headers));
      const response = new Response();
      request.cookies.set(cookie);
      for (let i = 0; i < 40; i++) (request.cookies.set("c" + i, "c" + i), response.headers.set("h" + i, "h"));
      Atomics.store(current, "headers", response.headers);
      Atomics.store(current, "cookies", request.cookies);
      return response;
    }
    using server = Bun.serve({ port: 0, routes: { "/": handle } });
    await whileChanging(
      step => {
        for (const list of [sent, Atomics.load(current, "headers"), Atomics.load(current, "cookies")])
          churn(list, step);
        cookie.path = "/" + step;
      },
      async () => {
        for (let step = 0; step < STEPS / 10; step++) {
          const { headers, status } = await fetch(server.url, { headers: sent });
          same(status, 200);
          isChurned(churned(headers));
          assert(headers.getSetCookie().length > 40);
          for (const it of headers.getSetCookie()) assert.match(it, /^(\w+)=(\1)?; Path=\/\d*;/);
        }
      },
    );
  },

  async "URL keeps each part that is set"() {
    const url = new URL("https://example.com/");
    const parts = [
      ["username", "u"],
      ["password", "p"],
      ["pathname", "/"],
      ["hash", "#"],
    ];
    await repeatedly((thread, step) => {
      const [part, prefix] = parts[thread];
      url[part] = prefix + step;
      same([url[part], new URL(url.href)[part]], [prefix + step, prefix + step]);
    });
  },

  async "URL does not undo a change of its searchParams"() {
    const url = new URL("https://example.com/");
    const params = url.searchParams;
    await whileChanging(
      step => (url.hash = "#" + step),
      () =>
        repeatedly((thread, step) => {
          params.set("t" + thread, `${step}.`);
          assert(url.href.includes(`t${thread}=${step}.`));
        }),
    );
  },

  async "URL does not bring back the last of its searchParams"() {
    const url = new URL("https://example.com/");
    const params = url.searchParams;
    await whileChanging(
      step => (url.hash = "#" + step),
      async () => {
        for (let step = 0; step < STEPS; step++) {
          params.set("a", "1");
          params.delete("a");
          same([params.size, url.search], [0, ""]);
        }
      },
    );
  },

  async "URL has one searchParams"() {
    const href = "a:?" + times(50, it => `k${it}=v`).join("&");
    await isMadeOnce(
      times(STEPS / 10, () => new URL(href)),
      url => url.searchParams,
    );
  },

  async "URL is an argument while it changes"() {
    const url = new URL("file:///C:/0");
    const params = url.searchParams;
    await whileChanging(
      step => ((url.pathname = "/C:/" + step), churn(params, step)),
      () =>
        repeatedly((thread, step) => {
          assert.match(step & 1 ? Bun.fileURLToPath(url) : Bun.file(url).name, /C:[\\/]\d+$/);
          new Response(params);
          if (step % 100 === 0) assert.match(inspect(url), /pathname: '\/C:\/\d+'/);
        }),
    );
  },

  async "URL resolves against the base of its own thread"() {
    await repeatedly((thread, step) => {
      const base = `https://t${thread}.example/${step >> 2}/`;
      same(new URL("a", base).href, base + "a");
    });
  },

  async "two are compared in both orders while they change"() {
    for (const create of [lists.Headers, lists.URLSearchParams, () => new URL("a:b")]) {
      const pair = times(2, create);
      const changed = pair.map(it => it.searchParams ?? it);
      await whileChanging(
        step => changed.forEach(it => churn(it, step)),
        () =>
          together(thread => {
            for (let step = 0; step < STEPS / 4; step++) Bun.deepEquals(pair[thread & 1], pair[~thread & 1]);
          }),
      );
      assert(Bun.deepEquals(pair[0], pair[1]));
    }
  },

  async "a record or a sequence is converted while it changes"() {
    const current = { record: {} };
    const keys = times(24, it => "k" + it);
    const pair = ["a", "a"];
    await whileChanging(
      () => {
        // A new one each time, since one that has changed often is converted the slow way.
        const record = {};
        Atomics.store(current, "record", record);
        for (const key of keys) record[key] = key;
        delete record.k0;
        record.last = "last";
        pair.fill("a");
      },
      () =>
        repeatedly((thread, step) => {
          const List = thread & 1 ? Headers : URLSearchParams;
          isChurned(new List(step % 8 ? Atomics.load(current, "record") : [pair]));
        }),
    );
  },

  async "a restricted record or pair is not converted"() {
    for (const init of [Thread.restrict({ a: "b" }), [Thread.restrict(["a", "b"])]]) {
      for (const List of [Headers, URLSearchParams, Bun.CookieMap]) {
        await new Thread(() => assert.throws(() => new List(init), ConcurrentAccessError)).asyncJoin();
        same([...new List(init)], [["a", "b"]]);
      }
    }
  },

  async "FormData has one object for a file"() {
    const forms = times(STEPS / 10, lists.FormData);
    for (const form of forms) form.set("file", new Blob(["a"]), "name");
    await isMadeOnce(forms, (form, thread) => (thread & 1 ? form.get("file") : form.values().next().value));
    Bun.gc(true);
    for (const form of forms) same(form.get("file").name, "name");
  },

  async "TLS options read a Bun.file() that other threads write to"() {
    writeFileSync("ca.pem", "text");
    const file = Bun.file("ca.pem");
    // The last one ends the call once the others have been read.
    const tls = { ca: [...times(50, () => file), new Blob(["text"])] };
    const listen = () => Bun.listen({ hostname: "127.0.0.1", port: 0, tls, socket: { data() {} } });
    await together(async thread => {
      // A write that is refused leaves the file as it is, and still forgets its size.
      const locked = new ReadableStream();
      locked.getReader();
      for (let step = 0; step < STEPS; step++) {
        if (thread % 2) assert.throws(listen, /is not a valid BunFile/);
        else await Promise.allSettled(times(20, () => (same(file.size, 4), file.write(locked))));
      }
    });
  },

  async "FormData.from() parses a Blob that other threads parse"() {
    const blob = new Blob(['--b\r\nContent-Disposition: form-data; name="a"\r\n\r\n1\r\n--b--\r\n']);
    await repeatedly(() => {
      same([...FormData.from(blob, "b")], [["a", "1"]]);
      assert.throws(() => FormData.from(blob, "other"), { code: "ERR_FORMDATA_PARSE_ERROR" });
    });
  },

  async "FormData reads its files while it changes"() {
    writeFileSync("file", "file");
    const form = new FormData();
    form.set("file", Bun.file("file"));
    await whileChanging(
      step => churn(form, step),
      () =>
        together(async () => {
          for (let step = 0; step < STEPS / 20; step++) {
            const [[, file], ...others] = await new Response(form).formData();
            same(await file.text(), "file");
            isChurned(others);
          }
        }),
    );
  },

  async "Cookie keeps each attribute that is set"() {
    const cookie = new Bun.Cookie("a", "b");
    await repeatedly((thread, step) => {
      const [name, value] = [
        ["secure", step % 2 === 0],
        ["maxAge", step],
        ["path", "/" + step],
        ["value", "v" + step],
      ][thread];
      cookie[name] = value;
      same([cookie[name], Bun.Cookie.parse(cookie.toString())[name]], [value, value]);
    });
  },

  async "Cookie is in the maps of several threads"() {
    const cookie = new Bun.Cookie("a", "v0");
    const maps = times(THREADS, lists.CookieMap);
    await whileChanging(
      step => (cookie.value = step & 1 ? "v" + step : ""),
      () =>
        repeatedly(thread => {
          for (let i = 0; i < 10; i++) maps[thread].set(cookie);
          for (const value of maps[thread].values()) assert.match(value, /^v\d+$/);
          assert.match(maps[thread].toSetCookieHeaders()[0], /^a=(v\d+)?;/);
        }),
    );
    for (const map of maps) map.delete("a");
    same(cookie.name, "a");
  },

  async "a request sends the cookies that each thread has set"() {
    const waiting = [];
    const { promise: haveArrived, resolve } = Promise.withResolvers();
    const handle = request => new Promise(respond => waiting.push({ request, respond }) === 20 && resolve());
    using server = Bun.serve({ port: 0, routes: { "/:id": handle } });
    const headers = { cookie: times(1000, it => `c${it}=%20`).join(";") };
    const responses = Promise.all(times(20, id => fetch(server.url + id, { headers })));
    await Promise.race([haveArrived, responses]);
    await isMadeOnce(
      waiting,
      ({ request: { cookies, params } }, thread) => (cookies.set("t" + thread, params.id), cookies),
    );
    await together(() => assert.throws(() => waiting[0].request.clone(), ConcurrentAccessError));
    same(waiting[0].request.clone().cookies.size, 1000 + THREADS);
    for (const { respond } of waiting) respond(new Response());
    (await responses).forEach((it, id) =>
      same(
        it.headers.getSetCookie().sort(),
        times(THREADS, thread => `t${thread}=${id}; Path=/; SameSite=Lax`),
      ),
    );
  },

  async "a thread sees the request of a route aborted"() {
    const controller = new AbortController();
    const { promise, resolve, reject } = Promise.withResolvers();
    async function handle(request) {
      const signals = await new Thread(it => it.map(({ signal }) => signal), [request, request.clone()]).asyncJoin();
      controller.abort();
      for (const end = Date.now() + 4000; !signals[0].aborted && Date.now() < end;) await Bun.sleep(1);
      resolve(signals.map(it => it.aborted));
      return new Response();
    }
    using server = Bun.serve({ port: 0, routes: { "/": it => handle(it).catch(reject) } });
    await assert.rejects(fetch(server.url, { signal: controller.signal }), { name: "AbortError" });
    same(await promise, [true, true]);
  },

  async "the routes of all threads have one prototype for params"() {
    const prototypes = await together(async thread => {
      let params;
      using server = Bun.serve({ port: 0, routes: { "/:id": it => (({ params } = it), new Response()) } });
      await fetch(server.url + thread);
      same(params.id, `${thread}`);
      return Object.getPrototypeOf(params);
    });
    same(new Set(prototypes).size, 1);
  },

  async "MIMEType keeps each part that is set"() {
    const type = new MIMEType("t0/s0");
    await repeatedly((thread, step) => {
      const part = ["type", "subtype"][thread];
      if (part) type[part] = part[0] + step;
      if (part) same(type[part], part[0] + step);
      assert.match(step & 1 ? type.essence : type.toString(), /^t\d+\/s\d+$/);
    });
  },

  async "MIMEParams are serialized in one step"() {
    const { params } = new MIMEType("a/b;" + times(8, it => `k${it}=v`).join(";"));
    await whileChanging(
      step => (params.delete("k" + (step % 8)), params.set("k" + (step % 8), "v")),
      () => repeatedly(() => assert([7, 8].includes(params.toString().split(";").length))),
    );
  },

  async "TextEncoder encodes a rope that another thread resolves"() {
    const encoder = new TextEncoder();
    const pieces = step => times(50, it => `${step}:${it},`);
    const ropes = times(STEPS / 10, step => pieces(step).reduce((all, it) => all + it));
    const meet = barrier();
    const results = await together(thread =>
      ropes.map(rope => {
        const bytes = new Uint8Array(rope.length);
        meet();
        return thread ? encoder.encode(rope) : (encoder.encodeInto(rope, bytes), bytes);
      }),
    );
    for (const all of results) all.forEach((it, step) => same(new TextDecoder().decode(it), pieces(step).join("")));
  },

  async "memory is measured while it changes"() {
    const all = Object.values(lists).map(create => create());
    const [url, cookie] = [new URL("a:b"), new Bun.Cookie("a", "b")];
    await whileChanging(
      step => {
        for (const list of all) (churn(list, step), list.toJSON());
        url.hash = cookie.value = cookie.toString().slice(0, step % 9);
      },
      async () => {
        for (let step = 0; step < STEPS / 100; step++)
          for (const it of [...all, url, cookie]) assert(estimateShallowMemoryUsageOf(it) > 0);
      },
    );
  },
};

for (const [name, create] of Object.entries(lists)) {
  cases[`${name}: no write is lost`] = async () => {
    const list = create();
    await repeatedly((thread, step) => {
      list.delete("t" + thread);
      assert(!list.has("t" + thread));
      list.set("t" + thread, "v" + step);
      assert(list.get("t" + thread) === "v" + step);
    });
    same(
      [...list].sort(),
      times(THREADS, thread => ["t" + thread, "v" + (STEPS - 1)]),
    );
  };

  cases[`${name}: it is iterated while it changes`] = async () => {
    const list = create();
    await whileChanging(
      step => churn(list, step),
      () =>
        repeatedly(thread => {
          if (thread === 0 && list.forEach) return list.forEach((value, name) => assert(value === name));
          isChurned(list.entries().take(8));
        }),
    );
  };

  cases[`${name}: one iterator gives each entry once`] = async () => {
    const list = create();
    const keys = times(200, it => "k" + it).sort();
    for (const key of keys) list.set(key, "v");
    const iterators = times(STEPS / 40, () => list.keys());
    const meet = barrier();
    const seen = await together(() => iterators.map(it => (meet(), Array.from(it))));
    iterators.forEach((_, index) => same(seen.flatMap(it => it[index]).sort(), keys));
  };
}

export const names = Object.keys(cases);

if (import.meta.main) {
  await cases[process.argv[2]]();
  console.log("done");
}
