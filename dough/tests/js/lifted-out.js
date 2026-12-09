// What is fetched ahead of loops in loops, of rounds that are written out, and of variables that keep their values
const hash = text => { let sum = 0; for (const c of text) sum = (sum * 31 + c.charCodeAt(0)) | 0; return sum; };
let serial = 0;
const attempt = f => { try { return String(f()); } catch (e) { return e.name; } };

const inner = ["for (let j = 0; j < n; j++) s += o.a[j];", "for (let j = i; j < n; j++) s += o.a[j] + o.b[0];", "let j = 0; while (j < n) s += o.a[j++];", "for (let j = i * 2; j < i * 2 + 2; j++) if (j < n) s += o.a[j];",
  "for (let j = 0; j < 3; j++) if (j < n) s += o.a[j] * o.k;", "for (let j = 0; j < n; j++) for (let k = j; k < n; k++) s += o.a[k] / o.k;", "for (let j = 0; j < n; j++) if (i > 1) s += o.b[j];", "for (let j = 0; j < 3; j++) if ((i + j) & 1) s += n && o.a.length; else s -= n && o.a.length;",
  "for (let j = n; j-- > 0; ) s += o.a[j] % o.k;", "for (let j = 0; j < 2; j++) { if (j < n) s += o.k; W if (j < n) s += o.k; }", "for (let j = 0; j < n; j++) s += o.a[j]; W for (let j = 0; j < n; j++) s += o.a[j];", "for (let j = i; j < i + 3; j++) { if (j & 1) { if (n) s += o.a[0]; W } else if (n) s -= o.a[0]; }"];
const writes = ["", "if (n) o.k++;", "if (n) o.a[0] += 1;", "if (n) o.a = o.b;", "if (n && i === 2) o.a = [7, 8, 9, 10];", "if (i === 1) far(o);", "if (n && i === 2) o.a.length = 2;", "if (n && i === 1) delete o.k;"];
const kinds = [l => l, l => Int32Array.from(l), l => Float64Array.from(l, v => v + 0.5)];
for (const loop of inner) {
  const all = [];
  for (const write of writes) for (const kind of kinds) {
    const run = new Function("o", "n", "far", `/* ${++serial} */ let s = 0; for (let i = 0; i < 4; i++) { ${loop.replaceAll("W", write)} ${loop.includes("W") ? "" : write} } return s;`);
    const usual = () => ({ a: kind([1, 2, 3, 4]), b: kind([5, 6, 7, 8]), k: 3 }), far = o => JSON.parse("1") && o && (o.k = 5);
    for (let r = 0; r < 10; r++) all.push(attempt(() => run(usual(), 4, far)));
    for (const [o, n] of [[null, 0], [{}, 0], [{ a: null, b: 1, k: 0 }, 0], [{ k: 0.5, b: [1], a: "text" }, 3], [usual(), 9], [{ a: [], b: [], k: 0 }, 1], [undefined, 1], [usual(), 2]]) all.push(attempt(() => run(o, n, far)));
  }
  console.log(loop.slice(0, 60), hash(all.join()));
}

const uses = "let s = ''; for (let i = 0; i < 4; i++) { B for (let j = i; j < n; j++) s += x; }  return s;";
const homes = ["return (v, n, far) => { const x = v; return (() => { U })(); };", "return (x, n, far) => (() => { U })();", "return (v, n, far) => { var x = v; return (() => { U })(); };", "return (v, n, far) => { let x = v; return (() => { U })(); };",
  "return (v, n, far) => { const go = () => { U }; if (v === 3) return go(); const x = v; return go(); };", "return (v, n, far) => { const go = () => { U }; if (v === 3) return go(); var x = v; return go(); };",
  "return (x, n, far) => { const change = () => { x = 'other'; }; far.change = change; return (() => { U })(); };", "return function (x, n, far) { far.change = () => { arguments[0] = 'mapped'; }; return (() => { U })(); };",
  "return (x, n, far) => { far.change = text => eval(text); return (() => { U })(); };", "return (v, n, far) => { let go; const it = (function* () { go = () => { U }; yield; var x = v; yield; })(); it.next(); far.change = () => it.next(); return go(); };",
  "return (v, n, far) => { let go; const it = (function* () { go = () => { U }; yield; const x = v; yield; })(); it.next(); far.change = () => it.next(); if (v !== 3) it.next(); return go(); };",
  "return (v, n, far) => { let go; const it = (function* () { go = () => { U }; yield; var x = v; yield; })(); it.next(); far.change = () => it.next(); if (v !== 3) it.next(); return go(); };",
  "return (x, m, far) => { far.change = () => { x = 'other'; }; return JSON.parse(m, (_, n) => { U }); };",
  "return (v, n, far) => { let all = ''; for (const x of [v, 'b']) all += (() => { U })(); return all; };", "return (v, n, far) => { let all = ''; for (let x = 0; x < 2; x++) all += (() => { U })(); return all; };", "return (v, n, far) => { try { throw v; } catch (x) { return (() => { U })(); } };"];
