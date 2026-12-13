//! Writes the code.
use super::pairs::{Access, Joined, join};
use super::*;
use crate::a64::*;
use crate::abi::pieces_to_copy;
use crate::asm::{Bound, Encoder, Manner, OF_OPTIMIZER};
use crate::ir::*;
use crate::opt::alloc::Allocation;
use crate::opt::frame::Variables;
use crate::opt::func::{B, NONE};
use crate::opt::layout::lay_out;
use crate::opt::mir::*;
use crate::opt::{Output, Prologue, World};
use crate::target::System;
use crate::tier::{Reference, Save};
use bun_sort::SortByNumber;

/// From the lowest address: arguments, slots, variables, what is saved, the record and the home of arguments.
#[derive(Default)]
struct Frame {
    saved: Vec<u8>,
    has_record: bool,
    moves_stack_pointer: bool,
    arguments: i32,
    end_of_slots: i32,
    start_of_saves: i32,
    /// Where the record is, or would be if it lay right below the arguments that have come.
    record: i32,
    home: i32,
}

impl Frame {
    fn bytes(&self) -> i32 {
        self.record + 16 + self.home
    }
}

/// What has set the flags, and the registers at which it has looked.
#[derive(Copy, Clone, PartialEq, Default)]
struct Flags {
    words: [u32; 4],
    registers: u64,
}

pub(super) struct Emitter<'a> {
    f: &'a Func,
    pub(super) code: &'a Code,
    world: &'a World<'a>,
    encoder: &'a mut Encoder,
    variables: Variables,
    frame: Frame,
    has_frame: bool,
    saves: u64,
    out: Vec<u32>,
    /// The number of the word, and the symbol with the addend.
    references: Vec<Reference>,
    /// Addresses in this function.
    own: Vec<(u32, Address)>,
    flags: Flags,
    /// The end of the last instruction that has a twin that sets the flags.
    may_set_flags: u32,
    known: Option<Holds>,
    /// In loops.
    changing_slots: Vec<Loc>,
    is_supported: bool,
}

fn is_near(offset: i32, log: u8) -> bool {
    (offset as u32).rotate_right(log as u32) < 1 << 12 || (-256..256).contains(&offset)
}

