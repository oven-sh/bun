//! What takes several steps in C, and fewer or narrower ones in lanes.
use super::*;
use bun_sort::SortByNumber;

#[derive(Copy, Clone)]
pub(super) enum Idiom {
    Limited(Limits),
    Average {
        of: [V; 2],
        rounds_up: bool,
    },
    Distance([V; 2]),
    /// The product, shifted to the right.
    Scaled {
        of: [V; 2],
        by: u32,
        rounds: bool,
    },
}

/// `of`, but no less than `lo` and no more than `hi`.
#[derive(Copy, Clone)]
pub(super) struct Limits {
    of: V,
    lo: i64,
    hi: i64,
}

/// A part of a sum.
#[derive(Copy, Clone)]
pub(super) struct Term {
    pub(super) v: V,
    pub(super) is_negative: bool,
}

pub(super) fn range_of_element(e: Element) -> Known {
    match e.size {
        4 if e.is_unsigned => Known::between(0, 0xffff_ffff),
        _ => known_of_type(e.mt),
    }
}

impl Func {
    /// If `of` is known like this.
    fn known_provided(&self, v: V, of: V, known: Known, depth: u32) -> Known {
        let (d, shifted) = (self.at(v), self.at(of));
        if v == of {
            return known;
        } else if (shifted.op, shifted.a) == (SAR, v)
            && let Some(s) = self.constant(shifted.b)
        {
            let unit = 1i128 << (s as u32 & (bits_of(d.ty) - 1));
            let [lo, hi] = [known.lo as i128 * unit, (known.hi as i128 + 1) * unit - 1]
                .map(|it| it.clamp(least(d.ty) as i128, most(d.ty) as i128) as i64);
            return Known::between(lo, hi);
        } else if depth == 0 || !d.floats() || d.arity() == 0 || d.ty > I64 || self.ty(d.a) > I64 {
            return self.known[v];
        }
        let operand = |it: V| self.known_provided(it, of, known, depth - 1);
        let x = operand(d.a);
        let y = if d.arity() >= 2 { operand(d.b) } else { x };
        let are_numbers = x.lo == x.hi && y.lo == y.hi;
        match d.op {
            SELECT if x.lo == x.hi => {
                if x.lo != 0 {
                    y
                } else {
                    operand(d.c)
                }
            }
            CMP => (x.compare(d.x, y, self.ty(d.a)))
                .map_or(self.known[v], |it| Known::exactly(it as i64)),
            AND if are_numbers => Known::exactly(x.lo & y.lo),
            XOR if are_numbers => Known::exactly(x.lo ^ y.lo),
            ADD..=NOT => known_of_result(d, d.ty, x, y),
            _ => self.known[v],
        }
    }
    /// The same number, in 32 bits if that is where it comes from.
    pub(super) fn without_extension(&self, v: V) -> V {
        let d = self.at(v);
        match d.op == SEXT || (d.op == ZEXT && self.known[d.a].lo >= 0) {
            true => d.a,
            false => v,
        }
    }
}

