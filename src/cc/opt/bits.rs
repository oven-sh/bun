//! One instruction that counts bits, in place of a loop that does.
use super::cfg::Cfg;
use super::func::*;
use super::known::{bits_of, mask_of};
use super::repair::Copier;
use crate::ir::*;

/// How a value changes from turn to turn.
#[derive(Copy, Clone, PartialEq)]
enum Change {
    /// By one bit.
    Shifts(u8),
    /// The same value is shifted by one bit more, or less, which goes round.
    ShiftsFurther(u8),
    ShiftsBack(u8),
    LosesLowestBit,
    Grows(V),
    /// By the lowest bit of a phi that is shifted right.
    GrowsByBitOf(V),
}

/// The number of times that the loop goes back.
#[derive(Copy, Clone)]
struct Turns {
    count: V,
    most: u32,
    /// The phi of which no more than one bit is left then.
    used_up: V,
}

struct Counter<'a> {
    f: &'a mut Func,
    c: &'a Cfg,
    l: u32,
    from_back: u32,
    /// From the values in the loop to those of the first turn.
    first: Copier,
}

impl Func {
    fn taken_from(&mut self, number: i64, v: V) -> V {
        let number = self.int(self.ty(v), number);
        self.bin(SUB, self.ty(v), number, v)
    }
    fn at_least(&mut self, cc: u8, v: V, least: i64) -> V {
        let least = self.int(self.ty(v), least);
        let is_more = self.cmp(cc, v, least);
        self.select(is_more, v, least)
    }
    /// Up to the highest that is set, but for the lowest ones.
    fn bits_above(&mut self, v: V, lowest: u32, has_no_sign: bool) -> Turns {
        let (bits, known) = (bits_of(self.ty(v)), self.known[v]);
        let has_no_sign = has_no_sign || known.lo >= 0;
        let highest = if has_no_sign {
            known.hi.max(0) as u64
        } else {
            mask_of(self.ty(v))
        };
        let most = (64 - highest.leading_zeros()).saturating_sub(lowest);
        let with_sign = self.as_op(v, SAR).filter(|_| has_no_sign);
        let (v, lowest) = match self.as_op(v, SHR).or(with_sign) {
            Some((whole, by)) if by as u32 + lowest < bits => (whole, by as u32 + lowest),
            _ => (v, lowest),
        };
        let twice = if lowest != 0 {
            self.shift(SHR, v, lowest - 1)
        } else if most < bits {
            self.shift(SHL, v, 1)
        } else if bits == 32 {
            let wide = self.un(ZEXT, I64, 0, v);
            self.shift(SHL, wide, 1)
        } else {
            let (zeros, is_set, none) = (self.un(CLZ, I32, 0, v), self.truth(v), self.int(I32, 0));
            let count = self.taken_from(64, zeros);
            let count = self.select(is_set, count, none);
            return Turns {
                count,
                most,
                used_up: 0,
            };
        };
        let odd = self.with_constant(OR, twice, 1);
        let zeros = self.un(CLZ, I32, 0, odd);
        let count = self.taken_from(bits_of(self.ty(odd)) as i64 - 1, zeros);
        Turns {
            count,
            most,
            used_up: 0,
        }
    }
}

