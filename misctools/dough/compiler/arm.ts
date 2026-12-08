// The instructions of arm64 that dough uses, and their bytes. Registers: 0 to 30, 31 is sp or zero as the instruction has it, 32 to 63 are vectors.
import type { Data } from "./ir.ts";
import type { Inst, Label, Reloc } from "./x64.ts";

export const FP = 29,
  LR = 30,
  SP = 31,
  ZR = 31,
  T0 = 16,
  T1 = 17,
  V0 = 32,
  U0 = 62,
  U1 = 63;
/** What the allocator does not hand out has its number above this. */
export const FIXED = 100;
const CC: Record<string, number> = { e: 0, ne: 1, ae: 2, b: 3, s: 4, ns: 5, a: 8, be: 9, ge: 10, l: 11, g: 12, le: 13 };
const masks = new Map<bigint, number>();
for (let size = 2; size <= 64; size *= 2)
  for (let ones = 1; ones < size; ones++)
    for (let r = 0; r < size; r++) {
      const all = (1n << BigInt(size)) - 1n,
        run = (1n << BigInt(ones)) - 1n;
      let v = ((run >> BigInt(r)) | (run << BigInt(size - r))) & all;
      for (let k = size; k < 64; k *= 2) v |= v << BigInt(k);
      masks.set(v, (+(size === 64) << 12) | (r << 6) | (((-size << 1) & 63) | (ones - 1)));
    }
export const isMask = (v: bigint) => masks.has(BigInt.asUintN(64, v)),
  isSmall = (v: bigint) => v >= 0n && (v < 4096n || (v < 1n << 24n && !(v & 4095n)));
const SHIFTED: Record<string, number> = {
  add: 0x8b000000,
  sub: 0xcb000000,
  subs: 0xeb000000,
  adds: 0xab000000,
  and: 0x8a000000,
  orr: 0xaa000000,
  eor: 0xca000000,
  ands: 0xea000000,
  bic: 0x8a200000,
  orn: 0xaa200000,
  bics: 0xea200000,
};
const SMALL: Record<string, number> = { add: 0x91000000, sub: 0xd1000000, adds: 0xb1000000, subs: 0xf1000000 },
  MASK: Record<string, number> = { and: 0x92000000, orr: 0xb2000000, eor: 0xd2000000, ands: 0xf2000000 };
const THREE: Record<string, number> = {
  lslv: 0x9ac02000,
  lsrv: 0x9ac02400,
  crc32cx: 0x9ac05c00,
  vpand: 0x4e201c00,
  vbic: 0x4e601c00,
  vpor: 0x4ea01c00,
  vpxor: 0x6e201c00,
  vpcmpeqb: 0x6e208c00,
  vpcmpeqq: 0x6ee08c00,
  vpcmpgtb: 0x4e203400,
  cmtst: 0x4e208c00,
  vpminub: 0x6e206c00,
  vpminuw: 0x6e606c00,
  vpmaxub: 0x6e206400,
  vpaddb: 0x4e208400,
  vpaddq: 0x4ee08400,
  vpsubusb: 0x6e202c00,
  vpaddusb: 0x6e200c00,
  addp: 0x4e20bc00,
  umaxp: 0x6e20a400,
  tbl: 0x4e000000,
  vpunpcklqdq: 0x4ec03800,
  vpunpckhqdq: 0x4ec07800,
  umull: 0x2ea0c000,
  ext8: 0x6e004000,
};
const TWO: Record<string, number> = {
  rbit: 0xdac00000,
  rbit32: 0x5ac00000,
  clz: 0xdac01000,
  clz32: 0x5ac01000,
  rev: 0xdac00c00,
  sxtw: 0x93407c00,
  cmlt0: 0x4e20a800,
  cmeq0: 0x4e209800,
  cnt: 0x0e205800,
  addv: 0x0e31b800,
  xtn: 0x0ea12800,
  shrn32: 0x0f208400,
  sqxtun: 0x2e212800,
  high4: 0x6f0c0400,
  dup1: 0x4e010c00,
  dup8: 0x4e080c00,
  from8: 0x9e660000,
  to8: 0x9e670000,
  from4: 0x1e260000,
  from2: 0x0e023c00,
  ld1r1: 0x4d40c000,
  ld1r8: 0x4d40cc00,
  ldaxr: 0xc85ffc00,
};
const ACCESS: Record<string, number> = {
  str1: 0x39000000,
  ldr1: 0x39400000,
  str2: 0x79000000,
  ldr2: 0x79400000,
  str4: 0xb9000000,
  ldr4: 0xb9400000,
  ldrsw4: 0xb9800000,
  str8: 0xf9000000,
  ldr8: 0xf9400000,
  str16: 0x3d800000,
  ldr16: 0x3dc00000,
};
const PAIR: Record<string, number> = {
    stp8: 0xa9000000,
    ldp8: 0xa9400000,
    stp16: 0xad000000,
    ldp16: 0xad400000,
    push: 0xa9800000,
    pop: 0xa8c00000,
  },
  PLAIN: Record<string, number> = {
    ret: 0xd65f03c0,
    svc: 0xd4000001,
    brk: 0xd4200020,
    nop: 0xd503201f,
    clrex: 0xd5033f5f,
  };
