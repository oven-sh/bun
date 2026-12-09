// Made by tools/from-rust/cc.sh.
import { bitOf, bitsOf, bitsOf32, i64, int, load32, store32, store64, u64, wrapU64 } from "dough";
import { USIZE_MAX } from "../rust/core.ts";
import { kept } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { Buf } from "./own/buf.ts";
import { bytesOf32, bytesOf64, listed, zeros } from "../rust/buf.ts";
import { ADD, AND, A_FPR, BITS_256, BYTE_REG, BYTE_RM, B_MEMORY, B_NEAR, B_NUMBER, B_REGISTER, CODE } from "./constants.ts";
import { E0F, F32, FN_256, FN_512, FN_VEX, I32, I64, IMM16, IMM32, IMM8, K_IMM, K_MEM, K_REG } from "./constants-2.ts";
import { OR, P66, PF2, PF3, PLACED, RIP, STUBS, SUB } from "./constants-3.ts";
import { U8, V128, V256, V512, W, X64_RSP, XMM0, XOR } from "./constants-4.ts";
import { Arch } from "./records.ts";
import { Bound, Convention, Depends } from "./records-2.ts";
import { FnIr, Gen } from "./records-3.ts";
import { Ir, Link } from "./records-4.ts";
import { Op, Rules } from "./records-5.ts";
import { Tuning } from "./records-7.ts";
import { X64Generator } from "./records-8.ts";
import { BYTES_3D_O_20_VMOVUPS_20_25_1_2C_25_0 } from "./literals.ts";
import { BYTES__RM_20_VMOVUPS_20_25_1_2C_25_2 } from "./literals-2.ts";
import {
  MT_SIZE,
  RM_TABLE,
  WRITE_JUMP_WITH_ARGUMENT_TABLE,
  WRITE_STUB_TABLE,
  WRITE_WAY_INTO_COMPILER_TABLE,
  WRITE_WAY_INTO_COMPILER_TABLE_2,
} from "./tables.ts";
import { X64_LOADS, X64_STORES } from "./tables-2.ts";
import { WINDOWS, X64_SYSTEM_V } from "./tables-3.ts";
import { uVecAddU32 } from "./util.ts";
import { irResolve } from "./ir.ts";
import { patternsDescribedBy } from "./asm-pattern.ts";
import { isLeaf } from "./x64-2.ts";
import { putTogether } from "./x64-4.ts";
import { genFunction } from "./x64-6.ts";
import { targetConvention } from "./target.ts";
import { linkNoteDistance, linkWrite, readArray4 } from "./link.ts";
import { bump, linkLiteral } from "./link-2.ts";

export function rulesRegisterOf(rules: Rules, place: u32): u8 {
  "use inline";
  if (place < A_FPR) return rules.arguments_[place & 255];
  return XMM0 + (place & 255);
}

export function reg(r: u8): Op {
  "use inline";
  return new Op(K_REG, r, X64_RSP, 0, 0);
}

export function mem(base: u8, disp: i32): Op {
  "use inline";
  return new Op(K_MEM, base, X64_RSP, 0, disp);
}

export function imm(v: i32): Op {
  "use inline";
  return new Op(K_IMM, X64_RSP, X64_RSP, 0, v);
}

export function opUses(op: Op, r: u8): boolean {
  "use inline";
  return op.base === r || op.index === r;
}

export function opPlus(op: Op, d: i32): Op {
  return new Op(op.k, op.base, op.index, op.scale, op.disp + d);
}

export function bound(o: Op, ty: u8): Bound {
  return new Bound(
    o.k === K_REG ? B_REGISTER : o.k === K_IMM ? B_NUMBER : o.base === RIP ? B_NEAR : B_MEMORY,
    ty,
    o.base,
    o.index,
    o.index === X64_RSP ? 0 : o.scale + 1,
    o.base === RIP ? i64(0) : i64(o.disp),
  );
}

export function x64Wide(ty: u8): u8 {
  "use inline";
  if (ty === I64) return W;
  return 0;
}

export function fits32(v: i64): boolean {
  "use inline";
  return i64(int(v & 0xffffffffn) | 0) === v;
}

