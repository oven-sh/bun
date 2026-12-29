// See static_tier/ropes.h and repeats.h. With --check, code that reads a rope without flattening it ends the program.

import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { run, scratch } from "./fuzzers/parts/batch";
import { hasTier } from "./tier";

const MODES = {
  closed: [],
  open: ["--without", "closed"],
  parts: ["--without", "inference"],
  sealed: ["--without", "inference", "--sealed"],
};
const PORTABLE: Record<string, string> = process.arch === "x64" ? { SIMDUTF_FORCE_IMPLEMENTATION: "westmere" } : {};
const PRELUDE = `const zero = Math.min(process.argv.length, 0), lazy = (s, n) => s.repeat(n + zero);
  const flat = (s, n) => ((s = lazy(s, n)).includes("\\x7f") ? "" : s);
  let state = 1;
  const below = n => (state = (state * 48271) % 2147483647) % n;
  function digest(s) { let sum = s.length; for (let n = 0; n < s.length; n++) sum = (sum * 31 + s.charCodeAt(n)) | 0; return sum; }`;

/** With Bun, or with "out" in little time. Parts only get their fast paths from a profile. */
async function agrees(
  text: string,
  flags: string[],
  settings: Record<string, string>[] = [{}],
  out?: string,
  seconds = out ? 10 : 600,
) {
  using directory = scratch();
  const [source, exe, profile] = ["main.mjs", "exe", "profile"].map(directory.file);
  await Bun.write(source, PRELUDE + text);
  const expected = out ? { out, errors: "", code: 0 } : await run([process.execPath, source], {}, 600);
  expect(expected).toMatchObject({ code: 0 });
  for (const more of flags.includes("--sealed") ? ["--record", "--profile"].map(flag => [flag, profile]) : [[]]) {
    const command = [process.execPath, join(import.meta.dir, "../cli.ts"), source, "-o", exe, ...flags, ...more];
    expect(await run(command, {}, 600)).toMatchObject({ code: 0 });
    for (const env of settings) expect(await run([exe], env, seconds)).toEqual(expected);
  }
}

/** Each R is a new rope with the text of F. */
const USES = `R ¦ R.length ¦ R[0] ¦ R[9000] === "a" ¦ R.at(-1) ¦ R.charAt(77) ¦ R.charCodeAt(9001) ¦ R.codePointAt(3) ¦ R.slice(1) ¦ R.slice(-9) ¦
  R.slice(2, 200) ¦ R.slice(0, -1) ¦ Buffer.from((R + "a😀").slice(0, -1)).toString("hex") ¦ R.substring(5, 6) ¦ R.substr(3, 300) ¦ R === F ¦ F === R ¦ R == R ¦ R < F ¦ F <= R ¦ R === "abc" ¦ R.localeCompare(R) ¦
  R.indexOf("b") ¦ R.indexOf("7", 9000) ¦ R.indexOf("ab", 5) ¦ F.indexOf(R) ¦ R.lastIndexOf("a") ¦ F.lastIndexOf(R) ¦ R.includes("zz") ¦ F.includes(R) ¦
  R.startsWith("ab") ¦ R.startsWith("a", 5) ¦ R.endsWith("7") ¦ R.endsWith(F.slice(-20)) ¦ F.startsWith(R) ¦ F.endsWith(R) ¦ R.trim() ¦ R.trimEnd() ¦
  R.toUpperCase() ¦ R.toLowerCase() ¦ R.normalize("NFD") ¦ R.isWellFormed() ¦ R.toWellFormed() ¦ R.repeat(2) ¦ R.padEnd(50000, R) ¦ "a".padStart(9, R) ¦
  R.concat(R) ¦ R + R ¦ "é" + R + "€" ¦ R.split("") ¦ R.split("b") ¦ R.split("ab") ¦ R.split(/b/) ¦ F.split(R) ¦ [...R] ¦ Array.from(R) ¦ [R, R].join() ¦
  ["a", "b"].join(R) ¦ [R].join("") ¦ [R, "b", R].sort() ¦ [F].indexOf(R) ¦ [R].includes(F) ¦ R.replace("b", "c") ¦ R.replaceAll("b", "") ¦
  R.replace(/b/g, "[$&]") ¦ R.replace(/b/g, x => x + x) ¦ "ab".replace("b", R) ¦ "ab".replace(/b/g, R) ¦ "ab".replace(/b/g, () => R) ¦ F.replace(R, "") ¦
  /7$/.test(R) ¦ /^ab/.test(R) ¦ /(b)(.)/.exec(R) ¦ R.match(/b/g) ¦ R.search(/7/) ¦ [...R.matchAll(/7/g)] ¦ new RegExp(flat("b", 1), "iu").test(R) ¦
  +R ¦ parseInt(R) ¦ parseFloat(R) ¦ BigInt(R) % 7n ¦ Date.parse(R) ¦ new Set([F]).has(R) ¦ new Map([[R, 1]]).get(F) ¦ JSON.stringify(R) ¦
  JSON.stringify({ a: [R] }, null, 1) ¦ JSON.stringify(JSON.parse(R)) ¦ encodeURIComponent(R) ¦ decodeURIComponent(R) ¦ new Error(R).message ¦
  Buffer.from(R).toString("hex") ¦ Buffer.byteLength(R) ¦ Buffer.from(R, "latin1").length ¦ Buffer.from(R, "utf16le").toString("hex") ¦
  Buffer.alloc(100).write(R) ¦ Buffer.from(F).indexOf(R) ¦ new TextEncoder().encode(R).length ¦ createHash("sha1").update(R).digest("hex")`;
const DYNAMIC_USES = `({ [R]: 1 })[F] ¦ ({ [F]: 1 })[R] ¦ R in {} ¦ [1][R] ¦ Object.hasOwn({ [F]: 1 }, R) ¦ Object.keys(Object.fromEntries([[R, 1]])) ¦
  Object.keys(Object.groupBy([1], () => R)) ¦ Symbol(R).toString() ¦ Symbol.for(R) === Symbol.for(F) ¦ Object(R)[9] ¦ Object.values(R).length ¦
  structuredClone([R]) ¦ escape(R) ¦ btoa(R) ¦ atob(R) ¦ RegExp.escape(R) ¦ Buffer.from(R, "base64").length ¦ Buffer.from(R, "hex").length ¦
  Bun.hash(R) ¦ Bun.stringWidth(R) ¦ Bun.stripANSI(R) ¦ Bun.escapeHTML(R) ¦ path.basename(R) ¦ path.join(R, R) ¦ path.resolve("/", R) ¦
  fs.existsSync(R) ¦ URL.parse(R, "http://a/") ¦ URL.canParse(R) ¦ new URLSearchParams(R) ¦ [...new Intl.Segmenter().segment(R)].length ¦
  new Error(R).stack.slice(0, F.length) ¦ (/b/.test(R), RegExp.rightContext) ¦ (0, eval)("s => s")(R) ¦ Bun.gunzipSync(Bun.gzipSync(R)).length`;
