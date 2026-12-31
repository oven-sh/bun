// Every recursion ends in RangeError, also through rare ways and without effects.
class N {
  value = null;
  next = null;
}
const a = new N(),
  b = new N();
a.next = b;
b.next = a;
function setLast(n, v) {
  if (n.next) return 1 + setLast(n.next, v);
  n.value = v;
  return 0;
}
function pure(n) {
  return n === -1 ? 0 : 1 + pure(n + 1);
}
function viaGetter(o) {
  return o.x + 1;
}
const g = {
  get x() {
    return viaGetter(g);
  },
};
function viaSetter(o, v) {
  o.value = v;
  o.y = v;
}
const s = {
  value: null,
  set y(v) {
    viaSetter(s, v);
  },
};
function rare(n, v) {
  n.value = v;
  if (typeof v === "symbol") throw new Error("x" + rare(n.next, v));
  return 1;
}
function ping(n, v) {
  n.value = v;
  return typeof v !== "object" ? pong(n.next, v) + 1 : 0;
}
function pong(n, v) {
  n.value = v;
  return typeof v !== "object" ? ping(n.next, v) + 1 : 0;
}
function viaValueOf(o) {
  return o + 1;
}
const vo = {
  valueOf() {
    return viaValueOf(vo);
  },
};
const tests = [
  () => setLast(a, {}),
  () => pure(process.argv.length),
  () => viaGetter(g),
  () => viaSetter(s, {}),
  () => rare(a, Symbol()),
  () => ping(a, 1),
  () => viaValueOf(vo),
];
for (let i = 0; i < 1000; i++) {
  rare(a, {});
  ping(a, {});
  viaGetter({ x: 1 });
  viaSetter({ value: 1, y: 2 }, {});
  viaValueOf(1);
}
let bad = 0;
tests.forEach((t, i) => {
  for (let r = 0; r < 5; r++) {
    try {
      t();
      bad++;
      console.log("BAD no throw", i);
    } catch (e) {
      if (!(e instanceof RangeError)) {
        bad++;
        console.log("BAD", i, String(e));
      }
    }
  }
});
console.log(bad ? "BAD" : "ok");
