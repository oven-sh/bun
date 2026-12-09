// Short lists that are begun, copied and shifted, and the first properties of functions.
function run(name, all) {
  let h = 0;
  for (let i = 0; i < 400; i++) for (const f of all) { let v; try { v = f(i); } catch (e) { v = e.name; } for (const c of String(v)) h = (h * 31 + c.charCodeAt(0)) | 0; }
  console.log(name, h);
}
const show = a => a.length + ":" + Object.keys(a) + ":" + a.map(v => (typeof v === "object" ? JSON.stringify(v) : v)).join();
const of = n => Array.from({ length: n }, (_, k) => ({ k })), kept = [];
const keep = v => (kept[kept.length > 50 ? 0 : kept.length] = v);
const lists = [of(0), of(1), of(2), of(3), of(4), of(5), of(9), [1, , 3], [, , ,], [0.5, 1.5, 2.5], ["a", 1, null, undefined]];

const long = Array.from({ length: 3000 }, (_, k) => k), text = "a,b\n".repeat(700), late = (all, more) => [...all, ...more];

run("copies", [
  i => show(keep(lists[3].slice())),
  i => show(keep(lists[i % lists.length].slice())),
  i => show(keep(lists[i > 300 ? 6 : 2].slice())),
  i => show(keep(lists[6].slice(i % 11, (i % 11) + (i % 7)))),
  i => show(keep(lists[5].slice(-(i % 8)))) + show(keep(lists[5].slice(0, -(i % 8)))),
  i => show(keep(lists[4].slice(i > 350 ? -2147483648 : 1, i > 370 ? -2147483648 : 2147483647))),
  i => show(keep(lists[4].slice(3, 1))) + show(keep(lists[4].slice(7))) + show(keep(lists[4].slice(4, 9))),
  i => show(keep([...lists[i % lists.length]])),
  i => show(keep([...lists[7]])) + show(keep(lists[7].slice(1))),
  i => { const a = keep(lists[1 + (i & 3)].slice()); for (let k = 0; k < (i & 7); k++) a.push(k); return show(a); },
  i => { const a = keep(lists[1 + (i & 3)].slice()); a.length = 6; return show(a) + (4 in a) + a[3]; },
  i => show(keep([...lists[i % lists.length], ...lists[(i >> 2) % lists.length]])) + show(keep([...lists[2], i, ...lists[7], ...lists[1]])),
  i => { const a = [1, 2], more = () => (a.push(i), a); keep(a); return show(keep([...a, ...more(), ...a])) + show([...a, more().length]); },
  i => show(keep([...lists[3], ...(i > 300 ? "ab" : lists[2])])) + show(keep([...(i > 310 ? new Set([i]) : lists[1]), ...lists[1]])),
  i => { const a = keep([...lists[3]]); a[0] = i; a[5] = 1; return show(a) + show(lists[3]); },
]);

run("begun", [
  i => { const a = keep([]); return show(a); },
  i => { const a = keep([]); for (let k = 0; k < i % 4; k++) a.push({ k }); return show(a); },
  i => { const a = keep([]); for (let k = 0; k < (i > 200 ? 12 : 2); k++) a.push(k); return show(a); },
  i => { const a = keep([]); for (let k = 0; k < (i > 200 ? 0 : 9); k++) a.push(k); return show(a); },
  i => { const a = [i]; for (let k = 0; k < i % 6; k++) a.push(k); return show(keep(a)); },
  i => { const a = [i, "b"]; for (let k = 0; k < i % 5; k++) a.push(k); return show(keep(a)); },
  i => { const a = [i, "b", {}]; for (let k = 0; k < i % 3; k++) a.push(k); return show(keep(a)); },
  i => { const a = [i]; if (i & 1) a.push(1); keep(a).length = 4; return show(a) + (2 in a); },
  i => show(keep(lists[i % 7].filter(o => o.k & 1))) + show(keep(lists[i % 7].map(o => o.k))),
]);