// Bun replaces the lone surrogates of a path, which Node keeps.
const WELL_FORMED_USES = DYNAMIC_USES.replace(/path\.\w+\(.*?\)/g, "$&.toWellFormed()");
const IMPORTS = `import fs from "node:fs"; import path from "node:path";`;
const SHOW = `
  function show(name, use) {
    let sum = 0;
    for (const base of bases) for (const make of makers) for (let n = 0; n < 3; n++)
      try { sum = (sum * 7 + digest(use(() => make(base), make(base).split("").join("")))) | 0; } catch { sum++; }
    console.log(name, sum);
  }`;
/** Under stress, most long strings are compressed during a pause. See static_tier/cold.h. */
const SHOW_COLD = `
  const texts = () => bases.flatMap(base => [base, base.slice(0, 300)]).flatMap(base => [...makers, s => s.toLowerCase()].map(make => make(base)));
  async function show(name, use) {
    let sum = 0;
    const cold = texts().map((s, n) => (n % 2 && digest(s), n % 3 || new Set([..."abcdefghijklmnopq", s]), s));
    await pause();
    for (const [n, s] of texts().entries()) try { sum = (sum * 7 + digest(use(() => cold[n], s))) | 0; } catch { sum++; }
    console.log(name, sum);
  }`;
const SUMS = `
  const bases = [flat("ab c\\n", 2000), flat("ab\\"é", 3000), flat("ab€😀", 2000), flat("1", 9500), flat(" ", 9500)];
  const makers = [s => s + "7", s => s.slice(0, 3) + s.slice(3) + "7", s => s + "€",
    s => JSON.stringify({ s }), s => JSON.stringify([s, 7]) + "\\n", s => s + "\\ud83d" + flat("\\ude00", 1)];`;
const REPETITIONS = `
  const bases = ["ab c7\\n", "ab\\"é", "ab€😀", "17", "  ", "\\ude00b\\ud83d"];
  const makers = [s => lazy(s, 2500), s => lazy(s, 600), s => "".padEnd(9504 + zero, s), s => lazy(flat(s, 2100) + "7", 2),
    s => lazy(lazy(s, 600) + "7", 3), s => "€" + lazy(s, 600) + "7"];`;
const uses = (list: string, isCold = false, ropes = SUMS) => `
  import { createHash } from "node:crypto";
  ${ropes}
  ${isCold ? SHOW_COLD : SHOW}
  ${list
    .split(/\s+¦\s+/)
    .map(
      use =>
        `${isCold ? "await " : ""}show(${JSON.stringify(use)}, (r, F) => String(${use.replace(/\bR\b/g, "r()")}));`,
    )
    .join("\n")}`;

const RANDOM = `
  const pool = ["", "a"], any = () => pool[below(pool.length)];
  const piece = () => flat(["ab", "xyz", "é", "q", "r\\n", "€"][below(below(9) ? 5 : 6)], below([3, 9, 200, 6000][below(4)]));
  const put = s => { pool[below(Math.min(pool.length + 1, 12))] = s.length < 60000 ? s : piece(); };
  let sum = 0;
  const see = s => { sum = (sum * 7 + digest(s)) | 0; };
  const steps = [
    () => put(any() + piece()), () => put(piece() + any()), () => put(any() + any()), () => put(piece() + any() + piece() + any()),
    () => put(any().toUpperCase() + any().slice(below(99))), () => put(any().slice(below(9000))), () => put(any().slice(0, -below(9))), () => see(any()), () => see(any().slice(-below(300))),
    () => { const s = any(), at = below(s.length + 1); see(s.slice(at, at + below(300)) + s.startsWith("ab", at) + s.indexOf("bx", at) + s.charAt(at) + s[at >> 1]); },
    // These lengthen a piece in place.
    () => { let s = any() + "."; for (let n = below(9); n--;) { s += piece(); put(s + "!"); s += "-"; put("<" + s); } put(s); },
    () => { let s = ""; for (let n = below(9); n--;) { s += "ab" + n; put(any() + s); put(s + any()); } },
    () => { const n = below(pool.length); for (let k = below(99); k--;) sum += ((pool[n] += "abc") + "!").length; },
    // Flattening takes room that an append wants too.
    () => { const a = any() + piece(), b = a + "b", c = b + "c", d = "d" + c, e = "e" + d, f = c + "f"; for (const s of [a, b, c, d, e, f]) if (below(3)) see(s);
      let s = [b, c, d][below(3)]; for (const t of [e, f]) s += t; see(s), see(e), see(f), put(below(2) ? c : d); },
    () => { const s = any(), t = piece(); put(s + t), put(s + t + t), put(s + t.slice(0, -1)); },
  ];
  for (let n = 0; n < 12000; n++) { steps[below(steps.length)](); /* pause */ }
  console.log(sum);`;

const TEXTS_OF_JSON = `
  import { createHash } from "node:crypto";
  const odd = [0, 1, 8, 9, 10, 11, 12, 13, 31, 32, 34, 92, 127, 128, 255, 256, 0x122, 0x7ff, 0x800, 0xd7ff, 0xd800, 0xdbff, 0xdc00, 0xdfff, 0xe000];
  function text() {
    const [length, kinds, rarity] = [below([20, 120, 2100, 9000][below(4)]), [12, 15, 20, 25][below(4)], [1, 9, 300][below(3)]];
    let s = "";
    while (s.length < length) s += below(rarity) ? "a" : kinds > 15 && !below(4) ? "😀" : String.fromCharCode(odd[below(kinds)]);
    return below(9) ? s : s.slice(below(s.length + 1));
  }
  const texts = Array.from({ length: 200 }, text), any = () => texts[below(200)], kept = [];
  const sha = x => createHash("sha1").update(x).digest("hex");
  for (let n = 0; n < 600; n++) {
    const list = Array.from({ length: below(30) }, () => ({ [any()]: any() + any(), n }));
    const s = below(5) ? JSON.stringify(list, null, below(3)) : JSON.stringify([any().toUpperCase(), flat("x", 9000)]);
    list.fill(0), kept.push(below(3) ? s : any() + s + any()); /* pause */
    if (n % 20 === 19) for (const s of kept.splice(0)) console.log(s.length, s.isWellFormed(), Buffer.byteLength(s), sha(s), sha(Buffer.from(s)), 
      digest(s.slice(-9)), digest(s.substr(below(s.length), below(2000))), s.indexOf('"n"', s.length - below(2000)), digest(s));
  }
  // A read goes on from where the last one has got to, also within a string.
  for (let n = 0; n < 200; n++) {
    const s = JSON.stringify(Array.from({ length: 4 }, () => any().repeat(1 + below(9))));
    for (let k = 0, at = 0; k < 16; k++, at += below(7000) - 1500) console.log(digest(s.substr(at, below(1500))));
  }`;
