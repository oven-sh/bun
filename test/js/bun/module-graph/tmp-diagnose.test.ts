// Temporary: collects what a flaky test does on the lane where it fails. It goes out before this is merged.
import { dlopen, ptr } from "bun:ffi";
import { test } from "bun:test";
import { readFileSync, rmSync, writeFileSync } from "fs";
import { bunEnv, bunExe, isArm64, isWindows } from "harness";
import { tmpdir } from "os";
import { dirname, join } from "path";

const pathsTo = `
function pathsTo(name) {
  let s = require("bun:jsc").generateHeapSnapshotForDebugging(); if (typeof s === "string") s = JSON.parse(s);
  const cls = new Map(), out = new Map(), inc = new Set(), from = new Map(), q = [];
  for (let i = 0; i < s.nodes.length; i += 7) cls.set(s.nodes[i], s.nodeClassNames[s.nodes[i + 2]] + "(" + (s.labels[s.nodes[i + 4]] ?? "").slice(0, 24) + ")");
  for (let i = 0; i < s.edges.length; i += 4) { const f = s.edges[i], t = s.edges[i + 1]; (out.get(f) ?? out.set(f, []).get(f)).push(t); if (f) inc.add(t); }
  for (let i = 0; i < s.roots.length; i += 3) if (!from.has(s.roots[i])) { from.set(s.roots[i], ["root:" + s.labels[s.roots[i + 1]] + "/" + s.labels[s.roots[i + 2]]]); q.push(s.roots[i]); }
  const walk = () => { while (q.length) { const n = q.shift(); for (const t of out.get(n) ?? []) if (!from.has(t)) { from.set(t, ["", n]); q.push(t); } } };
  walk();
  for (const id of cls.keys()) if (id && !from.has(id) && !inc.has(id)) { from.set(id, ["NOROOT"]); q.push(id); }
  walk();
  const path = id => { const p = []; for (let n = id; n !== undefined; n = from.get(n)?.[1]) p.unshift((from.get(n)?.[0] ?? "UNREACHED") + ">" + cls.get(n)); return p.join(" "); };
  const cells = []; for (let i = 0; i < s.nodes.length; i += 7) cells.push([s.nodes[i + 5], s.nodes[i + 1], cls.get(s.nodes[i])]);
  require("fs").writeFileSync(process.env.CELLS, JSON.stringify(cells));
  const top = id => { let n = id; while (from.get(n)?.[1] !== undefined) n = from.get(n)[1]; return n; };
  const info = new Map(); for (let i = 0; i < s.nodes.length; i += 7) info.set(s.nodes[i], [s.nodes[i + 5], s.nodes[i + 1]]);
  return [...cls].filter(([, c]) => c.startsWith(name)).map(([id]) => ({ path: path(id), top: info.get(top(id)) })).filter(it => it.path.split(">").length > 5);
}
`;

type Sample = {
  main: boolean;
  sp: bigint;
  pc: bigint;
  fp: bigint;
  lr: bigint;
  registers: bigint[];
  stack: BigUint64Array;
};

