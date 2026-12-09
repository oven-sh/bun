// WebAssembly whose functions get copies while they run
const [I, L, F, D, V] = [0x7f, 0x7e, 0x7d, 0x7c, 0x7b];
const u = n => (n < 128 ? [n] : [(n % 128) | 128, ...u(Math.floor(n / 128))]);
const s = n => (n >= -64 && n < 64 ? [n & 127] : [(n & 127) | 128, ...s(n >> 7)]);
const list = a => [...u(a.length), ...a.flat()];
const text = t => list([...t].map(c => c.charCodeAt(0)));
const section = (id, a) => (a.length ? [id, ...list(list(a))] : []);
const [get, set, tee, num, call] = [n => [0x20, n], n => [0x21, n], n => [0x22, n], n => [0x41, ...s(n)], n => [0x10, n]];
const at = (op, offset = 0) => [op, 0, ...u(offset)];

/** funcs: [name, params, results, locals, ...code]. The imported ones have no code. `cells`: globals that are null, after the others. */
function assemble({ types = [], cells = [], from = "m", imported = [], funcs, memory = [1, 1, 8], importsMemory = false, globals = 0, table = 0, tags = 0, elements = [] }, asBytes = false) {
  const all = [...imported, ...funcs];
  const bytes = new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0,
    ...section(1, [...types, ...all.map(f => [0x60, ...list(f[1]), ...list(f[2])]), [0x60, 1, I, 0]]),
    ...section(2, [...imported.map((f, i) => [...text(from), ...text(f[0]), 0, ...u(types.length + i)]), ...(importsMemory ? [[...text("m"), ...text("memory"), 2, ...memory]] : [])]),
    ...section(3, funcs.map((f, i) => u(types.length + imported.length + i))),
    ...section(4, table ? [[0x70, 0, table]] : []),
    ...section(5, importsMemory ? [] : [memory]),
    ...section(13, Array(tags).fill([0, types.length + all.length])),
    ...section(6, [...Array(globals).fill([I, 1, ...num(0), 0x0b]), ...cells.map(t => [0x63, t, 1, 0xd0, t, 0x0b])]),
    ...section(7, [...funcs.map((f, i) => [...text(f[0]), 0, ...u(imported.length + i)]), [...text("memory"), 2, 0], ...(table ? [[...text("table"), 1, 0]] : []),
      ...Array.from({ length: globals }, (_, i) => [...text("g" + i), 3, i])]),
    ...section(9, elements.length ? [[0, ...num(0), 0x0b, ...list(elements)]] : []),
    ...section(10, funcs.map(f => list([...list(f[3].map(t => [1, t].flat())), ...f.slice(4).flat(), 0x0b]))),
  ]);
  return asBytes ? bytes : new WebAssembly.Module(bytes);
}
const make = (what, imports) => new WebAssembly.Instance(assemble(what), { m: imports }).exports;
const attempt = f => {
  try {
    return String(f());
  } catch (e) {
    return e instanceof WebAssembly.RuntimeError ? "trap" : e instanceof WebAssembly.Exception ? "exception" : e.name;
  }
};
const often = f => {
  const seen = new Set();
  for (let i = 0; i < 60; i++) seen.add(attempt(f));
  return [...seen].join();
};
/** Until local `i` is local `n` */
const times = (i, n, ...body) => [0x03, 0x40, ...body.flat(), ...get(i), ...num(1), 0x6a, ...tee(i), ...get(n), 0x47, 0x0d, 0, 0x0b];

{
  const loads = [[0x28, I, 4], [0x29, L, 8], [0x2a, F, 4], [0x2b, D, 8], [0x2c, I, 1], [0x2d, I, 1], [0x2e, I, 2], [0x2f, I, 2], [0x30, L, 1], [0x31, L, 1], [0x32, L, 2], [0x33, L, 2], [0x34, L, 4], [0x35, L, 4]];
  const stores = [[0x36, I, 4], [0x37, L, 8], [0x38, F, 4], [0x39, D, 8], [0x3a, I, 1], [0x3b, I, 2], [0x3c, L, 1], [0x3d, L, 2], [0x3e, L, 4]];
  for (const offset of [0, 3, 65535, 2 ** 29 - 1, 2 ** 29, 2 ** 32 - 1]) {
    const e = make({ funcs: [
      ...loads.map(([op, t]) => ["l" + op, [I], [t], [], get(0), at(op, offset)]),
      ...loads.map(([op]) => ["d" + op, [I], [], [], get(0), at(op, offset), 0x1a]),
      ...stores.map(([op, t]) => ["s" + op, [I, t], [], [], get(0), get(1), at(op, offset)]),
    ] });
    const bytes = new Uint8Array(e.memory.buffer), out = [];
    for (const [op, t, size] of [...loads, ...stores]) {
      for (const a of [0, 1, 65536 - offset - size, 65537 - offset - size, 65536 - offset, -1, -size, 2 ** 31]) {
        for (let i = 0; i < 16; i++) bytes[65535 - i] = bytes[i] = 0x91 + i;
        if (op < 0x36) out.push(often(() => e["l" + op](a)) + often(() => e["d" + op](a)));
        else out.push(often(() => e["s" + op](a, t === L ? -0x1122334455667788n : t === I ? -0x11223344 : -1.5)) + bytes.slice(0, 12).join() + bytes.slice(-12).join());
      }
    }
    console.log(offset, out.join(" "));
  }
}

