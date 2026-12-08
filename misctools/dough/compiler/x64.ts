// The instructions of x86-64 that dough uses, and their bytes.
export const RAX = 0,
  RCX = 1,
  RDX = 2,
  RBX = 3,
  RSP = 4,
  RBP = 5,
  RSI = 6,
  RDI = 7,
  R8 = 8,
  R9 = 9,
  R10 = 10,
  R11 = 11,
  R12 = 12,
  R13 = 13,
  R14 = 14,
  R15 = 15,
  X0 = 16;
export type Mem = { base?: number; index?: number; scale: number; disp: number; sym?: string };
export type Label = { at: number; name?: string; from?: string[] };
export type Opd = { r: number } | { imm: bigint } | { sym: string; off: number } | { m: Mem } | { label: Label };
export type Inst = {
  op: string;
  w: number;
  a: Opd[];
  cc?: string;
  here?: Label;
  align?: number;
  note?: string;
  freq?: number;
  falls?: number;
  pad?: number;
  writes?: number;
};
export type Reloc = { at: number; type: 1 | 2 | 4 | 10 | 11; sym: string; addend: number; between?: [Label, Label] };

export const CC: Record<string, number> = {
  o: 0,
  no: 1,
  b: 2,
  ae: 3,
  e: 4,
  ne: 5,
  be: 6,
  a: 7,
  s: 8,
  ns: 9,
  l: 12,
  ge: 13,
  le: 14,
  g: 15,
};
export const negate = (cc: string) => Object.keys(CC).find(k => CC[k] === (CC[cc] ^ 1))!;
export const fits8 = (v: bigint | number) => v >= -128 && v <= 127,
  fits32 = (v: bigint) => v >= -(1n << 31n) && v < 1n << 31n;
const ALU: Record<string, number> = { add: 0, or: 1, adc: 2, sbb: 3, and: 4, sub: 5, xor: 6, cmp: 7 },
  SHIFT: Record<string, number> = { rol: 0, ror: 1, shl: 4, shr: 5, sar: 7 },
  ONE: Record<string, [number, number]> = { inc: [0xfe, 0], dec: [0xfe, 1], not: [0xf6, 2], neg: [0xf6, 3] };
// [prefix, map, opcode]. Prefixes: 1 is 66, 2 is F3, 3 is F2. Maps: 1 is 0F, 2 is 0F38, 3 is 0F3A.
const V3: Record<string, number[]> = {
  vpor: [1, 1, 0xeb],
  vpand: [1, 1, 0xdb],
  vpandn: [1, 1, 0xdf],
  vpxor: [1, 1, 0xef],
  vpcmpeqb: [1, 1, 0x74],
  vpcmpgtb: [1, 1, 0x64],
  vpminub: [1, 1, 0xda],
  vpmaxub: [1, 1, 0xde],
  vpaddb: [1, 1, 0xfc],
  vpsubb: [1, 1, 0xf8],
  vpsubusb: [1, 1, 0xd8],
  vpaddusb: [1, 1, 0xdc],
  vpshufb: [1, 2, 0x00],
  vpcmpeqq: [1, 2, 0x29],
  vaesenc: [1, 2, 0xdc],
  vpmuludq: [1, 1, 0xf4],
  vpaddq: [1, 1, 0xd4],
  vpunpcklqdq: [1, 1, 0x6c],
  vpunpckhqdq: [1, 1, 0x6d],
  vpminuw: [1, 2, 0x3a],
  vpackuswb: [1, 1, 0x67],
};
const B_RMV: Record<string, number[]> = {
    bzhi: [0, 2, 0xf5],
    shlx: [1, 2, 0xf7],
    shrx: [3, 2, 0xf7],
    sarx: [2, 2, 0xf7],
  },
  B_RVM: Record<string, number[]> = { andn: [0, 2, 0xf2], pext: [2, 2, 0xf5], pdep: [3, 2, 0xf5] };