function debuggerOfWindows() {
  const k = dlopen("kernel32.dll", {
    OpenProcess: { args: ["u32", "i32", "u32"], returns: "u64" },
    OpenThread: { args: ["u32", "i32", "u32"], returns: "u64" },
    CloseHandle: { args: ["u64"], returns: "i32" },
    CreateToolhelp32Snapshot: { args: ["u32", "u32"], returns: "u64" },
    Thread32First: { args: ["u64", "ptr"], returns: "i32" },
    Thread32Next: { args: ["u64", "ptr"], returns: "i32" },
    SuspendThread: { args: ["u64"], returns: "u32" },
    ResumeThread: { args: ["u64"], returns: "u32" },
    GetThreadContext: { args: ["u64", "ptr"], returns: "i32" },
    ReadProcessMemory: { args: ["u64", "u64", "ptr", "u64", "ptr"], returns: "i32" },
    VirtualQueryEx: { args: ["u64", "u64", "ptr", "u64"], returns: "u64" },
  }).symbols;
  const d = dlopen("dbghelp.dll", {
    SymSetOptions: { args: ["u32"], returns: "u32" },
    SymInitialize: { args: ["u64", "ptr", "i32"], returns: "i32" },
    SymFromAddr: { args: ["u64", "u64", "ptr", "ptr"], returns: "i32" },
    SymCleanup: { args: ["u64"], returns: "i32" },
  }).symbols;
  const raw = new Uint8Array(2048);
  const skip = (16 - (ptr(raw) % 16)) % 16;
  const context = new DataView(raw.buffer, skip, 1232);
  const at = isArm64
    ? { flags: 0, value: 0x400007, sp: 0x100, pc: 0x108, fp: 0xf0, lr: 0xf8, first: 8, count: 98 }
    : { flags: 0x30, value: 0x100003, sp: 0x98, pc: 0xf8, fp: 0xa0, lr: 0xf8, first: 0x78, count: 16 };

  return function attach(pid: number) {
    const process = k.OpenProcess(0x1fffff, 0, pid);
    const threads: bigint[] = [];
    const list = k.CreateToolhelp32Snapshot(4, 0);
    const entry = new Uint32Array(7);
    entry[0] = 28;
    for (let ok = k.Thread32First(list, ptr(entry)); ok; ok = k.Thread32Next(list, ptr(entry)))
      if (entry[3] === pid) threads.push(k.OpenThread(0x1fffff, 0, entry[2]));
    k.CloseHandle(list);
    d.SymSetOptions(0x2 | 0x4);
    d.SymInitialize(process, ptr(Buffer.from(dirname(bunExe()) + "\0")), 1);
    const names = new Map<bigint, string>();
    return {
      threads: threads.length,
      sample(index: number): Sample | undefined {
        const thread = threads[index];
        if (k.SuspendThread(thread) === 0xffffffff) return;
        try {
          context.setUint32(at.flags, at.value, true);
          if (!k.GetThreadContext(thread, ptr(raw, skip))) return;
          const get = (offset: number) => context.getBigUint64(offset, true);
          const sp = get(at.sp) & ~7n;
          const region = new BigUint64Array(6);
          k.VirtualQueryEx(process, sp, ptr(region), 48n);
          const stack = new BigUint64Array(Number((region[0] + region[3] - sp) / 8n));
          if (!k.ReadProcessMemory(process, sp, ptr(stack), BigInt(stack.byteLength), null)) return;
          const registers = Array.from({ length: at.count }, (_, i) => get(at.first + 8 * i));
          return { main: index === 0, sp, pc: get(at.pc), fp: get(at.fp), lr: get(at.lr), registers, stack };
        } finally {
          k.ResumeThread(thread);
        }
      },
      pause: () => k.SuspendThread(threads[0]),
      resume: () => k.ResumeThread(threads[0]),
      read(address: bigint, words: number) {
        const memory = new BigUint64Array(words);
        return k.ReadProcessMemory(process, address, ptr(memory), BigInt(8 * words), null) ? memory : undefined;
      },
      name(address: bigint) {
        let name = names.get(address);
        if (name === undefined) {
          const symbol = Buffer.alloc(88 + 256);
          symbol.writeUInt32LE(88, 0);
          symbol.writeUInt32LE(255, 80);
          const displacement = new BigUint64Array(1);
          name = d.SymFromAddr(process, address, ptr(displacement), ptr(symbol))
            ? symbol.toString("latin1", 84, symbol.indexOf(0, 84)).slice(0, 70) + "+0x" + displacement[0].toString(16)
            : "?";
          names.set(address, name);
        }
        return name;
      },
      detach() {
        d.SymCleanup(process);
        for (const handle of [...threads, process]) k.CloseHandle(handle);
      },
    };
  };
}

