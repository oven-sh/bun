use crate::ir::*;
use crate::link::*;
use crate::program::Tuning;
use crate::util::*;

const RAX: u8 = 0;
const RCX: u8 = 1;
const RDX: u8 = 2;
const RBX: u8 = 3;
const RSP: u8 = 4;
const RBP: u8 = 5;
const RSI: u8 = 6;
const RDI: u8 = 7;
const R11: u8 = 11;
const XMM0: u8 = 16;
const XMM15: u8 = 31;
const RIP: u8 = 37;
const ST0: u8 = 40;
const NONE: u8 = 48;
const W: u8 = 8;
const GPR_TEMPS: u64 = 0x07c7;
const FPR_TEMPS: u64 = 0x7fff_0000;
const CALLEE: [u8; 5] = [RBX, 12, 13, 14, 15];
const ARGS: [u8; 6] = [RDI, RSI, RDX, RCX, 8, 9];
const PLACED: u32 = 1 << 31;
static CC: [u8; 10] = [4, 5, 12, 13, 14, 15, 2, 3, 6, 7];

const K_REG: u8 = 0;
const K_MEM: u8 = 1;
const K_IMM: u8 = 2;
#[repr(C)]
struct Ops(Op, Op);
/// An address and a value.
#[repr(C)]
struct Access {
    m: Op,
    v: Op,
}
#[derive(Copy, Clone)]
#[repr(C, align(8))]
struct Op {
    k: u8,
    base: u8,
    index: u8,
    scale: u8,
    disp: i32,
}
#[inline(always)]
fn reg(r: u8) -> Op {
    Op {
        k: K_REG,
        base: r,
        index: RSP,
        scale: 0,
        disp: 0,
    }
}
#[inline(always)]
fn mem(base: u8, disp: i32) -> Op {
    Op {
        k: K_MEM,
        base,
        index: RSP,
        scale: 0,
        disp,
    }
}
#[inline(always)]
fn imm(v: i32) -> Op {
    Op {
        k: K_IMM,
        base: RSP,
        index: RSP,
        scale: 0,
        disp: v,
    }
}
impl Op {
    #[inline(always)]
    fn uses(self, r: u8) -> bool {
        self.base == r || self.index == r
    }
    fn plus(self, d: i32) -> Op {
        Op {
            disp: self.disp + d,
            ..self
        }
    }
}
#[inline(always)]
fn wide(ty: u8) -> u8 {
    if ty == I64 { W } else { 0 }
}
#[inline(always)]
fn fits32(v: i64) -> bool {
    v as i32 as i64 == v
}
// Opcode, escape << 8, prefix << 16, then: byte register in reg, byte register in r/m, bytes of immediate.
const E0F: u32 = 0x0f << 8;
const P66: u32 = 0x66 << 16;
const PF2: u32 = 0xf2 << 16;
const PF3: u32 = 0xf3 << 16;
const BYTE_REG: u32 = 1 << 24;
const BYTE_RM: u32 = 2 << 24;
const IMM8: u32 = 1 << 28;
const IMM16: u32 = 2 << 28;
const IMM32: u32 = 4 << 28;
static LOADS: [u32; 8] = [
    E0F | 0xbe | BYTE_RM,
    E0F | 0xb6 | BYTE_RM,
    E0F | 0xbf,
    E0F | 0xb7,
    0x8b,
    0x8b,
    PF3 | E0F | 0x10,
    PF2 | E0F | 0x10,
];
static STORES: [u32; 8] = [
    0x88 | BYTE_REG,
    0x88 | BYTE_REG,
    P66 | 0x89,
    P66 | 0x89,
    0x89,
    0x89,
    PF3 | E0F | 0x11,
    PF2 | E0F | 0x11,
];
#[inline(always)]
fn alu_code(op: u8) -> u8 {
    match op {
        ADD => 0,
        OR => 1,
        AND => 4,
        SUB => 5,
        XOR => 6,
        _ => 7,
    }
}
#[inline(always)]
fn sse(ty: u8) -> u32 {
    E0F | if ty == F32 { PF3 } else { PF2 }
}

/// What stays from one function to the next.
#[derive(Default)]
pub(crate) struct Generator {
    labels: UVec<u32>,
    order: UVec<u64>,
    tables: UVec<[u32; 5]>,
    addresses: UVec<[u32; 2]>,
    cold: UVec<[u32; 2]>,
    exit: u32,
    masks: u32,
}

struct Gen<'a> {
    pc: usize,
    code: Vec<u8>,
    /// Where `code` lies.
    origin: u32,
    nodes: &'a [Node],
    vars: &'a mut UVec<Var>,
    scopes: &'a mut UVec<Scope>,
    extra: &'a UVec<u32>,
    alias: &'a UVec<u32>,
    link: &'a mut Link,
    tuning: &'a Tuning,
    free: u64,
    pool: u64,
    fp: u8,
    live: bool,
    failed: bool,
    flags_pc: usize,
    flags_reg: u8,
    spill: i32,
    spill_max: i32,
    out: i32,
    saved: u32,
    pushed: [u8; 5],
    exit: u32,
    counter: u32,
    func: u32,
    labels: UVec<u32>,
    order: UVec<u64>,
    tables: UVec<[u32; 5]>,
    addresses: UVec<[u32; 2]>,
    cold: UVec<[u32; 2]>,
    masks: u32,
}

impl Generator {
    pub(crate) fn place_constants(&mut self, l: &mut Link) {
        let mut masks = [0u8; 80];
        masks[..4].copy_from_slice(&0x8000_0000u32.to_le_bytes());
        masks[16..24].copy_from_slice(&(1u64 << 63).to_le_bytes());
        masks[32..36].copy_from_slice(&0x7fff_ffffu32.to_le_bytes());
        masks[48..56].copy_from_slice(&(u64::MAX >> 1).to_le_bytes());
        masks[64..68].copy_from_slice(&9223372036854775808f32.to_le_bytes());
        masks[68..72].copy_from_slice(&18446744073709551616f32.to_le_bytes());
        masks[72..80].copy_from_slice(&9223372036854775808f64.to_le_bytes());
        self.masks = l.literal(&masks, 16);
    }
    pub(crate) fn generate(&mut self, ir: &mut Ir, f: &FnIr, link: &mut Link, tuning: &Tuning) {
        use core::mem::take;
        self.exit = ir.alias.add(0);
        ir.back.push(0);
        let mut g = Gen {
            pc: 0,
            code: take(&mut link.pieces[CODE].bytes),
            origin: link.pieces[CODE].at,
            nodes: ir.nodes.all(),
            vars: &mut ir.vars,
            scopes: &mut ir.scopes,
            extra: &ir.extra,
            alias: &ir.alias,
            link,
            tuning,
            free: 0,
            pool: 0,
            fp: 0,
            live: false,
            failed: false,
            flags_pc: usize::MAX,
            flags_reg: 0,
            spill: 0,
            spill_max: 0,
            out: (f.out as i32 + 15) & !15,
            saved: 0,
            pushed: [0; 5],
            exit: self.exit,
            counter: 0,
            func: f.func,
            labels: take(&mut self.labels),
            order: take(&mut self.order),
            tables: take(&mut self.tables),
            addresses: take(&mut self.addresses),
            cold: take(&mut self.cold),
            masks: self.masks,
        };
        g.function(ir.stmts.slice(0, f.stmt1), &ir.back, f);
        g.link.pieces[CODE].bytes = g.code;
        (self.labels, self.order, self.tables) = (g.labels, g.order, g.tables);
        (self.addresses, self.cold) = (g.addresses, g.cold);
        link.note_code_of(f.func);
    }
    /// Where a label of the function that has just been compiled lies. Zero stands for its end.
    pub(crate) fn place_of(&self, ir: &Ir, l: u32) -> u32 {
        let mut l = if l == 0 { self.exit } else { l };
        while ir.alias[l] != 0 {
            l = ir.alias[l];
        }
        self.labels[l] & !PLACED
    }
}

impl<'a> Gen<'a> {
    fn target(&self, l: u32) -> u32 {
        self.labels[self.resolve(l)] & !PLACED
    }
    // ---- encoding
    #[cold]
    #[inline(never)]
    fn grow(&mut self) {
        self.code.resize(self.pc + (1 << 14), 0);
    }
    #[inline(always)]
    fn room<const N: usize>(&mut self) -> &mut [u8; N] {
        if self.pc + N > self.code.len() {
            self.grow();
        }
        chunk_mut(&mut self.code, self.pc)
    }
    #[inline(always)]
    fn b(&mut self, v: u8) {
        *self.room() = [v];
        self.pc += 1;
    }
    #[inline(always)]
    fn bytes(&mut self, v: u64, n: usize) {
        *self.room() = v.to_le_bytes();
        self.pc += n;
    }
    #[inline(always)]
    fn here(&self) -> u32 {
        self.origin.wrapping_add(self.pc as u32)
    }
    fn set_word(&mut self, at: u32, v: u32) {
        *chunk_mut(&mut self.code, (at - self.origin) as usize) = v.to_le_bytes();
    }
    #[inline(always)]
    fn patch(&mut self, mut at: u32, target: u32) {
        while at > 1 {
            let word = chunk_mut(&mut self.code, (at - self.origin) as usize);
            let next = u32::from_le_bytes(*word);
            *word = target.wrapping_sub(at + 4).to_le_bytes();
            at = next;
        }
    }
    #[inline(always)]
    fn rr(&mut self, opc: u8, w: u8, r: u8, rm: u8) {
        let rex = w | (r >> 1 & 4) | (rm >> 3 & 1);
        let v =
            (0x40 | rex) as u64 | (opc as u64) << 8 | ((0xc0 | (r & 7) << 3 | rm & 7) as u64) << 16;
        if rex != 0 {
            self.bytes(v, 3)
        } else {
            self.bytes(v >> 8, 2)
        }
    }
    #[inline(never)]
    fn rm(&mut self, opc: u32, w: u8, r: u8, o: Op) {
        let here = self.here();
        let code = self.room::<16>();
        let prefix = (opc >> 16) as u8;
        code[0] = prefix;
        let mut p = (prefix != 0) as usize;
        let rex = w | (r >> 1 & 4) | (o.index >> 2 & 2) | (o.base >> 3 & 1);
        let force =
            (opc & BYTE_REG != 0 && r >= 4) || (opc & BYTE_RM != 0 && o.k == K_REG && o.base >= 4);
        code[p] = 0x40 | rex;
        p += (rex != 0 || force) as usize;
        code[p] = 0x0f;
        p += (opc & 0xff00 != 0) as usize;
        code[p] = opc as u8;
        p += 1;
        let r = (r & 7) << 3;
        if o.k == K_REG {
            code[p] = 0xc0 | r | o.base & 7;
            self.pc += p + 1;
            return;
        }
        if o.base == RIP {
            code[p] = 5 | r;
            let end = here.wrapping_add(p as u32 + 5 + (opc >> 28));
            *chunk_mut(code, p + 1) = (o.disp as u32).wrapping_sub(end).to_le_bytes();
            self.pc += p + 5;
            return;
        }
        let n = if o.disp == 0 && o.base & 7 != 5 {
            0
        } else if o.disp as i8 as i32 == o.disp {
            1
        } else {
            4
        };
        let mode = [0, 0x40, 0, 0, 0x80][n];
        if o.index == RSP && o.base & 7 != 4 {
            code[p] = mode | r | o.base & 7;
            p += 1;
        } else {
            code[p] = mode | r | 4;
            code[p + 1] = o.scale << 6 | (o.index & 7) << 3 | o.base & 7;
            p += 2;
        }
        *chunk_mut(code, p) = o.disp.to_le_bytes();
        self.pc += p + n;
    }
    #[inline(always)]
    fn mov(&mut self, ty: u8, d: u8, s: u8) {
        if ty <= I64 {
            self.rr(0x8b, wide(ty), d, s)
        } else {
            self.rm(E0F | 0x28, 0, d, reg(s))
        }
    }
    fn mov_imm(&mut self, d: u8, v: i64, ty: u8, keep_flags: bool) {
        if v == 0 && !keep_flags {
            self.rr(0x31, 0, d, d);
        } else if ty == I32 || v as u32 as i64 == v {
            if d >= 8 {
                self.b(0x41);
            }
            self.bytes((0xb8 | d & 7) as u64 | (v as u32 as u64) << 8, 5);
        } else if fits32(v) {
            self.rr(0xc7, W, 0, d);
            self.bytes(v as u64, 4);
        } else {
            self.bytes((0x48 | d >> 3) as u64 | ((0xb8 | d & 7) as u64) << 8, 2);
            self.bytes(v as u64, 8);
        }
    }
    #[inline(always)]
    fn load(&mut self, mt: u8, d: u8, m: Op) {
        self.rm(LOADS[mt as usize], wide(mt), d, m);
    }
    fn store(&mut self, mt: u8, m: Op, v: Op) {
        if v.k != K_IMM {
            return self.rm(STORES[mt as usize], wide(mt), v.base, m);
        }
        let n = MT_SIZE[mt as usize].min(4);
        self.rm(
            [0xc6 | IMM8, P66 | 0xc7 | IMM16, 0, 0xc7 | IMM32][n as usize - 1],
            if MT_SIZE[mt as usize] == 8 { W } else { 0 },
            0,
            m,
        );
        self.bytes(v.disp as u32 as u64, n as usize);
    }
    fn load_op(&mut self, ty: u8, d: u8, o: Op) {
        match o.k {
            K_REG => {
                if o.base != d {
                    self.mov(ty, d, o.base)
                }
            }
            K_MEM => self.load(ty, d, o),
            _ => self.mov_imm(d, o.disp as i64, ty, true),
        }
    }
    /// `d op= s`, where at most one of them is in memory.
    fn alu(&mut self, code: u8, mt: u8, d: Op, s: Op) {
        let w = wide(mt);
        if s.k == K_IMM {
            let small = s.disp as i8 as i32 == s.disp;
            if mt <= U8 {
                self.rm(0x80 | BYTE_RM | IMM8, 0, code, d);
                self.b(s.disp as u8);
            } else if small {
                self.rm(0x83 | IMM8 | if mt < I32 { P66 } else { 0 }, w, code, d);
                self.b(s.disp as u8);
            } else if mt < I32 {
                self.rm(0x81 | P66 | IMM16, 0, code, d);
                self.bytes(s.disp as u64, 2);
            } else {
                self.rm(0x81 | IMM32, w, code, d);
                self.bytes(s.disp as u32 as u64, 4);
            }
        } else if d.k == K_REG {
            if s.k == K_REG {
                self.rr(code << 3 | 1, w, s.base, d.base)
            } else {
                self.rm((code << 3 | 3) as u32, w, d.base, s)
            }
        } else {
            self.rm(
                (code << 3) as u32
                    | if mt <= U8 {
                        BYTE_REG
                    } else if mt < I32 {
                        P66 | 1
                    } else {
                        1
                    },
                w,
                s.base,
                d,
            );
        }
    }
    fn lea(&mut self, w: u8, d: u8, m: Op) {
        self.rm(0x8d, w, d, m);
    }
    fn shift_imm(&mut self, code: u8, ty: u8, d: u8, n: u8) {
        self.rr(0xc1, wide(ty), code, d);
        self.b(n);
    }
    #[inline(always)]
    fn resolve(&self, mut l: u32) -> u32 {
        while self.alias[l] != 0 {
            l = self.alias[l];
        }
        l
    }
    /// 16: always.
    fn jump(&mut self, cc: u8, l: u32) {
        let l = self.resolve(l);
        let state = self.labels[l];
        if state & PLACED != 0 {
            let d = (state & !PLACED).wrapping_sub(self.here()) as i32;
            if d >= -126 {
                return self.bytes(
                    if cc == 16 { 0xeb } else { 0x70 | cc as u64 } | ((d - 2) as u8 as u64) << 8,
                    2,
                );
            }
            return if cc == 16 {
                self.bytes(0xe9 | ((d - 5) as u32 as u64) << 8, 5)
            } else {
                self.bytes(0x800f | (cc as u64) << 8 | ((d - 6) as u32 as u64) << 16, 6)
            };
        }
        if cc == 16 {
            self.bytes(0xe9 | (state as u64) << 8, 5)
        } else {
            self.bytes(0x800f | (cc as u64) << 8 | (state as u64) << 16, 6)
        }
        self.labels[l] = self.here() - 4;
    }
    fn place(&mut self, l: u32) {
        let here = self.here();
        self.patch(self.labels[l], here);
        self.labels[l] = here | PLACED;
        self.flags_pc = usize::MAX;
    }
    fn short(&mut self, cc: u8) -> usize {
        self.bytes(if cc == 16 { 0xeb } else { 0x70 | cc as u64 }, 2);
        self.pc
    }
    fn land(&mut self, from: usize) {
        self.code[from - 1] = (self.pc - from) as u8;
        self.flags_pc = usize::MAX;
    }
    /// The code of a tree may have any length.
    fn jump_over(&mut self, cc: u8, n: u32) -> usize {
        if Self::is_leaf(self.n(n)) {
            return self.short(cc);
        }
        if cc == 16 {
            self.bytes(0xe9, 5)
        } else {
            self.bytes(0x800f | (cc as u64) << 8, 6)
        }
        self.pc
    }
    fn land_behind(&mut self, n: u32, from: usize) {
        if Self::is_leaf(self.n(n)) {
            return self.land(from);
        }
        self.patch(self.origin + from as u32 - 4, self.here());
        self.flags_pc = usize::MAX;
    }

