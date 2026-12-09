// Calls that have called too many functions to guess, of which some turn out to be called most.
function run(name, all, rounds = 900) {
  let h = 0;
  for (let i = 0; i < rounds; i++) for (const f of all) { let v; try { v = String(f(i)); } catch (e) { v = e.name + e.message; } for (const c of v) h = (h * 31 + c.charCodeAt(0)) | 0; }
  console.log(name, h);
}
const many = Array.from({ length: 40 }, (_, k) => new Function("a", "b", `return a * ${k + 1} + (b | 0);`));
const adder = k => (a, b) => a + k;
const alike = Array.from({ length: 20 }, (_, k) => adder(k));
class Never { constructor() { this.a = 1; } }
const others = [Math.max, many[0].bind(null, 7), new Proxy(many[1], {}), Never, function* () { yield 1; }, async () => 1, null, 5, "f", {}, function () { return arguments.length; },
  (...all) => all.length, function () { return typeof this; }, function () { "use strict"; return typeof this; }, (a = 3, b = a) => a + b, () => { throw new RangeError("x"); }];
const table = (n, f) => Array.from({ length: n }, (_, k) => f(k));
const early = (i, then) => (i < 40 ? many[i % 40] : then);

const call = (f, a, b) => f(a, b), callOn = (o, a) => o.act(a), twice = (f, a) => f(f(a, 1), 2), inLoop = (all, n) => { let s = 0; for (let k = 0; k < n; k++) s += all[k & 63](k, s & 7); return s; };
const two = table(64, k => many[k % 5 < 3 ? 3 : 4]), mostly = table(64, k => many[k % 9 ? 5 : k % 40]), evenly = table(64, k => many[k % 40]), shared = table(64, k => alike[k % 20]);
const mixed = table(64, k => (k % 3 ? alike[k % 20] : many[2]));
run("one", [i => call(early(i, many[1]), i, 2), i => call(early(i, many[2]), i, 3), i => twice(early(i, many[3]), i), i => call(early(i, alike[i % 20]), i), i => call(early(i, adder(i)), i)]);
run("few", [i => inLoop(two, 40), i => inLoop(mostly, 50), i => inLoop(evenly, 30), i => inLoop(shared, 30), i => inLoop(mixed, 70)], 300);
run("change", [i => call(many[i < 300 ? i % 40 : i < 500 ? 7 : i < 700 ? 8 : 9 + (i & 1)], i, 1), i => call(i < 600 ? early(i, many[6]) : others[i % others.length], i, i),
  i => twice(i % 97 ? early(i, many[6]) : others[i % others.length], i), i => { const all = i < 200 ? evenly : i < 400 ? two : i < 600 ? shared : mostly; return all[i & 63](i, 1) + all[(i * 7) & 63](1, i); }]);

const kinds = table(24, k => new Function(`return class K${k} { constructor(v) { this.p${k} = 0; this.v = v; } act(a) { return this.v ${"+-*^"[k & 3]} a + ${k}; } }`)());
const things = table(64, k => new kinds[k % 7 ? 2 : k % 24](k)), crowd = table(64, k => new kinds[k % 24](k)), pairs = table(64, k => new kinds[k < 24 ? k : k & 1](k));
const borrowed = { v: "s", act: kinds[2].prototype.act }, bare = { act: kinds[2].prototype.act }, odd = [borrowed, bare, { act: null }, { get act() { return many[1]; } }, 5, null];
Number.prototype.act = function (a) { "use strict"; return this + a; };
run("methods", [i => callOn(things[i & 63], i), i => callOn(crowd[i & 63], i), i => callOn(i < 64 ? crowd[i] : pairs[24 + (i % 40)], i), i => callOn(i > 700 ? odd[i % odd.length] : things[i & 63], i),
  i => { let s = 0; for (const it of things) s += it.act(i); return s; }, i => { if (i === 600) kinds[2].prototype.act = a => -a; return things[i & 63].act(i); }]);

const where = () => new Error().stack.split("\n").slice(1, 4).map(line => /at (?:new )?([\w.<>]+)/.exec(line)?.[1]).join();
function first(a) { return a % 50 ? a : where(); }
function second(a) { if (a % 70 === 0) throw new TypeError(where()); return -a; }
function third(a, b) { try { return second(a); } finally { third.count++; } }
third.count = 0;
function relay(f, a) { return f(a); }
function guarded(f, a) { try { return f(a); } catch (e) { return "caught" + e.message; } }
run("traces", [i => relay(early(i, first), i), i => relay(early(i, i & 1 ? first : second), i), i => guarded(early(i, i % 3 ? second : third), i), i => relay(early(i, third), i) + third.count]);

let state = 0;
const steps = [() => (state = (state + 1) & 1023), () => (state ^= 5), () => state >>= 1, n => (n > 0 ? steps[3](n - 1) + 1 : 0), n => steps[n & 3](n >> 2)];
const machine = (program, n) => { for (let k = 0; k < n; k++) steps[program[k % program.length]](k & 15); return state; };
const truth = (f, a) => (f(a) ? "y" : "n"), isEven = a => (a & 1) === 0, isSmall = a => a < 500, orElse = (f, a) => f(a) ?? "none", some = a => (a & 3 ? a : undefined);
run("effects", [i => machine([0, 0, 1, 0, 2], 60), i => machine([3, 4, 0], 30), i => machine(i < 500 ? [0, 1, 2, 3, 4] : [1], 20), i => truth(early(i, i & 2 ? isEven : isSmall), i), i => orElse(early(i, some), i),
  i => [1, 2, 3].map(early(i, isEven)).join(), i => table(3, early(i, adder(i))).join()]);

function* feed(all) { for (let k = 0; ; k++) yield all[k & 63](k, 1); }
const feeds = [two, mostly, shared].map(feed);
run("stops", feeds.map(it => () => it.next().value));
function forever(all) { let s = 0; for (let k = 0; k < 60000; k++) s = (s + all[k < 200 ? k % 40 : k < 30000 ? 3 : 4 + (k & 1)](k & 255, s & 3)) | 0; return s; }
console.log(forever(many), forever(many.slice().reverse()));