export const reaches = (disp: number, w: number) =>
  (disp >= 0 && disp % w === 0 && disp / w < 4096) || (disp >= -256 && disp < 256);

function encode(i: Inst, at: number, relocs: Reloc[]): number {
  const [x, y, z, u] = i.a as any[],
    op = i.op,
    d = x?.r & 31,
    n = (y?.r & 31) << 5,
    m = (z?.r & 31) << 16,
    far = (bits: number, l: Label) => {
      const k = (l.at - at) >> 2;
      if (k < -(2 ** (bits - 1)) || k >= 2 ** (bits - 1)) throw new Error("out of reach");
      return k & (2 ** bits - 1);
    };
  const reloc = (type: number, o: any) =>
    void relocs.push({ at, type: type as any, sym: o.sym, addend: o.off ?? o.disp ?? 0 });
  if (op in PLAIN) return PLAIN[op];
  if (op in SMALL && z.sym) return (reloc(277, z), SMALL[op] | n | d);
  if (op in SMALL && "imm" in z) {
    if (!isSmall(z.imm)) throw new Error(`${op} ${z.imm}`);
    return SMALL[op] | (z.imm < 4096n ? Number(z.imm) << 10 : (1 << 22) | (Number(z.imm >> 12n) << 10)) | n | d;
  }
  if (op in MASK && "imm" in z) return MASK[op] | (masks.get(BigInt.asUintN(64, z.imm))! << 10) | n | d;
  if (op === "addsp") return 0x8b206000 | m | (Number(u?.imm ?? 0) << 10) | n | d;
  if (op in SHIFTED) return SHIFTED[op] | (+(i.cc === "lsr") << 22) | m | (Number(u?.imm ?? 0) << 10) | n | d;
  if (op in THREE) return THREE[op] | m | n | d;
  if (op in TWO) return TWO[op] | (y.m ? y.m.base << 5 : n) | d;
  if (op === "movz" || op === "movn" || op === "movk")
    return (
      { movz: 0xd2800000, movn: 0x92800000, movk: 0xf2800000 }[op] |
      (Number(z.imm / 16n) << 21) |
      (Number(y.imm) << 5) |
      d
    );
  if (op === "ubfm") return 0xd3400000 | (Number(z.imm) << 16) | (Number(u.imm) << 10) | n | d;
  if (op === "madd" || op === "msub") return (op === "madd" ? 0x9b000000 : 0x9b008000) | m | ((u.r & 31) << 10) | n | d;
  if (op === "csel" || op === "csinc") return (op === "csel" ? 0x9a800000 : 0x9a800400) | m | (CC[i.cc!] << 12) | n | d;
  if (op === "ushr16") return 0x6f000400 | ((32 - Number(z.imm)) << 16) | n | d;
  if (op === "movi")
    return y.imm ? 0x4f00e400 | (Number(y.imm >> 5n) << 16) | (Number(y.imm & 31n) << 5) | d : 0x6f00e400 | d;
  if (op === "stlxr") return 0xc800fc00 | (d << 16) | (z.m.base << 5) | (y.r & 31);
  if (op + i.w in ACCESS) {
    const base = ACCESS[op + i.w],
      a = y.m;
    if (a.sym) return (reloc({ 1: 278, 2: 284, 4: 285, 8: 286, 16: 299 }[i.w]!, a), base | (a.base << 5) | d);
    if (a.index !== undefined)
      return (base & ~0x01000000) | 0x00206800 | (a.index << 16) | (+(a.scale > 1) << 12) | (a.base << 5) | d;
    return a.disp >= 0 && a.disp % i.w === 0
      ? base | ((a.disp / i.w) << 10) | (a.base << 5) | d
      : (base & ~0x01000000) | ((a.disp & 511) << 12) | (a.base << 5) | d;
  }
  if (op in PAIR || op + i.w in PAIR)
    return (PAIR[op] ?? PAIR[op + i.w]) | (((z.m.disp / i.w) & 127) << 15) | ((y.r & 31) << 10) | (z.m.base << 5) | d;
  if (op === "adrp") return (reloc(275, y), 0x90000000 | d);
  if (op === "adr") {
    const k = y.label.at - at;
    return 0x10000000 | ((k & 3) << 29) | (((k >> 2) & 0x7ffff) << 5) | d;
  }
  if (op === "jmp" || op === "call")
    return (
      (op === "jmp" ? 0x14000000 : 0x94000000) | (x.label ? far(26, x.label) : (reloc(op === "jmp" ? 282 : 283, x), 0))
    );
  if (op === "j") return 0x54000000 | (far(19, x.label) << 5) | CC[i.cc!];
  if (op === "cb") return (i.cc === "e" ? 0xb4000000 : 0xb5000000) | (far(19, y.label) << 5) | d;
  if (op === "tb")
    return (
      (i.cc === "e" ? 0x36000000 : 0x37000000) |
      (Number(y.imm >> 5n) << 31) |
      (Number(y.imm & 31n) << 19) |
      (far(14, z.label) << 5) |
      d
    );
  if (op === "br") return 0xd61f0000 | (d << 5);
  throw new Error(`cannot encode ${op}`);
}
export function assemble(code: Inst[], start: number) {
  let at = start;
  const words: (Inst | undefined)[] = [],
    relocs: Reloc[] = [];
  for (const i of code) {
    if (i.align) for (; at % i.align; at += 4) words.push(undefined);
    if (i.here) i.here.at = at;
    if (i.op !== "label") {
      words.push(i);
      at += 4;
    }
  }
  return {
    bytes: words.flatMap((i, k) => {
      const w = i ? encode(i, start + 4 * k, relocs) : PLAIN.nop;
      return [w & 255, (w >>> 8) & 255, (w >>> 16) & 255, (w >>> 24) & 255];
    }),
    relocs,
  };
}

