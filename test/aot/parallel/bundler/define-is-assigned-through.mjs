// Flags: --define=a.path=held.x --define=a.free=free --define=a.local=local --define=a.own=own.x --define=OWN=own.y --define=FIXED=1 --define=held.fixed=2
// Reference: bun build --compile
// A write goes where a read goes, unless that is a constant.
Object.assign(globalThis, { held: { x: 0 }, free: 0, FIXED: 0 });
let local = 0;
{
  const own = { x: 0, y: 0 };
  const show = () => console.log(held.x, free, local, own.x, own.y, a.path, a.free, a.local, a.own, OWN);
  ((a.path = 1), (a.free = 2), (a.local = 3), (a.own = 4), (OWN = 5));
  show();
  (a.path++, ++a.free, a["local"]++, a["own"]++, OWN++);
  show();
  ((a.path += ""), (a.free *= 2), (a.local &&= 7), (a.own &&= 8), (OWN ??= 9));
  show();
  [a.path, a.free = 11, ...a.local] = [10, undefined, 12];
  ({ x: a.own, OWN = 14 } = { x: 13 });
  show();
  (() => {
    for (a.path of [15]) for (a.free in { k: 0 }) for (a.local of [16]) for (a.own of [17]) show();
  })();
  (delete a.path, delete a.own);
  show();
}
((FIXED = 3), FIXED++, (held.fixed = 5));
console.log(FIXED, held.fixed, globalThis.FIXED, globalThis.held.fixed);
for (const remove of [() => delete held.fixed, () => delete held["fixed"], () => delete held?.fixed]) {
  globalThis.held.fixed = 6;
  console.log(remove(), "fixed" in held);
}
globalThis.a = { free: 1, local: 2 };
console.log(delete a.free, delete a.local, globalThis.a, typeof free, local);
