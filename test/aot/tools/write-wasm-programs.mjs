// Writes the programs under ../parallel/webassembly that come with a module of their own making: `bun test/aot/tools/write-wasm-programs.mjs test/aot/parallel/webassembly`.
// A `.wasm` file that a program imports is compiled at build time. Each folder holds main.js and, where it has one of its own, m.wasm; this file has a small encoder for the modules.
// What is printed is exact: floats go in and come out as bits; a NaN that arithmetic made is printed as `nan` (its sign and payload are free), one that only passed through bitwise
// operations keeps its bits; a trap is `T`. With a third word, `all`, it also writes folded-constants: every operation on operands written into the code, 17,000 functions, 450 KB.
import { mkdirSync, writeFileSync } from "node:fs";
const out = process.argv[2];

const u = n => {
  const o = [];
  do {
    let b = n & 0x7f;
    n >>>= 7;
    if (n) b |= 0x80;
    o.push(b);
  } while (n);
  return o;
};
const sleb = v => {
  v = BigInt(v);
  const o = [];
  for (;;) {
    const b = Number(v & 0x7fn);
    v >>= 7n;
    if ((v === 0n && !(b & 0x40)) || (v === -1n && b & 0x40)) {
      o.push(b);
      return o;
    }
    o.push(b | 0x80);
  }
};
const str = t => [...u(t.length), ...Buffer.from(t)];
const vec = items => [...u(items.length), ...items.flat()];
const section = (id, body) => (body.length ? [id, ...u(body.length), ...body] : []);
const I32 = 0x7f,
  I64 = 0x7e,
  F32 = 0x7d,
  F64 = 0x7c,
  FUNCREF = 0x70;
function build({
  functions,
  imports = [],
  memory,
  table,
  globals = [],
  elements = [],
  data = [],
  start,
  exportsBeside = [],
}) {
  const types = [],
    typeOf = (params, results) => {
      const key = JSON.stringify([params, results]);
      let at = types.findIndex(t => t.key === key);
      if (at < 0)
        at = types.push({ key, bytes: [0x60, ...vec(params.map(p => [p])), ...vec(results.map(r => [r]))] }) - 1;
      return at;
    };
  const importedFunctions = imports.filter(i => i.kind === "function");
  const importBytes = imports.map(i => [
    ...str(i.module),
    ...str(i.name),
    ...(i.kind === "function"
      ? [0, ...u(typeOf(i.params, i.results))]
      : i.kind === "memory"
        ? [2, ...i.limits]
        : i.kind === "table"
          ? [1, FUNCREF, ...i.limits]
          : [3, i.type, i.mutable ? 1 : 0]),
  ]);
  const declared = functions.map(f => u(typeOf(f.params, f.results)));
  const bodies = functions.map(f => {
    const locals = vec((f.locals ?? []).map(t => [1, t]));
    const body = [...locals, ...(typeof f.body === "function" ? f.body(typeOf) : f.body), 0x0b];
    return [...u(body.length), ...body];
  });
  const exported = [
    ...functions.flatMap((f, i) => (f.name ? [[...str(f.name), 0, ...u(importedFunctions.length + i)]] : [])),
    ...exportsBeside.map(e => [...str(e.name), e.kind, ...u(e.index)]),
  ];
  return Uint8Array.from([
    0,
    0x61,
    0x73,
    0x6d,
    1,
    0,
    0,
    0,
    ...section(1, vec(types.map(t => t.bytes))),
    ...section(2, imports.length ? vec(importBytes) : []),
    ...section(3, vec(declared)),
    ...section(4, table ? vec([[FUNCREF, ...table]]) : []),
    ...section(5, memory ? vec([memory]) : []),
    ...section(6, globals.length ? vec(globals.map(g => [g.type, g.mutable ? 1 : 0, ...g.init, 0x0b])) : []),
    ...section(7, vec(exported)),
    ...section(8, start === undefined ? [] : u(start)),
    ...section(
      9,
      elements.length ? vec(elements.map(e => [0, 0x41, ...sleb(e.at), 0x0b, ...vec(e.functions.map(f => u(f)))])) : [],
    ),
    ...section(10, vec(bodies)),
    ...section(
      11,
      data.length ? vec(data.map(d => [0, 0x41, ...sleb(d.at), 0x0b, ...u(d.bytes.length), ...d.bytes])) : [],
    ),
  ]);
}
const program = (name, says, main, modules) => {
  mkdirSync(`${out}/${name}`, { recursive: true });
  writeFileSync(`${out}/${name}/main.js`, `// ${says}\n${main}`);
  for (const [file, bytes] of Object.entries(modules)) writeFileSync(`${out}/${name}/${file}`, bytes);
};
const load = `const load = async (path, imports = {}) => new WebAssembly.Instance(new WebAssembly.Module(new Uint8Array(await Bun.file(path).arrayBuffer())), imports).exports;\nconst tried = f => { try { return f(); } catch (e) { return e instanceof WebAssembly.RuntimeError ? "T" : e instanceof RangeError ? "R" : e instanceof TypeError ? "Y" : "E"; } };\n`;

// ---- every numeric operation
const ops = [];
const named = (first, names, operands, result, free = true) =>
  names.split(" ").forEach((n, i) => ops.push({ name: n, code: [first + i], operands, result, free }));
