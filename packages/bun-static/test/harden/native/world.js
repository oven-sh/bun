// What the operations work on. Reading a string changes how it is held, so most are only read when they leave, many steps later.

import { writeSync } from "node:fs";
import * as data from "./data.js";
import { below, pick, taste, times } from "./data.js";

export const world = { texts: [], origins: [], buffers: [], trees: [], lists: [], maps: [], sets: [], tables: [] };
/** Of the current step. "work" is about the characters that the run has dealt with. */
export const now = {
  step: 0,
  operation: 0,
  hash: 0,
  fuel: 0,
  work: 0,
  shown: -1,
  isStatic: false,
  latest: [0, 0],
  again() {},
};

const mix = (hash, n) => (Math.imul(hash ^ n, 0x01000193) + (hash >>> 15)) | 0;
/** It uses none of the routines that are under test. */
export function digest(x, hash = 0, depth = 0) {
  now.work += 20;
  if (typeof x === "string") {
    for (let n = 0; n < x.length; n++) hash = mix(hash, x.charCodeAt(n));
    return ((now.work += x.length), mix(hash, x.length));
  }
  if (typeof x === "function" || depth > 600) return mix(hash, 1);
  if (typeof x !== "object" || !x) return digest(Object.is(x, -0) ? "-0" : String(x), mix(hash, (typeof x).length));
  if (ArrayBuffer.isView(x)) {
    const size = x.length;
    for (let n = 0; n < size; n++) hash = mix(hash, x[n]);
    return ((now.work += size), mix(hash, size));
  }
  if (x instanceof Error) return digest(x.name, hash);
  if (x instanceof Map || x instanceof Set) return digest([...x], mix(hash, x.size), depth + 1);
  if (!Array.isArray(x)) for (const key of Object.keys(x)) hash = digest(x[key], digest(key, hash), depth + 1);
  else for (let n = 0; n < x.length; n++) hash = n in x ? digest(x[n], hash, depth + 1) : mix(hash, 2);
  return mix(hash, 3);
}
export function see(x) {
  if (now.step === now.shown) show("sees", x);
  now.hash = digest(x, now.hash);
}
export function show(what, x) {
  const plain = (_, x) =>
    x instanceof Map || x instanceof Set ? [...x] : x instanceof Error || typeof x === "bigint" ? `${x}` : x;
  console.error(what, JSON.stringify(x, plain));
}
let lines = "";
export const report = (operation, hash) => void (lines += `${now.step} ${operation} ${hash}\n`);
export function flush() {
  for (let rest = Buffer.from(lines); rest.length;)
    try {
      rest = rest.subarray(writeSync(1, rest));
    } catch (error) {
      if (error.code !== "EAGAIN") throw error;
    }
  lines = "";
}

/** The first places change less often, so what is there gets old. */
const placeIn = list => Math.max(below(list.length), below(list.length));
export function hold(s) {
  if (typeof s !== "string" || s.length > 3 * taste.most || (s.length < 20 && below(4))) return (see(s), s);
  const n = placeIn(world.texts);
  if (now.step === now.shown) show("drops the result of step " + world.origins[n][1], world.texts[n]);
  report(world.origins[n][0], digest(world.texts[n]));
  [world.texts[n], world.origins[n], now.latest] = [s, [now.operation, now.step], [n, now.latest[0]]];
  return (see(s.length), s);
}
/** Without reading any string. */
function weight(x, left, depth = 0) {
  if (typeof x !== "object" || !x)
    return typeof x === "function" ? Infinity : 16 + (typeof x === "string" ? x.length : 0);
  if (ArrayBuffer.isView(x)) return depth ? Infinity : x.length;
  if (x instanceof Map || x instanceof Set) return depth ? Infinity : weight([...x], left);
  // Only the outermost ever changes, so there are no cycles.
  if (depth > 40 || (depth && (world.lists.includes(x) || world.tables.includes(x)))) return Infinity;
  let sum = 16 + (Array.isArray(x) ? 8 * x.length : 0);
  for (const item of sum > left ? [] : Object.values(x)) if ((sum += weight(item, left - sum, depth + 1)) > left) break;
  return sum;
}
const isHeavy = (x, depth) => weight(x, 4 * taste.most + 4000, depth) > 4 * taste.most + 4000;
export function store(list, x) {
  if (isHeavy(x, +(list === world.trees))) return see(x);
  const n = placeIn(list);
  (see(list[n]), (list[n] = x));
}

