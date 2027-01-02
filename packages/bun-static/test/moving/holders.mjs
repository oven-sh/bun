// Each case makes something at run time, and returns a function that uses it. With --check, cells move between any two calls.
import { execSync } from "node:child_process";
import { createHash } from "node:crypto";
import { openSync, read, unlinkSync, writeSync } from "node:fs";
import { readdir, readFile } from "node:fs/promises";
import { runInNewContext } from "node:vm";

const zero = () => process.argv.length >> 9;
const some = (length, f) => Array.from({ length }, (_, n) => f(n + zero()));
// A repetition takes no room until it is read.
const written = text => (text.includes("\0") ? "" : text);
const padded = (start, length, fill) => start + written("".padEnd(length - start.length, fill));
const text = (n, length, fill = "ab") => padded(String(n + zero()), length, fill);
const [early, earlyMap] = [{ list: [] }, new Map(Array.from({ length: 20 }, (_, n) => [{ n }, n]))];
const earlySlices = Array.from({ length: 8 }, (_, n) =>
  String(n)
    .padEnd(900 << n, "cd")
    .slice(1, 500 << n),
);

const cases = {
  objects() {
    const all = some(30, n => (n % 2 ? { n, name: text(n, n) } : {}));
    return round => all.map((o, n) => ((o["k" + ((round * n) % 11)] = [round]), o));
  },
  arrays() {
    const all = some(40, n => (n % 3 ? some(n, k => ({ k })) : n % 2 ? [] : [n, [n]]));
    return round => all.map((a, n) => ((round + n) % 3 ? a.push({ round }) : n % 4 ? a.pop() : a.shift(), a));
  },
  closures() {
    const all = some(20, n => Object.assign(x => (n = [x, n[0]]), n % 2 ? { label: text(n, 9) } : {}));
    const bound = all.map(f => f.bind(null, { f: f.label }));
    return round => [all.map(f => [f(round), f.label]), bound.map(f => [f(), f.name, f.length])];
  },
  tables() {
    const keys = some(60, n => (n % 3 ? { n } : n % 2 ? () => n : [n]));
    const maps = [3, 9, 60].flatMap(n => [Map, WeakMap].map(C => new C(keys.slice(0, n).map(k => [k, [k]]))));
    const sets = [3, 9, 60].flatMap(n => [Set, WeakSet].map(C => new C(keys.slice(0, n))));
    const cursor = maps[4].values();
    return round => {
      for (const table of [...maps, ...sets]) table.delete(keys[round]);
      keys[round] = { round };
      for (const map of [...maps, earlyMap]) map.set(keys[round], [keys[round]]);
      const found = keys.map(k => [[...maps, earlyMap].map(m => m.get(k)?.[0] === k), sets.map(s => s.has(k))]);
      return [found, cursor.next()];
    };
  },
  weak() {
    const [chain, first] = [new WeakMap(), {}];
    some(30, n => ({ n })).reduceRight((next, key, n) => (chain.set(n ? key : first, next), key));
    const ref = new WeakRef(first);
    return () => {
      const seen = [];
      for (let at = ref.deref(); at; at = chain.get(at)) seen.push(at);
      return [seen, seen[0] === first];
    };
  },
  strings() {
    const whole = some(40, n => text(n % 2, [5, 40, 300, 9000][(n >> 1) % 4], n % 5 ? "xy" : "\u3042z"));
    const pieces = whole.map((s, n) => (n % 3 ? s.slice(n % 4) : s.slice(1, -1)));
    const byText = new Map(whole.map((s, n) => [s + (n % 7), n]));
    return round => {
      // An old array gets to hold a string that equals a new one.
      early.text = text(round % 2, 40, "xy");
      whole[round] += "!";
      return [whole, pieces, earlySlices, whole.map((s, n) => byText.get(s + (n % 7)))];
    };
  },
  builtins() {
    const unit = [zero() + 3];
    process.scale = console.scale = x => x * unit[0];
    return round => some(500, n => process.scale(n) + console.scale(round));
  },
  ropes() {
    const all = some(40, n => text(n % 2, 20) + text(n % 3, 9000) + text(n % 2, 200));
    return round => all[round];
  },
  appends() {
    function* grow(letter) {
      let s = "";
      for (let n = 0; n < 150; n++) s += text(1, 1);
      for (let n = 0; n < 20; n++) ((s += n < 10 ? "=" : letter), yield n);
      return s;
    }
    const all = some(6, n => grow("abcdef"[n]));
    return () => all.map(g => g.next());
  },
  matches() {
    const all = some(12, n => RegExp("(?<first>.)" + "(.)".repeat(n * n), n % 2 ? "d" : "").exec(text(n, 200)));
    return round => all.map(m => [m, m.index, m.input, m.groups, m.indices, round % 9 || m.push(round)]);
  },
  classes() {
    const unit = [zero() + 2];
    class Base {
      #sum = [0];
      add(n) {
        return (this.#sum = [this.#sum[0] + n * unit[0]])[0];
      }
      get twice() {
        return this.n * unit[0];
      }
    }
    class Counter extends Base {
      n = unit[0];
    }
    const all = some(200, () => new Counter());
    return round => {
      let sum = 0;
      for (const counter of all) sum += counter.add(round) + counter.twice;
      return sum;
    };
  },
  prototypes() {
    const parents = some(4, n => Object.fromEntries(some(20, k => ["p" + k, [n, k]])));
    const all = parents.map(parent => Object.create(Object.create(parent)));
    return round => ((parents[round % 4].p7 = [round]), all.map(o => [o.p7, o.p19, o.missing]));
  },
  dictionaries() {
    const all = some(4, n => Object.fromEntries(some(150, k => [text(k, 6 + n), { k }])));
    return round => all.map((o, n) => (delete o[text(round, 6 + n)], (o[Symbol(round)] = o), o));
  },
  bytes() {
    const all = some(12, n => new Uint8Array(8 * n * n).fill(n));
    const views = all.map((a, n) => (n % 2 ? a.subarray(n) : new Uint16Array(a.buffer)));
    return round => all.map((a, n) => (a.fill(round), views[n].at(-1)));
  },
  others() {
    const all = some(6, n => [10n ** BigInt(20 + (n % 2)), Symbol(text(n, 8)), new Date(n), new Error(text(n, 30))]);
    const proxy = new Proxy({ all }, { get: (o, key) => [key, o.all.length] });
    return round => (early.list.push({ round }), [all.map(row => row.map(String)), proxy.any, early.list]);
  },
  frames() {
    const [log, waiting] = [[], []];
    some(8, async n => {
      for (const item of some(40, k => ({ n, k }))) log.push([item, await new Promise(f => waiting.push(f))]);
    });
    return round => (waiting.splice(0).forEach(f => f({ round })), log.splice(0));
  },
  engine() {
    if (!process.argv[2]) return () => 0;
    const all = some(20, n => ({ n, name: text(n % 2, 300) }));
    const get = runInNewContext("all => (all = [...all], (n, o) => [all[n] === o, all[n].name].join())")(all);
    const format = new Intl.ListFormat("en");
    return round => [get(round % 20, all[round % 20]), format.format(all.map(o => o.name))];
  },
  twins() {
    // Nothing is stored near the old strings, and those that equal them are soon dropped.
    const old = some(400, n => text(n, 20 + (n % 50)));
    return round => {
      early.twins = undefined;
      for (let n = 0; n < 20; n++) early.text = text(n, 1e5);
      const whole = old.join();
      return ((early.twins = round % 2 && JSON.parse(JSON.stringify(old))), whole);
    };
  },
};

async function main() {
  const users = Object.entries(cases).map(([name, make]) => ({ name, use: make(), hash: createHash("md5") }));
  for (let round = 0; round < 40; round++) {
    for (const { use, hash } of users) hash.update(JSON.stringify(use(round)));
    await (round % 8 ? new Promise(round % 4 ? queueMicrotask : f => setTimeout(f, 1)) : readFile("/dev/null"));
  }

  // While all threads wait for a pipe, other jobs have the characters of their paths.
  const fd = (execSync("mkfifo pipe" + process.pid), openSync("pipe" + process.pid, "r+"));
  unlinkSync("pipe" + process.pid);
  some(20, () => read(fd, Buffer.alloc(1), () => {}));
  const listings = some(20, n => readdir("/" + text(n % 5, 30), { recursive: true }).catch(e => e.code + e.path));
  setTimeout(() => writeSync(fd, Buffer.alloc(20)), 1);
  console.log(...new Set(await Promise.all(listings)));
  for (const { name, hash } of users) console.log(name, hash.digest("hex"));
}
setTimeout(main);
