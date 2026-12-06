//! The order of the blocks, and where the frame is set up.
use super::cfg::Cfg;
use super::func::{B, NONE};
use super::mir::*;

/// What the processor's own instructions at the end of a block do.
pub(super) struct Ends {
    pub(super) branch: u8,
    pub(super) computed_jump: u8,
    pub(super) returns: [u8; 2],
}

impl Code {
    pub(super) fn insts_of(&self, b: B) -> &[MInst] {
        let it = &self.blocks[b as usize];
        &self.insts[it.first as usize..it.end as usize]
    }
    fn size_of(&self, b: B) -> usize {
        self.insts_of(b)
            .iter()
            .filter(|it| !matches!(it.op, LABEL | COPIES))
            .count()
    }
    fn last(&self, b: B) -> u8 {
        self.insts[self.blocks[b as usize].end as usize - 1].op
    }
    fn find_preds(&mut self) {
        self.blocks.iter_mut().for_each(|it| it.preds.clear());
        let (mut is_seen, mut work) = (vec![false; self.blocks.len()], vec![0]);
        is_seen[0] = true;
        while let Some(b) = work.pop() {
            for i in 0..self.blocks[b as usize].succs.len() {
                let to = self.blocks[b as usize].succs[i] as usize;
                self.blocks[to].preds.push(b);
                if !core::mem::replace(&mut is_seen[to], true) {
                    work.push(to as B);
                }
            }
        }
    }
    /// Returns the block that stands for each.
    fn skip_empty_blocks(&mut self) -> Vec<B> {
        let mut target: Vec<B> = (0..self.blocks.len() as B).collect();
        for b in (1..self.blocks.len() as B).rev() {
            if self.last(b) == JUMP && self.size_of(b) == 1 {
                target[b as usize] = self.blocks[b as usize].succs[0];
            }
        }
        for b in 0..target.len() {
            let (mut to, mut steps) = (b as B, 0);
            while target[to as usize] != to && steps < 64 {
                (to, steps) = (target[to as usize], steps + 1);
            }
            target[b] = to;
        }
        let all = self.blocks.iter_mut().flat_map(|it| &mut it.succs);
        let all = all.chain(self.tables.iter_mut().flat_map(|it| &mut it.1));
        all.for_each(|it| *it = target[*it as usize]);
        self.find_preds();
        target
    }
    /// In place of the jump to it.
    fn append_copy(&mut self, b: B, of: B) {
        let first = self.insts.len() as u32;
        let (it, other) = (&self.blocks[b as usize], self.blocks[of as usize].clone());
        self.insts
            .extend_from_within(it.first as usize..it.end as usize - 1);
        self.insts
            .extend_from_within(other.first as usize + 1..other.end as usize);
        let it = &mut self.blocks[b as usize];
        (it.first, it.end) = (first, self.insts.len() as u32);
        (it.succs, it.chances) = (other.succs, other.chances);
        let often = it.often;
        let other = &mut self.blocks[of as usize];
        other.often = (other.often - often).max(1e-9);
    }
    fn new_copy(&mut self, of: B, often: f32) -> B {
        let it = MBlock {
            often,
            label: 0,
            ..self.blocks[of as usize].clone()
        };
        let other = &mut self.blocks[of as usize];
        other.often = (other.often - often).max(1e-9);
        self.blocks.push(it);
        self.blocks.len() as B - 1
    }
    /// Each way gets its own jump, whose target is easier to predict. Short blocks are not worth a jump.
    fn copy_tails(&mut self, ends: &Ends) {
        const MOST_FOR_COMPUTED_JUMP: usize = 20;
        let dispatches = |c: &Code, b: B| {
            c.last(b) == ends.computed_jump && c.size_of(b) <= MOST_FOR_COMPUTED_JUMP
        };
        for b in 0..self.blocks.len() as B {
            for _ in 0..3 {
                let it = &self.blocks[b as usize];
                if self.last(b) != JUMP || it.is_cold || (b != 0 && it.preds.is_empty()) {
                    break;
                }
                let (to, often) = (it.succs[0], it.often);
                let (size, last) = (self.size_of(to), self.last(to));
                let next = self.blocks[to as usize]
                    .succs
                    .iter()
                    .position(|&it| dispatches(self, it));
                let other = &self.blocks[to as usize];
                if to == b || other.preds.len() < 2 || other.has_avx2 != it.has_avx2 {
                    break;
                } else if let (Some(next), true) = (next, last == ends.branch && size <= 10) {
                    self.append_copy(b, to);
                    let table = self.blocks[b as usize].succs[next];
                    self.blocks[b as usize].succs[next] = self.new_copy(table, often);
                } else if dispatches(self, to)
                    || (size <= 2 && !ends.returns.contains(&last) && to > b)
                {
                    self.append_copy(b, to);
                } else {
                    break;
                }
            }
        }
        self.find_preds();
    }
    /// By block: whether it runs with the frame. Returns the one that sets it up as well.
    fn place_frame(
        &mut self,
        ends: &Ends,
        block_of_label: &mut [B],
        needs_frame: &dyn Fn(&Code, B) -> bool,
    ) -> (Vec<bool>, B) {
        let everywhere = (vec![true; self.blocks.len()], 0);
        let c = Cfg::of_graph(self);
        let needy: Vec<B> = c
            .order
            .iter()
            .copied()
            .filter(|&b| needs_frame(self, b))
            .collect();
        let Some(mut first) = needy
            .iter()
            .copied()
            .reduce(|a, b| c.common_dominator(a, b))
        else {
            return (vec![false; self.blocks.len()], NONE);
        };
        while c.loop_of[first as usize] != NONE {
            first = c.idom(first);
        }
        if first == 0 || c.is_irreducible || self.blocks[first as usize].often > 0.95 {
            return everywhere;
        }
        let mut has_frame = vec![false; self.blocks.len()];
        let (mut work, mut copies, mut copied) = (vec![first], vec![NONE; self.blocks.len()], 0);
        has_frame[first as usize] = true;
        let mut changes = Vec::new();
        while let Some(b) = work.pop() {
            for (i, &to) in self.blocks[b as usize].succs.iter().enumerate() {
                if c.dominates(first, to) {
                    if !core::mem::replace(&mut has_frame[to as usize], true) {
                        work.push(to);
                    }
                    continue;
                }
                // It is also reached without.
                if !ends.returns.contains(&self.last(to)) || self.size_of(to) > 8 {
                    return everywhere;
                }
                changes.push((b, i, to));
            }
        }
        let is_computed = |b: B| self.last(b) == ends.computed_jump;
        let changes_tables = changes.iter().any(|it| is_computed(it.0));
        if changes_tables
            && c.order
                .iter()
                .any(|&b| is_computed(b) && !has_frame[b as usize])
        {
            return everywhere;
        }
        for (b, i, to) in changes {
            if copies[to as usize] == NONE {
                copies[to as usize] = self.new_copy(to, 0.0);
                has_frame.push(true);
                copied += 1;
            }
            let (copy, from) = (copies[to as usize], &mut self.blocks[b as usize]);
            from.succs[i] = copy;
            let often = from.often * from.chances[i];
            self.blocks[copy as usize].often += often;
        }
        if copied != 0 {
            let entries = self
                .tables
                .iter_mut()
                .flat_map(|it| &mut it.1)
                .chain(block_of_label);
            for it in
                entries.filter(|it| changes_tables && **it != NONE && copies[**it as usize] != NONE)
            {
                *it = copies[*it as usize];
            }
            self.find_preds();
        }
        (has_frame, first)
    }
    /// After Pettis and Hansen, "Profile Guided Code Positioning".
    fn order(&self, ends: &Ends) -> Vec<B> {
        let count = self.blocks.len();
        let is_reached = |b: usize| b == 0 || !self.blocks[b].preds.is_empty();
        let mut edges = Vec::new();
        for (block, b) in self
            .blocks
            .iter()
            .zip(0..)
            .filter(|it| is_reached(it.1 as usize))
        {
            let last = self.last(b);
            if last != JUMP && last != ends.branch {
                continue;
            }
            for (&to, &chance) in block.succs.iter().zip(&block.chances) {
                let weight = block.often * chance * if last == JUMP { 1.25 } else { 1.0 };
                let is_apart = block.is_cold != self.blocks[to as usize].is_cold;
                if to != b && !is_apart {
                    edges.push((!weight.to_bits(), b, to));
                }
            }
        }
        edges.sort_unstable();
        let (mut next, mut before) = (vec![NONE; count], vec![NONE; count]);
        let mut other_end: Vec<B> = (0..count as B).collect();
        for (_, from, to) in edges {
            let (f, t) = (from as usize, to as usize);
            if next[f] == NONE && before[t] == NONE && other_end[f] != to && to != 0 {
                (next[f], before[t]) = (to, from);
                let (head, tail) = (other_end[f], other_end[t]);
                (other_end[head as usize], other_end[tail as usize]) = (tail, head);
            }
        }
        let chain = |head: B| {
            let behind = |&b: &B| Some(next[b as usize]).filter(|&it| it != NONE);
            core::iter::successors(Some(head), behind)
        };
        let c = Cfg::of_graph(self);
        let heads = (0..count).filter(|&b| before[b] == NONE && is_reached(b));
        let key = |head: usize| {
            let is_rare = |b: B| {
                let l = c.loops.get(c.loop_of[b as usize] as usize);
                let usual = l.map_or(1.0, |it| self.blocks[it.header as usize].often);
                self.blocks[b as usize].is_cold || self.blocks[b as usize].often < usual * 0.002
            };
            let is_rare = head != 0 && chain(head as B).all(is_rare);
            (
                is_rare,
                chain(head as B).map(|b| c.entered(b)).min(),
                head as B,
            )
        };
        let mut heads: Vec<_> = heads.map(key).collect();
        heads.sort_unstable();
        heads.into_iter().flat_map(|it| chain(it.2)).collect()
    }
}