const queue = [];
run("shifted", [
  i => { const a = lists[i % 7].slice(); let s = ""; while (a.length) s += a.shift().k + "/" + a.length; return s + a.shift(); },
  i => { const a = keep([1, , 3, , 5].slice(0, 1 + (i % 5))); return a.shift() + show(a) + a.shift() + show(a); },
  i => { queue.push({ i }); if (i % 3 === 0) queue.push(i); const v = queue.shift(); if (queue.length > 9) queue.length = 1; return JSON.stringify(v) + show(queue); },
  i => { const a = keep(of(4)); if (i > 320) Object.freeze(a); return a.shift().k + show(a); },
  i => { const a = keep(of(5)); if (i > 330) Object.defineProperty(a, "length", { writable: false }); return a.shift().k + show(a); },
  i => { const a = keep([0.5, 1.5, 2.5, 3.5]); return a.shift() + show(a); },
]);

const inc = function (n) { return this.v + n; };
const props = f => Object.getOwnPropertyNames(f).join() + Object.values(f).join();
run("first properties", [
  i => { const f = () => i; f.tag = i; return props(keep(f)) + f(); },
  i => { const f = () => i; f.a = 1; f.b = {}; f.c = 3; return props(keep(f)); },
  i => { const f = () => i; f.a = 1; f.b = 2; f.c = 3; f.d = 4; f.e = 5; f.f = 6; f.g = i; return props(keep(f)); },
  i => { const f = function () {}; if (i > 250) f.prototype.x = 1; f.tag = i; return props(keep(f)) + new f().x; },
  i => { const f = inc.bind({ v: i }); f.listener = inc; return props(keep(f)).length + f(1); },
  i => { const f = () => i; if (i > 260) f.gone = 1, delete f.gone; f.tag = i; return props(keep(f)); },
  i => { const f = () => i; if (i > 270) Object.preventExtensions(f); f.tag = i; return props(keep(f)); },
  i => { const f = () => i; if (i > 280) void f.name; f.tag = i; f.name2 = f.name; return props(keep(f)); },
  i => { const a = keep([i]), m = keep(new Map()), r = keep(/x/); a.extra = i; m.extra = a; r.extra = m; return show(r.extra.extra) + props(r); },
  i => Array.isArray([lists[3], i, "s", inc, null, undefined, new Proxy([], {}), new Uint8Array(1), 1n, Symbol.iterator][i % (i > 300 ? 10 : 6)]),
]);

class Bytes extends Uint8Array {}
class Odd extends Uint8Array { *[Symbol.iterator]() { yield 7; } }
const sum = a => { let t = ""; for (const v of a) t += v + ","; return t; };
const typed = [new Uint8Array([1, 2, 255]), new Float64Array([0.5, -0, NaN]), new Uint32Array([4294967295, 1]), new Int16Array([1, -2, 3, 4]).subarray(1, 3), Bytes.of(4, 5), Odd.of(1), new Uint8Array(0), new BigInt64Array([1n])];
run("over typed arrays", [
  i => { let t = 0; for (const v of typed[0]) t += v; return t; },
  i => { let t = 0; for (const v of typed[1]) t += Object.is(v, -0) ? 1 : v || 3; return t; },
  i => { let t = 0; for (const v of typed[2]) t += v; for (const v of typed[3]) t += v; for (const v of typed[4]) t += v; return t; },
  i => sum(typed[i % (i > 250 ? 8 : 1)]),
  i => { let t = 0; for (const v of typed[i > 300 ? 6 : 0]) t += v; return t; },
  i => { let t = 0; for (const v of typed[i > 310 ? 5 : 4]) t += v; return t; },
  i => { const a = new Uint8Array([1, 2, 3, 4]); let t = ""; for (const v of a) { t += v; a[2] = i; if (v === 2 && i > 320) a.buffer.transfer(); } return t; },
  i => { const b = new ArrayBuffer(4, { maxByteLength: 8 }), a = i > 330 ? new Uint8Array(b) : new Uint8Array(4); let t = ""; for (const v of a) { t += v; if (t.length === 2) b.resize(i & 1 ? 6 : 3); } return t; },
  i => { let t = 0; for (const v of typed[0]) { if (v === 2 && i & 1) break; t += keep(() => v)(); } return t; },
  i => { let t = 0; for (const v of typed[0]) { if (i > 340 && v === 2) t += "x"; else t += v; } return t; },
  i => { const a = new Uint8Array([1, 2]); if (i > 350) a[Symbol.iterator] = function* () { yield i; }; return sum(a); },
  i => { let t = ""; for (const [a] of typed[i > 360 ? 0 : 6]) t += a; return t; },
  i => { function* g() { for (const v of typed[0]) yield v; } return [...g()].join(); },
]);

