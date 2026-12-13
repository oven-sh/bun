//! Writes the code.
use super::select::{bits_of_vector, opcode_of_load};
use super::*;
use crate::abi::pieces_to_copy;
use crate::asm::{Bound, Encoder, Manner};
use crate::features::{AVX, AVX2, BMI2, GFNI, NO_RED_ZONE, SHA};
use crate::ir::*;
use crate::opt::alloc::Allocation;
use crate::opt::frame::Variables;
use crate::opt::func::{B, NONE};
use crate::opt::layout::lay_out;
use crate::opt::mir::*;
use crate::opt::{Output, Prologue, World};
use crate::tier::Reference;
use crate::x64::{ALLOC_LARGE, ALLOC_SMALL, PUSH_NONVOL, SAVE_XMM128, SAVE_XMM128_FAR, SET_FPREG};

#[derive(Copy, Clone, PartialEq)]
enum Rm {
    Register(u8),
    /// The base, the index, the shift and the displacement.
    Memory(u8, u8, u8, i32),
    Near(Address),
}
const NO: u8 = 255;

/// What has set the flags.
#[derive(Copy, Clone, PartialEq)]
enum Flags {
    Unknown,
    /// With the type, and whether carry and overflow are clear.
    Result(Rm, u8, bool),
    Test(u8, u8, Rm, Result<Rm, i64>),
}

#[derive(Default)]
struct Frame {
    pushed: Vec<u8>,
    saved_vectors: Vec<u8>,
    has_pointer: bool,
    moves_stack_pointer: bool,
    /// From the lowest byte to where it points.
    place_of_pointer: i32,
    /// Below what has been pushed: all, and those that lie below the stack pointer.
    bytes: i32,
    bytes_below: i32,
    arguments: i32,
    end_of_slots: i32,
    start_of_saves: i32,
}

struct Emitter<'a> {
    f: &'a Func,
    code: &'a Code,
    world: &'a World<'a>,
    encoder: &'a mut Encoder,
    variables: Variables,
    frame: Frame,
    has_frame: bool,
    saves: u64,
    has_vex: bool,
    has_avx2: bool,
    scratch: u8,
    out: Vec<u8>,
    /// Where the distance is, how far the instruction goes on behind it, and to what.
    near: Vec<(u32, u32, Address)>,
    calls: Vec<(u32, u32, u8)>,
    /// Where calls and jumps lie that are no `Jump`s.
    transfers: Vec<[u32; 2]>,
    /// Where instructions begin, and how many prefixes they can take that mean nothing.
    rooms: Vec<[u32; 2]>,
    /// The last instruction that may become one with a jump.
    may_be_joined: [u32; 2],
    /// Those of the last one in the block that has taken one away.
    counted_down: [u32; 2],
    flags: Flags,
    /// The next addition or subtraction takes it.
    has_carry: bool,
    known: Option<Holds>,
    /// The registers of the x87 that may hold something.
    occupied: u64,
    /// Where the last instruction ends that pops to one of them, unless a jump leads there.
    popped: [u32; 2],
    is_supported: bool,
}

fn fits_byte(v: i64) -> bool {
    v as i8 as i64 == v
}
fn wide(ty: u8) -> i64 {
    if ty == I64 { WIDE } else { 0 }
}
/// For an instruction whose opcode is one less for bytes.
fn sized(opcode: i64, mt: u8) -> i64 {
    match mt {
        I8 | U8 => (opcode - 1) | OF_BYTE | BYTE_REGISTER,
        I16 | U16 => opcode | P66,
        _ => opcode | wide(mt),
    }
}

