//! Instructions of the processor, at first with as many registers as it takes.
use super::cfg::Graph;
use super::func::{B, NONE};
use crate::ir::*;

/// A virtual register. Zero stands for none.
pub(super) type R = u32;
/// Where a value lies: the number of a register, or one of these.
pub(super) type Loc = u32;
/// With the distance from it to the end of the slots.
pub(super) const IN_SLOT: Loc = 1 << 30;
/// With the number among `remakes`.
pub(super) const REMADE: Loc = 2 << 30;
pub(super) const NOWHERE: Loc = NONE;

// In `how`.
pub(super) const USE: u8 = 1;
pub(super) const DEF: u8 = 2;
/// A result from all operands, an operand from all results.
pub(super) const APART: u8 = 4;
pub(super) const OR_MEMORY: u8 = 8;
/// In the register `fixed`.
pub(super) const FIXED: u8 = 16;
/// Of a result: at best where the next operand is.
pub(super) const TIED: u8 = 32;
/// Or else where the one after it is.
pub(super) const COMMUTES: u8 = 64;
/// Of a result: it may be changed in memory, if the next operand lies there.
pub(super) const IN_PLACE: u8 = 128;

/// A register, and the number in it.
pub(super) type Holds = (Loc, i64);

#[derive(Copy, Clone)]
pub(super) struct Operand {
    /// An `R`, and a `Loc` once registers have been chosen.
    pub(super) r: u32,
    pub(super) how: u8,
    /// Or else not zero for those of an instruction of which only one may lie in memory.
    pub(super) fixed: u8,
    /// In which it is read or written.
    pub(super) ty: u8,
}

pub(super) fn operand(r: R, role: u8, ty: u8) -> Operand {
    Operand {
        r,
        how: role,
        fixed: 0,
        ty,
    }
}
pub(super) fn fixed(r: R, role: u8, register: u8, ty: u8) -> Operand {
    Operand {
        r,
        how: role | FIXED,
        fixed: register,
        ty,
    }
}

// What all processors have. `COPIES`: pairs of a result and an operand, all at once. `MOVE`: in the type of the instruction.
// `NUMBER`: the result is `imm`.
numbered! { NAMES from 0; pub(super) LABEL, COPIES, MOVE, EXCHANGE, NOTHING, JUMP, NUMBER }
pub(super) const FIRST_OWN: u8 = NUMBER + 1;

// To what the displacement is added, apart from the registers. `symbol` tells more.
pub(super) const AT_REGISTERS: u8 = 0;
pub(super) const AT_SLOT: u8 = 1;
/// With a symbol: where they are as long as the stack pointer has not moved.
pub(super) const AT_ARGUMENTS: u8 = 2;
/// Sixteen bytes below the arguments that have come on the stack.
pub(super) const AT_FRAME: u8 = 3;
pub(super) const AT_SYMBOL: u8 = 4;
pub(super) const AT_WORD_WITH_ADDRESS: u8 = 5;
pub(super) const AT_LITERAL: u8 = 6;
pub(super) const AT_LABEL: u8 = 7;
pub(super) const AT_TABLE: u8 = 8;
pub(super) const NO_MEMORY: u8 = 9;
pub(super) const NO_OPERAND: u8 = 255;

#[derive(Copy, Clone, PartialEq)]
pub(super) struct Address {
    pub(super) at: u8,
    /// The numbers of operands.
    pub(super) base: u8,
    pub(super) index: u8,
    pub(super) shift: u8,
    pub(super) symbol: u32,
    pub(super) offset: i32,
}

impl Address {
    pub(super) const NONE: Address = Address::at(NO_MEMORY, 0, 0);
    pub(super) const fn at(at: u8, symbol: u32, offset: i32) -> Address {
        let (base, index, shift) = (NO_OPERAND, NO_OPERAND, 0);
        Address {
            at,
            base,
            index,
            shift,
            symbol,
            offset,
        }
    }
}

#[derive(Copy, Clone)]
pub(super) struct MInst {
    pub(super) op: u8,
    pub(super) ty: u8,
    pub(super) cc: u8,
    pub(super) x: u8,
    pub(super) first: u32,
    pub(super) count: u16,
    /// Which of the operands are numbers or lie in memory.
    pub(super) form: u8,
    /// The type of what is compared.
    pub(super) of: u8,
    pub(super) m: Address,
    pub(super) imm: i64,
}

impl MInst {
    pub(super) fn new(op: u8, ty: u8, x: u8, imm: i64) -> MInst {
        let (cc, first, count, form, of, m) = (0, 0, 0, 0, 0, Address::NONE);
        MInst {
            op,
            ty,
            cc,
            x,
            first,
            count,
            form,
            of,
            m,
            imm,
        }
    }
}

// In `frame` of a block.
pub(super) const HAS_FRAME: u8 = 1;
pub(super) const SETS_UP_FRAME: u8 = 2;
/// Ahead of the jump at the end.
pub(super) const TAKES_DOWN_FRAME: u8 = 4;

#[derive(Default, Clone)]
pub(super) struct MBlock {
    pub(super) first: u32,
    pub(super) end: u32,
    pub(super) succs: Vec<B>,
    pub(super) preds: Vec<B>,
    /// Of each successor.
    pub(super) chances: Vec<f32>,
    pub(super) often: f32,
    pub(super) label: u32,
    pub(super) is_cold: bool,
    pub(super) has_avx2: bool,
    pub(super) is_in_loop: bool,
    pub(super) finds_variables: bool,
    pub(super) uses_variables: bool,
    pub(super) frame: u8,
    /// The registers that are saved in the frame. At first just those that it destroys without naming them.
    pub(super) saves: u64,
    /// Chosen among values by the predecessors.
    pub(super) phis: Vec<R>,
    /// Those of the successor for which it has none.
    #[cfg(debug_assertions)]
    pub(super) undefined: Vec<R>,
}