class Names extends Map {}
const map = new Map([["a", 1], ["b", 2], ["c", 3]]), set = new Set(["x", "yy"]), each = (c, f, t) => c.forEach(f, t);
run("forEach of maps and sets", [
  i => { let t = ""; map.forEach((v, k, m) => { t += k + v + (m === map); }); return t; },
  i => { let t = ""; set.forEach((v, k) => { t += k + v; }); return t; },
  i => { let t = ""; each([map, set, new Names([[1, i]]), [5, 6], new Map()][i % (i > 250 ? 5 : 1)], function (v, k) { t += this + k + v; }, "t"); return t; },
  i => { const m = new Map(map); let t = ""; m.forEach((v, k) => { t += k; if (i > 260 && k === "a") m.delete("b"); if (i > 270 && m.size < 9) m.set(k + v, v + 1); }); return t; },
  i => { const m = new Map(map); let t = ""; m.forEach((v, k) => { t += k; if (i > 280 && v === 2) m.clear(), m.set("z", 0); }); return t; },
  i => { let t = 0; map.forEach(v => { if (i > 290 && v === 2) t += "s"; else t += v; }); return t; },
  i => { let t = 0; map.forEach(v => { if (i > 300 && v === 2) throw new RangeError(); t += v; }); return t; },
  i => { let t = ""; map.forEach(v => set.forEach(w => { t += v + w; })); return t; },
  i => { const s = new Set([1, 2, 3, 4]); s.delete(1 + (i & 3)); let t = 0; s.forEach(v => { t = t * 10 + v; s.delete(v + 1); }); return t; },
  i => { let t = ""; map.forEach(function named() { t += i > 310 ? new Error().stack.split("\n").slice(1, 3).map(l => l.trim().split(" ")[1]) : ""; }); return t; },
  i => { if (i === 320) Object.getPrototypeOf(map.keys()).next = () => ({ done: true }); let t = 0; map.forEach(v => { t += v; }); return t; },
]);

const twice = v => v * 2, from = (o, f) => Array.from(o, f);
run("from", [
  i => show(keep(Array.from({ length: 3 }, (_, k) => k + i))),
  i => show(keep(Array.from({ length: i % 9 }, (v, k) => [v, k]))),
  i => show(Array.from({ length: i > 200 ? "2" : 2, 0: i }, v => v)) + show(Array.from({ length: i > 210 ? -1 : 1 }, twice)),
  i => show(Array.from(lists[i > 220 ? i % lists.length : 3], o => o && o.k)) + show(Array.from([1, i], twice)),
  i => show(from([{ length: 2 }, [1, 2], "ab", set, typed[0], inc][i > 230 ? i % 6 : 0], i > 240 && i & 1 ? String : twice)),
  i => show(Array.from({ length: 2 }, i > 250 ? undefined : twice)) + show(Array.from({ length: 2 }, i > 260 ? 1 : twice)),
  i => { const o = { length: 3 }; return show(Array.from(o, (_, k) => (i > 270 && (o[k + 1] = k), o[k]))); },
  i => show(Array.from({ length: 2 }, function () { return this.i; }, { i })) + [1, 2, i].reduce((a, v) => a + v) + typed[0].map(v => v + i),
  i => { if (i === 300) Object.prototype[Symbol.iterator] = function* () { yield 9; }; if (i === 350) delete Object.prototype[Symbol.iterator]; return show(Array.from({ length: 2 }, twice)); },
]);