export const I = (op: string, w: number, ...a: any[]): Inst => ({ op, w, a }),
  R = (r: number) => ({ r }),
  N = (n: number | bigint) => ({ imm: BigInt(n) }),
  M = (base: number, disp: number) => ({ m: { base, scale: 1, disp } });
export function constant(r: number, v: bigint): Inst[] {
  const u = BigInt.asUintN(64, v),
    part = (k: number) => (u >> BigInt(16 * k)) & 0xffffn,
    all = [0, 1, 2, 3],
    ones = all.filter(k => part(k) === 0xffffn).length > all.filter(k => !part(k)).length,
    some = all.filter(k => part(k) !== (ones ? 0xffffn : 0n));
  if (some.length > 1 && isMask(u)) return [I("orr", 8, R(r), R(ZR), N(u))];
  return (some.length ? some : [0]).map((k, j) =>
    j
      ? I("movk", 8, R(r), N(part(k)), N(16 * k))
      : ones
        ? I("movn", 8, R(r), N(part(k) ^ 0xffffn), N(16 * k))
        : I("movz", 8, R(r), N(part(k)), N(16 * k)),
  );
}
/** `r` is `base` and `k`. */
export const offset = (r: number, base: number, k: number): Inst[] => {
  const op = k < 0 ? "sub" : "add",
    a = Math.abs(k);
  if (a >= 1 << 24) throw new Error("too far");
  return a < 4096 || !(a & 4095)
    ? [I(op, 8, R(r), R(base), N(a))]
    : [I(op, 8, R(r), R(base), N(a & ~4095)), I(op, 8, R(r), R(r), N(a & 4095))];
};
/** What the allocator and the selection say in one word, with the registers that are kept free for this. */
export function expand(i: Inst, data: Map<string, Data>): Inst[] {
  const [x, y, z] = i.a as any[],
    op = i.op;
  const access = (op: string, w: number, r: any, a: any): Inst[] => {
    if (a.sym && (a.disp % w || (data.get(a.sym)?.align ?? w) < w))
      return [
        I("adrp", 8, R(T1), { sym: a.sym, off: a.disp }),
        I("add", 8, R(T1), R(T1), { sym: a.sym, off: a.disp }),
        I(op, w, r, M(T1, 0)),
      ];
    if (a.sym) return [I("adrp", 8, R(T1), { sym: a.sym, off: a.disp }), I(op, w, r, { m: { ...a, base: T1 } })];
    if (a.index !== undefined && a.disp)
      return [
        I(a.base === SP ? "addsp" : "add", 8, R(T1), R(a.base), R(a.index), N(Math.log2(a.scale))),
        ...access(op, w, r, M(T1, a.disp).m),
      ];
    return a.index !== undefined || reaches(a.disp, w)
      ? [I(op, w, r, { m: a })]
      : [...offset(T1, a.base, a.disp), I(op, w, r, M(T1, 0))];
  };
  const move = (to: any, from: any) => I("orr", 8, to, R(ZR), from),
    note = (l: Inst[]) => l;
  switch (op) {
    case "ldr":
    case "ldrsw":
    case "str":
      return access(op, i.w, x, y.m);
    case "ld1r1":
    case "ld1r8":
      return y.m.disp ? [...offset(T1, y.m.base, y.m.disp), I(op, 16, x, M(T1, 0))] : [i];
    case "xor":
      return constant(x.r, 0n);
    case "lea":
      return y.m.index === undefined
        ? offset(x.r, y.m.base, y.m.disp)
        : [
            I("addsp", 8, x, R(y.m.base), R(y.m.index), N(Math.log2(y.m.scale))),
            ...(y.m.disp ? offset(x.r, x.r, y.m.disp) : []),
          ];
    case "mov":
      return x.m
        ? "imm" in y
          ? [...(y.imm ? constant(T0, y.imm) : []), ...access("str", 8, R(y.imm ? T0 : ZR), x.m)]
          : access("str", 8, y, x.m)
        : y.m
          ? access("ldr", 8, x, y.m)
          : y.sym
            ? [I("adrp", 8, x, y), I("add", 8, x, x, y)]
            : "imm" in y
              ? constant(x.r, y.imm)
              : [move(x, y)];
    case "vmovdqu":
    case "vmovdqa": {
      const b = y.m?.sym && data.get(y.m.sym)!.bytes;
      return b && b.every((c: number) => c === b[0])
        ? [I("movi", 16, x, N(b[0]))]
        : x.m
          ? access("str", 16, y, x.m)
          : y.m
            ? access("ldr", 16, x, y.m)
            : [I("vpor", 16, x, y, y)];
    }
    case "vpxor":
      return x.r === y.r && y.r === z.r ? [I("movi", 16, x, N(0))] : [i];
    case "xchg":
      return x.m
        ? [...access("ldr", 8, R(T0), x.m), ...access("str", 8, y, x.m), move(y, R(T0))]
        : [move(R(T0), x), move(x, y), move(y, R(T0))];
    case "push":
      return access("ldr", 8, R(T0), x.m);
    case "pop":
      return access("str", 8, R(T0), x.m);
    case "ud2":
      return [I("brk", 0)];
    case "syscall":
      return [I("svc", 0)];
    case "cmp":
    case "cmn":
    case "tst":
    case "tstnot":
      return [{ ...i, op: { cmp: "subs", cmn: "adds", tst: "ands", tstnot: "bics" }[op], a: [R(ZR), ...i.a] }];
    case "cset":
      return [{ ...I("csinc", 8, x, R(ZR), R(ZR)), cc: i.cc }];
    case "ctz":
      return [I("rbit", 8, R(T0), y), I("clz", 8, x, R(T0))];
    case "ctz32":
      return [I("rbit32", 4, R(T0), y), I("clz32", 4, x, R(T0))];
    case "popcnt":
      return [I("to8", 8, R(U0), y), I("cnt", 8, R(U0), R(U0)), I("addv", 8, R(U0), R(U0)), I("from4", 4, x, R(U0))];
    case "any":
      return [I("umaxp", 16, R(U0), y, y), I("from8", 8, x, R(U0))];
    case "cross":
      return [I("xtn", 8, R(U0), y), I("shrn32", 8, R(U1), y), I("umull", 16, x, R(U0), R(U1))];
    case "vpackuswb":
      return [I("sqxtun", 8, R(U0), y), I("sqxtun", 8, R(U1), z), I("vpunpcklqdq", 16, x, R(U0), R(U1))];
    // One bit of every byte, from one, two or four vectors that have kept the bit of their place.
    case "gather": {
      const s = i.a.slice(1),
        add = (d: number, p: any, q: any) => I("addp", 16, R(d), p, q),
        U = R(U0);
      return [
        ...(s.length === 4
          ? [add(U0, s[0], s[1]), add(U1, s[2], s[3]), add(U0, U, R(U1))]
          : [add(U0, s[0], s.at(-1)), add(U0, U, U)]),
        add(U0, U, U),
        I(`from${2 * s.length}`, 8, x, U),
      ];
    }
  }
  return note([i]);
}
/** Two accesses to neighbours are one. */
export function pairs(code: Inst[]): Inst[] {
  const out: Inst[] = [];
  for (const i of code) {
    const p = out.at(-1),
      a = (p?.a[1] as any)?.m,
      b = (i.a[1] as any)?.m,
      plain = (m: any) => m && m.index === undefined && !m.sym;
    if (
      p &&
      p.op === i.op &&
      (i.op === "ldr" || i.op === "str") &&
      p.w === i.w &&
      i.w >= 8 &&
      plain(a) &&
      plain(b) &&
      a.base === b.base &&
      b.disp === a.disp + i.w &&
      a.disp % i.w === 0 &&
      a.disp / i.w >= -64 &&
      a.disp / i.w < 64 &&
      (i.op === "str" || ((p.a[0] as any).r !== (i.a[0] as any).r && (p.a[0] as any).r !== a.base))
    )
      out[out.length - 1] = I(i.op === "ldr" ? "ldp" : "stp", i.w, p.a[0], i.a[0], p.a[1]);
    else out.push(i);
  }
  return out;
}
const again: Label = { at: 0 },
  taken: Label = { at: 0 },
  here = (l: Label) => ({ ...I("label", 0), here: l });
export const INTRINSICS: Record<string, Inst[]> = {
  Dough_publish: [
    here(again),
    I("ldaxr", 8, R(T0), M(0, 0)),
    { ...I("cb", 8, R(T0), { label: taken }), cc: "ne" },
    I("stlxr", 8, R(T1), R(1), M(0, 0)),
    { ...I("tb", 8, R(T1), N(0), { label: again }), cc: "ne" },
    here(taken),
    I("clrex", 0),
    I("orr", 8, R(0), R(ZR), R(T0)),
    I("ret", 0),
  ],
};