impl Counter<'_> {
    fn is_phi(&self, v: V) -> bool {
        self.f.at(v).op == PHI && self.f.block_of[v] == self.c.loops[self.l as usize].header
    }
    fn is_invariant(&self, v: V) -> bool {
        self.f.is_invariant(v, self.c, self.l, 6)
    }
    fn change_of_phi(&self, phi: V) -> Option<Change> {
        let f = &*self.f;
        let d = f.at(f.incoming(phi, self.from_back));
        let other = if d.a == phi { d.b } else { d.a };
        match d.op {
            _ if d.ty > I64 || d.arity() != 2 || (d.a != phi && d.b != phi) => None,
            SHL | SHR | SAR if f.constant(d.b) == Some(1) => Some(Change::Shifts(d.op)),
            AND if f.as_op(other, ADD) == Some((phi, -1)) => Some(Change::LosesLowestBit),
            ADD if self.is_invariant(other) => Some(Change::Grows(other)),
            ADD => {
                let bit = if matches!(f.at(other).op, ZEXT | TRUNC) {
                    f.at(other).a
                } else {
                    other
                };
                let (of, 1) = f.as_op(bit, AND)? else {
                    return None;
                };
                let of = if f.at(of).op == TRUNC { f.at(of).a } else { of };
                let next = self.is_phi(of).then(|| f.incoming(of, self.from_back))?;
                (f.as_op(next, SHR) == Some((of, 1))).then_some(Change::GrowsByBitOf(of))
            }
            _ => None,
        }
    }
    fn change_of(&self, v: V) -> Option<Change> {
        let (f, d) = (&*self.f, self.f.at(v));
        if self.is_phi(v) {
            return self.change_of_phi(v);
        } else if d.arity() != 2 || !d.floats() {
            return None;
        }
        for phi in [d.a, d.b].into_iter().filter(|&it| self.is_phi(it)) {
            match self.change_of_phi(phi)? {
                it @ Change::LosesLowestBit if f.incoming(phi, self.from_back) == v => {
                    return Some(it);
                }
                it @ Change::Shifts(op) if op == d.op && f.at(d.b).op == CONST => return Some(it),
                _ => {}
            }
        }
        let by = if f.at(d.b).op == ZEXT {
            f.at(d.b).a
        } else {
            d.b
        };
        let counter = f.as_op(by, ADD).map_or(by, |it| it.0);
        if !matches!(d.op, SHL | SHR | SAR) || !self.is_invariant(d.a) || !self.is_phi(counter) {
            return None;
        }
        match self.change_of_phi(counter)? {
            Change::Grows(step) => match f.constant(step)? {
                1 => Some(Change::ShiftsFurther(d.op)),
                -1 => Some(Change::ShiftsBack(d.op)),
                _ => None,
            },
            _ => None,
        }
    }
    /// Until a bit of `of` is set, beginning with this one.
    fn turns_to_bit(&mut self, of: V, first: V, goes_up: bool) -> Turns {
        let (first, f) = (self.first.value(self.f, first), &mut *self.f);
        let (ty, most) = (f.ty(of), bits_of(f.ty(of)) - 1);
        let by = if goes_up {
            first
        } else {
            f.with_constant(ADD, first, 1)
        };
        let turned = f.bin(ROR, ty, of, by);
        let count = f.un(if goes_up { CTZ } else { CLZ }, I32, 0, turned);
        Turns {
            count,
            most,
            used_up: 0,
        }
    }
    /// As long as the condition holds.
    fn turns(&mut self, condition: V) -> Option<Turns> {
        use Change::*;
        let test = *self.f.at(condition);
        if test.op != CMP || self.f.ty(test.a) > I64 {
            return None;
        }
        let (bits, ends) = (
            bits_of(self.f.ty(test.a)),
            self.f.flags & (FN_MAY_NOT_END | FN_LABELADDR) == 0,
        );
        let (bound, picked) = (self.f.constant(test.b), self.f.as_op(test.a, AND));
        let log = |c: i64| (c > 0 && c & (c - 1) == 0).then(|| c.trailing_zeros());
        let both = *self.f.at(test.a);
        if (test.x, bound, both.op, picked, ends) == (C_EQ, Some(0), AND, None, true) {
            let is_mask = |it: &[V; 2]| self.is_invariant(it[0]) && self.f.at(it[1]).op == SHL;
            let [of, mask] = [[both.a, both.b], [both.b, both.a]]
                .into_iter()
                .find(is_mask)?;
            let d = *self.f.at(mask);
            return match (self.change_of(mask)?, self.f.constant(d.a)?) {
                (it @ (ShiftsFurther(_) | ShiftsBack(_)), 1) => {
                    Some(self.turns_to_bit(of, d.b, it == ShiftsFurther(SHL)))
                }
                _ => None,
            };
        } else if let (C_EQ, Some(0), Some((of, mask)), true) = (test.x, bound, picked, ends) {
            let (bit, change, d) = (log(mask)?, self.change_of(of)?, *self.f.at(of));
            let (first, f) = (self.first.value(self.f, of), &mut *self.f);
            let (op, v) = match change {
                Shifts(SHL) => (CLZ, f.shift(SHL, first, bits - 1 - bit)),
                Shifts(_) => (CTZ, f.shift(SHR, first, bit)),
                ShiftsFurther(op @ (SHR | SAR)) | ShiftsBack(op @ (SHR | SAR)) if bit == 0 => {
                    return Some(self.turns_to_bit(d.a, d.b, change == ShiftsFurther(op)));
                }
                _ => return None,
            };
            let count = f.un(op, I32, 0, v);
            return Some(Turns {
                count,
                most: bits - 1,
                used_up: 0,
            });
        }
        let is_invariant = self.is_invariant(test.b);
        let change = match (self.change_of(test.a)?, test.x, bound) {
            // These come to an end before it goes round, or never.
            (ShiftsFurther(op @ (SHR | SAR)), C_NE, Some(0)) if ends => Shifts(op),
            (ShiftsFurther(op @ (SHR | SAR)), C_A | C_GT, _) => Shifts(op),
            (ShiftsFurther(SHL), C_B | C_LT, _) if self.f.constant(both.a) == Some(1) => {
                Shifts(SHL)
            }
            (change, ..) => change,
        };
        let (first, f) = (self.first.value(self.f, test.a), &mut *self.f);
        let has_no_sign = f.known[first].lo >= 0;
        Some(match (change, test.x, bound) {
            (LosesLowestBit, C_NE, Some(0)) => Turns {
                count: f.un(POPCNT, I32, 0, first),
                most: bits,
                used_up: 0,
            },
            (Shifts(SHR), C_NE, Some(0)) => f.bits_above(first, 0, false),
            (Shifts(SAR), C_NE, Some(0)) if ends || has_no_sign => f.bits_above(first, 0, true),
            (Shifts(SHR), C_NE, Some(1)) if ends => Turns {
                used_up: test.a,
                ..f.bits_above(first, 1, false)
            },
            (Shifts(SHR), C_A, Some(c)) => Turns {
                used_up: test.a * (c == 1) as u32,
                ..f.bits_above(first, log(c.checked_add(1)?)?, false)
            },
            (Shifts(SHR | SAR), C_GT, Some(c)) => {
                let lowest = log(c.checked_add(1)?)?;
                let first = f.at_least(C_GT, first, 0);
                f.bits_above(first, lowest, true)
            }
            (Shifts(SHL), C_GT, Some(-1)) if ends => Turns {
                count: f.un(CLZ, I32, 0, first),
                most: bits - 1,
                used_up: 0,
            },
            (Shifts(SHL), C_B | C_LT, _)
                if ends
                    && is_invariant
                    && let Some(lowest) = f.constant(first).and_then(log) =>
            {
                let above = f.at_least(if test.x == C_B { C_A } else { C_GT }, test.b, 1);
                let below = f.with_constant(ADD, above, -1);
                f.bits_above(below, lowest, false)
            }
            (Shifts(SHL), C_B | C_LT, Some(c)) if ends && (test.x == C_B || has_no_sign) => {
                let (bit, zeros) = (log(c)?, f.un(CLZ, I32, 0, first));
                let count = f.with_constant(ADD, zeros, bit as i64 + 1 - bits as i64);
                Turns {
                    count: f.at_least(C_GT, count, 0),
                    most: bit,
                    used_up: 0,
                }
            }
            _ => return None,
        })
    }
    fn in_last_turn(&mut self, phi: V, it: Turns) -> Option<V> {
        let change = self.change_of_phi(phi)?;
        let (first, f) = (self.first.value(self.f, phi), &mut *self.f);
        let ty = f.ty(phi);
        let fitted = |f: &mut Func, v: V| if ty == I64 { f.un(ZEXT, I64, 0, v) } else { v };
        Some(match change {
            Change::Shifts(op) if it.most < bits_of(ty) => {
                let left = f.bin(op, ty, first, it.count);
                if phi == it.used_up {
                    f.narrow(left, Known::between(0, 1));
                }
                left
            }
            Change::Grows(step) => {
                let count = fitted(f, it.count);
                let (all, next) = (f.bin(MUL, ty, count, step), f.incoming(phi, self.from_back));
                let points = f.at(next).fl & (POINTS * (f.at(next).a == phi) as u8);
                f.bin_with(ADD, ty, points, first, all)
            }
            Change::GrowsByBitOf(of) => {
                let (all, left) = (self.first.value(self.f, of), self.in_last_turn(of, it)?);
                let f = &mut *self.f;
                let all = f.un(POPCNT, I32, 0, all);
                let left = match (of == it.used_up, f.ty(left)) {
                    (true, I32) => left,
                    (true, _) => f.un(TRUNC, I32, 0, left),
                    _ => f.un(POPCNT, I32, 0, left),
                };
                let [all, left] = [all, left].map(|it| fitted(f, it));
                let all = f.bin(ADD, ty, first, all);
                f.bin(SUB, ty, all, left)
            }
            _ => return None,
        })
    }
}

