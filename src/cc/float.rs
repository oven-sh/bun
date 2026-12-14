//! Floating constants, and the arithmetic of `long double`, which the host need not have.
use core::cmp::Ordering;

#[derive(Copy, Clone, PartialEq, Eq)]
pub(crate) struct Format {
    /// With the leading one.
    precision: u32,
    bias: i32,
}
impl Format {
    const HALF: Format = Format {
        precision: 11,
        bias: 15,
    };
    const BRAIN: Format = Format {
        precision: 8,
        bias: 127,
    };
    const SINGLE: Format = Format {
        precision: 24,
        bias: 127,
    };
    const DOUBLE: Format = Format {
        precision: 53,
        bias: 1023,
    };
    /// Of the x87, which keeps the leading one in memory.
    pub(crate) const EXTENDED: Format = Format {
        precision: 64,
        bias: 16383,
    };
    pub(crate) const QUADRUPLE: Format = Format {
        precision: 113,
        bias: 16383,
    };
    fn one(self) -> u128 {
        1 << (self.precision - 1)
    }
}

/// `mantissa * 2^exponent`. The lowest bit also stands for all that has been cut off.
#[derive(Copy, Clone)]
struct Exact {
    mantissa: u128,
    exponent: i32,
}

impl Exact {
    /// To nearest, ties to even. Returns the biased exponent and the mantissa with its leading one.
    fn round(self, format: Format) -> (u32, u128) {
        if self.mantissa == 0 {
            return (0, 0);
        }
        let zeros = self.mantissa.leading_zeros();
        let (mantissa, mut biased) = (
            self.mantissa << zeros,
            self.exponent - zeros as i32 + 127 + format.bias,
        );
        let cut = 128 - format.precision + (1 - biased).clamp(0, 128) as u32;
        biased = biased.max(1);
        if cut > 128 {
            return (0, 0);
        }
        let mut kept = mantissa.checked_shr(cut).unwrap_or(0);
        let (rest, half) = (mantissa << (128 - cut), 1 << 127);
        kept += (rest > half || (rest == half && kept & 1 != 0)) as u128;
        if kept >> format.precision != 0 {
            kept >>= 1;
            biased += 1;
        }
        if biased > 2 * format.bias {
            return (2 * format.bias as u32 + 1, format.one());
        }
        let is_normal = kept >> (format.precision - 1) != 0;
        (if is_normal { biased as u32 } else { 0 }, kept)
    }

    /// Without the sign.
    fn ieee(self, format: Format) -> u64 {
        let (biased, mantissa) = self.round(format);
        (biased as u64) << (format.precision - 1) | (mantissa & (format.one() - 1)) as u64
    }
}

pub extern "C" fn float_from_half(bits: u16) -> f32 {
    let (sign, rest) = ((bits as u32 & 0x8000) << 16, bits as u32 & 0x7fff);
    f32::from_bits(
        sign | match rest {
            ..0x400 => (rest as f32 / (1 << 24) as f32).to_bits(),
            0x400..0x7c00 => (rest << 13) + (112 << 23),
            0x7c00 => 0x7f80_0000,
            _ => rest << 13 | 0x7fc0_0000,
        },
    )
}

pub extern "C" fn half_from_double(value: f64, is_brain: bool) -> u32 {
    LongDouble::from_f64(Format::EXTENDED, value).to_half(is_brain) as u32
}

/// In the format of this machine.
pub extern "C" fn half_from_long_double(bytes: &[u8; 16], is_brain: bool) -> u32 {
    let format = match cfg!(target_arch = "x86_64") {
        true => Format::EXTENDED,
        false => Format::QUADRUPLE,
    };
    LongDouble::from_bytes(format, *bytes).to_half(is_brain) as u32
}

#[derive(Copy, Clone, PartialEq, Eq)]
pub(crate) struct LongDouble {
    format: Format,
    /// With the leading one.
    mantissa: u128,
    /// With the sign.
    top: u16,
}

