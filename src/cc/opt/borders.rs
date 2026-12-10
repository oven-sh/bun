//! Where the frame is set up and taken down.
use super::World;
use super::alias::Objects;
use super::cfg::{Cfg, Lists};
use super::func::{B, Func, Home, NONE, SLOT, V};
use super::mir::*;
use crate::ir::VOID;
use bun_sort::SortByNumber;

/// What it costs to take down the frame on the way, and to set it up.
struct Edge {
    ends: [B; 2],
    costs: [u32; 2],
}

const ONCE: f32 = 4096.0;
const PRICE_OF_CODE: u32 = 200;
/// Within a loop, whose number of turns may have been guessed too low.
const AGAIN: u32 = 4;
const TOO_MUCH: u32 = 1 << 30;

impl Func {
    /// By block: what a variable in the frame holds may yet be needed when it is entered, and it may be used there. Uses have been counted.
    pub(super) fn blocks_with_variables(&self, c: &Cfg, world: &World<'_>) -> Vec<[bool; 2]> {
        const OTHERS: u64 = 1 << 63;
        let is_variable = |&v: &V| {
            let d = self.at(v);
            d.op == SLOT && self.uses[v] != 0 && self.slots[d.a as usize].home == Home::Frame
        };
        let variables: Vec<V> = (1..self.insts.n()).filter(is_variable).collect();
        if variables.is_empty() {
            return vec![[false; 2]; self.blocks.len()];
        }
        let objects = Objects::of(self, c, world);
        let (mut named, mut in_scope, mut get_around) = (
            vec![0; self.insts.len()],
            vec![OTHERS; self.scopes.len()],
            OTHERS,
        );
        for (&v, i) in variables.iter().zip(0..) {
            named[v as usize] = 1 << i.min(63);
            in_scope[self.slots[self.at(v).a as usize].scope as usize] |= named[v as usize];
            get_around |= objects.escapes(v) as u64 * named[v as usize];
        }
        for scope in 1..in_scope.len() {
            in_scope[scope] |= in_scope[self.scopes[scope].0 as usize];
        }
        for v in (1..self.insts.n()).filter(|&v| self.uses[v] != 0 && self.at(v).floats()) {
            named[v as usize] |= self.operands(v).fold(0, |all, it| all | named[it as usize]);
        }
        let named_by =
            |all: u64, v: V| all | named[v as usize] | named[objects.root(self, v) as usize];
        let mut used = vec![0; self.blocks.len()];
        for &b in &c.order {
            let block = self.block(b);
            used[b as usize] |= block
                .insts
                .iter()
                .flat_map(|&v| self.operands(v))
                .fold(0, named_by);
            for (&p, i) in block.preds.iter().zip(0..) {
                used[p as usize] |= block
                    .phis
                    .iter()
                    .map(|&phi| self.incoming(phi, i))
                    .fold(0, named_by);
            }
        }
        let (mut found, mut wanted) = (vec![0; used.len()], used.clone());
        let mut has_changed = true;
        while core::mem::take(&mut has_changed) {
            for &b in &c.order {
                let left = self
                    .block(b)
                    .preds
                    .iter()
                    .fold(0, |all, &p| all | found[p as usize] | used[p as usize]);
                let more = left & self.block(b).scope.map_or(!0, |it| in_scope[it as usize]);
                has_changed |= core::mem::replace(&mut found[b as usize], more) != more;
            }
            for &b in c.order.iter().rev() {
                let more = self
                    .block(b)
                    .succs
                    .iter()
                    .fold(used[b as usize], |all, &to| all | wanted[to as usize]);
                has_changed |= core::mem::replace(&mut wanted[b as usize], more) != more;
            }
        }
        // Many a program passes on an address behind the end of the scope.
        let gives_up = |b: usize| {
            get_around != OTHERS
                && self.block(b as B).succs.is_empty()
                && self.block(b as B).is_cold
        };
        (0..used.len())
            .map(|b| {
                [
                    found[b] & (wanted[b] | get_around) != 0,
                    used[b] != 0 || gives_up(b),
                ]
            })
            .collect()
    }
}

