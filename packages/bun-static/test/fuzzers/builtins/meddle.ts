// Looks for crashes where a built-in calls the program back, and that changes what the built-in works on.
//
//   bun test/fuzzers/builtins/meddle.ts <first seed> <count>
//
// A program picks its subject, operation, operands and change at run time, so one build tries very many cases.
// MODES, FAMILIES, JOBS and SECONDS_LEFT are as for run.ts. CASES scales the programs. With DIFFER=1, results that are not Bun's count too.

import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { availableParallelism, tmpdir } from "node:os";
import { join } from "node:path";
import { randomOf } from "./cases";

const list = (text: string) =>
  text
    .split(/[¦\n]/)
    .map(s => s.trim())
    .filter(Boolean);
const each = (names: string, form: string) =>
  names
    .split(" ")
    .map(name => form.replaceAll("#", name))
    .join("¦");
// x is the subject. N() is a number, K() a key, V() a value, I() an iterable, L() an array-like and F a callback, each of which may meddle.
// What starts with "!" would make a closed program open.
const LISTS = `${each("forEach map filter some every find findIndex findLast findLastIndex reduce reduceRight sort toSorted", "x.#(F)")}
  ${each("indexOf lastIndexOf includes", "x.#(x[2], N()) ¦ x.#(undefined, N())")} ¦ x.at(N()) ¦ x.slice(N(), N()) ¦ x.slice(N()) ¦ x.fill(V(), N(), N())
  x.copyWithin(N(), N(), N()) ¦ x.with(N(), V()) ¦ x.join(K()) ¦ x.sort() ¦ x.toSorted() ¦ x.sort(N) ¦ x.sort((a, b) => a - b) ¦ x.reverse() ¦ x.toReversed() ¦ String(x)
  x[K()] = V() ¦ x[pick(40)] = N() ¦ x[pick(40)] += N() ¦ x[pick(9)]++ ¦ Math.max(...x) ¦ Math.hypot.apply(0, x) ¦ String.fromCharCode.apply(0, x).length ¦ new Float64Array(x)
  Int16Array.from(x, F) ¦ new Uint8Array(400).set(x, N()) ¦ Buffer.from(x) ¦ String.raw({ raw: x }, V(), V()) ¦ JSON.stringify(x, F) ¦ JSON.stringify(x) ¦ x.reduce(F, V())
  { let s; for (let i = 0, n = x.length; i < n; i++) { const v = x[i]; meddle(); s = [v, x[i]]; } return s; }`;
const ITERABLES = `Array.from(x, F) ¦ [...x, F(), ...x] ¦ new Set(x) ¦ Map.groupBy(x, F) ¦ Object.groupBy(x, K) ¦ x.values().map(F).toArray() ¦ x.values().drop(N()).next().value
  x.entries().filter(F).take(N()).toArray() ¦ x.keys().flatMap(I).take(50).toArray() ¦ x.values().reduce(F) ¦ Object.fromEntries(x.entries())
  { const out = []; for (const v of x) { meddle(); if (out.push(v) > 400) break; } return out; } ¦ { const [a = F(), , b = F(), ...c] = x; return [a, b, c]; }
  { const out = []; for (const [k, v] of x.entries()) { meddle(); if (out.push(k, v) > 400) break; } return out; }
  { const it = x.values(), a = it.next(); meddle(); const b = it.next(); meddle(); return [a.value, b.value, it.next().value]; }`;
const OBJECTS = `Object.values(x) ¦ Object.entries(x) ¦ Object.assign({}, x) ¦ Object.assign(x, L()) ¦ ({ ...x }) ¦ x[K()] ¦ K() in x ¦ delete x[K()] ¦ Object.hasOwn(x, K())
  { const out = []; for (const k in x) { meddle(); out.push(k, x[k]); } return out; } ¦ { const { [K()]: a = F(), ...b } = x; return [a, b]; }
  Object.defineProperty(x, K(), { get value() { return F(V()); }, writable: true, enumerable: true, configurable: true }) ¦ Object.getOwnPropertyDescriptor(x, K())
  !Object.defineProperty(x, K(), { value: N() }) ¦ !Reflect.set(x, K(), N(), x) ¦ !Reflect.set({}, K(), V(), x) ¦ !Object.getOwnPropertyDescriptors(x) ¦ !Object.freeze(x) ¦ !Object.isSealed(x)
  !Object.defineProperties({}, x) ¦ !Reflect.ownKeys(x).length ¦ !Object.assign(x, x) ¦ !Object.assign(spy({}), x) ¦ !Reflect.apply(Array.of, Array, x) ¦ !Reflect.ownKeys(new Proxy({}, { ownKeys: () => x }))`;