{
  const e = make({ globals: 2, funcs: [
    ["twice", [I], [], [], num(1), [0x24, 0], get(0), num(7), at(0x36), num(2), [0x24, 0]],
    ["read", [I], [I], [], num(3), [0x24, 1], get(0), at(0x28), num(4), [0x24, 1]],
    ["order", [I], [], [], num(0), num(1), at(0x36), get(0), num(2), at(0x36), num(0), num(3), at(0x36)],
    ["fill", [I, I], [], [], times(0, 1, get(0), [0x24, 0], get(0), get(0), at(0x3a))],
    ["sum", [I, I], [I], [I], times(0, 1, get(2), get(0), at(0x2d), 0x6a, set(2)), get(2)],
    ["grown", [I], [I], [], num(1), [0x40, 0], 0x1a, get(0), num(9), at(0x36), get(0), at(0x28), [0x3f, 0], 0x6a],
  ] });
  const first = () => new Int32Array(e.memory.buffer)[0];
  console.log(often(() => e.twice(8)), e.g0.value, often(() => e.twice(65533)), e.g0.value);
  console.log(often(() => e.read(8)), e.g1.value, often(() => e.read(65533)), e.g1.value);
  console.log(often(() => e.order(8)), first(), often(() => e.order(-4)), first());
  console.log(often(() => e.fill(60000, 70000)), e.g0.value, often(() => e.sum(60000, 65536)), often(() => e.sum(65000, 65537)));
  for (let i = 1; i < 10; i++) console.log(attempt(() => e.grown(65536 * (i + 1) - 4)), attempt(() => e.read(65536 * (i + 1) - 3)), attempt(() => e.sum(0, 65536 * i)));
}

{
  const shape = { imported: [["out", [I], [I]]], table: 3, elements: [1, 2], globals: 1, funcs: [
    ["own", [I], [I], [], get(0), at(0x28)],
    ["viaOut", [I], [I], [], get(0), call(0), num(0), at(0x28), 0x6a],
    ["viaTable", [I, I], [I], [], num(0), at(0x28), get(0), get(1), [0x11, 1, 0], 0x6a, num(0), call(1), 0x6a],
    ["deep", [I, I], [I], [], get(0), [0x04, I], get(0), num(1), 0x6b, get(1), call(4), num(1), 0x6a, 0x05, get(1), call(1), 0x0b],
    ["endless", [I], [I], [], get(0), at(0x28), call(5), num(1), 0x6a],
    ["long", [I], [I], [I, I], times(1, 0, get(2), num(0), get(1), num(3), 0x70, [0x11, 1, 0], 0x6a, set(2)), get(2)],
  ] };
  const module = assemble(shape), all = [];
  let other = a => a;
  for (let i = 0; i < 40; i++) {
    const e = new WebAssembly.Instance(module, { m: { out: i % 2 ? all[i - 1].own : a => other(a) } }).exports;
    new Int32Array(e.memory.buffer)[0] = 1000 * (i + 1);
    all.push(e);
    e.table.set(2, all[i >> 1].own);
    if (i % 6 > 1) continue;
    const out = [];
    for (const a of [0, 65536]) {
      other = a => a;
      out.push(often(() => e.own(a)), often(() => e.viaOut(a)), ...[0, 1, 2, 3].map(k => often(() => e.viaTable(a, k))), often(() => e.deep(50, a)));
      other = a => all[1].viaTable(a, 2);
      out.push(often(() => e.viaOut(a)), often(() => e.viaTable(a, 1)));
      other = a => (attempt(() => all.at(-1).deep(3, 65536)) === "trap" ? 5 : 6);
      out.push(often(() => e.viaOut(a)), often(() => e.viaTable(a, 1)));
      other = a => Array.from({ length: 2000 }, (_, k) => ({ k })).length;
      out.push(often(() => e.viaOut(a)));
    }
    console.log(i, out.join(" "), attempt(() => e.endless(4)), attempt(() => e.long(30000)), all.map(each => each.own(0)).join("").length);
  }
}

{
  const e = make({ imported: [["out", [I], [I]]], tags: 1, globals: 1, funcs: [
    ["raise", [I], [I], [], get(0), num(1), 0x46, [0x04, 0x40], num(5), [0x08, 0], 0x0b, get(0), num(2), 0x46, [0x04, 0x40], get(0), call(0), 0x1a, 0x0b, get(0), at(0x28)],
    ["between", [I], [I], [], get(0), call(1), num(1), 0x6a],
    ["caught", [I], [I], [], [0x06, I], get(0), call(2), [0x07, 0], num(10), 0x6a, 0x0b],
    ["all", [I], [I], [], [0x06, I], get(0), call(2), 0x19, num(77), 0x0b],
    ["again", [I], [I], [], [0x06, I], get(0), call(3), 0x19, [0x23, 0], num(1), 0x6a, [0x24, 0], [0x09, 0], 0x0b],
    ["inLoop", [I], [I], [I, I], times(1, 0, get(2), get(1), num(3), 0x70, call(4), 0x6a, set(2)), get(2)],
  ] }, { out() { throw new SyntaxError(); } });
  for (const name of ["raise", "between", "caught", "all", "again"]) console.log(name, [0, 1, 2, 65536].map(a => often(() => e[name](a))).join(" "), e.g0.value);
  console.log(e.inLoop(20000));
}

