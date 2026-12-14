//! Copies of blocks that save branches.
use super::cfg::Cfg;
use super::func::*;
use super::repair::*;
use super::sweep::Sweep;
use crate::ir::*;

/// Whoever comes from the first block to the second goes on to the third.
pub(super) type Shortcut = [B; 3];

impl Func {
    fn is_worth_copying(&self, b: B, most: u32) -> bool {
        let cost = |&v: &V| match self.at(v).op {
            CALL | INSN | ALLOCA | ATOMIC | CMPXCHG => 3,
            PROOF | ASSUME | PART => 0,
            _ => 1,
        };
        self.block(b).label == 0 && self.block(b).insts.iter().map(cost).sum::<u32>() <= most + 1
    }
    /// All but what ends the block goes to the end of the predecessor, which is left without an end and without a successor.
    fn copy_to_pred(&mut self, b: B, pred: B, copier: &mut Copier, repair: &mut Repair) {
        let index = self.index_of_pred(b, pred);
        let end = self.block_mut(pred).insts.pop().expect("has an end");
        self.block_mut(pred).has_avx2 |= self.block(b).has_avx2;
        copier.begin();
        for i in 0..self.block(b).phis.len() {
            let phi = self.block(b).phis[i];
            let value = self.incoming_or_zero(phi, index);
            copier.note(phi, value);
        }
        for i in 0..self.block(b).insts.len() - 1 {
            copier.inst(self, self.block(b).insts[i], pred);
        }
        self.block_mut(pred).insts.push(end);
        let (phis, insts) = (self.block(b).phis.len(), self.block(b).insts.len());
        for i in 0..phis + insts {
            let v = if i < phis {
                self.block(b).phis[i]
            } else {
                self.block(b).insts[i - phis]
            };
            if self.ty(v) != VOID {
                let copy = copier.value(self, v);
                repair.set(self, pred, v, copy);
            }
        }
        self.block_mut(pred).insts.pop();
        self.block_mut(pred).succs.clear();
        self.remove_pred(b, pred);
    }
    /// The block, which had but one predecessor, gets another.
    fn link_as_well(&mut self, from: B, to: B) {
        if let [only] = self.block(to).preds[..]
            && self.block(only).succs.len() > 1
        {
            self.split_edge(only, to);
        }
        self.link(from, to);
    }
}

impl Sweep<'_> {
    /// As it is computed from what has been handed over to the phis of the block.
    fn translated(&mut self, v: V, b: B, index: u32, depth: u32) -> Option<V> {
        let v = self.f.find(v);
        let mut d = *self.f.at(v);
        if !d.floats() {
            return match self.f.block_of[v] == b {
                true if d.op == PHI => Some(self.f.incoming(v, index)).filter(|&it| it != 0),
                true => None,
                false => Some(v),
            };
        } else if d.arity() == 0 || d.op == LOAD {
            return (d.arity() == 0 && d.op != INSN).then_some(v);
        } else if depth == 0 {
            return None;
        }
        d.a = self.translated(d.a, b, index, depth - 1)?;
        if d.arity() >= 2 {
            d.b = self.translated(d.b, b, index, depth - 1)?;
        }
        if d.arity() >= 3 {
            d.c = self.translated(d.c, b, index, depth - 1)?;
        }
        Some(if d == *self.f.at(v) {
            self.resolve(v)
        } else {
            self.f.remake(d)
        })
    }
    pub(super) fn look_for_shortcut(&mut self, from: B, to: B, has_news: bool) {
        let Some(end) = self.f.block(to).insts.last().map(|&it| *self.f.at(it)) else {
            return;
        };
        if !matches!(end.op, BR | SWITCH)
            || !(has_news || self.f.repl[end.a] != 0 || self.f.has_news(end.a, 1))
            || self.f.block(to).preds.len() < 2
            || self.c.is_irreducible
            || (self.c.heads_loop(to) && self.f.block(to).preds.len() != 2)
            || !self.f.is_worth_copying(to, 6)
        {
            return;
        }
        let index = self.f.index_of_pred(to, from);
        let Some(v) = self.translated(end.a, to, index, 4) else {
            return;
        };
        self.catch_up();
        let known = self.facts.known(self.f, v);
        let number = if end.op == BR {
            if known.lo != known.hi {
                return;
            }
            (known.lo == 0) as u32
        } else {
            let mut ranges = (0..end.c).map(|i| self.f.range(&end, i));
            match ranges.find(|it| it.0 <= known.hi && known.lo <= it.1) {
                None => 0,
                Some(it) if it.0 <= known.lo && known.hi <= it.1 => it.2,
                Some(_) => return,
            }
        };
        self.f.block_mut(from).context = 0;
        self.shortcuts
            .push([from, to, self.f.block(to).succs[number as usize]]);
    }
}

