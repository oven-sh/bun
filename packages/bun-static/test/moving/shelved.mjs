// Long strings and their slices wait for some jobs, and are then read in every way. Takes a seed and a number of steps.
import { createHash } from "node:crypto";
import fs from "node:fs";
import vm from "node:vm";

let seed = +process.argv[2];
const below = n => ((seed = (Math.imul(seed, 1103515245) + 12345) | 0) >>> 8) % n;
const pick = list => list[below(list.length)];
const UNITS = ["plain", 'a"b\\c\n', "é ÿ", "字 \t", "😀x", "\ud800", "  "];
const file = "shelved-" + process.pid;
// A repetition takes no room until it is read.
const written = text => (text.includes("\0") ? "" : text);
const fresh = () => written((below(99) + pick(UNITS) + pick(UNITS)).repeat(pick([90, 900, 4000, 9000, 20000])));
const [kept, map, record] = [[], new Map(), {}];
const any = () => pick(kept);
const makers = [
  fresh,
  fresh,
  s => s.slice(below(9)),
  s => s.slice(0, below(s.length + 1)),
  s => s.substr(below(s.length + 1), pick([40, 300, 9000])),
  s => s + below(99),
  s => below(99) + s,
  s => s + s,
  s => {
    for (let n = below(3000); n--;) s += n;
    return s;
  },
  s => `<${s}|${below(9)}>`,
  s => s + any(),
  s => [s, any()].join(),
  s => JSON.stringify({ s, n: 1 }, null, below(2)),
  s => pick(JSON.parse(JSON.stringify([s, s, fresh()]))),
  s => JSON.parse(JSON.stringify(s)),
  s => Object.keys(JSON.parse(JSON.stringify({ [s]: s })))[0],
  s => Buffer.from(s).toString(),
  s => /\d(.*)/s.exec(s)?.[1] ?? s,
  s => s.replace("1", "$&é"),
  s => s.trim(),
  s => structuredClone({ s }).s,
  s => new Error(s).message,
  s => Symbol(s).description,
];
const readers = [
  s => s,
  s => s.length,
  s => s.charCodeAt(below(s.length + 1)),
  s => s.at(-1),
  s => s.slice(-20),
  s => s.indexOf(pick(UNITS), below(s.length + 1)),
  s => s.startsWith(any()),
  s => s.endsWith(pick(UNITS)),
  s => s === any(),
  s => s < any(),
  s => s.isWellFormed(),
  s => s.toUpperCase(),
  s => Buffer.byteLength(s),
  s => Buffer.byteLength(JSON.stringify([s, any()])),
  s => new TextEncoder().encode(s).at(-1),
  s => createHash("md5").update(s).digest("hex"),
  s => (map.size > 5 && map.delete(map.keys().next().value), map.set(s, below(99)).size),
  s => map.get(s),
  () => [...map.keys()].map(key => map.get(key)),
  s => (s in record ? delete record[s] : (record[s] = 1)),
  s => /(\d)[^\d]/.test(s),
  async s => (/\d/.test(s), await nextJob(), s.search(/\d/)),
  async s => (await fs.promises.writeFile(file, s), fs.promises.readFile(file, "utf8")),
  async s => (await new Response(s).bytes()).toBase64(),
  s => process.argv[2] % 3 || vm.runInThisContext("s => [globalThis.last, (globalThis.last = s)][0]")(s),
  async s => {
    let sum = 0;
    for (let n = 0; n < 3; n++) ((sum += s.charCodeAt(n * 99)), await nextJob());
    return sum;
  },
];
const nextJob = () => new Promise(resolve => setImmediate(resolve));
setTimeout(async () => {
  while (kept.length < 12) kept.push(fresh());
  for (let step = 0; step < +process.argv[3]; step++) {
    const made = pick(makers)(any());
    kept[below(kept.length)] = made.length > 600000 ? fresh() : made;
    if (below(2)) await nextJob();
    console.log(step, Bun.hash(JSON.stringify([await pick(readers)(any())])));
  }
  fs.rmSync(file, { force: true });
});
