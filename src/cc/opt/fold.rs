//! Makes values that float, in their simplest form.
use super::func::*;
use super::known::*;
use crate::expr::fold_cmp;
use crate::features::SSE4_1;
use crate::ir::*;

pub(super) fn fold_integers(op: u8, ty: u8, a: i64, b: i64) -> Option<i64> {
    let (ua, ub) = (a as u64 & mask_of(ty), b as u64 & mask_of(ty));
    let (bits, s) = (bits_of(ty), b as u32 & (bits_of(ty) - 1));
    let rotated = |left: u32| (ua << left | ua >> ((bits - left) % bits)) as i64;
    Some(match op {
        ADD => a.wrapping_add(b),
        SUB => a.wrapping_sub(b),
        MUL => a.wrapping_mul(b),
        AND => a & b,
        OR => a | b,
        XOR => a ^ b,
        DIV | MOD | UDIV | UMOD if b == 0 => return None,
        DIV => a.wrapping_div(b),
        MOD => a.wrapping_rem(b),
        UDIV => (ua / ub) as i64,
        UMOD => (ua % ub) as i64,
        SHL => a << s,
        SHR => (ua >> s) as i64,
        SAR => a >> s,
        ROL => rotated(s),
        ROR => rotated((bits - s) % bits),
        MULHI => ((a as i128 * b as i128) >> bits) as i64,
        _ => ((ua as u128 * ub as u128) >> bits) as i64,
    })
}

/// How to extend the result, if 32 bits will do.
pub(super) fn after_division_of_halves(op: u8, ty: u8, x: Known, y: Known) -> Option<u8> {
    match op {
        _ if ty != I64 => None,
        UDIV | UMOD => (x.unsigned(ty).1.max(y.unsigned(ty).1) <= 0xffff_ffff).then_some(ZEXT),
        _ => (x.lo.min(y.lo) > least(I32) && x.hi.max(y.hi) <= most(I32)).then_some(SEXT),
    }
}

fn may_be_offset(ty: u8, c: i64) -> bool {
    c.unsigned_abs() >> if ty == I64 { 31 } else { 16 } == 0
}
pub(super) fn is_unsigned(cc: u8) -> bool {
    (C_B..=C_A).contains(&cc)
}
/// From a condition on signed numbers to that on unsigned ones.
const TO_UNSIGNED: u8 = C_B - C_LT;

impl Func {
    pub(super) fn int(&mut self, ty: u8, v: i64) -> V {
        let v = wrap(ty, v);
        self.intern(Inst::new(CONST, ty, 0, 0, v as u32, (v >> 32) as u32))
    }
    /// From its bits.
    pub(super) fn float(&mut self, ty: u8, bits: u64) -> V {
        self.intern(Inst::new(
            FCONST,
            ty,
            0,
            0,
            bits as u32,
            (bits >> 32) as u32,
        ))
    }
    pub(super) fn number(&mut self, ty: u8, v: f64) -> V {
        match ty {
            F32 => self.float(ty, (v as f32).to_bits() as u64),
            _ => self.float(ty, v.to_bits()),
        }
    }
    pub(super) fn zero(&mut self, ty: u8) -> V {
        match ty {
            ..=I64 => self.int(ty, 0),
            _ => self.float(ty, 0),
        }
    }
    /// Unless it is not a number.
    pub(super) fn number_in(&self, v: V) -> Option<f64> {
        let d = self.at(v);
        let it = match (d.op, d.ty) {
            (FCONST, F32) => f32::from_bits(d.b) as f64,
            (FCONST, F64 | F80) => f64::from_bits(d.imm() as u64),
            _ => return None,
        };
        (!it.is_nan()).then_some(it)
    }
    pub(super) fn slot(&mut self, slot: u32) -> V {
        self.intern(Inst::new(SLOT, I64, 0, slot, 0, 0))
    }
    pub(super) fn plus(&mut self, a: V, c: i64) -> V {
        let ty = self.ty(a);
        let c = self.int(ty, c);
        self.bin(ADD, ty, a, c)
    }
    pub(super) fn shift(&mut self, op: u8, a: V, by: u32) -> V {
        let by = self.int(I32, by as i64);
        self.bin(op, self.ty(a), a, by)
    }
    pub(super) fn with_constant(&mut self, op: u8, a: V, c: i64) -> V {
        let ty = self.ty(a);
        let c = self.int(ty, c);
        self.bin(op, ty, a, c)
    }
    /// The left operand, and the right one if that is a constant.
    #[inline(always)]
    pub(super) fn as_op(&self, v: V, op: u8) -> Option<(V, i64)> {
        let d = self.at(v);
        match d.op == op && d.fl & STAYS == 0 {
            true => Some((d.a, self.constant(d.b)?)),
            false => None,
        }
    }
    /// Of arithmetic on integers.
    fn constant_on_the_right(&self, d: &Inst) -> Option<i64> {
        (ADD..=UMULHI).contains(&d.op).then(|| self.constant(d.b))?
    }
    /// A value and what is added to it.
    #[inline(always)]
    pub(super) fn base_and_offset(&self, v: V) -> (V, i64) {
        self.as_op(v, ADD).unwrap_or((v, 0))
    }
    /// The same, with an offset that leaves room to compute with it.
    pub(super) fn parts_of_address(&self, v: V) -> (V, i64) {
        let parts = self.as_op(v, ADD);
        (parts.filter(|it| it.1.unsigned_abs() >> 60 == 0)).unwrap_or((v, 0))
    }
    fn is_only_use(&self, v: V) -> bool {
        self.uses[v] <= 1
    }
    /// As it is, unless there is just one value that it can have.
    fn made(&mut self, d: Inst) -> V {
        let v = self.intern(d);
        let k = self.known[v];
        if k.lo == k.hi && d.ty <= I64 {
            return self.int(d.ty, k.lo);
        }
        v
    }
    /// For what goes on with the operands.
    #[inline(always)]
    fn unless_too_deep(&mut self, fold: impl FnOnce(&mut Func) -> Option<V>) -> Option<V> {
        if self.folds_under_way == 64 {
            return None;
        }
        self.folds_under_way += 1;
        let simpler = fold(self);
        self.folds_under_way -= 1;
        simpler
    }
    /// What is known about an operand does not count, for a value about which less is known may take its place.
    pub(super) fn may_trap(&self, op: u8, ty: u8, b: V) -> bool {
        let is_harmless = |c: i64| c != 0 && (c != -1 || matches!(op, UDIV | UMOD));
        (DIV..=UMOD).contains(&op)
            && ty <= I64
            && !self.is_arm64()
            && !self.constant(b).is_some_and(is_harmless)
    }
    /// With these very operands.
    pub(super) fn can_be_divided(&self, d: &Inst) -> bool {
        self.known[d.b].excludes(0)
            && (matches!(d.op, UDIV | UMOD)
                || self.known[d.b].excludes(-1)
                || self.known[d.a].excludes(least(d.ty)))
    }

    /// The operands may have changed.
    pub(super) fn remake(&mut self, d: Inst) -> V {
        match d.op {
            _ if d.fl & FINAL != 0 => self.intern(d),
            ADD..=UMULHI => self.bin_with(d.op, d.ty, d.fl, d.a, d.b),
            CMP => self.cmp(d.x, d.a, d.b),
            NEG..=BITCAST => self.un(d.op, d.ty, d.x, d.a),
            SELECT => self.select(d.a, d.b, d.c),
            LANE => self.lane(d.a, d.x, d.b),
            INSN if let Some(same) =
                self.what_zero_leaves(d.ty, d.x as u32, self.extra.slice(d.b, d.b + d.c)) =>
            {
                same
            }
            _ => self.intern(d),
        }
    }
    /// Of the operands of a pattern.
    pub(super) fn what_zero_leaves(&self, ty: u8, effects: u32, operands: &[V]) -> Option<V> {
        let is_zero = |v: V| self.at(v).op == FCONST && self.at(v).imm() == 0;
        let left = match *operands {
            _ if effects & P_IGNORES_ZERO == 0 => return None,
            [a, b] if is_zero(b) => a,
            [a, b] if is_zero(a) && effects & P_COMMUTES != 0 => b,
            _ => return None,
        };
        (self.ty(left) == ty).then_some(left)
    }