{
  const simd = (op, ...rest) => [0xfd, ...u(op), ...rest];
  const both = [tee(1), simd(0x1d, 0), get(1), simd(0x1d, 1), [0x42, 7], 0x89, 0x85].flat();
  const loads = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 0x5c, 0x5d];
  const e = make({ funcs: [
    ...loads.map(op => ["l" + op, [I], [L], [V], get(0), simd(op, 0, 1), both]),
    ...[0x54, 0x55, 0x56, 0x57].map(op => ["l" + op, [I], [L], [V], get(0), num(0), simd(0, 0, 0), simd(op, 0, 1, 1), both]),
    ["s11", [I], [], [], get(0), num(0), simd(0, 0, 0), simd(11, 0, 1)],
    ...[0x58, 0x59, 0x5a, 0x5b].map(op => ["s" + op, [I], [], [], get(0), num(0), simd(0, 0, 0), simd(op, 0, 1, 1)]),
  ] });
  const bytes = new Uint8Array(e.memory.buffer);
  for (const name of Object.keys(e).filter(name => name !== "memory")) {
    bytes.forEach((_, i) => (bytes[i] = i * 37));
    console.log(name, [2, 65519, 65520, 65527, 65528, 65531, 65532, 65533, 65534, 65535, -1].map(a => often(() => e[name](a))).join(" "), bytes.slice(-17).join());
  }
}

{
  const memory = new WebAssembly.Memory({ initial: 0, maximum: 8 });
  const shape = { importsMemory: true, memory: [1, 0, 8], funcs: [
    ["mix", [I, L, D, F, I, I], [D], [I, D],
      times(6, 0, times(4, 5, get(7), get(2), 0xa0, get(3), 0xbb, 0xa0, set(7)), num(0), set(4), get(1), [0x42, 3], 0x7c, set(1), num(8), get(1), at(0x37)), get(7), num(8), at(0x29), 0xb9, 0xa0],
  ] };
  const [a, b] = [make(shape, { memory }), make(shape, { memory })];
  console.log(attempt(() => a.mix(3, 1n, 0.5, 0.25, 0, 2)), memory.grow(1), a.mix(300, 1n, 0.5, 0.25, 0, 200), b.mix(40000, 5n, 1.5, 0.75, 1, 3), a.mix(2, 5n, 1.5, 0.75, 1, 90000));
}

