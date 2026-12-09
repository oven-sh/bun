// A native function is about to be called where the body of another function has been put in place.
const text = `
  class Box { constructor(f) { this.f = f; } get() { return this.f; } }
  const all = [{ m: x => x + 1 }, { m: x => x * 2 }, new (class { m(x) { return x - 3; } })(), new (class { m(x) { return x ^ 5; } })(), { m: Math.clz32 }];
  const list = [5, 6, 7], want = [21, 36, 9, 5, 87];
  function f(v) { let s = 0; const h = new Box(v); list.forEach(k => { s = (s + h.get().m(k)) | 0; }); return s; }
  let wrong = 0;
  for (let i = from; i < from + 1500; i++) if (f(all[Math.floor(i / lasts) % 5]) !== want[Math.floor(i / lasts) % 5]) wrong++;
  return wrong;
`;
for (const lasts of [1, 2, 3, 5, 7]) {
  let wrong = 0;
  for (let from = 0; from < 10; from++) wrong += new Function("from", "lasts", text + "//" + from + lasts)(from, lasts);
  console.log(lasts, wrong);
}
