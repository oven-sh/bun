//! What changes by the same amount in each turn, and how many turns there are.
use super::*;

/// What may be taken for granted.
#[derive(Copy, Clone, PartialEq)]
pub(super) enum Faith {
    None,
    /// What is checked ahead of the loop.
    InChecks,
    /// And that there is no overflow that C does not allow, for the value is used in every turn.
    InProgram,
}

impl Affine {
    /// `turn` has 64 bits.
    pub(super) fn at(self, f: &mut Func, turn: V) -> V {
        let ty = f.ty(self.start);
        let turn = if ty == I32 {
            f.un(TRUNC, I32, 0, turn)
        } else {
            turn
        };
        let distance = f.with_constant(MUL, turn, self.step);
        f.bin_with(ADD, ty, POINTS * (ty == I64) as u8, self.start, distance)
    }
}

impl Plan<'_> {
    fn counter(&self, phi: V) -> Option<(&Carried, i64)> {
        match self.carried.iter().find(|it| it.phi == phi)? {
            it @ &Carried {
                kind: Kind::Counter(step),
                ..
            } => Some((it, step)),
            _ => None,
        }
    }
    pub(super) fn steps(&mut self, f: &mut Func, v: V, faith: Faith) -> Option<Affine> {
        let d = *f.at(v);
        if !self.varies(f, v) {
            return Some(Affine { start: v, step: 0 });
        } else if let Some(known) = self.affine.iter().find(|it| it.0 == v) {
            return Some(known.1);
        } else if !d.floats() {
            return self.counter(v).map(|(it, step)| Affine {
                start: it.first,
                step,
            });
        } else if d.ty > I64 {
            return None;
        }
        let have_no_bit_in_common =
            |f: &Func| (f.known[d.a].zeros | f.known[d.b].zeros) & mask_of(d.ty) == mask_of(d.ty);
        let (start, step) = match d.op {
            ADD | SUB | OR if d.op != OR || have_no_bit_in_common(f) => {
                let (x, y) = (self.steps(f, d.a, faith)?, self.steps(f, d.b, faith)?);
                let step = if d.op == SUB {
                    x.step.wrapping_sub(y.step)
                } else {
                    x.step.wrapping_add(y.step)
                };
                let start = match f.pointer_and_distance(&d) {
                    Some((pointer, _)) if pointer == d.a => {
                        f.bin_with(d.op, I64, POINTS, x.start, y.start)
                    }
                    Some(_) => f.bin_with(ADD, I64, POINTS, y.start, x.start),
                    None => f.bin(d.op, d.ty, x.start, y.start),
                };
                (start, step)
            }
            MUL if f.at(d.b).op != CONST => {
                let (by, x) = if self.varies(f, d.a) {
                    (d.b, d.a)
                } else {
                    (d.a, d.b)
                };
                if faith == Faith::None || self.varies(f, by) {
                    return None;
                }
                let x = self.steps(f, x, faith)?;
                self.take_for_granted(f, by, 1)
                    .then_some((x.start, x.step))?
            }
            MUL | SHL => {
                let (by, x) = (f.constant(d.b)?, self.steps(f, d.a, faith)?);
                let step = if d.op == MUL {
                    x.step.wrapping_mul(by)
                } else {
                    x.step << by
                };
                (f.bin(d.op, d.ty, x.start, d.b), step)
            }
            NEG | NOT | TRUNC => {
                let x = self.steps(f, d.a, faith)?;
                let step = if d.op == TRUNC {
                    x.step
                } else {
                    x.step.wrapping_neg()
                };
                (f.un(d.op, d.ty, 0, x.start), step)
            }
            SEXT | ZEXT => {
                let x = self.steps(f, d.a, faith)?;
                let is_exact = faith == Faith::InProgram
                    && (d.op == SEXT || f.known[d.a].lo >= 0)
                    && self.exact_step(f, d.a) == Some(x.step);
                if !is_exact && !self.stays_in_range(f, d.op, d.a, x.step) {
                    if faith == Faith::None {
                        return None;
                    }
                    self.to_check.push((d.op, x));
                }
                (f.un(d.op, I64, 0, x.start), x.step)
            }
            _ => return None,
        };
        let it = Affine {
            start,
            step: wrap(d.ty, step),
        };
        if !is_moderate(it.step) {
            return None;
        }
        self.affine.push((v, it));
        Some(it)
    }
    /// It never gets from one end of the signed (`SEXT`) or the unsigned numbers of 32 bits to the other.
    fn stays_in_range(&self, f: &Func, op: u8, v: V, step: i64) -> bool {
        let (known, (lo, hi)) = (f.known[v], f.known[v].unsigned(I32));
        let spread = if op == SEXT {
            known.hi - known.lo
        } else {
            (hi - lo) as i64
        };
        spread < (1 << 32) - step.abs() || self.in_range.contains(&(v, op))
    }
    /// Of a signed number of 32 bits, none of whose parts overflows.
    fn exact_step(&mut self, f: &mut Func, v: V) -> Option<i64> {
        let (d, step) = (*f.at(v), self.steps(f, v, Faith::InProgram)?.step);
        self.patience = self.patience.checked_sub(1)?;
        if !self.varies(f, v) || self.stays_in_range(f, SEXT, v, step) {
            return Some(step);
        } else if let Some((it, _)) = self.counter(v) {
            return (f.at(it.next).fl & EXACT != 0).then_some(step);
        } else if d.op == MUL && f.at(d.b).op != CONST {
            return self.exact_step(f, if self.varies(f, d.a) { d.a } else { d.b });
        } else if d.fl & EXACT == 0 {
            return None;
        }
        let x = self.exact_step(f, d.a)?;
        match d.op {
            ADD => x.checked_add(self.exact_step(f, d.b)?),
            SUB => x.checked_sub(self.exact_step(f, d.b)?),
            MUL => x.checked_mul(f.constant(d.b)?),
            SHL => x.checked_mul(1 << f.constant(d.b)?),
            _ => None,
        }
    }

    /// There may be more.
    pub(super) fn count_turns(&mut self, f: &mut Func) -> Option<()> {
        let d = *f.at(self.goes_on);
        if d.op != CMP || f.ty(d.a) > I64 || d.x == C_EQ {
            return no();
        }
        let (ty, widen) = (f.ty(d.a), if is_unsigned(d.x) { ZEXT } else { SEXT });
        let [a, b] = [d.a, d.b].map(|it| self.steps(f, it, Faith::InProgram));
        let (a, b) = (a.or_else(|| no())?, b.or_else(|| no())?);
        self.tested = (d.x, [a, b]);
        let turns_round = if d.x == C_NE {
            a.step < b.step
        } else {
            orders_of(d.x) & GREATER != 0
        };
        let (cc, mut low, mut high) = if turns_round {
            (swapped(d.x), b, a)
        } else {
            (d.x, a, b)
        };
        let by = low
            .step
            .checked_sub(high.step)
            .filter(|it| (1..1 << 31).contains(it));
        let by = by.or_else(|| no())?;
        if cc != C_NE && (low.step < 0 || high.step > 0) {
            return no();
        }
        // The same test has often been made ahead of the loop.
        let counters = [d.a, d.b].map(|v| {
            self.carried
                .iter()
                .find(|it| it.next == v && matches!(it.kind, Kind::Counter(_)))
        });
        let looks_ahead =
            (counters.iter().zip([a, b])).all(|(counter, it)| counter.is_some() || it.step == 0);
        if looks_ahead {
            for it in counters.into_iter().flatten().filter(|_| cc != C_NE) {
                self.in_range.push((it.phi, widen));
                if by == 1 && orders_of(cc) & EQUAL == 0 {
                    self.in_range.push((it.next, widen));
                }
            }
            for it in [&mut low, &mut high] {
                it.start = f.plus(it.start, -it.step);
            }
        }
        let quotient = if cc == C_NE {
            let distance = f.bin(SUB, ty, high.start, low.start);
            let distance = f.widened(ZEXT, distance);
            f.with_constant(UDIV, distance, by)
        } else {
            let [from, to] = [low, high].map(|it| f.widened(widen, it.start));
            if ty == I64 && (f.known[from].lo < 0 || f.known[to].lo < 0) {
                let holds = f.cmp(cc, from, to);
                self.conditions.push(holds);
            }
            let distance = f.bin(SUB, I64, to, from);
            let distance = f.plus(distance, by - (orders_of(cc) & EQUAL == 0) as i64);
            match by & (by - 1) {
                0 => f.shift(SAR, distance, by.ilog2()),
                _ => f.with_constant(DIV, distance, by),
            }
        };
        self.turns = f.plus(quotient, !looks_ahead as i64);
        Some(())
    }
    /// So few that nothing overflows.
    pub(super) fn last_turn(&mut self, f: &mut Func) -> V {
        let most = f.int(I64, 1 << 40);
        let are_few = f.cmp(C_LT, self.turns, most);
        if !self.conditions.contains(&are_few) {
            self.conditions.push(are_few);
        }
        f.plus(self.turns, -1)
    }
    pub(super) fn check_ranges(&mut self, f: &mut Func) -> Option<()> {
        for (op, it) in core::mem::take(&mut self.to_check) {
            if it.step.abs() >= 1 << 20 {
                return no();
            }
            let (turn, start) = (self.last_turn(f), f.un(op, I64, 0, it.start));
            // The turn that is left to the old loop is taken to go on in the same way.
            let turn = f.plus(turn, !self.may_finish as i64);
            let last = Affine { start, ..it }.at(f, turn);
            let (from_lowest, most) = (
                f.plus(last, (op == SEXT) as i64 * (1 << 31)),
                f.int(I64, 0xffff_ffff),
            );
            let fits = f.cmp(C_BE, from_lowest, most);
            self.conditions.push(fits);
        }
        Some(())
    }
}