const part = () => (below(6) ? data.text(40) : pick(world.texts));
/** Nothing else has it, unless it is a string or a number. */
export const item = () => (below(3) ? (below(2) ? part() : below(9)) : data.tree(1 + below(3), part));
const MAKERS = {
  buffers: () => data.bytes(),
  trees: () => data.tree(pick([1, 3, 3, 10, 40, 200]), below(2) ? part : () => data.text(taste.most >> below(8))),
  lists: () =>
    times(
      data.length(Math.min(taste.most >> 5, below(9) ? 40 : 1500) + 9),
      pick([item, item, data.key, () => below(99), data.number]),
    ),
  maps: () => new Map(times(data.length(40), () => [below(4) ? data.key() : item(), item()])),
  sets: () => new Set(times(data.length(40), item)),
  tables: () => Object.fromEntries(times(data.length(below(5) ? 9 : 150), () => [data.key(), item()])),
};
function made(kind) {
  for (;;) {
    const x = MAKERS[kind]();
    if (!isHeavy(x)) return x;
  }
}
export function populate() {
  world.texts = times(pick([4, 12, 40]), () => data.text());
  world.origins = world.texts.map(() => [-1, 0]);
  for (const kind in MAKERS) world[kind] = times(pick([2, 6]), () => made(kind));
}
export function refresh() {
  const kind = pick(Object.keys(MAKERS));
  if (!below(4)) store(world[kind], made(kind));
  else if (below(2)) hold(below(5) ? data.text() : data.jsonText());
  else hold(pick([data.disguised, data.altered])(pick(world.texts)));
}
/** One that has grown too much is replaced. */
export function any(kind) {
  const [list, n] = [world[kind], below(world[kind].length)];
  if (isHeavy(list[n])) (see(list[n]), (list[n] = made(kind)));
  return list[n];
}
export function needleFor(s) {
  if (below(2)) return below(2) ? data.text(pick([2, 2, 9, 40])) : data.key().slice(0, 40);
  const at = Math.max(data.position(s.length), 0);
  return s.slice(at, at + data.length(pick([3, 40])));
}

/** What has been freed too early is overwritten. */
export function collect() {
  if (!now.isStatic || taste.isTraining) return;
  Bun.gc(true);
  for (let size = 1; size < 300; size += 1 + (size >> 2))
    litter = ["#".repeat(size), Array(size).fill(litter.length), { size }];
}
let litter = [];