const PARSED_JSON = `
  const pick = list => list[below(list.length)], units = ["a", "7", "-", "é", "€", "😀", "\\ud83d", "\\0", '"', "\\\\", "\\n", '":', "__proto__"];
  // The lengths spell quotes and backslashes in a draft.
  const text = () => pick([flat, lazy])(pick(units) + pick(["", pick(units)]), pick([0, 1, 2, 34, 92, 96, 97, 290, 348, 0x2222, 0x5c5c, below(3000)]));
  const texts = Array.from({ length: 60 }, text), any = () => [s => s, s => s, s => s.slice(below(9)), s => s + pick(texts)][below(4)](pick(texts));
  function value(depth) {
    const items = Array.from({ length: depth && below(depth > 1 ? 5 : pick([5, 5, 40])) }, () => value(depth - 1));
    if (!depth) return pick([any, any, any, () => below(99) / 4, () => null, () => true, () => undefined, () => new Date(below(1e9))])();
    return pick([() => items, () => [[[[[[[[{ items }]]]]]]]], () => Object.fromEntries(items.map((v, n) => [pick([any(), "k" + n, "k" + n, n]), v]))])();
  }
  const show = v => (typeof v === "string" ? digest(v) : v && typeof v === "object" ? digest(Array.isArray(v) + Object.entries(v).flat().map(show).join()) : v);
  const kept = [];
  for (let n = 0; n < 150; n++) {
    let own = any() + ".";
    for (let k = 0; k < 2; k++) own += "ab", kept.push(JSON.stringify(below(9) ? [value(below(3)), own] : own, null, below(3))); /* pause */
    if (n % 20 !== 19) continue;
    for (const s of kept.splice(0)) {
      const [first, second] = [JSON.parse(s), JSON.parse(s)];
      for (let k = 0, last = first.at(-1); k < 3; k++) last += "!", state += last.charCodeAt(0);
      if (Array.isArray(first)) first.fill(0);
      console.log(show(second), digest(s), show(JSON.parse(s)), JSON.stringify(second) === JSON.stringify(JSON.parse(s)));
    }
    for (const wrong of ['"\\0"', '["\\0abcd"]', '{"\\0abcd":1}', '"\\\\\\0abcd"'])
      try { console.log(JSON.parse(flat(wrong, 1))); } catch (e) { console.log(e.name); }
  }`;
const CLONED_JSON = `
  const list = Array.from({ length: 5000 }, (_, n) => ({ n, text: (n + flat(" a line\\n", 50)).toUpperCase(), sign: "€" }));
  const before = process.memoryUsage.rss(), all = Array.from({ length: 50 }, () => JSON.parse(JSON.stringify(list)));
  console.log(process.memoryUsage.rss() - before < 50e6, all.every(copy => copy.every((o, n) => o !== list[n] && o.text === list[n].text)));`;
// One wide character makes all lines wide, until they are read again. Half of them are equal.
const CLONED_LINES = `
  const lines = n => Buffer.from(Array.from({ length: 400 }, (_, k) => (k % 2 && n + " " + k) + flat("x", 500)).join("\\n") + "\\n€").toString().split("\\n");
  const all = Array.from({ length: 200 }, (_, n) => JSON.parse(JSON.stringify(lines(n)))), used = (Bun.gc(true), process.memoryUsage().heapUsed);
  console.log(used < 33e6 || used, all.every((copy, n) => copy.join() === lines(n).join()));`;
const UNREAD_JSON = `
  const list = [flat("a line\\n", 1e5), "€"], before = process.memoryUsage.rss();
  const all = Array.from({ length: 200 }, (_, n) => (JSON.stringify([list, n]) + "\\n").toWellFormed());
  for (const s of all) state += Buffer.from(s).length - Buffer.byteLength(s) + s.slice(0, 9).indexOf("[");
  console.log(state, process.memoryUsage.rss() - before < 50e6, all.length);`;

/** Reads near the ends of the blocks of cold.h, which have so many characters. */
const coldBlocks = (block: number, rounds: number, pause: string) => `
  import { createHash } from "node:crypto";
  const sha = x => createHash("sha1").update(x).digest("hex").slice(0, 8), pick = list => list[below(list.length)];
  const edge = () => Math.max(below(4) * ${block} + pick([0, 0, 256, below(${block})]) + below(9) - 4, 0);
  const noise = (size, range = 256) => Buffer.alloc(size).map(() => below(range));
  const among = items => size => Array.from(noise(size, items.length), n => items[n]).join("");
  const kinds = [size => noise(size).toString("base64"), size => noise(size).toString("base64url"), size => noise(size, 20 + below(236)).toString("latin1"),
    among(["😀", "😁", "a"]), among([..."abcdefg€é\\"\\n\\x01"]), among(["word ", "\\\\", "é"])];
  function text() {
    const size = Math.max(edge(), 300), at = edge(), s = pick(kinds)(size).slice(0, size);
    const made = s.slice(0, at) + pick(["", "", "=", "==", " ", "\\r\\n\\r\\n", "\\ud83d", "😀", pick(kinds)(below(size))]) + s.slice(at);
    return JSON.parse(JSON.stringify(below(4) ? made.toWellFormed() : made));
  }
  const reads = [s => JSON.stringify(s), s => sha(JSON.stringify([s, s, s, s, s, s, s, s, s])), s => sha(s), s => sha(Buffer.from(s + "!")), s => s.isWellFormed() + "" + Buffer.byteLength(s),
    s => JSON.stringify(Array(40).fill(s)).substr(edge(), below(4000)), s => s.slice(edge(), edge()), s => s.substr(edge() - below(99), below(300)), s => s.charAt(edge()) + s.endsWith("="),
    s => "" + s.indexOf(s.substr(Math.max(edge() - below(3), 0), pick([1, 9, 255, 256, 257, 300])), below(2) * edge()), s => "" + s.includes("none"), s => s + s.slice(0, 9)];
  for (let round = 0; round < ${rounds}; round++) {
    // Such a sum has only a share of its last piece.
    const texts = Array.from({ length: 60 }, text), first = flat("x", 9000), sums = texts.map(s => (first + s).slice(0, -1 - below(9)));
    const drafts = texts.map(s => JSON.stringify(Array(9).fill(s)));
    await ${pause};
    for (const list of [texts, drafts, sums, texts]) console.log(list.map(s => digest(pick(reads)(s) + pick(reads)(s))).join());
    console.log(texts.map(digest).join());
  }`;
const AT_WORK = `
  const kept = [], rss = process.memoryUsage.rss, before = rss(), cpu = () => process.cpuUsage().user;
  for (let n = 0; n < 500; n++) {
    kept.push(JSON.parse(JSON.stringify(flat("€ line " + n + "\\n", 3000))));
    // It never rests.
    for (const end = performance.now() + 12; performance.now() < end; await pause()) globalThis.last = Array.from({ length: 999 }, (_, k) => [k]);
    if (n % 250 === 249) for (const s of kept) state += s.includes("none") + !s.isWellFormed() + !JSON.stringify([s, s]).length;
  }
  const grown = rss() - before, time = (list, start = cpu()) => { for (let n = 0; n < 5000; n++) JSON.stringify(list).charCodeAt(70000); return cpu() - start; };
  console.log(state, grown < 20e6 || grown, time(kept.slice(100, 102)) < 1.5 * time([100, 101].map(n => flat("€ line " + n + "\\n", 3000))));`;

