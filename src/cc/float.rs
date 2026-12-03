//! Floating constants, and the arithmetic of `long double`, which the host need not have.

#[derive(Copy, Clone)]
struct Format {
    /// With the leading one.
    precision: u32,
    bias: i32,
}
const SINGLE: Format = Format {
    precision: 24,
    bias: 127,
};
const DOUBLE: Format = Format {
    precision: 53,
    bias: 1023,
};
const EXTENDED: Format = Format {
    precision: 64,
    bias: 16383,
};

/// `mantissa * 2^exponent`. The lowest bit also stands for all that has been cut off.
#[derive(Copy, Clone)]
struct Exact {
    mantissa: u128,
    exponent: i32,
}

impl Exact {
    /// To nearest, ties to even. Returns the biased exponent and the mantissa with its leading one.
    fn round(self, format: Format) -> (u32, u64) {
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
            return (2 * format.bias as u32 + 1, 1 << (format.precision - 1));
        }
        let is_normal = kept >> (format.precision - 1) != 0;
        (if is_normal { biased as u32 } else { 0 }, kept as u64)
    }

    /// Without the sign.
    fn ieee(self, format: Format) -> u64 {
        let (biased, mantissa) = self.round(format);
        let fraction = format.precision - 1;
        (biased as u64) << fraction | mantissa & ((1 << fraction) - 1)
    }
}

#[derive(Copy, Clone, PartialEq, Eq)]
pub(crate) struct F80 {
    mantissa: u64,
    /// With the sign.
    top: u16,
}

impl F80 {
    const NAN: F80 = F80 {
        mantissa: 3 << 62,
        top: 0xffff,
    };

