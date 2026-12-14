//! Goes through the blocks, each behind those that dominate it, and makes everything simpler.
use super::World;
use super::cfg::Cfg;
use super::facts::Facts;
use super::fold::after_division_of_halves;
use super::func::*;
use super::known::*;
use super::thread::Shortcut;
use crate::ir::*;
use crate::util::UVec;

pub(super) struct Sweep<'a> {
    pub(super) f: &'a mut Func,
    pub(super) c: &'a Cfg,
    pub(super) world: &'a World<'a>,
    pub(super) facts: Facts,
    stack: Vec<V>,
    /// By the number in `c` of a phi: what has come in so far.
    arrived: Vec<Option<Known>>,
    pub(super) has_changed: bool,
    looks_for_shortcuts: Search,
    pub(super) shortcuts: Vec<Shortcut>,
    /// The blocks that dominate this one, the number of facts ahead of each, and the hash of the conditions behind it.
    above: Vec<(B, usize, u32)>,
    /// How many of them have told their facts.
    learned: usize,
    /// The same conditions have held in the last sweep, which has seen the instruction.
    is_settled: bool,
    at_phis_of: B,
    /// By block.
    has_other_preds: Vec<bool>,
}

#[derive(Copy, Clone, PartialEq)]
pub(super) enum Search {
    Nowhere,
    WhereThereAreNews,
    Everywhere,
}

fn mixed(hash: u32, v: u32) -> u32 {
    (hash.rotate_left(13) ^ v).wrapping_mul(0x9e37_79b1) | 1
}

