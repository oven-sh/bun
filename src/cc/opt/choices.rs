//! Branches that become values, or a part of other branches.
use super::World;
use super::alias::Objects;
use super::cfg::Cfg;
use super::func::*;
use super::known::*;
use crate::ir::*;
use bun_sort::SortByNumber;

const MOST_STEPS_FOR_TEST: u32 = 2;

impl Func {
    /// What it takes to compute the value, apart from those that are `at_hand`.
    fn cost_of_computing(&self, v: V, at_hand: &dyn Fn(V) -> bool, depth: u32) -> u32 {
        let v = self.find(v);
        let d = self.at(v);
        if !d.floats() || d.arity() == 0 && d.op != INSN || at_hand(v) {
            return 0;
        }
        let own = match d.op {
            _ if depth == 0 => return 100,
            DIV..=UMOD | SQRT | INSN | U2F | F2U => return 100,
            ZEXT | TRUNC => 0,
            MUL | SELECT | CMP | LOAD | I2F | F2I | F2F => 2,
            _ => 1,
        };
        own + self
            .operands(v)
            .skip(self.as_extreme(v).is_some() as usize)
            .map(|it| self.cost_of_computing(it, at_hand, depth - 1))
            .sum::<u32>()
    }
    pub(super) fn is_made_of(&self, v: V, part: V, depth: u32) -> bool {
        let v = self.find(v);
        v == part
            || (depth != 0
                && self.at(v).floats()
                && self
                    .operands(v)
                    .any(|it| self.is_made_of(it, part, depth - 1)))
    }
    /// It is needed for the branch at the end of the block or just ahead of it, or computed ahead of the loop.
    fn is_computed_by(&self, b: B, v: V) -> bool {
        let above = match self.block(b).preds[..] {
            [p] => self.block(p).insts.last(),
            _ => None,
        };
        let mut last = self.block(b).insts.iter().rev().take(4).chain(above);
        self.rank[v] < self.rank[self.last(b)]
            || (self.uses[v] > 1
                && last.any(|&it| self.operands(it).any(|it| self.is_made_of(it, v, 3))))
    }
    /// Where it leads, if it does nothing else.
    fn merely_leads_to(&self, b: B) -> Option<B> {
        (self.is_empty(b) && self.block(b).label == 0).then(|| self.block(b).succs[0])
    }
    /// The phis of the block get the same from both.
    fn hand_over_the_same(&self, to: B, a: B, b: B) -> bool {
        let (x, y) = (self.index_of_pred(to, a), self.index_of_pred(to, b));
        let mut phis = self.block(to).phis.iter();
        phis.all(|&phi| self.find(self.incoming(phi, x)) == self.find(self.incoming(phi, y)))
    }
    /// What both ways do last is done where they meet.
    fn sink_what_is_common(&mut self, join: B) -> bool {
        let [x, y] = self.block(join).preds[..] else {
            return false;
        };
        let mut has_changed = false;
        while let (&[.., a, _], &[.., b, _]) = (&self.block(x).insts[..], &self.block(y).insts[..])
        {
            let (p, q) = (*self.at(a), *self.at(b));
            if (p.op, p.fl, q.op, q.fl, q.x) != (STORE, 0, STORE, 0, p.x)
                || self.find(p.a) != self.find(q.a)
            {
                break;
            }
            let value = self.phi_of(join, self.ty(p.b), &[p.b, q.b]);
            self.insert(join, 0, Inst { b: value, ..p });
            for it in [x, y] {
                let count = self.block(it).insts.len();
                self.block_mut(it).insts.remove(count - 2);
            }
            has_changed = true;
        }
        has_changed
    }
    /// The address is read or written in any case.
    fn is_accessed_around(&self, [b, join]: [B; 2], load: &Inst) -> bool {
        let goes_on = |&&v: &&V| match self.at(v).op {
            LOAD | STORE => self.at(v).fl & (VOLATILE | IN_ORDER) == 0,
            op => matches!(
                op,
                NOP | PROOF | ASSUME | PREFETCH | COPY | ZERO | DIV..=UMOD | BR
            ),
        };
        let (ahead, behind) = (&self.block(b).insts, &self.block(join).insts);
        let mut near = (ahead.iter().rev().take_while(goes_on).take(8))
            .chain(behind.iter().take_while(goes_on).take(8));
        near.any(|&v| {
            let d = self.at(v);
            matches!(d.op, LOAD | STORE)
                && self.find(d.a) == self.find(load.a)
                && self.bytes_of(d.x) >= self.bytes_of(load.x)
        })
    }
    /// What both ways read first is read ahead of the branch. So is what one reads, if that is all it does.
    fn hoist_loads(&mut self, b: B, objects: &Objects<'_>) -> bool {
        let [x, y] = [self.block(b).succs[0], self.block(b).succs[1]];
        let mut has_changed = false;
        let is_plain = |d: &Inst| d.op == LOAD && d.fl & (VOLATILE | IN_ORDER) == 0;
        let mut hoist = |f: &mut Func, from: B| {
            let v = f.block_mut(from).insts.remove(0);
            let at = f.block(b).insts.len() - 1;
            f.block_mut(b).insts.insert(at, v);
            f.block_of[v] = b;
            has_changed = true;
            v
        };
        loop {
            let (p, q) = (self.block(x).insts[0], self.block(y).insts[0]);
            let (d, e) = (self.at(p), self.at(q));
            if !is_plain(d) || !is_plain(e) || (self.find(d.a), d.x) != (self.find(e.a), e.x) {
                break;
            }
            self.insts[p].fl &= self.at(q).fl;
            hoist(self, x);
            self.block_mut(y).insts.remove(0);
            self.replace(q, p);
        }
        for (it, other) in [(x, y), (y, x)] {
            if let [load, _] = self.block(it).insts[..]
                && is_plain(self.at(load))
                && self.fits_in(self.ty(load), b)
                && self.can_be_computed_in(self.at(load).a, [it, b])
                && self.end(b).x == 0
                && self
                    .merely_leads_to(other)
                    .is_some_and(|to| self.block(it).succs[..] == [to])
                && self.block(self.block(it).succs[0]).phis.len() == 1
                && (objects.is_always_there(self, &objects.place_of(self, self.at(load)))
                    || self.is_accessed_around([b, self.block(it).succs[0]], self.at(load)))
            {
                self.insts[load].fl &= !IS_ALIGNED;
                hoist(self, it);
            }
        }
        has_changed
    }
    fn choose_without_branch(&mut self, b: B) -> bool {
        let (end, [x, y]) = (
            *self.end(b),
            [self.block(b).succs[0], self.block(b).succs[1]],
        );
        let Some(join) = self
            .merely_leads_to(x)
            .filter(|&it| Some(it) == self.merely_leads_to(y))
        else {
            return false;
        };
        let (yes, no, condition) = (
            self.index_of_pred(join, x),
            self.index_of_pred(join, y),
            self.find(end.a),
        );
        let (mut cost, mut chosen, test) = (0, Vec::new(), *self.at(condition));
        for phi in self.block(join).phis.clone() {
            let (p, q) = (
                self.find(self.incoming(phi, yes)),
                self.find(self.incoming(phi, no)),
            );
            if p == q || (p.min(q) == 0 && (self.ty(phi) > I64 || self.will_do_for(phi, p.max(q))))
            {
                chosen.push((phi, p.max(q), p.max(q)));
                continue;
            } else if self.block(x).has_avx2 != self.block(y).has_avx2 {
                return false;
            }
            let [p, q] = [p, q].map(|it| if it == 0 { self.zero(self.ty(phi)) } else { it });
            let are_compared =
                test.op == CMP && [(p, q), (q, p)].contains(&(test.a, test.b)) && self.ty(p) != F80;
            let is_cheap = (self.is_arm64() && self.ty(phi) <= F64)
                || self.yields_mask_for(condition, self.ty(phi));
            if self.ty(phi) > I64 && !(are_compared || is_cheap) {
                return false;
            }
            let own_cost = |v: V, other: V| {
                let is_free = |it: V| self.is_computed_by(b, it) || self.is_made_of(other, it, 4);
                self.cost_of_computing(v, &is_free, 4)
            };
            cost += 1 + own_cost(p, q) + own_cost(q, p);
            chosen.push((phi, p, q));
        }
        let is_foreseen = end.x != 0 || self.block(x).is_cold != self.block(y).is_cold;
        if cost > if is_foreseen { 0 } else { 5 } {
            return false;
        }
        for (phi, p, q) in chosen {
            let value = if p == q {
                p
            } else {
                self.select(condition, p, q)
            };
            self.set_incoming(phi, yes, value);
        }
        self.block_mut(x).has_avx2 &= self.block(y).has_avx2;
        self.only_go_to(b, 0);
        self.detach(y);
        true
    }
    /// The next test is all that the block does.
    fn merely_tests(&self, b: B) -> bool {
        self.block(b).insts.len() == 1 && self.block(b).preds.len() == 1 && self.block(b).label == 0
    }
    fn length_of_alternatives(&self, v: V) -> u32 {
        let d = self.at(v);
        match d.op {
            CMP if d.floats() && self.ty(d.a) <= F64 => 1,
            OR if d.fl & FINAL != 0 => 1 + self.length_of_alternatives(d.b),
            _ => 100,
        }
    }
    /// Two tests in a row, each of which may lead to the same place.
    fn join_tests(&mut self, b: B, chains_in: Option<&Cfg>) -> bool {
        for first in 0..2 {
            let (out, next) = (self.block(b).succs[first], self.block(b).succs[1 - first]);
            let Some(goal) = self.merely_leads_to(out) else {
                continue;
            };
            if !self.merely_tests(next)
                || self.end(next).op != BR
                || self.block(next).has_avx2 != self.block(b).has_avx2
            {
                continue;
            }
            for second in 0..2 {
                let (also_out, rest) = (
                    self.block(next).succs[second],
                    self.block(next).succs[1 - second],
                );
                if self.merely_leads_to(also_out) != Some(goal)
                    || !self.hand_over_the_same(goal, out, also_out)
                {
                    continue;
                }
                let (p, q) = (self.find(self.end(b).a), self.find(self.end(next).a));
                let p = if first == 0 { p } else { self.negated(p) };
                let q = if second == 0 { q } else { self.negated(q) };
                let cost = |v: V| self.cost_of_computing(v, &|v| self.is_computed_by(b, v), 5);
                let either = if self.at(p).op != CMP {
                    continue;
                } else if let Some(c) = chains_in {
                    let l = c.loop_of[b as usize];
                    let is_foreseen = self.end(b).x | self.end(next).x != 0
                        || [goal, next, rest]
                            .iter()
                            .any(|&it| self.block(it).is_cold || (l != NONE && !c.is_in(it, l)));
                    let count = self.length_of_alternatives(q);
                    if is_foreseen || count > 3 || cost(q) > MOST_STEPS_FOR_TEST * count {
                        continue;
                    }
                    self.intern(Inst::new(OR, I32, 0, p, q, 0).with(FINAL))
                } else if self.at(q).op == CMP
                    && cost(q) <= 4
                    && let Some(either) = self.both_conditions(OR, p, q)
                {
                    either
                } else {
                    continue;
                };
                let last = self.last(b);
                self.insts[last] = Inst::new(BR, VOID, 0, either, 0, 0);
                self.block_mut(b).succs = vec![out, rest];
                self.block_mut(out).has_avx2 &= self.block(also_out).has_avx2;
                self.replace_pred(rest, next, b);
                self.detach(also_out);
                let it = self.block_mut(next);
                (it.insts, it.succs, it.preds) = (Vec::new(), Vec::new(), Vec::new());
                return true;
            }
        }
        false
    }
    /// The value, the first and the last for which the branch goes to the first block, and the other one.
    fn as_case(&self, b: B) -> Option<(V, [i64; 2], [B; 2])> {
        const MOST_VALUES: i64 = 64;
        let (end, succs) = (self.end(b), &self.block(b).succs);
        let condition = self.find(end.a);
        if end.op != BR
            || end.x != 0
            || self.at(condition).op != CMP
            || self.ty(self.at(condition).a) > I64
        {
            return None;
        }
        let (v, first, last) = self.as_range(condition)?;
        let signed = |it: u64| wrap(self.ty(v), it as i64);
        let is_small =
            |[first, last]: [i64; 2]| first <= last && last.saturating_sub(first) < MOST_VALUES;
        let (holds, fails) = (
            [signed(first), signed(last)],
            [signed(last.wrapping_add(1)), signed(first.wrapping_sub(1))],
        );
        match (is_small(holds), is_small(fails)) {
            (true, _) => Some((v, holds, [succs[0], succs[1]])),
            (_, true) => Some((v, fails, [succs[1], succs[0]])),
            _ => None,
        }
    }
    /// Of comparisons of the same value with constants.
    fn make_switch(&mut self, b: B) -> bool {
        let Some((v, range, [to, mut rest])) = self.as_case(b) else {
            return false;
        };
        let (mut cases, mut tests) = (vec![(range, to)], Vec::new());
        while self.merely_tests(rest)
            && let Some((other, range, [to, next])) = self.as_case(rest)
            && other == v
            && cases
                .iter()
                .all(|it| it.0[1] < range[0] || range[1] < it.0[0])
        {
            cases.push((range, to));
            tests.push(rest);
            rest = next;
        }
        if cases.len() < 3 {
            return false;
        }
        let succs: Vec<B> = [rest]
            .into_iter()
            .chain(cases.iter().map(|it| it.1))
            .collect();
        succs
            .iter()
            .for_each(|&to| self.block_mut(to).preds = vec![b]);
        for it in tests {
            let it = self.block_mut(it);
            (it.insts, it.succs, it.preds) = (Vec::new(), Vec::new(), Vec::new());
        }
        let mut ranges: Vec<_> = cases
            .iter()
            .zip(1..)
            .map(|(it, number)| (it.0, number))
            .collect();
        ranges.sort_by_number(|it| it.0);
        let (at, last) = (self.extra.n(), self.last(b));
        ranges
            .into_iter()
            .for_each(|(it, number)| self.add_range(at, it[0], it[1], number));
        self.insts[last] = Inst::new(
            SWITCH,
            VOID,
            0,
            v,
            at,
            (self.extra.n() - at) / WORDS_OF_RANGE,
        );
        self.block_mut(b).succs = succs;
        true
    }
    /// Those that come to the same.
    fn join_cases(&mut self, b: B) -> bool {
        let (succs, d) = (self.block(b).succs.clone(), *self.end(b));
        let mut goals: Vec<(B, usize)> = Vec::new();
        let (mut numbers, mut kept) = (Vec::new(), Vec::new());
        for &to in &succs {
            let goal = self.merely_leads_to(to);
            let is_same = |it: &&(B, usize)| {
                Some(it.0) == goal && self.hand_over_the_same(it.0, kept[it.1], to)
            };
            if let Some(same) = goals.iter().rev().take(16).find(is_same) {
                numbers.push(same.1 as u32);
                self.detach(to);
                self.block_mut(to).preds.clear();
                continue;
            }
            goals.extend(goal.map(|it| (it, kept.len())));
            numbers.push(kept.len() as u32);
            kept.push(to);
        }
        if kept.len() == succs.len() {
            return false;
        }
        let (at, last) = (self.extra.n(), self.last(b));
        for i in 0..d.c {
            let (first, last, to) = self.range(&d, i);
            if numbers[to as usize] != 0 {
                self.add_range(at, first, last, numbers[to as usize]);
            }
        }
        (self.insts[last].b, self.insts[last].c) = (at, (self.extra.n() - at) / WORDS_OF_RANGE);
        if kept.len() == 1 {
            self.insts[last] = Inst::new(JMP, VOID, 0, 0, 0, 0);
        }
        self.block_mut(b).succs = kept;
        true
    }
}

