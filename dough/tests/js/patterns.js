// Prints the same in every engine.
const say = typeof print === "function" ? print : console.log;
const show = v => JSON.stringify(v, (k, x) => (x === undefined ? "u" : x));
function attempt(name, f) {
  try { say(name + " " + show(f())); } catch (e) { say(name + " threw " + (e.name ?? e)); }
}
function* logged(log, n) { try { for (let i = 0; i < n; i++) { log.push("y" + i); yield i; } } finally { log.push("closed"); } }
function all(tag) {
  attempt(tag + "short", () => { const [a, b, c] = [1]; const [d, ...e] = []; const [, , f, ...g] = [1, 2, 3, 4, , 6]; return [a, b, c, d, e, f, g]; });
  attempt(tag + "grows after the end", () => { const x = []; const [a = (x.push(1, 2), 0), b, ...c] = x; return [a, b, c]; });
  attempt(tag + "shrinks", () => { const x = [undefined, 2, 3]; const [a = (x.length = 1, 0), b, c] = x; return [a, b, c]; });
  attempt(tag + "changes", () => { const x = [1, 2], o = { set p(v) { x[1] = 9; } }; let b; [o.p, b] = x; return b; });
  attempt(tag + "swap", () => { let a = 1, b = 2, c = 3; [a, b] = [b, a]; [a, b, c] = [b, c, a]; const x = [1, 2, 3]; [x[0], x[2]] = [x[2], x[0]]; return [a, b, c, x]; });
  attempt(tag + "swap order", () => { const log = [], o = { set a(v) { log.push("set" + v); } }, f = n => (log.push(n), o); [f("t1").a, f("t2").a] = [(log.push("v1"), 1), (log.push("v2"), 2), log.push("v3")]; return log; });
  attempt(tag + "literal defaults", () => { let [a = 5, [b, c] = [6, 7], { d } = { d: 8 }] = [undefined, undefined, undefined]; var [e, , f] = [1, 2, 3]; return [a, b, c, d, e, f]; });
  attempt(tag + "literal too short", () => { let [a, b] = [1]; return [a, b]; });
  attempt(tag + "value of assignment", () => { let a, b; const r = ([a, b] = [1, 2]); return [r, a, b]; });
  attempt(tag + "const target", new Function("const a = 1; let b; [b, a] = [1, 2];"));
  attempt(tag + "uninitialized", new Function("let [a, b] = [b, 1];"));
  attempt(tag + "closes", () => { const log = []; const [a] = logged(log, 3); const [b, c, d] = logged(log, 2); try { const [{ e }] = logged(log, 0); } catch { log.push("!"); } return log; });
  attempt(tag + "yield in pattern", () => { const log = []; function* g() { const [a = yield 1, b] = [undefined, 2]; let c; [c = yield 2] = logged(log, 0); return [a, b, c]; } const i = g(); return [i.next(), i.next(5), i.next(6), log]; });
  attempt(tag + "pairs", () => {
    const out = [], log = [];
    for (const [k, v] of new Map([[1, 2], [3, 4]])) out.push(() => k + v);
    for (const [k] of new Map([[1, 2]])) out.push(() => k);
    for (let [, v] of new Set([7]).entries()) out.push(() => v++);
    for (const [i, v] of ["a", , "c"].entries()) out.push(() => i + v);
    for (const [a, b] of [[1], [], [1, 2, 3], "xy", new Set([4, 5]), logged(log, 3), [, 1]]) out.push(() => [a, b]);
    for (const [a] of [logged(log, 3)]) out.push(() => a);
    for (const [k, v] of Object.entries({ p: 1 })) out.push(() => k + v);
    for (const [a, b] of new Map([[[1, 2], 0]]).keys()) out.push(() => a + b);
    return [out.map(f => f()), log];
  });
  attempt(tag + "pair that is none", () => { const log = []; try { for (const [a, b] of logged(log, 2)) log.push(a); } catch (e) { log.push(e.name); } return log; });
  attempt(tag + "pairs while changing", () => { const m = new Map([[0, 0]]), out = []; for (const [k, v] of m) { out.push(k, v); m.delete(k); if (k < 3) m.set(k + 1, k); } return out; });
  attempt(tag + "parameters", () => (([a, b = a], [[c]], ...[d, e]) => [a, b, c, d, e])([1], [[2]], 3, 4));
}
all("");
const iterators = Object.getPrototypeOf([][Symbol.iterator]()), next = iterators.next;
iterators.return = function () { say("return"); return {}; };
all("with return: ");
delete iterators.return;
iterators.next = function () { const r = next.call(this); return typeof r.value === "number" ? { value: r.value + 100, done: r.done } : r; };
all("with next: ");
iterators.next = next;
all("restored: ");
for (const f of [
  hook => { const [a, b = hook()] = [1, undefined, 3]; },
  hook => { const x = [1, undefined, 3], [a, b = hook()] = x; },
  hook => { const o = { set p(v) { hook(); throw 1; } }; let b; [o.p, b] = [1, 2, 3]; },
  hook => { const o = { set p(v) { hook(); throw 1; } }, x = [1, 2, 3]; let b; [b, o.p] = x; },
  hook => { let b; [hook().p, b] = [1, 2, 3]; },
  hook => { const g = (function* () { const [a, b = yield hook()] = [1, undefined, 3]; })(); g.next(); g.return(); },
  hook => { const x = [1, undefined, 3], [a, b = (Object.defineProperty(x, 2, { get() { throw 7; } }), hook()), c] = x; },
  hook => { const x = [1, undefined, 3], [a, b = (Object.defineProperty(x, 2, { get() { throw 7; } }), hook()), ...c] = x; },
  hook => { for (const x of [1, 2, 3]) { hook(); break; } },
]) {
  attempt("late return", () => f(() => void (Object.prototype.return = function () { say(show(next.call(this))); return {}; })));
  delete Object.prototype.return;
}
Array.prototype[1] = "inherited";
all("inherited: ");

