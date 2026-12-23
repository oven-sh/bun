//! Integers for constants: a sign and 256 bits. Arithmetic returns `None` if the result or an
//! operand is too large, and the caller leaves the term unevaluated.
use std::cmp::Ordering;

#[derive(Clone, Copy, PartialEq, Eq, Hash, Debug)]
pub struct Big {
    negative: bool,
    high: u128,
    low: u128,
}

impl Big {
    pub const ZERO: Big = Big {
        negative: false,
        high: 0,
        low: 0,
    };

    pub fn new(negative: bool, size: u128) -> Big {
        Big {
            negative: negative && size != 0,
            high: 0,
            low: size,
        }
    }

    pub fn power_of_two(bits: u32) -> Big {
        match bits < 128 {
            true => Big::new(false, 1 << bits),
            false => Big {
                negative: false,
                high: 1 << (bits - 128),
                low: 0,
            },
        }
    }

    pub fn small(self) -> Option<i128> {
        let size = i128::try_from(self.low).ok().filter(|_| self.high == 0)?;
        Some(if self.negative { -size } else { size })
    }

    pub fn unsigned(self) -> Option<u128> {
        (self.high == 0 && !self.negative).then_some(self.low)
    }

    /// `None` for zero.
    pub fn trailing_zeros(self) -> Option<u32> {
        match (self.low, self.high) {
            (0, 0) => None,
            (0, high) => Some(128 + high.trailing_zeros()),
            (low, _) => Some(low.trailing_zeros()),
        }
    }

    pub fn is_negative(self) -> bool {
        self.negative
    }

    pub fn negated(self) -> Big {
        Big {
            negative: !self.negative && self != Big::ZERO,
            ..self
        }
    }

    pub fn plus(self, other: Big) -> Option<Big> {
        if self.negative == other.negative {
            let (low, carry) = self.low.overflowing_add(other.low);
            let high = self
                .high
                .checked_add(other.high)?
                .checked_add(carry.into())?;
            return Some(Big {
                negative: self.negative,
                high,
                low,
            });
        }
        let is_larger = (self.high, self.low) >= (other.high, other.low);
        let (large, small) = if is_larger {
            (self, other)
        } else {
            (other, self)
        };
        let (low, borrow) = large.low.overflowing_sub(small.low);
        let high = large.high - small.high - u128::from(borrow);
        Some(Big {
            negative: large.negative && (high, low) != (0, 0),
            high,
            low,
        })
    }

    pub fn times(self, other: Big) -> Option<Big> {
        if self.high != 0 || other.high != 0 {
            return None;
        }
        let (low, high) = self.low.carrying_mul(other.low, 0);
        Some(Big {
            negative: self.negative != other.negative && (high, low) != (0, 0),
            high,
            low,
        })
    }

    /// Euclidean division, as in SMT-LIB: the remainder is never negative.
    pub fn divided(self, by: Big) -> Option<(Big, Big)> {
        if let (Some(it), Some(by)) = (self.unsigned(), by.unsigned()) {
            return Some((
                Big::new(false, it.checked_div(by)?),
                Big::new(false, it % by),
            ));
        }
        let (it, by) = (self.small()?, by.small()?);
        Some((
            it.checked_div_euclid(by)?.into(),
            it.checked_rem_euclid(by)?.into(),
        ))
    }

    pub fn digits(self) -> String {
        if self.high == 0 {
            return self.low.to_string();
        }
        let mut limbs = [
            (self.high >> 64) as u64,
            self.high as u64,
            (self.low >> 64) as u64,
            self.low as u64,
        ];
        let mut digits = vec![];
        while limbs != [0; 4] {
            let mut rest = 0u128;
            for limb in &mut limbs {
                let part = rest << 64 | u128::from(*limb);
                *limb = (part / 10) as u64;
                rest = part % 10;
            }
            digits.push(char::from(b'0' + rest as u8));
        }
        digits.iter().rev().collect()
    }
}

impl From<i128> for Big {
    fn from(number: i128) -> Big {
        Big::new(number < 0, number.unsigned_abs())
    }
}

impl Ord for Big {
    fn cmp(&self, other: &Big) -> Ordering {
        let sizes = (self.high, self.low).cmp(&(other.high, other.low));
        match (self.negative, other.negative) {
            (false, false) => sizes,
            (true, true) => sizes.reverse(),
            (true, false) => Ordering::Less,
            (false, true) => Ordering::Greater,
        }
    }
}

impl PartialOrd for Big {
    fn partial_cmp(&self, other: &Big) -> Option<Ordering> {
        Some(self.cmp(other))
    }
}
