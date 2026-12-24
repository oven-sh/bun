import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { bunEnv, bunExe, isASAN, tempDir } from "../../../test/harness";
import { hasTier } from "./tier";

async function run(cwd: string, cmd: string[], env = {}) {
  await using proc = Bun.spawn({
    cmd,
    cwd: `${cwd}`,
    stderr: "pipe",
    env: { ...bunEnv, BUN_STATIC_STATS: "tours", ...env },
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ stderr, exitCode }).toMatchObject({ exitCode: 0 });
  return { stdout, tours: Number(/tours: (\d+)/.exec(stderr)?.[1] ?? 0) };
}
const build = (cwd: string, name: string, ...flags: string[]) =>
  run(cwd, [bunExe(), join(import.meta.dir, "../cli.ts"), "main.mjs", "-o", name, "--without=inference", ...flags]);

const SHUFFLE = `let seed = process.argv.length, made = 0, total = 0;
const random = n => (seed = (seed * 48271) % 2147483647) % n;
const text = id => (id + " ").padEnd(300, "x").toUpperCase();
class Point { constructor(id) { this.inner = { id }; } }
// Each has its number in cells that nothing else leads to.
const makers = [
  id => ({ inner: { id } }), id => new Point(id), id => [[id]], id => { const o = { id }; return () => o.id; },
  id => text(id).slice(0, 200), id => text(id) + text(0), id => (BigInt(id) << 200n), id => new Float64Array(1 + random(2000)).fill(id),
];
const make = () => ((total += ++made), makers[random(makers.length)](made));
const numberOf = v => typeof v === "string" ? parseInt(v) : typeof v === "bigint" ? Number(v >> 200n) : typeof v === "function" ? v() : v.inner ? v.inner.id : v[0][0] ?? v[0];
const some = n => Array.from({ length: n }, make);
// Each makes a function that takes a value and gives another in return, and one that lists all.
const holders = [
  n => { const a = some(n); return [v => { const k = random(n), old = a[k]; a[k] = v; return old; }, () => a]; },
  n => { const a = some(n); return [v => (a.push(v), a.shift()), () => a]; },
  n => { const a = some(n); return [v => (a.unshift(v), a.pop()), () => a]; },
  n => { const a = some(n); return [v => (a.splice(random(n), 0, v), random(4) || a.reverse(), a.splice(random(n), 1)[0]), () => a]; },
  n => { let a = some(n); return [v => { a = random(2) ? [v, ...a] : [v].concat(a); return a.pop(); }, () => a]; },
  n => { let a = some(n), b = []; return [v => { for (let k = 0; k < 99 && a.length > 1; k++) b.push(a.pop()); if (b.push(v), !a.length) [a, b] = [b, random(2) ? a : []]; return a.pop(); }, () => [...a, ...b]]; },
  n => { const a = some(n); a.extra = make(); return [v => { const k = random(n), old = a[k]; a[k] = a.extra; a.extra = v; return old; }, () => [...a, a.extra]]; },
  n => { const o = {}; some(n).forEach((v, k) => (o["k" + k] = v)); return [v => { const k = "k" + random(n), old = o[k]; random(4) || delete o[k]; o[k] = v; return old; }, () => Object.values(o)]; },
  n => { const o = {}; some(n).forEach((v, k) => (o[3 * k] = v)); return [v => { const k = 3 * random(n), old = o[k]; o[k] = v; return old; }, () => Object.values(o)]; },
  n => { const f = () => {}; some(n).forEach((v, k) => (f["k" + k] = v)); return [v => { const k = "k" + random(n), old = f[k]; f[k] = v; return old; }, () => Object.values(f)]; },
  n => {
    const m = new Map(some(n).map(v => [{}, v]));
    return [v => { for (let k = 0; k < 30; k++) { m.set({}, v); const [[key, first]] = m; m.delete(key), (v = first); } return v; }, () => m.values()];
  },
  n => {
    const m = new WeakMap(), keys = some(n).map(v => { const key = {}; return m.set(key, v), key; });
    return [v => { const k = random(n), old = m.get(keys[k]); m.set(random(2) ? keys[k] : (keys[k] = {}), v); return old; }, () => keys.map(key => m.get(key))];
  },
  () => { let own = make(); return [v => ([v, own] = [own, v])[0], () => [own]]; },
  () => { const o = Object.create({ v: make() }); return [v => { const old = o.v; Object.setPrototypeOf(o, { v }); return old; }, () => [o.v]]; },
  () => { const o = { [Symbol()]: make() }, key = () => Reflect.ownKeys(o)[0]; return [v => { const old = o[key()]; delete o[key()]; o[Symbol(text(0))] = v; return old; }, () => [o[key()]]]; },
  () => { const g = (function* (own) { for (let old; ; ) { const v = yield old; (old = own), (own = v); } })(make()); g.next(); return [v => g.next(v).value, () => [g.next().value]]; },
];
const early = { list: [], slots: {}, map: new Map() };
const all = holders.flatMap(holder => [3, 40, 200, 1500].map(holder));
for (let k = 0; k < 1200; k++) early.list.push(make()), (early.slots["k" + k] = make()), early.map.set(k, make());
all.push([
  v => { const k = random(1200), old = early.list[k]; early.list[k] = early.slots["k" + k]; early.slots["k" + k] = early.map.get(k); early.map.set(k, v); return old; },
  () => [...early.list, ...Object.values(early.slots), ...early.map.values()],
]);
async function shuffle(steps) {
  let v = make();
  while (steps--) {
    for (let n = random(8); n--; ) v = all[random(all.length)][0](v);
    if (!random(4)) (total -= numberOf(v)), (v = make());
    await (random(16) || new Promise(setImmediate));
  }
  return v;
}
const left = await Promise.all([1, 2, 3].map(() => shuffle(+process.argv[2])));
for (const v of [...left, ...all.flatMap(([, list]) => [...list()])]) total -= numberOf(v);
console.log(total);
`;

