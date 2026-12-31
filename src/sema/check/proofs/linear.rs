//! Decides whether bounds on linear expressions can all hold: the simplex algorithm on exact fractions.

use std::cmp::Ordering;

/// A fraction. `None` from any operation: it doesn't fit, and then nothing is concluded.
#[derive(Copy, Clone, PartialEq, Eq, Hash, Debug)]
pub(super) struct Fraction {
    top: i128,
    /// Above 0.
    bottom: i128,
}

fn common_factor(a: i128, b: i128) -> i128 {
    let (mut a, mut b) = (a.unsigned_abs(), b.unsigned_abs());
    while b != 0 {
        (a, b) = (b, a % b);
    }
    (a as i128).max(1)
}

impl Fraction {
    pub(super) const ZERO: Fraction = Fraction::whole(0);
    pub(super) const ONE: Fraction = Fraction::whole(1);

    pub(super) const fn whole(top: i128) -> Fraction {
        Fraction { top, bottom: 1 }
    }

    pub(super) fn new(top: i128, bottom: i128) -> Option<Fraction> {
        let factor = common_factor(top, bottom);
        let factor = if bottom < 0 { -factor } else { factor };
        Some(Fraction {
            top: top.checked_div(factor)?,
            bottom: bottom.checked_div(factor)?,
        })
    }

    /// The exact value of a double, unless it's huge or tiny.
    pub(super) fn of(value: f64) -> Option<Fraction> {
        let mut bottom = 1i128;
        let mut value = value;
        while value.fract() != 0.0 {
            value *= 2.0;
            bottom *= 2;
            if bottom > 1 << 60 {
                return None;
            }
        }
        (value.abs() <= 1e25).then(|| Fraction::new(value as i128, bottom))?
    }

    pub(super) fn is_zero(self) -> bool {
        self.top == 0
    }

    pub(super) fn is_negative(self) -> bool {
        self.top < 0
    }

    pub(super) fn is_whole(self) -> bool {
        self.bottom == 1
    }

    pub(super) fn floor(self) -> Fraction {
        Fraction::whole(self.top.div_euclid(self.bottom))
    }

    pub(super) fn bottom(self) -> i128 {
        self.bottom
    }

    pub(super) fn top(self) -> i128 {
        self.top
    }

    #[optimize(size)]
    pub(super) fn add(self, other: Fraction) -> Option<Fraction> {
        if self.bottom == 1 && other.bottom == 1 {
            return Some(Fraction::whole(self.top.checked_add(other.top)?));
        }
        let left = self.top.checked_mul(other.bottom)?;
        let right = other.top.checked_mul(self.bottom)?;
        Fraction::new(
            left.checked_add(right)?,
            self.bottom.checked_mul(other.bottom)?,
        )
    }

    pub(super) fn negate(self) -> Fraction {
        Fraction {
            top: -self.top,
            ..self
        }
    }

    #[optimize(size)]
    pub(super) fn times(self, other: Fraction) -> Option<Fraction> {
        let (top, bottom) = (
            self.top.checked_mul(other.top)?,
            self.bottom.checked_mul(other.bottom)?,
        );
        match bottom {
            1 => Some(Fraction { top, bottom }),
            _ => Fraction::new(top, bottom),
        }
    }

    pub(super) fn inverse(self) -> Option<Fraction> {
        if self.is_zero() {
            return None;
        }
        Some(Fraction {
            top: self.bottom * self.top.signum(),
            bottom: self.top.checked_abs()?,
        })
    }

    fn compare(self, other: Fraction) -> Option<Ordering> {
        let left = self.top.checked_mul(other.bottom)?;
        Some(left.cmp(&other.top.checked_mul(self.bottom)?))
    }
}

/// `value`, plus `tiny` times a number above 0 that is as small as needed. `x < 3` is `x <= 3 - tiny`.
#[derive(Copy, Clone, PartialEq, Eq, Debug)]
pub(super) struct Amount {
    pub(super) value: Fraction,
    pub(super) tiny: Fraction,
}

impl Amount {
    const ZERO: Amount = Amount {
        value: Fraction::ZERO,
        tiny: Fraction::ZERO,
    };