    /// Of the bits that are wanted: a value that has them, and by how much it has to be shifted to the left.
    fn source_of_bits(&self, v: V, wanted: u64, depth: u32) -> (V, i32) {
        let (v, d) = (self.find(v), self.at(self.find(v)));
        let Some(depth) = depth.checked_sub(1) else {
            return (v, 0);
        };
        let has_none = |v: V, of: u64| of & !self.known[v].zeros == 0;
        let (of, wanted, by) = match (d.op, self.constant(d.b * (d.arity() == 2) as u32)) {
            (PHI, _) if d.x != HEADS_LOOP && self.block(self.block_of[v]).preds.len() <= 3 => {
                let mut all = (self.operands_of_phi(v).iter())
                    .map(|&it| (it != 0).then(|| self.source_of_bits(it, wanted, depth * 2 / 3)));
                let first = all
                    .next()
                    .flatten()
                    .filter(|&it| all.all(|other| other == Some(it)));
                return first.unwrap_or((v, 0));
            }
            _ if !d.floats() => return (v, 0),
            (OR | XOR, _) if has_none(d.b, wanted) => (d.a, wanted, 0),
            (OR | XOR, _) if has_none(d.a, wanted) => (d.b, wanted, 0),
            (AND, Some(c)) if wanted & !(c as u64) == 0 => (d.a, wanted, 0),
            (TRUNC, _) => (d.a, wanted, 0),
            (ZEXT | SEXT, _) if wanted >> 32 == 0 => (d.a, wanted, 0),
            (EXT, _) if wanted >> (MT_SIZE[d.x as usize] * 8) == 0 => (d.a, wanted, 0),
            (SHL, Some(by @ 0..64)) if wanted.trailing_zeros() as i64 >= by => {
                (d.a, wanted >> by, by as i32)
            }
            (SHR | SAR, Some(by @ 0..64))
                if (wanted.leading_zeros() + bits_of(d.ty)) as i64 >= 64 + by =>
            {
                (d.a, wanted << by, -by as i32)
            }
            _ => return (v, 0),
        };
        let (source, more) = self.source_of_bits(of, wanted, depth);
        (source, by + more)
    }
    /// A value that has the same bits where `wanted` has any.
    pub(super) fn narrowed(&mut self, v: V, wanted: u64, depth: u32) -> V {
        let d = *self.at(v);
        let looks_back = d.op == PHI || (d.op == SHR && self.at(d.a).op == PHI);
        if looks_back && d.ty <= I64 && wanted & mask_of(d.ty) != 0 && self.is_being_swept {
            let (source, by) = self.source_of_bits(v, wanted & mask_of(d.ty), 20);
            if source != v && (by == 0 || d.op == PHI) {
                let wide = if d.ty == I64 {
                    self.widened(ZEXT, source)
                } else {
                    source
                };
                let wide = self.shift(if by < 0 { SHR } else { SHL }, wide, by.unsigned_abs());
                return match self.ty(wide) == d.ty {
                    true => wide,
                    false => self.un(TRUNC, I32, 0, wide),
                };
            }
        }
        if !d.floats() || d.ty > I64 {
            return v;
        }
        let wanted = wanted & mask_of(d.ty);
        let up_to_top = u64::MAX.checked_shr(wanted.leading_zeros()).unwrap_or(0);
        let has_none = |f: &Func, v: V, of: u64| of & !f.known[v].zeros == 0;
        match d.op {
            OR | XOR | ADD | SUB => {
                let matter = if d.op >= AND { wanted } else { up_to_top };
                if has_none(self, d.b, matter) {
                    return self.narrowed(d.a, wanted, depth);
                } else if d.op != SUB && has_none(self, d.a, matter) {
                    return self.narrowed(d.b, wanted, depth);
                }
            }
            AND => {
                if let Some(c) = self.constant(d.b)
                    && wanted & !(c as u64) & !self.known[d.a].zeros == 0
                {
                    return self.narrowed(d.a, wanted, depth);
                }
            }
            EXT if wanted >> (MT_SIZE[d.x as usize] * 8) == 0 => {
                return self.narrowed(d.a, wanted, depth);
            }
            SEXT if wanted >> 32 == 0 => return self.un(ZEXT, I64, 0, d.a),
            TRUNC => {
                let depth = depth.saturating_sub(1) * self.is_only_use(v) as u32;
                let wide = self.narrowed(d.a, wanted, depth);
                return if wide == d.a {
                    v
                } else {
                    self.un(TRUNC, I32, 0, wide)
                };
            }
            SAR if let Some(s) = self.constant(d.b)
                && self.is_only_use(v)
                && wanted.leading_zeros() - (64 - bits_of(d.ty))
                    >= s as u32 & (bits_of(d.ty) - 1) =>
            {
                return self.bin(SHR, d.ty, d.a, d.b);
            }
            _ => {}
        }
        if depth == 0 || !self.is_only_use(v) {
            return v;
        }
        let of_operands = match d.op {
            ADD | SUB | MUL | NEG => up_to_top,
            AND | OR | XOR | NOT | SELECT => wanted,
            SHL if let Some(s) = self.constant(d.b) => wanted >> (s as u32 & (bits_of(d.ty) - 1)),
            SHR if let Some(s) = self.constant(d.b) => wanted << (s as u32 & (bits_of(d.ty) - 1)),
            _ => return v,
        };
        let mut new = d;
        if d.op == SELECT {
            new.b = self.narrowed(d.b, of_operands, depth - 1);
            new.c = self.narrowed(d.c, of_operands, depth - 1);
        } else {
            new.a = self.narrowed(d.a, of_operands, depth - 1);
            if d.arity() == 2 && !matches!(d.op, SHL | SHR) {
                new.b = self.narrowed(d.b, of_operands, depth - 1);
            }
        }
        if new == d {
            return v;
        }
        let made = self.remake(new.with(0));
        self.uses[made] = self.uses[made].min(1 + (made <= v) as u8);
        made
    }

    pub(super) fn bin(&mut self, op: u8, ty: u8, a: V, b: V) -> V {
        self.bin_with(op, ty, 0, a, b)
    }
    pub(super) fn bin_with(&mut self, op: u8, ty: u8, fl: u8, mut a: V, mut b: V) -> V {
        if ty > I64 {
            return self.bin_of_floats(op, ty, a, b);
        }
        let commutes = matches!(op, ADD | MUL | AND | OR | XOR | MULHI | UMULHI);
        if let Some(x) = self.constant(a) {
            if let Some(y) = self.constant(b) {
                if let Some(v) = fold_integers(op, ty, x, y) {
                    return self.int(ty, v);
                }
            } else if commutes {
                return self.bin_with(op, ty, fl & !POINTS, b, a);
            }
        }
        let simpler = match self.constant(b) {
            Some(c) => self.bin_with_constant(op, ty, fl, a, c),
            None => {
                if commutes && fl & POINTS == 0 && (self.rank[a], a) > (self.rank[b], b) {
                    (a, b) = (b, a);
                }
                self.bin_of_values(op, ty, fl, a, b)
            }
        };
        simpler.unwrap_or_else(|| {
            let is_plain = op == ADD && self.constant(b).is_some_and(|c| c < LOWEST_ADDRESS);
            let fl = if is_plain { fl & !POINTS } else { fl };
            self.made(Inst::new(op, ty, 0, a, b, 0).with(fl))
        })
    }