impl LongDouble {
    pub(crate) fn from_bytes(format: Format, bytes: [u8; 16]) -> LongDouble {
        let bits = u128::from_le_bytes(bytes);
        let (mantissa, top) = if format == Format::EXTENDED {
            (bits as u64 as u128, (bits >> 64) as u16)
        } else {
            let top = (bits >> 112) as u16;
            let one = if top << 1 != 0 { format.one() } else { 0 };
            (bits & (format.one() - 1) | one, top)
        };
        LongDouble {
            format,
            mantissa,
            top,
        }
    }
    pub(crate) fn to_bytes(self) -> [u8; 16] {
        let top = self.top as u128;
        u128::to_le_bytes(if self.format == Format::EXTENDED {
            top << 64 | self.mantissa
        } else {
            top << 112 | self.mantissa & (self.format.one() - 1)
        })
    }
    fn new(format: Format, is_negative: bool, value: Exact) -> LongDouble {
        let (biased, mantissa) = value.round(format);
        LongDouble {
            format,
            mantissa,
            top: biased as u16 | (is_negative as u16) << 15,
        }
    }
    fn infinity(format: Format, is_negative: bool) -> LongDouble {
        LongDouble {
            format,
            mantissa: format.one(),
            top: 0x7fff | (is_negative as u16) << 15,
        }
    }
    fn default_nan(format: Format) -> LongDouble {
        LongDouble::infinity(format, format == Format::EXTENDED).quiet()
    }
    pub(crate) fn smallest_normal(format: Format) -> LongDouble {
        LongDouble {
            format,
            mantissa: format.one(),
            top: 1,
        }
    }
    pub(crate) fn from_integer(format: Format, is_negative: bool, magnitude: u128) -> LongDouble {
        let value = Exact {
            mantissa: magnitude,
            exponent: 0,
        };
        LongDouble::new(format, is_negative, value)
    }
    pub(crate) fn from_f64(format: Format, value: f64) -> LongDouble {
        let bits = value.to_bits();
        let (biased, fraction) = ((bits >> 52) as i32 & 0x7ff, bits & ((1 << 52) - 1));
        if biased == 0x7ff {
            let mut result = LongDouble::infinity(format, value.is_sign_negative());
            result.mantissa |= (fraction as u128) << (format.precision - 53);
            return if fraction != 0 {
                result.quiet()
            } else {
                result
            };
        }
        let magnitude = Exact {
            mantissa: (fraction | ((biased != 0) as u64) << 52) as u128,
            exponent: biased.max(1) - Format::DOUBLE.bias - 52,
        };
        LongDouble::new(format, value.is_sign_negative(), magnitude)
    }
    pub(crate) fn in_format(self, format: Format) -> LongDouble {
        if self.is_finite() {
            return LongDouble::new(format, self.is_negative(), self.exact());
        }
        let mantissa = self.mantissa << (128 - self.format.precision) >> (128 - format.precision);
        let it = LongDouble {
            format,
            mantissa,
            ..self
        };
        if self.is_nan() { it.quiet() } else { it }
    }
    fn is_negative(self) -> bool {
        self.top >> 15 != 0
    }
    fn is_finite(self) -> bool {
        self.top & 0x7fff != 0x7fff
    }
    pub(crate) fn is_nan(self) -> bool {
        !self.is_finite() && self.mantissa & (self.format.one() - 1) != 0
    }
    fn quiet(self) -> LongDouble {
        LongDouble {
            mantissa: self.mantissa | self.format.one() >> 1,
            ..self
        }
    }
    fn exact(self) -> Exact {
        let (biased, format) = (self.top as i32 & 0x7fff, self.format);
        Exact {
            mantissa: self.mantissa,
            exponent: biased.max(1) - format.bias - (format.precision as i32 - 1),
        }
    }
    fn narrow(self, format: Format) -> u64 {
        if self.is_finite() {
            return self.exact().ieee(format);
        }
        let (fraction, cut) = (
            format.precision - 1,
            self.format.precision - format.precision,
        );
        (2 * format.bias as u64 + 1) << fraction
            | (self.mantissa >> cut & (format.one() - 1)) as u64
            | (self.is_nan() as u64) << (fraction - 1)
    }
    pub(crate) fn to_f64(self) -> f64 {
        f64::from_bits(self.narrow(Format::DOUBLE) | (self.is_negative() as u64) << 63)
    }
    pub(crate) fn to_f32(self) -> f32 {
        f32::from_bits(self.narrow(Format::SINGLE) as u32 | (self.is_negative() as u32) << 31)
    }
    pub(crate) fn to_half(self, is_brain: bool) -> u16 {
        let format = if is_brain {
            Format::BRAIN
        } else {
            Format::HALF
        };
        self.narrow(format) as u16 | self.top & 0x8000
    }
    /// Towards zero, and no further from it than so many bits go.
    pub(crate) fn to_integer(self, bits: u32) -> i128 {
        let Exact { mantissa, exponent } = self.exact();
        let magnitude = match exponent {
            ..0 => mantissa.unbounded_shr(exponent.unsigned_abs()),
            _ => mantissa.saturating_mul(1 << exponent.min(127)),
        };
        let magnitude = magnitude.min(u128::MAX >> (128 - bits)) as i128;
        if self.is_negative() {
            magnitude.wrapping_neg()
        } else {
            magnitude
        }
    }
    pub(crate) fn without_fraction(self) -> LongDouble {
        let Exact { mantissa, exponent } = self.exact();
        if exponent >= 0 || !self.is_finite() {
            return self;
        }
        let mantissa = mantissa.unbounded_shr(exponent.unsigned_abs());
        LongDouble::from_integer(self.format, self.is_negative(), mantissa)
    }
    pub(crate) fn floor(self) -> LongDouble {
        let whole = self.without_fraction();
        match whole.compare(self) {
            Some(Ordering::Greater) => whole.sub(LongDouble::from_integer(self.format, false, 1)),
            _ => whole,
        }
    }
    /// Halfway it is the even one, or else the one that is further from zero.
    pub(crate) fn nearest_integer(self, prefers_even: bool) -> LongDouble {
        let one = LongDouble::from_integer(self.format, false, 1);
        let below = self.abs().without_fraction();
        let goes_up = match self.abs().sub(below).compare(one.scaled(-1)) {
            Some(Ordering::Equal) => !prefers_even || below.to_integer(128) & 1 != 0,
            order => order == Some(Ordering::Greater),
        };
        if goes_up { below.add(one) } else { below }.with_sign_of(self)
    }
    pub(crate) fn with_sign_of(self, other: LongDouble) -> LongDouble {
        LongDouble {
            top: self.top & 0x7fff | other.top & 0x8000,
            ..self
        }
    }
    /// Of a number that has one.
    pub(crate) fn square_root(self) -> Option<LongDouble> {
        const BITS: i32 = 120;
        if self.mantissa == 0 && self.is_finite() {
            return Some(self);
        } else if self.is_negative() || !self.is_finite() {
            return None;
        }
        let Exact { mantissa, exponent } = self.exact();
        let zeros = mantissa.leading_zeros().min(126) as i32;
        let shift = zeros - (exponent - zeros).rem_euclid(2);
        let (mut digits, mut root, mut rest) = (mantissa << shift, 0u128, 0u128);
        for _ in 0..BITS {
            rest = rest << 2 | digits >> 126;
            digits <<= 2;
            let trial = root << 2 | 1;
            let fits = rest >= trial;
            rest -= fits as u128 * trial;
            root = root << 1 | fits as u128;
        }
        let value = Exact {
            mantissa: root << 1 | (rest != 0) as u128,
            exponent: (exponent - shift) / 2 + 64 - BITS - 1,
        };
        Some(LongDouble::new(self.format, false, value))
    }
    pub(crate) fn scaled(self, by: i32) -> LongDouble {
        let Exact { mantissa, exponent } = self.exact();
        let exponent = exponent + by;
        match self.is_finite() {
            true => LongDouble::new(
                self.format,
                self.is_negative(),
                Exact { mantissa, exponent },
            ),
            false => self,
        }
    }
    fn is_infinite(self) -> bool {
        !self.is_finite() && !self.is_nan()
    }
    /// One if it is infinite, or else zero.
    fn boxed(self) -> LongDouble {
        LongDouble::from_integer(self.format, self.is_negative(), self.is_infinite() as u128)
    }
    /// Of `a + bi` and `c + di`. What is infinite stays so.
    pub(crate) fn complex_product(mut v: [LongDouble; 4]) -> [LongDouble; 2] {
        let plain =
            |[a, b, c, d]: [LongDouble; 4]| [a.mul(c).sub(b.mul(d)), a.mul(d).add(b.mul(c))];
        let [a, b, c, d] = v;
        let overflows = [a.mul(c), b.mul(d), a.mul(d), b.mul(c)].map(LongDouble::is_infinite);
        let are_infinite = [[a, b], [c, d]].map(|it| it[0].is_infinite() || it[1].is_infinite());
        if !plain(v).iter().all(|it| it.is_nan())
            || (overflows, are_infinite) == ([false; 4], [false; 2])
        {
            return plain(v);
        }
        for (i, it) in v.iter_mut().enumerate() {
            if are_infinite[i / 2] || it.is_nan() {
                *it = it.boxed();
            }
        }
        plain(v).map(|it| it.mul(LongDouble::infinity(it.format, false)))
    }
    pub(crate) fn complex_quotient([a, b, c, d]: [LongDouble; 4]) -> [LongDouble; 2] {
        let above =
            |[a, b, c, d]: [LongDouble; 4]| [a.mul(c).add(b.mul(d)), b.mul(c).sub(a.mul(d))];
        let order = |x: LongDouble, y: LongDouble| {
            (x.top & 0x7fff).max(y.top & 0x7fff) as i32 - x.format.bias
        };
        let (up, down) = (order(a, b), order(c, d));
        let near_one = [
            a.scaled(-up),
            b.scaled(-up),
            c.scaled(-down),
            d.scaled(-down),
        ];
        let below = near_one[2]
            .mul(near_one[2])
            .add(near_one[3].mul(near_one[3]));
        let result = above(near_one).map(|it| it.div(below).scaled(up - down));
        let infinity = LongDouble::infinity(a.format, false);
        if !result.iter().all(|it| it.is_nan()) {
            result
        } else if c.mantissa | d.mantissa == 0 {
            [a, b].map(|it| it.mul(LongDouble::infinity(a.format, c.is_negative())))
        } else if (a.is_infinite() || b.is_infinite()) && c.is_finite() && d.is_finite() {
            above([a.boxed(), b.boxed(), c, d]).map(|it| it.mul(infinity))
        } else if (c.is_infinite() || d.is_infinite()) && a.is_finite() && b.is_finite() {
            let zero = LongDouble::from_integer(a.format, false, 0);
            above([near_one[0], near_one[1], c.boxed(), d.boxed()]).map(|it| it.mul(zero))
        } else {
            result
        }
    }
    pub(crate) fn compare(self, other: LongDouble) -> Option<Ordering> {
        let ordered = |x: LongDouble| {
            let magnitude =
                ((x.top & 0x7fff) as i128) << 112 | (x.mantissa & ((1 << 112) - 1)) as i128;
            if x.is_negative() {
                -magnitude
            } else {
                magnitude
            }
        };
        (!self.is_nan() && !other.is_nan()).then(|| ordered(self).cmp(&ordered(other)))
    }
    pub(crate) fn format(self) -> Format {
        self.format
    }
    fn nan_of(self, other: LongDouble) -> Option<LongDouble> {
        match (self.is_nan(), other.is_nan()) {
            (false, false) => None,
            (true, true)
                if self.format == Format::EXTENDED
                    && (other.mantissa, self.top) > (self.mantissa, other.top) =>
            {
                Some(other.quiet())
            }
            (true, _) => Some(self.quiet()),
            (false, true) => Some(other.quiet()),
        }
    }
    pub(crate) fn neg(self) -> LongDouble {
        LongDouble {
            top: self.top ^ 0x8000,
            ..self
        }
    }
    pub(crate) fn abs(self) -> LongDouble {
        LongDouble {
            top: self.top & 0x7fff,
            ..self
        }
    }
    pub(crate) fn sub(self, other: LongDouble) -> LongDouble {
        self.nan_of(other).unwrap_or_else(|| self.add(other.neg()))
    }
    pub(crate) fn add(self, other: LongDouble) -> LongDouble {
        if let Some(nan) = self.nan_of(other) {
            return nan;
        }
        match (self.is_finite(), other.is_finite()) {
            (false, false) if self.top != other.top => return LongDouble::default_nan(self.format),
            (false, _) => return self,
            (_, false) => return other,
            _ => {}
        }
        let magnitude = |x: LongDouble| (x.top & 0x7fff, x.mantissa);
        let (large, small) = if magnitude(self) >= magnitude(other) {
            (self, other)
        } else {
            (other, self)
        };
        let (a, b, room) = (large.exact(), small.exact(), 127 - self.format.precision);
        let shift = (a.exponent - b.exponent).min(127) as u32;
        let (x, y) = (a.mantissa << room, b.mantissa << room);
        let y = y >> shift | (y >> shift << shift != y) as u128;
        let adds = large.is_negative() == small.is_negative();
        let sum = Exact {
            mantissa: if adds { x + y } else { x - y },
            exponent: a.exponent - room as i32,
        };
        let is_negative = large.is_negative() && (adds || sum.mantissa != 0);
        LongDouble::new(self.format, is_negative, sum)
    }
    pub(crate) fn mul(self, other: LongDouble) -> LongDouble {
        let (format, is_negative) = (self.format, self.is_negative() != other.is_negative());
        if let Some(nan) = self.nan_of(other) {
            return nan;
        }
        if !self.is_finite() || !other.is_finite() {
            return if self.mantissa == 0 || other.mantissa == 0 {
                LongDouble::default_nan(format)
            } else {
                LongDouble::infinity(format, is_negative)
            };
        }
        let (a, b) = (self.exact(), other.exact());
        let (low, high) = a.mantissa.carrying_mul(b.mantissa, 0);
        let cut = 128 - high.leading_zeros();
        let (kept, rest) = (low.unbounded_shr(cut), low.unbounded_shl(128 - cut));
        let product = Exact {
            mantissa: high.unbounded_shl(128 - cut) | kept | (rest != 0) as u128,
            exponent: a.exponent + b.exponent + cut as i32,
        };
        LongDouble::new(format, is_negative, product)
    }
    pub(crate) fn exact_product(self, other: LongDouble) -> Option<LongDouble> {
        let digits =
            |it: LongDouble| (it.mantissa.unbounded_shr(it.mantissa.trailing_zeros())).bit_width();
        let (it, is_zero) = (self.mul(other), self.mantissa == 0 || other.mantissa == 0);
        let fits = digits(self) + digits(other) <= self.format.precision && it.top << 1 != 0;
        (it.is_finite() && (fits || is_zero)).then_some(it)
    }
    pub(crate) fn div(self, other: LongDouble) -> LongDouble {
        const BITS: i32 = 120;
        let (format, is_negative) = (self.format, self.is_negative() != other.is_negative());
        if let Some(nan) = self.nan_of(other) {
            return nan;
        }
        match (self.is_finite(), other.is_finite()) {
            (false, false) => return LongDouble::default_nan(format),
            (false, true) => return LongDouble::infinity(format, is_negative),
            (true, false) => return LongDouble::from_integer(format, is_negative, 0),
            (true, true) if other.mantissa != 0 => {}
            (true, true) if self.mantissa == 0 => return LongDouble::default_nan(format),
            (true, true) => return LongDouble::infinity(format, is_negative),
        }
        let normal = |x: Exact| {
            let by = (x.mantissa | 1).leading_zeros() - 2;
            (x.mantissa << by, x.exponent - by as i32)
        };
        let ((mut rest, above), (divisor, below)) = (normal(self.exact()), normal(other.exact()));
        let mut mantissa = 0;
        for _ in 0..BITS {
            let goes = rest >= divisor;
            mantissa = mantissa << 1 | goes as u128;
            rest = (rest - if goes { divisor } else { 0 }) << 1;
        }
        let quotient = Exact {
            mantissa: mantissa << 1 | (rest != 0) as u128,
            exponent: above - below - BITS,
        };
        LongDouble::new(format, is_negative, quotient)
    }
}