const CHANGES = `Object.freeze(x) ¦ Object.seal(x) ¦ Object.preventExtensions(x) ¦ delete x[pick(size + 1)] ¦ x[pick(size + 9)] = V() ¦ !Object.setPrototypeOf(x, null)
  !Object.setPrototypeOf(x, spy(items())) ¦ !Object.defineProperty(x, pick(size + 2), { get: G, set: G, configurable: true }) ¦ !Object.defineProperty(x, pick(size + 1), { writable: false, configurable: false })`;
const FAMILIES: Record<string, string[]> = {
  array: [
    `items() ¦ items() ¦ items() ¦ holed(items()) ¦ (function () { return [...arguments]; })(...items()) ¦ !Object.defineProperty(items(), pick(size + 1), { get: G, set: G })
    !spy(items()) ¦ !species(items(), () => pick(2) ? x : []) ¦ !Object.setPrototypeOf(holed(items()), spy([])) ¦ !Object.setPrototypeOf((function () { return arguments; })(...items()), Array.prototype)`,
    `${LISTS} ¦ ${ITERABLES} ¦ ${OBJECTS} ¦ x.splice(N(), N()) ¦ x.splice(N(), N(), V(), V()) ¦ x.splice(N(), 1, ...x) ¦ x.toSpliced(N(), N(), V()) ¦ x.length = N() ¦ x.push(...I()) ¦ x.unshift(...I())
    x.push.apply(x, L()) ¦ x.unshift.apply(x, x) ¦ x.concat(x, L()) ¦ [x, [x]].flat(N()) ¦ x.flatMap(v => (meddle(), pick(20) || x.length > 999 ? [v] : x)) ¦ x.pop() ¦ x.shift() ¦ JSON.stringify({ a: 1 }, x) ¦ !x.concat(spy(x), x)`,
    `${CHANGES} ¦ x.length = 0 ¦ x.length = 0 ¦ x.length >>= 1 ¦ x.pop() ¦ x.shift() ¦ x.splice(0) ¦ x.splice(1, 9) ¦ x.length += 50 ¦ x.push(...items(), ...items()) ¦ x.unshift(V()) ¦ x.fill(V()) ¦ x.reverse() ¦ x.sort()
    pick(20) || (x[140000] = V()) ¦ (x[140000] = V(), x.length = size) ¦ (x.length = 0, x.push(...items())) ¦ !Object.defineProperty(x, "length", { writable: false })`,
  ],
  typed: [
    `${each("Uint8 Int16 Float64 Float32", "new #Array(size).map((_, i) => i * 7 % 11)")} ¦ new Int32Array(new ArrayBuffer(size * 4 + 8), 8) ¦ new Uint8Array(size + 3).subarray(3) ¦ Buffer.alloc(size, 7)
    !species(new Uint16Array(size), () => [x, new Uint8Array(size), new Uint16Array(1), new Float64Array(size + 2)][pick(4)])`,
    `${LISTS} ¦ ${ITERABLES} ¦ ${OBJECTS} ¦ x.set(L(), N()) ¦ x.set(items()) ¦ x.set(x.subarray(N()), N()) ¦ x.subarray(N(), N()) ¦ new Uint8Array(x.buffer, N(), N()) ¦ new Uint8Array(x.buffer.slice(N(), N()))
    new DataView(x.buffer, N(), N()).getUint8(0) ¦ ${each("Uint8 Int32 Float64", "new DataView(x.buffer).get#(N()) ¦ new DataView(x.buffer).set#(N(), N())")} ¦ x.fill(N()) ¦ !new Uint8Array(x.buffer.transfer(N()))
    ${each("fill copyWithin slice includes lastIndexOf join with", "![].#.call(x, N(), N())")} ¦ ${each("sort map reduceRight", "![].#.call(x, F)")} ¦ !Uint8Array.from.call(function () { return x; }, items(), F)
    !Uint8Array.of.call(function () { return x; }, N(), N()) ¦ ${each("add store exchange compareExchange load", "!Atomics.#(x, N(), N(), N())")} ¦ !x.toBase64({ get alphabet() { meddle(); } })
    !x.setFromBase64("AAECAwQF", { get alphabet() { meddle(); } }) ¦ !new DataView(x.buffer).setBigInt64(N(), { valueOf: () => F(1n) }) ¦ !new TextDecoder().decode(x, { get stream() { meddle(); } }).length`,
    `x.fill(3) ¦ x.reverse() ¦ x.buffer.byteLength ¦ x.subarray(1) ¦ x.sort() ¦ !x.buffer.transfer() ¦ !x.buffer.transfer(1) ¦ !x.buffer.transfer(5000) ¦ !x.buffer.transferToFixedLength() ¦ !Object.setPrototypeOf(x, Float64Array.prototype)`,
  ],
  object: [
    `record({}) ¦ record(Object.create(null)) ¦ record({ get a() { return G(); }, set a(v) { G(); }, b: V(), c: V() }) ¦ ({ a: V(), get b() { return G(); }, c: V(), 0: V() })
    record({ length: N(), 0: V(), get 1() { return G(); }, 2: V() }) ¦ record(Object.create({ get a() { return G(); }, z: 1 })) ¦ !spy(record({ length: 3 })) ¦ !record(Object.create(spy({ z: 1 }))) ¦ !record(function () {})`,
    `${OBJECTS} ¦ JSON.stringify(x) ¦ JSON.stringify(x, F) ¦ x[K()] = V() ¦ x[K()] += V() ¦ x.c += N() ¦ x[K()] ??= G() ¦ Array.from(x, F) ¦ Object.keys(x).map(k => F(x[k])) ¦ [x.c, G(), x.c]
    ${each("slice splice push unshift indexOf join fill pop shift", "[].#.call(x, N(), N())")} ¦ ${each("sort map filter reduce", "[].#.call(x, F)")}
    { const out = []; for (const [k, v] of Object.entries(x)) out.push(k, F(v)); return out; }`,
    `${CHANGES} ¦ record(x) ¦ { for (const k of Object.keys(x)) delete x[k]; } ¦ { for (const k of Object.keys(x)) x[k] = V(); } ¦ delete x.c ¦ x.c = V() ¦ (delete x.b, x.b = V())
    { for (let i = 0; i < 200; i++) x["n" + i] = V(); } ¦ Object.defineProperty(x, "c", { enumerable: false }) ¦ Object.defineProperty(x, "c", { get: G })`,
  ],
  set: [
    `new Set(items())`,
    `${ITERABLES} ¦ x.forEach(F) ¦ ${each("union intersection difference symmetricDifference isSubsetOf isSupersetOf isDisjointFrom", "x.#({ size: N(), has: F, keys: () => I()[Symbol.iterator]() })")}`,
    `x.clear() ¦ x.add(V()) ¦ x.delete(x.keys().next().value) ¦ { for (const k of x) if (pick(9)) x.delete(k); } ¦ { for (const k of items()) x.add(k); } ¦ { for (const k of [...x]) (x.delete(k), x.add(k)); }`,
  ],
  map: [
    `new Map(items().map(k => [k, V()]))`,
    `${ITERABLES} ¦ x.forEach(F) ¦ x.getOrInsertComputed(V(), F) ¦ x.set(1, (x.get(1) ?? 0) + N()) ¦ [x.get(x.keys().next().value), G()] ¦ Object.fromEntries(x) ¦ x.has(1) ? F(x.get(1)) : x.set(1, G())
    new Set([1]).union(x) ¦ !new (class extends Map { set(k, v) { return super.set(F(k), v); } })(x)`,
    `x.clear() ¦ x.set(V(), V()) ¦ x.delete(x.keys().next().value) ¦ { for (const k of x.keys()) pick(9) ? x.delete(k) : x.set(k, V()); } ¦ { for (const k of items()) x.set(k, V()); }`,
  ],
};
const VALUES = list(`pick(9) ¦ pick(9) + 0.5 ¦ "text " + pick(99) ¦ ({ id: pick(9) }) ¦ [pick(9)] ¦ N() ¦ undefined
  ({ id: "" + pick(99), toString() { return (meddle(), this.id); }, toJSON() { return (meddle(), this.id); } })`);