    fn bin_with_constant(&mut self, op: u8, ty: u8, fl: u8, a: V, c: i64) -> Option<V> {
        let (d, bits, mask) = (*self.at(a), bits_of(ty), mask_of(ty));
        let (u, inner) = (c as u64 & mask, self.constant_on_the_right(&d));
        let s = c as u32 & (bits - 1);
        Some(match op {
            ADD | SUB | OR | XOR if c == 0 => a,
            SHL..=ROR if s == 0 => a,
            SHL..=ROR if s as i64 != c => self.shift(op, a, s),
            SUB => {
                let fl = if c == least(ty) { 0 } else { fl };
                let c = self.int(ty, c.wrapping_neg());
                self.bin_with(ADD, ty, fl, a, c)
            }
            ADD => match (d.op, inner) {
                (ADD, Some(k)) if d.fl & FINAL == 0 => {
                    let sum = k.wrapping_add(c);
                    let is_exact = k.checked_add(c) == Some(wrap(ty, sum));
                    let points = ty == I64 && k.max(c) < LOWEST_ADDRESS;
                    let fl = (fl & d.fl & (EXACT * is_exact as u8))
                        | ((fl | d.fl) & POINTS)
                        | (points as u8 * POINTS);
                    let sum = self.int(ty, sum);
                    self.bin_with(ADD, ty, fl, d.a, sum)
                }
                (SUB, _) if let Some(k) = self.constant(d.a) => {
                    let k = self.int(ty, k.wrapping_add(c));
                    self.bin(SUB, ty, k, d.b)
                }
                (NEG | NOT, _) => {
                    let k = self.int(ty, c.wrapping_sub((d.op == NOT) as i64));
                    self.bin(SUB, ty, k, d.a)
                }
                (SELECT, _) => return self.into_arms(d, |f, it| f.plus(it, c)),
                _ => return None,
            },
            MUL => match (d.op, inner) {
                _ if c == 0 => self.int(ty, 0),
                _ if c == 1 => a,
                _ if c == -1 => self.un(NEG, ty, 0, a),
                _ if u.is_power_of_two() => {
                    let by = self.int(I32, u.trailing_zeros() as i64);
                    self.bin_with(SHL, ty, if c > 0 { fl } else { 0 }, a, by)
                }
                (MUL, Some(k)) => self.with_constant(MUL, d.a, k.wrapping_mul(c)),
                (SHL, Some(k)) => self.with_constant(MUL, d.a, c << k),
                (ADD, Some(k)) if ty == I64 => {
                    let product = self.with_constant(MUL, d.a, c);
                    self.plus(product, k.wrapping_mul(c))
                }
                (SUB, _)
                    if ty == I64
                        && let Some(k) = self.constant(d.a) =>
                {
                    let product = self.with_constant(MUL, d.b, c.wrapping_neg());
                    self.plus(product, k.wrapping_mul(c))
                }
                (NEG, _) => self.with_constant(MUL, d.a, c.wrapping_neg()),
                (SELECT, _) => return self.into_arms(d, |f, it| f.with_constant(MUL, it, c)),
                _ => return None,
            },
            UDIV | DIV if c == 1 => a,
            UMOD | MOD if c == 1 => self.int(ty, 0),
            UDIV if u.is_power_of_two() => self.shift(SHR, a, u.trailing_zeros()),
            UMOD if u.is_power_of_two() => self.with_constant(AND, a, c.wrapping_sub(1)),
            DIV if c > 0 && u.is_power_of_two() && self.known[a].low_zeros() >= u.ilog2() => {
                self.shift(SAR, a, u.ilog2())
            }
            DIV..=UMOD => {
                let b = self.int(ty, c);
                return self.division(op, ty, a, b);
            }
            AND => {
                let zeros = self.known[a].zeros;
                if (u | zeros) & mask == mask {
                    return Some(a);
                } else if u & !zeros == 0 {
                    return Some(self.int(ty, 0));
                }
                match (d.op, inner) {
                    (AND, Some(k)) => self.with_constant(AND, d.a, k & c),
                    (OR, Some(k)) if k & c == c => self.int(ty, c),
                    (ZEXT, _) => {
                        let low = self.with_constant(AND, d.a, c);
                        self.un(ZEXT, I64, 0, low)
                    }
                    (SELECT, _)
                        if let Some(v) = self.into_arms(d, |f, it| f.with_constant(AND, it, c)) =>
                    {
                        v
                    }
                    _ => {
                        let narrow = self.narrowed(a, u, 3);
                        if narrow != a {
                            self.with_constant(AND, narrow, c)
                        } else if ty == I64
                            && u <= 0xffff_ffff
                            && (u == 0xffff_ffff || c >> 31 != 0)
                        {
                            let low = self.un(TRUNC, I32, 0, a);
                            let low = self.with_constant(AND, low, c);
                            self.un(ZEXT, I64, 0, low)
                        } else {
                            return None;
                        }
                    }
                }
            }
            OR => match (d.op, inner) {
                _ if c == -1 => self.int(ty, -1),
                (OR, Some(k)) => self.with_constant(OR, d.a, k | c),
                (AND, Some(k)) if k | c == -1 => self.with_constant(OR, d.a, c),
                (SELECT, _) => return self.into_arms(d, |f, it| f.with_constant(OR, it, c)),
                _ => return None,
            },
            XOR => match (d.op, inner) {
                _ if c == -1 => self.un(NOT, ty, 0, a),
                (CMP, _) if c == 1 => self.negated(a),
                (XOR, Some(k)) => self.with_constant(XOR, d.a, k ^ c),
                (NOT, _) => self.with_constant(XOR, d.a, !c),
                (SELECT, _) => return self.into_arms(d, |f, it| f.with_constant(XOR, it, c)),
                _ => return None,
            },
            SHL => return self.shift_left(ty, a, s),
            SHR => match (d.op, inner) {
                (SHR, Some(k)) if k as u32 + s < bits => self.shift(SHR, d.a, k as u32 + s),
                (SAR, _) if s == bits - 1 => self.shift(SHR, d.a, s),
                (SHL, Some(k)) if k as u32 == s => self.with_constant(AND, d.a, (mask >> s) as i64),
                (SHL, Some(k)) if self.known[d.a].unsigned(ty).1 <= mask >> k => {
                    match s.checked_sub(k as u32) {
                        Some(right) => self.shift(SHR, d.a, right),
                        None => self.shift(SHL, d.a, k as u32 - s),
                    }
                }
                (AND, Some(k)) if self.is_only_use(a) => {
                    let shifted = self.shift(SHR, d.a, s);
                    self.with_constant(AND, shifted, ((k as u64 & mask) >> s) as i64)
                }
                (ZEXT, _) if s < 32 => {
                    let low = self.shift(SHR, d.a, s);
                    self.un(ZEXT, I64, 0, low)
                }
                _ => {
                    let narrow = self.narrowed(a, mask << s, 2);
                    return (narrow != a).then(|| self.shift(SHR, narrow, s));
                }
            },
            SAR => match (d.op, inner) {
                _ if self.known[a].lo >= 0 => self.shift(SHR, a, s),
                (SAR, Some(k)) => self.shift(SAR, d.a, (k as u32 + s).min(bits - 1)),
                (SHL, Some(k)) if k as u32 == s && ty == I32 && matches!(s, 16 | 24) => {
                    self.un(EXT, I32, if s == 24 { I8 } else { I16 }, d.a)
                }
                (SHL, Some(k)) if k as u32 == s && ty == I64 && s == 32 => {
                    let low = self.un(TRUNC, I32, 0, d.a);
                    self.un(SEXT, I64, 0, low)
                }
                (SHL, Some(k))
                    if k as u32 == s
                        && self.known[d.a].lo >= least(ty) >> s
                        && self.known[d.a].hi <= most(ty) >> s =>
                {
                    d.a
                }
                (SEXT, _) => {
                    let low = self.shift(SAR, d.a, s.min(31));
                    self.un(SEXT, I64, 0, low)
                }
                _ => return None,
            },
            ROL => self.shift(ROR, a, bits - s),
            ROR => match (d.op, inner) {
                (ROR, Some(k)) => self.shift(ROR, d.a, (k as u32 + s) % bits),
                _ => return None,
            },
            MULHI | UMULHI if c == 0 => self.int(ty, 0),
            UMULHI if c == 1 => self.int(ty, 0),
            _ => return None,
        })
    }
    fn shift_left(&mut self, ty: u8, a: V, s: u32) -> Option<V> {
        let (d, bits, mask) = (*self.at(a), bits_of(ty), mask_of(ty));
        let takes_bits_apart = |f: &Func, v: V| {
            let (v, d) = (f.as_op(v, AND).map_or(v, |it| it.0), f.at(v));
            f.as_op(v, SHR).is_some() && f.is_only_use(v) && matches!(d.op, AND | SHR)
        };
        Some(match (d.op, self.constant_on_the_right(&d)) {
            (SHL, Some(k)) if k as u32 + s < bits => self.shift(SHL, d.a, k as u32 + s),
            (MUL, Some(k)) => self.with_constant(MUL, d.a, k << s),
            (ADD, Some(k)) if ty == I64 => {
                let shifted = self.shift(SHL, d.a, s);
                self.plus(shifted, k << s)
            }
            (SUB, _)
                if ty == I64
                    && s < 4
                    && let Some(k) = self.constant(d.a) =>
            {
                let negated = self.un(NEG, I64, 0, d.b);
                let shifted = self.shift(SHL, negated, s);
                self.plus(shifted, k << s)
            }
            (SHR | SAR, Some(k)) if k as u32 == s => self.with_constant(AND, d.a, -1 << s),
            (SHR | AND, Some(k))
                if !self.is_arm64() && self.is_only_use(a) && takes_bits_apart(self, a) =>
            {
                let (shifted, kept) = if d.op == AND { (d.a, k) } else { (a, -1) };
                let (v, right) = self.as_op(shifted, SHR)?;
                let kept = ((kept as u64 & mask >> right) << s) as i64;
                let moved = match (right as u32).checked_sub(s) {
                    Some(by) => self.shift(SHR, v, by),
                    None => self.shift(SHL, v, s - right as u32),
                };
                self.with_constant(AND, moved, kept)
            }
            (ZEXT, _)
                if !self.is_arm64()
                    && (4..32).contains(&s)
                    && self.known[a].hi < 1 << (32 - s)
                    && self.is_only_use(a)
                    && self.is_only_use(d.a)
                    && takes_bits_apart(self, d.a) =>
            {
                let low = self.shift(SHL, d.a, s);
                self.un(ZEXT, I64, 0, low)
            }
            _ => {
                let narrow = self.narrowed(a, mask >> s, 2);
                return (narrow != a).then(|| self.shift(SHL, narrow, s));
            }
        })
    }
    /// If both are constants.
    fn into_arms(&mut self, choice: Inst, op: impl Fn(&mut Func, V) -> V) -> Option<V> {
        self.constant(choice.b)?;
        self.constant(choice.c)?;
        let (yes, no) = (op(self, choice.b), op(self, choice.c));
        Some(self.select(choice.a, yes, no))
    }
    fn division(&mut self, op: u8, ty: u8, a: V, b: V) -> Option<V> {
        let (x, y) = (self.known[a], self.known[b]);
        if matches!(op, DIV | MOD) && x.lo >= 0 && y.lo >= 0 {
            return Some(self.bin(op + 1, ty, a, b));
        }
        if let Some(widen) = after_division_of_halves(op, ty, x, y) {
            let (a, b) = (self.un(TRUNC, I32, 0, a), self.un(TRUNC, I32, 0, b));
            let v = self.bin(op, I32, a, b);
            return Some(self.un(widen, I64, 0, v));
        }
        (op == UMOD && x.unsigned(ty).1 < y.unsigned(ty).0).then_some(a)
    }
    /// A value and by how much it is multiplied.
    pub(super) fn as_product(&self, v: V) -> (V, i64) {
        (self.as_op(v, MUL))
            .or_else(|| self.as_op(v, SHL).map(|(v, s)| (v, 1 << s)))
            .unwrap_or((v, 1))
    }

    /// What has been cut off is made up for, where that has gone the wrong way.
    fn rounded_by_hand(&mut self, op: u8, fl: u8, cut: V, went_wrong: V) -> Option<V> {
        let (d, test) = (*self.at(cut), self.at(went_wrong));
        let test = *self.at(if test.op == ZEXT { test.a } else { went_wrong });
        let (less, greater) = match (test.op, test.x) {
            (CMP, C_LT) => (test.a, test.b),
            (CMP, C_GT) => (test.b, test.a),
            _ => return None,
        };
        let (number, back) = if op == SUB {
            (less, greater)
        } else {
            (greater, less)
        };
        let back = self.at(back);
        let is_it = d.x == 0
            && [&d, &test, back].iter().all(|it| it.floats())
            && (number, back.op, back.a) == (d.a, I2F, cut)
            && back.ty <= F64
            && (fl & EXACT != 0 || (self.ty(number), d.ty) != (F64, I32))
            && (self.is_arm64() || self.features & SSE4_1 != 0);
        is_it.then(|| {
            let how = if op == SUB { DOWN } else { UP };
            let rounded = self.intern(Inst::new(ROUND, self.ty(number), how, number, 0, 0));
            self.un(F2I, d.ty, 0, rounded)
        })
    }

