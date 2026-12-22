// Lists that may not be shifted in place, or not at all.
// The list goes through a door under a key that is read, so nothing is copied in line and the list is out of sight where it is shifted.
// COUNT: operation:operationAOTArrayShiftGeneric <= 21
const doors = {
  name(q) {
    return q.shift();
  },
  value(q) {
    const f = q.shift;
    return f.call(q);
  },
  apply(q) {
    return Reflect.apply(Array.prototype.shift, q, []);
  },
};
const go = (d, q) => doors[d](q);
const all = Object.keys(doors);
const makes = {
  frozen: () => Object.freeze([1, 2]),
  sealed: () => Object.seal([1, 2]),
  closed: () => Object.preventExtensions([1, 2]),
  length: () => Object.defineProperty([1, 2], "length", { writable: false }),
  getter: () =>
    Object.defineProperty([1, 2, 3], 1, {
      get() {
        return "g";
      },
      set(v) {},
      configurable: true,
    }),
  named: () => {
    const a = [1, 2];
    a.name = "n";
    return a;
  },
  sub: () => {
    class Q extends Array {}
    const q = new Q();
    q.push(1, 2);
    return q;
  },
  literal: () => [1, 2],
};
for (const d of all) {
  const out = [];
  for (const m of Object.keys(makes)) {
    const q = makes[m]();
    let r;
    try {
      r = go(d, q);
    } catch (e) {
      r = e.name;
    }
    out.push(m + "=" + r + "|" + q.join());
  }
  console.log(out.join(" "));
}
