// Built-in loops that go far are run as scripts.
const N = 40000;
const ints = Array.from({ length: N }, (_, i) => (i * 7919) % 1000);
const reals = Float64Array.from({ length: N }, (_, i) => i / 8);
const show = (name, v) => console.log(name, v);
for (let round = 0; round < 3; round++) {
  show("map", ints.map((v, i) => v + i + round).at(-1));
  show("filter", ints.filter(v => v % 7 === round).length);
  show("reduce", ints.reduce((s, v) => s + v));
  show("reduce from", ints.reduce((s, v) => s + v / 2, 0.25));
  show("reduceRight", ints.reduceRight((s, v, i) => (s * 3 + v + i) % 1000003, round));
  show("some", ints.some(v => v > 998 + round));
  show("every", ints.every(v => v < 998 + round));
  show("find", ints.find((v, i) => i > 30000 && v === 500 + round));
  show("findIndex", ints.findIndex((v, i) => i > 30000 && v === 500 + round));
  show("findLast", ints.findLastIndex((v, i) => i < 100 && v > 900));
  show("flatMap", ints.flatMap(v => (v & 1 ? [v, v] : v)).length);
  show("sort", ints.slice().sort((a, b) => a - b || round).slice(20000, 20004).join());
  show("typed map", reals.map(v => v * 2 + round)[N - 1]);
  show("typed reduce", reals.reduce((s, v) => s + v, round));
  show("typed sort", reals.slice().sort((a, b) => b - a)[5]);
  show("typed from", Uint8Array.from(ints, v => v + round).reduce((s, v) => s + v, 0));
  show("typed from typed", Float32Array.from(reals, v => v / 3)[N - 1]);
  show("from text", Array.from("ab".repeat(500), (c, i) => c + i).at(-1));
  let sum = 0;
  ints.forEach(function (v) {
    sum += v * this.by;
  }, { by: round });
  show("forEach", sum);
}
const some = { length: N, 5: "five", [N - 1]: "last" };
show("with indices", Array.from(some, v => v ?? "-").filter(v => v !== "-").join());
show("typed with indices", Float64Array.from({ length: N, 7: 3.5 }, v => v ?? 0).reduce((s, v) => s + v));
const late = { length: N };
show("gets indices", Int32Array.from(late, (v, i) => (i === 30000 && (late[35000] = 9), v ?? 0)).reduce((s, v) => s + v));
show("inherits", Int32Array.from({ length: N }, (v, i) => (i === 30000 && (Object.prototype[36000] = 4), v ?? 0)).reduce((s, v) => s + v));
delete Object.prototype[36000];
const shrinks = ints.slice();
let seen = 0;
shrinks.forEach((v, i) => (seen++, i === 25000 && (shrinks.length = 26000)));
show("shrinks", seen);
const holes = ints.slice();
for (let i = 0; i < N; i += 3) delete holes[i];
show("holes", holes.map(v => v + 1).filter(() => true).length);
const resized = new Float64Array(new ArrayBuffer(8 * N, { maxByteLength: 8 * N }));
show("resized", resized.reduce((s, v, i) => (i === 30000 && resized.buffer.resize(8 * 31000), s + (v === undefined ? 1 : 0)), 0));
try {
  ints.map((v, i) => {
    if (i === 39000) throw new RangeError("at " + i);
    return v;
  });
} catch (e) {
  show("thrown", e.message);
}
show("kinds", ints.map((v, i) => (i < 30000 ? v : i < 35000 ? v + 0.5 : "t" + v)).slice(29999, 40000).filter((_, i) => i % 5000 < 2).join());
class Own extends Array {}
show("species", Own.from(ints).map(v => v) instanceof Own);
show("getter", Array.from({ get length() { return 300; } }, (_, i) => i).length);
