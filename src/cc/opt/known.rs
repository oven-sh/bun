//! Ranges and bits that are zero.
use super::func::*;
use crate::ir::*;

pub(super) fn bits_of(ty: u8) -> u32 {
    if ty == I32 { 32 } else { 64 }
}
pub(super) fn mask_of(ty: u8) -> u64 {
    if ty == I32 { 0xffff_ffff } else { !0 }
}
pub(super) fn wrap(ty: u8, v: i64) -> i64 {
    if ty == I32 { v as i32 as i64 } else { v }
}
pub(super) fn least(ty: u8) -> i64 {
    if ty == I32 { i32::MIN as i64 } else { i64::MIN }
}
pub(super) fn most(ty: u8) -> i64 {
    !least(ty)
}
/// Of what has been read from memory in this type.
pub(super) fn known_of_type(mt: u8) -> Known {
    match mt {
        I8 => Known::between(-128, 127),
        U8 => Known::between(0, 255),
        I16 => Known::between(-32768, 32767),
        U16 => Known::between(0, 65535),
        _ => Known::nothing(mt),
    }
}

impl Known {
    /// The range and the bits tell each other what they know.
    pub(super) fn settled(mut self, ty: u8) -> Known {
        if ty == I32 {
            self.zeros = self.zeros as i32 as i64 as u64;
        }
        if (self.zeros as i64) < 0 {
            self.lo = self.lo.max(0);
            self.hi = self.hi.min(!self.zeros as i64);
        }
        if self.lo >= 0 && self.hi >= 0 {
            self.zeros |= zeros_up_to(self.hi);
        }
        self
    }
    /// Nothing if it does not fit.
    fn within(ty: u8, lo: i128, hi: i128) -> Known {
        match lo >= least(ty) as i128 && hi <= most(ty) as i128 {
            true => Known::between(lo as i64, hi as i64),
            false => Known::nothing(ty),
        }
    }
    fn with_zeros(self, zeros: u64) -> Known {
        let zeros = self.zeros | zeros;
        Known { zeros, ..self }
    }
    /// Taken for unsigned.
    pub(super) fn unsigned(self, ty: u8) -> (u64, u64) {
        let mask = mask_of(ty);
        match self.lo >= 0 || self.hi < 0 {
            true => (self.lo as u64 & mask, self.hi as u64 & mask),
            false => (0, !self.zeros & mask),
        }
    }
    pub(super) fn low_zeros(self) -> u32 {
        self.zeros.trailing_ones()
    }
    pub(super) fn excludes(self, v: i64) -> bool {
        v < self.lo || v > self.hi || v as u64 & self.zeros != 0
    }
    pub(super) fn is_truth(self) -> bool {
        self.lo >= 0 && self.hi <= 1
    }
    /// What it has to be for the comparison with `other` to hold.
    pub(super) fn given(self, cc: u8, other: Known, ty: u8) -> Known {
        let (min, max) = (least(ty), most(ty));
        let bound = match cc {
            C_EQ => other,
            C_NE if other.lo == other.hi && other.lo == self.lo && self.lo < max => {
                Known::between(self.lo + 1, max)
            }
            C_NE if other.lo == other.hi && other.lo == self.hi && self.hi > min => {
                Known::between(min, self.hi - 1)
            }
            C_LT if other.hi > min => Known::between(min, other.hi - 1),
            C_LE => Known::between(min, other.hi),
            C_GT if other.lo < max => Known::between(other.lo + 1, max),
            C_GE => Known::between(other.lo, max),
            C_B if other.lo >= 0 && other.hi > 0 => Known::between(0, other.hi - 1),
            C_BE if other.lo >= 0 => Known::between(0, other.hi),
            C_A if self.lo >= 0 && other.lo >= 0 && other.lo < max => {
                Known::between(other.lo + 1, max)
            }
            C_AE if self.lo >= 0 && other.lo >= 0 => Known::between(other.lo, max),
            _ => return self,
        };
        let both = self.and(bound).settled(ty);
        if both.lo <= both.hi { both } else { self }
    }
    pub(super) fn compare(self, cc: u8, other: Known, ty: u8) -> Option<bool> {
        fn order<T: Ord + Copy>(a: (T, T), b: (T, T), or_equal: bool) -> Option<bool> {
            if a.1 < b.0 || (or_equal && a.1 == b.0) {
                Some(true)
            } else if a.0 > b.1 || (!or_equal && a.0 == b.1) {
                Some(false)
            } else {
                None
            }
        }
        let (x, y) = ((self.lo, self.hi), (other.lo, other.hi));
        let (ux, uy) = (self.unsigned(ty), other.unsigned(ty));
        match cc {
            C_EQ | C_NE => {
                let differ = x.1 < y.0
                    || y.1 < x.0
                    || (y.0 == y.1 && self.excludes(y.0))
                    || (x.0 == x.1 && other.excludes(x.0));
                let are_same = x.0 == x.1 && x == y;
                (differ || are_same).then_some(differ == (cc == C_NE))
            }
            C_LT => order(x, y, false),
            C_LE => order(x, y, true),
            C_GT => order(y, x, false),
            C_GE => order(y, x, true),
            C_B => order(ux, uy, false),
            C_BE => order(ux, uy, true),
            C_A => order(uy, ux, false),
            _ => order(uy, ux, true),
        }
    }
}