for (const home of homes) {
  const all = [];
  for (const between of ["", "far();", "JSON.parse(i, far.turn);", "if (i === 2 && far.now) far.change?.(\"x = 'evaluated'\");", "if (i === 0 && far.now) far.change?.(\"x = 'evaluated'\");"]) for (const odd of [undefined, true]) {
    const run = new Function(`/* ${++serial} */ ${home.replace("U", uses.replace("B", between))}`)(), far = () => JSON.parse("1");
    far.turn = (_, i) => void (i === 2 && far.now && far.change?.("x = 'evaluated'"));
    for (let r = 0; r < 30; r++) { far.now = r > 20; all.push(attempt(() => run(r < 12 ? 1 : [odd, 2, "t", 3, null, 0.5][r % 6], r % 7 === 6 ? 0 : 3, far))); }
  }
  console.log(home.slice(0, 70), hash(all.join()));
}

const ways = ["a[i * k + j] += 0.5;", "a[i * k] -= 0.25;", "a[-i * k] = 1 / (i * k);", "s += a[i * k] + ':' + 1 / (i * k);", "s += (i * k)[0] + ':' + Object.is(i * k, -0);", "a[0] = i * k; s += 1 / a[0];", "a[i * k]++;", "s += (i & -i) + ':' + (k & -k);", "s += (-k | 0) + ':' + (-k >>> 0) + ':' + -k;",
  "s += (-k + j | 0) + ':' + ((j - -k) >> 1);", "s += 1 / -i + ':' + (-i | 0);", "s += -(k >>> 0) | 0;", "s += -(k * 4096 * 4096) | 0;"];
Object.defineProperty(Number.prototype, "0", { get() { "use strict"; return Object.is(this, -0) ? "minus" : "plus"; }, configurable: true });
for (const way of ways) {
  const all = [], run = new Function("a", `/* ${++serial} */ return k => { let s = 0.5 + ""; for (let i = 0; i < 3; i++) for (let j = 0; j < 2; j++) { ${way} } return s + Object.entries(a); };`);
  for (let r = 0; r < 30; r++) all.push(attempt(() => run([0.5, 1.5, 2.5, 3.5, 4.5, 5.5, 6.5, 7.5, 8.5])(2)));
  for (const k of [0, -0, -1, -2147483648, 2147483647, 0.5, "1", NaN, 3, 1073741824, undefined]) all.push(attempt(() => run([0.5, 1.5, 2.5])(k)));
  console.log(way, hash(all.join()));
}

for (const Kind of [Uint8Array, Int16Array, Int32Array, Float64Array]) {
  const all = [], run = new Function("from", "to", "n", `/* ${++serial} */ let s = 0; for (let i = 0; i < n; i++) s += to[i] = from[i] ^ from[0]; return s + ":" + to;`);
  const whole = () => Kind.from({ length: 8 }, (_, i) => i * 3 + 1);
  for (let r = 0; r < 40; r++) all.push(run(r < 20 || r & 1 ? whole() : whole().subarray(2), r < 30 ? whole() : whole().subarray(1, 7), r === 36 ? 9 : 6));
  console.log(Kind.name, hash(all.join()));
}