const SERVER = `let seed = 1;
const random = n => (seed = (seed * 48271) % 2147483647) % n;
const record = id => ({ id, user: { name: "user" + id }, items: Array.from({ length: 6 }, (_, n) => ({ n })) });
const count = 100000;
const states = {
  cache() {
    const cache = new Map();
    return n => (cache.set(n, record(n)), cache.delete(n - count));
  },
  weak() {
    const keys = [], values = new WeakMap();
    return n => values.set((keys[n % count] = {}), record(n));
  },
  queue() {
    let first = { next: null }, last = first;
    return n => ((last = last.next = { next: null, value: record(n) }), n > count && (first = first.next));
  },
  // A request is old by the time that only an idle parameter has it.
  idle() {
    const step = states.cache(), recent = [], waiters = [new WeakRef(recent)];
    const poll = async request => void (await new Promise(resolve => waiters.push(resolve)));
    return n => (step(n), n % 100 || poll((recent[(n / 100) % 1000] = { body: new Uint8Array(20000).fill(1) })));
  },
  // Each node leads to its whole generation, and the spare room of its arrays has what earlier cells have left there.
  graphs() {
    let nodes;
    return n => {
      if (n % count === 0) nodes = [];
      const node = { nodes, edges: [], times: [] };
      nodes.push(node);
      for (let k = 0; k < 6; k++) nodes[random(nodes.length)].edges.push(node), nodes[random(nodes.length)].times.push(1 / (1 + random(1e9)));
    };
  },
};
const [name, steps, role, delay] = process.argv.slice(2), step = states[name]();
let n = 0;
function turn() {
  for (const end = Math.min(n + +steps, 10 * count); n < end; ) step(n++);
  n < 10 * count ? (delay ? setTimeout(turn, +delay) : setImmediate(turn)) : console.log(parseInt(require("node:fs").readFileSync("/proc/self/status", "utf8").split("VmHWM:")[1]));
}
if (role === "server") {
  const net = require("node:net"), server = net.createServer(socket => (socket.end(), server.close(), turn()));
  server.listen(0, "127.0.0.1", () => net.connect(server.address().port, "127.0.0.1").resume());
} else turn();`;

