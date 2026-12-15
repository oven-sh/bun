// WebAssembly instances on threads: compiling, traps, growing memory, imports that block or suspend, and shared memory.
import { counter, fails, N, on, refused, runInTurn, together, until } from "./lib/scenarios.mjs";
import { eq, range } from "./lib/shared.ts";

// wat2wasm --enable-threads --enable-exceptions lib/instance.wat
const bytes = Buffer.from(
  "AGFzbQEAAAABGQVgAX8Bf2ABfwBgAAF/YAFvAW9gAX4CfnwCBwEBZQFmAAADCwoAAAACAgABAgMEBAQBcAACBQUBAQGQAw0DAQABBgYBbwHQbwsHWA0DbWVtAgADdGFiAQADdGFnBAADZmliAAEEaG9zdAACBGxvYWQAAwRncm93AAQEZGVlcAAFA2RpdgAGBXJhaXNlAAcFZ3VhcmQACARzd2FwAAkDdHdvAAoJBwEAQQALAQEKdQofACAAQQJIBH8gAAUgAEEBaxABIABBAmtBABEAAGoLCwkAIAAQAEEBagsHACAALQAACwYAQQFAAAsHABAFQQFqCwcAQQEgAG0LBgAgAAgACwwABn9BfxAAGUEJCwsIACMAIAAkAAsNACAARAAAAAAAAPg/Cw==",
  "base64",
);
// wat2wasm --enable-threads --enable-exceptions lib/shared-memory.wat
const bytesWithSharedMemory = Buffer.from(
  "AGFzbQEAAAABFgVgAX8AYAAAYAABf2ACf38AYAF/AX8CCgEBZQFtAgMBkAMDBwYAAQICAwQHKwYEd29yawAABHNwaW4AAQR3YWl0AAIEZ3JvdwADBGZpbGwABARsb2FkAAUKhwEGTAADQAJAA0BBAEEAQQH+SAIARQ0BQQBBAUJ//gECABoMAAsLQQRBBCgCAEEBajYCAEEAQQD+FwIAQQBBAf4AAgAaIABBAWsiAA0ACwsOAANAQQj+EAIARQ0ACwsMAEEIQQBCf/4BAgALBgBBAUAACw0AIAAgAUGAgAT8CwALBwAgAC0AAAs=",
  "base64",
);

const imports = {
  e: {
    f: x => {
      if (x < 0) throw new Error("host");
      return x * 2;
    },
  },
};
const instantiate = (m, i = imports) => new WebAssembly.Instance(m, i).exports;
const sharedMemory = () => new WebAssembly.Memory({ initial: 1, maximum: 400, shared: true });
const use = (x, i) => {
  for (let k = 0; k < 300; k++) {
    eq(x.fib(15), 610);
    eq(x.host(k + i), 2 * (k + i) + 1);
    eq(x.two(BigInt(k))[0], BigInt(k));
  }
  eq(x.tab.get(0)(10), 55);
};