impl Stage<'_, '_> {
    /// The narrowest in which both are what they are, and which are no narrower than those from which they are made.
    fn lanes_for(&mut self, [a, b]: [V; 2], below: u32, kinds: &[bool]) -> Option<Element> {
        let least = self.natural_size(a).max(self.natural_size(b));
        let sizes = [1, 2, 4]
            .into_iter()
            .filter(|&it| it >= least && it < below);
        let mut all = sizes.flat_map(|size| kinds.iter().map(move |&it| whole(size, it)));
        all.find(|e| {
            [a, b]
                .iter()
                .all(|&it| self.range_of(it).fits(e.size, e.is_unsigned))
        })
    }
    /// The difference, which cannot overflow, is positive if and only if the condition holds, or else zero.
    fn is_positive_if(&self, difference: V, condition: V) -> bool {
        let f = &*self.m.f;
        let (d, test) = (f.at(difference), f.at(condition));
        let is_small = |v: V| self.range_of(v).fits(2, false) || self.range_of(v).fits(2, true);
        if (d.op, test.op) != (SUB, CMP) || test.x <= C_NE || !is_small(d.a) || !is_small(d.b) {
            return false;
        }
        let pair = if orders_of(test.x) & LESS != 0 {
            (test.b, test.a)
        } else {
            (test.a, test.b)
        };
        pair == (d.a, d.b)
            && (!is_unsigned(test.x) || (self.range_of(d.a).lo >= 0 && self.range_of(d.b).lo >= 0))
    }
    /// As far as the lowest bytes go.
    fn limits_by_one_test(&self, d: &Inst, wanted: u32) -> Option<Limits> {
        let f = &*self.m.f;
        if f.constant(d.c) == Some(0) && self.is_positive_if(d.b, d.a) {
            return Some(Limits {
                of: d.b,
                lo: 0,
                hi: i64::MAX,
            });
        }
        let test = f.at(d.a);
        let (span, of, outside) = match (test.op, test.x) {
            (CMP, C_A) => (f.constant(test.b)?, d.c, d.b),
            (CMP, C_B) => (f.constant(test.b)?.checked_sub(1)?, d.b, d.c),
            _ => return None,
        };
        let (base, offset) = f.base_and_offset(test.a);
        let lo = if test.a == of {
            0
        } else {
            offset.checked_neg()?
        };
        let (hi, range, bits) = (
            lo.checked_add(span)?,
            self.range_of(of),
            u64::MAX >> (64 - wanted * 8),
        );
        let gives = |from: i64, to: i64, bound: i64| {
            from > to || {
                let known = f.known_provided(outside, of, Known::between(from, to), 3);
                known.lo == known.hi && (known.lo ^ bound) as u64 & bits == 0
            }
        };
        ((test.a == of || base == of)
            && f.ty(of) == d.ty
            && span > 0
            && (lo > least(d.ty) && hi < most(d.ty))
            && gives(range.lo, lo - 1, lo)
            && gives(hi + 1, range.hi, hi))
        .then_some(Limits { of, lo, hi })
    }
    fn limits_of(&self, v: V, wanted: u32) -> Option<Limits> {
        let f = &*self.m.f;
        let mut it = Limits {
            of: v,
            lo: i64::MIN,
            hi: i64::MAX,
        };
        while f.at(it.of).op == SELECT {
            let bound =
                f.as_extreme(it.of).and_then(|(cc, x, y)| {
                    let (bound, of) = [(x, y), (y, x)]
                        .into_iter()
                        .find_map(|(c, of)| Some((f.constant(c)?, of)))?;
                    let (lo, hi) = if orders_of(cc) == LESS {
                        (i64::MIN, bound)
                    } else {
                        (bound, i64::MAX)
                    };
                    (!is_unsigned(cc) || (bound >= 0 && self.range_of(of).lo >= 0))
                        .then_some(Limits { of, lo, hi })
                });
            let wanted = if it.of == v { wanted } else { 8 };
            match bound.or_else(|| self.limits_by_one_test(f.at(it.of), wanted)) {
                Some(inner) if inner.lo.max(it.lo) <= inner.hi.min(it.hi) => {
                    it = Limits {
                        lo: inner.lo.max(it.lo),
                        hi: inner.hi.min(it.hi),
                        ..inner
                    };
                }
                _ => break,
            }
        }
        (it.of != v).then_some(it)
    }
    /// The fewest bytes in which it is a signed number.
    fn size_with_sign(&mut self, v: V) -> u32 {
        let (least, most) = (self.natural_size(v), size_of(self.m.f.ty(v)));
        let mut sizes = [1, 2, 4].into_iter().filter(|&it| it >= least && it < most);
        sizes
            .find(|&it| self.range_of(v).fits(it, false))
            .unwrap_or(most)
    }
    fn as_limited(&mut self, v: V, wanted: u32) -> Option<(Idiom, Element)> {
        let it = self.limits_of(v, wanted.max(1))?;
        let (range, from) = (self.range_of(it.of), self.size_with_sign(it.of));
        let result = Known::between(range.lo.clamp(it.lo, it.hi), range.hi.clamp(it.lo, it.hi));
        let size = result.least_size().max(wanted);
        let steps_left = |e: &Element| {
            let all = range_of_element(*e);
            (result.lo > range.lo.max(all.lo)) as u32 + (result.hi < range.hi.min(all.hi)) as u32
        };
        let kinds = [false, true]
            .into_iter()
            .filter(|&it| result.fits(size, it));
        let e = kinds.map(|it| whole(size, it)).min_by_key(steps_left)?;
        let is_plain = self.m.f.as_extreme(v).is_some();
        match size < from && (from < 8 || self.is_arm64()) {
            true => Some((
                Idiom::Limited(Limits {
                    lo: result.lo,
                    hi: result.hi,
                    ..it
                }),
                e,
            )),
            false => (!is_plain && from < 8).then(|| {
                (
                    Idiom::Limited(Limits {
                        lo: result.lo,
                        hi: result.hi,
                        ..it
                    }),
                    whole(from, false),
                )
            }),
        }
    }
    pub(super) fn as_distance(&mut self, v: V) -> Option<([V; 2], Element)> {
        let d = *self.m.f.at(v);
        let difference = match (d.op == SELECT).then(|| self.as_magnitude(&d))? {
            Some(it) => it,
            None => {
                let (x, y) = (self.m.f.at(d.b), self.m.f.at(d.c));
                ((y.op, y.a, y.b) == (SUB, x.b, x.a) && self.is_positive_if(d.b, d.a))
                    .then_some(d.b)?
            }
        };
        let it = *self.m.f.at(difference);
        let e = (it.op == SUB)
            .then(|| self.lanes_for([it.a, it.b], size_of(d.ty), &[true, false]))??;
        Some(([it.a, it.b], e))
    }
    fn as_average(&mut self, d: &Inst, wanted: u32) -> Option<(Idiom, Element)> {
        let (is_arm64, f) = (self.is_arm64(), &mut *self.m.f);
        let (sum, rounds_up) = f
            .as_op(d.a, ADD)
            .filter(|it| it.1 == 1)
            .map_or((d.a, false), |it| (it.0, true));
        let of = match *f.at(sum) {
            it if it.op == ADD => [it.a, it.b],
            _ => rounds_up.then(|| [sum, f.zero(d.ty)])?,
        };
        let (below, kinds) = if is_arm64 {
            (size_of(d.ty), &[true, false][..])
        } else {
            (4, &[true][..])
        };
        let e = self.lanes_for(of, below, kinds)?;
        let is_short = rounds_up || is_arm64 || !self.range_of(d.a).fits(e.size, true);
        (is_short && (e.is_unsigned || d.op == SAR || wanted <= e.size))
            .then_some((Idiom::Average { of, rounds_up }, e))
    }
    fn as_scaled(&mut self, v: V, by: u32, wanted: u32) -> Option<(Idiom, Element)> {
        let (f, d) = (&*self.m.f, *self.m.f.at(v));
        let (product, rounds) = f
            .as_op(d.a, ADD)
            .filter(|it| it.1 == 1 << (by - 1))
            .map_or((d.a, false), |it| (it.0, true));
        let (range, product) = (f.known[product], *f.at(product));
        if product.op != MUL
            || d.ty != I32
            || range.least_size() <= 2
            || wanted > 2 && self.range_of(v).least_size() > 2
        {
            return None;
        }
        let of = [product.a, product.b];
        let is_unsigned = [false, true]
            .into_iter()
            .find(|&it| of.iter().all(|&v| self.range_of(v).fits(2, it)))?;
        let is_exact = by <= 16 || (d.op == SHR) == is_unsigned || range.lo >= 0;
        let can_round = self.is_arm64()
            || (!is_unsigned
                && (by == 15 || (by < 15 && self.factor_with_room(of, 15 - by, false).is_some())));
        (is_exact
            && (!rounds || (can_round && by <= 16))
            && of.iter().all(|&it| self.natural_size(it) <= 2))
        .then(|| (Idiom::Scaled { of, by, rounds }, whole(2, is_unsigned)))
    }
    /// The number of that which still has 16 bits when it has been shifted to the left.
    fn factor_with_room(&self, of: [V; 2], by: u32, is_unsigned: bool) -> Option<usize> {
        let has_room = |&i: &usize| {
            let range = self.range_of(of[i]);
            Known::between(range.lo << by, range.hi << by).fits(2, is_unsigned)
        };
        [1, 0].into_iter().find(has_room)
    }
    /// And the lanes in which it is computed, if so many of the lowest bytes are wanted. With none it tells the narrowest.
    pub(super) fn idiom(&mut self, v: V, wanted: u32) -> Option<(Idiom, Element)> {
        let d = *self.m.f.at(v);
        match d.op {
            _ if d.ty > I64 => None,
            SELECT => (self.as_limited(v, wanted))
                .or_else(|| self.as_distance(v).map(|(of, e)| (Idiom::Distance(of), e))),
            SHR | SAR => match self.m.f.constant(d.b)? {
                1 if let Some(it) = self.as_average(&d, wanted) => Some(it),
                by @ 1..32 => self.as_scaled(v, by as u32, wanted),
                _ => None,
            },
            _ => None,
        }
    }
    pub(super) fn lanes_of_both(&mut self, of: [V; 2], size: u32) -> Option<[Parts; 2]> {
        Some([self.lanes_of(of[0], size)?, self.lanes_of(of[1], size)?])
    }
    /// Returns the range of what is in the lanes as well.
    pub(super) fn build_idiom(&mut self, v: V, it: Idiom, e: Element) -> Option<(Parts, Known)> {
        let (sign, is_arm64) = (e.sign(), self.is_arm64());
        Some(match it {
            Idiom::Limited(it) => (self.limited(it, e)?, Known::between(it.lo, it.hi)),
            Idiom::Average { of, rounds_up } => {
                let [a, b] = self.lanes_of_both(of, e.size)?;
                let name = match is_arm64 {
                    true => format!("{sign}{}hadd", if rounds_up { "r" } else { "" }),
                    false => format!("pavg{}", letter_for(e.size)),
                };
                let mut all = self.both(&a, &b, |r, x, y| {
                    Some(if is_arm64 {
                        r.neon(&name, e.size, x, y)
                    } else {
                        r.sse(&name, true, x, y)
                    })
                })?;
                if !is_arm64 && !rounds_up {
                    let (differ, one) = (
                        self.computed_by(XOR, e, &a, &b)?,
                        self.filled_with(1, e.size),
                    );
                    let odd = self.computed_by(AND, e, &differ, &one)?;
                    all = self.computed_by(SUB, e, &all, &odd)?;
                }
                (all, range_of_element(e).and(self.range_of(v)))
            }
            Idiom::Distance(of) => {
                let [a, b] = self.lanes_of_both(of, e.size)?;
                let [x, y] = of.map(|it| self.range_of(it));
                let range = Known::between(0, (x.hi - y.lo).max(y.hi - x.lo));
                if is_arm64 {
                    return Some((
                        self.both(&a, &b, |r, x, y| {
                            Some(r.neon(&format!("{sign}abd"), e.size, x, y))
                        })?,
                        range,
                    ));
                }
                let (greater, lesser) = (
                    self.extremes(GREATER, e, &a, &b)?,
                    self.extremes(LESS, e, &a, &b)?,
                );
                (self.computed_by(SUB, e, &greater, &lesser)?, range)
            }
            Idiom::Scaled { of, by, rounds } => {
                let range = self.range_of(v);
                let range = if range.least_size() <= 2 {
                    range
                } else {
                    range_of_element(e)
                };
                (
                    if is_arm64 {
                        self.scaled_on_arm64(of, by, rounds, e)?
                    } else {
                        self.scaled_on_x64(of, by, rounds, e)?
                    },
                    range,
                )
            }
        })
    }
    /// One register of each two. The instruction has a twin for the upper half.
    pub(super) fn halved_on_arm64(
        &mut self,
        parts: &[V],
        from: u32,
        name: &str,
        rest: &str,
    ) -> Parts {
        let (wide, low, high) = (
            lanes(V128, from),
            lanes(F64, from / 2),
            lanes(V128, from / 2),
        );
        let one = |pair: &[V]| {
            let first = self.m.insn(
                V128,
                &format!("=r {name} %0.{low},%1.{wide}{rest}"),
                &pair[..1],
            );
            match pair.get(1) {
                Some(&next) => self.m.insn(
                    V128,
                    &format!("=tr {name}2 %0.{high},%2.{wide}{rest}"),
                    &[first, next],
                ),
                None => first,
            }
        };
        parts.chunks(2).map(one).collect()
    }
    /// From signed lanes, with saturation. They are shifted to the right first.
    fn narrowed_on_arm64(
        &mut self,
        mut parts: Parts,
        mut from: u32,
        to: Element,
        shift: Option<(i64, bool)>,
    ) -> Parts {
        let (mut shift, mut is_unsigned) = (shift, false);
        while from > to.size {
            let (first, last) = (
                if is_unsigned { 'u' } else { 's' },
                if to.is_unsigned && !is_unsigned {
                    "un"
                } else {
                    "n"
                },
            );
            parts = match shift.take() {
                Some((by, rounds)) => {
                    let name = format!("{first}q{}shr{last}", if rounds { "r" } else { "" });
                    self.halved_on_arm64(&parts, from, &name, &format!(",#{by}"))
                }
                None => self.halved_on_arm64(&parts, from, &format!("{first}qxt{last}"), ""),
            };
            (from, is_unsigned) = (from / 2, to.is_unsigned);
        }
        parts
    }
    fn limited(&mut self, it: Limits, mut e: Element) -> Option<Parts> {
        let (d, mut from, range) = (
            *self.m.f.at(it.of),
            self.size_with_sign(it.of),
            self.range_of(it.of),
        );
        let mut saturates = None;
        if matches!(d.op, ADD | SUB) && from > e.size {
            let below = if self.is_arm64() { from } else { from.min(4) };
            let is_within =
                |other: &Element| Known::between(it.lo, it.hi).fits(other.size, other.is_unsigned);
            let unsigned = self
                .lanes_for([d.a, d.b], below, &[true])
                .filter(|other| e.is_unsigned && other.size <= e.size)
                .map(|_| e);
            let signed = self
                .lanes_for([d.a, d.b], below, &[false])
                .map(|other| whole(other.size.max(e.size), false));
            saturates = unsigned
                .or(signed)
                .filter(|other| is_within(other) && other.size < below);
        }
        let mut shift = None;
        let parts = if let Some(other) = saturates {
            let ([a, b], name) = (
                self.lanes_of_both([d.a, d.b], other.size)?,
                if d.op == ADD { "add" } else { "sub" },
            );
            (from, e) = (other.size, if other.size == e.size { other } else { e });
            self.both(&a, &b, |r, x, y| {
                Some(match (r.arch(), other.is_unsigned) {
                    (Arch::Arm64, _) => {
                        r.neon(&format!("{}q{name}", other.sign()), other.size, x, y)
                    }
                    (_, true) => r.sse(
                        &format!("p{name}us{}", letter_for(other.size)),
                        d.op == ADD,
                        x,
                        y,
                    ),
                    _ => r.sse(
                        &format!("p{name}s{}", letter_for(other.size)),
                        d.op == ADD,
                        x,
                        y,
                    ),
                })
            })?
        } else if let Some((shifted, by)) = self.m.f.as_op(it.of, SAR)
            && (self.is_arm64()
                && by <= self.size_with_sign(shifted) as i64 * 4
                && self.size_with_sign(shifted) > e.size)
        {
            from = self.size_with_sign(shifted);
            let (rest, half) = self.without_rounding(shifted, by);
            let known = self.range_of(rest);
            let is_exact = known.hi <= most(d.ty) - half || self.m.f.at(shifted).fl & EXACT != 0;
            let rounds =
                half != 0 && is_exact && (from == size_of(d.ty) || known.fits(from, false));
            shift = Some((by, rounds));
            self.lanes_of(if rounds { rest } else { shifted }, from)?
        } else {
            self.lanes_of(it.of, from)?
        };
        let mut parts = match self.is_arm64() {
            true => self.narrowed_on_arm64(parts, from, e, shift),
            false => self.packed_on_x64(parts, from, e.size, e.is_unsigned),
        };
        let all = range_of_element(e);
        if it.lo > range.lo.max(all.lo) {
            let limit = self.filled_with(it.lo, e.size);
            parts = self.extremes(GREATER, e, &parts, &limit)?;
        }
        if it.hi < range.hi.min(all.hi) {
            let limit = self.filled_with(it.hi, e.size);
            parts = self.extremes(LESS, e, &parts, &limit)?;
        }
        Some(parts)
    }
    /// Of what is about to be shifted to the right. Returns what has been added, or zero.
    pub(super) fn without_rounding(&self, v: V, by: i64) -> (V, i64) {
        let sum = self
            .m
            .f
            .as_op(v, ADD)
            .filter(|it| by != 0 && it.1 == 1 << (by - 1));
        sum.unwrap_or((v, 0))
    }
    fn scaled_on_x64(&mut self, of: [V; 2], by: u32, rounds: bool, e: Element) -> Option<Parts> {
        let mut both = self.lanes_of_both(of, 2)?;
        let (name, own) = match (rounds, e.is_unsigned) {
            (true, _) => ("pmulhrsw", 15),
            (_, true) => ("pmulhuw", 16),
            _ => ("pmulhw", 16),
        };
        let roomy = self.factor_with_room(of, own - by.min(own), e.is_unsigned);
        if let (Some(i), true) = (roomy, by < own) {
            both[i] = match self.m.f.constant(of[i]) {
                Some(c) => self.filled_with(c << (own - by), 2),
                None => self.shifted(SHL, e, &both[i], (own - by) as i64)?,
            };
        }
        let high = self.both(&both[0], &both[1], |r, x, y| Some(r.sse(name, true, x, y)))?;
        if by >= own || roomy.is_some() {
            return self.shifted(SHR, e, &high, by.saturating_sub(own) as i64);
        }
        let low = self.computed_by(MUL, e, &both[0], &both[1])?;
        let (high, low) = (
            self.shifted(SHL, e, &high, 16 - by as i64)?,
            self.shifted(SHR, whole(2, true), &low, by as i64)?,
        );
        self.computed_by(OR, e, &high, &low)
    }
    fn scaled_on_arm64(&mut self, of: [V; 2], by: u32, rounds: bool, e: Element) -> Option<Parts> {
        let ([a, b], r) = (self.lanes_of_both(of, 2)?, if rounds { "r" } else { "" });
        if by == 15 && !e.is_unsigned && of.iter().any(|&it| self.range_of(it).lo > -32768) {
            return self.both(&a, &b, |it, x, y| {
                Some(it.neon(&format!("sq{r}dmulh"), 2, x, y))
            });
        }
        let products = self.widened_by(&format!("{}mull", e.sign()), 4, &a, &b);
        if by >= 16 && !rounds && products.len() > 1 {
            let high =
                (products.as_chunks().0.iter()).map(|&[x, y]| self.r().neon("uzp2", 2, x, y));
            let high = high.collect::<Parts>();
            return self.shifted(SHR, e, &high, by as i64 - 16);
        }
        let high = self.halved_on_arm64(
            &products,
            4,
            &format!("{r}shrn"),
            &format!(",#{}", by.min(16)),
        );
        self.shifted(SHR, e, &high, by.saturating_sub(16) as i64)
    }

