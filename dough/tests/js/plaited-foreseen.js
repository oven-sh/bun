// Tests whose outcome is known on some of the ways that lead to them, and what `typeof` tells.
function run(name, all) {
  let h = 0;
  for (let i = 0; i < 600; i++) for (const f of all) { let v; try { v = String(f(i)); } catch (e) { v = e.name; } for (const c of v) h = (h * 31 + c.charCodeAt(0)) | 0; }
  console.log(name, h);
}
class Shape { constructor(kind) { this.kind = kind; } }
class Round extends Shape {}
const odd = [null, undefined, 0, 1, "", "a", true, false, NaN, 0n, 1n, Symbol.iterator, {}, [], () => 1, -0, 0.5, new Round("r"), new Proxy({}, {}), new Proxy(() => 1, {}), Math.max, new Uint8Array(1), Object.create(null), new Date(0), class {}];
const any = i => odd[i % odd.length], late = (i, usual) => (i > 450 ? any(i) : usual), show = v => (typeof v === "object" || typeof v === "function" ? (v === null ? "null" : typeof v) : String(v));
const tokens = ["punc", "name", "op", "num"].flatMap(type => ["(", ")", "a", null].map(value => ({ type, value })));

const isToken = (t, type, value) => t.type == type && (value == null || t.value == value);
const isEither = (t, a, b) => t.type === a || t.type === b;
const isNeither = (t, a, b) => !isEither(t, a, b);
const isBoth = (t, u) => isToken(t, "punc", "(") && isToken(u, "name");
const isAny = (t, u) => isBoth(t, u) || isNeither(t, "op", "num") || isToken(u, "num", "a");
const firstOf = (a, b, c) => a || b || c;
const lastOf = (a, b, c) => a && b && c;
const given = (a, b, c) => a ?? b ?? c;
const isRound = v => v instanceof Round;
const isWord = v => v === "a";
const isNoWord = v => v !== "a";
const isThis = v => v === odd;
const handsOn = (f, v) => f(v);
run("returned", [
  i => (isToken(tokens[i & 15], "punc", late(i, "(")) ? 1 : 2),
  i => (isToken(tokens[i & 15], late(i, "name")) ? 1 : 2),
  i => (isNeither(tokens[i & 15], "op", late(i, "num")) ? 1 : 2),
  i => (isBoth(tokens[i & 15], tokens[(i >> 2) & 15]) ? 1 : 2),
  i => (isAny(tokens[i & 15], tokens[(i >> 3) & 15]) ? 1 : 2),
  i => isAny(tokens[i & 15], tokens[(i >> 3) & 15]),
  i => { const it = isAny(tokens[i & 15], tokens[(i >> 3) & 15]); return it ? "y" + it : "n" + it; },
  i => (firstOf(any(i), any(i >> 1), any(i >> 2)) ? 1 : 2),
  i => (lastOf(any(i), any(i >> 1), any(i >> 2)) ? 1 : 2),
  i => { const it = firstOf(any(i), any(i >> 1), any(i >> 2)); return it ? show(it) : "no " + show(it); },
  i => { const it = lastOf(any(i), any(i >> 1), any(i >> 2)); return it ? show(it) : "no " + show(it); },
  i => show(firstOf(any(i), 0, any(i >> 2)) && lastOf(1, any(i >> 1), any(i))),
  i => show(given(any(i), any(i >> 1), 3) ?? 4),
  i => show(given(null, any(i), undefined) ?? "none"),
  i => (given(any(i), undefined, null) == null ? 1 : 2) + (given(null, any(i), undefined) === undefined ? 10 : 20),
  ...[isRound, isWord, isNoWord, isThis].flatMap(f => [i => (f(any(i)) ? 1 : 2), i => (handsOn(f, late(i, "a")) ? 1 : 2), i => f(any(i)) || any(i >> 1) === 1, i => f(any(i)) && show(any(i >> 1))]),
]);