impl Emitter<'_> {
    fn here(&self) -> u32 {
        self.out.len() as u32
    }
    fn bytes(&mut self, bytes: &[u8]) {
        self.out.extend(bytes);
    }
    fn number(&mut self, v: i64, size: u32) {
        self.out.extend(&v.to_le_bytes()[..size as usize]);
    }
    /// `third` is the register that only VEX can name, and `behind` the number of bytes that follow.
    fn rm3(&mut self, opcode: i64, register: u8, third: u8, rm: Rm, behind: u32) {
        let (base, index) = match rm {
            Rm::Register(r) => (r, NO),
            Rm::Memory(base, index, ..) => (base, index),
            Rm::Near(_) => (NO, NO),
        };
        let high = |r: u8| (r != NO && r & 8 != 0) as u8;
        let (rex, w) = (
            high(register) << 2 | high(index) << 1 | high(base),
            (opcode & WIDE != 0) as u8,
        );
        let (map, prefix) = ((opcode >> 8 & 3) as u8, (opcode >> 10 & 3) as u8);
        let other = if opcode & MERGES != 0 {
            !third & 15
        } else {
            15
        };
        debug_assert!(
            opcode & BITS_256 == 0 || self.has_vex || self.f.flags & (FN_256 | FN_512) != 0
        );
        if opcode & BITS_512 != 0 {
            self.bytes(&[
                0x62,
                (!rex & 7) << 5 | 0x10 | map,
                w << 7 | other << 3 | 4 | prefix,
                0x48,
            ]);
        } else if opcode & VECTOR != 0 && (self.has_vex || third < XMM0 || opcode & BITS_256 != 0) {
            let last = other << 3 | ((opcode & BITS_256 != 0) as u8) << 2 | prefix;
            match map == 1 && w == 0 && rex & 3 == 0 {
                true => self.bytes(&[0xc5, (!rex & 4) << 5 | last]),
                false => self.bytes(&[0xc4, (!rex & 7) << 5 | map, w << 7 | last]),
            }
        } else {
            if prefix != 0 {
                self.out.push([0, 0x66, 0xf3, 0xf2][prefix as usize]);
            }
            let is_new_byte = |r: u8| (4..8).contains(&r);
            if rex | w != 0
                || (opcode & OF_BYTE != 0 && matches!(rm, Rm::Register(r) if is_new_byte(r)))
                || (opcode & BYTE_REGISTER != 0 && is_new_byte(register))
            {
                self.out.push(0x40 | w << 3 | rex);
            }
            self.bytes([&[][..], &[0x0f], &[0x0f, 0x38], &[0x0f, 0x3a]][map as usize]);
        }
        self.out.push(opcode as u8);
        let middle = (register & 7) << 3;
        match rm {
            Rm::Register(r) => self.out.push(0xc0 | middle | r & 7),
            Rm::Near(to) => {
                self.out.push(middle | 5);
                self.near.push((self.here(), behind, to));
                self.number(0, 4);
            }
            Rm::Memory(NO, index, shift, offset) => {
                self.bytes(&[middle | 4, shift << 6 | (index & 7) << 3 | 5]);
                self.number(offset as i64, 4);
            }
            Rm::Memory(base, index, shift, offset) => {
                let size = match offset {
                    0 if base & 7 != RBP => 0,
                    -128..128 if opcode & BITS_512 == 0 || offset == 0 => 1,
                    _ => 4,
                };
                let kind = [0, 0x40, 0, 0, 0x80][size as usize];
                if index != NO {
                    self.bytes(&[kind | middle | 4, shift << 6 | (index & 7) << 3 | base & 7]);
                } else if base & 7 == RSP {
                    self.bytes(&[kind | middle | 4, 0x24]);
                } else {
                    self.out.push(kind | middle | base & 7);
                }
                self.number(offset as i64, size);
            }
        }
    }
    fn rm(&mut self, opcode: i64, register: u8, rm: Rm) {
        self.rm3(opcode, register, register | XMM0, rm, 0);
    }
    fn rm_number(&mut self, opcode: i64, register: u8, rm: Rm, v: i64, size: u32) {
        self.rm3(opcode & !BYTE_REGISTER, register, register | XMM0, rm, size);
        self.number(v, size);
    }
    fn alu_number(&mut self, code: u8, mt: u8, to: Rm, v: i64) {
        let start = self.here();
        match mt {
            I8 | U8 => self.rm_number(OF_BYTE | 0x80, code, to, v, 1),
            I16 | U16 if !fits_byte(v as i16 as i64) => self.rm_number(P66 | 0x81, code, to, v, 2),
            I16 | U16 => self.rm_number(P66 | 0x83, code, to, v, 1),
            _ if fits_byte(v) => self.rm_number(wide(mt) | 0x83, code, to, v, 1),
            _ if code == 0 && v == 128 && !self.has_carry => {
                self.rm_number(wide(mt) | 0x83, 5, to, -128, 1)
            }
            _ if to == Rm::Register(RAX) => {
                self.bytes(&[0x48][..(mt == I64) as usize]);
                self.out.push(code << 3 | 5);
                self.number(v, 4);
            }
            _ => self.rm_number(wide(mt) | 0x81, code, to, v, 4),
        }
        self.may_be_joined = [start, self.here()];
    }
    fn alu(&mut self, code: u8, mt: u8, to: Rm, from: Rm) {
        let start = self.here();
        match (to, from) {
            (_, Rm::Register(r)) => self.rm(sized((code as i64) << 3 | 1, mt), r, to),
            (Rm::Register(r), _) => self.rm(sized((code as i64) << 3 | 3, mt), r, from),
            _ => unreachable!(),
        }
        self.may_be_joined = [start, self.here()];
    }
    fn shift(&mut self, code: u8, ty: u8, to: Rm, by: i64) {
        match by {
            1 => self.rm(wide(ty) | 0xd1, code, to),
            _ => self.rm_number(wide(ty) | 0xc1, code, to, by, 1),
        }
    }
    /// To be landed.
    fn short_jump(&mut self, cc: Option<u8>) -> usize {
        self.bytes(&[cc.map_or(0xeb, |cc| 0x70 | cc), 0]);
        self.out.len()
    }
    fn land(&mut self, from: usize) {
        self.out[from - 1] = (self.out.len() - from) as u8;
        self.popped = [NONE; 2];
    }
    fn jump_back(&mut self, cc: u8, to: usize) {
        self.bytes(&[0x70 | cc, (to as i64 - self.out.len() as i64 - 2) as u8]);
    }

    /// From the lowest byte of the frame.
    fn in_frame(&self, offset: i32, index: u8, shift: u8) -> Rm {
        let frame = &self.frame;
        let pushed = frame.pushed.len() as i32 * 8;
        match (self.has_frame, frame.moves_stack_pointer) {
            (false, _) => Rm::Memory(RSP, index, shift, offset - frame.bytes - pushed),
            (_, true) => Rm::Memory(RBP, index, shift, offset - frame.place_of_pointer),
            _ => Rm::Memory(RSP, index, shift, offset - frame.bytes_below),
        }
    }
    fn address(&self, m: Address, base: u8, index: u8) -> Rm {
        match m.at {
            AT_REGISTERS => Rm::Memory(base, index, m.shift, m.offset),
            AT_ARGUMENTS if m.symbol != 0 => self.in_frame(0, NO, 0),
            AT_ARGUMENTS => Rm::Memory(RSP, index, m.shift, m.offset),
            AT_FRAME => self.in_frame(self.frame_record() + m.offset, index, m.shift),
            AT_SLOT => {
                let start = self.frame.end_of_slots + self.variables.place_of(m.symbol);
                self.in_frame(start + m.offset, index, m.shift)
            }
            _ => Rm::Near(m),
        }
    }
    fn frame_record(&self) -> i32 {
        self.frame.bytes + self.frame.pushed.len() as i32 * 8 - 8
    }
    fn memory(&self, d: &MInst) -> Rm {
        let all = self.code.operands_of(d);
        let register = |i: u8| all.get(i as usize).map_or(NO, |it| it.r as u8);
        self.address(d.m, register(d.m.base), register(d.m.index))
    }
    fn place(&self, loc: Loc) -> Rm {
        match loc {
            ..IN_SLOT => Rm::Register(loc as u8),
            IN_SLOT..REMADE => {
                self.in_frame(self.frame.end_of_slots - (loc - IN_SLOT) as i32, NO, 0)
            }
            _ => self.address(self.code.remakes[(loc - REMADE) as usize].inst.m, NO, NO),
        }
    }
    fn uses_register(rm: Rm, r: u8) -> bool {
        match rm {
            Rm::Register(it) => it == r,
            Rm::Memory(base, index, ..) => base == r || index == r,
            Rm::Near(_) => false,
        }
    }
    /// What is known of the flags may not hold any more.
    fn writes(&mut self, to: Rm) {
        let depends = |it: Rm| match to {
            Rm::Register(r) => Self::uses_register(it, r),
            _ => !matches!(it, Rm::Register(_)),
        };
        let is_lost = match self.flags {
            Flags::Unknown => false,
            Flags::Result(it, ..) => depends(it),
            Flags::Test(_, _, first, last) => depends(first) || last.is_ok_and(depends),
        };
        if is_lost {
            self.flags = Flags::Unknown;
        }
    }

    fn set_number(&mut self, ty: u8, r: u8, v: i64, keeps_flags: bool) {
        let v = if ty == I32 { v as u32 as i64 } else { v };
        if v == 0 && !keeps_flags && !self.has_carry {
            self.flags = Flags::Unknown;
            self.rm(0x31, r, Rm::Register(r));
        } else if v as u32 as i64 == v {
            self.bytes(&[0x41][..(r >> 3) as usize]);
            self.out.push(0xb8 | r & 7);
            self.number(v, 4);
        } else if v as i32 as i64 == v {
            self.rm_number(WIDE | 0xc7, 0, Rm::Register(r), v, 4);
        } else {
            self.bytes(&[0x48 | r >> 3, 0xb8 | r & 7]);
            self.number(v, 8);
        }
    }
    fn same_bits(&mut self, ty: u8, r: u8, bits: u8) {
        let it = Rm::Register(r);
        match ty {
            _ if bits == 0 => {
                let needs_vex = if ty > V128 { BITS_256 } else { 0 };
                self.rm(VECTOR | MERGES | E0F | needs_vex | 0x57, r, it);
            }
            V512 => self.rm_number(BITS_512 | MERGES | P66 | E3A | 0x25, r, it, 255, 1),
            V256 if !self.has_avx2 => {
                self.same_bits(ty, r, 0);
                self.rm_number(VECTOR | MERGES | BITS_256 | E0F | 0xc2, r, it, 15, 1);
            }
            _ => self.rm(
                VECTOR | MERGES | bits_of_vector(ty) | P66 | E0F | 0x76,
                r,
                it,
            ),
        }
    }
    fn push_from_memory(&mut self, mt: u8, from: Rm) {
        let (opcode, code) =
            [(0xdb, 0), (0xdf, 5), (0xd9, 0), (0xdd, 0), (0xdb, 5)][(mt - I32) as usize];
        self.rm(opcode, code, from);
    }
    fn pop_to_memory(&mut self, mt: u8, to: Rm) {
        let (opcode, code) =
            [(0xdb, 1), (0xdd, 1), (0xd9, 3), (0xdd, 3), (0xdb, 7)][(mt - I32) as usize];
        self.rm(opcode, code, to);
    }
    fn push_what_is_made_by(&mut self, d: &MInst, from: Rm) {
        match d.x {
            0 => self.push_from_memory(d.of, from),
            constant => self.bytes(&[0xd9, constant]),
        }
    }
    /// On top of `depth` others.
    fn push(&mut self, from: Loc, depth: u8) {
        match from {
            // It may as well stay.
            ..IN_SLOT if self.popped == [self.here(), from] => {
                *self.out.last_mut().expect("pops") -= 8
            }
            ..IN_SLOT => self.bytes(&[0xd9, 0xc0 + (from as u8 - ST0) + depth]),
            IN_SLOT..REMADE => self.push_from_memory(F80, self.place(from)),
            _ => self.push_what_is_made_by(
                &self.code.remakes[(from - REMADE) as usize].inst,
                self.place(from),
            ),
        }
    }
    /// The only one that has been pushed.
    fn pop(&mut self, to: u8) {
        // Where the stack begins makes no difference as long as it is empty.
        if to != ST0 || self.occupied != 0 {
            self.bytes(&[0xdd, 0xd9 + (to - ST0)]);
            self.popped = [self.here(), to as Loc];
        }
        self.occupied |= one(to);
    }
    fn free_x87_but_for(&mut self, kept: u64) {
        let lost = self.occupied & !kept;
        for r in ON_X87.into_iter().filter(|&r| lost & one(r) != 0) {
            self.bytes(&[0xdd, 0xc0 + (r - ST0)]);
        }
    }
    fn two_on_x87(&mut self, d: &MInst) {
        let all = self.code.operands_of(d);
        let (r, mut a, mut code) = (all[0].r, all[1].r, d.x);
        let mut b = if d.form & IS_MEMORY != 0 {
            NOWHERE
        } else {
            all[2].r
        };
        let place = |it: Loc| it as u8 - ST0;
        // The codes for subtraction and division are followed by those with the operands swapped.
        let swaps = (code >= 4) as u8;
        code ^= swaps & d.cc;
        if b == r {
            (a, b, code) = (b, a, code ^ swaps);
        }
        let push_second = |e: &mut Self, depth: u8| match b {
            NOWHERE => e.push_from_memory(d.of, e.memory(d)),
            _ => e.push(b, depth),
        };
        let with_memory =
            |e: &mut Self| e.rm(if d.of == F32 { 0xd8 } else { 0xdc }, code, e.memory(d));
        let is_short = b == NOWHERE && d.of != F80;
        if a != r {
            self.push(a, 0);
            if b < IN_SLOT {
                self.bytes(&[0xd8, 0xc0 | code << 3 | (place(b) + 1)]);
            } else if is_short {
                with_memory(self);
            } else {
                push_second(self, 1);
                self.bytes(&[0xde, 0xc1 | (code ^ swaps) << 3]);
            }
            self.pop(r as u8);
        } else if place(r) == 0 && b < IN_SLOT {
            self.bytes(&[0xd8, 0xc0 | code << 3 | place(b)]);
        } else if place(r) == 0 && is_short {
            with_memory(self);
        } else if b == ST0 as Loc {
            self.bytes(&[0xdc, 0xc0 | (code ^ swaps) << 3 | place(r)]);
        } else {
            push_second(self, 0);
            self.bytes(&[0xde, 0xc0 | (code ^ swaps) << 3 | (place(r) + 1)]);
        }
    }
    fn to_x87(&mut self, d: &MInst) {
        let all = self.code.operands_of(d);
        let mut from = self.memory(d);
        if d.form & IS_MEMORY == 0 && d.x == 0 {
            match self.place(all[1].r) {
                Rm::Register(r) => self.store(all[1].ty.min(V128), from, r),
                place => from = place,
            }
        }
        self.push_what_is_made_by(d, from);
        self.pop(all[0].r as u8);
    }
    fn from_x87(&mut self, d: &MInst) {
        let (all, to, stays) = (
            self.code.operands_of(d),
            self.memory(d),
            d.form & IS_MEMORY != 0,
        );
        match (all[!stays as usize].r, if d.x != 0 { F80 } else { d.ty }) {
            (from, mt @ (F32 | F64)) if from == ST0 as Loc => {
                self.rm(if mt == F32 { 0xd9 } else { 0xdd }, 2, to)
            }
            (from, mt) => {
                self.push(from, 0);
                self.pop_to_memory(mt, to);
            }
        }
        if !stays {
            self.load(d.ty, all[0].r as u8, to);
        }
    }
    fn load(&mut self, mt: u8, r: u8, from: Rm) {
        if mt == F80 {
            self.push_from_memory(F80, from);
            return self.pop(r);
        }
        let as_float = if r >= XMM0 && mt <= I64 { mt + 2 } else { mt };
        self.rm(opcode_of_load(as_float), r, from);
    }
    fn store(&mut self, mt: u8, to: Rm, r: u8) {
        match mt {
            F80 => {
                self.push(r as Loc, 0);
                self.pop_to_memory(F80, to);
            }
            ..=I64 if r < XMM0 => self.rm(sized(0x89, mt), r, to),
            ..=I64 => self.rm(opcode_of_load(mt + 2) + 1, r, to),
            _ => self.rm(opcode_of_load(mt) + 1, r, to),
        }
    }
    fn store_number(&mut self, mt: u8, to: Rm, v: i64) {
        if let (I64, Rm::Memory(base, index, shift, offset)) = (mt, to)
            && v as i32 as i64 != v
        {
            self.store_number(I32, to, v);
            return self.store_number(I32, Rm::Memory(base, index, shift, offset + 4), v >> 32);
        }
        self.rm_number(
            sized(0xc7, mt),
            0,
            to,
            v,
            MT_SIZE[mt as usize].min(4) as u32,
        );
    }
    fn copy(&mut self, ty: u8, to: u8, from: u8) {
        match (to >= XMM0, from >= XMM0) {
            _ if to == from => {}
            _ if from == ST0 => self.bytes(&[0xdd, 0xd0 + (to - ST0)]),
            _ if from > ST0 => {
                self.push(from as Loc, 0);
                self.pop(to);
            }
            (false, false) => self.rm(wide(ty) | 0x89, from, Rm::Register(to)),
            (true, true) => self.rm(
                VECTOR | E0F | bits_of_vector(ty) | 0x28,
                to,
                Rm::Register(from),
            ),
            (true, false) => self.rm(VECTOR | P66 | E0F | wide(ty) | 0x6e, to, Rm::Register(from)),
            (false, true) => self.rm(VECTOR | P66 | E0F | wide(ty) | 0x7e, from, Rm::Register(to)),
        }
    }
    fn remake(&mut self, number: u32, r: u8, keeps_flags: bool) {
        let d = self.code.remakes[number as usize].inst;
        match d.op {
            NUMBER => self.set_number(d.ty, r, d.imm, keeps_flags),
            TO_X87 => {
                self.push(REMADE + number, 0);
                self.pop(r);
            }
            SAME_BITS => self.same_bits(d.ty, r, d.x),
            LEA => self.rm(WIDE | 0x8d, r, self.address(d.m, NO, NO)),
            _ => self.rm(d.imm, r, self.address(d.m, NO, NO)),
        }
    }
    fn get(&mut self, ty: u8, r: u8, from: Loc, keeps_flags: bool) {
        match from {
            ..IN_SLOT => self.copy(ty, r, from as u8),
            IN_SLOT..REMADE => self.load(ty, r, self.place(from)),
            _ => self.remake(from - REMADE, r, keeps_flags),
        }
    }
    fn transfer(&mut self, to: Operand, from: Operand) {
        self.writes(self.place(to.r));
        let keeps_flags = self.flags != Flags::Unknown;
        if to.r < IN_SLOT {
            let ty = if from.r < IN_SLOT { to.ty } else { from.ty };
            return self.get(ty, to.r as u8, from.r, keeps_flags);
        }
        let (slot, scratch) = (self.place(to.r), self.scratch);
        let by = self
            .code
            .remakes
            .get(from.r.wrapping_sub(REMADE) as usize)
            .map(|it| it.inst);
        match by {
            _ if from.r < IN_SLOT => self.store(to.ty, slot, from.r as u8),
            _ if to.ty == F80 => {
                self.push(from.r, 0);
                self.pop_to_memory(F80, slot);
            }
            Some(by) if by.op == NUMBER => {
                let is_widened = by.ty == I32 && to.ty == I64;
                self.store_number(
                    to.ty,
                    slot,
                    if is_widened {
                        by.imm as u32 as i64
                    } else {
                        by.imm
                    },
                );
            }
            Some(by) if by.ty <= I64 => {
                self.copy(I64, scratch, RAX);
                self.remake(from.r - REMADE, RAX, true);
                self.store(to.ty, slot, RAX);
                self.copy(I64, RAX, scratch);
            }
            _ => {
                self.get(from.ty, scratch, from.r, true);
                self.store(to.ty, slot, scratch);
            }
        }
    }

    /// The last operand, whose number is `i` if it has one.
    fn last(&self, d: &MInst, i: usize) -> Result<Rm, i64> {
        match d.form & (IS_NUMBER | IS_MEMORY) {
            IS_NUMBER => Err(d.imm),
            IS_MEMORY => Ok(self.memory(d)),
            _ => Ok(self.place(self.code.operands_of(d)[i].r)),
        }
    }
    fn what_is_tested(&self, d: &MInst, i: usize) -> (Rm, Result<Rm, i64>) {
        match d.form & FIRST_IS_MEMORY {
            0 => (
                self.place(self.code.operands_of(d)[i].r),
                self.last(d, i + 1),
            ),
            _ => (self.memory(d), self.last(d, i)),
        }
    }
    /// The condition, if the flags tell already.
    fn without_test(&mut self, d: &MInst, i: usize) -> Option<u8> {
        let ((first, last), kind, of) = (self.what_is_tested(d, i), d.x & 7, d.of);
        let is_for_zero =
            (kind == TEST && last == Ok(first)) || (kind == COMPARE && last == Err(0));
        match self.flags {
            Flags::Result(it, ty, is_clean)
                if is_for_zero
                    && (it, ty) == (first, of)
                    && (is_clean || matches!(d.cc & !1, EQUAL | SIGN)) =>
            {
                Some(d.cc)
            }
            // It borrows.
            Flags::Result(it, ty, _)
                if (kind, last, it, ty) == (COMPARE, Err(-1), first, of)
                    && d.cc & !1 == EQUAL
                    && self.counted_down[1] == self.here()
                    && !matches!(it, Rm::Near(_)) =>
            {
                self.out.truncate(self.counted_down[0] as usize);
                self.rooms.pop_if(|it| it[0] >= self.counted_down[0]);
                self.alu_number(5, of, first, 1);
                Some(d.cc - 2)
            }
            known if known == Flags::Test(kind, of, first, last) => Some(d.cc),
            // x < c + 1 is x <= c
            Flags::Test(COMPARE, ty, it, Err(c)) if (kind, ty, it) == (COMPARE, of, first) => {
                match d.cc {
                    12 | 2 if last == Err(c + 1) && c != -1 => {
                        Some(d.cc + if d.cc == 2 { 4 } else { 2 })
                    }
                    15 | 7 if last == Err(c - 1) && c != 0 => {
                        Some(d.cc - if d.cc == 7 { 4 } else { 2 })
                    }
                    _ => None,
                }
            }
            _ => None,
        }
    }
    /// Its operands begin with the number `i`. Returns the condition.
    fn test(&mut self, d: &MInst, i: usize) -> u8 {
        if let Some(cc) = self.without_test(d, i) {
            return cc;
        }
        let ((first, last), kind, of) = (self.what_is_tested(d, i), d.x & 7, d.of);
        self.flags = Flags::Test(kind, of, first, last);
        let (start, signals) = (self.here(), (kind == COMPARE_FLOATS_IN_ORDER) as u8);
        match (kind, first, last) {
            (COMPARE, _, Err(c)) => self.alu_number(7, of, first, c),
            (COMPARE, _, Ok(last)) => self.alu(7, of, first, last),
            (TEST, _, Err(c)) => self.test_number(of, first, c, d.cc),
            (TEST, Rm::Register(r), Ok(other)) | (TEST, other, Ok(Rm::Register(r))) => {
                self.rm(sized(0x85, of), r, other);
            }
            (TEST, ..) => self.alu_number(7, of, first, 0),
            (TEST_BIT, _, Err(c)) => self.rm_number(wide(of) | E0F | 0xba, 4, first, c, 1),
            (TEST_BIT, _, Ok(Rm::Register(r))) => self.rm(wide(of) | E0F | 0xa3, r, first),
            (_, Rm::Register(ST0), Ok(Rm::Register(r))) => {
                self.bytes(&[0xdb, 0xe8 + signals * 8 + (r - ST0)]);
            }
            (_, Rm::Register(first @ ST0..), Ok(Rm::Register(r))) => {
                self.push(first as Loc, 0);
                self.bytes(&[0xdf, 0xe9 + signals * 8 + (r - ST0)]);
            }
            (_, Rm::Register(r), Ok(last)) => {
                let prefix = if of == F64 { P66 } else { 0 };
                self.rm(VECTOR | E0F | prefix | 0x2e | signals as i64, r, last);
            }
            _ => unreachable!(),
        }
        if kind == TEST {
            self.may_be_joined = [start, self.here()];
        }
        d.cc
    }
    fn test_number(&mut self, of: u8, it: Rm, c: i64, cc: u8) {
        debug_assert_eq!(cc & !1, EQUAL);
        let bits = c as u64 & (u64::MAX >> (64 - 8 * MT_SIZE[of as usize]));
        let byte = bits.trailing_zeros() / 8;
        match it {
            _ if bits >> (byte * 8) > 255
                || matches!(it, Rm::Memory(.., offset) if offset > i32::MAX - 8) =>
            {
                self.rm_number(
                    sized(0xf7, of),
                    0,
                    it,
                    c,
                    MT_SIZE[of as usize].min(4) as u32,
                );
            }
            Rm::Memory(base, index, shift, offset) => {
                let it = Rm::Memory(base, index, shift, offset + byte as i32);
                self.rm_number(0xf6, 0, it, c >> (byte * 8), 1);
            }
            Rm::Near(m) => {
                let it = Rm::Near(Address {
                    offset: m.offset + byte as i32,
                    ..m
                });
                self.rm_number(0xf6, 0, it, c >> (byte * 8), 1);
            }
            Rm::Register(RAX) if byte == 0 => self.bytes(&[0xa8, c as u8]),
            _ if byte == 0 => self.rm_number(OF_BYTE | 0xf6, 0, it, c, 1),
            _ => self.rm_number(wide(of) | 0xf7, 0, it, c, 4),
        }
    }

    /// Brings the first operand to the result. Returns the other one.
    fn tie(&mut self, d: &MInst, last: Rm, commutes: bool) -> Rm {
        let all = self.code.operands_of(d);
        let (r, a) = (all[0].r as u8, all[1].r);
        if a == all[0].r {
            return last;
        } else if commutes && Self::uses_register(last, r) {
            if last != Rm::Register(r) {
                self.load(d.ty, r, last);
            }
            return self.place(a);
        }
        self.get(d.ty, r, a, false);
        last
    }
    fn arithmetic(&mut self, d: &MInst) {
        let all = self.code.operands_of(d);
        let (to, a, last, ty) = (self.place(all[0].r), all[1].r, self.last(d, 2), d.ty);
        let r = all[0].r as u8;
        let sets_carry = d.form & SETS_CARRY != 0;
        self.has_carry |= sets_carry;
        let is_elsewhere = a < IN_SLOT && a != all[0].r && !sets_carry;
        match last {
            Err(c) if d.x == 0 && is_elsewhere => {
                self.writes(to);
                return self.rm(wide(ty) | 0x8d, r, Rm::Memory(a as u8, NO, 0, c as i32));
            }
            Ok(Rm::Register(b)) if d.x == 0 && is_elsewhere && b != r => {
                self.writes(to);
                let (base, index) = if a as u8 & 7 == RBP {
                    (b, a as u8)
                } else {
                    (a as u8, b)
                };
                return self.rm(wide(ty) | 0x8d, r, Rm::Memory(base, index, 0, 0));
            }
            Err(c) => {
                if a != all[0].r {
                    self.get(ty, r, a, false);
                }
                let is_narrow = d.x == 4 && c >= 0 && matches!(to, Rm::Register(_));
                match (d.x, c) {
                    (0, 1 | -1) if !sets_carry => {
                        let start = self.here();
                        self.rm(wide(ty) | 0xff, (c < 0) as u8, to);
                        self.may_be_joined = [start, self.here()];
                        if c < 0 {
                            self.counted_down = self.may_be_joined;
                        }
                    }
                    _ => self.alu_number(d.x, if is_narrow { I32 } else { ty }, to, c),
                }
            }
            Ok(last) if d.x == 5 && last == to && a != all[0].r => {
                self.rm(wide(ty) | 0xf7, 3, to);
                self.alu(0, ty, to, self.place(a));
            }
            Ok(last) => {
                let last = self.tie(d, last, !matches!(d.x, 3 | 5));
                self.alu(d.x, ty, to, last);
            }
        }
        self.flags = Flags::Result(to, ty, matches!(d.x, 1 | 4 | 6));
        self.has_carry = sets_carry;
    }
    fn set_if(&mut self, d: &MInst) {
        let r = self.code.operands_of(d)[0].r as u8;
        let ((first, last), to) = (self.what_is_tested(d, 1), Rm::Register(r));
        if d.cc >= EQUAL_FLOATS && d.of == F80 {
            self.test(d, 1);
            self.set_number(I32, r, (d.cc - EQUAL_FLOATS) as i64, true);
            let is_no_number = self.short_jump(Some(PARITY));
            self.rm(
                OF_BYTE | E0F | 0x90 | (EQUAL + d.cc - EQUAL_FLOATS) as i64,
                0,
                to,
            );
            return self.land(is_no_number);
        } else if let (EQUAL_FLOATS.., Rm::Register(a), Ok(last)) = (d.cc, first, last) {
            let (scratch, prefix) = (self.scratch, if d.of == F32 { PF3 } else { PF2 });
            if !self.has_vex {
                self.copy(d.of, scratch, a);
            }
            self.rm3(VECTOR | MERGES | E0F | prefix | 0xc2, scratch, a, last, 1);
            self.out.push((d.cc - EQUAL_FLOATS) * 4);
            self.copy(I32, r, scratch);
            self.alu_number(4, I32, to, 1);
            self.flags = Flags::Unknown;
            return;
        }
        let is_apart =
            !Self::uses_register(first, r) && !last.is_ok_and(|it| Self::uses_register(it, r));
        let known = self.without_test(d, 1);
        let clears_first = is_apart && known.is_none();
        if clears_first {
            self.set_number(I32, r, 0, false);
        }
        let cc = known.unwrap_or_else(|| self.test(d, 1));
        self.rm(OF_BYTE | E0F | 0x90 | cc as i64, 0, to);
        if !clears_first {
            self.rm(opcode_of_load(U8), r, to);
        }
        self.writes(to);
    }
    fn choose(&mut self, d: &MInst) {
        let all = self.code.operands_of(d);
        let (r, mut no, mut yes) = (all[0].r as u8, all[1].r, all[2].r);
        let mut cc = self.test(d, 3);
        if yes == all[0].r || cc == EQUAL_FLOATS && no != all[0].r && no < REMADE {
            (no, yes, cc) = (yes, no, cc ^ 1);
        }
        self.get(d.ty, r, no, true);
        let from = self.place(yes);
        let skips: &[u8] = match cc {
            EQUAL_FLOATS => &[NOT_EQUAL, PARITY],
            UNEQUAL_FLOATS if d.op == CHOOSE => {
                self.rm(wide(d.ty) | E0F | 0x40 | NOT_EQUAL as i64, r, from);
                self.rm(wide(d.ty) | E0F | 0x40 | PARITY as i64, r, from);
                &[]
            }
            UNEQUAL_FLOATS => {
                let is_no_number = self.short_jump(Some(PARITY));
                let are_equal = self.short_jump(Some(EQUAL));
                self.land(is_no_number);
                self.get(d.ty, r, yes, true);
                self.land(are_equal);
                &[]
            }
            _ if d.op == CHOOSE => {
                self.rm(wide(d.ty) | E0F | 0x40 | cc as i64, r, from);
                &[]
            }
            _ => &[cc ^ 1],
        };
        if !skips.is_empty() {
            if d.ty == I32 {
                self.rm(0x89, r, Rm::Register(r));
            }
            let jumps: Vec<usize> = skips.iter().map(|&cc| self.short_jump(Some(cc))).collect();
            self.get(d.ty, r, yes, true);
            jumps.into_iter().for_each(|it| self.land(it));
        }
        self.writes(Rm::Register(r));
    }
    fn divide(&mut self, d: &MInst) {
        let by = self.last(d, 3).expect("is no number");
        let mut done = None;
        if d.form & TRIES_32_BITS != 0 {
            self.copy(I64, RDX, RAX);
            self.alu(1, I64, Rm::Register(RDX), by);
            self.shift(5, I64, Rm::Register(RDX), 32);
            let are_large = self.short_jump(Some(NOT_EQUAL));
            self.rm(0xf7, 6, by);
            done = Some(self.short_jump(None));
            self.land(are_large);
        }
        match (d.x, d.ty) {
            (6, _) => self.set_number(I32, RDX, 0, false),
            (_, I32) => self.bytes(&[0x99]),
            _ => self.bytes(&[0x48, 0x99]),
        }
        self.rm(wide(d.ty) | 0xf7, d.x, by);
        done.into_iter().for_each(|it| self.land(it));
    }
    fn change(&mut self, d: &MInst) {
        let (to, mt) = (self.memory(d), d.ty);
        if d.cc != 0 {
            self.out.push(0xf0);
        }
        match d.x {
            16.. => self.shift(d.x - 16, mt, to, d.imm),
            8.. => self.rm(sized(0xf7, mt), d.x - 8, to),
            _ => match self.last(d, 0) {
                Err(c @ (1 | -1)) if d.x == 0 => self.rm(sized(0xff, mt), (c < 0) as u8, to),
                Err(c) => self.alu_number(d.x, mt, to, c),
                Ok(from) => self.alu(d.x, mt, to, from),
            },
        }
    }
    fn pattern(&mut self, d: &MInst) {
        let (all, patterns) = (
            self.code.operands_of(d),
            self.world.patterns_with(d.imm as u32),
        );
        let it = patterns.at(d.imm as u32);
        let words =
            &self.code.words[(d.imm >> 32) as usize..][..(it.results + it.operands) as usize * 4];
        debug_assert!(
            self.has_vex
                || self.f.flags & (FN_256 | FN_512) != 0
                || all.iter().all(|it| it.ty <= V128)
        );
        let mut places: Vec<Loc> = all.iter().map(|it| it.r).collect();
        if all.first().is_some_and(|it| it.how & TIED != 0) && places[0] != places[1] {
            if all[0].how & COMMUTES != 0 && places[0] == places[2] {
                places[2] = places[1];
            } else {
                self.get(all[0].ty.min(all[1].ty), places[0] as u8, places[1], false);
            }
        }
        let mut near = d.m;
        let bound = words.as_chunks().0.iter().map(|&[head, low, high, more]| {
            let [kind, ty, first, second] = head.to_le_bytes();
            let register = |i: u8| places.get(i as usize).map_or(NO, |&it| it as u8);
            let place = match kind {
                B_REGISTER => self.place(places[first as usize]),
                B_MEMORY => {
                    let m = Address {
                        shift: (more >> 8) as u8,
                        ..Address::at(more as u8, high, low as i32)
                    };
                    self.address(m, register(first), register(second))
                }
                _ => {
                    let value = (low as u64 | (high as u64) << 32) as i64;
                    return Bound {
                        kind,
                        ty,
                        value,
                        ..Bound::default()
                    };
                }
            };
            match place {
                Rm::Register(register) => Bound {
                    kind,
                    ty,
                    register,
                    ..Bound::default()
                },
                Rm::Memory(register, index, shift, offset) => {
                    let (index, scale) = if index == NO {
                        (0, 0)
                    } else {
                        (index, shift + 1)
                    };
                    Bound {
                        kind: B_MEMORY,
                        ty,
                        register,
                        index,
                        scale,
                        value: offset as i64,
                    }
                }
                Rm::Near(m) => {
                    near = m;
                    Bound {
                        kind: B_NEAR,
                        ty,
                        ..Bound::default()
                    }
                }
            }
        });
        let bound: Vec<Bound> = bound.collect();
        let manner = Manner {
            has_vex: self.has_vex,
            scratch_vector: self.scratch,
            scratch_integer: places.get(d.x as usize).map_or(R11, |&it| it as u8),
        };
        let Ok((bytes, distances)) =
            self.encoder
                .encode(patterns, d.imm as u32, &bound, manner, self.f.target)
        else {
            debug_assert!(d.imm as u32 & crate::asm::OF_OPTIMIZER == 0);
            self.is_supported = false;
            return;
        };
        let (start, size) = (self.out.len() as u32, bytes.len() as u32);
        self.out.extend(bytes);
        for &distance_at in distances {
            let at = start + distance_at;
            let more = u32::from_le_bytes(*crate::util::chunk(&self.out, at as usize));
            let behind = (size - distance_at - 4).wrapping_sub(more);
            self.near.push((at, behind, near));
        }
    }

    /// On Windows the stack grows by a page at a time.
    fn touch_stack_down_to(&mut self, lowest: u8, cursor: u8) {
        self.copy(I64, cursor, RSP);
        let again = self.out.len();
        self.alu_number(7, I32, Rm::Memory(cursor, NO, 0, 0), 0);
        self.alu_number(5, I64, Rm::Register(cursor), 4096);
        self.alu(7, I64, Rm::Register(cursor), Rm::Register(lowest));
        self.jump_back(ABOVE, again);
        self.alu_number(7, I32, Rm::Memory(lowest, NO, 0, 0), 0);
    }
    fn push_or_pop(&mut self, opcode: u8, r: u8) {
        self.bytes(&[0x41][..(r >> 3) as usize]);
        self.out.push(opcode | r & 7);
    }
    /// The frame has the same size everywhere.
    fn pushed_and_bytes(&self) -> (Vec<u8>, i32) {
        let (frame, all) = (&self.frame, self.frame.pushed.iter().copied());
        let saves = self.saves | (frame.has_pointer as u64 * one(RBP));
        let pushed: Vec<u8> = all.filter(|&r| saves & one(r) != 0).collect();
        let left_out = (frame.pushed.len() - pushed.len()) as i32;
        (pushed, frame.bytes - frame.bytes_below + left_out * 8)
    }
    /// Returns what Windows is to be told.
    fn set_up_frame(&mut self) -> Vec<u8> {
        let (is_windows, mut steps) = (self.f.target.follows_microsoft(), Vec::new());
        let step = |e: &Self, kind: u8| vec![e.here() as u8, kind];
        let step_with = |e: &Self, [near, far]: [u8; 2], number: i32, unit: i32| {
            let (kind, number, size) = match number / unit {
                units @ ..0x1_0000 => (near, units, 2),
                _ => (far, number, 4),
            };
            [&step(e, kind)[..], &number.to_le_bytes()[..size]].concat()
        };
        let (pushed, bytes) = self.pushed_and_bytes();
        for (i, r) in pushed.into_iter().enumerate() {
            self.push_or_pop(0x50, r);
            steps.push(step(self, PUSH_NONVOL | r << 4));
            if i == 0 && self.frame.has_pointer && !is_windows {
                self.copy(I64, RBP, RSP);
            }
        }
        if bytes >= 4096 && is_windows {
            self.rm(WIDE | 0x8d, R11, Rm::Memory(RSP, NO, 0, -bytes));
            self.touch_stack_down_to(R11, 10);
        }
        if bytes != 0 {
            self.alu_number(5, I64, Rm::Register(RSP), bytes as i64);
            steps.push(match bytes {
                ..=128 => step(self, ALLOC_SMALL | (bytes as u8 / 8 - 1) << 4),
                _ => step_with(self, [ALLOC_LARGE, ALLOC_LARGE | 1 << 4], bytes, 8),
            });
        }
        let mut pointer = 0;
        if self.frame.moves_stack_pointer && is_windows {
            self.rm(
                WIDE | 0x8d,
                RBP,
                Rm::Memory(RSP, NO, 0, self.frame.place_of_pointer),
            );
            steps.push(step(self, SET_FPREG));
            pointer = RBP | self.frame.place_of_pointer as u8;
        }
        for i in 0..self.frame.saved_vectors.len() {
            let (r, at) = (
                self.frame.saved_vectors[i],
                self.frame.start_of_saves + i as i32 * 16,
            );
            self.store(V128, self.in_frame(at, NO, 0), r);
            let kinds = [SAVE_XMM128, SAVE_XMM128_FAR].map(|it| it | r << 4);
            steps.push(step_with(self, kinds, at, 16));
        }
        self.flags = Flags::Unknown;
        steps.push(vec![1, self.here() as u8, 0, pointer]);
        steps.reverse();
        steps.concat()
    }
    /// The unwinder of Windows reads the epilogue, in which there is no room for padding.
    fn note_way_out(&mut self, start: u32) {
        if !self.f.target.follows_microsoft() {
            self.transfers.push([start, self.here()]);
        }
    }
    fn take_down_frame(&mut self, d: &MInst) {
        if d.form & CLEARS_UPPER_HALVES != 0 {
            self.bytes(&[0xc5, 0xf8, 0x77]);
        }
        if !self.has_frame {
            return;
        }
        for i in 0..self.frame.saved_vectors.len() {
            let from = self.in_frame(self.frame.start_of_saves + i as i32 * 16, NO, 0);
            self.load(V128, self.frame.saved_vectors[i], from);
        }
        let (pushed, bytes) = self.pushed_and_bytes();
        if self.frame.moves_stack_pointer {
            self.rm(WIDE | 0x8d, RSP, self.in_frame(self.frame.bytes, NO, 0));
        } else if bytes == 128 && self.f.target.follows_microsoft() {
            // The unwinder knows this form only.
            self.rm_number(WIDE | 0x81, 0, Rm::Register(RSP), 128, 4);
        } else if bytes != 0 {
            self.alu_number(0, I64, Rm::Register(RSP), bytes as i64);
        }
        (pushed.into_iter().rev()).for_each(|r| self.push_or_pop(0x58, r));
    }
    fn go_to_function(&mut self, d: &MInst, [directly, through_word]: [u8; 2]) {
        if d.form & THROUGH_WORD_WITH_CODE != 0 {
            self.bytes(&[0xff, through_word]);
            self.calls
                .push((self.here(), d.imm as u32, T_WORD_WITH_CODE));
        } else {
            self.out.push(directly);
            self.calls.push((self.here(), d.imm as u32, T_CODE));
        }
        self.number(0, 4);
    }

    fn note_room(&mut self, d: &MInst, start: u32) {
        const MOST_PREFIXES: usize = 5;
        let bytes = &self.out[start as usize..];
        let is_prefix = |it: &&u8| matches!(**it, 0x40..0x50 | 0x66 | 0xf2 | 0xf3);
        let prefixes = bytes.iter().take_while(is_prefix).count();
        let is_plain = match (d.op, &bytes[prefixes..]) {
            (_, []) | (PATTERN, [0x0f, 0x1e | 0x80..0x90, ..]) => false,
            (PATTERN, [0x0f | 0xc4 | 0xc5, ..]) => !self.code.has_assembly,
            (op, _) => op < CALL_TO,
        };
        let room = MOST_PREFIXES
            .saturating_sub(prefixes)
            .min(15usize.saturating_sub(bytes.len()));
        if is_plain && room != 0 {
            self.rooms.push([start, room as u32]);
        }
    }
    fn inst(&mut self, d: &MInst) {
        let (all, ty) = (self.code.operands_of(d), d.ty);
        let register = |i: usize| all[i].r as u8;
        if self.occupied != 0 && needs_x87(d) {
            self.free_x87_but_for(
                all.iter()
                    .filter(|_| d.op == RETURN)
                    .fold(0, |all, it| all | one(it.r as u8)),
            );
        }
        if let Some(known) = self.known {
            if matches!(d.op, MOVE | NUMBER) && self.code.what_is_set_by(d) == Some(known) {
                return;
            }
            let is_lost = !matches!(
                d.op,
                LABEL | COPIES | MOVE | NUMBER | LEA | READ | WRITE | ALU | CHANGE | SHIFT
            );
            if is_lost
                || (d.op != COPIES && all.iter().any(|it| it.how & DEF != 0 && it.r == known.0))
            {
                self.known = None;
            }
        }
        match d.op {
            LABEL | COPIES | ENTER | JUMP | END => {}
            MOVE => self.transfer(all[0], all[1]),
            EXCHANGE => {
                self.flags = Flags::Unknown;
                self.rm(WIDE | 0x87, register(0), Rm::Register(register(1)));
            }
            NUMBER => {
                self.writes(Rm::Register(register(0)));
                self.set_number(ty, register(0), d.imm, self.flags != Flags::Unknown);
            }
            LEA => {
                let (r, from) = (register(0), self.memory(d));
                match from {
                    Rm::Memory(base, index, 0, 0) if base == r && index != NO => {
                        self.alu(0, ty, Rm::Register(r), Rm::Register(index));
                        self.flags = Flags::Result(Rm::Register(r), ty, false);
                    }
                    Rm::Memory(base, NO, _, 0) => self.copy(ty, r, base),
                    _ => self.rm(wide(ty) | 0x8d, r, from),
                }
                if !matches!(self.flags, Flags::Result(..))
                    || !matches!(from, Rm::Memory(b, i, 0, 0) if b == r && i != NO)
                {
                    self.writes(Rm::Register(r));
                }
            }
            READ => {
                let r = register(0);
                let from = if d.form & IS_MEMORY != 0 {
                    self.memory(d)
                } else {
                    self.place(all[1].r)
                };
                let mut third = r | XMM0;
                match from {
                    Rm::Register(from) if from >= XMM0 && (self.has_vex || from == r) => {
                        third = from
                    }
                    Rm::Register(same) if same == r && d.imm & MAY_KEEP_UPPER_HALF != 0 => {
                        self.rm(0x89, r, from)
                    }
                    _ if d.imm & WAITS == 0 || Self::uses_register(from, r) && r < XMM0 => {}
                    _ if r >= XMM0 => self.same_bits(F32, r, 0),
                    _ => self.set_number(I32, r, 0, false),
                }
                self.rm3(d.imm, r, third, from, (d.imm & WITH_BYTE != 0) as u32);
                if d.imm & WITH_BYTE != 0 {
                    self.out.push((d.imm >> 24) as u8);
                }
                match d.imm & (VECTOR | E0F | 0xf8) == E0F | 0xb8 && d.imm as u8 <= 0xbd {
                    true => self.flags = Flags::Unknown,
                    false => self.writes(Rm::Register(r)),
                }
            }
            WRITE => {
                let to = self.memory(d);
                match d.form & IS_NUMBER {
                    0 => self.store(ty, to, register(0)),
                    _ => self.store_number(if ty > I64 { ty - 2 } else { ty }, to, d.imm),
                }
                self.writes(to);
            }
            ALU => self.arithmetic(d),
            SET_IF => self.set_if(d),
            CHOOSE | CHOOSE_FLOAT => self.choose(d),
            FLOAT => {
                let (r, mut last) = (register(0), self.last(d, 2).expect("is no number"));
                if !self.has_vex {
                    last = self.tie(d, last, all[0].how & COMMUTES != 0);
                }
                self.rm3(d.imm, r, register(1) | XMM0, last, 0);
                self.writes(Rm::Register(r));
            }
            SAME_BITS => {
                self.same_bits(ty, register(0), d.x);
                self.writes(Rm::Register(register(0)));
            }
            TO_GENERAL => {
                match self.place(all[1].r) {
                    Rm::Register(from) if d.x == 0 => self.copy(ty, register(0), from),
                    Rm::Register(from) => {
                        let to = Rm::Register(register(0));
                        self.rm_number(VECTOR | P66 | E3A | WIDE | 0x16, from, to, 1, 1);
                    }
                    from => self.load(ty, register(0), from),
                }
                self.writes(Rm::Register(register(0)));
            }
            TO_X87 | FROM_X87 | TWO_ON_X87 | ONE_ON_X87 => {
                match d.op {
                    TO_X87 => self.to_x87(d),
                    FROM_X87 => self.from_x87(d),
                    TWO_ON_X87 => self.two_on_x87(d),
                    _ if all[0].r == all[1].r && register(0) == ST0 => self.bytes(&[0xd9, d.x]),
                    _ => {
                        self.push(all[1].r, 0);
                        self.bytes(&[0xd9, d.x]);
                        self.pop(register(0));
                    }
                }
                self.writes(self.place(all[0].r));
                self.writes(self.memory(d));
            }
            FETCH => self.rm(E0F | 0x18, 1, self.memory(d)),
            BRANCH => unreachable!(),
            _ => {
                self.other(d);
                let shifts_right = d.op == SHIFT && matches!(d.x, 5 | 7);
                self.flags = match shifts_right && d.form & IS_NUMBER != 0 && d.imm != 0 {
                    true => Flags::Result(self.place(all[0].r), ty, false),
                    false => Flags::Unknown,
                };
            }
        }
    }
    /// And the successor at which it holds.
    fn learned_from(&self, branch: &MInst) -> Option<(Holds, usize)> {
        let all = self.code.operands_of(branch);
        let first = all
            .first()
            .filter(|it| branch.form & TELLS_ALL != 0 && it.r < IN_SLOT)?
            .r;
        let number = match (branch.x & 7, self.last(branch, 1)) {
            (TEST, Ok(Rm::Register(r))) if r as Loc == first => 0,
            (COMPARE, Err(c)) => {
                if branch.of == I32 {
                    c as u32 as i64
                } else {
                    c
                }
            }
            _ => return None,
        };
        (branch.cc & !1 == EQUAL).then_some(((first, number), (branch.cc & 1) as usize))
    }
    /// What leaves nothing of use in the flags.
    fn other(&mut self, d: &MInst) {
        let (all, ty) = (self.code.operands_of(d), d.ty);
        let register = |i: usize| all[i].r as u8;
        let bring = |e: &mut Self| {
            if all[0].r != all[1].r {
                e.get(
                    all[0].ty.min(all[1].ty.max(ty)),
                    all[0].r as u8,
                    all[1].r,
                    true,
                );
            }
            e.place(all[0].r)
        };
        match d.op {
            CHANGE => self.change(d),
            MULTIPLY => {
                let last = self.tie(d, self.last(d, 2).expect("is no number"), true);
                self.rm(wide(ty) | E0F | 0xaf, register(0), last);
            }
            MULTIPLY_BY => {
                let from = if d.form & IS_MEMORY != 0 {
                    self.memory(d)
                } else {
                    self.place(all[1].r)
                };
                match fits_byte(d.imm) {
                    true => self.rm_number(wide(ty) | 0x6b, register(0), from, d.imm, 1),
                    false => self.rm_number(wide(ty) | 0x69, register(0), from, d.imm, 4),
                }
            }
            MULTIPLY_WIDE => self.rm(wide(ty) | 0xf7, d.x, self.place(all[3].r)),
            DIVIDE => self.divide(d),
            SHIFT => match (d.form & IS_NUMBER, d.x, d.imm) {
                (0, ..) => {
                    let to = bring(self);
                    self.rm(wide(ty) | 0xd3, d.x, to);
                }
                (_, 4, 1..=3) if all[1].r < IN_SLOT && all[0].r != all[1].r => {
                    let from = match d.imm {
                        1 => Rm::Memory(register(1), register(1), 0, 0),
                        by => Rm::Memory(NO, register(1), by as u8, 0),
                    };
                    self.rm(wide(ty) | 0x8d, register(0), from);
                }
                (_, 1, by)
                    if self.f.features & BMI2 != 0 && all[0].r != all[1].r && all[1].r < REMADE =>
                {
                    self.rm3(
                        VECTOR | PF2 | E3A | wide(ty) | 0xf0,
                        register(0),
                        0,
                        self.place(all[1].r),
                        1,
                    );
                    self.out.push(by as u8);
                }
                (_, 4, 1) if all[0].r < IN_SLOT => {
                    let to = bring(self);
                    self.alu(0, ty, to, to);
                }
                (_, code, by) => {
                    let (to, rest) = (bring(self), if ty == I64 { 64 } else { 32 } - by);
                    match code == 1 && rest == 1 {
                        true => self.shift(0, ty, to, 1),
                        false => self.shift(code, ty, to, by),
                    }
                }
            },
            SHIFT_TWO => {
                let to = bring(self);
                self.rm_number(wide(ty) | E0F | 0xa4, register(2), to, d.imm, 1);
            }
            UNARY => {
                let to = bring(self);
                self.rm(wide(ty) | 0xf7, d.x, to);
            }
            SWAP_BYTES => {
                let (to, r) = (bring(self), register(0));
                if d.x == U16 {
                    self.rm_number(P66 | 0xc1, 0, to, 8, 1);
                    self.rm(opcode_of_load(U16), r, to);
                } else {
                    let rex = ((ty == I64) as u8) << 3 | r >> 3;
                    self.bytes(&[0x40 | rex][..(rex != 0) as usize]);
                    self.bytes(&[0x0f, 0xc8 | r & 7]);
                }
            }
            THREE => {
                let last = self.last(d, 2).expect("is no number");
                self.rm3(d.imm, register(0), register(1), last, 0);
            }
            WITH_CARRY => {
                let adds = all[0].how & TIED != 0;
                self.flags = Flags::Unknown;
                self.test(d, 1 + adds as usize);
                if adds {
                    let to = bring(self);
                    self.alu_number(d.x >> 4, ty, to, -((d.x >> 3 & 1) as i64));
                } else {
                    self.alu(3, ty, Rm::Register(register(0)), Rm::Register(register(0)));
                }
            }
            CALL_TO => {
                if d.form & CLEARS_UPPER_HALVES != 0 {
                    self.bytes(&[0xc5, 0xf8, 0x77]);
                }
                if !self.has_frame {
                    self.push_or_pop(0x50, RBP);
                    if self.frame.has_pointer {
                        self.copy(I64, RBP, RSP);
                    }
                }
                let start = self.here();
                match self.last(d, d.x as usize) {
                    Err(_) => self.go_to_function(d, [0xe8, 0x15]),
                    Ok(callee) => self.rm(0xff, 2, callee),
                }
                self.transfers.push([start, self.here()]);
                if self.f.flags & FN_ENTRY_POINT != 0 && self.f.target.follows_microsoft() {
                    // Handlers do not count once the epilogue has begun.
                    self.out.push(0x90);
                }
            }
            LEAVE_BY_CALL => {
                for (at, mt) in pieces_to_copy(d.m.symbol..d.m.offset as u32) {
                    self.load(mt, R10, Rm::Memory(RSP, NO, 0, at));
                    let to = self.in_frame(self.frame_record() + 16 + at, NO, 0);
                    self.store(mt, to, R10);
                }
                self.take_down_frame(d);
                let start = self.here();
                match d.form & IS_NUMBER {
                    // The unwinder of Windows takes REX.W for the mark of a jump that leaves the function.
                    0 => self.rm(WIDE | 0xff, 4, Rm::Register(R11)),
                    _ => self.go_to_function(d, [0xe9, 0x25]),
                }
                self.note_way_out(start);
            }
            JUMP_TO => {
                let start = self.here();
                self.rm(0xff, 4, self.last(d, 0).expect("is no number"));
                self.transfers.push([start, self.here()]);
            }
            RETURN => {
                if d.x != 0 {
                    self.copy(I64, XMM0, RAX);
                    self.rm_number(
                        VECTOR | MERGES | P66 | E3A | WIDE | 0x22,
                        XMM0,
                        Rm::Register(RDX),
                        1,
                        1,
                    );
                }
                self.take_down_frame(d);
                self.out.push(0xc3);
                self.note_way_out(self.here() - 1);
            }
            TRAP_HERE => self.bytes(&[0x0f, 0x0b]),
            ATOMICALLY => {
                let (to, r) = (bring(self), register(0));
                if d.x == SUB {
                    self.rm(WIDE | 0xf7, 3, to);
                }
                match d.x {
                    NOP => self.rm(sized(0x87, ty), r, self.memory(d)),
                    _ => {
                        self.out.push(0xf0);
                        self.rm(sized(E0F | 0xc1, ty), r, self.memory(d));
                    }
                }
            }
            COMPARE_EXCHANGE => {
                self.out.push(0xf0);
                self.rm(sized(E0F | 0xb1, ty), register(2), self.memory(d));
            }
            LOOP_TO_CHANGE => {
                let (at, new) = (self.memory(d), register(1));
                self.load(ty, RAX, at);
                let again = self.out.len();
                self.copy(I64, new, RAX);
                self.alu(d.x, I64, Rm::Register(new), Rm::Register(register(2)));
                self.out.push(0xf0);
                self.rm(sized(E0F | 0xb1, ty), new, at);
                self.jump_back(NOT_EQUAL, again);
            }
            BARRIER => match d.x {
                0 => {}
                1 => self.bytes(&[
                    0xf0,
                    0x83,
                    0x4c,
                    0x24,
                    0xc0 * !self.f.target.follows_microsoft() as u8,
                    0,
                ]),
                2 => drop(bring(self)),
                _ => self.bytes(&[0xc5, 0xf8, 0x77]),
            },
            ALLOCATE => {
                let (to, r) = (bring(self), register(0));
                if let Some(cursor) = all.get(2) {
                    self.rm(WIDE | 0xf7, 3, to);
                    self.alu(0, I64, to, Rm::Register(RSP));
                    self.touch_stack_down_to(r, cursor.r as u8);
                    self.copy(I64, RSP, r);
                } else {
                    self.alu(5, I64, Rm::Register(RSP), Rm::Register(r));
                }
                self.rm(WIDE | 0x8d, r, Rm::Memory(RSP, NO, 0, self.frame.arguments));
            }
            SAVE_STACK => self.rm(
                WIDE | 0x8d,
                register(0),
                Rm::Memory(RSP, NO, 0, self.frame.arguments),
            ),
            RESTORE_STACK => self.rm(
                WIDE | 0x8d,
                RSP,
                Rm::Memory(register(0), NO, 0, -self.frame.arguments),
            ),
            PATTERN => self.pattern(d),
            _ => unreachable!("{}", d.op),
        }
    }
}