/// The least significant word first.
struct Natural(Vec<u32>);

impl Natural {
    fn times_plus(&mut self, factor: u32, mut carry: u32) {
        for word in &mut self.0 {
            let wide = *word as u64 * factor as u64 + carry as u64;
            (*word, carry) = (wide as u32, (wide >> 32) as u32);
        }
        if carry != 0 {
            self.0.push(carry);
        }
    }
    fn bits(&self) -> i32 {
        self.0.last().map_or(0, |top| {
            self.0.len() as i32 * 32 - top.leading_zeros() as i32
        })
    }
    fn shift_left(&mut self, by: u32) {
        self.times_plus(1 << (by % 32), 0);
        self.0
            .splice(0..0, core::iter::repeat_n(0, by as usize / 32));
    }
    fn subtract_if_not_less(&mut self, other: &Natural) -> bool {
        let order = (self.0.len().cmp(&other.0.len()))
            .then_with(|| self.0.iter().rev().cmp(other.0.iter().rev()));
        if order.is_lt() {
            return false;
        }
        let mut borrow = false;
        for (i, word) in self.0.iter_mut().enumerate() {
            (*word, borrow) = word.borrowing_sub(other.0.get(i).copied().unwrap_or(0), borrow);
        }
        while self.0.pop_if(|top| *top == 0).is_some() {}
        true
    }
}