impl Func {
    pub(super) fn is_removable(&self, v: V) -> bool {
        let d = self.at(v);
        match d.op {
            LOAD => d.fl & (VOLATILE | IN_ORDER) == 0,
            ADD..=BITCAST => self.flags & FN_STRICT == 0,
            INSN => d.x as u32 & (P_WRITES | P_STAYS) == 0,
            CALL => d.fl & IS_SURE_TO_RETURN != 0,
            PARAM | PART | ALLOCA | SPSAVE | ASSUME | NOP => true,
            _ => false,
        }
    }
    pub(super) fn leaves_no_trace(&self, v: V) -> bool {
        self.is_removable(v) || self.at(v).op == PROOF
    }
    /// The hash of the conditions that hold in the block, from that at the end of the one that dominates it.
    fn context_of(&self, b: B, above: u32) -> u32 {
        let [p] = self.block(b).preds[..] else {
            return above;
        };
        let (end, succs) = (self.end(p), &self.block(p).succs);
        match end.op {
            BR => {
                let ranges = self.operands(end.a).take(2).map(|it| self.known[it]);
                let ranges = ranges.fold(above, |all, it| {
                    mixed(mixed(all, it.lo as u32), it.hi as u32)
                });
                mixed(ranges, end.a * 2 + (succs[0] == b) as u32)
            }
            SWITCH => {
                let number = succs.iter().position(|&it| it == b).expect("leads there");
                mixed(mixed(mixed(above, end.a), end.b), number as u32)
            }
            _ => above,
        }
    }
    /// It is a copy of what has been swept.
    pub(super) fn take_for_swept(&mut self, c: &Cfg) {
        let mut at_end = vec![1; self.blocks.len()];
        for &b in &c.order {
            let context = self.context_of(b, at_end[c.idom(b) as usize]);
            let assumed = self
                .block(b)
                .insts
                .iter()
                .map(|&v| self.at(v))
                .filter(|d| d.op == ASSUME);
            at_end[b as usize] = assumed.fold(context, |all, d| mixed(all, d.a));
            let it = self.block_mut(b);
            (it.context, it.preds_seen) = (context, it.preds.len() as u32);
        }
        self.begin_epoch();
        self.end_epoch();
    }
    /// About all that floats and is made of one of these.
    pub(super) fn note_news_about(&mut self, op: u8) {
        let mut is_meant = vec![false; self.insts.len()];
        for v in 1..self.insts.n() {
            if self.at(v).floats()
                && (self.at(v).op == op || self.operands(v).any(|it| is_meant[it as usize]))
            {
                is_meant[v as usize] = true;
                self.note_news(v);
            }
        }
    }
    /// Does away with what is not used. True if what may be taken apart is only used once by now.
    pub(super) fn count_uses(&mut self, order: &[B]) -> bool {
        let mut uses = UVec::new(self.insts.len() * 5 / 4);
        uses.resize(self.insts.n(), 0u8);
        let mut work = Vec::new();
        for &b in order {
            let block = &self.blocks[b as usize];
            work.extend(block.insts.iter().filter(|&&v| !self.is_removable(v)));
            while let Some(v) = work.pop() {
                for it in self.operands(v) {
                    if uses[it] == 0 && it != 0 {
                        let d = self.at(it);
                        if d.floats() || d.op == PHI || self.is_removable(it) {
                            work.push(it);
                        }
                    }
                    uses[it] = uses[it].saturating_add(1);
                }
            }
        }
        self.first_uncounted = self.insts.n();
        let (old, mut has_news) = (core::mem::replace(&mut self.uses, uses), false);
        for &b in order {
            let mut block = core::mem::take(self.block_mut(b));
            block.phis.retain(|&v| self.uses[v] != 0);
            block.insts.retain(|&v| {
                self.uses[v] != 0
                    || !self.is_removable(v)
                    || (self.at(v).op == ASSUME && self.is_at_hand(self.at(v).a, 3))
            });
            let assumed = block.insts.iter().map(|&v| self.at(v));
            work.extend(assumed.filter(|d| d.op == ASSUME).map(|d| d.a));
            *self.block_mut(b) = block;
        }
        // An assumption keeps nothing alive, but what it is about has to stay what it is.
        while let Some(v) = work.pop() {
            match self.uses[v] {
                0 => work.extend(self.operands(v)),
                count => self.uses[v] = count.saturating_add(1),
            }
        }
        for v in 1..self.insts.n() {
            if self.uses[v] == 1 && old[v] > 1 && (ADD..=SELECT).contains(&self.at(v).op) {
                self.note_news(v);
                has_news = true;
            }
        }
        has_news
    }
    /// In its simplest form, made of nothing that has been replaced.
    fn resolve(&mut self, v: V, world: &World<'_>, stack: &mut Vec<V>) -> V {
        let v = self.find(v);
        if self.is_current(v) {
            return v;
        }
        stack.push(v);
        while let Some(&top) = stack.last() {
            let count = stack.len();
            let operands = self.operands(top).map(|it| self.find(it));
            stack.extend(operands.filter(|&it| !self.is_current(it)));
            if stack.len() != count {
                continue;
            }
            stack.pop();
            if self.is_current(top) {
                continue;
            } else if !self.is_outdated(top) {
                self.mark_current(top);
                continue;
            }
            let (d, first_new) = (self.with_operands(top, |f, it| f.find(it)), self.insts.n());
            let made = match d.op {
                LOAD => world
                    .constant_at(self, &d)
                    .unwrap_or_else(|| self.intern(d)),
                _ => self.remake(d),
            };
            self.mark_current(top);
            self.note_news(top);
            if made != top {
                self.uses[made] *= (made < first_new) as u8;
                self.replace(top, made);
            }
        }
        self.find(v)
    }
    /// With the uses that have just been counted. True if a sweep has to follow.
    pub(super) fn fold_again(&mut self, world: &World<'_>) -> bool {
        let (mut has_changed, mut stack) = (false, Vec::new());
        self.begin_epoch();
        for v in 1..self.insts.n() {
            if self.uses[v] != 0 && self.at(v).floats() {
                has_changed |= self.resolve(v, world, &mut stack) != v;
            }
        }
        self.end_epoch();
        has_changed
    }
    /// They may have come up behind the phi in the sweep before.
    fn has_news_from_loop(&self, phi: V) -> bool {
        let has_news = |v: V| self.repl[v] != 0 || self.has_news(v, 1);
        has_news(phi) || self.operands(phi).any(has_news)
    }
    /// It can be computed from what is used anyway.
    fn is_at_hand(&self, v: V, depth: u32) -> bool {
        self.uses[v] != 0
            || (self.at(v).floats()
                && depth != 0
                && self.operands(v).all(|it| self.is_at_hand(it, depth - 1)))
    }
    /// Nothing that can be told happens before it comes to what never runs.
    pub(super) fn never_runs(&self, b: B) -> bool {
        let Some((end, rest)) = self.block(b).insts.split_last() else {
            return false;
        };
        let d = self.at(*end);
        (d.op, d.x) == (STOP, NEVER_RUNS)
            && rest.iter().all(|&v| {
                self.leaves_no_trace(v) || (self.at(v).op == STORE && self.at(v).fl & VOLATILE == 0)
            })
    }
}