{
  const [B, H] = [0x78, 0x77], ref = t => [0x63, t], gc = (op, ...rest) => [0xfb, op, ...rest], fields = (...all) => list(all.map(t => [t, 1].flat()));
  const kinds = [B, H, I, L, F, D], [P, Q, R, LIST, UNARY] = [6, 7, 8, 9, 10], ofP = [I, F, L, D, B, H, ref(P)];
  const types = [...kinds.map(t => [0x5e, t, 1]), [0x50, 0, 0x5f, ...fields(...ofP)], [0x50, 1, P, 0x5f, ...fields(...ofP, L, D, I, F, ref(0))],
    [0x5f, ...fields(...Array(17).fill(ref(P)))], [0x5e, ...ref(P), 1], [0x60, 1, I, 1, I]];
  const from = (t, n) => [get(n), t === L ? 0xac : t === F ? 0xb2 : t === D ? 0xb7 : []].flat();
  const toDouble = t => (t === L ? [0xb9] : t === F ? [0xbb] : t === D ? [] : [0xb7]);
  const valuesOfP = (n, next) => [...ofP.slice(0, 6).map(t => from(t, n)), next].flat();
  const sumOf = (type, all, n) => all.flatMap((t, i) => (Array.isArray(t) ? [] : [get(n), gc(t === B ? 3 : t === H ? 4 : 2, type, i), toDouble(t), 0xa0])).flat();
  const e = make({ types, cells: [P, LIST], tags: 1, funcs: [
    ["double", [I], [I], [], get(0), num(2), 0x6c],
    ["less", [I], [I], [], get(0), num(1), 0x6b],
    ["link", [I, ref(P)], [ref(P)], [], get(0), num(3), 0x71, [0x04, ...ref(P)], valuesOfP(0, get(1)), gc(0, P), 0x05,
      valuesOfP(0, get(1)), from(L, 0), from(D, 0), get(0), from(F, 0), get(0), num(7), 0x71, gc(7, 0), gc(0, Q), 0x0b],
    ["chain", [I], [D], [I, ref(P), D], times(1, 0, get(1), num(997), 0x6c, get(2), call(2), set(2)), get(2), [0x24, 0],
      [0x03, 0x40], get(3), sumOf(P, ofP, 2), set(3), get(2), gc(2, P, 6), tee(2), 0xd1, 0x45, [0x0d, 0], 0x0b, get(3)],
    ["kinds", [], [D], [ref(P), D, ref(Q)], [0x23, 0], set(0), [0x02, 0x40], [0x03, 0x40], get(0), [0xd5, 1], 0x1a,
      [0x02, ...ref(P)], get(0), gc(25, 3, 0, P, Q), set(2), get(1), sumOf(Q, [...ofP, L, D, I, F], 2), get(2), gc(2, Q, 11), gc(15), 0xb7, 0xa0, set(1), get(2), 0x0b,
      gc(20, Q), 0xb7, get(1), 0xa0, set(1), get(0), gc(2, P, 6), set(0), [0x0c, 0], 0x0b, 0x0b, get(1)],
    ["change", [I], [], [ref(P)], [0x23, 0], set(1), [0x03, 0x40], ...ofP.slice(0, 6).map((t, i) => [get(1), from(t, 0), gc(5, P, i)].flat()),
      get(1), gc(20, Q), [0x04, 0x40], ...[L, D, I, F].map((t, i) => [get(1), gc(22, Q), from(t, 0), gc(5, Q, 7 + i)].flat()), 0x0b,
      get(0), num(77), 0x6a, set(0), get(1), gc(2, P, 6), tee(1), 0xd1, 0x45, [0x0d, 0], 0x0b],
    ["litter", [I], [I], [I, ref(P), ref(R), I], times(1, 0, valuesOfP(1, [0xd0, P]), gc(0, P), set(2), ...Array(17).fill(get(2)), gc(0, R), set(3),
      gc(1, P), gc(2, P, 0), get(3), gc(2, R, 8), gc(4, P, 4), 0x6a, get(3), gc(2, R, 0), get(2), 0xd3, 0x6a, get(4), 0x6a, set(4)), get(4)],
    ...kinds.map((t, k) => ["array" + k, [I, I], [D], [I, ref(k), D], get(0), gc(7, k), set(3), times(2, 0, get(3), get(2), get(2), num(40503), 0x6c, t === L ? 0xac : t === F ? 0xb2 : t === D ? 0xb7 : [],
      gc(14, k), get(4), get(3), get(2), gc(k < 2 ? 12 : 11, k), toDouble(t), 0xa0, get(3), get(2), gc(k < 2 ? 13 : 11, k), toDouble(t), 0xa0, set(4)),
      get(4), get(3), get(1), gc(k < 2 ? 12 : 11, k), toDouble(t), 0xa0]),
    ...kinds.map((t, k) => ["put" + k, [I], [I], [ref(k)], num(4), gc(7, k), tee(1), get(0), from(t, 0), gc(14, k), get(1), gc(15)]),
    ["fill", [I], [], [I], get(0), gc(7, LIST), [0x24, 1], times(1, 0, [0x23, 1], get(1), get(1), [0xd0, P], call(2), gc(14, LIST))],
    ["pick", [I], [I], [], [0x23, 1], get(0), gc(11, LIST), gc(2, P, 0)],
    ["drop", [I], [], [], [0x23, 1], get(0), [0xd0, P], gc(14, LIST)],
    ["cast", [I], [I], [], [0x23, 1], get(0), gc(11, LIST), gc(22, Q), gc(2, Q, 9)],
    ["castOrNull", [I], [I], [], [0x23, 1], get(0), gc(11, LIST), gc(23, Q), 0xd1],
    ["insist", [I], [I], [], [0x23, 1], get(0), gc(11, LIST), 0xd4, gc(21, Q)],
    ["small", [I], [I], [[0x63, 0x6d]], get(0), gc(28), tee(1), num(5), gc(28), 0xd3, get(1), gc(20, 0x6c), 0x6a, get(1), gc(20, P), 0x6a, get(1), gc(22, 0x6c), gc(29), 0x6a],
    ["byReference", [I, I], [I], [I, I, ref(UNARY)], times(2, 0, get(2), get(1), 0x46, [0x04, ...ref(UNARY)], [0xd0, UNARY], 0x05, get(2), num(1), 0x71,
      [0x04, ...ref(UNARY)], [0xd2, 0], 0x05, [0xd2, 1], 0x0b, 0x0b, set(4), get(3), get(4), [0x14, UNARY], get(2), 0x6a, set(3)), get(3)],
    ...ofP.slice(0, 6).map((t, i) => ["via" + i, [I], [D], [I, ref(P), ref(P)], times(1, 0, get(1), num(40503), 0x6c, get(2), call(2), set(2)),
      get(2), gc(2, P, 6), tee(3), gc(t === B ? 3 : t === H ? 4 : 2, P, i), toDouble(t), get(3), gc(2, P, 6), gc(2, P, 6), tee(3), gc(2, P, 0), 0xb7, 0xa0,
      get(2), gc(2, P, 6), tee(2), gc(2, P, 6), tee(2), gc(2, P, 6), gc(2, P, 6), 0xd1, 0xb7, 0xa0, get(2), gc(2, P, 3), 0xa0]),
    ["choose", [I], [I], [], num(5), [0xd0, P], call(2), num(8), [0xd0, P], call(2), get(0), [0x1c, 1, ...ref(P)], gc(2, P, 0)],
    ["late", [I], [I], [I, I, ...Array(40).fill(L), ref(P), ref(P)], times(1, 0, get(2), get(1), 0x6a, set(2)), get(2), [0xd0, P], call(2), set(43), num(0), set(1),
      times(1, 0, get(2), get(43), gc(2, P, 0), 0x6a, set(2)), get(43), set(44), get(44), gc(2, P, 0), get(2), 0x6a],
    ["firstWins", [], [I], [], [0x02, I], [0x02, 0x40], [0x1f, 0x40, 2, 2, 0, 0, 0, 1], num(1), [0x08, 0], 0x0b, 0x0b, num(2), 0x0f, 0x0b],
  ] });
  console.log(e.late(50000));
  for (const n of [1, 5, 30000]) console.log(e.chain(n), e.kinds(), e.litter(n), e.change(-n), e.kinds(), e.litter(n), e.kinds());
  kinds.forEach((t, k) => console.log([[3, 2], [3, 3], [3, -1], [9000, 8999]].map(a => attempt(() => e["array" + k](...a))).join(), [0, 3, 4, -1, 2 ** 29].map(i => often(() => e["put" + k](i))).join()));
  console.log(often(() => e.pick(0)), e.fill(20000), e.litter(40000), e.drop(9), attempt(() => e.drop(20000)));
  for (const name of ["pick", "cast", "castOrNull", "insist"]) console.log(name, [0, 1, 8, 9, 19999, 20000, -1].map(i => often(() => e[name](i))).join());
  console.log([0, 5, -1, 2 ** 30].map(i => often(() => e.small(i))).join(), e.byReference(20000, -1), often(() => e.byReference(90, 80)), often(e.firstWins));
  kinds.forEach((t, k) => console.log([1, 2, 3, 4, 5, 6].map(n => often(() => e["via" + k](n))).join(), often(() => e.choose(k & 1))));
  const one = e.link(4, null), keys = new Map([[one, 1]]);
  console.log(typeof one, keys.get(one), typeof e.link(1, one), attempt(() => e.link(1, {})), attempt(() => (one.x = 1)), Object.getPrototypeOf(one), one.x);
}

