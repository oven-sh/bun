// Globals that hold structs: own and shared, among the first and behind thousands of others. Casts that fail.
const u = n => (n < 128 ? [n] : [(n % 128) | 128, ...u(Math.floor(n / 128))]), s = n => (n < 64 ? [n] : [(n % 128) | 128, ...s(n >> 7)]);
const list = a => [...u(a.length), ...a.flat(9)], section = (id, a) => [id, ...list(list(a))], name = t => list([...t].map(c => c.charCodeAt(0)));
const I = 0x7f, get = n => [0x20, n], num = n => [0x41, s(n)], gc = (...a) => [0xfb, ...a], load = g => [0x23, u(g)], store = g => [0x24, u(g)];

function make(filler, imports) {
  // Two structs of which one extends the other, ahead of the filler and behind it
  const pair = (at, t) => [[0x50, 0, 0x5f, 2, I, 1, t, 0], [0x50, 1, u(at), 0x5f, 3, I, 1, t, 0, I, 0]];
  const others = Array.from({ length: filler }, (_, i) => [0x5f, list(Array.from({ length: 14 }, (_, k) => [(i >> k) & 1 ? 0x7e : 0x7d, 0]))]);
  const types = [...pair(0, I), [0x60, 1, I, 1, I], [0x60, 1, I, 1, 0x63, 0], [0x60, 1, 0x6e, 1, I], ...others, ...pair(5 + filler, 0x78)];
  const late = 5 + filler, base = (t, x) => [x, num(1), gc(0, u(t))], derived = (t, x) => [x, num(2), num(3), gc(0, u(t + 1))], value = t => gc(2, u(t), 0);
  const own = t => [[0x64, s(t), 0, base(t, num(11)), 0x0b], [0x63, s(t), 1, 0xd0, s(t), 0x0b], [0x63, s(t), 1, derived(t, num(13)), 0x0b], [0x6e, 1, base(t, num(17)), 0x0b]];
  const globals = [...own(0), ...Array.from({ length: filler }, () => [0x63, 0, 1, 0xd0, 0, 0x0b]), ...own(late)];
  const each = (t, g) => [
    [2, load(g), value(t), get(0), 0x6a],
    [2, load(g + 1), 0xd1, 0x04, 0x40, base(t, get(0)), store(g + 1), 0x0b, load(g + 1), value(t), get(0), num(7), 0x71, 0x45, 0x04, 0x40, 0xd0, s(t), store(g + 1), 0x0b],
    [2, load(g + 2), value(t), load(g + 2), get(0), gc(5, u(t), 0)],
    [2, derived(t, get(0)), store(g + 2), load(g + 2), gc(22, s(t + 1)), gc(2, u(t + 1), 2), load(g + 3), gc(22, s(t)), value(t), 0x6a],
    [2, get(0), num(3), 0x71, 0x04, 0x63, s(t), load(g), 0x05, load(g + 1), 0x0b, gc(22, s(t + 1)), 0x1a, num(1)],
    [2, get(0), num(3), 0x71, 0x04, 0x63, s(t), load(g), 0x05, 0xd0, s(t), 0x0b, gc(23, s(t + 1)), 0xd1],
    [4, get(0), gc(22, s(t)), value(t)],
    [4, get(0), gc(23, s(t + 1)), 0xd1],
  ];
  const shared = [[2, load(0), value(0), load(1), value(0), 0x6a], [2, base(0, get(0)), store(1), num(0)], [3, derived(0, get(0))]];
  const bodies = [...shared, ...each(0, 2), ...each(late, 6 + filler)];
  const bytes = [0, 97, 115, 109, 1, 0, 0, 0, section(1, types), section(2, [[name("m"), name("fixed"), 3, 0x64, 0, 0], [name("m"), name("changing"), 3, 0x63, 0, 1]]),
    section(3, bodies.map(b => b[0])), section(6, globals),
    section(7, [...bodies.map((_, i) => [name("f" + i), 0, i]), [name("first"), 3, 2], [name("third"), 3, 4], [name("late"), 3, u(8 + filler)]]),
    section(10, bodies.map(([, ...code]) => list([0, code, 0x0b].flat(9))))];
  const module = new WebAssembly.Module(new Uint8Array(bytes.flat(9)));
  return () => new WebAssembly.Instance(module, { m: imports }).exports;
}

const giver = new WebAssembly.Instance(new WebAssembly.Module(new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0, section(1, [[0x50, 0, 0x5f, 2, I, 1, I, 0]]),
  section(6, [[0x64, 0, 0, num(100), num(1), gc(0, 0), 0x0b], [0x63, 0, 1, num(200), num(1), gc(0, 0), 0x0b]]), section(7, [[name("fixed"), 3, 0], [name("changing"), 3, 1]])].flat(9)))).exports;
const attempt = (f, x) => {
  try {
    return f(x);
  } catch (e) {
    return e.message.replace(/ \(.*/, "");
  }
};
for (const filler of [0, 8184, 8300]) {
  const another = make(filler, giver), [a, b] = [another(), another()], said = new Set();
  let sum = 0;
  for (let i = 0; i < 4000; i++) {
    for (const e of [a, b]) {
      for (const k of [0, 3, 4, 5, 6, 11, 12, 13, 14]) sum = (sum * 31 + e["f" + k](i)) | 0;
      if (i % 5 === 0) e.f1(i);
      if (i % 7 === 0) e.third.value = e.f2(i + 1);
      if (i % 11 === 0) giver.changing.value = e.first.value;
      if (i % 16 > 3) continue;
      for (const k of [7, 8, 15, 16]) said.add(k + ": " + attempt(e["f" + k], i));
      for (const k of [9, 10, 17, 18]) for (const v of [null, 5, "a", e.first.value, e.late.value]) said.add(k + ": " + typeof attempt(e["f" + k], v) + " " + String(attempt(e["f" + k], v)).replace(/\d\d+/, "n"));
    }
    if (i % 1000 === 0) Bun.gc(true);
  }
  console.log(filler, sum, [...said].sort().join("; "));
}