export function x64AluCode(op: u8): u8 {
  "use inline";
  switch (op) {
    case ADD: {
      return 0;
    }
    case OR: {
      return 1;
    }
    case AND: {
      return 4;
    }
    case SUB: {
      return 5;
    }
    case XOR: {
      return 6;
    }
    default: {
      return 7;
    }
  }
}

export function x64X64Sse(ty: u8): u32 {
  "use inline";
  return E0F | (ty === F32 ? PF3 : PF2);
}

/** For an instruction of SSE. */
export function prefixOfVex(opc: u32, rex: u8, r: u8): Bytes {
  "use cold";
  let readsDestination: boolean;
  switch (opc & 255) {
    case 42:
    case 81:
    case 82:
    case 83:
    case 84:
    case 85:
    case 86:
    case 87:
    case 88:
    case 89:
    case 90:
    case 91:
    case 92:
    case 93:
    case 94:
    case 95:
    case 118: {
      readsDestination = true;
      break;
    }
    default: {
      readsDestination = false;
    }
  }
  const source = readsDestination ? r & 15 : 0;
  const x = (opc >>> 16) & 255;
  let prefix: u8;
  switch (x) {
    case 0: {
      prefix = 0;
      break;
    }
    case 102: {
      prefix = 1;
      break;
    }
    case 243: {
      prefix = 2;
      break;
    }
    default: {
      prefix = 3;
    }
  }
  const length = bitOf((opc & BITS_256) !== 0);
  return listed([196, ((~rex & 255 & 7) << 5) | 1, ((rex & W) << 4) | ((source ^ 15) << 3) | (length << 2) | prefix]);
}

export function x64GeneratorDefault(): X64Generator {
  return new X64Generator([], [], [], [], [], 0, 0);
}

/** `jmp [slot]`, and what the slot leads to at first: `push g; jmp first_call`. */
export function x64WriteStub(l: Link, slot: u32, g: u32): u32 {
  const at = bump(l, STUBS, 16n, u64(Math.max(l.syms[g].align, 16)));
  const code = kept(WRITE_STUB_TABLE);
  code.set(bytesOf32((slot - (at + 6)) >>> 0), 2);
  code.set(bytesOf32(g), 7);
  code.set(bytesOf32((l.firstCall - (at + 16)) >>> 0), 12);
  linkWrite(l, at, code);
  linkWrite(l, slot, bytesOf64(l.base + u64(at) + 6n));
  return at;
}

/** `jmp [slot]` */
export function x64WriteJumpThrough(l: Link, area: usize, slot: u32): u32 {
  const at = bump(l, area, 8n, 8n);
  const jump: u64 = 9727n | wrapU64(u64((slot - (at + 6)) >>> 0) << 16n);
  linkWrite(l, at, bytesOf64(jump));
  linkNoteDistance(l, at + 2, Depends.Distance32, slot);
  return at;
}

/** Keeps the registers that System V leaves to the callee, and puts those for arguments ahead of the ones on the stack. */
export function writeBridgeFromWindows(l: Link, slot: u32, align: u32): u32 {
  const moveVectors = (opcode: u8): Gc<u8[]> => {
    const all: Gc<u8[]> = [];
    for (let part = 0; part < 10; part++) {
      const register = part + 6;
      const place = part * 16;
      const all2: u8[] = [64 | ((register >> 3) << 2), 15, opcode, 132 | ((register & 7) << 3), 36, place, 0, 0, 0];
      for (const item of all2) {
        all.push(item);
      }
    }
    return all;
  };
  const code = Buf.ofText("H\x89L$\bH\x89T$\u0010L\x89D$\u0018L\x89L$ ");
  code.addText("UH\x89\xe5VWH\x81\xec\xa0\u0000\u0000\u0000");
  const all = moveVectors(41);
  for (const item of all) {
    code.push(item);
  }
  code.addText("\xff\u0015\u0000\u0000\u0000\u0000");
  const behindCall = code.length >>> 0;
  const all2 = moveVectors(40);
  for (const item of all2) {
    code.push(item);
  }
  code.addText("H\x81\xc4\xa0\u0000\u0000\u0000_^]\xc3");
  const at = bump(l, CODE, u64(code.length), u64(Math.max(align, 16)));
  linkWrite(l, at, code.bytes());
  const distance = (slot - (at + behindCall)) >>> 0;
  linkWrite(l, at + behindCall - 4, bytesOf32(distance));
  linkNoteDistance(l, at + behindCall - 4, Depends.Distance32, slot);
  return at;
}

