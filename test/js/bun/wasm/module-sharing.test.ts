import { wasmModuleSharing } from "bun:internal-for-testing";
import { expect, test } from "bun:test";
import { bunEnv, bunExe, isASAN, isDebug, tempDir } from "harness";
import vm from "node:vm";

// JavaScriptCore gives the same native module, and the code that its JIT tiers compiled for it, to everyone who
// compiles the same bytes while that native module is alive (BUN_JSC_useWasmModuleSharing). The first time the
// process sees some bytes it keeps nothing of them. From the second time on the native module can tell its bytes and
// the next caller finds it. The sharing is per process, so every test here has bytes of its own (another export name).
//
// Under `bun test --isolate` and `--parallel`, which CI runs this file with once it is merged, a native module is
// shared from its first compile and the ones that were used last are kept alive (test/cli/test/isolation.test.ts).

// False where WebAssembly has no JIT tier: there is no compiled code to share.
const { enabled } = wasmModuleSharing()!;

const leb = (n: number) => {
  const bytes: number[] = [];
  do {
    bytes.push((n & 0x7f) | (n > 0x7f ? 0x80 : 0));
    n >>>= 7;
  } while (n);
  return bytes;
};
const section = (id: number, body: number[]) => [id, ...leb(body.length), ...body];
const name = (text: string) => [...leb(text.length), ...Buffer.from(text)];

// (func (export `exportName`) (result i32) (i32.const `result`)), and a custom section behind the code.
function moduleBytes(exportName: string, result = 7, trailer = "") {
  return new Uint8Array([
    ...[0, 0x61, 0x73, 0x6d, 1, 0, 0, 0],
    ...section(1, [1, 0x60, 0, 1, 0x7f]),
    ...section(3, [1, 0]),
    ...section(7, [1, ...name(exportName), 0, 0]),
    ...section(10, [1, 4, 0, 0x41, result, 0x0b]),
    ...section(0, [...name("trailer"), ...Buffer.from(trailer)]),
  ]);
}

const run = (module: WebAssembly.Module) =>
  (Object.values(new WebAssembly.Instance(module).exports)[0] as () => number)();
const isSame = (a: WebAssembly.Module, b: WebAssembly.Module) => wasmModuleSharing(a, b)!.isSameAsOther;
const sharedSourceSize = (module: WebAssembly.Module) => wasmModuleSharing(module)!.sharedSourceSize;
// Whether this process runs its test files isolated.
const sharesFromFirstCompile = sharedSourceSize(new WebAssembly.Module(moduleBytes("first compile"))) !== 0;
const response = (bytes: Uint8Array) => new Response(bytes, { headers: { "content-type": "application/wasm" } });

const loaders: Record<string, (bytes: Uint8Array) => WebAssembly.Module | Promise<WebAssembly.Module>> = {
  "new WebAssembly.Module": bytes => new WebAssembly.Module(bytes),
  "WebAssembly.compile": bytes => WebAssembly.compile(bytes),
  "WebAssembly.instantiate": async bytes => (await WebAssembly.instantiate(bytes)).module,
  "WebAssembly.compileStreaming": bytes => WebAssembly.compileStreaming(response(bytes)),
  "WebAssembly.instantiateStreaming": async bytes => (await WebAssembly.instantiateStreaming(response(bytes))).module,
  "new WebAssembly.Module in another realm": bytes => vm.runInNewContext("new WebAssembly.Module(bytes)", { bytes }),
};

test.each(Object.keys(loaders))("%s: the third load of some bytes gets the native module of the second", async how => {
  const load = loaders[how];
  const bytes = moduleBytes(how);
  const first = await load(bytes);
  const second = await load(bytes);
  const third = await load(bytes);
  expect({
    first: sharedSourceSize(first),
    second: sharedSourceSize(second),
    firstIsSecond: isSame(first, second),
    thirdIsSecond: isSame(third, second),
  }).toEqual({
    first: sharesFromFirstCompile ? bytes.length : 0,
    second: enabled ? bytes.length : 0,
    firstIsSecond: sharesFromFirstCompile,
    thirdIsSecond: enabled,
  });
  // What JavaScript sees is as before: an object for each call.
  expect(third).not.toBe(second);
  expect(WebAssembly.Module.exports(third)).toEqual([{ name: how, kind: "function" }]);
  expect([run(first), run(second), run(third)]).toEqual([7, 7, 7]);
});

