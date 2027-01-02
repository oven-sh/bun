// Nearly equal long strings go to the engine in turn, in many forms, and come back. Each is checked in full.
const { Worker } = require("node:worker_threads"),
  vm = require("node:vm"),
  jsc = require("bun:jsc");
function side() {
  const all = [];
  let table = {},
    junk;
  // Differs from the others in one unit, which may be right beside a sample. With "fill" 2, its bytes are those of a narrow text of twice the length.
  const plain = (length, fill, at, unit) => {
    const wide = fill == 2,
      b = Buffer.alloc(length << wide, fill == 1 ? 0xe9 : 0x6b);
    return ((b[at << wide] = unit), wide ? b.ucs2Slice() : b.latin1Slice());
  };
  return {
    plain,
    sum: s => s.length + ":" + Bun.hash.crc32(Buffer.from(s, "utf16le")),
    set: (at, s) => void (all[at] = s),
    get: at => all[at],
    sumAt(at) {
      return this.sum(all[at]);
    },
    many(from, ...texts) {
      texts.forEach((s, n) => (all[(from + n) % 24] = s));
    },
    pull(at, f) {
      all[at] = f();
    },
    peek(at, o) {
      all[at] = o.text;
    },
    item(at, list) {
      all[at] = list[0];
    },
    caught(at, f) {
      try {
        f();
      } catch (s) {
        all[at] = s;
      }
    },
    keyOf(at, o) {
      all[at] = Object.keys(o)[0];
    },
    json(at, o) {
      all[at] = JSON.parse(JSON.stringify(o)).text;
    },
    clone(at, o) {
      all[at] = structuredClone(o).text;
    },
    async wait(at, p) {
      all[at] = await p;
    },
    key: at => void (table[all[at]] = 1),
    look: at => void table[all[at]],
    symbol: at => void (junk = Symbol(all[at])),
    swap(at) {
      ((table[Buffer.from(all[at], "utf16le").ucs2Slice()] = 1), table[all[at]]);
    },
    slice: (at, a, b) => all[at].slice(a, b),
    plus: (at, s) => all[at] + s,
    join: (a, b) => all[a] + all[b],
    reslice(at) {
      all[at] = (all[at] + "x").slice(0, -1);
    },
    match(at) {
      junk = /^k/.exec(all[at]);
    },
    blob(at) {
      junk = new Blob([all[at]]);
    },
    drop(at) {
      all[at] = undefined;
    },
    forget() {
      table = {};
    },
    clear() {
      ((all.length = 0), (table = {}), (junk = 0));
    },
    post(at, worker) {
      worker.postMessage(all[at]);
    },
    churn(n) {
      junk = Array.from({ length: n }, (_, i) => Buffer.alloc(i % 50 ? 5 : 40000, i).latin1Slice());
    },
    short: n => Buffer.alloc(300, n + " ").latin1Slice(),
  };
}
const own = side(),
  main = vm.runInThisContext("/* bun:jsc */ (" + side + ")()");
const realm = vm.runInNewContext(
  "/* bun:jsc */ (" + side + ")()",
  vm.runInThisContext("/* bun:jsc */ ({ Buffer, Bun, Blob, structuredClone })"),
);
const WORKER =
  "const { parentPort } = require('node:worker_threads'); let kept = [], n = 0; parentPort.on('message', s => { kept = [s, ...kept.slice(0, 2)]; if (++n % 2) ({ [s]: 1 })[s]; parentPort.postMessage(s) }); setInterval(() => { kept.pop(); if (++n % 3 == 0) Bun.gc(true) }, 5)";
const built = s => {
    let r = "";
    for (let i = 0; i < s.length; i += 5000) r += s.slice(i, i + 5000);
    return r;
  },
  builtBack = s => {
    let r = "";
    for (let i = s.length; i > 0; i -= 5000) r = s.slice(Math.max(i - 5000, 0), i) + r;
    return r;
  };