const F3: Record<string, number> = { tzcnt: 0xbc, lzcnt: 0xbd, popcnt: 0xb8 };

/** `near` says whether a jump needs 32 bits. The displacement of a jump is filled in by the caller. */
export function encode(i: Inst, near: boolean): { bytes: number[]; relocs: Reloc[] } {
  // rbp and r13 as a base need a displacement, and three parts take a cycle more than two.
  const turned = (o: any) =>
    o?.m?.index !== undefined && o.m.scale === 1 && !o.m.disp && !o.m.sym && (o.m.base & 7) === 5
      ? { m: { ...o.m, base: o.m.index, index: o.m.base } }
      : o;
  const b: number[] = [],
    relocs: Reloc[] = [],
    [x, y, z] = (i.a as any[]).map(turned),
    w = i.w;
  const imm = (v: bigint | number, n: number) => {
    for (let k = 0n, u = BigInt.asUintN(64, BigInt(v)); k < n; k++) b.push(Number((u >> (8n * k)) & 255n));
  };
  const value = (o: any, n: number, signed = true) => {
    if (o.sym) {
      relocs.push({ at: b.length, type: signed ? 11 : 10, sym: o.sym, addend: o.off });
      imm(0, 4);
    } else imm(o.imm, n);
  };
  /** `after` is the number of bytes that follow, which an address relative to the next instruction has to count. */
  const modrm = (reg: number, rm: any, after = 0) => {
    reg = (reg & 7) << 3;
    if (!rm.m) return b.push(0xc0 | reg | (rm.r & 7));
    const m: Mem = rm.m,
      disp32 = () => {
        if (m.sym) relocs.push({ at: b.length, type: 11, sym: m.sym, addend: m.disp });
        imm(m.sym ? 0 : m.disp, 4);
      };
    if (m.base === undefined && m.index === undefined) {
      b.push(reg | 5);
      relocs.push({ at: b.length, type: 2, sym: m.sym!, addend: m.disp - 4 - after });
      return imm(0, 4);
    }
    const sib = (base: number) =>
      b.push((Math.log2(m.scale) << 6) | ((m.index === undefined ? 4 : m.index & 7) << 3) | base);
    if (m.base === undefined) {
      b.push(reg | 4);
      sib(5);
      return disp32();
    }
    const mod = m.sym || !fits8(m.disp) ? 2 : m.disp || (m.base & 7) === 5 ? 1 : 0;
    if (m.index !== undefined || (m.base & 7) === 4) {
      b.push((mod << 6) | reg | 4);
      sib(m.base & 7);
    } else b.push((mod << 6) | reg | (m.base & 7));
    if (mod === 1) imm(m.disp, 1);
    else if (mod === 2) disp32();
  };
  const ext = (reg: number, rm: any) => [
    (reg >> 3) & 1,
    rm.m ? ((rm.m.index ?? 0) >> 3) & 1 : 0,
    ((rm.m ? (rm.m.base ?? 0) : rm.r) >> 3) & 1,
  ];
  /** `bytes` says which of the two operands are byte registers: without a REX prefix 4 to 7 would be ah to bh. */
  const legacy = (
    opcode: number[],
    reg: number,
    rm: any,
    o: { w?: number; pre?: number; after?: number; regByte?: boolean; rmByte?: boolean } = {},
  ) => {
    const size = o.w ?? w,
      [r, xx, bb] = ext(reg, rm);
    if (size === 2) b.push(0x66);
    if (o.pre) b.push(o.pre);
    const rex = (+(size === 8) << 3) | (r << 2) | (xx << 1) | bb;
    if (rex || (o.regByte && reg >= 4) || (o.rmByte && !rm.m && rm.r >= 4)) b.push(0x40 | rex);
    b.push(...opcode);
    modrm(reg, rm, o.after);
  };
  const vex = ([pp, map, opcode]: number[], reg: number, v: number, rm: any, L: number, W = 0, after = 0) => {
    const [r, xx, bb] = ext(reg & 15, rm.m ? rm : { r: rm.r & 15 }),
      tail = ((~v & 15) << 3) | (L << 2) | pp;
    if (!xx && !bb && !W && map === 1) b.push(0xc5, ((r ^ 1) << 7) | tail);
    else b.push(0xc4, ((r ^ 1) << 7) | ((xx ^ 1) << 6) | ((bb ^ 1) << 5) | map, (W << 7) | tail);
    b.push(opcode);
    modrm(reg, rm, after);
  };
  const byte = w === 1,
    wide = byte ? 0 : 1,
    n = Math.min(w, 4),
    L = +(w === 32),
    op = i.op;
  if (op === "label") {
  } else if (op in ALU) {
    if ("imm" in y || "sym" in y) {
      const v = y.sym ? 1n << 20n : BigInt.asIntN(8 * n, y.imm),
        short = !byte && fits8(v);
      if (!short && x.r === RAX) {
        if (w === 2) b.push(0x66);
        if (w === 8) b.push(0x48);
        b.push((ALU[op] << 3) | 4 | wide);
      } else legacy([byte ? 0x80 : short ? 0x83 : 0x81], ALU[op], x, { after: short ? 1 : n, rmByte: byte });
      value(y, short ? 1 : n, w === 8);
    } else if (y.m) legacy([(ALU[op] << 3) | 2 | wide], x.r, y, { regByte: byte });
    else legacy([(ALU[op] << 3) | wide], y.r, x, { regByte: byte, rmByte: byte });
  } else if (op === "test") {
    if ("imm" in y) {
      if (x.r === RAX) {
        if (w === 2) b.push(0x66);
        if (w === 8) b.push(0x48);
        b.push(0xa8 | wide);
      } else legacy([0xf6 | wide], 0, x, { after: n, rmByte: byte });
      imm(y.imm, n);
    } else if (y.m) legacy([0x84 | wide], x.r, y, { regByte: byte });
    else legacy([0x84 | wide], y.r, x, { regByte: byte, rmByte: byte });
  } else if (op === "mov") {
    if ("imm" in y || "sym" in y) {
      if (x.m || (w === 8 && (y.sym || fits32(BigInt.asIntN(64, y.imm))))) {
        legacy([0xc6 | wide], 0, x, { after: n });
        value(y, n, w === 8);
      } else {
        if (w === 8 || x.r >= 8) b.push(0x40 | (+(w === 8) << 3) | (x.r >> 3));
        b.push(0xb8 | (x.r & 7));
        value(y, w, false);
      }
    } else if (y.m) legacy([0x8a | wide], x.r, y, { regByte: byte });
    else legacy([0x88 | wide], y.r, x, { regByte: byte, rmByte: byte });
  } else if (op === "movzx") legacy([0x0f, byte ? 0xb6 : 0xb7], x.r, y, { w: 4, rmByte: byte });
  else if (op === "movsxd") legacy([0x63], x.r, y, { w: 8 });
  else if (op === "lea") legacy([0x8d], x.r, y);
  else if (op === "pushback") {
    b.push(0x68);
    relocs.push({ at: 1, type: 11, sym: x.sym, addend: 0, between: [z.label, y.label] });
    imm(0, 4);
  } else if (op in ONE) legacy([ONE[op][0] | wide], ONE[op][1], x, { rmByte: byte });
  else if (op in SHIFT && "r" in y) legacy([0xd3], SHIFT[op], x);
  else if (op === "bsf" || op === "bsr") legacy([0x0f, op === "bsf" ? 0xbc : 0xbd], x.r, y);
  else if (`v${op}` in V3) {
    const [, map, code] = V3[`v${op}`];
    legacy([0x0f, ...(map === 2 ? [0x38] : []), code], x.r, y, { w: 4, pre: 0x66 });
  } else if (op === "movdqu" || op === "movdqa")
    legacy([0x0f, x.m ? 0x7f : 0x6f], x.m ? y.r : x.r, x.m ? x : y, { w: 4, pre: op === "movdqu" ? 0xf3 : 0x66 });
  else if (op === "movd" || op === "movq")
    legacy([0x0f, x.r < 16 ? 0x7e : 0x6e], x.r < 16 ? y.r : x.r, x.r < 16 ? x : y, {
      w: op === "movq" ? 8 : 4,
      pre: 0x66,
    });
  else if (op === "movddup") legacy([0x0f, 0x12], x.r, y, { w: 4, pre: 0xf2 });
  else if (op === "pmovmskb") legacy([0x0f, 0xd7], x.r, y, { w: 4, pre: 0x66 });
  else if (op === "psrlw") {
    legacy([0x0f, 0x71], 2, x, { w: 4, pre: 0x66 });
    imm(y.imm, 1);
  } else if (op === "pshufd") {
    legacy([0x0f, 0x70], x.r, y, { w: 4, pre: 0x66, after: 1 });
    imm(z.imm, 1);
  } else if (op in SHIFT) {
    legacy([(y.imm === 1n ? 0xd0 : 0xc0) | wide], SHIFT[op], x, { after: +(y.imm !== 1n), rmByte: byte });
    if (y.imm !== 1n) imm(y.imm, 1);
  } else if (op === "imul") {
    if (!z) legacy([0x0f, 0xaf], x.r, y);
    else {
      const short = fits8(BigInt.asIntN(32, z.imm));
      legacy([short ? 0x6b : 0x69], x.r, y, { after: short ? 1 : 4 });
      imm(z.imm, short ? 1 : 4);
    }
  } else if (op in F3) legacy([0x0f, F3[op]], x.r, y, { pre: 0xf3 });
  else if (op === "crc32") legacy([0x0f, 0x38, 0xf0 | wide], x.r, y, { pre: 0xf2, rmByte: byte });
  else if (op === "movbe") legacy([0x0f, 0x38, 0xf0], x.r, y);
  else if (op === "bswap") {
    if (w === 8 || x.r >= 8) b.push(0x40 | (+(w === 8) << 3) | (x.r >> 3));
    b.push(0x0f, 0xc8 | (x.r & 7));
  } else if (op === "bt" || op === "bts" || op === "btr" || op === "btc") {
    const k = { bt: 4, bts: 5, btr: 6, btc: 7 }[op];
    if ("imm" in y) {
      legacy([0x0f, 0xba], k, x, { after: 1 });
      imm(y.imm, 1);
    } else legacy([0x0f, 0x83 | (k << 3)], y.r, x);
  } else if (op === "set") legacy([0x0f, 0x90 | CC[i.cc!]], 0, x, { w: 1, rmByte: true });
  else if (op === "cmov") legacy([0x0f, 0x40 | CC[i.cc!]], x.r, y);
  else if (op === "xchg") legacy([0x87], y.r, x);
  else if (op === "push" || op === "pop") {
    if (x.m) legacy(op === "push" ? [0xff] : [0x8f], op === "push" ? 6 : 0, x, { w: 4 });
    else if ("r" in x) {
      if (x.r >= 8) b.push(0x41);
      b.push((op === "push" ? 0x50 : 0x58) | (x.r & 7));
    } else {
      b.push(0x68);
      value(x, 4);
    }
  } else if (op === "j") {
    if (near || x.sym) {
      b.push(0x0f, 0x80 | CC[i.cc!]);
      if (x.sym) relocs.push({ at: 2, type: 4, sym: x.sym, addend: -4 });
      imm(0, 4);
    } else b.push(0x70 | CC[i.cc!], 0);
  } else if (op === "jmp" || op === "call" || op === "note") {
    if (x.label) {
      if (near) {
        b.push(0xe9);
        imm(0, 4);
      } else b.push(0xeb, 0);
    } else if (x.sym) {
      b.push(op === "jmp" ? 0xe9 : 0xe8);
      relocs.push({ at: 1, type: 4, sym: x.sym, addend: -4 });
      imm(0, 4);
    } else legacy([0xff], op === "jmp" ? 4 : 2, x, { w: 4 });
  } else if (op in B_RMV) vex(B_RMV[op], x.r, z.r, y, 0, +(w === 8));
  else if (op in B_RVM) vex(B_RVM[op], x.r, y.r, z, 0, +(w === 8));
  else if (op === "rorx") {
    vex([3, 3, 0xf0], x.r, 0, y, 0, +(w === 8), 1);
    imm(z.imm, 1);
  } else if (op === "blsr" || op === "blsi") vex([0, 2, 0xf3], op === "blsr" ? 1 : 3, x.r, y, 0, +(w === 8));
  else if (op === "cmpxchg") legacy([0x0f, 0xb1], y.r, x, { pre: 0xf0 });
  else if (op === "vmovd") vex([1, 1, 0x6e], x.r, 0, y, 0);
  else if (op === "vpbroadcastb") vex([1, 2, 0x78], x.r, 0, y, L);
  else if (op === "vpbroadcastq") vex([1, 2, 0x59], x.r, 0, y, L);
  else if (op === "vmovq" && y.m) vex([2, 1, 0x7e], x.r, 0, y, 0);
  else if (op === "vmovhps") vex([0, 1, 0x16], x.r, y.r, z, 0);
  else if (op === "vmovq" && x.r < 16) vex([1, 1, 0x7e], y.r, 0, x, 0, 1);
  else if (op === "vmovq") vex([1, 1, 0x6e], x.r, 0, y, 0, 1);
  else if (op === "vbroadcasti128") vex([1, 2, 0x5a], x.r, 0, y, 1);
  else if (op === "vinserti128") {
    vex([1, 3, 0x38], x.r, y.r, z, 1, 0, 1);
    imm(1, 1);
  } else if (op === "vpermq") {
    vex([1, 3, 0x00], x.r, 0, y, 1, 1, 1);
    imm(z.imm, 1);
  } else if (op in V3) vex(V3[op], x.r, y.r, z, L);
  else if (op === "vmovdqu" || op === "vmovdqa") {
    const pp = op === "vmovdqu" ? 2 : 1;
    if (x.m || (!y.m && y.r & 8 && !(x.r & 8))) vex([pp, 1, 0x7f], y.r, 0, x, L);
    else vex([pp, 1, 0x6f], x.r, 0, y, L);
  } else if (op === "vpmovmskb") vex([1, 1, 0xd7], x.r, 0, y, L);
  else if (op === "vptest") vex([1, 2, 0x17], x.r, 0, y, L);
  else if (op === "vpshufd") {
    vex([1, 1, 0x70], x.r, 0, y, L, 0, 1);
    imm(z.imm, 1);
  } else if (op === "vpsrlw") {
    vex([1, 1, 0x71], 2, x.r, y, L);
    imm(z.imm, 1);
  } else if (op === "vzeroupper") b.push(0xc5, 0xf8, 0x77);
  else if (op === "ret") b.push(0xc3);
  else if (op === "syscall") b.push(0x0f, 0x05);
  else if (op === "rdtsc") b.push(0x0f, 0x31);
  else if (op === "rep stosq") b.push(0xf3, 0x48, 0xab);
  else if (op === "cpuid") b.push(0x0f, 0xa2);
  else if (op === "xgetbv") b.push(0x0f, 0x01, 0xd0);
  else if (op === "ud2") b.push(0x0f, 0x0b);
  else throw new Error(`cannot encode ${op}`);
  return { bytes: b, relocs };
}