test("each way to compile finds the native module that another one made", async () => {
  const bytes = moduleBytes("found by all");
  new WebAssembly.Module(bytes);
  const shared = new WebAssembly.Module(bytes);
  const found: Record<string, boolean | undefined> = {};
  for (const how in loaders) found[how] = isSame(await loaders[how](bytes), shared);
  expect(found).toEqual(Object.fromEntries(Object.keys(loaders).map(how => [how, enabled])));
  expect(WebAssembly.validate(bytes)).toBe(true);
});

test("WebAssembly.validate does not count as a time the bytes were compiled", () => {
  const bytes = moduleBytes("validated");
  for (let i = 0; i < 3; i++) expect(WebAssembly.validate(bytes)).toBe(true);
  expect(sharedSourceSize(new WebAssembly.Module(bytes))).toBe(sharesFromFirstCompile ? bytes.length : 0);
  // And it makes no native module for others to get.
  const other = moduleBytes("only validated");
  const before = wasmModuleSharing()!.sharedModules;
  for (let i = 0; i < 3; i++) expect(WebAssembly.validate(other)).toBe(true);
  expect(wasmModuleSharing()!.sharedModules).toBeLessThanOrEqual(before);
});

test("bytes that differ give native modules that differ", () => {
  // All four have the same sections before the code and a code section of the same size.
  const variants = [
    moduleBytes("variant", 7),
    moduleBytes("variant", 9),
    moduleBytes("variant", 7, "x"),
    moduleBytes("variant", 7, "y"),
  ];
  const modules = variants.map(bytes => [new WebAssembly.Module(bytes), new WebAssembly.Module(bytes)]);
  expect(modules.map(([, second]) => run(second))).toEqual([7, 9, 7, 7]);
  for (let i = 0; i < variants.length; i++) {
    const again = new WebAssembly.Module(variants[i]);
    expect(modules.map(([, second]) => isSame(again, second))).toEqual(variants.map((_, j) => enabled && i === j));
  }
});

test("a buffer that changed since it was compiled is compiled again", () => {
  const bytes = moduleBytes("changed", 7);
  new WebAssembly.Module(bytes);
  const before = new WebAssembly.Module(bytes);
  bytes[bytes.lastIndexOf(0x41) + 1] = 9;
  const after = new WebAssembly.Module(bytes);
  expect({ same: isSame(after, before), before: run(before), after: run(after) }).toEqual({
    same: false,
    before: 7,
    after: 9,
  });
});

