//! What is there first is added first.
use super::cfg::Cfg;
use super::fold::is_unsigned;
use super::func::*;
use crate::ir::*;
use bun_sort::SortByNumber;

const MOST_TERMS: usize = 12;
/// A turn of a loop has to wait for the one before.
const TIME_OF_PHI: u32 = 8;

impl Func {
    fn counts_turns(&self, phi: V) -> bool {
        (self.operands(phi)).any(|it| it != phi && self.base_and_offset(it).0 == phi)
    }
    /// By value: when it is there.
    fn times(&self, c: &Cfg) -> Vec<u32> {
        let (mut times, mut stack) = (vec![NONE; self.insts.len()], Vec::new());
        let pinned = c
            .order
            .iter()
            .flat_map(|&b| self.block(b).insts.iter().chain(&self.block(b).phis));
        for root in pinned.flat_map(|&v| self.operands(v)) {
            stack.push(root);
            while let Some(&v) = stack.last() {
                let (d, count) = (self.at(v), stack.len());
                if times[v as usize] == NONE && (d.floats() || d.op == LOAD) {
                    stack.extend(self.operands(v).filter(|&it| times[it as usize] == NONE));
                }
                if stack.len() != count {
                    continue;
                }
                stack.pop();
                let delay = match d.op {
                    PHI => {
                        times[v as usize] = !self.counts_turns(v) as u32 * TIME_OF_PHI;
                        continue;
                    }
                    LOAD => 4,
                    _ if !d.floats() || d.arity() == 0 => {
                        times[v as usize] = 0;
                        continue;
                    }
                    ZEXT | TRUNC => 0,
                    MUL | MULHI | UMULHI => 3,
                    DIV..=UMOD => 20,
                    _ => 1,
                };
                let in_this_loop = self.operands(v).filter(|&it| self.rank[it] == self.rank[v]);
                times[v as usize] =
                    delay + in_this_loop.map(|it| times[it as usize]).fold(0, u32::max);
            }
        }
        times
    }
}

/// Uses have been counted, and a sweep has to follow.
pub(super) fn order_terms(f: &mut Func, c: &Cfg) -> bool {
    let count = f.first_uncounted;
    let is_meant = |f: &Func, v: V| {
        let d = f.at(v);
        matches!(d.op, ADD | MUL | AND | OR | XOR)
            && d.ty <= I64
            && d.floats()
            && d.fl & (POINTS | FINAL) == 0
            && f.at(d.b).op != CONST
    };
    let goes_on = |f: &Func, v: V, op: u8| f.at(v).op == op && f.uses[v] == 1 && is_meant(f, v);
    let has_three = |&v: &V| {
        f.uses[v] != 0 && is_meant(f, v) && f.operands(v).any(|it| goes_on(f, it, f.at(v).op))
    };
    let candidates: Vec<V> = (1..count).filter(has_three).collect();
    if candidates.is_empty() {
        return false;
    }
    f.find_ranks(c);
    let (times, mut is_done) = (f.times(c), vec![false; count as usize]);
    for v in (1..count).filter(|&v| f.uses[v] != 0 && f.at(v).op == CMP && is_unsigned(f.at(v).x)) {
        // It may ask for a carry.
        f.operands(v).for_each(|it| is_done[it as usize] = true);
    }
    for &root in candidates.iter().rev() {
        let d = *f.at(root);
        if is_done[root as usize] {
            continue;
        }
        let (mut work, mut terms) = (vec![d.b, d.a], Vec::new());
        while let Some(v) = work.pop() {
            if goes_on(f, v, d.op)
                && f.rank[v] == f.rank[root]
                && work.len() + terms.len() < MOST_TERMS
            {
                is_done[v as usize] = true;
                work.extend([f.at(v).b, f.at(v).a]);
            } else {
                terms.push(v);
            }
        }
        let time = |v: V| (f.rank[v] == f.rank[root]) as u32 * times[v as usize];
        terms.sort_by_number(|&it| time(it));
        let delay = if d.op == MUL { 3 } else { 1 };
        let in_order = terms[1..]
            .iter()
            .fold(time(terms[0]), |all, &it| all.max(time(it)) + delay);
        if in_order < times[root as usize]
            && terms
                .iter()
                .all(|&it| f.at(f.without_widening(it)).op != CMP)
            && may!(f, "order {root}")
        {
            let all = terms[1..]
                .iter()
                .fold(terms[0], |all, &it| f.bin(d.op, d.ty, all, it));
            if f.find(all) != root {
                f.replace(root, all);
            }
        }
    }
    true
}