fn needs_x87(d: &MInst) -> bool {
    matches!(d.op, CALL_TO | LEAVE_BY_CALL | RETURN)
        || (d.op == PATTERN && d.form & MAY_USE_X87 != 0)
}
fn occupied_behind(code: &Code, d: &MInst, ahead: u64) -> u64 {
    let results = code
        .operands_of(d)
        .iter()
        .filter(|it| it.how & DEF != 0 && it.ty == F80 && it.r < IN_SLOT);
    results.fold(if needs_x87(d) { 0 } else { ahead }, |all, it| {
        all | one(it.r as u8)
    })
}
/// At the start of each block.
fn find_what_is_occupied(code: &Code, order: &[B]) -> Vec<u64> {
    let (mut all, mut has_changed) = (vec![0; code.blocks.len()], true);
    while core::mem::take(&mut has_changed) {
        for &b in order {
            let left = code
                .insts_of(b)
                .iter()
                .fold(all[b as usize], |ahead, d| occupied_behind(code, d, ahead));
            for &to in &code.blocks[b as usize].succs {
                has_changed |= left & !all[to as usize] != 0;
                all[to as usize] |= left;
            }
        }
    }
    all
}

/// Instructions without VEX are slow while the upper halves of the registers for vectors are in use.
fn clear_upper_halves(f: &Func, code: &mut Code) {
    let has_assembly = code.has_assembly && f.flags & (FN_256 | FN_512) != 0;
    let leaves = |d: &MInst| matches!(d.op, CALL_TO | LEAVE_BY_CALL | RETURN);
    let behind = |code: &Code, d: &MInst, are_used: bool| {
        (are_used && !(leaves(d) && d.form & CLEARS_UPPER_HALVES != 0))
            || (has_assembly && d.op == PATTERN)
            || code.operands_of(d).iter().any(|it| it.ty > V128)
    };
    let has_vex = |code: &Code, b: B| f.features & AVX != 0 || code.blocks[b as usize].has_avx2;
    let mut at_start = vec![false; code.blocks.len()];
    let mut has_changed =
        has_assembly || code.registers.iter().any(|it| matches!(it.ty, V256 | V512));
    let are_never_used = !has_changed;
    while core::mem::take(&mut has_changed) {
        for b in 0..code.blocks.len() as B {
            let all = code.insts_of(b).iter();
            if all.fold(at_start[b as usize], |ahead, d| behind(code, d, ahead)) {
                for &to in code.blocks[b as usize]
                    .succs
                    .iter()
                    .filter(|&&to| has_vex(code, to))
                {
                    has_changed |= !core::mem::replace(&mut at_start[to as usize], true);
                }
            }
        }
    }
    for b in 0..code.blocks.len() as B {
        let (it, mut are_used) = (&code.blocks[b as usize], at_start[b as usize]);
        let (first, end) = (it.first as usize, it.end as usize);
        for i in first..end {
            let d = code.insts[i];
            if leaves(&d) && !are_used {
                code.insts[i].form &= !CLEARS_UPPER_HALVES;
            }
            are_used = !are_never_used && behind(code, &d, are_used);
        }
        if are_used
            && code.insts[end - 1].op == JUMP
            && !has_vex(code, it.succs[0])
            && has_vex(code, b)
            && !(has_assembly || code.hands_on_wide_vectors)
        {
            let start = code.insts.len() as u32;
            code.insts.extend_from_within(first..end - 1);
            code.insts
                .extend([MInst::new(BARRIER, VOID, 3, 0), code.insts[end - 1]]);
            let it = &mut code.blocks[b as usize];
            (it.first, it.end) = (start, code.insts.len() as u32);
        }
    }
}

