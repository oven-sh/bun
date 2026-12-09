//! What holds in the blocks behind a branch.
use super::fold::{EQUAL, is_unsigned, orders_of};
use super::func::*;
use super::known::*;
use crate::ir::*;

#[derive(Copy, Clone)]
struct Fact {
    of: V,
    known: Known,
    /// If not zero, `of` compares with it in this way.
    other: V,
    cc: u8,
    /// The one before it about the same value, from 1 on.
    before: u32,
}

#[derive(Default)]
pub(super) struct Facts {
    all: Vec<Fact>,
    /// By value, from 1 on.
    last: Vec<u32>,
    /// Extensions of the sign may become extensions with zeros.
    pub(super) is_late: bool,
}

const DEPTH: u32 = 4;
const DEPTH_OF_LESSONS: u32 = 6;

impl Facts {
    pub(super) fn count(&self) -> usize {
        self.all.len()
    }
    pub(super) fn forget_from(&mut self, count: usize) {
        for it in self.all.drain(count..).rev() {
            self.last[it.of as usize] = it.before;
        }
    }
    #[inline(always)]
    fn last_about(&self, v: V) -> Option<&Fact> {
        let at = *self.last.get(v as usize)?;
        self.all.get((at as usize).wrapping_sub(1))
    }
    fn about(&self, v: V) -> impl Iterator<Item = &Fact> {
        let before = |it: &&Fact| self.all.get((it.before as usize).wrapping_sub(1));
        core::iter::successors(self.last_about(v), before)
    }
    fn note(&mut self, of: V, known: Known, cc: u8, other: V) {
        if self.last.len() <= of as usize {
            self.last.resize(of as usize * 2 + 16, 0);
        }
        let before = core::mem::replace(&mut self.last[of as usize], self.all.len() as u32 + 1);
        self.all.push(Fact {
            of,
            known,
            other,
            cc,
            before,
        });
    }
    /// Zero stands for what a phi lacks.
    #[inline(always)]
    pub(super) fn noted(&self, f: &Func, v: V) -> Known {
        match self.last_about(v) {
            _ if v == 0 && !self.is_late => Known::exactly(0),
            Some(it) => it.known.and(f.known[v]),
            None => f.known[v],
        }
    }

    /// Of the value, and of those from which it has been computed.
    pub(super) fn narrow(&mut self, f: &Func, v: V, known: Known, cc: u8, other: V) {
        self.narrow_below(f, v, known, cc, other, DEPTH_OF_LESSONS);
    }
    fn narrow_below(&mut self, f: &Func, v: V, known: Known, cc: u8, other: V, depth: u32) {
        let d = *f.at(v);
        let both = self.noted(f, v).and(known).settled(d.ty);
        if d.op == CONST || both.lo > both.hi {
            return;
        }
        self.note(v, both, cc, other);
        let moved = |by: i64| {
            let (lo, hi) = (both.lo.checked_add(by)?, both.hi.checked_add(by)?);
            (lo >= least(d.ty) && hi <= most(d.ty)).then(|| Known::between(lo, hi))
        };
        let of_operand = match (d.op, d.floats() && depth != 0) {
            (_, false) => None,
            (ADD, _) => f.constant(d.b).and_then(|c| moved(c.checked_neg()?)),
            (SEXT, _) => Some(both),
            (ZEXT, _) if both.hi <= most(I32) => Some(both),
            (TRUNC, _) if f.known[d.a].lo >= least(I32) && f.known[d.a].hi <= most(I32) => {
                Some(both)
            }
            (AND, _) => f.constant(d.b).map(|c| Known {
                zeros: both.zeros & c as u64,
                ..Known::nothing(d.ty)
            }),
            (OR, _) if both.zeros != 0 => {
                let zeros = Known {
                    zeros: both.zeros,
                    ..Known::nothing(d.ty)
                };
                self.narrow_below(f, d.b, zeros, 0, 0, depth - 1);
                Some(zeros)
            }
            (SHR, _) if both.lo >= 0 => f.constant(d.b).and_then(|s| {
                let hi = ((both.hi as i128 + 1) << s) - 1;
                (hi <= most(d.ty) as i128).then(|| Known::between(both.lo << s, hi as i64))
            }),
            _ => None,
        };
        if let Some(known) = of_operand.filter(|&it| it != Known::nothing(f.ty(d.a))) {
            self.narrow_below(f, d.a, known, 0, 0, depth - 1);
        }
    }
    pub(super) fn learn(&mut self, f: &Func, condition: V, holds: bool) {
        self.learn_below(f, condition, holds, DEPTH_OF_LESSONS);
    }
    fn learn_below(&mut self, f: &Func, condition: V, holds: bool, depth: u32) {
        let d = *f.at(condition);
        if d.op == CMP && f.ty(d.a) <= I64 {
            let (cc, ty) = (d.x ^ !holds as u8, f.ty(d.a));
            let (x, y) = (self.known(f, d.a), self.known(f, d.b));
            self.narrow(f, d.a, x.given(cc, y, ty), cc, d.b);
            self.narrow(f, d.b, y.given(swapped(cc), x, ty), swapped(cc), d.a);
        } else if d.op == if holds { AND } else { OR }
            && depth != 0
            && f.known[d.a].is_truth()
            && f.known[d.b].is_truth()
        {
            self.learn_below(f, d.a, holds, depth - 1);
            self.learn_below(f, d.b, holds, depth - 1);
        }
        self.narrow(f, condition, Known::exactly(holds as i64), 0, 0);
    }
    /// From the edge to the block, which has no other predecessor.
    pub(super) fn learn_from_edge(&mut self, f: &Func, from: B, to: B) {
        let end = *f.end(from);
        if end.op == BR {
            self.learn(f, f.find(end.a), f.block(from).succs[0] == to);
        } else if end.op == SWITCH && end.x != IS_TABLE {
            let number = f.block(from).succs.iter().position(|&it| it == to);
            let (number, v) = (number.expect("leads there") as u32, f.find(end.a));
            let ranges = (0..end.c).map(|i| f.range(&end, i));
            let mut known = self.known(f, v);
            if number != 0 {
                let mut those = ranges.filter(|it| it.2 == number);
                let first = those.next().expect("has a case");
                known = Known::between(first.0, those.next_back().unwrap_or(first).1);
            } else {
                for (first, last, _) in ranges.clone() {
                    if first <= known.lo && known.lo <= last && last < known.hi {
                        known.lo = last + 1;
                    }
                }
                for (first, last, _) in ranges.rev() {
                    if first <= known.hi && known.hi <= last && first > known.lo {
                        known.hi = first - 1;
                    }
                }
            }
            self.narrow(f, v, known, 0, 0);
        }
    }

