//! What many cases of a switch have in common each of them computes by itself, in the way that suits it.
use super::cfg::Cfg;
use super::func::*;
use crate::ir::*;

const LEAST_CASES: usize = 8;

#[derive(Default)]
struct Cases {
    /// By value: the last search that has come across it, and what stands for it.
    seen: Vec<[u32; 2]>,
    search: u32,
    /// Operands first, with the number of all their uses.
    found: Vec<(V, u8)>,
    stack: Vec<(V, bool)>,
}

impl Cases {
    /// From now on the uses are those by what lies on the stack. What has been seen in the search `above` is there anyway.
    fn count(&mut self, f: &mut Func, rank: u16, above: u32) {
        while let Some((v, is_done)) = self.stack.pop() {
            if is_done {
                let uses = core::mem::replace(&mut self.seen[v as usize][1], v);
                self.found.push((v, uses as u8));
            } else if v >= f.first_uncounted
                || !f.at(v).floats()
                || f.rank[v] < rank
                || self.seen[v as usize][0] == above
            {
            } else if self.seen[v as usize][0] == self.search {
                f.uses[v] = f.uses[v].saturating_add(1);
            } else {
                self.seen[v as usize] = [self.search, core::mem::replace(&mut f.uses[v], 1) as u32];
                self.stack.push((v, true));
                self.stack.extend(f.operands(v).map(|it| (it, false)));
            }
        }
    }
    fn restore_uses(&mut self, f: &mut Func) {
        self.found.drain(..).for_each(|(v, uses)| f.uses[v] = uses);
    }
    fn new_form_of(&self, v: V) -> V {
        match self.seen.get(v as usize) {
            Some(&[search, new]) if search == self.search => new,
            _ => v,
        }
    }
}

impl Func {
    /// Each with whether another phi chooses it for the purpose.
    fn choices_of(&self, phi: V) -> Vec<(V, bool)> {
        let preds = &self.block(self.block_of[phi]).preds;
        let is_chosen =
            |v: V, p: B| self.at(v).op == PHI && self.block_of[v] == p && self.uses[v] == 1;
        (self.operands_of_phi(phi).iter().zip(preds))
            .map(|(&v, &p)| (v, is_chosen(v, p)))
            .collect()
    }
    fn leaves_of(&self, phi: V, depth: u32, out: &mut Vec<V>) {
        for (v, is_chosen) in self.choices_of(phi) {
            match is_chosen && depth != 0 {
                true => self.leaves_of(v, depth - 1, out),
                false => out.push(v),
            }
        }
    }
    fn chosen_like(&mut self, phi: V, depth: u32, leaves: &mut dyn Iterator<Item = V>) -> V {
        let (b, mut values) = (self.block_of[phi], Vec::new());
        for (v, is_chosen) in self.choices_of(phi) {
            values.push(match is_chosen && depth != 0 {
                true => self.chosen_like(v, depth - 1, leaves),
                false => leaves.next().expect("are as many"),
            });
        }
        let mut phis = self.block(b).phis.iter().copied();
        phis.find(|&it| self.operands_of_phi(it) == values)
            .unwrap_or_else(|| self.phi_among(b, &values))
    }
}