globalThis.counted = 0;
globalThis.summed = 0.5;
const count = () => { counted++; summed += 0.25; };
run("globals that go round", [
  i => { for (let k = 0; k < 9; k++) count(); return counted + summed; },
  i => { for (let k = 0; k < 9; k++) { counted += k; if (i > 200 && k === 4) globalThis.counted = 1; } return counted; },
  i => { for (let k = 0; k < 9; k++) { counted++; if (i === 250 && k === 4) globalThis.another = 1; if (i === 260 && k === 3) delete globalThis.another; } return counted; },
  i => { if (i === 270) counted = 2147483640; for (let k = 0; k < 9; k++) counted++; if (i === 280) counted = "s"; if (i === 282) counted = 0; return counted; },
  i => { let t = 0; if (i === 300) Object.defineProperty(globalThis, "summed", { get: () => 7, set(v) { t += v; }, configurable: true }); for (let k = 0; k < 5; k++) summed += k; return t + summed; },
]);

const pieces = ["", "a", "bc", "1234567", "12345678", "123456789abcdef", "0123456789abcdef", "\u0416", "\xe9", text.slice(1, 14), text.slice(0, 30) + text.slice(0, 30)];
run("short sums", [
  i => { let t = ""; for (let k = 0; k < i % 22; k++) t += pieces[1]; return keep(t) + t.length; },
  i => { let t = ""; for (let k = 0; k < 3; k++) t = keep(pieces[i > 200 ? (i + k) % 11 : 1] + pieces[i > 220 ? (i >> 3) % 11 : 2]); return t + t.length + (t === "abc") + ({ abc: 1 })[t]; },
  i => { let t = ""; for (const c of pieces[i % 11]) t = c + t; return t + new Map([[t, 1]]).get([...pieces[i % 11]].reverse().join("")); },
  i => { let t = ""; for (let k = 0; k < 2; k++) t = keep("<" + pieces[i > 230 ? (i + k) % 11 : 2] + ">") + keep(pieces[i > 250 ? i % 11 : 1] + pieces[(i >> 2) % 3] + pieces[(i >> 4) % 3]); return t + t.length; },
  i => { const [a, b, c] = [pieces[i % 7], pieces[(i >> 1) % 7], pieces[i > 260 ? (i >> 3) % 11 : (i >> 3) % 7]]; return keep(`${a}<${b}${c}`) + keep(`${c}${a}, ${b} = ${i};${a}${b}`) + keep(`${a}${b}${c}${a}${b}${c}${a}${b}`); },
  i => { let t = "x"; for (let k = 0; k < 6; k++) t += String.fromCharCode((i > 240 ? 250 : 97) + k + (i & 3)); return escape(t); },
]);

function tell(all, ...rest) { let t = ""; for (let k = 0; k < all.length; k++) t += all[k].apply(this, rest); return t; }
function tellAll(all) { let t = ""; for (let k = 0; k < all.length; k++) { if (k === all.at) keep(arguments)[1] = "changed"; t += all[k].apply(this, arguments); } return t; }
function tellLate(all, ...rest) { let t = ""; for (let k = 0; k < all.length; k++) { t += all[k].apply(this, rest); if (k === all.at) rest.push(k); } return t; }
const hearers = at => Object.assign([(...a) => a.length, (a, b) => typeof b, function () { return arguments.length; }], { at }), odd = Object.assign(() => 1, { apply: (_, a) => a.push(0) });
run("rests in loops", [
  i => tell(hearers(), i, 2) + tell(i > 200 ? [odd, odd, ...hearers()] : hearers(), i),
  i => tellAll(hearers(i > 210 ? i % 4 : -1), i),
  i => tellLate(hearers(i > 220 ? i % 4 : -1), i),
]);