for (const way of ["s += a[k + j];", "a[k + j] = j; s += a.length;", "a[k + j] += 1;", "const at = k + j; s += a[at] + ':' + a[at];", "const at = k + j; s += a[at] + ':' + at;", "s += a[i * k + j];", "s += a[j + k] + ':' + (k + j | 0);", "s += (k + j | 0) + ':' + a[k + j];", "s += 'abcdefgh'[k + j];"]) {
  for (const kind of kinds) {
    const all = [], run = new Function("a", "k", "from", "to", `/* ${++serial} */ let s = ""; for (let i = 0; i < 2; i++) for (let j = from; j < to; j++) { ${way} } return s + Object.entries(a);`);
    const some = () => Object.assign(kind([1, 2, 3, 4, 5, 6, 7, 8]), kind === kinds[0] ? { 2147483648: "far", 4294967292: "farther", "-1": "below", "-2147483649": "far below" } : {});
    for (let r = 0; r < 30; r++) all.push(run(some(), 2, 0, 3));
    for (const [k, from, to] of [[2147483647, 0, 3], [2147483647, 2147483644, 2147483647], [-1, 0, 3], [-2147483648, -2, 1], [2, -4, 0], [0.5, 0, 2], ["1", 0, 2], [7, 0, 3], [2, 0, 3]]) all.push(run(some(), k, from, to));
    console.log(way, hash(all.join()));
  }
}

for (const Kind of [Uint8Array, Int16Array, Int32Array, Float32Array, Float64Array]) {
  for (const way of ["s += a[i];", "s += a[i & 3] + ':' + a[(i & 3) + 2];", "a[i] = i + r; s += a[i];", "a[i & 3] += 1;", "s += fixed[i] + ':' + fixed[i & 3] + ':' + fixed[i & 7];", "fixed[i] = r; fixed[i & 3]++;", "s += a[i - 2];", "s += a[k >>> 0];", "if (i < 3) s += a[k];"]) {
    const all = [], whole = Kind.from({ length: 16 }, (_, i) => i + 1), fixed = whole.subarray(3, 9);
    const run = new Function("fixed", `/* ${++serial} */ return (a, n, k, r) => { let s = ""; for (let i = 0; i < n; i++) { ${way} } return s; };`)(fixed);
    const part = (from, to) => Kind.from(whole).subarray(from, to), gone = () => { const it = part(2, 9); it.buffer.transfer(); return it; };
    const once = (a, n, k, r) => all.push(run(a, n, k, r), String(a.length && a), String(a.buffer.detached || new Kind(a.buffer)), String(whole));
    for (let r = 0; r < 30; r++) once(part(r & 3, 8 + (r & 3)), 6, 1, r);
    for (const [a, n, k] of [[part(2, 5), 6, 4], [part(2, 8), 9, -1], [part(15, 16), 3, 1], [part(4, 4), 3, 0], [gone(), 4, 1], [part(0, 16), 18, 2147483647], [part(1, 7), 6, -2147483648], [part(5, 11), 6, 5]]) once(a, n, k, 7);
    console.log(Kind.name, way, hash(all.join()));
  }
}

for (const read of ["s + a", "o.p", "list[0]", "list.length", "bytes[1]"]) {
  const run = new Function("far", `/* ${++serial} */ return (i, o, list, bytes) => { let s = 0, a = i; far(() => s + a, 0);
    for (let c = 0; c < 3; c++) if (i % 31 === 0 && (i > 200 || c === 2)) return ${read};
    far(() => { s++, a++, o.p++, list.unshift(i), bytes[1]++; }, 1); return ${read}; };`)((f, now) => JSON.parse(now, () => now && f()));
  let sum = 0;
  for (let i = 1; i < 400; i++) sum = (sum * 3 + run(i, { p: i }, [1], new Uint8Array(2))) % 1000003;
  console.log(read, sum);
}

