// Holes at the start, in the middle, at the end; a list below another object that holds an element: a hole there looks up.
// The list goes through a door under a key that is read, so nothing is copied in line and the list is out of sight where it is shifted.
// COUNT: operation:operationAOTArrayShiftGeneric <= 12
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
const up = a => Object.setPrototypeOf(a, { __proto__: Array.prototype, 1: "up" });
const makes = {
  start: () => [, 2, 3],
  middle: () => [1, , 3],
  end: () => {
    const a = [1, 2, 3];
    delete a[2];
    return a;
  },
  all: () => {
    const a = [1, 2];
    delete a[0];
    delete a[1];
    return a;
  },
  above: () => up([1, , 3]),
  texts: () => up(["a", , "c"]),
};
const show = q => {
  let s = "";
  for (let i = 0; i < q.length; i++) s += (Object.hasOwn(q, i) ? "o" + q[i] : "-") + ",";
  return s;
};
for (const d of all) {
  const out = [];
  for (const m of Object.keys(makes)) {
    const q = makes[m]();
    out.push(m + "=" + go(d, q) + "|" + show(q));
  }
  console.log(out.join(" "));
}