    fn bin_of_values(&mut self, op: u8, ty: u8, fl: u8, a: V, b: V) -> Option<V> {
        let (x, y) = (*self.at(a), *self.at(b));
        if matches!(op, ADD | SUB)
            && x.op == F2I
            && let Some(v) = self.rounded_by_hand(op, fl, a, b)
        {
            return Some(v);
        }
        let may_reorder = ty == I64 || fl & EXACT == 0;
        let other = |d: &Inst, v: V| match v {
            _ if d.a == v => Some(d.b),
            _ if d.b == v => Some(d.a),
            _ => None,
        };
        Some(match op {
            ADD => {
                if y.op == NEG {
                    return Some(self.bin_with(SUB, ty, fl & POINTS, a, y.a));
                } else if x.op == NEG {
                    return Some(self.bin(SUB, ty, b, x.a));
                } else if x.op == SUB && x.b == b {
                    return Some(x.a);
                } else if y.op == SUB && y.b == a {
                    return Some(y.a);
                }
                if may_reorder {
                    for (sum, is_left) in [(a, true), (b, false)] {
                        if let Some((v, c)) = self.as_op(sum, ADD)
                            && self.at(sum).fl & FINAL == 0
                            && (self.is_only_use(sum) || may_be_offset(ty, c))
                        {
                            let (l, r) = if is_left { (v, b) } else { (a, v) };
                            let may_be_address =
                                is_left && c >= LOWEST_ADDRESS && x.fl & POINTS == 0;
                            let fl = fl & (POINTS * !may_be_address as u8);
                            let (rest, c) = (self.bin_with(ADD, ty, fl, l, r), self.int(ty, c));
                            return Some(self.bin_with(ADD, ty, fl, rest, c));
                        }
                    }
                    if y.op == SUB
                        && fl & POINTS != 0
                        && self.constant(y.a).is_some_and(|c| may_be_offset(ty, c))
                    {
                        let rest = self.bin_with(SUB, ty, POINTS, a, y.b);
                        return Some(self.bin_with(ADD, ty, POINTS, rest, y.a));
                    }
                }
                let ((p, m), (q, n)) = (self.as_product(a), self.as_product(b));
                if p == q && (m == n || (m != 1 && n != 1) || x.op == MUL || y.op == MUL) {
                    return Some(self.with_constant(MUL, p, m.wrapping_add(n)));
                }
                return may_reorder.then(|| self.regrouped(op, ty, fl, a, b))?;
            }
            SUB => {
                if a == b {
                    return Some(self.int(ty, 0));
                } else if let Some(c) = self.constant(a) {
                    return match (c, y.op) {
                        (0, _) => Some(self.un(NEG, ty, 0, b)),
                        (-1, _) => Some(self.un(NOT, ty, 0, b)),
                        (1, CMP) => Some(self.negated(b)),
                        _ if c > 0
                            && c & c.wrapping_add(1) == 0
                            && !self.known[b].zeros & !c as u64 == 0 =>
                        {
                            Some(self.with_constant(XOR, b, c))
                        }
                        (_, XOR)
                            if let Some(k @ 1..) = self.constant(y.b)
                                && k & k.wrapping_add(1) == 0
                                && !self.known[y.a].zeros & !k as u64 == 0 =>
                        {
                            Some(self.with_constant(ADD, y.a, c.wrapping_sub(k)))
                        }
                        (_, ADD) => self.constant(y.b).map(|k| {
                            let c = self.int(ty, c.wrapping_sub(k));
                            self.bin(SUB, ty, c, y.a)
                        }),
                        (_, SUB) => self
                            .constant(y.a)
                            .map(|k| self.plus(y.b, c.wrapping_sub(k))),
                        (_, NEG) => Some(self.plus(y.a, c)),
                        _ => None,
                    };
                } else if y.op == NEG {
                    return Some(self.bin_with(ADD, ty, fl & POINTS, a, y.a));
                } else if x.op == ADD
                    && let Some(rest) = other(&x, b)
                {
                    return Some(rest);
                } else if y.op == ADD
                    && let Some(rest) = other(&y, a)
                {
                    return Some(self.un(NEG, ty, 0, rest));
                } else if y.op == SUB && y.a == a {
                    return Some(y.b);
                } else if x.op == SUB && x.a == b {
                    return Some(self.un(NEG, ty, 0, x.b));
                } else if x.op == GADDR && y.op == GADDR && x.a == 0 && y.a == 0 {
                    return None;
                }
                let ((p, m), (q, n)) = (self.base_and_offset(a), self.base_and_offset(b));
                if (may_reorder || p == q) && (m != 0 || n != 0) && (x.fl | y.fl) & FINAL == 0 {
                    let may_be_address = m >= LOWEST_ADDRESS && x.fl & POINTS == 0;
                    let fl = fl & (POINTS * !may_be_address as u8);
                    let rest = self.bin_with(SUB, ty, fl, p, q);
                    let c = self.int(ty, m.wrapping_sub(n));
                    return Some(self.bin_with(ADD, ty, fl, rest, c));
                } else if x.op == ADD && y.op == ADD {
                    for (same, l) in [(x.a, x.b), (x.b, x.a)] {
                        if let Some(r) = other(&y, same) {
                            return Some(self.bin(SUB, ty, l, r));
                        }
                    }
                } else if x.op == SUB && y.op == SUB && x.b == y.b {
                    return Some(self.bin(SUB, ty, x.a, y.a));
                } else if y.op == SUB
                    && may_reorder
                    && let Some(c) = self.constant(y.a)
                {
                    let sum = self.bin_with(ADD, ty, fl & POINTS, a, y.b);
                    return Some(self.plus(sum, c.wrapping_neg()));
                } else if x.op == SUB
                    && may_reorder
                    && self.is_only_use(a)
                    && let Some(c) = self.constant(x.a)
                {
                    let (sum, c) = (self.bin(ADD, ty, x.b, b), self.int(ty, c));
                    return Some(self.bin(SUB, ty, c, sum));
                }
                let ((p, m), (q, n)) = (self.as_product(a), self.as_product(b));
                if p == q && ((m != 1 && n != 1) || x.op == MUL || y.op == MUL) {
                    return Some(self.with_constant(MUL, p, m.wrapping_sub(n)));
                }
                return None;
            }
            MUL => return may_reorder.then(|| self.regrouped(op, ty, 0, a, b))?,
            DIV..=UMOD => return self.division(op, ty, a, b),
            AND | OR if a == b => a,
            XOR if a == b => self.int(ty, 0),
            AND | OR | XOR => {
                if x.op == CMP
                    && y.op == CMP
                    && op != XOR
                    && let Some(v) = self.both_conditions(op, a, b)
                {
                    return Some(v);
                } else if (x.op == NOT && x.a == b) || (y.op == NOT && y.a == a) {
                    return Some(self.int(ty, -((op != AND) as i64)));
                } else if x.op == ZEXT && y.op == ZEXT {
                    let low = self.bin(op, I32, x.a, y.a);
                    return Some(self.un(ZEXT, I64, 0, low));
                }
                for (d, v) in [(x, b), (y, a)] {
                    match other(&d, v).filter(|_| matches!(d.op, AND | OR | XOR)) {
                        Some(rest) if op == XOR && d.op == XOR => return Some(rest),
                        Some(_) if op != XOR && d.op == op => return Some(a + b - v),
                        Some(_) if op != XOR && d.op != XOR => return Some(v),
                        _ => {}
                    }
                }
                if x.op == AND && y.op == AND && op != AND {
                    for (same, l) in [(x.a, x.b), (x.b, x.a)] {
                        if let Some(r) = other(&y, same)
                            && (self.is_only_use(a) || self.is_only_use(b) || same == x.a)
                            && (self.is_only_use(a) && self.is_only_use(b)
                                || self.at(l).op == CONST && self.at(r).op == CONST)
                        {
                            let rest = self.bin(op, ty, l, r);
                            return Some(self.bin(AND, ty, same, rest));
                        }
                    }
                }
                if op != AND
                    && let Some(v) = self.rotation(op, x, y).or_else(|| self.rotation(op, y, x))
                {
                    return Some(v);
                }
                for (inner, rest) in [(a, b), (b, a)] {
                    if let Some((v, c)) = self.as_op(inner, op)
                        && self.is_only_use(inner)
                    {
                        let v = self.bin(op, ty, v, rest);
                        return Some(self.with_constant(op, v, c));
                    }
                }
                return self.regrouped(op, ty, 0, a, b);
            }
            SHL..=ROR => {
                let count = self.narrowed(b, bits_of(ty) as u64 - 1, 3);
                let bits = bits_of(ty) as i64;
                if self.constant(a) == Some(0)
                    || (self.constant(a) == Some(-1) && matches!(op, SAR | ROL | ROR))
                {
                    a
                } else if count != b {
                    self.bin(op, ty, a, count)
                } else if y.op == SUB
                    && self.is_only_use(b)
                    && self.constant(y.a).is_some_and(|c| c % bits == 0)
                {
                    let count = self.un(NEG, I32, 0, y.b);
                    self.bin(op, ty, a, count)
                } else if op == SAR && self.known[a].lo >= 0 {
                    self.bin(SHR, ty, a, b)
                } else {
                    return None;
                }
            }
            _ => return None,
        })
    }
    /// What stays the same in a loop comes together.
    fn regrouped(&mut self, op: u8, ty: u8, fl: u8, a: V, b: V) -> Option<V> {
        for (inner, outer) in [(a, b), (b, a)] {
            let d = *self.at(inner);
            if d.op != op || d.fl & (FINAL | STAYS) != 0 || !self.is_only_use(inner) {
                continue;
            }
            let (low, high) = match self.rank[d.a] <= self.rank[d.b] {
                true => (d.a, d.b),
                false => (d.b, d.a),
            };
            if self.rank[low].max(self.rank[outer]) >= self.rank[high] {
                continue;
            }
            let pointer = match (fl & POINTS != 0, inner == a) {
                (false, _) => 0,
                (true, false) => a,
                (true, true) if d.fl & POINTS != 0 => d.a,
                _ => continue,
            };
            let join = |f: &mut Func, l: V, r: V, pointer: V| match pointer {
                _ if pointer == l => f.bin_with(op, ty, POINTS, l, r),
                _ if pointer == r => f.bin_with(op, ty, POINTS, r, l),
                _ => f.bin(op, ty, l, r),
            };
            let first = join(self, low, outer, pointer);
            let pointer = if pointer == high || pointer == 0 {
                pointer
            } else {
                first
            };
            return Some(join(self, first, high, pointer));
        }
        None
    }
    fn rotation(&mut self, op: u8, left: Inst, right: Inst) -> Option<V> {
        if left.op != SHL || right.op != SHR || left.a != right.a {
            return None;
        }
        let (m, n, ty) = (self.at(left.b), self.at(right.b), left.ty);
        if m.op == CONST && n.op == CONST {
            let is_whole = m.imm() + n.imm() == bits_of(ty) as i64;
            is_whole.then(|| self.bin(ROR, ty, left.a, right.b))
        } else if op != OR {
            None
        } else if m.op == NEG && m.a == right.b {
            Some(self.bin(ROR, ty, left.a, right.b))
        } else if n.op == NEG && n.a == left.b {
            Some(match self.is_arm64() {
                true => self.bin(ROR, ty, left.a, right.b),
                false => self.bin(ROL, ty, left.a, left.b),
            })
        } else {
            None
        }
    }

