// Bun's short cuts for compiled programs, and what it makes only when it is needed. Prints the name of the case if it has passed.
import { AsyncLocalStorage } from "node:async_hooks";
import { readFileSync, statSync } from "node:fs";
import { createServer } from "node:http";

function same(actual, expected) {
  if (!Object.is(actual, expected)) throw new Error(`expected ${String(expected)}, got ${String(actual)}`);
}

function onThreads(count, body) {
  const gate = { waiting: count };
  const run = index => {
    Atomics.sub(gate, "waiting", 1);
    Atomics.notify(gate, "waiting");
    for (let seen; (seen = Atomics.load(gate, "waiting"));) Atomics.wait(gate, "waiting", seen);
    return body(index);
  };
  return Promise.all(Array.from({ length: count }, (_, index) => new Thread(run, index).asyncJoin()));
}

// One thread calls `write` over and over for as long as another runs `read`.
function whileWriting(write, read) {
  const state = { isDone: false };
  return onThreads(2, async index => {
    try {
      if (index) await read();
      else for (let i = 0; !Atomics.load(state, "isDone"); i++) write(i);
    } finally {
      Atomics.store(state, "isDone", true);
    }
  });
}

function whileKeysChange(read) {
  const make = () => ({ one: "one", two: "two", three: "three" });
  const box = { source: make() };
  return whileWriting(
    i => {
      const source = (box.source = make());
      for (let k = i & 63; k--;) Atomics.load(box, "source");
      delete source.one;
      for (let k = i & 63; k--;) Atomics.load(box, "source");
      source.one = "one";
    },
    () => {
      for (let i = 0; i < 20_000; i++) {
        // What is remembered of a list of keys lasts until the next collection.
        if (!(i & 255)) Bun.gc(true);
        const entries = read(Atomics.load(box, "source"));
        same(entries.length >= 2, true);
        for (const [key, value] of entries) if (value !== "undefined") same(value, key);
      }
    },
  );
}

const cases = {
  cloneWhileKeysChange: () => whileKeysChange(source => Object.entries(structuredClone(source))),
  headersWhileKeysChange: () => whileKeysChange(source => [...new Headers(source)]),

  cloneWhileTablesGetObjects() {
    const object = { value: 1 };
    const keys = Array.from({ length: 30 }, (_, i) => i);
    const map = new Map(keys.map(key => [key, key]));
    const set = new Set(keys);
    return whileWriting(
      i => {
        map.set(0, i & 1 ? 0 : object);
        if (i & 1) set.delete(object);
        else set.add(object);
      },
      () => {
        for (let i = 0; i < 3000; i++) {
          same(structuredClone(map).get(0) === object, false);
          same(structuredClone(set).has(object), false);
        }
      },
    );
  },

  sortWhileBufferResizes() {
    const buffer = new ArrayBuffer(64, { maxByteLength: 64 });
    const view = new Float64Array(buffer);
    const compare = (a, b) => (same(/^(0|1|NaN){2}$/.test(`${a}${b}`), true), a - b);
    return whileWriting(
      i => {
        buffer.resize(i & 1 ? 64 : 24);
        view[0] = i & 2 ? NaN : 1;
      },
      () => {
        for (let i = 0; i < 20_000; i++) {
          const sorted = view.toSorted(compare);
          same(/^(0*1?|0*NaN0*)$/.test(sorted.join("")), true);
        }
      },
    );
  },

  async eachThreadHasItsOwnStore() {
    const storage = new AsyncLocalStorage();
    await onThreads(4, async index => {
      for (let i = 0; i < 500; i++) {
        await storage.run(index, async () => {
          await null;
          same(storage.getStore(), index);
        });
      }
    });
    same(storage.getStore(), undefined);
  },

  fileErrorsThatNobodySees: () =>
    onThreads(4, () => {
      const exists = read => {
        try {
          if (read) readFileSync("missing");
          else statSync("missing");
          return true;
        } catch {
          return false;
        }
      };
      for (let i = 0; i < 300; i++) {
        same(exists(i & 1), false);
        try {
          same(readFileSync("missing"), "no result");
        } catch (error) {
          same(error.code, "ENOENT");
        }
      }
    }),

  serversRememberNamesOfHeaders: () =>
    onThreads(3, async index => {
      const server = createServer((request, response) => response.end(JSON.stringify(request.headers)));
      await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
      for (let i = 0; i < 40; i++) {
        if (i % 9 === index) Bun.gc(true);
        const name = `x-name-${(i >> 2) % 6}`;
        const response = await fetch(`http://127.0.0.1:${server.address().port}`, { headers: { [name]: i + "" } });
        same((await response.json())[name], i + "");
      }
      server.closeAllConnections();
      server.close();
    }),

  async threadsAreFirstToAwaitAnImport() {
    const found = await onThreads(4, async () => {
      const os = await import("node:os");
      same(typeof os.tmpdir(), "string");
      return os;
    });
    same(new Set([...found, await import("node:os")]).size, 1);
  },

  threadsAreFirstToResolve: () =>
    onThreads(4, index => {
      try {
        same(Bun.resolveSync("./missing" + index, process.cwd()), "no result");
      } catch (error) {
        same(error.code, "ERR_MODULE_NOT_FOUND");
      }
    }),

  async threadsAreFirstToAskForTheLocale() {
    const ask = () => new Intl.Collator().resolvedOptions().locale + "a".localeCompare("B");
    same(new Set([...(await onThreads(4, ask)), ask()]).size, 1);
  },

  // Nothing catches these errors, so it ends with 1.
  printErrorsWhoseFramesChange() {
    const box = { error: null, isDone: false };
    const writer = new Thread(() => {
      Atomics.store(box, "error", new Error("shared"));
      Atomics.notify(box, "error");
      while (!Atomics.load(box, "isDone")) Error.captureStackTrace(Atomics.load(box, "error"));
    });
    Atomics.wait(box, "error", null);
    const target = new EventTarget();
    target.addEventListener("event", () => {
      throw Atomics.load(box, "error");
    });
    for (let i = 0; i < 500; i++) {
      Atomics.store(box, "error", new Error("shared"));
      target.dispatchEvent(new Event("event"));
    }
    Atomics.store(box, "isDone", true);
    writer.join();
  },
};

await cases[process.argv[2]]();
console.log(process.argv[2]);