    pub(crate) fn from_bytes(bytes: [u8; 10]) -> F80 {
        let [mantissa @ .., a, b] = bytes;
        F80 {
            mantissa: u64::from_le_bytes(mantissa),
            top: u16::from_le_bytes([a, b]),
        }
    }
    pub(crate) fn to_bytes(self) -> [u8; 10] {
        let mut bytes = [0; 10];
        bytes[..8].copy_from_slice(&self.mantissa.to_le_bytes());
        bytes[8..].copy_from_slice(&self.top.to_le_bytes());
        bytes
    }
    fn new(is_negative: bool, value: Exact) -> F80 {
        let (biased, mantissa) = value.round(EXTENDED);
        F80 {
            mantissa,
            top: biased as u16 | (is_negative as u16) << 15,
        }
    }
    fn infinity(is_negative: bool) -> F80 {
        F80 {
            mantissa: 1 << 63,
            top: 0x7fff | (is_negative as u16) << 15,
        }
    }
    pub(crate) fn from_integer(is_negative: bool, magnitude: u64) -> F80 {
        F80::new(
            is_negative,
            Exact {
                mantissa: magnitude as u128,
                exponent: 0,
            },
        )
    }
    pub(crate) fn from_f64(value: f64) -> F80 {
        let bits = value.to_bits();
        let (biased, fraction) = ((bits >> 52) as i32 & 0x7ff, bits & ((1 << 52) - 1));
        if biased == 0x7ff {
            let infinity = F80::infinity(value.is_sign_negative());
            return F80 {
                mantissa: infinity.mantissa | fraction << 11 | ((fraction != 0) as u64) << 62,
                ..infinity
            };
        }
        F80::new(
            value.is_sign_negative(),
            Exact {
                mantissa: (fraction | ((biased != 0) as u64) << 52) as u128,
                exponent: biased.max(1) - DOUBLE.bias - 52,
            },
        )
    }
    fn is_negative(self) -> bool {
        self.top >> 15 != 0
    }
    fn is_finite(self) -> bool {
        self.top & 0x7fff != 0x7fff
    }
    fn is_nan(self) -> bool {
        !self.is_finite() && self.mantissa << 1 != 0
    }
    fn exact(self) -> Exact {
        Exact {
            mantissa: self.mantissa as u128,
            exponent: (self.top as i32 & 0x7fff).max(1) - EXTENDED.bias - 63,
        }
    }
    fn narrow(self, format: Format) -> u64 {
        let fraction = format.precision - 1;
        if self.is_finite() {
            return self.exact().ieee(format);
        }
        (2 * format.bias as u64 + 1) << fraction
            | self.mantissa << 1 >> (64 - fraction)
            | (self.is_nan() as u64) << (fraction - 1)
    }
    pub(crate) fn to_f64(self) -> f64 {
        f64::from_bits(self.narrow(DOUBLE) | (self.is_negative() as u64) << 63)
    }
    pub(crate) fn to_f32(self) -> f32 {
        f32::from_bits(self.narrow(SINGLE) as u32 | (self.is_negative() as u32) << 31)
    }
    fn nan_of(self, other: F80) -> Option<F80> {
        let quiet = |x: F80| F80 {
            mantissa: x.mantissa | 1 << 62,
            ..x
        };
        match (self.is_nan(), other.is_nan()) {
            (false, false) => None,
            (true, true) if (other.mantissa, self.top) > (self.mantissa, other.top) => {
                Some(quiet(other))
            }
            (true, _) => Some(quiet(self)),
            (false, true) => Some(quiet(other)),
        }
    }
    pub(crate) fn neg(self) -> F80 {
        F80 {
            top: self.top ^ 0x8000,
            ..self
        }
    }
    pub(crate) fn sub(self, other: F80) -> F80 {
        self.nan_of(other).unwrap_or_else(|| self.add(other.neg()))
    }
    pub(crate) fn add(self, other: F80) -> F80 {
        if let Some(nan) = self.nan_of(other) {
            return nan;
        }
        match (self.is_finite(), other.is_finite()) {
            (false, false) if self.top != other.top => return F80::NAN,
            (false, _) => return self,
            (_, false) => return other,
            _ => {}
        }
        let magnitude = |x: F80| (x.top & 0x7fff, x.mantissa);
        let (large, small) = if magnitude(self) >= magnitude(other) {
            (self, other)
        } else {
            (other, self)
        };
        let (a, b) = (large.exact(), small.exact());
        let shift = (a.exponent - b.exponent).min(127) as u32;
        let (x, y) = (a.mantissa << 63, b.mantissa << 63);
        let y = y >> shift | (y >> shift << shift != y) as u128;
        let adds = large.is_negative() == small.is_negative();
        let mantissa = if adds { x + y } else { x - y };
        F80::new(
            large.is_negative() && (adds || mantissa != 0),
            Exact {
                mantissa,
                exponent: a.exponent - 63,
            },
        )
    }
    pub(crate) fn mul(self, other: F80) -> F80 {
        let is_negative = self.is_negative() != other.is_negative();
        if let Some(nan) = self.nan_of(other) {
            return nan;
        }
        if !self.is_finite() || !other.is_finite() {
            return if self.mantissa == 0 || other.mantissa == 0 {
                F80::NAN
            } else {
                F80::infinity(is_negative)
            };
        }
        let (a, b) = (self.exact(), other.exact());
        F80::new(
            is_negative,
            Exact {
                mantissa: a.mantissa * b.mantissa,
                exponent: a.exponent + b.exponent,
            },
        )
    }
    pub(crate) fn div(self, other: F80) -> F80 {
        let is_negative = self.is_negative() != other.is_negative();
        if let Some(nan) = self.nan_of(other) {
            return nan;
        }
        match (self.is_finite(), other.is_finite()) {
            (false, false) => return F80::NAN,
            (false, true) => return F80::infinity(is_negative),
            (true, false) => return F80::from_integer(is_negative, 0),
            (true, true) if other.mantissa != 0 => {}
            (true, true) if self.mantissa == 0 => return F80::NAN,
            (true, true) => return F80::infinity(is_negative),
        }
        let normal = |x: Exact| {
            let zeros = (x.mantissa as u64 | 1).leading_zeros();
            (x.mantissa << zeros, x.exponent - zeros as i32)
        };
        let ((a, above), (b, below)) = (normal(self.exact()), normal(other.exact()));
        let (first, rest) = ((a << 64) / b, (a << 64) % b);
        let (second, rest) = ((rest << 32) / b, (rest << 32) % b);
        F80::new(
            is_negative,
            Exact {
                mantissa: first << 33 | second << 1 | (rest != 0) as u128,
                exponent: above - below - 97,
            },
        )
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
    fn exact(&self) -> Exact {
        // More than the longest number has that lies halfway between two others.
        const MOST_DIGITS: usize = 12_000;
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
        for _ in 0..100 {
            mantissa = mantissa << 1 | above.subtract_if_not_less(&below) as u128;
            above.times_plus(2, 0);
        }
        Exact {
            mantissa: mantissa << 1 | (is_cut || !above.0.is_empty()) as u128,
            exponent: exponent + distance - 100,
        }
    }
    fn decimal<T: core::str::FromStr>(&self) -> Option<T> {
        core::str::from_utf8(self.text).ok()?.parse().ok()
    }
    pub(crate) fn to_f32(&self) -> f32 {
        self.decimal()
            .unwrap_or_else(|| f32::from_bits(self.exact().ieee(SINGLE) as u32))
    }
    pub(crate) fn to_f64(&self) -> f64 {
        self.decimal()
            .unwrap_or_else(|| f64::from_bits(self.exact().ieee(DOUBLE)))
    }
    pub(crate) fn to_f80(&self) -> F80 {
        F80::new(false, self.exact())
    }
}
