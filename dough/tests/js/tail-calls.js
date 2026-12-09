"use strict";
const N = 30000;
const count = (n, sum) => (n === 0 ? sum : count(n - 1, sum + n));
const even = n => n === 0 || odd(n - 1);
const odd = n => n !== 0 && even(n - 1);
console.log(count(N, 0), even(N), odd(N));

const ways = {
  call(n) {
    return n === 0 ? this.name : ways.call.call(this, n - 1);
  },
  apply(n) {
    return n === 0 ? arguments.length : ways.apply.apply(null, [n - 1, 1, 2]);
  },
  spread: (n, ...rest) => (n === 0 ? rest.join() : ways.spread(n - 1, ...rest)),
  bound: ((a, n) => (n === 0 ? a : ways.bound(n - 1))).bind(null, "bound"),
  optional: n => (n === 0 ? "optional" : ways.optional?.(n - 1)),
  tagged: (text, n) => (n === 0 ? text[0] : ways.tagged`tagged${n - 1}`),
  comma: n => (n, n === 0 ? "comma" : ways.comma(n - 1)),
  caught(n) {
    try {
      throw n;
    } catch (e) {
      return e === 0 ? "caught" : ways.caught(e - 1);
    }
  },
  last(n) {
    try {
    } finally {
      return n === 0 ? "finally" : ways.last(n - 1);
    }
  },
};
console.log(ways.call.call({ name: "call" }, N), ways.apply(N), ways.spread(N, 1, 2), ways.bound(N), ways.optional(N), ways.tagged`${N}`);
console.log(ways.comma(N), ways.caught(N), ways.last(N));

// What is not a tail call gets its result, however deep it is.
const below = (n, then) => (n === 0 ? then() : [below(n - 1, then)][0]);
const id = x => x;
const viaNative = n => [n, n + 1].map(x => id(x)).join();
const viaGetter = { get x() { return id("got"); } };
function Made(x) { this.x = x; return id(x); }
class Thing { constructor() { return id({ thing: 1 }); } static make() { return new Thing(); } }
function* generator() { return id(yield id(1)); }
const guarded = n => { try { return fail(n); } catch (e) { return "guarded " + e; } };
const fail = n => { if (n === 0) throw "thrown"; return fail(n - 1); };
const closes = [];
const looping = () => { for (const x of { [Symbol.iterator]: () => ({ next: () => ({ value: 1 }), return: () => (closes.push("closed"), {}) }) }) return id(closes.push("first")); };
const all = () => {
  const g = generator();
  return [viaNative(1), viaGetter.x, new Made(1).x, new Made({ x: 2 }).x, Thing.make().thing, g.next().value, g.next(5).value, guarded(5000), id(id(7)) + 1, looping()];
};
for (const depth of [0, 990, 995, 996, 997, 998, 999, 1000, 1001, 1002, 1500]) console.log(depth, below(depth, all).join(), 1 + below(depth, () => count(2000, 0)));
console.log(closes.length, closes.slice(0, 2).join());

// An exception leaves nothing behind.
for (let depth = 995; depth < 1005; depth++) {
  try { below(depth, () => fail(50)); } catch {}
  for (let more = -2; more < 4; more++) if (below(depth + more, () => [id(1)])[0] !== 1) console.log("wrong", depth, more);
}
try { below(1200, () => (void 0)()); } catch (e) { console.log(e.name); }

const names = e => e.stack.split("\n").slice(1).map(line => /at (?:new )?([\w.<>]+)/.exec(line)[1]).filter(name => /^(in|mid|out)/.test(name)).join();
function inner() { return new Error("x"); }
function middle() { return inner(); }
function middleThatStays() { const e = inner(); return e; }
function outer(f) { const e = f(); return e; }
function inTrouble(f) { return f(); }
for (let i = 0; i < 50; i++) names(outer(middle));
console.log(names(outer(middle)), names(outer(middleThatStays)));
try { outer(() => inTrouble(1)); } catch (e) { console.log(names(e)); }