pub(super) struct Layout {
    pub(super) order: Vec<B>,
    pub(super) has_frame: Vec<bool>,
    pub(super) sets_up_frame: B,
    /// By label, from 1 on.
    pub(super) block_of_label: Vec<B>,
    pub(super) is_aligned: Vec<bool>,
}

/// Without `needs_frame` all do.
pub(super) fn lay_out(
    code: &mut Code,
    ends: &Ends,
    labels: u32,
    needs_frame: Option<&dyn Fn(&Code, B) -> bool>,
) -> Layout {
    let target = code.skip_empty_blocks();
    let mut block_of_label = vec![NONE; labels as usize + 1];
    for (it, &to) in code.blocks.iter().zip(&target).filter(|it| it.0.label != 0) {
        block_of_label[it.label as usize] = to;
    }
    code.copy_tails(ends);
    let (has_frame, sets_up_frame) = match needs_frame {
        Some(it) => code.place_frame(ends, &mut block_of_label, it),
        None => (vec![true; code.blocks.len()], 0),
    };
    let order = code.order(ends);
    let mut place = vec![NONE; code.blocks.len()];
    order
        .iter()
        .zip(0..)
        .for_each(|(&b, i)| place[b as usize] = i);
    let mut is_aligned = vec![false; code.blocks.len()];
    for (&b, i) in order.iter().zip(0..).skip(1) {
        let (it, ahead) = (
            &code.blocks[b as usize],
            &code.blocks[order[i as usize - 1] as usize],
        );
        let falls = ahead.succs.iter().position(|&to| to == b);
        let falls = falls.map_or(0.0, |at| ahead.often * ahead.chances[at]);
        let is_jumped_back_to = it.preds.iter().any(|&p| place[p as usize] >= i);
        is_aligned[b as usize] = is_jumped_back_to && it.often >= 2.0 && falls * 4.0 <= it.often;
    }
    Layout {
        order,
        has_frame,
        sets_up_frame,
        block_of_label,
        is_aligned,
    }
}