const forms = [
  s => s,
  s => s,
  s => s,
  built,
  builtBack,
  s => s.slice(0, 700) + s.slice(700),
  s => ("ab" + s + "cd").slice(2, -2),
  s => Buffer.from(s, "utf16le").ucs2Slice(),
  s => JSON.parse(JSON.stringify(s)),
  s => [s.slice(0, 9), s.slice(9)].join(""),
];
const [first, count] = process.argv.slice(2).map(Number);
(async () => {
  let worker,
    shorts = 0;
  for (let seed = first; seed < first + count; seed++) {
    let state = Math.imul(seed, 0x9e3779b1) | 1,
      hash = 0,
      step = 0,
      junk;
    const below = n => ((state ^= state << 13), (state ^= state >>> 17), (state ^= state << 5), (state >>> 0) % n),
      pick = l => l[below(l.length)];
    const e = seed % 7 ? main : realm,
      size = pick([2, 5, 6, 6, 9, 20]),
      bytes = pick([2048, 30000, 32768, 32770, 32772, 33000, 40000, 40000, 65520, 70000, below(4) ? 50000 : 300000]),
      sorts = pick([1, 2, 6, 50]);
    const texts = [],
      sums = [],
      there = [];
    function make(at) {
      const sort = below(sorts),
        fill = ((sort + seed) % 5) % 3,
        length = (bytes >> (fill == 2)) + (seed % 3 ? 0 : sort >> 1);
      const s = pick(forms)(
        (below(2) ? own : e).plain(
          length,
          fill,
          [8, length - 9, (length >> 1) + 8, 5000][sort % 4],
          sort < 2 ? 0x6b : 0x21 + sort,
        ),
      );
      ((texts[at] = s),
        (sums[at] = own.sum(
          own.plain(length, fill, [8, length - 9, (length >> 1) + 8, 5000][sort % 4], sort < 2 ? 0x6b : 0x21 + sort),
        )));
      if (below(2)) same(own.sum(s), sums[at]);
    }
    function same(got, wanted) {
      if (got !== wanted) (console.error("WRONG", seed, step, got, wanted), process.exit(9));
      hash = Bun.hash.crc32(hash + got);
    }
    const verify = at => there[at] && same(below(3) ? e.sumAt(at) : own.sum(e.get(at)), there[at]);
    for (let at = 0; at < size; at++) make(at);
    for (; step < 100; step++) {
      const at = below(size),
        to = below(24);
      let s = texts[at],
        sum = sums[at];
      // A new string with the same or nearly the same characters, at the same address.
      if (!below(4))
        sum = own.sum(
          (s = pick([
            () => s.slice(1),
            () => s.slice(0, -1),
            () => s.slice(1, -1),
            () => s.slice(2),
            () => s + "k",
            () => s + "j",
            () => s.slice(0, -1) + "k",
            () => s.slice(0, -20) + "j".padEnd(20, "k"),
            () => "k" + s,
          ])()),
        );
      switch (((there[to] = sum), below(18))) {
        default:
          e.set(to, s);
          break;
        case 0:
          e.pull(to, () => s);
          break;
        case 1:
          e.peek(to, { text: s });
          break;
        case 2:
          e.item(to, [s]);
          break;
        case 3:
          e.caught(to, () => {
            throw s;
          });
          break;
        case 4:
          pick([e.json, e.clone])(to, { text: s });
          break;
        case 5:
          below(4) ? await e.wait(to, Promise.resolve(s)) : e.keyOf(to, { [s]: 1 });
          break;
        case 6: {
          const ats = Array.from({ length: pick([2, 6, 12]) }, () => below(size));
          (e.many(to, ...ats.map(at => texts[at])), ats.forEach((at, n) => (there[(to + n) % 24] = sums[at])));
          break;
        }
      }
      (below(4) && verify(to), verify(below(24)));
      switch (below(50)) {
        case 0:
        case 1:
        case 2:
        case 3:
        case 4:
        case 5:
        case 6:
        case 7:
        case 8:
        case 9:
          make(at);
          break;
        // The new one may get the address of the old one.
        case 10:
          ((texts[at] = s = ""), below(2) && (e.clear(), (there.length = 0)), Bun.gc(!below(2)), make(at));
          break;
        case 11:
        case 12:
          pick([e.key, e.look, e.symbol, e.swap, e.reslice, e.match, e.blob])(to);
          break;
        case 13:
          e.forget();
          break;
        case 14:
        case 15:
          for (let n = pick([1, 6, 24]); n--;) (e.drop((to + n) % 24), (there[(to + n) % 24] = ""));
          break;
        case 16:
          below(3) ? jsc.edenGC() : jsc.fullGC();
          break;
        case 17:
          if (!below(3)) Bun.gc(true);
          break;
        case 18:
        case 19:
        case 20:
          await new Promise(setImmediate);
          break;
        case 21:
          e.churn(pick([10, 300]));
          break;
        case 22:
        case 23:
        case 24:
          ((texts[at] = e.get(to)), same(own.sum(texts[at]), (sums[at] = there[to])));
          break;
        case 25:
          same(own.sum(e.slice(to, 0, 1) + e.slice(to, 1)), there[to]);
          break;
        case 26:
          same(own.sum(e.plus(to, "q").slice(0, -1)), there[to]);
          break;
        case 27: {
          const twice = e.join(to, to);
          same(own.sum(twice.slice(twice.length / 2)), there[to]);
          break;
        }
        case 28:
          sums[at] = own.sum((texts[at] += pick(["k", "j", "\u3042"])));
          break;
        case 29:
          ((junk = built(s) + "x"), (junk += s));
          break;
        case 30:
          if (!below(8)) for (let n = 0; n < 300; n++) junk = e.short(shorts++);
          break;
        case 31:
          for (let n = 0; n < size; n++) same(own.sum(texts[n]), sums[n]);
          break;
        case 32:
        case 33:
          if (seed % 3 == 0) {
            worker ??= new Worker(WORKER, { eval: true });
            const direct = below(2);
            same(
              own.sum(
                await new Promise(
                  r => (worker.once("message", r), direct ? worker.postMessage(s) : e.post(to, worker)),
                ),
              ),
              direct ? sum : there[to],
            );
          }
      }
    }
    for (let n = 0; n < 24; n++) verify(n);
    if (seed % 2) e.clear();
    if (seed % 12 == 2) (worker?.terminate(), (worker = undefined));
    console.log(seed, hash);
  }
  await worker?.terminate();
})();
// Above the size at which sharing starts.
globalThis.ballast = Buffer.alloc(9 << 20, process.pid + "").latin1Slice();