const PAUSE = "const pause = () => new Promise(setImmediate);";
// Each starts something with a string, and returns what goes on with it after a pause.
const ACROSS_JOBS = `
  const starts = [
    s => { const it = s[Symbol.iterator](); return () => it.next().value; }, s => { const it = s.matchAll(/b./g); return () => it.next().value; },
    s => { const re = /.../y; return () => re.exec(s); }, s => { const re = new RegExp(s + "|x"); return () => re.source + re.test(s); },
    s => { const m = /(a).(.*)/d.exec(s); return () => m.input + m + m.indices; }, s => (/c/.test(s), () => RegExp.input + RegExp.rightContext),
    s => { const it = new Intl.Segmenter().segment(s)[Symbol.iterator](); return () => it.next().value.segment; },
    s => { const t = new Map([..."abcdefghijklmnopq"].flatMap(c => [[s + c, c], [{}, c]])); return () => t.set({}, 0).get(s + "c") + [...t.keys()]; },
    // The hash of this key is zero.
    s => { const b = Buffer.alloc(s.length), t = new Map([..."abcdefghijklmnopq"].map(c => [{}, c])); b.writeInt32LE(Math.imul(-s.length, 0xa5cb9243)), t.set(b.toString("latin1"), 1); return () => t.get(b.toString("latin1")); },
    s => { const t = new Set([s, s + "!"]); return () => t.has(s.split("").join("")); }, s => { const o = { [s]: 1 }; return () => o[s] + Object.keys(o); },
    s => { const o = Object(s), y = Symbol(s); return () => o[7] + o + y.description; }, s => { const u = new URL("http://a/" + s); return () => u.pathname; },
    s => { Error.stackTraceLimit = 200; const f = n => (n ? [f(n - 1)][0] : new Error(s)), e = f(300); return () => e.stack.split("\\n")[0]; },
    s => { const parts = [s.slice(5, 40), s.slice(50, 90)]; return () => parts + s; }, s => { const parts = [s, s.slice(1)]; return () => parts; },
    s => ((s = [s.slice(1), s.slice(2)]), () => s), s => ((s = s.slice(3)), () => s), s => ((s = [s.slice(1), s.split("").join("")]), () => s),
    s => { const part = s.slice(1, 400); return /c/.test(part), () => RegExp.input + s + part; }, s => { const o = { [s.slice(1, 400)]: s }; return () => Object.entries(o); },
    s => () => (s += "more"), s => { const b = BigInt("1".repeat(s.length)); return () => b % 97n; }, s => { const b = new Blob([s]); return () => b.text(); },
    s => { const it = (function* () { for (const c of s) yield c; })(); return () => it.next().value; },
    s => { const it = (function* () { for (let n = 0; ; n++) if (s.startsWith("ab")) yield s.charCodeAt(n), yield s[n]; })(); return () => it.next().value; },
    s => { const it = (function* () { let t = ""; for (;;) { for (let n = 0; n < 99; n++) t += "abcd"; yield 0; t += s; t += "."; yield t; } })(); return () => it.next().value; },
  ];
  for (const start of starts) {
    const all = [100, 900, 3000].flatMap(n => ["abc", "abc€"].map(s => start(flat(s, n))));
    let sum = 0;
    for (let n = 0; n < 4; n++) { await pause(); for (const next of all) sum = (sum * 7 + digest(String(await next()))) | 0; }
    console.log(sum);
  }`;

// The pieces would be dropped, collected or changed if the rope did not keep them.
const PIECES = `
  const big = flat("Ab", 20000), none = flat("a", 0), built = "ab".repeat(6000) + "!" + "cd".repeat(6000), kept = [];
  const makers = [
    n => big + \`<\${n}>\`.toUpperCase(), n => \`\${n}\`.padEnd(9) + big, n => big.slice(n).toLowerCase() + "!", n => big.slice(n) + big.slice(1, -n - 1),
    n => \`\${big.slice(n).toUpperCase()}\${String(n).repeat(3)}\`, n => JSON.stringify([big.slice(n), String(n).repeat(99)]),
    n => JSON.stringify(big.slice(n).toUpperCase()), n => JSON.stringify(Array.from({ length: 50 }, (_, k) => big.substr(k, 700 + n))),
    n => (big + JSON.stringify([big, n])).slice(0, -2), n => [big + n].map(s => (big + big + s).slice(0, -5))[0], n => built + n,
    // The room that the append has claimed may look like the end of its operand.
    n => { let s = flat("a", 30000); for (let k = 0; k < 3; k++) digest((s += "b")); const t = s.slice(-9001, -1) + ["b\\0", "bb"][n % 2]; for (let k = 0; k <= zero; k++) s += t; return t + s; },
    n => { const was = flat("x", 300 + n); let s = was; s += \`\${none}\${none}\`; s = \`\${s}\${none}\${none}\`; for (let k = 0; k < 3; k++) s += "y"; return was + s.length; },
  ];
  for (const make of makers) {
    for (let n = 0; n < 70; n++) kept.push(make(n));
    console.log(kept.splice(0).reduce((sum, s) => (sum * 7 + Buffer.from(s).length + digest(s)) | 0, 0));
  }`;
const SMALL_PIECES = `
  const big = flat("ab", 20000), kept = [], before = process.memoryUsage.rss(), part = n => flat("a" + (n % 10), 4e5).slice(0, 200);
  for (let n = 0; n < 200; n++) kept.push(big + part(n), JSON.stringify([big, part(n)]));
  console.log(process.memoryUsage.rss() - before < 60e6, kept.length);`;

// Each of these would copy about 500 GB.
const LOOPS = `
  let s = "", kept = "", sum = 0;
  const big = flat("ab", 1e6), none = flat("a", 0);
  const steps = [
    () => (s + "!").length, () => ("!" + s).length, () => ("<" + s + ">").length, () => (s + "€").length, () => (kept = s + "!").length,
    () => +(s + "!").endsWith("!"), () => (s + "!?").slice(-2).length, () => (none + big + none).length, () => (big + "!").indexOf("b"),
    () => (s + "!").charCodeAt(s.length), () => (s + "!")[s.length].length, () => (s = (s + ",").slice(0, -1)).length, () => { const was = s; s += "no"; s = was; return 0; },
  ];
  for (const step of steps) {
    s = big;
    for (let n = 0; n < 2e5; n++) s += "abcd", sum += step();
    console.log(s === big + flat("abcd", 2e5));
  }
  for (let n = 0; n < 2e5; n++) s = "abcd" + s, sum += ("!" + s).length;
  console.log(sum > 0 && s + "!" === flat("abcd", 2e5) + kept);`;