    /// The suffix of the name and the lanes of the operands that are half as large, for the part with this number.
    fn half_for(part: usize, size: u32) -> (&'static str, &'static str) {
        [("", lanes(F64, size / 2)), ("2", lanes(V128, size / 2))][part % 2]
    }
    /// An instruction of ARM64 whose result has lanes of this size, twice that of the operands.
    pub(super) fn widened_by(&mut self, name: &str, size: u32, a: &[V], b: &[V]) -> Parts {
        let (count, wide) = (self.count_of_parts(size) as usize, lanes(V128, size));
        let part = |i: usize| {
            let (suffix, narrow) = Self::half_for(i, size);
            (self.m).insn(
                V128,
                &format!("=rr {name}{suffix} %0.{wide},%1.{narrow},%2.{narrow}"),
                &[a[i / 2], b[i / 2]],
            )
        };
        (0..count).map(part).collect()
    }
    /// The same, which adds to what is there.
    pub(super) fn text_that_accumulates(name: &str, size: u32, part: usize) -> String {
        let ((suffix, narrow), wide) = (Self::half_for(part, size), lanes(V128, size));
        format!("=trr {name}{suffix} %0.{wide},%2.{narrow},%3.{narrow}")
    }
    /// Of a value that fits into lanes of half the size.
    fn half_of(&mut self, v: V, size: u32) -> Option<Element> {
        let is_unsigned = [true, false]
            .into_iter()
            .find(|&it| size > 1 && self.range_of(v).fits(size / 2, it))?;
        (self.varies(v) && self.natural_size(v) <= size / 2).then(|| whole(size / 2, is_unsigned))
    }
    /// The factors, and the lanes of half the size if they fit.
    pub(super) fn as_product(&mut self, v: V, size: u32) -> Option<([V; 2], Option<Element>)> {
        let f = &*self.m.f;
        let exact = f.without_extension(v);
        let d = *f.at(exact);
        if d.op != MUL || !d.floats() || (exact != v && !f.has_room_for(&d)) {
            return None;
        }
        let of = [d.a, d.b].map(|it| f.without_extension(it));
        let fit = |s: &Self, is_unsigned: bool| {
            size > 1
                && of
                    .iter()
                    .all(|&it| s.range_of(it).fits(size / 2, is_unsigned))
        };
        let kind = [true, false].into_iter().find(|&it| fit(self, it));
        let is_narrow = size == 8 || of.iter().all(|&it| self.natural_size(it) <= size / 2);
        match kind.filter(|_| is_narrow) {
            Some(is_unsigned) => Some((of, Some(whole(size / 2, is_unsigned)))),
            None => (exact == v).then_some(([d.a, d.b], None)),
        }
    }
    /// With the instructions that multiply or extend on the way.
    pub(super) fn sum_on_arm64(&mut self, d: &Inst, size: u32) -> Option<Option<Parts>> {
        let is_sum = d.op == ADD;
        for (rest, it) in [(d.a, d.b), (d.b, d.a)]
            .into_iter()
            .take(1 + is_sum as usize)
        {
            let Some((of, narrow)) = self
                .as_product(it, size)
                .filter(|_| self.varies(it) && self.m.f.uses[it] <= 1)
            else {
                continue;
            };
            let (name, all) = (if is_sum { "mla" } else { "mls" }, lanes(V128, size));
            if narrow.is_none() && size == 8 {
                continue;
            }
            let (rest, [a, b]) = (
                self.lanes_of(rest, size)?,
                self.lanes_of_both(of, narrow.map_or(size, |it| it.size))?,
            );
            let part = |i: usize| match narrow {
                Some(e) => {
                    let text =
                        Self::text_that_accumulates(&format!("{}{name}l", e.sign()), size, i);
                    self.m.insn(V128, &text, &[rest[i], a[i / 2], b[i / 2]])
                }
                None => self.m.insn(
                    V128,
                    &format!("=trr {name} %0.{all},%2.{all},%3.{all}"),
                    &[rest[i], a[i], b[i]],
                ),
            };
            return Some(Some((0..a.len().max(rest.len())).map(part).collect()));
        }
        let name = if is_sum { "add" } else { "sub" };
        let [x, y] = [d.a, d.b].map(|it| self.m.f.without_extension(it));
        let (rest, narrow, e) = match [x, y].map(|it| self.half_of(it, size)) {
            [Some(e), Some(other)]
                if let Some(e) = [e, other].into_iter().find(|e| {
                    [x, y]
                        .iter()
                        .all(|&it| self.range_of(it).fits(e.size, e.is_unsigned))
                }) =>
            {
                let [a, b] = self.lanes_of_both([x, y], e.size)?;
                return Some(Some(self.widened_by(
                    &format!("{}{name}l", e.sign()),
                    size,
                    &a,
                    &b,
                )));
            }
            [_, Some(e)] => (d.a, y, e),
            [Some(e), _] if is_sum => (d.b, x, e),
            _ => return Some(None),
        };
        let (rest, narrow, wide) = (
            self.lanes_of(rest, size)?,
            self.lanes_of(narrow, e.size)?,
            lanes(V128, size),
        );
        let part = |i: usize| {
            let (suffix, half) = Self::half_for(i, size);
            let text = format!(
                "=rr {}{name}w{suffix} %0.{wide},%1.{wide},%2.{half}",
                e.sign()
            );
            self.m.insn(V128, &text, &[rest[i], narrow[i / 2]])
        };
        Some(Some((0..rest.len()).map(part).collect()))
    }