/// A jump at the end of a block. The condition is `ALWAYS` if it has none.
#[derive(Copy, Clone)]
struct Jump {
    cc: u8,
    to: B,
    is_near: bool,
}
const ALWAYS: u8 = 32;

impl Jump {
    fn size(self) -> u32 {
        if !self.is_near {
            2
        } else {
            5 + (self.cc != ALWAYS) as u32
        }
    }
}

/// A part of a block.
#[derive(Default)]
struct Placed {
    bytes: [u32; 2],
    jump: Option<Jump>,
    /// How many of the bytes belong to a jump with which it begins, if that is to stay clear of the ends of lines.
    kept_clear: Option<u32>,
    /// If it begins a loop: the number of parts up to its end, or zero if there is another in it.
    parts_of_loop: Option<usize>,
    /// The size of a gap behind it in which nothing has to run.
    room: u32,
    at: u32,
}

/// The unit of the cache of decoded instructions. Skylake and its kin keep none that has a jump at its end.
const LINE: u32 = 32;

impl Placed {
    fn size(&self) -> u32 {
        self.bytes[1] - self.bytes[0] + self.jump.map_or(0, Jump::size)
    }
    fn start_from(&self, at: u32) -> u32 {
        let size = self
            .kept_clear
            .map_or(0, |it| it + self.jump.map_or(0, Jump::size));
        if at % LINE + size >= LINE && size != 0 {
            at.next_multiple_of(LINE)
        } else {
            at
        }
    }
}