test.skipIf(!(isWindows && (isArm64 || process.env.DIAGNOSE)))(
  "what holds the graph",
  async () => {
    const attach = debuggerOfWindows();
    const copy = join(import.meta.dir, "tmp-copy-of-io.test.ts");
    let text = readFileSync(join(import.meta.dir, "module-graph-io.test.ts"), "utf8")
      .replace("  for (let i = 0; i < 500; i++) {", "  for (let i = 0; i < 500; i++) {\n    round = i;")
      .replace(
        "        Bun.gc(true);\n        return ws.readyState",
        `        if (round === 400) console.error("HELD " + JSON.stringify(pathsTo("ModuleGraph")));
        else Bun.gc(true);
        if (round >= 400 && ws.readyState === 3) console.error("CLOSED " + round);
        return ws.readyState`,
      )
      .replace(
        "    if (value) return value;",
        `    if (value) return value;\n    if (i === 100) console.log("STUCK");`,
      );
    text = "var round = 0;\n" + text;
    if (process.env.DIAGNOSE)
      text = text.replace(
        "=== WebSocket.CLOSED;",
        "=== (ws === globalThis.first ? 3 : globalThis.first ? 9 : (globalThis.first = ws, 9));",
      );
    writeFileSync(copy, text + pathsTo);
    const report: string[] = [];
    let runs = 0;
    let failed = 0;
    const end = Date.now() + 130_000;
    async function lane() {
      while (Date.now() < end && failed < (process.env.DIAGNOSE ? 1 : 3)) {
        const cellsFile = join(tmpdir(), `cells-${process.pid}-${runs++}.json`);
        await using proc = Bun.spawn({
          cmd: [bunExe(), "test", "--timeout", "90000", copy],
          env: { ...bunEnv, CELLS: cellsFile },
          stdout: "pipe",
          stderr: "pipe",
        });
        const stderr = proc.stderr.text();
        let target: ReturnType<typeof attach> | undefined;
        const samples: Sample[] = [];
        // What the words point to: the 128 bytes before, and 32 from there.
        const memory = new Map<bigint, BigUint64Array | undefined>();
        for await (const chunk of proc.stdout) {
          if (target || !Buffer.from(chunk).includes("STUCK")) continue;
          target = attach(proc.pid);
          for (let i = 1; i < target.threads; i++) samples.push(target.sample(i)!);
          for (const until = Date.now() + 2500; Date.now() < until;) {
            samples.push(target.sample(0)!);
            for (const spin = performance.now() + 0.7 + Math.random(); performance.now() < spin;);
          }
          target.pause();
          const last = samples.findLast(Boolean)!;
          const origin = last.sp + BigInt(last.stack.byteLength);
          const times = new Map<bigint, number>();
          for (const sample of samples)
            for (const word of new Set([...(sample?.stack ?? []), ...(sample?.registers ?? [])]))
              if (word > 0x10000n && word < 0x800000000000n) times.set(word, (times.get(word) ?? 0) + 1);
          for (const [word, n] of times)
            if (n >= 20 && (word > origin || word < origin - 0x2000000n))
              memory.set(word, target.read((word & ~15n) - 128n, 20));
          target.resume();
        }
        await proc.exited;
        if (!target) continue;
        failed++;
        const { name } = target;
        const held = JSON.parse((await stderr).match(/^HELD (.*)$/m)?.[1] ?? "[]");
        report.push(`RUN ${samples.length} samples, held ${JSON.stringify(held)}`);
        report.push(((await stderr).match(/^(CLOSED|\(fail\)).*$/gm) ?? []).slice(0, 2).join(" | ") + ".");
        const ranges = held.map(({ top }) => [BigInt(top[0]), BigInt(top[0]) + BigInt(top[1]), "held"]);
        // Cells that words point into and that the snapshot does not have.
        const cells: [string, number, string][] = JSON.parse(readFileSync(cellsFile, "utf8"));
        const atoms = new Set<bigint>();
        const structures = new Map<bigint, string>();
        for (const [address, size, kind] of cells) {
          for (let i = 0; i < Math.min(size, 256); i += 8) atoms.add(BigInt(address) + BigInt(i));
          if (kind.startsWith("Structure(")) structures.set(BigInt(address) & 0xffffffffn, kind);
        }
        const starts = new Set(cells.map(([address]) => BigInt(address)));
        const known = [...memory].filter(([word, words]) => words && starts.has(word));
        const understood = known.filter(([word, words]) =>
          structures.has(words![16 + Number((word & 15n) / 8n)] & 0xfffffffen),
        );
        report.push(
          `${memory.size} words, ${known.length} cells of the snapshot, ${understood.length} headers understood`,
        );
        for (const [word, words] of memory) {
          if (!words || atoms.has(word & ~7n)) continue;
          for (let i = 17; i >= 0; i--) {
            const cell = (word & ~15n) - 128n + BigInt(8 * i);
            const kind = structures.get(words[i] & 0xfffffffen);
            if (cell > word || !kind || words[i] >> 56n > 2n) continue;
            if (!atoms.has(cell)) ranges.push([word, word + 1n, `gone ${kind}+${word - cell} 0x${word.toString(16)}`]);
            break;
          }
        }
        const seen = new Map<string, number>();
        const count = (key: string) => seen.set(key, (seen.get(key) ?? 0) + 1);
        let shown = false;
        for (const sample of samples.filter(Boolean)) {
          const { sp, stack } = sample;
          const origin = sp + BigInt(stack.byteLength);
          const frames: [fp: bigint, returnsTo: bigint][] = [];
          for (let fp = sample.fp; fp >= sp && fp + 16n <= origin && !(fp & 7n) && frames.length < 200;) {
            const i = Number((fp - sp) / 8n);
            frames.push([fp, stack[i + 1] & 0xffffffffffffn]);
            if (stack[i] <= fp) break;
            fp = stack[i];
          }
          const chain = frames.map(([, returnsTo]) => name(returnsTo));
          const capture = chain.findIndex(it => it.includes("callWithCurrentThreadState"));
          const where = !sample.main ? "other thread" : capture >= 0 ? "collecting" : "not collecting";
          count(`samples ${where}`);
          if (capture >= 0 && !shown) {
            shown = true;
            report.push("CHAIN " + frames.map(([fp], i) => `${(origin - fp).toString(16)}:${chain[i]}`).join(" < "));
          }
          const hit = (word: bigint) => ranges.find(([from, to]) => word >= from && word < to);
          sample.registers.forEach((word, i) => hit(word) && count(`${where}: register ${i} at ${name(sample.pc)}`));
          for (let i = 0; i < stack.length; i++) {
            const range = hit(stack[i]);
            if (!range) continue;
            const address = sp + BigInt(8 * i);
            const above = frames.findIndex(([fp]) => fp > address);
            if (capture >= 0 && above <= capture) continue;
            const owner = (j: number) => (j === 0 ? name(sample.pc) : (chain[j - 1] ?? "-"));
            count(
              `${where}: word at origin-0x${(origin - address).toString(16)} = ${range[2]}+${stack[i] - range[0]}, ` +
                `fp-0x${((frames[above]?.[0] ?? 0n) - address).toString(16)} of ${owner(above)}, ` +
                `fp+0x${(address - (frames[above - 1]?.[0] ?? address)).toString(16)} of ${above > 0 ? owner(above - 1) : "-"}`,
            );
          }
        }
        for (const [key, times] of [...seen]
          .sort((a, b) => +a[0].startsWith("not") - +b[0].startsWith("not") || b[1] - a[1])
          .slice(0, 40))
          report.push(`HIT ${times} ${key}`);
        target.detach();
      }
    }
    try {
      await Promise.all([lane(), lane()]);
    } finally {
      rmSync(copy, { force: true });
    }
    throw new Error(`${failed} of ${runs} failed\n` + report.flatMap(line => line.match(/.{1,900}/g)).join("\n"));
  },
  170_000,
);