function kept(a, b) { const ok = a < b && b < 9; if (ok) return "in" + ok; return "out" + ok; }
function keptText(a, b) { const ok = a === "a" || b === "a"; if (!ok) return "none" + ok; return ok; }
function twice(a, b) { let x = a && b; if (x) x = b && a; if (x) return show(x); return "f" + show(x); }
function chosen(a) { const it = a ? null : undefined; if (it === undefined) return 1; if (it == null) return 2; return 3; }
function chosenThing(a, o) { const it = a ? o : null; if (it) return show(it); return it == null ? "nothing" : "falsy"; }
function chosenNumber(a, n) { const it = a ? 0 : n; if (it) return it; return "zero" + it; }
function defaults(a = 1, b = a ? undefined : 2, c = b ?? 3) { return show(a) + show(b) + show(c); }
function chain(o) { const it = o?.kind?.length; if (it) return it; return it === undefined ? "u" : "z"; }
run("kept", [
  i => kept(i & 7, late(i, (i >> 2) & 15)), i => keptText(any(i), any(i >> 1)), i => twice(any(i), any(i >> 2)), i => chosen(any(i)),
  i => chosenThing(i & 1, any(i >> 1)), i => chosenNumber(i & 1, late(i, (i >> 1) & 3)), i => defaults(any(i), any(i >> 1)), i => defaults(any(i)),
  i => chain(i & 1 ? new Shape(late(i, i & 2 ? "" : "ab")) : late(i, null)),
]);

function flagged(n, stop) { let goes = true, s = 0; while (goes) { s += n; goes = --n > 0 && n !== stop; } return s; }
function flaggedBelow(n, stop) { let goes, s = 0; do { s += n; goes = n-- !== stop && n > 0; } while (goes); return s + String(goes); }
function found(list, v) { let has = false; for (const it of list) { if (it === v) has = true; if (has) break; } return has; }
function toggled(n) { let on = false, s = 0; for (let k = 0; k < n; k++) { on = !on; if (on) s += k; if (!on) s -= 1; } return s + String(on); }
function settled(n, on) { let s = 0; for (let k = 0; k < n; k++) { if (on) s += 2; else s += 1; if (on) s *= 2; } return s + String(on); }
function nested(n, m) { let s = 0; for (let a = 0; a < n; a++) { let more = a < m; while (more) { s++; more = (s & 3) !== 0 && a < 5; } if (!more) s += 2; } return s; }
function skipping(n) { let s = 0, skip = false; for (let k = 0; k < n; k++) { if (skip) { skip = false; continue; } skip = (k & 3) === 1 || k === 6; s += k; } return s + String(skip); }
function caught(a, b) { let ok = a === "a" && b; try { if (ok) ok.kind.length; else throw a; } catch (e) { return "c" + show(ok); } finally { ok = !ok; } return ok; }
function* steps(n, stop) { let goes = n > 0 && stop !== 0; while (goes) { yield n; goes = --n > 0 && n !== stop; } return goes; }
function long(n, v) { let s = 0; for (let k = 0; k < n; k++) { const ok = (k & 1) === 0 && v !== "a"; if (ok) s += k; const it = ok || isWord(v); if (it) s++; } return s; }
run("loops", [
  i => flagged(i & 7, late(i, 3)), i => flaggedBelow(i & 7, late(i, 2)), i => found(odd, any(i)), i => found([1, 2], i & 3), i => toggled(i & 15),
  i => settled(i & 7, (i & 8) === 0), i => settled(i & 7, late(i, true)), i => nested(i & 7, (i >> 3) & 7), i => skipping(i & 15),
  i => caught(any(i), any(i >> 1)), i => caught("a", i & 1 ? new Shape("x") : late(i, null)),
  i => [...steps(i & 7, late(i, 2))].join(), i => { let s = 0; for (const v of steps(i & 7, i & 3)) s += v; return s; },
  i => (i % 150 === 0 ? long(20000, any(i >> 1)) : 0),
]);

const isPlain = v => v !== null && typeof v === "object" && Object.getPrototypeOf(v) === Object.prototype;
function sortOf(v) {
  if (typeof v === "object") return v === null ? "null" : typeof v === "function" ? "never" : Array.isArray(v) ? "list" + v.length : "thing" + (v.kind ?? "");
  if (v === null || Array.isArray(v)) return "never";
  if (typeof v === "boolean") return v ? "yes" : typeof v === "number" ? "never" : "no";
  if (v === true || v === false) return "never";
  if (typeof v === "symbol") return typeof v === "bigint" ? "never" : "symbol";
  if (typeof v === "bigint") return v ? "big" : "nought";
  return typeof v === "function" ? "called" : typeof v;
}
function onlyTrue(v) { if (v === true) return typeof v + !v; return typeof v; }
function nought(n) { const k = n | 0; if (!k) return 1 / k + k; return k; }
function noughtUnsigned(n) { const k = n >>> 0; if (!k) return k + 1; return k; }
run("typeof", [
  i => isPlain(any(i)), i => (isPlain(late(i, {})) ? 1 : 2), i => sortOf(any(i)), i => sortOf(late(i, [i])), i => sortOf(late(i, (i & 1) === 0)), i => onlyTrue(any(i)),
  i => nought((i & 3) - 1), i => noughtUnsigned((i & 3) - 1),
]);