/// Returns where the last one starts.
fn move_gap_ahead(parts: &mut [Placed]) -> u32 {
    let last = parts.len() - 1;
    let end_of = |it: &Placed| it.at + it.size();
    for first in (last.saturating_sub(3).max(1)..last).rev() {
        let (ahead, those) = parts.split_at_mut(first);
        if those[0].parts_of_loop.is_some() {
            break;
        }
        let (end, room) = (end_of(&ahead[first - 1]), ahead[first - 1].room);
        let fits = |&start: &u32| {
            let mut at = start;
            those
                .iter()
                .zip([0].into_iter().chain(those.iter().map(|it| it.room)))
                .all(|(it, room)| {
                    let gap = it.start_from(at) - at;
                    at += gap + it.size();
                    gap <= room
                })
        };
        if let Some(mut at) = (those[0].at + 1..=end + room.min(MOST_MOVED)).find(fits) {
            for it in those.iter_mut() {
                it.at = it.start_from(at);
                at = end_of(it);
            }
            return parts[last].at;
        }
    }
    parts[last].start_from(end_of(&parts[last - 1]))
}
const MOST_MOVED: u32 = 24;

fn best_start(parts: &[Placed], at: u32) -> u32 {
    let cost = |&start: &u32| {
        let (mut end, mut gaps) = (start, 0);
        for it in parts {
            gaps += (it.start_from(end) != end) as u32;
            end = it.start_from(end) + it.size();
        }
        let lines = |size: u32| (end - 1) / size - start / size;
        gaps * 40
            + lines(LINE) * 16
            + lines(LINE * 2) * 8
            + (start % 16 != 0) as u32 * 4
            + (start - at).div_ceil(4)
    };
    (at..at + LINE).min_by_key(cost).expect("has some")
}