    /// A value, and the first and the last of those for which the comparison holds. They go round in a circle.
    pub(super) fn as_range(&self, c: V) -> Option<(V, u64, u64)> {
        let d = self.at(c);
        let (k, ty) = (self.constant(d.b)?, self.ty(d.a));
        let (mask, sign) = (mask_of(ty), least(ty) as u64);
        let (v, added) = self.base_and_offset(d.a);
        let k = k as u64;
        let (first, last) = match d.x {
            C_EQ => (k, k),
            C_NE => (k.wrapping_add(1), k.wrapping_sub(1)),
            C_B => (0, k.wrapping_sub(1)),
            C_A => (k.wrapping_add(1), mask),
            C_LT => (sign, k.wrapping_sub(1)),
            C_GT => (k.wrapping_add(1), !sign),
            _ => return None,
        };
        let back = |it: u64| it.wrapping_sub(added as u64) & mask;
        Some((v, back(first), back(last)))
    }
    pub(super) fn is_within(&mut self, v: V, first: u64, last: u64) -> V {
        let (ty, k) = (self.ty(v), self.known[v]);
        let (mask, signed) = (mask_of(ty), |it: u64| wrap(ty, it as i64));
        let (cc, v, bound) = if first == last {
            (C_EQ, v, first)
        } else if last.wrapping_add(2) & mask == first {
            (C_NE, v, last.wrapping_add(1))
        } else if first <= last && first <= k.unsigned(ty).0 {
            (C_BE, v, last)
        } else if first <= last && last >= k.unsigned(ty).1 {
            (C_AE, v, first)
        } else if signed(first) <= signed(last) && signed(first) <= k.lo {
            (C_LE, v, last)
        } else if signed(first) <= signed(last) && signed(last) >= k.hi {
            (C_GE, v, first)
        } else {
            let moved = self.plus(v, (first as i64).wrapping_neg());
            (C_BE, moved, last.wrapping_sub(first))
        };
        let bound = self.int(ty, bound as i64);
        self.cmp(cc, v, bound)
    }
    /// As a single comparison.
    pub(super) fn both_conditions(&mut self, op: u8, a: V, b: V) -> Option<V> {
        let (x, y) = (*self.at(a), *self.at(b));
        let ty = self.ty(x.a);
        if ty > I64 || self.ty(y.a) != ty {
            return None;
        }
        let same = match (x.a == y.a && x.b == y.b, x.a == y.b && x.b == y.a) {
            (true, _) => Some(y.x),
            (_, true) => Some(swapped(y.x)),
            _ => None,
        };
        if let Some(cc) = same
            && (x.x <= C_NE || cc <= C_NE || is_unsigned(x.x) == is_unsigned(cc))
        {
            let (p, q) = (orders_of(x.x), orders_of(cc));
            let all = if op == AND { p & q } else { p | q };
            let more = (is_unsigned(x.x) || is_unsigned(cc)) as u8 * TO_UNSIGNED;
            return Some(match all {
                0 | 7 => self.int(I32, (all == 7) as i64),
                EQUAL => self.cmp(C_EQ, x.a, x.b),
                5 => self.cmp(C_NE, x.a, x.b),
                _ => self.cmp(
                    [0, C_LT, 0, C_LE, C_GT, 0, C_GE][all as usize] + more,
                    x.a,
                    x.b,
                ),
            });
        }
        let tested = if op == AND { C_EQ } else { C_NE };
        if let (Some((v, p, q)), Some((w, r, s))) = (self.as_range(a), self.as_range(b))
            && v == w
        {
            let mask = mask_of(ty);
            let opposite =
                |first: u64, last: u64| (last.wrapping_add(1) & mask, first.wrapping_sub(1) & mask);
            let ((p, q), (r, s)) = match op {
                AND => (opposite(p, q), opposite(r, s)),
                _ => ((p, q), (r, s)),
            };
            for ((p, q), (r, s)) in [((p, q), (r, s)), ((r, s), (p, q))] {
                let from_first = |it: u64| (it.wrapping_sub(p) & mask) as u128;
                if from_first(r) > from_first(q) + 1 {
                    continue;
                }
                let end = from_first(r) + (s.wrapping_sub(r) & mask) as u128;
                let end = end.max(from_first(q));
                if end >= mask as u128 {
                    return Some(self.int(I32, (op == OR) as i64));
                }
                let last = p.wrapping_add(end as u64) & mask;
                let (first, last) = if op == AND {
                    opposite(p, last)
                } else {
                    (p, last)
                };
                return Some(self.is_within(v, first, last));
            }
            if p == q && r == s && (p ^ r).is_power_of_two() {
                let (v, k) = (self.with_constant(OR, v, (p ^ r) as i64), (p | r) as i64);
                let k = self.int(ty, k);
                return Some(self.cmp(tested ^ 1, v, k));
            }
        }
        if let (Some((v, p, q)), Some((w, r, s))) = (self.as_range(a), self.as_range(b)) {
            let [(p, last), (r, also_last)] = [(p, q), (r, s)].map(|(first, last)| match op {
                AND => (first, last.wrapping_sub(first) & mask_of(ty)),
                _ => (
                    last.wrapping_add(1) & mask_of(ty),
                    first.wrapping_sub(last).wrapping_sub(2) & mask_of(ty),
                ),
            });
            let first = if p == r && p == !last & mask_of(ty) {
                p
            } else {
                0
            };
            let takes_more = (p != first && x.a == v) || (r != first && y.a == w);
            if last == also_last
                && last != 0
                && last & last.wrapping_add(1) == 0
                && v != w
                && !takes_more
            {
                let [v, w] =
                    [(v, p), (w, r)].map(|it| self.plus(it.0, first.wrapping_sub(it.1) as i64));
                let both = self.bin(if first == 0 { OR } else { AND }, ty, v, w);
                let are_within = self.is_within(both, first, first + last);
                return Some(match op {
                    AND => are_within,
                    _ => self.negated(are_within),
                });
            }
        }
        let is_zero = |f: &Func, v: V| f.constant(v) == Some(0);
        if x.x == tested && y.x == tested && is_zero(self, x.b) && is_zero(self, y.b) {
            let any = self.bin(OR, ty, x.a, y.a);
            return Some(self.cmp(tested, any, x.b));
        }
        None
    }

    fn bin_of_floats(&mut self, op: u8, ty: u8, mut a: V, mut b: V) -> V {
        if let (Some(x), Some(y), ..=F64) = (self.number_in(a), self.number_in(b), ty) {
            let v = match op {
                ADD => x + y,
                SUB => x - y,
                MUL => x * y,
                _ => x / y,
            };
            if !v.is_nan() {
                return self.number(ty, v);
            }
        }
        if matches!(op, ADD | MUL) && (self.at(a).op == FCONST || a > b) && self.at(b).op != FCONST
        {
            (a, b) = (b, a);
        }
        let y = *self.at(b);
        match (op, self.number_in(b)) {
            (MUL | DIV, Some(1.0)) => a,
            (ADD, Some(c)) if c.to_bits() == 1 << 63 => a,
            (SUB, Some(c)) if c.to_bits() == 0 => a,
            (MUL, Some(2.0)) => self.bin(ADD, ty, a, a),
            (DIV, Some(c)) if c.to_bits() << 12 == 0 && (1e-30..1e30).contains(&c.abs()) => {
                let inverse = self.number(ty, 1.0 / c);
                self.bin(MUL, ty, a, inverse)
            }
            (ADD | SUB, None) if y.op == NEG && y.floats() => self.bin(ADD + SUB - op, ty, a, y.a),
            _ => self.intern(Inst::new(op, ty, 0, a, b, 0)),
        }
    }