named(0x45, "i32.eqz", [I32], I32);
named(0x46, "i32.eq i32.ne i32.lt_s i32.lt_u i32.gt_s i32.gt_u i32.le_s i32.le_u i32.ge_s i32.ge_u", [I32, I32], I32);
named(0x50, "i64.eqz", [I64], I32);
named(0x51, "i64.eq i64.ne i64.lt_s i64.lt_u i64.gt_s i64.gt_u i64.le_s i64.le_u i64.ge_s i64.ge_u", [I64, I64], I32);
named(0x5b, "f32.eq f32.ne f32.lt f32.gt f32.le f32.ge", [F32, F32], I32);
named(0x61, "f64.eq f64.ne f64.lt f64.gt f64.le f64.ge", [F64, F64], I32);
named(0x67, "i32.clz i32.ctz i32.popcnt", [I32], I32);
named(
  0x6a,
  "i32.add i32.sub i32.mul i32.div_s i32.div_u i32.rem_s i32.rem_u i32.and i32.or i32.xor i32.shl i32.shr_s i32.shr_u i32.rotl i32.rotr",
  [I32, I32],
  I32,
);
named(0x79, "i64.clz i64.ctz i64.popcnt", [I64], I64);
named(
  0x7c,
  "i64.add i64.sub i64.mul i64.div_s i64.div_u i64.rem_s i64.rem_u i64.and i64.or i64.xor i64.shl i64.shr_s i64.shr_u i64.rotl i64.rotr",
  [I64, I64],
  I64,
);
named(0x8b, "f32.abs f32.neg", [F32], F32, false);
named(0x8d, "f32.ceil f32.floor f32.trunc f32.nearest f32.sqrt", [F32], F32);
named(0x92, "f32.add f32.sub f32.mul f32.div f32.min f32.max", [F32, F32], F32);
named(0x98, "f32.copysign", [F32, F32], F32, false);
named(0x99, "f64.abs f64.neg", [F64], F64, false);
named(0x9b, "f64.ceil f64.floor f64.trunc f64.nearest f64.sqrt", [F64], F64);
named(0xa0, "f64.add f64.sub f64.mul f64.div f64.min f64.max", [F64, F64], F64);
named(0xa6, "f64.copysign", [F64, F64], F64, false);
named(0xa7, "i32.wrap_i64", [I64], I32);
named(0xa8, "i32.trunc_f32_s i32.trunc_f32_u", [F32], I32);
named(0xaa, "i32.trunc_f64_s i32.trunc_f64_u", [F64], I32);
named(0xac, "i64.extend_i32_s i64.extend_i32_u", [I32], I64);
named(0xae, "i64.trunc_f32_s i64.trunc_f32_u", [F32], I64);
named(0xb0, "i64.trunc_f64_s i64.trunc_f64_u", [F64], I64);
named(0xb2, "f32.convert_i32_s f32.convert_i32_u", [I32], F32);
named(0xb4, "f32.convert_i64_s f32.convert_i64_u", [I64], F32);
named(0xb6, "f32.demote_f64", [F64], F32);
named(0xb7, "f64.convert_i32_s f64.convert_i32_u", [I32], F64);
named(0xb9, "f64.convert_i64_s f64.convert_i64_u", [I64], F64);
named(0xbb, "f64.promote_f32", [F32], F64);
named(0xc0, "i32.extend8_s i32.extend16_s", [I32], I32);
named(0xc2, "i64.extend8_s i64.extend16_s i64.extend32_s", [I64], I64);
"i32.trunc_sat_f32_s i32.trunc_sat_f32_u i32.trunc_sat_f64_s i32.trunc_sat_f64_u i64.trunc_sat_f32_s i64.trunc_sat_f32_u i64.trunc_sat_f64_s i64.trunc_sat_f64_u"
  .split(" ")
  .forEach((n, i) =>
    ops.push({ name: n, code: [0xfc, i], operands: [i & 2 ? F64 : F32], result: i & 4 ? I64 : I32, free: true }),
  );
const bitsOf = t => (t === F32 ? I32 : t === F64 ? I64 : t);
const intoFloat = t => (t === F32 ? [0xbe] : t === F64 ? [0xbf] : []),
  outOfFloat = t => (t === F32 ? [0xbc] : t === F64 ? [0xbd] : []);
const f32bits = x => {
    const b = new DataView(new ArrayBuffer(4));
    b.setFloat32(0, x);
    return b.getInt32(0);
  },
  f64bits = x => {
    const b = new DataView(new ArrayBuffer(8));
    b.setFloat64(0, x);
    return b.getBigInt64(0);
  };
