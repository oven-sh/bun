//! Where what floats is computed, and the part of selecting instructions that is the same for all processors.
mod lives;

use super::World;
use super::cfg::{Cfg, Estimate, Lists};
use super::func::*;
use super::mir::{self, AT_ARGUMENTS, Address, Code, MBlock, MInst, Operand, R};
use super::proofs::needed_for_type;
use crate::features::AVX2;
use crate::ir::*;
use bun_sort::SortByNumber;
use lives::Lives;

pub(super) trait Select {
    /// The values that have to be in registers for it to be computed in this block.
    fn needs(s: &Selector<'_>, v: V, b: B, out: &mut Vec<V>);
    /// Finds out which instructions become a part of others.
    fn fuse(s: &mut Selector<'_>, b: B);
    /// Of a load that floats and is used once.
    fn can_be_fused(s: &Selector<'_>, load: V) -> bool;
    fn emit(s: &mut Selector<'_>, v: V);
    /// Of a value that is due.
    fn as_carried(s: &Selector<'_>, v: V) -> Option<Carried>;
    /// Takes the arguments from their registers.
    fn enter(s: &mut Selector<'_>);
    /// It is as cheap to compute as to copy.
    fn is_trivial(s: &Selector<'_>, v: V) -> bool;
}

/// An addition or subtraction, and what takes its carry right behind it.
#[derive(Copy, Clone)]
pub(super) struct Carried {
    pub(super) low: V,
    pub(super) high: V,
    /// To which the carry is added.
    pub(super) rest: V,
    /// That is computed in the same step.
    pub(super) includes_rest: bool,
    /// The carry as a number, and the comparison that gives it.
    pub(super) carry: [V; 2],
}

impl Func {
    /// If it is of no use to anything else.
    pub(super) fn without_widening(&self, v: V) -> V {
        match self.at(v).op == ZEXT && self.uses[v] == 1 {
            true => self.at(v).a,
            false => v,
        }
    }
}

impl Carried {
    fn members(self) -> impl Iterator<Item = V> {
        let rest = self.includes_rest.then_some(self.rest);
        [self.low, self.high]
            .into_iter()
            .chain(self.carry)
            .chain(rest)
    }
    /// The first two are those of `low`.
    fn operands(self, f: &Func) -> [V; 4] {
        let (low, rest) = (f.at(self.low), f.at(self.rest));
        match self.includes_rest {
            true => [low.a, low.b, rest.a, rest.b],
            false => [low.a, low.b, self.rest, self.rest],
        }
    }
}

// In `marks`.
/// The instruction that uses it does it as well.
pub(super) const FUSED: u8 = 1;
/// Of 32 bits, above which its register has zeros.
pub(super) const ZEROED: u8 = 2;
/// Not only as an address.
pub(super) const IS_COMPUTED: u8 = 4;
const EARLY: u8 = 8;
/// In the innermost loop in which it changes.
const USED_IN_OWN_LOOP: u8 = 16;

pub(super) struct Selector<'a> {
    pub(super) f: &'a Func,
    pub(super) c: &'a Cfg,
    pub(super) world: &'a World<'a>,
    pub(super) code: Code,
    pub(super) often: Vec<f32>,
    pub(super) marks: Vec<u8>,
    /// The features without which a value cannot be computed, if not all blocks have the same.
    needed: Vec<u64>,
    /// The first block in which all operands are there.
    pub(super) earliest: Vec<B>,
    /// The innermost loop that has all uses, or else the number of loops.
    used_in: Vec<u32>,
    /// Of what is used once.
    pub(super) user_of: Vec<V>,
    /// In the earliest block, from 1 on: of the instruction, or of the last one that it takes to compute the value.
    pub(super) position: Vec<u32>,
    register_of: Vec<R>,
    planned_in: Vec<B>,
    /// If it is just one, before the end of which it has done its duty.
    needed_in: Vec<B>,
    lives: Lives,
    /// In this block.
    carried: Vec<Carried>,
    /// By value: one more than its place there.
    place_in_carried: Vec<u32>,
    /// The position of the last instruction of the block that is done.
    reached: u32,
    /// With the register that it has had.
    placed: Vec<(V, R)>,
    pub(super) at: B,
    pub(super) is_supported: bool,
    emit: fn(&mut Selector<'_>, V),
    needs: fn(&Selector<'_>, V, B, &mut Vec<V>),
    is_trivial: fn(&Selector<'_>, V) -> bool,
}

pub(super) fn is_fused_load(s: &Selector<'_>, v: V) -> bool {
    s.is_fused(v) && s.f.at(v).op == LOAD
}
pub(super) fn is_number_in_pattern(s: &Selector<'_>, how: u32, v: V) -> bool {
    how & H_NUMBER != 0 && s.f.at(v).op == CONST
}

impl Selector<'_> {
    pub(super) fn is_fused(&self, v: V) -> bool {
        self.marks[v as usize] & FUSED != 0
    }
    pub(super) fn is_zeroed(&self, v: V) -> bool {
        self.marks[v as usize] & ZEROED != 0
    }
    /// It has the same value in all turns of the loop in which the block lies.
    pub(super) fn is_invariant(&self, v: V, b: B) -> bool {
        let l = self.c.loop_of[b as usize];
        l != NONE && !self.c.is_in(self.earliest[v as usize], l)
    }
    /// It is going to be computed in this block.
    pub(super) fn is_due(&self, v: V) -> bool {
        self.planned_in[v as usize] == self.at && self.register_of[v as usize] == 0
    }
    /// Of an access, or of what has it in itself.
    fn partner_of(&self, v: V) -> Option<V> {
        let d = self.f.at(v);
        let has_it = d.op == SEXT && self.is_fused(d.a);
        let other = *self.f.partners.get(if has_it { d.a } else { v } as usize)?;
        if other == 0 || self.is_fused(other) != has_it {
            return None;
        }
        let other = if has_it {
            self.user_of[other as usize]
        } else {
            other
        };
        let is_ready = match self.f.at(other).floats() {
            true => self.is_due(other),
            false => self.register_of[other as usize] == 0,
        };
        (is_ready && (d.op == STORE || self.has_plenty_of_registers_for(other))).then_some(other)
    }
    fn carried_with(&self, v: V) -> Option<Carried> {
        let at = self.place_in_carried.get(v as usize)?.checked_sub(1)?;
        Some(self.carried[at as usize])
    }
    /// If both can be computed now.
    pub(super) fn carried_now(&self, v: V) -> Option<Carried> {
        let it = self.carried_with(v)?;
        let high = it.high as usize;
        let is_ready = self.earliest[high] != self.at || self.position[high] <= self.reached;
        (is_ready && self.is_due(it.low) && self.is_due(it.high)).then_some(Carried {
            includes_rest: it.includes_rest && self.is_due(it.rest),
            ..it
        })
    }
    /// What `high` makes superfluous counts as done.
    pub(super) fn note_carried(&mut self, it: Carried) {
        let r = self.register_of[it.high as usize];
        for v in it.members().skip(2) {
            self.bind(v, r);
        }
    }
    fn set_place_in_carried(&mut self, it: Carried, place: u32) {
        (it.members()).for_each(|v| self.place_in_carried[v as usize] = place);
    }
    /// Those go that would have to wait for themselves.
    fn sort_out_carries(&mut self) {
        const OPEN: u8 = 1;
        const DONE: u8 = 2;
        let (f, mut states) = (self.f, vec![0; self.f.insts.len()]);
        let stands_for = |s: &Self, v: V| s.carried_with(v).map_or(v, |it| it.high) as usize;
        for i in 0..self.carried.len() {
            let mut stack = vec![(self.carried[i].high, 0)];
            while let Some((v, count)) = stack.last_mut() {
                let (v, at) = (*v, *count);
                *count += 1;
                if at == 0 && states[stands_for(self, v)] == DONE {
                    stack.pop();
                    continue;
                }
                states[stands_for(self, v)] = OPEN;
                let next = match self.carried_with(v) {
                    Some(it) => it.operands(f).get(at).copied(),
                    None => f.operands(v).nth(at),
                };
                let Some(next) = next else {
                    states[stands_for(self, v)] = DONE;
                    stack.pop();
                    continue;
                };
                let is_due = f.at(next).floats() || self.is_fused(next);
                if !is_due || self.register_of[next as usize] != 0 {
                    continue;
                } else if states[stands_for(self, next)] != OPEN {
                    stack.push((next, 0));
                    continue;
                }
                while let Some((v, count)) = stack.pop() {
                    states[stands_for(self, v)] = 0;
                    let is_first = stands_for(self, v) == stands_for(self, next);
                    let asked_for = if is_first { next } else { v };
                    if let Some(it) = self.carried_with(v)
                        && (is_first || (it.low == asked_for && count > 2))
                    {
                        self.set_place_in_carried(it, 0);
                        stack.push((v, 0));
                        break;
                    }
                }
            }
        }
    }
    /// What can be computed in one go waits for each other.
    fn sort_early(&self, early: &mut [(u32, V)]) {
        let (f, insts) = (self.f, &self.f.block(self.at).insts);
        for (position, v) in early.iter_mut() {
            let Some(it) = self.carried_with(*v) else {
                continue;
            };
            let later = self.position[it.high as usize];
            let reads = (f.operands(*v)).any(|it| self.is_fused(it) && !f.at(it).floats());
            let between = &insts[*position as usize..later.max(*position) as usize];
            if !reads || between.iter().all(|&it| f.is_removable(it)) {
                *position = later;
            }
        }
        early.sort_by_number(|it| it.0);
    }
    fn begin(&mut self, b: B) {
        (self.at, self.reached) = (b, 0);
        for it in core::mem::take(&mut self.carried) {
            self.set_place_in_carried(it, 0);
        }
    }
    fn consider(&mut self, mut it: Carried) {
        it.includes_rest &= self.carried_with(it.rest).is_none();
        if it.low != it.rest && it.members().all(|v| self.carried_with(v).is_none()) {
            self.place_in_carried.resize(self.f.insts.len(), 0);
            self.carried.push(it);
            self.set_place_in_carried(it, self.carried.len() as u32);
        }
    }
    fn find_carries<T: Select>(&mut self, planned: &[V]) {
        for &v in planned {
            if let Some(it) = T::as_carried(self, v) {
                self.consider(it);
            }
        }
        if !self.carried.is_empty() {
            self.sort_out_carries();
        }
    }
    pub(super) fn number_of_table(&mut self, switch: V) -> u32 {
        let (f, tables) = (self.f, &mut self.code.tables);
        let known = tables.iter().position(|it| it.0 == switch);
        known.unwrap_or_else(|| {
            let (d, succs) = (f.at(switch), &f.block(f.block_of[switch]).succs);
            let ranges = (0..d.c).map(|i| f.range(d, i));
            let entries = ranges.flat_map(|(first, last, to)| (first..=last).map(move |_| to));
            let blocks = entries.map(|to| self.c.entered(succs[to as usize]));
            tables.push((switch, blocks.collect()));
            tables.len() - 1
        }) as u32
    }
    /// Computes it, unless that has been done.
    pub(super) fn register(&mut self, v: V) -> R {
        if self.register_of[v as usize] == 0 {
            self.compute(v);
        }
        self.register_of[v as usize]
    }
    fn compute_all(&mut self, values: &[V]) {
        let missing = values
            .iter()
            .filter(|&&it| self.register_of[it as usize] == 0);
        let mut stack: Vec<V> = missing.rev().copied().collect();
        self.sort_by_effort(&mut stack);
        self.work_off(stack, true);
    }
    fn compute(&mut self, v: V) {
        self.work_off(vec![v], false);
    }
    fn work_off(&mut self, mut stack: Vec<V>, ends_lives: bool) {
        let mut needed = Vec::new();
        while let Some(&top) = stack.last() {
            if self.register_of[top as usize] != 0 {
                stack.pop();
                continue;
            }
            needed.clear();
            (self.needs)(self, top, self.at, &mut needed);
            let count = stack.len();
            let missing = needed
                .iter()
                .rev()
                .filter(|&&it| self.register_of[it as usize] == 0);
            stack.extend(missing);
            self.sort_by_effort(&mut stack[count..]);
            if stack.len() == count {
                stack.pop();
                debug_assert!(self.f.at(top).floats() || self.is_fused(top), "{top}");
                if ends_lives {
                    self.wait_for_operands(top);
                }
                (self.emit)(self, top);
                if let Some(other) = self.partner_of(top) {
                    (self.emit)(self, other);
                }
                if ends_lives {
                    self.end_lives();
                }
            }
        }
    }
    pub(super) fn result(&mut self, v: V) -> R {
        let r = self.code.new_register(self.f.ty(v));
        self.bind(v, r);
        r
    }
    pub(super) fn bind(&mut self, v: V, r: R) {
        let former = core::mem::replace(&mut self.register_of[v as usize], r);
        self.placed.push((v, former));
    }
    pub(super) fn add(&mut self, mut d: MInst, operands: &[Operand]) -> u32 {
        (d.first, d.count) = (self.code.operands.len() as u32, operands.len() as u16);
        self.is_supported &= operands.len() <= 0xffff;
        self.code.operands.extend(operands);
        self.code.insts.push(d);
        self.code.insts.len() as u32 - 1
    }
    /// `saved` has the registers that callees save, among `all`.
    pub(super) fn note_call(
        &mut self,
        at: u32,
        returns_twice: bool,
        bytes_of_arguments: u32,
        [all, saved]: [u64; 2],
    ) {
        let saves = !returns_twice || self.f.flags & FN_SAVE_ALL == 0;
        self.code
            .clobbers
            .push((at, [0, all & !(saves as u64 * saved)]));
        self.code
            .calls_that_return_twice
            .extend(returns_twice.then_some(at));
        self.code.calls = true;
        self.code.bytes_of_arguments = self.code.bytes_of_arguments.max(bytes_of_arguments);
    }
    /// With the start of the arguments that have to be moved for a symbol, and their end for an offset.
    pub(super) fn note_tail_call(&mut self, d: &Inst) -> Address {
        let (start, end) = (self.f.extra[d.b + 2], self.f.extra[d.b]);
        if start == end {
            return Address::NONE;
        }
        self.code.calls = true;
        self.code.bytes_of_arguments = self.code.bytes_of_arguments.max(end);
        Address::at(AT_ARGUMENTS, start, end as i32)
    }
    /// The parts of the result of a call or an instruction, which follow it.
    pub(super) fn parts_of(&self, v: V) -> impl Iterator<Item = V> + use<'_> {
        let rest = self
            .f
            .block(self.at)
            .insts
            .iter()
            .skip_while(move |&&it| it != v)
            .skip(1);
        rest.copied().take_while(|&it| self.f.at(it).op == PART)
    }

    fn common_loop(&self, mut a: u32, mut b: u32) -> u32 {
        let outside = self.c.loops.len() as u32;
        while a != b {
            let inner = if a < b { &mut a } else { &mut b };
            *inner = self.c.loops[*inner as usize].parent.min(outside);
        }
        a
    }
    fn survey(&mut self) {
        let (f, c) = (self.f, self.c);
        for &b in &c.order {
            for (&v, i) in f.block(b).insts.iter().zip(1..) {
                (self.earliest[v as usize], self.position[v as usize]) = (b, i);
            }
            (f.block(b).phis.iter()).for_each(|&v| self.earliest[v as usize] = b);
        }
        if f.has_proofs || c.order.iter().any(|&b| f.block(b).has_avx2) {
            self.needed = vec![0; f.insts.len()];
        }
        for v in (1..f.insts.n()).filter(|&v| f.uses[v] != 0 && f.at(v).floats()) {
            let place = |it: V| (self.earliest[it as usize], self.position[it as usize]);
            let last = f
                .operands(v)
                .map(place)
                .max_by_key(|&(b, i)| (c.height(b), i));
            (self.earliest[v as usize], self.position[v as usize]) = last.unwrap_or((0, 0));
            if !self.needed.is_empty() {
                let d = f.at(v);
                let own = match d.op {
                    INSN if f.has_proofs => {
                        let widest =
                            crate::asm::widest_of(f.operands(v).map(|it| f.ty(it)).chain([d.ty]));
                        self.world.patterns_with(d.a).needed_by(d.a, widest)
                            | ((d.fl & TAKES_AVX2 != 0) as u64 * AVX2 as u64)
                    }
                    INSN => (d.fl & TAKES_AVX2 != 0) as u64 * AVX2 as u64,
                    _ => 0,
                };
                let of_operands = f.operands(v).map(|it| self.needed[it as usize]);
                self.needed[v as usize] =
                    of_operands.fold(own | needed_for_type(d.ty), |all, it| all | it);
            }
        }
        let outside = c.loops.len() as u32;
        let note = |s: &mut Self, v: V, user: V, l: u32, marks: u8| {
            s.user_of[v as usize] = user;
            let known = s.used_in[v as usize];
            s.used_in[v as usize] = if known == NONE {
                l
            } else {
                s.common_loop(known, l)
            };
            let own = c.loop_of[s.earliest[v as usize] as usize].min(outside);
            s.marks[v as usize] |=
                marks | ((s.common_loop(own, l) == own) as u8 * USED_IN_OWN_LOOP);
        };
        for &b in &c.order {
            let l = c.loop_of[b as usize].min(outside);
            for &v in &f.block(b).insts {
                let is_access = matches!(f.at(v).op, LOAD | STORE | PREFETCH);
                for (i, it) in f.operands(v).enumerate() {
                    note(
                        self,
                        it,
                        v,
                        l,
                        if is_access && i == 0 { 0 } else { IS_COMPUTED },
                    );
                }
            }
            for &phi in &f.block(b).phis {
                for (&it, &p) in f.operands_of_phi(phi).iter().zip(&f.block(b).preds) {
                    note(
                        self,
                        it,
                        phi,
                        c.loop_of[p as usize].min(outside),
                        IS_COMPUTED,
                    );
                }
            }
        }
        for v in (1..f.insts.n())
            .rev()
            .filter(|&v| f.uses[v] != 0 && f.at(v).floats())
        {
            let d = f.at(v);
            let is_offset = d.op == ADD && f.at(d.b).op == CONST;
            let marks = match d.op {
                LOAD => 0,
                _ if is_offset => self.marks[v as usize] & IS_COMPUTED,
                _ => IS_COMPUTED,
            };
            let l = match self.marks[v as usize] & USED_IN_OWN_LOOP {
                0 => self.used_in[v as usize],
                _ => self.used_in[v as usize].min(c.loop_of[self.earliest[v as usize] as usize]),
            };
            for it in f.operands(v) {
                let is_scaled = d.op == ADD && f.as_op(it, SHL).is_some_and(|it| it.1 <= 3);
                note(self, it, v, l, if is_scaled { 0 } else { marks });
            }
        }
    }
    /// What a phi gets is computed ahead of the branch back, if what it is made of is of no use behind the loop.
    fn place_for_phi(&self, v: V, pred: B, to: B) -> B {
        let (f, c) = (self.f, self.c);
        let [above] = f.block(pred).preds[..] else {
            return pred;
        };
        let l = c.loop_of[to as usize];
        let ends_here = |it: V| {
            let d = f.at(it);
            d.op != PHI || f.block_of[it] != to || self.used_in[it as usize] <= l
        };
        let is_way_back = c.dominates(to, pred) && f.is_empty(pred) && f.end(above).op == BR;
        if !is_way_back || c.loop_of[above as usize] != l || !f.operands(v).all(ends_here) {
            return pred;
        }
        let mut tested = Vec::new();
        (self.needs)(self, f.last(above), above, &mut tested);
        let is_tested =
            |it: V| f.at(it).op == PHI && tested.iter().any(|&other| self.owner(other) == it);
        if f.operands(v).any(is_tested) || !self.may_be_computed_in(v, above) {
            pred
        } else {
            above
        }
    }
    pub(super) fn may_be_computed_in(&self, v: V, b: B) -> bool {
        let needed = self.needed.get(v as usize);
        needed.is_none_or(|it| it & !self.f.features_in(b) == 0)
            && !self.f.ways_past_heads.iter().any(|it| it[1] == b)
    }
    /// As late as possible, or ahead of a loop if it runs less often there.
    fn out_of_loops(&self, v: V, latest: B) -> B {
        let (c, earliest) = (self.c, self.earliest[v as usize]);
        let (mut best, mut l) = (latest, c.loop_of[latest as usize]);
        while let Some(it) = c.loops.get(l as usize)
            && !c.is_in(earliest, l)
            && let ahead = c.idom(it.header)
            && self.may_be_computed_in(v, ahead)
        {
            if self.often[ahead as usize] * 2.0 < self.often[best as usize] {
                best = ahead;
            }
            l = it.parent;
        }
        best
    }
    /// For blocks in the order of `walk`, of which none dominates another. Returns how often it is computed.
    fn spread(&self, v: V, blocks: &[B], out: &mut Vec<B>, depth: u32) -> f32 {
        let c = self.c;
        let above = c.common_dominator(blocks[0], blocks[blocks.len() - 1]);
        let once = self.out_of_loops(v, above);
        let may = self.may_be_computed_in(v, once);
        let cost = if may {
            self.often[once as usize]
        } else {
            f32::INFINITY
        };
        if depth == 0 && !may {
            out.extend(blocks);
            return 0.0;
        } else if blocks.len() == 1 || depth == 0 {
            out.push(once);
            return cost;
        }
        let (count, mut sum, mut rest) = (out.len(), 0.0, blocks);
        while let [first, ..] = *rest {
            let mut child = first;
            while c.idom(child) != above {
                child = c.idom(child);
            }
            let (group, others) = rest.split_at(rest.partition_point(|&b| c.dominates(child, b)));
            sum += self.spread(v, group, out, depth - 1);
            rest = others;
        }
        // A counter that takes its step late needs no second register.
        let f = self.f;
        let steps = f.as_op(v, ADD).is_some_and(|(phi, _)| {
            f.at(phi).op == PHI && f.block(f.block_of[phi]).done & TAKES_SHORT_TURNS != 0
        });
        if sum < cost * if steps { 1.02 } else { 0.9 } {
            return sum;
        }
        out.truncate(count);
        out.push(once);
        cost
    }
    /// The address of a load may be younger than the value into which that is fused.
    fn floats_behind_operands(&self) -> Vec<V> {
        const OPEN: u8 = 1;
        const DONE: u8 = 2;
        let f = self.f;
        let (mut all, mut stack, mut states) = (Vec::new(), Vec::new(), vec![0; f.insts.len()]);
        for first in (1..f.insts.n()).filter(|&v| f.uses[v] != 0 && f.at(v).floats()) {
            stack.push(first);
            while let Some(&v) = stack.last() {
                let state = core::mem::replace(&mut states[v as usize], OPEN);
                if state == 0 {
                    let is_part = |&it: &V| f.at(it).floats() || self.is_fused(it);
                    let parts = f.operands(v).filter(is_part);
                    stack.extend(parts.filter(|&it| states[it as usize] == 0));
                    continue;
                }
                stack.pop();
                states[v as usize] = DONE;
                all.extend((state == OPEN && f.at(v).floats()).then_some(v));
            }
        }
        all
    }
    fn plan<T: Select>(&mut self) -> Lists {
        let (f, c) = (self.f, self.c);
        let (mut last, mut needs) = (vec![0u32; f.insts.len()], vec![[0u32; 2]]);
        let mut needed_in = vec![NONE; f.insts.len()];
        let mut note = |last: &mut [u32], needs: &mut Vec<[u32; 2]>, v: V, b: B, user: V| {
            let known = &mut needed_in[self.owner(v) as usize];
            if self.owner(user) == user {
                *known = if f.at(user).op != PHI && (*known == NONE || *known == b) {
                    b
                } else {
                    NONE - 1
                };
            }
            let before = last[v as usize];
            if f.at(v).floats() && (before == 0 || needs[before as usize][0] != b) {
                last[v as usize] = needs.len() as u32;
                needs.push([b, before]);
            }
        };
        let mut needed = Vec::new();
        for &b in &c.order {
            for &v in &f.block(b).insts {
                needed.clear();
                T::needs(self, v, b, &mut needed);
                needed
                    .iter()
                    .for_each(|&it| note(&mut last, &mut needs, it, b, v));
            }
            for &phi in &f.block(b).phis {
                for (&it, &p) in f.operands_of_phi(phi).iter().zip(&f.block(b).preds) {
                    note(&mut last, &mut needs, it, self.place_for_phi(it, p, b), phi);
                }
            }
        }
        let (mut blocks, mut chosen, mut plan) = (Vec::new(), Vec::new(), Vec::new());
        for v in self.floats_behind_operands().into_iter().rev() {
            let mut at = last[v as usize];
            if at == 0 {
                continue;
            }
            blocks.clear();
            while at != 0 {
                blocks.push(needs[at as usize][0]);
                at = needs[at as usize][1];
            }
            chosen.clear();
            if f.operands(v)
                .any(|it| self.is_fused(it) && !f.at(it).floats())
            {
                chosen.push(self.earliest[v as usize]);
            } else if T::is_trivial(self, v) {
                let ahead = |&b: &B| Some(self.out_of_loops(v, b)).filter(|&it| it != b);
                chosen.extend(blocks.iter().filter_map(ahead));
                chosen.sort_by_number(|&b| c.entered(b));
                chosen.dedup();
                let loops: Vec<u32> = (chosen.iter())
                    .map(|&b| c.loop_of[f.block(b).succs[0] as usize])
                    .collect();
                blocks.retain(|&b| !loops.iter().any(|&l| c.is_in(b, l)));
                chosen.extend(&blocks);
                chosen.sort_by_number(|&b| c.entered(b));
                chosen.dedup();
            } else {
                blocks.sort_by_number(|&b| c.entered(b));
                blocks.dedup_by(|b, above| c.dominates(*above, *b));
                self.spread(v, &blocks, &mut chosen, 32);
            }
            for &b in &chosen {
                plan.push([b, v]);
                needed.clear();
                T::needs(self, v, b, &mut needed);
                needed
                    .iter()
                    .for_each(|&it| note(&mut last, &mut needs, it, b, v));
            }
        }
        self.needed_in = needed_in;
        plan.reverse();
        Lists::of(f.blocks.len(), &plan)
    }
    fn find_zeroed(&mut self, is_zeroed: fn(&Selector<'_>, V) -> bool) {
        let f = self.f;
        let phis = || self.c.order.iter().flat_map(|&b| &f.block(b).phis);
        let phis: Vec<V> = phis().copied().filter(|&it| f.ty(it) == I32).collect();
        for v in (1..f.insts.n()).filter(|&v| f.ty(v) == I32) {
            self.marks[v as usize] |= (f.at(v).op == PHI || is_zeroed(self, v)) as u8 * ZEROED;
        }
        let mut has_changed = true;
        while core::mem::take(&mut has_changed) {
            for &phi in &phis {
                let mut operands = f.operands_of_phi(phi).iter();
                if self.is_zeroed(phi) && !operands.all(|&it| it == 0 || self.is_zeroed(it)) {
                    self.marks[phi as usize] &= !ZEROED;
                    has_changed = true;
                }
            }
        }
    }

    fn copy_to_phis(&mut self, from: B, to: B) {
        let (f, mut operands) = (self.f, Vec::new());
        if f.block(to).phis.is_empty() {
            return;
        }
        let index = f.index_of_pred(to, from);
        for &phi in &f.block(to).phis {
            let (v, ty) = (f.incoming(phi, index), f.ty(phi));
            #[cfg(debug_assertions)]
            if v == 0 {
                let block = &mut self.code.blocks[self.c.entered(from) as usize];
                block.undefined.push(self.register_of[phi as usize]);
            }
            if v != 0 && v != phi {
                let how = [mir::DEF | mir::OR_MEMORY, mir::USE | mir::OR_MEMORY];
                let r = [self.register_of[phi as usize], self.register(v)];
                operands.extend([0, 1].map(|i| Operand {
                    r: r[i],
                    how: how[i],
                    fixed: 0,
                    ty,
                }));
            }
        }
        self.add(MInst::new(mir::COPIES, VOID, 0, 0), &operands);
    }
    /// With their positions.
    fn find_early(&mut self, planned: &[V]) -> Vec<(u32, V)> {
        let (f, b) = (self.f, self.at);
        let (mut early, mut needed) = (Vec::new(), Vec::new());
        for &v in planned {
            self.planned_in[v as usize] = b;
            needed.clear();
            (self.needs)(self, v, b, &mut needed);
            self.note_reads(v, &needed);
            let is_here = |&it: &V| match f.at(it).floats() {
                true => self.marks[it as usize] & EARLY != 0,
                false => f.block_of[it] == b && f.at(it).op != PHI,
            };
            if f.operands(v)
                .any(|it| self.is_fused(it) && !f.at(it).floats())
                || needed.iter().any(|it| f.uses[*it] == 1 && is_here(it))
            {
                self.marks[v as usize] |= EARLY;
                early.push((self.position[v as usize], v));
            }
        }
        for &v in &f.block(b).insts {
            needed.clear();
            (self.needs)(self, v, b, &mut needed);
            self.note_reads(v, &needed);
        }
        if f.end(b).op == BR && !self.compares_at_end() {
            self.keep_for_last(&needed);
        }
        early
    }
    /// The flags that an operand leaves do not do.
    fn compares_at_end(&self) -> bool {
        let (f, end) = (self.f, self.f.end(self.at));
        let condition = f.at(end.a * (end.op == BR) as u32);
        condition.op == CMP && !matches!(f.constant(condition.b), Some(-1..=1))
    }
    /// What ends the life of an operand comes as soon as possible, all else when it is needed.
    fn fill_block(&mut self, planned: &[V], early: &[(u32, V)]) {
        let (f, b, mut needed) = (self.f, self.at, Vec::new());
        let (&end, rest) = f.block(b).insts.split_last().expect("has an end");
        let (mut early, mut done) = (early.iter().peekable(), 0);
        for (&v, i) in rest.iter().zip(1..) {
            if !self.is_fused(v) && self.register_of[v as usize] == 0 && v != done {
                let both = [Some(v), self.partner_of(v)].into_iter().flatten();
                needed.clear();
                (both.clone()).for_each(|it| (self.needs)(self, it, b, &mut needed));
                self.compute_all(&needed);
                self.wait_for_operands(v);
                for it in both {
                    (self.emit)(self, it);
                    if self.register_of[it as usize] == 0 {
                        self.note_done(it);
                        done = it;
                    }
                }
            }
            self.reached = i;
            while let Some(&(_, v)) = early.next_if(|it| it.0 <= i) {
                self.marks[v as usize] &= !EARLY;
                self.compute_all(&[v]);
            }
            self.end_lives();
        }
        needed.clear();
        (self.needs)(self, end, b, &mut needed);
        if self.compares_at_end() {
            self.compute_all(&needed);
        }
        for turn in 0..3 {
            for &v in planned.iter().filter(|it| !needed.contains(it)) {
                if turn == 2 || (self.is_for_later(v) && (turn == 1 || !self.comes_too_soon(v))) {
                    self.compute_all(&[v]);
                }
            }
        }
        self.compute_all(&needed);
        self.forget_lives();
        if let [to] = f.block(b).succs[..] {
            self.copy_to_phis(b, to);
        }
        (self.emit)(self, end);
        self.code.blocks[self.c.entered(b) as usize].end = self.code.insts.len() as u32;
    }
    fn open_block(&mut self, planned: &[V]) {
        for &v in planned {
            if (self.is_trivial)(self, v) {
                self.bind(v, 0);
            }
        }
        self.begin_lives();
        self.code.blocks[self.c.entered(self.at) as usize].first = self.code.insts.len() as u32;
        self.add(MInst::new(mir::LABEL, VOID, 0, 0), &[]);
    }
    fn block<T: Select>(&mut self, b: B, planned: &[V]) {
        self.begin(b);
        let mut early = self.find_early(planned);
        self.find_carries::<T>(planned);
        self.sort_early(&mut early);
        self.open_block(planned);
        if b == 0 {
            T::enter(self);
        }
        self.fill_block(planned, &early);
    }
}

impl<'a> Selector<'a> {
    fn new(
        f: &'a Func,
        c: &'a Cfg,
        world: &'a World<'a>,
        emit: fn(&mut Selector<'_>, V),
        needs: fn(&Selector<'_>, V, B, &mut Vec<V>),
        is_trivial: fn(&Selector<'_>, V) -> bool,
    ) -> (Selector<'a>, Estimate) {
        let (count, mut estimate) = (f.insts.len(), Estimate::of(f, c));
        let mut s = Selector {
            f,
            c,
            world,
            code: Code::default(),
            often: core::mem::take(&mut estimate.often),
            marks: vec![0; count],
            earliest: vec![0; count],
            used_in: vec![NONE; count],
            user_of: vec![0; count],
            position: vec![0; count],
            register_of: vec![0; count],
            planned_in: vec![NONE; count],
            needed_in: Vec::new(),
            lives: Lives::new(count),
            needed: Vec::new(),
            carried: Vec::new(),
            place_in_carried: Vec::new(),
            reached: 0,
            placed: Vec::new(),
            at: 0,
            is_supported: true,
            emit,
            needs,
            is_trivial,
        };
        s.code.new_register(VOID);
        s.survey();
        (s, estimate)
    }
}

/// Uses have just been counted.
pub(super) fn select<'a, T: Select>(
    f: &'a Func,
    c: &'a Cfg,
    world: &'a World<'a>,
    is_zeroed: fn(&Selector<'_>, V) -> bool,
) -> Option<Code> {
    let (mut s, estimate) = Selector::new(f, c, world, T::emit, T::needs, T::is_trivial);
    s.find_zeroed(is_zeroed);
    let variables = f.blocks_with_variables(c, world);
    for &b in &c.walk {
        T::fuse(&mut s, b);
        let (it, number) = (f.block(b), |&b: &B| c.entered(b));
        let phis = it.phis.iter().map(|&phi| s.result(phi)).collect();
        s.code.blocks.push(MBlock {
            succs: it.succs.iter().map(number).collect(),
            preds: it.preds.iter().map(number).collect(),
            chances: estimate.chances_of_successors(b)[..it.succs.len()].to_vec(),
            often: s.often[b as usize],
            label: it.label,
            is_cold: it.is_cold,
            has_avx2: it.has_avx2,
            is_in_loop: c.loop_of[b as usize] != NONE,
            finds_variables: variables[b as usize][0],
            uses_variables: variables[b as usize][1],
            phis,
            ..MBlock::default()
        });
    }
    s.placed.clear();
    for v in (1..f.insts.n()).filter(|&v| f.at(v).op == LOAD && f.at(v).floats() && f.uses[v] == 1)
    {
        let l = s.used_in[v as usize];
        let is_invariant = (l as usize) < c.loops.len() && !c.is_in(s.earliest[v as usize], l);
        s.marks[v as usize] |= (!is_invariant && T::can_be_fused(&s, v)) as u8 * FUSED;
    }
    let plan = s.plan::<T>();
    let mut above = Vec::new();
    for &b in &c.walk {
        while let Some(&(other, count)) = above.last()
            && !c.dominates(other, b)
        {
            above.pop();
            for (v, former) in s.placed.drain(count..).rev() {
                s.register_of[v as usize] = former;
            }
        }
        above.push((b, s.placed.len()));
        s.block::<T>(b, plan.at(b));
    }
    for &way in &f.ways_past_heads {
        let [from, head, empty] = way.map(|b| c.entered(b));
        let (to, often) = (
            s.code.blocks[empty as usize].succs[0],
            s.code.blocks[from as usize].often,
        );
        s.code.blocks[from as usize].succs[0] = to;
        s.code.blocks[to as usize].preds.push(from);
        s.code.blocks[head as usize].preds.retain(|&p| p != from);
        for b in [head, empty] {
            let it = &mut s.code.blocks[b as usize];
            (it.often, it.is_in_loop) = ((it.often - often).max(1e-3), false);
        }
    }
    s.is_supported.then_some(s.code)
}
