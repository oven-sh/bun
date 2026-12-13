//! In which order the values of a block are computed.
use super::*;
use bun_sort::SortByNumber;
use core::ops::Range;

/// Of a value, in the block that is being worked on.
#[derive(Copy, Clone, Default)]
struct Life {
    /// How often it has yet to be read.
    reads: u32,
    last_reader: u32,
    operands: [u32; 2],
    /// The branch looks at the flags that it sets.
    comes_last: bool,
    /// When it is there, in quarters of cycles.
    time: u32,
    is_counted: bool,
}

/// From values that live on to one that takes the place of another.
const LONGEST_WAY: u32 = 3;
const MOST_TO_CHOOSE_FROM: u32 = 12;
const GRAIN: u32 = 24;
/// Of an instruction for its operands: as long as there are plenty of registers, and if not.
const LONGEST_WAIT: [u32; 2] = [16, 40];

#[derive(Default)]
pub(super) struct Lives {
    of: Vec<Life>,
    /// With the place of the one before.
    readers: Vec<[u32; 2]>,
    read: Vec<V>,
    /// The part of `placed` that is of this block, as far as it has been looked at.
    seen: Range<usize>,
    candidates: Vec<V>,
    /// For integers, and for all else.
    registers_taken: [u32; 2],
    /// By instructions that have had to wait too long.
    delay: u32,
}

impl Lives {
    pub(super) fn new(values: usize) -> Lives {
        Lives {
            of: vec![Life::default(); values],
            ..Lives::default()
        }
    }
}