    fn follows_from_parameters(&self, v: V, depth: u32) -> bool {
        let follows = |it: V| self.follows_from_parameters(self.find(it), depth - 1);
        self.at(v).op == PARAM
            || (depth != 0 && self.at(v).floats() && self.operands(v).all(follows))
    }
    /// What has not come to a constant by now does not count as one, unless a caller may yet tell.
    pub(super) fn say_what_is_unknown(&mut self, may_be_inlined: bool) -> bool {
        let mut has_changed = false;
        if self.flags & FN_ASKS_WHAT_IS_KNOWN == 0 {
            return false;
        }
        for v in 1..self.insts.n() {
            let d = *self.at(v);
            if d.op == IS_KNOWN
                && self.find(v) == v
                && !(may_be_inlined && self.follows_from_parameters(self.find(d.a), 8))
            {
                let is_known =
                    matches!(self.at(self.find(d.a)).op, CONST | FCONST) && !self.learns_nothing;
                let answer = self.int(I32, is_known as i64);
                self.has_learned |= is_known;
                self.replace(v, answer);
                has_changed = true;
            }
        }
        has_changed
    }
    pub(super) fn un(&mut self, op: u8, ty: u8, x: u8, a: V) -> V {
        let simpler = match self.constant(a) {
            _ if op == BITCAST && ty == self.ty(a) => return a,
            _ if op == IS_KNOWN && self.learns_nothing => return self.int(I32, 0),
            Some(c) => self.un_of_constant(op, ty, x, self.ty(a), c),
            None => self.unless_too_deep(|f| f.un_of_value(op, ty, x, a)),
        };
        simpler.unwrap_or_else(|| self.made(Inst::new(op, ty, x, a, 0, 0)))
    }
    fn un_of_constant(&mut self, op: u8, ty: u8, x: u8, from: u8, c: i64) -> Option<V> {
        let (u, bits) = (c as u64 & mask_of(from), bits_of(from));
        let v = match op {
            NEG => c.wrapping_neg(),
            NOT => !c,
            CLZ => (u.leading_zeros() - (64 - bits)) as i64,
            CTZ => u.trailing_zeros().min(bits) as i64,
            POPCNT => u.count_ones() as i64,
            BSWAP => (u.swap_bytes() >> (64 - 8 * MT_SIZE[x as usize])) as i64,
            EXT => [
                c as i8 as i64,
                c as u8 as i64,
                c as i16 as i64,
                c as u16 as i64,
            ][x as usize],
            IS_KNOWN => {
                self.has_learned = true;
                1
            }
            SEXT | TRUNC => c,
            ZEXT => u as i64,
            I2F if ty == F32 => return Some(self.number(ty, c as f32 as f64)),
            U2F if ty == F32 => return Some(self.number(ty, u as f32 as f64)),
            I2F if ty == F80 && c as f64 as i128 != c as i128 => return None,
            U2F if ty == F80 && u as f64 as u128 != u as u128 => return None,
            I2F => return Some(self.number(ty, c as f64)),
            U2F => return Some(self.number(ty, u as f64)),
            BITCAST => return Some(self.float(ty, u)),
            _ => return None,
        };
        Some(self.int(ty, v))
    }
    fn un_of_value(&mut self, op: u8, ty: u8, x: u8, a: V) -> Option<V> {
        let (d, k) = (*self.at(a), self.known[a]);
        let floats = d.floats();
        Some(match op {
            IS_KNOWN if d.op == FCONST || (d.op, d.a) == (GADDR, 0) => {
                self.has_learned = true;
                self.int(I32, 1)
            }
            NEG | NOT if d.op == op && floats => d.a,
            NEG | FABS if d.op == FCONST && ty <= F80 => {
                let sign = 1u64 << if ty == F32 { 31 } else { 63 };
                let bits = d.imm() as u64;
                self.float(ty, if op == NEG { bits ^ sign } else { bits & !sign })
            }
            FABS if matches!(d.op, NEG | FABS) && floats => self.un(FABS, ty, 0, d.a),
            NEG if ty > I64 => return None,
            NEG if d.op == SUB && self.is_only_use(a) => self.bin(SUB, ty, d.b, d.a),
            NEG if d.op == SELECT => return self.into_arms(d, |f, it| f.un(NEG, ty, 0, it)),
            NEG if d.op == NOT => self.plus(d.a, 1),
            NEG | NOT if let Some((v, c)) = self.as_op(a, ADD) => {
                let c = self.int(ty, c.wrapping_neg().wrapping_sub((op == NOT) as i64));
                self.bin(SUB, ty, c, v)
            }
            NEG if let Some((v, c)) = self.as_op(a, MUL) => {
                self.with_constant(MUL, v, c.wrapping_neg())
            }
            NOT if d.op == NEG => self.plus(d.a, -1),
            NOT if let Some((v, c)) = self.as_op(a, XOR) => self.with_constant(XOR, v, !c),
            SQRT => {
                let root = self.number_in(a).filter(|&it| it >= 0.0)?.sqrt();
                self.number(ty, root)
            }
            BSWAP if d.op == BSWAP && d.x == x && x != U16 => d.a,
            EXT if x == U8 || x == U16 => self.with_constant(AND, a, known_of_type(x).hi),
            EXT => {
                let range = known_of_type(x);
                if k.lo >= range.lo && k.hi <= range.hi {
                    return Some(a);
                }
                let narrow = self.narrowed(a, (range.hi - range.lo) as u64, 3);
                return (narrow != a).then(|| self.un(EXT, I32, x, narrow));
            }
            SEXT | ZEXT => {
                let fits = |f: &Func, v: V| match op {
                    SEXT => f.known[v].lo >= least(I32) && f.known[v].hi <= most(I32),
                    _ => f.known[v].zeros >> 32 == 0xffff_ffff,
                };
                if d.op == TRUNC && fits(self, d.a) {
                    return Some(d.a);
                } else if d.op == SELECT
                    && let Some(v) = self.into_arms(d, |f, it| f.un(op, I64, 0, it))
                {
                    return Some(v);
                } else if let Some((v, c)) = self.as_op(a, ADD)
                    && d.fl & FINAL == 0
                {
                    let of = self.known[v];
                    let is_exact =
                        d.fl & EXACT != 0 || (of.lo + c >= least(I32) && of.hi + c <= most(I32));
                    if is_exact && (op == SEXT || k.lo >= 0) {
                        let wide = self.un(SEXT, I64, 0, v);
                        return Some(self.plus(wide, c));
                    }
                    let (lo, hi) = of.unsigned(I32);
                    if op == ZEXT && lo as i64 + c >= 0 && hi as i64 + c <= 0xffff_ffff {
                        let wide = self.un(ZEXT, I64, 0, v);
                        return Some(self.plus(wide, c));
                    }
                } else if d.op == SUB
                    && let Some(c) = self.constant(d.a)
                    && self.at(d.b).op != CLZ
                    && (op == SEXT || k.lo >= 0)
                    && (d.fl & EXACT != 0
                        || (c - self.known[d.b].hi >= least(I32)
                            && c - self.known[d.b].lo <= most(I32)))
                {
                    let (c, wide) = (self.int(I64, c), self.un(SEXT, I64, 0, d.b));
                    return Some(self.bin(SUB, I64, c, wide));
                } else if d.op == NEG && op == SEXT && self.known[d.a].lo > least(I32) {
                    let wide = self.un(SEXT, I64, 0, d.a);
                    return Some(self.un(NEG, I64, 0, wide));
                }
                let (v, by) = self.as_product(a);
                if by > 1 && op == SEXT && d.fl & EXACT != 0 && (k.lo < 0 || self.at(v).op == TRUNC)
                {
                    let wide = self.un(SEXT, I64, 0, v);
                    return Some(self.with_constant(MUL, wide, by));
                }
                return (op == SEXT && k.lo >= 0).then(|| self.un(ZEXT, I64, 0, a));
            }
            TRUNC => {
                let is_narrow = |f: &Func, v: V| matches!(f.at(v).op, SEXT | ZEXT | CONST);
                let low = |f: &mut Func, v: V| f.un(TRUNC, I32, 0, v);
                match d.op {
                    SEXT | ZEXT => d.a,
                    BITCAST if self.at(d.a).op == BITCAST && self.ty(self.at(d.a).a) == F32 => {
                        self.un(BITCAST, I32, 0, self.at(d.a).a)
                    }
                    ADD | SUB | MUL | AND | OR | XOR
                        if self.is_only_use(a)
                            && (is_narrow(self, d.a) || self.at(d.b).op != CONST)
                            && (is_narrow(self, d.a) || is_narrow(self, d.b)) =>
                    {
                        let (l, r) = (low(self, d.a), low(self, d.b));
                        self.bin(d.op, I32, l, r)
                    }
                    SHL if is_narrow(self, d.a) && self.constant(d.b).is_some_and(|s| s < 32) => {
                        let l = low(self, d.a);
                        self.bin(SHL, I32, l, d.b)
                    }
                    NEG | NOT if is_narrow(self, d.a) => {
                        let l = low(self, d.a);
                        self.un(d.op, I32, 0, l)
                    }
                    SELECT if is_narrow(self, d.b) && is_narrow(self, d.c) => {
                        let (yes, no) = (low(self, d.b), low(self, d.c));
                        self.select(d.a, yes, no)
                    }
                    _ => {
                        let narrow = self.narrowed(a, 0xffff_ffff, 2);
                        return (narrow != a).then(|| low(self, narrow));
                    }
                }
            }
            I2F if d.op == SEXT || (d.op == ZEXT && self.known[d.a].lo >= 0) => {
                self.un(I2F, ty, 0, d.a)
            }
            U2F if k.lo >= 0 => self.un(I2F, ty, 0, a),
            F2I if ty == I64 && self.fits_32_bits(a, &|_| Known::nothing(I64)) => {
                let low = self.un(F2I, I32, x & ROUNDING, a);
                self.un(SEXT, I64, 0, low)
            }
            F2I if d.op == ROUND && d.x == TO_ZERO => self.un(F2I, ty, x & !ROUNDING, d.a),
            F2I if d.op == ROUND && self.is_arm64() != matches!(d.x, AS_SET | AS_SET_QUIETLY) => {
                self.un(F2I, ty, x & !ROUNDING | d.x, d.a)
            }
            F2I | F2U if d.op == F2F && floats && self.ty(d.a) < d.ty => self.un(op, ty, x, d.a),
            F2I if x & ROUNDING == 0 => {
                let number = self.number_in(a)?;
                let fits = number > least(ty) as f64 - 1.0 && number < -(least(ty) as f64);
                return fits.then(|| self.int(ty, number as i64));
            }
            F2F if let Some(number) = self.number_in(a) => self.number(ty, number),
            F2F if d.op == F2F && floats && self.ty(d.a) == ty && ty < d.ty => d.a,
            F2F if d.op == F2F && floats && self.ty(d.a) < d.ty => self.un(F2F, ty, 0, d.a),
            F2F if d.op == I2F && floats && {
                let (of, most) = (self.known[d.a], if d.ty == F32 { 1 << 24 } else { 1 << 53 });
                d.ty == F80 || (of.lo >= -most && of.hi <= most)
            } =>
            {
                self.un(I2F, ty, 0, d.a)
            }
            F2F if ty == F32 && matches!(d.op, ADD | SUB | MUL | DIV | SQRT) && floats => {
                let l = self.as_single(d.a)?;
                if d.op == SQRT {
                    return Some(self.un(SQRT, F32, 0, l));
                }
                let r = self.as_single(d.b)?;
                self.bin(d.op, F32, l, r)
            }
            F2F if ty == F32 => return self.as_single(a),
            BITCAST if d.op == FCONST && d.ty == F80 && d.imm() != 0 => return None,
            BITCAST if d.op == FCONST && ty <= I64 => self.int(ty, d.imm()),
            BITCAST if d.op == FCONST && d.imm() == 0 && ty < d.ty => self.float(ty, 0),
            BITCAST
                if d.op == BITCAST
                    && self.ty(d.a) == ty
                    && (ty <= d.ty || ty <= F64 && d.ty <= I64) =>
            {
                d.a
            }
            BITCAST if d.op == BITCAST && ty > I64 && self.ty(d.a) > I64 && ty <= d.ty => {
                self.un(BITCAST, ty, 0, d.a)
            }
            BITCAST if d.op == BITCAST && ty == F32 && self.ty(d.a) == I64 => {
                let low = self.un(TRUNC, I32, 0, d.a);
                self.un(BITCAST, F32, 0, low)
            }
            BITCAST if d.op == TRUNC && self.at(d.a).op == BITCAST => {
                self.un(BITCAST, ty, 0, self.at(d.a).a)
            }
            _ => return None,
        })
    }
    /// The `float` of which this `double` has been made.
    fn as_single(&mut self, v: V) -> Option<V> {
        let d = *self.at(v);
        let widens = |d: &Inst| d.op == F2F && d.floats() && self.ty(d.a) == F32;
        if widens(&d) {
            return Some(d.a);
        } else if matches!(d.op, NEG | FABS | ROUND) && d.floats() && widens(self.at(d.a)) {
            let a = self.at(d.a).a;
            return Some(match d.op {
                ROUND => self.intern(Inst { ty: F32, a, ..d }),
                op => self.un(op, F32, 0, a),
            });
        } else if d.op == I2F
            && d.floats()
            && self.known[d.a].lo >= -1 << 24
            && self.known[d.a].hi <= 1 << 24
        {
            return Some(self.un(I2F, F32, 0, d.a));
        }
        let number = self.number_in(v).filter(|&it| it as f32 as f64 == it)?;
        Some(self.number(F32, number))
    }