{
  const X = 0x6f, all = [I, L, F, D, X], shapes = [[], [I], [D], [F], [L], [X], [I, D], [X, I, F], [D, X, X, L], [I, I, I, I, I], Array(8).fill(I), [I, D, X, L, F, I], Array(9).fill(I)];
  const seen = [], imported = [], funcs = [], imports = {}, spell = v => (typeof v === "object" ? JSON.stringify(v) : String(v));
  let answer;
  shapes.forEach((shape, i) => [undefined, ...all].forEach((result, k) => {
    const results = result ? [result] : [];
    imports["f" + imported.length] = (...given) => (seen.push(given.map(spell).join()), answer());
    funcs.push([`s${i}r${k}`, shape, results, [], ...shape.map((_, n) => get(n)), [0x10, ...u(imported.length)]]);
    imported.push(["f" + imported.length, shape, results]);
  }));
  const e = make({ imported, funcs }, imports), busy = n => ({ valueOf: () => (e.s8r0(1, "x", "y", 2n), e.s10r0(9, 9, 9, 9, 9, 9, 9, 9), n) });
  const samples = t => (t === L ? [5n, -(2n ** 63n), "7", busy(3n), 1] : t === X ? [null, "text", { a: 1 }, 2.5, undefined] : [3, -1.75, "8", busy(4), 1n]);
  shapes.forEach((shape, i) => [undefined, ...all].forEach((result, k) => {
    const out = [];
    for (let n = 0; n < 5; n++) {
      const call = (f, a) => (a.length === 0 ? f() : a.length === 1 ? f(a[0]) : a.length === 2 ? f(a[0], a[1]) : a.length === 3 ? f(a[0], a[1], a[2]) : a.length === 4 ? f(a[0], a[1], a[2], a[3]) : f(...a));
      answer = () => samples(result)[n];
      out.push(often(() => spell(call(e[`s${i}r${k}`], shape.map((t, at) => samples(t)[(n + at) % 4])))), seen.at(-1), often(() => spell(e[`s${i}r${k}`](samples(shape[0])[n]))));
      seen.length = 0;
    }
    console.log(i, k, out.join(" "));
  }));
  let sum = 0;
  answer = () => 2;
  for (let i = 0; i < 30000; i++) sum += e.s1r1(i) + e.s6r4(i, 0.5) + e.s7r3(e, i, 1.5) + e.s9r1(i, 1, 2, 3, 4) + e.s10r4(1, 2, 3, 4, 5, 6, 7, i) + e.s5r5(null);
  console.log(sum, seen.length, seen.slice(-6).join(" "));
}