fn low_bits(n: u32) -> u64 {
    if n >= 64 { !0 } else { (1 << n) - 1 }
}

/// From what is known of the operands.
pub(super) fn known_of_result(d: &Inst, from: u8, x: Known, y: Known) -> Known {
    let (ty, bits) = (d.ty, bits_of(d.ty));
    let wide = |k: Known| (k.lo as i128, k.hi as i128);
    let count = (y.lo == y.hi).then_some(y.lo as u32 & (bits - 1));
    let it = match d.op {
        // It may be computed where the program does not divide. The quotient is zero then.
        UDIV | UMOD if d.floats() && !y.excludes(0) => {
            Known::within(ty, 0, x.unsigned(ty).1 as i128)
        }
        MOD if d.floats() && !y.excludes(0) => Known::between(x.lo.min(0), x.hi.max(0)),
        ADD | SUB => {
            let ((a, b), (c, e)) = (wide(x), wide(y));
            let range = match d.op {
                ADD => Known::within(ty, a + c, b + e),
                _ => Known::within(ty, a - e, b - c),
            };
            range.with_zeros(low_bits(x.low_zeros().min(y.low_zeros())))
        }
        MUL => {
            let ((a, b), (c, e)) = (wide(x), wide(y));
            let all = [a * c, a * e, b * c, b * e];
            let (lo, hi) = (all.into_iter().min(), all.into_iter().max());
            Known::within(ty, lo.unwrap_or(0), hi.unwrap_or(0))
                .with_zeros(low_bits(x.low_zeros() + y.low_zeros()))
        }
        AND => {
            let range = match (x.lo >= 0, y.lo >= 0) {
                (true, true) => Known::between(0, x.hi.min(y.hi)),
                (true, false) => Known::between(0, x.hi),
                (false, true) => Known::between(0, y.hi),
                _ => Known::nothing(ty),
            };
            range.with_zeros(x.zeros | y.zeros)
        }
        OR if x.lo >= 0 && y.lo >= 0 => {
            Known::between(x.lo.max(y.lo), most(ty)).with_zeros(x.zeros & y.zeros)
        }
        OR if x.hi < 0 || y.hi < 0 => Known::between(least(ty), -1).with_zeros(x.zeros & y.zeros),
        OR | XOR => Known::nothing(ty).with_zeros(x.zeros & y.zeros),
        SHL => match count {
            Some(s) => Known::within(ty, (x.lo as i128) << s, (x.hi as i128) << s)
                .with_zeros(x.zeros << s | low_bits(s)),
            None => Known::nothing(ty).with_zeros(low_bits(x.low_zeros())),
        },
        SHR => match (count, x.unsigned(ty)) {
            (Some(0), _) => x,
            (Some(s), (lo, hi)) => Known::between((lo >> s) as i64, (hi >> s) as i64)
                .with_zeros((x.zeros & mask_of(ty)) >> s),
            _ if x.lo >= 0 => Known::between(0, x.hi),
            _ => Known::nothing(ty),
        },
        SAR => match count {
            Some(s) => {
                Known::between(x.lo >> s, x.hi >> s).with_zeros((x.zeros as i64 >> s) as u64)
            }
            None => Known::between(x.lo.min(0), x.hi.max(0)),
        },
        UDIV => {
            let ((lo, hi), (least, most)) = (x.unsigned(ty), y.unsigned(ty));
            Known::within(ty, (lo / most.max(1)) as i128, (hi / least.max(1)) as i128)
        }
        UMOD => {
            let (hi, most) = (x.unsigned(ty).1, y.unsigned(ty).1);
            Known::within(ty, 0, hi.min(most.saturating_sub(1)) as i128)
        }
        DIV if y.lo > 0 => Known::between(
            if x.lo < 0 { x.lo / y.lo } else { x.lo / y.hi },
            if x.hi < 0 { x.hi / y.hi } else { x.hi / y.lo },
        ),
        MOD => {
            let most = (y.lo.unsigned_abs().max(y.hi.unsigned_abs()).max(1) - 1) as i64;
            Known::between(x.lo.min(0).max(-most), x.hi.max(0).min(most))
        }
        NEG => {
            Known::within(ty, -(x.hi as i128), -(x.lo as i128)).with_zeros(low_bits(x.low_zeros()))
        }
        NOT => Known::between(!x.hi, !x.lo),
        CLZ | CTZ | POPCNT => {
            let (bits, (lo, hi)) = (bits_of(from), x.unsigned(from));
            let leading = |v: u64| (v.leading_zeros() - (64 - bits)) as i64;
            match d.op {
                CLZ if lo != 0 => Known::between(leading(hi), leading(lo)),
                POPCNT => Known::between(0, (!x.zeros & mask_of(from)).count_ones() as i64),
                _ => Known::between(0, bits as i64),
            }
        }
        BSWAP if d.x == U16 => Known::between(0, 65535),
        IS_KNOWN | CMP => Known::between(0, 1),
        EXT => known_of_type(d.x),
        SEXT => x,
        ZEXT => {
            let (lo, hi) = x.unsigned(I32);
            Known::between(lo as i64, hi as i64).with_zeros(x.zeros & 0xffff_ffff)
        }
        TRUNC => Known::within(I32, x.lo as i128, x.hi as i128).with_zeros(x.zeros),
        _ => return Known::nothing(ty),
    };
    it.settled(ty)
}

