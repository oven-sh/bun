use crate::a64::*;
use crate::abi::{parts, pieces_to_copy};
use crate::asm::{Bound, HAS_TO_BE_CONSTANT, Manner};
use crate::float::{Format, LongDouble};
use crate::frame::{Registers, Side, Variables};
use crate::ir::*;
use crate::link::*;
use crate::program::Tuning;
use crate::target::System;
use crate::tier::{Frame, Save};
use crate::util::*;
use core::mem::take;
use core::ops::Range;

const X0: u8 = 0;
/// For addresses, from one instruction to the next.
const X16: u8 = 16;
/// The same for values.
const X17: u8 = 17;
const FP: u8 = 29;
const LR: u8 = 30;
const ZR: u8 = 31;
const V0: u8 = 32;
const V30: u8 = 62;
const V31: u8 = 63;
const SP: u8 = 64 | 31;
const NONE: u8 = 128 | 31;
const GPRS: u64 = 0xffff_ffff;
const TEMPS: u64 = 0x3fff_00ff_0000_ffff;
const NOT_FOR_ARGUMENTS: u64 = 0xffff_0000_0000_fe00;
/// That leaves x8 to x12 and v26 to v29 to expressions.
static REGISTERS: Registers = Registers {
    temps: [TEMPS & GPRS, TEMPS & !GPRS],
    between_calls: [0xe0ff, 0x03ff_00ff << 32],
    of_no_argument: [0xe000, 0x03ff << 48],
    saved: [0x1ff8_0000, 0xff << 40],
    widest_saved: F64,
    weight_worth_saving: [32, 24],
    of_argument: arg_reg,
};
/// While the frame is taken down ahead of a call.
pub(crate) const REGISTER_OF_CALLEE: u8 = 15;
pub(crate) const REGISTER_OF_TARGET: u8 = 9;
pub(crate) const FIRST_FPR: u8 = V0;

/// Writes `.xdata` records. They have a step for every instruction of the prologue, the last first.
pub(crate) fn describe_frame(link: &mut Link, frame: &Frame<'_>, bytes_of_home: u8) {
    const SAVE_FPLR_X: u8 = 0x80;
    const ADD_FP: u8 = 0xe2;
    const NOP: u8 = 0xe3;
    const END: u8 = 0xe4;
    const END_C: u8 = 0xe5;
    const SAVE_ONE_OR_PAIR: [[u16; 2]; 2] = [[0xd000, 0xc800], [0xdc00, 0xd800]];
    const FIRST_SAVED: [u32; 2] = [19, V0 as u32 + 8];
    const MOST_BYTES: u32 = ((1 << 18) - 1) * 4;
    let saved = frame.bytes_saved();
    let (mut saves, mut left) = (Vec::new(), frame.saves);
    while let [it, rest @ ..] = left {
        let class = (it.register >= V0 as u32) as usize;
        let is_pair = rest.first().map(|next| next.register) == Some(it.register + 1);
        let number = (it.register - FIRST_SAVED[class]) as u16;
        let place = (saved + it.offset_from_frame_pointer) as u16 / 8;
        saves.push(SAVE_ONE_OR_PAIR[class][is_pair as usize] | number << 6 | place);
        left = &rest[is_pair as usize..];
    }
    let mut steps = vec![END_C, ADD_FP, saved as u8 / 8];
    steps.extend(saves.iter().rev().flat_map(|step| step.to_be_bytes()));
    if saved != 0 {
        steps.push(saved as u8 / 16);
    }
    steps.push(SAVE_FPLR_X | 1);
    if bytes_of_home != 0 {
        steps.extend([NOP, NOP, NOP, bytes_of_home / 16]);
    }
    let Range { start, end } = frame.code;
    steps.extend((start..frame.prologue.start).step_by(4).map(|_| NOP));
    steps.push(END);
    for piece in (start..end).step_by(MOST_BYTES as usize) {
        // Only the first has the prologue.
        let steps = &steps[(piece == start) as usize..];
        let words = steps.len().div_ceil(4);
        let header = (words as u32) << 27
            | (!frame.handler.is_empty() as u32) << 20
            | (end - piece).min(MOST_BYTES).div_ceil(4);
        let mut record = [&header.to_le_bytes(), steps].concat();
        record.resize(4 + words * 4, END);
        record.extend(&frame.handler);
        let record = link.literal(&record, 4);
        link.note_handler(record + 4 + words as u32 * 4, &frame.handler);
        link.functions.extend([piece, record]);
    }
}

pub(crate) const REACH_OF_CALL: u32 = 128 << 20;
const PLACED: u32 = 1 << 31;

#[inline(always)]
fn bit(r: u8) -> u64 {
    1 << (r & 63)
}
fn arg_reg(place: u32) -> u8 {
    place as u8 + if place < A_FPR { X0 } else { V0 }
}
fn adrp(d: u8, at: u32, target: i64) -> u32 {
    let pages = ((target >> 12) - (at >> 12) as i64) as u32;
    ADRP | (pages & 3) << 29 | (pages >> 2 & 0x7_ffff) << 5 | d as u32
}
fn address_in(d: u8, at: u32, target: u32) -> [u32; 2] {
    let add = rrr(WIDE | ADD_IMM | (target & 0xfff) << 10, d, d, 0);
    [adrp(d, at, target as i64), add]
}
fn word_in(d: u8, at: u32, slot: u32) -> [u32; 2] {
    let load = rrr(LOADS[I64 as usize] | (slot & 0xfff) >> 3 << 10, d, d, 0);
    [adrp(d, at, slot as i64), load]
}
fn write_code(l: &mut Link, at: u32, code: &[u32]) {
    for (i, ins) in code.iter().enumerate() {
        l.write(at + i as u32 * 4, &ins.to_le_bytes());
    }
}

/// A jump through the slot, and what the slot leads to at first.
pub(crate) fn write_stub(l: &mut Link, slot: u32, g: u32) -> u32 {
    let at = l.bump(STUBS, 24, l.syms[g].align.max(8) as u64);
    let [page, load] = word_in(X16, at, slot);
    let code = [
        page,
        load,
        rrr(BR_REG, 0, X16, 0),
        MOVZ | (g & 0xffff) << 5 | X17 as u32,
        MOVK | 1 << 21 | g >> 16 << 5 | X17 as u32,
        aimed(B_IMM, at + 20, l.first_call).expect("lies in the same area"),
    ];
    write_code(l, at, &code);
    l.write(slot, &(l.base + at as u64 + 12).to_le_bytes());
    at
}
/// There is no way back.
pub(crate) fn divert_to_compiler(l: &mut Link, from: u32, number: u32) -> bool {
    let detour = l.bump(CODE, 20, 4);
    let [page, add] = address_in(X16, detour, l.first_call);
    let code = [
        page,
        add,
        MOVZ | (number & 0xffff) << 5 | X17 as u32,
        MOVK | 1 << 21 | number >> 16 << 5 | X17 as u32,
        rrr(BR_REG, 0, X16, 0),
    ];
    write_code(l, detour, &code);
    let jump = aimed(B_IMM, from, detour);
    jump.inspect(|&it| write_code(l, from, &[it])).is_some()
}
pub(crate) fn write_jump_through(l: &mut Link, area: usize, slot: u32) -> u32 {
    let at = l.bump(area, 12, 4);
    let [page, load] = word_in(X16, at, slot);
    write_code(l, at, &[page, load, rrr(BR_REG, 0, X16, 0)]);
    l.note_distance(at, Depends::Page21, slot);
    at
}
/// Unless the slot holds zero.
pub(crate) fn write_jump_with_argument(l: &mut Link, argument: u32, slot: u32) -> u32 {
    let at = l.bump(CODE, 28, 4);
    write_code(l, at, &address_in(0, at, argument));
    l.note_distance(at, Depends::Page21, argument);
    write_code(l, at + 8, &word_in(X16, at + 8, slot));
    l.note_distance(at + 8, Depends::Page21, slot);
    // cbz x16, end; br x16; end: ret
    write_code(l, at + 16, &[0xb400_0050, 0xd61f_0200, 0xd65f_03c0]);
    at
}
/// To where the slot leads.
pub(crate) fn write_copy_through(l: &mut Link, slot: u32, value: u32, bytes: u32) -> u32 {
    let (at, wide) = (l.bump(CODE, 28, 4), (bytes & 8) << 27);
    write_code(l, at, &word_in(X16, at, slot));
    l.note_distance(at, Depends::Page21, slot);
    write_code(l, at + 8, &address_in(X17, at + 8, value));
    l.note_distance(at + 8, Depends::Page21, value);
    // ldr w17, [x17]; str w17, [x16]; ret
    write_code(
        l,
        at + 16,
        &[0xb940_0231 | wide, 0xb900_0211 | wide, 0xd65f_03c0],
    );
    at
}
/// `ldr x16, context; stp x16, x17, [sp, #-16]!; ldr x16, to; br x16`
pub(crate) fn write_way_into_compiler(l: &mut Link, context: u64, to: u64) -> u32 {
    let mut code: Vec<u32> = touch_stack(l).collect();
    code.extend([0x5800_0090, 0xa9bf_47f0, 0x5800_0090, 0xd61f_0200]);
    let words = code.len() as u32 * 4;
    let at = l.bump(STUBS, words as u64 + 16, 8);
    write_code(l, at, &code);
    l.write(at + words, &context.to_le_bytes());
    l.write(at + words + 8, &to.to_le_bytes());
    at
}
fn touch_stack(l: &Link) -> impl Iterator<Item = u32> + use<> {
    l.places_to_touch().iter().flat_map(|&bytes| {
        let amount = match bytes >> 12 {
            0 => bytes << 10,
            pages => 1 << 22 | pages << 10,
        };
        [
            rrr(WIDE | SUB_IMM | amount, X16, SP, 0),
            rrr(LOADS[I64 as usize], ZR, X16, 0),
        ]
    })
}
/// In the link of a chain: this is not a call, and the next word has the register that is to get the address.
const WANTS_ADDRESS: u32 = 1;
pub(crate) fn patch(l: &mut Link, mut at: u32, target: u32) {
    while at != 0 {
        let link = u32::from_le_bytes(l.read_array(at));
        if link & WANTS_ADDRESS != 0 {
            let [d] = l.read_array(at + 4);
            write_code(l, at, &address_in(d, at, target));
            l.note_distance(at, Depends::Page21, target);
        } else {
            write_code(l, at, &[aimed(BL, at, target).unwrap_or(0)]);
        }
        at = link & !WANTS_ADDRESS;
    }
}

#[derive(Copy, Clone)]
#[repr(C, align(8))]
struct Mem {
    base: u8,
    index: u8,
    /// The bits of the instruction that say what is done with the index. Without one, `THEN_ADDS` or nothing.
    how: u16,
    disp: i32,
}
/// `disp` is added to `base` after the access.
const THEN_ADDS: u16 = 1 << 10;
#[inline(always)]
fn mem(base: u8, disp: i32) -> Mem {
    Mem {
        base,
        index: NONE,
        how: 0,
        disp,
    }
}
impl Mem {
    fn plus(self, d: i32) -> Mem {
        mem(self.base, self.disp.wrapping_add(d))
    }
}
/// An address and a value.
#[repr(C)]
struct Access {
    m: Mem,
    v: u8,
}

/// How far the branches of a function have to get.
#[derive(Copy, Clone, PartialEq, Eq, PartialOrd, Ord)]
enum Reach {
    Within32Kb,
    Within1Mb,
    Anywhere,
}

/// What stays from one function to the next.
#[derive(Default)]
pub(crate) struct Generator {
    labels: UVec<u32>,
    order: UVec<u64>,
    jumps: UVec<[u32; 2]>,
    tables: UVec<[u32; 5]>,
    addresses: UVec<[u32; 2]>,
    cold: UVec<[u32; 2]>,
    awaited: UVec<[u32; 2]>,
    exit: u32,
    /// To the function in `REGISTER_OF_CALLEE`.
    exit_by_call: u32,
}

struct Gen<'a> {
    pc: usize,
    code: Vec<u8>,
    /// Where `code` lies.
    origin: u32,
    /// The instructions that lead to a page, and to where.
    distances: Vec<[u32; 2]>,
    nodes: &'a [Node],
    vars: &'a mut UVec<Var>,
    scopes: &'a mut UVec<Scope>,
    extra: &'a UVec<u32>,
    alias: &'a UVec<u32>,
    link: &'a mut Link,
    tuning: &'a Tuning,
    free: u64,
    pool: u64,
    saved: u64,
    /// They keep what the function has put there, even if they are saved.
    of_globals: u64,
    /// The compiler would destroy them, so only a call gets there.
    hides_values: bool,
    side: Side,
    framed: bool,
    moves_sp: bool,
    /// The stack only grows by a page at a time.
    probes_stack: bool,
    describes_frames: bool,
    begin_of_prologue: u32,
    tries: Vec<[u32; 4]>,
    /// Of the registers that are put ahead of the arguments on the stack.
    bytes_of_home: i32,
    reach: Reach,
    live: bool,
    failed: bool,
    spill: i32,
    spill_max: i32,
    out: i32,
    counter: u32,
    func: u32,
    s: Generator,
}