impl Sweep<'_> {
    pub(super) fn resolve(&mut self, v: V) -> V {
        self.f.resolve(v, self.world, &mut self.stack)
    }
    /// Facts are not gathered until they are needed.
    pub(super) fn catch_up(&mut self) {
        while let Some(it) = self.above.get_mut(self.learned) {
            let (f, b) = (&*self.f, it.0);
            it.1 = self.facts.count();
            self.learned += 1;
            if let [p] = f.block(b).preds[..]
                && !self.c.dominates(b, p)
            {
                self.facts.learn_from_edge(f, p, b);
            }
            let insts = if b == self.at_phis_of {
                &[][..]
            } else {
                &f.block(b).insts
            };
            let assumed = insts.iter().map(|&v| f.at(v)).filter(|d| d.op == ASSUME);
            assumed.for_each(|d| self.facts.learn(f, d.a, true));
        }
    }
    /// It is about to be added to the block.
    fn assume(&mut self, condition: V) {
        if self.learned == self.above.len() {
            self.facts.learn(self.f, condition, true);
        }
        let it = self.above.last_mut().expect("has this block");
        it.2 = mixed(it.2, condition);
    }
    /// Whoever moves or replaces values takes no notice of assumptions.
    fn is_within_reach(&self, condition: V, b: B) -> bool {
        const MOST_VALUES: usize = 64;
        let (f, mut all, mut next) = (&*self.f, vec![condition], 0);
        while let Some(&v) = all.get(next) {
            next += 1;
            if f.at(v).floats() {
                for it in f.operands(v) {
                    all.extend((!all.contains(&it)).then_some(it));
                }
            } else if !f.has_been_passed(v) || !self.c.dominates(f.block_of[v], b) {
                return false;
            }
            if all.len() > MOST_VALUES {
                return false;
            }
        }
        true
    }
    fn operand(&mut self, old: V) -> V {
        let v = self.resolve(old);
        if self.is_settled && v == old && !self.f.has_news(v, 0) {
            return v;
        }
        self.catch_up();
        self.facts.apply(self.f, v).0
    }

    fn known_at_head(&mut self, head: B, phi: V, first: Known) -> Known {
        let (ty, so_far) = (self.f.ty(phi), self.f.known[phi]);
        let mut found = self.comes_back(head, phi, first, first);
        if found == first {
            return first;
        }
        let (falls, rises, mut bounds) = (found.lo < first.lo, found.hi > first.hi, so_far);
        for turn in 0..3 {
            let low = !(u64::MAX.checked_shl(found.low_zeros()).unwrap_or(0));
            let assumed = Known {
                lo: if falls { bounds.lo } else { first.lo },
                hi: if rises { bounds.hi } else { first.hi },
                zeros: if falls || rises || turn != 0 {
                    low
                } else {
                    found.zeros
                },
            };
            let assumed = assumed.settled(ty);
            found = self.comes_back(head, phi, assumed, first).settled(ty);
            if assumed.or(found) == assumed {
                return found;
            }
            // The test of the loop tells how far it gets.
            bounds = found;
        }
        so_far
    }
    /// What holds for the phi behind a turn of the loop, ahead of which it is as assumed.
    fn comes_back(&mut self, head: B, phi: V, assumed: Known, first: Known) -> Known {
        let (f, c, facts) = (&*self.f, self.c, &mut self.facts);
        let mut all = first;
        for (&p, &v) in f.block(head).preds.iter().zip(f.operands_of_phi(phi)) {
            if !c.dominates(head, p) {
                continue;
            }
            let (count, mut at) = (facts.count(), p);
            facts.narrow(f, phi, assumed, 0, 0);
            for _ in 0..6 {
                match f.block(at).preds[..] {
                    [above] => {
                        facts.learn_from_edge(f, above, at);
                        at = above;
                    }
                    _ if at == head => break,
                    _ => at = c.idom(at),
                }
            }
            all = all.or(facts.known_below(f, f.find(v), 5, true));
            facts.forget_from(count);
        }
        all
    }

    /// The value that it has, whichever way is taken. Zero if it has none.
    fn only_value(&self, phi: V) -> Option<V> {
        let (f, mut only, mut may_lack) = (&*self.f, 0, false);
        for &v in f.operands_of_phi(phi) {
            let v = f.find(v);
            if v == 0 {
                may_lack = true;
            } else if v != phi && v != only {
                if only != 0 {
                    return None;
                }
                only = v;
            }
        }
        let (b, c) = (f.block_of[phi], self.c);
        let is_there = |v: V| {
            let mut from = f.block(b).preds.iter().zip(f.operands_of_phi(phi));
            from.any(|(&p, &it)| p == c.idom(b) && f.find(it) == v)
                || (f.will_do_for(phi, v)
                    && (f.at(v).floats() || (f.block_of[v] != b && c.dominates(f.block_of[v], b))))
        };
        let goes_round = f.at(phi).x == HEADS_LOOP && self.c.is_irreducible;
        (only == 0 || !(may_lack || goes_round) || is_there(only)).then_some(only)
    }
    fn phis(&mut self, b: B) {
        let mut phis = core::mem::take(&mut self.f.block_mut(b).phis);
        let (c, mut kept) = (self.c, 0);
        for i in 0..phis.len() {
            let phi = phis[i];
            let (f, ty) = (&*self.f, self.f.ty(phi));
            let is_same = |&&other: &&V| {
                let pairs = f.operands_of_phi(phi).iter().zip(f.operands_of_phi(other));
                f.ty(other) == ty
                    && pairs.map(|(&x, &y)| (f.find(x), f.find(y))).all(|(x, y)| {
                        x == y || (x == phi && y == other) || (x == other && y == phi)
                    })
            };
            if let Some(only) = self.only_value(phi) {
                let only = if only == 0 {
                    self.f.zero(ty)
                } else {
                    self.resolve(only)
                };
                self.f.replace(phi, only);
                continue;
            } else if let Some(&same) = phis[kept.max(32) - 32..kept].iter().find(is_same) {
                self.f.replace(phi, same);
                continue;
            }
            if let (..=I64, Some(mut known)) = (ty, self.arrived[f.at(phi).c as usize]) {
                if f.at(phi).x == HEADS_LOOP {
                    let is_due = !self.is_settled || f.has_news_from_loop(phi);
                    if is_due && c.heads_loop(b) && !c.is_irreducible {
                        self.catch_up();
                        known = self.known_at_head(b, phi, known);
                    } else {
                        known = self.f.known[phi];
                    }
                }
                let known = known.and(self.f.known[phi]).settled(ty);
                if known.lo == known.hi {
                    let v = self.f.int(ty, known.lo);
                    self.f.replace(phi, v);
                    continue;
                } else if known.lo < known.hi {
                    self.f.narrow(phi, known);
                }
            }
            phis[kept] = phi;
            kept += 1;
        }
        phis.truncate(kept);
        self.f.block_mut(b).phis = phis;
    }
    /// True if there are news.
    fn hand_over(&mut self, from: B, to: B) -> bool {
        let is_settled =
            self.is_settled && !self.has_other_preds.get(to as usize).is_none_or(|&it| it);
        let mut has_news = !is_settled;
        if self.f.block(to).phis.is_empty() {
            return has_news;
        }
        let index = self.f.index_of_pred(to, from);
        let goes_back = self.c.entered(to) <= self.c.entered(from);
        for i in 0..self.f.block(to).phis.len() {
            let phi = self.f.block(to).phis[i];
            let old = self.f.incoming(phi, index);
            let v = if old == 0 { 0 } else { self.resolve(old) };
            let is_old = v == old
                && !self.f.has_news(v, 0)
                && phi < self.f.first_unseen
                && (goes_back || self.f.at(phi).x != HEADS_LOOP || !self.f.has_news_from_loop(phi));
            let (v, known) = if v == 0 {
                (v, self.facts.noted(self.f, v))
            } else if is_settled && is_old {
                (v, self.f.known[v])
            } else {
                has_news = true;
                self.catch_up();
                self.facts.apply(self.f, v)
            };
            self.f.set_incoming(phi, index, v);
            let arrived = &mut self.arrived[self.f.at(phi).c as usize];
            *arrived = Some(arrived.map_or(known, |it| it.or(known)));
            self.has_changed |= goes_back && v != old && self.only_value(phi).is_some();
        }
        has_news
    }

    fn end(&mut self, b: B, v: V) {
        let f = &mut *self.f;
        let (d, succs) = (*f.at(v), &f.block(b).succs);
        let only = match d.op {
            BR => match (
                f.constant(d.a),
                f.never_runs(succs[0]),
                f.never_runs(succs[1]),
            ) {
                (Some(c), ..) => (c == 0) as usize,
                (_, false, false) => return,
                (_, never_holds, _) => {
                    let c = if never_holds { f.negated(d.a) } else { d.a };
                    f.insert_at_end(b, Inst::new(ASSUME, VOID, 0, c, 0, 0));
                    self.assume(c);
                    never_holds as usize
                }
            },
            JMP if f.never_runs(succs[0]) => {
                return f.stop_at(b, f.block(b).insts.len() - 1);
            }
            SWITCH if d.x == IS_TABLE => return,
            SWITCH
                if self.is_settled
                    && !f.has_news(d.a, 0)
                    && !succs.iter().any(|&to| f.never_runs(to)) =>
            {
                return;
            }
            SWITCH => match self.switch(b, v) {
                Some(only) => only,
                None => return,
            },
            IJMP if f.at(d.a).op == LABELADDR => {
                let label = f.at(d.a).a;
                match succs.iter().position(|&to| f.block(to).label == label) {
                    Some(only) => only,
                    None => return,
                }
            }
            _ => return,
        };
        self.f.only_go_to(b, only);
    }
    /// The number of the successor, if there is no other.
    fn switch(&mut self, b: B, v: V) -> Option<usize> {
        self.catch_up();
        let f = &mut *self.f;
        let mut d = *f.at(v);
        let (known, count) = (self.facts.known(f, d.a), f.block(b).succs.len());
        let never: Vec<bool> = f
            .block(b)
            .succs
            .iter()
            .map(|&to| f.never_runs(to))
            .collect();
        let (mut is_used, mut kept) = (vec![false; count], Vec::new());
        let (mut covered, mut hit) = (0, 0);
        for i in 0..d.c {
            let (first, last, to) = f.range(&d, i);
            let (first, last) = (first.max(known.lo), last.min(known.hi));
            if first > last {
                continue;
            }
            covered += last as i128 - first as i128 + 1;
            if first == last && known.excludes(first) {
                continue;
            }
            hit += (first..=last)
                .take(64)
                .filter(|&it| !known.excludes(it))
                .count() as i128;
            if !never[to as usize] {
                is_used[to as usize] = true;
                kept.push((first, last, to));
            }
        }
        let possible = (!known.zeros & mask_of(f.ty(d.a))).count_ones();
        is_used[0] = covered <= known.hi as i128 - known.lo as i128 && hit < 1 << possible;
        let others = is_used[1..].iter().filter(|&&it| it).count();
        let lacks_default = !is_used[0] || never[0];
        if others == 0 {
            return Some(0);
        } else if others == 1 && lacks_default {
            return Some(kept[0].2 as usize);
        } else if others == 1 && kept.len() == 1 {
            let (first, last, to) = kept[0];
            let mask = mask_of(f.ty(d.a));
            let c = f.is_within(d.a, first as u64 & mask, last as u64 & mask);
            let succs = core::mem::take(&mut f.block_mut(b).succs);
            for (i, &it) in succs.iter().enumerate().skip(1) {
                if i != to as usize {
                    f.remove_pred(it, b);
                }
            }
            f.block_mut(b).succs = vec![succs[to as usize], succs[0]];
            f.insts[v] = Inst::new(BR, VOID, 0, c, 0, 0);
            return None;
        }
        if !is_used[0] && !never[0] {
            let (old, new) = (f.block(b).succs[0], f.new_block());
            f.remove_pred(old, b);
            f.append(new, Inst::new(STOP, VOID, NEVER_RUNS, 0, 0, 0));
            f.block_mut(new).preds.push(b);
            f.block_mut(b).succs[0] = new;
        }
        let (added_to, added) = f.base_and_offset(d.a);
        let (ty, widened) = (f.ty(d.a), *f.at(d.a));
        let stays = |v: i64| v.checked_sub(added).is_some_and(|it| wrap(ty, it) == it);
        let moves = added != 0 && stays(kept[0].0) && stays(kept[kept.len() - 1].1);
        let narrows = widened.op == SEXT || (widened.op == ZEXT && known.hi <= most(I32));
        if kept.len() == d.c as usize && others == count - 1 && !moves && !narrows {
            return None;
        }
        let succs = core::mem::take(&mut f.block_mut(b).succs);
        let mut numbers = vec![0; count];
        for (i, &to) in succs.iter().enumerate() {
            if i == 0 || is_used[i] {
                numbers[i] = f.block(b).succs.len() as u32;
                f.block_mut(b).succs.push(to);
            } else {
                f.remove_pred(to, b);
            }
        }
        let by = if moves { added } else { 0 };
        d.a = if moves {
            added_to
        } else if narrows {
            widened.a
        } else {
            d.a
        };
        d.b = f.extra.n();
        for (first, last, to) in kept {
            f.add_range(d.b, first - by, last - by, numbers[to as usize]);
        }
        d.c = (f.extra.n() - d.b) / WORDS_OF_RANGE;
        f.insts[v] = d;
        None
    }

    /// False if it goes away.
    fn inst(&mut self, v: V) -> bool {
        let f = &mut *self.f;
        let d = *f.at(v);
        match d.op {
            NOP => return false,
            PARAM | CALL if d.ty <= I64 && f.known[v].lo == f.known[v].hi && f.uses[v] != 0 => {
                let value = f.int(d.ty, f.known[v].lo);
                let rest = f.push(d, f.block_of[v]);
                f.block_mut(f.block_of[v]).insts.push(rest);
                f.replace(v, value);
                return false;
            }
            ADD..=BITCAST
                if f.flags & FN_STRICT == 0 || (DIV..=UMOD).contains(&d.op) && d.ty <= I64 =>
            {
                self.catch_up();
                let f = &mut *self.f;
                let (x, y) = (self.facts.known(f, d.a), self.facts.known(f, d.b));
                if !f.may_trap(d.op, d.ty, d.b) {
                    let made = f.remake(d.with(0));
                    f.replace(v, made);
                    return false;
                } else if matches!(d.op, DIV | MOD) && x.lo >= 0 && y.lo >= 0 {
                    f.insts[v].op += 1;
                }
                let d = *f.at(v);
                if let Some(widen) = after_division_of_halves(d.op, d.ty, x, y) {
                    let (a, b) = (f.un(TRUNC, I32, 0, d.a), f.un(TRUNC, I32, 0, d.b));
                    let half = f.append(f.block_of[v], Inst { ty: I32, a, b, ..d });
                    let whole = f.un(widen, I64, 0, half);
                    f.replace(v, whole);
                    return false;
                }
                f.narrow(v, known_of_result(&d, d.ty, x, y));
            }
            ASSUME => {
                let b = f.block_of[v];
                if f.at(d.a).op == CONST || !self.is_within_reach(d.a, b) {
                    return false;
                }
                self.assume(d.a);
            }
            LOAD => {
                if let Some(value) = self.world.constant_at(f, &d) {
                    f.replace(v, value);
                    return false;
                }
            }
            STORE if d.fl & (VOLATILE | IN_ORDER) == 0 => {
                let value = *f.at(d.b);
                if d.x < I32 {
                    f.insts[v].b = f.narrowed(d.b, known_of_type(d.x | 1).hi as u64, 3);
                } else if value.op == BITCAST && f.bytes_of(f.ty(value.a)) == f.bytes_of(d.x) {
                    (f.insts[v].b, f.insts[v].x) = (value.a, f.ty(value.a));
                }
            }
            COPY if d.a == d.b => return false,
            COPY | ZERO if d.c == 0 => return false,
            CALL if d.x & CALL_DIRECT == 0 && f.at(d.a).op == GADDR && f.at(d.a).a != 0 => {
                let callee = *f.at(d.a);
                if let Some(x) = self.world.manner_of_call(callee.a, f.symbol) {
                    (f.insts[v].a, f.insts[v].x) = (callee.a, d.x | x | CALL_DIRECT);
                    f.check_types_of_call(v, self.world);
                }
            }
            _ => {}
        }
        true
    }

    fn block(&mut self, b: B) {
        let is_settled = self.is_settled;
        self.is_settled &= !self.has_other_preds[b as usize];
        self.at_phis_of = b;
        self.phis(b);
        self.at_phis_of = NONE;
        let old = core::mem::take(&mut self.f.block_mut(b).insts);
        self.f.block_mut(b).insts.reserve(old.len());
        for v in old {
            self.is_settled = is_settled && v < self.f.first_unseen;
            self.f.mark_current(v);
            each_operand!(self.f, v, |it| self.operand(it));
            if self.f.at(v).ends_block() {
                self.f.block_mut(b).insts.push(v);
                self.end(b, v);
            } else if self.inst(v) {
                self.f.block_mut(b).insts.push(v);
            }
        }
        let mut has_news = self.looks_for_shortcuts == Search::Everywhere;
        for i in 0..self.f.block(b).succs.len() {
            has_news |= self.hand_over(b, self.f.block(b).succs[i]);
        }
        if let &[to] = &self.f.block(b).succs[..]
            && self.looks_for_shortcuts != Search::Nowhere
        {
            self.look_for_shortcut(b, to, has_news);
        }
    }
}