fn jumps_of(cc: u8, [yes, no]: [B; 2], next: B) -> Vec<Jump> {
    let jump = |cc, to| Jump {
        cc,
        to,
        is_near: false,
    };
    let (mut all, rest) = match cc {
        _ if yes == no => (Vec::new(), yes),
        EQUAL_FLOATS => (vec![jump(NOT_EQUAL, no), jump(PARITY, no)], yes),
        UNEQUAL_FLOATS => (vec![jump(NOT_EQUAL, yes), jump(PARITY, yes)], no),
        _ if yes == next => (vec![jump(cc ^ 1, no)], yes),
        _ => (vec![jump(cc, yes)], no),
    };
    all.extend((rest != next).then(|| jump(ALWAYS, rest)));
    all
}

const LONGEST_NOTHING: u32 = 11;
const NEVER_GOES_ON: u32 = u32::MAX;

/// The last ones between these places, from the end.
fn room_in(rooms: &[[u32; 2]], [start, end]: [u32; 2]) -> impl Iterator<Item = &[u32; 2]> + Clone {
    let those = rooms[..rooms.partition_point(|it| it[0] < end)]
        .iter()
        .rev();
    those.take_while(move |it| it[0] >= start).take(8)
}

/// With prefixes for the last instructions between these places, as far as that saves instructions that do nothing.
fn fill_gap(rooms: &[[u32; 2]], between: [u32; 2], gap: u32, prefixes: &mut Vec<[u32; 2]>) {
    let those = room_in(rooms, between);
    let left = gap.saturating_sub(those.clone().map(|it| it[1]).sum());
    let (mut wanted, first) = (
        gap - left.next_multiple_of(LONGEST_NOTHING).min(gap),
        prefixes.len(),
    );
    if left.div_ceil(LONGEST_NOTHING) == gap.div_ceil(LONGEST_NOTHING) {
        return;
    }
    for &[at, room] in those {
        prefixes.extend((wanted != 0).then_some([at, room.min(wanted)]));
        wanted -= room.min(wanted);
    }
    prefixes[first..].reverse();
}