/// A sweep has found them, and another has to follow.
pub(super) fn take_shortcuts(f: &mut Func, c: &Cfg, shortcuts: &[Shortcut]) -> bool {
    let (mut copier, mut repair, mut has_changed) = (Copier::default(), Repair::default(), false);
    let mut targets = Vec::new();
    for &[from, b, to] in shortcuts {
        let still_leads_there = f.block(b).succs.contains(&to) || targets.contains(&[b, to]);
        // A loop that is entered behind its head has no other.
        let is_one_too_many = c.heads_loop(b) && f.block(b).preds.len() != 2;
        let stays_in_loop = c.heads_loop(b) && c.is_in(to, c.loop_of[b as usize]);
        let is_on_all_ways_back = || {
            let mut known = f
                .block(b)
                .preds
                .iter()
                .filter(|&&p| (p as usize) < c.index.len());
            known.any(|&p| c.dominates(to, p))
        };
        if f.block(from).succs[..] != [b]
            || f.block(b).preds.len() < 2
            || !still_leads_there
            || is_one_too_many
            || (stays_in_loop
                && (f.block(b).done & ROTATED != 0
                    || f.block(to).succs[..] == [b]
                    || !is_on_all_ways_back()))
            || !f.block(to).phis.is_empty()
            || f.block(to).label != 0
            || !may!(f, "thread {from} {b} {to}")
        {
            continue;
        }
        f.copy_to_pred(b, from, &mut copier, &mut repair);
        f.append(from, Inst::new(JMP, VOID, 0, 0, 0, 0));
        f.link_as_well(from, to);
        if stays_in_loop {
            f.block_mut(to).done |= f.block(b).done | ROTATED;
        }
        targets.push([b, to]);
        has_changed = true;
    }
    if has_changed {
        repair.finish_with(f, Some(c));
    }
    has_changed
}

/// The test at the head of a loop goes to its end, and a copy ahead of it. Loops are in shape.
pub(super) fn rotate_loops(f: &mut Func, c: &Cfg) -> bool {
    let (mut copier, mut repair, mut has_changed) = (Copier::default(), Repair::default(), false);
    for (it, l) in c.loops.iter().zip(0..).filter(|_| !c.is_irreducible) {
        let (head, ahead) = (it.header, c.idom(it.header));
        let (&[x, y], &[yes, no]) = (&f.block(head).preds[..], &f.block(head).succs[..]) else {
            continue;
        };
        if [x, y, yes, no]
            .iter()
            .any(|&it| it as usize >= c.index.len())
        {
            continue;
        }
        let (back, inside) = (
            if x == ahead { y } else { x },
            if c.is_in(yes, l) { yes } else { no },
        );
        let is_in = |b: B| b as usize >= c.index.len() || c.is_in(b, l);
        let leaves = |b: &B| !f.block(*b).succs.iter().all(|&to| is_in(to));
        let tests_at_end =
            f.is_empty(back) && matches!(&f.block(back).preds[..], [only] if leaves(only));
        if f.end(head).op != BR
            || c.is_in(yes, l) == c.is_in(no, l)
            || tests_at_end
            || f.block(head).done & ROTATED != 0
            || f.block(ahead).succs[..] != [head]
            || !f.is_worth_copying(head, 8)
            || !f.block(yes).phis.is_empty()
            || !f.block(no).phis.is_empty()
            || !may!(f, "rotate {head}")
        {
            continue;
        }
        f.copy_to_pred(head, ahead, &mut copier, &mut repair);
        let guard = copier.inst(f, f.last(head), ahead);
        f.insts[guard].fl |= GUARDS_LOOP;
        for to in [yes, no] {
            let between = f.new_block();
            f.block_mut(between).is_cold = f.block(to).is_cold;
            f.link(ahead, between);
            f.append(between, Inst::new(JMP, VOID, 0, 0, 0, 0));
            f.link_as_well(between, to);
        }
        f.block_mut(inside).done = f.block(head).done | ROTATED;
        has_changed = true;
    }
    if has_changed {
        repair.finish(f);
    }
    has_changed
}