// The states of a growing string share a buffer, in whichever order they are read.
const STATES = `
  const line = flat("abc", 3000), before = process.memoryUsage.rss();
  for (const grow of [s => s + line, s => line + s, s => "(" + s + line, s => s + line + "€"])
    for (const order of [n => n, n => 499 - n, () => below(500)]) {
      let s = flat("ab", 1e4);
      const all = Array.from({ length: 500 }, () => (s = grow(s)));
      for (let n = 0; n < 500; n++) all[order(n)].lastIndexOf("c") > 0 || console.log(n);
      if (process.memoryUsage.rss() - before > 200e6) console.log(all.length);
    }
  for (const grow of [s => s + line, s => ((s + line).length ? s + line : s), s => ((s + (line + "!")).length ? s + (line + "!") : s)])
    for (let n = 0, s = line; n < 6000; n++) { const was = s; s = grow(s); was.lastIndexOf("c") > 0 || console.log(n); }
  // Each step returns a text to keep and the next state.
  for (const step of [s => [s.slice(0, -1 - below(99)), s], s => [s, s.slice(0, -1)], s => [(s += line).slice(0, -1), s], s => [s + line, s + line]]) {
    let s = flat("ab", 5e5) + line;
    const all = Array.from({ length: 500 }, () => { const both = step(s); return (s = both[1]), both[0]; });
    if (!all.every(t => t.lastIndexOf("c") > 0) || process.memoryUsage.rss() - before > 400e6) console.log(all.length);
  }
  console.log(true);`;

// Texts that are built recursively. Some parts are read, kept or appended to on the way.
const TREES = `
  const kept = [];
  const leaf = () => (["ab", "\\xe9\\n", "cde", "\\u3042", "\\ud83d\\ude00"][below(below(9) ? 3 : 5)] + below(99)).repeat([0, 2, 60, 90, 130, 900][below(6)]).slice(below(3));
  const reads = [digest, s => s.slice(-9), s => s.slice(0, -3) + "!", s => s.charAt(300), s => s.charCodeAt(), s => Buffer.from(s).toString("hex"), s => JSON.stringify([s])];
  const sums = [
    f => "(" + f() + "," + f() + ")",
    f => \`<a>\${f()}</a>\${below(2e6)}<b>\${f()}</b>\`,
    f => f() + f(),
    f => { const s = f(); return s + "" + s; },
    f => { let s = "<ul>"; for (let n = below(5); n--; ) s += f(); return s + "</ul>"; },
    f => { let s = f(); for (let n = below(4); n--; ) s += \`<li id="\${n}">\${f()}</li>\${n > 1 ? s : ""}\`; return s; },
    f => { let s = f(); for (let n = 0; n < 4; n++) { s += n === 1 ? s : "ab"; if (n === 2) kept.push(s + f()); } return s; },
  ];
  function tree(depth) {
    const s = depth ? sums[below(sums.length)](() => tree(depth - 1)) : leaf();
    if (!below(40)) console.log(digest(String(reads[below(reads.length)](s))));
    if (!below(30)) kept.push(s);
    return s;
  }
  for (let n = 0; n < 150; n++) console.log(digest(tree(n % 7)), kept.splice(0, 3).map(digest).join());`;

const RANDOM_REPEATS = `
  import { createHash } from "node:crypto";
  const sha = x => createHash("sha1").update(x).digest("hex"), pick = list => list[below(list.length)];
  const letters = ["a", "b", "\\"", "é", "€", "😀", "\\ud83d", "\\ude00"], pool = ["ab"], any = () => pick(pool);
  const word = (count, kinds = pick([2, 4, 4, 6, 8])) => Array.from({ length: count }, () => letters[below(kinds)]).join("");
  const fresh = () => word(pick([1 + below(18), below(300), 254 + below(5), 2046 + below(5), 4094 + below(5)]));
  const text = word(30000, 4), unit = () => (below(2) ? fresh() : below(4) ? any() : text.substr(below(9000), below(2000)));
  const size = () => pick([below(40), 254 + below(5), 510 + below(5), 1022 + below(5), 4094 + below(5), 8170 + below(30), below(30000)]);
  const times = s => Math.floor(size() / (s.length || 1)) + below(3);
  const put = s => { pool[below(Math.min(pool.length + 1, 40))] = s.length < 60000 ? s : "ab"; };
  const makers = [
    s => s.repeat(times(s)), s => s.repeat(times(s)), s => s.repeat(2).repeat(2), s => "".padEnd(size(), s), s => word(3).padEnd(size(), s), s => any().padStart(size(), s),
    s => new Array(times(s)).join(s), s => [null, undefined, null, below(2) ? null : "x"].join(s), s => s + s, s => s + any(), s => word(2) + s + word(2),
    s => s.slice(0, -below(9)), s => JSON.stringify([s]), s => String.raw({ raw: ["<", word(2), any()] }, s, below(9)),
    s => { for (const end = size(); s && s.length < end; ) s += s; return s; },
    // These append to a unit.
    s => { s += "."; for (let n = below(9); n--; ) { put(s.repeat(3)); s += word(2); put("".padEnd(size(), s)); s += "-"; } return s; },
    s => { for (let n = 0; n < 3; n++) { s += "ab"; s += "cd"; s += s.repeat(2); } return s; },
    // Under stress, these share their texts.
    s => s.replace(word(2), word(below(3))), s => any().replace(/b"é/, s), s => any().replaceAll(word(5, 4), word(3)), s => any().replace(/ab"éb|^$/g, "€"),
    s => any().replace(/$/g, s), s => any().replace(/(a)b"é/g, "[$1$&]"),
    s => text.substr(below(9000), below(2000)) + word(2), s => \`\${s}-\${any()}-\${any()}\`,
  ];
  const reads = [s => s, s => s.charAt(below(s.length + 1)), s => "" + s.codePointAt(below(s.length + 1)), s => s.substr(below(s.length + 1), below(300)),
    s => { let sum = 0; for (let n = below(s.length + 1), end = Math.min(n + below(5), s.length); n < end; n++) sum = 31 * sum + s.charCodeAt(n); return "" + sum; },
    s => s.substr(below(s.length + 1), below(5000)), s => "" + s.indexOf(word(2), s.length - below(400)), s => "" + s.lastIndexOf(word(2)), s => "" + s.endsWith(word(1)),
    s => "" + s.indexOf(s.substr(s.length / 2 - below(30), 20), below(2) * below(s.length + 1)),
    s => Array.from({ length: below(20) }, () => s.charCodeAt(below(s.length + 1))).join(),
    s => "" + s.isWellFormed(), s => "" + Buffer.byteLength(s), s => sha(s), s => sha(Buffer.from(s)), s => [s, "€"].join(), s => "" + (s < any())];
  for (let n = 0; n < 4000; n++) {
    put(pick(makers)(unit())); /* pause */
    if (below(2)) console.log(digest(pick(reads)(any())));
  }
  console.log(pool.map(digest).join());`;