fn pad(out: &mut Vec<u8>, to: u32) {
    const NOTHING: [&[u8]; LONGEST_NOTHING as usize] = [
        &[0x90],
        &[0x66, 0x90],
        &[0x0f, 0x1f, 0],
        &[0x0f, 0x1f, 0x40, 0],
        &[0x0f, 0x1f, 0x44, 0, 0],
        &[0x66, 0x0f, 0x1f, 0x44, 0, 0],
        &[0x0f, 0x1f, 0x80, 0, 0, 0, 0],
        &[0x0f, 0x1f, 0x84, 0, 0, 0, 0, 0],
        &[0x66, 0x0f, 0x1f, 0x84, 0, 0, 0, 0, 0],
        &[0x66, 0x2e, 0x0f, 0x1f, 0x84, 0, 0, 0, 0, 0],
        &[0x66, 0x66, 0x2e, 0x0f, 0x1f, 0x84, 0, 0, 0, 0, 0],
    ];
    while out.len() < to as usize {
        out.extend(NOTHING[(to as usize - out.len()).min(NOTHING.len()) - 1]);
    }
}

fn frame_of(f: &Func, code: &Code, allocation: &Allocation, variables: &Variables) -> Frame {
    let (is_windows, has_pointer) = (f.target.follows_microsoft(), has_frame_pointer(f));
    let saved = allocation.used & machine(f).saved;
    let is_saved = |r: &u8| saved & one(*r) != 0;
    let mut it = Frame {
        pushed: [RBP]
            .into_iter()
            .filter(|r| has_pointer || is_saved(r))
            .collect(),
        saved_vectors: (XMM0..XMM0 + 16).filter(is_saved).collect(),
        has_pointer,
        moves_stack_pointer: f.flags & FN_ALLOCA != 0,
        ..Frame::default()
    };
    it.pushed
        .extend([15, 14, 13, 12, RSI, RDI, RBX].into_iter().filter(is_saved));
    // What is aligned takes a multiple of its alignment.
    let unit = match it.moves_stack_pointer {
        true => (code.bytes_of_arguments.clamp(64, 1 << 16)).next_power_of_two(),
        false => 16,
    };
    it.arguments = code.bytes_of_arguments.next_multiple_of(unit) as i32;
    it.end_of_slots = it.arguments + allocation.bytes_of_slots as i32;
    it.start_of_saves = it.end_of_slots + variables.bytes as i32;
    it.bytes = it.start_of_saves + it.saved_vectors.len() as i32 * 16;
    if (code.calls || it.bytes != 0 || it.moves_stack_pointer) && it.pushed.len() % 2 == 0 {
        it.bytes += 8;
    }
    it.place_of_pointer = if is_windows {
        it.bytes.min(128) & !15
    } else {
        it.bytes + it.pushed.len() as i32 * 8 - 8
    };
    if !code.calls
        && !it.moves_stack_pointer
        && !is_windows
        && !code.has_assembly
        && f.features & NO_RED_ZONE == 0
    {
        it.bytes_below = it.bytes.min(128);
    }
    it
}