const leaf = v => ({ t: "n", v }), node = (t, a, b) => ({ t, a, b }), value = n => (n.t === "n" ? n.v : n.t === "+" ? value(n.a) + value(n.b) : value(n.a) * value(n.b));
run("told apart by a tag", [
  i => value(node("+", leaf(i), node("*", leaf(2), leaf(3)))),
  i => value(node("+", leaf(1), i > 200 ? node("n", 1, 2) : leaf(2))),
  i => value(node("*", leaf(1), i > 220 ? Object.assign(leaf(1), { t: "+" }) : leaf(2))),
  i => [leaf(1), node("+", 2, 3)].map(n => (n.t === "n" || i > 240 ? n.v : n.a)).join(),
]);

function flip(flag, n) { let t = 0; for (let k = 0; k < n; k++) { if (k % 3 === 0) flag = !flag; else if (k % 7 === 0) flag = k > 9; if (flag) t += k; } return t + ":" + flag; }
run("flags that go round", [i => flip(i > 200 ? [true, 0, "x", null][i & 3] : (i & 1) === 0, i > 300 ? 0 : i % 20)]);

let keptSum = 0.5, keptCount = 0;
globalThis.heldSum = 0.25;
const adder = start => [x => { start = start * 0.5 + x; return start; }, () => start];
const [addTo, added] = adder(1);
run("numbers that are stored as they are", [
  i => { for (let k = 0; k < 4; k++) keptSum = i > 310 ? k : keptSum * 0.5 + k / 4, keptCount += i > 320 ? 0.5 : 1; return keptSum + ":" + keptCount + ":" + Object.is(keptSum, 3); },
  i => { for (let k = 0; k < 4; k++) heldSum = i > 300 && k === 2 ? -0 : heldSum * 0.5 + k; if (i === 330) Object.defineProperty(globalThis, "heldSum", { writable: false }); return heldSum; },
  i => { for (let k = 0; k < 3; k++) addTo(i > 290 ? k * 2 : k / 3); return [added(), [7, 8][added() * 0], new Map([[added(), 1]]).has(added() + 0)].join(); },
]);

const parsed = v => (v % 3 ? { ok: true, value: v } : { ok: false, error: "e" + v });
const oddly = v => { if (v > 350) return v & 1 ? null : kept; if (v > 300) return { get ok() { keptCount++; return v & 1; }, value: v }; if (v > 250) return Object.create({ ok: 1, value: 2 }); return { ok: v & 2, value: v }; };
const counter = n => { let k = 0; return { next: () => (k < n ? { value: k++, done: false } : { value: n > 5 ? "end" : undefined, done: true }), [Symbol.iterator]() { return this; } }; };
const both = v => (v & 7 ? [null, v & 3] : v > 320 ? ["long", 1, 2] : ["no", undefined]);
const handedOn = v => { if (v & 4) return parsed(v); return oddly(v); };
run("results of which a part is tested", [
  i => { const r = parsed(i); if (r.ok) return r.value; return r.error; },
  i => { const r = parsed(i); if (!r.ok) keep(r); else r.value++; return JSON.stringify(r); },
  i => (parsed(i).ok ? 1 : 2) + (parsed(i).error ?? "none") + (parsed(i).ok || "or") + (parsed(i).value && "and"),
  i => { const { ok, value, error } = parsed(i); if (ok) return value + ":" + error; return error + ok + value; },
  i => { const { value, ok } = oddly(i); if (ok) return value + ":" + ok; return ok + "!" + value + keptCount; },
  i => { const r = handedOn(i); if (r.ok) return r.value; return r === kept; },
  i => { let t = 0; for (const x of counter(i % 9)) { if (x === 6 && i > 200) break; t += x; } return t; },
  i => { const it = counter(i % 8); let t = ""; for (;;) { const { value, done } = it.next(); if (done) return t + value; t += value; } },
  i => { const it = counter(i % 8); let t = 0, r; while (!(r = it.next()).done) t += r.value; return t + ":" + r.value; },
  i => { let a = i, b = 1; ({ value: a, ok: b } = parsed(a)); if (b) return a; return [a, b].join(); },
  i => { const [e, v] = both(i); if (e) return e + v; return v; },
  i => { const p = both(i); p.push(i); if (i > 300) keep(p); return show(p) + show(i & 1 ? [] : []) + show(i & 2 ? [1, , 2] : [1, 2, 3]) + show(i & 4 ? [1.5, 2] : [i, "x"]); },
  i => { const inner = { i }, p = i & 1 ? [inner, 1] : [inner, { i }]; p[0].i++; return JSON.stringify(p) + inner.i + (p[0] === inner); },
  i => { let p = [0, 1]; for (let k = 0; k < i % 7; k++) p = k & 1 ? [p[1], p[0] + p[1]] : [p[0], k]; return show(p); },
  i => { let o = parsed(i); ({ ok: o } = parsed(i + 1)); if (o) return "t"; return o; },
]);

