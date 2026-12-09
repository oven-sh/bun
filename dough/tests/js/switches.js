// Switches, and what stands in for them
const show = f => { try { return JSON.stringify(f(), (k, v) => (v === undefined ? "u" : Object.is(v, -0) ? "-0" : typeof v === "bigint" ? v + "n" : v !== v ? "NaN" : v)); } catch (e) { return e.name + ": " + e.message; } };
let made = 0, seed = 7;
const fresh = (args, body) => new Function(args, body + " // " + made++), below = n => ((seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) >>> 8) % n;
const anew = s => ["<", s.slice(0, 1), s.slice(1), ">", ""].join("").slice(1, -1), words = "a ab if do for let var try new case else enum this null true void with break catch class const false super throw while yield é 世 世界 + - * / % == != === !== <= >= && || ?? ... aa bb cc dd ee ff gg hh".split(" ");
const odd = [-1, -0, 0.5, NaN, 2 ** 31, -(2 ** 31), 2 ** 31 - 1, 2 ** 32, 2 ** 32 + 1, 65536, 65537, 256, 255, "0", "1", "", "zz", null, undefined, true, false, 1n, {}, [1], new String("a"), new Number(1), Symbol.iterator, "a".repeat(70), "i" + "f".repeat(1), "世" + "界"];
const labels = { dense: n => Array.from({ length: n }, (_, k) => k), later: n => Array.from({ length: n }, (_, k) => k + 40), sparse: n => Array.from({ length: n }, (_, k) => k * 7 + 3), wide: n => Array.from({ length: n }, (_, k) => k * k * 31),
  signed: n => Array.from({ length: n }, (_, k) => k - 3), twice: n => Array.from({ length: n }, (_, k) => k % (n - 1)), texts: n => words.slice(0, n), units: n => [..."abcdefghijklmnopqrstuvwxyz0123456789+-*/%<>=!&|^~?:;"].slice(0, n),
  both: n => Array.from({ length: n }, (_, k) => (k < n - 2 ? words[k] : k)), again: n => Array.from({ length: n }, (_, k) => words[k % (n - 1)]) };
const values = { small: k => (k * 5) % 23, minus: k => k - 9, large: k => k * 100003, top: k => 250 + k, edge: k => [2147483647, -2147483648, 0][k % 3], bits: k => k % 3 !== 1, words: k => `"w${k % 7}"`, reals: k => k + 0.5,
  any: k => ["1", '"s"', "null", "undefined", "true", "-0", "NaN", "1.5", "0", "false", '""', "7n"][k % 12], same: k => 4, two: k => (k & 1 ? '"x"' : "0") };