const programOf = ([subjects, operations, changes, values]: string[][]) => {
  const choice = (name: string, forms: string[]) =>
    `function ${name}(n, x) { switch (n % ${forms.length}) {\n${forms.map((s, n) => `${n ? "case " + n : "default"}: ${s[0] === "{" ? s + " return" : "return " + s};\n`).join("")}} }`;
  return `let state = 0, size = 0, wait = 0, fuel = 0, kind = 0, how = 0, what = 0, budget = 0, x;
function pick(n) { let h = state = state + 0x9e3779b9 | 0; h = Math.imul(h ^ h >>> 16, 0x21f0aaad); h = Math.imul(h ^ h >>> 15, 0x735a2d97); return (h >>> 8) % n; }
function meddle() { if (wait-- > 0 || fuel-- <= 0) return; if (how % 23 === 0) throw new EvalError(); try { how % 19 ? change(how + fuel * 7, x) : operate(what, x); } catch {} }
const sly = v => pick(2) ? v : { valueOf: () => (meddle(), v), toString: () => (meddle(), "" + v) };
const N = () => sly([0, 1, 2, -1, -3, size, size - 1, size >> 1, size + 5, NaN][pick(10)]), K = () => sly(["a", "c", "k1", "length", "0", "1", "" + size][pick(7)]);
const V = () => value(kind & 64 ? pick(64) : kind), G = () => (meddle(), V()), F = (a, b) => (meddle(), kind & 128 ? a : kind & 256 ? b : 0);
function* slowly() { for (const v of items()) yield (meddle(), v); }
const I = () => pick(3) ? pick(2) ? items() : slowly() : x, L = () => pick(3) ? { length: N(), 0: V(), get 1() { return G(); }, 2: V() } : x;
function items() { const out = []; for (let i = 0; i < size; i++) out.push(V()); return out; }
function record(o) { for (let i = 0; i < size; i++) o[pick(4) ? "k" + i : i + 3] = V(); return o; }
const holed = a => (delete a[pick(3)], a.length++, a);
${
  /spy|species/.test(`${subjects}${operations}${changes}`)
    ? `const spy = o => new Proxy(o, new Proxy({}, { get: () => meddle() }));
const species = (o, f) => Object.defineProperty(o, "constructor", { value: { [Symbol.species]: function () { return (meddle(), f()); } } });`
    : ""
}
${choice("make", subjects).replace("(n, x)", "(n)")}\n${choice("operate", operations)}\n${choice("change", changes)}\n${choice("value", values)}
function show(v, depth) {
  if (typeof v === "function" || budget-- < 0 || depth > 2) return "_";
  if (typeof v !== "object" || !v) return typeof v === "string" && /=>|\\) \\{/.test(v) ? "source" : String(v).slice(0, 60);
  let s = "";
  if (v instanceof Map || v instanceof Set) for (const item of v) s += show(item, depth + 1) + ",";
  else if (Array.isArray(v) || ArrayBuffer.isView(v)) { s = v.length + ":"; for (let i = 0; i < v.length && i < 200; i++) s += (i in v ? show(v[i], depth + 1) : "") + ","; }
  else for (const k of Object.keys(v)) s += typeof v[k] === "function" ? "" : k + ":" + show(v[k], depth + 1) + ",";
  return "{" + s + "}";
}
for (let n = +process.argv[2]; n < +process.argv[3]; n++) {
  state = Math.imul(n, 0x2c1b3c6d); fuel = 0; budget = 600;
  size = [0, 1, 2, 3, 3, 4, 5, 9, 18, 40, 70, 150][pick(12)]; kind = pick(512); what = pick(1e6); how = pick(1e6);
  const from = pick(1e6), times = pick(4) ? 1 : 3;
  console.log(from % ${subjects.length} + " " + what % ${operations.length} + " " + (how % 23 && how % 19 && times === 1 ? how % ${changes.length} : -1));
  let text;
  try { x = make(from); wait = pick(3) ? pick(2) : pick(size + 1); fuel = times; const result = operate(what, x); fuel = state = 0; text = show(result, 0); } catch (e) { text = e.name; }
  try { fuel = state = 0; text += " " + show(x, 0); } catch {}
  console.log(text);
}`;
};