    // ---- registers
    #[inline(always)]
    fn n(&self, n: u32) -> &'a Node {
        &self.nodes[n as usize]
    }
    #[inline(always)]
    fn var(&self, v: u32) -> &Var {
        &self.vars[v]
    }
    #[inline(always)]
    fn x(&self, i: u32) -> u32 {
        self.extra[i]
    }
    #[inline(always)]
    fn is_temp(&self, r: u8) -> bool {
        self.pool >> r & 1 != 0
    }
    #[inline(always)]
    fn is_free(&self, r: u8) -> bool {
        self.free >> r & 1 != 0
    }
    #[inline(always)]
    fn take(&mut self, r: u8) {
        self.free &= !(1 << r);
    }
    #[inline(always)]
    fn release(&mut self, o: Op) {
        self.free |= (1 << o.base | 1 << o.index) & self.pool;
    }
    #[inline(always)]
    fn spare(&self, ty: u8) -> u32 {
        (self.free & if ty <= I64 { 0xffff } else { 0xffff_0000 }).count_ones()
    }
    #[cold]
    fn out_of_registers(&mut self) -> u8 {
        let name = lossy(self.link.name(self.func));
        self.link
            .fail(format!("internal error: out of registers in \"{name}\""));
        RAX
    }
    #[inline(always)]
    fn alloc(&mut self, ty: u8) -> u8 {
        let m = self.free & if ty <= I64 { 0xffff } else { 0xffff_0000 };
        if m == 0 {
            return self.out_of_registers();
        }
        // The count of a shift and the halves of a division want particular registers, which are handed out last.
        let rest = m & !6;
        let r = if rest != 0 {
            rest
        } else {
            m & m.wrapping_sub(1) | ((m == 2) as u64 * 2) | (m & 4)
        }
        .trailing_zeros() as u8;
        self.take(r);
        r
    }
    /// The register for a result: the one asked for if that can be had.
    #[inline(always)]
    fn dst(&mut self, ty: u8, hint: u8) -> u8 {
        if self.is_free(hint) {
            self.take(hint);
            hint
        } else if hint != NONE && !self.is_temp(hint) {
            hint
        } else {
            self.alloc(ty)
        }
    }
    fn slot(&mut self, size: i32) -> Op {
        self.spill += size;
        self.spill_max = self.spill_max.max(self.spill);
        if self.fp == RSP && self.spill > 128 {
            self.failed = true;
        }
        mem(self.fp, -self.spill)
    }
    fn spill_reg(&mut self, ty: u8, r: u8) -> Op {
        if ty == F80 {
            let s = self.slot(16);
            self.rm(0xdb, 0, 7, s);
            return s;
        }
        let s = self.slot(8);
        self.store(ty, s, reg(r));
        self.release(reg(r));
        s
    }
    /// Whether nothing may be kept in a register while `d` is evaluated.
    #[inline(always)]
    fn crowds(&self, d: &Node) -> bool {
        d.fl & F_CALL != 0
            || (d.fl >= 0x10
                && ((self.free & 0xffff).count_ones() < (d.need() as u32 + 1).min(3)
                    || (self.free >> 16).count_ones() < 3))
    }
    #[inline(always)]
    fn is_leaf(d: &Node) -> bool {
        d.op <= VAR
    }
    #[inline(always)]
    fn own(&mut self, n: u32, hint: u8) -> u8 {
        let r = self.val(n, hint);
        if self.is_temp(r) || r == hint {
            return r;
        }
        let ty = self.n(n).ty;
        let d = self.dst(ty, hint);
        self.mov(ty, d, r);
        d
    }
    #[inline(always)]
    fn into(&mut self, n: u32, r: u8) {
        let v = self.val(n, r);
        if v != r {
            self.mov(self.n(n).ty, r, v);
            self.release(reg(v));
            self.take(r);
        }
    }
    /// What only looks at the lower half needs no truncation.
    #[inline(always)]
    fn low(&self, n: u32) -> u32 {
        let d = self.n(n);
        if d.op == TRUNC { d.a } else { n }
    }
    /// What is stored in `mt` needs no extension.
    #[inline(always)]
    fn narrow(&self, mt: u8, n: u32) -> u32 {
        let d = self.n(n);
        if d.op == EXT && MT_SIZE[d.x as usize] >= MT_SIZE[mt as usize] {
            self.low(d.a)
        } else if d.op == TRUNC {
            d.a
        } else {
            n
        }
    }
    fn constant(&mut self, d: &Node) -> Op {
        let v = f64::from_bits(d.imm() as u64);
        let l = &mut *self.link;
        mem(
            RIP,
            if d.ty == F32 {
                l.literal(&(v as f32).to_le_bytes(), 4)
            } else {
                l.literal(&v.to_le_bytes(), 8)
            } as i32,
        )
    }
    /// A register, a place in memory of the width of the value, or an immediate.
    fn operand(&mut self, n: u32, hint: u8) -> Op {
        let d = self.n(n);
        match d.op {
            CONST if fits32(d.imm()) => imm(d.b as i32),
            VAR => {
                let v = self.var(d.a);
                if v.reg != NOREG {
                    reg(v.reg)
                } else if d.x >= I32 && d.x != F80 {
                    mem(self.fp, v.off)
                } else {
                    reg(self.val(n, hint))
                }
            }
            LOAD if d.x >= I32 && d.x != F80 => self.addr(d.a),
            FCONST if d.ty != F80 => self.constant(d),
            _ => reg(self.val(n, hint)),
        }
    }
    fn reg_or_imm(&mut self, n: u32, hint: u8) -> Op {
        let d = self.n(n);
        if d.op == CONST && fits32(d.imm()) {
            imm(d.b as i32)
        } else {
            reg(self.val(n, hint))
        }
    }
    /// The first in a register, the second anywhere unless `in_reg`.
    #[inline(always)]
    fn two(&mut self, a: u32, b: u32, hint: u8, bhint: u8, in_reg: bool) -> (u8, Op) {
        let p = self.two_packed(a, b, hint, bhint, in_reg);
        (p.0.base, p.1)
    }
    extern "C" fn two_packed(&mut self, a: u32, b: u32, hint: u8, bhint: u8, in_reg: bool) -> Ops {
        let (l, r) = self.two_inline(a, b, hint, bhint, in_reg);
        Ops(reg(l), r)
    }
    #[inline(always)]
    fn two_inline(&mut self, a: u32, b: u32, hint: u8, bhint: u8, in_reg: bool) -> (u8, Op) {
        let (x, y) = (self.n(a), self.n(b));
        let to_var = hint != NONE && !self.is_temp(hint);
        if Self::is_leaf(y) {
            let clash = to_var && y.op == VAR && self.var(y.a).reg == hint;
            let l = self.val(a, if clash { NONE } else { hint });
            return (
                l,
                if in_reg {
                    reg(self.val(b, bhint))
                } else {
                    self.operand(b, bhint)
                },
            );
        }
        if !Self::is_leaf(x)
            && (x.fl & F_CALL != 0 || (y.fl & F_CALL == 0 && !to_var && x.need() >= y.need()))
        {
            let l = self.val(a, if to_var { NONE } else { hint });
            if !self.crowds(y) || !self.is_temp(l) {
                return (
                    l,
                    if in_reg || self.spare(I64) < 2 {
                        reg(self.val(b, bhint))
                    } else {
                        self.operand(b, bhint)
                    },
                );
            }
            let s = self.spill_reg(x.ty, l);
            let r = reg(self.val(b, bhint));
            let l = self.dst(x.ty, if r.uses(hint) { NONE } else { hint });
            self.load(x.ty, l, s);
            return (l, r);
        }
        let mut r = if in_reg || self.spare(I64) < 3 {
            reg(self.val(b, bhint))
        } else {
            self.operand(b, bhint)
        };
        if self.crowds(x) && (self.is_temp(r.base) || self.is_temp(r.index)) {
            if r.k == K_MEM {
                self.release(r);
                let t = self.alloc(y.ty);
                self.load(y.ty, t, r);
                r = reg(t);
            }
            r = self.spill_reg(y.ty, r.base);
            let l = self.val(a, hint);
            if in_reg {
                let t = self.dst(y.ty, bhint);
                self.load(y.ty, t, r);
                r = reg(t);
            }
            return (l, r);
        }
        (self.val(a, if r.uses(hint) { NONE } else { hint }), r)
    }
    fn global(&mut self, d: &Node, hint: u8) -> Op {
        let (s, off, base) = (self.link.syms[d.a], d.imm(), self.link.base);
        let inside = s.addr != 0 && s.fl & G_IMPORT == 0;
        if s.fl & G_FUNC == 0 && inside && off.unsigned_abs() < 1 << 28 {
            return mem(RIP, (s.addr as i64 - base as i64 + off) as i32);
        }
        let t = self.dst(I64, hint);
        let l = &mut *self.link;
        if l.indirect && !l.sealed {
            let slot = l.bump(SLOTS, 8, 8);
            l.pending.push([slot, d.a]);
            self.load(I64, t, mem(RIP, slot as i32));
        } else if l.indirect {
            let a = l.final_address(d.a);
            if a.wrapping_sub(base) < 1 << 31 {
                self.lea(W, t, mem(RIP, (a - base) as i32))
            } else {
                self.mov_imm(t, a as i64, I64, true)
            }
        } else if inside {
            self.lea(W, t, mem(RIP, (s.addr - base) as i32));
        } else if s.fl & (G_FUNC | G_LOCAL) == G_FUNC | G_LOCAL {
            self.lea(W, t, mem(RIP, 0));
            self.await_symbol(d.a);
        } else {
            let slot = l.slot(d.a);
            self.load(I64, t, mem(RIP, slot as i32));
        }
        if !fits32(off) {
            self.mov_imm(R11, off, I64, true);
            self.lea(
                W,
                t,
                Op {
                    k: K_MEM,
                    base: t,
                    index: R11,
                    scale: 0,
                    disp: 0,
                },
            );
            return mem(t, 0);
        }
        mem(t, off as i32)
    }
    fn await_symbol(&mut self, g: u32) {
        // An attempt that may be dropped is not to leave a link in the chain.
        if self.fp == RSP {
            self.failed = true;
            return;
        }
        let at = self.here() - 4;
        let next = core::mem::replace(&mut self.link.syms[g].fix, at);
        self.set_word(at, next);
        self.link.want(g);
    }
    fn addr(&mut self, n: u32) -> Op {
        let d = self.n(n);
        match d.op {
            VAR if self.var(d.a).reg != NOREG => mem(self.var(d.a).reg, 0),
            LADDR => mem(self.fp, self.var(d.a).off.wrapping_add(d.b as i32)),
            GADDR => self.global(d, NONE),
            ADD => {
                let y = self.n(d.b);
                if y.op == CONST {
                    let c = y.imm();
                    if (-(1 << 29)..1 << 29).contains(&c) {
                        let x = self.n(d.a);
                        if x.op == VAR {
                            let r = self.var(x.a).reg;
                            return mem(if r != NOREG { r } else { self.val(d.a, NONE) }, c as i32);
                        }
                        return self.addr(d.a).plus(c as i32);
                    }
                }
                if self.spare(I64) < 2 {
                    mem(self.val(n, NONE), 0)
                } else {
                    self.indexed(d)
                }
            }
            POSTSET => {
                let (r, y) = (self.var(d.a).reg, self.n(d.b));
                if r != NOREG
                    && y.op == ADD
                    && self.n(y.a).op == VAR
                    && self.n(y.b).op == CONST
                    && fits32(self.n(y.b).imm())
                {
                    let c = self.n(y.b).b as i32;
                    self.alu(0, I64, reg(r), imm(c));
                    return mem(r, -c);
                }
                mem(self.val(n, NONE), 0)
            }
            _ => mem(self.val(n, NONE), 0),
        }
    }
    fn indexed(&mut self, d: &Node) -> Op {
        let (mut a, mut b) = (d.a, d.b);
        let scaled = |s: &Self, n: u32| {
            let x = s.n(n);
            x.op == SHL && s.n(x.b).op == CONST && s.n(x.b).b <= 3
        };
        if scaled(self, a) && !scaled(self, b) {
            std::mem::swap(&mut a, &mut b);
        }
        let (mut scale, mut disp) = (0, 0);
        if scaled(self, b) {
            scale = self.n(self.n(b).b).b as u8;
            b = self.n(b).a;
        }
        let x = self.n(a);
        if x.op == LADDR {
            let index = self.val(b, NONE);
            return Op {
                k: K_MEM,
                base: self.fp,
                index,
                scale,
                disp: self.var(x.a).off.wrapping_add(x.b as i32),
            };
        }
        if x.op == ADD
            && self.n(x.b).op == CONST
            && (-(1 << 29)..1 << 29).contains(&self.n(x.b).imm())
        {
            disp = self.n(x.b).b as i32;
            a = x.a;
        }
        let (base, index) = self.two(a, b, NONE, NONE, true);
        Op {
            k: K_MEM,
            base,
            index: index.base,
            scale,
            disp,
        }
    }
    extern "C" fn addr_val(&mut self, a: u32, b: u32, hint: u8) -> Access {
        let (x, y) = (self.n(a), self.n(b));
        if Self::is_leaf(y) && y.ty <= F64 {
            let m = self.addr(a);
            let m = if self.spare(I64) == 0 {
                self.collapse(m)
            } else {
                m
            };
            let v = self.reg_or_imm(b, hint);
            return Access { m, v };
        }
        if x.fl & F_CALL != 0 {
            let p = self.val(a, NONE);
            let s = self.spill_reg(I64, p);
            let v = self.val(b, hint);
            let p = self.alloc(I64);
            self.load(I64, p, s);
            let (m, v) = (mem(p, 0), reg(v));
            return Access { m, v };
        }
        let v = self.val(b, hint);
        if self.crowds(x) && (self.is_temp(v) || (v == ST0 && x.fl >= 0x20)) {
            let s = self.spill_reg(y.ty, v);
            let p = self.val(a, NONE);
            let (m, v) = (mem(p, 0), reg(self.load_any(y.ty, hint, s)));
            return Access { m, v };
        }
        let (m, v) = (self.addr(a), reg(v));
        Access { m, v }
    }
    fn collapse(&mut self, m: Op) -> Op {
        if m.index == RSP || !self.is_temp(m.index) || !self.is_temp(m.base) {
            return m;
        }
        self.lea(W, m.base, m);
        self.release(reg(m.index));
        mem(m.base, 0)
    }
    fn load_any(&mut self, mt: u8, hint: u8, m: Op) -> u8 {
        if mt == F80 {
            self.rm(0xdb, 0, 5, m);
            return ST0;
        }
        let d = self.dst(mt, hint);
        self.load(mt, d, m);
        d
    }
    fn store_any(&mut self, mt: u8, m: Op, v: Op, keep: bool) {
        if mt != F80 {
            return self.store(mt, m, v);
        }
        if keep {
            self.bytes(0xc0d9, 2);
        }
        self.rm(0xdb, 0, 7, m);
    }
    fn to_reg(&mut self, ty: u8, o: Op, hint: u8) -> u8 {
        if o.k == K_REG {
            return o.base;
        }
        self.release(o);
        let d = self.dst(ty, hint);
        self.load_op(ty, d, o);
        d
    }

    // ---- values
    #[inline(always)]
    fn val(&mut self, n: u32, hint: u8) -> u8 {
        let d = self.n(n);
        if d.op == VAR && self.var(d.a).reg != NOREG {
            return self.var(d.a).reg;
        }
        self.compute(n, hint)
    }
    fn compute(&mut self, n: u32, hint: u8) -> u8 {
        let d = self.n(n);
        match d.op {
            VAR => {
                let v = self.var(d.a);
                let m = mem(self.fp, v.off);
                self.load_any(d.x, hint, m)
            }
            LOAD => {
                let m = self.addr(d.a);
                self.release(m);
                self.load_any(d.x, hint, m)
            }
            CONST => {
                let r = self.dst(d.ty, hint);
                self.mov_imm(r, d.imm(), d.ty, false);
                r
            }
            LADDR | GADDR => {
                let m = if d.op == GADDR {
                    self.global(d, hint)
                } else {
                    self.addr(n)
                };
                if d.op == GADDR && m.base != RIP {
                    if m.disp != 0 {
                        self.lea(W, m.base, m);
                    }
                    return m.base;
                }
                let r = self.dst(I64, hint);
                self.lea(W, r, m);
                r
            }
            ADD | SUB | MUL | AND | OR | XOR if d.ty <= I64 => self.arithmetic(d, hint),
            SHL..=ROR => self.shift(d, hint),
            CALL => self.call(d),
            SETVAR => self.set_var(d, true, hint),
            CMP => {
                let cc = self.compare(d);
                let r = self.dst(I32, hint);
                self.rm(E0F | 0x90 | (cc & 15) as u32 | BYTE_RM, 0, 0, reg(r));
                if cc >= 16 {
                    // Equality of floating point numbers also depends on the parity flag.
                    self.rm(
                        E0F | if cc == 20 { 0x9b } else { 0x9a } | BYTE_RM,
                        0,
                        0,
                        reg(R11),
                    );
                    self.rm(
                        if cc == 20 { 0x20 } else { 0x08 } | BYTE_RM | BYTE_REG,
                        0,
                        R11,
                        reg(r),
                    );
                }
                self.load(U8, r, reg(r));
                r
            }
            EXT | SEXT => {
                let a = if d.op == EXT {
                    self.narrow(d.x, d.a)
                } else {
                    self.low(d.a)
                };
                let x = self.n(a);
                let (mut opc, w) = if d.op == EXT {
                    (LOADS[d.x as usize], 0)
                } else {
                    (0x63, W)
                };
                let o = if x.op == LOAD && x.x < I32 && d.op == SEXT {
                    opc = LOADS[x.x as usize];
                    self.addr(x.a)
                } else if x.op == LOAD
                    && d.op == EXT
                    && MT_SIZE[x.x as usize] >= MT_SIZE[d.x as usize]
                {
                    self.addr(x.a)
                } else if x.op == CONST {
                    reg(self.val(a, NONE))
                } else {
                    self.operand(a, if self.is_temp(hint) { hint } else { NONE })
                };
                self.release(o);
                let r = self.dst(d.ty, hint);
                self.rm(opc, w, r, o);
                r
            }
            ZEXT if matches!(
                self.n(d.a).op,
                VAR | LOAD | ADD..=ROR | NEG | NOT | CMP | EXT | TRUNC | SELECT | BSWAP
            ) =>
            {
                self.val(d.a, hint)
            }
            ZEXT | TRUNC => {
                let o = self.operand(d.a, hint);
                self.release(o);
                let r = self.dst(d.ty, hint);
                self.rm(0x8b, 0, r, o);
                r
            }
            STORE => {
                let Access { m, v } = self.addr_val(d.a, d.b, NONE);
                self.store_any(d.x, m, v, true);
                self.release(m);
                self.to_reg(d.ty, v, hint)
            }
            COMMA => {
                self.effect(d.a);
                self.val(d.b, hint)
            }
            _ => self.val_rare(n, d, hint),
        }
    }
    fn arithmetic(&mut self, d: &Node, hint: u8) -> u8 {
        let (mut a, mut b) = if d.ty == I32 {
            (self.low(d.a), self.low(d.b))
        } else {
            (d.a, d.b)
        };
        let w = wide(d.ty);
        let (x, y) = (self.n(a), self.n(b));
        if y.op == CONST && fits32(y.imm()) {
            let c = y.b as i32;
            if d.op == MUL {
                let o = if matches!(c, 3 | 5 | 9) || x.op == CONST {
                    reg(self.val(a, hint))
                } else {
                    self.operand(a, hint)
                };
                self.release(o);
                let r = if o.k == K_REG && o.base == hint && !self.is_temp(hint) {
                    hint
                } else {
                    self.dst(d.ty, hint)
                };
                if matches!(c, 3 | 5 | 9) {
                    self.lea(
                        w,
                        r,
                        Op {
                            k: K_MEM,
                            base: o.base,
                            index: o.base,
                            scale: (c - 1).trailing_zeros() as u8,
                            disp: 0,
                        },
                    );
                } else {
                    self.rm(0x69 | IMM32, w, r, o);
                    self.bytes(c as u32 as u64, 4);
                }
                return r;
            }
            if d.op == AND && (c == 255 || c == 65535) {
                let o = if x.op == CONST {
                    reg(self.val(a, NONE))
                } else {
                    self.operand(a, if self.is_temp(hint) { hint } else { NONE })
                };
                self.release(o);
                let r = self.dst(d.ty, hint);
                self.load(if c == 255 { U8 } else { U16 }, r, o);
                return r;
            }
            if d.op == ADD && d.ty == I64 && x.op == ADD && self.spare(I64) >= 2 {
                let m = self.indexed(x).plus(c);
                self.release(m);
                let r = self.dst(I64, hint);
                self.lea(W, r, m);
                return r;
            }
            let l = self.val(a, hint);
            if !self.is_temp(l) && l != hint {
                let r = self.dst(d.ty, hint);
                if d.op == ADD {
                    self.lea(w, r, mem(l, c));
                    return r;
                }
                self.mov(d.ty, r, l);
                return self.apply(d, r, imm(c));
            }
            return self.apply(d, l, imm(c));
        }
        if d.op == ADD
            && d.ty == I64
            && (y.op == SHL || x.op == SHL || x.op == LADDR)
            && self.spare(I64) >= 2
        {
            let m = self.indexed(d);
            self.release(m);
            if m.scale == 0
                && m.disp == 0
                && self.is_temp(m.index)
                && !self.is_free(hint)
                && (hint == NONE || self.is_temp(hint))
            {
                self.take(m.index);
                return self.apply(d, m.index, reg(m.base));
            }
            let r = self.dst(I64, hint);
            self.lea(W, r, m);
            return r;
        }
        if d.op != SUB {
            let is_hint = |s: &Self, n: &Node| n.op == VAR && s.var(n.a).reg == hint;
            if is_hint(self, y)
                || (Self::is_leaf(x)
                    && !Self::is_leaf(y)
                    && !is_hint(self, x)
                    && (y.op != LOAD || self.var(x.a).reg == NOREG || true))
            {
                std::mem::swap(&mut a, &mut b);
            }
        }
        let (l, r) = self.two(a, b, hint, NONE, false);
        if self.is_temp(l) || l == hint {
            self.release(r);
            return self.apply(d, l, r);
        }
        if d.op != SUB
            && r.k == K_REG
            && self.is_temp(r.base)
            && !self.is_free(hint)
            && (hint == NONE || self.is_temp(hint))
        {
            return self.apply(d, r.base, reg(l));
        }
        if d.op == ADD && r.k == K_REG {
            self.release(r);
            let t = self.dst(d.ty, hint);
            self.lea(
                w,
                t,
                Op {
                    k: K_MEM,
                    base: l,
                    index: r.base,
                    scale: 0,
                    disp: 0,
                },
            );
            return t;
        }
        let t = self.dst(d.ty, if r.uses(hint) { NONE } else { hint });
        self.mov(d.ty, t, l);
        self.release(r);
        self.apply(d, t, r)
    }
    #[inline(always)]
    fn apply(&mut self, d: &Node, l: u8, r: Op) -> u8 {
        if d.op == MUL {
            self.rm(E0F | 0xaf, wide(d.ty), l, r);
        } else {
            self.alu(alu_code(d.op), d.ty, reg(l), r);
            self.flags_pc = self.pc;
            self.flags_reg = l | wide(d.ty) << 4;
        }
        l
    }
    fn shift(&mut self, d: &Node, hint: u8) -> u8 {
        let code = [4, 5, 7, 0, 1][(d.op - SHL) as usize];
        let a = if d.ty == I32 { self.low(d.a) } else { d.a };
        let y = self.n(d.b);
        if y.op == CONST {
            let c = y.b as u8 & if d.ty == I64 { 63 } else { 31 };
            let l = self.val(a, hint);
            if self.is_temp(l) || l == hint {
                self.shift_imm(code, d.ty, l, c);
                return l;
            }
            let r = self.dst(d.ty, hint);
            if d.op == SHL && c == 1 {
                self.lea(
                    wide(d.ty),
                    r,
                    Op {
                        k: K_MEM,
                        base: l,
                        index: l,
                        scale: 0,
                        disp: 0,
                    },
                );
                return r;
            }
            self.mov(d.ty, r, l);
            self.shift_imm(code, d.ty, r, c);
            return r;
        }
        let (mut l, r) = self.two(
            a,
            self.low(d.b),
            if hint == RCX { NONE } else { hint },
            RCX,
            true,
        );
        let mut borrowed = false;
        if r.base != RCX {
            if l == RCX && self.is_temp(r.base) {
                self.rr(0x87, W, RCX, r.base);
                l = r.base;
            } else {
                if l == RCX {
                    l = self.alloc(I64);
                    self.mov(I64, l, RCX);
                } else if self.is_free(RCX) {
                    self.take(RCX);
                } else {
                    borrowed = true;
                    self.mov(I64, R11, RCX);
                }
                self.mov(I32, RCX, r.base);
                self.release(r);
            }
        }
        if !self.is_temp(l) && l != hint {
            let t = self.dst(d.ty, hint);
            self.mov(d.ty, t, l);
            l = t;
        }
        self.rr(0xd3, wide(d.ty), code, l);
        if borrowed {
            self.mov(I64, RCX, R11)
        } else {
            self.release(reg(RCX))
        }
        l
    }
    /// What works on rdx:rax.
    fn divide(&mut self, d: &Node, hint: u8) -> u8 {
        let w = wide(d.ty);
        let y = self.n(d.b);
        if d.op == DIV
            && y.op == CONST
            && y.imm() > 1
            && fits32(y.imm())
            && (y.imm() as u64).is_power_of_two()
        {
            let l = self.val(d.a, NONE);
            let r = self.dst(d.ty, hint);
            self.lea(w, R11, mem(l, y.b as i32 - 1));
            self.rr(0x85, w, l, l);
            self.rm(E0F | 0x49, w, R11, reg(l));
            self.shift_imm(7, d.ty, R11, y.b.trailing_zeros() as u8);
            self.mov(d.ty, r, R11);
            self.release(reg(l));
            return r;
        }
        let (l, mut r) = self.two(d.a, d.b, RAX, RCX, false);
        if r.k == K_IMM || r.uses(RAX) || r.uses(RDX) {
            self.load_op(d.ty, R11, r);
            self.release(r);
            r = reg(R11);
        }
        self.release(reg(l));
        let mut kept = [None, None];
        for (i, f) in [RAX, RDX].into_iter().enumerate() {
            if !self.is_free(f) {
                let s = self.slot(8);
                self.store(I64, s, reg(f));
                kept[i] = Some(s);
            }
        }
        if l != RAX {
            self.mov(d.ty, RAX, l);
        }
        let code = match d.op {
            DIV | MOD => {
                if w != 0 {
                    self.bytes(0x9948, 2)
                } else {
                    self.b(0x99)
                }
                7
            }
            UDIV | UMOD => {
                self.rr(0x31, 0, RDX, RDX);
                6
            }
            MULHI => 5,
            _ => 4,
        };
        self.rm(0xf7, w, code, r);
        self.release(r);
        let got = if d.op == DIV || d.op == UDIV {
            RAX
        } else {
            RDX
        };
        let res = if self.is_free(got) {
            self.dst(d.ty, got)
        } else {
            self.dst(d.ty, hint)
        };
        if res != got {
            self.mov(d.ty, res, got);
        }
        for (i, f) in [RAX, RDX].into_iter().enumerate() {
            if let Some(s) = kept[i] {
                self.load(I64, f, s);
            }
        }
        res
    }
    fn set_var(&mut self, d: &Node, value: bool, hint: u8) -> u8 {
        let v = *self.var(d.a);
        if v.reg != NOREG {
            let r = self.val(d.b, v.reg);
            if r != v.reg {
                self.mov(d.ty, v.reg, r);
                self.release(reg(r));
            } else if d.ty == I32
                && v.fl & V_ZEXT != 0
                && matches!(self.n(d.b).op, COMMA | ASM | STORE | SETVAR)
            {
                self.mov(I32, r, r);
            }
            return v.reg;
        }
        if v.fl & V_SAME != 0 {
            return NONE;
        }
        let m = mem(self.fp, v.off);
        if value {
            let r = self.val(d.b, if self.is_temp(hint) { hint } else { NONE });
            self.store_any(d.x, m, reg(r), true);
            return r;
        }
        let b = self.narrow(d.x, d.b);
        let y = self.n(b);
        if y.ty <= I64
            && matches!(y.op, ADD | SUB | AND | OR | XOR)
            && self.n(y.a).op == VAR
            && self.n(y.a).a == d.a
        {
            let o = self.reg_or_imm(self.low_if(y.ty, y.b), NONE);
            self.alu(alu_code(y.op), d.x, m, o);
            self.release(o);
            return NONE;
        }
        let o = self.reg_or_imm(b, NONE);
        self.store_any(d.x, m, o, false);
        self.release(o);
        NONE
    }
    #[inline(always)]
    fn low_if(&self, ty: u8, n: u32) -> u32 {
        if ty == I32 { self.low(n) } else { n }
    }
    fn effect(&mut self, n: u32) {
        let d = self.n(n);
        match d.op {
            SETVAR | POSTSET => {
                self.set_var(d, false, NONE);
            }
            STORE => {
                let b = self.narrow(d.x, d.b);
                let y = self.n(b);
                if y.op == FCONST && y.imm() == 0 && d.x != F80 {
                    let m = self.addr(d.a);
                    self.store(d.x, m, imm(0));
                    return self.release(m);
                }
                let Access { m, v } = self.addr_val(d.a, b, NONE);
                self.store_any(d.x, m, v, false);
                self.release(m);
                self.release(v);
            }
            CALL => {
                let r = self.call(d);
                self.drop_value(r);
            }
            RMW => {
                let Access { m, v } = self.addr_val(d.a, self.narrow(d.x, d.b), NONE);
                self.alu(alu_code(d.c as u8), d.x, m, v);
                self.release(m);
                self.release(v);
            }
            COPY => self.copy(d),
            ZERO => self.zero(d),
            _ if d.fl & F_SIDE == 0 => {}
            COMMA | ADD..=UMULHI | CMP => {
                self.effect(d.a);
                self.effect(d.b);
            }
            NEG..=BSWAP | EXT..=BITCAST => self.effect(d.a),
            LOAD if d.fl & F_VOL == 0 => self.effect(d.a),
            SELECT => self.effect(d.a),
            FENCE => {
                if d.x != 0 {
                    self.bytes(0xf0ae0f, 3)
                }
            }
            TRAP => {
                if d.x == 0 {
                    self.bytes(0x0b0f, 2);
                }
                self.live = false;
            }
            PREFETCH => {
                let m = self.addr(d.a);
                self.rm(E0F | 0x18, 0, 1, m);
                self.release(m);
            }
            SPRESTORE => self.into(d.a, RSP),
            _ => {
                let r = self.val(n, NONE);
                self.drop_value(r);
            }
        }
    }
    fn drop_value(&mut self, r: u8) {
        if r == ST0 {
            self.bytes(0xd8dd, 2)
        } else {
            self.release(reg(r))
        }
    }
    fn test(&mut self, n: u32) {
        let d = self.n(n);
        if d.op == AND {
            let (a, b) = (self.low_if(d.ty, d.a), self.low_if(d.ty, d.b));
            let (x, y) = (self.n(a), self.n(b));
            if y.op == CONST && fits32(y.imm()) {
                let c = y.b;
                let in_memory = x.op == VAR && self.var(x.a).reg == NOREG;
                if (x.op == LOAD && x.fl & F_VOL == 0) || in_memory {
                    let mask = if d.ty == I32 {
                        c as u64
                    } else {
                        y.imm() as u64
                    };
                    let at = (c.trailing_zeros() / 8).min(3);
                    if mask >> (at * 8) <= 255 && at < MT_SIZE[x.x as usize] as u32 {
                        let m = if in_memory {
                            mem(self.fp, self.var(x.a).off)
                        } else {
                            self.addr(x.a)
                        };
                        self.rm(0xf6 | IMM8, 0, 0, m.plus(at as i32));
                        self.b((c >> (at * 8)) as u8);
                        return self.release(m);
                    }
                }
                let o = self.operand(a, NONE);
                if c <= 127 && o.k == K_REG {
                    self.rm(0xf6 | BYTE_RM, 0, 0, o);
                    self.b(c as u8);
                } else {
                    self.rm(
                        0xf7 | IMM32,
                        if (c as i32) < 0 { wide(d.ty) } else { 0 },
                        0,
                        o,
                    );
                    self.bytes(c as u64, 4);
                }
                return self.release(o);
            }
            let (l, r) = self.two(a, b, NONE, NONE, false);
            self.rm(0x85, wide(d.ty), l, r);
            self.release(r);
            return self.release(reg(l));
        }
        if d.op == LOAD || (d.op == VAR && self.var(d.a).reg == NOREG) {
            let m = if d.op == LOAD {
                self.addr(d.a)
            } else {
                mem(self.fp, self.var(d.a).off)
            };
            self.alu(7, d.x, m, imm(0));
            return self.release(m);
        }
        let r = self.val(self.low(n), NONE);
        if self.flags_pc != self.pc || self.flags_reg != r | wide(d.ty) << 4 {
            self.rr(0x85, wide(d.ty), r, r);
        }
        self.release(reg(r));
    }
    /// Sets the flags and returns the condition. 20 and 21: equal and not equal, with regard to parity.
    fn compare(&mut self, d: &Node) -> u8 {
        let (x, y) = (self.n(d.a), self.n(d.b));
        if x.ty > I64 {
            return self.compare_float(d);
        }
        let cc = CC[d.x as usize];
        if y.op == CONST && fits32(y.imm()) {
            let c = y.b as i32;
            if c == 0 && d.x <= C_GE && (d.x <= C_NE || !matches!(x.op, AND | LOAD | VAR)) {
                self.test(d.a);
                return [4, 5, 8, 9][d.x as usize];
            }
            let in_memory = x.op == VAR && self.var(x.a).reg == NOREG;
            if x.op == LOAD || in_memory {
                let unsigned = x.x == U8 || x.x == U16;
                let ok = match x.x {
                    I8 => c as i8 as i32 == c && d.x < C_B,
                    U8 => c as u8 as i32 == c,
                    I16 => c as i8 as i32 == c && d.x < C_B,
                    U16 => (0..128).contains(&c),
                    _ => true,
                };
                if ok {
                    let m = if in_memory {
                        mem(self.fp, self.var(x.a).off)
                    } else {
                        self.addr(x.a)
                    };
                    self.alu(7, x.x, m, imm(c));
                    self.release(m);
                    return if unsigned && (C_LT..=C_GT).contains(&d.x) {
                        CC[d.x as usize + 4]
                    } else {
                        cc
                    };
                }
            }
            let l = self.val(self.low(d.a), NONE);
            if c == 0 {
                self.rr(0x85, wide(x.ty), l, l)
            } else {
                self.alu(7, x.ty, reg(l), imm(c))
            }
            self.release(reg(l));
            return cc;
        }
        let (a, b) = (self.low(d.a), self.low(d.b));
        if y.op == VAR && self.var(y.a).reg != NOREG {
            let o = self.operand(a, NONE);
            let o = if o.k == K_IMM {
                reg(self.to_reg(x.ty, o, NONE))
            } else {
                o
            };
            self.alu(7, x.ty, o, reg(self.var(y.a).reg));
            self.release(o);
            return cc;
        }
        let (l, r) = self.two(a, b, NONE, NONE, false);
        self.alu(7, x.ty, reg(l), r);
        self.release(r);
        self.release(reg(l));
        cc
    }
    #[inline(never)]
    fn compare_float(&mut self, d: &Node) -> u8 {
        let cc = d.x & 15;
        let (a, b) = if cc == C_LT || cc == C_LE {
            (d.b, d.a)
        } else {
            (d.a, d.b)
        };
        let ty = self.n(a).ty;
        if ty == F80 {
            self.two_x87(b, a);
            self.bytes(0xd8dd_e9df, 4);
        } else {
            let (l, r) = self.two(a, b, NONE, NONE, false);
            self.rm(E0F | 0x2e | if ty == F64 { P66 } else { 0 }, 0, l, r);
            self.release(r);
            self.release(reg(l));
        }
        match cc {
            C_EQ => 20,
            C_NE => 21,
            C_UNORD => 10,
            C_ORD => 11,
            _ => (if cc == C_LT || cc == C_GT { 7 } else { 3 }) ^ (d.x >> 4),
        }
    }
    /// The first below the second on the stack of the x87.
    fn two_x87(&mut self, a: u32, b: u32) {
        self.val(a, NONE);
        let y = self.n(b);
        if y.fl & F_CALL == 0 && y.need() < 2 {
            self.val(b, NONE);
            return;
        }
        let s = self.spill_reg(F80, ST0);
        self.val(b, NONE);
        self.rm(0xdb, 0, 5, s);
        self.bytes(0xc9d9, 2);
    }
    fn branch(&mut self, n: u32, want: bool, l: u32) {
        let d = self.n(n);
        if d.op == CMP {
            let cc = self.compare(d) ^ !want as u8;
            if cc == 20 {
                let s = self.short(10);
                self.jump(4, l);
                self.land(s);
            } else if cc == 21 {
                self.jump(10, l);
                self.jump(5, l);
            } else {
                self.jump(cc, l);
            }
        } else if d.op == COMMA {
            self.effect(d.a);
            self.branch(d.b, want, l);
        } else if d.op == ZEXT || d.op == SEXT {
            self.branch(d.a, want, l);
        } else {
            self.test(n);
            self.jump(4 | want as u8, l);
        }
    }
    fn select(&mut self, d: &Node, hint: u8) -> u8 {
        let c = self.n(d.a);
        let early = c.fl & (F_SIDE | F_CALL) != 0
            || c.need() > 1
            || self.spare(I64) < 4
            || (c.op == CMP && self.n(c.a).ty > I64 && c.x <= C_NE);
        let y = self.n(d.c);
        let in_place = y.op == VAR && self.var(y.a).reg == hint;
        if early {
            // Short of registers, a branch does.
            let is_false = if c.op == CMP && !(self.n(c.a).ty > I64 && c.x <= C_NE) {
                self.compare(c) ^ 1
            } else {
                self.test(d.a);
                4
            };
            let other = self.jump_over(is_false, d.b);
            let r = self.dst(d.ty, hint);
            self.release(reg(r));
            self.into(d.b, r);
            if in_place {
                self.land_behind(d.b, other);
                return r;
            }
            self.release(reg(r));
            let done = self.jump_over(16, d.c);
            self.land_behind(d.b, other);
            self.into(d.c, r);
            self.land_behind(d.c, done);
            return r;
        }
        let r = if in_place {
            hint
        } else {
            self.own(d.c, if self.is_temp(hint) { hint } else { NONE })
        };
        let o = self.val(d.b, NONE);
        let cc = if c.op == CMP {
            self.compare(c)
        } else {
            self.test(d.a);
            5
        };
        self.rm(E0F | 0x40 | cc as u32, wide(d.ty), r, reg(o));
        self.release(reg(o));
        r
    }
    #[inline(never)]
    fn val_rare(&mut self, n: u32, d: &Node, hint: u8) -> u8 {
        if d.ty == F80 || (matches!(d.op, F2I | F2U | F2F) && self.n(d.a).ty == F80) {
            return self.x87(d, hint);
        }
        let temp = if self.is_temp(hint) { hint } else { NONE };
        match d.op {
            DIV..=UMOD | MULHI | UMULHI if d.ty <= I64 => self.divide(d, hint),
            ADD | SUB | MUL | DIV => {
                let (mut a, mut b) = (d.a, d.b);
                let (x, y) = (self.n(a), self.n(b));
                if (d.op == ADD || d.op == MUL)
                    && ((y.op == VAR && self.var(y.a).reg == hint)
                        || (Self::is_leaf(x)
                            && !Self::is_leaf(y)
                            && !(x.op == VAR && self.var(x.a).reg == hint)))
                {
                    std::mem::swap(&mut a, &mut b);
                }
                let (mut l, r) = self.two(a, b, hint, NONE, false);
                if !self.is_temp(l) && l != hint {
                    let t = self.dst(d.ty, if r.uses(hint) { NONE } else { hint });
                    self.mov(d.ty, t, l);
                    l = t;
                }
                self.rm(
                    sse(d.ty)
                        | match d.op {
                            ADD => 0x58,
                            SUB => 0x5c,
                            MUL => 0x59,
                            _ => 0x5e,
                        },
                    0,
                    l,
                    r,
                );
                self.release(r);
                l
            }
            FCONST => {
                let r = self.dst(d.ty, hint);
                if d.imm() == 0 {
                    self.rm(E0F | 0x57, 0, r, reg(r));
                } else {
                    let m = self.constant(d);
                    self.load(d.ty, r, m);
                }
                r
            }
            POSTSET => {
                let v = *self.var(d.a);
                let r = if v.reg != NOREG {
                    let r = self.dst(d.ty, if hint == v.reg { NONE } else { hint });
                    self.mov(d.ty, r, v.reg);
                    r
                } else {
                    self.load_any(d.x, hint, mem(self.fp, v.off))
                };
                self.set_var(d, false, NONE);
                r
            }
            RMW => {
                let Access { m, v } = self.addr_val(d.a, d.b, NONE);
                let post = d.fl & F_POST != 0;
                let code = alu_code(d.c as u8);
                if self.spare(I64) == 0 || m.uses(hint) || v.uses(hint) || !post {
                    // Through the scratch register, to be safe from all that is still to be read.
                    if !post {
                        self.alu(code, d.x, m, v);
                        self.release(m);
                        self.release(v);
                        return self.load_any(d.x, hint, m);
                    }
                    self.load(d.x, R11, m);
                    self.alu(code, d.x, m, v);
                    self.release(m);
                    self.release(v);
                    let r = self.dst(d.ty, hint);
                    self.mov(d.ty, r, R11);
                    return r;
                }
                let r = self.load_any(d.x, hint, m);
                self.alu(code, d.x, m, v);
                self.release(m);
                self.release(v);
                r
            }
            SELECT => self.select(d, hint),
            NEG | NOT if d.ty <= I64 => {
                let r = self.own(d.a, hint);
                self.rr(0xf7, wide(d.ty), if d.op == NEG { 3 } else { 2 }, r);
                r
            }
            NEG | FABS => {
                let r = self.own(d.a, hint);
                let m = self.masks
                    + if d.op == NEG { 0 } else { 32 }
                    + if d.ty == F32 { 0 } else { 16 };
                self.rm(
                    E0F | if d.op == NEG { 0x57 } else { 0x54 },
                    0,
                    r,
                    mem(RIP, m as i32),
                );
                r
            }
            SQRT | F2F | I2F | F2I | CLZ | CTZ | POPCNT | BITCAST => {
                let from = self.n(d.a).ty;
                let o = if d.op == BITCAST || self.n(d.a).op == CONST {
                    reg(self.val(d.a, NONE))
                } else {
                    self.operand(d.a, NONE)
                };
                self.release(o);
                let r = self.dst(d.ty, hint);
                match d.op {
                    SQRT => self.rm(sse(d.ty) | 0x51, 0, r, o),
                    F2F => self.rm(sse(from) | 0x5a, 0, r, o),
                    I2F => {
                        self.rm(E0F | 0x57, 0, r, reg(r));
                        self.rm(sse(d.ty) | 0x2a, wide(from), r, o);
                    }
                    F2I => self.rm(sse(from) | 0x2c, wide(d.ty), r, o),
                    CLZ => {
                        self.rm(E0F | 0xbd, wide(from), r, o);
                        self.alu(6, I32, reg(r), imm(if from == I64 { 63 } else { 31 }));
                    }
                    CTZ => self.rm(PF3 | E0F | 0xbc, wide(from), r, o),
                    POPCNT => self.rm(PF3 | E0F | 0xb8, wide(from), r, o),
                    _ if d.ty <= I64 => self.rm(P66 | E0F | 0x7e, wide(d.ty), o.base, reg(r)),
                    _ => self.rm(P66 | E0F | 0x6e, wide(from), r, o),
                }
                r
            }
            BSWAP => {
                let r = self.own(d.a, hint);
                if d.x == U16 {
                    self.rm(P66 | 0xc1, 0, 0, reg(r));
                    self.b(8);
                } else {
                    let rex = wide(d.ty) | r >> 3;
                    if rex != 0 {
                        self.b(0x40 | rex);
                    }
                    self.bytes(0xc80f | ((r & 7) as u64) << 8, 2);
                }
                r
            }
            U2F => {
                let s = self.own(d.a, NONE);
                let r = self.dst(d.ty, hint);
                self.rm(E0F | 0x57, 0, r, reg(r));
                self.rr(0x85, W, s, s);
                let big = self.short(8);
                self.rm(sse(d.ty) | 0x2a, W, r, reg(s));
                let done = self.short(16);
                self.land(big);
                self.mov(I64, R11, s);
                self.shift_imm(5, I64, R11, 1);
                self.alu(4, I32, reg(s), imm(1));
                self.alu(1, I64, reg(R11), reg(s));
                self.rm(sse(d.ty) | 0x2a, W, r, reg(R11));
                self.rm(sse(d.ty) | 0x58, 0, r, reg(r));
                self.land(done);
                self.release(reg(s));
                r
            }
            F2U => {
                let from = self.n(d.a).ty;
                let s = self.val(d.a, NONE);
                let r = self.dst(I64, hint);
                let limit = mem(RIP, (self.masks + if from == F32 { 64 } else { 72 }) as i32);
                self.rm(sse(from) | 0x2c, W, r, reg(s));
                self.rm(E0F | 0x2e | if from == F64 { P66 } else { 0 }, 0, s, limit);
                let done = self.short(2);
                self.mov(from, XMM15, s);
                self.rm(sse(from) | 0x5c, 0, XMM15, limit);
                self.rm(sse(from) | 0x2c, W, r, reg(XMM15));
                self.rm(E0F | 0xba, W, 7, reg(r));
                self.b(63);
                self.land(done);
                self.release(reg(s));
                r
            }
            LABELADDR => {
                let r = self.dst(I64, hint);
                self.lea(W, r, mem(RIP, 0));
                self.addresses.push([self.here() - 4, d.a]);
                r
            }
            ALLOCA => {
                let r = self.own(d.a, NONE);
                self.alu(0, I64, reg(r), imm(15));
                self.alu(4, I64, reg(r), imm(-16));
                self.alu(5, I64, reg(RSP), reg(r));
                self.lea(W, r, mem(RSP, self.out));
                r
            }
            SPSAVE | FRAMEADDR => {
                let r = self.dst(I64, hint);
                self.mov(I64, r, if d.op == SPSAVE { RSP } else { RBP });
                r
            }
            ASM => self.val(d.a, hint),
            ATOMIC | CMPXCHG => self.atomic(d, temp),
            NOP => NONE,
            _ => {
                self.effect(n);
                NONE
            }
        }
    }
    fn atomic(&mut self, d: &Node, hint: u8) -> u8 {
        let size = |opc: u32| {
            if d.x <= U8 {
                (opc - 1) | BYTE_REG
            } else if d.x < I32 {
                opc | P66
            } else {
                opc
            }
        };
        let w = wide(d.ty);
        let op = d.c as u8;
        let Access { m, v } = self.addr_val(d.a, d.b, NONE);
        let m = self.collapse(m);
        if d.op == ATOMIC && matches!(op, NOP | ADD | SUB) {
            self.load_op(d.ty, R11, v);
            if op == SUB {
                self.rr(0xf7, w, 3, R11);
            }
            if op != NOP {
                self.b(0xf0);
            }
            self.rm(size(if op == NOP { 0x87 } else { E0F | 0xc1 }), w, R11, m);
            self.release(m);
            self.release(v);
            let r = self.dst(d.ty, hint);
            self.load(d.x, r, reg(R11));
            return r;
        }
        // The address and the operand go to memory, so that three registers do.
        self.lea(W, R11, m);
        let (p, q, a, c) = (self.slot(8), self.slot(8), self.slot(8), self.slot(8));
        self.store(I64, p, reg(R11));
        self.store(I64, q, v);
        self.release(m);
        self.release(v);
        let new = if d.op == CMPXCHG {
            self.val(d.c, NONE)
        } else {
            RAX
        };
        self.store(I64, a, reg(RAX));
        self.store(I64, c, reg(RCX));
        self.mov(I64, R11, new);
        if d.op == CMPXCHG {
            self.release(reg(new));
        }
        self.load(I64, RCX, p);
        if d.op == CMPXCHG {
            self.load(I64, RAX, q);
            self.b(0xf0);
            self.rm(size(E0F | 0xb1), w, R11, mem(RCX, 0));
        } else {
            self.load(d.x, RAX, mem(RCX, 0));
            let top = self.pc;
            self.mov(I64, R11, RAX);
            self.alu(alu_code(op), d.ty, reg(R11), q);
            self.b(0xf0);
            self.rm(size(E0F | 0xb1), w, R11, mem(RCX, 0));
            let back = top.wrapping_sub(self.pc + 2);
            self.bytes(0x75 | (back as u8 as u64) << 8, 2);
        }
        self.load(d.x, R11, reg(RAX));
        self.load(I64, RAX, a);
        self.load(I64, RCX, c);
        let r = self.dst(d.ty, hint);
        self.mov(I64, r, R11);
        r
    }
    #[inline(never)]
    fn x87(&mut self, d: &Node, hint: u8) -> u8 {
        match d.op {
            FCONST => {
                let at = self.link.literal(&d.imm().to_le_bytes(), 8);
                self.rm(0xdd, 0, 0, mem(RIP, at as i32));
            }
            ADD | SUB | MUL | DIV => {
                self.two_x87(d.a, d.b);
                self.bytes(
                    0xde | match d.op {
                        ADD => 0xc1,
                        SUB => 0xe9,
                        MUL => 0xc9,
                        _ => 0xf9,
                    } << 8,
                    2,
                );
            }
            NEG | FABS | SQRT => {
                self.val(d.a, NONE);
                self.bytes(
                    0xd9 | match d.op {
                        NEG => 0xe0,
                        FABS => 0xe1,
                        _ => 0xfa,
                    } << 8,
                    2,
                );
            }
            F2F if d.ty == F80 => {
                let from = self.n(d.a).ty;
                let r = self.val(d.a, NONE);
                let s = self.spill_reg(from, r);
                self.rm(if from == F32 { 0xd9 } else { 0xdd }, 0, 0, s);
            }
            I2F | U2F => {
                let from = self.n(d.a).ty;
                let r = self.val(d.a, NONE);
                let s = self.spill_reg(from, r);
                if from == I32 {
                    self.rm(0xdb, 0, 0, s)
                } else {
                    self.rm(0xdf, 0, 5, s)
                }
                if d.op == U2F {
                    self.alu(7, I64, s, imm(0));
                    let done = self.short(9);
                    self.rm(0xd8, 0, 0, mem(RIP, self.masks as i32 + 68));
                    self.land(done);
                }
            }
            F2F | F2I | F2U => {
                self.val(d.a, NONE);
                let s = self.slot(8);
                if d.op == F2U {
                    self.rm(0xd9, 0, 0, mem(RIP, self.masks as i32 + 64));
                    self.rr(0x31, 0, R11, R11);
                    self.bytes(0xe9db, 2);
                    let small = self.short(7);
                    self.bytes(0xe9dc, 2);
                    self.mov_imm(R11, i64::MIN, I64, true);
                    self.land(small);
                    self.bytes(0xd8dd, 2);
                }
                let (opc, code) = match d.ty {
                    F32 => (0xd9, 3),
                    F64 => (0xdd, 3),
                    I32 => (0xdb, 1),
                    _ => (0xdd, 1),
                };
                self.rm(opc, 0, code, s);
                let r = self.load_any(d.ty, hint, s);
                if d.op == F2U {
                    self.alu(6, I64, reg(r), reg(R11));
                }
                return r;
            }
            POSTSET => {
                self.rm(0xdb, 0, 5, mem(self.fp, self.var(d.a).off));
                self.set_var(d, false, NONE);
            }
            _ => {
                self.val(d.a, NONE);
            }
        }
        ST0
    }
    fn call_symbol(&mut self, g: u32) {
        let l = &mut *self.link;
        if l.indirect {
            let slot = l.call_slot(g);
            return self.rm(0xff, 0, 2, mem(RIP, slot as i32));
        }
        let s = &l.syms[g];
        if s.fl & G_DEFINED != 0 && s.addr != 0 {
            let to = (s.addr - l.base) as u32;
            self.bytes(0xe8 | (to.wrapping_sub(self.here() + 5) as u64) << 8, 5);
        } else {
            self.bytes(0xe8, 5);
            self.await_symbol(g);
        }
    }
    /// Two addresses, in the registers of the first two arguments.
    fn pass_pair(&mut self, a: u32, b: u32) {
        let (l, r) = self.two(a, b, RDI, RSI, true);
        self.mov(I64, R11, r.base);
        if l != RDI {
            self.mov(I64, RDI, l);
        }
        self.mov(I64, RSI, R11);
        self.release(r);
        self.release(reg(l));
    }
    fn move_bytes(&mut self, to: Op, from: Option<Op>, size: i32, fill: u8) {
        let (mut at, pattern) = (0, fill as u64 * 0x0101_0101_0101_0101);
        let step = if size >= 16
            && fill == 0
            && !(size <= 32 && from.is_some_and(|f| f.base == self.fp))
        {
            16
        } else if size >= 8 {
            8
        } else if size >= 4 {
            4
        } else if size >= 2 {
            2
        } else {
            1
        };
        if let (Some(f), 16, 8) = (from, size, step) {
            // This may be a `memmove`.
            self.load(I64, R11, f);
            self.load(F64, XMM15, f.plus(8));
            self.store(I64, to, reg(R11));
            return self.store(F64, to.plus(8), reg(XMM15));
        }
        if from.is_none() {
            if step == 16 {
                self.rm(E0F | 0x57, 0, XMM15, reg(XMM15))
            } else if fill != 0 {
                self.mov_imm(R11, pattern as i64, I64, false)
            }
        }
        while at < size {
            // The tail takes a narrower move if one fits exactly, or else overlaps what has been moved.
            let left = size - at;
            let n = if left >= step {
                step
            } else if left.count_ones() == 1 {
                left
            } else {
                left.max(1).ilog2().min(3) as i32 + 1
            };
            let n = if left >= step || left.count_ones() == 1 {
                n
            } else {
                (1 << n).min(step)
            };
            let o = at.min(size - n);
            if n == 16 {
                if let Some(f) = from {
                    self.rm(E0F | 0x10, 0, XMM15, f.plus(o));
                }
                self.rm(E0F | 0x11, 0, XMM15, to.plus(o));
            } else {
                let mt = [U8, U16, 0, I32, 0, 0, 0, I64][n as usize - 1];
                if let Some(f) = from {
                    self.load(mt, R11, f.plus(o));
                }
                self.store(
                    mt,
                    to.plus(o),
                    if from.is_none() && fill == 0 {
                        imm(0)
                    } else {
                        reg(R11)
                    },
                );
            }
            at = o + n;
        }
    }
    fn copy(&mut self, d: &Node) {
        if self.n(d.a).op == LADDR && self.var(self.n(d.a).a).fl & V_SAME != 0 {
            return;
        }
        if d.c > 64 {
            self.pass_pair(d.a, d.b);
            self.mov_imm(RDX, d.c as i64, I32, false);
            let g = self.link.global(b"memcpy", true);
            return self.call_symbol(g);
        }
        let (x, y) = (self.n(d.a), self.n(d.b));
        let (to, from);
        if x.op == LADDR || (y.fl & F_CALL != 0 && Self::is_leaf(x)) {
            from = self.addr(d.b);
            to = self.addr(d.a);
        } else if (x.fl | y.fl) & F_CALL == 0
            && self.spare(I64) >= 4 + x.need().max(y.need()) as u32
            || y.op == LADDR
        {
            to = self.addr(d.a);
            from = self.addr(d.b);
        } else {
            let (l, r) = self.two(d.a, d.b, NONE, NONE, true);
            (to, from) = (mem(l, 0), mem(r.base, 0));
        }
        self.move_bytes(to, Some(from), d.c as i32, 0);
        self.release(to);
        self.release(from);
    }
    fn zero(&mut self, d: &Node) {
        if d.c > 128 {
            self.into(d.a, RDI);
            self.release(reg(RDI));
            self.mov_imm(RSI, 0, I32, false);
            self.mov_imm(RDX, d.c as i64, I32, false);
            let g = self.link.global(b"memset", true);
            return self.call_symbol(g);
        }
        let m = self.addr(d.a);
        self.move_bytes(m, None, d.c as i32, d.b as u8);
        self.release(m);
    }
    #[inline(always)]
    fn arg_reg(place: u32) -> u8 {
        if place < A_FPR {
            ARGS[place as usize]
        } else {
            XMM0 + place as u8
        }
    }
    #[inline(never)]
    fn pass_on_stack(&mut self, n: u32, place: u32, kept: i32) {
        let to = mem(RSP, (place & 0xfff_ffff) as i32);
        let d = self.n(n);
        if place >= A_COPY {
            let size = self.n(d.b).b as i32;
            let from = if kept != 0 {
                mem(self.load_any(I64, NONE, mem(self.fp, kept)), 0)
            } else {
                self.addr(d.a)
            };
            if size <= 64 {
                self.move_bytes(to, Some(from), size, 0);
            } else {
                self.lea(W, RSI, from);
                self.lea(W, RDI, to);
                self.mov_imm(RCX, size as i64, I32, false);
                self.bytes(0xa4f3, 2);
            }
            return self.release(from);
        }
        let v = if kept != 0 {
            reg(self.load_any(d.ty, NONE, mem(self.fp, kept)))
        } else {
            self.reg_or_imm(n, NONE)
        };
        self.store_any(d.ty, to, v, false);
        self.release(v);
    }
    fn call(&mut self, d: &Node) -> u8 {
        let (first, count) = (d.b + 4, d.c);
        let (mut calls, mut heavy) = (0, false);
        for i in 0..count {
            let fl = self.n(self.x(first + i * 2)).fl;
            calls += (fl & F_CALL) as u32;
            heavy |= fl >= 0x20;
        }
        let direct = d.x & CALL_DIRECT != 0;
        let on_stack = self.x(d.b) != 0;
        let mut target = None;
        if !direct && (self.n(d.a).fl & F_CALL != 0 || self.n(d.a).fl >= 0x20) {
            let r = self.val(d.a, NONE);
            target = Some(self.spill_reg(I64, r));
        }
        if calls == 0 && !heavy && !on_stack {
            for i in 0..count {
                let n = self.low(self.x(first + i * 2));
                self.into(n, Self::arg_reg(self.x(first + i * 2 + 1)));
            }
        } else {
            let base = self.order.n();
            for i in 0..count {
                let (n, place) = (self.x(first + i * 2), self.x(first + i * 2 + 1));
                let x = self.n(n);
                let mut kept = 0;
                if x.fl & F_CALL != 0 {
                    calls -= 1;
                    if calls == 0 && !on_stack {
                        self.into(n, Self::arg_reg(place));
                        kept = 1;
                    } else {
                        let r = self.val(if x.op == OPAQUE { x.a } else { n }, NONE);
                        kept = self.spill_reg(x.ty, r).disp;
                    }
                }
                self.order.push(kept as u32 as u64);
            }
            for pass in 0..3 {
                for i in 0..count {
                    let (n, place, kept) = (
                        self.x(first + i * 2),
                        self.x(first + i * 2 + 1),
                        self.order[base + i] as i32,
                    );
                    let x = self.n(n);
                    if place >= A_STACK {
                        if pass == 0 {
                            self.pass_on_stack(n, place, kept);
                        }
                    } else if kept == 0 && pass == 2 - (x.fl >= 0x20) as u32 {
                        self.into(self.low(n), Self::arg_reg(place));
                    } else if kept < 0 && pass == 2 {
                        self.load_any(x.ty, Self::arg_reg(place), mem(self.fp, kept));
                    }
                }
            }
            self.order.truncate(base);
        }
        if !direct && target.is_none() {
            if d.x & CALL_VARARG != 0 {
                let r = self.val(d.a, NONE);
                self.mov(I64, R11, r);
                target = Some(reg(R11));
            } else {
                target = Some(self.operand(d.a, NONE));
            }
        }
        if d.x & CALL_VARARG != 0 {
            self.mov_imm(RAX, self.x(d.b + 1) as i64, I32, false);
        }
        match target {
            Some(o) if o.k == K_IMM => {
                self.load_op(I64, R11, o);
                self.rm(0xff, 0, 2, reg(R11));
            }
            Some(o) => self.rm(0xff, 0, 2, o),
            None => self.call_symbol(d.a),
        }
        self.free = self.pool;
        if d.x & CALL_NORETURN != 0 {
            self.live = false;
        }
        if d.x & CALL_PAIR != 0 {
            let (abi, mut gpr, mut fpr) = (self.x(d.b + 3), RAX, XMM0);
            for (v, class) in [(self.x(d.b + 2), abi & 3), (abi >> 8, abi >> 2 & 3)] {
                if class != 0 {
                    let from = if class == 1 {
                        std::mem::replace(&mut gpr, RDX)
                    } else {
                        std::mem::replace(&mut fpr, XMM0 + 1)
                    };
                    self.put(*self.var(v), from);
                }
            }
            return NONE;
        }
        if d.x & CALL_MULTI != 0 {
            let (m, abi) = (
                mem(self.fp, self.var(self.x(d.b + 2)).off),
                self.x(d.b + 3) as u8,
            );
            if abi == crate::types::ABI_X87 {
                self.rm(0xdb, 0, 7, m);
                return NONE;
            }
            let (mut gpr, mut fpr) = (RAX, XMM0);
            for i in 0..2 {
                match abi >> (i * 2) & 3 {
                    1 => self.store(I64, m.plus(i * 8), reg(std::mem::replace(&mut gpr, RDX))),
                    2 => self.store(
                        F64,
                        m.plus(i * 8),
                        reg(std::mem::replace(&mut fpr, XMM0 + 1)),
                    ),
                    _ => {}
                }
            }
            return NONE;
        }
        let r = match d.ty {
            I32 | I64 => RAX,
            F80 => return ST0,
            VOID => return NONE,
            _ => XMM0,
        };
        self.take(r);
        r
    }

    // ---- statements
    /// Eight bytes from a register of either kind.
    fn put(&mut self, v: Var, from: u8) {
        if v.reg == NOREG {
            self.store(
                if from < XMM0 { I64 } else { F64 },
                mem(self.fp, v.off),
                reg(from),
            );
        } else if (v.reg < XMM0) == (from < XMM0) {
            self.mov(v.mt, v.reg, from);
        } else {
            self.rm(P66 | E0F | 0x7e, W, from, reg(v.reg));
        }
    }
    fn case(&self, at: u32, i: u32) -> (i64, i64, u32) {
        let p = at + i * 5;
        (
            (self.x(p) as u64 | (self.x(p + 1) as u64) << 32) as i64,
            (self.x(p + 2) as u64 | (self.x(p + 3) as u64) << 32) as i64,
            self.x(p + 4),
        )
    }
    fn compare_with(&mut self, ty: u8, r: u8, v: i64) {
        if ty == I32 || fits32(v) {
            self.alu(7, ty, reg(r), imm(v as i32));
        } else {
            self.mov_imm(R11, v, I64, false);
            self.alu(7, ty, reg(r), reg(R11));
        }
    }
    fn cases(&mut self, s: &Stmt, ty: u8, r: u8, a: u32, b: u32) {
        let at = s.b + 1;
        let n = b - a;
        let (below, above) = if s.x != 0 { (2, 7) } else { (12, 15) };
        if n >= 4 {
            let (lo, hi) = (self.case(at, a).0, self.case(at, b - 1).1);
            let range = hi.wrapping_sub(lo) as u64;
            if range < n as u64 * 4 + 8 && (ty == I32 || fits32(lo.wrapping_neg())) {
                let t = self.alloc(I64);
                if lo == 0 {
                    self.mov(ty, t, r)
                } else {
                    self.lea(wide(ty), t, mem(r, (lo as i32).wrapping_neg()))
                }
                self.alu(7, ty, reg(t), imm(range as i32));
                self.jump(7, s.c);
                self.lea(W, R11, mem(RIP, 0));
                self.tables.push([self.here() - 4, at, a, b, s.c]);
                self.rm(
                    0x63,
                    W,
                    t,
                    Op {
                        k: K_MEM,
                        base: R11,
                        index: t,
                        scale: 2,
                        disp: 0,
                    },
                );
                self.alu(0, I64, reg(t), reg(R11));
                self.rm(0xff, 0, 4, reg(t));
                self.release(reg(t));
                for i in a..b {
                    let l = self.resolve(self.case(at, i).2);
                    self.labels[l] = self.labels[l].max(1);
                }
                return;
            }
            let mid = a + n / 2;
            self.compare_with(ty, r, self.case(at, mid).0);
            self.bytes(0x800f | ((below ^ 1) as u64) << 8, 6);
            let upper = self.here() - 4;
            self.cases(s, ty, r, a, mid);
            self.patch(upper, self.here());
            return self.cases(s, ty, r, mid, b);
        }
        for i in a..b {
            let (lo, hi, l) = self.case(at, i);
            self.compare_with(ty, r, lo);
            if lo == hi {
                self.jump(4, l);
            } else {
                self.jump(below, s.c);
                self.compare_with(ty, r, hi);
                self.jump(above ^ 1, l);
            }
        }
        self.jump(16, s.c);
    }
    fn epilogue(&mut self) {
        if self.fp == RBP {
            if self.saved == 0 {
                return self.bytes(0xc3c9, 2);
            }
            self.lea(W, RSP, mem(RBP, -8 * self.saved as i32));
        }
        for i in (0..self.saved).rev() {
            let r = self.pushed[i as usize];
            if r >= 8 {
                self.bytes(0x5841 | ((r & 7) as u64) << 8, 2)
            } else {
                self.b(0x58 | r)
            }
        }
        if self.fp == RBP {
            self.bytes(0xc35d, 2)
        } else {
            self.b(0xc3)
        }
    }
    /// The variables that are used most get the registers. Scopes that do not overlap share them.
    fn allocate(&mut self, f: &FnIr) -> u32 {
        let o = self.tuning;
        self.order.clear();
        for i in 0..f.nparams {
            let (v, place) = (
                self.extra[f.params + i * 4],
                self.extra[f.params + i * 4 + 1],
            );
            let d = &mut self.vars[v];
            d.fl |= V_PARAM;
            if place < A_STACK {
                d.hint = Self::arg_reg(place);
                d.weight += if d.weight != 0 { 16 } else { 0 };
            }
        }
        if f.flags & FN_INLINED != 0 {
            // A copy of a variable that nothing can change in the meantime is that variable.
            for v in 1..f.var1 {
                let d = self.vars[v];
                if d.same != 0
                    && self.vars[d.same].fl
                        & if d.mt == AGG {
                            V_ESCAPES
                        } else {
                            V_ADDR | V_VOLATILE
                        }
                        == 0
                {
                    self.vars[v].fl |= V_SAME | V_FIXED;
                    self.order.push(v as u64);
                }
            }
            for &v in self.order.all() {
                let d = self.vars[v as u32];
                let (mut of, mut into) = (d.same, d.off as u32);
                while self.vars[of].fl & V_SAME != 0 {
                    into += self.vars[of].off as u32;
                    of = self.vars[of].same;
                }
                self.vars[of].weight += d.weight;
                self.vars[of].fl |= d.fl & V_ZEXT;
                (
                    self.vars[v as u32].scope,
                    self.vars[v as u32].addrs,
                    self.vars[v as u32].weight,
                ) = (of, into, 0);
            }
            self.order.clear();
        }
        if f.flags & FN_TWICE == 0 && o.allocates_registers {
            for v in 1..f.var1 {
                let d = &self.vars[v];
                if d.fl & (V_ADDR | V_VOLATILE) == 0 && d.mt <= F64 && d.weight != 0 {
                    self.order.push((!d.weight as u64) << 32 | v as u64);
                }
            }
        }
        let order = self.order.all_mut();
        order.sort_unstable();
        let mut used = 0u32;
        for &e in order.iter() {
            let d = self.vars[e as u32];
            let s = self.scopes[d.scope];
            let mut busy = s.own | s.down;
            let mut p = s.parent;
            while p != 0 {
                busy |= self.scopes[p].own;
                p = self.scopes[p].parent;
            }
            let mut room = 0;
            if s.calls == 0 {
                room = !busy & if d.mt <= I64 { 0x07c0 } else { 0x7f00_0000 };
            } else if d.fl & V_SHORT != 0 {
                room = !busy & if d.mt <= I64 { 0x0400 } else { 0x7f00_0000 };
            }
            if d.mt <= I64 && room == 0 {
                room = !busy & used;
                if room == 0 && d.weight >= 40 {
                    room = !busy & 0xf008;
                }
            }
            if room == 0 {
                continue;
            }
            let r = if d.hint < 32 && room >> d.hint & 1 != 0 {
                d.hint as u32
            } else if room & 0xf008 != 0 {
                room.trailing_zeros()
            } else {
                31 - room.leading_zeros()
            };
            used |= 1 << r & 0xf008;
            self.vars[e as u32].reg = r as u8;
            self.scopes[d.scope].own |= 1 << r;
            let mut p = s.parent;
            while p != 0 && self.scopes[p].down >> r & 1 == 0 {
                self.scopes[p].down |= 1 << r;
                p = self.scopes[p].parent;
            }
        }
        self.order.clear();
        used
    }
    /// Returns the bytes below the frame pointer.
    fn lay_out(&mut self, f: &FnIr, start: u32, incoming: i32) -> (u32, bool) {
        for i in 0..f.nparams {
            let (v, place) = (
                self.extra[f.params + i * 4],
                self.extra[f.params + i * 4 + 1],
            );
            if place >= A_STACK && self.vars[v].reg == NOREG {
                self.vars[v].fl |= V_FIXED;
                self.vars[v].off = incoming + (place & 0xfff_ffff) as i32;
            }
        }
        let small = |d: &Var| d.size <= 8 && d.align <= 8;
        for s in f.scope0..f.scope1 {
            (self.scopes[s].size, self.scopes[s].size2) = (0, 0);
        }
        for v in 1..f.var1 {
            let d = &mut self.vars[v];
            if d.reg == NOREG && d.fl & V_FIXED == 0 && (d.weight != 0 || d.fl & V_ADDR != 0) {
                let s = &mut self.scopes[d.scope];
                let size = if small(d) { &mut s.size } else { &mut s.size2 };
                *size = align_up((*size + d.size) as u64, d.align.clamp(1, 16) as u64) as u32;
                d.off = *size as i32;
            }
        }
        let (mut most, mut most2) = (0, 0);
        for s in f.scope0..f.scope1 {
            let p = self.scopes[self.scopes[s].parent];
            let d = &mut self.scopes[s];
            d.down = p.down | d.own;
            d.base = p.base + ((p.size + 7) & !7);
            d.base2 = p.base2 + ((p.size2 + 15) & !15);
            most = most.max(d.base + d.size);
            most2 = most2.max(d.base2 + d.size2);
        }
        let start2 = if most2 != 0 {
            (start + most + 15) & !15
        } else {
            (start + most + 7) & !7
        };
        for v in 1..f.var1 {
            let d = &mut self.vars[v];
            if d.reg == NOREG && d.fl & V_FIXED == 0 {
                let s = &self.scopes[d.scope];
                d.off = -((if small(d) {
                    start + s.base
                } else {
                    start2 + s.base2
                }) as i32
                    + d.off);
            }
        }
        if f.flags & FN_INLINED != 0 {
            for v in 1..f.var1 {
                let d = self.vars[v];
                if d.fl & V_SAME != 0 {
                    (self.vars[v].reg, self.vars[v].off) = (
                        self.vars[d.scope].reg,
                        self.vars[d.scope].off + d.addrs as i32,
                    );
                }
            }
        }
        (start2 + ((most2 + 7) & !7), most2 != 0)
    }
    fn receive(&mut self, f: &FnIr, incoming: i32) {
        let (mut waiting, mut parameter_in) = (0u32, [0; 32]);
        for i in 0..f.nparams {
            let p = f.params + i * 4;
            let (d, place, mt) = (
                self.vars[self.extra[p]],
                self.extra[p + 1],
                self.extra[p + 3] as u8,
            );
            if place >= A_STACK || (d.weight == 0 && d.fl & V_ADDR == 0) {
                continue;
            }
            let from = Self::arg_reg(place);
            if d.reg == NOREG {
                self.store(
                    mt,
                    mem(self.fp, d.off + self.extra[p + 2] as i32),
                    reg(from),
                );
            } else {
                waiting |= 1 << from;
                parameter_in[from as usize] = p;
            }
        }
        let mut sources = waiting;
        // A register is written when its argument has been moved away.
        let mut moved = NONE;
        while waiting != 0 {
            let mut progress = false;
            let mut left = waiting;
            while left != 0 {
                let from = left.trailing_zeros() as u8;
                left &= left - 1;
                let d = self.vars[self.extra[parameter_in[from as usize]]];
                if d.reg != from && sources >> d.reg & 1 != 0 {
                    continue;
                }
                let at = if from == moved { R11 } else { from };
                if d.mt < I32 {
                    self.load(d.mt, d.reg, reg(at));
                } else if d.reg < XMM0 && at >= XMM0 {
                    self.put(d, at);
                } else if d.reg != at || (d.mt == I32 && d.fl & V_ZEXT != 0) {
                    self.mov(d.mt, d.reg, at);
                }
                sources &= !(1 << from);
                waiting &= !(1 << from);
                progress = true;
            }
            if !progress {
                moved = waiting.trailing_zeros() as u8;
                self.mov(I64, R11, moved);
                sources &= !(1 << moved);
            }
        }
        for i in 0..f.nparams {
            let p = f.params + i * 4;
            let (d, place) = (self.vars[self.extra[p]], self.extra[p + 1]);
            if place >= A_STACK && d.reg != NOREG {
                self.load(
                    d.mt,
                    d.reg,
                    mem(self.fp, incoming + (place & 0xfff_ffff) as i32),
                );
            }
        }
    }
    fn count(&mut self, amount: i32, id: u32) {
        self.alu(5, I32, mem(RIP, self.counter as i32), imm(amount));
        self.bytes(0x880f, 6);
        self.cold.push([self.here() - 4, id]);
    }
    fn function(&mut self, stmts: &[Stmt], back: &UVec<u8>, f: &FnIr) {
        let used = self.allocate(f)
            | if f.flags & FN_SAVE_ALL != 0 {
                0xf008
            } else {
                0
            };
        for r in CALLEE {
            if used >> r & 1 != 0 {
                self.pushed[self.saved as usize] = r;
                self.saved += 1;
            }
        }
        if self.tuning.threshold != 0 && f.flags & (FN_TWICE | FN_NO_TIER) == 0 {
            self.counter = self.link.call_slot(f.func) + 8;
            let start = self.tuning.threshold.saturating_mul(f.node1 + f.stmt1);
            self.link.store(self.counter, start.min(1 << 30) as u64);
        }
        let mut framed = self.scopes[f.scope0].calls != 0
            || f.flags & (FN_VARARG | FN_ALLOCA | FN_FRAME) != 0
            || (self.counter != 0 && f.flags & (FN_LOOPS | FN_LABELADDR) != 0);
        loop {
            let incoming = if framed {
                16
            } else {
                8 + 8 * self.saved as i32
            };
            let (bytes, aligned) =
                self.lay_out(f, if framed { self.saved * 8 } else { 0 }, incoming);
            if framed || (bytes <= 96 && !aligned) {
                self.fp = if framed { RBP } else { RSP };
                self.failed = false;
                self.emit(stmts, back, f, bytes as i32, incoming);
                if !self.failed {
                    return;
                }
            }
            framed = true;
        }
    }
    fn emit(&mut self, stmts: &[Stmt], back: &UVec<u8>, f: &FnIr, bytes: i32, incoming: i32) {
        let l = &mut *self.link;
        let start = l.bump(CODE, 0, l.syms[f.func].align.max(16) as u64);
        if l.error.is_some() {
            return;
        }
        self.pc = (start - self.origin) as usize;
        l.syms[f.func].addr = l.base + start as u64;
        self.labels.fill(self.alias.len(), 0);
        self.tables.clear();
        self.addresses.clear();
        self.cold.clear();
        if self.counter != 0 {
            self.count(self.tuning.call_cost, 0);
        }
        if self.fp == RBP {
            self.bytes(0xe589_4855, 4);
        }
        for i in 0..self.saved {
            let r = self.pushed[i as usize];
            if r >= 8 {
                self.bytes(0x5041 | ((r & 7) as u64) << 8, 2)
            } else {
                self.b(0x50 | r)
            }
        }
        let mut frame = 0;
        if self.fp == RBP {
            self.bytes(0xec8148, 7);
            frame = self.here() - 4;
        }
        if f.flags & FN_VARARG != 0 {
            let area = mem(RBP, self.vars[f.save_area].off);
            for i in f.gprs..6 {
                self.store(I64, area.plus(i as i32 * 8), reg(ARGS[i as usize]));
            }
            self.bytes(0xc084, 2);
            let none = self.short(4);
            for i in 0..8 {
                self.rm(E0F | 0x29, 0, XMM0 + i, area.plus(48 + i as i32 * 16));
            }
            self.land(none);
        }
        self.receive(f, incoming);
        self.pool = (GPR_TEMPS | FPR_TEMPS) & !(self.scopes[f.scope0].down as u64);
        self.free = self.pool;
        self.spill_max = bytes;
        self.live = true;
        let (mut i, mut behind_needless_jump) = (0, 0);
        while i < stmts.len() {
            let s = stmts[i];
            i += 1;
            if s.op == S_LABEL {
                self.live = self.live
                    || self.labels[s.a] != 0
                    || back[s.a] != 0
                    || (s.b != 0 && self.labels[self.resolve(s.b)] != 0);
                if self.live {
                    self.place(s.a);
                    if s.x == 1 && self.counter != 0 {
                        self.count(1, if s.c != 0 { s.c } else { crate::tier::NOWHERE });
                    }
                }
                continue;
            }
            if s.op == S_SCOPE {
                self.pool = (GPR_TEMPS | FPR_TEMPS) & !(self.scopes[s.a].down as u64);
                self.free = self.pool;
                continue;
            }
            if !self.live {
                continue;
            }
            self.spill = bytes;
            match s.op {
                S_EVAL => self.effect(s.a),
                S_BRT | S_BRF => {
                    // A branch around a jump is a branch to its target.
                    let mut j = i;
                    while stmts[j].op == S_SCOPE || stmts[j].op == S_NOP {
                        j += 1;
                    }
                    if stmts[j].op == S_JMP && self.falls_into(stmts, j + 1, s.b) {
                        self.branch(s.a, s.op != S_BRT, stmts[j].b);
                        behind_needless_jump = j + 1;
                    } else {
                        self.branch(s.a, s.op == S_BRT, s.b);
                    }
                }
                S_JMP => {
                    if i != behind_needless_jump && !self.falls_into(stmts, i, s.b) {
                        self.jump(16, s.b);
                        self.live = false;
                    }
                }
                S_RET | S_RET2 => {
                    if s.op == S_RET2 {
                        let (x, y) = (self.n(s.a).ty <= I64, self.n(s.b).ty <= I64);
                        self.into(
                            s.b,
                            if y {
                                if x { RDX } else { RAX }
                            } else if x {
                                XMM0
                            } else {
                                XMM0 + 1
                            },
                        );
                    }
                    if s.a != 0 {
                        match self.n(s.a).ty {
                            F80 => {
                                self.val(s.a, NONE);
                            }
                            ty => self.into(self.low(s.a), if ty <= I64 { RAX } else { XMM0 }),
                        }
                    }
                    self.free = self.pool;
                    if self.live {
                        if self.saved == 0 {
                            self.epilogue();
                        } else if stmts[i..]
                            .iter()
                            .take(6)
                            .any(|s| !matches!(s.op, S_SCOPE | S_NOP | S_RET))
                            || stmts.len() - i > 6
                        {
                            self.jump(16, self.exit);
                        } else {
                            break;
                        }
                    }
                    self.live = false;
                }
                S_SWITCH => {
                    let r = self.val(s.a, NONE);
                    self.cases(&s, self.n(s.a).ty, r, 0, self.x(s.b));
                    self.release(reg(r));
                    self.live = false;
                }
                S_IJMP if self.counter != 0 => {
                    self.into(s.a, RAX);
                    self.count(1, crate::tier::DISPATCH);
                    self.rm(0xff, 0, 4, reg(RAX));
                    self.free = self.pool;
                    self.live = false;
                }
                S_IJMP => {
                    let o = self.operand(s.a, NONE);
                    let o = if o.k == K_IMM {
                        reg(self.to_reg(I64, o, NONE))
                    } else {
                        o
                    };
                    self.rm(0xff, 0, 4, o);
                    self.release(o);
                    self.live = false;
                }
                _ => {}
            }
            debug_assert!(
                self.free == self.pool || self.link.error.is_some(),
                "register leak {:x} {:x} in {}",
                self.free,
                self.pool,
                lossy(self.link.name(self.func))
            );
        }
        if self.live || self.labels[self.exit] != 0 || self.counter != 0 {
            self.place(self.exit);
            self.epilogue();
        }
        if frame != 0 {
            let size = ((self.spill_max + self.out + 15) & !15) - self.saved as i32 * 8;
            self.set_word(frame, size as u32);
        }
        let counter_ran_out = self.link.counter_ran_out;
        for i in 0..self.cold.n() {
            let [at, id] = self.cold[i];
            // Pushes what has become hot and where to go on.
            self.patch(at, self.here());
            debug_assert!(self.fp == RBP || id == 0);
            self.bytes(0x68 | (id as u64) << 8, 5);
            self.bytes(0x68 | (f.func as u64) << 8, 5);
            self.bytes(
                0xe8 | (counter_ran_out.wrapping_sub(self.here() + 5) as u64) << 8,
                5,
            );
            self.bytes(
                0xe9 | ((at + 4).wrapping_sub(self.here() + 5) as u64) << 8,
                5,
            );
        }
        for i in 0..self.tables.n() {
            let [at, cases, a, b, default] = self.tables[i];
            self.pc += self.here().wrapping_neg() as usize & 3;
            let table = self.here();
            self.set_word(at, table - (at + 4));
            let mut next = self.case(cases, a).0;
            let other = self.target(default).wrapping_sub(table);
            for i in a..b {
                let (lo, hi, to) = self.case(cases, i);
                while next != lo {
                    self.bytes(other as u64, 4);
                    next = next.wrapping_add(1);
                }
                let to = self.target(to).wrapping_sub(table);
                for _ in 0..=hi.wrapping_sub(lo) {
                    self.bytes(to as u64, 4);
                }
                next = hi.wrapping_add(1);
            }
        }
        for i in 0..self.addresses.n() {
            let [at, label] = self.addresses[i];
            self.set_word(at, self.target(label).wrapping_sub(at + 4));
        }
        *self.room() = [0; 16];
        self.link.end_function(self.origin as usize + self.pc);
        if self.failed {
            return;
        }
        for i in 0..self.link.labels.n() {
            let [at, label, other] = self.link.labels[i];
            if other == 0 {
                let address = self.link.base + self.target(label) as u64;
                self.link.write(at, &address.to_le_bytes());
                self.link.absolute.push(at);
            } else {
                let d = self
                    .target(label)
                    .wrapping_sub(self.target(other & 0xff_ffff));
                let bytes = (d as i32 as i64).to_le_bytes();
                self.link.write(at, &bytes[..(other >> 24) as usize]);
            }
        }
        self.link.labels.clear();
        let size = self.here() - start;
        self.link.syms[f.func].size = size;
    }
    /// Whether nothing but labels lies between here and the label.
    #[inline(always)]
    fn falls_into(&self, stmts: &[Stmt], mut i: usize, l: u32) -> bool {
        let l = self.resolve(l);
        loop {
            let s = &stmts[i];
            if s.op == S_LABEL {
                if s.a == l {
                    return true;
                }
            } else if s.op != S_SCOPE && s.op != S_NOP {
                return false;
            }
            i += 1;
        }
    }
}