const NOPS = [
  [],
  [0x90],
  [0x66, 0x90],
  [0x0f, 0x1f, 0],
  [0x0f, 0x1f, 0x40, 0],
  [0x0f, 0x1f, 0x44, 0, 0],
  [0x66, 0x0f, 0x1f, 0x44, 0, 0],
  [0x0f, 0x1f, 0x80, 0, 0, 0, 0],
  [0x0f, 0x1f, 0x84, 0, 0, 0, 0, 0],
  [0x66, 0x0f, 0x1f, 0x84, 0, 0, 0, 0, 0],
];
/** The processor looks ahead in lines of 64 bytes, and to go on into the next takes it a cycle. Blocks are moved down to where that happens least. `byte` is what a byte has to save. */
function space(code: Inst[], near: Set<Inst>, byte: number) {
  const blocks: { at: Inst; ends: number[] }[] = [];
  for (const i of code) {
    if (i.freq !== undefined) blocks.push({ at: i, ends: [] });
    const b = blocks.at(-1)!,
      n = encode(i, near.has(i)).bytes.length;
    if (n) b.ends.push((b.ends.at(-1) ?? 0) + n);
  }
  let cost = Array.from({ length: 64 }, (_, k) => (k ? Infinity : 0)),
    total = 0;
  const came: Int8Array[] = [];
  for (const [k, { at, ends }] of blocks.entries()) {
    const size = ends.at(-1) ?? 0,
      next = Array(64).fill(Infinity),
      how = new Int8Array(64),
      most = !k || at.freq! < 8 * byte ? 0 : at.falls ? 18 : 63;
    for (let from = 0; from < 64; from++)
      if (cost[from] < Infinity)
        for (let pad = 0; pad <= most; pad++) {
          const first = from + pad,
            c =
              cost[from] +
              pad * byte +
              at.falls! * (0.2 * Math.ceil(pad / 9) + +(first >= 64 || (!from && k > 0))) +
              at.freq! * (size ? ((first & 63) + size - 1) >> 6 : 0),
            to = (first + size) & 63;
          if (c < next[to]) {
            next[to] = c;
            how[to] = pad;
          }
        }
    cost = next;
    came.push(how);
  }
  let at = cost.indexOf((total = Math.min(...cost)));
  for (let k = blocks.length; k--;) {
    blocks[k].at.pad = came[k][at];
    at = (at - (blocks[k].ends.at(-1) ?? 0) - came[k][at]) & 63;
  }
  return total;
}
/** Lays the instructions out from `start`, with the shortest jumps that reach. */
export function assemble(code: Inst[], start: number, byte?: number) {
  const near = new Set<Inst>(),
    target = (i: Inst) => (i.op === "j" || i.op === "jmp" ? (i.a[0] as any).label : undefined) as Label | undefined;
  for (;;) {
    const bytes: number[] = [],
      relocs: Reloc[] = [],
      ends = new Map<Inst, number>(),
      crossing = byte === undefined ? 0 : space(code, near, byte);
    for (const i of code) {
      for (let pad = i.pad ?? 0; pad;) {
        const k = Math.min(pad, 9);
        bytes.push(...NOPS[k]);
        pad -= k;
      }
      if (i.align)
        for (let pad = -(start + bytes.length) & (i.align - 1); pad;) {
          const k = Math.min(pad, 9);
          bytes.push(...NOPS[k]);
          pad -= k;
        }
      if (i.here) i.here.at = start + bytes.length;
      const e = encode(i, near.has(i));
      for (const r of e.relocs) relocs.push({ ...r, at: start + bytes.length + r.at });
      bytes.push(...e.bytes);
      ends.set(i, bytes.length);
    }
    const far = code.filter(i => target(i) && !near.has(i) && !fits8(target(i)!.at - start - ends.get(i)!));
    if (far.length) {
      far.forEach(i => near.add(i));
      continue;
    }
    for (const i of code)
      if (target(i)) {
        const end = ends.get(i)!,
          d = target(i)!.at - start - end,
          n = near.has(i) ? 4 : 1;
        for (let k = 0; k < n; k++) bytes[end - n + k] = (d >> (8 * k)) & 255;
      }
    for (const r of relocs)
      if (r.between) {
        r.addend = r.between[1].at - r.between[0].at;
        delete r.between;
      }
    return { bytes, relocs, crossing, near };
  }
}