pub(crate) struct Literal<'a> {
    text: &'a [u8],
    radix: u32,
    /// With the point.
    digits: &'a [u8],
    exponent: i32,
}

impl<'a> Literal<'a> {
    /// The longest start of `s` that is a number.
    pub(crate) fn at(s: &'a [u8]) -> Literal<'a> {
        let is_hexadecimal = matches!(s, [b'0', b'x' | b'X', c, ..] | [b'0', b'x' | b'X', b'.', c, ..] if c.is_ascii_hexdigit());
        let (radix, start, mark) = if is_hexadecimal {
            (16, 2, b'p')
        } else {
            (10, 0, b'e')
        };
        let behind_digits = |p: usize, radix| {
            p + s[p..]
                .iter()
                .take_while(|&&c| (c as char).is_digit(radix))
                .count()
        };
        let mut end = behind_digits(start, radix);
        if s[end] == b'.' {
            end = behind_digits(end + 1, radix);
        }
        let digits = &s[start..end];
        let first = end + 1 + matches!(s[end + 1], b'+' | b'-') as usize;
        let mut exponent = 0;
        if s[end] | 32 == mark && s[first].is_ascii_digit() {
            let is_negative = s[end + 1] == b'-';
            end = behind_digits(first, 10);
            for c in &s[first..end] {
                exponent = (exponent * 10 + (c - b'0') as i32).min(1 << 24);
            }
            exponent = if is_negative { -exponent } else { exponent };
        }
        Literal {
            text: &s[..end],
            radix,
            digits,
            exponent,
        }
    }
    pub(crate) fn len(&self) -> usize {
        self.text.len()
    }
    pub(crate) fn is_written_as_float(&self) -> bool {
        match self.radix {
            16 => self.text.len() > self.digits.len() + 2,
            _ => !self.text.iter().all(u8::is_ascii_digit),
        }
    }
    fn exact(&self) -> Exact {
        // More than the longest number has that lies halfway between two others.
        const MOST_DIGITS: usize = 12_000;
        const BITS: i32 = 120;
        let (mut above, mut below) = (Natural(Vec::new()), Natural(vec![1]));
        let (mut places, mut kept, mut is_fraction, mut is_cut) = (0i32, 0, false, false);
        for &c in self.digits {
            let Some(digit) = (c as char).to_digit(self.radix) else {
                is_fraction = true;
                continue;
            };
            if kept < MOST_DIGITS {
                above.times_plus(self.radix, digit);
                kept += !above.0.is_empty() as usize;
                places = places.saturating_sub(is_fraction as i32);
            } else {
                is_cut |= digit != 0;
                places = places.saturating_add(!is_fraction as i32);
            }
        }
        let mut exponent = 0;
        if self.radix == 16 {
            exponent = self.exponent + places.clamp(-1 << 24, 1 << 24) * 4;
        } else {
            let power = (self.exponent.saturating_add(places)).clamp(-5100 - kept as i32, 5100);
            let scaled = if power < 0 { &mut below } else { &mut above };
            let power = power.unsigned_abs();
            (0..power / 9).for_each(|_| scaled.times_plus(1_000_000_000, 0));
            scaled.times_plus(10u32.pow(power % 9), 0);
        }
        if above.0.is_empty() {
            return Exact {
                mantissa: 0,
                exponent: 0,
            };
        }
        let distance = above.bits() - below.bits();
        let shorter = if distance < 0 { &mut above } else { &mut below };
        shorter.shift_left(distance.unsigned_abs());
        let mut mantissa = 0;
        for _ in 0..BITS {
            mantissa = mantissa << 1 | above.subtract_if_not_less(&below) as u128;
            above.times_plus(2, 0);
        }
        Exact {
            mantissa: mantissa << 1 | (is_cut || !above.0.is_empty()) as u128,
            exponent: exponent + distance - BITS,
        }
    }
    fn decimal<T: core::str::FromStr>(&self) -> Option<T> {
        core::str::from_utf8(self.text).ok()?.parse().ok()
    }
    pub(crate) fn to_half(&self, is_brain: bool) -> u64 {
        (self.exact()).ieee(if is_brain {
            Format::BRAIN
        } else {
            Format::HALF
        })
    }
    pub(crate) fn to_f32(&self) -> f32 {
        self.decimal()
            .unwrap_or_else(|| f32::from_bits(self.exact().ieee(Format::SINGLE) as u32))
    }
    pub(crate) fn to_f64(&self) -> f64 {
        self.decimal()
            .unwrap_or_else(|| f64::from_bits(self.exact().ieee(Format::DOUBLE)))
    }
    pub(crate) fn to_long_double(&self, format: Format) -> LongDouble {
        LongDouble::new(format, false, self.exact())
    }
}