    #[optimize(size)]
    fn add(self, other: Amount) -> Option<Amount> {
        Some(Amount {
            value: self.value.add(other.value)?,
            tiny: self.tiny.add(other.tiny)?,
        })
    }

    #[optimize(size)]
    fn times(self, by: Fraction) -> Option<Amount> {
        Some(Amount {
            value: self.value.times(by)?,
            tiny: self.tiny.times(by)?,
        })
    }

    fn compare(self, other: Amount) -> Option<Ordering> {
        Some(
            self.value
                .compare(other.value)?
                .then(self.tiny.compare(other.tiny)?),
        )
    }
}

/// `expression <= most` or `expression >= least`.
#[derive(Copy, Clone, Debug)]
pub(super) struct Bound {
    /// What [`Simplex::expression`] returned.
    pub(super) expression: usize,
    pub(super) is_upper: bool,
    pub(super) amount: Amount,
    /// Which fact it is.
    pub(super) reason: u32,
}

struct Variable {
    /// The row that it is, if it's one.
    row: Option<usize>,
    value: Amount,
}

#[derive(Default)]
pub(super) struct Simplex {
    variables: Vec<Variable>,
    /// A row is the variable and what it's equal to: a sum of variables that aren't rows. Sorted by variable.
    rows: Vec<(usize, Vec<(usize, Fraction)>)>,
    /// How much has been computed.
    pub(super) work: u32,
}

#[derive(PartialEq, Eq, Debug)]
pub(super) enum Answer {
    Possible,
    /// These facts contradict each other.
    Conflict(Vec<u32>),
}

const MAX_PIVOTS: u32 = 400;

#[optimize(size)]
fn joined(
    a: &[(usize, Fraction)],
    b: &[(usize, Fraction)],
    by: Fraction,
) -> Option<Vec<(usize, Fraction)>> {
    let mut all = Vec::with_capacity(a.len() + b.len());
    let (mut i, mut j) = (0, 0);
    while i < a.len() || j < b.len() {
        let order = match (a.get(i), b.get(j)) {
            (Some(a), Some(b)) => a.0.cmp(&b.0),
            (Some(_), None) => Ordering::Less,
            _ => Ordering::Greater,
        };
        let (variable, factor) = match order {
            Ordering::Less => a[i],
            Ordering::Greater => (b[j].0, b[j].1.times(by)?),
            Ordering::Equal => (a[i].0, a[i].1.add(b[j].1.times(by)?)?),
        };
        i += usize::from(order != Ordering::Greater);
        j += usize::from(order != Ordering::Less);
        if !factor.is_zero() {
            all.push((variable, factor));
        }
    }
    Some(all)
}

impl Simplex {
    pub(super) fn variable(&mut self) -> usize {
        self.variables.push(Variable {
            row: None,
            value: Amount::ZERO,
        });
        self.variables.len() - 1
    }

    /// A variable that is equal to `sum`. `None`: the numbers are too large.
    #[optimize(size)]
    pub(super) fn expression(&mut self, sum: &[(usize, Fraction)]) -> Option<usize> {
        if let &[(only, Fraction::ONE)] = sum {
            return Some(only);
        }
        let mut row = Vec::new();
        for &(variable, factor) in sum {
            row = match self.variables[variable].row {
                Some(at) => joined(&row, &self.rows[at].1, factor)?,
                None => joined(&row, &[(variable, factor)], Fraction::ONE)?,
            };
        }
        let new = self.variable();
        self.variables[new].row = Some(self.rows.len());
        self.rows.push((new, row));
        Some(new)
    }