const deep = { a: { b: { c: 1 } }, "": { "": 2 }, 0: [5, 6], "é": { "ĉ": 3 } }, pathIn = (o, p) => { for (const k of p.split(".")) o = o?.[k]; return o; };
const meddler = { toString() { deep.a.b.c++; return "."; } };
run("natives that run no script", [
  i => [pathIn(deep, "a.b.c"), pathIn(deep, "."), pathIn(deep, "0.1"), pathIn(deep, "é.ĉ"), pathIn(deep, "x.y.z"), pathIn(deep, "")].join(),
  i => show(keep("a,b,,c".split(","))) + show("a--b".split("--")) + show("abc".split("")) + show("a,b".split(",", 1)) + show("1,2,3,4,5,6,7,8,9".split(",")) + show("a".split()),
  i => { const a = "x y".split(" "); a.push(i); a[0] += i; return show(a) + ("x y".split(" ") === a); },
  i => { let t = 0; for (let k = 0; k < 3; k++) t += deep.a.b.c + "a.b".split(i > 250 ? meddler : ".").length + "a.b".replaceAll(i > 260 ? meddler : ".", "-").length; return t; },
  i => { let t = ""; for (let k = 0; k < 3; k++) t += deep.a.b.c + encodeURIComponent(i > 270 ? meddler : "é " + k) + (k / 3).toFixed(i > 280 ? { valueOf: () => deep.a.b.c++ & 7 } : 2); return t; },
  i => decodeURIComponent(i > 300 ? "%" : "%41") + (1.5).toPrecision(i > 310 ? 0 : 3) + "é".normalize(i > 320 ? "x" : "NFD").length + new Date(i > 330 ? NaN : i).toISOString() + typeof Date.now(),
]);

function* upTo(n) { let got; try { for (let k = 0; k < n; k++) got = yield got === undefined ? k : got; } finally { keptCount++; } return "r" + n; }
function* passing(n) { yield 1; yield* { [Symbol.iterator]: () => ({ next: () => (n-- > 0 ? { value: n, done: 0, more: n } : { value: 7, done: 1 }) }) }; }
function* failing(n) { yield n; if (n > 330) throw new RangeError("x"); yield n + 1; }
const lasting = upTo(700);
run("generators by hand", [
  i => JSON.stringify(lasting.next()) + lasting.next(i).value,
  i => { const it = upTo(i % 5); let t = "", r; while (!(r = it.next()).done) t += r.value; return t + r.value + JSON.stringify(it.next()); },
  i => { const it = i > 300 ? passing(2) : upTo(3); let t = ""; for (;;) { const r = it.next(); t += r.value + ":" + r.more + ":" + r.done; if (r.done) return t; } },
  i => { const it = failing(i); let t = it.next().value; try { t += it.next().value; } catch (e) { t += e.name; } return t + JSON.stringify(keep(it.next())); },
  i => { const it = upTo(4); it.next(); const a = it.next("s"), b = i > 200 ? it.return(5) : it.next(); a.value += 1; return JSON.stringify([a, b, it.next()]) + keptCount; },
  i => { const it = (function* () { yield i > 350 ? it.next() : 1; })(); return it.next().value; },
]);