impl Emitter<'_> {
    fn here(&self) -> u32 {
        self.out.len() as u32
    }
    fn put(&mut self, word: u32) {
        self.out.push(word);
    }
    fn rrr(&mut self, ins: u32, d: u8, n: u8, m: u8) {
        self.out.push(rrr(ins, d, n, m));
    }
    fn number(&mut self, ty: u8, d: u8, v: i64) {
        set_to_number(ty, d, if ty == I32 { v as u32 as i64 } else { v }, |it| {
            self.out.push(it)
        });
    }
    /// Either may be the stack pointer.
    fn add(&mut self, d: u8, n: u8, c: i32) {
        let (size, ins) = (
            c.unsigned_abs(),
            WIDE | if c < 0 { SUB_IMM } else { ADD_IMM },
        );
        if size >= 1 << 24 {
            self.number(I64, X16, c as i64);
            return self.rrr(WIDE | ADD_REG | EXTENDS | UXTX, d, n, X16);
        }
        let (high, low) = (size >> 12, size & 0xfff);
        if high != 0 {
            self.rrr(ins | 1 << 22 | high << 10, d, n, 0);
        }
        if low != 0 || (high == 0 && d != n) {
            self.rrr(ins | low << 10, d, if high != 0 { d } else { n }, 0);
        }
    }
    fn refer(&mut self, kind: u8, target: u8, symbol: u32, addend: i32) {
        self.references.push(Reference {
            offset: self.here(),
            kind,
            target,
            symbol,
            addend,
        });
    }
    fn refer_to(&mut self, kind: u8, m: Address) {
        let target = match m.at {
            AT_SYMBOL => T_SYMBOL,
            AT_WORD_WITH_ADDRESS => T_WORD_WITH_ADDRESS,
            _ => T_LITERAL,
        };
        self.refer(kind, target, m.symbol, m.offset);
    }
    fn page(&mut self, d: u8, m: Address) {
        self.refer_to(R_PAGE21, m);
        self.put(ADRP | d as u32);
    }

    /// From the lowest byte of the frame.
    fn in_frame(&self, offset: i32) -> (u8, i32) {
        match (self.has_frame, self.frame.moves_stack_pointer) {
            (false, _) => (SP, offset - self.frame.bytes()),
            (_, true) => (BASE, offset),
            _ => (SP, offset),
        }
    }
    fn on_stack(&self, m: Address) -> Option<(u8, i32)> {
        Some(match m.at {
            AT_ARGUMENTS => (SP, m.offset),
            AT_FRAME if m.symbol == ESTABLISHER_FRAME as u32 => self.in_frame(self.frame.bytes()),
            AT_FRAME => self.in_frame(self.frame.record + m.offset),
            AT_SLOT => self
                .in_frame(self.frame.end_of_slots + self.variables.place_of(m.symbol) + m.offset),
            _ => return None,
        })
    }
    fn slot(&self, loc: Loc) -> (u8, i32) {
        self.in_frame(self.frame.end_of_slots - (loc - IN_SLOT) as i32)
    }
    fn access(&mut self, ins: u32, log: u8, r: u8, (mut base, mut offset): (u8, i32)) {
        if !is_near(offset, log) {
            let low = if offset.trailing_zeros() >= log as u32 {
                offset & 0xfff
            } else {
                0
            };
            self.add(X16, base, offset - low);
            (base, offset) = (X16, low);
        }
        match (offset as u32).rotate_right(log as u32) {
            scaled @ ..0x1000 => self.rrr(ins | scaled << 10, r, base, 0),
            _ => self.rrr(ins & NOT_SCALED | (offset as u32 & 0x1ff) << 12, r, base, 0),
        }
    }
    fn read_or_write(&mut self, d: &MInst, r: u8, all: &[Operand]) {
        let (ins, register) = (d.imm as u32, |i: u8| all[i as usize].r as u8);
        match d.m.at {
            AT_REGISTERS if d.m.index != NO_OPERAND => {
                let ins = ins & NOT_SCALED | 0x0020_0800 | (d.m.shift as u32) << 12;
                self.rrr(ins, r, register(d.m.base), register(d.m.index));
            }
            AT_REGISTERS => self.access(ins, d.x, r, (register(d.m.base), d.m.offset)),
            AT_SYMBOL => {
                self.refer_to(R_OFFSET_IN_PAGE, d.m);
                self.rrr(ins, r, register(d.m.base), 0);
            }
            AT_LITERAL | AT_WORD_WITH_ADDRESS => {
                let page = if r < V0 { r } else { X16 };
                self.page(page, d.m);
                self.refer_to(R_OFFSET_IN_PAGE, d.m);
                self.rrr(ins, r, page, 0);
            }
            _ => self.access(ins, d.x, r, self.on_stack(d.m).expect("is there")),
        }
    }
    /// If it is nothing but a load or a store at a fixed distance from a register.
    pub(super) fn access_of(&self, d: &MInst) -> Option<Access> {
        let all = self.code.operands_of(d);
        let (ins, log, register, (base, offset), is_of_slot) = match d.op {
            READ | WRITE if d.form & IS_VOLATILE == 0 && d.m.index == NO_OPERAND => {
                let register = if d.form & OF_ZERO != 0 {
                    ZR
                } else {
                    all[0].r as u8
                };
                let place = match d.m.at {
                    AT_REGISTERS => (all[d.m.base as usize].r as u8, d.m.offset),
                    _ => self.on_stack(d.m)?,
                };
                (d.imm as u32, d.x, register, place, false)
            }
            MOVE if all[0].r < IN_SLOT && (IN_SLOT..REMADE).contains(&all[1].r) => {
                let ty = all[1].ty as usize;
                (
                    LOADS[ty],
                    LOG_OF_SIZE[ty],
                    all[0].r as u8,
                    self.slot(all[1].r),
                    true,
                )
            }
            MOVE if all[1].r < IN_SLOT && all[0].r >= IN_SLOT => {
                let ty = all[0].ty as usize;
                (
                    STORES[ty],
                    LOG_OF_SIZE[ty],
                    all[1].r as u8,
                    self.slot(all[0].r),
                    true,
                )
            }
            _ => return None,
        };
        let is_load = all
            .first()
            .is_some_and(|it| it.how & DEF != 0 && it.r < IN_SLOT);
        (register != V31).then_some(Access {
            ins,
            log,
            register,
            base,
            offset,
            is_load,
            is_of_slot,
        })
    }
    /// Of the whole register, which some processors do by renaming it.
    fn copy(&mut self, ty: u8, to: u8, from: u8) {
        match ty {
            _ if to == from => {}
            ..=I64 => self.rrr(WIDE | ORR_REG, to, ZR, from),
            _ => self.rrr(0x4ea0_1c00, to, from, from),
        }
    }
    fn address(&mut self, d: &MInst, r: u8) {
        if d.op == PAGE {
            self.page(r, d.m);
        } else if let Some((base, offset)) = self.on_stack(d.m) {
            self.add(r, base, offset + d.x as i32 * self.frame.arguments);
        } else if d.m.at == AT_SYMBOL {
            self.page(r, d.m);
            self.refer_to(R_OFFSET_IN_PAGE, d.m);
            self.rrr(WIDE | ADD_IMM, r, r, 0);
        } else {
            self.own.push((self.here(), d.m));
            self.put(ADR | r as u32);
        }
    }
    fn get(&mut self, ty: u8, r: u8, from: Loc) {
        match from {
            ..IN_SLOT => self.copy(ty, r, from as u8),
            IN_SLOT..REMADE => self.access(
                LOADS[ty as usize],
                LOG_OF_SIZE[ty as usize],
                r,
                self.slot(from),
            ),
            _ => {
                let d = self.code.remakes[(from - REMADE) as usize].inst;
                match d.op {
                    NUMBER => self.number(d.ty, r, d.imm),
                    WORD => self.rrr(d.imm as u32, r, 0, 0),
                    READ => self.read_or_write(&d, r, &[]),
                    _ => self.address(&d, r),
                }
            }
        }
    }
    fn transfer(&mut self, to: Operand, from: Operand) {
        if to.r < IN_SLOT {
            return self.get(
                if from.r < IN_SLOT { to.ty } else { from.ty },
                to.r as u8,
                from.r,
            );
        }
        let by = self
            .code
            .remakes
            .get(from.r.wrapping_sub(REMADE) as usize)
            .map(|it| it.inst);
        let r = match by {
            _ if from.r < IN_SLOT => from.r as u8,
            Some(by) if by.op == NUMBER && by.imm == 0 => ZR,
            _ => {
                let scratch = if to.ty <= I64 { X16 } else { V31 };
                self.get(from.ty, scratch, from.r);
                scratch
            }
        };
        self.access(
            STORES[to.ty as usize],
            LOG_OF_SIZE[to.ty as usize],
            r,
            self.slot(to.r),
        );
    }

    /// Takes the registers for these fields.
    fn fill(word: u32, fields: u8, operands: &mut core::slice::Iter<'_, Operand>) -> u32 {
        let shifts = [(D, 0), (N, 5), (M, 16), (A, 10)]
            .into_iter()
            .filter(|it| fields & it.0 != 0);
        shifts.fold(word, |word, it| {
            word | (operands.next().expect("has one").r & 31) << it.1
        })
    }
    /// Returns the condition.
    fn test(&mut self, d: &MInst, operands: &[Operand]) -> u8 {
        const ALL_BUT_RESULT: u32 = !(SETS_FLAGS | 31);
        const ALL_BUT_NUMBER: u32 = !(0xfff << 10);
        let described = self.code.words[(d.imm >> 32) as usize..][..d.of as usize * 2]
            .as_chunks()
            .0;
        let (mut new, mut rest) = (Flags::default(), operands.iter());
        for (word, &[bits, fields]) in new.words.iter_mut().zip(described) {
            *word = Self::fill(bits, fields as u8, &mut rest);
        }
        new.registers = operands.iter().fold(0, |all, it| all | one(it.r as u8));
        let ([first, second, ..], [known, more, ..]) = (new.words, self.flags.words);
        let is_with_number = second == 0 && first & 0x7fc0_001f == SUB_IMM | SETS_FLAGS | 31;
        if new == self.flags {
            return d.cc;
        } else if is_with_number && more == 0 && (first ^ known) & ALL_BUT_NUMBER == 0 {
            // x < c + 1 is x <= c
            match (
                d.cc,
                (first >> 10 & 0xfff) as i32 - (known >> 10 & 0xfff) as i32,
            ) {
                (LO, 1) => return HI ^ 1,
                (LT, 1) => return GT ^ 1,
                (HI, -1) => return LO ^ 1,
                (GT, -1) => return LT ^ 1,
                _ => {}
            }
        }
        self.flags = new;
        if self.may_set_flags == self.here() {
            let last = self.out.last_mut().expect("is there");
            let twin = *last
                | if *last & 0x1f00_0000 == 0x1100_0000 || *last & 0x1f00_0000 == 0x0b00_0000 {
                    SETS_FLAGS
                } else {
                    3 << 29
                };
            let is_for_zero = first == rrr(*last & WIDE | SUB_IMM | SETS_FLAGS, ZR, *last as u8, 0);
            let counts_down = *last & !(WIDE | 0x3ff) == SUB_IMM | 1 << 10
                && first
                    == rrr(
                        *last & WIDE | ADD_IMM | SETS_FLAGS | 1 << 10,
                        ZR,
                        *last as u8,
                        0,
                    );
            if second == 0 && is_for_zero && matches!(d.cc & !1, EQ | MI) {
                (*last, self.flags) = (twin, Flags::default());
                return d.cc;
            } else if second == 0 && counts_down && d.cc & !1 == EQ {
                // It has borrowed.
                (*last, self.flags) = (twin, Flags::default());
                return d.cc ^ LO;
            } else if twin & SETS_FLAGS != 0
                && twin | 31 == first
                && new.registers & one(*last as u8 & 31) == 0
            {
                debug_assert_eq!((twin ^ first) & ALL_BUT_RESULT, 0);
                *last = twin;
                self.out.extend(&new.words[1..d.of as usize]);
                return d.cc;
            }
        }
        self.out.extend(&new.words[..d.of as usize]);
        d.cc
    }
    fn tested(&mut self, d: &MInst) {
        let (all, bits) = (self.code.operands_of(d), d.imm as u32);
        let (own, rest) = all.split_at(d.x.count_ones() as usize);
        let cc = self.test(d, rest);
        if bits != 0 {
            return self.put(Self::fill(bits | (cc as u32) << 12, d.x, &mut own.iter()));
        }
        let [r, yes, no] = [0, 1, 2].map(|i| own[i].r as u8);
        let (yes, no, cc) = if r == yes {
            (no, yes, cc ^ 1)
        } else {
            (yes, no, cc)
        };
        self.copy(d.ty, r, no);
        self.put(B_COND | (cc ^ 1) as u32 | 2 << 5);
        self.rrr(0x4ea0_1c00, r, yes, yes);
    }
    pub(super) fn stays_apart(&self, access: &MInst, mark: u8) -> bool {
        match access.op {
            READ | WRITE => access.form >> SHIFT_OF_PARTNERS & mark != 0,
            _ => (self.code.operands_of(access).iter())
                .any(|it| self.changing_slots.binary_search(&it.r).is_ok()),
        }
    }
    pub(super) fn only_computes(&self, pattern: &MInst) -> bool {
        let patterns = self.world.patterns_with(pattern.imm as u32);
        let it = patterns.at(pattern.imm as u32);
        it.effects & (P_STAYS | P_READS | P_WRITES | P_IS_STATEMENT) == 0
            && patterns.clobbered(it) == 0
    }
    fn pattern(&mut self, d: &MInst) {
        let (all, patterns) = (
            self.code.operands_of(d),
            self.world.patterns_with(d.imm as u32),
        );
        let it = patterns.at(d.imm as u32);
        if all.first().is_some_and(|it| it.how & TIED != 0) {
            self.copy(all[0].ty.min(all[1].ty), all[0].r as u8, all[1].r as u8);
        }
        let words =
            &self.code.words[(d.imm >> 32) as usize..][..(it.results + it.operands) as usize * 3];
        let bound = words.as_chunks().0.iter().map(|&[head, low, high]| {
            let [kind, ty, number, _] = head.to_le_bytes();
            match kind {
                B_NUMBER => Bound {
                    kind,
                    ty,
                    value: (low as u64 | (high as u64) << 32) as i64,
                    ..Bound::default()
                },
                _ => Bound {
                    kind,
                    ty,
                    register: all[number as usize].r as u8,
                    ..Bound::default()
                },
            }
        });
        let manner = Manner {
            has_vex: false,
            scratch_vector: V31,
            scratch_integer: X16,
        };
        match self.encoder.encode(
            patterns,
            d.imm as u32,
            &bound.collect::<Vec<Bound>>(),
            manner,
            self.f.target,
        ) {
            Ok((bytes, _)) if bytes.len() % 4 == 0 => {
                self.out
                    .extend(bytes.as_chunks().0.iter().map(|&it| u32::from_le_bytes(it)));
            }
            _ => {
                debug_assert!(d.imm as u32 & OF_OPTIMIZER == 0);
                self.is_supported = false;
            }
        }
    }
    fn loop_to_change(&mut self, d: &MInst) {
        let all = self.code.operands_of(d);
        let ([old, has_failed, address, value], size) =
            ([0, 1, 2, 3].map(|i| all[i].r as u8), (d.x as u32) << 30);
        let (change, top) = (wide(d.ty) | d.imm as u32, self.here());
        self.rrr(LDAXR | size, old, address, 0);
        let new = match all.get(4) {
            Some(new) => {
                self.rrr(change, ZR, old, value);
                self.put(B_COND | NE as u32 | 3 << 5);
                new.r as u8
            }
            None if d.imm == 0 => value,
            None => {
                self.rrr(change, X16, old, value);
                X16
            }
        };
        self.rrr(STLXR | size, new, address, has_failed);
        self.jump_back(CBZ | IF_NOT_ZERO | has_failed as u32, top);
    }
    fn jump_back(&mut self, ins: u32, to: u32) {
        self.put(aimed(ins, self.here() * 4, to * 4).expect("is near"));
    }

    /// On Windows the stack grows by a page at a time.
    fn lower_stack_pointer_by(&mut self, r: u8) {
        const SUBTRACT: u32 = WIDE | SUB_REG | EXTENDS | UXTX;
        if self.f.target.system != System::Windows {
            return self.rrr(SUBTRACT, SP, SP, r);
        }
        self.rrr(SUBTRACT, X16, SP, r);
        let top = self.here();
        self.access(LOADS[I64 as usize], 3, ZR, (SP, 0));
        self.add(SP, SP, -4096);
        self.rrr(SUBTRACT | SETS_FLAGS, ZR, SP, X16);
        self.jump_back(B_COND | HI as u32, top);
        self.add(SP, X16, 0);
        self.access(LOADS[I64 as usize], 3, ZR, (SP, 0));
    }
    fn pair(&mut self, ins: u32, log: u8, [a, b]: [u8; 2], base: u8, offset: i32) {
        self.rrr(
            ins | ((offset >> log) as u32 & 0x7f) << 15 | (b as u32 & 31) << 10,
            a,
            base,
            0,
        );
    }
    /// One or two at a time, from the lowest address, with the distance from it.
    fn saves(&self) -> Vec<(u8, Option<u8>, i32)> {
        let (mut all, mut at) = (Vec::new(), 0);
        // Windows can only be told of neighbours.
        let go_together = |a: &u8, b: &u8| match self.f.target.system {
            System::Windows => a + 1 == *b,
            _ => (*a < V0) == (*b < V0),
        };
        let mut saved = self.frame.saved.clone();
        saved.retain(|&r| self.saves & one(r) != 0);
        for class in saved.chunk_by(go_together) {
            for it in class.chunks(2) {
                all.push((it[0], it.get(1).copied(), at));
                at += it.len() as i32 * 8;
            }
        }
        all.extend(self.frame.has_record.then_some((
            FP,
            Some(LR),
            self.frame.record - self.frame.start_of_saves,
        )));
        all
    }
    /// `moves` is added to the stack pointer, ahead of a store or behind a load.
    fn save_or_restore(&mut self, loads: u32, (r, other, at): (u8, Option<u8>, i32), moves: i32) {
        let single = STORES[if r < V0 { I64 } else { F64 } as usize] | loads;
        let pair = if r < V0 { STP_X } else { STP_D } | loads;
        match (other, moves) {
            (Some(other), 0) => self.pair(pair, 3, [r, other], SP, at),
            (Some(other), ..0) => self.pair(pair | MOVES_BASE_FIRST, 3, [r, other], SP, moves),
            (Some(other), _) => self.pair(pair ^ 3 << 23, 3, [r, other], SP, moves),
            (None, 0) => self.access(single, 3, r, (SP, at)),
            (None, _) => {
                let when = if moves < 0 { 3 } else { 1 };
                self.rrr(
                    single & NOT_SCALED | (moves as u32 & 0x1ff) << 12 | when << 10,
                    r,
                    SP,
                    0,
                );
            }
        }
    }
    /// All of the frame is within reach of the instructions that save registers.
    fn moves_once(&self) -> bool {
        let it = &self.frame;
        it.start_of_saves != 0 && it.bytes() <= 504 && !it.moves_stack_pointer
    }
    /// Returns where the part ends that Windows is told of.
    fn set_up_frame(&mut self) -> u32 {
        let (mut saves, below) = (self.saves(), self.frame.start_of_saves);
        let (above, mut end) = (self.frame.bytes() - self.frame.home - below, 0);
        if self.f.target.system == System::Windows {
            for i in (0..self.frame.home as u8 / 8).step_by(2) {
                self.save_or_restore(
                    0,
                    (i, Some(i + 1), i as i32 * 8),
                    if i == 0 { -64 } else { 0 },
                );
            }
            self.save_or_restore(0, saves.pop().expect("has a record"), -16);
            self.add(SP, SP, 16 - above);
            saves
                .into_iter()
                .for_each(|it| self.save_or_restore(0, it, 0));
            self.add(FP, SP, above - 16);
            end = self.here() * 4;
            // A call touches nothing, so two frames have to stay within a page.
            if below >= 2048 {
                self.number(I64, X16, below as i64);
                self.lower_stack_pointer_by(X16);
            } else {
                self.add(SP, SP, -below);
            }
        } else if self.moves_once() {
            self.add(SP, SP, -below - above);
            saves
                .into_iter()
                .for_each(|it| self.save_or_restore(0, (it.0, it.1, it.2 + below), 0));
            if self.frame.has_record {
                self.add(FP, SP, self.frame.record);
            }
        } else {
            if saves.first().is_none_or(|it| it.2 != 0) {
                self.add(SP, SP, -above);
            }
            for it in saves {
                self.save_or_restore(0, it, if it.2 == 0 { -above } else { 0 });
            }
            if self.frame.has_record {
                self.add(FP, SP, above - 16);
            }
            self.add(SP, SP, -below);
        }
        if self.frame.moves_stack_pointer {
            self.add(BASE, SP, 0);
        }
        self.flags = Flags::default();
        end
    }
    fn take_down_frame(&mut self) {
        if !self.has_frame {
            return;
        }
        let (saves, below) = (self.saves(), self.frame.start_of_saves);
        let above = self.frame.bytes() - below;
        if self.moves_once() {
            saves
                .into_iter()
                .rev()
                .for_each(|it| self.save_or_restore(LOADS_IT, (it.0, it.1, it.2 + below), 0));
            return self.add(SP, SP, below + above);
        } else if self.frame.moves_stack_pointer {
            self.add(SP, FP, below - self.frame.record);
        } else {
            self.add(SP, SP, below);
        }
        for &it in saves.iter().rev() {
            self.save_or_restore(LOADS_IT, it, if it.2 == 0 { above } else { 0 });
        }
        if saves.first().is_none_or(|it| it.2 != 0) {
            self.add(SP, SP, above);
        }
    }
    fn go_to_function(&mut self, d: &MInst, callee: usize) {
        let links = d.op == CALL_TO;
        if d.form == IS_NAMED {
            self.refer(R_BRANCH26, T_CODE, d.imm as u32, 0);
            return self.put(if links { BL } else { B_IMM });
        }
        let mut r = X16;
        if d.form != 0 {
            self.refer(R_PAGE21, T_WORD_WITH_CODE, d.imm as u32, 0);
            self.put(ADRP | r as u32);
            self.refer(R_OFFSET_IN_PAGE, T_WORD_WITH_CODE, d.imm as u32, 0);
            self.rrr(LOADS[I64 as usize], r, r, 0);
        } else {
            r = self.code.operands_of(d)[callee].r as u8;
        }
        self.rrr(if links { BLR } else { BR_REG }, 0, r, 0);
    }

    fn joined(&mut self, it: Joined) {
        let Joined {
            first:
                Access {
                    ins,
                    log,
                    register,
                    base,
                    offset,
                    is_load,
                    ..
                },
            second,
            step,
        } = it;
        let Some(second) = second else {
            let (by, when) = step.map_or((offset, 0), |it| (it.by, 1 + 2 * it.is_ahead as u32));
            return self.rrr(
                ins & NOT_SCALED | (by as u32 & 0x1ff) << 12 | when << 10,
                register,
                base,
                0,
            );
        };
        let kind = match (register >= V0, log) {
            (true, _) => 0x2d00_0000 | (log as u32 - 2) << 30,
            _ if ins == LOADS_TO_64_BITS[I32 as usize] => 0x6900_0000,
            _ => 0x2900_0000 | (log as u32 - 2) << 31,
        } | (is_load as u32 * LOADS_IT);
        match step {
            None => self.pair(kind, log, [register, second], base, offset),
            Some(it) => self.pair(
                kind ^ if it.is_ahead { 1 } else { 3 } << 23,
                log,
                [register, second],
                base,
                it.by,
            ),
        }
    }
    /// And the successor at which it holds.
    fn learned_from(&self, branch: &MInst) -> Option<(Holds, usize)> {
        let first = self
            .code
            .operands_of(branch)
            .first()
            .filter(|_| branch.form & TELLS_ALL != 0)?
            .r;
        if branch.form & WITHOUT_FLAGS != 0 {
            let ins = branch.imm as u32;
            return (ins & 0x7e00_0000 == CBZ).then_some(((first, 0), (ins >> 24 & 1) as usize));
        }
        let word = self.code.words[(branch.imm >> 32) as usize];
        let is_with_number = branch.of == 1 && word & 0x7fc0_001f == SUB_IMM | SETS_FLAGS | 31;
        (is_with_number && branch.cc <= NE)
            .then_some(((first, (word >> 10 & 0xfff) as i64), branch.cc as usize))
    }
    fn forget_about(&mut self, registers: u64) {
        self.known = self.known.filter(|it| registers & one(it.0 as u8) == 0);
        if self.flags.registers & registers != 0 {
            self.flags = Flags::default();
        }
    }
    fn inst(&mut self, d: &MInst) {
        let all = self.code.operands_of(d);
        let register = |i: usize| all[i].r as u8;
        match d.op {
            LABEL | COPIES | ENTER | JUMP => {}
            MOVE | NUMBER if self.known.is_some() && self.known == self.code.what_is_set_by(d) => {
                return;
            }
            MOVE => self.transfer(all[0], all[1]),
            NUMBER => self.number(d.ty, register(0), d.imm),
            WORD if d.imm == 0 => {}
            WORD => {
                let word = Self::fill(d.imm as u32, d.x, &mut all.iter());
                self.put(word);
                if matches!(word & 0x3f00_0000 ^ SETS_FLAGS, ADD_REG | ADD_IMM) {
                    self.flags = Flags::default();
                } else if d.imm >> 32 != 0 {
                    self.put(Self::fill(
                        (d.imm >> 32) as u32,
                        d.of,
                        &mut [all[0]; 2].iter(),
                    ));
                } else if matches!(word & 0x3f80_0000, 0x1100_0000 | 0x0b00_0000 | 0x0b80_0000)
                    || matches!(word & 0x7f00_0000, 0x0a00_0000 | 0x1200_0000)
                        && word & 0x7f80_0000 != 0x1280_0000
                {
                    self.may_set_flags = self.here();
                }
            }
            CHANGE => {
                self.copy(all[0].ty.min(all[1].ty), register(0), register(1));
                if d.imm != 0 {
                    self.put(Self::fill(d.imm as u32 | all[0].r, N, &mut all[2..].iter()));
                }
            }
            TESTED => self.tested(d),
            READ => self.read_or_write(d, register(0), all),
            WRITE => self.read_or_write(
                d,
                if d.form & OF_ZERO == 0 {
                    register(0)
                } else {
                    ZR * (d.ty != VOID) as u8
                },
                all,
            ),
            ADDRESS | PAGE => self.address(d, register(0)),
            COUNT_BITS => {
                self.rrr(
                    wide(d.ty) | wide(d.ty) >> 9 | FMOV_FROM_GPR,
                    V31,
                    register(1),
                    0,
                );
                self.rrr(0x0e20_5800, V31, V31, 0);
                self.rrr(0x0e31_b800, V31, V31, 0);
                self.rrr(FMOV_TO_GPR, register(0), V31, 0);
            }
            CHANGE_SIGN => {
                self.copy(F80, register(0), register(1));
                self.rrr(0x9eae_0000, X16, register(0), 0);
                self.rrr(d.imm as u32, X16, X16, 0);
                self.rrr(0x9eaf_0000, register(0), X16, 0);
            }
            COMPARE_EXCHANGE => {
                self.copy(d.ty, register(0), register(1));
                self.rrr(d.imm as u32, register(3), register(2), register(0));
            }
            RESTORE_STACK => self.add(SP, register(0), -self.frame.arguments),
            JUMP_TO => self.rrr(BR_REG, 0, register(0), 0),
            LEAVE_BY_CALL => {
                for (at, mt) in pieces_to_copy(d.m.symbol..d.m.offset as u32) {
                    let (mt, to) = (mt as usize, self.in_frame(self.frame.record + 16 + at));
                    self.access(LOADS[mt], LOG_OF_SIZE[mt], X17, (SP, at));
                    self.access(STORES[mt], LOG_OF_SIZE[mt], X17, to);
                }
                self.take_down_frame();
                self.go_to_function(d, 0);
            }
            RETURN => {
                self.take_down_frame();
                self.put(RET_LR);
            }
            END => self.put(0xd420_0020),
            _ => {
                match d.op {
                    CALL_TO => {
                        if !self.has_frame {
                            self.save_or_restore(0, (FP, Some(LR), 0), -16);
                            self.add(FP, SP, 0);
                        }
                        self.go_to_function(d, d.x as usize);
                    }
                    LOOP_TO_CHANGE => self.loop_to_change(d),
                    PATTERN => self.pattern(d),
                    _ => {
                        self.lower_stack_pointer_by(register(1));
                        self.add(register(0), SP, self.frame.arguments);
                    }
                }
                (self.flags, self.known) = (Flags::default(), None);
            }
        }
        self.forget_about(written_by(all));
    }
}