/** `lea rdi, argument; jmp [slot]` */
export function x64WriteJumpWithArgument(l: Link, argument: u32, slot: u32): u32 {
  const at = bump(l, CODE, 8n, 8n);
  linkWrite(l, at, WRITE_JUMP_WITH_ARGUMENT_TABLE);
  linkWrite(l, at + 4, bytesOf32((argument - (at + 8)) >>> 0));
  linkNoteDistance(l, at + 4, Depends.Distance32, argument);
  x64WriteJumpThrough(l, CODE, slot);
  return at;
}

/** `lea r11, base; jmp [word]` */
export function x64WriteWayIntoCompiler(l: Link, word: u32): u32 {
  const at = bump(l, STUBS, 16n, 16n);
  linkWrite(l, at, WRITE_WAY_INTO_COMPILER_TABLE);
  linkWrite(l, at + 3, bytesOf32((0 - (at + 7)) >>> 0));
  linkWrite(l, at + 7, WRITE_WAY_INTO_COMPILER_TABLE_2);
  linkWrite(l, at + 9, bytesOf32((word - (at + 13)) >>> 0));
  return at;
}

/** Fills in a chain of displacements, each of which holds the place of the next. */
export function x64Patch(l: Link, at: u32, target: u32): void {
  while (at > 1) {
    const next = load32(readArray4(l, at), 0);
    linkWrite(l, at, bytesOf32((target - (at + 4)) >>> 0));
    linkNoteDistance(l, at, Depends.Distance32, target);
    at = next;
  }
}

export function x64GeneratorPlaceConstants(x64Generator: X64Generator, l: Link): void {
  const masks: Bytes = zeros(80);
  masks.set(bytesOf32(0x80000000));
  masks.set(bytesOf64(0x8000000000000000n), 16);
  masks.set(bytesOf32(0x7fffffff), 32);
  masks.set(bytesOf64(0x7fffffffffffffffn), 48);
  masks.set(bytesOf32(bitsOf32(Math.fround(9223372036854776000))), 64);
  masks.set(bytesOf32(bitsOf32(Math.fround(18446744073709552000))), 68);
  masks.set(bytesOf64(bitsOf(9223372036854776000)), 72);
  x64Generator.masks = linkLiteral(l, masks, 16n);
}

export function x64GeneratorGenerate(x64Generator: X64Generator, ir: Ir, f: FnIr, link: Link, tuning: Tuning): void {
  x64Generator.exit = uVecAddU32(ir.alias, 0);
  ir.back.push(0);
  const x = targetConvention(link.target);
  const rules = x === Convention.WindowsX64 ? WINDOWS : X64_SYSTEM_V;
  const old = link.pieces[CODE].bytes;
  link.pieces[CODE].bytes = new Buf();
  const x2 = link.pieces[CODE].at;
  const x4: Gc<[u32, u32][]> = [];
  const x5: Gc<[u32, u32, u32, u32][]> = [];
  const x6 = (f.flags & FN_VEX) !== 0;
  const x7 = bitOf((f.flags & FN_VEX) !== 0) * (f.flags & (FN_256 | FN_512));
  const x3 = f.flags & (FN_256 | FN_512);
  const x8 = x3 === 0 ? 0 : x3 === FN_256 ? V256 : V512;
  const x9 = ((Math.max(f.out, rules.bytesOfHome) | 0) + 15) & -16;
  const x10: Bytes = zeros(7);
  const x11 = x64Generator.exit;
  const x12 = f.func;
  const old2 = x64Generator.labels;
  x64Generator.labels = [];
  const old3 = x64Generator.order;
  x64Generator.order = [];
  const old4 = x64Generator.tables;
  x64Generator.tables = [];
  const old5 = x64Generator.addresses;
  x64Generator.addresses = [];
  const old6 = x64Generator.cold;
  x64Generator.cold = [];
  const g = new Gen(
    0,
    old,
    x2,
    ir.nodes,
    ir.vars,
    ir.scopes,
    ir.extra,
    ir.alias,
    link,
    tuning,
    rules,
    0n,
    0n,
    0,
    false,
    false,
    x6,
    x8,
    x7,
    USIZE_MAX,
    0,
    0,
    0,
    x9,
    0,
    x10,
    0n,
    false,
    x11,
    0,
    x12,
    old2,
    old3,
    old4,
    old5,
    old6,
    x4,
    x5,
    x64Generator.masks,
  );
  genFunction(g, ir.stmts, 0, f.stmt1, ir.back, f);
  g.link.pieces[CODE].bytes = g.code;
  x64Generator.labels = g.labels;
  x64Generator.order = g.order;
  x64Generator.tables = g.tables;
  x64Generator.addresses = g.addresses;
  x64Generator.cold = g.cold;
}