// With a profile, these are in the region, where the next ones would take their places.
const SHORT_LIVED_UNITS = `
  const text = flat("abcdefghijklmnopqrstuvwxyz", 24), kept = [];
  function sum(n) { const s = n + text; return s + s; }
  function template(n) { const s = \`\${n}:\${text}\`; return \`\${s}\${s}\`; }
  function slice(n) { const s = text.slice(n % 9); return s + s; }
  function holes(n) { const s = n + "abc"; return new Array(300).join(s); }
  function edits(n) {
    const s = n + text;
    for (let k = 0; k < 40; k++) kept.push(s.replace("c", "" + k), s.replace(/$/g, "" + k));
  }
  function main() {
    for (let n = 0; n < 2000; n++) kept.push(sum(n), template(n), slice(n), holes(n));
    for (let n = 0; n < 50; n++) edits(n);
  }
  main();
  console.log(kept.map(digest).join());`;
// Each of these would take 100 MB.
const UNREAD_REPEATS = `
  const before = process.memoryUsage.rss(), text = flat("abc", 2e4) + "@", kept = [];
  const makers = [
    (s, size) => s.repeat(size / 9), (s, size) => ("€" + s).repeat(size / 10), (s, size) => s.repeat(size / 27).repeat(3), (s, size) => (s.repeat(size / 27) + "\\n").repeat(3),
    (s, size) => text.substr(s.length, size / 2).padEnd(size / 2, s).repeat(2), (s, size) => "<" + s.repeat(size / 9) + ">", (s, size) => s.padEnd(size, "abc"), (s, size) => s.padStart(size, s),
    (s, size) => new Array(101).join(s.repeat(size / 900)), (s, size) => { for (s = s.repeat(200); s.length < size; ) s += s; return s; },
    (s, size) => ((s = s.repeat(size / 9)).slice(0, 5) && s.charCodeAt(99) && Buffer.byteLength(s) ? s : ""),
  ];
  for (const size of process.env.BUN_STATIC_MEMORY_MB ? [2e6] : [6e3, 1e5, 9e5])
    for (const [k, make] of makers.entries()) {
      for (let n = 0; n < 1e8 / size; n++) kept.push(make(1e7 + n + "-", size));
      if (process.memoryUsage.rss() - before > 70e6 || kept.splice(0).some(s => s.length < size * 0.89)) console.log(size, k);
    }
  console.log(true);`;
// The first loop makes nothing else. What the second keeps lies among what it drops.
const READ_REPEATS = `
  const before = process.memoryUsage.rss(), kept = [];
  for (const count of [600, 4000, 1e5, 2e6]) for (let n = 0; n < 2e8 / count; n++) state += lazy("ab", count).indexOf("c") + 1;
  const dropped = process.memoryUsage.rss() - before;
  for (let n = 0; n < 2e5; n++) { const s = lazy("ab", 550); if (!s.includes("c") && n % 8 === 0) kept.push(s); }
  console.log(state, dropped < 30e6, process.memoryUsage.rss() - before < 70e6, kept.length);`;
const PEAK = `
  import { readFileSync } from "node:fs";
  const peak = () => +/VmHWM:\\s*(\\d+)/.exec(readFileSync("/proc/self/status", "latin1"))[1] >> 10;`;
const FIRST_REPEAT = `${PEAK}
  const text = lazy("ab", 1e8);
  console.log(text.slice(-3), peak() < 150);`;
// The garbage and the text take 200 MB each.
const searchAfterGarbage = (period: number) => `${PEAK}
  const garbage = [], add = count => { while (count--) garbage.push(new Uint8Array(4000 + zero).fill(1)); };
  add(1e4);
  const text = lazy([flat("a", ${period - 1}), "b"].join(""), 2e8 / ${period});
  add(4e4), garbage.fill(null);
  console.log(text.includes("c"), text.indexOf("ba"), peak() < 350);`;
// Each of these would take 300 MB or more.
const SHARED_TEXTS = `
  const head = flat("abc", 800), foot = flat("de", 1200), page = [head, foot].join("@"), text = flat("abcdefg", 9000), kept = [];
  for (const make of [n => \`\${head}\${n}\${foot}\`, n => text.substr(n % 999, 4800) + n, n => page.replace("@", "" + n), n => page.replace(/@/g, "" + n)]) {
    for (let n = 0; n < 7e4; n++) kept.push(make(n));
    console.log(process.memoryUsage.rss() < 300e6);
  }
  console.log(kept.length, kept.at(-1) === head + 69999 + foot);`;
const JOINED_HOLES = `
  const list = new Array(999), see = separator => console.log(digest(list.join(separator)), state);
  see(), see(""), see("ab");
  see({ toString: () => ((list.length = 5), "ab") }), see({ toString: () => ((list.length = 999), "ab") }), see({ toString: () => ((list[998] = 1), "ab") });
  delete list[998];
  for (const holder of [Array.prototype, Object.prototype, list]) {
    (holder[7] = "x"), see("ab");
    Object.defineProperty(holder, 3, { get: () => void state++, set() {}, configurable: true }), see("ab");
    delete holder[7], see("ab"), delete holder[3];
  }
  try { new Array(3000).join(flat("a", 1e6)); } catch (error) { console.log(error.name, error.message); }`;