pub(super) fn written_by(all: &[Operand]) -> u64 {
    all.iter()
        .filter(|it| it.how & DEF != 0 && it.r < IN_SLOT)
        .fold(0, |all, it| all | one(it.r as u8))
}

/// A jump at the end of a block.
#[derive(Copy, Clone)]
struct Jump {
    ins: u32,
    to: B,
    is_far: bool,
}

fn opposite(ins: u32) -> u32 {
    ins ^ if ins & 0xff00_0000 == B_COND {
        1
    } else {
        IF_NOT_ZERO
    }
}

/// In words.
struct Placed {
    words: [u32; 2],
    jumps: Vec<Jump>,
    is_aligned: bool,
    at: u32,
}

fn jumps_of(ins: u32, [yes, no]: [B; 2], next: B) -> Vec<Jump> {
    let jump = |ins, to| Jump {
        ins,
        to,
        is_far: false,
    };
    let (mut all, rest) = match ins {
        _ if yes == no => (Vec::new(), yes),
        _ if yes == next => (vec![jump(opposite(ins), no)], yes),
        _ => (vec![jump(ins, yes)], no),
    };
    all.extend((rest != next).then(|| jump(B_IMM, rest)));
    all
}

fn frame_of(f: &Func, code: &Code, allocation: &Allocation, variables: &Variables) -> Frame {
    let (is_windows, moves_stack_pointer) =
        (f.target.system == System::Windows, f.flags & FN_ALLOCA != 0);
    let saved = allocation.used & SAVED & !one(FP) | (moves_stack_pointer as u64 * one(BASE));
    let mut it = Frame {
        saved: (0..64).filter(|&r| saved & one(r) != 0).collect(),
        moves_stack_pointer,
        arguments: code.bytes_of_arguments.next_multiple_of(16) as i32,
        home: 64 * (is_windows && f.flags & FN_VARARG != 0) as i32,
        ..Frame::default()
    };
    it.end_of_slots = it.arguments + allocation.bytes_of_slots as i32;
    it.start_of_saves = it.end_of_slots + variables.bytes as i32;
    it.record = it.start_of_saves + (it.saved.len() * 8).next_multiple_of(16) as i32;
    it.has_record = code.calls
        || code.has_assembly
        || f.flags & (FN_ALLOCA | FN_FRAME | FN_ENTRY_POINT) != 0
        || (is_windows && it.record + it.home != 0);
    it.record -= 16 * !it.has_record as i32;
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
    let frame = frame_of(f, code, allocation, &variables);
    // Moves have no register to spare for the address of a slot.
    const MOST_BYTES_UP_TO_END_OF_SLOTS: i32 = 16 << 10;
    if frame.end_of_slots > MOST_BYTES_UP_TO_END_OF_SLOTS {
        return None;
    }
    let layout = lay_out(code, &machine(f, code), &f.places_of_labels);
    let code = &*code;
    let in_loops = (layout.order.iter()).filter(|&&b| code.blocks[b as usize].is_in_loop);
    let moves = (in_loops.flat_map(|&b| code.insts_of(b))).filter(|d| d.op == MOVE);
    let mut changing_slots: Vec<Loc> = moves.map(|d| code.operands_of(d)[0].r).collect();
    changing_slots.retain(|&it| it >= IN_SLOT);
    changing_slots.sort_numbers();
    let mut e = Emitter {
        f,
        code,
        world,
        encoder,
        variables,
        frame,
        has_frame: false,
        saves: 0,
        out: Vec::with_capacity(code.insts.len()),
        references: Vec::new(),
        own: Vec::new(),
        flags: Flags::default(),
        may_set_flags: NONE,
        known: None,
        changing_slots,
        is_supported: true,
    };
    let (mut placed, mut flags_left) = (
        Vec::new(),
        vec![(Flags::default(), [None; 2]); code.blocks.len()],
    );
    let (mut number_of, mut end_of_prologue) = (vec![NONE; code.blocks.len()], 0);
    for (i, &b) in layout.order.iter().enumerate() {
        let (block, start) = (&code.blocks[b as usize], e.here());
        let next = layout.order.get(i + 1).copied().unwrap_or(NONE);
        number_of[b as usize] = i as u32;
        (e.has_frame, e.may_set_flags) =
            (block.frame & HAS_FRAME != 0 && e.frame.bytes() != 0, NONE);
        e.saves = block.saves;
        (e.flags, e.known) = match block.preds[..] {
            [p] => (
                flags_left[p as usize].0,
                flags_left[p as usize].1[(code.blocks[p as usize].succs[0] != b) as usize],
            ),
            _ => (Flags::default(), None),
        };
        if block.frame & SETS_UP_FRAME != 0 && e.has_frame {
            end_of_prologue = e.set_up_frame();
        }
        let (last, rest) = code.insts_of(b).split_last().expect("has an end");
        for (d, it) in rest.iter().zip(join(&e, rest)) {
            match it {
                Ok(it) => {
                    e.joined(it);
                    e.forget_about(it.written());
                }
                Err(true) => e.inst(d),
                Err(false) => {}
            }
        }
        if block.frame & TAKES_DOWN_FRAME != 0 {
            e.take_down_frame();
            e.known = None;
        }
        let (succs, operands) = (&block.succs, code.operands_of(last));
        let jumps = match last.op {
            BRANCH if last.form & WITHOUT_FLAGS != 0 => {
                jumps_of(last.imm as u32 | operands[0].r, [succs[0], succs[1]], next)
            }
            BRANCH if succs[0] == succs[1] => jumps_of(0, [succs[0]; 2], next),
            BRANCH => jumps_of(
                B_COND | e.test(last, operands) as u32,
                [succs[0], succs[1]],
                next,
            ),
            JUMP => jumps_of(0, [succs[0]; 2], next),
            END if last.x == 0
                && rest.last().is_none_or(|it| it.op != CALL_TO)
                && e.here() != 0 =>
            {
                Vec::new()
            }
            _ => {
                e.inst(last);
                Vec::new()
            }
        };
        if layout.takes_room[b as usize] && jumps.is_empty() && e.here() == start {
            e.put(NO_OPERATION);
        }
        let mut known = [e.known; 2];
        if last.op == BRANCH
            && succs[0] != succs[1]
            && let Some((it, at)) = e.learned_from(last)
        {
            known[at] = Some(it);
        }
        flags_left[b as usize] = (e.flags, known);
        placed.push(Placed {
            words: [start, e.here()],
            jumps,
            is_aligned: layout.is_aligned[b as usize],
            at: 0,
        });
    }
    let (mut has_grown, mut end) = (true, 0);
    while core::mem::take(&mut has_grown) {
        end = 0u32;
        for it in &mut placed {
            it.at = if it.is_aligned {
                end.next_multiple_of(4)
            } else {
                end
            };
            end = it.at + it.words[1] - it.words[0]
                + it.jumps.iter().map(|it| 1 + it.is_far as u32).sum::<u32>();
        }
        for i in 0..placed.len() {
            let mut at = placed[i].at + placed[i].words[1] - placed[i].words[0];
            for j in 0..placed[i].jumps.len() {
                let it = placed[i].jumps[j];
                let to = placed[number_of[it.to as usize] as usize].at;
                if !it.is_far && aimed(it.ins, at * 4, to * 4).is_none() {
                    (placed[i].jumps[j].is_far, has_grown) = (true, true);
                }
                at += 1 + it.is_far as u32;
            }
        }
    }
    let place_of = |b: B| {
        placed
            .get(number_of[b as usize] as usize)
            .map_or(0, |it| it.at * 4)
    };
    let mut words = Vec::with_capacity(end as usize);
    for it in &placed {
        words.resize(it.at as usize, NO_OPERATION);
        words.extend(&e.out[it.words[0] as usize..it.words[1] as usize]);
        for jump in &it.jumps {
            words.extend(jump.is_far.then(|| opposite(jump.ins) | 2 << 5));
            let ins = if jump.is_far { B_IMM } else { jump.ins };
            words.push(aimed(ins, words.len() as u32 * 4, place_of(jump.to))?);
        }
    }
    let moved = |at: u32| {
        let it = &placed[placed.partition_point(|it| it.words[1] <= at)];
        at - it.words[0] + it.at
    };
    let size_of_code = words.len() as u32 * 4;
    let label = |number: u32| match layout.block_of_label[number as usize] {
        NONE => size_of_code + number * 4,
        b => place_of(b),
    };
    let mut tables = Vec::new();
    for (_, blocks) in &code.tables {
        let start = words.len() as u32 * 4;
        tables.push(start);
        words.extend(blocks.iter().map(|&b| place_of(b).wrapping_sub(start)));
    }
    for &(at, m) in &e.own {
        let (at, to) = (
            moved(at),
            if m.at == AT_LABEL {
                label(m.symbol)
            } else {
                tables[m.symbol as usize]
            },
        );
        let distance = to.wrapping_sub(at * 4);
        e.is_supported &= distance.wrapping_add(1 << 20) < 1 << 21;
        words[at as usize] |= (distance >> 2 & 0x7_ffff) << 5;
    }
    let mut references = Vec::new();
    for it in &e.references {
        let at = moved(it.offset);
        match it.target == T_CODE && it.symbol == f.symbol {
            true => words[at as usize] = aimed(words[at as usize], at * 4, 0)?,
            false => references.push(Reference {
                offset: at * 4,
                ..*it
            }),
        }
    }
    let first_save = e.frame.start_of_saves - e.frame.record;
    let save = |(&r, offset_from_frame_pointer)| Save {
        register: r as u32,
        offset_from_frame_pointer,
    };
    e.is_supported.then(|| Output {
        bytes: words.iter().flat_map(|it| it.to_le_bytes()).collect(),
        size_of_code: end * 4,
        alignment: 16,
        references,
        offsets_of_labels: (1..layout.block_of_label.len() as u32).map(label).collect(),
        literals: code.literals(),
        answers: f.answers(),
        prologue: match end_of_prologue {
            0 => Prologue::None,
            end => Prologue::Arm64 {
                end,
                saves: e
                    .frame
                    .saved
                    .iter()
                    .zip((first_save..).step_by(8))
                    .map(save)
                    .collect(),
                bytes_of_home: e.frame.home as u8,
            },
        },
    })
}