export function x64GeneratorPlaceOf(x64Generator: X64Generator, ir: Ir, l: u32): u32 {
  return x64Generator.labels[irResolve(ir.alias, l === 0 ? x64Generator.exit : l)] & ~PLACED;
}

export function target(gen: Gen, l: u32): u32 {
  return gen.labels[genResolve(gen, l)] & ~PLACED;
}

export function grow(gen: Gen): void {
  "use cold";
  gen.code.resize(gen.pc + 0x4000, 0);
}

export function b(gen: Gen, v: u8): void {
  "use inline";
  if (gen.pc + 1 > gen.code.length) grow(gen);
  const from = gen.pc;
  gen.code.room[from] = v;
  gen.pc++;
}

export function bytes(gen: Gen, v: u64, n: usize): void {
  "use inline";
  if (gen.pc + 8 > gen.code.length) grow(gen);
  store64(gen.code.room, gen.pc, v);
  gen.pc += n;
}

export function genHere(gen: Gen): u32 {
  "use inline";
  return (gen.origin + (gen.pc >>> 0)) >>> 0;
}

export function setWord(gen: Gen, at: u32, v: u32): void {
  const at6 = at - gen.origin;
  store32(gen.code.room, at6, v);
}

export function genPatch(gen: Gen, at: u32, target: u32): void {
  "use inline";
  while (at > 1) {
    const at6 = at - gen.origin;
    const word: Bytes = gen.code.room.subarray(at6, at6 + 4);
    const next = load32(word, 0);
    store32(word, 0, (target - (at + 4)) >>> 0);
    at = next;
  }
}

export function rr(gen: Gen, opc: u8, w: u8, r: u8, rm: u8): void {
  "use inline";
  const rex = w | ((r >> 1) & 4) | ((rm >> 3) & 1);
  const v: u64 = u64(64 | rex) | wrapU64(u64(opc) << 8n) | wrapU64(u64(192 | ((r & 7) << 3) | (rm & 7)) << 16n);
  if (rex !== 0) {
    bytes(gen, v, 3);
    return;
  }
  bytes(gen, v >> 8n, 2);
}

export function genNoteDistance(gen: Gen, at: u32, to: Op): void {
  "use inline";
  if (gen.link.memory === null && to.disp !== 0) {
    gen.distances.push([at, to.disp >>> 0]);
    return;
  }
}