const forms = [(c, v, d) => `switch (x) { ${c.map((l, k) => `case ${l}: return ${v(k)};`).join(" ")} default: return ${d}; }`, (c, v, d) => `switch (x) { ${c.map((l, k) => `case ${l}: return ${v(k)};`).join(" ")} } return ${d};`,
  (c, v) => `switch (x) { ${c.map((l, k) => `case ${l}: return ${v(k)};`).join(" ")} }`, (c, v, d) => `let r; switch (x) { ${c.map((l, k) => `case ${l}: r = ${v(k)}; break;`).join(" ")} default: r = ${d}; } return [r, x === x];`,
  (c, v, d) => `let r = ${d}; switch (x) { ${c.map((l, k) => `case ${l}: r = ${v(k)}; break;`).join(" ")} } return r;`, (c, v) => `let r = y; switch (x) { ${c.map((l, k) => `case ${l}: r = ${v(k)}; break;`).join(" ")} } return r;`,
  (c, v, d) => `switch (x) { default: return ${d}; ${c.map((l, k) => `case ${l}: ${k % 3 === 2 ? `return ${v(k)};` : ""}`).join(" ")} } return y;`, (c, v, d) => `let r = 1, q = 2; switch (x) { ${c.map((l, k) => `case ${l}: ${k & 1 ? "r" : "q"} = ${v(k)}; break;`).join(" ")} } return [r, q];`,
  (c, v, d) => `let r = 1; switch (x) { ${c.map((l, k) => `case ${l}: r = ${v(k)}; ${k % 4 ? "break;" : ""}`).join(" ")} default: r = ${d}; } return r;`, (c, v, d) => `let r = 0, s = []; for (let n = 0; n < 3; n++) { switch (n === 1 ? y : x) { ${c.map((l, k) => `case ${l}: r = ${v(k)}; continue;`).join(" ")} default: r = ${d}; continue; } } return r;`,
  (c, v, d) => `let r = 0, s = []; for (let n = 0; n < 3; n++) { s.push(r); switch (n === 1 ? y : x) { ${c.map((l, k) => `case ${l}: r = ${v(k)}; break;`).join(" ")} default: r = ${d}; } } return [s, r];`,
  (c, v, d) => `try { switch (x) { ${c.map((l, k) => `case ${l}: return ${v(k)};`).join(" ")} default: return ${d}; } } finally { log.n++; }`, (c, v, d) => `switch (x) { ${c.map((l, k) => `case ${l}: ${k % 3 === 2 ? `log.n += ${k}; return ${v(k)};` : ""}`).join(" ")} default: log.n--; } return ${d};`,
  (c, v, d) => `switch (x) { ${c.map((l, k) => `case ${l}: log.n ^= ${k}; ${k % 5 ? "break;" : ""}`).join(" ")} default: log.n += 2; } return x === x;`, (c, v, d) => `return ${c.filter((_, k) => k % 3 !== 1).map(l => `x === ${l}`).join(" || ")} ? ${v(1)} : ${d};`,
  (c, v, d) => c.map((l, k) => `if (x === ${l}) return ${v(k)};`).join(" else ") + ` return ${d};`, (c, v, d) => `let r; ${c.map((l, k) => `if (x === ${l}) r = ${v(k)};`).join(" else ")} else r = ${d}; return r;`,
  (c, v, d) => `return ${c.map((l, k) => `x === ${l} ? ${v(k)} : `).join("")}${d};`, (c, v, d) => `var r; do { switch (x) { ${c.map((l, k) => `case ${l}: r = ${v(k)}; break;`).join(" ")} default: return ${d}; } x = y; y = -77; } while (true);`,
  (c, v, d) => `out: { switch (x) { ${c.map((l, k) => `case ${l}: ${k % 3 ? "break out;" : `return ${v(k)};`}`).join(" ")} } return ${d}; } return y;`, (c, v, d) => `const t = 5; switch (x) { ${c.map((l, k) => `case ${l}: return ${k & 1 ? "t" : v(k)};`).join(" ")} } return t;`];
const callers = ["return f(x, y, log)", "return f(x, y, log) ? 1 : 2", "return [f(x, y, log), f(y, x, log)]", "return f(o.a, y, log)", "return typeof f(x, y, log) + (f(x, y, log) == null)"];
for (const [kind, label] of Object.entries(labels)) {
  for (const n of [4, 5, 9, 17, 45]) {
    const all = label(n), written = all.map(l => JSON.stringify(l)), out = [];
    for (const [k, form] of forms.entries()) {
      const names = Object.keys(values), value = values[names[(k + n + made) % names.length]], f = fresh("x, y, log", form(written, value, value(n + 1))), by = fresh("f, x, y, log, o", callers[made % callers.length]), log = { n: 0 }, isNew = made % 3 === 0;
      const some = all.map(l => (isNew && typeof l === "string" ? anew(l) : l)), held = some.map(a => ({ a }));
      for (let i = 0; i < 1500; i++) { const at = below(n); by(f, kind === "units" ? "abcdefghijklmnopqrstuvwxyz0123456789+-*/%<>=!&|^~?:;"[at] : some[at], some[below(n)], log, i & 15 ? held[at] : { a: typeof all[at] === "string" ? anew(all[at]) : all[at] }); }
      const tries = [...all, ...all.map(l => (typeof l === "string" ? anew(l) : l + 1)), ...odd];
      out.push(show(() => [tries.map((x, i) => by(f, x, all[i % n], log, { a: x })), log.n, held.map(o => o.a).join() === all.join()]));
    }
    console.log(kind, n, out.join("|"));
  }
}

// Places where a function goes on
function* steps(n) { for (let i = 0; i < n; i++) { if (i % 3 === 0) yield "a"; else if (i % 3 === 1) yield "b"; yield i; try { yield "t"; } finally { yield "f"; } if (i & 1) continue; yield "e"; } return "r"; }
let text = "";
for (let i = 0; i < 3000; i++) { const it = steps(i % 5); text = ""; for (const v of it) { text += v; if (text.length === i % 23) break; } }
console.log(text, [...steps(4)].join(""));
const machine = fresh("s", "let state = 0, n = 0; for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); switch (state) { case 0: state = c === 60 ? 1 : 0; break; case 1: state = c === 47 ? 2 : 3; break; case 2: if (c === 62) state = 0, n--; break; case 3: state = c === 62 ? (n++, 0) : c === 34 ? 4 : 3; break; case 4: if (c === 34) state = 3; break; } } return n * 8 + state");
let sum = 0;
for (let i = 0; i < 3000; i++) sum += machine('<a b="<>">x</a><' + "<>/\"ab".slice(i % 6));
console.log(sum);