    /// One unless it is zero.
    pub(super) fn truth(&mut self, v: V) -> V {
        let zero = self.int(self.ty(v), 0);
        self.cmp(C_NE, v, zero)
    }
    /// Of zero or one.
    pub(super) fn negated(&mut self, v: V) -> V {
        let d = *self.at(v);
        if d.op != CMP || !d.floats() {
            let zero = self.int(d.ty, 0);
            return self.cmp(C_EQ, v, zero);
        }
        let is_order = self.ty(d.a) >= F32 && (C_LT..=C_GT).contains(&(d.x & 15));
        self.cmp(d.x ^ if is_order { C_NEG } else { 1 }, d.a, d.b)
    }
    pub(super) fn cmp(&mut self, cc: u8, a: V, b: V) -> V {
        let ty = self.ty(a);
        if ty > I64 {
            return self.cmp_of_floats(cc, a, b);
        } else if a == b {
            return self.int(I32, fold_cmp(cc, ty, 0, 0) as i64);
        } else if let Some(holds) = self.known[a].compare(cc, self.known[b], ty) {
            return self.int(I32, holds as i64);
        }
        let simpler = match self.constant(b) {
            Some(c) => self.unless_too_deep(|f| f.cmp_with_constant(cc, ty, a, c)),
            None if self.at(a).op == CONST => return self.cmp(swapped(cc), b, a),
            None => self.unless_too_deep(|f| f.cmp_of_values(cc, ty, a, b)),
        };
        simpler.unwrap_or_else(|| self.intern(Inst::new(CMP, I32, cc, a, b, 0)))
    }
    fn cmp_to(&mut self, cc: u8, a: V, c: i64) -> V {
        let c = self.int(self.ty(a), c);
        self.cmp(cc, a, c)
    }
    fn cmp_with_constant(&mut self, cc: u8, ty: u8, a: V, c: i64) -> Option<V> {
        let (d, k, u) = (*self.at(a), self.known[a], c as u64 & mask_of(ty));
        let (lo, hi) = k.unsigned(ty);
        match cc {
            C_LE | C_BE => return Some(self.cmp_to(cc - 2, a, c.wrapping_add(1))),
            C_GE | C_AE => return Some(self.cmp_to(cc + 2, a, c.wrapping_sub(1))),
            C_LT if c - 1 == k.lo => return Some(self.cmp_to(C_EQ, a, k.lo)),
            C_GT if c + 1 == k.hi => return Some(self.cmp_to(C_EQ, a, k.hi)),
            C_LT if c == k.hi => return Some(self.cmp_to(C_NE, a, c)),
            C_GT if c == k.lo => return Some(self.cmp_to(C_NE, a, c)),
            C_B if u - 1 == lo => return Some(self.cmp_to(C_EQ, a, lo as i64)),
            C_A if u == lo => return Some(self.cmp_to(C_NE, a, c)),
            C_B if u == hi => return Some(self.cmp_to(C_NE, a, c)),
            C_A if u + 1 == hi => return Some(self.cmp_to(C_EQ, a, hi as i64)),
            C_B if c == least(ty) => return Some(self.cmp_to(C_GT, a, -1)),
            C_A if c == most(ty) => return Some(self.cmp_to(C_LT, a, 0)),
            C_NE if ty == I32 && k.is_truth() => {
                return match c {
                    0 => Some(a),
                    _ => Some(self.cmp_to(C_EQ, a, 0)),
                };
            }
            C_EQ if ty == I32 && k.is_truth() && c == 1 => return Some(a),
            _ => {}
        }
        if !d.floats() {
            return None;
        }
        let (is_equality, inner) = (cc <= C_NE, self.constant_on_the_right(&d));
        Some(match (d.op, inner) {
            (CMP, _) => self.negated(a),
            (SEXT, _) if c as i32 as i64 == c => self.cmp_to(cc, d.a, c),
            (ZEXT, _) if c as u32 as i64 == c => {
                let more = (C_LT..=C_GT).contains(&cc) as u8 * TO_UNSIGNED;
                self.cmp_to(cc + more, d.a, c)
            }
            (SELECT, _) => {
                let test = |f: &Func, v: V| f.known[v].compare(cc, Known::exactly(c), ty);
                match (test(self, d.b), test(self, d.c)) {
                    (Some(true), Some(false)) => d.a,
                    (Some(false), Some(true)) => self.negated(d.a),
                    (Some(yes), None) if self.is_only_use(a) => {
                        let rest = self.cmp_to(cc, d.c, c);
                        let chosen = if yes { d.a } else { self.negated(d.a) };
                        self.bin(if yes { OR } else { AND }, I32, chosen, rest)
                    }
                    (None, Some(no)) if self.is_only_use(a) => {
                        let rest = self.cmp_to(cc, d.b, c);
                        let chosen = if no { self.negated(d.a) } else { d.a };
                        self.bin(if no { OR } else { AND }, I32, chosen, rest)
                    }
                    _ => return None,
                }
            }
            (ADD, Some(m)) if is_equality && (c != 0 || self.is_only_use(a)) => {
                self.cmp_to(cc, d.a, c.wrapping_sub(m))
            }
            (ADD, Some(m)) if self.is_only_use(a) && d.fl & FINAL == 0 => {
                let (of, to) = (self.known[d.a], c.checked_sub(m)?);
                let (first, last) = (of.lo.checked_add(m)?, of.hi.checked_add(m)?);
                let stays = first >= least(ty) && last <= most(ty) && wrap(ty, to) == to;
                let is_positive = of.lo >= 0 && first >= 0 && to >= 0 && c >= 0;
                return (stays && (!is_unsigned(cc) || is_positive))
                    .then(|| self.cmp_to(cc, d.a, to));
            }
            (XOR, Some(m)) if is_equality => self.cmp_to(cc, d.a, c ^ m),
            (NEG, _) if is_equality => self.cmp_to(cc, d.a, c.wrapping_neg()),
            (NOT, _) => self.cmp_to(swapped(cc), d.a, !c),
            (SUB, _) if is_equality && let Some(m) = self.constant(d.a) => {
                self.cmp_to(cc, d.b, m.wrapping_sub(c))
            }
            (SUB | XOR, _) if is_equality && c == 0 && self.is_only_use(a) => {
                self.cmp(cc, d.a, d.b)
            }
            (AND, Some(m)) if is_equality && m == c && u.is_power_of_two() => {
                self.cmp_to(cc ^ 1, a, 0)
            }
            (AND, Some(m)) if is_equality && c == 0 && m == least(ty) => match cc {
                C_EQ => self.cmp_to(C_GT, d.a, -1),
                _ => self.cmp_to(C_LT, d.a, 0),
            },
            (AND, Some(m))
                if is_equality && c == 0 && m < 0 && (!m as u64 + 1).is_power_of_two() =>
            {
                self.cmp_to(if cc == C_EQ { C_BE } else { C_A }, d.a, !m)
            }
            (AND, Some(m))
                if is_equality
                    && c == 0
                    && self.is_only_use(a)
                    && let Some((v, s)) = self.as_op(d.a, SHR)
                    && self.is_only_use(d.a)
                    && (ty == I32 || self.is_arm64() || m << s >> 31 == 0) =>
            {
                let tested = self.with_constant(AND, v, m << s);
                self.cmp_to(cc, tested, 0)
            }
            (SHR, Some(s)) if is_equality && c == 0 && (s < 31 || self.is_only_use(a)) => {
                self.cmp_to(if cc == C_EQ { C_B } else { C_AE }, d.a, 1 << s)
            }
            (SHR, Some(s)) if cc == C_B && u << s >> s == u && (u << s) & !mask_of(ty) == 0 => {
                self.cmp_to(C_B, d.a, c << s)
            }
            (SAR, Some(_)) if (cc == C_LT && c == 0) || (cc == C_GT && c == -1) => {
                self.cmp_to(cc, d.a, c)
            }
            (SHL, Some(s))
                if is_equality
                    && self.known[d.a].unsigned(ty).1 <= mask_of(ty) >> s
                    && u >> s << s == u =>
            {
                self.cmp_to(cc, d.a, (u >> s) as i64)
            }
            (EXT, _) if is_equality && self.is_only_use(a) => {
                let mask = known_of_type(d.x + 1).hi;
                let low = self.with_constant(AND, d.a, mask);
                self.cmp_to(cc, low, c & mask)
            }
            (TRUNC, _) if self.known[d.a].lo >= 0 && self.known[d.a].hi <= most(I32) && c >= 0 => {
                self.cmp_to(cc, d.a, c)
            }
            (BSWAP, _) if is_equality && d.x != U16 => {
                let c = self.un_of_constant(BSWAP, ty, d.x, ty, c)?;
                self.cmp(cc, d.a, c)
            }
            _ => return None,
        })
    }
    fn cmp_of_values(&mut self, cc: u8, ty: u8, a: V, b: V) -> Option<V> {
        if (self.rank[a], a) < (self.rank[b], b) {
            return Some(self.cmp(swapped(cc), b, a));
        }
        let (x, y) = (*self.at(a), *self.at(b));
        if x.op == y.op && matches!(x.op, SEXT | ZEXT) {
            let more = (x.op == ZEXT && (C_LT..=C_GT).contains(&cc)) as u8 * TO_UNSIGNED;
            return Some(self.cmp(cc + more, x.a, y.a));
        } else if matches!((x.op, y.op), (SEXT, ZEXT) | (ZEXT, SEXT))
            && self.known[if x.op == ZEXT { x.a } else { y.a }].lo >= 0
        {
            return Some(self.cmp(cc, x.a, y.a));
        }
        let ((p, m), (q, n)) = (self.base_and_offset(a), self.base_and_offset(b));
        let is_object = |f: &Func, v: V| matches!(f.at(v).op, SLOT | GADDR);
        let stays_address = |by: i64| (-LOWEST_ADDRESS..1 << 48).contains(&by);
        if p == q && (cc <= C_NE || (is_object(self, p) && stays_address(m) && stays_address(n))) {
            let less = is_unsigned(cc) as u8 * TO_UNSIGNED;
            return Some(self.int(I32, fold_cmp(cc - less, ty, m, n) as i64));
        } else if cc > C_NE {
            let is_exact = |f: &Func, v: V, by: i64| {
                let k = f.known[v];
                let ends = k.lo.checked_add(by).zip(k.hi.checked_add(by));
                ends.is_some_and(|(lo, hi)| match is_unsigned(cc) {
                    true => k.lo >= 0 && lo >= 0 && hi <= most(ty),
                    false => lo >= least(ty) && hi <= most(ty),
                })
            };
            if (p == q || (m == n && m != 0)) && is_exact(self, p, m) && is_exact(self, q, n) {
                let less = is_unsigned(cc) as u8 * TO_UNSIGNED;
                return Some(match p == q {
                    true => self.int(I32, fold_cmp(cc - less, ty, m, n) as i64),
                    false => self.cmp(cc, p, q),
                });
            }
            return None;
        } else if m == n && m != 0 {
            return Some(self.cmp(cc, p, q));
        }
        let is_inside = |f: &Func, v: V, at: i64| {
            f.at(v).op == SLOT && (0..f.slots[f.at(v).a as usize].size as i64).contains(&at)
        };
        if is_object(self, p)
            && is_object(self, q)
            && (is_inside(self, p, m) || self.at(p).op == GADDR)
            && (is_inside(self, q, n) || self.at(q).op == GADDR)
            && (self.at(p).op == SLOT || self.at(q).op == SLOT)
            && !self.may_share_place(p, q)
        {
            return Some(self.int(I32, (cc == C_NE) as i64));
        }
        for (d, v) in [(x, b), (y, a)] {
            if matches!(d.op, ADD | XOR) && (d.a == v || d.b == v) {
                return Some(self.cmp_to(cc, d.a + d.b - v, 0));
            } else if d.op == SUB && d.a == v {
                return Some(self.cmp_to(cc, d.b, 0));
            }
        }
        (x.op == y.op && matches!(x.op, ADD | XOR | SUB) && x.a == y.a)
            .then(|| self.cmp(cc, x.b, y.b))
    }
    /// Neither scope is within the other.
    fn may_share_place(&self, p: V, q: V) -> bool {
        let (x, y) = (self.at(p), self.at(q));
        if (x.op, y.op) != (SLOT, SLOT) {
            return false;
        }
        let scopes = [x.a, y.a].map(|it| self.slots[it as usize].scope);
        let (outer, mut inner) = (scopes[0].min(scopes[1]), scopes[0].max(scopes[1]));
        while inner > outer {
            inner = self.scopes[inner as usize].0;
        }
        inner != outer
    }
    fn cmp_of_floats(&mut self, cc: u8, a: V, b: V) -> V {
        if let (Some(x), Some(y)) = (self.number_in(a), self.number_in(b)) {
            let holds = match cc & 15 {
                C_UNORD | C_ORD => cc & 15 == C_ORD,
                it => fold_cmp(it, I64, (x > y) as i64 - (x < y) as i64, 0),
            };
            return self.int(I32, (holds != (cc & C_NEG != 0)) as i64);
        } else if self.at(a).op == FCONST && self.at(b).op != FCONST {
            return self.cmp(swapped(cc), b, a);
        } else if cc & 15 == C_LT && self.number_in(b) == Some(0.0) && self.is_not_negative(a, 6) {
            return self.int(I32, (cc != C_LT) as i64);
        } else if self.ty(a) != F32
            && matches!(self.at(a).op, F2F | NEG | FABS | ROUND)
            && let Some(l) = self.as_single(a)
            && let Some(r) = self.as_single(b)
        {
            return self.cmp(cc, l, r);
        }
        self.intern(Inst::new(CMP, I32, cc, a, b, 0))
    }