await runInTurn({
  async "each thread compiles"() {
    await together(async i =>
      use(
        i % 3 === 0
          ? instantiate(new WebAssembly.Module(bytes))
          : (
              await (i % 3 === 1
                ? WebAssembly.instantiate(bytes, imports)
                : WebAssembly.instantiateStreaming(
                    new Response(bytes, { headers: { "content-type": "application/wasm" } }),
                    imports,
                  ))
            ).instance.exports,
        i,
      ),
    );
  },

  async "a module of a thread that has ended"() {
    const m = await on(() => WebAssembly.compile(bytes));
    await together(async i => use(i % 2 ? instantiate(m) : (await WebAssembly.instantiate(m, imports)).exports, i));
  },

  async "streaming"() {
    using sv = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      fetch: q =>
        new Response(Buffer.concat([bytes, Buffer.from(q.url.endsWith("bad") ? [99, 9] : [0, 2, 1, 65])]), {
          headers: { "content-type": "application/wasm" },
        }),
    });
    const ms = await together(async () => {
      eq(
        (await fails(() => WebAssembly.compileStreaming(fetch(sv.url + "bad")))) instanceof WebAssembly.CompileError,
        true,
      );
      return WebAssembly.compileStreaming(fetch(sv.url));
    });
    await together(i => use(instantiate(ms[i % 2]), i));
  },

  async "traps and exceptions"() {
    const m = new WebAssembly.Module(bytes),
      es = await together(async i => {
        const x = instantiate(m);
        let e;
        for (let k = 0; k < 20; k++) {
          eq((e = await fails(() => x.load(1e6))) instanceof WebAssembly.RuntimeError, true);
          await fails(() => x.div(0));
          if (k < 3) eq((await fails(x.deep)).name, "RangeError");
          eq((await fails(() => x.raise(i))).getArg(x.tag, 0), i);
          eq(x.guard(), 9);
        }
        eq((await fails(() => instantiate(m, { e: {} }))).name, "LinkError");
        return [e, await fails(() => x.raise(i)), x.tag];
      });
    Bun.gc(true);
    es.forEach(([e, t, tag], i) => {
      eq(typeof e.stack, "string");
      eq(t.getArg(tag, 0), i);
    });
  },

  async "memories grow"() {
    const m = new WebAssembly.Module(bytes),
      vs = await together(i => {
        const x = instantiate(m);
        for (let k = 1; k < 40; k++) {
          const old = x.mem.buffer;
          eq(k % 2 ? x.grow() : x.mem.grow(1), k);
          eq(old.byteLength, 0);
          new Uint8Array(x.mem.buffer)[k << 16] = i + k;
          eq(x.load(k << 16), i + k);
        }
        return new Uint8Array(x.mem.buffer);
      }, 16);
    Bun.gc(true);
    vs.forEach((v, i) => eq(v[39 << 16], i + 39));
  },

  async "others read a memory that grows"() {
    const m = new WebAssembly.Module(bytes),
      xs = range(12).map(() => instantiate(m)),
      x = xs[11],
      st = { v: new Uint8Array(x.mem.buffer).fill(5) },
      stop = counter(),
      p = together(async () => {
        while (!stop.get()) {
          const v = st.v;
          for (let k = 0; k < 65536; k += 64) eq(v[k] ?? 5, 5);
          Bun.hash(v);
          await Bun.sleep(0);
        }
      });
    for (let k = 0; k < 60; k++) {
      x.grow();
      st.v = new Uint8Array(x.mem.buffer);
      await Bun.sleep(1);
    }
    stop.add();
    await p;
  },

  async "an instance for each request"() {
    const m = new WebAssembly.Module(bytes);
    await together(async i => {
      for (let k = 0; k < 150; k++) eq(await on(() => instantiate(m).host(k)), 2 * k + 1);
    });
  },

  async "references to objects of other threads"() {
    const m = new WebAssembly.Module(bytes);
    await together(async i => {
      const x = instantiate(m);
      x.swap({ k: -1 });
      for (let k = 0; k < 30; k++) eq(x.swap(await on(() => (Bun.gc(k % 5 === 0), { k }))).k, k - 1);
    });
  },

  async "an import blocks"() {
    const m = new WebAssembly.Module(bytes),
      l = new Lock();
    let n = 0;
    await together(() => {
      const x = instantiate(m, {
        e: { f: k => l.hold(() => (n++, k % 20 ? k : new Thread(() => instantiate(m).fib(1) * k).join())) },
      });
      for (let k = 0; k < 100; k++) eq(x.host(k), k + 1);
    });
    eq(n, N * 100);
  },

  async "an import suspends"() {
    const m = new WebAssembly.Module(bytes);
    await together(async i => {
      const f = WebAssembly.promising(
        instantiate(m, {
          e: {
            f: new WebAssembly.Suspending(k =>
              on(() => {
                if (k < 0) throw 1;
                if (k === 5) Bun.gc(true);
                return k + i;
              }),
            ),
          },
        }).host,
      );
      await Promise.all(range(12).map(async k => eq(await f(k), k + i + 1)));
      await fails(() => f(-1));
    });
  },

  async "an import suspends for a promise of the main thread"() {
    const m = new WebAssembly.Module(bytes),
      up = counter(),
      cfg = until(() => up.get() === N)
        .then(() => Bun.sleep(20))
        .then(() => 4);
    await Promise.all(
      range(N).map(i =>
        on(async () => {
          using keepAlive = i % 2 ? setInterval(() => {}, 5) : null;
          eq(
            await WebAssembly.promising(
              instantiate(m, { e: { f: new WebAssembly.Suspending(() => (up.add(), cfg)) } }).host,
            )(0),
            5,
          );
        }),
      ),
    );
  },

  async "a mutex in shared memory"() {
    const m = new WebAssembly.Module(bytesWithSharedMemory),
      mem = sharedMemory();
    await together(() => instantiate(m, { e: { m: mem } }).work(2e4));
    eq(new Int32Array(mem.buffer)[1], N * 2e4);
  },

  async "shared memory grows"() {
    const m = new WebAssembly.Module(bytesWithSharedMemory),
      mem = sharedMemory();
    await together(i => {
      const x = instantiate(m, { e: { m: mem } });
      for (let k = 0; k < 30; k++) {
        const at = (k % 2 ? x.grow() : mem.grow(1)) << 16;
        x.fill(at, i + 1);
        eq(new Uint8Array(mem.buffer)[at + 65535], i + 1, "buffer covers my page");
        x.load(mem.buffer.byteLength - 1);
      }
    });
    eq(mem.buffer.byteLength >> 16, 1 + N * 30);
  },

  async "a collection while it spins or waits"() {
    const m = new WebAssembly.Module(bytesWithSharedMemory),
      mem = sharedMemory(),
      a = new Int32Array(mem.buffer),
      p = together(i => instantiate(m, { e: { m: mem } })[i % 2 ? "spin" : "wait"]());
    for (let k = 0; k < 5; k++) {
      await Bun.sleep(20);
      Bun.gc(true);
    }
    Atomics.store(a, 2, 1);
    Atomics.notify(a, 2);
    await p;
  },

  async "the instance of another thread"() {
    const m = new WebAssembly.Module(bytes),
      x = instantiate(m);
    await together(async () => {
      for (const f of [
        () => x.fib(3),
        () => x.mem.grow(1),
        () => x.tab.grow(1),
        () => instantiate(m, { e: { f: x.fib } }).host(3),
        () => {
          const y = instantiate(m);
          y.tab.set(0, x.fib);
          y.fib(5);
        },
      ])
        await refused(f);
    });
    use(x, 0);
  },
});