// JavaScriptCore finds a native module by a key that hashes no more than the first 4 KB of what stands before the
// code, and then compares every byte.
test("large modules that differ only behind the first 4 KB give native modules that differ", () => {
  const count = 64;
  // 64 exports with names of 80 bytes: the sections before the code are over 5 KB, and the last name is behind 4 KB.
  const exportName = (i: number, end: string) => "f" + String(i).padStart(2, "0") + Buffer.alloc(76, "x") + end;
  // (func (result i32) (drop (i32.const 0)) ... 100 times (i32.const `result`))
  const body = (result: number) => [0, ...Array(100).fill([0x41, 0, 0x1a]).flat(), 0x41, result, 0x0b];
  const large = ({ lastExport = "a", lastResult = 7, trailer = "a" }) =>
    new Uint8Array([
      ...[0, 0x61, 0x73, 0x6d, 1, 0, 0, 0],
      ...section(1, [1, 0x60, 0, 1, 0x7f]),
      ...section(3, [count, ...Array(count).fill(0)]),
      ...section(
        7,
        [
          count,
          ...Array.from({ length: count }, (_, i) => [
            ...name(exportName(i, i === count - 1 ? lastExport : "a")),
            0,
            i,
          ]),
        ].flat(),
      ),
      ...section(
        10,
        [
          count,
          ...Array.from({ length: count }, (_, i) => body(i === count - 1 ? lastResult : 7)).map(b => [
            ...leb(b.length),
            ...b,
          ]),
        ].flat(),
      ),
      ...section(0, [...name("trailer"), ...Buffer.from(trailer)]),
    ]);
  // The last of the sections before the code, the last function body, and what stands behind the code.
  const variants = [large({}), large({ lastExport: "b" }), large({ lastResult: 9 }), large({ trailer: "b" })];
  expect(variants.map(bytes => bytes.length)).toEqual(Array(4).fill(variants[0].length));
  expect(variants.slice(1).map(bytes => bytes.findIndex((byte, i) => byte !== variants[0][i]) > 4096)).toEqual([
    true,
    true,
    true,
  ]);

  const last = (module: WebAssembly.Module) => {
    const [name, f] = Object.entries(new WebAssembly.Instance(module).exports).at(-1)!;
    return name.at(-1) + (f as () => number)();
  };
  const modules = variants.map(bytes => [new WebAssembly.Module(bytes), new WebAssembly.Module(bytes)][1]);
  expect(modules.map(last)).toEqual(["a7", "b7", "a9", "a7"]);
  for (let i = 0; i < variants.length; i++) {
    const again = new WebAssembly.Module(variants[i]);
    expect(modules.map(module => isSame(again, module))).toEqual(variants.map((_, j) => enabled && i === j));
    expect(last(again)).toBe(last(modules[i]));
  }
});

// A module that is compiled with options is changed after it is made, so it is never one that another caller gets.
test("a module that is compiled with options is not shared", async () => {
  // (import "wasm:js-string" "length" (func (param externref) (result i32)))
  // (func (export `exportName`) (param externref) (result i32) (call 0 (local.get 0)))
  const withImport = (exportName: string) =>
    new Uint8Array([
      ...[0, 0x61, 0x73, 0x6d, 1, 0, 0, 0],
      ...section(1, [1, 0x60, 1, 0x6f, 1, 0x7f]),
      ...section(2, [1, ...name("wasm:js-string"), ...name("length"), 0, 0]),
      ...section(3, [1, 0]),
      ...section(7, [1, ...name(exportName), 0, 1]),
      ...section(10, [1, 6, 0, 0x20, 0, 0x10, 0, 0x0b]),
    ]);
  const options = { builtins: ["js-string"] };
  const imports = { "wasm:js-string": { length: () => -1 } };
  // With the builtin, the import is the length of the string. Without, it is the function of the import object.
  const length = (module: WebAssembly.Module, withBuiltin: boolean) =>
    (Object.values(new WebAssembly.Instance(module, withBuiltin ? {} : imports).exports)[0] as Function)("four");
  const withOptions: typeof loaders = {
    "new WebAssembly.Module": bytes => new WebAssembly.Module(bytes, options),
    "WebAssembly.compile": bytes => WebAssembly.compile(bytes, options),
    "WebAssembly.instantiate": async bytes => (await WebAssembly.instantiate(bytes, {}, options)).module,
    "WebAssembly.compileStreaming": bytes => WebAssembly.compileStreaming(response(bytes), options),
    "WebAssembly.instantiateStreaming": async bytes =>
      (await WebAssembly.instantiateStreaming(response(bytes), {}, options)).module,
  };
  for (const how in withOptions) {
    const bytes = withImport(how);
    const modules: WebAssembly.Module[] = [];
    for (let i = 0; i < 3; i++) modules.push(await withOptions[how](bytes));
    // The same bytes without options, while those are alive, and with options again after that.
    new WebAssembly.Module(bytes);
    const plain = new WebAssembly.Module(bytes);
    const plainAgain = new WebAssembly.Module(bytes);
    modules.push(await withOptions[how](bytes));
    expect({
      how,
      shared: modules.map(sharedSourceSize),
      same: modules.map((module, i) => modules.some((other, j) => i !== j && isSame(module, other))),
      sameAsPlain: modules.map(module => isSame(module, plain)),
      length: modules.map(module => length(module, true)),
      plainIsShared: isSame(plainAgain, plain),
      plainLength: length(plain, false),
    }).toEqual({
      how,
      shared: [0, 0, 0, 0],
      same: [false, false, false, false],
      sameAsPlain: [false, false, false, false],
      length: [4, 4, 4, 4],
      plainIsShared: enabled,
      plainLength: -1,
    });
  }
});

