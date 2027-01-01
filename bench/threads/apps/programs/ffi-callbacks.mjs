// A C library on threads: callbacks, its own threads and mutex, thread-local state, blocking calls and deallocators.
import { CFunction, dlopen, JSCallback, ptr, read, toArrayBuffer, toBuffer } from "bun:ffi";
import { counter, fails, me, N, on, runInTurn, together, until } from "./lib/scenarios.mjs";
import { eq, range } from "./lib/shared.ts";

const type = (returns, ...args) => ({ returns, args });
const defs = {
  mix: type("f64", "i8", "u16", "i32", "i64", "f32", "f64", "i32", "i32", "i32", "i32"),
  big: type("u64", "u64"),
  name: type("cstring", "i32"),
  call: type("i32", "function", "i32"),
  locked: type("i32", "function", "i32"),
  emit: type("void", "function", "i32"),
  setLocal: type("void", "i32"),
  getLocal: type("i32"),
  fillSlowly: type("void", "ptr", "i32", "i32"),
  allocate: type("ptr", "i32", "i32"),
  deallocator: type("ptr"),
  countFreed: type("i32"),
  joinEvents: type("void", "ptr"),
  startEvents: type("ptr", "function", "i32", "i32"),
};
const open = () => dlopen("./lib/library.so", defs);
const library = await on(() => open().symbols);
const libc = dlopen("libc.so.6", {
  qsort: type("void", "ptr", "usize", "usize", "function"),
  pipe: type("i32", "ptr"),
  read: type("i32", "i32", "ptr", "usize"),
  write: type("i32", "i32", "ptr", "usize"),
  close: type("i32", "i32"),
  chdir: type("i32", "ptr"),
  __errno_location: type("ptr"),
}).symbols;
const basic = (library, i) => {
  for (let k = 0; k < 2000; k++) {
    eq(library.mix(-1, 2, k, 4n, 0.5, i, 1, 1, 1, 1), 9.5 + k + i);
    eq(library.big(2n ** 63n + BigInt(k)), 2n ** 63n + BigInt(k + 1));
    eq("" + library.name(i * 1e4 + k), "n" + (i * 1e4 + k));
  }
};

