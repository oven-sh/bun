// The shapes on the way to that of a literal are made when somebody asks for them.
const show = (...all) => console.log(all.map(v => JSON.stringify(v)).join(" "));
const read = (o, k) => o[k];
const named = { q1: o => o.q1, q2: o => o.q2, q3: o => o.q3, q4: o => o.q4, toString: o => typeof o.toString, constructor: o => typeof o.constructor };
const probe = o => Object.keys(named).map(k => named[k](o));

function whole(n) { return { q1: n, q2: n + 1, q3: n + 2, q4: n + 3 }; }
function stepwise(upTo) { const o = {}; o.q1 = 1; if (upTo > 1) o.q2 = 2; if (upTo > 2) o.q3 = 3; if (upTo > 3) o.q4 = 4; return o; }
const first = whole(0);
for (let round = 0; round < 3; round++) for (const o of [first, stepwise(2), stepwise(4), whole(5), stepwise(1), stepwise(3), { q1: 0, q3: 1 }]) show(probe(o), Object.keys(o));

function nested(depth, seen) { return { r1: depth, r2: depth > 0 ? nested(depth - 1, seen) : null, r3: seen.push(depth), r4: depth > 1 ? nested(depth - 2, seen) : 0 }; }
show(nested(3, []), nested(1, []));

let caught;
function meets() { const o = {}; o.s1 = 1; o.s2 = 2; caught = o; return [o.s3, "s3" in o, Object.keys(o)]; }
const met = { s1: 1, s2: 2, s3: meets(), s4: 4 };
show(met, caught, caught.s3, caught.s4, "s4" in caught);
caught.s9 = 9;
show(met, caught, Object.keys(met));

function broken(fails) { return { t1: 1, t2: 2, t3: fails ? null.x : 3, t4: 4 }; }
try { broken(true); } catch (e) { show(e.name); }
const after = {}; after.t1 = 1; after.t2 = 2; show(after, after.t3); show(broken(false), after, after.t4);

show({ u1: 1, u2: 2, u1: 3, u3: 4, u2: 5 }, { v1: 1, ...{ v2: 2, v3: 3 }, v4: 4, v2: 5, v5: 6 }, { w1: 1, ["w" + 2]: 2, w3: 3, w4: 4, 5: 5, w6: 6, w7: 7 });
const above = { get x2() { return "above"; }, set x3(v) { throw new Error("set"); } };
const below = { x1: 1, __proto__: above, x3: 3, x4() { return super.x2; }, x5: 5 };
show(below, below.x2, below.x4(), Object.getPrototypeOf(below) === above);

const original = { y1: 1, y2: 2, y3: 3 }, copy = { ...original, y4: 4, y5: 5 }, other = { ...original, y4: 6 };
show(original, copy, other, original.y4, other.y5, Object.assign({}, original), structuredClone(copy));
for (const key of ["z1", "z2", "z3", "z4", "z5"]) {
  const made = new Function(`return { z1: 1, z2: 2, z3: 3, z4: 4, z5: 5, k${key}: 6 }`)();
  delete made[key];
  show(made, made[key]);
  const fixed = new Function(`return { a${key}: 0, z1: 1, z2: 2, z3: 3, z4: 4, z5: 5 }`)();
  Object.defineProperty(fixed, key, { enumerable: false, writable: false });
  Reflect.set(fixed, key, 9);
  show(fixed, fixed[key], Object.getOwnPropertyNames(fixed).length);
}
const odd = { c1: 1, c2: 2, constructor: 3, toString: 4, toJSON: undefined, c3: 5 }, plain = {};
plain.c1 = 1; plain.c2 = 2;
show(probe(odd), probe(plain), `${plain}`, odd);

function shares() {
  const many = [];
  for (let i = 0; i < 300; i++) many.push(`o.p${i}`);
  return new Function("o", `${many.join(";")}; const a = { d1: 1, d2: { d1: 2 }, d3: 3 }, b = { d1: 1, d2: 2 }, c = { ...a.d2, d7: 7 }; b.d8 = 8; return [a, b, c, a.d2.d2, a.d2.d7];`);
}
const f = shares();
show(f({}), f({}));

function* waits() { return { e1: 1, e2: yield 1, e3: yield 2, e4: 4 }; }
const [g, h] = [waits(), waits()];
g.next(), h.next(), g.next("g"), h.next("h");
show(h.next(1).value, g.next(2).value);

const long = n => JSON.parse("{" + Array.from({ length: n }, (_, i) => `"j${i}":${i}`).join() + "}");
for (const n of [40, 3, 20, 40, 41, 130, 200, 1]) { const o = long(n); show(Object.keys(o).length, o.j2, o.j19, o.j39, o.j40, o.j129, "j41" in o); }
show(JSON.parse('{"l1":{"l1":{"l1":1,"l2":2},"l2":{"l1":3},"l3":4},"l2":5,"l1":6,"l4":[{"l1":1,"l2":2,"l3":3,"l5":5},{"l1":1,"l2":2,"l3":3,"l5":6}]}'));
show(JSON.parse('{"m1":1,"m2":{"m1":2,"m2":3},"m3":4,"7":5,"m\\u0034":6}', (k, v) => (k === "m3" ? undefined : v)));
try { JSON.parse('{"n1":1,"n2":2,"n3":'); } catch (e) { show(e.name); }
show(JSON.parse('{"n1":1,"n2":2}'), JSON.parse('{"n1":1,"n2":2,"n4":4}'), JSON.parse('{"n1":1,"n2":2}').n4);

let sum = 0;
const once = { h1: 1, h2: 2, h3: 3, h4: 4, h5: 5, h6: 6, h7: 7, h8: 8, h9: 9 };
for (let i = 0; i < 20000; i++) {
  const o = i % 1000 === 999 ? { h1: 1, h2: 2, h3: i } : once;
  sum += o.h3 + (o.h9 ?? 100);
  if (i === 15000) { const s = { h1: 1 }; s.h2 = 2; s.h3 = 3; s.h4 = 4; s.h5 = 5; s.h6 = 6; s.h7 = 7; s.h8 = 8; s.h9 = 9; sum += read(s, "h9") + whole(1).q4; for (const k in s) sum += s[k]; }
}
show(sum, Object.isFrozen(Object.freeze({ i1: 1, i2: 2, i3: 3 })), Object.entries(Object.setPrototypeOf({ i1: 1, i2: 2, i3: 3, i4: 4 }, null)));