/** For a callback in the middle of a built-in: it changes what that is working on, collects, or needs the same scratch space. */
export function meddle(o, isConversion) {
  if (now.fuel <= 0 || below(2)) return;
  now.fuel--;
  const n = below(12);
  // Bun takes a join of the same list for a cycle, even while it converts the separator.
  if (n === 0) return now.again(isConversion && o);
  if (n === 1)
    return see([
      JSON.stringify([part(), "é漢"]),
      [part(), 1].join(),
      "a1b22".replace(/(\d)(\d)?/g, "$2€"),
      JSON.parse('{"a":["b\\n"]}'),
    ]);
  if (n === 2 && !below(3)) throw new EvalError();
  if (Array.isArray(o) && world.lists.includes(o)) {
    if (n === 3) o.length = 0;
    if (n === 4) o.length >>= 1;
    if (n === 5) o.push(...times(data.length(70), () => below(9)));
    if (n === 6) o.shift();
    if (n === 7) o.unshift(item());
    if (n === 8) o.fill(data.key());
    if (n === 9) delete o[below(o.length + 1)];
    if (n === 10) o.splice(below(4), below(4), item());
  } else if (o instanceof Map || o instanceof Set) {
    if (n === 3) o.clear();
    if (n === 4 || n === 5) for (const key of [...o.keys()]) if (below(4)) o.delete(key);
    if (n > 4 && n < 9) times(data.length(40), () => (o instanceof Map ? o.set(data.key(), item()) : o.add(item())));
  } else if (world.tables.includes(o)) {
    if (n < 6) for (const key of Object.keys(o)) below(2) ? delete o[key] : (o[key] = below(9));
    if (n > 4 && n < 9) times(data.length(40), () => (o[data.key()] = item()));
  }
  if (!below(3)) collect();
}
/** It meddles when it is converted. */
export function sly(x, o) {
  const convert = () => (meddle(o, true), x);
  return { valueOf: convert, toString: convert, toJSON: convert };
}
export function oddArguments(text, n, list) {
  const usual = [
    [text, text, text, n & 255, x => (meddle(list), x)],
    [n, n & 7, -n, undefined],
    [undefined, undefined],
    [undefined, "latin1", "utf16le"],
  ];
  const odd = () =>
    pick([
      text,
      n,
      sly(n & 7, list),
      undefined,
      null,
      NaN,
      -0,
      n + 0.5,
      -0.5,
      Infinity,
      -Infinity,
      2 ** 31,
      2 ** 32 + n,
      n - 2 ** 32,
      1e30,
      true,
      "1",
      "hex",
    ]);
  return times(below(6), at => (below(3) && at < 4 ? pick(usual[at]) : odd()));
}
export const detaching = (bytes, x) => ({
  valueOf: () => (bytes.buffer.detached || (bytes.buffer.transfer(), below(4) || collect()), x),
  toString: undefined,
});
/** Uses it as a queue, a stack or a cache, with an iterator on it. */
export function churn(o, size, manner) {
  const flood = pick([0, 0, 0, 12, 300]);
  const [keyOf, most] = [
    flood ? n => data.colliding(flood, n) : pick([n => n, n => "k" + n, n => n / 4, n => 9000 - n]),
    Math.abs(size) % (flood ? 400 : 1500),
  ];
  for (let n = 0, cursor = o.keys?.(); n < 3 * most; n++, now.work += 30 + flood) {
    const old = n > most && keyOf(manner & 1 ? n - most : below(n));
    if (Array.isArray(o))
      (o[manner & 2 ? "unshift" : "push"](keyOf(n)), old && (manner & 1 ? o.shift() : o.splice(below(3), below(3))));
    else if (cursor)
      (o.set ? o.set(keyOf(n), n) : o.add(keyOf(n)), old && o.delete(manner & 2 ? o.keys().next().value : old));
    else ((o[keyOf(n)] = n), delete o[old]);
    if (!below(40)) see(cursor ? [cursor.next(), o.has?.(keyOf(below(n + 1)))] : o[keyOf(below(n + 1))]);
  }
  return o;
}
let veterans;
/** Tables whose keys all have the same hash get old, and those are compressed. */
export function flooded(n) {
  const size = pick([12, 300, 1100]);
  const entries = () => times(300, n => [data.colliding(size, 2 * n), n]);
  const [map, table] = ((veterans ??= {})[size] ??= [new Map(entries()), Object.fromEntries(entries())]);
  const key = () => data.colliding(size, 2 * below(400));
  return [
    map.get(key()),
    table[key()],
    map.delete(key()),
    delete table[key()],
    map.set(key(), n).size,
    (table[key()] = n),
  ];
}
let elders;
/** A new value in an old list of many cards, which then moves to another. */
export function stir(move) {
  const list = pick((elders ??= [40, 63, 300].map(size => times(size, () => 1))));
  const size = list.length;
  for (let n = 3; n--;) list[below(size)] = below(2) ? 1 : "new " + data.key().slice(0, 30);
  for (move(list); list.length !== size;) list.length < size ? list.push(1) : list.pop();
  return list;
}
/** For what would be too slow or too long with all of it. */
export const few = (x, most = 300) => (x.length > most ? x.slice(0, most) : x);
export const within = (x, n) => Math.abs(n) % (x.length + 1);
export const compare = (a, b) => (`${a}` < `${b}` ? -1 : `${a}` > `${b}` ? 1 : 0);
/** Sorts differ in how often they ask. */
export function meddlingOnce(o) {
  let isDone = false;
  return (a, b) => (isDone || ((isDone = true), meddle(o)), compare(a, b));
}
export const pause = () => new Promise(resolve => (below(8) ? setImmediate(resolve) : setTimeout(resolve)));