/// Those that lead from the head of the loop to the block in few steps, where nothing else can come from.
fn short_way_to(f: &Func, c: &Cfg, mut b: B, l: u32) -> Option<Vec<B>> {
    let mut way = Vec::new();
    while way.len() < 5 && c.loop_of.get(b as usize) == Some(&l) && matches!(f.end(b).op, BR | JMP)
    {
        let is_plain =
            |&v: &V| !matches!(f.at(v).op, CALL | ALLOCA | ATOMIC | CMPXCHG | COPY | ZERO);
        if f.block(b).is_cold
            || f.block(b).insts.len() > 6
            || !f.block(b).insts.iter().all(is_plain)
        {
            return None;
        }
        let end = f.end(b);
        if end.op == BR && (end.fl & GUARDS_LOOP != 0 || f.is_invariant(end.a, c, l, 6)) {
            return None;
        }
        way.push(b);
        if b == c.loops[l as usize].header {
            return Some(way);
        }
        let [above] = f.block(b).preds[..] else {
            return None;
        };
        let (end, is_first) = (f.end(above), f.block(above).succs[0] == b);
        if end.op == BR && end.x == if is_first { UNLIKELY } else { LIKELY } {
            return None;
        }
        b = above;
    }
    None
}

/// The turns that skip most of a loop get a loop of their own. Loops are in shape.
pub(super) fn separate_short_turns(f: &mut Func, c: &Cfg) -> bool {
    const LEAST_TO_SKIP: usize = 24;
    let (mut copier, mut repair, mut has_changed) = (Copier::default(), Repair::default(), false);
    for (it, l) in c.loops.iter().zip(0..).filter(|_| !c.is_irreducible) {
        let (head, ahead) = (it.header, c.idom(it.header));
        let [x, y] = f.block(head).preds[..] else {
            continue;
        };
        let back = if x == ahead { y } else { x };
        let meeting = match f.block(back).preds[..] {
            [test] if f.is_empty(back) => test,
            _ => back,
        };
        let exit = f
            .block(meeting)
            .succs
            .iter()
            .copied()
            .find(|&to| !c.is_in(to, l));
        if f.block(meeting).preds.len() < 2
            || c.heads_loop(meeting)
            || f.block(head).label != 0
            || f.block(head).is_cold
            || (meeting != back) != exit.is_some()
            || !matches!(f.end(meeting).op, BR | JMP)
            || exit.is_some_and(|to| !f.block(to).phis.is_empty() || f.block(to).label != 0)
            || !f.is_worth_copying(meeting, 4)
        {
            continue;
        }
        let ways = f
            .block(meeting)
            .preds
            .iter()
            .filter_map(|&p| short_way_to(f, c, p, l));
        let ways: Vec<Vec<B>> = ways.collect();
        let is_skipped = |b: &&B| {
            ![meeting, back].contains(b)
                && !ways.iter().any(|it| it.contains(b))
                && !f.block(**b).is_cold
        };
        let cost = |&b: &B| {
            let calls = f
                .block(b)
                .insts
                .iter()
                .filter(|&&v| f.at(v).op == CALL)
                .count();
            f.block(b).insts.len() + (calls + c.heads_loop(b) as usize) * LEAST_TO_SKIP
        };
        if ways.is_empty()
            || ways.len() == f.block(meeting).preds.len()
            || it.blocks.iter().filter(is_skipped).map(cost).sum::<usize>() < LEAST_TO_SKIP
            || !may!(f, "separate {head}")
        {
            continue;
        }
        let from = f.gather(&ways.iter().map(|it| it[0]).collect::<Vec<B>>(), meeting);
        f.copy_to_pred(meeting, from, &mut copier, &mut repair);
        copier.inst(f, f.last(meeting), from);
        for i in 0..f.block(meeting).succs.len() {
            let (to, between) = (f.block(meeting).succs[i], f.new_block());
            f.link(from, between);
            f.append(between, Inst::new(JMP, VOID, 0, 0, 0, 0));
            if Some(to) == exit {
                f.block_mut(between).is_cold = f.block(to).is_cold;
                f.link_as_well(between, to);
            } else {
                f.add_pred(head, between, f.index_of_pred(head, back));
                f.block_mut(between).succs.push(head);
            }
        }
        let outer = f.gather(&[ahead, back], head);
        f.block_mut(outer).done = f.block(head).done;
        f.block_mut(head).done |= TAKES_SHORT_TURNS;
        has_changed = true;
    }
    if has_changed {
        repair.finish(f);
    }
    has_changed
}
