// A generator that stops in scopes of different depth, and is driven by a loop in a plait.
const p = 100, q = 200, r = 300, outer = () => p + q + r;
(function () {
  const x = 1, y = 2, z = 3, inner = () => x + y + z;
  function* afterStart(n) { let k = 0; const more = () => k++; yield r; while (k < n) { yield y + q; more(); } }
  function* inBlock(n) { for (let i = 0; i < n; i++) { const f = () => i; yield z + f(); yield y + p; } yield x; yield q; }
  function* withParameter(a, n) { const f = () => a; yield f() + p; for (let i = 0; i < n; i++) { const g = () => i + a; yield g(); yield y + z + q; } yield r + x; }
  function one(n) { let s = 0; for (const v of afterStart(n)) s += v; return s; }
  function two(n) { let s = 0; for (const v of inBlock(n)) s += v; return s; }
  function three(n) { let s = 0; for (const v of withParameter(n, n)) s += v; return s; }
  function four(n) { return [...inBlock(n)].join() + [...withParameter(1, n)].join() + [...afterStart(n)].join(); }
  for (const f of [one, two, three, four]) { let last; for (let i = 0; i < 20000; i++) last = f(i & 3); console.log(last); }
  console.log(inner(), outer());
})();
