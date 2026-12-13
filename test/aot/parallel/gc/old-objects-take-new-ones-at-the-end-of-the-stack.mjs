// Old objects take new ones at the very end of the stack, at every alignment.
class N {
  value = null;
  next = null;
}
function set(n, v) {
  if (n.next) return 1 + set(n.next, v);
  n.value = v;
  return 0;
}
const olds = Array.from({ length: 300000 }, () => new N());
if (process.env.X) olds[0].next = olds[1];
let i = 0,
  stored = 0;
function atEnd(pad) {
  try {
    return atEnd(pad) + 1;
  } catch {
    for (let k = 0; k < 40; k++) {
      const j = i++ % olds.length;
      try {
        set(olds[j], { id: j });
        stored++;
      } catch {}
    }
    if (pad.n-- > 0) throw 0;
    return 0;
  }
}
function shift(n, pad, ...rest) {
  return n ? shift(n - 1, pad, ...rest, n) + 1 : atEnd(pad);
}
for (let round = 0; round < 24; round++) {
  Bun.gc(true);
  try {
    shift(round, { n: 200 });
  } catch {}
  for (let k = 0; k < 1e6; k++) globalThis.junk = { id: -1 };
  for (let j = 0; j < olds.length; j++) {
    const v = olds[j].value;
    if (v && v.id !== j) {
      console.log("round", round, "olds[" + j + "].value.id is", v.id);
      process.exit(1);
    }
  }
}
console.log("ok", stored > 10000);