/// Uses have been counted, and a sweep has to follow. Edges may have gone since `c` has been made.
pub(super) fn save_branches(f: &mut Func, order: &[B], c: &Cfg, world: &World<'_>) -> bool {
    let (mut has_changed, objects) = (false, Objects::unknown(world));
    for &b in order {
        if !f.block(b).insts.is_empty() && f.end(b).op == BR && may!(f, "switch {b}") {
            has_changed |= f.make_switch(b);
        }
    }
    for &b in order.iter().rev() {
        if f.block(b).insts.is_empty() || !may!(f, "choice {b}") {
            continue;
        } else if !c.heads_loop(b) && !c.is_irreducible {
            has_changed |= f.sink_what_is_common(b);
        }
        let end = f.end(b);
        has_changed |= match end.op {
            BR => {
                f.hoist_loads(b, &objects) | (f.choose_without_branch(b) || f.join_tests(b, None))
            }
            SWITCH => f.join_cases(b),
            _ => false,
        };
    }
    has_changed
}

/// ARM64 can make a comparison depend on the one before. Uses have been counted, and a sweep has to follow.
pub(super) fn chain_tests(f: &mut Func, c: &Cfg) -> bool {
    let mut has_changed = false;
    for &b in c.order.iter().rev() {
        has_changed |= !f.block(b).insts.is_empty()
            && f.end(b).op == BR
            && may!(f, "chain {b}")
            && f.join_tests(b, Some(c));
    }
    has_changed
}