const floats = [
  0,
  -0,
  1,
  -1,
  0.5,
  -0.5,
  1.5,
  2.5,
  -2.5,
  0.49999997,
  Infinity,
  -Infinity,
  2147483647,
  2147483648,
  -2147483648,
  -2147483649,
  4294967295,
  4294967296,
  9223372036854775807,
  -9223372036854775808,
  18446744073709551615,
  8388607.5,
  16777217,
  1e-45,
  3.4028234663852886e38,
  5e-324,
  1.7976931348623157e308,
  4503599627370495.5,
  0.1,
  1e10,
];
const values = {
  [I32]: [
    0, 1, -1, 2, 7, 31, 32, 33, 127, 128, 255, 32767, 32768, 65535, 65536, 0x7fffffff, -0x80000000, -2, 123456789,
    -123456789,
  ],
  [I64]: [
    0n,
    1n,
    -1n,
    2n,
    7n,
    63n,
    64n,
    65n,
    127n,
    128n,
    32768n,
    0x7fffffffn,
    0x80000000n,
    0xffffffffn,
    0x100000000n,
    0x7fffffffffffffffn,
    -0x8000000000000000n,
    -2n,
    1234567890123456789n,
    -0x80000000n,
  ],
  [F32]: [...floats.map(f32bits), 0x7fc00000, 0x7fa00000 | 0, -0x400000, 0x7f800001],
  [F64]: [...floats.map(f64bits), 0x7ff8000000000000n, 0x7ff4000000000000n, -0x8000000000000n, 0x7ff0000000000001n],
};
const literal = v => (typeof v === "bigint" ? `${v}n` : String(v));
const printer = `const isNaN32 = b => (b & 0x7fffffff) > 0x7f800000, isNaN64 = b => (b & 0x7fffffffffffffffn) > 0x7ff0000000000000n;\nconst shown = (r, kind, free) => (free && kind === ${F32} && typeof r === "number" && isNaN32(r) ? "nan" : free && kind === ${F64} && typeof r === "bigint" && isNaN64(r) ? "nan" : String(r));\n`;
program(
  "numeric-operands",
  "Every numeric operation of WebAssembly, on edge values that come in as operands.",
  `import path from "./m.wasm";\n${load}${printer}const e = await load(path);\nconst values = { ${Object.entries(values)
    .map(([t, v]) => `${t}: [${v.map(literal).join(", ")}]`)
    .join(", ")} };\n` +
    `for (const [name, operands, result, free] of ${JSON.stringify(ops.map(o => [o.name, o.operands, o.result, o.free]))}) {\n  const all = [];\n  for (const a of values[operands[0]]) { if (operands.length === 1) all.push(shown(tried(() => e[name](a)), result, free)); else for (const b of values[operands[1]]) all.push(shown(tried(() => e[name](a, b)), result, free)); }\n  console.log(name, all.join(" "));\n}\n`,
  {
    "m.wasm": build({
      functions: ops.map(o => ({
        name: o.name,
        params: o.operands.map(bitsOf),
        results: [bitsOf(o.result)],
        body: [...o.operands.flatMap((t, i) => [0x20, i, ...intoFloat(t)]), ...o.code, ...outOfFloat(o.result)],
      })),
    }),
  },
);
// The same with the operands written into the code: what the compiler folds.
const constant = (t, v) =>
  t === I32
    ? [0x41, ...sleb(v)]
    : t === I64
      ? [0x42, ...sleb(v)]
      : t === F32
        ? [0x43, ...new Uint8Array(Int32Array.of(v).buffer)]
        : [0x44, ...new Uint8Array(BigInt64Array.of(v).buffer)];