{
  const X = 0x6f, S = [0x64, X], names = { test: [[X], I], cast: [[X], S], length: [[X], I], charCodeAt: [[X, I], I], codePointAt: [[X, I], I], concat: [[X, X], S],
    substring: [[X, I, I], S], equals: [[X, X], I], compare: [[X, X], I], fromCharCode: [[I], S], fromCodePoint: [[I], S] };
  const imported = Object.entries(names).map(([name, [params, result]]) => [name, params, [result]]);
  const bytes = assemble({ from: "wasm:js-string", imported, funcs: imported.map(([name, params, results], i) => [name, params, results, [], ...params.map((_, n) => get(n)), call(i)]) }, true);
  const others = Object.fromEntries(imported.map(([name]) => [name, () => "1"]));
  for (const module of [new WebAssembly.Module(bytes, { builtins: ["js-string"] }), new WebAssembly.Module(bytes)]) {
    const e = new WebAssembly.Instance(module, { "wasm:js-string": others }).exports, long = "ab".repeat(20) + "\u{1f600}";
    for (const [name, params] of imported) {
      const given = params[0] === I ? [[65], [0x1f600], [-1]] : params[1] === X ? [["a", "b"], ["b", "a"], [long, long], [null, null], [1, "a"]] : [["abc", 1, 2], [long, 40, 42], ["abc", 3, 1], [null, 0, 0], [{}, 0, 0]];
      console.log(name, given.map(a => often(() => escape(e[name](...a)))).join(" "));
    }
  }
}

// Large enough for other threads to validate, translate and braid it. Most of it is never reached.
{
  const COUNT = 100, padding = Array(800).fill([...get(1), ...num(5), 0x73, ...num(3), 0x6c, ...set(1)]).flat(), room = [1, 1, 1, 1, 1, 1];
  const one = i => ["f" + i, [I], [I], [I, I], get(0), num(i), 0x73, set(1),
    [0x03, 0x40], get(1), get(2), 0x6a, set(1), get(2), num(1), 0x6a, tee(2), num(i % 50 ? 3 : 900), 0x48, [0x0d, 0], 0x0b, room,
    ...(i % 20 === 19 ? [get(1)] : i % 7 ? [get(1), 0x10, u(i + 1)] : [get(1), num((i % 20) + 1), 0x11, u(i), 0]), 0x0f, padding];
  const elements = Array.from({ length: 21 }, (_, i) => [Math.max(i, 19) % 20]);
  const bytes = assemble({ funcs: Array.from({ length: COUNT }, (_, i) => one(i)), table: 21, elements }, true), rooms = [];
  for (let at = 0; (at = Buffer.from(bytes.buffer).indexOf(Buffer.from([0x0b, ...room]), at) + 1) > 0; ) rooms.push(at);
  const e = new WebAssembly.Instance(new WebAssembly.Module(bytes)).exports;
  let sum = 0;
  for (let round = 0; round < 400; round++) for (let i = round % 20; i < COUNT; i += 20) sum = (sum * 31 + e["f" + i](round)) | 0;
  console.log("large", bytes.length > 600000, rooms.length, sum);
  const wrong = [0x42, 0, 0x21, 1], oldTry = [0x06, 0x40, 0x0b];
  for (const faults of [{ 0: wrong }, { 99: wrong }, { 35: wrong, 75: [0xff] }, { 60: [0xff] }, { 5: oldTry, 95: [0x1f, 0x40, 0, 0x0b] }, { 5: oldTry }]) {
    const other = bytes.slice();
    for (const i in faults) other.set(faults[i], rooms[i]);
    console.log(WebAssembly.validate(other), attempt(() => typeof new WebAssembly.Module(other)));
  }
  console.log(WebAssembly.validate(bytes.subarray(0, bytes.length - 1)), WebAssembly.validate(Buffer.concat([bytes, Buffer.from([11, 2, 1, 9])])));
}

// The loop of memset
{
  const store = offset => [...get(0), ...get(2), 0x37, 3, offset];
  const e = make({ memory: [1, 100, 0xc8, 1], funcs: [["fill", [I, I, L], [I], [], [0x03, 0x40], store(24), store(16), store(8), store(0), get(0), num(32), 0x6a, set(0),
    get(1), num(32), 0x6b, tee(1), num(31), 0x4b, [0x0d, 0], 0x0b, get(0), num(31), 0x6c, get(1), 0x6a]] });
  const all = new Uint8Array(e.memory.buffer), sum = () => Bun.hash.crc32(all);
  const size = all.length, same = 0x0707070707070707n;
  for (const [to, left, value] of [[3, 32, same], [3, 2047, same], [5, 2048, same], [9, 5000, 0x0102030405060708n], [1, 70001, -1n], [size - 4096, 4096, same], [size - 4096, 4127, same],
    [size - 4096, 4128, same], [size - 4090, 4096, -1n], [-16, 4096, same], [size - 64, 7, same], [100, 5 << 20, 0n], [8, size - 8, 1n << 56n], [4097, 6 << 20, 0n], [0, -32, same], [7, size - 7, 0n]]) {
    console.log("fill", to, left, attempt(() => e.fill(to, left, value)), sum());
  }
  console.log(often(() => e.fill(64, 4096, same)), sum());
}