export function rm(gen: Gen, opc: u32, w: u8, r: u8, o: Op): void {
  "use noinline";
  const here = genHere(gen);
  const takesVex = (gen.avoidsSse | (opc & BITS_256)) >>> 0;
  if (gen.pc + 16 > gen.code.length) grow(gen);
  const code: Bytes = gen.code.room.subarray(gen.pc, gen.pc + 16);
  const prefix = (opc >>> 16) & 255;
  code[0] = prefix;
  let p: usize = bitOf(prefix !== 0);
  const rex = w | ((r >> 1) & 4) | ((o.index >> 2) & 2) | ((o.base >> 3) & 1);
  const force = ((opc & BYTE_REG) !== 0 && r >= 4) || ((opc & BYTE_RM) !== 0 && o.k === K_REG && o.base >= 4);
  code[p] = 64 | rex;
  p += bitOf(rex !== 0 || force);
  code[p] = 15;
  p += bitOf((opc & 65280) !== 0);
  if (
    takesVex !== 0 &&
    (opc & 65280) !== 0 &&
    ((opc & 255) === 16 || (opc & 255) === 17 || ((opc & 255) >= 40 && (opc & 255) <= 47) || ((opc & 255) >= 80 && (opc & 255) <= 127))
  ) {
    code.set(prefixOfVex(opc, rex, r));
    p = 3;
  }
  code[p] = opc & 255;
  p++;
  const r2 = (r & 7) << 3;
  if (o.k === K_REG) {
    code[p] = 192 | r2 | (o.base & 7);
    gen.pc += p + 1;
    return;
  }
  if (o.base === RIP) {
    code[p] = 5 | r2;
    const end = (here + ((p >>> 0) + 5 + (opc >>> 28))) >>> 0;
    const at9 = p + 1;
    store32(code, at9, ((o.disp >>> 0) - end) >>> 0);
    gen.pc += p + 5;
    genNoteDistance(gen, here + (p >>> 0) + 1, o);
    return;
  }
  const n = o.disp === 0 && (o.base & 7) !== 5 ? 0 : (o.disp << 24) >> 24 === o.disp ? 1 : 4;
  const mode = RM_TABLE[n];
  if (o.index === X64_RSP && (o.base & 7) !== 4) {
    code[p] = mode | r2 | (o.base & 7);
    p++;
  } else {
    code[p] = mode | r2 | 4;
    code[p + 1] = ((o.scale << 6) & 255) | ((o.index & 7) << 3) | (o.base & 7);
    p += 2;
  }
  store32(code, p, o.disp >>> 0);
  gen.pc += p + n;
}

export function mov(gen: Gen, ty: u8, d: u8, s: u8): void {
  "use inline";
  if (ty <= I64) {
    rr(gen, 139, x64Wide(ty), d, s);
    return;
  }
  if (ty <= V128) {
    rm(gen, E0F | 40, 0, d, reg(s));
    return;
  }
  genLoad(gen, ty, d, reg(s));
}

export function move512Bits(gen: Gen, description: Bytes, r: u8, o: Op): void {
  "use cold";
  const pattern: u32 | null = patternsDescribedBy(gen.link.patterns, description, Arch.X64);
  const bound2 = bound(reg(r), V512);
  const bound3 = bound(o, V512);
  const all: Bound[] = [bound2, bound3];
  putTogether(gen, pattern!, all, 0, 2, o);
}

export function movImm(gen: Gen, d: u8, v: i64, ty: u8, keepFlags: boolean): void {
  if (v === 0n && !keepFlags) {
    rr(gen, 49, 0, d, d);
    return;
  }
  if (ty === I32 || i64(int(v & 0xffffffffn)) === v) {
    if (d >= 8) b(gen, 65);
    bytes(gen, u64(184 | (d & 7)) | wrapU64(u64(int(v & 0xffffffffn)) << 8n), 5);
    return;
  }
  if (fits32(v)) {
    rr(gen, 199, W, 0, d);
    bytes(gen, wrapU64(v), 4);
    return;
  }
  bytes(gen, u64(72 | (d >> 3)) | wrapU64(u64(184 | (d & 7)) << 8n), 2);
  bytes(gen, wrapU64(v), 8);
}

export function genLoad(gen: Gen, mt: u8, d: u8, m: Op): void {
  "use inline";
  if (mt === V512) {
    move512Bits(gen, BYTES_3D_O_20_VMOVUPS_20_25_1_2C_25_0, d, m);
    return;
  }
  rm(gen, X64_LOADS[mt], x64Wide(mt), d, m);
}

export function genStore(gen: Gen, mt: u8, m: Op, v: Op): void {
  if (mt === V512) {
    move512Bits(gen, BYTES__RM_20_VMOVUPS_20_25_1_2C_25_2, v.base, m);
    return;
  }
  if (v.k !== K_IMM) {
    rm(gen, X64_STORES[mt], x64Wide(mt), v.base, m);
    return;
  }
  const n = Math.min(MT_SIZE[mt], 4);
  rm(gen, [198 | IMM8, P66 | 199 | IMM16, 0, 199 | IMM32][n - 1], MT_SIZE[mt] === 8 ? W : 0, 0, m);
  bytes(gen, u64(v.disp >>> 0), n);
}

