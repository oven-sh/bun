//! The lanes of a register are added up as late and as rarely as possible.
use super::*;
use crate::asm::{MEANING, MEANS_SUM};
use bun_sort::SortByNumber;

const MOST_VALUES: usize = 48;

/// A number that is the sum of the lanes.
#[derive(Copy, Clone)]
struct Sum {
    of: V,
    size: u32,
}

/// A number in two parts.
#[derive(Copy, Clone)]
struct Split {
    number: V,
    lanes: V,
}

impl Func {
    fn as_sum_of_lanes(&self, v: V, patterns: &Patterns) -> Option<Sum> {
        let f = self;
        let (mut at, wanted) = (v, size_of(f.ty(v)));
        while matches!(f.at(at).op, BITCAST | TRUNC) && f.uses[at] <= 1 {
            at = f.at(at).a;
        }
        let d = f.at(at);
        if d.op != INSN || d.a & OF_OPTIMIZER == 0 || f.uses[at] > 1 {
            return None;
        }
        let effects = patterns.at(d.a).effects;
        let size = 1 << (effects >> SHIFT_OF_SIZE);
        (effects & MEANING == MEANS_SUM && size >= wanted).then(|| Sum {
            of: f.extra[d.b],
            size,
        })
    }
    pub(super) fn is_sum_of_lanes(&self, v: V, patterns: &Patterns) -> bool {
        self.as_sum_of_lanes(v, patterns).is_some()
    }
}

