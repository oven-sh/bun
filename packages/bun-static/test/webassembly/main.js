// Runs the case that the first argument names. With a second one, the engine gets each object at the first chance.
import { randomFill } from "node:crypto";
import { openSync, readFileSync, readv } from "node:fs";
import { runInThisContext } from "node:vm";
import path from "./all.wasm" with { type: "file" };

const { Module, Instance, Memory, Table, Global, RuntimeError, LinkError, CompileError } = WebAssembly;
const bytes = readFileSync(path);
const [, , chosen, isMixed] = process.argv;
const { log } = console;
const describe = error => `${error.name}: ${error.message?.replace(/ \((evaluating|near) .*/s, "")}`;
function show(...steps) {
  for (const step of steps)
    try {
      log(step());
    } catch (error) {
      log(describe(error));
    }
}
function share(...objects) {
  for (const o of isMixed ? objects : [])
    try {
      Module.customSections(o, "");
    } catch {}
}
const importsWith = given => ({
  env: {
    back: x => x,
    many: (...all) => all,
    memory: new Memory({ initial: 1 }),
    table: new Table({ element: "anyfunc", initial: 4 }),
    counter: new Global({ value: "i32", mutable: true }),
    place: 0,
    ...given,
  },
});
function start(given) {
  const { exports } = new Instance(new Module(bytes), importsWith(given));
  return (share(...Object.values(exports)), exports);
}
/** With a custom section, so the build has not seen it. */
const unseen = () => new Module(Buffer.concat([bytes, Buffer.from([0, 2, 1, 120])]));
function collect() {
  for (let n = 0; n < 1e5; n++) globalThis.garbage = [n, { n }];
  Bun.gc(true);
}
const attributesOf = (o, key) => {
  const { get, set, value, ...rest } = Object.getOwnPropertyDescriptor(o, key);
  return [
    String(key),
    typeof get,
    typeof set,
    typeof value,
    value?.name,
    typeof value === "function" && value.length,
    JSON.stringify(rest),
  ].join();
};