impl Code {
    pub(super) fn needs_frame(&self, b: B, ops: &Ops) -> bool {
        let insts = self.insts_of(b);
        let is_last = |d: &MInst, next: &MInst| {
            next.op == ops.end
                && d.m.at != AT_FRAME
                && self.bytes_of_arguments == 0
                && self.operands_of(d).iter().all(|it| it.how & FIXED != 0)
        };
        let calls = |(d, next): (&MInst, &MInst)| d.op == ops.call && !is_last(d, next);
        let may_be_meant = self.has_assembly || !self.slots_of_patterns.is_empty();
        let is_address = |it: &Operand| {
            let remake = self.remakes.get(it.r.wrapping_sub(REMADE) as usize);
            remake.is_some_and(|it| it.inst.m.at == AT_SLOT)
        };
        let names_frame = |d: &MInst| {
            matches!(d.m.at, AT_SLOT | AT_ARGUMENTS)
                || (d.op == ops.pattern && may_be_meant)
                || self.operands_of(d).iter().any(is_address)
        };
        (self.blocks[b as usize].finds_variables && !self.is_short_way_out(b))
            || self.blocks[b as usize].uses_variables
            || self.blocks[b as usize].saves != 0
            || insts.iter().zip(&insts[1..]).any(calls)
            || insts.iter().any(names_frame)
    }
    fn is_short_way_out(&self, b: B) -> bool {
        self.blocks[b as usize].succs.is_empty() && self.size_of(b) <= 8
    }
    /// By block: whether it has the frame. That is the cheapest cut between those that need it and the caller, after Edmonds and Karp.
    /// `moved` values cross a border at the start of a block, and `saved` registers make room for all at once.
    pub(super) fn blocks_with_frame(
        &self,
        ops: &Ops,
        needy: &[bool],
        moved: &dyn Fn(B) -> u32,
        saved: u32,
    ) -> Option<Vec<bool>> {
        const MOST_WAYS: u32 = 64;
        if needy[0] {
            return None;
        }
        let scaled = |often: f32| (often.min(16.0) * ONCE) as u32;
        let (mut edges, mut pairs, mut to_caller) = (Vec::new(), Vec::new(), Vec::new());
        for (block, b) in self.blocks.iter().zip(0..) {
            for (&to, &chance) in block.succs.iter().zip(&block.chances) {
                let other = &self.blocks[to as usize];
                let often = scaled(block.often * chance);
                let again = if block.is_in_loop && other.is_in_loop {
                    AGAIN
                } else {
                    1
                };
                let on_the_way = (often * again + PRICE_OF_CODE) * (1 + moved(to));
                let costs = match other.preds.len() {
                    1 => [TOO_MUCH, on_the_way],
                    _ if self.last(b) != JUMP => [TOO_MUCH; 2],
                    _ if self.is_short_way_out(to) => {
                        [(often + PRICE_OF_CODE) * (1 + saved), TOO_MUCH]
                    }
                    _ => [on_the_way, TOO_MUCH],
                };
                pairs.extend([b, to].map(|it| [it, edges.len() as u32]));
                edges.push(Edge {
                    ends: [b, to],
                    costs,
                });
            }
            let insts = self.insts_of(b);
            let leaves =
                block.succs.is_empty() && insts[insts.len().saturating_sub(2)].op != ops.call;
            let at_start = (b == 0) as u32 * ONCE as u32 * (1 + saved + moved(0));
            let at_end = leaves as u32 * scaled(block.often) * (1 + saved);
            to_caller.push(at_start + at_end);
        }
        let at = Lists::of(needy.len(), &pairs);
        let (mut way, mut work) = (vec![NONE; needy.len()], Vec::new());
        for _ in 0..MOST_WAYS {
            let mut is_reached = needy.to_vec();
            work.clear();
            work.extend((0..needy.len() as B).filter(|&b| needy[b as usize]));
            let mut next = 0;
            let last = loop {
                let Some(&b) = work.get(next) else {
                    return (!is_reached[0]).then_some(is_reached);
                };
                next += 1;
                if to_caller[b as usize] != 0 && !needy[b as usize] {
                    break b;
                }
                for &e in at.at(b) {
                    let (it, back) = (
                        &edges[e as usize],
                        (edges[e as usize].ends[0] != b) as usize,
                    );
                    let to = it.ends[1 - back];
                    if it.costs[back] != 0
                        && !core::mem::replace(&mut is_reached[to as usize], true)
                    {
                        way[to as usize] = e;
                        work.push(to);
                    }
                }
            };
            let steps = |edges: &mut [Edge], each: &mut dyn FnMut(&mut [u32; 2], usize)| {
                let mut b = last;
                while !needy[b as usize] {
                    let it = &mut edges[way[b as usize] as usize];
                    let back = (it.ends[1] != b) as usize;
                    each(&mut it.costs, back);
                    b = it.ends[back];
                }
            };
            let mut least = to_caller[last as usize];
            steps(&mut edges, &mut |costs, back| {
                least = least.min(costs[back])
            });
            steps(&mut edges, &mut |costs, back| {
                costs[back] -= least;
                costs[1 - back] += least;
            });
            to_caller[last as usize] -= least;
        }
        None
    }
    /// By block: the number, from 1 on, of those with the frame that hang together. By number: how often they set it up.
    pub(super) fn stretches(&self, has_frame: &[bool]) -> (Vec<u32>, Vec<f32>) {
        let (mut number_of, mut often, mut work) =
            (vec![0; has_frame.len()], vec![0.0], Vec::new());
        for first in (0..has_frame.len()).filter(|&b| has_frame[b]) {
            if number_of[first] == 0 {
                often.push(0.0);
                work.push(first as B);
            }
            while let Some(b) = work.pop() {
                if has_frame[b as usize] && number_of[b as usize] == 0 {
                    number_of[b as usize] = often.len() as u32 - 1;
                    work.extend(
                        self.blocks[b as usize]
                            .preds
                            .iter()
                            .chain(&self.blocks[b as usize].succs),
                    );
                }
            }
            if !has_frame[self.blocks[first].preds[0] as usize] {
                often[number_of[first] as usize] += self.blocks[first].often;
            }
        }
        (number_of, often)
    }
    /// By block: it names a place that comes and goes with the frame, or something is kept there in the meantime.
    fn blocks_that_use_places(&mut self, registers: u64) -> Vec<bool> {
        const OTHER_SLOTS: u128 = 1 << 127;
        let bit = |it: &Operand| match it.r {
            ..IN_SLOT => (registers & one(it.r as u8)) as u128,
            IN_SLOT..REMADE => 1 << (64 + ((it.r - IN_SLOT) / 8).min(63)),
            _ => 0,
        };
        let (mut read, mut written) = (Vec::new(), Vec::new());
        for b in 0..self.blocks.len() as B {
            let (mut reads, mut writes) = (0, 0);
            for d in self.insts_of(b).iter().filter(|it| it.op != COPIES) {
                let with = |how: u8| {
                    self.operands_of(d)
                        .iter()
                        .filter(move |it| it.how & how != 0 || d.op == EXCHANGE)
                };
                reads |= with(USE).fold(0, |all, it| all | bit(it)) & (!writes | OTHER_SLOTS);
                writes |= with(DEF).fold(0, |all, it| all | bit(it));
            }
            self.blocks[b as usize].saves |= (reads | writes) as u64;
            read.push(reads);
            written.push(writes);
        }
        let (mut wanted, mut left, mut has_changed) = (
            read.clone(),
            written.clone(),
            read.iter().any(|&it| it != 0),
        );
        while core::mem::take(&mut has_changed) {
            for (block, b) in self.blocks.iter().zip(0..) {
                let more = block
                    .preds
                    .iter()
                    .fold(left[b], |all, &p| all | left[p as usize]);
                has_changed |= core::mem::replace(&mut left[b], more) != more;
            }
            for (block, b) in self.blocks.iter().zip(0..self.blocks.len()).rev() {
                let behind = block
                    .succs
                    .iter()
                    .fold(0, |all, &to| all | wanted[to as usize]);
                let more = read[b] | behind & (!written[b] | OTHER_SLOTS);
                has_changed |= core::mem::replace(&mut wanted[b], more) != more;
            }
        }
        (0..self.blocks.len())
            .map(|b| read[b] | written[b] | wanted[b] & left[b] != 0)
            .collect()
    }
    /// Registers have been chosen, and no edge leads from a branch to a block that others lead to as well.
    pub(super) fn place_frame(&mut self, m: &Machine) {
        let has_frame = m.kept_in_frame.and_then(|registers| {
            let mut needy = self.blocks_that_use_places(registers);
            (needy.iter_mut().zip(0..))
                .for_each(|(it, b)| *it = *it || self.needs_frame(b, &m.ops));
            self.blocks_with_frame(&m.ops, &needy, &|_| 0, 0)
        });
        let Some(has_frame) = has_frame else {
            (self.blocks.iter_mut()).for_each(|it| (it.frame, it.saves) = (HAS_FRAME, !0));
            self.blocks[0].frame |= SETS_UP_FRAME;
            return;
        };
        let (stretch_of, often) = self.stretches(&has_frame);
        let mut saves = vec![0; often.len()];
        (self.blocks.iter().zip(&stretch_of)).for_each(|(it, &n)| saves[n as usize] |= it.saves);
        (self.blocks.iter_mut().zip(&stretch_of)).for_each(|(it, &n)| it.saves = saves[n as usize]);
        let mut way_to = vec![NONE; has_frame.len()];
        for b in 0..has_frame.len() {
            let preds = self.blocks[b].preds.iter().copied();
            let mut with: Vec<B> = preds.filter(|&p| has_frame[p as usize]).collect();
            if has_frame[b] {
                self.blocks[b].frame = HAS_FRAME | (with.is_empty() as u8 * SETS_UP_FRAME);
                let keeps_it = |to: &B| has_frame.get(*to as usize) == Some(&true);
                if with.is_empty() && self.is_empty(b as B) && keeps_it(&self.blocks[b].succs[0]) {
                    let known = &mut way_to[self.blocks[b].succs[0] as usize];
                    if *known == NONE {
                        *known = b as B;
                    } else {
                        (self.blocks[b].succs[0], self.blocks[b].frame) = (*known, 0);
                        self.blocks[*known as usize].often += self.blocks[b].often;
                    }
                }
                continue;
            }
            with.sort_by_number(|&p| self.blocks[p as usize].saves);
            let (blocks, mut groups) = (&self.blocks, Vec::new());
            groups.extend(
                with.chunk_by(|&a, &b| blocks[a as usize].saves == blocks[b as usize].saves),
            );
            groups
                .into_iter()
                .for_each(|it| self.leave_frame_behind(it, b as B));
        }
    }
    /// On the ways from these blocks, which save the same registers.
    fn leave_frame_behind(&mut self, from: &[B], to: B) {
        let often = from.iter().map(|&p| self.blocks[p as usize].often).sum();
        let (is_short, left) = (self.is_short_way_out(to), self.blocks[to as usize].often);
        let (new, saves) = (
            self.new_copy(to, often),
            self.blocks[from[0] as usize].saves,
        );
        from.iter()
            .for_each(|&p| self.blocks[p as usize].succs[0] = new);
        let is_cold = from.iter().all(|&p| self.blocks[p as usize].is_cold);
        let (first, it) = (self.insts.len() as u32, &mut self.blocks[new as usize]);
        (it.frame, it.saves, it.is_cold) = (HAS_FRAME, saves, is_cold);
        if !is_short {
            (it.first, it.end, it.succs, it.chances) = (first, first + 2, vec![to], vec![1.0]);
            it.frame |= TAKES_DOWN_FRAME;
            self.insts
                .extend([LABEL, JUMP].map(|op| MInst::new(op, VOID, 0, 0)));
            self.blocks[to as usize].often = left;
        }
    }
}