impl Generator {
    pub(crate) fn generate(&mut self, ir: &mut Ir, f: &FnIr, link: &mut Link, tuning: &Tuning) {
        const NODES_IN_32_KB: u32 = 8000;
        (self.exit, self.exit_by_call) = (ir.alias.add(0), ir.alias.add(0));
        ir.back.extend(&[0, 0]);
        let is_windows = link.target.system == System::Windows;
        let mut g = Gen {
            pc: 0,
            code: take(&mut link.pieces[CODE].bytes),
            origin: link.pieces[CODE].at,
            distances: Vec::new(),
            nodes: ir.nodes.all(),
            vars: &mut ir.vars,
            scopes: &mut ir.scopes,
            extra: &ir.extra,
            alias: &ir.alias,
            link,
            tuning,
            free: 0,
            pool: 0,
            saved: 0,
            of_globals: 0,
            hides_values: f.flags & FN_HIDES_VALUES != 0,
            side: Side::AboveFramePointer,
            framed: false,
            moves_sp: f.out != 0 || f.flags & (FN_ALLOCA | FN_ASM) != 0,
            probes_stack: is_windows,
            describes_frames: is_windows,
            begin_of_prologue: 0,
            tries: Vec::new(),
            bytes_of_home: 64 * (is_windows && f.flags & FN_VARARG != 0) as i32,
            reach: if f.node1 + f.stmt1 < NODES_IN_32_KB {
                Reach::Within32Kb
            } else {
                Reach::Within1Mb
            },
            live: false,
            failed: false,
            spill: 0,
            spill_max: 0,
            out: (f.out as i32 + 15) & !15,
            counter: 0,
            func: f.func,
            s: take(self),
        };
        g.function(ir.stmts.slice(0, f.stmt1), &ir.back, f);
        g.link.pieces[CODE].bytes = g.code;
        *self = g.s;
    }
    pub(crate) fn place_of(&self, ir: &Ir, l: u32) -> u32 {
        self.labels[resolve(&ir.alias, if l == 0 { self.exit } else { l })] & !PLACED
    }
}

impl<'a> Gen<'a> {
    // ---- encoding
    #[cold]
    #[inline(never)]
    fn grow(&mut self) {
        self.code.resize(self.pc + (1 << 14), 0);
    }
    #[inline(always)]
    fn ins(&mut self, ins: u32) {
        if self.pc + 4 > self.code.len() {
            self.grow();
        }
        *chunk_mut(&mut self.code, self.pc) = ins.to_le_bytes();
        self.pc += 4;
    }
    #[inline(always)]
    fn rrr(&mut self, ins: u32, d: u8, n: u8, m: u8) {
        self.ins(rrr(ins, d, n, m));
    }
    #[inline(always)]
    fn rr(&mut self, ins: u32, d: u8, n: u8) {
        self.ins(rrr(ins, d, n, 0));
    }
    #[inline(always)]
    fn here(&self) -> u32 {
        self.origin.wrapping_add(self.pc as u32)
    }
    fn word(&self, at: u32) -> u32 {
        u32::from_le_bytes(*chunk(&self.code, (at - self.origin) as usize))
    }
    fn set_word(&mut self, at: u32, v: u32) {
        *chunk_mut(&mut self.code, (at - self.origin) as usize) = v.to_le_bytes();
    }
    fn mov(&mut self, ty: u8, d: u8, s: u8) {
        match ty {
            ..=I64 => self.rrr(wide(ty) | ORR_REG, d, ZR, s),
            F80.. => self.rrr(0x4ea0_1c00, d, s, s),
            _ => self.rr(FMOV | double(ty), d, s),
        }
    }
    fn mov_imm(&mut self, ty: u8, d: u8, v: i64) {
        set_to_number(ty, d, v, |it| self.ins(it));
    }
    fn add_imm(&mut self, ty: u8, d: u8, n: u8, c: i64) {
        let c = if ty == I64 { c } else { c as i32 as i64 };
        let (magnitude, ins) = (c.unsigned_abs(), if c < 0 { SUB_IMM } else { ADD_IMM });
        if magnitude < 1 << 12 {
            return self.rr(wide(ty) | ins | (magnitude as u32) << 10, d, n);
        }
        if magnitude < 1 << 24 {
            let (high, low) = (magnitude as u32 >> 12, magnitude as u32 & 0xfff);
            self.rr(wide(ty) | ins | 1 << 22 | high << 10, d, n);
            if low != 0 {
                self.rr(wide(ty) | ins | low << 10, d, d);
            }
            return;
        }
        self.mov_imm(ty, X17, c);
        let whole = if ty == I64 { UXTX } else { UXTW };
        self.rrr(wide(ty) | ADD_REG | EXTENDS | whole, d, n, X17);
    }
    fn compare_with(&mut self, ty: u8, r: u8, c: i64) {
        let c = if ty == I64 { c } else { c as i32 as i64 };
        let (magnitude, ins) = (c.unsigned_abs(), if c < 0 { ADD_IMM } else { SUB_IMM });
        if magnitude < 1 << 12 {
            self.rr(
                wide(ty) | ins | SETS_FLAGS | (magnitude as u32) << 10,
                ZR,
                r,
            );
        } else if magnitude < 1 << 24 && magnitude & 0xfff == 0 {
            let shifted = 1 << 22 | magnitude as u32 >> 2;
            self.rr(wide(ty) | ins | SETS_FLAGS | shifted, ZR, r);
        } else {
            self.mov_imm(ty, X16, c);
            self.rrr(wide(ty) | SUB_REG | SETS_FLAGS, ZR, r, X16);
        }
    }
    fn logical_imm(&mut self, ins: u32, ty: u8, d: u8, n: u8, c: i64) {
        if let Some(mask) = bitmask(ty, c) {
            return self.rr(wide(ty) | (ins ^ TO_IMM) | mask, d, n);
        }
        self.mov_imm(ty, X17, c);
        self.rrr(wide(ty) | ins, d, n, X17);
    }
    fn bitfield(&mut self, ins: u32, ty: u8, d: u8, n: u8, immr: u32, imms: u32) {
        self.rr(
            wide(ty) | wide(ty) >> 9 | ins | immr << 16 | imms << 10,
            d,
            n,
        );
    }
    fn extend(&mut self, mt: u8, d: u8, n: u8) {
        let ins = if mt == I8 || mt == I16 { SBFM } else { UBFM };
        self.bitfield(ins, I32, d, n, 0, MT_SIZE[mt as usize] as u32 * 8 - 1);
    }
    /// One that an instruction can name.
    #[inline(always)]
    fn within_reach(&mut self, m: Mem, log: u8) -> Mem {
        if m.how != 0
            || (m.disp as u32).rotate_right(log as u32) < 1 << 12
            || (-256..256).contains(&m.disp)
        {
            return m;
        }
        self.by_way_of_x16(m, log)
    }
    #[inline(never)]
    fn by_way_of_x16(&mut self, m: Mem, log: u8) -> Mem {
        if m.disp.unsigned_abs() >= 0xff_f000 {
            self.mov_imm(I64, X16, m.disp as i64);
            self.rrr(WIDE | ADD_REG | EXTENDS | UXTX, X16, m.base, X16);
            return mem(X16, 0);
        }
        let is_aligned = m.disp.trailing_zeros() >= log as u32;
        let low = if is_aligned { m.disp & 0xfff } else { 0 };
        self.add_imm(I64, X16, m.base, (m.disp - low) as i64);
        mem(X16, low)
    }
    fn access(&mut self, ins: u32, log: u8, r: u8, m: Mem) {
        let m = self.within_reach(m, log);
        let scaled = (m.disp as u32).rotate_right(log as u32);
        if m.index != NONE {
            let ins = ins & NOT_SCALED | 0x0020_0800 | m.how as u32;
            self.rrr(ins, r, m.base, m.index);
        } else if m.how == 0 && scaled < 1 << 12 {
            self.rr(ins | scaled << 10, r, m.base);
        } else if m.how != 0 && r == m.base {
            self.rr(ins, r, m.base);
            if ins >> 22 & 3 == 0 {
                self.add_imm(I64, r, r, m.disp as i64);
            }
        } else {
            let ins = ins & NOT_SCALED | (m.disp as u32 & 0x1ff) << 12 | m.how as u32;
            self.rr(ins, r, m.base);
        }
    }
    #[inline(always)]
    fn load(&mut self, mt: u8, d: u8, m: Mem) {
        self.access(LOADS[mt as usize], LOG_OF_SIZE[mt as usize], d, m);
    }
    #[inline(always)]
    fn store(&mut self, mt: u8, m: Mem, v: u8) {
        self.access(STORES[mt as usize], LOG_OF_SIZE[mt as usize], v, m);
    }
    fn pair(&mut self, ins: u32, log: u8, a: u8, b: u8, m: Mem) {
        debug_assert!(self.failed || m.disp == m.disp >> log << 25 >> (25 - log));
        let ins = ins | ((m.disp >> log) as u32 & 0x7f) << 15 | (b as u32 & 31) << 10;
        self.rr(ins, a, m.base);
    }
    /// What lies in the memory of the program.
    fn page_of(&mut self, d: u8, target: i64) -> Mem {
        if !self.link.runs_here() {
            self.distances.push([self.here(), target as u32]);
        }
        self.ins(adrp(d, self.here(), target));
        mem(d, target as i32 & 0xfff)
    }

    // ---- branches
    #[inline(always)]
    fn resolve(&self, l: u32) -> u32 {
        resolve(self.alias, l)
    }
    fn target(&self, l: u32) -> u32 {
        self.s.labels[self.resolve(l)] & !PLACED
    }
    /// The opposite, across the next instruction.
    fn skip_unless(&mut self, ins: u32) {
        let is_on_flags = ins & 0xff00_0000 == B_COND;
        self.ins((ins ^ if is_on_flags { 1 } else { IF_NOT_ZERO }) | 2 << 5);
    }
    /// Returns what is to be aimed.
    fn forward(&mut self, mut ins: u32) -> u32 {
        if self.reach == Reach::Anywhere && ins != B_IMM {
            self.skip_unless(ins);
            ins = B_IMM;
        }
        self.ins(ins);
        self.here() - 4
    }
    fn aim(&mut self, at: u32, target: u32) {
        let ins = self.word(at);
        if let Some(ins) = aimed(ins, at, target) {
            return self.set_word(at, ins);
        }
        if ins != B_IMM {
            self.reach_further(if ins & 0x7e00_0000 == TBZ {
                Reach::Within1Mb
            } else {
                Reach::Anywhere
            });
        }
    }
    #[cold]
    fn reach_further(&mut self, reach: Reach) {
        (self.failed, self.reach) = (true, self.reach.max(reach));
    }
    fn jump(&mut self, ins: u32, l: u32) {
        let l = self.resolve(l);
        let state = self.s.labels[l];
        if state & PLACED == 0 {
            self.s.labels[l] = 1;
            let at = self.forward(ins);
            return self.s.jumps.push([at, l]);
        }
        if let Some(ins) = aimed(ins, self.here(), state & !PLACED) {
            return self.ins(ins);
        }
        self.skip_unless(ins);
        self.ins(aimed(B_IMM, self.here(), state & !PLACED).unwrap_or(0));
    }
    fn jump_if(&mut self, cc: u8, l: u32) {
        self.jump(B_COND | cc as u32, l);
    }
    fn jump_on_bit(&mut self, r: u8, number: u32, is_set: bool, l: u32) {
        if self.reach != Reach::Within32Kb && self.s.labels[self.resolve(l)] & PLACED == 0 {
            self.logical_imm(ANDS_REG, I64, ZR, r, 1 << number);
            return self.jump_if(if is_set { NE } else { EQ }, l);
        }
        let ins = TBZ | (is_set as u32) << 24 | number >> 5 << 31 | (number & 31) << 19;
        self.jump(ins | r as u32, l);
    }
    fn place(&mut self, l: u32) {
        self.s.labels[l] = self.here() | PLACED;
    }
    /// Of something in this function. Returns what is to be aimed.
    fn address_of_code(&mut self, d: u8) -> u32 {
        let at = self.here();
        if self.reach == Reach::Anywhere {
            self.ins(ADRP | d as u32);
        }
        self.ins(ADR | d as u32);
        at
    }
    fn aim_address(&mut self, at: u32, target: u32) {
        let (ins, distance) = (self.word(at), target.wrapping_sub(at));
        if ins & ADRP == ADRP {
            let [page, add] = address_in(ins as u8, at, target);
            self.set_word(at, page);
            self.set_word(at + 4, add);
        } else if distance.wrapping_add(1 << 20) < 1 << 21 {
            self.set_word(at, ins | (distance >> 2 & 0x7_ffff) << 5);
        } else {
            self.reach_further(Reach::Anywhere);
        }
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
        self.pool & bit(r) != 0
    }
    #[inline(always)]
    fn if_temp(&self, r: u8) -> u8 {
        if self.is_temp(r) { r } else { NONE }
    }
    #[inline(always)]
    fn take(&mut self, r: u8) {
        self.free &= !bit(r);
    }
    #[inline(always)]
    fn release(&mut self, r: u8) {
        self.free |= bit(r) & self.pool;
    }
    #[inline(always)]
    fn release_address(&mut self, m: Mem) {
        self.free |= (bit(m.base) | bit(m.index)) & self.pool;
    }
    #[inline(always)]
    fn spare(&self) -> u32 {
        (self.free & GPRS).count_ones()
    }
    #[cold]
    fn out_of_registers(&mut self) -> u8 {
        let name = lossy(self.link.name(self.func));
        self.link
            .fail(format!("internal error: out of registers in \"{name}\""));
        X0
    }
    #[inline(always)]
    fn alloc(&mut self, ty: u8) -> u8 {
        let m = self.free & if ty <= I64 { GPRS } else { !GPRS };
        if m == 0 {
            return self.out_of_registers();
        }
        let best = m & NOT_FOR_ARGUMENTS;
        let r = if best != 0 { best } else { m }.trailing_zeros() as u8;
        self.take(r);
        r
    }
    /// The register for a result: the one asked for if that can be had. If it is that of a variable, it is written last.
    #[inline(always)]
    fn dst(&mut self, ty: u8, hint: u8) -> u8 {
        if self.free & bit(hint) != 0 {
            self.take(hint);
            hint
        } else if hint != NONE && !self.is_temp(hint) {
            hint
        } else {
            self.alloc(ty)
        }
    }
    fn slot(&mut self, size: i32) -> Mem {
        if !self.framed {
            (self.failed, self.framed) = (true, true);
        }
        self.spill = ((self.spill + size - 1) & -size) + size;
        self.spill_max = self.spill_max.max(self.spill);
        match self.side {
            Side::AboveFramePointer => mem(FP, self.spill - size),
            Side::BelowFramePointer => mem(FP, -self.spill),
        }
    }
    #[cold]
    fn spill_reg(&mut self, ty: u8, r: u8) -> Mem {
        let s = self.slot(if ty >= F80 { 16 } else { 8 });
        self.store(ty, s, r);
        self.release(r);
        s
    }
    fn load_any(&mut self, mt: u8, hint: u8, m: Mem) -> u8 {
        let d = self.dst(mt, hint);
        self.load(mt, d, m);
        d
    }
    /// Takes one register at most. It is read behind the other operands, which may set it.
    #[inline(always)]
    fn is_leaf(d: &Node) -> bool {
        d.fl < 0x10
    }
    /// Whether `held` may not stay in its register while `d` is evaluated.
    #[inline(always)]
    fn crowds(&self, d: &Node, held: u8) -> bool {
        self.is_temp(held)
            && (d.fl & F_CALL != 0
                || self.spare() < (d.need() as u32 + 2).min(4)
                || (self.free >> 32).count_ones() < 3)
    }
    #[inline(always)]
    fn into(&mut self, n: u32, r: u8) {
        let v = self.val(n, r);
        if v != r {
            self.mov(self.n(n).ty, r, v);
            self.release(v);
            self.take(r);
        }
    }
    /// All at once. Each is where to, and where from.
    fn move_all(&mut self, ty: u8, moves: &mut [[u8; 2]]) {
        let mut left = moves.len();
        while left != 0 {
            let is_read = |r: u8| moves[..left].iter().any(|it| it[1] == r && it[0] != r);
            if let Some(i) = (0..left).find(|&i| !is_read(moves[i][0])) {
                let [to, from] = moves[i];
                if to != from {
                    self.mov(ty, to, from);
                }
                left -= 1;
                moves.swap(i, left);
            } else {
                let (aside, from) = (if ty <= I64 { X16 } else { V31 }, moves[0][1]);
                self.mov(ty, aside, from);
                moves[0][1] = aside;
            }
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
        } else {
            self.low(n)
        }
    }
    #[inline(always)]
    fn constant(&self, n: u32) -> Option<i64> {
        let d = self.n(n);
        (d.op == CONST).then(|| d.imm())
    }
    #[inline(always)]
    fn val_or_zero(&mut self, n: u32) -> u8 {
        if self.constant(n) == Some(0) {
            ZR
        } else {
            self.val(n, NONE)
        }
    }
    #[inline(always)]
    fn two(&mut self, a: u32, b: u32) -> (u8, u8) {
        self.two_for(a, b, NONE, NONE)
    }
    /// The hints are no variables.
    fn two_for(&mut self, a: u32, b: u32, ahint: u8, bhint: u8) -> (u8, u8) {
        let (x, y) = (self.n(a), self.n(b));
        if Self::is_leaf(y) {
            let l = self.val(a, ahint);
            return (l, self.val(b, bhint));
        }
        if !Self::is_leaf(x) && (x.fl & F_CALL != 0 || (y.fl & F_CALL == 0 && x.need() >= y.need()))
        {
            return self.one_after_another((a, ahint), (b, bhint));
        }
        let (r, l) = self.one_after_another((b, bhint), (a, ahint));
        (l, r)
    }
    fn one_after_another(&mut self, (a, ahint): (u32, u8), (b, bhint): (u32, u8)) -> (u8, u8) {
        let l = self.val(a, ahint);
        if !self.crowds(self.n(b), l) {
            return (l, self.val(b, bhint));
        }
        let ty = self.n(a).ty;
        let s = self.spill_reg(ty, l);
        let r = self.val(b, bhint);
        (self.load_any(ty, ahint, s), r)
    }
    /// Computes both into the registers from `first` on, for a call.
    fn pass_pair(&mut self, a: u32, b: u32, first: u8) {
        let (l, r) = self.two_for(a, b, first, first + 1);
        self.move_all(self.n(a).ty, &mut [[first, l], [first + 1, r]]);
    }