/** The arguments are a seed, the kinds of operation, the work in millions, and the step to show. */
export async function main(operations) {
  const [seed, kinds, work, shown = -1] = process.argv.slice(2);
  [now.shown, now.isStatic] = [+shown, !process.env.IS_REFERENCE];
  data.reseed(+seed, 0);
  const waits = kinds.includes("task");
  taste.most = pick(
    waits
      ? [3e3, 7e4, 3e5, 6e5, 15e5]
      : /^(odd|pattern|worst|relatives)$/.test(kinds)
        ? [70]
        : kinds === "sum"
          ? [400, 3e3, 3e3, 1e4, 1e4, 2e4, 2e4, 7e4, 15e4]
          : [70, 300, 300, 1100, 3e3, 1e4, 2e4, 2e4, 4e4, 7e4, 7e4, 15e4, 3e5, below(3) ? 7e4 : 23e5],
  );
  taste.alphabets = times(1 + below(4), () => pick(data.ALPHABETS));
  // A few operations meet each other more often than all would. Seed 0 is for a profile.
  const chosen = kinds.split(",").map(kind => {
    const all = operations.flatMap(([its], n) => (its === kind ? [n] : []));
    return +seed && below(4) ? times(pick([12, 40, 150]), () => pick(all)) : all;
  });
  if (!+seed) [taste.most, taste.isTraining] = [1100, true];
  const [period, freshness, pending] = [pick([3, 20, 100]), pick(kinds === "sum" ? [9, 40, 200] : [2, 4, 12]), []];
  const habits = times(3, () => data.text(pick([3, 40])));
  function perform(n, spared) {
    const [a, b] = times(2, () => (below(2) ? pick(world.texts) : world.texts[pick(now.latest)]));
    const needle = () => (below(kinds === "sum" ? 9 : 2) ? pick(habits) : needleFor(below(2) ? "a, b" : a));
    const given = [a, b, needle(), needle(), data.position(a.length), data.position(a.length)];
    const more = operations[n][1].map(kind => any(kind)).map(x => (Array.isArray(x) && spared ? x.slice() : x));
    if (now.step === now.shown && !now.isStatic) show("takes", [...given, ...more]);
    now.work += 500 + a.length;
    try {
      return operations[n][2](...given, ...more);
    } catch (error) {
      see(error);
    }
  }
  now.again = spared => perform(pick(chosen[0]), spared);
  const settle = async () => {
    const [n, promise] = pending.shift();
    const result = await promise;
    if (now.step === now.shown) show("gets", result);
    report(n, digest(result));
  };
  populate();
  while (now.work < work * (1e6 + 3 * taste.most)) {
    data.reseed(+seed, ++now.step);
    [now.operation, now.hash, now.fuel] = [-1, 0, 0];
    if (!below(freshness)) (refresh(), report(-1, now.hash));
    [now.operation, now.fuel] = [pick(pick(chosen)), pick([0, 1, 4])];
    if (now.shown >= 0) (report(now.operation, "starts"), flush());
    const task = perform(now.operation);
    report(now.operation, now.hash);
    if (task) (pending.push([now.operation, task.catch(error => error)]), (now.work += 3e4));
    if (!below(task ? 8 : 200)) collect();
    if (!below(task ? 2 : period)) (flush(), await pause());
    while (pending.length > 8 || (pending.length && !below(12))) await settle();
  }
  while (pending.length) await settle();
  (report(-1, digest(world)), flush());
  process.exit(0);
}