test("a Worker gets the native module that the main thread compiled", async () => {
  const bytes = moduleBytes("worker");
  new WebAssembly.Module(bytes);
  const shared = new WebAssembly.Module(bytes);
  const worker = new Worker(
    URL.createObjectURL(new Blob(["onmessage = event => postMessage(new WebAssembly.Module(event.data));"])),
  );
  try {
    const { promise, resolve, reject } = Promise.withResolvers<WebAssembly.Module>();
    worker.onmessage = event => resolve(event.data);
    worker.onerror = event => reject(event);
    worker.addEventListener("close", () => reject(new Error("the Worker closed before it answered")));
    worker.postMessage(bytes);
    expect(isSame(await promise, shared)).toBe(enabled);
  } finally {
    worker.terminate();
  }
});

// Not where the test files are isolated: there the native modules that were used last are kept alive.
test.skipIf(!enabled || sharesFromFirstCompile)("the sharing keeps no native module alive", async () => {
  const count = 64;
  const before = wasmModuleSharing()!.sharedModules;
  for (let i = 0; i < count; i++) {
    const bytes = moduleBytes("collected " + i);
    new WebAssembly.Module(bytes);
    expect(sharedSourceSize(new WebAssembly.Module(bytes))).toBe(bytes.length);
  }
  // The native module dies when the collector sweeps the last WebAssembly.Module of it.
  for (let i = 0; i < 50 && wasmModuleSharing()!.sharedModules > before + count / 2; i++) {
    Bun.gc(true);
    await new Promise(resolve => setImmediate(resolve));
  }
  expect(wasmModuleSharing()!.sharedModules).toBeLessThanOrEqual(before + count / 2);
  expect(wasmModuleSharing()!.recentModules).toBe(0);
});

