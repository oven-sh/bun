//! Chooses the registers. A value may lie in different places at different times.
//!
//! The instruction with the number `i` reads at the position `2 * i` and writes at the next one. Values move ahead of even positions only.
#[cfg(debug_assertions)]
pub(super) mod check;
mod greedy;
mod live;
mod resolve;
mod split;
mod taken;

use super::func::{B, NONE};
use super::mir::*;
use crate::ir::F80;
use core::ops::Range;
use std::collections::BinaryHeap;
use taken::Taken;

type Segment = [u32; 2];

#[derive(Copy, Clone)]
struct Use {
    /// The position at which it has to be there.
    at: u32,
    inst: u32,
    operand: u32,
}

#[derive(Copy, Clone, PartialEq, PartialOrd)]
enum Stage {
    New,
    /// It has had to wait for all others.
    Split,
    /// Splitting it by regions has not made it smaller.
    SplitByBlocks,
    Spill,
    /// It cannot get any shorter.
    Done,
}

/// A part of the life of a set of registers, which is spent in one place.
#[derive(Clone)]
struct Piece {
    set: R,
    segments: Range<u32>,
    uses: Range<u32>,
    loc: Loc,
    weight: f32,
    stage: Stage,
    /// It may only drive out those with a lower one.
    cascade: u32,
    hint: u8,
    is_replaced: bool,
}

/// Registers that are copied to each other and have become one.
#[derive(Clone, Default)]
struct Set {
    ty: u8,
    remade_by: u32,
    /// Where it has to be for an instruction that leaves it there.
    is_read_in: u64,
    pieces: Vec<u32>,
    slot: Option<u32>,
    range: Segment,
}

const NO_REGISTER: u8 = 255;

struct Allocator<'a> {
    code: &'a mut Code,
    machine: &'a Machine,
    /// By instruction.
    block_of: Vec<B>,
    sets: Vec<Set>,
    pieces: Vec<Piece>,
    segments: Vec<Segment>,
    uses: Vec<Use>,
    taken: Taken,
    queue: BinaryHeap<(u32, u32)>,
    cascade: u32,
    used: u64,
    /// By instruction: an operand of those that exclude each other lies in memory, or the result does.
    has_memory: Vec<u8>,
    regions: split::Regions,
    /// By block, unless all are to have the frame: how many up to it are to lack it, and the number of those with it among which it lies.
    borders: Vec<[u32; 2]>,
    /// By that number: how often the frame is set up, and the registers in use.
    stretches: Vec<(f32, u64)>,
    #[cfg(debug_assertions)]
    values: Vec<Operand>,
}

pub(super) struct Allocation {
    pub(super) used: u64,
    pub(super) bytes_of_slots: u32,
    /// The operands as they have been: the values, and the sets.
    #[cfg(debug_assertions)]
    pub(super) names: [Vec<Operand>; 2],
}

impl Allocator<'_> {
    fn segments_of(&self, piece: u32) -> &[Segment] {
        let Range { start, end } = self.pieces[piece as usize].segments;
        &self.segments[start as usize..end as usize]
    }
    fn uses_of(&self, piece: u32) -> &[Use] {
        let Range { start, end } = self.pieces[piece as usize].uses;
        &self.uses[start as usize..end as usize]
    }
    fn block_at(&self, position: u32) -> B {
        self.block_of[position as usize / 2]
    }
    fn range_of(&self, b: B) -> Segment {
        let it = &self.code.blocks[b as usize];
        [it.first * 2, it.end * 2]
    }
    fn often(&self, b: B) -> f32 {
        self.code.blocks[b as usize].often
    }
    fn how(&self, it: &Use) -> u8 {
        self.code.operands[it.operand as usize].how
    }
    /// It is merely moved.
    fn fits_anywhere(&self, it: &Use) -> bool {
        self.how(it) & FIXED != 0 || self.code.insts[it.inst as usize].op == COPIES
    }
    fn stretch_at(&self, position: u32) -> usize {
        (self.borders.get(self.block_at(position) as usize)).map_or(0, |it| it[1] as usize)
    }
    /// How often the frame is set up where the piece lies, and the registers that would have to be saved just for it.
    fn price_for(&self, piece: u32) -> (f32, u64) {
        let (often, used) = self.stretches[self.stretch_at(self.segments_of(piece)[0][0])];
        (often, self.machine.saved & !used)
    }
    fn order_for(&self, set: R) -> &'static [u8] {
        let ty = self.sets[set as usize].ty;
        self.machine.order[!is_general(ty) as usize + (ty == F80) as usize]
    }
}

/// None if there are not enough.
pub(super) fn allocate(code: &mut Code, machine: &Machine) -> Option<Allocation> {
    let mut block_of = vec![NONE; code.insts.len()];
    for (it, b) in code.blocks.iter().zip(0..) {
        block_of[it.first as usize..it.end as usize].fill(b);
    }
    for &(inst, [early, late]) in &code.clobbers {
        code.blocks[block_of[inst as usize] as usize].saves |= (early | late) & machine.saved;
    }
    let mut it = Allocator {
        machine,
        block_of,
        sets: Vec::new(),
        pieces: Vec::new(),
        segments: Vec::new(),
        uses: Vec::new(),
        taken: Taken::new(code.insts.len() * 2),
        queue: BinaryHeap::new(),
        cascade: 1,
        used: 0,
        has_memory: vec![0; code.insts.len()],
        regions: split::Regions::new(code),
        borders: Vec::new(),
        stretches: vec![(1.0, 0)],
        #[cfg(debug_assertions)]
        values: Vec::new(),
        code,
    };
    it.find_pieces();
    #[cfg(debug_assertions)]
    let sets = it.code.operands.clone();
    it.choose()?;
    let bytes_of_slots = it.resolve();
    Some(Allocation {
        used: it.used,
        bytes_of_slots,
        #[cfg(debug_assertions)]
        names: [it.values, sets],
    })
}