const things = [kept, lists, null, undefined, kept, null], strange = [0, "", { valueOf: () => 0 }, false, "0", Symbol.iterator];
run("loosely alike", [
  i => { let t = 0; for (let k = 0; k < 6; k++) if (things[k] != things[(k + i) % (i > 100 ? 6 : 2)]) t += k + 1; return t; },
  i => { let t = ""; for (let k = 0; k < 6; k++) t += things[k] == (i > 300 ? strange : things)[(k + i) % 6]; return t; },
  i => { let t = ""; for (let k = 0; k < 6; k++) t += (i > 320 ? strange : things)[k] == (i > 350 ? strange : things)[(k + i) % 6] ? 1 : 0; return t; },
]);

const numbered = (n, step = 1) => { const o = {}; for (let k = 0; k < n; k++) o[k * step] = k; return o; };
const all = o => Reflect.ownKeys(o).map(String) + "|" + Object.values(o) + "|" + [0, 5, 11, 12, 99, 4000].map(k => (k in o) + ":" + o[k]) + ("x" in o) + o.x;
run("objects with numbers for names", [
  i => all(numbered(i % 40)) + all(numbered(14, 1 + (i % 50))),
  i => { const o = numbered(20); o.x = i; o[20] = 1; o[300] = 2; return all(o); },
  i => { const o = numbered(20); delete o[5]; delete o[11]; o[5] = i; o[21] = 1; return all(o); },
  i => { const o = numbered(30); for (let k = 0; k < 25; k++) delete o[k]; o[3] = i; o.x = 1; return all(o); },
  i => { const o = numbered(20); Object.defineProperty(o, 5, { writable: false }); o[5] = i; o[40] = 1; Object.defineProperty(o, 11, { get: () => i }); return all(o); },
  i => { const o = numbered(20); Object.defineProperty(o, 25, { value: i }); o[26] = 1; return all(o) + o[25]; },
  i => { const o = Object.freeze(numbered(20)), p = Object.preventExtensions(numbered(12)); o[5] = o[99] = p[11] = p[12] = i; return all(o) + all(p); },
  i => { const o = numbered(20); o[4000] = i; o[21] = 2; o[4294967295] = 3; o[-1] = 4; return all(o); },
  i => { const o = numbered(20), below = Object.create(o); below[5] = i; o[99] = 1; return all(below) + all(o); },
  i => { const o = numbered(20); Object.setPrototypeOf(o, { set 99(v) { this.x = v; } }); o[99] = i; return all(o); },
  i => { const o = numbered(20); let t = ""; for (const k in o) { t += k; if (k === "3") o[30] = i, delete o[7]; } return t + JSON.stringify(o) + all({ ...o }) + all(Object.assign({}, o)); },
  i => { const o = numbered(12), more = numbered(200 + (i & 7)); Object.assign(o, more); o[300] = 1; return all(o) + all({ ...numbered(9), ...more }) + all(Object.fromEntries(Object.entries(more))) + all(JSON.parse(JSON.stringify(more))); },
  i => { const o = numbered(20); o[Symbol.iterator] = 1; o["12"] = i; o["012"] = 2; return all(o) + o.hasOwnProperty("12") + Object.hasOwn(o, 19) + Object.hasOwn(o, "20"); },
]);

