//! The order of the blocks.
use super::cfg::Cfg;
use super::func::{B, NONE};
use super::mir::*;
use bun_sort::SortByNumber;

impl Code {
    pub(super) fn insts_of(&self, b: B) -> &[MInst] {
        let it = &self.blocks[b as usize];
        &self.insts[it.first as usize..it.end as usize]
    }
    pub(super) fn size_of(&self, b: B) -> usize {
        self.insts_of(b)
            .iter()
            .filter(|it| !matches!(it.op, LABEL | COPIES))
            .count()
    }
    pub(super) fn last(&self, b: B) -> u8 {
        self.insts[self.blocks[b as usize].end as usize - 1].op
    }
    pub(super) fn is_empty(&self, b: B) -> bool {
        self.last(b) == JUMP && self.size_of(b) == 1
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
    fn skip_empty_blocks(&mut self, places_of_labels: &[u32]) -> Vec<B> {
        let mut target: Vec<B> = (0..self.blocks.len() as B).collect();
        for b in (1..self.blocks.len() as B).rev() {
            if self.is_empty(b) && self.blocks[b as usize].frame & !HAS_FRAME == 0 {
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
        let labelled = self.blocks.iter().zip(0..).filter(|it| it.0.label != 0);
        let mut labelled: Vec<(bool, u32, B)> = labelled
            .map(|(it, b)| {
                (
                    target[b as usize] != b,
                    places_of_labels[it.label as usize - 1],
                    b,
                )
            })
            .collect();
        labelled.sort_numbers();
        let (mut place_at, mut kept) = (vec![NONE; target.len()], [NONE; 3]);
        for (_, place, b) in labelled {
            let to = target[b as usize];
            if [NONE, place].contains(&place_at[to as usize]) {
                place_at[to as usize] = place;
                continue;
            }
            if kept[..2] != [place, to] {
                kept = [place, to, b];
            }
            target[b as usize] = kept[2];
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
    pub(super) fn new_copy(&mut self, of: B, often: f32) -> B {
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
    fn copy_tails(&mut self, ops: &Ops) {
        const MOST_FOR_COMPUTED_JUMP: usize = 20;
        let mut edges_left = 1usize << 22;
        let dispatches = |c: &Code, b: B| {
            c.last(b) == ops.computed_jump && c.size_of(b) <= MOST_FOR_COMPUTED_JUMP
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
                if to == b
                    || other.preds.len() < 2
                    || other.has_avx2 != it.has_avx2
                    || (it.frame & TAKES_DOWN_FRAME | other.frame & !HAS_FRAME) != 0
                    || edges_left == 0
                {
                    break;
                } else if let (Some(next), true) = (next, last == ops.branch && size <= 10) {
                    self.append_copy(b, to);
                    let table = self.blocks[b as usize].succs[next];
                    self.blocks[b as usize].succs[next] = self.new_copy(table, often);
                    edges_left = edges_left.saturating_sub(self.blocks[table as usize].succs.len());
                } else if dispatches(self, to)
                    || (size <= 2 && last != ops.returns && last != ops.end && to > b)
                {
                    self.append_copy(b, to);
                    edges_left = edges_left.saturating_sub(self.blocks[to as usize].succs.len());
                } else {
                    break;
                }
            }
        }
        self.find_preds();
    }
    /// After Pettis and Hansen, "Profile Guided Code Positioning".
    fn order(&self, ops: &Ops) -> Vec<B> {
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
            if last != JUMP && last != ops.branch {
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
        edges.sort_numbers();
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
        heads.sort_numbers();
        heads.into_iter().flat_map(|it| chain(it.2)).collect()
    }
}

pub(super) struct Layout {
    pub(super) order: Vec<B>,
    /// By label, from 1 on.
    pub(super) block_of_label: Vec<B>,
    pub(super) is_aligned: Vec<bool>,
    /// For it has an address of its own.
    pub(super) takes_room: Vec<bool>,
}

pub(super) fn lay_out(code: &mut Code, m: &Machine, places_of_labels: &[u32]) -> Layout {
    code.place_frame(m);
    let target = code.skip_empty_blocks(places_of_labels);
    let mut block_of_label = vec![NONE; places_of_labels.len() + 1];
    for (it, &to) in code.blocks.iter().zip(&target).filter(|it| it.0.label != 0) {
        block_of_label[it.label as usize] = to;
    }
    code.copy_tails(&m.ops);
    let order = code.order(&m.ops);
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
    let mut takes_room = vec![false; code.blocks.len()];
    (block_of_label.iter().filter(|&&b| b != NONE)).for_each(|&b| takes_room[b as usize] = true);
    Layout {
        takes_room,
        order,
        block_of_label,
        is_aligned,
    }
}
