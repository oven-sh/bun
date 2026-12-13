//! A value of each turn in a lane.
use super::*;

/// The tokens of the operators, by the condition.
const COMPARISONS: [u8; 10] = [EQ, NE, LT, GE, LE, GT, LT, GE, LE, GT];
/// In place of a size, to which it is added.
const AS_MASK: u32 = 16;
const AS_OPPOSITE: u32 = 32;

fn token_for(op: u8) -> u8 {
    match op {
        ADD => PLUS,
        SUB => MINUS,
        MUL => STAR,
        DIV => SLASH,
        AND => AMP,
        OR => BAR,
        XOR => CARET,
        SHL => lex::SHL,
        _ => lex::SHR,
    }
}

impl Stage<'_, '_> {
    pub(super) fn varies(&self, v: V) -> bool {
        self.plan.varies(self.m.f, v)
    }
    pub(super) fn range_of(&self, v: V) -> Known {
        self.m.f.known[v]
    }
    fn size_of_type(&self, v: V) -> u32 {
        size_of(self.m.f.ty(v))
    }
    fn fits(&self, v: V, size: u32, is_unsigned: bool) -> bool {
        size >= self.size_of_type(v) || self.range_of(v).fits(size, is_unsigned)
    }
    /// The size in which both are what they are, and whether they are unsigned then.
    fn common_size(&mut self, a: V, b: V) -> (u32, bool) {
        let (least, most) = (
            self.natural_size(a).max(self.natural_size(b)),
            self.size_of_type(a),
        );
        for size in [1, 2, 4].into_iter().filter(|&it| it >= least && it < most) {
            for is_unsigned in [false, true] {
                if self.fits(a, size, is_unsigned) && self.fits(b, size, is_unsigned) {
                    return (size, is_unsigned);
                }
            }
        }
        (most, false)
    }
    /// That of the lanes from which it is made. Zero if any will do.
    pub(super) fn natural_size(&mut self, v: V) -> u32 {
        let d = *self.m.f.at(v);
        if !self.varies(v) || self.plan.steps(self.m.f, v, Faith::None).is_some() {
            return 0;
        } else if let Some(known) = self.natural.iter().find(|it| it.0 == v) {
            return known.1;
        }
        let size = match d.op {
            _ if d.ty > I64 => size_of(d.ty),
            _ if let Some((_, e)) = self.idiom(v, 0) => e.size,
            LOAD => size_of(d.x),
            PHI => self.range_of(v).least_size(),
            PARAM => self.natural_size_of_bundle(v),
            CMP if self.m.f.ty(d.a) > I64 => self.size_of_type(d.a),
            CMP => self.common_size(d.a, d.b).0,
            SELECT if let Some((_, x, y)) = self.m.f.as_extreme(v) => self.common_size(x, y).0,
            SELECT => self.natural_size(d.b).max(self.natural_size(d.c)),
            ADD | SUB | MUL | AND | OR | XOR => self.natural_size(d.a).max(self.natural_size(d.b)),
            SHL | NEG | NOT | EXT | SEXT | ZEXT | TRUNC => self.natural_size(d.a),
            SHR | SAR => self.natural_size(d.a).max(self.range_of(d.a).least_size()),
            BSWAP => size_of(d.x),
            F2I if d.x & FOR_32_BITS != 0 => 4,
            _ => 8,
        };
        let size = size.min(size_of(d.ty));
        self.natural.push((v, size));
        size
    }
    pub(super) fn each(
        &mut self,
        a: &[V],
        op: impl Fn(&mut dyn Registers, V) -> Option<V>,
    ) -> Option<Parts> {
        a.iter().map(|&it| op(self.r(), it)).collect()
    }
    pub(super) fn both(
        &mut self,
        a: &[V],
        b: &[V],
        op: impl Fn(&mut dyn Registers, V, V) -> Option<V>,
    ) -> Option<Parts> {
        a.iter().zip(b).map(|(&x, &y)| op(self.r(), x, y)).collect()
    }
    pub(super) fn computed_by(&mut self, op: u8, e: Element, a: &[V], b: &[V]) -> Option<Parts> {
        self.both(a, b, |r, x, y| r.compute(token_for(op), e, x, y))
            .or_else(|| no())
    }
    pub(super) fn shifted(&mut self, op: u8, e: Element, a: &[V], by: i64) -> Option<Parts> {
        if by == 0 {
            return Some(a.into());
        }
        let by = self.m.number(by);
        self.each(a, |r, it| r.shift_all(token_for(op), e, it, by))
    }
    pub(super) fn filled_with(&mut self, number: i64, size: u32) -> Parts {
        let ty = self.type_for(size);
        let part = self
            .r()
            .repeated(ty, &number.to_le_bytes()[..size as usize]);
        vec![part; self.count_of_parts(size) as usize]
    }
    pub(super) fn splat(&mut self, v: V, size: u32) -> V {
        let (ty, from) = (self.type_for(size), self.m.f.ty(v));
        if from > I64 {
            return self.r().splat(ty, from, v);
        }
        let v = self.m.same_bits(v, if size == 8 { I64 } else { I32 });
        self.r().splat(ty, whole(size, true).mt, v)
    }
    fn inverse(&mut self, a: &[V], size: u32) -> Option<Parts> {
        let all = self.filled_with(-1, size);
        self.computed_by(XOR, whole(size, true), a, &all)
    }
    fn remembered(&self, v: V, size: u32) -> Option<Parts> {
        let known = self.made.iter().find(|it| it.0 == [v, size]);
        known.map(|it| it.1.clone())
    }