    /// Those that are used for nothing else are taken apart.
    pub(super) fn find_terms(&self, v: V, is_negative: bool, all: &mut Vec<Term>) {
        let d = *self.m.f.at(v);
        let is_apart = d.floats() && self.varies(v) && all.len() < 32;
        let part = |it: V, is_negative: bool, all: &mut Vec<Term>| match self.m.f.uses[it] {
            0 | 1 => self.find_terms(it, is_negative, all),
            _ => all.push(Term { v: it, is_negative }),
        };
        match d.op {
            ADD | SUB if is_apart => {
                part(d.a, is_negative, all);
                part(d.b, is_negative != (d.op == SUB), all);
            }
            NEG if is_apart => part(d.a, !is_negative, all),
            _ => all.push(Term { v, is_negative }),
        }
    }
    /// Two signed numbers of 16 bits whose product it is.
    pub(super) fn as_words(&mut self, it: Term) -> Option<[V; 2]> {
        let d = *self.m.f.at(it.v);
        let (of, by) = match (
            d.op,
            self.m.f.constant(d.b * matches!(d.op, MUL | SHL) as u32),
        ) {
            (MUL, None) if !it.is_negative => {
                let fits =
                    |s: &mut Self, v: V| s.range_of(v).fits(2, false) && s.natural_size(v) <= 2;
                let of = if self.varies(d.a) {
                    [d.a, d.b]
                } else {
                    [d.b, d.a]
                };
                return (fits(self, d.a) && fits(self, d.b)).then_some(of);
            }
            (MUL, Some(c)) => (d.a, c),
            (SHL, Some(c)) => (d.a, 1 << c),
            _ => (it.v, 1),
        };
        let by = if it.is_negative { -by } else { by };
        let fits = by as i16 as i64 == by
            && self.range_of(of).fits(2, false)
            && self.natural_size(of) <= 2;
        fits.then(|| [of, self.m.f.int(I32, by)])
    }
    /// Words of the one and of the other by turns, in the order of lanes of four bytes.
    fn words_by_turns(&mut self, a: V, b: V) -> Option<Parts> {
        if let (Some(x), Some(y)) = (self.m.f.constant(a), self.m.f.constant(b)) {
            return Some(self.filled_with(x & 0xffff | y << 16, 4));
        }
        let (mut both, count) = (
            self.lanes_of_both([a, b], 2)?,
            self.count_of_parts(4) as usize,
        );
        let is_wide = self.type_for(2) == V256;
        for (parts, v) in both.iter_mut().zip([a, b]).filter(|_| is_wide) {
            if self.varies(v) {
                parts
                    .iter_mut()
                    .for_each(|it| *it = self.r().sse1("permq $216,", V256, *it));
            }
        }
        let name = ["punpcklwd", "punpckhwd"];
        if self.type_for(4) == V256 && !is_wide {
            let [low, high] = name.map(|it| self.r().sse(it, false, both[0][0], both[1][0]));
            return Some(vec![self.r().join(low, high, 16)]);
        }
        Some(
            (0..count)
                .map(|i| {
                    self.r()
                        .sse(name[i % 2], false, both[0][i / 2], both[1][i / 2])
                })
                .collect(),
        )
    }
    /// In lanes of four bytes, with an instruction that adds two products.
    pub(super) fn sum_on_x64(&mut self, v: V) -> Option<Option<Parts>> {
        let (mut terms, mut products, mut rest) = (Vec::new(), Vec::new(), Vec::new());
        self.find_terms(v, false, &mut terms);
        for it in terms {
            match self.as_words(it) {
                Some(of) => products.push((of, it)),
                None => rest.push(it),
            }
        }
        let is_real = |it: &([V; 2], Term)| it.0[0] != it.1.v;
        products.sort_by_number(|it| (!self.varies(it.1.v), !is_real(it)));
        if products.len() < 2 || !is_real(&products[0]) || !self.varies(products[0].1.v) {
            return Some(None);
        }
        let (pairs, odd) = products.as_chunks();
        let mut all: Option<Parts> = None;
        rest.extend(odd.iter().map(|it| it.1));
        for &[x, y] in pairs {
            if !self.varies(x.1.v) {
                rest.extend([x.1, y.1]);
                continue;
            }
            // What does not vary goes to the side of the constants.
            let other = if self.varies(y.1.v) {
                y.0
            } else {
                [y.0[1], y.0[0]]
            };
            let (a, b) = (
                self.words_by_turns(x.0[0], other[0])?,
                self.words_by_turns(x.0[1], other[1])?,
            );
            let sums = self.both(&a, &b, |r, x, y| Some(r.sse("pmaddwd", true, x, y)))?;
            all = Some(match all {
                Some(so_far) => self.computed_by(ADD, whole(4, true), &so_far, &sums)?,
                None => sums,
            });
        }
        for it in rest {
            all = Some(self.sum_with(if it.is_negative { SUB } else { ADD }, &all?, it.v, 4)?);
        }
        Some(all)
    }
}
