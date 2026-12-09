// Names that have no hash yet, among many shapes that are made one after the other
function lookUp(map, k) { return String(map[k]) + (k in map) + Object.hasOwn(map, k); }
function put(map, k, v) { try { map[k] = v; } catch {} }
const halves = s => (s.length < 2 ? s : s.slice(0, 1) + s.slice(1));
const names = ["a", "b", "toString", "__proto__", "length", "0", "12", "x y", "constructor", "-0"];
const seen = {};
let bad = 0;
for (let round = 0; round < 4000; round++) {
  const above = Object.create(null, { b: { value: "fixed" }, a: { set(v) { this.got = v; } } });
  const maps = [Object.create(null), {}, Object.create(above), Object.create(new Proxy({}, { get: (_, k) => "p" + String(k), has: () => true })), [1]];
  for (const [m, map] of maps.entries()) {
    let line = "";
    for (let i = 0; i < 140 * (round & 1); i++) put(map, "many" + i, i);
    for (const k of names) {
      line += k + ":" + lookUp(map, halves(k));
      put(map, halves(k), k === "__proto__" ? null : 7);
      line += lookUp(map, k);
      if (round % 3 === 0) Reflect.deleteProperty(map, k);
      line += lookUp(map, k) + JSON.stringify({ [halves(k)]: 1, ...map }).length;
    }
    if ((seen[m + ":" + (round % 6)] ??= line) !== line) bad++;
  }
}
console.log("bad", bad, Object.values(seen).join().length);