const few = t => values[t].filter((_, i) => i % 2 === 0 || i >= values[t].length - 4);
if (process.argv[3] === "all") {
  const functions = [],
    lines = [];
  for (const o of ops) {
    const first = functions.length;
    for (const a of few(o.operands[0]))
      for (const b of o.operands.length === 1 ? [undefined] : few(o.operands[1]))
        functions.push({
          name: `f${functions.length}`,
          params: [],
          results: [bitsOf(o.result)],
          body: [
            ...constant(o.operands[0], a),
            ...(b === undefined ? [] : constant(o.operands[1], b)),
            ...o.code,
            ...outOfFloat(o.result),
          ],
        });
    lines.push([o.name, first, functions.length, o.result, o.free]);
  }
  program(
    "folded-constants",
    "Every numeric operation of WebAssembly on operands that are written into the code: what the compiler folds.",
    `import path from "./m.wasm";\n${load}${printer}const e = await load(path);\nfor (const [name, first, last, result, free] of ${JSON.stringify(lines)}) { const all = []; for (let i = first; i < last; i++) all.push(shown(tried(() => e["f" + i]()), result, free)); console.log(name, all.join(" ")); }\n`,
    { "m.wasm": build({ functions }) },
  );
}
// One operand written in, the other given: strength reduction, shifts and divisions by constants.
{
  const functions = [],
    lines = [];
  for (const o of ops.filter(o => o.operands.length === 2))
    for (const side of [0, 1])
      for (const c of few(o.operands[side])) {
        lines.push([
          `${o.name} ${side ? "x," : ""}${literal(c)}${side ? "" : ",x"}`,
          functions.length,
          o.operands[1 - side],
          o.result,
          o.free,
        ]);
        functions.push({
          name: `f${functions.length}`,
          params: [bitsOf(o.operands[1 - side])],
          results: [bitsOf(o.result)],
          body: [
            ...(side
              ? [0x20, 0, ...intoFloat(o.operands[0]), ...constant(o.operands[1], c)]
              : [...constant(o.operands[0], c), 0x20, 0, ...intoFloat(o.operands[1])]),
            ...o.code,
            ...outOfFloat(o.result),
          ],
        });
      }
  program(
    "one-constant-operand",
    "Every numeric operation of WebAssembly with two operands, one written into the code and one given: divisions, shifts and comparisons by constants.",
    `import path from "./m.wasm";\n${load}${printer}const e = await load(path);\nconst values = { ${Object.entries(
      values,
    )
      .map(([t, v]) => `${t}: [${v.map(literal).join(", ")}]`)
      .join(
        ", ",
      )} };\nfor (const [name, at, operand, result, free] of ${JSON.stringify(lines)}) console.log(name, values[operand].map(x => shown(tried(() => e["f" + at](x)), result, free)).join(" "));\n`,
    { "m.wasm": build({ functions }) },
  );
}
// ---- memory: every load and store at the edges of one page, with offsets; growth; bulk operations.
{
  const loads = [
    ["i32.load", 0x28, I32, 4],
    ["i64.load", 0x29, I64, 8],
    ["f32.load", 0x2a, F32, 4],
    ["f64.load", 0x2b, F64, 8],
    ["i32.load8_s", 0x2c, I32, 1],
    ["i32.load8_u", 0x2d, I32, 1],
    ["i32.load16_s", 0x2e, I32, 2],
    ["i32.load16_u", 0x2f, I32, 2],
    ["i64.load8_s", 0x30, I64, 1],
    ["i64.load8_u", 0x31, I64, 1],
    ["i64.load16_s", 0x32, I64, 2],
    ["i64.load16_u", 0x33, I64, 2],
    ["i64.load32_s", 0x34, I64, 4],
    ["i64.load32_u", 0x35, I64, 4],
  ];
  const stores = [
    ["i32.store", 0x36, I32],
    ["i64.store", 0x37, I64],
    ["f32.store", 0x38, F32],
    ["f64.store", 0x39, F64],
    ["i32.store8", 0x3a, I32],
    ["i32.store16", 0x3b, I32],
    ["i64.store8", 0x3c, I64],
    ["i64.store16", 0x3d, I64],
    ["i64.store32", 0x3e, I64],
  ];
  const offsets = [0, 1, 8, 65528, 65535, 65536, 0x7fffffff, 0xffffffff];
  const functions = [];
  for (const [n, code, t] of loads)
    for (const off of offsets)
      functions.push({
        name: `${n}+${off}`,
        params: [I32],
        results: [bitsOf(t)],
        body: [0x20, 0, code, 0, ...u(off), ...outOfFloat(t)],
      });
  for (const [n, code, t] of stores)
    for (const off of offsets)
      functions.push({
        name: `${n}+${off}`,
        params: [I32, bitsOf(t)],
        results: [],
        body: [0x20, 0, 0x20, 1, ...intoFloat(t), code, 0, ...u(off)],
      });
  functions.push(
    { name: "size", params: [], results: [I32], body: [0x3f, 0] },
    { name: "grow", params: [I32], results: [I32], body: [0x20, 0, 0x40, 0] },
    { name: "fill", params: [I32, I32, I32], results: [], body: [0x20, 0, 0x20, 1, 0x20, 2, 0xfc, 11, 0] },
    { name: "copy", params: [I32, I32, I32], results: [], body: [0x20, 0, 0x20, 1, 0x20, 2, 0xfc, 10, 0, 0] },
    {
      name: "sum",
      params: [I32, I32],
      results: [I32],
      locals: [I32],
      body: [
        0x03, 0x40, 0x20, 0, 0x20, 1, 0x49, 0x04, 0x40, 0x20, 2, 0x20, 0, 0x2d, 0, 0, 0x6a, 0x21, 2, 0x20, 0, 0x41, 1,
        0x6a, 0x21, 0, 0x0c, 1, 0x0b, 0x0b, 0x20, 2,
      ],
    },
    {
      name: "growInLoop",
      params: [I32],
      results: [I32],
      locals: [I32],
      body: [
        0x03, 0x40, 0x20, 0, 0x04, 0x40, 0x41, 1, 0x40, 0, 0x1a, 0x3f, 0, 0x41, 16, 0x74, 0x41, 1, 0x6b, 0x41, 7, 0x3a,
        0, 0, 0x20, 1, 0x3f, 0, 0x41, 16, 0x74, 0x41, 1, 0x6b, 0x2d, 0, 0, 0x6a, 0x21, 1, 0x20, 0, 0x41, 1, 0x6b, 0x21,
        0, 0x0c, 1, 0x0b, 0x0b, 0x20, 1,
      ],
    },
  );
  const addresses = [
    0, 1, 3, 7, 65527, 65528, 65529, 65532, 65533, 65534, 65535, 65536, 65537, 131071, 131072, -1, -8, 0x7fffffff,
    -0x80000000,
  ];
  program(
    "memory-edges",
    "Every load and store of WebAssembly at the edges of a memory of one page and of three, with offsets; growth, fill and copy.",
    `import path from "./m.wasm";\n${load}const e = await load(path);\nconst bytes = () => new Uint8Array(e.memory.buffer);\nfor (let i = 0; i < 65536; i++) bytes()[i] = (i * 31 + 7) & 255;\nconst addresses = ${JSON.stringify(addresses)};\n` +
      `const round = word => { for (const name of ${JSON.stringify(loads.flatMap(([n]) => offsets.map(o => `${n}+${o}`)))}) console.log(word, name, addresses.map(a => String(tried(() => e[name](a)))).join(" "));\n  for (const [name, wide] of ${JSON.stringify(stores.flatMap(([n, , t]) => offsets.map(o => [`${n}+${o}`, bitsOf(t) === I64])))}) console.log(word, name, addresses.map(a => String(tried(() => e[name](a, wide ? 0x1122334455667788n : 0x11223344)))).join(" "), e.sum(0, 16), e.sum(65520, 65536)); };\n` +
      `round("one page"); const held = e.memory.buffer; console.log("grow", e.size(), e.grow(1), e.size(), held.byteLength, e.memory.buffer.byteLength, tried(() => e.grow(5)), e.grow(0), tried(() => e.memory.grow(1)), e.size(), tried(() => e.memory.grow(1)));\nround("three pages");\n` +
      `for (const [d, v, n] of [[0, 9, 4], [65530, 9, 6], [196600, 9, 8], [196600, 9, 9], [196608, 9, 0], [196609, 9, 0], [-1, 9, 1], [0, 9, -1]]) console.log("fill", d, n, String(tried(() => e.fill(d, v, n))), e.sum(0, 8), e.sum(196600, 196608));\n` +
      `for (const [d, s, n] of [[0, 4, 8], [4, 0, 8], [0, 196600, 8], [196600, 0, 8], [196601, 0, 8], [0, 196601, 8], [196608, 0, 0], [196609, 0, 0], [0, 0, -1]]) console.log("copy", d, s, n, String(tried(() => e.copy(d, s, n))), e.sum(0, 16), e.sum(196592, 196608));\n`,
    { "m.wasm": build({ functions, memory: [1, 1, 3], exportsBeside: [{ name: "memory", kind: 2, index: 0 }] }) },
  );
  program(
    "memory-grown-in-loop",
    "A loop of WebAssembly grows its memory in every turn and writes and reads the last byte.",
    `import path from "./m.wasm";\n${load}const e = await load(path);\nconsole.log(e.size(), e.growInLoop(5), e.size(), e.growInLoop(100), e.size(), e.memory.buffer.byteLength);\n`,
    {
      "m.wasm": build({
        functions: functions.filter(f => ["size", "growInLoop"].includes(f.name)),
        memory: [1, 1, 40],
        exportsBeside: [{ name: "memory", kind: 2, index: 0 }],
      }),
    },
  );
}
// ---- the seams: imports, a table, globals, traps through frames, two instances, the same bytes by other routes, changed bytes.
{
  const kit = build({
    imports: [
      { module: "env", name: "cb", kind: "function", params: [I32], results: [I32] },
      { module: "env", name: "pair", kind: "function", params: [], results: [I32, I32] },
      { module: "env", name: "g", kind: "global", type: I32, mutable: false },
    ],
    memory: [1, 1, 3],
    table: [1, 6, 8],
    globals: [{ type: I32, mutable: true, init: [0x41, 10] }],
    start: 18,
    elements: [{ at: 0, functions: [15, 0, 19, 2] }],
    exportsBeside: [
      { name: "memory", kind: 2, index: 0 },
      { name: "table", kind: 1, index: 0 },
      { name: "counter", kind: 3, index: 1 },
      { name: "again", kind: 0, index: 0 },
    ],
    functions: [
      { name: "add", params: [I32, I32], results: [I32], body: [0x20, 0, 0x20, 1, 0x6a] },
      { name: "callCb", params: [I32], results: [I32], body: [0x20, 0, 0x10, 0, 0x41, 1, 0x6a] },
      {
        name: "viaTable",
        params: [I32, I32],
        results: [I32],
        body: t => [0x20, 1, 0x20, 0, 0x11, ...u(t([I32], [I32])), 0],
      },
      { name: "bump", params: [], results: [I32], body: [0x23, 1, 0x41, 1, 0x6a, 0x24, 1, 0x23, 1] },
      { name: "readG", params: [], results: [I32], body: [0x23, 0] },
      { name: "trap", params: [], results: [I32], body: [0x00] },
      { name: "div", params: [I32, I32], results: [I32], body: [0x20, 0, 0x20, 1, 0x6d] },
      {
        name: "deep",
        params: [I32],
        results: [I32],
        body: [0x20, 0, 0x45, 0x04, 0x7f, 0x41, 0, 0x05, 0x20, 0, 0x41, 1, 0x6b, 0x10, 9, 0x41, 1, 0x6a, 0x0b],
      },
      { name: "id64", params: [I64], results: [I64], body: [0x20, 0] },
      { name: "idf", params: [F32], results: [F32], body: [0x20, 0] },
      {
        name: "mixed",
        params: [I32, I64, F32, F64],
        results: [F64],
        body: [0x20, 0, 0xb7, 0x20, 1, 0xb9, 0xa0, 0x20, 2, 0xbb, 0xa0, 0x20, 3, 0xa0],
      },
      { name: "two", params: [I32], results: [I32, I32], body: [0x20, 0, 0x20, 0, 0x41, 1, 0x6a] },
      { name: "usePair", params: [], results: [I32], body: [0x10, 1, 0x6b] },
      { name: "inc", params: [I32], results: [I32], body: [0x20, 0, 0x41, 1, 0x6a] },
      { name: "store", params: [I32, I32], results: [], body: [0x20, 0, 0x20, 1, 0x36, 2, 0] },
      { name: "load", params: [I32], results: [I32], body: [0x20, 0, 0x28, 2, 0] },
      { params: [], results: [], body: [0x23, 1, 0x41, ...sleb(100), 0x6a, 0x24, 1, 0x41, 0x7f, 0x10, 0, 0x1a] },
      { name: "wrongSig", params: [], results: [I32], body: [0x41, 5] },
      {
        name: "loopCb",
        params: [I32],
        results: [I32],
        locals: [I32],
        body: [
          0x03, 0x40, 0x20, 0, 0x04, 0x40, 0x20, 1, 0x20, 0, 0x10, 0, 0x6a, 0x21, 1, 0x20, 0, 0x41, 1, 0x6b, 0x21, 0,
          0x0c, 1, 0x0b, 0x0b, 0x20, 1,
        ],
      },
      { name: "growBy", params: [I32], results: [I32], body: [0x20, 0, 0x40, 0] },
      { name: "tableSize", params: [], results: [I32], body: [0xfc, 16, 0] },
      { name: "plus77", params: [I32], results: [I32], body: [0x20, 0, 0x41, ...sleb(77), 0x6a] },
    ],
  });
  const head = `import path from "../module-facts/m.wasm";\nimport fs from "node:fs";\nconst tried = f => { try { const r = f(); return typeof r === "bigint" ? r + "n" : Array.isArray(r) ? "[" + r + "]" : String(r); } catch (e) { return e instanceof WebAssembly.RuntimeError ? "RuntimeError" : e instanceof WebAssembly.LinkError ? "LinkError" : e instanceof WebAssembly.CompileError ? "CompileError" : e instanceof RangeError ? "RangeError" : e instanceof TypeError ? "TypeError" : "thrown " + String(e); } };\nconst bytes = new Uint8Array(await Bun.file(path).arrayBuffer());\nconst module = new WebAssembly.Module(bytes);\nlet cb = x => x * 2, pair = () => [9, 4];\nconst calls = [];\nconst imports = () => ({ env: { cb: x => (calls.push(x), cb(x)), pair: () => pair(), g: 42 } });\nconst e = new WebAssembly.Instance(module, imports()).exports;\nconst say = (word, ...all) => console.log(word, all.join(" | "));\n`;
  const parts = {
    "module-facts": `say("exports", WebAssembly.Module.exports(module).map(x => x.name + ":" + x.kind).join());\nsay("imports", WebAssembly.Module.imports(module).map(x => x.module + "." + x.name + ":" + x.kind).join());\nsay("keys", Object.keys(e).join(), Object.isFrozen(e), Object.getPrototypeOf(e) === null);\nsay("function", e.add.name, e.add.length, e.mixed.length, typeof e.add, e.add instanceof Function, tried(() => new e.add(1, 2)), e.add.call({ any: 1 }, 1, 2), e.add.apply(null, [3, 4]), e.add.bind(null, 5)(6), [1, 2, 3].map(e.inc).join(), "prototype" in e.add);\nsay("start", calls.join(), e.counter.value);\nsay("validate", WebAssembly.validate(bytes), WebAssembly.validate(bytes.subarray(0, 20)), tried(() => new WebAssembly.Module(bytes.subarray(0, 20))), WebAssembly.Module.customSections(module, "none").length);\n`,
    "operand-conversions": `say("add", e.add("3", { valueOf() { return 4; } }), e.add(1.9, -1.9), e.add(2 ** 32 + 5, NaN), e.add(undefined), e.add(), e.add(1, 2, 3, 4), e.add(null, true), e.add(Infinity, -Infinity), e.add(2147483647, 1), e.add(-0, 0), tried(() => e.add(Symbol.iterator, 1)), tried(() => e.add(1n, 1)), e.add([7], "0x10"));\nsay("id64", tried(() => e.id64(5)), tried(() => e.id64(5n)), tried(() => e.id64(2n ** 64n + 1n)), tried(() => e.id64(-(2n ** 63n) - 1n)), tried(() => e.id64("7")), tried(() => e.id64(true)), tried(() => e.id64(undefined)), tried(() => e.id64({ valueOf() { return 8n; } })), tried(() => e.id64("x")));\nsay("idf", e.idf(0.1), e.idf(NaN), Object.is(e.idf(-0), -0), e.idf(1e40), e.idf(16777217), e.idf("1.5"), e.idf(undefined), e.idf(1e-46));\nsay("mixed", e.mixed(1, 2n, 0.5, 0.25), tried(() => e.mixed(1, 2, 0.5, 0.25)), e.mixed("1", 2n, "0.5", "0.25"));\nconst order = []; e.mixed({ valueOf() { order.push("a"); return 1; } }, { valueOf() { order.push("b"); return 1n; } }, { valueOf() { order.push("c"); return 1; } }, { valueOf() { order.push("d"); return 1; } }); say("order", order.join());\nsay("two", tried(() => e.two(4)), Array.isArray(e.two(4)), e.usePair(), (pair = () => new Set([20, 1]), e.usePair()), (pair = () => [1], tried(() => e.usePair())), (pair = () => [1, 2, 3], tried(() => e.usePair())), (pair = () => 5, tried(() => e.usePair())), (pair = () => ["30", { valueOf() { return 8; } }], e.usePair()));\n`,
    "import-answers": `for (const [word, f] of Object.entries({ text: () => "12", nothing: () => undefined, object: () => ({ valueOf() { return 7; } }), wide: () => 2 ** 32 + 1, fraction: () => 1.9, big: () => 1n, symbol: () => Symbol.iterator, nan: () => NaN })) { cb = f; say("answers " + word, tried(() => e.callCb(1)), tried(() => e.again(1)), tried(() => e.viaTable(1, 1)), tried(() => e.loopCb(3))); }\nconst thrown = new RangeError("mine"); cb = () => { throw thrown; }; let caught; try { e.callCb(1); } catch (x) { caught = x; } say("the very error", caught === thrown, tried(() => e.viaTable(1, 1)), tried(() => e.loopCb(2)));\ncb = () => { throw 5; }; say("a number is thrown", tried(() => e.callCb(1)));\nlet ran = ""; cb = () => { throw thrown; }; try { try { e.callCb(1); } finally { ran += "finally"; } } catch { ran += " catch"; } say("finally", ran);\ncb = x => (x > 0 ? e.callCb(x - 1) : 0); say("comes back in", e.callCb(5), e.callCb(50));\ncb = x => e.trap(); say("traps inside", tried(() => e.callCb(1)), e.add(1, 1));\ncb = x => e.callCb(x); say("without end", tried(() => e.callCb(1)), e.add(1, 1));\ncb = x => (e.memory.grow(1), 1); e.store(0, 77); say("grows the memory", e.callCb(1), e.load(0), e.memory.buffer.byteLength);\ncb = x => (e.table.set(0, e.plus77), 1); say("changes the table", e.viaTable(0, 1), e.callCb(1), e.viaTable(0, 1));\ncb = x => (e.counter.value = 1000, 1); say("changes the global", e.bump(), e.callCb(1), e.bump());\ncb = x => x; let sum = 0; for (let i = 0; i < 100000; i++) sum = (sum + e.callCb(i)) | 0; say("many", sum, e.loopCb(100000));\n`,
    "table-calls": `for (let i = -1; i < 9; i++) say("index " + i, tried(() => e.viaTable(i, 5)));\nsay("get", e.table.length, e.tableSize(), e.table.get(0) === e.inc, e.table.get(1) === e.again, e.table.get(4), tried(() => e.table.get(6)), e.table.get(3) === e.add);\nsay("set", tried(() => e.table.set(4, e.plus77)), e.viaTable(4, 1), tried(() => e.table.set(4, x => x)), tried(() => e.table.set(4, null)), tried(() => e.viaTable(4, 1)), tried(() => e.table.set(9, e.inc)));\nsay("grow", e.table.grow(1), e.table.length, e.tableSize(), tried(() => e.viaTable(6, 1)), tried(() => e.table.grow(1, e.inc)), e.viaTable(7, 1), tried(() => e.table.grow(1)), e.table.length);\nconst other = new WebAssembly.Instance(module, { env: { cb: x => x * 100, pair: () => [0, 0], g: 1 } }).exports;\ne.table.set(5, other.callCb); e.table.set(4, other.bump.length ? other.inc : other.inc); say("of another instance", e.viaTable(5, 2), e.viaTable(4, 2), e.table.get(5) === other.callCb);\n`,
    "two-instances": `const g = new WebAssembly.Global({ value: "i32", mutable: false }, 7);\nconst a = new WebAssembly.Instance(module, { env: { cb: x => x, pair: () => [0, 0], g } }).exports, b = new WebAssembly.Instance(module, { env: { cb: x => -x, pair: () => [0, 0], g: 8 } }).exports;\nsay("each its own", a.readG(), b.readG(), e.readG(), a.bump(), a.bump(), b.bump(), a.counter.value, b.counter.value, a.callCb(5), b.callCb(5));\na.store(8, 1); b.store(8, 2); say("memories", a.load(8), b.load(8), e.load(8), a.memory === b.memory, a.add === b.add, a.table === b.table);\na.counter.value = -5; say("set from outside", a.bump(), b.bump(), tried(() => { g.value = 1; }), a.counter instanceof WebAssembly.Global, a.counter.valueOf());\nfor (const [word, env] of Object.entries({ "no env": undefined, "no cb": { pair() {}, g: 1 }, "cb no function": { cb: 5, pair() {}, g: 1 }, "g a text": { cb() {}, pair() {}, g: "1" }, "g a bigint": { cb() {}, pair() {}, g: 1n }, "g mutable": { cb() {}, pair() {}, g: new WebAssembly.Global({ value: "i32", mutable: true }, 1) }, "g of another type": { cb() {}, pair() {}, g: new WebAssembly.Global({ value: "f64" }, 1) }, "g undefined": { cb() {}, pair() {} } })) say("links " + word, tried(() => typeof new WebAssembly.Instance(module, env === undefined ? {} : { env }).exports));\nsay("no imports at all", tried(() => new WebAssembly.Instance(module)), tried(() => new WebAssembly.Instance(module, 5)), tried(() => WebAssembly.Instance(module, imports())));\nconst wired = new WebAssembly.Instance(module, { env: { cb: a.inc, pair: a.two.bind(null, 3), g: 0 } }).exports; say("an export for an import", wired.callCb(5), wired.again === a.inc, wired.again(1), wired.usePair(), wired.loopCb(10));\n`,
    "traps": `say("traps", tried(() => e.trap()), tried(() => e.trap()), tried(() => e.div(1, 0)), tried(() => e.div(-2147483648, -1)), e.div(7, 2), e.div(-7, 2), tried(() => e.load(65533)), tried(() => e.load(-4)), tried(() => e.store(65536, 1)), e.load(65532));\nsay("deep", e.deep(10), e.deep(1000), tried(() => e.deep(100000000)), e.deep(10), tried(() => e.deep(-1)), e.add(1, 1));\nlet n = 0; for (let i = 0; i < 20000; i++) { try { e.div(i, i & 1); n++; } catch {} } say("in a loop", n);\nfunction inner() { return e.trap(); } function outer() { try { return inner(); } finally { n = -1; } } say("through frames", tried(outer), n);\nsay("in a job", await Promise.resolve().then(() => e.trap()).catch(x => x instanceof WebAssembly.RuntimeError), await (async () => { try { await 0; e.div(1, 0); } catch (x) { return x instanceof WebAssembly.RuntimeError; } })());\nsay("in a callback", tried(() => [1].map(() => e.trap())), tried(() => [3, 1, 2].sort((p, q) => e.div(p - q, 0))), tried(() => JSON.parse("[1]", () => e.trap())), tried(() => ({ get k() { return e.trap(); } }).k), tried(() => String({ toString: e.trap })), tried(() => [...{ [Symbol.iterator]: e.trap }]));\n`,
    "bytes-by-other-routes": `const run = x => tried(() => x.plus77(1) + " " + x.counter.value);\nsay("a Buffer", run(new WebAssembly.Instance(new WebAssembly.Module(fs.readFileSync(path)), imports()).exports));\nsay("an ArrayBuffer", run(new WebAssembly.Instance(new WebAssembly.Module(bytes.buffer), imports()).exports));\nconst wide = new Uint8Array(bytes.length + 16); wide.set(bytes, 8); say("a view in the middle", run(new WebAssembly.Instance(new WebAssembly.Module(wide.subarray(8, 8 + bytes.length)), imports()).exports));\nsay("instantiate(bytes)", run((await WebAssembly.instantiate(bytes, imports())).instance.exports));\nsay("compile, instantiate(module)", run((await WebAssembly.instantiate(await WebAssembly.compile(bytes), imports())).exports));\nsay("streaming", await (async () => { try { return run((await WebAssembly.instantiateStreaming(new Response(bytes, { headers: { "content-type": "application/wasm" } }), imports())).instance.exports); } catch (x) { return "refused " + (x instanceof TypeError); } })());\nsay("the module twice", run(new WebAssembly.Instance(new WebAssembly.Module(bytes), imports()).exports), new WebAssembly.Module(bytes) === module);\nconst at = bytes.findIndex((b, i) => b === 0x41 && bytes[i + 1] === 0xcd && bytes[i + 2] === 0x00); const changed = bytes.slice(); changed[at + 1] = 0xce; say("one byte changed", at > 0, run(new WebAssembly.Instance(new WebAssembly.Module(changed), imports()).exports), run(e));\nconst longer = new Uint8Array(bytes.length + 5); longer.set(bytes); longer.set([0, 3, 1, 0x78, 9], bytes.length); say("a custom section more", run(new WebAssembly.Instance(new WebAssembly.Module(longer), imports()).exports), WebAssembly.Module.customSections(new WebAssembly.Module(longer), "x").length);\nconst late = bytes.slice(); const lateModule = new WebAssembly.Module(late); late[at + 1] = 0xce; say("changed behind the compilation", run(new WebAssembly.Instance(lateModule, imports()).exports));\nconst broken = bytes.slice(); broken[at] = 0xff; say("broken", tried(() => new WebAssembly.Module(broken)), WebAssembly.validate(broken));\nsay("copied by structuredClone", tried(() => run(new WebAssembly.Instance(structuredClone(module), imports()).exports)));\n`,
    "memory-from-outside": `const first = e.memory.buffer, view = new Uint8Array(first); view[100] = 9; say("written outside", e.load(100), first.byteLength);\ne.store(200, 0x01020304); say("written inside", view[200], view[203], new DataView(first).getInt32(200, true));\nsay("grown", e.growBy(1), first.byteLength, view.length, view[100], e.memory.buffer === first, e.memory.buffer.byteLength, new Uint8Array(e.memory.buffer)[100], e.load(100));\nsay("cannot be handed away", tried(() => structuredClone(e.memory.buffer, { transfer: [e.memory.buffer] }).byteLength), tried(() => e.memory.buffer.transfer().byteLength), e.load(100), tried(() => e.memory.buffer.resize(1)));\nsay("to its end", e.growBy(1), e.growBy(1), tried(() => e.memory.grow(1)), e.memory.buffer.byteLength, e.load(196604), tried(() => e.load(196605)));\nBun.gc(true); say("behind a collection", e.load(100), e.load(200));\nlet kept = (() => new WebAssembly.Instance(module, imports()).exports.bump)(); Bun.gc(true); say("only a function is kept", kept(), kept());\n`,
  };
  const says = {
    "module-facts": "What a compiled module of WebAssembly and its exports say about themselves.",
    "operand-conversions":
      "How the operands and results of compiled functions of WebAssembly are converted, and in which order.",
    "import-answers": "What a function of JavaScript that a compiled module imports may answer, throw and change.",
    "table-calls":
      "Calls through a table of a compiled module: every index, get, set, grow, functions of another instance.",
    "two-instances":
      "Two instances of one compiled module have their own globals, memories and imports; what does not link.",
    "traps":
      "Traps of compiled WebAssembly through frames, jobs and callbacks of JavaScript, and that the instance works afterwards.",
    "bytes-by-other-routes":
      "The bytes of a compiled module reach WebAssembly by other routes, and with a byte changed they are another module.",
    "memory-from-outside": "The memory of a compiled module as JavaScript sees it: views, growth, a collection.",
  };
  for (const [name, text] of Object.entries(parts))
    program(name, says[name], head + text, name === "module-facts" ? { "m.wasm": kit } : {});
}
console.log("operations:", ops.length);