describe.concurrent.skipIf(!hasTier).each(Object.entries(MODES))("%s", (mode, flags) => {
  const checked = [...flags, "--check"];
  test("a rope reads like its text", () =>
    mode === "closed" ? agrees(uses(USES), checked) : agrees(IMPORTS + uses(`${USES} ¦ ${DYNAMIC_USES}`), checked));
  test("random sums", () =>
    agrees(RANDOM, checked, [{}, { BUN_STATIC_STRESS: "2" }, { BUN_STATIC_STRESS: "3", BUN_STATIC_AUDIT: "1" }]));
  test("a rope keeps its pieces", () =>
    agrees(
      PIECES,
      checked,
      ["", "2"].map(seed => ({ BUN_STATIC_STRESS: seed })),
    ));
  test("a repetition reads like its text", () =>
    mode === "closed"
      ? agrees(uses(USES, false, REPETITIONS), checked)
      : agrees(IMPORTS + uses(`${USES} ¦ ${WELL_FORMED_USES}`, false, REPETITIONS), checked));
  test("random repetitions", () =>
    agrees(RANDOM_REPEATS, checked, [
      {},
      { BUN_STATIC_STRESS: "2", BUN_STATIC_FENCES: "1" },
      { BUN_STATIC_STRESS: "3", BUN_STATIC_AUDIT: "1" },
    ]));
  test("a unit outlives its owner", () => agrees(SHORT_LIVED_UNITS, checked, [{}, { BUN_STATIC_STRESS: "2" }]));
  test("a repetition that nothing reads is not written", () =>
    agrees(UNREAD_REPEATS, flags, [{}, { BUN_STATIC_MEMORY_MB: "1000" }], "true\n", 60));
  test("nor is a huge one at the start of a program", () =>
    agrees(FIRST_REPEAT, flags, [{ BUN_STATIC_MEMORY_MB: "150" }], "bab true\n", 60));
  test("repetitions that are read leave no more garbage than other strings", () =>
    agrees(READ_REPEATS, flags, [{}], "1 true true 25000\n", 60));
  test("templates, excerpts and edits that fill the heap share their texts", () =>
    agrees(SHARED_TEXTS, flags, [{}], "true\n".repeat(4) + "280000 true\n", 60));
  if (mode === "open" || mode === "parts") test("holes are joined", () => agrees(JOINED_HOLES, checked));
  if (flags.includes("inference")) {
    test.each([10, 5000])("a search makes room for a repetition of %d characters", period =>
      agrees(searchAfterGarbage(period), flags, [{ BUN_STATIC_MEMORY_MB: "350" }], `false ${period - 1} true\n`, 60),
    );
    test("random texts of JSON", () => agrees(TEXTS_OF_JSON, checked, [{}, { BUN_STATIC_STRESS: "2" }, PORTABLE]));
    for (const [name, text] of Object.entries({
      reads: IMPORTS + uses(`${USES} ¦ ${DYNAMIC_USES}`, true),
      sums: RANDOM,
      JSON: TEXTS_OF_JSON,
      "parsed JSON": PARSED_JSON,
      repetitions: RANDOM_REPEATS,
      holders: ACROSS_JOBS,
      blocks: coldBlocks(1000, 40, "pause()"),
    }))
      test("compressed strings: " + name, () =>
        agrees(PAUSE + text.replace("/* pause */", "if (n % 19 === 0) await pause();"), checked, [
          { BUN_STATIC_STRESS: "2x100" },
        ]),
      );
    if (mode === "sealed") {
      test("strings are compressed at rest", () => agrees(coldBlocks(32768, 1, "Bun.sleep(33e3)"), flags));
      // It spins for six seconds, and times itself.
      test("strings are compressed at work, and expanded if they are read much", () =>
        agrees(PAUSE + AT_WORK, flags, [{}], "1 true true\n", 600));
    }
    test("random trees", () => agrees(TREES, checked, [{}, { BUN_STATIC_STRESS: "2" }]));
    test("JSON that is only encoded takes no room", () => agrees(UNREAD_JSON, flags, [{}], "1 true 200\n"));
    test("JSON that has just been written is parsed", () =>
      agrees(PARSED_JSON, checked, [{}, { BUN_STATIC_STRESS: "2" }, PORTABLE]));
    test("a clone by way of JSON shares its long strings", () => agrees(CLONED_JSON, flags, [{}], "true true\n"));
    test("and still has narrow ones, and one of each", () => agrees(CLONED_LINES, flags, [{}], "true true\n"));
    test("small pieces do not keep their texts", () => agrees(SMALL_PIECES, flags, [{}], "true 400\n"));
  }
  test("the states of a string are not copied", () => agrees(STATES, flags, [{}], "true\n"));
  test("a sum that nothing reads is not copied", () => agrees(LOOPS, flags, [{}], "true\n".repeat(14)));
});

test.concurrent.skipIf(!hasTier)("the characters of a rope get a fence", async () => {
  using directory = scratch();
  const [source, exe] = ["main.mjs", "exe"].map(directory.file);
  const text = `let sum = 0; for (let n = 0; n < 2000; n++) sum += flat("ab", 600 + 3 * n).length; console.log(sum);`;
  await Bun.write(source, PRELUDE + text);
  const command = [process.execPath, join(import.meta.dir, "../cli.ts"), source, "-o", exe, "--check"];
  expect(await run(command, {}, 600)).toMatchObject({ code: 0 });
  const { errors } = await run([exe], { BUN_STATIC_FENCES: "1", BUN_STATIC_STATS: "1" }, 600);
  expect(Number(/fences: (\d+)/.exec(errors)?.[1])).toBeGreaterThan(2000);
});

describe.concurrent.skipIf(!hasTier)("a search goes through the pieces of a rope", () => {
  for (const [mode, flags] of Object.entries(MODES))
    test(mode, () =>
      agrees(
        `const word = n => Array.from({ length: n }, () => "abaé€"[below(below(9) ? 3 : 5)]).join("");
        const leaf = () => (below(3) ? word(1 + below(5)) : word(3) + flat("-", 200 + below(9000)) + word(3));
        const sum = depth => (depth && below(5) ? sum(depth - 1) + sum(depth - 1) : leaf());
        for (let n = 0; n < 3000; n++) {
          const s = sum(1 + below(5)), part = flat("-", below(4) ? 0 : below(135)) + word(below(5));
          const at = below(3) ? below(s.length) : below(2) ? below(9) - 4 : s.length + 4 - below(12);
          console.log(n & 1 ? s.indexOf(part, at) : s.lastIndexOf(part, at), s.lastIndexOf(part), s.indexOf(part));
        }`,
        [...flags, "--check"],
        ["2", "3"].map(seed => ({ BUN_STATIC_STRESS: seed })),
      ),
    );
});

describe.concurrent.skipIf(!hasTier)("and through its repetitions, which stay unwritten", () => {
  for (const [mode, flags] of Object.entries(MODES))
    test(mode, () =>
      agrees(
        `const word = n => Array.from({ length: n }, () => "abaé€"[below(below(99) ? 3 : 5)]).join("");
        function leaf() {
          const unit = below(4) ? word(2 + below([3, 30, 900][below(3)])) : lazy(word(2), 600) + word(9), length = 1100 + below(6000);
          return ["".padEnd(length, unit), flat(unit, Math.ceil(length / unit.length)).slice(0, length)];
        }
        for (let n = 0; n < 2000; n++) {
          const leaves = Array.from({ length: 2 + below(4) }, leaf), text = leaves.map(x => x[1]).join("");
          const start = below(text.length), part = text.slice(start, start + 1 + below(below(2) ? 20 : 130)) + word(below(2));
          const sum = () => leaves.reduce((s, x) => s + x[0], "");
          for (const at of [0, start - 1, start, start + 1, below(text.length), text.length]) console.log(sum().indexOf(part, at), sum().lastIndexOf(part, at));
        }`,
        [...flags, "--check"],
        ["2", "3"].map(seed => ({ BUN_STATIC_STRESS: seed })),
      ),
    );
});