impl Selector<'_> {
    /// How many registers it takes to compute it now.
    fn effort(&self, v: V, depth: u32) -> u32 {
        let d = self.f.at(v);
        if self.register_of[v as usize] != 0 || !d.floats() || (d.arity() == 0 && d.op != INSN) {
            return 0;
        } else if depth == 0 {
            return 16;
        }
        let efforts = self
            .f
            .operands(v)
            .take(3)
            .map(|it| self.effort(it, depth - 1));
        let (most, next) = efforts.fold((0, 0), |(most, next), it| {
            (it.max(most), it.min(most).max(next))
        });
        most.max(next + 1)
    }
    pub(super) fn sort_by_effort(&self, values: &mut [V]) {
        if values.len() > 1 {
            values.sort_by_number(|&it| self.effort(it, 4));
        }
    }
    /// Of the register in which it lies.
    pub(super) fn owner(&self, mut v: V) -> V {
        loop {
            let d = self.f.at(v);
            match d.op {
                TRUNC | ZEXT | BITCAST if self.is_fused(d.a) => return v,
                TRUNC => {}
                ZEXT if self.is_zeroed(d.a) => {}
                BITCAST if d.ty > I64 && d.ty <= self.f.ty(d.a) => {}
                _ => return v,
            }
            v = d.a;
        }
    }
    pub(super) fn note_reads(&mut self, v: V, operands: &[V]) {
        if operands.is_empty() || self.owner(v) != v {
            return;
        }
        let first = self.lives.read.len() as u32;
        for &operand in operands {
            let operand = self.owner(operand);
            if self.register_of[operand as usize] != 0 {
                self.count(operand, true);
            }
            let it = &mut self.lives;
            let life = &mut it.of[operand as usize];
            it.read.push(operand);
            it.readers.push([v, life.last_reader]);
            (life.reads, life.last_reader) = (life.reads + 1, it.readers.len() as u32);
        }
        self.lives.of[v as usize].operands = [first, self.lives.read.len() as u32];
    }
    fn count(&mut self, v: V, lives: bool) {
        if self.lives.of[v as usize].is_counted != lives
            && self.f.ty(v) != VOID
            && !(self.is_trivial)(self, v)
        {
            self.lives.of[v as usize].is_counted = lives;
            let taken = &mut self.lives.registers_taken[(self.f.ty(v) > I64) as usize];
            *taken = *taken + lives as u32 - !lives as u32;
        }
    }
    fn reads_of(&self, v: V) -> &[V] {
        let [first, end] = self.lives.of[v as usize].operands;
        &self.lives.read[first as usize..end as usize]
    }
    /// And those for which alone they are computed.
    fn consider_readers(&mut self, v: V) {
        let it = &mut self.lives;
        let mut at = it.of[v as usize].last_reader;
        while at != 0 {
            let [mut reader, before] = it.readers[at as usize - 1];
            for _ in 0..=LONGEST_WAY {
                if self.register_of[reader as usize] != 0 || !self.f.at(reader).floats() {
                    break;
                }
                it.candidates.push(reader);
                let life = it.of[reader as usize];
                if life.reads != 1 {
                    break;
                }
                reader = it.readers[life.last_reader as usize - 1][0];
            }
            at = before;
        }
    }
    pub(super) fn note_done(&mut self, v: V) {
        self.lives.of[v as usize].time = self.time_of(v);
        let [first, end] = core::mem::take(&mut self.lives.of[v as usize].operands);
        for at in first..end {
            let operand = self.lives.read[at as usize];
            self.lives.of[operand as usize].reads -= 1;
            let reads = self.lives.of[operand as usize].reads;
            if reads <= 2 && self.dies_here(operand) {
                self.count(operand, reads != 0);
                self.consider_readers(operand);
            }
        }
        if self.lives.of[v as usize].reads != 0
            || !matches!(self.needed_in[v as usize], it if it == self.at || it == NONE)
        {
            self.count(v, true);
        }
        self.consider_readers(v);
    }
    fn dies_here(&self, v: V) -> bool {
        let (d, l) = (self.f.at(v), self.c.loop_of[self.at as usize]);
        let made_in = match d.floats() {
            true => self.planned_in[v as usize],
            false => self.f.block_of[v],
        };
        self.needed_in[v as usize] == self.at
            && !(self.is_trivial)(self, v)
            && (l == NONE || (made_in != NONE && self.c.is_in(made_in, l)))
    }
    /// With what is missing, which is of no use to anything else.
    fn can_be_computed(&self, v: V, depth: u32) -> bool {
        let is_at_hand = |&it: &V| {
            self.register_of[it as usize] != 0
                || (self.is_trivial)(self, it)
                || (depth != 0
                    && self.lives.of[it as usize].reads == 1
                    && self.needed_in[it as usize] == self.at
                    && self.can_be_computed(it, depth - 1))
        };
        self.is_due(v)
            && (self.earliest[v as usize] != self.at || self.position[v as usize] <= self.reached)
            && self.carried_with(v).is_none()
            && self.reads_of(v).iter().all(is_at_hand)
    }
    /// It takes the place of an operand.
    fn ends_a_life(&self, v: V) -> bool {
        let (f, operands) = (self.f, self.reads_of(v));
        let ends = |&it: &V| {
            let reads = operands.iter().filter(|&&other| other == it).count();
            self.register_of[it as usize] != 0
                && reads as u32 == self.lives.of[it as usize].reads
                && self.dies_here(it)
                && (f.ty(it) <= I64) == (f.ty(v) <= I64)
        };
        !self.lives.of[v as usize].comes_last
            && operands.iter().any(ends)
            && self.can_be_computed(v, LONGEST_WAY)
    }
    pub(super) fn keep_for_last(&mut self, values: &[V]) {
        for &v in values {
            let v = self.owner(v);
            self.lives.of[v as usize].comes_last = true;
        }
    }
    /// Nothing in this block is waiting for it.
    pub(super) fn is_for_later(&self, v: V) -> bool {
        self.lives.of[v as usize].reads == 0 && self.owner(v) == v
    }
    /// To take the place of an operand.
    pub(super) fn comes_too_soon(&self, v: V) -> bool {
        let is_in_use = |&it: &V| {
            self.register_of[it as usize] != 0
                && self.lives.of[it as usize].reads > 1
                && self.dies_here(it)
        };
        self.reads_of(v).iter().any(is_in_use)
    }
    pub(super) fn begin_lives(&mut self) {
        self.lives.seen = self.placed.len()..self.placed.len();
        (self.f.block(self.at).phis.iter()).for_each(|&it| self.consider_readers(it));
    }
    pub(super) fn forget_lives(&mut self) {
        let placed = self.placed[self.lives.seen.start..].iter();
        let it = &mut self.lives;
        let readers = it.readers.drain(..).map(|it| it[0]);
        for v in it
            .read
            .drain(..)
            .chain(readers)
            .chain(placed.map(|it| it.0))
        {
            it.of[v as usize] = Life::default();
        }
        it.candidates.clear();
        it.registers_taken = [0; 2];
    }
    pub(super) fn end_lives(&mut self) {
        loop {
            while let Some(&(v, _)) = self.placed.get(self.lives.seen.end) {
                self.lives.seen.end += 1;
                self.note_done(v);
            }
            let (mut first, mut at, mut count) =
                (None::<(u32, usize)>, self.lives.candidates.len(), 0);
            while at != 0 && count < MOST_TO_CHOOSE_FROM {
                at -= 1;
                let v = self.lives.candidates[at];
                if !self.ends_a_life(v) {
                    self.lives.candidates.remove(at);
                    first = first.map(|it| (it.0, it.1 - 1));
                    continue;
                }
                let time = self.time_of(v);
                count += 1;
                if time <= self.now() + self.longest_wait(v)
                    && first.is_none_or(|it| time / GRAIN < it.0)
                {
                    first = Some((time / GRAIN, at));
                }
            }
            let Some((_, at)) = first else {
                return;
            };
            let v = self.lives.candidates.remove(at);
            self.compute(v);
        }
    }
    /// Four instructions begin in each cycle.
    fn now(&self) -> u32 {
        self.code.insts.len() as u32 + self.lives.delay
    }
    pub(super) fn wait_for_operands(&mut self, v: V) {
        self.lives.delay += self
            .time_of(v)
            .saturating_sub(self.now() + LONGEST_WAIT[1] - 4);
    }
    pub(super) fn has_plenty_of_registers_for(&self, v: V) -> bool {
        let taken = self.lives.registers_taken[(self.f.ty(v) > I64) as usize];
        taken <= if self.f.is_arm64() { 22 } else { 9 }
    }
    fn longest_wait(&self, v: V) -> u32 {
        LONGEST_WAIT[(self.f.ty(v) > I64 || !self.has_plenty_of_registers_for(v)) as usize]
    }
    /// If it has just been computed, or is now.
    fn time_of(&self, v: V) -> u32 {
        let of_operands = self
            .reads_of(v)
            .iter()
            .map(|&it| match self.register_of[it as usize] {
                0 => self.time_of(it),
                _ => self.lives.of[it as usize].time,
            });
        let delay = match self.f.at(v).op {
            MUL | MULHI | UMULHI | LOAD => 4,
            _ if self.f.ty(v) > I64 => 4,
            _ => 1,
        };
        of_operands.fold(self.now(), u32::max) + delay * 4
    }
}