const table = { a: 1, "": 0, kind: null }, words = new Set(["a", "b"]), byWord = new Map([["a", 0], ["b", table]]);
const named = v => !!v.kind, unnamed = v => !named(v), thrice = v => !!!v.kind, both = (a, b) => !(a && b), neither = (a, b) => !(a || b);
const order = (a, b) => (a < b ? -1 : a > b ? 1 : a === b ? 0 : undefined), rank = v => (v === null ? 0 : v === undefined ? 1 : typeof v === "number" ? v : 7);
const pick = (a, o) => (a === 0 ? null : a === 1 ? undefined : a === 2 ? "a" : a === 3 ? true : o);
const text = i => ["a", "b", "", "kind", "zz"][i % 5];
function captured(k) { const has = k in table, again = () => has; if (has) return "y" + again(); return "n" + again(); }
function stored(k) { const it = {}; if ((it.has = k in table)) return "y" + it.has; return "n" + it.has; }
function passed(k) { const has = k in table; return lastOf(has, 1, 2) + String(has); }
run("joined", [
  i => (any(i) instanceof Shape ? 1 : 2), i => (any(i) instanceof Round ? 1 : any(i) instanceof Date ? 2 : 3), i => { const is = any(i) instanceof Shape; return is ? "y" + is : "n" + is; },
  i => (text(i) in table ? 1 : 2), i => (Object.hasOwn(table, text(i)) ? 1 : 2), i => (table.hasOwnProperty(text(i)) ? 1 : 2), i => { const has = text(i) in table; return has ? "y" + has : "n" + has; },
  i => (Boolean(any(i)) ? 1 : 2), i => odd.filter(Boolean).length + i, i => (words.has(text(i)) ? 1 : 2), i => (byWord.get(text(i)) ? 1 : 2), i => show(byWord.get(text(i)) ?? "none"),
  i => show(byWord.get(text(i)) || "falsy"), i => (byWord.get(text(i)) === undefined ? 1 : 2), i => captured(text(i)), i => stored(text(i)), i => passed(text(i)),
  ...[named, unnamed, thrice].flatMap(f => [i => (f(new Shape(any(i))) ? 1 : 2), i => f(new Shape(any(i))), i => f(new Shape(any(i))) || any(i >> 1) === 0, i => (handsOn(f, late(i, table)) ? 1 : 2)]),
  ...[both, neither].flatMap(f => [i => (f(any(i), any(i >> 1)) ? 1 : 2), i => f(any(i), any(i >> 1)), i => (!f(any(i), any(i >> 1)) ? 1 : 2)]),
  i => (order(i & 3, late(i, 2)) < 0 ? 1 : 2), i => (order(i & 3, late(i, 2)) === 0 ? 1 : 2), i => (order(i & 3, late(i, 2)) >= 1 ? 1 : 2), i => (order(i & 3, late(i, 2)) === undefined ? 1 : 2),
  i => (rank(late(i, i & 1 ? null : i & 7)) === 0 ? 1 : 2), i => (rank(late(i, i & 1 ? undefined : i & 7)) > 1 ? 1 : 2), i => { const r = rank(any(i)); return r <= 1 ? "a" + r : "b" + r; },
  i => (pick(i % 5, any(i)) === null ? 1 : 2), i => (pick(i % 5, any(i)) === true ? 1 : 2), i => (typeof pick(i % 5, any(i)) === "string" ? 1 : 2), i => (typeof pick(i % 5, any(i)) === "number" ? 1 : 2),
  i => (pick(i % 5, any(i)) === odd[12] ? 1 : 2), i => (pick(i % 5, any(i)) === "a" ? 1 : 2), i => (pick(i % 5, any(i)) == null ? 1 : 2), i => (typeof pick(i % 5, any(i)) === "object" ? 1 : 2),
  i => { let n = 0; for (let k = 0; k < (i & 7); k++) if (text(k + i) in table) n += k; else if (any(k + i) instanceof Shape) n--; return n; },
  i => { let k = 0; while (text(k) in table || k < (i & 3)) k++; return k; }, i => { let k = i & 3; do k++; while (!(text(k) in table)); return k; },
]);