impl Func {
    pub(super) fn known_of(&self, d: &Inst) -> Known {
        match d.op {
            _ if d.ty > I64 => Known::nothing(I64),
            CONST => Known::exactly(d.imm()),
            LOAD => known_of_type(d.x),
            SLOT => {
                let it = self.slots[d.a as usize];
                let most = if matches!(it.home, Home::Frame) {
                    16
                } else {
                    8
                };
                let align = it.align.clamp(1, most) as u64;
                Known::between(4096, 1 << 60).with_zeros(align - 1)
            }
            GADDR if d.x & MAY_BE_NULL != 0 => Known::between(0, 1 << 60),
            GADDR | FRAMEADDR | ALLOCA | LABELADDR => Known::between(4096, 1 << 60),
            SELECT => self.known_of_choice(d),
            LANE => known_of_type(d.x),
            HIGHEST_BIT => Known::between(0, bits_of(self.ty(d.a)) as i64 - 1),
            ADD..=NEG | NOT | CLZ..=TRUNC => {
                let y = if d.arity() == 2 { d.b } else { d.a };
                known_of_result(d, self.ty(d.a), self.known[d.a], self.known[y])
            }
            _ => Known::nothing(d.ty),
        }
    }
    /// Of a floating point number, unless it is none: integers between which it lies. `noted` tells the same.
    fn range_of_number(&self, v: V, noted: &dyn Fn(V) -> Known, depth: u32) -> Known {
        let d = self.at(v);
        let around = |lo: f64, hi: f64| {
            let room = |it: f64| it.abs() / 4194304.0;
            Known::between(
                (lo - room(lo)).floor() as i64,
                (hi + room(hi)).ceil() as i64,
            )
        };
        let of = |it: V| self.range_of_number(it, noted, depth - 1);
        let found = match d.op {
            FCONST => {
                (self.number_in(v)).map(|it| Known::between(it.floor() as i64, it.ceil() as i64))
            }
            _ if depth == 0 || !d.floats() => None,
            I2F => Some(self.known[d.a]).map(|it| around(it.lo as f64, it.hi as f64)),
            ROUND => Some(of(d.a)),
            F2F => Some(of(d.a)).map(|it| around(it.lo as f64, it.hi as f64)),
            MUL | ADD
                if let Some(c) = self
                    .number_in(d.b)
                    .filter(|it| it.is_finite() && *it != 0.0) =>
            {
                let x = of(d.a);
                let [a, b] = [x.lo, x.hi].map(|it| {
                    if d.op == MUL {
                        it as f64 * c
                    } else {
                        it as f64 + c
                    }
                });
                (x.lo != i64::MIN && x.hi != i64::MAX).then(|| around(a.min(b), a.max(b)))
            }
            FMIN | FMAX => {
                let (x, y) = (of(d.a), of(d.b));
                let both = match d.op {
                    FMIN => Known::between(x.lo.min(y.lo), x.hi.min(y.hi)),
                    _ => Known::between(x.lo.max(y.lo), x.hi.max(y.hi)),
                };
                let both = if self.number_in(d.a).is_some() {
                    both
                } else {
                    both.or(y)
                };
                Some(if self.number_in(d.b).is_some() || !self.is_arm64() {
                    both
                } else {
                    both.or(x)
                })
            }
            SELECT => {
                let [yes, no] = [(d.b, true), (d.c, false)].map(|(it, holds)| {
                    match self.bound_set_by(d.a, holds) {
                        Some((of, bound)) => {
                            let noted = |v: V| {
                                if v == of {
                                    bound.and(noted(v))
                                } else {
                                    noted(v)
                                }
                            };
                            self.range_of_number(it, &noted, depth - 1)
                        }
                        None => of(it),
                    }
                });
                Some(yes.or(no))
            }
            _ => None,
        };
        found.map_or_else(|| noted(v), |it| it.and(noted(v)))
    }
    pub(super) fn fits_32_bits(&self, number: V, noted: &dyn Fn(V) -> Known) -> bool {
        let range = self.range_of_number(number, noted, 4);
        range.lo >= least(I32) && range.hi <= most(I32)
    }
    /// For a floating point number that is compared with a constant.
    pub(super) fn bound_set_by(&self, condition: V, holds: bool) -> Option<(V, Known)> {
        let d = self.at(condition);
        if d.op != CMP || self.ty(d.a) <= I64 {
            return None;
        }
        let (v, number, cc) = match self.number_in(d.b) {
            Some(number) => (d.a, number, d.x & 15),
            None => (d.b, self.number_in(d.a)?, swapped(d.x & 15)),
        };
        match cc ^ ((d.x & C_NEG != 0) == holds) as u8 {
            _ if number.is_nan() => None,
            C_LT | C_LE => Some((v, Known::between(i64::MIN, number.ceil() as i64))),
            C_GT | C_GE => Some((v, Known::between(number.floor() as i64, i64::MAX))),
            _ => None,
        }
    }
    /// A sum, a difference or a product of signed numbers cannot overflow.
    pub(super) fn has_room_for(&self, d: &Inst) -> bool {
        let range = known_of_result(d, d.ty, self.known[d.a], self.known[d.b]);
        range.lo > least(d.ty)
    }
    fn known_of_choice(&self, d: &Inst) -> Known {
        let [yes, no] = self.known_on_both_sides(d, true);
        yes.or(no)
    }
    fn known_on_both_sides(&self, d: &Inst, looks_inside: bool) -> [Known; 2] {
        let c = self.at(d.a);
        if c.op != CMP || self.ty(c.a) != d.ty {
            return [self.known[d.b], self.known[d.c]];
        }
        let (x, y, tested) = (self.known[c.a], self.known[c.b], self.at(c.a));
        let given = |k: Known, v: V, cc: u8| match v {
            _ if v == c.a => k.given(cc, y, d.ty),
            _ if v == c.b => k.given(swapped(cc), x, d.ty),
            _ => k,
        };
        [(d.b, c.x), (d.c, c.x ^ 1)].map(|(v, cc)| {
            let (it, k) = (self.at(v), self.known[v]);
            let is_opposite = (it.op, tested.op, it.a, it.b) == (SUB, SUB, tested.b, tested.a);
            let more = match it.op {
                SELECT if looks_inside => {
                    let [yes, no] = self.known_on_both_sides(it, false);
                    given(yes, it.b, cc).or(given(no, it.c, cc))
                }
                NEG | SUB if is_opposite || (it.op, it.a) == (NEG, c.a) => {
                    let x = x.given(cc, y, d.ty);
                    Known::within(d.ty, -(x.hi as i128), -(x.lo as i128))
                }
                SUB if self.has_room_for(it) && (cc < C_B || (x.lo >= 0 && y.lo >= 0)) => {
                    let signed = if cc < C_B { cc } else { cc - (C_B - C_LT) };
                    match (it.a, it.b) {
                        pair if pair == (c.a, c.b) => k.given(signed, Known::exactly(0), d.ty),
                        pair if pair == (c.b, c.a) => {
                            k.given(swapped(signed), Known::exactly(0), d.ty)
                        }
                        _ => k,
                    }
                }
                _ => k,
            };
            let both = k.and(more);
            given(if both.lo <= both.hi { both } else { k }, v, cc)
        })
    }
}

pub(super) fn swapped(cc: u8) -> u8 {
    const SWAPPED: [u8; 12] = [
        C_EQ, C_NE, C_GT, C_LE, C_GE, C_LT, C_A, C_BE, C_AE, C_B, C_UNORD, C_ORD,
    ];
    SWAPPED[cc as usize & 15] | cc & C_NEG
}