impl Maker<'_> {
    fn as_sum(&self, v: V) -> Option<Sum> {
        self.f.as_sum_of_lanes(v, self.patterns)
    }
    /// In the first lane.
    pub(super) fn sum_of_lanes(&mut self, of: V, size: u32) -> V {
        let text = match (self.f.is_arm64(), size) {
            (true, 4) => "=rhd addv %s0,%1.4s",
            (true, _) => "=rhq addp %d0,%1.2d",
            (_, 4) => {
                "=rhd ~pshufd $238,%1,%S; ~paddd %1,[%S,]%S; ~pshufd $85,%S,%0; ~paddd %S,[%0,]%0"
            }
            _ => "&rhq ~pshufd $238,%1,%0; ~paddq %1,[%0,]%0",
        };
        self.insn(V128, text, &[of])
    }
    fn whole_of(&mut self, it: Split, size: u32) -> V {
        let (sum, ty) = (self.sum_of_lanes(it.lanes, size), self.f.ty(it.number));
        let sum = self.same_bits(sum, ty);
        self.f.bin(ADD, ty, it.number, sum)
    }
    fn plus(&mut self, a: V, b: V, size: u32) -> V {
        (self as &mut dyn Registers)
            .compute(PLUS, whole(size, true), a, b)
            .expect("can be added")
    }
    fn join_in_sums(&mut self, users: &Lists) -> bool {
        let mut has_changed = false;
        for v in 1..self.f.first_uncounted {
            let f = &*self.f;
            let is_sum = |v: V| f.at(v).op == ADD && f.ty(v) <= I64 && f.at(v).floats();
            if f.uses[v] == 0 || !is_sum(v) || matches!(*users.at(v), [only] if is_sum(only)) {
                continue;
            }
            let (mut work, mut sums, mut others) = (vec![v], Vec::<Sum>::new(), Vec::new());
            while let Some(it) = work.pop() {
                if is_sum(it) && (it == v || f.uses[it] == 1) && work.len() < MOST_VALUES {
                    work.extend([f.at(it).b, f.at(it).a]);
                } else if let Some(sum) = self
                    .as_sum(it)
                    .filter(|it| sums.first().is_none_or(|first| first.size == it.size))
                {
                    sums.push(sum);
                } else {
                    others.push(it);
                }
            }
            if sums.len() < 2 {
                continue;
            }
            sums.sort_by_number(|it| it.of);
            let (ty, size) = (f.ty(v), sums[0].size);
            let mut both = [sums[0].of, sums[1].of];
            for (i, it) in sums[2..].iter().enumerate() {
                both[i % 2] = self.plus(both[i % 2], it.of, size);
            }
            let (lanes, zero) = (self.plus(both[0], both[1], size), self.f.zero(ty));
            let number = (others.into_iter()).fold(zero, |all, it| self.f.bin(ADD, ty, all, it));
            let joined = self.whole_of(Split { number, lanes }, size);
            self.f.replace(v, joined);
            has_changed = true;
        }
        has_changed
    }
    /// The phis and sums by way of which the phi at the head of the loop comes back, if the loop has no other use for them.
    fn way_round(&self, phi: V, l: u32, c: &Cfg, users: &Lists) -> Option<Vec<V>> {
        let (f, mut all, mut next) = (&*self.f, vec![phi], 0);
        while let Some(&v) = all.get(next) {
            next += 1;
            for &user in users.at(v) {
                let d = f.at(user);
                let is_inside = if d.floats() {
                    f.is_used_in(user, users, &|b| c.is_in(b, l), &|_| false)
                } else {
                    c.is_in(f.block_of[user], l)
                };
                if !is_inside || all.contains(&user) {
                    continue;
                } else if !(d.op == PHI || (d.op == ADD && d.floats())) || all.len() == MOST_VALUES
                {
                    return None;
                }
                all.push(user);
            }
        }
        let is_plain =
            |&v: &V| f.at(v).op == PHI || all.contains(&f.at(v).a) != all.contains(&f.at(v).b);
        all.iter().all(is_plain).then_some(all)
    }
    fn keep_in_lanes(&mut self, phi: V, l: u32, c: &Cfg, users: &Lists) -> Option<()> {
        let mut all = self.way_round(phi, l, c, users)?;
        let added = |f: &Func, all: &[V], v: V| {
            if all.contains(&f.at(v).a) {
                (f.at(v).a, f.at(v).b)
            } else {
                (f.at(v).b, f.at(v).a)
            }
        };
        let sums = all.iter().filter(|&&v| self.f.at(v).op == ADD);
        let size = sums
            .filter_map(|&v| self.as_sum(added(self.f, &all, v).1))
            .next()?
            .size;
        all.sort_by_number(|&v| (self.f.at(v).op != PHI, v));
        let (mut parts, nothing) = (Vec::<Split>::new(), self.f.zero(V128));
        for &v in &all {
            let part_of = |parts: &[Split], v: V| {
                parts[all.iter().position(|&it| it == v).expect("is among them")]
            };
            if self.f.at(v).op == PHI {
                let b = self.f.block_of[v];
                let [number, lanes] = [self.f.ty(v), V128].map(|ty| self.f.new_phi(b, ty));
                parts.push(Split { number, lanes });
                continue;
            }
            let (own, more) = added(self.f, &all, v);
            let own = part_of(&parts, own);
            parts.push(match self.as_sum(more).filter(|it| it.size == size) {
                Some(sum) => Split {
                    lanes: self.plus(own.lanes, sum.of, size),
                    ..own
                },
                None => Split {
                    number: self.f.bin(ADD, self.f.ty(v), own.number, more),
                    ..own
                },
            });
        }
        for (&v, &it) in all.iter().zip(&parts) {
            if self.f.at(v).op == PHI {
                let b = self.f.block_of[v];
                for i in 0..self.f.block(b).preds.len() as u32 {
                    let number = self.f.incoming(v, i);
                    let known = all.iter().position(|&it| it == number);
                    let from = known.map_or(
                        Split {
                            number,
                            lanes: nothing,
                        },
                        |at| parts[at],
                    );
                    self.f.set_incoming(it.number, i, from.number);
                    self.f.set_incoming(it.lanes, i, from.lanes);
                }
                self.f.block_mut(b).phis.retain(|&it| it != v);
            }
        }
        for (&v, &it) in all.iter().zip(&parts) {
            let whole = self.whole_of(it, size);
            self.f.replace(v, whole);
        }
        Some(())
    }
}

/// Uses have been counted. A sweep has to follow.
pub(in crate::opt) fn add_lanes_later(f: &mut Func, c: &Cfg, patterns: &mut Patterns) -> bool {
    let users = f.users(c);
    let mut m = Maker::of(f, patterns);
    if m.join_in_sums(&users) {
        return true;
    }
    let (mut has_changed, mut is_done) = (false, vec![false; c.loops.len()]);
    for (it, l) in c.loops.iter().zip(0..) {
        let mut insts = it.blocks.iter().flat_map(|&b| &m.f.block(b).insts);
        if !is_done[l as usize] && !insts.any(|&v| m.f.at(v).op == CALL) {
            let phis = m.f.block(it.header).phis.clone();
            is_done[l as usize] = phis
                .into_iter()
                .any(|phi| m.keep_in_lanes(phi, l, c, &users).is_some());
            has_changed |= is_done[l as usize];
        }
        if has_changed {
            break;
        }
    }
    has_changed
}