    // ---- addresses
    fn global(&mut self, d: &Node, hint: u8) -> Mem {
        let (s, off, base) = (self.link.syms[d.a], d.imm(), self.link.base);
        let inside = s.addr != 0 && s.fl & G_IMPORT == 0;
        let t = self.dst(I64, hint);
        if s.fl & G_FUNC == 0
            && inside
            && let Some(place) = self.link.place_beside(d.a, off)
        {
            if s.may_lack {
                self.link.uses_of_doubted.push([d.a, self.here()]);
            }
            return self.page_of(t, place as i64);
        }
        let (here, l) = (self.here(), &mut *self.link);
        let (mut slot, mut address) = (0, s.addr);
        if l.runs_here() && l.has_address_to_come(d.a) {
            slot = l.word_for_address_to_come(d.a, here);
        } else if l.runs_here() {
            address = l.final_address(d.a);
        } else if (!inside && s.fl & (G_FUNC | G_LOCAL) != G_FUNC | G_LOCAL)
            || l.place_aside_of(d.a).is_some()
        {
            slot = l.slot(d.a);
        }
        if slot != 0 {
            let m = self.page_of(t, slot as i64);
            self.load(I64, t, m);
        } else if address.wrapping_sub(base) < 1 << 31 {
            let m = self.page_of(t, (address - base) as i64);
            self.add_imm(I64, t, t, m.disp as i64);
        } else if l.runs_here() {
            self.mov_imm(I64, t, address as i64);
        } else {
            self.s.awaited.push([self.here() | WANTS_ADDRESS, d.a]);
            self.ins(0);
            self.ins(t as u32);
        }
        if off.unsigned_abs() >= 1 << 29 {
            self.add_imm(I64, t, t, off);
            return mem(t, 0);
        }
        mem(t, off as i32)
    }
    /// The register and the amount of `p++`.
    fn step(&self, d: &Node) -> Option<(u8, i64)> {
        let (r, y) = (self.var(d.a).reg, self.n(d.b));
        (r != NOREG && y.op == ADD && self.n(y.a).op == VAR).then_some((r, self.constant(y.b)?))
    }
    /// A register and a displacement.
    fn flat(&mut self, n: u32) -> Mem {
        let d = self.n(n);
        match d.op {
            LADDR => return mem(FP, self.var(d.a).off.wrapping_add(d.b as i32)),
            GADDR => return self.global(d, NONE),
            ADD => {
                if let Some(c @ -0x2000_0000..0x2000_0000) = self.constant(d.b) {
                    return self.flat(d.a).plus(c as i32);
                }
            }
            POSTSET => {
                if let Some((r, c @ -255..256)) = self.step(d) {
                    self.add_imm(I64, r, r, c);
                    return mem(r, -c as i32);
                }
            }
            _ => {}
        }
        mem(self.val(n, NONE), 0)
    }
    /// For accesses of type `mt`.
    #[inline(always)]
    fn addr(&mut self, n: u32, mt: u8) -> Mem {
        let d = self.n(n);
        if d.op == ADD && self.n(d.b).op != CONST {
            return self.indexed(d, LOG_OF_SIZE[mt as usize] as u32);
        }
        self.flat(n)
    }
    /// For one access.
    #[inline(always)]
    fn addr_once(&mut self, n: u32, mt: u8) -> Mem {
        let d = self.n(n);
        if d.op == POSTSET
            && let Some((r, c @ -256..256)) = self.step(d)
        {
            return Mem {
                how: THEN_ADDS,
                ..mem(r, c as i32)
            };
        }
        self.addr(n, mt)
    }
    /// The operand, how it is extended, and by how much it is shifted.
    fn scaled(&self, n: u32) -> (u32, u32, u32) {
        let (mut n, mut shift) = (n, 0);
        if self.n(n).op == SHL
            && let Some(c) = self.constant(self.n(n).b)
        {
            (n, shift) = (self.n(n).a, c as u32 & 63);
        }
        match self.n(n).op {
            SEXT if shift <= 4 => (self.low(self.n(n).a), SXTW, shift),
            ZEXT if shift <= 4 => (self.low(self.n(n).a), UXTW, shift),
            _ => (n, UXTX, shift),
        }
    }
    fn indexed(&mut self, d: &Node, log: u32) -> Mem {
        let (mut a, mut b) = (d.a, d.b);
        let is_index = |n: u32| matches!(self.n(n).op, SHL | SEXT | ZEXT);
        if (is_index(a) && !is_index(b)) || matches!(self.n(b).op, LADDR | GADDR) {
            core::mem::swap(&mut a, &mut b);
        }
        let ((b, extension, shift), x) = (self.scaled(b), self.n(a));
        let (m, index);
        if x.op == LADDR || x.op == GADDR {
            index = self.val(b, NONE);
            m = self.flat(a);
        } else {
            let mut disp = 0;
            if x.op == ADD
                && let Some(c @ -0x2000_0000..0x2000_0000) = self.constant(x.b)
            {
                (a, disp) = (x.a, c as i32);
            }
            let base;
            (base, index) = self.two(a, b);
            m = mem(base, disp);
        }
        if m.disp == 0 && (shift == 0 || shift == log) {
            let how = (extension | if shift != 0 { SCALES } else { 0 }) as u16;
            return Mem { index, how, ..m };
        }
        self.release(m.base);
        self.release(index);
        let t = self.alloc(I64);
        let how = if extension == UXTX {
            0
        } else {
            EXTENDS | extension
        };
        self.rrr(WIDE | ADD_REG | how | shift << 10, t, m.base, index);
        mem(t, m.disp)
    }
    extern "C" fn addr_val(&mut self, a: u32, b: u32, mt: u8, once: bool) -> Access {
        let (x, y) = (self.n(a), self.n(b));
        let addr = |g: &mut Self| {
            if once {
                g.addr_once(a, mt)
            } else {
                g.addr(a, mt)
            }
        };
        if Self::is_leaf(y) {
            let m = addr(self);
            let v = self.val_or_zero(b);
            return Access { m, v };
        }
        if x.fl & F_CALL != 0 {
            let (p, v) = self.one_after_another((a, NONE), (b, NONE));
            return Access { m: mem(p, 0), v };
        }
        let v = self.val(b, NONE);
        if !self.crowds(x, v) {
            return Access { m: addr(self), v };
        }
        let s = self.spill_reg(y.ty, v);
        let m = addr(self);
        // The address does not need x16 before it is used.
        let v = self.load_any(y.ty, NONE, s);
        Access { m, v }
    }
    /// Where a value lies of which a part may be read in place of the whole.
    fn in_memory(&mut self, x: &Node, mt: u8) -> Option<Mem> {
        if x.op == LOAD && x.fl & F_VOL == 0 {
            let m = self.addr_once(x.a, mt);
            self.release_address(m);
            return Some(m);
        }
        (x.op == VAR && self.var(x.a).reg == NOREG).then(|| mem(FP, self.var(x.a).off))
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
    fn unary(&mut self, ins: u32, ty: u8, a: u32, hint: u8) -> u8 {
        let l = self.val(a, NONE);
        self.release(l);
        let r = self.dst(ty, hint);
        self.rr(ins, r, l);
        r
    }
    fn binary(&mut self, ins: u32, ty: u8, a: u32, b: u32, hint: u8) -> u8 {
        let (l, r) = self.two(a, b);
        self.release(l);
        self.release(r);
        let t = self.dst(ty, hint);
        self.rrr(ins, t, l, r);
        t
    }
    fn bits(&mut self, ins: u32, ty: u8, a: u32, immr: u32, imms: u32, hint: u8) -> u8 {
        let ins = wide(ty) | wide(ty) >> 9 | ins | immr << 16 | imms << 10;
        self.unary(ins, ty, self.low(a), hint)
    }
    fn compute(&mut self, n: u32, hint: u8) -> u8 {
        let d = self.n(n);
        match d.op {
            VAR => self.load_any(d.x, hint, mem(FP, self.var(d.a).off)),
            LOAD if d.c != ORDERED => {
                let m = self.addr_once(d.a, d.x);
                self.release_address(m);
                self.load_any(d.x, hint, m)
            }
            CONST => {
                let r = self.dst(d.ty, hint);
                self.mov_imm(d.ty, r, d.imm());
                r
            }
            LADDR => {
                let (r, m) = (self.dst(I64, hint), self.flat(n));
                self.add_imm(I64, r, FP, m.disp as i64);
                r
            }
            GADDR => {
                let m = self.global(d, hint);
                if m.disp != 0 {
                    self.add_imm(I64, m.base, m.base, m.disp as i64);
                }
                m.base
            }
            ADD | SUB | AND | OR | XOR if d.ty <= I64 => self.arithmetic(d, hint),
            SHL..=ROR => self.shift(d, hint),
            CALL => self.call(d),
            SETVAR => self.set_var(d, true, hint),
            CMP => {
                let cc = self.compare(d);
                let r = self.dst(I32, hint);
                self.rrr(CSINC | (cc as u32 ^ 1) << 12, r, ZR, ZR);
                r
            }
            EXT => {
                let a = self.narrow(d.x, d.a);
                let x = self.n(a);
                if x.op <= LOAD
                    && MT_SIZE[x.x as usize] >= MT_SIZE[d.x as usize]
                    && let Some(m) = self.in_memory(x, d.x)
                {
                    return self.load_any(d.x, hint, m);
                }
                let l = self.val(a, NONE);
                self.release(l);
                let r = self.dst(I32, hint);
                self.extend(d.x, r, l);
                r
            }
            SEXT => {
                let x = self.n(self.low(d.a));
                let mt = x.x.min(I32);
                if let Some(m) = self.in_memory(x, mt) {
                    let (r, mt) = (self.dst(I64, hint), mt as usize);
                    self.access(LOADS_TO_64_BITS[mt], LOG_OF_SIZE[mt], r, m);
                    return r;
                }
                self.bits(SBFM, I64, d.a, 0, 31, hint)
            }
            ZEXT if matches!(
                self.n(d.a).op,
                VAR | LOAD | ADD..=ROR | NEG | NOT | CMP | EXT | TRUNC | SELECT | BSWAP
            ) =>
            {
                self.val(d.a, hint)
            }
            ZEXT | TRUNC => {
                if let Some(m) = self.in_memory(self.n(d.a), I32) {
                    return self.load_any(I32, hint, m);
                }
                let l = self.val(d.a, NONE);
                self.release(l);
                let r = self.dst(I32, hint);
                self.mov(I32, r, l);
                r
            }
            STORE if d.c != ORDERED => {
                let Access { m, v } = self.addr_val(d.a, d.b, d.x, true);
                self.store(d.x, m, v);
                self.release_address(m);
                if v == ZR { self.val(d.b, hint) } else { v }
            }
            COMMA => {
                self.effect(d.a);
                self.val(d.b, hint)
            }
            _ => self.val_rare(n, d, hint),
        }
    }
    /// What an instruction can do to its second operand on the way: the node that is left, and the bits that say so.
    fn second(&self, ty: u8, is_logical: bool, n: u32) -> (u32, u32) {
        let d = self.n(n);
        if ty == I64 && !is_logical {
            let (inner, extension, shift) = self.scaled(n);
            if extension != UXTX {
                return (inner, EXTENDS | extension | shift << 10);
            }
        }
        match d.op {
            SHL..=SAR if let Some(c) = self.constant(d.b) => {
                let amount = c as u32 & (bits_of(ty) - 1);
                (self.low(d.a), ((d.op - SHL) as u32) << 22 | amount << 10)
            }
            NOT if is_logical => (self.low(d.a), INVERTS),
            _ => (n, 0),
        }
    }
    /// The factors, and the instruction that adds their product to something.
    fn product(&self, d: &Node) -> ([u32; 2], u32) {
        let (x, y) = (self.n(d.a), self.n(d.b));
        if x.op == SEXT || x.op == ZEXT {
            let ins = if x.op == SEXT { SMADDL } else { UMADDL };
            if y.op == x.op {
                return ([self.low(x.a), self.low(y.a)], ins);
            }
            let fits = |c: i64| {
                c == if x.op == SEXT {
                    c as i32 as i64
                } else {
                    c as u32 as i64
                }
            };
            if self.constant(d.b).is_some_and(fits) {
                return ([self.low(x.a), d.b], ins);
            }
        }
        ([self.low(d.a), self.low(d.b)], wide(d.ty) | MADD)
    }
    fn multiply(&mut self, d: &Node, hint: u8) -> u8 {
        if let Some(c @ 3..) = self.constant(d.b)
            && ((c - 1).count_ones() == 1 || c.trailing_ones() == c.count_ones())
        {
            let l = self.val(self.low(d.a), NONE);
            self.release(l);
            let r = self.dst(d.ty, hint);
            if (c - 1).count_ones() == 1 {
                let shift = (c - 1).trailing_zeros();
                self.rrr(wide(d.ty) | ADD_REG | shift << 10, r, l, l);
            } else {
                let (shift, bits) = (c.count_ones(), bits_of(d.ty));
                self.bitfield(UBFM, d.ty, X17, l, bits - shift, bits - 1 - shift);
                self.rrr(wide(d.ty) | SUB_REG, r, X17, l);
            }
            return r;
        }
        let ([p, q], ins) = self.product(d);
        self.binary(ins | (ZR as u32) << 10, d.ty, p, q, hint)
    }
    fn add_product(&mut self, d: &Node, a: u32, product: &Node, hint: u8) -> Option<u8> {
        let ([p, q], ins) = self.product(product);
        let (l, x, y);
        if Self::is_leaf(self.n(a)) {
            (x, y) = self.two(p, q);
            l = self.val(a, NONE);
        } else if Self::is_leaf(self.n(p)) && Self::is_leaf(self.n(q)) {
            l = self.val(a, NONE);
            (x, y) = self.two(p, q);
        } else {
            return None;
        }
        self.free |= (bit(l) | bit(x) | bit(y)) & self.pool;
        let r = self.dst(d.ty, hint);
        let sign = if d.op == SUB { SUBTRACTS_PRODUCT } else { 0 };
        self.rrr(ins | sign | (l as u32) << 10, r, x, y);
        Some(r)
    }
    fn arithmetic(&mut self, d: &Node, hint: u8) -> u8 {
        let (mut a, mut b) = (self.low(d.a), self.low(d.b));
        let (ins, is_logical) = (alu_code(d.op), d.op >= AND);
        if let Some(c) = self.constant(b) {
            let x = self.n(a);
            if d.op == AND && c > 0 && c.trailing_ones() == c.count_ones() {
                let width = c.count_ones();
                if matches!(x.op, SHR | SAR)
                    && let Some(shift @ 0..64) = self.constant(x.b)
                    && shift as u32 + width <= bits_of(x.ty)
                {
                    let shift = shift as u32;
                    return self.bits(UBFM, x.ty, x.a, shift, shift + width - 1, hint);
                }
                let mt = if width == 8 { U8 } else { U16 };
                if (width == 8 || width == 16)
                    && x.op <= LOAD
                    && MT_SIZE[x.x as usize] >= MT_SIZE[mt as usize]
                    && let Some(m) = self.in_memory(x, mt)
                {
                    return self.load_any(mt, hint, m);
                }
            }
            let l = self.val(a, NONE);
            self.release(l);
            let r = self.dst(d.ty, hint);
            self.apply_imm(d.op, d.ty, r, l, c);
            return r;
        }
        let is_whole = |n: u32, op: u8| self.n(n).op == op && self.n(n).ty == d.ty;
        if !is_logical {
            if d.op == ADD && is_whole(a, MUL) && !is_whole(b, MUL) {
                core::mem::swap(&mut a, &mut b);
            }
            if is_whole(b, MUL)
                && let Some(r) = self.add_product(d, a, self.n(b), hint)
            {
                return r;
            }
        }
        let second = |g: &Self, n: u32| {
            if g.n(n).ty == d.ty {
                g.second(d.ty, is_logical, n)
            } else {
                (n, 0)
            }
        };
        let mut how;
        (b, how) = second(self, b);
        if how == 0 && d.op != SUB {
            let other;
            (other, how) = second(self, a);
            if how != 0 {
                (a, b) = (b, other);
            } else {
                a = other;
            }
        }
        self.binary(wide(d.ty) | ins | how, d.ty, a, b, hint)
    }
    fn apply_imm(&mut self, op: u8, ty: u8, d: u8, n: u8, c: i64) {
        match op {
            ADD => self.add_imm(ty, d, n, c),
            SUB => self.add_imm(ty, d, n, c.wrapping_neg()),
            _ => self.logical_imm(alu_code(op), ty, d, n, c),
        }
    }
    fn shift(&mut self, d: &Node, hint: u8) -> u8 {
        let (ty, bits) = (d.ty, bits_of(d.ty));
        let Some(c) = self.constant(d.b) else {
            debug_assert!(d.op != ROL);
            let ins = wide(ty) | LSLV | ((d.op - SHL).min(3) as u32) << 10;
            return self.binary(ins, ty, self.low(d.a), self.low(d.b), hint);
        };
        let (c, x) = (c as u32 & (bits - 1), self.n(d.a));
        match d.op {
            SHL => {
                let (ins, a, width) = match x.op {
                    SEXT => (SBFM, x.a, 32),
                    ZEXT => (UBFM, x.a, 32),
                    AND if let Some(mask @ 1..) = self.constant(x.b)
                        && mask.trailing_ones() == mask.count_ones() =>
                    {
                        (UBFM, x.a, mask.count_ones())
                    }
                    _ => (UBFM, d.a, bits),
                };
                let immr = c.wrapping_neg() & (bits - 1);
                self.bits(ins, ty, a, immr, width.min(bits - c) - 1, hint)
            }
            SHR | SAR => {
                let ins = if d.op == SHR { UBFM } else { SBFM };
                if x.op == SHL
                    && let Some(up) = self.constant(x.b)
                    && (up as u64) <= c as u64
                {
                    let up = up as u32;
                    return self.bits(ins, ty, x.a, c - up, bits - 1 - up, hint);
                }
                self.bits(ins, ty, d.a, c, bits - 1, hint)
            }
            _ => {
                let by = if d.op == ROR { c } else { c.wrapping_neg() } & (bits - 1);
                let l = self.val(self.low(d.a), NONE);
                self.release(l);
                let r = self.dst(ty, hint);
                self.rrr(wide(ty) | wide(ty) >> 9 | EXTR | by << 10, r, l, l);
                r
            }
        }
    }
    fn divide(&mut self, d: &Node, hint: u8) -> u8 {
        let (w, bits) = (wide(d.ty), bits_of(d.ty));
        if d.op == DIV
            && let Some(c @ 2..) = self.constant(d.b)
            && c.count_ones() == 1
        {
            let (l, by) = (self.val(self.low(d.a), NONE), c.trailing_zeros());
            self.release(l);
            let r = self.dst(d.ty, hint);
            self.bitfield(SBFM, d.ty, X17, l, bits - 1, bits - 1);
            self.rrr(w | ADD_REG | 1 << 22 | (bits - by) << 10, X17, l, X17);
            self.bitfield(SBFM, d.ty, r, X17, by, bits - 1);
            return r;
        }
        let is_signed = d.op == DIV || d.op == MOD;
        let ins = w | if is_signed { SDIV_REG } else { UDIV_REG };
        let (l, r) = self.two(self.low(d.a), self.low(d.b));
        self.release(l);
        self.release(r);
        let t = self.dst(d.ty, hint);
        if d.op <= UDIV {
            self.rrr(ins, t, l, r);
        } else {
            self.rrr(ins, X17, l, r);
            self.rrr(w | MADD | SUBTRACTS_PRODUCT | (l as u32) << 10, t, X17, r);
        }
        t
    }
    fn set_var(&mut self, d: &Node, value: bool, hint: u8) -> u8 {
        let v = *self.var(d.a);
        if v.reg != NOREG {
            let r = self.val(d.b, v.reg);
            if r != v.reg {
                self.mov(d.ty, v.reg, r);
                self.release(r);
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
        if value {
            let r = self.val(d.b, self.if_temp(hint));
            self.store(d.x, mem(FP, v.off), r);
            return r;
        }
        let r = self.val_or_zero(self.narrow(d.x, d.b));
        self.store(d.x, mem(FP, v.off), r);
        self.release(r);
        NONE
    }
    fn update(&mut self, d: &Node, value: bool, hint: u8) -> u8 {
        let (op, b) = (d.c as u8, self.narrow(d.x, d.b));
        let fits = |&c: &i64| match op {
            ADD | SUB => c.unsigned_abs() < 1 << 24,
            _ => bitmask(d.ty, c).is_some(),
        };
        let imm = self.constant(b).filter(fits);
        let Access { m, v } = if imm.is_some() {
            let m = self.addr(d.a, d.x);
            Access { m, v: NONE }
        } else {
            self.addr_val(d.a, b, d.x, false)
        };
        let (far, mut m) = (m, self.within_reach(m, LOG_OF_SIZE[d.x as usize]));
        if m.base != far.base {
            self.release(far.base);
        }
        let (yields_old, mut old) = (value && d.fl & F_POST != 0, X17);
        if yields_old {
            if m.index != NONE {
                let shift = (m.how as u32 & SCALES != 0) as u32 * LOG_OF_SIZE[d.x as usize] as u32;
                let how = EXTENDS | m.how as u32 & !SCALES | shift << 10;
                self.rrr(WIDE | ADD_REG | how, X16, m.base, m.index);
                self.release_address(m);
                m = mem(X16, 0);
            }
            let is_read = hint == m.base || hint == v;
            old = self.dst(d.ty, if is_read { NONE } else { hint });
        }
        self.load(d.x, old, m);
        match imm {
            Some(c) => self.apply_imm(op, d.ty, X17, old, c),
            None => self.rrr(wide(d.ty) | alu_code(op), X17, old, v),
        }
        self.store(d.x, m, X17);
        self.release_address(m);
        self.release(v);
        if yields_old || !value {
            return old;
        }
        let r = self.dst(d.ty, hint);
        if d.x < I32 {
            self.extend(d.x, r, X17);
        } else {
            self.mov(d.ty, r, X17);
        }
        r
    }
    fn effect(&mut self, n: u32) {
        let d = self.n(n);
        match d.op {
            SETVAR | POSTSET => {
                self.set_var(d, false, NONE);
            }
            STORE if d.c != ORDERED => {
                let b = self.narrow(d.x, d.b);
                let y = self.n(b);
                if y.op == FCONST && y.imm() == 0 && d.x <= F64 {
                    let m = self.addr_once(d.a, d.x);
                    self.store(d.x - 2, m, ZR);
                    return self.release_address(m);
                }
                let Access { m, v } = self.addr_val(d.a, b, d.x, true);
                self.store(d.x, m, v);
                self.release_address(m);
                self.release(v);
            }
            STORE => {
                let (p, v) = self.two(d.a, self.narrow(d.x, d.b));
                self.rr(STLR | (LOG_OF_SIZE[d.x as usize] as u32) << 30, v, p);
                self.release(p);
                self.release(v);
            }
            CALL => {
                let r = self.call(d);
                self.release(r);
            }
            RMW => {
                self.update(d, false, NONE);
            }
            COPY => self.copy(d),
            ZERO => self.zero(d),
            _ if d.fl & F_SIDE == 0 => {}
            ADD..=BITCAST if d.fl & F_VOL != 0 => {
                let r = self.val(n, NONE);
                self.release(r);
            }
            COMMA | ADD..=UMULHI | CMP => {
                self.effect(d.a);
                self.effect(d.b);
            }
            NEG..=BSWAP | EXT..=BITCAST | SELECT => self.effect(d.a),
            LOAD if d.fl & F_VOL == 0 => self.effect(d.a),
            FENCE => {
                if d.x != 0 {
                    self.ins(0xd503_3bbf);
                }
            }
            TRAP => {
                if d.x == 0 {
                    self.ins(0xd420_0020);
                }
                self.live = false;
            }
            PREFETCH => {
                let m = self.addr(d.a, I64);
                self.access(0xf980_0000, 3, 0, m);
                self.release_address(m);
            }
            ASM if d.x == HAS_CODE => self.assembly(n),
            SPRESTORE => {
                let r = self.val(d.a, NONE);
                let room = (d.x == ABOVE_ARGUMENTS) as i64 * self.out as i64;
                self.add_imm(I64, SP, r, -room);
                self.release(r);
            }
            _ => {
                let r = self.val(n, NONE);
                self.release(r);
            }
        }
    }
    #[cold]
    fn assembly(&mut self, n: u32) {
        let d = self.n(n);
        let (here, align) = (self.here(), self.link.code_of_statement(d.a).1);
        for _ in (here..self.link.align_code(here, align)).step_by(4) {
            self.ins(NO_OPERATION);
        }
        self.link.statements_placed.push([n, self.here()]);
        let bytes = self.link.code_of_statement(d.a).0;
        let (end, padded) = (
            self.pc + bytes.len(),
            self.pc + bytes.len().next_multiple_of(4),
        );
        self.code.resize(self.code.len().max(padded), 0);
        self.code[self.pc..end].copy_from_slice(bytes);
        self.pc = padded;
        for &l in labels_of_asm(self.extra, d) {
            let l = self.resolve(l);
            self.s.labels[l] = self.s.labels[l].max(1);
        }
    }
    /// Sets the flags by whether it is zero.
    fn test(&mut self, n: u32) {
        let d = self.n(n);
        if d.op != AND {
            let r = self.val(self.low(n), NONE);
            self.compare_with(d.ty, r, 0);
            return self.release(r);
        }
        if let Some(c) = self.constant(d.b) {
            let l = self.val(self.low(d.a), NONE);
            self.logical_imm(ANDS_REG, d.ty, ZR, l, c);
            return self.release(l);
        }
        let (b, how) = self.second(d.ty, true, d.b);
        let (l, r) = self.two(self.low(d.a), self.low(b));
        self.rrr(wide(d.ty) | ANDS_REG | how, ZR, l, r);
        self.release(l);
        self.release(r);
    }
    /// Sets the flags and returns the condition.
    fn compare(&mut self, d: &Node) -> u8 {
        let ty = self.n(d.a).ty;
        if ty > I64 {
            return self.compare_float(d, ty);
        }
        if let Some(c) = self.constant(d.b) {
            if c == 0 && d.x <= C_NE {
                self.test(d.a);
            } else {
                let l = self.val(self.low(d.a), NONE);
                self.compare_with(ty, l, c);
                self.release(l);
            }
            return CC[d.x as usize];
        }
        let (b, how) = self.second(ty, false, d.b);
        let (l, r) = self.two(self.low(d.a), self.low(b));
        self.rrr(wide(ty) | SUB_REG | SETS_FLAGS | how, ZR, l, r);
        self.release(l);
        self.release(r);
        CC[d.x as usize]
    }
    #[inline(never)]
    fn compare_float(&mut self, d: &Node, ty: u8) -> u8 {
        let (cc, negates) = (d.x & 15, d.x >> 4);
        if ty == F80 {
            self.pass_pair(d.a, d.b, V0);
            self.call_helper(match cc {
                C_EQ | C_NE => "__eqtf2",
                C_LT => "__lttf2",
                C_GE => "__getf2",
                C_LE => "__letf2",
                C_GT => "__gttf2",
                _ => "__unordtf2",
            });
            self.compare_with(I32, X0, 0);
            return match cc {
                C_UNORD => NE,
                C_ORD => EQ,
                _ => CC[cc as usize] ^ negates,
            };
        }
        let y = self.n(d.b);
        if y.op == FCONST && y.imm() << 1 == 0 {
            let l = self.val(d.a, NONE);
            self.rr(FCMP | double(ty) | d.c << 4, 8, l);
            self.release(l);
        } else {
            let (l, r) = self.two(d.a, d.b);
            self.rrr(FCMP | double(ty) | d.c << 4, 0, l, r);
            self.release(l);
            self.release(r);
        }
        match cc {
            C_UNORD => VS,
            C_ORD => VS ^ 1,
            _ => CC_OF_FLOATS[cc as usize] ^ negates,
        }
    }
    fn condition(&mut self, n: u32) -> u8 {
        if self.n(n).op == CMP {
            return self.compare(self.n(n));
        }
        self.test(n);
        NE
    }
    fn branch(&mut self, n: u32, want: bool, l: u32) {
        let d = self.n(n);
        match d.op {
            CMP if d.x <= C_GE && self.constant(d.b) == Some(0) => {
                if d.x <= C_NE {
                    return self.branch(d.a, want == (d.x == C_NE), l);
                }
                let r = self.val(self.low(d.a), NONE);
                let sign = bits_of(self.n(d.a).ty) - 1;
                self.jump_on_bit(r, sign, want == (d.x == C_LT), l);
                self.release(r);
            }
            COMMA => {
                self.effect(d.a);
                self.branch(d.b, want, l);
            }
            ZEXT | SEXT => self.branch(d.a, want, l),
            AND if let Some(c) = self.constant(d.b)
                && (c as u64 & u64::MAX >> (64 - bits_of(d.ty))).is_power_of_two() =>
            {
                let r = self.val(self.low(d.a), NONE);
                self.jump_on_bit(r, c.trailing_zeros(), want, l);
                self.release(r);
            }
            CMP | AND => {
                let cc = self.condition(n);
                self.jump_if(cc ^ !want as u8, l);
            }
            _ => {
                let r = self.val(self.low(n), NONE);
                self.jump(wide(d.ty) | CBZ | (want as u32) << 24 | r as u32, l);
                self.release(r);
            }
        }
    }
    #[cold]
    fn select_by_branch(&mut self, d: &Node, hint: u8) -> u8 {
        let cc = self.condition(d.a);
        let other = self.forward(B_COND | (cc ^ 1) as u32);
        let r = self.dst(d.ty, hint);
        self.release(r);
        self.into(d.b, r);
        self.release(r);
        let done = self.forward(B_IMM);
        self.aim(other, self.here());
        self.into(d.c, r);
        self.aim(done, self.here());
        // A variable may have been there already.
        self.mov(d.ty, r, r);
        r
    }
    fn select(&mut self, d: &Node, hint: u8) -> u8 {
        if self.link.may_end_in_arm(d, self.nodes, self.extra) {
            return self.select_by_branch(d, hint);
        }
        let (mut a, mut b, mut swapped) = (self.low(d.b), self.low(d.c), 0);
        if matches!(self.constant(a), Some(1 | -1)) {
            (a, b, swapped) = (b, a, 1);
        }
        let (ins, is_made_of_zero) = match self.constant(b) {
            Some(0) => (CSEL, true),
            Some(1) => (CSINC, true),
            Some(-1) => (CSINV, true),
            _ => (CSEL, false),
        };
        let arms = |g: &mut Self| {
            if is_made_of_zero {
                (g.val_or_zero(a), ZR)
            } else if g.constant(a) == Some(0) {
                (ZR, g.val(b, NONE))
            } else {
                g.two(a, b)
            }
        };
        let c = self.n(d.a);
        let (cc, x, y);
        if Self::is_leaf(self.n(a)) && Self::is_leaf(self.n(b)) {
            // To fetch them leaves the flags alone.
            cc = self.condition(d.a);
            (x, y) = arms(self);
        } else if c.fl & (F_SIDE | F_CALL) == 0 && self.spare() >= (c.need() as u32 + 2).min(4) + 2
        {
            (x, y) = arms(self);
            cc = self.condition(d.a);
        } else {
            let t = self.val(self.low(d.a), NONE);
            let s = self.spill_reg(c.ty, t);
            (x, y) = arms(self);
            self.load(c.ty, X17, s);
            self.compare_with(c.ty, X17, 0);
            cc = NE;
        }
        self.release(x);
        self.release(y);
        let r = self.dst(d.ty, hint);
        self.rrr(wide(d.ty) | ins | ((cc ^ swapped) as u32) << 12, r, x, y);
        r
    }
    fn float_constant(&mut self, d: &Node, hint: u8) -> u8 {
        let (r, bits) = (self.dst(d.ty, hint), d.imm() as u64);
        if bits == 0 {
            self.rr(0x2f00_e400, r, 0);
        } else if d.ty == V128 {
            self.rr(0x6f07_e7e0, r, 0);
        } else if d.ty != F80 && bits << 16 == 0 && matches!(bits >> 54 & 0x1ff, 0xff | 0x100) {
            let imm = (bits >> 56 & 0x80 | bits >> 48 & 0x7f) as u32;
            self.rr(0x1e20_1000 | double(d.ty) | imm << 13, r, 0);
        } else {
            let (v, l) = (f64::from_bits(bits), &mut *self.link);
            let at = match d.ty {
                F32 => l.literal(&(v as f32).to_le_bytes(), 4),
                F64 => l.literal(&v.to_le_bytes(), 8),
                _ => l.literal(&LongDouble::from_f64(Format::QUADRUPLE, v).to_bytes(), 16),
            };
            let m = self.page_of(X16, at as i64);
            self.load(d.ty, r, m);
        }
        r
    }
    #[inline(never)]
    fn val_rare(&mut self, n: u32, d: &Node, hint: u8) -> u8 {
        let from = if (NEG..=BITCAST).contains(&d.op) {
            self.n(d.a).ty
        } else {
            VOID
        };
        if (ADD..=F2F).contains(&d.op) && (d.ty == F80 || from == F80) {
            return self.long_double(d, from, hint);
        }
        match d.op {
            MUL if d.ty <= I64 => self.multiply(d, hint),
            DIV..=UMOD if d.ty <= I64 => self.divide(d, hint),
            MULHI => self.binary(0x9b40_7c00, I64, d.a, d.b, hint),
            UMULHI => self.binary(0x9bc0_7c00, I64, d.a, d.b, hint),
            ADD | SUB | MUL | DIV => {
                let code = [2, 3, 0, 1][(d.op - ADD) as usize];
                self.binary(
                    0x1e20_0800 | double(d.ty) | code << 12,
                    d.ty,
                    d.a,
                    d.b,
                    hint,
                )
            }
            FCONST => self.float_constant(d, hint),
            POSTSET => {
                let v = *self.var(d.a);
                if v.reg != NOREG {
                    let r = self.dst(d.ty, if hint == v.reg { NONE } else { hint });
                    self.mov(d.ty, r, v.reg);
                    self.set_var(d, false, NONE);
                    return r;
                }
                let m = mem(FP, v.off);
                let y = self.n(self.narrow(d.x, d.b));
                if y.op == ADD
                    && self.n(y.a).op == VAR
                    && let Some(c) = self.constant(y.b)
                {
                    let r = self.load_any(d.x, hint, m);
                    self.add_imm(y.ty, X17, r, c);
                    self.store(d.x, m, X17);
                    return r;
                }
                let r = self.load_any(d.x, NONE, m);
                if !self.crowds(y, r) {
                    self.set_var(d, false, NONE);
                    return r;
                }
                let s = self.spill_reg(d.ty, r);
                self.set_var(d, false, NONE);
                self.load_any(d.ty, hint, s)
            }
            RMW => self.update(d, true, hint),
            SELECT => self.select(d, hint),
            NEG | NOT if d.ty <= I64 => {
                let ins = if d.op == NEG {
                    SUB_REG
                } else {
                    ORR_REG | INVERTS
                };
                let l = self.val(self.low(d.a), NONE);
                self.release(l);
                let r = self.dst(d.ty, hint);
                self.rrr(wide(d.ty) | ins, r, ZR, l);
                r
            }
            FABS => self.unary(FMOV | double(d.ty) | 1 << 15, d.ty, d.a, hint),
            NEG => self.unary(FMOV | double(d.ty) | 2 << 15, d.ty, d.a, hint),
            SQRT => self.unary(FMOV | double(d.ty) | 3 << 15, d.ty, d.a, hint),
            F2F => {
                let ins = FMOV | double(from) | 4 << 15 | double(d.ty) >> 7;
                self.unary(ins, d.ty, d.a, hint)
            }
            I2F | U2F => {
                let ins = 0x1e22_0000 | ((d.op == U2F) as u32) << 16;
                self.unary(wide(from) | double(d.ty) | ins, d.ty, self.low(d.a), hint)
            }
            F2I if d.x & FOR_32_BITS != 0 => {
                self.unary(double(from) | 0x1e39_0000, d.ty, d.a, hint)
            }
            F2I | F2U => {
                let ins = 0x1e38_0000 | ((d.op == F2U) as u32) << 16;
                self.unary(wide(d.ty) | double(from) | ins, d.ty, d.a, hint)
            }
            BITCAST if d.ty <= I64 => {
                self.unary(wide(d.ty) | double(from) | FMOV_TO_GPR, d.ty, d.a, hint)
            }
            BITCAST => self.unary(wide(from) | double(d.ty) | FMOV_FROM_GPR, d.ty, d.a, hint),
            CLZ => self.unary(wide(from) | CLZ_REG, I32, self.low(d.a), hint),
            CTZ => {
                let r = self.unary(wide(from) | RBIT, I32, self.low(d.a), hint);
                self.rr(wide(from) | CLZ_REG, r, r);
                r
            }
            POPCNT => {
                let l = self.val(self.low(d.a), NONE);
                self.release(l);
                let r = self.dst(I32, hint);
                self.rr(wide(from) | wide(from) >> 9 | FMOV_FROM_GPR, V31, l);
                self.rr(0x0e20_5800, V31, V31);
                self.rr(0x0e31_b800, V31, V31);
                self.rr(FMOV_TO_GPR, r, V31);
                r
            }
            BSWAP => {
                let code = LOG_OF_SIZE[d.x as usize] as u32;
                self.unary(wide(d.ty) | RBIT | code << 10, d.ty, self.low(d.a), hint)
            }
            LABELADDR => {
                let r = self.dst(I64, hint);
                let at = self.address_of_code(r);
                self.s.addresses.push([at, d.a]);
                r
            }
            ALLOCA => {
                let size = self.val(d.a, NONE);
                self.add_imm(I64, X16, size, 15);
                self.logical_imm(AND_REG, I64, X16, X16, -16);
                self.lower_stack_pointer_by_x16();
                self.release(size);
                let r = self.dst(I64, hint);
                self.add_imm(I64, r, SP, self.out as i64);
                r
            }
            FRAMEADDR if d.x == ESTABLISHER_FRAME => {
                let r = self.dst(I64, hint);
                self.add_imm(I64, r, FP, 16 + self.bytes_of_home as i64);
                r
            }
            SPSAVE if d.x == ABOVE_ARGUMENTS => {
                let r = self.dst(I64, hint);
                self.add_imm(I64, r, SP, self.out as i64);
                r
            }
            SPSAVE | FRAMEADDR => {
                let r = self.dst(I64, hint);
                self.add_imm(I64, r, if d.op == SPSAVE { SP } else { FP }, 0);
                r
            }
            ASM => self.val(d.a, hint),
            INSN => self.instruction(d, hint),
            LOAD => {
                let size = (LOG_OF_SIZE[d.x as usize] as u32) << 30;
                let r = self.unary(LDAR | size, d.ty, d.a, hint);
                self.extend_sign(d.x, r);
                r
            }
            ATOMIC | CMPXCHG => self.atomic(d),
            NOP => NONE,
            _ => {
                self.effect(n);
                NONE
            }
        }
    }
    #[inline(never)]
    fn instruction(&mut self, d: &Node, hint: u8) -> u8 {
        let (p, count) = (self.link.patterns.at(d.a), d.c as usize);
        if p.effects & P_KEEPS_BITS != 0 {
            return self.val(self.x(d.b), hint);
        }
        let mut bound = [Bound::default(); 1 + MOST_OPERANDS_OF_INSN];
        let (result, operands) = bound.split_at_mut(1);
        let mut kept = [None; MOST_OPERANDS_OF_INSN];
        let (mut is_tied, mut is_apart) = (false, false);
        for i in operands_in_order(self.nodes, self.extra, d) {
            let n = self.x(d.b + i as u32);
            let (x, how) = (self.n(n), self.link.patterns.how(p, p.results + i as u32));
            is_tied |= how & H_CONTINUES != 0;
            is_apart |= how & H_APART != 0;
            if how & H_NUMBER != 0 && x.op == CONST {
                (operands[i].kind, operands[i].value) = (B_NUMBER, x.imm());
                continue;
            } else if how & (H_NUMBER | H_OR_REGISTER) == H_NUMBER {
                self.link.fail(HAS_TO_BE_CONSTANT.into());
                return NONE;
            }
            for (it, kept) in operands.iter().zip(&mut kept) {
                if it.ty != 0 && kept.is_none() && !Self::is_leaf(x) && self.crowds(x, it.register)
                {
                    *kept = Some(self.spill_reg(it.ty, it.register));
                }
            }
            let continues = how & H_CONTINUES != 0;
            operands[i] = Bound {
                kind: if how & H_MEMORY != 0 {
                    B_MEMORY
                } else {
                    B_REGISTER
                },
                ty: x.ty,
                register: self.val(n, if continues { self.if_temp(hint) } else { NONE }),
                ..Bound::default()
            };
        }
        for (it, kept) in operands.iter_mut().zip(kept) {
            if let Some(m) = kept {
                it.register = self.load_any(it.ty, NONE, m);
            }
        }
        let registers = |among: &[Bound]| {
            let held = among.iter().filter(|it| it.ty != 0);
            held.fold(0, |all, it| all | bit(it.register))
        };
        let (mut r, others) = (NONE, registers(&operands[is_tied as usize..]));
        let if_unused = if others & bit(hint) != 0 { NONE } else { hint };
        if is_tied {
            r = operands[0].register;
            if !self.is_temp(r) && r != if is_apart { if_unused } else { hint } {
                r = self.dst(d.ty, if_unused);
                self.mov(operands[0].ty, r, operands[0].register);
                operands[0].register = r;
            }
        } else if p.results != 0 && (is_apart || self.link.patterns.how(p, 0) & H_APART != 0) {
            r = self.dst(d.ty, if_unused);
        }
        self.free |= others & self.pool;
        if p.results != 0 && r == NONE {
            r = self.dst(d.ty, hint);
        }
        (result[0].ty, result[0].register) = (d.ty, r);
        let manner = Manner {
            has_vex: false,
            scratch_vector: V31,
            scratch_integer: X16,
        };
        let bound = &bound[1 - p.results as usize..1 + count];
        match self.link.encode(d.a, bound, manner) {
            Ok((bytes, _)) => {
                let end = self.pc + bytes.len();
                if end > self.code.len() {
                    self.code.resize(end + (1 << 14), 0);
                }
                self.code[self.pc..end].copy_from_slice(bytes);
                self.pc = end;
            }
            Err(error) => self.link.fail(error.message),
        }
        r
    }
    fn extend_sign(&mut self, mt: u8, r: u8) {
        if mt == I8 || mt == I16 {
            self.extend(mt, r, r);
        }
    }
    #[cold]
    fn atomic(&mut self, d: &Node) -> u8 {
        let (log, w) = (LOG_OF_SIZE[d.x as usize] as u32, wide(d.ty));
        let (p, v) = self.two(d.a, d.b);
        let new = if d.op == CMPXCHG {
            self.val(d.c, NONE)
        } else if d.c as u8 == NOP {
            v
        } else {
            X16
        };
        let (old, top) = (self.alloc(d.ty), self.here());
        self.rr(LDAXR | log << 30, old, p);
        if d.op == CMPXCHG {
            self.rrr(w | SUB_REG | SETS_FLAGS | EXTENDS | log << 13, ZR, old, v);
            self.ins(B_COND | NE as u32 | 3 << 5);
        } else if new == X16 {
            self.rrr(w | alu_code(d.c as u8), X16, old, v);
        }
        self.rrr(STLXR | log << 30, new, p, X17);
        let again = aimed(CBZ | IF_NOT_ZERO | X17 as u32, self.here(), top);
        self.ins(again.expect("is near"));
        self.free |= (bit(p) | bit(v) | bit(new)) & self.pool;
        self.extend_sign(d.x, old);
        old
    }
    #[inline(never)]
    fn long_double(&mut self, d: &Node, from: u8, hint: u8) -> u8 {
        if d.op == NEG || d.op == FABS {
            let l = self.val(d.a, NONE);
            self.release(l);
            let r = self.dst(F80, hint);
            self.mov(F80, r, l);
            self.rr(0x9eae_0000, X16, r);
            if d.op == NEG {
                self.logical_imm(EOR_REG, I64, X16, X16, i64::MIN);
            } else {
                self.logical_imm(AND_REG, I64, X16, X16, i64::MAX);
            }
            self.rr(0x9eaf_0000, r, X16);
            return r;
        }
        if d.op <= DIV {
            self.pass_pair(d.a, d.b, V0);
        } else {
            self.into(self.low(d.a), if from <= I64 { X0 } else { V0 });
        }
        self.call_helper(match (d.op, d.ty.min(from)) {
            (ADD, _) => "__addtf3",
            (SUB, _) => "__subtf3",
            (MUL, _) => "__multf3",
            (DIV, _) => "__divtf3",
            (I2F, I32) => "__floatsitf",
            (I2F, _) => "__floatditf",
            (U2F, _) => "__floatunditf",
            (F2I, I32) => "__fixtfsi",
            (F2I, _) => "__fixtfdi",
            (F2U, _) => "__fixunstfdi",
            (_, F32) if from == F80 => "__trunctfsf2",
            (_, F32) => "__extendsftf2",
            _ if from == F80 => "__trunctfdf2",
            _ => "__extenddftf2",
        });
        let r = if d.ty <= I64 { X0 } else { V0 };
        self.take(r);
        r
    }

    // ---- calls
    fn call_symbol(&mut self, g: u32) {
        let l = &mut *self.link;
        let s = &l.syms[g];
        if l.runs_here() {
            let slot = l.call_slot(g);
            let m = self.page_of(X16, slot as i64);
            self.load(I64, X16, m);
            self.rr(BLR, 0, X16);
        } else if s.fl & G_DEFINED != 0 && s.addr != 0 {
            let to = (s.addr - l.base) as u32;
            self.ins(aimed(BL, self.here(), to).unwrap_or(0));
        } else {
            self.s.awaited.push([self.here(), g]);
            self.ins(0);
        }
    }
    fn call_helper(&mut self, name: &str) {
        let g = self.link.global(name.as_bytes(), true);
        self.call_symbol(g);
        self.free = self.pool;
    }
    /// From which any part of `size` bytes is within reach.
    fn near(&mut self, m: Mem, size: i32, by_way_of: u8) -> Mem {
        if m.disp >= -256 && m.disp <= 256 - size {
            return m;
        }
        self.add_imm(I64, by_way_of, m.base, m.disp as i64);
        mem(by_way_of, 0)
    }
    fn move_bytes(&mut self, mut to: Mem, mut from: Option<Mem>, size: i32, fill: u8) {
        if size.count_ones() != 1 || size > if from.is_some() { 16 } else { 8 } {
            from = from.map(|it| self.near(it, size, X16));
            to = self.near(to, size, X17);
        }
        let is_zero = from.is_none() && fill == 0 && size <= 32 && (size < 16 || to.disp & 7 == 0);
        if from.is_none() && !is_zero {
            let fill = fill as u32;
            self.rr(0x4f00_e400 | fill >> 5 << 16 | (fill & 31) << 5, V31, 0);
        }
        let mut at = 0;
        while at < size {
            let left = size - at;
            if !is_zero && left >= 32 && (to.disp | from.map_or(0, |it| it.disp)) & 15 == 0 {
                if let Some(from) = from {
                    self.pair(STP_Q | LOADS_IT, 4, V30, V31, from.plus(at));
                }
                let first = if from.is_some() { V30 } else { V31 };
                self.pair(STP_Q, 4, first, V31, to.plus(at));
                at += 32;
                continue;
            }
            if is_zero && left >= 16 {
                self.pair(STP_X, 3, ZR, ZR, to.plus(at));
                at += 16;
                continue;
            }
            // The tail takes a narrower move if one fits exactly, or else overlaps what has been moved.
            let widest = if is_zero { 3 } else { 4 };
            let mut log = left.ilog2().min(widest);
            if log < widest && at != 0 && left.count_ones() != 1 {
                log += 1;
                at = size - (1 << log);
            }
            let ins = STORES_OF_VECTORS[log as usize];
            if is_zero {
                self.access(ins & !(1 << 26), log as u8, ZR, to.plus(at));
            } else {
                if let Some(from) = from {
                    self.access(ins | LOADS_IT, log as u8, V31, from.plus(at));
                }
                self.access(ins, log as u8, V31, to.plus(at));
            }
            at += 1 << log;
        }
    }
    fn copy(&mut self, d: &Node) {
        let (x, y) = (self.n(d.a), self.n(d.b));
        if x.op == LADDR && self.var(x.a).fl & V_SAME != 0 {
            return;
        }
        if d.c > MOST_COPIED_IN_PLACE {
            self.pass_pair(d.a, d.b, X0);
            self.mov_imm(I32, X0 + 2, d.c as i64);
            return self.call_helper("memcpy");
        }
        let (to, from);
        if Self::is_leaf(x) {
            from = self.flat(d.b);
            to = self.flat(d.a);
        } else if Self::is_leaf(y)
            || ((x.fl | y.fl) & F_CALL == 0 && self.spare() > (y.need() as u32 + 2).min(4))
        {
            to = self.flat(d.a);
            from = self.flat(d.b);
        } else {
            let (l, r) = self.two(d.a, d.b);
            (to, from) = (mem(l, 0), mem(r, 0));
        }
        self.move_bytes(to, Some(from), d.c as i32, 0);
        self.release(to.base);
        self.release(from.base);
    }
    fn zero(&mut self, d: &Node) {
        if d.c > MOST_FILLED_IN_PLACE {
            self.into(d.a, X0);
            self.mov_imm(I32, X0 + 1, 0);
            self.mov_imm(I32, X0 + 2, d.c as i64);
            return self.call_helper("memset");
        }
        let m = self.flat(d.a);
        self.move_bytes(m, None, d.c as i32, d.b as u8);
        self.release(m.base);
    }
    #[inline(never)]
    fn pass_on_stack(&mut self, n: u32, place: u32, kept: i32) {
        let (to, d) = (mem(SP, (place & A_OFFSET) as i32), self.n(n));
        if place >= A_COPY {
            let from = if kept != 0 {
                mem(self.load_any(I64, NONE, mem(FP, kept)), 0)
            } else {
                self.flat(d.a)
            };
            self.move_bytes(to, Some(from), self.n(d.b).b as i32, 0);
            return self.release(from.base);
        }
        let v = if kept != 0 {
            self.load_any(d.ty, NONE, mem(FP, kept))
        } else {
            self.val_or_zero(n)
        };
        self.store([d.ty, U8, U16, 0][((place / A_BYTE) & 3) as usize], to, v);
        self.release(v);
    }
    fn pass_in_turns(&mut self, first: u32, count: u32, mut calls: u32, on_stack: bool) {
        const IS_THERE: i32 = 1;
        let base = self.s.order.n();
        for i in 0..count {
            let (n, place) = (self.x(first + i * 2), self.x(first + i * 2 + 1));
            let x = self.n(n);
            let mut kept = 0;
            if x.fl & F_CALL != 0 {
                calls -= 1;
                if calls == 0 && place < A_STACK && !on_stack {
                    self.into(n, arg_reg(place));
                    kept = IS_THERE;
                } else {
                    let r = self.val(if x.op == OPAQUE { x.a } else { n }, NONE);
                    kept = self.spill_reg(x.ty, r).disp;
                }
            }
            self.s.order.push(kept as u32 as u64);
        }
        // What takes the most registers comes while most are free.
        for turn in 0..3 {
            for i in 0..count {
                let (n, place) = (self.x(first + i * 2), self.x(first + i * 2 + 1));
                let (x, kept) = (self.n(n), self.s.order[base + i] as i32);
                if place >= A_STACK {
                    if turn == 0 {
                        self.pass_on_stack(n, place, kept);
                    }
                } else if kept == 0 && turn == 2 - (x.fl >= 0x20) as u32 {
                    self.into(self.low(n), arg_reg(place));
                } else if kept != 0 && kept != IS_THERE && turn == 2 {
                    self.load_any(x.ty, arg_reg(place), mem(FP, kept));
                }
            }
        }
        self.s.order.truncate(base);
    }
    fn call(&mut self, d: &Node) -> u8 {
        let (first, count) = (d.b + 4, d.c);
        let (mut calls, mut heavy) = (0, false);
        for i in 0..count {
            let fl = self.n(self.x(first + i * 2)).fl;
            calls += (fl & F_CALL) as u32;
            heavy |= fl >= 0x20;
        }
        let (direct, on_stack) = (d.x & CALL_DIRECT != 0, self.x(d.b) != 0);
        let mut target = None;
        if !direct && (self.n(d.a).fl & F_CALL != 0 || self.n(d.a).fl >= 0x20) {
            let r = self.val(d.a, NONE);
            target = Some(self.spill_reg(I64, r));
        }
        if calls == 0 && !heavy && !on_stack {
            for i in 0..count {
                let n = self.low(self.x(first + i * 2));
                self.into(n, arg_reg(self.x(first + i * 2 + 1)));
            }
        } else {
            self.pass_in_turns(first, count, calls, on_stack);
        }
        if d.x & CALL_TAIL != 0 {
            return self.leave_by_call(d, target);
        } else if direct {
            self.call_symbol(d.a);
        } else if let Some(s) = target {
            self.load(I64, X16, s);
            self.rr(BLR, 0, X16);
        } else {
            let r = self.val(d.a, NONE);
            self.rr(BLR, 0, r);
        }
        self.free = self.pool;
        if d.x & CALL_NORETURN != 0 {
            self.live = false;
        }
        if d.x & CALL_MULTI != 0 {
            let (result, abi) = (self.x(d.b + 2), self.x(d.b + 3));
            for (i, (off, mt)) in parts(abi as u8).enumerate() {
                let from = i as u8 + if mt == I64 { X0 } else { V0 };
                if d.x & CALL_PAIR != 0 {
                    self.put(*self.var([result, abi >> 8][i]), mt, from);
                } else {
                    self.store(mt, mem(FP, self.var(result).off + off as i32), from);
                }
            }
            return NONE;
        }
        self.result_of_call(d.ty)
    }
    fn result_of_call(&mut self, ty: u8) -> u8 {
        let r = match ty {
            I32 | I64 => X0,
            VOID => return NONE,
            _ => V0,
        };
        self.take(r);
        r
    }
    /// The arguments are where they are for a call.
    fn leave_by_call(&mut self, d: &Node, target: Option<Mem>) -> u8 {
        const X15: u8 = REGISTER_OF_CALLEE;
        if let Some(s) = target {
            self.load(I64, X15, s);
        } else if d.x & CALL_DIRECT == 0 {
            let r = self.val(d.a, X15);
            self.mov(I64, X15, r);
        } else if self.link.runs_here() {
            let slot = self.link.call_slot(d.a);
            let m = self.page_of(X15, slot as i64);
            self.load(I64, X15, m);
        } else {
            let address = Node {
                op: GADDR,
                b: 0,
                c: 0,
                ..*d
            };
            let m = self.global(&address, X15);
            self.add_imm(I64, X15, m.base, m.disp as i64);
        }
        for (at, mt) in pieces_to_copy(0..self.x(d.b)) {
            self.load(mt, X17, mem(SP, at));
            self.store(mt, mem(FP, 16 + at), X17);
        }
        self.jump(B_IMM, self.s.exit_by_call);
        (self.free, self.live) = (self.pool, false);
        self.result_of_call(d.ty)
    }

    // ---- statements
    /// The bits of a register that holds an `mt`.
    fn put(&mut self, v: Var, mt: u8, from: u8) {
        if v.reg == NOREG {
            self.store(mt, mem(FP, v.off), from);
        } else if v.mt < I32 {
            self.extend(v.mt, v.reg, from);
        } else if (v.reg < V0) != (from < V0) {
            self.rr(wide(v.mt) | wide(v.mt) >> 9 | FMOV_TO_GPR, v.reg, from);
        } else if v.reg != from || (v.mt == I32 && v.fl & V_ZEXT != 0) {
            self.mov(v.mt, v.reg, from);
        }
    }
    fn case(&self, at: u32, i: u32) -> (i64, i64, u32) {
        case(self.extra, at, i)
    }
    fn cases(&mut self, s: &Stmt, ty: u8, r: u8, a: u32, b: u32) {
        let (at, n) = (s.b + 1, b - a);
        let (below, above) = if s.x != 0 { (LO, HI) } else { (LT, GT) };
        if n >= 4 {
            let (lo, hi) = (self.case(at, a).0, self.case(at, b - 1).1);
            let range = hi.wrapping_sub(lo) as u64;
            if range < n as u64 * 4 + 8 {
                let mut index = r;
                if lo != 0 {
                    index = X17;
                    self.add_imm(ty, X17, r, lo.wrapping_neg());
                }
                self.compare_with(ty, index, range as i64);
                self.jump_if(HI, s.c);
                let table = self.address_of_code(X16);
                self.s.tables.push([table, at, a, b, s.c]);
                let how = (SCALES | if ty == I64 { UXTX } else { UXTW }) as u16;
                let entry = Mem {
                    index,
                    how,
                    ..mem(X16, 0)
                };
                self.access(LOADS_TO_64_BITS[I32 as usize], 2, X17, entry);
                self.rrr(WIDE | ADD_REG, X16, X16, X17);
                self.rr(BR_REG, 0, X16);
                for i in a..b {
                    let l = self.resolve(self.case(at, i).2);
                    self.s.labels[l] = self.s.labels[l].max(1);
                }
                return;
            }
            let mid = a + n / 2;
            self.compare_with(ty, r, self.case(at, mid).0);
            let upper = self.forward(B_COND | (below ^ 1) as u32);
            self.cases(s, ty, r, a, mid);
            self.aim(upper, self.here());
            return self.cases(s, ty, r, mid, b);
        }
        for i in a..b {
            let (lo, hi, l) = self.case(at, i);
            self.compare_with(ty, r, lo);
            if lo == hi {
                self.jump_if(EQ, l);
            } else {
                self.jump_if(below, s.c);
                self.compare_with(ty, r, hi);
                self.jump_if(above ^ 1, l);
            }
        }
        self.jump(B_IMM, s.c);
    }
    fn give_back(&mut self, s: &Stmt) {
        let (x, y) = (self.n(s.a), self.n(s.b));
        let first = if x.ty <= I64 { X0 } else { V0 };
        if s.op == S_RET {
            return self.into(self.low(s.a), first);
        }
        let values = if x.op == OPAQUE {
            [x.a, x.b, y.a, y.b]
        } else {
            [s.a, s.b, 0, 0]
        };
        let (mut moves, mut count) = ([[0; 2]; 4], 0);
        for (to, n) in (first..).zip(values).filter(|it| it.1 != 0) {
            moves[count] = [to, self.val(n, self.if_temp(to))];
            count += 1;
        }
        self.move_all(x.ty.max(I64), &mut moves[..count]);
    }
    fn bytes_saved(&self) -> i32 {
        (self.saved.count_ones() as i32 * 8 + 15) & !15
    }
    fn save_or_restore(&mut self, loads: u32) {
        let at = match self.side {
            Side::AboveFramePointer => 16,
            Side::BelowFramePointer => -self.bytes_saved(),
        };
        self.save_or_restore_at(loads, FP, at);
    }
    fn save_or_restore_at(&mut self, loads: u32, base: u8, mut at: i32) {
        let stay = if loads != 0 { self.of_globals } else { 0 };
        for (class, pair, mt) in [(GPRS, STP_X, I64), (!GPRS, STP_D, F64)] {
            let mut left = self.saved & class;
            while left != 0 {
                let first = left.trailing_zeros() as u8;
                left &= left - 1;
                if left == 0 || (bit(first) | left.isolate_lowest_one()) & stay != 0 {
                    if bit(first) & stay == 0 {
                        self.access(STORES[mt as usize] | loads, 3, first, mem(base, at));
                    }
                    at += 8;
                    continue;
                }
                self.pair(
                    pair | loads,
                    3,
                    first,
                    left.trailing_zeros() as u8,
                    mem(base, at),
                );
                left &= left - 1;
                at += 16;
            }
        }
    }
    /// How many instructions it takes to make room on the stack.
    fn form_of_frame(&self, bytes: i32) -> u32 {
        match bytes {
            ..=504 if self.side == Side::AboveFramePointer => 0,
            // A call touches nothing, so two frames have to stay within a page.
            2048.. if self.probes_stack => 9,
            ..=4095 => 1,
            _ => 3,
        }
    }
    fn lower_stack_pointer_by_x16(&mut self) {
        if !self.probes_stack {
            return self.rrr(WIDE | SUB_REG | EXTENDS | UXTX, SP, SP, X16);
        }
        self.rrr(WIDE | SUB_REG | EXTENDS | UXTX, X16, SP, X16);
        let top = self.here();
        self.load(I64, ZR, mem(SP, 0));
        self.add_imm(I64, SP, SP, -4096);
        self.rrr(WIDE | SUB_REG | SETS_FLAGS | EXTENDS | UXTX, ZR, SP, X16);
        let again = aimed(B_COND | HI as u32, self.here(), top);
        self.ins(again.expect("is near"));
        self.add_imm(I64, SP, X16, 0);
        self.load(I64, ZR, mem(SP, 0));
    }
    /// Returns where the size goes.
    fn prologue(&mut self, form: u32) -> u32 {
        self.begin_of_prologue = self.here();
        if self.bytes_of_home != 0 {
            self.pair(STP_X | MOVES_BASE_FIRST, 3, 0, 1, mem(SP, -64));
            for i in [2, 4, 6] {
                self.pair(STP_X, 3, i, i + 1, mem(SP, i as i32 * 8));
            }
        }
        if self.side == Side::BelowFramePointer {
            self.pair(STP_X | MOVES_BASE_FIRST, 3, FP, LR, mem(SP, -16));
            let saved = self.bytes_saved_first() as i64;
            if saved != 0 {
                self.add_imm(I64, SP, SP, -saved);
                self.save_or_restore_at(0, SP, 0);
            }
            self.add_imm(I64, FP, SP, saved);
        }
        let at = self.here();
        (0..form).for_each(|_| self.ins(0));
        if self.describes_frames {
            return at;
        }
        if self.side == Side::AboveFramePointer {
            self.pair(STP_X, 3, FP, LR, mem(SP, 0));
            self.add_imm(I64, FP, SP, 0);
        }
        self.save_or_restore(0);
        if self.side == Side::AboveFramePointer && self.out != 0 {
            self.add_imm(I64, SP, SP, -self.out as i64);
        }
        at
    }
    /// Ahead of the frame pointer, which is what can be described.
    fn bytes_saved_first(&self) -> i32 {
        self.describes_frames as i32 * self.bytes_saved()
    }
    fn describe_frame(&mut self, f: &FnIr, start: u32) {
        let (labels, alias) = (&self.s.labels, self.alias);
        let handler = (self.link).handler_for(&self.tries, f.flags & FN_ENTRY_POINT != 0, &|l| {
            labels[resolve(alias, l)] & !PLACED
        });
        let saves: Vec<Save> = ((0..64).filter(|r| self.saved >> r & 1 != 0))
            .zip((-self.bytes_saved()..).step_by(8))
            .map(|(register, offset_from_frame_pointer)| Save {
                register,
                offset_from_frame_pointer,
            })
            .collect();
        let frame = Frame {
            code: start..self.here(),
            prologue: self.begin_of_prologue..self.here(),
            saves: &saves,
            handler,
        };
        describe_frame(self.link, &frame, self.bytes_of_home as u8);
    }
    fn bytes_of_frame(&self) -> i32 {
        let out = match self.side {
            Side::AboveFramePointer => 0,
            Side::BelowFramePointer => self.out - self.bytes_saved_first(),
        };
        ((self.spill_max + 15) & !15) + out
    }
    fn set_size_of_frame(&mut self, at: u32, form: u32) {
        let (bytes, end) = (self.bytes_of_frame(), self.pc);
        self.failed |= self.form_of_frame(bytes) > form;
        self.pc = (at - self.origin) as usize;
        match form {
            0 => self.pair(STP_X | MOVES_BASE_FIRST, 3, FP, LR, mem(SP, -bytes)),
            1 => self.rr(WIDE | SUB_IMM | (bytes as u32 & 0xfff) << 10, SP, SP),
            _ => {
                self.ins(MOVZ | (bytes as u32 & 0xffff) << 5 | X16 as u32);
                self.ins(MOVK | 1 << 21 | bytes as u32 >> 16 << 5 | X16 as u32);
                self.lower_stack_pointer_by_x16();
            }
        }
        self.pc = end;
    }
    fn take_down_frame(&mut self) {
        if self.framed {
            self.save_or_restore(LOADS_IT);
            let bytes = match self.side {
                Side::AboveFramePointer => self.bytes_of_frame(),
                Side::BelowFramePointer => 16 + self.bytes_of_home,
            };
            if self.moves_sp || self.side == Side::BelowFramePointer {
                self.add_imm(I64, SP, FP, 0);
            }
            if bytes <= 504 {
                self.pair(LDP_X_AND_MOVE_BASE, 3, FP, LR, mem(SP, bytes));
            } else {
                self.pair(STP_X | LOADS_IT, 3, FP, LR, mem(SP, 0));
                self.add_imm(I64, SP, SP, bytes as i64);
            }
        }
    }
    fn receive(&mut self, f: &FnIr) {
        let (mut waiting, mut parameter_in) = (0, [0; 40]);
        for p in (f.params..f.params + f.nparams * 4).step_by(4) {
            let (d, place) = (self.vars[self.extra[p]], self.extra[p + 1]);
            if place >= A_STACK || (d.weight == 0 && d.fl & V_ADDR == 0) {
                continue;
            }
            let from = arg_reg(place);
            if d.reg == NOREG {
                let to = mem(FP, d.off + self.extra[p + 2] as i32);
                self.store(self.extra[p + 3] as u8, to, from);
            } else {
                waiting |= bit(from);
                parameter_in[from as usize] = self.extra[p];
            }
        }
        // A register is written when its argument has been moved away.
        let (mut sources, mut moved) = (waiting, NONE);
        let aside = |r: u8| if r < V0 { (I64, X16) } else { (V128, V31) };
        while waiting != 0 {
            let (before, mut left) = (waiting, waiting);
            while left != 0 {
                let from = left.trailing_zeros() as u8;
                left &= left - 1;
                let d = self.vars[parameter_in[from as usize]];
                if d.reg == from || sources & bit(d.reg) == 0 {
                    self.put(d, d.mt, if from == moved { aside(from).1 } else { from });
                    sources &= !bit(from);
                    waiting &= !bit(from);
                }
            }
            if waiting == before {
                moved = waiting.trailing_zeros() as u8;
                self.mov(aside(moved).0, aside(moved).1, moved);
                sources &= !bit(moved);
            }
        }
        for p in (f.params..f.params + f.nparams * 4).step_by(4) {
            let (d, place) = (self.vars[self.extra[p]], self.extra[p + 1]);
            if place >= A_STACK && d.reg != NOREG {
                self.load(d.mt, d.reg, mem(FP, 16 + (place & A_OFFSET) as i32));
            }
        }
    }
    fn count(&mut self, amount: i32, id: u32) {
        let amount = amount.min(0xff_ffff) as u32;
        let m = self.page_of(X16, self.counter as i64);
        self.load(I32, X17, m);
        if amount >> 12 != 0 {
            self.rr(SUB_IMM | 1 << 22 | amount >> 12 << 10, X17, X17);
        }
        self.rr(SUB_IMM | SETS_FLAGS | (amount & 0xfff) << 10, X17, X17);
        self.store(I32, m, X17);
        if id != 0 && self.hides_values {
            return;
        }
        let at = self.forward(B_COND | MI as u32);
        self.s.cold.push([at, id]);
    }
    fn variables<'b>(&'b mut self, f: &'b FnIr) -> Variables<'b> {
        Variables {
            f,
            vars: self.vars,
            scopes: self.scopes,
            extra: self.extra,
        }
    }
    fn function(&mut self, stmts: &[Stmt], back: &UVec<u8>, f: &FnIr) {
        const BYTES_LIKELY_TO_BE_SPILLED: i32 = 64;
        let mut order = take(&mut self.s.order);
        self.saved = self.variables(f).allocate(&REGISTERS, &mut order);
        self.s.order = order;
        self.of_globals = self.scopes[f.scope0].own & !self.saved;
        if f.flags & FN_SAVE_ALL != 0 {
            self.saved = REGISTERS.saved[0] | REGISTERS.saved[1];
        }
        let naked;
        let is_naked = f.flags & FN_NAKED != 0;
        let f = if is_naked {
            self.saved = 0;
            naked = FnIr {
                nparams: 0,
                save_area: 0,
                ..*f
            };
            &naked
        } else {
            f
        };
        if self.describes_frames {
            // Only neighbors make a pair.
            for class in REGISTERS.saved {
                let unused = (self.saved & class).leading_zeros();
                self.saved |= class & u64::MAX.unbounded_shr(unused);
            }
        }
        if self.tuning.counts && f.flags & (FN_TRY | FN_NO_TIER) == 0 {
            self.counter = self.link.call_slot(f.func) + 8;
            self.link
                .store(self.counter, self.tuning.start_of_counter(f));
        }
        // Small displacements reach further up than down, but up there may be the arguments.
        let mut start = self.bytes_saved() as u32 + 16;
        let has_arguments_above = f.flags & FN_VARARG != 0
            || (0..f.nparams).any(|i| self.extra[f.params + i * 4 + 1] >= A_STACK);
        if has_arguments_above || self.describes_frames || f.flags & FN_FRAME != 0 {
            self.side = Side::BelowFramePointer;
            start -= 16;
        }
        let side = self.side;
        let (bytes, _) = self.variables(f).lay_out(side, start, 16);
        self.framed = self.scopes[f.scope0].calls != 0
            || f.flags & (FN_FRAME | FN_ASM) != 0
            || has_arguments_above
            || bytes != 16 * (side == Side::AboveFramePointer) as u32
            || (self.describes_frames && f.flags & FN_ENTRY_POINT != 0)
            || (self.describes_frames
                && self.counter != 0
                && f.flags & (FN_LOOPS | FN_LABELADDR) != 0);
        self.framed &= !is_naked;
        self.spill_max = bytes as i32 + BYTES_LIKELY_TO_BE_SPILLED;
        let l = &mut *self.link;
        let start = l.bump(CODE, 0, l.syms[f.func].align.max(16) as u64);
        l.syms[f.func].addr = l.base + start as u64;
        self.failed = l.error.is_none();
        while take(&mut self.failed) {
            self.pc = (start - self.origin) as usize;
            self.distances.clear();
            self.link.forget_code_from(start);
            self.emit(stmts, back, f, bytes as i32);
        }
        if self.link.error.is_some() {
            return;
        }
        for &[at, to] in &self.distances {
            self.link.note_distance(at, Depends::Page21, to);
        }
        for &[at, g] in self.s.awaited.all() {
            let next = core::mem::replace(&mut self.link.syms[g].fix, at & !WANTS_ADDRESS);
            let word = ((at & !WANTS_ADDRESS) - self.origin) as usize;
            *chunk_mut(&mut self.code, word) = (next | at & WANTS_ADDRESS).to_le_bytes();
            self.link.want(g);
        }
        self.link.end_function(self.origin as usize + self.pc);
        let (labels, alias) = (&self.s.labels, self.alias);
        self.link
            .write_addresses_of_labels(|l| labels[resolve(alias, l)] & !PLACED);
        if self.describes_frames && self.framed {
            self.describe_frame(f, start);
        }
        self.link.syms[f.func].size = self.here() - start;
    }
    fn begin_handler(&mut self, s: &Stmt) {
        let handler = Handler::at(self.extra, s.c);
        let [begin, end, target] = handler.labels;
        if begin != 0 {
            self.tries.push([begin, end, s.a, target]);
        }
        self.pair(STP_X | MOVES_BASE_FIRST, 3, FP, LR, mem(SP, -16));
        self.add_imm(I64, SP, SP, -self.bytes_saved() as i64);
        self.save_or_restore_at(0, SP, 0);
        self.mov(I64, FP, X0 + 1);
        let (argument, sp) = (
            self.vars[handler.argument],
            self.vars[handler.stack_pointer],
        );
        self.store(argument.mt, mem(FP, argument.off), X0);
        self.add_imm(I64, X0, SP, 0);
        self.store(I64, mem(FP, sp.off), X0);
        let room = ((self.out + 15) & !15) as i64;
        if room < 2048 {
            return self.add_imm(I64, SP, SP, -room);
        }
        self.mov_imm(I64, X16, room);
        self.lower_stack_pointer_by_x16();
    }
    fn emit(&mut self, stmts: &[Stmt], back: &UVec<u8>, f: &FnIr, mut bytes: i32) {
        self.s.labels.fill(self.alias.len(), 0);
        self.s.jumps.clear();
        self.s.tables.clear();
        self.s.addresses.clear();
        self.s.cold.clear();
        self.s.awaited.clear();
        self.link.statements_placed.clear();
        self.tries.clear();
        if self.counter != 0 {
            self.count(Tuning::COST_OF_CALL, 0);
        }
        let form = self.form_of_frame(self.bytes_of_frame());
        let frame = self.framed.then(|| self.prologue(form));
        if f.save_area != 0 {
            self.add_imm(I64, X16, FP, self.vars[f.save_area].off as i64);
            for i in (f.gprs as u8 & !1..8).step_by(2) {
                self.pair(STP_X, 3, i, i + 1, mem(X16, i as i32 * 8));
            }
            for i in (0..8).step_by(2) {
                self.pair(STP_Q, 4, i, i + 1, mem(X16, 64 + i as i32 * 16));
            }
        }
        self.receive(f);
        self.pool = TEMPS & !self.scopes[f.scope0].down;
        self.free = self.pool;
        self.spill_max = bytes;
        self.live = true;
        let exit = self.s.exit;
        let (mut i, mut behind_needless_jump, mut last_address) = (0, 0, 0);
        while i < stmts.len() {
            let s = stmts[i];
            i += 1;
            if s.op == S_LABEL {
                self.live = self.live
                    || self.s.labels[s.a] != 0
                    || back[s.a] != 0
                    || (s.b != 0 && self.s.labels[self.resolve(s.b)] != 0);
                if self.live {
                    if has_address_of_its_own(back[s.a]) && last_address == self.here() {
                        self.ins(NO_OPERATION);
                    }
                    if back[s.a] & HAS_ADDRESS != 0 {
                        last_address = self.here();
                    }
                    self.place(s.a);
                    if s.x == BEGINS_HANDLER {
                        bytes = self.spill_max;
                        self.begin_handler(&s);
                    }
                    if s.x == 1 && self.counter != 0 {
                        self.count(
                            Tuning::COST_OF_TURN,
                            if s.c != 0 { s.c } else { crate::tier::NOWHERE },
                        );
                    }
                }
                continue;
            }
            if s.op == S_SCOPE {
                self.pool = TEMPS & !self.scopes[s.a].down;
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
                    if stmts[j].op == S_JMP && falls_into(stmts, j + 1, self.resolve(s.b)) {
                        self.branch(s.a, s.op != S_BRT, stmts[j].b);
                        behind_needless_jump = j + 1;
                    } else {
                        self.branch(s.a, s.op == S_BRT, s.b);
                    }
                }
                S_JMP => {
                    if i != behind_needless_jump && !falls_into(stmts, i, self.resolve(s.b)) {
                        self.jump(B_IMM, s.b);
                        self.live = false;
                    }
                }
                S_RET if f.flags & FN_NAKED != 0 => {
                    self.ins(0xd420_0020);
                    self.live = false;
                }
                S_RET | S_RET2 => {
                    if s.a != 0 {
                        self.give_back(&s);
                    }
                    self.free = self.pool;
                    if s.x == ENDS_HANDLER {
                        self.load(I64, X16, mem(FP, self.vars[s.b].off));
                        self.save_or_restore_at(LOADS_IT, X16, 0);
                        self.add_imm(I64, SP, X16, self.bytes_saved() as i64);
                        self.pair(LDP_X_AND_MOVE_BASE, 3, FP, LR, mem(SP, 16));
                        self.ins(RET_LR);
                        self.live = false;
                    }
                    let is_nothing = |s: &Stmt| matches!(s.op, S_SCOPE | S_NOP | S_RET);
                    if self.live && stmts.len() - i <= 6 && stmts[i..].iter().all(is_nothing) {
                        break;
                    }
                    if self.live && self.framed {
                        self.jump(B_IMM, exit);
                    } else if self.live {
                        self.ins(RET_LR);
                    }
                    self.live = false;
                }
                S_SWITCH => {
                    let r = self.val(s.a, NONE);
                    self.cases(&s, self.n(s.a).ty, r, 0, self.x(s.b));
                    self.release(r);
                    self.live = false;
                }
                S_IJMP => {
                    let mut r = REGISTER_OF_TARGET;
                    if self.counter != 0 {
                        self.into(s.a, r);
                        self.count(Tuning::COST_OF_TURN, s.c);
                    } else {
                        r = self.val(s.a, NONE);
                    }
                    self.rr(BR_REG, 0, r);
                    self.release(r);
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
        if self.live || self.s.labels[exit] != 0 || self.counter != 0 {
            self.place(exit);
            self.take_down_frame();
            self.ins(RET_LR);
        }
        if self.s.labels[self.s.exit_by_call] != 0 {
            self.place(self.s.exit_by_call);
            self.take_down_frame();
            self.rr(BR_REG, 0, REGISTER_OF_CALLEE);
        }
        if let Some(at) = frame {
            self.set_size_of_frame(at, form);
        }
        for i in 0..self.s.jumps.n() {
            let [at, l] = self.s.jumps[i];
            self.aim(at, self.s.labels[l] & !PLACED);
        }
        for i in 0..self.s.cold.n() {
            let [at, id] = self.s.cold[i];
            // Points to what has become hot, behind which it goes on.
            self.aim(at, self.here());
            // Calls are counted ahead of the prologue, where the link register tells the way back.
            if id != 0 {
                touch_stack(self.link).for_each(|it| self.ins(it));
            }
            self.ins(ADR | 4 << 5 | X17 as u32);
            for ins in address_in(X16, self.here(), self.link.counter_ran_out) {
                self.ins(ins);
            }
            self.rr(BR_REG, 0, X16);
            self.ins(id);
            self.ins(f.func);
            self.ins(aimed(B_IMM, self.here(), at + 4).unwrap_or(0));
        }
        for i in 0..self.s.tables.n() {
            let [at, cases, a, b, default] = self.s.tables[i];
            let table = self.here();
            self.aim_address(at, table);
            let mut next = self.case(cases, a).0;
            let other = self.target(default).wrapping_sub(table);
            for i in a..b {
                let (lo, hi, to) = self.case(cases, i);
                while next != lo {
                    self.ins(other);
                    next = next.wrapping_add(1);
                }
                let to = self.target(to).wrapping_sub(table);
                for _ in 0..=hi.wrapping_sub(lo) {
                    self.ins(to);
                }
                next = hi.wrapping_add(1);
            }
        }
        for i in 0..self.s.addresses.n() {
            let [at, label] = self.s.addresses[i];
            self.aim_address(at, self.target(label));
        }
    }
}