    /// `None`: the numbers get too large, or it takes too long.
    pub(super) fn check(&mut self, bounds: &[Bound]) -> Option<Answer> {
        let count = self.variables.len();
        let mut least: Vec<Option<(Amount, u32)>> = vec![None; count];
        let mut most: Vec<Option<(Amount, u32)>> = vec![None; count];
        for it in bounds {
            let known = match it.is_upper {
                true => &mut most[it.expression],
                false => &mut least[it.expression],
            };
            let is_tighter = match known {
                None => true,
                Some((known, _)) => {
                    let order = it.amount.compare(*known)?;
                    order
                        == if it.is_upper {
                            Ordering::Less
                        } else {
                            Ordering::Greater
                        }
                }
            };
            if is_tighter {
                *known = Some((it.amount, it.reason));
            }
        }
        for variable in 0..count {
            if let (Some(least), Some(most)) = (least[variable], most[variable])
                && least.0.compare(most.0)? == Ordering::Greater
            {
                return Some(Answer::Conflict(vec![least.1, most.1]));
            }
        }
        for variable in 0..count {
            if self.variables[variable].row.is_some() {
                continue;
            }
            let value = &mut self.variables[variable].value;
            if let Some(least) = least[variable]
                && value.compare(least.0)? == Ordering::Less
            {
                *value = least.0;
            }
            if let Some(most) = most[variable]
                && value.compare(most.0)? == Ordering::Greater
            {
                *value = most.0;
            }
        }
        for _ in 0..MAX_PIVOTS {
            for (variable, row) in &self.rows {
                let mut sum = Amount::ZERO;
                self.work = self.work.saturating_add(1 + row.len() as u32);
                for &(part, factor) in row {
                    sum = sum.add(self.variables[part].value.times(factor)?)?;
                }
                self.variables[*variable].value = sum;
            }
            // The row with the smallest variable that is out of its bounds, which makes this end.
            let mut worst: Option<(usize, usize, Amount, u32, bool)> = None;
            for (at, &(variable, _)) in self.rows.iter().enumerate() {
                if worst.is_some_and(|it| it.0 < variable) {
                    continue;
                }
                let value = self.variables[variable].value;
                if let Some((least, reason)) = least[variable]
                    && value.compare(least)? == Ordering::Less
                {
                    worst = Some((variable, at, least, reason, true));
                } else if let Some((most, reason)) = most[variable]
                    && value.compare(most)? == Ordering::Greater
                {
                    worst = Some((variable, at, most, reason, false));
                }
            }
            let Some((variable, at, target, reason, grows)) = worst else {
                return Some(Answer::Possible);
            };
            let mut conflict = vec![reason];
            let mut entering = None;
            for &(part, factor) in &self.rows[at].1 {
                // The bound that stops `part` from moving the row towards its target.
                let part_grows = factor.is_negative() != grows;
                let limit = if part_grows { most[part] } else { least[part] };
                let is_free = match limit {
                    None => true,
                    Some((limit, reason)) => {
                        conflict.push(reason);
                        self.variables[part].value.compare(limit)? != Ordering::Equal
                    }
                };
                if is_free {
                    entering = Some((part, factor));
                    break;
                }
            }
            let Some((part, factor)) = entering else {
                return Some(Answer::Conflict(conflict));
            };
            self.pivot(at, variable, part, factor)?;
            self.variables[variable].value = target;
        }
        None
    }

    /// Makes `part` a row in place of `variable`.
    fn pivot(&mut self, at: usize, variable: usize, part: usize, factor: Fraction) -> Option<()> {
        // variable = factor * part + rest, so part = variable / factor - rest / factor.
        let scale = factor.inverse()?;
        let rest: Vec<_> = self.rows[at]
            .1
            .iter()
            .filter(|it| it.0 != part)
            .copied()
            .collect();
        let solved = joined(&[], &rest, scale.negate())?;
        let solved = joined(&solved, &[(variable, scale)], Fraction::ONE)?;
        let mut rows = std::mem::take(&mut self.rows);
        for (index, row) in rows.iter_mut().enumerate() {
            if index == at {
                continue;
            }
            let Some(place) = row.1.iter().position(|it| it.0 == part) else {
                continue;
            };
            let by = row.1.remove(place).1;
            self.work = self
                .work
                .saturating_add(2 * (row.1.len() + solved.len()) as u32);
            match joined(&row.1, &solved, by) {
                Some(new) => row.1 = new,
                None => {
                    // Nothing is concluded from here on.
                    self.rows.clear();
                    self.variables.iter_mut().for_each(|it| it.row = None);
                    return None;
                }
            }
        }
        rows[at] = (part, solved);
        self.rows = rows;
        self.variables[variable].row = None;
        self.variables[part].row = Some(at);
        Some(())
    }
}
