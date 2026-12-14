import { cc, dlopen, JSCallback, read, type Pointer } from "bun:ffi";
import assert from "node:assert/strict";
import { once } from "node:events";
import { writeFileSync } from "node:fs";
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
};

if (import.meta.main) {
  await cases[process.argv[2]]();
  console.log("done");
}