describe.concurrent.skipIf(!hasTier)("a tour", () => {
  test("finds all that the program moves meanwhile", async () => {
    using cwd = tempDir("bun-static-tours", { "main.mjs": SHUFFLE });
    await build(cwd, "main", "--with=tours", "--check");
    // A run begins only a few tours, and by chance stress may cut all of them short. Another seed then takes its place.
    let toured = 0;
    for (let seed = 1; seed <= 6 && toured < 3; seed++) {
      const { stdout, tours } = await run(cwd, ["./main", "5000"], { BUN_STATIC_STRESS: seed + "x100" });
      expect(stdout).toBe("0\n");
      if (tours) toured++;
    }
    expect(toured).toBe(3);
  }, 300_000);

  test("does not take a buffer for the string that it has evicted", async () => {
    using cwd = tempDir("bun-static-tours", {
      "main.mjs": `let seed = process.argv.length;
      const random = n => (seed = (seed * 48271) % 2147483647) % n;
      const sources = Array.from({ length: 8 }, (_, n) => JSON.stringify([(n + " ").padEnd(9000 + seed, "x")]));
      const texts = [], buffers = [];
      for (let step = 0; step < 20000; step++) {
        await new Promise(setImmediate);
        if (random(4)) continue;
        // Each spells a header.
        for (let n = 4; n--; ) buffers[random(20)] = new Uint32Array(2400).fill(0x7ff00000).fill(9 + random(8), 0, 1);
        const n = random(8);
        texts[n] = JSON.parse(sources[n])[0];
      }
      console.log(texts.map(text => parseInt(text)).join());`,
    });
    await build(cwd, "main", "--with=tours", "--check");
    // Only an odd seed shelves them.
    for (const seed of [1, 5, 7]) {
      const { stdout, tours } = await run(cwd, ["./main"], { BUN_STATIC_STRESS: seed + "x100" });
      expect(stdout).toBe("0,1,2,3,4,5,6,7\n");
      expect(tours).toBeGreaterThan(0);
    }
  }, 300_000);

  test.skipIf(isASAN || !!process.env.BUN_STATIC_STRESS)(
    "comes between the turns of a server, and frees as much as one long pause",
    async () => {
      using cwd = tempDir("bun-static-tours", { "main.mjs": SERVER });
      await Promise.all([build(cwd, "main", "--with=tours"), build(cwd, "plain")]);
      for (const state of ["cache", "weak", "queue", "idle", "graphs"]) {
        const serve = (name: string) => run(cwd, [name, state, "80", "server", "1"]);
        // A number on the stack may keep garbage by chance, with or without tours.
        const [plain, ...runs] = await Promise.all(["./plain", "./main", "./main", "./main"].map(serve));
        expect(plain.tours, state).toBe(0);
        expect(Math.max(...runs.map(run => run.tours)), state).toBeGreaterThan(0);
        expect(Math.min(...runs.map(run => +run.stdout)), state).toBeLessThan(1.5 * +plain.stdout);
      }
      expect((await run(cwd, ["./main", "cache", "2000000", "server"])).tours).toBe(0);
      // The heap would outgrow a tour.
      expect((await run(cwd, ["./main", "cache", "2000", "server"])).tours).toBe(0);
    },
    300_000,
  );

  test.skipIf(isASAN || !!process.env.BUN_STATIC_STRESS)(
    "gives memory back while a client keeps asking",
    async () => {
      using cwd = tempDir("bun-static-tours", {
        "main.mjs": `import net from "node:net";
        const hasHoles = process.argv[2] === "holes";
        let records;
        const server = net.createServer(socket => {
          records = Array.from({ length: 2e6 }, (_, id) => ({ id, user: { id }, items: [id] }));
          // Or an ordinary collection may be due right after this long job.
          Bun.gc(true);
          const peak = process.memoryUsage.rss();
          // In place, since any number might pass for the address of so large an array.
          if (hasHoles) for (let n = 0; n < 2e6; n += 5) records[n] = records[n + 2] = null;
          else records.fill(null, 5e5).length = 5e5;
          socket.on("data", () => process.memoryUsage.rss() < (hasHoles ? 0.8 : 0.6) * peak && (console.log(records.at(-1).user.id), process.exit()));
        });
        server.listen(0, "127.0.0.1", () => {
          const client = net.connect(server.address().port, "127.0.0.1");
          setInterval(() => client.write("?"), 100);
        });`,
      });
      await Promise.all([build(cwd, "main", "--with=tours"), build(cwd, "plain")]);
      expect(await run(cwd, ["./plain"])).toEqual({ stdout: "499999\n", tours: 0 });
      const { stdout, tours } = await run(cwd, ["./main"]);
      expect(stdout).toBe("499999\n");
      expect(tours).toBeGreaterThan(0);
      // Pages that are partly in use only get free by moving.
      expect((await run(cwd, ["./main", "holes"])).stdout).toBe("1999999\n");
    },
    300_000,
  );

  test.skipIf(isASAN || !!process.env.BUN_STATIC_STRESS)(
    "does not keep what dead arrays have left behind shapes and slots",
    async () => {
      using cwd = tempDir("bun-static-tours", {
        "main.mjs": `import net from "node:net";
        let nodes, lists, shaped, others;
        const pushed = (list = []) => { while (list.length < 16) list.push(nodes[0]); return list; };
        const fill = () => {
          nodes = [];
          for (let id = 0; id < 5e5; id++) nodes.push({ id, nodes });
          others = Array.from({ length: 2e5 }, (_, id) => ({ id, user: null }));
          lists = Array.from({ length: 8000 }, (_, n) => n < 2000 ? nodes.slice(0, 240 + (n % 17)) : pushed()).filter((_, n) => n % 4 === 0);
          for (const list of lists) list.fill(null);
        };
        const server = net.createServer(socket => {
          fill(), Bun.gc(true);
          shaped = Array.from({ length: 1600 }, (_, n) => {
            const o = {};
            for (let k = 0; k < 11; k++) o["abcdefghijklmnopqrstuv"[2 * k + ((n >> k) & 1)]] = 0;
            return o;
          });
          // Shapes get cards if the stack points at them during a collection.
          for (let n = 0; n < +process.argv[2]; n++) others[0].user = { ...shaped[n % 1600] };
          const peak = process.memoryUsage.rss();
          (nodes = null), others.fill(null);
          socket.on("data", () => {
            const megabytes = (peak - process.memoryUsage.rss()) / 2 ** 20;
            if (megabytes > 5) console.log(megabytes, shaped.length, lists.length, others.length), process.exit();
          });
        });
        server.listen(0, "127.0.0.1", () => {
          const client = net.connect(server.address().port, "127.0.0.1");
          setInterval(() => client.write("?"), 20);
        });`,
      });
      await build(cwd, "main", "--with=tours");
      // A number on the stack may keep the nodes by chance.
      for (const copies of ["0", "1e6"]) {
        const runs = await Promise.all([1, 2, 3, 4].map(() => run(cwd, ["./main", copies])));
        expect(Math.max(...runs.map(run => parseFloat(run.stdout))), copies).toBeGreaterThan(22);
      }
    },
    300_000,
  );

  test.skipIf(isASAN || !!process.env.BUN_STATIC_STRESS)(
    "does not put off the collection that a nearly full heap needs",
    async () => {
      using cwd = tempDir("bun-static-tours", {
        "main.mjs": `import net from "node:net";
        const server = net.createServer(socket => {
          const records = Array.from({ length: 1e6 }, (_, id) => ({ id, user: { id }, items: [id] }));
          const cache = Array.from({ length: 30000 }, () => new Uint8Array(4000)), blank = [];
          try { for (;;) blank.push(new Uint8Array(2 << 20)); } catch {}
          blank.fill(0, -10);
          // Now the cache is old.
          for (let n = 3; n--; ) Bun.gc(true);
          let before, turns = 0;
          socket.on("data", () => {
            // Only a nap takes so long.
            const { user, system } = process.cpuUsage(before);
            before = process.cpuUsage();
            if (++turns < 20 || (user + system < 4000 && turns < 300)) return;
            for (let n = 0; n < 2 * cache.length; n++) cache[n % cache.length] = new Uint8Array(4000);
            console.log(records.length, blank[0].length), process.exit();
          });
        });
        server.listen(0, "127.0.0.1", () => {
          const client = net.connect(server.address().port, "127.0.0.1");
          setInterval(() => client.write("?"), 30);
        });`,
      });
      await build(cwd, "main", "--with=tours");
      expect((await run(cwd, ["./main"], { BUN_STATIC_KEEP_CLIENTS: "1", BUN_STATIC_BYTES_INSIDE: "1" })).stdout).toBe(
        "1000000 2097152\n",
      );
    },
    300_000,
  );
});