// The two tests below only wait for a process of their own, so they run beside one another.
test.concurrent("BUN_JSC_useWasmModuleSharing=0 turns the sharing off", async () => {
  await using proc = Bun.spawn({
    cmd: [
      bunExe(),
      "-e",
      `
        const { wasmModuleSharing } = require("bun:internal-for-testing");
        const bytes = new Uint8Array([0, 0x61, 0x73, 0x6d, 1, 0, 0, 0]);
        const modules = [new WebAssembly.Module(bytes), new WebAssembly.Module(bytes), new WebAssembly.Module(bytes)];
        console.log(JSON.stringify({
          enabled: wasmModuleSharing().enabled,
          same: wasmModuleSharing(modules[2], modules[1]).isSameAsOther,
          shared: wasmModuleSharing().sharedModules,
        }));
      `,
    ],
    env: { ...bunEnv, BUN_JSC_useWasmModuleSharing: "0" },
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect(stderr).toBe("");
  expect(JSON.parse(stdout)).toEqual({ enabled: false, same: false, shared: 0 });
  expect(exitCode).toBe(0);
});

// A native module can run in two threads: one that was posted to a Worker, or one that both compiled from the same
// bytes. A function asks for its compile in the next tier once, and nobody asks again while that compile is pending.
// The compiles a thread asked for are cancelled when the thread ends.
//
// The Worker has to end before the one compiler thread has done what it asked for, and whether it does is a matter of
// timing. So the fixture tries again, with another module, until a compile was cancelled: then this thread is asked
// for that compile when it calls the function. A debug build compiles some hundred times slower, so it gets fewer
// functions.
test.concurrent.skipIf(!enabled)(
  "a Worker that ends does not leave functions of a shared native module waiting for a cancelled compile",
  async () => {
    using dir = tempDir("wasm-module-sharing", {
      "main.mjs": `
      import { wasmModuleSharing } from "bun:internal-for-testing";
      const leb = n => { const b = []; do { b.push((n & 0x7f) | (n > 0x7f ? 0x80 : 0)); n >>>= 7; } while (n); return b; };
      const section = (id, body) => [id, ...leb(body.length), ...body];
      // Functions that are quick to ask for their compile and slow to compile: a loop of 300 turns, then 1500 additions.
      //   (func (result i32) (local i32)
      //     (loop (br_if 0 (i32.lt_u (local.tee 0 (i32.add (local.get 0) (i32.const 1))) (i32.const 300))))
      //     (local.set 0 (i32.add (local.get 0) (i32.const 1))) ... 1500 times
      //     (local.get 0))
      // Each attempt has a module of its own: the number of the attempt is in a custom section.
      const count = Number(process.argv[2]), additions = 1500;
      function moduleBytes(attempt) {
        const body = new Uint8Array(19 + additions * 7 + 3);
        body.set([1, 1, 0x7f, 0x03, 0x40, 0x20, 0, 0x41, 1, 0x6a, 0x22, 0, 0x41, 0xac, 0x02, 0x49, 0x0d, 0, 0x0b]);
        for (let i = 0; i < additions; i++) body.set([0x20, 0, 0x41, 1, 0x6a, 0x21, 0], 19 + i * 7);
        body.set([0x20, 0, 0x0b], 19 + additions * 7);
        const entry = [...leb(body.length), ...body];
        const code = new Uint8Array(leb(count).length + count * entry.length);
        code.set(leb(count));
        for (let i = 0; i < count; i++) code.set(entry, code.length - (count - i) * entry.length);
        const start = [
          0, 0x61, 0x73, 0x6d, 1, 0, 0, 0,
          ...section(0, [1, 0x61, attempt]),
          ...section(1, [1, 0x60, 0, 1, 0x7f]),
          ...section(3, [...leb(count), ...Array(count).fill(0)]),
          ...section(7, [...leb(count), ...Array.from({ length: count }, (_, i) => [("f" + i).length, ...Buffer.from("f" + i), 0, ...leb(i)]).flat()]),
          10, ...leb(code.length),
        ];
        const bytes = new Uint8Array(start.length + code.length);
        bytes.set(start);
        bytes.set(code, start.length);
        return bytes;
      }
      const waiting = module => wasmModuleSharing(module).tierUpsInFlight;
      // What still waits when nothing is left that it can wait for.
      async function leftWaiting(module) {
        const deadline = performance.now() + 3_000;
        while (waiting(module) && performance.now() < deadline) await new Promise(resolve => setImmediate(resolve));
        return waiting(module);
      }
      let result;
      for (let attempt = 0; attempt < 10; attempt++) {
        const module = new WebAssembly.Module(moduleBytes(attempt));
        const worker = new Worker(new URL("./worker.mjs", import.meta.url));
        const closed = new Promise(resolve => worker.addEventListener("close", resolve));
        worker.postMessage(module);
        await closed;
        // The compile that was running when the Worker ended finishes on its own.
        result = { afterWorker: await leftWaiting(module), cancelled: false };
        if (result.afterWorker) break;
        // A function whose compile was cancelled asks again when this thread calls it.
        let askedAgain = 0;
        for (const f of Object.values(new WebAssembly.Instance(module).exports)) {
          f();
          askedAgain = Math.max(askedAgain, waiting(module));
        }
        result = { afterWorker: 0, cancelled: askedAgain > 0, afterAskedAgain: await leftWaiting(module) };
        if (result.cancelled) break;
      }
      console.log(JSON.stringify(result));
    `,
      "worker.mjs": `
      onmessage = event => {
        const { exports } = new WebAssembly.Instance(event.data);
        for (const f of Object.values(exports)) f();
        process.exit(0);
      };
    `,
    });
    await using proc = Bun.spawn({
      cmd: [bunExe(), "main.mjs", isDebug || isASAN ? "16" : "400"],
      // One compiler thread: the Worker asks for compiles faster than they are done.
      env: { ...bunEnv, BUN_JSC_numberOfWasmCompilerThreads: "1" },
      cwd: String(dir),
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect(stderr).toBe("");
    expect(JSON.parse(stdout)).toEqual({ afterWorker: 0, cancelled: true, afterAskedAgain: 0 });
    expect(exitCode).toBe(0);
  },
);