    fn follows_from_comparisons(&self, f: &Func, cc: u8, a: V, b: V) -> Option<bool> {
        let (wanted, mut possible) = (orders_of(cc), 7);
        let c = f.constant(b);
        for it in self.about(a).filter(|it| it.other != 0) {
            if it.other == b {
                if it.cc <= C_NE || is_unsigned(it.cc) == is_unsigned(cc) {
                    possible &= orders_of(it.cc);
                } else if cc <= C_NE && orders_of(it.cc) & EQUAL == 0 {
                    possible &= !EQUAL;
                }
            } else if let (Some(c), Some(k), true) = (c, f.constant(it.other), is_unsigned(it.cc)) {
                let (c, k) = (c as u64 & mask_of(f.ty(a)), k as u64 & mask_of(f.ty(a)));
                let order = match it.cc {
                    C_A if c <= k => C_A,
                    C_B if c >= k => C_B,
                    _ => continue,
                };
                if is_unsigned(cc) {
                    possible &= orders_of(order);
                } else if cc <= C_NE {
                    possible &= !EQUAL;
                }
            }
        }
        match possible {
            _ if possible & wanted == 0 => Some(false),
            _ if possible & !wanted == 0 => Some(true),
            _ => None,
        }
    }
    fn compare(&self, f: &Func, cc: u8, (a, x): (V, Known), (b, y): (V, Known)) -> Option<bool> {
        let ty = f.ty(a);
        let are_positive = x.lo >= 0 && y.lo >= 0;
        let other_kind = match cc {
            C_LT..=C_GT => cc + (C_B - C_LT),
            C_B..=C_A => cc - (C_B - C_LT),
            _ => cc,
        };
        x.compare(cc, y, ty)
            .or_else(|| self.follows_from_comparisons(f, cc, a, b))
            .or_else(|| are_positive.then(|| self.follows_from_comparisons(f, other_kind, a, b))?)
    }