pub(in crate::opt) fn emit(
    f: &Func,
    code: &mut Code,
    allocation: &Allocation,
    world: &World<'_>,
    encoder: &mut Encoder,
) -> Option<Output> {
    let variables = Variables::of(f, code)?;
    clear_upper_halves(f, code);
    let frame = frame_of(f, code, allocation, &variables);
    let (is_windows, machine) = (f.target.follows_microsoft(), machine(f));
    let layout = lay_out(code, &machine, &f.places_of_labels);
    let code = &*code;
    let mut e = Emitter {
        f,
        code,
        world,
        encoder,
        variables,
        frame,
        has_frame: false,
        saves: 0,
        has_vex: false,
        has_avx2: false,
        scratch: machine.scratch_vector,
        out: Vec::with_capacity(code.insts.len() * 4),
        near: Vec::new(),
        calls: Vec::new(),
        transfers: Vec::new(),
        rooms: Vec::new(),
        may_be_joined: [0; 2],
        counted_down: [NONE; 2],
        flags: Flags::Unknown,
        has_carry: false,
        known: None,
        occupied: 0,
        popped: [NONE; 2],
        is_supported: true,
    };
    let occupied = (code.registers.iter().any(|it| it.ty == F80))
        .then(|| find_what_is_occupied(code, &layout.order));
    let (mut placed, mut flags_left) = (
        Vec::new(),
        vec![(Flags::Unknown, [None; 2]); code.blocks.len()],
    );
    let (mut number_of, mut description) = (vec![NONE; code.blocks.len()], Vec::new());
    let may_stumble = f.features & (SHA | GFNI) == 0;
    for (i, &b) in layout.order.iter().enumerate() {
        let (block, start) = (&code.blocks[b as usize], e.here());
        let next = layout.order.get(i + 1).copied().unwrap_or(NONE);
        number_of[b as usize] = placed.len() as u32;
        (e.has_frame, e.saves) = (block.frame & HAS_FRAME != 0, block.saves);
        [e.has_vex, e.has_avx2] = [AVX, AVX2].map(|it| f.features & it != 0 || block.has_avx2);
        (e.flags, e.known) = match block.preds[..] {
            [p] => (
                flags_left[p as usize].0,
                flags_left[p as usize].1[(code.blocks[p as usize].succs[0] != b) as usize],
            ),
            _ => (Flags::Unknown, None),
        };
        e.counted_down = [NONE; 2];
        if block.frame & SETS_UP_FRAME != 0 {
            description = e.set_up_frame();
        }
        let (last, rest) = code.insts_of(b).split_last().expect("has an end");
        if let Some(occupied) = &occupied {
            (e.occupied, e.popped) = (occupied[b as usize], [NONE; 2]);
            for d in rest {
                e.inst(d);
                e.occupied = occupied_behind(code, d, e.occupied);
            }
        } else {
            for d in rest {
                let (start, [_, may_move]) = (e.here(), e.counted_down);
                e.inst(d);
                if start != may_move {
                    e.note_room(d, start);
                }
            }
        }
        if block.frame & TAKES_DOWN_FRAME != 0 {
            e.take_down_frame(last);
            (e.flags, e.known) = (Flags::Unknown, None);
        }
        let jumps = match last.op {
            BRANCH => jumps_of(e.test(last, 0), [block.succs[0], block.succs[1]], next),
            JUMP => jumps_of(0, [block.succs[0]; 2], next),
            END if rest.last().is_some_and(|it| it.op == CALL_TO) || e.here() == 0 => {
                e.bytes(&[0x0f, 0x0b]);
                Vec::new()
            }
            _ => {
                e.inst(last);
                Vec::new()
            }
        };
        if layout.takes_room[b as usize] && jumps.is_empty() && e.here() == start {
            e.bytes(&[0x90]);
        }
        let mut known = [e.known; 2];
        if last.op == BRANCH
            && block.succs[0] != block.succs[1]
            && let Some((it, at)) = e.learned_from(last)
        {
            known[at] = Some(it);
        }
        flags_left[b as usize] = (e.flags, known);
        let (first, end) = (placed.len(), e.here());
        let keeps_clear = may_stumble && block.often >= 0.05 && !block.is_cold;
        let mut part = Placed {
            bytes: [start, end],
            ..Placed::default()
        };
        let joined = if e.may_be_joined[1] == end {
            e.may_be_joined[0].max(start)
        } else {
            end
        };
        let ahead_of_jump = jumps
            .first()
            .map(|it| [if it.cc == ALWAYS { end } else { joined }, end]);
        for [from, to] in e
            .transfers
            .drain(..)
            .chain(ahead_of_jump)
            .filter(|_| keeps_clear)
        {
            placed.push(Placed {
                bytes: [part.bytes[0], from],
                room: room_in(
                    &e.rooms,
                    [part.bytes[0] + part.kept_clear.unwrap_or(0), from],
                )
                .map(|it| it[1])
                .sum(),
                ..part
            });
            part = Placed {
                bytes: [from, end],
                kept_clear: Some(to - from),
                ..Placed::default()
            };
        }
        for (i, jump) in jumps.into_iter().enumerate() {
            if i != 0 {
                placed.push(part);
                part = Placed {
                    bytes: [end; 2],
                    kept_clear: keeps_clear.then_some(0),
                    ..Placed::default()
                };
            }
            part.jump = Some(jump);
        }
        part.room = match part.jump {
            None if last.op == JUMP => room_in(
                &e.rooms,
                [part.bytes[0] + part.kept_clear.unwrap_or(0), end],
            )
            .map(|it| it[1])
            .sum(),
            None if last.op == BRANCH => 0,
            Some(it) if it.cc != ALWAYS => 0,
            _ => NEVER_GOES_ON,
        };
        placed.push(part);
        placed[first].parts_of_loop = layout.is_aligned[b as usize].then_some(0);
    }
    for i in 0..placed.len() {
        if placed[i].parts_of_loop.is_some() {
            let behind = placed[i + 1..]
                .iter()
                .take(48)
                .take_while(|it| it.parts_of_loop.is_none());
            let goes_back = |it: &Placed| {
                it.jump
                    .is_some_and(|it| number_of[it.to as usize] as usize == i)
            };
            let last = [&placed[i]]
                .into_iter()
                .chain(behind)
                .enumerate()
                .filter(|it| goes_back(it.1))
                .last();
            placed[i].parts_of_loop = Some(last.map_or(0, |it| it.0 + 1));
        }
    }
    if !e.is_supported {
        return None;
    }
    let mut has_grown = true;
    while core::mem::take(&mut has_grown) {
        let mut at = 0u32;
        for i in 0..placed.len() {
            at = match placed[i].parts_of_loop {
                None if i != 0 && placed[i].start_from(at) - at > placed[i - 1].room => {
                    move_gap_ahead(&mut placed[..=i])
                }
                None => placed[i].start_from(at),
                Some(0) => at.next_multiple_of(16),
                Some(count) => best_start(&placed[i..i + count], at),
            };
            placed[i].at = at;
            at += placed[i].size();
        }
        for i in 0..placed.len() {
            if let Some(it) = placed[i].jump.filter(|it| !it.is_near) {
                let end = placed[i].at + placed[i].size();
                let is_near =
                    !fits_byte(placed[number_of[it.to as usize] as usize].at as i64 - end as i64);
                placed[i].jump = Some(Jump { is_near, ..it });
                has_grown |= is_near;
            }
        }
    }
    let place_of = |b: B| {
        placed
            .get(number_of[b as usize] as usize)
            .map_or(0, |it| it.at)
    };
    let (mut bytes, mut prefixes) = (Vec::with_capacity(e.out.len() * 5 / 4), Vec::new());
    for (i, it) in placed.iter().enumerate() {
        pad(&mut bytes, it.at);
        let gap = placed
            .get(i + 1)
            .map_or(0, |next| next.at - it.at - it.size());
        let (first, mut from) = (prefixes.len(), it.bytes[0]);
        if gap != 0 && !matches!(it.room, 0 | NEVER_GOES_ON) {
            fill_gap(
                &e.rooms,
                [from + it.kept_clear.unwrap_or(0), it.bytes[1]],
                gap,
                &mut prefixes,
            );
        }
        for &[at, count] in &prefixes[first..] {
            bytes.extend(&e.out[from as usize..at as usize]);
            bytes.resize(bytes.len() + count as usize, 0x2e);
            from = at;
        }
        bytes.extend(&e.out[from as usize..it.bytes[1] as usize]);
        if let Some(jump) = it.jump {
            let distance = place_of(jump.to).wrapping_sub(it.at + it.size());
            match (jump.is_near, jump.cc) {
                (false, ALWAYS) => bytes.extend([0xeb, distance as u8]),
                (false, cc) => bytes.extend([0x70 | cc, distance as u8]),
                (_, ALWAYS) => bytes.push(0xe9),
                (_, cc) => bytes.extend([0x0f, 0x80 | cc]),
            }
            if jump.is_near {
                bytes.extend(distance.to_le_bytes());
            }
        }
    }
    let moved = |at: u32| {
        let it = &placed[placed.partition_point(|it| it.bytes[1] <= at)];
        let ahead = prefixes[..prefixes.partition_point(|it| it[0] <= at)]
            .iter()
            .rev();
        let added: u32 = ahead
            .take_while(|p| p[0] >= it.bytes[0])
            .map(|it| it[1])
            .sum();
        at - it.bytes[0] + it.at + added
    };
    let size_of_code = bytes.len() as u32;
    let label = |number: u32| match layout.block_of_label[number as usize] {
        NONE => size_of_code + number,
        b => place_of(b),
    };
    let mut tables = Vec::new();
    for (_, blocks) in &code.tables {
        bytes.resize(bytes.len().next_multiple_of(4), 0xcc);
        let start = bytes.len() as u32;
        tables.push(start);
        bytes.extend(
            blocks
                .iter()
                .flat_map(|&b| place_of(b).wrapping_sub(start).to_le_bytes()),
        );
    }
    let mut references = Vec::new();
    let calls = e
        .calls
        .iter()
        .map(|&(at, symbol, target)| (at, 0, target, symbol, 0));
    let near = e.near.iter().map(|&(at, behind, m)| {
        let target = match m.at {
            AT_SYMBOL => T_SYMBOL,
            AT_WORD_WITH_ADDRESS => T_WORD_WITH_ADDRESS,
            AT_LITERAL => T_LITERAL,
            other => other | 128,
        };
        (at, behind, target, m.symbol, m.offset)
    });
    for (at, behind, target, symbol, offset) in calls.chain(near) {
        let (offset_in_code, addend) = (
            moved(at),
            offset.wrapping_sub_unsigned(behind.wrapping_add(4)),
        );
        let own = match target {
            T_CODE if symbol == f.symbol => 0,
            _ if target == AT_LABEL | 128 => label(symbol),
            _ if target == AT_TABLE | 128 => tables[symbol as usize],
            _ => {
                let kind = R_NEAR32;
                references.push(Reference {
                    offset: offset_in_code,
                    kind,
                    target,
                    symbol,
                    addend,
                });
                continue;
            }
        };
        let distance = own.wrapping_sub(offset_in_code).wrapping_add_signed(addend);
        *crate::util::chunk_mut(&mut bytes, offset_in_code as usize) = distance.to_le_bytes();
    }
    Some(Output {
        bytes,
        size_of_code,
        alignment: if placed
            .iter()
            .any(|it| it.kept_clear.is_some() || it.parts_of_loop.is_some())
        {
            LINE
        } else {
            16
        },
        references,
        offsets_of_labels: (1..layout.block_of_label.len() as u32).map(label).collect(),
        literals: code.literals(),
        answers: f.answers(),
        prologue: match is_windows && (description.len() > 4 || f.flags & FN_ENTRY_POINT != 0) {
            true => Prologue::X64(description),
            false => Prologue::None,
        },
    })
}