// Where a result is more than a value
const table = (give, end) => `switch (x) { ${[0, 1, 2, 3, 4, 5, 6].map(k => `case ${k}: ${give} ${k * 3};${end}`).join(" ")} default: ${give} -1;${end} }`, inTexts = s => s.replace(/case (\d)/g, 'case "t$1"');
const settings = [s => `return function* (x) { ${s("return", "")} }`, s => `return function* (x) { yield 1; ${s("return", "")} }`, s => `return function* (x) { let r; ${s("r =", " break;")} yield r; yield r + 1; }`, s => `return async function (x) { ${s("return", "")} }`,
  s => `return async function (x) { await 0; let r; ${s("r =", " break;")} await 0; return r; }`, s => `const C = function (x) { this.a = 1; ${s("return", "")} }; return x => new C(x)`, s => `const C = class extends Object { constructor(x) { super(); ${s("return", "")} } }; return x => new C(x)`,
  s => `return x => { for (const e of log.over()) { ${s("return", "")} } }`, s => `return x => { try { ${s("return", "")} } catch (e) { return "caught"; } }`, s => `return x => { let r = 0; try { ${s("r =", " break;")} if (r > 9) throw r; } catch (e) { return [e, r]; } finally { log.n++; } return r; }`,
  s => `return x => { let r; const read = () => r; ${s("r =", " break;")} return read(); }`, s => `return x => { ${s("r =", " break;")} let r; return r; }`, s => `return x => ({ get g() { ${s("return", "")} } }).g`, s => `return x => [x, x + 1].map(x => { ${s("return", "")} })`,
  s => `return x => { let n = 0; for (let r = 0; r < 20; r++) { n++; ${s("r =", " break;").replace("r = -1", "r = 30").replace("r = 0", "r = 25")} x = 9; } return n; }`, s => `return function f(x) { ${s("return", "").replace("return 9;", "return f(x + 1);")} }`, s => `return function (x) { ${s("x =", " break;")} return [x, arguments[0]]; }`];
(async () => {
  for (const setting of settings) {
    for (const way of [s => s, inTexts]) {
      const log = { n: 0, over: () => ({ [Symbol.iterator]: () => ({ next: () => ({ done: false }), return: () => (log.n++, {}) }) }) }, f = fresh("log", setting((give, end) => way(table(give, end))))(log), key = k => (way === inTexts ? "t" + k : k);
      const one = async k => { try { const r = f(key(k)); return r?.next ? [r.next(), r.next(), r.next()] : await r; } catch (e) { return e.name; } };
      for (let i = 0; i < 3000; i++) await one(i % 9);
      const got = [];
      for (let k = -1; k < 9; k++) got.push(await one(k));
      console.log(show(() => [got, log.n]));
    }
  }
  const skip = fresh("s", "let i = 0, c; while ((c = s[i]) === ' ' || c === '\\t' || c === '\\n' || c === '\\r' || c === ',' || c === ';') i++; return i"), word = fresh("l", "let i = 0; do i++; while (l[i] === 'aa' || l[i] === 'bb' || l[i] === 'cc' || l[i] === 'dd' || l[i] === 'ee' || l[i] === 'ff'); return i");
  const until = fresh("l", "let n = 0; for (const v of l) { if (v === 1) continue; else if (v === 2) n += 2; else if (v === 3) break; else if (v === 4) continue; else if (v === 5) n += 5; else if (v === 6) return -n; else n++; } return n");
  let all = 0;
  for (let i = 0; i < 5000; i++) all += skip(" \t,;\n\rx ".slice(i % 8)) + word(["", "aa", anew("ff"), "cc", "x", "dd"].slice(i % 4)) + until([i % 8, (i >> 1) % 8, 7, (i >> 2) % 8]);
  console.log(all, skip(""), skip("世"), word([]), until([1.0, -0, "2", 2.5, 5]));
})();