await runInTurn({
  async "each thread opens it"() {
    await together(i => {
      for (let r = 0; r < 3; r++) {
        const opened = open();
        basic(opened.symbols, i);
        opened.close();
      }
      return fails(() => dlopen("/nope" + i, defs)).then(e => eq(e.message.includes("/nope" + i), true));
    });
  },

  async "first calls overlap"() {
    const opened = open();
    await together(i => basic(opened.symbols, i));
    opened.close();
  },

  async "a callback of a thread that has ended"() {
    const cb = await on(() => new JSCallback(x => x * 2, type("i32", "i32")));
    Bun.gc(true);
    await together(i => eq(library.call(cb, i), i * 2 + 1));
    cb.close();
  },

  async "a callback for each thread"() {
    await together(i => {
      const cb = new JSCallback((a, b) => [read.i32(a) - read.i32(b), {}][0], type("i32", "ptr", "ptr")),
        v = Int32Array.from(range(3000), k => (k * 7919 + i) % 3000);
      libc.qsort(v, 3000, 4, cb);
      v.forEach((x, k) => eq(x, k));
      cb.close();
      Bun.gc(true);
    });
  },

  async "one callback for all"() {
    const cb = new JSCallback((a, b) => read.i32(a) - read.i32(b), type("i32", "ptr", "ptr"));
    await together(i => {
      const v = Int32Array.from(range(3000), k => (k * 7919 + i) % 3000);
      libc.qsort(v, 3000, 4, cb);
      v.forEach((x, k) => eq(x, k));
    });
    cb.close();
  },

  async "nested callbacks"() {
    await together(async i => {
      const id = me(),
        cb = new JSCallback(
          x => {
            eq(me(), id);
            if (x < 0) throw new Error("e" + i);
            if (!x) {
              Bun.gc(true);
              return new Thread(() => library.getLocal() * 0).join();
            }
            return library.call(cb, x - 1);
          },
          type("i32", "i32"),
        );
      eq(library.call(cb, 20), 21);
      eq((await fails(() => library.call(cb, -1))).message, "e" + i);
      eq(CFunction({ ptr: cb.ptr, ...type("i32", "i32") })(3), 3);
      cb.close();
    });
  },

  async "a collection under a C mutex"() {
    const log = [];
    await together(i => {
      const cb = new JSCallback(
        x => {
          log.push(range(200));
          if (x % 50 === 0) Bun.gc(true);
          return x;
        },
        type("i32", "i32"),
      );
      for (let k = 0; k < 100; k++) eq(library.locked(cb, k), k);
      cb.close();
    });
    eq(log.length, N * 100);
  },

  async "errno and thread-local state"() {
    const no = Buffer.from("/nope\0");
    await together(async i => {
      library.setLocal(i + 1);
      const p = libc.__errno_location();
      for (let k = 0; k < 100; k++) {
        i % 2 ? libc.close(-1) : libc.chdir(no);
        eq(read.i32(p), i % 2 ? 9 : 2, "errno");
        if (k % 10 === 0) await Bun.sleep(1);
        eq(libc.__errno_location(), p, "native thread");
        eq(library.getLocal(), i + 1, "tls");
      }
    });
  },

  async "more blocking calls than cores"() {
    const fd = new Int32Array(2);
    libc.pipe(fd);
    const p = together(() => {
      const b = new Uint8Array(1);
      eq(libc.read(fd[0], b, 1), 1);
      return b[0];
    }, 40);
    await Bun.sleep(30);
    Bun.gc(true);
    new ArrayBuffer(8).transfer();
    await on(() => libc.write(fd[1], new Uint8Array(40).fill(3), 40));
    eq((await p).join(""), "3".repeat(40));
    for (const end of fd) libc.close(end);
  },

  async "a collection during a call"() {
    await together(i => {
      for (let k = 0; k < 20; k++) {
        const b = new Uint8Array(k % 2 ? 64 : 1e5);
        if (!i) Bun.gc(true);
        library.fillSlowly(b, b.length, k);
        eq(b.at(-1), k);
        library.fillSlowly(new Uint8Array(5000), 5000, 1);
      }
    });
  },

  async "parts of one small array"() {
    for (let r = 0; r < 10; r++) {
      const b = new Uint8Array(N * 16);
      await together(i => library.fillSlowly(i ? (i % 2 ? ptr(b, i * 16) : b.subarray(i * 16)) : b, 16, i + 1));
      b.forEach((x, k) => eq(x, (k >> 4) + 1, "part"));
    }
  },

  async "deallocators"() {
    const before = library.countFreed();
    await together(() =>
      range(50).map(k => (k % 2 ? toBuffer : toArrayBuffer)(library.allocate(1000, k), 0, 1000, library.deallocator())),
    ).then(
      all => (
        Bun.gc(true),
        together(i => all[i].forEach((b, k) => eq(new Uint8Array(b)[999], k))).then(() => all.fill(0))
      ),
    );
    await until(() => (Bun.gc(true), library.countFreed() - before > N * 40), "freed");
  },

  async "a thread-safe callback"() {
    await together(async () => {
      let n = 0;
      const id = me(),
        cb = new JSCallback(
          x => {
            eq(me(), id);
            eq(x, ++n);
          },
          { ...type("void", "i32"), threadsafe: true },
        );
      const events = library.startEvents(cb, 500, 0);
      await until(() => n === 500);
      library.joinEvents(events);
      cb.close();
    });
  },

  async "a thread-safe callback of a thread that has ended"() {
    const all = counter(),
      cbs = await together(() => {
        let n = 0;
        const cb = new JSCallback(
          x => {
            eq(x, ++n, "order");
            all.add();
          },
          { ...type("void", "i32"), threadsafe: true },
        );
        return [cb, library.startEvents(cb, 200, 100)];
      });
    await until(() => all.get() === N * 200, "events");
    for (const [cb, events] of cbs) {
      library.joinEvents(events);
      cb.close();
    }
  },

  async "a thread-safe callback of the main thread"() {
    let n = 0;
    const cb = new JSCallback(
      x => {
        eq(me(), 0);
        n += x;
      },
      { ...type("void", "i32"), threadsafe: true },
    );
    await together(() => {
      for (let k = 0; k < 500; k++) library.emit(cb, 1);
    });
    await until(() => n === N * 500);
    cb.close();
  },
});