    /// One has to be able to tell where such an address comes from.
    pub(super) fn leads_to_private_object(&self, v: V) -> bool {
        let (f, objects) = (&*self.m.f, self.plan.objects);
        f.ty(v) == I64 && objects.private_bit(f, objects.root(f, v)) != 0
    }
    /// The lowest bytes of the value, so many of them.
    pub(super) fn lanes_of(&mut self, v: V, size: u32) -> Option<Parts> {
        if let Some(known) = self.remembered(v, size) {
            return Some(known);
        } else if self.m.f.ty(v) > F64 || self.leads_to_private_object(v) {
            return no();
        }
        self.widest = self.widest.max(size);
        let weight_so_far = self.m.most_weight;
        if let Ok(at) = self.weights_of_bundles.binary_search_by_key(&v, |it| it.0) {
            self.m.most_weight = self.weights_of_bundles[at].1;
        }
        let parts = if !self.varies(v) {
            vec![self.splat(v, size); self.count_of_parts(size) as usize]
        } else if let Some(numbers) = self.numbers_in(v) {
            self.lanes_with(&numbers, size)
        } else if let Some(it) = self.plan.steps(self.m.f, v, Faith::None) {
            self.counter(it, size)
        } else if self.m.f.ty(v) > I64 {
            self.floats(v)?
        } else if let Some((it, e)) = self.idiom(v, size) {
            let (parts, range) = self.build_idiom(v, it, e)?;
            self.resized(parts, e.size, size, range)?
        } else {
            match self.size_to_compute(v, size) {
                same if same == size => self.integers(v, size)?,
                other => {
                    self.widest = self.widest.max(other);
                    let parts = match self.remembered(v, other) {
                        Some(known) => known,
                        None => self.integers(v, other)?,
                    };
                    self.made.push(([v, other], parts.clone()));
                    self.resized(parts, other, size, self.range_of(v))?
                }
            }
        };
        self.m.most_weight = weight_so_far;
        self.made.push(([v, size], parts.clone()));
        Some(parts)
    }
    fn size_to_compute(&mut self, v: V, wanted: u32) -> u32 {
        let (f, is_arm64) = (&*self.m.f, self.is_arm64());
        let d = *f.at(v);
        match d.op {
            LOAD if wanted > size_of(d.x) && !is_arm64 => wanted,
            AND if self.reads_without_sign(&d) => wanted.max(size_of(f.at(d.a).x)),
            SEXT | ZEXT
                if f.at(d.a).op == LOAD
                    && (d.op == SEXT || !matches!(f.at(d.a).x, I8 | I16))
                    && !is_arm64 =>
            {
                wanted
            }
            CMP | SHR | SAR | DIV..=UMOD | TRUNC | POPCNT | CLZ => wanted,
            F2I if wanted == 8 && d.ty == I64 => wanted,
            PARAM => self.size_to_gather(v, wanted),
            SHL if self.varies(d.b) && !is_arm64 => wanted.max(4),
            LOAD | PHI | ROL | ROR | BSWAP | BITCAST | F2I | F2U => self.natural_size(v),
            SELECT if let Some((_, x, y)) = f.as_extreme(v) => self.common_size(x, y).0,
            ADD | SUB | AND | OR | XOR | NEG | NOT | SHL
                if wanted <= 4
                    && self.lanes * wanted == 16
                    && !is_arm64
                    && self.is_as_cheap_in(v, wanted, 4) =>
            {
                wanted
            }
            _ => {
                let enough = self.natural_size(v).max(self.range_of(v).least_size());
                let [a, b] = match d.op {
                    ADD | SUB | AND | OR | XOR => [d.a, d.b].map(|it| self.natural_size(it)),
                    SELECT => {
                        let [test, a, b] = [d.a, d.b, d.c].map(|it| self.natural_size(it));
                        [a.min(b).max(test.min(a.max(b))); 2]
                    }
                    _ => [0; 2],
                };
                wanted.max(a.min(b)).min(enough)
            }
        }
    }
    /// As in smaller lanes, which take no fewer registers.
    fn is_as_cheap_in(&mut self, v: V, size: u32, depth: u32) -> bool {
        let d = *self.m.f.at(v);
        match d.op {
            LOAD => true,
            ADD | SUB | AND | OR | XOR if depth != 0 && self.varies(v) => {
                self.is_as_cheap_in(d.a, size, depth - 1)
                    && self.is_as_cheap_in(d.b, size, depth - 1)
            }
            NEG | NOT | SHL if depth != 0 && self.varies(v) => {
                self.is_as_cheap_in(d.a, size, depth - 1)
            }
            PARAM if let Some(all) = self.origins_of(v).filter(|_| depth != 0) => all
                .into_iter()
                .all(|it| self.is_as_cheap_in(it, size, depth - 1)),
            _ => matches!(self.natural_size(v), own if own == 0 || own >= size),
        }
    }
    fn reads_without_sign(&self, d: &Inst) -> bool {
        let (load, mask) = (self.m.f.at(d.a), self.m.f.constant(d.b));
        load.op == LOAD
            && !self.is_arm64()
            && matches!((load.x, mask), (I8, Some(0xff)) | (I16, Some(0xffff)))
    }
    pub(super) fn is_comparison(&self, v: V) -> bool {
        let d = self.m.f.at(v);
        self.varies(v) && (d.op == CMP || (d.op == ZEXT && self.m.f.at(d.a).op == CMP))
    }
    /// With the operands in this order.
    pub(super) fn sum_with(&mut self, op: u8, a: &[V], b: V, size: u32) -> Option<Parts> {
        let (d, e) = (*self.m.f.at(b), whole(size, true));
        if self.is_comparison(b) {
            let mask = self.mask(b, size)?;
            self.computed_by(ADD + SUB - op, e, a, &mask)
        } else if d.op == NEG && self.varies(b) {
            self.sum_with(ADD + SUB - op, a, d.a, size)
        } else {
            let b = self.lanes_of(b, size)?;
            self.computed_by(op, e, a, &b)
        }
    }
    fn integers(&mut self, v: V, size: u32) -> Option<Parts> {
        let (d, e) = (*self.m.f.at(v), whole(size, true));
        let all_bits = u64::MAX >> (64 - size * 8);
        match d.op {
            LOAD => self.load(v, size, matches!(d.x, U8 | U16)),
            SEXT | ZEXT if size == 8 => self.load(
                d.a,
                size,
                d.op == ZEXT || matches!(self.m.f.at(d.a).x, U8 | U16),
            ),
            SEXT | ZEXT | TRUNC => self.lanes_of(d.a, size),
            EXT if size <= size_of(d.x) => self.lanes_of(d.a, size),
            EXT => {
                let (a, by) = (self.lanes_of(d.a, size)?, (size - size_of(d.x)) as i64 * 8);
                let a = self.shifted(SHL, e, &a, by)?;
                self.shifted(SHR, whole(size, false), &a, by)
            }
            ADD | SUB
                if self.is_arm64()
                    && let Some(parts) = self.sum_on_arm64(&d, size)? =>
            {
                Some(parts)
            }
            ADD | SUB
                if !self.is_arm64()
                    && size == 4
                    && let Some(parts) = self.sum_on_x64(v)? =>
            {
                Some(parts)
            }
            ADD | SUB => {
                let (a, b) = if d.op == ADD && self.is_comparison(d.a) {
                    (d.b, d.a)
                } else {
                    (d.a, d.b)
                };
                let a = self.lanes_of(a, size)?;
                self.sum_with(d.op, &a, b, size)
            }
            NEG if self.is_comparison(d.a) => self.mask(d.a, size),
            NEG => {
                let (zero, a) = (self.filled_with(0, size), self.lanes_of(d.a, size)?);
                self.computed_by(SUB, e, &zero, &a)
            }
            NOT => {
                let a = self.lanes_of(d.a, size)?;
                self.inverse(&a, size)
            }
            AND if (self.m.f.constant(d.b)).is_some_and(|c| c as u64 & all_bits == all_bits) => {
                self.lanes_of(d.a, size)
            }
            AND if self.reads_without_sign(&d) => self.load(d.a, size, true),
            AND if let Some((not, other)) = [(d.a, d.b), (d.b, d.a)]
                .into_iter()
                .find(|it| self.m.f.at(it.0).op == NOT) =>
            {
                let (a, b) = (
                    self.lanes_of(self.m.f.at(not).a, size)?,
                    self.lanes_of(other, size)?,
                );
                self.both(&a, &b, |r, x, y| Some(r.cleared(y, x)))
            }
            AND | OR | XOR => {
                let (a, b) = (self.lanes_of(d.a, size)?, self.lanes_of(d.b, size)?);
                self.computed_by(d.op, e, &a, &b)
            }
            MUL => self.product(&d, size),
            SHL => {
                let a = self.lanes_of(d.a, size)?;
                self.shifted_by(&d, e, &a)
            }
            SHR | SAR => self.shifted_right(v, size),
            ROL | ROR => {
                let f = &mut *self.m.f;
                let (other, ops) = (
                    f.un(NEG, I32, 0, d.b),
                    if d.op == ROL { [SHL, SHR] } else { [SHR, SHL] },
                );
                let other = f.with_constant(AND, other, size as i64 * 8 - 1);
                let a = self.lanes_of(d.a, size)?;
                let x = self.shifted_by(&Inst { op: ops[0], ..d }, e, &a)?;
                let y = self.shifted_by(
                    &Inst {
                        op: ops[1],
                        b: other,
                        ..d
                    },
                    e,
                    &a,
                )?;
                self.computed_by(OR, e, &x, &y)
            }
            DIV..=UMOD if self.m.f.at(d.b).op == CONST => {
                let without = self.m.f.lowered(d).or_else(|| no())?;
                self.lanes_of(without, size)
            }
            DIV..=UMOD => {
                let without = self.by_way_of_floats(&d)?;
                self.lanes_of(without, size)
            }
            BSWAP => {
                let (a, count) = (
                    self.lanes_of(d.a, size)?,
                    self.bytes_in_part(size).max(16) as i32,
                );
                let order: Vec<i32> = (0..count).map(|i| i ^ (size as i32 - 1)).collect();
                self.each(&a, |r, it| match count {
                    16 => Some(r.shuffle_16_bytes(&[it], &order)),
                    _ => r.shuffle_wide(it, it, true, &order),
                })
            }
            CMP => {
                let (mask, one) = (self.mask(v, size)?, self.filled_with(1, size));
                self.computed_by(AND, e, &mask, &one)
            }
            SELECT => self.choice(v, size),
            BITCAST if self.size_of_type(d.a) == size => self.lanes_of(d.a, size),
            F2I => self.without_fraction(&d, size),
            POPCNT => {
                let from = self.size_of_type(d.a);
                let (mut counts, mut unit) = (self.bits_in_bytes(d.a)?, 1);
                while unit < from {
                    let ty = self.m.f.ty(counts[0]);
                    let (next, name, other) = match (unit, from) {
                        (_, 8) => (8, "psadbw", [0, 0]),
                        (1, _) => (2, "pmaddubsw", [1, 1]),
                        _ => (4, "pmaddwd", [1, 0]),
                    };
                    if self.is_arm64() {
                        let text = format!(
                            "=r uaddlp %0.{},%1.{}",
                            lanes(V128, unit * 2),
                            lanes(V128, unit)
                        );
                        counts = self.each(&counts, |r, it| Some(r.insn(V128, &text, &[it])))?;
                        unit *= 2;
                    } else {
                        let other = self.r().repeated(ty, &other);
                        counts = self.each(&counts, |r, it| Some(r.sse(name, false, it, other)))?;
                        unit = next;
                    }
                }
                self.resized(counts, from, size, Known::between(0, 64))
            }
            CLZ if self.is_arm64() && self.m.f.ty(d.a) == I32 => {
                let a = self.lanes_of(d.a, 4)?;
                let counts = self.each(&a, |r, it| Some(r.neon1("clz", 4, it)))?;
                self.resized(counts, 4, size, Known::between(0, 32))
            }
            PHI => self.former(v, size),
            PARAM => self.lanes_of_bundle(v, size),
            _ => no(),
        }
    }
    /// How many are set.
    pub(super) fn bits_in_bytes(&mut self, v: V) -> Option<Parts> {
        let a = self.lanes_of(v, self.size_of_type(v))?;
        if self.is_arm64() {
            return self.each(&a, |r, it| Some(r.neon1("cnt", 1, it)));
        }
        let (ty, by) = (self.m.f.ty(a[0]), self.m.number(4));
        let table = self.r().repeated(
            ty,
            &core::array::from_fn::<u8, 16, _>(|i| i.count_ones() as u8),
        );
        self.each(&a, |r, it| {
            let (low, high) = (
                r.repeated(ty, &[15]),
                r.shift_all(lex::SHR, whole(1, true), it, by)?,
            );
            let low = r.bitwise("and", it, low);
            let [low, high] = [low, high].map(|it| r.sse("pshufb", false, table, it));
            r.compute(PLUS, whole(1, true), low, high)
        })
    }
    fn without_fraction(&mut self, d: &Inst, size: u32) -> Option<Parts> {
        let (from, rounding) = (self.m.f.ty(d.a), d.x & ROUNDING);
        let mut a = self.lanes_of(d.a, size_of(from))?;
        if self.is_arm64() {
            let is_unsigned = size == 4 && d.ty == I64;
            let name = format!(
                "fcvt{}{}",
                b"zmp___na"[rounding as usize] as char,
                if is_unsigned { 'u' } else { 's' }
            );
            if from == F32 && size == 8 {
                a = self.converted_to_wider(&a, real(F32), real(F64))?;
            }
            let own = size.max(size_of(from));
            let a = self.each(&a, |r, it| Some(r.neon1(&name, own, it)))?;
            return self.resized(a, own, size, Known::nothing(I32));
        } else if size == 8 {
            let ty = self.type_for(size);
            if from == F32 {
                a = self.converted_to_wider(&a, real(F32), real(F64))?;
            }
            return self
                .each(&a, |r, it| {
                    r.convert(real(F64), whole(8, false), ty, it)
                        .filter(|_| rounding == 0)
                })
                .or_else(|| no());
        }
        let converted = |s: &mut Self, a: &[V]| {
            let name = format!(
                "cvt{}p{}2dq",
                if rounding == 0 { "t" } else { "" },
                if from == F32 { 's' } else { 'd' }
            );
            if from == F32 {
                return s.each(a, |r, it| Some(r.sse1(&name, r.type_of(it), it)));
            }
            let halves = s.each(a, |r, it| {
                Some(r.insn(
                    V128,
                    &format!(
                        "=r {}{name} %1,%0",
                        if r.type_of(it) == V256 { 'v' } else { '~' }
                    ),
                    &[it],
                ))
            })?;
            Some(s.joined(halves))
        };
        let small = converted(self, &a)?;
        if d.ty == I32 {
            return Some(small);
        }
        // What is too large comes out with nothing but the highest bit.
        let limit = self.m.f.number(from, 2147483648.0);
        let limit = self.lanes_of(limit, size_of(from))?;
        let less = self.computed_by(SUB, real(from), &a, &limit)?;
        let (large, is_large) = (
            converted(self, &less)?,
            self.shifted(SAR, whole(4, false), &small, 31)?,
        );
        let large = self.computed_by(AND, whole(4, true), &large, &is_large)?;
        self.computed_by(OR, whole(4, true), &small, &large)
    }
    /// They have enough digits for the quotient not to be rounded up to the next integer.
    fn by_way_of_floats(&mut self, d: &Inst) -> Option<V> {
        if self.m.f.keeps_off_floats {
            return no();
        }
        let (x, y, is_signed) = (
            self.range_of(d.a),
            self.range_of(d.b),
            matches!(d.op, DIV | MOD),
        );
        let are_within = |bits: u32| {
            [x, y]
                .iter()
                .all(|it| it.lo >= -(is_signed as i64) << bits && it.hi < 1 << bits)
        };
        if !are_within(31) || (d.ty == I64 && x.lo == least(I32) && y.lo < 0) {
            return no();
        }
        let (f, ty) = (&mut *self.m.f, if are_within(22) { F32 } else { F64 });
        let [a, b] = [d.a, d.b].map(|it| {
            if d.ty == I64 {
                f.un(TRUNC, I32, 0, it)
            } else {
                it
            }
        });
        let [x, y] = [a, b].map(|it| f.un(I2F, ty, 0, it));
        let quotient = f.bin(DIV, ty, x, y);
        let mut v = f.un(F2I, I32, 0, quotient);
        if matches!(d.op, MOD | UMOD) {
            let product = f.bin(MUL, I32, v, b);
            v = f.bin(SUB, I32, a, product);
        } else if f.is_arm64() && !f.known[b].excludes(0) {
            let zero = f.int(I32, 0);
            let is_allowed = f.cmp(C_NE, b, zero);
            v = f.select(is_allowed, v, zero);
        }
        Some(if d.ty == I64 {
            f.un(SEXT, I64, 0, v)
        } else {
            v
        })
    }
    /// Of 64 bits, with the same lower half.
    fn with_any_upper_half(&self, v: V) -> V {
        let (f, d) = (&*self.m.f, self.m.f.at(v));
        match d.op {
            SEXT | ZEXT if f.at(d.a).op == TRUNC && self.varies(v) => f.at(d.a).a,
            AND if f.constant(d.b) == Some(0xffff_ffff) => d.a,
            _ => v,
        }
    }
    fn product(&mut self, d: &Inst, size: u32) -> Option<Parts> {
        let (e, half) = (whole(size, true), size / 2);
        if let Some(numbers) = self.numbers_in(d.b).filter(|_| self.varies(d.b)) {
            let by = numbers[0].unsigned_abs();
            if by.is_power_of_two()
                && numbers.iter().all(|it| it.unsigned_abs() == by)
                && (by == 1 || size != 2)
            {
                let (a, by) = (
                    self.lanes_of(d.a, size)?,
                    self.m.f.int(I32, by.ilog2() as i64),
                );
                let a = self.shifted_by(&Inst::new(SHL, d.ty, 0, 0, by, 0), e, &a)?;
                return self.with_signs(&a, &numbers, e);
            }
        }
        let both_fit = |it: &Self, is_unsigned| {
            it.fits(d.a, half, is_unsigned) && it.fits(d.b, half, is_unsigned)
        };
        let kind = [true, false]
            .into_iter()
            .find(|&it| half != 0 && both_fit(self, it));
        if let (true, Some(is_unsigned)) = (self.is_arm64(), kind)
            && (size == 8 || self.natural_size(d.a).max(self.natural_size(d.b)) <= half)
        {
            let (a, b) = (self.lanes_of(d.a, half)?, self.lanes_of(d.b, half)?);
            return Some(self.widened_by(
                if is_unsigned { "umull" } else { "smull" },
                size,
                &a,
                &b,
            ));
        }
        if let (8, Some(is_unsigned), false) = (size, kind, self.is_arm64()) {
            let of = [d.a, d.b].map(|it| self.with_any_upper_half(it));
            let ([a, b], name) = (
                self.lanes_of_both(of, 8)?,
                if is_unsigned { "pmuludq" } else { "pmuldq" },
            );
            return self.both(&a, &b, |r, x, y| Some(r.sse(name, true, x, y)));
        }
        let a = self.lanes_of(d.a, size)?;
        let has_words = |it: &Self, v: V| it.range_of(v).fits(2, false);
        if size == 4 && !self.is_arm64() && has_words(self, d.a) && has_words(self, d.b) {
            // The upper halves of one of them are zero.
            let b = match self.range_of(d.a).lo >= 0 || self.range_of(d.b).lo >= 0 {
                true => d.b,
                false => self.m.f.with_constant(AND, d.b, 0xffff),
            };
            let b = self.lanes_of(b, size)?;
            return self.both(&a, &b, |r, x, y| Some(r.sse("pmaddwd", true, x, y)));
        }
        let is_slow = size == 8 || (size != 2 && !self.is_arm64());
        if let Some(c) = self.m.f.constant(d.b).filter(|&c| is_slow && c > 2) {
            let (high, low) = (c.ilog2(), c.trailing_zeros());
            let next = c.wrapping_add(1 << low);
            if c.count_ones() == 2 || (next > 0 && next.count_ones() == 1) {
                let (op, high) = if c.count_ones() == 2 {
                    (ADD, high)
                } else {
                    (SUB, high + 1)
                };
                let x = self.shifted(SHL, e, &a, high as i64)?;
                let y = if low == 0 {
                    a
                } else {
                    self.shifted(SHL, e, &a, low as i64)?
                };
                return self.computed_by(op, e, &x, &y);
            }
        }
        let b = self.lanes_of(d.b, size)?;
        self.computed_by(MUL, e, &a, &b)
    }
    /// By the second operand of the instruction.
    fn shifted_by(&mut self, d: &Inst, e: Element, a: &[V]) -> Option<Parts> {
        let (f, last) = (&mut *self.m.f, e.size as i64 * 8 - 1);
        let keeps_sign = d.op != SHL && !e.is_unsigned;
        let count = f.with_constant(AND, d.b, bits_of(d.ty) as i64 - 1);
        match f.constant(count) {
            Some(0) => Some(a.into()),
            Some(c) if c > last && !keeps_sign => Some(self.filled_with(0, e.size)),
            Some(c) => self.shifted(d.op, e, a, c.min(last)),
            None if !self.varies(count) && !self.is_arm64() => {
                if e.size == 1 || (e.size == 8 && keeps_sign) {
                    return self.each(a, |r, it| r.shift_all(token_for(d.op), e, it, count));
                }
                let name = if d.op == SHL {
                    "psll"
                } else if keeps_sign {
                    "psra"
                } else {
                    "psrl"
                };
                let (count, letter) = (self.r().with_zeros(V128, I32, count), letter_for(e.size));
                self.each(a, |r, it| {
                    Some(r.sse(&format!("{name}{letter}"), false, it, count))
                })
            }
            None => {
                let count = if e.size == 8 {
                    self.m.same_bits(count, I64)
                } else {
                    count
                };
                let counts = self.lanes_of(count, e.size)?;
                self.computed_by(d.op, e, a, &counts)
            }
        }
    }
    fn shifted_right(&mut self, v: V, wanted: u32) -> Option<Parts> {
        let d = *self.m.f.at(v);
        let (by, most) = (self.m.f.constant(d.b).map(|it| it as u32), size_of(d.ty));
        let has_room = |size: u32| by.is_some_and(|by| by + wanted * 8 <= size * 8);
        let mut least = wanted.min(self.natural_size(d.a));
        if !self.is_arm64() && by.is_none() {
            least = least.max(if self.varies(d.b) { 4 } else { 2 });
        }
        let range = self.range_of(d.a);
        for size in [1, 2, 4, 8].into_iter().filter(|&it| it >= least) {
            let rest = size * 8 - by.unwrap_or(0).min(size * 8);
            let (is_unsigned, result) = if range.fits(size, true) {
                (true, Known::between(0, range.hi >> by.unwrap_or(0)))
            } else if size == most && (d.op == SAR || !has_room(size) || size == 8) {
                (d.op == SHR, self.range_of(v))
            } else if has_room(size) && !range.fits(size, false) {
                (true, Known::between(0, (u64::MAX >> (64 - rest)) as i64))
            } else if range.fits(size, false) && (d.op == SAR || has_room(most)) {
                let by = by.unwrap_or(0);
                (
                    false,
                    Known::between(range.lo >> by, (range.hi >> by).max(0)),
                )
            } else {
                continue;
            };
            if let Some(by) =
                by.filter(|&it| self.is_arm64() && size > wanted && (1..=size * 4).contains(&it))
            {
                let (of, half) = self.without_rounding(d.a, by as i64);
                let a = self.lanes_of(of, size)?;
                let a = self.halved_on_arm64(
                    &a,
                    size,
                    if half != 0 { "rshrn" } else { "shrn" },
                    &format!(",#{by}"),
                );
                return self.resized(a, size / 2, wanted, result);
            }
            let a = self.lanes_of(d.a, size)?;
            let a = self.shifted_by(&d, whole(size, is_unsigned), &a)?;
            return self.resized(a, size, wanted, result);
        }
        no()
    }
    /// `order` is `LESS` or `GREATER`.
    pub(super) fn extremes(&mut self, order: u8, e: Element, a: &[V], b: &[V]) -> Option<Parts> {
        let (name, test) = match order {
            LESS => ("min", LT),
            _ => ("max", GT),
        };
        let (sign, letter) = (e.sign(), letter_for(e.size));
        self.both(a, b, |r, x, y| match r.arch() {
            _ if e.size == 8 => {
                let mask = r.compute(test, e, x, y)?;
                Some(r.blend(mask, x, y))
            }
            Arch::X64 => Some(r.sse(&format!("p{name}{sign}{letter}"), true, x, y)),
            Arch::Arm64 => Some(r.neon(&format!("{sign}{name}"), e.size, x, y)),
        })
    }
    /// What it is the absolute value of.
    pub(super) fn as_magnitude(&self, d: &Inst) -> Option<V> {
        let f = &*self.m.f;
        let test = f.at(d.a);
        let (negated, same) = match (test.x, f.constant(test.b * (test.op == CMP) as u32)?) {
            (C_LT, 0 | 1) => (d.b, d.c),
            (C_GT, -1 | 0) => (d.c, d.b),
            _ => return None,
        };
        let (x, y) = (f.at(same), f.at(negated));
        let is_opposite =
            (y.op == NEG && y.a == same) || ((x.op, y.op, x.a, x.b) == (SUB, SUB, y.b, y.a));
        (same == test.a && is_opposite).then_some(same)
    }
    fn choice(&mut self, v: V, size: u32) -> Option<Parts> {
        let d = *self.m.f.at(v);
        if let Some((cc, x, y)) = self.m.f.as_extreme(v) {
            let e = whole(size, is_unsigned(cc) || self.common_size(x, y).1);
            let (a, b) = (self.lanes_of(x, size)?, self.lanes_of(y, size)?);
            return self.extremes(orders_of(cc), e, &a, &b);
        }
        if let Some(x) = self.as_magnitude(&d) {
            let from = [1, 2, 4, 8]
                .into_iter()
                .find(|&it| it >= size && self.fits(x, it, false))?;
            if from < 8 || self.is_arm64() {
                let (a, letter) = (self.lanes_of(x, from)?, letter_for(from));
                let a = self.each(&a, |r, it| match r.arch() {
                    Arch::X64 => Some(r.sse1(&format!("pabs{letter}"), r.type_of(it), it)),
                    Arch::Arm64 => Some(r.neon1("abs", from, it)),
                })?;
                let (range, is_whole) = (self.range_of(x), from == size_of(d.ty));
                let range = if is_whole {
                    self.range_of(v)
                } else {
                    Known::between(0, range.hi.max(-range.lo))
                };
                return self.resized(a, from, size, range);
            }
        }
        let (mask, is_opposite) = self.mask_or_opposite(d.a, size)?;
        let (yes, no) = if is_opposite { (d.c, d.b) } else { (d.b, d.c) };
        let is_zero = |it: &mut Self, v: V| it.m.bytes_of_constant(v) == Some([0; 64]);
        if is_zero(self, no) {
            let yes = self.lanes_of(yes, size)?;
            return self.computed_by(AND, whole(size, true), &mask, &yes);
        } else if is_zero(self, yes) {
            let no = self.lanes_of(no, size)?;
            return self.both(&no, &mask, |r, x, y| Some(r.cleared(x, y)));
        }
        let (yes, no) = (self.lanes_of(yes, size)?, self.lanes_of(no, size)?);
        Some(
            (0..mask.len())
                .map(|i| self.r().blend(mask[i], yes[i], no[i]))
                .collect(),
        )
    }