const under = [
  () => { let t = 0; for (const v of long) t += v; return t; },
  () => { let t = 0; for (const c of text) if (c > "a") t++; else if (c === ",") t += 2; return t; },
  () => { let t = 0; for (const c of text.slice(3) + "\u0416x") t += c.charCodeAt(0); return t; },
  () => { let t = ""; for (const c of text + "\ud83d\ude00y\ud800") t = c.length + t.slice(0, 5); return t; },
  () => { let t = 0; for (const v of Float32Array.from(long).subarray(7)) t += v / 2; return t; },
  () => { let t = 0; for (const v of late(long, ["s", , {}])) t += v; return t; },
  () => { let t = 0; const a = long.slice(); for (const v of a) { t += v; if (v === 2000) a.length = 2500; if (v === 2400) a.push(1); if (v === 2450) a[9000] = 1; } return t; },
  () => { let t = 0; for (const v of long) { if (v === 2900) break; t += v; } return t; },
  () => { let t = 0; try { for (const v of long) { if (v === 2900) throw v; t += v; } } catch (e) { t -= e; } return t; },
  () => { let t = 0; for (const a of [long, text, new Uint8Array(long), new Set(long), long]) for (const v of a) t += +v || 1; return t; },
  () => { let t = 0; for (const c of "abc") for (const v of long) t += v + c.length; return t; },
  () => { let t = 0; for (const [a, b] of long.map(v => [v, 1])) t += a * b; return t; },
  () => { let t = 0; const a = new Uint8Array(long); try { for (const v of a) { if (++t === 2800) a.buffer.transfer(); } } catch (e) { t += e.name; } return t; },
  () => { let t = 0; for (const v of long) { if (v === 2800) Object.getPrototypeOf([].values()).return = () => (t += 0.5, {}); if (v === 2900) break; t += v; } return t; },
];
console.log("under way", under.map(f => f() + "|" + f()).join());

const emptied = [[1, 2, 3], [1], [], [1, 2, 3, 4, 5, 6, 7], Object.freeze([1, 2, 3]), Object.seal([1, 2, 3]), Object.defineProperty([1, 2, 3], "length", { writable: false }), Object.defineProperty([1, 2, 3], 1, { configurable: false })];
run("emptied", [
  i => { const a = keep([i, 2, 3]); a.length = 0; a.push(i); return show(a); },
  i => { const a = keep(emptied[i > 300 ? i & 3 : 0].slice()); a.length = 1; return show(a); },
  i => { const a = i > 300 ? emptied[4 + (i & 3)] : keep([i, 2, 3]); a.length = 0; return show(a); },
  i => Object.is([1, "s", null, NaN, -0, 0][i % 6], [1, "s", undefined, NaN, 0, 0][i % 6]),
]);

const table = new Map([[1, "a"], [2, "b"], [3, "c"]]), bag = new Set([1, "x", null]);
class Bag extends Set { *[Symbol.iterator]() { yield "own"; } }
run("spread of maps and sets", [
  i => show(keep([...bag])) + show([i, ...bag, i]) + show([...bag, ...bag]),
  i => show([...table]) + show([...table.keys()]) + show([...table.values(), i]) + show([i, ...table.entries()]),
  i => show([...bag.entries()]) + show([...bag.values()]) + show([...bag.keys()]),
  i => { if (i & 1) table.delete(2); else table.set(2, i); return show([...table.values()]); },
  i => { const it = table.keys(), a = [...it]; return show(a) + it.next().done; },
  i => show([...(i > 300 ? new Bag([1]) : new Set([i, i, 2]))]) + Math.max(...new Set([i, 3])),
  i => show([...(i > 310 ? [1] : i > 305 ? table : bag)]),
  i => { const a = [...bag]; a.push(i); a[0] = 7; return show(a) + bag.size; },
  i => { if (i === 350) Object.getPrototypeOf(table.keys()).next = () => ({ done: true }); return show([...table.keys()]); },
  i => { if (i === 360) Set.prototype[Symbol.iterator] = function* () { yield 5; }; return show([...bag]); },
]);

Array.prototype[1] = "inherited";
run("with something inherited", [
  i => show(keep(lists[7].slice())) + show(keep([...lists[7]])),
  i => { const a = keep([1, , 3, 4]); return a.shift() + show(a) + a.shift(); },
]);