/** Each T is a new list of ropes, which only the operation has. Each R is one more. */
const MANY = `T.sort() ¦ T.toSorted() ¦ T.sort((a, b) => a.localeCompare(b)) ¦ T.indexOf(R) ¦ T.lastIndexOf(R) ¦ T.includes(R) ¦ "".concat(...T) ¦
  T.map(Number) ¦ T.map(parseFloat) ¦ T.map(parseInt) ¦ T.filter(parseFloat) ¦ T.flatMap(parseFloat) ¦ T.findLastIndex(Number) ¦ T.every(isNaN) ¦
  [...Float64Array.from(T, parseFloat)] ¦ Array.from(T, parseFloat) ¦ Math.max(...T) ¦ [...new Set(T)] ¦ [...new Map(T.map(s => [s, [R]]))] ¦
  [...Map.groupBy(T, s => s)] ¦ JSON.stringify(T) ¦ JSON.stringify(T.map(s => ({ s })), null, 1) ¦ [T].map(t => R.replace(/-/g, () => t.pop() ?? "")) ¦
  T.map(s => { try { return decodeURI(s + "%"); } catch (e) { return e.name; } }) ¦ [T].map(t => [1, 2, 3, 4].map(() => t.join())) ¦
  [T.reduce((a, b) => a + b)].map(s => [1, 2, 3, 4].map(() => Buffer.from(s).toString()))`;
const DYNAMIC_MANY = `T.sort(parseFloat) ¦ T.toSorted(Object.is) ¦ T.values().map(parseFloat).toArray() ¦ Object.fromEntries(T.map(s => [s, [R]])) ¦
  Object.groupBy(T, parseFloat) ¦ T.map(Set.prototype.add, new Set()).map(set => [...set].pop()) ¦ new Map(T.entries()).forEach(parseFloat) ¦
  await Promise.all(T.map(s => Promise.resolve(s).then(parseFloat))) ¦ T.map(s => { try { return JSON.parse(s); } catch (e) { return e.name; } }) ¦
  Bun.deepEquals(T, T) ¦ Bun.deepEquals(T.map(s => ({ s })), T.map(s => ({ s }))) ¦ Bun.deepEquals(new Map(T.entries()), new Map(T.entries())) ¦
  structuredClone(T) ¦ deserialize(serialize([T, new Map(T.entries()), T.map(s => ({ s }))])) ¦ await new Blob(T).text() ¦ new Intl.ListFormat().format(T) ¦
  T.map(s => new Bun.Glob("*1-").match(s)) ¦ new Database(":memory:").prepare("select " + T.fill("?")).values(T) ¦
  T.reduce(String.prototype.concat.bind("a")) ¦ T.reduce(Array.prototype.concat.bind([R])) ¦ new Blob(T.map((s, n) => lazy(n + "\\ud800", 600))).size ¦
  new Function("t", "let n = 0; for (let i = 1; i < t.length; i++) if (t[i] < t[i - 1]) n++; return n" + " ".repeat(zero))(T)`;
const many = (list: string) => `
  const rope = n => lazy(1e8 + n + "-", 110), ropes = () => Array.from({ length: 20 }, (_, n) => rope((n * 7) % 20));
  ${list
    .split(/\s+¦\s+/)
    .map(use => [JSON.stringify(use), use.replace(/\bT\b/g, "ropes()").replace(/\bR\b/g, "rope(13)")])
    .map(([name, use]) => `console.log(${name}, digest(JSON.stringify([${use}])));`)
    .join("\n")}`;

describe.concurrent.skipIf(!hasTier)("an operation that reads many ropes collects between them", () => {
  const imports = `import { Database } from "bun:sqlite"; import { deserialize, serialize } from "node:v8";`;
  const settings = ["0", "1", "2"].map(seed => ({ BUN_STATIC_READS: "1", BUN_STATIC_STRESS: seed }));
  for (const [mode, flags] of Object.entries(MODES)) {
    const text = mode === "closed" ? many(MANY) : imports + many(MANY + " ¦ " + DYNAMIC_MANY);
    test(mode, () => agrees(text, [...flags, "--check"], settings));
  }

  test.each(["open", "parts"] as const)("and so does each built-in function: %s", async mode => {
    using directory = scratch();
    const [cli, source] = ["../cli.ts", "ropes/builtins.mjs"].map(name => join(import.meta.dir, name));
    const command = [process.execPath, cli, source, "-o", directory.file("exe"), ...MODES[mode], "--check"];
    expect(await run(command, {}, 600)).toMatchObject({ code: 0 });
    const { errors, code } = await run(["exe", "log"].map(directory.file), settings[0], 600);
    const cases = (await Bun.file(directory.file("log")).text()).trim().split("\n");
    expect({ last: cases.pop(), fatal: /^fatal.*/m.exec(errors)?.[0], code }).toEqual({ last: "done", code: 0 });
    expect(cases.length).toBeGreaterThan(50_000);
  });
});

describe.concurrent.skipIf(!hasTier)("the UTF-8 of a sum does not flatten the units of all its repetitions", () => {
  for (const [mode, flags] of Object.entries(MODES))
    test(mode, () =>
      agrees(
        `import { createHash } from "node:crypto";
        let kinds = 0;
        const word = n => Array.from({ length: n }, () => ["a", "b", "é", "€", "😀", "\\ud83d"][below(kinds)]).join("");
        function text(depth) {
          if (!depth) return below(4) ? "".padEnd(1100 + below(300), word(2 + below(5))) : flat(word(9), 1000);
          const unit = below(3) ? text(depth - 1) + word(below(3)) : text(0) + text(depth - 1);
          return "".padEnd(unit.length * (2 + below(2)) + below(2) * below(unit.length), unit);
        }
        const sum = () => Array.from({ length: 20 }, () => text(1 + below(2))).reduce((a, b) => a + b);
        for (let n = 0; n < 15; n++) {
          kinds = 2 + (n % 5);
          console.log(Buffer.byteLength(sum()), sum().isWellFormed());
          console.log(createHash("sha1").update(sum()).update(Buffer.from(sum())).digest("hex"));
        }`,
        [...flags, "--check"],
        ["0", "1", "2"].map(seed => ({ BUN_STATIC_READS: "1", BUN_STATIC_STRESS: seed })),
      ),
    );
});

test.skipIf(!hasTier)("the engine shares the text of a long repetition, as it does any other", async () => {
  using directory = scratch();
  const [source, exe] = ["main.mjs", "exe"].map(directory.file);
  await Bun.write(
    source,
    `import { readFileSync } from "node:fs"; import { serialize } from "node:v8";
    serialize(Array.from({ length: 2000 }, () => "".padEnd(5e4, process.argv[2])));
    console.log(/VmHWM:\\s*(\\d+)/.exec(readFileSync("/proc/self/status", "latin1"))[1] >> 10);`,
  );
  const command = [process.execPath, join(import.meta.dir, "../cli.ts"), source, "-o", exe, ...MODES.parts];
  expect(await run(command, {}, 600)).toMatchObject({ code: 0 });
  const peakWith = async (unit: string) => parseInt((await run([exe, unit])).out);
  // A single character is written at once. Copies would take 100 MB.
  expect((await peakWith("ab")) - (await peakWith("a"))).toBeLessThan(40);
});