    /// All bits are set where it is one.
    pub(super) fn mask(&mut self, c: V, size: u32) -> Option<Parts> {
        match self.mask_or_opposite(c, size)? {
            (mask, true) => self.inverse(&mask, size),
            (mask, false) => Some(mask),
        }
    }
    fn mask_or_opposite(&mut self, c: V, size: u32) -> Option<(Parts, bool)> {
        for (key, is_opposite) in [(AS_MASK, false), (AS_OPPOSITE, true)] {
            if let Some(known) = self.remembered(c, key + size) {
                return Some((known, is_opposite));
            }
        }
        let (mask, is_opposite) = self.new_mask(c, size)?;
        let key = if is_opposite { AS_OPPOSITE } else { AS_MASK };
        self.made.push(([c, key + size], mask.clone()));
        Some((mask, is_opposite))
    }
    fn new_mask(&mut self, c: V, size: u32) -> Option<(Parts, bool)> {
        let (is_arm64, f) = (self.is_arm64(), &mut *self.m.f);
        let d = *f.at(c);
        let are_truths = d.arity() == 2
            && d.ty <= I64
            && [d.a, d.b]
                .iter()
                .all(|&it| f.ty(it) <= I64 && f.known[it].is_truth());
        match d.op {
            _ if !self.plan.varies(f, c) => {
                let all = if f.known[c].is_truth() {
                    f.un(NEG, d.ty, 0, c)
                } else {
                    let (zero, all) = (f.int(d.ty, 0), f.int(d.ty, -1));
                    f.select(c, all, zero)
                };
                self.m.charge(all, 3);
                let f = &mut *self.m.f;
                let all = if size == 8 { f.widened(SEXT, all) } else { all };
                Some((self.lanes_of(all, size)?, false))
            }
            ZEXT => self.mask_or_opposite(d.a, size),
            CMP if are_truths && d.x == C_EQ && f.constant(d.b) == Some(0) => {
                let (mask, is_opposite) = self.mask_or_opposite(d.a, size)?;
                Some((mask, !is_opposite))
            }
            AND | OR | XOR if are_truths => {
                let [x, y] = [
                    self.mask_or_opposite(d.a, size)?,
                    self.mask_or_opposite(d.b, size)?,
                ];
                let e = whole(size, true);
                match (d.op, x.1, y.1) {
                    (XOR, ..) => Some((self.computed_by(XOR, e, &x.0, &y.0)?, x.1 != y.1)),
                    (_, false, false) => Some((self.computed_by(d.op, e, &x.0, &y.0)?, false)),
                    (_, true, true) => {
                        Some((self.computed_by(AND + OR - d.op, e, &x.0, &y.0)?, true))
                    }
                    _ => {
                        let (kept, cleared) = if x.1 == (d.op == OR) {
                            (x.0, y.0)
                        } else {
                            (y.0, x.0)
                        };
                        Some((
                            self.both(&kept, &cleared, |r, x, y| Some(r.cleared(x, y)))?,
                            d.op == OR,
                        ))
                    }
                }
            }
            CMP if f.ty(d.a) > I64 => {
                let is_opposite = match d.x & 15 {
                    C_NE => is_arm64,
                    C_UNORD => true,
                    _ => false,
                };
                let plain = self.m.f.cmp((d.x & 15) ^ is_opposite as u8, d.a, d.b);
                Some((
                    self.compared(plain, size)?,
                    is_opposite != (d.x & C_NEG != 0),
                ))
            }
            CMP => {
                let (common, are_unsigned) = self.common_size(d.a, d.b);
                let takes_equal = !is_arm64 && common < 8 && (are_unsigned || is_unsigned(d.x));
                let is_opposite = match d.x {
                    C_EQ | C_NE => d.x == C_NE,
                    _ => !is_arm64 && (orders_of(d.x) & EQUAL != 0) != takes_equal,
                };
                let plain = Inst {
                    x: d.x ^ is_opposite as u8,
                    ..d
                };
                let plain = self.m.f.intern(plain);
                Some((self.compared(plain, size)?, is_opposite))
            }
            _ => {
                let from = size.min(size_of(d.ty));
                let (zero, a) = (self.filled_with(0, from), self.lanes_of(c, from)?);
                let mask =
                    self.both(&a, &zero, |r, x, y| r.compute(EQ, whole(from, false), x, y))?;
                Some((self.resized(mask, from, size, Known::between(-1, 0))?, true))
            }
        }
    }
    fn compared(&mut self, c: V, size: u32) -> Option<Parts> {
        if let Some(known) = self.remembered(c, AS_MASK + size) {
            return Some(known);
        }
        let d = *self.m.f.at(c);
        let e = match self.m.f.ty(d.a) {
            _ if d.op != CMP => return self.mask(c, size),
            ..=I64 => {
                let (common, are_unsigned) = self.common_size(d.a, d.b);
                whole(common, are_unsigned || is_unsigned(d.x))
            }
            ty => real(ty),
        };
        let mask = if e.size != size {
            let mask = self.compared(c, e.size)?;
            self.resized(mask, e.size, size, Known::between(-1, 0))?
        } else {
            let (a, b) = (self.lanes_of(d.a, size)?, self.lanes_of(d.b, size)?);
            match d.x {
                C_ORD => {
                    let x = self.each(&a, |r, it| r.compute(EQ, e, it, it))?;
                    let y = self.each(&b, |r, it| r.compute(EQ, e, it, it))?;
                    if a == b {
                        x
                    } else {
                        self.computed_by(AND, e, &x, &y)?
                    }
                }
                cc => self.both(&a, &b, |r, x, y| {
                    r.compute(COMPARISONS[cc as usize], e, x, y)
                })?,
            }
        };
        self.made.push(([c, AS_MASK + size], mask.clone()));
        Some(mask)
    }

