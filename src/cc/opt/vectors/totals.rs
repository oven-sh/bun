//! What all turns contribute to.
use super::idioms::{Term, range_of_element};
use super::*;
use crate::features::DOTPROD;
use bun_sort::SortByNumber;

/// A step that changes the lanes in which a total is kept.
enum Summand {
    Plus(V),
    Minus(V),
    /// The pattern, and the operands but for the first.
    By(String, Vec<V>),
}

/// To the sum of all lanes.
#[derive(Copy, Clone)]
enum Shortcut {
    Distances([V; 2], Element),
    /// With the lanes of the factors on ARM64, if they are smaller, and those of the sums of two products on x64.
    Products([V; 2], Option<Element>),
    /// Of bytes, four at a time.
    Dots([V; 2], Element),
    Narrow(V, Element),
    /// That are set in the value.
    Bits(V),
}

impl<'a, 'b> Stage<'a, 'b> {
    fn combined(&mut self, it: &Total, a: &[V], b: &[V]) -> Option<Parts> {
        match it.how {
            Combine::By(op) => self.computed_by(op, it.element, a, b),
            Combine::Extreme(cc) => self.extremes(orders_of(cc) == LESS, it.element, a, b),
        }
    }
    /// In a lane.
    pub(super) fn neutral(&self, it: &Total) -> i64 {
        let how = match it.how {
            Combine::Extreme(C_LT) if it.element.is_unsigned => Combine::Extreme(C_B),
            Combine::Extreme(C_GT) if it.element.is_unsigned => Combine::Extreme(C_A),
            how => how,
        };
        how.neutral(it.element.size)
    }
    /// The bytes that belong to no lane are zero.
    fn without_rest(&mut self, parts: Parts, size: u32) -> Parts {
        let bytes = self.bytes_in_part(size);
        let clear = |it: V| {
            let (f, mt) = (&*self.m.f, Self::type_in_memory(bytes));
            let load = f.at(it).a * (f.at(it).op == BITCAST) as u32;
            match bytes {
                16.. => it,
                4 if f.at(load).op == LOAD => {
                    let bits = self.m.same_bits(load, I32);
                    self.r().with_zeros(V128, I32, bits)
                }
                4 | 8 => {
                    let low = self.m.same_bits(it, mt);
                    self.r().with_zeros(V128, mt, low)
                }
                _ => {
                    let mask = self.m.value_of_bytes(
                        V128,
                        &core::array::from_fn::<u8, 16, _>(|i| {
                            if (i as u32) < bytes { 255 } else { 0 }
                        }),
                    );
                    self.r().bitwise("and", it, mask)
                }
            }
        };
        parts.into_iter().map(clear).collect()
    }
    /// Fewer of them, as long as the sums fit.
    fn added_up(&mut self, mut parts: Parts, e: Element, mut range: Known) -> Option<Parts> {
        loop {
            range = Known::between(range.lo.saturating_mul(2), range.hi.saturating_mul(2));
            if parts.len() < 2 || !range.fits(e.size, e.is_unsigned) {
                return Some(parts);
            }
            let (a, b) = parts.split_at(parts.len() / 2);
            parts = self.computed_by(ADD, e, a, b)?;
        }
    }
    /// The lanes are smaller than those of the total.
    fn add_narrow_lanes(
        &mut self,
        mut parts: Parts,
        mut e: Element,
        size: u32,
        range: Known,
        all: &mut Vec<Summand>,
    ) -> Option<()> {
        let (sign, is_short) = (e.sign(), self.bytes_in_part(e.size) < 16);
        let mut range = range;
        if self.is_arm64() {
            let ty = if is_short { F64 } else { V128 };
            if self.bytes_in_part(e.size) < 8 {
                parts = self.without_rest(parts, e.size);
            }
            while e.size * 2 < size {
                parts = self.added_up(parts, e, range)?;
                let text = format!(
                    "=r {sign}addlp %0.{},%1.{}",
                    lanes(ty, e.size * 2),
                    lanes(ty, e.size)
                );
                parts
                    .iter_mut()
                    .for_each(|it| *it = self.m.insn(V128, &text, &[*it]));
                (e, range) = (whole(e.size * 2, e.is_unsigned), range_of_element(e));
                range = Known::between(range.lo * 2, range.hi * 2);
            }
            parts = self.added_up(parts, e, range)?;
            let (wide, narrow) = (lanes(V128, size), lanes(ty, e.size));
            let text = match is_short {
                true => format!("=rr {sign}addw %0.{wide},%1.{wide},%2.{narrow}"),
                false => format!("=tr {sign}adalp %0.{wide},%2.{narrow}"),
            };
            all.extend(
                parts
                    .into_iter()
                    .map(|it| Summand::By(text.clone(), vec![it])),
            );
            return Some(());
        }
        parts = self.without_rest(parts, e.size);
        while e.size < size {
            parts = self.added_up(parts, e, range)?;
            let ty = self.m.f.ty(parts[0]);
            let number = |s: &mut Self, unit: &[u8]| s.r().repeated(ty, unit);
            let (name, other) = match (e.size, e.is_unsigned) {
                (1, true) => ("psadbw", number(self, &[0])),
                (1, _) => ("pmaddubsw", number(self, &[1])),
                (2, false) => ("pmaddwd", number(self, &[1, 0])),
                _ => (
                    "",
                    number(
                        self,
                        &[[255; 4], [0; 4]]
                            .map(|it| it[..e.size as usize].to_vec())
                            .concat(),
                    ),
                ),
            };
            if name.is_empty() {
                let (wide, count) = (whole(e.size * 2, true), self.m.number(e.size as i64 * 8));
                let halves = |it: V| {
                    if e.is_unsigned {
                        return Some([
                            self.r().bitwise("and", it, other),
                            self.r().shift_all(lex::SHR, wide, it, count)?,
                        ]);
                    }
                    let last = self.m.number(31);
                    let signs = self.r().shift_all(lex::SHR, e, it, last)?;
                    Some(
                        ["punpckldq", "punpckhdq"].map(|name| self.r().sse(name, false, it, signs)),
                    )
                };
                parts = parts
                    .into_iter()
                    .map(halves)
                    .collect::<Option<Vec<[V; 2]>>>()?
                    .concat();
                break;
            }
            let pair = |it: V| {
                if name == "pmaddubsw" {
                    [other, it]
                } else {
                    [it, other]
                }
            };
            parts = (parts.into_iter().map(pair))
                .map(|[a, b]| self.r().sse(name, false, a, b))
                .collect();
            if name == "psadbw" {
                break;
            }
            range = Known::between(range_of_element(e).lo * 2, range_of_element(e).hi * 2);
            e = whole(e.size * 2, false);
        }
        all.extend(parts.into_iter().map(Summand::Plus));
        Some(())
    }
    fn shortcut(&mut self, v: V, size: u32) -> Option<Shortcut> {
        let (is_arm64, exact) = (self.is_arm64(), self.m.f.without_extension(v));
        if !self.varies(v) || self.plan.steps(self.m.f, v, Faith::None).is_some() {
            return None;
        } else if let Some((of, e)) = self.as_distance(exact)
            && (if is_arm64 {
                e.size * 2 == size
            } else {
                e.size == 1 && e.is_unsigned && size > 1
            })
        {
            return Some(Shortcut::Distances(of, e));
        } else if self.m.f.at(exact).op == POPCNT && size > 1 {
            return Some(Shortcut::Bits(self.m.f.at(exact).a));
        } else if is_arm64 {
            let has_dots =
                size == 4 && self.m.features & DOTPROD != 0 && self.bytes_in_part(1) == 16;
            if let Some((of, Some(e))) = self.as_product(v, 2).filter(|_| has_dots) {
                return Some(Shortcut::Dots(of, e));
            } else if let Some((of, e)) = self
                .as_product(v, size)
                .filter(|it| size < 8 || it.1.is_some())
            {
                return Some(Shortcut::Products(of, e));
            }
        } else if let Some([a, b]) = self
            .as_words(Term {
                v: exact,
                is_negative: false,
            })
            .filter(|it| size >= 4 && it[0] != exact)
        {
            let has_sign = [a, b].iter().any(|&it| self.range_of(it).lo > -32768);
            if size == 4 || a == b || has_sign {
                let is_unsigned = a == b || [a, b].iter().all(|&it| self.range_of(it).lo >= 0);
                return Some(Shortcut::Products([a, b], Some(whole(4, is_unsigned))));
            }
        }
        let (least, range) = (self.natural_size(exact), self.range_of(exact));
        let sizes = [1, 2, 4].into_iter().filter(|&it| it >= least && it < size);
        let kinds = |size: u32| {
            if size == 2 && !is_arm64 {
                [false, true]
            } else {
                [true, false]
            }
        };
        let e = (sizes.flat_map(|it| kinds(it).map(|kind| whole(it, kind))))
            .find(|e| range.fits(e.size, e.is_unsigned))?;
        let saves_steps = is_arm64 || e.size == 1 || (e.size == 2 && !e.is_unsigned);
        (saves_steps && self.count_of_parts(size) > 1).then_some(Shortcut::Narrow(exact, e))
    }
    fn take_shortcut(&mut self, it: Shortcut, size: u32, all: &mut Vec<Summand>) -> Option<()> {
        let count = self.count_of_parts(size) as usize;
        match it {
            Shortcut::Narrow(v, e) if self.is_comparison(v) => {
                let (masks, zero) = (self.mask(v, e.size)?, self.filled_with(0, e.size));
                let sum = (masks.iter())
                    .try_fold(zero[0], |sum, &it| self.r().compute(MINUS, e, sum, it))?;
                self.add_narrow_lanes(vec![sum], e, size, range_of_element(e), all)?;
            }
            Shortcut::Narrow(v, e) => {
                let (parts, range) = (self.lanes_of(v, e.size)?, self.range_of(v));
                self.add_narrow_lanes(parts, e, size, range, all)?;
            }
            Shortcut::Bits(v) => {
                let (counts, lanes) = (self.bits_in_bytes(v)?, self.lanes);
                self.lanes *= size_of(self.m.f.ty(v));
                let done =
                    self.add_narrow_lanes(counts, whole(1, true), size, Known::between(0, 8), all);
                self.lanes = lanes;
                done?;
            }
            Shortcut::Dots(of, e) => {
                let [a, b] = self.lanes_of_both(of, 1)?;
                let text = format!("=trr {}dot %0.4s,%2.16b,%3.16b", e.sign());
                all.extend(
                    a.into_iter()
                        .zip(b)
                        .map(|(x, y)| Summand::By(text.clone(), vec![x, y])),
                );
            }
            Shortcut::Products(of, None) => {
                let ([a, b], t) = (self.lanes_of_both(of, size)?, lanes(V128, size));
                let text = format!("=trr mla %0.{t},%2.{t},%3.{t}");
                all.extend(
                    a.into_iter()
                        .zip(b)
                        .map(|(x, y)| Summand::By(text.clone(), vec![x, y])),
                );
            }
            Shortcut::Products(of, Some(e)) | Shortcut::Distances(of, e) if self.is_arm64() => {
                let name = format!(
                    "{}{}",
                    e.sign(),
                    if matches!(it, Shortcut::Distances(..)) {
                        "abal"
                    } else {
                        "mlal"
                    }
                );
                let [a, b] = self.lanes_of_both(of, e.size)?;
                all.extend((0..count).map(|i| {
                    Summand::By(
                        Self::text_that_accumulates(&name, size, i),
                        vec![a[i / 2], b[i / 2]],
                    )
                }));
            }
            Shortcut::Distances(of, _) => {
                let [a, b] = self
                    .lanes_of_both(of, 1)?
                    .map(|it| self.without_rest(it, 1));
                all.extend(
                    a.into_iter()
                        .zip(b)
                        .map(|(x, y)| Summand::Plus(self.r().sse("psadbw", true, x, y))),
                );
            }
            Shortcut::Products(of, Some(e)) => {
                let [a, b] = self.lanes_of_both(of, 2)?;
                let a = self.without_rest(a, 2);
                let sums = self.both(&a, &b, |r, x, y| Some(r.sse("pmaddwd", true, x, y)))?;
                let (lanes, bytes) = (self.lanes, self.bytes);
                // They fill their registers.
                self.lanes = bytes;
                let [x, y] = of.map(|it| self.range_of(it)).map(|it| it.hi.max(-it.lo));
                let done = self.add_narrow_lanes(
                    sums,
                    e,
                    size,
                    Known::between(!e.is_unsigned as i64 * -2 * x * y, 2 * x * y),
                    all,
                );
                self.lanes = lanes;
                done?;
            }
        }
        Some(())
    }
    /// The lanes, of this size, add up to the same as those of the value.
    fn summands(&mut self, v: V, size: u32) -> Option<Vec<Summand>> {
        let (mut terms, mut all) = (Vec::new(), Vec::new());
        match self.shortcut(v, size) {
            Some(Shortcut::Narrow(..)) | None => self.find_terms(v, false, &mut terms),
            Some(_) => {}
        }
        let is_short = |s: &mut Self, it: &Term| {
            !it.is_negative && !matches!(s.shortcut(it.v, size), Some(Shortcut::Narrow(..)) | None)
        };
        if !terms.iter().any(|it| is_short(self, it)) {
            terms = match *self.m.f.at(v) {
                d if d.op == NEG && self.varies(v) => vec![Term {
                    v: d.a,
                    is_negative: true,
                }],
                _ => vec![Term {
                    v,
                    is_negative: false,
                }],
            };
        }
        for Term { v, is_negative } in terms {
            if let Some(it) = self.shortcut(v, size).filter(|_| !is_negative) {
                self.take_shortcut(it, size, &mut all)?;
                continue;
            }
            let (parts, is_negative) = match self.is_comparison(v) {
                true => (self.mask(v, size)?, !is_negative),
                false => (self.lanes_of(v, size)?, is_negative),
            };
            all.extend(parts.into_iter().map(if is_negative {
                Summand::Minus
            } else {
                Summand::Plus
            }));
        }
        Some(all)
    }
    fn steps_to(&mut self, it: &Total) -> Option<Vec<Summand>> {
        match it.how {
            Combine::By(ADD) => self.summands(it.more, it.element.size),
            _ => Some(
                (self.lanes_of(it.more, it.element.size)?.into_iter())
                    .map(Summand::Plus)
                    .collect(),
            ),
        }
    }
    fn after_step(&mut self, it: &Total, sum: V, step: &Summand) -> Option<V> {
        match step {
            Summand::Plus(v) => Some(self.combined(it, &[sum], &[*v])?[0]),
            Summand::Minus(v) => self.r().compute(MINUS, it.element, sum, *v),
            Summand::By(text, operands) => {
                Some(self.m.insn(V128, text, &[&[sum], &operands[..]].concat()))
            }
        }
    }
    /// Without a loop of its own. `goes_round`: that in which it stands is going to add up the lanes when it is done.
    pub(super) fn total_at_once(&mut self, mut it: Total, goes_round: bool) -> Option<V> {
        self.choose_element(&mut it, self.lanes as i64, 16 / self.lanes);
        let (mut steps, neutral) = (self.steps_to(&it)?, self.neutral(&it).to_le_bytes());
        steps.sort_by_number(|it| !matches!(it, Summand::Plus(_)));
        let mut sums = [None; 2];
        for (i, step) in steps.iter().enumerate() {
            sums[i % 2] = Some(match (sums[i % 2], step) {
                (None, &Summand::Plus(v)) => v,
                (Some(sum), _) => self.after_step(&it, sum, step)?,
                (None, _) => {
                    let nothing = self
                        .r()
                        .repeated(V128, &neutral[..it.element.size as usize]);
                    self.after_step(&it, nothing, step)?
                }
            });
        }
        let all = match sums {
            [Some(a), Some(b)] => self.combined(&it, &[a], &[b])?[0],
            [only, _] => only?,
        };
        let (cost, total) = (self.m.cost, self.total(&it, all)?);
        match goes_round && it.element.size >= 4 {
            true => self.m.cost = cost,
            false => self.m.charge(total, 1),
        }
        Some(total)
    }
    /// Returns what has come together behind the loop.
    pub(super) fn add_up(&mut self, it: &Total, so_far: V) -> Option<V> {
        let (e, neutral, steps) = (it.element, self.neutral(it), self.steps_to(it)?);
        let at_once = if self.is_arm64() || it.how == Combine::By(MUL) {
            4
        } else {
            2
        };
        let mut result = so_far;
        for ty in [V128, V256] {
            let type_of = |step: &Summand| match *step {
                Summand::Plus(v) | Summand::Minus(v) => self.m.f.ty(v),
                Summand::By(..) => V128,
            };
            let those: Vec<&Summand> = steps.iter().filter(|it| type_of(it) == ty).collect();
            let (nothing, count) = (
                self.r()
                    .repeated(ty, &neutral.to_le_bytes()[..e.size as usize]),
                those.len().min(at_once),
            );
            let phis: Parts = (0..count)
                .map(|i| {
                    self.phi(if (i, ty) == (0, V128) {
                        so_far
                    } else {
                        nothing
                    })
                })
                .collect();
            let mut all = phis.clone();
            for (i, step) in those.into_iter().enumerate() {
                all[i % count] = self.after_step(it, all[i % count], step)?;
            }
            (phis.iter().zip(&all)).for_each(|(&phi, &next)| self.m.f.set_incoming(phi, 1, next));
            let (cost, Some((&first, others))) = (self.m.cost, all.split_first()) else {
                continue;
            };
            let mut sum = (others.iter()).try_fold(first, |sum, &next| {
                Some(self.combined(it, &[sum], &[next])?[0])
            })?;
            if ty == V256 {
                let (low, high) = (self.r().lane(sum, V128, 0), self.r().lane(sum, V128, 1));
                sum = self.combined(it, &[low], &[high])?[0];
                if self.m.bytes_of_constant(result).is_none() {
                    sum = self.combined(it, &[sum], &[result])?[0];
                }
            }
            (result, self.m.cost) = (sum, cost);
        }
        Some(result)
    }
    /// All lanes in one number.
    pub(super) fn total(&mut self, it: &Total, mut all: V) -> Option<V> {
        let (mut e, ty) = (it.element, self.m.f.ty(it.more));
        if it.how == Combine::By(ADD)
            && (e.size >= 4 || self.is_arm64() || (e.size == 2 && !it.is_unsigned))
        {
            while e.size < 4 {
                all = match self.is_arm64() {
                    true => {
                        let sign = if it.is_unsigned { 'u' } else { 's' };
                        (self.m).insn(
                            V128,
                            &format!(
                                "=r {sign}addlp %0.{},%1.{}",
                                lanes(V128, e.size * 2),
                                lanes(V128, e.size)
                            ),
                            &[all],
                        )
                    }
                    false => {
                        let ones = self.r().repeated(V128, &[1, 0]);
                        self.r().sse("pmaddwd", true, all, ones)
                    }
                };
                e = whole(e.size * 2, true);
            }
            let sum = self.m.sum_of_lanes(all, e.size);
            if e.size == 8 {
                return Some(self.m.same_bits(sum, ty));
            }
            let mut sum = self.m.same_bits(sum, I32);
            if it.element.size < 4 && it.may_wrap {
                sum = self.m.ext(whole(it.element.size, it.is_unsigned).mt, sum);
            }
            if ty == I32 {
                return Some(sum);
            }
            return Some(
                self.m
                    .f
                    .un(if it.is_unsigned { ZEXT } else { SEXT }, I64, 0, sum),
            );
        }
        let across = match it.how {
            Combine::By(_) => None,
            Combine::Extreme(cc) => {
                let sign = e.sign();
                Some(format!(
                    "{sign}{}v",
                    if orders_of(cc) == LESS { "min" } else { "max" }
                ))
            }
        };
        if let Some(name) = across.filter(|_| self.is_arm64() && e.size < 8) {
            let letter = b"bhs"[e.size.ilog2() as usize] as char;
            all = (self.m).insn(
                V128,
                &format!("=r {name} %{letter}0,%1.{}", lanes(V128, e.size)),
                &[all],
            );
        } else {
            for half in [8, 4, 2, 1].into_iter().filter(|&it| it >= e.size as i32) {
                let order: [i32; 16] = core::array::from_fn(|i| {
                    if (i as i32) < half {
                        half + i as i32
                    } else {
                        -1
                    }
                });
                let upper = match (half, self.is_arm64()) {
                    (1, false) => {
                        let by = self.m.number(8);
                        self.r().shift_all(lex::SHR, whole(2, true), all, by)?
                    }
                    _ => self.r().shuffle_16_bytes(&[all], &order),
                };
                all = self.combined(it, &[all], &[upper])?[0];
            }
        }
        let number = self.r().lane(all, whole(e.size, it.is_unsigned).mt, 0);
        Some(match (e.size == 8, ty == I64) {
            (false, true) => self
                .m
                .f
                .un(if it.is_unsigned { ZEXT } else { SEXT }, I64, 0, number),
            _ => self.m.same_bits(number, ty),
        })
    }
    /// For so many numbers, in no fewer than `least` bytes.
    fn choose_element(&mut self, it: &mut Total, turns: i64, least: u32) {
        let s = self;
        let (f, more) = (&*s.m.f, s.range_of(it.more));
        let most = size_of(f.ty(it.more));
        let all = match it.how {
            Combine::By(ADD) => Known::between(
                more.lo.min(0).saturating_mul(turns),
                more.hi.max(0).saturating_mul(turns),
            ),
            Combine::By(MUL) => Known::nothing(I64),
            _ => more,
        };
        let for_result = match it.wrapper {
            0 => most,
            wrapper => f
                .known_of(&Inst {
                    a: 0,
                    ..*f.at(wrapper)
                })
                .least_size(),
        };
        let mut size = (all.least_size().min(for_result))
            .max(s.natural_size(it.more))
            .max(least)
            .min(most);
        let mut terms = Vec::new();
        s.find_terms(it.more, false, &mut terms);
        it.may_wrap = (terms.iter()).any(|it| it.is_negative || s.range_of(it.v).lo < 0);
        if it.how == Combine::By(ADD) && size > 1 && !s.is_arm64() {
            let comes_in_halves = |it: &Term| match s.shortcut(it.v, 8) {
                Some(Shortcut::Distances(..) | Shortcut::Bits(_)) => !it.is_negative,
                Some(Shortcut::Narrow(_, e)) => {
                    !it.is_negative && e == whole(1, true) && terms.len() == 1
                }
                _ => false,
            };
            size = if terms.iter().all(comes_in_halves) {
                8
            } else {
                size
            };
        }
        it.is_unsigned = !all.fits(size, false);
        let compares_unsigned = match it.how {
            Combine::Extreme(cc) => is_unsigned(cc) || (size < most && it.is_unsigned),
            _ => true,
        };
        it.element = whole(size, compares_unsigned);
    }
    /// How each total is kept.
    pub(super) fn choose_elements(
        plan: &'a mut Plan<'b>,
        f: &'a mut Func,
        patterns: &'a mut Patterns,
    ) {
        let mut s = Stage::new(plan, f, patterns, Size::ANY);
        for i in 0..s.plan.carried.len() {
            let Kind::Total(mut it) = s.plan.carried[i].kind else {
                continue;
            };
            let turns = s.m.f.known[s.plan.turns].hi.max(0);
            s.choose_element(&mut it, turns, 1);
            s.plan.carried[i].kind = Kind::Total(it);
        }
    }
}