const MODES: Record<string, string[]> = {
  closed: ["--without", "parts"],
  open: ["--without", "closed"],
  parts: ["--without", "inference"],
  sealed: ["--without", "inference", "--sealed"],
};
const { env } = process;
const [first, count] = process.argv.slice(2).map(Number);
const modes = (env.MODES ?? "closed,closed,closed,closed,open,open,parts,sealed").split(",");
const families = (env.FAMILIES ?? "array,array,array,array,typed,typed,object,object,set,map").split(",");
const deadline = Date.now() + 1000 * +(env.SECONDS_LEFT ?? Infinity);
const root = mkdtempSync(join(tmpdir(), "bun-static-meddle-"));
const [seen, totals] = [new Set<string>(), {} as Record<string, number>];
async function spawn(cmd: unknown[], seconds: number) {
  const settings = { ...env, BUN_STATIC_VERIFY: "1", BUN_JSC_numberOfGCMarkers: "1", BUN_JSC_useFTLJIT: "0" };
  await using child = Bun.spawn({
    cmd: cmd.map(String),
    env: settings,
    stderr: "pipe",
    timeout: 1000 * seconds,
    killSignal: "SIGKILL",
  });
  const [out, errors, code] = await Promise.all([child.stdout.text(), child.stderr.text(), child.exited]);
  const reason =
    errors.match(/SUMMARY: .*|runtime error: .*|panic.*|^\w*[eE]rror.*/m)?.[0] ?? errors.trim().split("\n")[0];
  return { out, lines: out.split("\n").slice(0, -1), code, reason: reason.slice(0, 160) };
}
let next = first;
async function work() {
  while (next < first + count && Date.now() < deadline) {
    const seed = next++;
    const random = randomOf(Math.imul(seed, 0x2c1b3c6d));
    const [mode, family] = [modes[random(modes.length)], families[random(families.length)]];
    const isInferred = !MODES[mode].includes("inference");
    // Few forms keep the types narrow.
    const forms = [...FAMILIES[family].map(list), VALUES].map((all, n) => {
      const some = all.filter(s => mode !== "closed" || s[0] !== "!").map(s => s.replace(/^!/, ""));
      return isInferred
        ? Array.from(
            { length: n === 1 ? 3 + random(10) : 1 + random(n === 2 ? 4 : 2) },
            () => some[random(some.length)],
          )
        : some;
    });
    const [file, exe, profile] = [random(5) ? "mjs" : "cjs", "exe", "profile"].map(end => join(root, `${seed}.${end}`));
    writeFileSync(file, programOf(forms));
    const flags = [...MODES[mode], ...(random(2) ? ["--check"] : [])];
    const build = (...more: string[]) =>
      spawn([process.execPath, join(import.meta.dir, "../../../cli.ts"), file, "-o", exe, ...flags, ...more], 400);
    if (mode === "sealed") (await build("--record", profile), await spawn([exe, 0, 10 << random(9)], 60));
    const made = await ((await Bun.file(profile).exists()) ? build("--profile", profile) : build());
    const built = mode === "closed" && made.out.includes("are dynamic") ? "open" : mode;
    const report = (n: number, head: string, kind: string, detail = "") => {
      const [subject, operation, change] = head.split(" ").map((at, k) => forms[k][+at]);
      if (seen.size < seen.add([built === "closed", family, operation, kind.replace(/0x\w+/g, "")].join()).size)
        console.log([`${file} ${n} ${flags.join(" ")}`, built, kind, subject, operation, change, detail].join("\t"));
    };
    if (made.code) report(0, "-1", `build ${made.reason}`);
    const start = (seed % 9973) * 1e5;
    for (
      let n = start, runs = 0, end = n + (isInferred ? 3000 : 60000) * +(env.CASES ?? 1);
      !made.code && n < end && runs++ < 40 && Date.now() < deadline + 30_000;
    ) {
      const stop = Math.min(n + 3000, end);
      const { lines, code, reason } = await spawn([exe, n, stop], 60);
      const done = lines.length >> 1;
      // The limits are for one case, and --check uses no memory twice.
      const isSpent = done > 0 && (code === 137 || reason.includes("out of memory"));
      if (code && !isSpent) report(n + done, lines[2 * done] ?? "-1", `END ${code} ${reason}`);
      if (env.DIFFER) {
        const wanted = (await spawn([process.execPath, file, n, n + done], 60)).lines;
        const differs = [...wanted.keys()].filter(k => k & 1 && wanted[k] !== lines[k]);
        const other = env.NODE && differs.length ? (await spawn([env.NODE, file, n, n + done], 60)).lines : wanted;
        for (const k of differs.sort((a, b) => wanted[a].length - wanted[b].length))
          if (other[k] === wanted[k])
            report(n + (k >> 1), lines[k - 1], "differs", `${wanted[k].slice(0, 70)} ≠ ${lines[k].slice(0, 70)}`);
      }
      totals[built] = (totals[built] ?? 0) + done;
      n += done + +(!!code && !isSpent);
    }
    rmSync(exe, { force: true });
  }
}
await Promise.all(Array.from({ length: +(env.JOBS ?? availableParallelism()) }, work));
console.log(`seeds ${first} to ${next - 1}: ${JSON.stringify(totals)} cases, ${seen.size} findings`);
if (seen.size) process.exit(1);
rmSync(root, { recursive: true });
