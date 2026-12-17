// Temporary. Runs the files of "--isolate collects a global that had an inspector frontend" and, if a finished
// file's global stays alive, prints what holds it: a path from a GC root, or else (on Windows) stack words and frames.
// PROBE_CONTROL=root plants a known retainer, to check the probe itself.
import { dlopen } from "bun:ffi";
import { bunEnv, bunExe, isArm64, tempDir } from "harness";
import fs from "node:fs";
import { dirname, join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";

// These are times, not signals, because anything the child does to signal can overwrite a stale stack word.
const sampleAfterMs = 8_000;
const snapshotAfterMs = 12_000;
const settleMs = 2_000;

const passes = `import { test } from "bun:test"; test("passes", () => {});`;
const files = {
  "a.test.ts": passes,
  "b.test.ts": `
      import { test } from "bun:test";
      import inspector from "node:inspector";
      globalThis.kept = Array.from({ length: 16 }, () => new URLSearchParams());
      test("connects", async () => {
        inspector.open(0);
        const { promise, resolve, reject } = Promise.withResolvers();
        const socket = new WebSocket(inspector.url());
        socket.onerror = socket.onclose = reject;
        socket.onopen = () => socket.send(JSON.stringify({ id: 1, method: "Debugger.enable" }));
        socket.onmessage = ({ data }) => {
          const { id, error } = JSON.parse(data);
          if (id === 1) error ? reject(error) : resolve();
        };
        await promise;
        inspector.close();${process.env.PROBE_CONTROL === "root" ? "(function f() { return Math.random(); })();" : ""}
      });
    `,
  "c.test.ts": passes,
  "d.test.ts": passes,
  // node:fs is loaded late to keep the heap close to that of the original test.
  "e.test.ts": `
      import { generateHeapSnapshotForDebugging, heapStats } from "bun:jsc";
      import { test } from "bun:test";
      let reportAt = Date.now() + ${snapshotAfterMs};
      function report() {
        reportAt = Infinity;
        const heap = JSON.stringify(generateHeapSnapshotForDebugging());
        require("node:fs").writeFileSync("heap.json", heap);
        console.log("REPORTED");
      }
      test("collects", async () => {
        do {
          Bun.gc(true);
          await new Promise(setImmediate);
          if (Date.now() > reportAt) report();
        } while (heapStats().objectTypeCounts.URLSearchParams >= 16);
      });
    `,
};

using dir = tempDir("isolate-inspector", files);
const child = Bun.spawn({
  cmd: [bunExe(), "test", "--timeout=70000", "--isolate", ...Object.keys(files).map(file => "./" + file)],
  cwd: String(dir),
  env: bunEnv,
  stdout: "pipe",
  stderr: "pipe",
  timeout: 70_000,
});
const stderr = child.stderr.text();
const outcomeWithin = (ms: number) =>
  Promise.race([
    child.exited.then(code => (code ? `FAILED with ${code}` : "collected")),
    delay(ms, undefined, { ref: false }),
  ]);
const hex = (value: bigint | number) => "0x" + value.toString(16);
type Cell = { start: bigint; end: bigint; name: string };
type Sample = { sp: bigint; fp: bigint; pc: bigint; words: BigUint64Array; context: Buffer };

/** Prints the paths from roots, and returns the cells that no root reaches and that lead to a URLSearchParams. */
function readHeap(): Cell[] {
  const { nodes, edges, roots, nodeClassNames, labels } = JSON.parse(
    fs.readFileSync(join(String(dir), "heap.json"), "utf8"),
  );
  const cells = new Map<number, Cell & { type: string; to: number[]; from: number[] }>();
  for (let i = 0; i < nodes.length; i += 7) {
    const type = nodeClassNames[nodes[i + 2]];
    const start = BigInt(nodes[i + 5]);
    const name = `${type}(${labels[nodes[i + 4]] ?? ""})@${hex(start)}`;
    // A pointer just past a precise allocation, whose address has bit 3 set, keeps it alive too.
    const end = start + BigInt(Math.ceil(Math.max(16, nodes[i + 1]) / 16) * 16) + (start & 8n ? 1n : 0n);
    cells.set(nodes[i], { type, name, start, end, to: [], from: [] });
  }
  // A node's size includes what it owns outside the cell.
  const sorted = [...cells.values()].sort((a, b) => Number(a.start - b.start));
  for (let i = 1; i < sorted.length; i++) if (sorted[i - 1].end > sorted[i].start) sorted[i - 1].end = sorted[i].start;
  for (let i = 0; i < edges.length; i += 4) {
    if (!edges[i]) continue;
    cells.get(edges[i])!.to.push(edges[i + 1]);
    cells.get(edges[i + 1])!.from.push(edges[i]);
  }
  const rooted = new Map<number, string>();
  // Usually marked only because another cell is. But a snapshot has only a cell's last reason, which can hide a root.
  const ambiguous = new Map<number, string>();
  for (let i = 0; i < roots.length; i += 3) {
    const reason = `${labels[roots[i + 1]]}/${labels[roots[i + 2]]}`;
    const paths = /Output|WeakSets/.test(reason) ? ambiguous : rooted;
    if (roots[i]) paths.set(roots[i], `root(${reason}) ${cells.get(roots[i])!.name}`);
  }
  const ambiguousRoots = new Map(ambiguous);
  for (const paths of [rooted, ambiguous])
    for (const [id, text] of paths)
      for (const to of cells.get(id)!.to) if (!paths.has(to)) paths.set(to, `${text} -> ${cells.get(to)!.name}`);

  const holders = new Set<number>();
  for (const [id, { type, name }] of cells) {
    if (type === "GlobalObject")
      console.log(
        "global:",
        rooted.get(id) ?? (ambiguous.has(id) ? `AMBIGUOUS ${ambiguous.get(id)}` : `NO ROOT ${name}`),
      );
    if (type === "URLSearchParams" && !rooted.has(id)) holders.add(id);
  }
  for (const id of holders) for (const from of cells.get(id)!.from) holders.add(from);
  for (const id of holders) {
    const { name, from } = cells.get(id)!;
    if (ambiguousRoots.has(id)) console.log(`ambiguous, ${from.length} incoming:`, ambiguousRoots.get(id));
    else if (!from.length) console.log("no incoming edge and no root:", name);
  }
  console.log(`${holders.size} unrooted cells lead to a URLSearchParams`);
  return [...holders].map(id => cells.get(id)!);
}

/** Samples the child's main thread now, and returns a function that looks for cells in those samples. */
async function sampleStack() {
  const kernel = dlopen("kernel32.dll", {
    GetLastError: { returns: "u32" },
    CreateToolhelp32Snapshot: { args: ["u32", "u32"], returns: "u64" },
    Thread32First: { args: ["u64", "ptr"], returns: "i32" },
    Thread32Next: { args: ["u64", "ptr"], returns: "i32" },
    OpenProcess: { args: ["u32", "i32", "u32"], returns: "u64" },
    OpenThread: { args: ["u32", "i32", "u32"], returns: "u64" },
    SuspendThread: { args: ["u64"], returns: "i32" },
    ResumeThread: { args: ["u64"], returns: "i32" },
    GetThreadContext: { args: ["u64", "ptr"], returns: "i32" },
    VirtualQueryEx: { args: ["u64", "u64", "ptr", "u64"], returns: "u64" },
    WriteProcessMemory: { args: ["u64", "u64", "ptr", "u64", "ptr"], returns: "i32" },
    ReadProcessMemory: { args: ["u64", "u64", "ptr", "u64", "ptr"], returns: "i32" },
  }).symbols;
  const dbghelp = dlopen("dbghelp.dll", {
    SymInitialize: { args: ["u64", "ptr", "i32"], returns: "i32" },
    SymGetModuleBase64: { args: ["u64", "u64"], returns: "u64" },
    SymFromAddr: { args: ["u64", "u64", "ptr", "ptr"], returns: "i32" },
  }).symbols;
  const check = <T>(result: T, call: string) => {
    if (!result) throw new Error(`${call} failed with ${kernel.GetLastError()}`);
    return result;
  };
  const TH32CS_SNAPTHREAD = 4;
  const PROCESS_QUERY_READ_WRITE = 0x438;
  const THREAD_QUERY_SUSPEND_GET_CONTEXT = 0x4a;
  const THREADENTRY32 = { size: 28, threadId: 8, processId: 12 };
  const SYMBOL_INFO = { size: 88, maxNameLength: 80, name: 84 };
  const CONTEXT = isArm64
    ? { flagsAt: 0, flags: 0x400007, fp: 0xf0, sp: 0x100, pc: 0x108, first: 0x8, last: 0x310 }
    : { flagsAt: 0x30, flags: 0x10000b, fp: 0xa0, sp: 0x98, pc: 0xf8, first: 0x78, last: 0x2a0 };

  // A process's main thread is listed first.
  const threads = kernel.CreateToolhelp32Snapshot(TH32CS_SNAPTHREAD, 0);
  check(BigInt.asIntN(64, BigInt(threads)) !== -1n, "CreateToolhelp32Snapshot");
  const entry = Buffer.alloc(THREADENTRY32.size);
  entry.writeUInt32LE(THREADENTRY32.size, 0);
  check(kernel.Thread32First(threads, entry), "Thread32First");
  while (entry.readUInt32LE(THREADENTRY32.processId) !== child.pid)
    check(kernel.Thread32Next(threads, entry), "Thread32Next");
  const threadId = entry.readUInt32LE(THREADENTRY32.threadId);
  const thread = check(kernel.OpenThread(THREAD_QUERY_SUSPEND_GET_CONTEXT, 0, threadId), "OpenThread");
  const target = check(kernel.OpenProcess(PROCESS_QUERY_READ_WRITE, 0, child.pid), "OpenProcess");

  function whileSuspended<T>(use: (sample: Sample) => T): T {
    check(kernel.SuspendThread(thread) >= 0, "SuspendThread");
    try {
      const context = Buffer.alloc(4096);
      context.writeUInt32LE(CONTEXT.flags, CONTEXT.flagsAt);
      check(kernel.GetThreadContext(thread, context), "GetThreadContext");
      const [sp, fp, pc] = [CONTEXT.sp, CONTEXT.fp, CONTEXT.pc].map(at => context.readBigUInt64LE(at));
      const region = new BigUint64Array(6);
      check(kernel.VirtualQueryEx(target, sp, region, region.byteLength), "VirtualQueryEx");
      const [regionStart, , , regionSize] = region;
      const words = new BigUint64Array(Number(regionStart + regionSize - sp) / 8);
      check(kernel.ReadProcessMemory(target, sp, words, words.byteLength, null), "ReadProcessMemory");
      return use({ sp, fp, pc, words, context });
    } finally {
      check(kernel.ResumeThread(thread) >= 0, "ResumeThread");
    }
  }

  const samples: Sample[] = [];
  while (samples.length < 60) {
    whileSuspended(sample => samples.push(sample));
    await Bun.sleep(3);
  }
  whileSuspended(() => {
    if (!dbghelp.SymInitialize(target, Buffer.from(dirname(process.execPath) + "\0"), 1))
      console.log("SymInitialize failed with", kernel.GetLastError());
  });
  function symbolize(address: bigint) {
    address &= (1n << 47n) - 1n;
    const base = dbghelp.SymGetModuleBase64(target, address);
    if (!base) return undefined;
    const info = Buffer.alloc(2048);
    info.writeUInt32LE(SYMBOL_INFO.size, 0);
    info.writeUInt32LE(200, SYMBOL_INFO.maxNameLength);
    const offset = new BigUint64Array(1);
    const found = dbghelp.SymFromAddr(target, address, offset, info);
    const name = info.toString("utf8", SYMBOL_INFO.name, info.indexOf(0, SYMBOL_INFO.name));
    return `${found ? name + "+" + hex(offset[0]) : "?"} (rva ${hex(address - base)})`;
  }

  return async (holders: Cell[]) => {
    const known = new Map<bigint, string | undefined>();
    function holderOf(word: bigint) {
      if (!known.has(word)) {
        const cell = holders.find(({ start, end }) => word >= start && word < end);
        known.set(
          word,
          cell && cell.name + (word === cell.start ? "" : ` +${word - cell.start} (maybe outside the cell)`),
        );
      }
      return known.get(word);
    }
    const seen = new Map<string, { address?: bigint; word: bigint; times: number }>();
    const ranked = samples.map(sample => {
      let hits = 0;
      const count = (where: string, word: bigint, address?: bigint) => {
        if (!holderOf(word)) return;
        const key = `${where} = ${hex(word)} in ${holderOf(word)}`;
        seen.set(key, { address, word, times: (seen.get(key)?.times ?? 0) + 1 });
        hits++;
      };
      sample.words.forEach((word, at) =>
        count(`[${hex(sample.sp + BigInt(at * 8))}]`, word, sample.sp + BigInt(at * 8)),
      );
      for (let at = CONTEXT.first; at < CONTEXT.last; at += 8)
        count(`CONTEXT+${hex(at)}`, sample.context.readBigUInt64LE(at));
      return { ...sample, hits };
    });
    const candidates = [...seen].sort((a, b) => b[1].times - a[1].times).slice(0, 20);
    for (const [key, { times }] of candidates) console.log(`word: ${times}/${samples.length} ${key}`);

    const { sp, fp, pc, words } = ranked.sort((a, b) => b.hits - a.hits || b.words.length - a.words.length)[0];
    console.log("pc:", symbolize(pc));
    const returns = new Set<number>();
    for (let at = Number(fp - sp) / 8; words[at] !== undefined && !returns.has(at + 1); at = Number(words[at] - sp) / 8)
      returns.add(at + 1);
    const hits = Array.from(words, holderOf);
    words.forEach((word, at) => {
      const note = hits[at] ? "<== HOLDS " + hits[at] : symbolize(word);
      if (note || returns.has(at) || hits.slice(Math.max(0, at - 12), at + 13).some(Boolean))
        console.log("stack:", hex(sp + BigInt(at * 8)), returns.has(at) ? "frame" : "     ", hex(word), note ?? "");
    });

    const isInterior = ([, { word }]: (typeof candidates)[number]) =>
      Number(!holders.some(cell => cell.start === word));
    for (const [key, { address, word, times }] of candidates
      .slice(0, 10)
      .sort((a, b) => isInterior(a) - isInterior(b))) {
      if (child.exitCode !== null) break;
      // A rare word is one that the collector was working on.
      if (!address || times < samples.length / 4) {
        console.log("not zeroed (a register, or rare):", key);
        continue;
      }
      let zeroed = false;
      for (let tries = 0; !zeroed && tries < 30; tries++) {
        zeroed = whileSuspended(
          now =>
            now.words[Number(address - now.sp) / 8] === word &&
            !!check(kernel.WriteProcessMemory(target, address, Buffer.alloc(8), 8, null), "WriteProcessMemory"),
        );
        await Bun.sleep(3);
      }
      const outcome = await outcomeWithin(settleMs);
      const slot = () => hex(whileSuspended(now => now.words[Number(address - now.sp) / 8]) ?? -1);
      console.log(zeroed ? "zeroed" : "gone", key + ":", outcome ?? `still looping, and the slot is now ${slot()}`);
    }
  };
}

try {
  const outcome = await outcomeWithin(sampleAfterMs);
  console.log("before sampling:", outcome ?? "still looping");
  process.exitCode = outcome === "collected" ? 0 : 1;
  if (!outcome) {
    const findInStack = await sampleStack().catch(error => void console.log("no stack samples:", String(error)));
    let stdout = "";
    for await (const chunk of child.stdout.values({ preventCancel: true }))
      if ((stdout += Buffer.from(chunk)).includes("REPORTED")) break;
    const reported = stdout.includes("REPORTED");
    console.log(reported ? "after the snapshot:" : "no snapshot:", (await outcomeWithin(settleMs)) ?? "still looping");
    if (!reported && child.exitCode === 0) process.exitCode = 0;
    const holders = reported ? readHeap() : [];
    if (process.exitCode) await findInStack?.(holders);
  }
} finally {
  child.kill();
  console.log("the child ended with", await child.exited, await stderr);
}