/// Afterwards nothing names a value that has been replaced. True if there is more to do, though the blocks are the same.
pub(super) fn sweep(
    f: &mut Func,
    c: &Cfg,
    world: &World<'_>,
    is_late: bool,
    looks_for_shortcuts: Search,
) -> (bool, Vec<Shortcut>) {
    f.begin_epoch();
    let (mut phis, mut has_other_preds) = (0, vec![true; f.blocks.len()]);
    for &b in &c.order {
        let lies_behind = |&p: &B| c.entered(p) >= c.entered(b);
        let x = f.block(b).preds.iter().any(lies_behind) as u8 * HEADS_LOOP;
        let (mut block, rank) = (core::mem::take(f.block_mut(b)), c.rank(b));
        for &phi in &block.phis {
            (f.insts[phi].c, f.insts[phi].x) = (phis, x);
            f.mark_current(phi);
            phis += 1;
        }
        for &v in block.phis.iter().chain(&block.insts) {
            if core::mem::replace(&mut f.rank[v], rank) != rank {
                f.note_news(v);
            }
        }
        let count = block.preds.len() as u32;
        has_other_preds[b as usize] = core::mem::replace(&mut block.preds_seen, count) != count;
        *f.block_mut(b) = block;
    }
    f.is_being_swept = true;
    let mut facts = Facts::default();
    facts.is_late = is_late;
    let mut it = Sweep {
        f,
        c,
        world,
        facts,
        stack: Vec::new(),
        arrived: vec![None; phis as usize],
        has_changed: false,
        looks_for_shortcuts,
        shortcuts: Vec::new(),
        above: Vec::new(),
        learned: 0,
        is_settled: false,
        at_phis_of: NONE,
        has_other_preds,
    };
    for &b in &c.walk {
        if b != 0 && it.f.block(b).preds.iter().all(|&p| c.dominates(b, p)) {
            it.f.detach(b);
            continue;
        }
        while let Some((_, count, _)) = it.above.pop_if(|above| !c.dominates(above.0, b)) {
            if it.learned > it.above.len() {
                it.learned = it.above.len();
                it.facts.forget_from(count);
            }
        }
        let context = it.f.context_of(b, it.above.last().map_or(1, |it| it.2));
        it.is_settled = core::mem::replace(&mut it.f.block_mut(b).context, context) == context;
        it.above.push((b, 0, context));
        it.block(b);
    }
    it.f.is_being_swept = false;
    it.f.end_epoch();
    (it.has_changed, it.shortcuts)
}
