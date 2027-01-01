import { cc, dlopen, JSCallback, ptr, read, toArrayBuffer, toBuffer, type Pointer } from "bun:ffi";
import assert from "node:assert/strict";
import { randomFill } from "node:crypto";
import { once } from "node:events";
import { openSync, readFileSync, read as readInto, readv, writeFileSync } from "node:fs";
import { open } from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";
import { Worker } from "node:worker_threads";

function inParallel<T>(count: number, fn: (index: number) => T): T[] {
  const gate = { waiting: count };
  const threads = Array.from(
    { length: count },
    (_, index) =>
      new Thread(() => {
        if (Atomics.sub(gate, "waiting", 1) === 1) Atomics.notify(gate, "waiting");
        for (let waiting; (waiting = Atomics.load(gate, "waiting"));) Atomics.wait(gate, "waiting", waiting);
        return fn(index);
      }),
  );
  return threads.map(thread => thread.join());
}

// Returns the bytes of the memory where the view was.
async function fillWhileOwnerGrows(fill: (view: Uint8Array, callback: (error: Error | null) => void) => void) {
  // Only the first few memories keep their address when they grow.
  const memories = Array.from({ length: 10 }, () => new WebAssembly.Memory({ initial: 17 }));
  const results: Buffer[] = [];
  for (const memory of [memories[0], memories[9]]) {
    const view = new Uint8Array(memory.buffer, 8, 1 << 20);
    const state = { step: "new" };
    const thread = new Thread(() => {
      const { promise, resolve } = Promise.withResolvers();
      fill(view, resolve);
      Atomics.store(state, "step", "started");
      while (Atomics.load(state, "step") !== "grown");
      return promise.finally(() => Atomics.store(state, "step", "filled"));
    });
    while (Atomics.load(state, "step") !== "started");
    memory.grow(1);
    Atomics.store(state, "step", "grown");
    // It has no buffer now, and moves while the thread copies into it.
    for (let i = 0; i < 50 && Atomics.load(state, "step") !== "filled"; i++) memory.grow(1);
    assert.ifError(await thread.asyncJoin());
    const bytes = Buffer.from(memory.buffer);
    assert.deepEqual([bytes[7], bytes[8 + (1 << 20)]], [0, 0]);
    results.push(bytes.subarray(8, 8 + (1 << 20)));
  }
  return results;
}

// For a Thread that the main thread waits for in a loop or in C, where it would never see an error.
function threadOrExit<T>(run: () => T) {
  return new Thread(() => {
    try {
      return run();
    } catch (error) {
      console.error(error);
      process.kill(process.pid, "SIGKILL");
    }
  });
}

function resultLibrary() {
  writeFileSync(
    "result.c",
    `char* pass_on(char* (*get)(void), volatile int* step) {
       char* bytes = get();
       for (*step = 1; *step == 1;) {}
       return bytes;
     }
     char* past_result(char* (*get)(void)) { return get() + 1; }
     long long first_word(void* get, int* step) { return *(long long*)pass_on(get, step); }
     static void count(int* bytes) { ++*bytes; }
     void* counter(void) { return count; }`,
  );
  const args = ["function", "ptr"] as const;
  const symbols = {
    pass_on: { args, returns: "cstring" },
    past_result: { args: ["function"], returns: "cstring" },
    first_word: { args, returns: "i64" },
    counter: { returns: "ptr" },
  } as const;
  return cc({ source: "result.c", symbols }).symbols as any;
}

// Detaches the view after a callback on another thread has returned it, and before the native function goes on.
async function detachResult(nativeFunction: Function, view: Uint8Array, meanwhile: () => unknown) {
  const step = new Int32Array(1);
  using callback = new JSCallback(() => view, { returns: "ptr" });
  const thread = threadOrExit(() => nativeFunction(callback, step));
  while (!Atomics.load(step, 0)) {}
  try {
    (view.buffer as ArrayBuffer).transfer(0);
    assert.equal(view.length, 0);
    await meanwhile();
  } finally {
    Atomics.store(step, 0, 2);
  }
  return thread.join();
}

const text = Buffer.alloc(3000, "é").toString();
const fileOf = (name: string) => (writeFileSync(name, Buffer.alloc(3000)), name);