/// All ways to a computed jump take its target from the same table, which it can as well do by itself. Uses have been counted. A sweep has to follow.
pub(super) fn look_up_targets_late(f: &mut Func, c: &Cfg) -> bool {
    let Some(&b) = c.order.iter().find(|&&b| f.end(b).op == IJMP) else {
        return false;
    };
    let (target, mut leaves, mut steps) = (f.end(b).a, Vec::new(), Vec::new());
    if f.at(target).op != PHI || f.block_of[target] != b || f.uses[target] != 1 {
        return false;
    }
    f.leaves_of(target, 3, &mut leaves);
    let load = *f.at(leaves[0]);
    let is_meant = |&v: &V| {
        let d = f.at(v);
        (d.op, d.x) == (LOAD, I64) && d.fl & (UNCHANGING | VOLATILE | IN_ORDER) == UNCHANGING
    };
    if !leaves.iter().all(is_meant) || !may!(f, "targets {b}") {
        return false;
    }
    leaves.iter_mut().for_each(|it| *it = f.at(*it).a);
    loop {
        let d = *f.at(leaves[0]);
        let is_like =
            |&v: &V, with: fn(Inst, V) -> Inst| f.at(v).floats() && with(*f.at(v), 0) == with(d, 0);
        let ways: [fn(Inst, V) -> Inst; 2] = [|d, a| Inst { a, ..d }, |d, b| Inst { b, ..d }];
        let fits = |&i: &usize| {
            (i as u32) < d.arity() as u32 && leaves.iter().all(|it| is_like(it, ways[i]))
        };
        let Some(i) = (0..2)
            .find(fits)
            .filter(|_| (ADD..=BITCAST).contains(&d.op))
        else {
            break;
        };
        let other = if d.arity() == 2 { [d.b, d.a][i] } else { 0 };
        if other != 0 && !(f.at(other).floats() && f.at(other).arity() == 0) {
            break;
        }
        steps.push((d, ways[i]));
        leaves
            .iter_mut()
            .for_each(|it| *it = [f.at(*it).a, f.at(*it).b][i]);
        if leaves.iter().any(|&it| f.ty(it) != f.ty(leaves[0])) {
            return false;
        }
    }
    let mut address = f.chosen_like(target, 3, &mut leaves.into_iter());
    for (d, with) in steps.into_iter().rev() {
        address = f.intern(with(d, address));
    }
    let found = f.insert_at_end(b, Inst { a: address, ..load }.with(STAYS | UNCHANGING));
    let end = f.last(b);
    f.insts[end].a = found;
    true
}

/// Uses have been counted. A sweep has to follow.
pub(super) fn fold_by_cases(f: &mut Func, c: &Cfg) -> bool {
    let (mut it, mut has_changed) = (Cases::default(), false);
    for &b in &c.order {
        if f.block(b).succs.len() < LEAST_CASES {
            continue;
        }
        it.seen.resize(f.first_uncounted as usize, [0; 2]);
        it.search += 1;
        let (above, rank) = (it.search, c.rank(b));
        let dominators = core::iter::successors(Some(b), |&b| (b != 0).then(|| c.idom(b)));
        for b in dominators.take_while(|&b| c.rank(b) >= rank).take(16) {
            let operands = f.block(b).insts.iter().flat_map(|&v| f.operands(v));
            it.stack.extend(operands.map(|v| (v, false)));
        }
        it.count(f, rank, NONE);
        it.restore_uses(f);
        for case in f.block(b).succs.clone() {
            if f.block(case).preds.len() != 1 {
                continue;
            }
            it.search += 1;
            let blocks = c.walk[c.entered(case) as usize..]
                .iter()
                .take_while(|&&b| c.dominates(case, b));
            let (mut insts, mut passed) = (Vec::new(), Vec::new());
            for &b in blocks {
                insts.extend(&f.block(b).insts);
                for &to in &f.block(b).succs {
                    passed.extend(
                        f.block(to)
                            .phis
                            .iter()
                            .map(|&phi| (phi, f.index_of_pred(to, b))),
                    );
                }
            }
            let operands = insts.iter().flat_map(|&v| f.operands(v));
            let operands = operands.chain(passed.iter().map(|it| f.incoming(it.0, it.1)));
            it.stack.extend(operands.map(|v| (v, false)));
            it.count(f, rank, above);
            let mut is_new = false;
            if it.found.iter().any(|&(v, uses)| f.uses[v] == 1 && uses > 1) {
                for &(v, _) in &it.found {
                    let d = f.with_operands(v, |_, v| it.new_form_of(v));
                    let new = f.remake(d);
                    is_new |= new != v;
                    it.seen[v as usize][1] = new;
                }
            }
            if is_new && may!(f, "case {case}") {
                insts
                    .into_iter()
                    .for_each(|v| each_operand!(f, v, |old| it.new_form_of(old)));
                for (phi, index) in passed {
                    f.set_incoming(phi, index, it.new_form_of(f.incoming(phi, index)));
                }
                has_changed = true;
            }
            it.restore_uses(f);
        }
    }
    has_changed
}