#[derive(Copy, Clone)]
pub(super) struct Register {
    pub(super) ty: u8,
    /// The number among `remakes`, from 1 on.
    pub(super) remade_by: u32,
}

/// An instruction that computes a value from nothing.
#[derive(Copy, Clone)]
pub(super) struct Remake {
    pub(super) inst: MInst,
    pub(super) at: u32,
    /// It merely reads the value, which others can do as well.
    pub(super) is_read: bool,
}

#[derive(Default)]
pub(super) struct Code {
    pub(super) insts: Vec<MInst>,
    pub(super) operands: Vec<Operand>,
    /// In the order of their instructions.
    pub(super) blocks: Vec<MBlock>,
    pub(super) registers: Vec<Register>,
    /// The instruction, and the registers that it destroys ahead of and after reading its operands.
    pub(super) clobbers: Vec<(u32, [u64; 2])>,
    pub(super) remakes: Vec<Remake>,
    pub(super) literals: Vec<u8>,
    /// The offset and the size of each.
    pub(super) places_of_literals: Vec<[u32; 2]>,
    /// The switch of the function, and the blocks.
    pub(super) tables: Vec<(u32, Vec<B>)>,
    /// What patterns are told about their operands.
    pub(super) words: Vec<u32>,
    pub(super) slots_of_patterns: Vec<u32>,
    /// It may push and call.
    pub(super) has_assembly: bool,
    /// From a block to one that lacks AVX2.
    pub(super) hands_on_wide_vectors: bool,
    pub(super) bytes_of_arguments: u32,
    pub(super) calls: bool,
    pub(super) calls_that_return_twice: Vec<u32>,
}

impl Graph for Code {
    fn count(&self) -> usize {
        self.blocks.len()
    }
    fn succs(&self, b: B) -> &[B] {
        &self.blocks[b as usize].succs
    }
    fn preds(&self, b: B) -> &[B] {
        &self.blocks[b as usize].preds
    }
}

impl Code {
    #[inline(always)]
    pub(super) fn operands_of(&self, d: &MInst) -> &[Operand] {
        &self.operands[d.first as usize..][..d.count as usize]
    }
    pub(super) fn new_register(&mut self, ty: u8) -> R {
        self.registers.push(Register { ty, remade_by: 0 });
        self.registers.len() as R - 1
    }
    pub(super) fn can_be_remade(&mut self, r: R, at: u32, is_read: bool) {
        self.remakes.push(Remake {
            inst: self.insts[at as usize],
            at,
            is_read,
        });
        self.registers[r as usize].remade_by = self.remakes.len() as u32;
    }
    pub(super) fn what_is_set_by(&self, d: &MInst) -> Option<Holds> {
        let all = self.operands_of(d);
        let by = match d.op {
            MOVE => {
                &self
                    .remakes
                    .get(all[1].r.wrapping_sub(REMADE) as usize)?
                    .inst
            }
            _ => d,
        };
        (by.op == NUMBER).then_some((
            all[0].r,
            if by.ty == I32 {
                by.imm as u32 as i64
            } else {
                by.imm
            },
        ))
    }
    pub(super) fn literals(&self) -> Vec<Vec<u8>> {
        let bytes =
            |&[start, size]: &[u32; 2]| self.literals[start as usize..][..size as usize].to_vec();
        self.places_of_literals.iter().map(bytes).collect()
    }
    pub(super) fn literal(&mut self, bytes: &[u8]) -> Address {
        let is_same = |it: &[u32; 2]| self.literals[it[0] as usize..][..it[1] as usize] == *bytes;
        // The linker finds those that are farther apart.
        let first = self.places_of_literals.len().saturating_sub(256);
        let number = self.places_of_literals[first..]
            .iter()
            .position(is_same)
            .map(|it| first + it)
            .unwrap_or_else(|| {
                (self.places_of_literals).push([self.literals.len() as u32, bytes.len() as u32]);
                self.literals.extend(bytes);
                self.places_of_literals.len() - 1
            });
        Address::at(AT_LITERAL, number as u32, 0)
    }
}

pub(super) fn is_general(ty: u8) -> bool {
    ty <= I64
}

/// What the allocator has to know of the processor and the calling convention.
pub(super) struct Machine {
    /// The general registers, those for vectors and those for `F80`, the best first.
    pub(super) order: [&'static [u8]; 3],
    /// By the callee.
    pub(super) saved: u64,
    /// Of what these hold, if they are no general ones.
    pub(super) widest_saved: u8,
    pub(super) scratch_vector: u8,
    /// If there is none, registers can be exchanged.
    pub(super) scratch_integer: Option<u8>,
    pub(super) first_vector: u8,
    pub(super) stack_pointer: u8,
    /// Those that can only be used where there is a frame. None if that is everywhere.
    pub(super) kept_in_frame: Option<u64>,
    pub(super) ops: Ops,
}

/// The processor's own instructions that matter to others.
pub(super) struct Ops {
    pub(super) branch: u8,
    pub(super) computed_jump: u8,
    pub(super) returns: u8,
    pub(super) end: u8,
    pub(super) call: u8,
    pub(super) pattern: u8,
}

pub(super) const fn one(register: u8) -> u64 {
    1 << register
}