    /// What it adds to the number of bits that are set in a value, unless that is zero.
    fn counts_bits_of(&self, v: V, of: V) -> Option<i64> {
        let (count, more) = self.as_op(v, ADD).unwrap_or((v, 0));
        let count = if self.at(count).op == ZEXT {
            self.at(count).a
        } else {
            count
        };
        let counted = (self.at(count).op == POPCNT).then(|| self.at(count).a)?;
        let d = self.at(counted);
        let is_less = |v: V| self.as_op(v, ADD) == Some((of, -1));
        match d.op == AND && ((d.a == of && is_less(d.b)) || (d.b == of && is_less(d.a))) {
            true => Some(more.wrapping_sub(1)),
            false => (counted == of).then_some(more),
        }
    }
    /// `c` is zero or one.
    pub(super) fn select(&mut self, c: V, yes: V, no: V) -> V {
        let (d, ty) = (*self.at(c), self.ty(yes));
        if let Some(holds) = self.constant(c) {
            return if holds != 0 { yes } else { no };
        } else if yes == no {
            return yes;
        }
        let (x, y) = (*self.at(yes), *self.at(no));
        if x.op == SELECT && x.a == c {
            return self.select(c, x.b, no);
        } else if y.op == SELECT && y.a == c {
            return self.select(c, yes, y.c);
        }
        let compares = d.op == CMP && d.floats();
        if compares && d.x == C_EQ && self.constant(d.b) == Some(0) && self.ty(d.a) == I32 {
            if self.known[d.a].is_truth() {
                let (if_set, if_clear) = (no, yes);
                return self.select(d.a, if_set, if_clear);
            }
        }
        if ty > I64 {
            let are_compared =
                compares && matches!(d.x, C_LT | C_GT) && !self.is_arm64() && ty != F80;
            if are_compared && (d.a, d.b) == (yes, no) {
                let op = if d.x == C_LT { FMIN } else { FMAX };
                return self.intern(Inst::new(op, ty, 0, yes, no, 0));
            } else if are_compared && (d.a, d.b) == (no, yes) {
                let op = if d.x == C_LT { FMAX } else { FMIN };
                return self.intern(Inst::new(op, ty, 0, yes, no, 0));
            }
            return self.intern(Inst::new(SELECT, ty, 0, c, yes, no));
        }
        if compares && d.x <= C_NE && self.ty(d.a) <= I64 {
            let (same, differ) = if d.x == C_EQ { (yes, no) } else { (no, yes) };
            if (same, differ) == (d.a, d.b) || (same, differ) == (d.b, d.a) {
                return differ;
            } else if self.constant(d.b) == Some(0)
                && let Some(none) = self.constant(same)
                && self.counts_bits_of(differ, d.a) == Some(none)
            {
                let count = self.un(POPCNT, I32, 0, d.a);
                let count = if ty == I64 {
                    self.un(ZEXT, I64, 0, count)
                } else {
                    count
                };
                return self.with_constant(ADD, count, none);
            }
        }
        let wide = |f: &mut Func, c: V| if ty == I64 { f.un(ZEXT, I64, 0, c) } else { c };
        let ((p, m), (q, n)) = (self.base_and_offset(yes), self.base_and_offset(no));
        let step = match (self.constant(yes), self.constant(no)) {
            (Some(m), Some(n)) => Some(m.wrapping_sub(n)),
            _ => (p == q).then(|| m.wrapping_sub(n)),
        };
        let are_constant = x.op == CONST && y.op == CONST;
        let exact = x.fl & (EXACT * (x.op == ADD && x.a == no) as u8);
        match step.map(|it| wrap(ty, it)) {
            _ if !self.known[c].is_truth() => {}
            Some(1) => {
                let c = wide(self, c);
                return self.bin_with(ADD, ty, exact, no, c);
            }
            Some(-1) if are_constant && y.imm() != 0 => {
                let c = self.negated(c);
                let c = wide(self, c);
                return self.bin(ADD, ty, yes, c);
            }
            Some(-1) => {
                let c = wide(self, c);
                return self.bin_with(SUB, ty, exact, no, c);
            }
            Some(step) if step > 0 && step & (step - 1) == 0 && are_constant && y.imm() == 0 => {
                let c = wide(self, c);
                return self.shift(SHL, c, step.trailing_zeros());
            }
            _ => {}
        }
        if ty == I32 && [c, yes, no].iter().all(|&it| self.known[it].is_truth()) {
            match (self.constant(yes), self.constant(no)) {
                (Some(1), _) => return self.bin(OR, I32, c, no),
                (_, Some(0)) => return self.bin(AND, I32, c, yes),
                (Some(_), _) => {
                    let c = self.negated(c);
                    return self.bin(AND, I32, c, no);
                }
                (_, Some(_)) => {
                    let c = self.negated(c);
                    return self.bin(OR, I32, c, yes);
                }
                _ => {}
            }
        }
        if compares && matches!(d.x, C_LT | C_GT) && self.ty(d.a) == ty {
            let is_sign = self.constant(d.b) == Some(if d.x == C_LT { 0 } else { -1 });
            let (negative, rest) = if d.x == C_LT { (yes, no) } else { (no, yes) };
            if is_sign && self.constant(rest) == Some(0) && negative != d.a {
                let signs = self.shift(SAR, d.a, bits_of(ty) - 1);
                return self.bin(AND, ty, signs, negative);
            }
        }
        if x.op == y.op && matches!(x.op, SEXT | ZEXT) {
            let low = self.select(c, x.a, y.a);
            return self.un(x.op, I64, 0, low);
        }
        self.made(Inst::new(SELECT, ty, 0, c, yes, no))
    }
}

pub(super) const LESS: u8 = 1;
pub(super) const EQUAL: u8 = 2;
pub(super) const GREATER: u8 = 4;
/// Those for which the condition holds.
pub(super) fn orders_of(cc: u8) -> u8 {
    match cc {
        C_EQ => EQUAL,
        C_NE => LESS | GREATER,
        C_LT | C_B => LESS,
        C_LE | C_BE => LESS | EQUAL,
        C_GT | C_A => GREATER,
        _ => GREATER | EQUAL,
    }
}