// One for each kind of destructor.
const makersOfBytes: Record<string, () => ArrayBuffer | Uint8Array | Promise<ArrayBuffer | Uint8Array>> = {
  "new ArrayBuffer()": () => new ArrayBuffer(3000),
  "Buffer.from()": () => Buffer.from(text),
  "bytes() of a file": () => Bun.file(fileOf("bytes")).bytes(),
  "arrayBuffer() of a file": () => Bun.file(fileOf("bytes")).arrayBuffer(),
  "Bun.mmap()": () => Bun.mmap(fileOf(crypto.randomUUID())),
  "a body that is a Blob": () => new Response(new URLSearchParams({ name: text.slice(0, 500) })).arrayBuffer(),
  "a large Blob": () => new Blob([new Uint8Array(1 << 23)]).bytes(),
  "node:sqlite": () => {
    using database = new DatabaseSync(":memory:");
    return (database.exec("create table t(a)"), database.serialize());
  },
  "a heap snapshot": () => Bun.generateHeapSnapshot("v8", "arraybuffer"),
};

export const cases: Record<string, () => unknown> = {
  "views of one Buffer share its bytes and its ArrayBuffer"() {
    for (const size of [16, 4096]) {
      let buffers = Array.from({ length: 100 }, () => Buffer.alloc(size));
      const views = inParallel(4, thread =>
        buffers.map(buffer => buffer.subarray(thread, thread + 1).fill(thread + 1)),
      );
      buffers = [];
      for (let round = 0; round < 2; round++) {
        Bun.gc(true);
        // These get the bytes if the views have not kept them.
        for (let i = 0; i < 2000; i++) Buffer.alloc(size, 0xff);
        const [first, ...others] = inParallel(4, thread => views[thread].map(view => view.buffer));
        first.forEach((arrayBuffer, i) => {
          assert.equal(Buffer.from(arrayBuffer, 0, 4).toString("hex"), "01020304");
          for (const other of others) assert.equal(other[i], arrayBuffer);
        });
      }
    }
  },

  async "a pending fs.read() pins a view whose ArrayBuffer another thread makes"() {
    writeFileSync("contents", "abcd");
    await using file = await open("contents");
    async function readAndTransfer() {
      const view = new Uint8Array(1 << 16);
      const read = new Promise(resolve => readInto(file.fd, view, 0, 4, 0, resolve));
      new Thread(() => view.buffer.transfer()).join();
      assert.equal(view.buffer.detached, false);
      assert.ifError(await read);
      assert.equal(Buffer.from(view.buffer, 0, 4).toString(), "abcd");
      await new Promise(resolve => setImmediate(resolve));
      view.buffer.transfer();
      assert.equal(view.buffer.detached, true);
    }
    await readAndTransfer();
    await new Thread(readAndTransfer).asyncJoin();
  },

  "one structuredClone wins a transfer"() {
    for (let i = 0; i < 10; i++) {
      const { buffer } = new Uint8Array(i & 1 ? 8 : 8000).fill(7);
      const results = inParallel(3, () => {
        try {
          return new Uint8Array(structuredClone(buffer, { transfer: [buffer] }))[7];
        } catch (error) {
          return (error as Error).name;
        }
      });
      assert.deepEqual(results.sort(), [7, "DataCloneError", "DataCloneError"]);
    }
  },

  async "a small buffer outlives the Worker that transferred it"() {
    const worker = new Worker(
      `const { buffer } = new Thread(() => Uint8Array.of(1, 2, 3)).join();
       require("worker_threads").parentPort.postMessage(buffer, [buffer]);`,
      { eval: true },
    );
    const [[buffer]] = await Promise.all([once(worker, "message"), once(worker, "exit")]);
    assert.deepEqual([...new Uint8Array(buffer)], [1, 2, 3]);
  },

  "Atomics.waitAsync keeps its thread alive and settles there"() {
    const cells = new Int32Array(new SharedArrayBuffer(4));
    for (const timeout of [Infinity, 1e7, 1]) {
      let outcome;
      const thread = new Thread(async () => {
        outcome = [await Atomics.waitAsync(cells, 0, 0, timeout).value, Thread.current.id];
      });
      while (timeout > 1 && !Atomics.notify(cells, 0)) {}
      thread.join();
      assert.deepEqual(outcome, [timeout > 1 ? "ok" : "timed-out", thread.id]);
    }
  },

  async "fs.read() and fs.readv() fill another thread's WebAssembly.Memory that grows meanwhile"() {
    const contents = Buffer.alloc(1 << 20, "abcdefg");
    writeFileSync("contents", contents);
    const fd = openSync("contents", "r");
    const results = [
      ...(await fillWhileOwnerGrows((view, callback) => readInto(fd, view, 0, view.length, 0, callback))),
      ...(await fillWhileOwnerGrows((view, callback) => readv(fd, [view], 0, callback))),
    ];
    assert.deepEqual(
      results.map(bytes => bytes.equals(contents)),
      [true, true, true, true],
    );
  },

  async "crypto.randomFill() fills another thread's WebAssembly.Memory that grows meanwhile"() {
    for (const bytes of await fillWhileOwnerGrows(randomFill)) assert.equal(bytes.indexOf(Buffer.alloc(16)), -1);
  },

  async "each thread instantiates WebAssembly for itself"() {
    // (module (func (export "answer") (result i32) (i32.const 42)))
    const bytes = Buffer.from("0061736d010000000105016000017f03020100070a0106616e7377657200000a06010400412a0b", "hex");
    const answerOf = (instance: WebAssembly.Instance) => (instance.exports.answer as () => number)();
    const { module, instance } = await WebAssembly.instantiate(bytes);
    const answers = inParallel(3, async () => {
      assert.throws(() => answerOf(instance), ConcurrentAccessError);
      const response = new Response(bytes, { headers: { "content-type": "application/wasm" } });
      const streamed = await WebAssembly.instantiateStreaming(response);
      return answerOf(streamed.instance) + answerOf(await WebAssembly.instantiate(module));
    });
    assert.deepEqual(await Promise.all(answers), [84, 84, 84]);
  },

  "a thread stays for the WebAssembly that it streams"() {
    // (module (import "e" "m" (memory 1)) (func))
    const bytes = Buffer.from("0061736d010000000104016000000208010165016d020001030201000a040102000b", "hex");
    const instantiate = (body: BodyInit) =>
      WebAssembly.instantiateStreaming(new Response(body, { headers: { "content-type": "application/wasm" } }), {
        e: { m: new WebAssembly.Memory({ initial: 1 }) },
      });
    const outcomeAtEnd = (body: () => BodyInit) =>
      Bun.peek(
        new Thread(() =>
          instantiate(body()).then(
            () => "ok",
            error => error.name,
          ),
        ).join(),
      );
    const failing = () => new ReadableStream({ pull: controller => controller.error(new RangeError()) });
    for (let round = 0; round < 20; round++) {
      const outcomes = [() => bytes, () => bytes.subarray(0, -1), failing].map(outcomeAtEnd);
      assert.deepEqual(outcomes, ["ok", "CompileError", "RangeError"]);
    }
  },

  "ffi: a callback runs on the thread that calls into C"() {
    const { qsort } = dlopen(process.env.LIBC!, { qsort: { args: ["ptr", "usize", "usize", "function"] } }).symbols;
    const direction = new ThreadLocal<number>();
    const compare = new JSCallback((a: Pointer, b: Pointer) => (read.i32(a) - read.i32(b)) * direction.value!, {
      args: ["ptr", "ptr"],
      returns: "i32",
    });
    inParallel(4, thread => {
      direction.value = thread & 1 ? -1 : 1;
      const numbers = Int32Array.from({ length: 1009 }, (_, i) => (i * 31) % 1009);
      qsort(numbers, numbers.length, 4, compare);
      assert(numbers.every((value, i) => value === (thread & 1 ? 1008 - i : i)));
    });
    compare.close();
  },

  "ffi: a call that blocks does not hold up other threads"() {
    const io = { args: ["i32", "ptr", "usize"], returns: "i32" } as const;
    const libc = dlopen(process.env.LIBC!, { pipe: { args: ["ptr"], returns: "i32" }, read: io, write: io }).symbols;
    const fds = new Int32Array(2);
    assert.equal(libc.pipe(fds), 0);
    const bytes = new Uint8Array(1 << 21).fill(9);
    const writer = new Thread(() => libc.write(fds[1], bytes, bytes.length));
    const chunk = new Uint8Array(1 << 16);
    let total = libc.read(fds[0], chunk, 1);
    bytes.buffer.transfer(0);
    Bun.gc(true);
    while (total < 1 << 21) total += libc.read(fds[0], chunk, chunk.length);
    assert.deepEqual([writer.join(), chunk[0]], [total, 9]);
  },

  "ffi: close() leaves compiled C in place for another thread"() {
    writeFileSync("spin.c", "int spin(volatile int* flag) { *flag = 1; while (*flag == 1) {} return 5; }");
    const library = cc({ source: "spin.c", symbols: { spin: { args: ["ptr"], returns: "i32" } } });
    const flag = new Int32Array(1);
    const thread = new Thread(library.symbols.spin, flag);
    while (!Atomics.load(flag, 0)) {}
    library.close();
    Atomics.store(flag, 0, 2);
    assert.equal(thread.join(), 5);
  },

  "ffi: compiled C gets no pointer into a buffer that is detached while its first BigInt is converted"() {
    writeFileSync(
      "wait.c",
      "_Bool has_pointer(void* p, volatile int* step, long long n) { while (*step != n) {} return p; }",
    );
    const symbols = { has_pointer: { args: ["ptr", "ptr", "i64"], returns: "bool" } } as const;
    const { has_pointer } = cc({ source: "wait.c", symbols }).symbols;
    const buffer = new ArrayBuffer(4096);
    const [bytes, large] = [new Uint8Array(buffer), new Uint8Array(1 << 26)];
    const step = new Int32Array(new SharedArrayBuffer(4));
    const fill = large.fill.bind(large, 1);
    const thread = new Thread(() => {
      new ArrayBuffer(1).transfer(0);
      Atomics.store(step, 0, 1);
      while (Atomics.load(step, 0) !== 2) {}
      buffer.transfer(0);
      Atomics.store(step, 0, 3);
    });
    while (Atomics.load(step, 0) !== 1) {}
    Atomics.store(step, 0, 2);
    // Nothing polls from here to the conversion, so transfer() is waiting for this thread by then.
    fill();
    const hasPointer = has_pointer(bytes, step, 3n);
    thread.join();
    assert.equal(hasPointer, !buffer.detached);
  },

  "ffi: a cstring that compiled C returns is read before another thread can free the argument that it points into"() {
    writeFileSync(
      "same.c",
      `char* same(char* p, volatile int* step) {
         if (step) for (*step = 2; *step == 2;) {}
         for (volatile int i = 0; i < 100000; i++) {}
         return p;
       }
       // It holds up a resize, so it cannot wait for one.
       int usleep(unsigned);
       char* with_env(void* env, char* p, volatile int* step) {
         *step = 2;
         usleep(1000);
         return p;
       }`,
    );
    const { same, with_env } = cc({
      source: "same.c",
      symbols: {
        same: { args: ["ptr", "ptr"], returns: "cstring" },
        with_env: { args: ["napi_env", "ptr", "ptr"], returns: "cstring" },
      },
    }).symbols as any;
    const results = [null, Buffer.from("\0"), Buffer.from("é\0")].map(it => same(it, null));
    assert.deepEqual(results, [null, "", "é"]);
    assert.deepEqual([same.name, same.native(1234, null), same.ptr], ["same (same.c)", 1234, same.native.ptr]);
    assert.throws(() => same({}, null), TypeError);
    for (const receiver of [true, Symbol(), same, same.native])
      assert.equal(same.native.call(receiver, 1234, null), 1234);
    Object.setPrototypeOf(same.native, null);

    for (let i = 0; i < 60; i++) {
      const view = new Uint8Array(new ArrayBuffer(4, { maxByteLength: 4 })).fill(65, 0, 3);
      const step = new Int32Array(1);
      const thread = threadOrExit(() => {
        for (Atomics.store(step, 0, 1); Atomics.load(step, 0) === 1;) {}
        // Shrinking unmaps the bytes unless they are pinned.
        do view.buffer.resize(view.length ? 0 : 4);
        while (Atomics.compareExchange(step, 0, 2, 3) !== 4);
      });
      while (!Atomics.load(step, 0)) {}
      const result = i % 4 ? same(view, step) : with_env(null, view, step);
      Atomics.store(step, 0, 4);
      assert.match(result, /^(AAA)?$/);
      thread.join();
    }
  },

  "ffi: a cstring that compiled C returns outlasts the WebAssembly.Memory that it points into"() {
    writeFileSync("wait.c", "char* same(char* p, volatile int* step) { for (*step = 2; *step == 2;) {} return p; }");
    const { same } = cc({ source: "wait.c", symbols: { same: { args: ["ptr", "ptr"], returns: "cstring" } } }).symbols;
    const step = new Int32Array(1);
    let view!: Uint8Array;
    function growDuringCall() {
      const memory = new WebAssembly.Memory({ initial: 1, maximum: 3 });
      const address = ptr(memory.buffer);
      memory.grow(1);
      assert.equal(ptr(memory.buffer), address);
      view = new Uint8Array(memory.buffer).fill(65, 0, 3);
      for (Atomics.store(step, 0, 1); Atomics.load(step, 0) === 1;) {}
      memory.grow(1);
    }
    const owner = threadOrExit(
      () => (growDuringCall(), void setImmediate(() => (Bun.gc(true), Atomics.store(step, 0, 3)))),
    );
    while (!Atomics.load(step, 0)) {}
    assert.equal(same(view, step), "AAA");
    owner.join();
  },

  async "ffi: a mapping goes at once when it is detached, or else with the call whose callback has returned it"() {
    const isMapped = (name: string) => readFileSync("/proc/self/maps", "latin1").includes(name);
    const [unused, result] = ["unused.bin", "result.bin"].map(name => Bun.mmap(fileOf(name)));
    await detachResult(resultLibrary().first_word, result, () => {
      unused.buffer.transfer(0);
      assert.deepEqual([isMapped("unused.bin"), isMapped("result.bin")], [false, true]);
    });
    assert.equal(isMapped("result.bin"), false);
  },

  async "ffi: the deallocator of a callback's result does not wait for the call"() {
    const { first_word, counter } = resultLibrary();
    for (const wrap of [toArrayBuffer, toBuffer] as Function[]) {
      const calls = new Int32Array(new ArrayBuffer(8));
      const bytes = wrap(ptr(calls), 0, 8, counter());
      await detachResult(first_word, new Uint8Array(bytes.buffer ?? bytes), () => assert.equal(calls[0], 1));
      assert.equal(calls[0], 1);
    }
  },

  async "ffi: a cstring that compiled C returns can point into a callback's result that has been detached"() {
    const { pass_on, past_result } = resultLibrary();
    const view = Bun.mmap(fileOf("text")).fill(65, 0, 3);
    assert.equal(await detachResult(pass_on, view, () => {}), "AAA");
    using throwing = new JSCallback(() => assert.fail("no result"), { returns: "ptr" });
    assert.throws(() => past_result(throwing), /no result/);
  },

  "ffi: compiled C does not get the ptr property of an object that is restricted to another thread"() {
    writeFileSync("same.c", "void* same(void* p) { return p; }");
    const { same } = cc({ source: "same.c", symbols: { same: { args: ["ptr"], returns: "ptr" } } }).symbols;
    const handle: any = Thread.restrict({ ptr: 1234 });
    assert.equal(same(handle), 1234);
    assert.throws(() => new Thread(same, handle).join(), { name: "ConcurrentAccessError" });
    assert.equal(new Thread(same, { ptr: 1234 } as any).join(), 1234);
  },
};

for (const [name, make] of Object.entries(makersOfBytes)) {
  cases[`ffi: a callback's result from ${name} outlasts a transfer on another thread`] = async () => {
    const { first_word } = resultLibrary();
    const filled = async (byte: number) => {
      const bytes = await make();
      return (bytes instanceof ArrayBuffer ? new Uint8Array(bytes) : bytes).fill(byte, 0, 8);
    };
    const view = await filled(1);
    const [address, length] = [ptr(view), view.length];
    const word = await detachResult(first_word, view, async () => {
      // AddressSanitizer checks this copy, but not compiled C. Without it, only a block that is reused shows a free.
      toArrayBuffer(address, 0, 8).slice();
      for (let made = 0; made < 1 << 18; made += length) await filled(2);
    });
    assert.equal(word, 0x0101010101010101n);
  };
}

if (import.meta.main) {
  await cases[process.argv[2]]();
  console.log("done");
}