function loneLeads(s) {
  return [s.match(/\ud834/gu), s.replace(/[\ud834x]/gu, "-"), s.split(/\ud834|y/u), /a\ud834/u.exec(s), s.search(/[\udf06]/u)];
}
for (let i = 0; i < 40; i++) if (i % 13 === 0) console.log(JSON.stringify(loneLeads("a𝌆 a\ud834b x\udf06".repeat(1 + (i & 1)))));
{
  const suits = r => [0xa0, 0xb0, 0xc0, 0xd0].map(s => String.fromCodePoint(0x1f000 + s + r)).join("");
  const pairs = new RegExp([1, 2, 3, 4, 5, 6, 7].map(r => `(?:[${suits(r)}]{2,3})`).join("|"), "u");
  const words = /(?:alpha|bravo|charlie|delta|echo|fox(?=t)|golf)\b|x(?:one|two|six|ten)+/g;
  let seed = 3, h = 0;
  const below = n => (seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff) % n;
  for (let i = 0; i < 2000; i++) {
    const hand = Array.from({ length: below(7) }, () => String.fromCodePoint(0x1f0a1 + below(4) * 16 + below(8))).join("");
    const m = hand.match(pairs);
    h = (Math.imul(h, 31) + (m ? m.index * 16 + m[0].length : -1)) | 0;
    const text = Array.from({ length: below(5) }, () => ["alpha", "brav", "foxt", "fox", "golf", "ec", "xonetwo", "xsi", "xten", "é", "中"][below(11)]).join(" ");
    h = (Math.imul(h, 31) + text.replace(words, "<$&>").length) | 0;
  }
  console.log("sifted", h);
}
{
  const texts = ["ab", "b ab", "cab ac", "a\nb\nac", "", "ſa Ka", "x_a _b", "abc abd"];
  const shared = [/\ba|\bb|\bac/g, /\bab|b|\ba/g, /^a|^b|^(ac)/gm, /^|^a/, /$|$\n/m, /\Ba|\ba(c)?|\Bb/g, /\b(a)b|\b(a)c|\b(b)/g, /a\bx|a\b |a\B./g];
  shared.push(/(?i:\ba)|\bs|\bk/gu, /\ba|\bs|\bk/giu, /(?<=\ba|\bb)./g, /(?:\bab|\ba)+c/, /\b_a|\b_b|\B_b|\b/g);
  for (const p of shared) console.log(String(p), show(texts.map(t => [...t.matchAll(new RegExp(p, p.global ? p.flags : p.flags + "g"))].map(m => [m.index, ...m]))));
}