export function loadOp(gen: Gen, ty: u8, d: u8, o: Op): void {
  if (o.k === K_REG) {
    if (o.base !== d) {
      mov(gen, ty, d, o.base);
      return;
    }
    return;
  }
  if (o.k === K_MEM) {
    genLoad(gen, ty, d, o);
    return;
  }
  movImm(gen, d, i64(o.disp), ty, true);
}

/** `d op= s`, where at most one of them is in memory. */
export function alu(gen: Gen, code: u8, mt: u8, d: Op, s: Op): void {
  const w = x64Wide(mt);
  if (s.k === K_IMM) {
    const small = (s.disp << 24) >> 24 === s.disp;
    if (mt <= U8) {
      rm(gen, 128 | BYTE_RM | IMM8, 0, code, d);
      b(gen, s.disp & 255);
      return;
    }
    if (small) {
      rm(gen, 131 | IMM8 | (mt < I32 ? P66 : 0), w, code, d);
      b(gen, s.disp & 255);
      return;
    }
    if (mt < I32) {
      rm(gen, 129 | P66 | IMM16, 0, code, d);
      bytes(gen, wrapU64(i64(s.disp)), 2);
      return;
    }
    rm(gen, 129 | IMM32, w, code, d);
    bytes(gen, u64(s.disp >>> 0), 4);
    return;
  }
  if (d.k === K_REG) {
    if (s.k === K_REG) {
      rr(gen, ((code << 3) & 255) | 1, w, s.base, d.base);
      return;
    }
    rm(gen, ((code << 3) & 255) | 3, w, d.base, s);
    return;
  }
  rm(gen, ((code << 3) & 255) | (mt <= U8 ? BYTE_REG : mt < I32 ? P66 | 1 : 1), w, s.base, d);
}

export function lea(gen: Gen, w: u8, d: u8, m: Op): void {
  rm(gen, 141, w, d, m);
}

export function shiftImm(gen: Gen, code: u8, ty: u8, d: u8, n: u8): void {
  rr(gen, 193, x64Wide(ty), code, d);
  b(gen, n);
}

export function genResolve(gen: Gen, l: u32): u32 {
  "use inline";
  return irResolve(gen.alias, l);
}

/** 16: always. */
export function genJump(gen: Gen, cc: u8, l: u32): void {
  const l2 = genResolve(gen, l);
  const state = gen.labels[l2];
  if ((state & PLACED) !== 0) {
    const d = ((state & ~PLACED) - genHere(gen)) | 0;
    if (d >= -126) {
      bytes(gen, (cc === 16 ? 235n : 112n | u64(cc)) | wrapU64(u64((d - 2) & 255) << 8n), 2);
      return;
    }
    if (cc === 16) {
      bytes(gen, 233n | wrapU64(u64((d - 5) >>> 0) << 8n), 5);
      return;
    }
    bytes(gen, 32783n | wrapU64(u64(cc) << 8n) | wrapU64(u64((d - 6) >>> 0) << 16n), 6);
    return;
  }
  if (cc === 16) {
    bytes(gen, 233n | wrapU64(u64(state) << 8n), 5);
  } else {
    bytes(gen, 32783n | wrapU64(u64(cc) << 8n) | wrapU64(u64(state) << 16n), 6);
  }
  gen.labels[l2] = genHere(gen) - 4;
}

export function genPlace(gen: Gen, l: u32): void {
  const here = genHere(gen);
  genPatch(gen, gen.labels[l], here);
  gen.labels[l] = (here | PLACED) >>> 0;
  gen.flagsPc = USIZE_MAX;
}

export function short(gen: Gen, cc: u8): usize {
  bytes(gen, cc === 16 ? 235n : 112n | u64(cc), 2);
  return gen.pc;
}

export function land(gen: Gen, from: usize): void {
  gen.code.room[from - 1] = (gen.pc - from) & 255;
  gen.flagsPc = USIZE_MAX;
}

/** The code of a tree may have any length. */
export function jumpOver(gen: Gen, cc: u8, n: u32): usize {
  if (isLeaf(gen.nodes[n])) return short(gen, cc);
  if (cc === 16) {
    bytes(gen, 233n, 5);
  } else {
    bytes(gen, 32783n | wrapU64(u64(cc) << 8n), 6);
  }
  return gen.pc;
}