// Loops that copy or fill, and some that only look like it
{
  const add = (x, n) => [...get(x), ...num(n), 0x6a, ...set(x)], step = (x, n) => [...get(x), ...num(n), 0x6a, ...tee(x)];
  const move = (ld, st, o = 0) => [...get(0), ...get(1), ...at(ld, o), ...at(st, o)];
  const loops = {
    down: [move(0x2d, 0x3a), add(0, 1), add(1, 1), step(2, -1)],
    back: [step(0, -1), step(1, -1), at(0x2d), at(0x3a), step(2, -1)],
    upTo: [move(0x2d, 0x3a), add(1, 1), step(0, 1), get(3), 0x49],
    until: [move(0x28, 0x36), add(1, 4), step(0, 4), get(3), 0x47],
    counted: [move(0x29, 0x37), add(0, 8), add(1, 8), add(2, -1), step(4, 1), get(2), 0x48],
    indexed: [get(0), get(4), num(2), 0x74, tee(5), 0x6a, get(1), get(5), 0x6a, at(0x2a), at(0x38), step(4, 1), get(2), 0x47],
    unrolled: [move(0x2d, 0x3a), move(0x2d, 0x3a, 1), move(0x2d, 0x3a, 2), move(0x2d, 0x3a, 3), add(1, 4), step(0, 4), get(3), 0x4d],
    reversed: [move(0x2f, 0x3b, 2), move(0x2f, 0x3b), add(1, 4), add(0, 4), step(2, -4), num(3), 0x4a],
    backTo: [step(0, -4), step(1, -4), at(0x28), at(0x36), get(1), get(2), 0x4b],
    bytes: [get(0), get(1), at(0x3a), add(0, 1), step(2, -1)],
    padded: [get(0), get(1), 0x3a, 0, Array(5).fill(0x80), 0, add(0, 1), step(2, -1)],
    words: [get(0), get(1), at(0x36), step(0, 4), get(3), 0x49],
    zeros: [get(0), get(4), num(3), 0x74, 0x6a, 0x44, Array(7).fill(0), 0x80, at(0x39), step(4, 1), get(2), 0x48],
    halvesBack: [step(0, -2), num(-2), at(0x3b), step(2, -1), num(0), 0x4a],
    gaps: [get(0), get(1), at(0x3a), add(0, 2), step(2, -1)],
    rising: [get(0), get(4), at(0x3a), add(0, 1), step(4, 1), get(2), 0x47],
    late: [get(5), set(4), get(0), get(1), at(0x2d), tee(5), at(0x3a), add(0, 1), add(1, 1), step(2, -1)],
    turned: [move(0x2d, 0x3a), add(0, 1), add(1, -1), step(2, -1)],
  };
  const mix = [0, 1, 2, 4, 5].flatMap(i => [...num(31), 0x6c, ...get(i), 0x6a]);
  const funcs = Object.entries(loops).map(([name, code]) => [name, [I, I, I], [I], [I, I, I], get(0), get(2), 0x6a, set(3), [0x03, 0x40], code.flat(), [0x0d, 0], 0x0b, num(1), mix]);
  const e = make({ memory: [1, 1, 1], funcs }), all = new Uint8Array(e.memory.buffer), fresh = all.map((_, i) => i * 7 + (i >> 8));
  const cases = [[100, 5000, 400], [100, 5000, 15], [100, 5000, 17], [100, 5000, 401], [3000, 3003, 200], [3003, 3000, 200], [3000, 3000, 64], [3000, 3200, 200], [3200, 3000, 200],
    [65000, 100, 536], [65000, 100, 540], [100, 65000, 536], [100, 65000, 600], [40, 9000, 100], [9000, 40, 100], [-8, 100, 64], [100, -8, 64], [8, 16, 0], [8, 4096, -64], [500, 0x41414141, 256]];
  for (const n of [2, 4, 5, 6, 9, 10, 18, 33, 34, 65, 66, 129, 130]) cases.push([100, 5000, n], [3000, 3001, n], [3001, 3000, n], [3000, 2998 + n, n], [2998 + n, 3000, n], [65538 - n, 100, n], [100, 65538 - n, n], [65536 - n, 200, n], [n - 2, 900, n]);
  for (const name in loops) {
    const each = () => cases.map(given => (all.set(fresh), attempt(() => e[name](...given)) + ":" + Bun.hash.crc32(all))).join();
    const seen = new Set();
    for (let i = 0; i < 12; i++) seen.add(each());
    console.log(name, seen.size, Bun.hash.crc32([...seen][0]), [...seen][0].split("trap").length - 1);
  }
}