const cases = {
  values() {
    const e = start();
    for (const x of [
      1.9,
      -1,
      2 ** 32 + 5,
      1e300,
      NaN,
      "7",
      true,
      null,
      undefined,
      [3],
      { valueOf: () => 4 },
      1n,
      Symbol(),
    ])
      show(() => e.call(x));
    const many = [-1, 2n ** 63n, 0.1, -0, "text", 7, -1n, NaN, 1e300, null, 2 ** 31, 0n, 1e40, 0.1, undefined];
    for (const f of [e.many, e.manyLast])
      log(
        f(...many, ...many)
          .map(String)
          .join(),
      );
    show(
      e.many,
      e.vector(),
      () => e.lanes(16),
      () => start({ many: () => [1] }).many(...many, ...many),
    );
    for (const x of [undefined, null, false, true, 0, -0, NaN, "", 1n, many, log])
      log(e.setThing(1, x), e.isNull(x), Object.is(e.thingAt(1), x), Object.is(e.things.get(1), x));
    log(e.count(2), e.long.value, +e.half, (e.long.value = "12"), e.count(1), e.long.value);
    show(
      () => (e.half.value = 1),
      () => (e.long.value = 1),
      () => new Global({ value: "f32" }, 0.1).value,
    );
  },
  traps() {
    const e = start({ back: n => (n ? e.call(n) : null.member) });
    for (const at of [65532, 65533, 2 ** 29, 2 ** 31, -1])
      show(
        () => e.load(at),
        () => e.store(at, 1),
        () => e.loadFar(at),
      );
    show(
      e.fail,
      () => e.divide(1, 0),
      () => e.divide(2 ** 31, -1),
      () => e.truncate(NaN),
      e.recurse,
      () => e.call(1),
    );
    e.table.set(2, e.fail);
    for (const at of [0, 1, 2, 4, -1])
      show(
        () => e.indirect(at, 16),
        () => e.thingAt(at),
        () => typeof e.functionAt(at),
      );
    for (const f of [e.fill, e.copy, e.init, e.drop, e.init])
      show(
        () => f(65533, 1, 3),
        () => f(65534, 1, 3),
        () => f(-1, 1, 2),
        () => f(0, -1, 2),
        () => f(1, 1, -1),
        () => e.load(65532),
      );
    for (const f of [e.call, e.fail])
      try {
        f(0);
      } catch (error) {
        log(error instanceof TypeError, error instanceof RuntimeError, Error.isError(error), e.load(16));
      }
  },
  memory() {
    const e = start({ back: n => e.memory.grow(n), memory: new Memory({ initial: 1, maximum: 100 }) });
    for (const grow of [e.grow, e.call, n => e.memory.grow(n)])
      for (const pages of [0, 1, 20, 100]) {
        const { buffer } = e.memory;
        const [words, view, text] = [new Int32Array(buffer), new DataView(buffer), Buffer.from(buffer, 16, 5)];
        (share(buffer, words), (words[words.length - 1] = pages));
        log(buffer === e.memory.buffer, e.load(buffer.byteLength - 4), `${text}`);
        show(
          () => grow(pages),
          () => view.getInt8(16),
        );
        collect();
        log(
          buffer.detached,
          buffer.byteLength,
          words.length,
          words[4],
          text.length,
          e.pages(),
          e.memory.buffer.byteLength,
        );
        (e.store(e.pages() * 65536 - 8, 9), log(new Int32Array(e.memory.buffer).at(-2)));
      }
    show(
      () => e.memory.buffer.transfer(),
      () => e.memory.grow(-1),
      () => new Memory({ initial: 0 }).buffer.byteLength,
    );
    const alone = new Uint8Array(start().memory.buffer, 16, 5);
    (collect(), log(new TextDecoder().decode(alone), alone.buffer.slice(16, 18).byteLength));
  },
  tables() {
    const [first, { things }] = [start(), start()];
    const { table } = first;
    const second = start({ table, place: 1, back: first.count });
    (first.store(0, 1), second.store(0, 20));
    for (const e of [first, second]) log(e.indirect(0, 0), e.indirect(1, 0), e.tail(0, 0), e.tail(1, 0));
    log(table.get(1) === second.load, second.functionAt(0) === first.load, second.back === first.count, second.call(5));
    log(table.grow(100, first.count), table.length, second.indirect(103, 1), first.initTable(2), first.indirect(3, 1));
    show(
      () => table.set(0, () => {}),
      () => first.setFunction(0, 1),
      () => table.get(104),
      () => first.initTable(103),
    );
    show(
      () => start({ place: 4 }),
      () => new Table({ element: "anyfunc", initial: 1, maximum: 1 }).grow(1),
    );
    log(things.grow(2), things.get(1), things.get(2));
    // As Emscripten's addFunction.
    const adapter = [
      0,
      97,
      115,
      109,
      1,
      0,
      0,
      0,
      1,
      ...[6, 1, 96, 1, 127, 1, 127],
      2,
      7,
      1,
      1,
      101,
      1,
      102,
      0,
      0,
      7,
      5,
      1,
      1,
      102,
      0,
      0,
    ];
    table.set(0, new Instance(new Module(Uint8Array.from(adapter)), { e: { f: x => x * 100 } }).exports.f);
    (collect(), log(first.indirect(0, 3), second.tail(0, 4)));
  },
  collections() {
    const e = start({ back: collect });
    for (let n = 0; n < 2000; n++) e.addThings({ text: `thing ${n}` }, 1);
    for (let n = 2; n < 2000; n++) if (n % 50) e.setThing(n, null);
    log(e.hold({ text: "only the code has it" }), e.thingAt(50), e.thingAt(2001));
    // An instance that is running leaves the only table that has it.
    const { table } = e;
    start({ table, back: () => ([0, 1, 2].forEach(at => table.set(at, null)), collect(), 7) }).initTable(1);
    log(e.indirect(1, 0));
  },
  // Several of them, one inside the other. They are from an earlier turn, so that no stale word on the stack holds them.
  async running() {
    const e = start({ table: new Table({ element: "anyfunc", initial: 16 }) });
    const { table } = e;
    const memories = Array.from({ length: 8 }, (_, n) => {
      const memory = new Memory({ initial: n + 1 });
      function back() {
        (table.set(2 * n, null), table.set(2 * n + 1, null));
        if (n) return (n % 2 ? e.tail : e.indirect)(2 * n - 2, 0);
        return (collect(), log(memories.filter(memory => memory.deref()).length));
      }
      start({ table, memory, back, place: 2 * n }).initTable(2 * n);
      return new WeakRef(memory);
    });
    await new Promise(setImmediate);
    log(e.indirect(14, 0));
  },
  async promises() {
    const [module, imports] = [await WebAssembly.compile(bytes), importsWith()];
    log(WebAssembly.validate(bytes), JSON.stringify([Module.imports(module), Module.exports(module)]));
    const { buffer } = new Uint8Array(bytes);
    for (const source of [bytes, buffer, new DataView(buffer), module]) {
      const promise = WebAssembly.instantiate(source, {
        get env() {
          return (log("read"), imports.env);
        },
      });
      log(imports.env.counter.value);
      const result = await promise;
      log(Object.keys(result), (result.instance ?? result).exports.count(0));
    }
    log(await WebAssembly.instantiate(module, importsWith({ place: 9 })).catch(describe));
    const response = type => new Response(bytes, { headers: type && { "content-type": type } });
    log((await WebAssembly.instantiateStreaming(response("application/wasm"), imports)).instance.exports.load(16));
    for (const last of [bytes.subarray(9), "text"]) {
      const body = new ReadableStream({ start: c => (c.enqueue(buffer.slice(0, 9)), c.enqueue(last), c.close()) });
      log(
        await WebAssembly.compileStreaming(
          new Response(body, { headers: { "content-type": "application/wasm" } }),
        ).then(String, describe),
      );
    }
    for (const type of ["Application/Wasm", "text/plain", undefined])
      log(
        await WebAssembly.compileStreaming(Promise.resolve(response(type))).then(String, error => error.code + error),
      );
  },
  targets() {
    for (const [C, ...args] of [
      [Memory, { initial: 1 }],
      [Memory, { initial: "1" }],
      [Table, { element: "anyfunc", initial: "1" }],
      [Global, { value: "externref" }],
      [Instance, unseen(), importsWith()],
      [Module, Buffer.from(bytes)],
    ]) {
      const get = () => (log(C.name), args[0].fill?.(0), C.prototype);
      const bound = () => function () {}.bind();
      for (const target of [new Proxy(bound(), { get }), Object.defineProperty(bound(), "prototype", { get }), bound()])
        show(() => (args[0].set?.(bytes), Object.getPrototypeOf(Reflect.construct(C, args, target)) === C.prototype));
    }
  },
  members() {
    for (const C of [Module, Instance, Memory, Table, Global, RuntimeError])
      for (const o of [C, C.prototype])
        log(
          Reflect.ownKeys(o)
            .map(key => attributesOf(o, key))
            .sort()
            .join("\n"),
        );
    class Own extends Instance {
      load = this.exports.load;
    }
    const own = new Own(new Module(bytes), importsWith());
    const { exports, load } = own;
    log(load(16), Object.isFrozen(exports), Object.getPrototypeOf(exports), Object.keys(exports).join(), `${load}`);
    log(Reflect.ownKeys(load).map(key => attributesOf(load, key)));
    for (const o of [own, exports.memory, exports.table, exports.long])
      log(`${o}`, Reflect.ownKeys(o), o.constructor.name);
    for (const E of [RuntimeError, LinkError, CompileError, class extends RuntimeError {}]) {
      const error = new E("message", { cause: 1 });
      log(`${error}`, error.cause, error instanceof E, error instanceof Error, Object.keys(error));
    }
  },
  literals() {
    const modules = [
      Buffer.from("AGFzbQEAAAABBQFgAAF/AwIBAAcFAQFmAAAKBgEEAEEBCw==", "base64"),
      Buffer.from("0061736d010000000105016000017f03020100070501016600000a0601040041020b", "hex"),
      Buffer.from(
        "\0asm\x01\0\0\0\x01\x05\x01`\0\x01\x7f\x03\x02\x01\0\x07\x05\x01\x01f\0\0\n\x06\x01\x04\0A\x03\v",
        "latin1",
      ),
      Uint8Array.of(
        0,
        97,
        115,
        109,
        1,
        0,
        0,
        0,
        1,
        5,
        1,
        96,
        0,
        1,
        127,
        3,
        2,
        1,
        0,
        7,
        5,
        1,
        1,
        102,
        0,
        0,
        10,
        6,
        1,
        4,
        0,
        65,
        4,
        11,
      ),
    ];
    log(modules.map(bytes => new Instance(new Module(bytes)).exports.f()));
    log(new Instance(new Module(Uint8Array.of(0x0, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00))) instanceof Instance);
  },
  garbage() {
    let most = 0;
    for (let n = 0; n < 6000; n++) {
      const e = start();
      (e.grow(3), new Uint8Array(e.memory.buffer).fill(1));
      if (n % 100 === 0) most = Math.max(most, process.memoryUsage.rss());
    }
    log(most);
  },
  replaced() {
    let most = 0;
    function back() {
      // Each puts a function where the one before has its own.
      for (let n = 0; n < 6000; n++) {
        start({ table, memory: new Memory({ initial: 4 }) }).fill(0, 1, 4 * 65536);
        if (n % 100 === 0) most = Math.max(most, process.memoryUsage.rss());
      }
    }
    const { table, call } = start({ back });
    (call(0), log(most));
  },
  untouched() {
    for (let n = 0; n < 1000; n++) new Uint8Array(start({ memory: new Memory({ initial: 256 }) }).memory.buffer)[0] = 1;
  },
  async pending() {
    const { memory } = start();
    const at = offset => new Uint8Array(memory.buffer, offset, 20);
    const writes = [
      done => readv(openSync(process.execPath), [at(100), at(200)], 0, done),
      done => randomFill(at(300), done),
    ];
    for (const write of writes) log(await new Promise(done => (write(done), memory.grow(1))));
    log(at(100).slice(0, 4), at(200).some(Boolean), at(300).some(Boolean));
  },
  async refusals() {
    const instance = new Instance(new Module(bytes), importsWith());
    const { memory, back } = instance.exports;
    // It does not convert.
    log([back.name, back.length, back("text")]);
    const view = new Uint8Array(memory.buffer);
    const stream = new ReadableStream({ type: "bytes", start: c => show(() => c.enqueue(view)) });
    log(await stream.getReader({ mode: "byob" }).read(view).catch(describe));
    show(() => structuredClone(instance));
  },

  // These need the engine.

  // Native code trusts the records, so the program must not get hold of one.
  records() {
    const [module, global, { map }] = [new Module(bytes), new Global({ value: "i32" }), Array.prototype];
    const seen = [];
    Array.prototype.map = function (...given) {
      return (seen.push("description"), map.apply(this, given));
    };
    const lists = [Module.imports(module), Module.exports(module)];
    Array.prototype.map = map;
    Object.defineProperty(Object.prototype, "real", { configurable: true, set: () => seen.push("global") });
    show(() => Module.customSections(global, ""));
    delete Object.prototype.real;
    log(seen, lists);
  },
  sharedGarbage() {
    const [module, before] = [unseen(), process.memoryUsage.rss()];
    let most = 0;
    for (let n = 0; n < 200; n++) {
      new Instance(module, importsWith({ memory: new Memory({ initial: 256 }) })).exports.fill(0, 1, 8e6);
      most = Math.max(most, process.memoryUsage.rss());
    }
    log(most - before);
  },
  // Their buffers would take all addresses of the heap.
  crowd() {
    const all = Array.from({ length: 270 }, () => start({ memory: new Memory({ initial: 256 }) }));
    const views = all.map(e => new Int32Array(e.memory.buffer));
    log(Array.from({ length: 2e6 }, (_, n) => [n, n]).length);
    log(all.every((e, n) => ((views[n][1] = n), e.load(4) === n)));
    (all.splice(0, 200), views.splice(0, 200), collect());
    log(all.every((e, n) => e.memory.buffer === views[n].buffer));
  },
  async changes() {
    // The engine gets the table after our instance has read its imports, and before it exists.
    const imports = importsWith({ back: x => x + 100 });
    const both = await Promise.all(
      [new Module(bytes), unseen()].map(module => WebAssembly.instantiate(module, imports)),
    );
    const [ours, theirs] = both.map(instance => instance.exports);
    for (const f of [theirs.load, theirs.back, theirs.importedMany, theirs.back, null])
      (ours.table.set(1, f), show(() => ours.indirect(1, 16)));
    const { things } = ours;
    things.set(0, things);
    log(theirs.hold(things) === things, ours.thingAt(0) === things);
    // Each may get the address of the one before.
    for (const make of [n => ({ n }), n => "text " + n, n => 2n ** 70n + BigInt(n)])
      for (let n = 0; n < 5; n++) (things.set(1, make(n)), log(ours.thingAt(1)), things.set(1, null), Bun.gc(true));
  },
  async scripts() {
    const { memory, load, loop } = start();
    const read = runInThisContext("(fd, view, done) => process.getBuiltinModule('fs').read(fd, view, 0, 4, 0, done)");
    const [fd, view] = [openSync(process.execPath), new Uint8Array(memory.buffer, 100)];
    log(await new Promise(done => (read(fd, view, done), memory.grow(50), memory.buffer, collect())), load(100));
    show(() => runInThisContext(((globalThis.loop = loop), "loop()"), { timeout: 20 }));
  },
  async mistakes() {
    const [module, { fail }] = [new Module(bytes), start()];
    const wrong = [
      { back: 1 },
      { back: fail },
      { memory: new Memory({ initial: 0 }) },
      { table: {} },
      { counter: 1 },
      { place: 1n },
    ];
    for (const given of wrong)
      show(
        () =>
          new Instance(module, {
            get env() {
              return (log("read"), importsWith(given).env);
            },
          }),
      );
    for (const imports of [undefined, 1, {}]) log(await WebAssembly.instantiate(bytes, imports).catch(describe));
    for (const C of [Module, Instance, Memory, Table, Global])
      show(
        C,
        () => new C(),
        () => new C({ initial: 2, maximum: 1 }),
      );
    show(
      () => Memory.prototype.buffer,
      () => Table.prototype.get(0),
      () => Global.prototype.value,
      () => Instance.prototype.exports,
    );
    const cut = bytes.subarray(0, -1);
    log(WebAssembly.validate(cut), await WebAssembly.compile(cut).catch(error => error instanceof CompileError));
  },
  unseen() {
    const imports = importsWith({ back: n => theirs.grow(n) });
    const ours = start(imports.env);
    const words = new Int32Array(ours.memory.buffer);
    const theirs = new Instance(unseen(), { env: { ...imports.env, back: ours.grow, place: 1 } }).exports;
    words[0] = 3;
    log(
      theirs.load(0),
      theirs.store(4, 5),
      words[1],
      ours.count(1),
      theirs.count(1),
      ours.indirect(1, 4),
      theirs.indirect(0, 4),
    );
    log(
      theirs.memory === ours.memory,
      theirs.table === ours.table,
      theirs.back === ours.grow,
      ours.functionAt(1) === theirs.load,
    );
    for (const e of [ours, theirs])
      for (const grow of [e.call, e.grow]) {
        const { buffer } = e.memory;
        (grow(2), e.store(e.pages() * 65536 - 4, 8), collect());
        log(buffer.detached, ours.pages(), theirs.load(e.pages() * 65536 - 4), new Int32Array(e.memory.buffer).at(-1));
        show(
          () => ours.indirect(1, -1),
          () => theirs.indirect(0, -1),
        );
      }
    (theirs.initTable(2), log(ours.indirect(3, 1)));
    // This memory is only the engine's from now on.
    const { load, store, grow } = new Instance(unseen(), importsWith()).exports;
    (collect(), Bun.gc(true), collect());
    show(
      () => (grow(2), store(70000, 4), load(70000)),
      () => load(2 ** 20),
    );
  },
  async others() {
    const instance = new Instance(new Module(bytes), importsWith());
    const { memory, table, long, load, store } = instance.exports;
    log(memory, table, long, new Module(bytes));
    log(new Instance(structuredClone(new Module(bytes)), importsWith()).exports.load(16));
    show(() => structuredClone(memory.buffer, { transfer: [memory.buffer] }));
    const response = new Response(bytes, { headers: { "content-type": "application/wasm" } });
    log((await WebAssembly.instantiateStreaming(response, importsWith({ memory }))).instance.exports.load(16));
    const resizable = new Memory({ initial: 1, maximum: 3 });
    log(resizable.toResizableBuffer().maxByteLength, start({ memory: resizable }).grow(1), resizable.buffer.byteLength);
    // More than a static array can have.
    (memory.grow(20000), store(2 ** 30, 6), log(new Int32Array(memory.buffer)[2 ** 28]));
  },
};
await cases[chosen]();