for (const body of [
  "for (let i = 0; i < n; i++) { if (flag > 0) { W; return R; } s += R; } return s;",
  "for (let i = 0; i < n; i++) { if (flag > 0) { W; W; s = R; break; } s += R; } return s;",
  "for (let i = 0; i < n; i++) { let j = i; if (j < flag) { W; do { s += R; j++; } while (j < flag); return s; } s += R; } return s;",
  "for (let i = 0; i < n; i++) { if (flag === 3) { W; for (let j = 0; j < n; j++) s += j; W; for (let j = 0; j < n; j++) s -= R; return s + R; } if (i & 1) s++; else if (i & 2) s--; else if (i & 4) s += 2; else if (i & 8) s -= 2; else s += 3; } return s;",
  "try { for (let i = 0; i < n; i++) { if (flag > 0) { W; throw R; } s += R; } } catch (e) { return e; } return s;",
]) for (const [read, write] of [["o.p", "q.p = o.p + 1"], ["l[0]", "k[0] = l[0] + 1"], ["t[0]", "u[0] = t[0] + 1"], ["l.length", "k.push(1)"], ["outer", "outer++"], ["m.size", "m.set(m.size, 1)"]]) {
  const run = new Function(`/* ${++serial} */ let outer = 0; return (o, q, l, k, t, u, m, n, flag) => { let s = 0; ${body.replaceAll("W", write).replaceAll("R", read)} };`)();
  let sum = 0;
  for (let i = 1; i < 300; i++) { const o = { p: i }, l = [i, 2], t = new Int32Array([i, 2]); sum = (sum * 3 + run(o, o, l, l, t, t, new Map(), 5, i % 50 ? 3 : 0)) % 1000003; }
  console.log(body.slice(28, 60), read, sum);
}

for (const body of [
  "for (let i = 0; i < n; i++) { s += l[i & 1] + l[1]; if (i === flag) { W; return R; } } return s;",
  "for (let i = 0; i < n; i++) { s += l[i & 1] + l[1]; if (i === flag) { W; s = R; break; } s += l[0]; } return s;",
]) for (const [read, write] of [["l[2]", "k.push(i)"], ["l[0]", "k.length = 0"], ["l[0]", "k.shift()"], ["l[1]", "k.pop()"], ["l[0]", "k.unshift(7)"], ["l[40]", "k[40] = 1"], ["l[0]", "k.push(1, 2, 3, 4, 5, 6, 7, 8, 9), k[0] = 5"]]) {
  const run = new Function(`/* ${++serial} */ return (l, k, n, flag) => { let s = 0; ${body.replaceAll("W", write).replaceAll("R", read)} };`)();
  let all = "";
  for (let i = 1; i < 300; i++) { const l = [i, 2]; all = (all + run(l, l, 6, i % 9)).slice(-30); }
  console.log(write, read, all);
}

function* some(l, log) { try { yield* l; } finally { log.push("closed"); } }
for (const outer of ["for (const a of l)", "for (const a in l)", "for (const [a] of l.map(it => [it]))", "for (const a of some(l, log))", "for (const a of new Set(l))", "for (const a of l.join(''))", "for (const [a] of new Map(l.map(it => [it, it])))"]) {
  for (const inner of ["for (let r = 1; r < n; r++)", "while (t++ % n < n - 1 && t < 99)", "for (let r = n; r--; )", "for (let r = 1; r < n; r++) for (let q = 0; q < 2; q++)", "for (const r of some([1, 2, 3], log))"]) {
    for (const end of ["return x + t;", "break;", "throw x;", "if (x > 9) continue; return -x;"]) {
      const run = new Function("some", `/* ${++serial} */ return (l, n, log) => { let t = 0, x = 0; w: ${outer} { x = +a; ${inner} { x = x * 3 % 7; if (x === 1) continue w; t++; } ${end} } return "end" + t + x; };`)(some);
      let all = "";
      for (let i = 1; i < 120; i++) { const log = []; try { all += run([1, 2, 3, i % 9, 4], 2 + i % 7, log); } catch (e) { all += "!" + e; } all = (all + log.length).slice(-40); }
      console.log(outer, inner, end, all);
    }
  }
}