    pub(super) fn known(&self, f: &Func, v: V) -> Known {
        self.known_below(f, v, DEPTH, false)
    }
    /// With `is_used` it has been computed without an overflow that C does not allow.
    pub(super) fn known_below(&self, f: &Func, v: V, depth: u32, is_used: bool) -> Known {
        let (d, noted) = (f.at(v), self.noted(f, v));
        if depth == 0 || d.ty > I64 || noted.lo == noted.hi || self.all.is_empty() {
            return noted;
        }
        let of = |v: V| self.known_below(f, f.find(v), depth - 1, is_used);
        let computed = match d.op {
            PHI if is_used && depth > 2 && d.x != HEADS_LOOP => {
                let operands = f.operands_of_phi(v);
                let of = |&v: &V| self.known_below(f, f.find(v), depth - 2, true);
                let all = operands.iter().map(of).reduce(Known::or);
                all.filter(|_| operands.len() <= 4).unwrap_or(noted)
            }
            _ if !d.floats() => return noted,
            SELECT => of(d.b).or(of(d.c)),
            CMP if f.ty(d.a) <= I64 => {
                let holds = self.compare(f, d.x, (d.a, of(d.a)), (d.b, of(d.b)));
                holds.map_or(noted, |it| Known::exactly(it as i64))
            }
            ADD if is_used && d.fl & EXACT != 0 => {
                let (x, y) = (of(d.a), of(d.b));
                let clamp = |v: i64| v.clamp(least(d.ty), most(d.ty));
                Known::between(
                    clamp(x.lo.saturating_add(y.lo)),
                    clamp(x.hi.saturating_add(y.hi)),
                )
                .and(known_of_result(d, d.ty, x, y))
            }
            ADD..=UMULHI => known_of_result(d, d.ty, of(d.a), of(d.b)),
            NEG | NOT | CLZ..=BSWAP | EXT..=TRUNC => {
                let x = of(d.a);
                known_of_result(d, f.ty(d.a), x, x)
            }
            _ => return noted,
        };
        let both = noted.and(computed);
        if both.lo <= both.hi { both } else { noted }
    }

    /// A value that is as good wherever all this holds.
    pub(super) fn apply(&self, f: &mut Func, v: V) -> (V, Known) {
        match self.all.is_empty() {
            true => (v, f.known[v]),
            false => self.apply_below(f, v, DEPTH),
        }
    }
    fn apply_below(&self, f: &mut Func, v: V, depth: u32) -> (V, Known) {
        let (d, noted) = (*f.at(v), self.noted(f, v));
        if d.op == CONST {
            return (v, noted);
        } else if d.ty <= I64 && noted.lo == noted.hi {
            return (f.int(d.ty, noted.lo), noted);
        } else if depth == 0 || !d.floats() || !(ADD..=SELECT).contains(&d.op) || d.op == IS_KNOWN {
            return (v, noted);
        }
        let (a, x) = self.apply_below(f, d.a, depth - 1);
        let mut new = Inst { a, ..d };
        let mut y = x;
        if d.op == SELECT && x.lo == x.hi {
            return self.apply_below(f, if x.lo != 0 { d.b } else { d.c }, depth - 1);
        } else if d.arity() >= 2 {
            (new.b, y) = self.apply_below(f, d.b, depth - 1);
        }
        let computed = match d.op {
            SELECT => {
                let z;
                (new.c, z) = self.apply_below(f, d.c, depth - 1);
                y.or(z)
            }
            CMP if f.ty(a) <= I64 => {
                let holds = self.compare(f, d.x, (d.a, x), (d.b, y));
                holds.map_or(noted, |it| Known::exactly(it as i64))
            }
            ADD..=NEG | NOT | CLZ..=BSWAP | EXT..=TRUNC if d.ty <= I64 => {
                known_of_result(&d, f.ty(a), x, y)
            }
            _ => noted,
        };
        let both = noted.and(computed);
        let known = if both.lo <= both.hi { both } else { noted };
        if d.ty <= I64 && known.lo == known.hi {
            return (f.int(d.ty, known.lo), known);
        }
        let is_kept = |range: Known| x.lo >= range.lo && x.hi <= range.hi;
        match d.op {
            AND if y.lo == y.hi && (y.lo as u64 | x.zeros) & mask_of(d.ty) == mask_of(d.ty) => {
                return (a, x);
            }
            EXT if is_kept(known_of_type(d.x)) => return (a, x),
            SEXT if x.lo >= 0 && self.is_late => new.op = ZEXT,
            DIV | MOD if d.ty <= I64 && x.lo >= 0 && y.lo >= 0 => new.op += 1,
            _ if new == d => return (v, known),
            _ => {}
        }
        let before = f.insts.n();
        let made = f.remake(new);
        match made < before || f.uses[v] <= 1 || new.op != d.op || f.at(made).op == CONST {
            true => (made, known),
            false => (v, known),
        }
    }
}
