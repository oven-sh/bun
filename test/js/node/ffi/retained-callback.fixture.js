// Preloaded. When gcUntil() gives up, prints what holds the target of the WeakRef: heap edges, roots, stack words and registers.
const ffi = require("node:ffi");
const { Worker, isMainThread, workerData } = require("node:worker_threads");
const fn = (result, ...args) => ({ return: result, arguments: args });
const { functions: k } = ffi.dlopen("kernel32.dll", {
  GetCurrentThreadId: fn("u32"),
  GetCurrentThreadStackLimits: fn("void", "pointer", "pointer"),
  GetModuleHandleW: fn("u64", "u64"),
  OpenThread: fn("u64", "u32", "i32", "u32"),
  SuspendThread: fn("u32", "u64"),
  ResumeThread: fn("u32", "u64"),
  GetThreadContext: fn("i32", "u64", "pointer"),
  ReadProcessMemory: fn("i32", "i64", "u64", "pointer", "u64", "u64"),
});
const arm = process.arch === "arm64";
const [FLAGS, FULL, SP, PC] = arm ? [0, 0x400007, 0x100, 0x108] : [0x30, 0x10000b, 0x98, 0xf8];
const [CONTEXT, STACK, SAMPLES] = [2048, 256 * 1024, 16];
const SIZE = CONTEXT + STACK;

if (!isMainThread) {
  const { shared, id, high } = workerData;
  const state = new Int32Array(shared, 0, 4);
  const thread = k.OpenThread(0x4a, 0, id);
  const context = Buffer.from(new ArrayBuffer(CONTEXT));
  const stack = Buffer.from(new ArrayBuffer(STACK));
  k.ResumeThread(thread);
  k.GetThreadContext(0n, context);
  k.ReadProcessMemory(-1n, high - 8n, stack, 8n, 0n);
  for (let n = 0; !Atomics.load(state, 1); n++) {
    context.writeUInt32LE(FULL, FLAGS);
    k.SuspendThread(thread);
    const length = k.GetThreadContext(thread, context) ? high - context.readBigUInt64LE(SP) : 0n;
    const ok = length > 0n && length <= STACK && k.ReadProcessMemory(-1n, high - length, stack, length, 0n);
    k.ResumeThread(thread);
    if (ok) {
      const slot = new Uint8Array(shared, 16 + (n % SAMPLES) * SIZE, SIZE);
      slot.set(context);
      slot.set(stack.subarray(0, Number(length)), CONTEXT);
    }
    Atomics.store(state, 0, 1);
    Atomics.notify(state, 0);
    for (const end = performance.now() + 0.6; performance.now() < end; );
  }
  Atomics.store(state, 2, 1);
  Atomics.notify(state, 2);
} else {
  const shared = new SharedArrayBuffer(16 + SAMPLES * SIZE);
  const state = new Int32Array(shared, 0, 4);
  const limit = Buffer.alloc(8);
  k.GetCurrentThreadStackLimits(Buffer.alloc(8), limit);
  const high = limit.readBigUInt64LE();
  const samples = process.env.SAMPLE === "1";
  if (samples) {
    new Worker(__filename, { execArgv: [], workerData: { shared, id: k.GetCurrentThreadId(), high } }).unref();
    Atomics.wait(state, 0, 0, 5000);
  }

  function stop() {
    Atomics.store(state, 1, 1);
    if (samples) Atomics.wait(state, 2, 0, 1000);
  }
  // A thread that is left suspended in ExitProcess can't be killed.
  process.on("exit", stop);

  function report(message) {
    stop();
    const { nodes, edges, roots, labels, nodeClassNames } = require("bun:jsc").generateHeapSnapshotForDebugging();
    const cells = {};
    for (let i = 0; i < nodes.length; i += 7) {
      cells[nodes[i]] = { type: nodeClassNames[nodes[i + 2]], label: labels[nodes[i + 4]], at: nodes[i + 5], size: nodes[i + 1], from: [] };
    }
    for (let i = 0; i < edges.length; i += 4) cells[edges[i + 1]].from.push(cells[edges[i]]);
    for (let i = 0; i < roots.length; i += 3) cells[roots[i]].root = labels[roots[i + 1]];
    // The last deref() keeps the target until this job ends, so the WeakRef has an edge to it.
    const target = Object.values(cells).find(c => c.label === "callback" && c.from.some(f => f.type === "WeakRef"));
    const show = (c, depth) => ({
      cell: `${c.type} ${c.label} ${c.at}`,
      root: c.root,
      from: depth && !c.root && c.type !== "WeakRef" ? c.from.slice(0, 4).map(f => show(f, depth - 1)) : undefined,
    });
    const base = k.GetModuleHandleW(0n);
    const holders = [target];
    for (const c of holders) {
      if (c.root || holders.length > 12) continue;
      holders.push(...c.from.filter(f => f.type !== "WeakRef" && f.at !== "0x0" && !holders.includes(f)).slice(0, 4));
    }
    const ranges = holders.map(c => [BigInt(c.at), BigInt(c.at) + BigInt(Math.min(c.size, 512)), c.type]);
    const stacks = [];
    for (let n = 0; n < SAMPLES; n++) {
      const words = new BigUint64Array(shared, 16 + n * SIZE, SIZE / 8);
      const sp = words[SP / 8];
      if (!sp) continue;
      const rows = [["pc", Number(words[PC / 8] - base)]];
      let fp = arm ? words[0xf0 / 8] : 0n;
      for (let i = 0; i < CONTEXT / 8 + Number(high - sp) / 8; i++) {
        const address = sp + BigInt(i * 8 - CONTEXT);
        const place = address < sp ? `context+${(i * 8).toString(16)}` : `-${(high - address).toString(16)}`;
        const offset = (words[i] & 0x7fffffffffffn) - base;
        const hit = ranges.find(([from, to]) => words[i] >= from && words[i] < to);
        if (hit) rows.push([place, `TARGET ${hit[2]}+${words[i] - hit[0]}`]);
        else if (address >= sp && offset > 0n && offset < 0x10000000n) rows.push([place, Number(offset)]);
        if (address >= sp && address === fp) {
          rows.push([place, "frame record"]);
          fp = words[i];
        }
      }
      stacks.push(rows);
    }
    require("node:fs").writeFileSync(process.env.REPORT, JSON.stringify({ message, heap: show(target, 4), stacks }));
    process.reallyExit(0);
  }
  const check = args => (typeof args[0] === "string" && /^Test .* failed$/.test(args[0]) ? report(args[0]) : args);
  globalThis.Error = new Proxy(Error, {
    apply: (constructor, _, args) => constructor(...check(args)),
    construct: (constructor, args, newTarget) => Reflect.construct(constructor, check(args), newTarget),
  });
}