// The short ways in and out
{
  let again = () => 0, noted = 0;
  const e = make({ imported: [["out", [I, I], [I]], ["note", [I], []]], table: 1, elements: [[0]], funcs: [
    ["add", [I, I], [I], [], get(0), get(1), 0x6a], ["widen", [I], [L], [], get(0), 0xad], ["mixed", [D, I, F, L], [D], [], get(0), get(1), 0xb7, 0xa0, get(2), 0xbb, 0xa0, get(3), 0xb9, 0xa0],
    ["single", [F], [F], [], get(0), get(0), 0x94], ["eight", [I, I, I, I, I, I, I, I], [I], [], [0, 1, 2, 3, 4, 5, 6, 7].flatMap(i => [...get(i), ...(i ? [0x6b] : [])])],
    ["divide", [I, I], [I], [], get(0), get(1), 0x6d], ["nothing", [], [], []], ["round", [I], [I], [], get(0), num(1), 0x6a, get(0), call(0), 0xad, num(32), 0xad, 0x88, 0xa7, get(0), get(0), num(0), 0x11, 0, 0, 0x6a],
    ["tell", [I], [], [], get(0), call(1)], ["bits", [L], [D], [], get(0), 0xbf]] }, { out: (a, b) => again(a, b), note: n => void (noted += n) });
  const { add, widen, mixed, single, eight, divide, nothing, round, tell, bits } = e;
  const hot = f => { let seen = new Set(); for (let i = 0; i < 3000; i++) seen.add(attempt(() => f(i & 3))); return [...seen].join(); };
  const odd = [2 ** 32 + 5, -1.9, NaN, -0], odder = ["7", null, { valueOf: () => add(1, 2) }, undefined];
  console.log(hot(i => add(i, -7)), hot(i => add(odd[i], 1)), hot(i => add(odder[i], 1)), hot(i => add(i)), hot(i => add(i, 1, 2)), hot(i => add(1n, i)), hot(i => widen(-i)));
  console.log(hot(i => mixed(odd[i], i, 0.1, -3n)), hot(i => mixed(i, i, i, odder[i])), hot(i => single(odd[i])), hot(i => single(1e30 * i)), hot(i => eight(i, 1, 2, 3, 4, 5, 6, -i)));
  console.log(hot(i => divide(-2147483648, i - 1)), hot(i => nothing()), hot(i => tell(-i)), noted, hot(i => Object.is(bits([-1n, 1n << 63n, 0xfff4n << 48n, 1n][i]), -0) + " " + bits(-1n)));
  for (const f of [(a, b) => a - b - 5, (a, b) => odd[b], (a, b) => odder[b], () => { throw new TypeError(); }, (a, b) => divide(a, b), (a, b) => (a > b && b < 30 ? round(a) : b), () => 1n]) console.log(((again = f), hot(round)));
  again = a => round(a);
  console.log(attempt(() => round(0)), add(1, 2));
  const where = i => { try { return divide(1, i); } catch (error) { return /wasm-function/.test(error.stack); } };
  console.log(hot(where));
}
console.log(make({ funcs: [["long", [I, I], [I], [], [0x03, 0x40], get(0), num(1), 0x3a, 0, 0x80, 0x80, 0x80, 0x80, 0x80, 0x80, 0, get(0), num(1), 0x6a, tee(0), get(1), 0x49, [0x0d, 0], 0x0b, get(0)]] }).long(0, 40));

// An access that faults, wherever it comes to lie ahead of a jump
{
  const funcs = [];
  for (let fill = 0; fill < 24; fill++) {
    const ahead = Array.from({ length: fill }, (_, k) => [get(2), ...(k & 1 ? [num(k), 0x6a] : [get(1), 0x73]), set(2)]).flat();
    for (const from of [get(0), num(70000)]) for (const access of [[from, at(0x28), set(3)], [from, at(0x2d, 3), set(3)], [from, get(2), at(0x36)]]) {
      funcs.push(["f" + funcs.length, [I, I], [I], [I, I], 0x03, 0x40, get(0), num(4096), 0x6a, set(0), get(1), num(1), 0x6b, set(1), ...ahead, ...access, get(1), 0x0d, 0, 0x0b, get(2), get(3), 0x6a]);
    }
  }
  const e = make({ funcs }), seen = new Map();
  for (let round = 0; round < 100; round++) for (const [name] of funcs) for (const turns of [8, 40]) seen.set(name + turns, attempt(() => e[name](0, turns)));
  console.log([...seen.values()].filter(it => it === "trap").length, [...seen.values()].join().length);
}
{
  const pad = n => Array.from({ length: 24 }, (_, i) => [...get(0), ...num(n + i), 0x73, ...set(0)]).flat();
  const shape = { table: 3, elements: [0, 1, 2], funcs: [["a", [I], [I], [], pad(1), get(0)], ["b", [I], [I], [], pad(5), get(0), num(7), 0x6a],
    ["c", [I, I], [I], [], pad(9), get(1)], ["via", [I, I], [I], [], get(0), get(1), [0x11, 0, 0]]] };
  const [e, other] = [make(shape), make(shape)], out = [];
  for (const it of [e.a, e.b, null, other.b, e.c, e.a, other.a, e.b]) {
    e.table.set(0, it);
    out.push([0, 1, 2, 3].map(k => often(() => e.via(100, k))).join());
  }
  out.push(e.table.grow(40, e.b), often(() => e.via(3, 42)), often(() => e.via(3, 0)), often(() => e.via(3, 43)));
  console.log(out.join("; "));
}