/// Uses have been counted, and loops are in shape. A sweep has to follow.
pub(super) fn count_bits(f: &mut Func, c: &Cfg) -> bool {
    let mut has_changed = false;
    for (it, l) in c.loops.iter().zip(0..) {
        let &[head, back] = &it.blocks[..] else {
            continue;
        };
        let (end, goes_back_first) = (*f.end(head), f.block(head).succs[0] == back);
        if end.op != BR
            || f.block(head).insts.len() != 1
            || !f.is_empty(back)
            || f.block(head).preds.len() != 2
        {
            continue;
        }
        let (from_back, phis) = (f.index_of_pred(head, back), f.block(head).phis.clone());
        let mut it = Counter {
            f,
            c,
            l,
            from_back,
            first: Copier::default(),
        };
        it.first.begin();
        for &phi in &phis {
            let first = it.f.incoming_or_zero(phi, 1 - from_back);
            it.first.note(phi, first);
        }
        let condition = if goes_back_first {
            it.f.truth(end.a)
        } else {
            it.f.negated(end.a)
        };
        let Some(turns) = it.turns(condition) else {
            continue;
        };
        let users = it.f.users(c);
        let is_needed =
            |f: &Func, phi: V| f.is_used_in(phi, &users, &|b| !c.is_in(b, l), &|_| false);
        let last = |&phi: &V| match is_needed(it.f, phi) {
            true => it.in_last_turn(phi, turns),
            false => Some(0),
        };
        let Some(values) = phis.iter().map(last).collect::<Option<Vec<V>>>() else {
            continue;
        };
        if may!(f, "bits {head}") {
            for &b in c.order.iter().filter(|_| values.contains(&0)) {
                let mut insts = core::mem::take(&mut f.block_mut(b).insts);
                insts.retain(|&v| f.at(v).op != ASSUME || f.is_invariant(f.at(v).a, c, l, 6));
                f.block_mut(b).insts = insts;
            }
            (phis.iter().zip(values))
                .for_each(|(&phi, value)| f.set_incoming(phi, 1 - from_back, value));
            f.only_go_to(head, goes_back_first as usize);
            f.count_uses(&c.order);
            has_changed = true;
        }
    }
    has_changed
}