    fn floats(&mut self, v: V) -> Option<Parts> {
        let d = *self.m.f.at(v);
        let (e, ty) = (real(d.ty), self.type_for(size_of(d.ty)));
        let letter = if d.ty == F32 { 's' } else { 'd' };
        match d.op {
            LOAD => self.load(v, e.size, false),
            PHI => self.former(v, e.size),
            PARAM => self.lanes_of_bundle(v, e.size),
            MUL if let Some((of, signs)) = self.as_signed(v) => {
                let a = self.lanes_of(of, e.size)?;
                self.with_signs(&a, &signs, e)
            }
            ADD if let Some((of, signs)) = self.as_signed(d.b) => {
                let (a, b) = (self.lanes_of(d.a, e.size)?, self.lanes_of(of, e.size)?);
                if self.is_arm64() {
                    let (by, text) = (
                        self.lanes_of(self.m.f.at(d.b).b, e.size)?,
                        format!("=trr fmla %0.{0},%2.{0},%3.{0}", lanes(V128, e.size)),
                    );
                    return Some(
                        (0..a.len())
                            .map(|i| self.m.insn(V128, &text, &[a[i], b[i], by[i]]))
                            .collect(),
                    );
                } else if (signs.iter().zip(0..)).all(|(&it, i)| (it < 0) == (i % 2 == 0)) {
                    return self.both(&a, &b, |r, x, y| {
                        Some(r.sse(&format!("addsubp{letter}"), false, x, y))
                    });
                }
                let b = self.with_signs(&b, &signs, e)?;
                self.computed_by(ADD, e, &a, &b)
            }
            SELECT => self.choice(v, e.size),
            BITCAST if self.size_of_type(d.a) == e.size => self.lanes_of(d.a, e.size),
            // The rest of the register would be divided as well, which may trap.
            DIV if self.bytes_in_part(e.size) < 16 => no(),
            ADD..=DIV => {
                let (a, b) = (self.lanes_of(d.a, e.size)?, self.lanes_of(d.b, e.size)?);
                self.computed_by(d.op, e, &a, &b)
            }
            FMIN | FMAX => {
                let (a, b) = (self.lanes_of(d.a, e.size)?, self.lanes_of(d.b, e.size)?);
                let name = if d.op == FMIN { "min" } else { "max" };
                self.both(&a, &b, |r, x, y| match r.arch() {
                    Arch::X64 => Some(r.sse(&format!("{name}p{letter}"), false, x, y)),
                    Arch::Arm64 => Some(r.neon(&format!("f{name}nm"), e.size, x, y)),
                })
            }
            NEG | FABS | SQRT => {
                let (a, rest) = (
                    self.lanes_of(d.a, e.size)?,
                    self.filled_with(!(1 << (e.size * 8 - 1)), e.size)[0],
                );
                self.each(&a, |r, it| {
                    Some(match (d.op, r.arch()) {
                        (NEG, _) => r.negative_of(e, it),
                        (FABS, Arch::X64) => r.sse("andps", true, it, rest),
                        (FABS, _) => r.neon1("fabs", e.size, it),
                        (_, Arch::X64) => r.sse1(&format!("sqrtp{letter}"), ty, it),
                        _ => r.neon1("fsqrt", e.size, it),
                    })
                })
            }
            ROUND => {
                let (a, is_arm64) = (self.lanes_of(d.a, e.size)?, self.is_arm64());
                self.each(&a, |r, it| match is_arm64 {
                    true => Some(r.neon1(
                        &format!("frint{}", b"_mpzxina"[d.x as usize] as char),
                        e.size,
                        it,
                    )),
                    false => Some(r.sse1(
                        &format!("roundp{letter} ${},", ROUNDING_ON_X64[d.x as usize]),
                        ty,
                        it,
                    )),
                })
            }
            INSN if d.a & OF_OPTIMIZER == 0
                && self.plan.world.link.patterns.at(d.a).effects
                    == MEANS_FUNCTION | 9 << SHIFT_OF_SIZE =>
            {
                let all = (d.b..d.b + d.c)
                    .map(|at| self.lanes_of(self.m.f.extra[at], e.size))
                    .collect::<Option<Vec<Parts>>>()?;
                let (text, order) = match self.is_arm64() {
                    true => (
                        format!("=trr fmla %0.{0},%2.{0},%3.{0}", lanes(V128, e.size)),
                        [2, 0, 1],
                    ),
                    false => (format!("=tro vfmadd213p{letter} %3,%2,%0"), [0, 1, 2]),
                };
                Some(
                    (0..all[0].len())
                        .map(|i| self.m.insn(ty, &text, &order.map(|it| all[it][i])))
                        .collect(),
                )
            }
            F2F => {
                let from = self.m.f.ty(d.a);
                let a = self.lanes_of(d.a, size_of(from))?;
                match from {
                    F32 => self.converted_to_wider(&a, real(from), e),
                    _ => self.converted_to_narrower(&a, e),
                }
            }
            I2F | U2F => {
                let range = self.range_of(d.a);
                let is_unsigned = d.op == U2F || !range.fits(4, false);
                if is_unsigned
                    && !self.is_arm64()
                    && (range.fits(4, true) || self.m.f.ty(d.a) == I32)
                {
                    let f = &mut *self.m.f;
                    let low = if f.ty(d.a) == I64 {
                        f.un(TRUNC, I32, 0, d.a)
                    } else {
                        d.a
                    };
                    // In two parts, each of which is exact.
                    let (high, low) = if d.ty == F32 {
                        let (high, low) =
                            (f.shift(SHR, low, 16), f.with_constant(AND, low, 0xffff));
                        let (high, unit) = (f.un(I2F, F32, 0, high), f.number(F32, 65536.0));
                        (f.bin(MUL, F32, high, unit), low)
                    } else {
                        (
                            f.number(F64, 2147483648.0),
                            f.with_constant(XOR, low, least(I32)),
                        )
                    };
                    let low = f.un(I2F, d.ty, 0, low);
                    let sum = f.bin(ADD, d.ty, low, high);
                    return self.lanes_of(sum, e.size);
                } else if d.ty == F64 && (self.is_arm64() || !range.fits(4, false)) {
                    let wide = self.m.f.widened(if d.op == I2F { SEXT } else { ZEXT }, d.a);
                    let a = self.lanes_of(wide, 8)?;
                    return self
                        .each(&a, |r, it| r.convert(whole(8, d.op == U2F), e, ty, it))
                        .or_else(|| no());
                } else if !self.fits(d.a, 4, is_unsigned) {
                    return no();
                }
                let (a, from) = (self.lanes_of(d.a, 4)?, whole(4, is_unsigned));
                match d.ty {
                    F32 => self
                        .each(&a, |r, it| r.convert(from, e, ty, it))
                        .or_else(|| no()),
                    _ => self.converted_to_wider(&a, from, e),
                }
            }
            _ => no(),
        }
    }
}
