use crate::css_parser as css;
use crate::css_parser::{CssResult, PrintErr, Printer};
use crate::values::angle::Angle;
use crate::values::length::{Length, LengthValue};
use crate::values::number::{CSSNumber, CSSNumberFns};
use crate::values::percentage::{DimensionPercentage, Percentage};
use crate::values::protocol;
use crate::values::time::Time;
// Bring the numeric-protocol traits into scope so their methods resolve via the
// `CalcValue` supertrait bounds inside `impl<V: CalcValue> Calc<V>`.
use crate::values::protocol::{IsCompatible, ToCss, TryOpTo};

use core::cmp::Ordering;

#[derive(Copy, Clone, PartialEq, Eq, strum::IntoStaticStr, strum::EnumString)]
#[strum(serialize_all = "lowercase")]
pub enum CalcUnit {
    Abs,
    Acos,
    Asin,
    Atan,
    Atan2,
    Calc,
    Clamp,
    Cos,
    Exp,
    Hypot,
    Log,
    Max,
    Min,
    Mod,
    Pow,
    Rem,
    Round,
    Sign,
    Sin,
    Sqrt,
    Tan,
}

impl CalcUnit {
    /// Case-insensitive lookup of a `CalcUnit` by its function name.
    pub(crate) fn get_any_case(f: &[u8]) -> Option<Self> {
        // PERF: linear match on a stack-lowercased byte slice. Profile
        // before swapping in a `comptime_string_map!`.
        // §Strings: source bytes are &[u8], never &str/String — no from_utf8/to_ascii_lowercase().
        let (buf, len) = bun_core::strings::ascii_lowercase_buf::<5>(f)?;
        match &buf[..len] {
            b"abs" => Some(Self::Abs),
            b"acos" => Some(Self::Acos),
            b"asin" => Some(Self::Asin),
            b"atan" => Some(Self::Atan),
            b"atan2" => Some(Self::Atan2),
            b"calc" => Some(Self::Calc),
            b"clamp" => Some(Self::Clamp),
            b"cos" => Some(Self::Cos),
            b"exp" => Some(Self::Exp),
            b"hypot" => Some(Self::Hypot),
            b"log" => Some(Self::Log),
            b"max" => Some(Self::Max),
            b"min" => Some(Self::Min),
            b"mod" => Some(Self::Mod),
            b"pow" => Some(Self::Pow),
            b"rem" => Some(Self::Rem),
            b"round" => Some(Self::Round),
            b"sign" => Some(Self::Sign),
            b"sin" => Some(Self::Sin),
            b"sqrt" => Some(Self::Sqrt),
            b"tan" => Some(Self::Tan),
            _ => None,
        }
    }

    pub(crate) fn arg_parse_is_type_independent(self) -> bool {
        matches!(
            self,
            Self::Sin
                | Self::Cos
                | Self::Tan
                | Self::Asin
                | Self::Acos
                | Self::Atan
                | Self::Atan2
                | Self::Pow
                | Self::Log
                | Self::Sqrt
                | Self::Exp
        )
    }
}

/// A mathematical expression used within the `calc()` function.
///
/// This type supports generic value types. Values such as `Length`, `Percentage`,
/// `Time`, and `Angle` support `calc()` expressions.
pub enum Calc<V> {
    /// A literal value.
    /// PERF: this pointer feels unnecessary if V is small
    Value(Box<V>),
    /// A literal number.
    Number(CSSNumber),
    /// A sum of two or more calc expressions.
    Sum(Box<Sum<V>>),
    /// A product of a number and another calc expression.
    Product {
        number: CSSNumber,
        expression: Box<Calc<V>>,
    },
    /// `100% / 3` stays a division: three times `33.3333%` leaves a gap.
    Quotient {
        dividend: Box<V>,
        divisor: CSSNumber,
    },
    /// A math function, such as `calc()`, `min()`, or `max()`.
    Function(Box<MathFunction<V>>),
}

#[derive(Clone)]
pub struct Sum<V> {
    /// None of them is a sum.
    terms: Vec<Calc<V>>,
    /// The ascending indices of the terms that have a unit. There is one at most for each unit.
    values: Vec<usize>,
}

impl<V: CalcValue> Sum<V> {
    fn add(&mut self, term: Calc<V>) {
        let Sum { terms, values } = self;
        let combined = (values.iter()).find_map(|&i| Some((i, terms[i].combine(&term)?)));
        match (combined, &term) {
            (Some((i, combined)), _) => terms[i] = combined,
            (None, Calc::Value(_) | Calc::Quotient { .. }) => {
                values.push(terms.len());
                terms.push(term);
            }
            (None, _) => terms.push(term),
        }
        // "0%" stays: a height with a percentage in it can be treated as "auto".
        let adds_nothing = |term: &Calc<V>| matches!(term, Calc::Value(v) if v.try_sign() == Some(0.0) && !v.is_percentage());
        while terms.len() > 1
            && let Some(zero) = values.iter().position(|&i| adds_nothing(&terms[i]))
        {
            terms.remove(values.remove(zero));
            values[zero..].iter_mut().for_each(|i| *i -= 1);
        }
    }

    fn map_values(&mut self, op: fn(Calc<V>, f32) -> Calc<V>, operand: f32) {
        for &i in &self.values {
            self.terms[i] = op(self.terms[i].take(), operand);
        }
    }

    /// Multiplies the terms that `map_values` leaves out.
    fn mul_others(&mut self, factor: f32) {
        for term in &mut self.terms {
            if !matches!(term, Calc::Value(_) | Calc::Quotient { .. }) {
                *term = term.take().mul_f32(factor);
            }
        }
    }

    fn to_css(&self, dest: &mut Printer) -> Result<(), PrintErr> {
        // "-1px + 2%" => "2% - 1px"
        let first = (self.terms.iter().position(|it| !it.is_sign_negative())).unwrap_or(0);
        self.terms[first].to_css(dest)?;
        for (_, term) in self.terms.iter().enumerate().filter(|(i, _)| *i != first) {
            // White space is always required.
            if term.is_sign_negative() {
                dest.write_str(b" - ")?;
                term.deep_clone().mul_f32(-1.0).to_css(dest)?;
            } else {
                dest.write_str(b" + ")?;
                term.to_css(dest)?;
            }
        }
        Ok(())
    }
}

// ───────────────────────────── CalcValue trait ─────────────────────────────
// Every type that can appear inside `Calc<V>` implements this.
//
// The numeric protocol (`mul_f32`/`try_sign`/`try_map`/`try_op`/`try_op_to`/
// `partial_cmp`/`try_from_angle`/`parse`/`to_css`/`is_compatible`) lives in
// `crate::values::protocol` (re-exported from `crate::generics`); `CalcValue`
// pulls it in as supertraits so each concrete impl block only carries the
// calc-specific hooks below.

pub trait CalcValue:
    Sized
    + Clone
    + protocol::MulF32
    + protocol::TrySign
    + protocol::TryMap
    + protocol::TryOp
    + protocol::TryOpTo
    + protocol::PartialCmp
    + protocol::TryFromAngle
    + for<'bump> protocol::Parse<'bump>
    + protocol::ToCss
    + protocol::IsCompatible
{
    /// Whether the type has room for an expression that does not reduce to a single value.
    const CAN_HOLD_CALC: bool = false;
    /// Whether this is the percentage of a type that also has dimensions.
    fn is_percentage(&self) -> bool {
        false
    }
    /// `None` if the units do not convert to each other.
    fn add_internal(self, rhs: Self) -> Option<Self>;
}

/// Whether the six significant digits that a number is printed with lose more than an `f32` does.
fn prints_rounded(value: f64) -> bool {
    if !value.is_normal() {
        return false;
    }
    let mut digits = value.abs();
    while digits < 100_000.0 {
        digits *= 10.0;
    }
    while digits >= 1_000_000.0 {
        digits /= 10.0;
    }
    (digits - digits.round()).abs() > digits * 2.0 * f64::from(f32::EPSILON)
}

/// The product or quotient of two numbers that are not extreme fits an `f32`.
fn is_extreme(value: f32) -> bool {
    value.is_finite() && value != 0.0 && !(value * value).is_normal()
}

/// Without comments, and with the parentheses that the end of the file implies. It has no strings.
#[cold]
fn text_of_math_function(mut source: &[u8]) -> Box<[u8]> {
    let mut text = Vec::with_capacity(source.len());
    let mut unclosed = 0usize;
    while let [byte, rest @ ..] = source {
        source = rest;
        match (byte, rest) {
            (b'/', [b'*', comment @ ..]) => {
                source =
                    bun_core::strings::split_once(comment, b"*/").map_or(&[], |(_, after)| after);
                text.push(b' ');
                continue;
            }
            (b'(', _) => unclosed += 1,
            (b')', _) => unclosed = unclosed.saturating_sub(1),
            _ => {}
        }
        text.push(*byte);
    }
    text.resize(text.len() + unclosed, b')');
    text.into()
}

impl<V: Clone> Clone for Calc<V> {
    fn clone(&self) -> Self {
        self.deep_clone()
    }
}

// Structural equality decoupled from `CalcValue` so `derive(PartialEq)` on
// `Length` / `DimensionPercentage<D>` consumers can compare through
// `Box<Calc<V>>` without pulling in the full behavior bound.
impl<V: PartialEq + Clone> PartialEq for Calc<V> {
    fn eq(&self, other: &Self) -> bool {
        match (self, other) {
            (Calc::Value(a), Calc::Value(b)) => **a == **b,
            (Calc::Number(a), Calc::Number(b)) => a == b,
            (Calc::Sum(a), Calc::Sum(b)) => a.terms == b.terms,
            (
                Calc::Quotient {
                    dividend: av,
                    divisor: an,
                },
                Calc::Quotient {
                    dividend: bv,
                    divisor: bn,
                },
            ) => an == bn && av == bv,
            (
                Calc::Product {
                    number: an,
                    expression: ae,
                },
                Calc::Product {
                    number: bn,
                    expression: be,
                },
            ) => an == bn && **ae == **be,
            (Calc::Function(a), Calc::Function(b)) => **a == **b,
            _ => false,
        }
    }
}

impl<V> Calc<V> {
    pub(crate) fn deep_clone(&self) -> Self
    where
        V: Clone,
    {
        match self {
            Calc::Value(v) => {
                // V's Clone impl is the deep clone.
                Calc::Value(Box::new((**v).clone()))
            }
            Calc::Number(n) => Calc::Number(*n),
            Calc::Sum(sum) => Calc::Sum(sum.clone()),
            Calc::Quotient { dividend, divisor } => Calc::Quotient {
                dividend: dividend.clone(),
                divisor: *divisor,
            },
            Calc::Product { number, expression } => Calc::Product {
                number: *number,
                expression: Box::new(expression.deep_clone()),
            },
            Calc::Function(function) => Calc::Function(Box::new(function.deep_clone())),
        }
    }

    // Cleanup is handled by Drop on Box<V>/Box<Calc<V>>/
    // Box<MathFunction<V>>. No explicit Drop impl needed.
}

// `PartialEq for Calc<V>` is provided above with the looser `V: PartialEq +
// Clone` bound so structural equality is available without `CalcValue`.

/// Resolves a bare identifier inside a math function (e.g. a relative color
/// channel keyword). Type-erased so the recursive calc parser exists once
/// per `V` instead of once per call site.
pub(crate) type ParseIdent<'a, V> = &'a dyn Fn(&[u8]) -> Option<Calc<V>>;

impl<V: CalcValue> Calc<V> {
    fn mul_value_f32(lhs: V, rhs: f32) -> V {
        lhs.mul_f32(rhs)
    }

    fn take(&mut self) -> Self {
        core::mem::replace(self, Calc::Number(0.0))
    }

    fn to_value(&self) -> Option<V> {
        match self {
            Calc::Value(value) => Some(V::clone(value)),
            Calc::Quotient { dividend, divisor } => Some(V::clone(dividend).mul_f32(1.0 / divisor)),
            _ => None,
        }
    }

    fn has_extreme_number(&self) -> bool {
        let is_extreme_value = |v: &V| v.try_op_to(v, (), |(), n, _| is_extreme(n)) == Some(true);
        match self {
            Calc::Number(number) | Calc::Product { number, .. } => is_extreme(*number),
            _ if !V::CAN_HOLD_CALC => false,
            Calc::Value(value) => is_extreme_value(value),
            Calc::Quotient { dividend, divisor } => {
                is_extreme_value(dividend) || is_extreme(*divisor)
            }
            Calc::Sum(sum) => (sum.values.iter()).any(|&i| sum.terms[i].has_extreme_number()),
            Calc::Function(_) => false,
        }
    }

    /// The sum, if that is a single term.
    fn combine(&self, rhs: &Self) -> Option<Self> {
        if let (Calc::Number(a), Calc::Number(b)) = (self, rhs) {
            return Some(Calc::Number(a + b));
        }
        let value = self.to_value()?.add_internal(rhs.to_value()?)?;
        Some(
            self.combine_exactly(rhs)
                .unwrap_or_else(|| Calc::Value(Box::new(value))),
        )
    }

    /// "100% / 3 - 2%" => "94% / 3"
    fn combine_exactly(&self, rhs: &Self) -> Option<Self> {
        let ((a, a_divisor), (b, b_divisor)) = (self.to_fraction()?, rhs.to_fraction()?);
        if a_divisor == b_divisor {
            return Self::quotient(a.add_internal(b)?, a_divisor);
        }
        let dividend = a.mul_f32(b_divisor).add_internal(b.mul_f32(a_divisor))?;
        Self::quotient(dividend, a_divisor * b_divisor)
    }

    /// The dividend and the divisor, for a type that keeps divisions.
    fn to_fraction(&self) -> Option<(V, f32)> {
        match self {
            _ if !V::CAN_HOLD_CALC => None,
            Calc::Value(value) => Some((V::clone(value), 1.0)),
            Calc::Quotient { dividend, divisor } => Some((V::clone(dividend), *divisor)),
            _ => None,
        }
    }

    pub(crate) fn add(self, rhs: Self) -> Self {
        let mut sum = match self {
            Calc::Sum(sum) => sum,
            first => {
                let mut sum = Box::new(Sum {
                    terms: Vec::with_capacity(2),
                    values: Vec::with_capacity(2),
                });
                sum.add(first);
                sum
            }
        };
        match rhs {
            Calc::Sum(rhs) => rhs.terms.into_iter().for_each(|term| sum.add(term)),
            term => sum.add(term),
        }
        match sum.terms.as_mut_slice() {
            [only] => only.take(),
            // "0 - 0%" is invalid. As a number, it is left as written.
            [Calc::Number(n), Calc::Value(v)] | [Calc::Value(v), Calc::Number(n)]
                if v.try_sign() == Some(0.0) =>
            {
                Calc::Number(*n)
            }
            _ => Calc::Sum(sum),
        }
    }

    /// `parse`, but the function stays as written if folding it may overflow an `f32`.
    /// esbuild has no need for this: it folds in an `f64`, as browsers do.
    #[inline]
    pub(crate) fn parse_or_keep_as_written<'bump>(
        input: &mut css::Parser<'_, 'bump>,
    ) -> Option<Self> {
        input.skip_whitespace();
        if matches!(input.next_byte()?, b'0'..=b'9' | b'.' | b'-') {
            return None;
        }
        let (start, extreme_numbers) = (input.position(), input.input.extreme_calc_numbers);
        let calc = input.try_parse(Self::parse).ok()?;
        if input.input.extreme_calc_numbers == extreme_numbers || matches!(calc, Calc::Number(_)) {
            return Some(calc);
        }
        let text = text_of_math_function(input.slice_from(start));
        Some(Calc::Function(Box::new(MathFunction::AsWritten(text))))
    }

    pub fn parse<'bump>(input: &mut css::Parser<'_, 'bump>) -> CssResult<'bump, Self> {
        // The range of the property clamps the result, not the arguments.
        let non_negative = input.flags.non_negative();
        let calc = input.parse_with_non_negative(false, |i| Self::parse_with(i, &|_| None))?;
        Ok(match calc {
            Calc::Value(v) if non_negative && v.try_sign().is_some_and(|sign| sign < 0.0) => {
                // `try_map` refuses a percentage, which is +0 when multiplied by -0.
                let zero = v.try_map(|_| 0.0);
                Calc::Value(Box::new(
                    zero.unwrap_or_else(|| Self::mul_value_f32(*v, -0.0)),
                ))
            }
            calc => calc,
        })
    }

    pub(crate) fn parse_with<'bump>(
        input: &mut css::Parser<'_, 'bump>,
        parse_ident: ParseIdent<'_, V>,
    ) -> CssResult<'bump, Self> {
        let location = input.current_source_location();
        let f = input.expect_function()?;
        let Some(unit) = CalcUnit::get_any_case(f) else {
            return Err(location.new_unexpected_token_error(css::Token::Ident(f)));
        };

        match unit {
            CalcUnit::Calc => {
                let calc = input.parse_nested_block(|i| Self::parse_sum(i, parse_ident))?;
                if matches!(calc, Calc::Value(_) | Calc::Number(_)) {
                    return Ok(calc);
                }
                Ok(Calc::Function(Box::new(MathFunction::Calc(calc))))
            }
            CalcUnit::Min => {
                let mut reduced = input.parse_nested_block(|i| {
                    i.parse_comma_separated(|i| Self::parse_sum(i, parse_ident))
                })?;
                // PERF(alloc): i don't like this additional allocation
                // can we use stack fallback here if the common case is that there will be 1 argument?
                Self::reduce_args(&mut reduced, Ordering::Less);
                if reduced.len() == 1 {
                    return Ok(Self::single_argument(reduced.swap_remove(0)));
                }
                Ok(Calc::Function(Box::new(MathFunction::Min(reduced))))
            }
            CalcUnit::Max => {
                let mut reduced = input.parse_nested_block(|i| {
                    i.parse_comma_separated(|i| Self::parse_sum(i, parse_ident))
                })?;
                // PERF: i don't like this additional allocation
                Self::reduce_args(&mut reduced, Ordering::Greater);
                if reduced.len() == 1 {
                    return Ok(Self::single_argument(reduced.remove(0)));
                }
                Ok(Calc::Function(Box::new(MathFunction::Max(reduced))))
            }
            CalcUnit::Clamp => {
                let (min, mut center, max) = input.parse_nested_block(|i| {
                    let min = Self::parse_sum(i, parse_ident)?;
                    i.expect_comma()?;
                    let center = Self::parse_sum(i, parse_ident)?;
                    i.expect_comma()?;
                    let max = Self::parse_sum(i, parse_ident)?;
                    Ok((min, center, max))
                })?;

                // The minimum wins over a smaller maximum, so the maximum is applied first.
                let Some(center_vs_max) = Self::partial_cmp_args(&center, &max) else {
                    return Ok(Calc::Function(Box::new(MathFunction::Clamp {
                        min,
                        center,
                        max,
                    })));
                };
                if center_vs_max == Ordering::Greater {
                    center = max;
                }
                Ok(match Self::partial_cmp_args(&center, &min) {
                    None => Calc::Function(Box::new(MathFunction::Max(arr2(min, center)))),
                    Some(Ordering::Less) => Self::single_argument(min),
                    Some(_) => Self::single_argument(center),
                })
            }
            CalcUnit::Round => input.parse_nested_block(|i| {
                let strategy = if let Ok(s) = i.try_parse(RoundingStrategy::parse) {
                    i.expect_comma()?;
                    s
                } else {
                    RoundingStrategy::default()
                };

                Self::parse_math_fn(
                    i,
                    strategy,
                    round,
                    |s, a, b| MathFunction::Round {
                        strategy: s,
                        value: a,
                        interval: b,
                    },
                    parse_ident,
                )
            }),
            CalcUnit::Rem => input.parse_nested_block(|i| {
                Self::parse_math_fn(
                    i,
                    (),
                    |_, a, b| {
                        // Not `a % b`: the f32 operands are rounded, so `rem(25%, 5%)` would be 5%.
                        a - b * (a / b).trunc()
                    },
                    |_, a, b| MathFunction::Rem {
                        dividend: a,
                        divisor: b,
                    },
                    parse_ident,
                )
            }),
            CalcUnit::Mod => input.parse_nested_block(|i| {
                Self::parse_math_fn(
                    i,
                    (),
                    |_, a, b| {
                        // Floored modulo (result takes the sign of the divisor):
                        // `((a % b) + b) % b` over Rust's truncated `%` gets the
                        // sign right for NaN/inf and ordinary finite inputs.
                        // Note: this double-wrap formula applies a different rounding
                        // sequence than the explicit `a - b * floor(a / b)`, so results
                        // can differ by ~|b| near exact multiples of the divisor
                        // (e.g. f32 `mod(-3e-8, 1)` -> 0.99999994 vs 0.0).
                        ((a % b) + b) % b
                    },
                    |_, a, b| MathFunction::Mod {
                        dividend: a,
                        divisor: b,
                    },
                    parse_ident,
                )
            }),
            CalcUnit::Sin => Self::parse_trig(input, TrigFnKind::Sin, false, parse_ident),
            CalcUnit::Cos => Self::parse_trig(input, TrigFnKind::Cos, false, parse_ident),
            CalcUnit::Tan => Self::parse_trig(input, TrigFnKind::Tan, false, parse_ident),
            CalcUnit::Asin => Self::parse_trig(input, TrigFnKind::Asin, true, parse_ident),
            CalcUnit::Acos => Self::parse_trig(input, TrigFnKind::Acos, true, parse_ident),
            CalcUnit::Atan => Self::parse_trig(input, TrigFnKind::Atan, true, parse_ident),
            CalcUnit::Atan2 => input.parse_nested_block(|i| {
                let res = Self::parse_atan2(i, parse_ident)?;
                if let Some(v) = V::try_from_angle(res) {
                    return Ok(Calc::Value(Box::new(v)));
                }
                Err(i.new_custom_error(css::ParserError::invalid_value))
            }),
            CalcUnit::Pow => input.parse_nested_block(|i| {
                let a = Self::parse_numeric(i, parse_ident)?;
                i.expect_comma()?;
                let b = Self::parse_numeric(i, parse_ident)?;
                let power = a.powf(b);
                i.input.extreme_calc_numbers += u64::from(a != 0.0 && !power.is_normal());
                Ok(Calc::Number(power))
            }),
            CalcUnit::Log => input.parse_nested_block(|i| {
                let value = Self::parse_numeric(i, parse_ident)?;
                if i.try_parse(|p| p.expect_comma()).is_ok() {
                    let base = Self::parse_numeric(i, parse_ident)?;
                    return Ok(Calc::Number(value.log(base)));
                }
                Ok(Calc::Number(value.ln()))
            }),
            CalcUnit::Sqrt => Self::parse_numeric_fn(input, NumericFnOp::Sqrt, parse_ident),
            CalcUnit::Exp => Self::parse_numeric_fn(input, NumericFnOp::Exp, parse_ident),
            CalcUnit::Hypot => input.parse_nested_block(|i| {
                let mut args = i.parse_comma_separated(|i| Self::parse_sum(i, parse_ident))?;
                if let Some(v) = Self::parse_hypot(&mut args) {
                    return Ok(v);
                }
                Ok(Calc::Function(Box::new(MathFunction::Hypot(args))))
            }),
            CalcUnit::Abs => input.parse_nested_block(|i| {
                let v = Self::parse_sum(i, parse_ident)?;
                Ok(if let Some(vv) = Self::apply_map(&v, absf) {
                    vv
                } else {
                    Calc::Function(Box::new(MathFunction::Abs(v)))
                })
            }),
            CalcUnit::Sign => input.parse_nested_block(|i| {
                let v = Self::parse_sum(i, parse_ident)?;
                match &v {
                    Calc::Number(n) => return Ok(Calc::Number(std_math_sign(*n))),
                    Calc::Value(v2) | Calc::Quotient { dividend: v2, .. } => {
                        // First map so we ignore percentages, which must be resolved to their
                        // computed value in order to determine the sign.
                        if let Some(new_v) = v2.try_map(std_math_sign) {
                            // sign() alwasy resolves to a number.
                            return Ok(Calc::Number(new_v.try_sign().unwrap_or_else(|| {
                                panic!("sign() always resolves to a number.")
                            })));
                        }
                    }
                    _ => {}
                }
                Ok(Calc::Function(Box::new(MathFunction::Sign(v))))
            }),
        }
    }

    /// A sum or a product is only valid inside a math function.
    fn single_argument(arg: Self) -> Self {
        match arg {
            Calc::Sum(_) | Calc::Product { .. } | Calc::Quotient { .. } => {
                Calc::Function(Box::new(MathFunction::Calc(arg)))
            }
            _ => arg,
        }
    }

    pub(crate) fn parse_numeric_fn<'bump>(
        input: &mut css::Parser<'_, 'bump>,
        op: NumericFnOp,
        parse_ident: ParseIdent<'_, V>,
    ) -> CssResult<'bump, Self> {
        input.parse_nested_block(|i| {
            let v = Self::parse_numeric(i, parse_ident)?;
            Ok(Calc::Number(match op {
                NumericFnOp::Sqrt => v.sqrt(),
                NumericFnOp::Exp => {
                    let power = v.exp();
                    i.input.extreme_calc_numbers += u64::from(!power.is_normal());
                    power
                }
            }))
        })
    }

    pub(crate) fn parse_math_fn<'bump, OC: Copy>(
        input: &mut css::Parser<'_, 'bump>,
        ctx_for_op_and_fallback: OC,
        op: fn(OC, f32, f32) -> f32,
        fallback: fn(OC, Self, Self) -> MathFunction<V>,
        parse_ident: ParseIdent<'_, V>,
    ) -> CssResult<'bump, Self> {
        let a = Self::parse_sum(input, parse_ident)?;
        input.expect_comma()?;
        let b = Self::parse_sum(input, parse_ident)?;

        let val = Self::apply_op(&a, &b, ctx_for_op_and_fallback, op)
            .unwrap_or_else(|| Calc::Function(Box::new(fallback(ctx_for_op_and_fallback, a, b))));

        Ok(val)
    }

    #[inline(never)]
    pub(crate) fn parse_sum<'bump>(
        input: &mut css::Parser<'_, 'bump>,
        parse_ident: ParseIdent<'_, V>,
    ) -> CssResult<'bump, Self> {
        let mut cur = Self::parse_product(input, parse_ident)?;
        loop {
            let start = input.state();
            let tok = match input.next_including_whitespace() {
                Ok(vv) => vv,
                Err(_) => {
                    input.reset(&start);
                    break;
                }
            };

            if matches!(tok, css::Token::Whitespace(_)) {
                if input.is_exhausted() {
                    break; // allow trailing whitespace
                }
                let next_tok = *input.next()?;
                let next = if matches!(next_tok, css::Token::Delim(c) if c == b'+' as u32) {
                    Self::parse_product(input, parse_ident)?
                } else if matches!(next_tok, css::Token::Delim(c) if c == b'-' as u32) {
                    Self::parse_product(input, parse_ident)?.mul_f32(-1.0)
                } else {
                    return Err(input.new_unexpected_token_error(next_tok));
                };
                cur = match cur.combine(&next) {
                    Some(combined) => combined,
                    None if V::CAN_HOLD_CALC => cur.add(next),
                    None => return Err(input.new_custom_error(css::ParserError::invalid_value)),
                };
                continue;
            }
            input.reset(&start);
            break;
        }

        Ok(cur)
    }

    #[inline(never)]
    pub(crate) fn parse_product<'bump>(
        input: &mut css::Parser<'_, 'bump>,
        parse_ident: ParseIdent<'_, V>,
    ) -> CssResult<'bump, Self> {
        let mut node = Self::parse_value(input, parse_ident)?;
        // A sum can have any number of functions, so they are multiplied once.
        let mut factor = 1.0;
        loop {
            input.input.extreme_calc_numbers +=
                u64::from(node.has_extreme_number() || is_extreme(factor));
            let start = input.state();
            let tok = match input.next() {
                Ok(vv) => vv,
                Err(_) => {
                    input.reset(&start);
                    break;
                }
            };

            if matches!(tok, css::Token::Delim(c) if *c == b'*' as u32) {
                // At least one of the operands must be a number.
                let rhs = Self::parse_value(input, parse_ident)?;
                input.input.extreme_calc_numbers += u64::from(rhs.has_extreme_number());
                if let (Calc::Sum(sum), &Calc::Number(n)) = (&mut node, &rhs) {
                    sum.map_values(Self::mul_f32, n);
                    factor *= n;
                } else if let Calc::Number(n) = rhs {
                    node = node.mul_f32(n);
                } else if let Calc::Number(val) = node {
                    node = rhs;
                    node = node.mul_f32(val);
                } else {
                    return Err(input.new_unexpected_token_error(css::Token::Delim(b'*' as u32)));
                }
            } else if matches!(tok, css::Token::Delim(c) if *c == b'/' as u32) {
                let rhs = Self::parse_value(input, parse_ident)?;
                input.input.extreme_calc_numbers += u64::from(rhs.has_extreme_number());
                if let Calc::Number(val) = rhs {
                    if !(1.0 / val).is_infinite() || (V::CAN_HOLD_CALC && val != 0.0) {
                        if let Calc::Sum(sum) = &mut node {
                            sum.map_values(Self::div_f32, val);
                            factor *= 1.0 / val;
                        } else {
                            node = node.div_f32(val);
                        }
                        continue;
                    }
                }
                return Err(input.new_custom_error(css::ParserError::invalid_value));
            } else {
                input.reset(&start);
                break;
            }
        }
        if let Calc::Sum(sum) = &mut node
            && factor != 1.0
        {
            sum.mul_others(factor);
            input.input.extreme_calc_numbers +=
                u64::from(sum.terms.iter().any(Self::has_extreme_number));
        }
        Ok(node)
    }

    #[inline(never)]
    pub(crate) fn parse_value<'bump>(
        input: &mut css::Parser<'_, 'bump>,
        parse_ident: ParseIdent<'_, V>,
    ) -> CssResult<'bump, Self> {
        let start = input.state();
        match input.next() {
            Ok(css::Token::Number(number)) => return Ok(Calc::Number(number.value)),
            Ok(css::Token::OpenParen) => {
                return input.parse_nested_block(|i| Self::parse_sum(i, parse_ident));
            }
            Ok(css::Token::Dimension(_) | css::Token::Percentage { .. }) => {
                input.reset(&start);
                return Ok(Calc::Value(Box::new(input.try_parse(V::parse)?)));
            }
            _ => input.reset(&start),
        }

        // Parse nested calc() and other math functions.
        match input.try_parse(Self::parse) {
            Ok(calc) => match calc {
                Calc::Function(f) => {
                    return match *f {
                        MathFunction::Calc(c) => Ok(c),
                        other => Ok(Calc::Function(Box::new(other))),
                    };
                }
                other => return Ok(other),
            },
            Err(e) => {
                // A math function token can only be parsed by `Self::parse`.
                // If that failed, none of the alternatives below can succeed
                // either, so return the error rather than falling through:
                // `V::parse` would re-enter the same nested block through
                // `Calc::parse` again, which makes deeply nested invalid
                // arguments exponentially slow to reject.
                let start = input.state();
                let failed_unit = match input.next() {
                    Ok(css::Token::Function(name)) => CalcUnit::get_any_case(name),
                    _ => None,
                };
                input.reset(&start);
                if let Some(unit) = failed_unit {
                    if unit.arg_parse_is_type_independent() {
                        input.note_math_fn_parse_failure();
                    }
                    return Err(e);
                }
            }
        }

        if let Ok(constant) = input.try_parse(Constant::parse) {
            return Ok(Calc::Number(constant.into_f32()));
        }

        let location = input.current_source_location();
        if let Ok(ident) = input.try_parse(|p| p.expect_ident()) {
            if let Some(c) = parse_ident(ident) {
                return Ok(c);
            }
            return Err(location.new_unexpected_token_error(css::Token::Ident(ident)));
        }

        let value = input.try_parse(|p| V::parse(p))?;
        Ok(Calc::Value(Box::new(value)))
    }

    pub(crate) fn parse_trig<'bump>(
        input: &mut css::Parser<'_, 'bump>,
        trig_fn_kind: TrigFnKind,
        to_angle: bool,
        parse_ident: ParseIdent<'_, V>,
    ) -> CssResult<'bump, Self> {
        let trig_fn = move |x: f32| -> f32 {
            match trig_fn_kind {
                TrigFnKind::Sin => x.sin(),
                TrigFnKind::Cos => x.cos(),
                TrigFnKind::Tan => x.tan(),
                TrigFnKind::Asin => x.asin(),
                TrigFnKind::Acos => x.acos(),
                TrigFnKind::Atan => x.atan(),
            }
        };

        input.parse_nested_block(|i| {
            let v = Calc::<Angle>::parse_sum(i, &Self::number_ident(parse_ident))?;

            let rad: f32 = 'rad: {
                match &v {
                    Calc::Value(angle) if !to_angle => {
                        let quarter_turns = angle.to_degrees() / 90.0;
                        if quarter_turns.fract() != 0.0 {
                            break 'rad trig_fn(angle.to_radians());
                        }
                        // The results are exact at a multiple of 90deg, which no f32 radian is.
                        const SIN_COS: [(f32, f32); 4] =
                            [(0.0, 1.0), (1.0, 0.0), (0.0, -1.0), (-1.0, 0.0)];
                        let (sin, cos) = SIN_COS[quarter_turns.rem_euclid(4.0) as usize];
                        break 'rad match trig_fn_kind {
                            TrigFnKind::Sin => sin,
                            TrigFnKind::Cos => cos,
                            // `+ 0.0` turns the -0 of tan(180deg) into 0.
                            _ => sin / cos + 0.0,
                        };
                    }
                    Calc::Number(n) => break 'rad trig_fn(*n),
                    _ => {}
                }
                return Err(i.new_custom_error(css::ParserError::invalid_value));
            };

            if to_angle && !rad.is_nan() {
                if let Some(val) = V::try_from_angle(Angle::Rad(rad)) {
                    return Ok(Calc::Value(Box::new(val)));
                }
                return Err(i.new_custom_error(css::ParserError::invalid_value));
            } else {
                return Ok(Calc::Number(rad));
            }
        })
    }

    /// Projects `Calc<V>::Number` idents into `Calc<W>::Number` for the
    /// number-only sub-parsers (trig, atan2, numeric).
    fn number_ident<'a, W>(
        parse_ident: ParseIdent<'a, V>,
    ) -> impl Fn(&[u8]) -> Option<Calc<W>> + 'a {
        move |ident| match parse_ident(ident)? {
            Calc::Number(n) => Some(Calc::Number(n)),
            _ => None,
        }
    }

    pub(crate) fn parse_atan2<'bump>(
        input: &mut css::Parser<'_, 'bump>,
        parse_ident: ParseIdent<'_, V>,
    ) -> CssResult<'bump, Angle> {
        let angle_ident = Self::number_ident::<Angle>(parse_ident);

        let before_args = input.state();
        let failures_before = input.math_fn_parse_failures();
        let hit_unrecoverable =
            |input: &css::Parser| input.math_fn_parse_failures() != failures_before;

        let reconcile = |input: &mut css::Parser<'_, 'bump>,
                         a: &Calc<Angle>,
                         b: &Calc<Angle>|
         -> CssResult<'bump, Angle> {
            if let (Calc::Value(av), Calc::Value(bv)) = (a, b) {
                if let Some(v) = av.try_op_to(&**bv, (), |_, x, y| Angle::Rad(x.atan2(y))) {
                    return Ok(v);
                }
            } else if let (Calc::Number(an), Calc::Number(bn)) = (a, b) {
                return Ok(Angle::Rad(an.atan2(*bn)));
            }
            Err(input.new_custom_error(css::ParserError::invalid_value))
        };

        match Calc::<Angle>::parse_sum(input, &angle_ident) {
            Ok(a) => {
                input.expect_comma()?;
                match Calc::<Angle>::parse_sum(input, &angle_ident) {
                    Ok(b) => {
                        if let Ok(v) = reconcile(input, &a, &b) {
                            return Ok(v);
                        }
                        return Err(input.new_custom_error(css::ParserError::invalid_value));
                    }
                    Err(e) => {
                        if hit_unrecoverable(input) {
                            return Err(e);
                        }
                        input.reset(&before_args);
                    }
                }
            }
            Err(e) => {
                if hit_unrecoverable(input) {
                    return Err(e);
                }
                input.reset(&before_args);
            }
        }

        for try_parse_args in [
            try_parse_atan2_args::<Length>,
            try_parse_atan2_args::<Percentage>,
            try_parse_atan2_args::<Time>,
        ] {
            let result = try_parse_args(input);
            if result.is_ok() || hit_unrecoverable(input) {
                return result;
            }
        }

        Calc::<CSSNumber>::parse_atan2_args(input, &Self::number_ident(parse_ident))
    }

    pub(crate) fn parse_atan2_args<'bump>(
        input: &mut css::Parser<'_, 'bump>,
        parse_ident: ParseIdent<'_, V>,
    ) -> CssResult<'bump, Angle> {
        let a = Self::parse_sum(input, parse_ident)?;
        input.expect_comma()?;
        let b = Self::parse_sum(input, parse_ident)?;

        if let (Some(av), Some(bv)) = (a.to_value(), b.to_value()) {
            if let Some(v) = av.try_op_to(&bv, (), |_, x, y| Angle::Rad(x.atan2(y))) {
                return Ok(v);
            }
        } else if let (Calc::Number(an), Calc::Number(bn)) = (&a, &b) {
            return Ok(Angle::Rad(an.atan2(*bn)));
        } else {
            // doo nothing
        }

        // We don't have a way to represent arguments that aren't angles, so just error.
        // This will fall back to an unparsed property, leaving the atan2() function intact.
        Err(input.new_custom_error(css::ParserError::invalid_value))
    }

    pub(crate) fn parse_numeric<'bump>(
        input: &mut css::Parser<'_, 'bump>,
        parse_ident: ParseIdent<'_, V>,
    ) -> CssResult<'bump, f32> {
        let v: Calc<CSSNumber> =
            Calc::<CSSNumber>::parse_sum(input, &Self::number_ident(parse_ident))?;
        let val = match v {
            Calc::Number(n) => n,
            Calc::Value(v) => *v,
            _ => return Err(input.new_custom_error(css::ParserError::invalid_value)),
        };
        Ok(val)
    }

    pub(crate) fn parse_hypot(args: &mut [Self]) -> Option<Self> {
        if args.len() == 1 {
            let v = core::mem::replace(&mut args[0], Calc::Number(0.0));
            return Some(Self::single_argument(v));
        }

        if let [first, second] = args {
            return Self::apply_op(first, second, (), |_, a, b| hypot((), a, b));
        }

        let mut i: usize = 0;
        let first = Self::apply_map(&args[0], powi2)?;
        i += 1;
        let mut errored = false;
        let mut sum = first;
        for arg in &args[i..] {
            let Some(next) = Self::apply_op(&sum, arg, (), |_, a, b| a + b.powf(2.0)) else {
                errored = true;
                break;
            };
            sum = next;
        }

        if errored {
            return None;
        }

        Self::apply_map(&sum, sqrtf32)
    }

    pub(crate) fn apply_op<OC: Copy>(
        a: &Self,
        b: &Self,
        ctx: OC,
        op: fn(OC, f32, f32) -> f32,
    ) -> Option<Self> {
        if let (Some(av), Some(bv)) = (a.to_value(), b.to_value()) {
            if let Some(v) = av.try_op(&bv, ctx, op) {
                return Some(Calc::Value(Box::new(v)));
            }
            return None;
        }

        if let (Calc::Number(an), Calc::Number(bn)) = (a, b) {
            return Some(Calc::Number(op(ctx, *an, *bn)));
        }

        None
    }

    pub(crate) fn apply_map(this: &Self, op: fn(f32) -> f32) -> Option<Self> {
        match this {
            Calc::Number(n) => Some(Calc::Number(op(*n))),
            _ => Some(Calc::Value(Box::new(this.to_value()?.try_map(op)?))),
        }
    }

    pub fn to_css(&self, dest: &mut Printer) -> Result<(), PrintErr> {
        let was_in_calc = dest.in_calc;
        dest.in_calc = true;

        let res = self.to_css_impl(dest);

        dest.in_calc = was_in_calc;
        res
    }

    pub(crate) fn to_css_impl(&self, dest: &mut Printer) -> Result<(), PrintErr> {
        match self {
            Calc::Value(v) => v.to_css(dest),
            Calc::Number(n) => CSSNumberFns::to_css(*n, dest),
            Calc::Sum(sum) => sum.to_css(dest),
            Calc::Quotient { dividend, divisor } => {
                dividend.to_css(dest)?;
                dest.delim(b'/', true)?;
                CSSNumberFns::to_css(*divisor, dest)
            }
            Calc::Product { number, expression } => {
                let num = *number;
                let calc = expression;
                if num.abs() < 1.0 {
                    let div = 1.0 / num;
                    calc.to_css(dest)?;
                    dest.delim(b'/', true)?;
                    CSSNumberFns::to_css(div, dest)?;
                } else {
                    CSSNumberFns::to_css(num, dest)?;
                    dest.delim(b'*', true)?;
                    calc.to_css(dest)?;
                }
                Ok(())
            }
            Calc::Function(f) => f.to_css(dest),
        }
    }

    pub(crate) fn try_sign(&self) -> Option<f32> {
        match self {
            Calc::Value(v) | Calc::Quotient { dividend: v, .. } => v.try_sign(),
            Calc::Number(n) => Some(css::signfns::sign_f32(*n)),
            _ => None,
        }
    }

    pub(crate) fn is_sign_negative(&self) -> bool {
        self.try_sign().is_some_and(|sign| sign < 0.0)
    }

    /// `None` unless the division prints more exactly than its result.
    fn quotient(dividend: V, divisor: f32) -> Option<Self> {
        let is_more_exact = |(), dividend: f32, _| {
            let (dividend, divisor) = (f64::from(dividend), f64::from(divisor));
            prints_rounded(dividend / divisor)
                && !prints_rounded(dividend)
                && !prints_rounded(divisor)
        };
        let is_kept = V::CAN_HOLD_CALC
            && divisor.abs() > 1.0
            && dividend.try_op_to(&dividend, (), is_more_exact)?;
        is_kept.then(|| Calc::Quotient {
            dividend: Box::new(dividend.mul_f32(divisor.signum())),
            divisor: divisor.abs(),
        })
    }

    fn div_f32(self, other: f32) -> Self {
        self.to_fraction()
            .and_then(|(dividend, divisor)| Self::quotient(dividend, divisor * other))
            .unwrap_or_else(|| self.mul_f32(1.0 / other))
    }

    pub(crate) fn mul_f32(self, other: f32) -> Self {
        if other == 1.0 {
            return self;
        }

        match self {
            // PERF: why not reuse the allocation here?
            Calc::Value(v) => Calc::Value(Box::new(Self::mul_value_f32(*v, other))),
            Calc::Number(n) => Calc::Number(n * other),
            Calc::Sum(mut sum) => {
                sum.map_values(Self::mul_f32, other);
                sum.mul_others(other);
                Calc::Sum(sum)
            }
            Calc::Quotient { dividend, divisor } => {
                Self::quotient(V::clone(&dividend).mul_f32(other), divisor)
                    .unwrap_or_else(|| Calc::Value(dividend).mul_f32(1.0 / divisor).mul_f32(other))
            }
            Calc::Product { number, expression } => {
                let num = number * other;
                if num == 1.0 {
                    return *expression;
                }
                Calc::Product {
                    number: num,
                    expression,
                }
            }
            Calc::Function(f) => match *f {
                // PERF: why not reuse the allocation here?
                MathFunction::Calc(c) => {
                    Calc::Function(Box::new(MathFunction::Calc(c.mul_f32(other))))
                }
                other_fn => Calc::Product {
                    number: other,
                    expression: Box::new(Calc::Function(Box::new(other_fn))),
                },
            },
        }
    }

    /// Orders two values with compatible units or two numbers, never a number and a value.
    fn partial_cmp_args(a: &Self, b: &Self) -> Option<Ordering> {
        match (a, b) {
            (Calc::Value(a), Calc::Value(b)) => protocol::PartialCmp::partial_cmp(&**a, &**b),
            (Calc::Number(a), Calc::Number(b)) => protocol::PartialCmp::partial_cmp(a, b),
            (Calc::Quotient { .. }, _) | (_, Calc::Quotient { .. }) if V::CAN_HOLD_CALC => {
                protocol::PartialCmp::partial_cmp(&a.to_value()?, &b.to_value()?)
            }
            _ => None,
        }
    }

    /// PERF:
    /// I don't like how this function requires allocating a second ArrayList
    /// I am pretty sure we could do this reduction in place, or do it as the
    /// arguments are being parsed.
    fn reduce_args(args: &mut Vec<Self>, order: Ordering) {
        // Keeps one argument per comparable group: min(1px, 1em, 2px, 3in) => min(1px, 1em).
        let mut reduced: Vec<Self> = Vec::new();

        'args: for arg in args.drain(..) {
            for kept in reduced.iter_mut() {
                match Self::partial_cmp_args(&arg, kept) {
                    Some(ord) if ord == order => {
                        *kept = arg;
                        continue 'args;
                    }
                    Some(_) => continue 'args,
                    None => {}
                }
            }
            reduced.push(arg);
        }

        *args = reduced;
    }

    pub(crate) fn is_compatible(&self, browsers: &css::targets::Browsers) -> bool {
        match self {
            Calc::Sum(sum) => sum.terms.iter().all(|term| term.is_compatible(browsers)),
            Calc::Product { expression, .. } => expression.is_compatible(browsers),
            Calc::Function(f) => f.is_compatible(browsers),
            Calc::Value(v) | Calc::Quotient { dividend: v, .. } => v.is_compatible(browsers),
            Calc::Number(_) => true,
        }
    }
}

#[inline]
fn try_parse_atan2_args<'bump, Value: CalcValue>(
    input: &mut css::Parser<'_, 'bump>,
) -> CssResult<'bump, Angle> {
    input.try_parse(|i| {
        let extreme_numbers = i.input.extreme_calc_numbers;
        let angle = Calc::<Value>::parse_atan2_args(i, &|_| None)?;
        // An `Angle` cannot stay as written.
        if i.input.extreme_calc_numbers != extreme_numbers {
            return Err(i.new_custom_error(css::ParserError::invalid_value));
        }
        Ok(angle)
    })
}

#[derive(Copy, Clone)]
pub enum NumericFnOp {
    Sqrt,
    Exp,
}

#[derive(Copy, Clone)]
pub enum TrigFnKind {
    Sin,
    Cos,
    Tan,
    Asin,
    Acos,
    Atan,
}

/// A CSS math function.
///
/// Math functions may be used in most properties and values that accept numeric
/// values, including lengths, percentages, angles, times, etc.
pub enum MathFunction<V> {
    /// The `calc()` function.
    Calc(Calc<V>),
    /// The `min()` function.
    Min(Vec<Calc<V>>),
    /// The `max()` function.
    Max(Vec<Calc<V>>),
    /// The `clamp()` function.
    Clamp {
        min: Calc<V>,
        center: Calc<V>,
        max: Calc<V>,
    },
    /// The `round()` function.
    Round {
        strategy: RoundingStrategy,
        value: Calc<V>,
        interval: Calc<V>,
    },
    /// The `rem()` function.
    Rem { dividend: Calc<V>, divisor: Calc<V> },
    /// The `mod()` function.
    Mod { dividend: Calc<V>, divisor: Calc<V> },
    /// The `abs()` function.
    Abs(Calc<V>),
    /// The `sign()` function.
    Sign(Calc<V>),
    /// The `hypot()` function.
    Hypot(Vec<Calc<V>>),
    /// Any of them, as its source text.
    AsWritten(Box<[u8]>),
}

impl<V: PartialEq + Clone> PartialEq for MathFunction<V> {
    fn eq(&self, other: &Self) -> bool {
        // Bounds only on `V: PartialEq` so `Calc<V>: PartialEq` (above)
        // closes without `CalcValue`.
        match (self, other) {
            (MathFunction::Calc(a), MathFunction::Calc(b)) => a == b,
            (MathFunction::AsWritten(a), MathFunction::AsWritten(b)) => a == b,
            (MathFunction::Min(a), MathFunction::Min(b)) => a == b,
            (MathFunction::Max(a), MathFunction::Max(b)) => a == b,
            (
                MathFunction::Clamp {
                    min: a0,
                    center: a1,
                    max: a2,
                },
                MathFunction::Clamp {
                    min: b0,
                    center: b1,
                    max: b2,
                },
            ) => a0 == b0 && a1 == b1 && a2 == b2,
            (
                MathFunction::Round {
                    strategy: as_,
                    value: av,
                    interval: ai,
                },
                MathFunction::Round {
                    strategy: bs,
                    value: bv,
                    interval: bi,
                },
            ) => as_ == bs && av == bv && ai == bi,
            (
                MathFunction::Rem {
                    dividend: ad,
                    divisor: av,
                },
                MathFunction::Rem {
                    dividend: bd,
                    divisor: bv,
                },
            ) => ad == bd && av == bv,
            (
                MathFunction::Mod {
                    dividend: ad,
                    divisor: av,
                },
                MathFunction::Mod {
                    dividend: bd,
                    divisor: bv,
                },
            ) => ad == bd && av == bv,
            (MathFunction::Abs(a), MathFunction::Abs(b)) => a == b,
            (MathFunction::Sign(a), MathFunction::Sign(b)) => a == b,
            (MathFunction::Hypot(a), MathFunction::Hypot(b)) => a == b,
            _ => false,
        }
    }
}

impl<V> MathFunction<V> {
    pub(crate) fn deep_clone(&self) -> Self
    where
        V: Clone,
    {
        match self {
            MathFunction::Calc(calc) => MathFunction::Calc(calc.deep_clone()),
            MathFunction::Min(min) => MathFunction::Min(min.clone()),
            MathFunction::Max(max) => MathFunction::Max(max.clone()),
            MathFunction::Clamp { min, center, max } => MathFunction::Clamp {
                min: min.deep_clone(),
                center: center.deep_clone(),
                max: max.deep_clone(),
            },
            MathFunction::Round {
                strategy,
                value,
                interval,
            } => MathFunction::Round {
                strategy: *strategy,
                value: value.deep_clone(),
                interval: interval.deep_clone(),
            },
            MathFunction::Rem { dividend, divisor } => MathFunction::Rem {
                dividend: dividend.deep_clone(),
                divisor: divisor.deep_clone(),
            },
            MathFunction::Mod { dividend, divisor } => MathFunction::Mod {
                dividend: dividend.deep_clone(),
                divisor: divisor.deep_clone(),
            },
            MathFunction::Abs(abs) => MathFunction::Abs(abs.deep_clone()),
            MathFunction::Sign(sign) => MathFunction::Sign(sign.deep_clone()),
            MathFunction::Hypot(hyp) => MathFunction::Hypot(hyp.clone()),
            MathFunction::AsWritten(text) => MathFunction::AsWritten(text.clone()),
        }
    }

    // Owned Vec/Calc fields are freed by Drop. No explicit impl.

    pub fn to_css(&self, dest: &mut Printer) -> Result<(), PrintErr>
    where
        V: CalcValue,
    {
        match self {
            MathFunction::AsWritten(text) => dest.write_bytes(text),
            MathFunction::Calc(calc) => {
                dest.write_str("calc(")?;
                calc.to_css(dest)?;
                dest.write_char(b')')
            }
            MathFunction::Min(args) => {
                dest.write_str("min(")?;
                dest.write_comma_separated(args, |d, arg| arg.to_css(d))?;
                dest.write_char(b')')
            }
            MathFunction::Max(args) => {
                dest.write_str("max(")?;
                dest.write_comma_separated(args, |d, arg| arg.to_css(d))?;
                dest.write_char(b')')
            }
            MathFunction::Clamp { min, center, max } => {
                dest.write_str("clamp(")?;
                min.to_css(dest)?;
                dest.delim(b',', false)?;
                center.to_css(dest)?;
                dest.delim(b',', false)?;
                max.to_css(dest)?;
                dest.write_char(b')')
            }
            MathFunction::Round {
                strategy,
                value,
                interval,
            } => {
                dest.write_str("round(")?;
                if *strategy != RoundingStrategy::default() {
                    strategy.to_css(dest)?;
                    dest.delim(b',', false)?;
                }
                value.to_css(dest)?;
                dest.delim(b',', false)?;
                interval.to_css(dest)?;
                dest.write_char(b')')
            }
            MathFunction::Rem { dividend, divisor } => {
                dest.write_str("rem(")?;
                dividend.to_css(dest)?;
                dest.delim(b',', false)?;
                divisor.to_css(dest)?;
                dest.write_char(b')')
            }
            MathFunction::Mod { dividend, divisor } => {
                dest.write_str("mod(")?;
                dividend.to_css(dest)?;
                dest.delim(b',', false)?;
                divisor.to_css(dest)?;
                dest.write_char(b')')
            }
            MathFunction::Abs(v) => {
                dest.write_str("abs(")?;
                v.to_css(dest)?;
                dest.write_char(b')')
            }
            MathFunction::Sign(v) => {
                dest.write_str("sign(")?;
                v.to_css(dest)?;
                dest.write_char(b')')
            }
            MathFunction::Hypot(args) => {
                dest.write_str("hypot(")?;
                dest.write_comma_separated(args, |d, arg| arg.to_css(d))?;
                dest.write_char(b')')
            }
        }
    }

    pub(crate) fn is_compatible(&self, browsers: &css::targets::Browsers) -> bool
    where
        V: CalcValue,
    {
        use crate::compat::Feature as F;
        match self {
            MathFunction::AsWritten(_) => false,
            MathFunction::Calc(c) => {
                F::CalcFunction.is_compatible(browsers) && c.is_compatible(browsers)
            }
            MathFunction::Min(m) => {
                F::MinFunction.is_compatible(browsers)
                    && m.iter().all(|arg| arg.is_compatible(browsers))
            }
            MathFunction::Max(m) => {
                F::MaxFunction.is_compatible(browsers)
                    && m.iter().all(|arg| arg.is_compatible(browsers))
            }
            MathFunction::Clamp { min, center, max } => {
                F::ClampFunction.is_compatible(browsers)
                    && min.is_compatible(browsers)
                    && center.is_compatible(browsers)
                    && max.is_compatible(browsers)
            }
            MathFunction::Round {
                value, interval, ..
            } => {
                F::RoundFunction.is_compatible(browsers)
                    && value.is_compatible(browsers)
                    && interval.is_compatible(browsers)
            }
            MathFunction::Rem { dividend, divisor } => {
                F::RemFunction.is_compatible(browsers)
                    && dividend.is_compatible(browsers)
                    && divisor.is_compatible(browsers)
            }
            MathFunction::Mod { dividend, divisor } => {
                F::ModFunction.is_compatible(browsers)
                    && dividend.is_compatible(browsers)
                    && divisor.is_compatible(browsers)
            }
            MathFunction::Abs(a) => {
                F::AbsFunction.is_compatible(browsers) && a.is_compatible(browsers)
            }
            MathFunction::Sign(s) => {
                F::SignFunction.is_compatible(browsers) && s.is_compatible(browsers)
            }
            MathFunction::Hypot(h) => {
                F::HypotFunction.is_compatible(browsers)
                    && h.iter().all(|arg| arg.is_compatible(browsers))
            }
        }
    }
}

/// A [rounding strategy](https://www.w3.org/TR/css-values-4/#typedef-rounding-strategy),
/// as used in the `round()` function.
#[derive(Copy, Clone, PartialEq, Eq, Default, css::DefineEnumProperty)]
pub enum RoundingStrategy {
    /// Round to the nearest integer.
    #[default]
    Nearest,
    /// Round up (ceil).
    Up,
    /// Round down (floor).
    Down,
    /// Round toward zero (truncate).
    ToZero,
}

fn arr2<T>(a: T, b: T) -> Vec<T> {
    vec![a, b]
}

/// The sign of the step is ignored, and a tie goes up.
fn round(strategy: RoundingStrategy, value: f32, to: f32) -> f32 {
    let step = to.abs();
    let v = value / step;
    match strategy {
        RoundingStrategy::Down => v.floor() * step,
        RoundingStrategy::Up => v.ceil() * step,
        RoundingStrategy::Nearest => (v + 0.5).floor() * step,
        RoundingStrategy::ToZero => v.trunc() * step,
    }
}

fn hypot(_: (), a: f32, b: f32) -> f32 {
    a.hypot(b)
}

fn powi2(v: f32) -> f32 {
    v.powf(2.0)
}

fn sqrtf32(v: f32) -> f32 {
    v.sqrt()
}

/// Returns -1.0, 0.0, or 1.0 (NOT Rust's `f32::signum`, which
/// returns ±1.0 for ±0.0).
fn std_math_sign(v: f32) -> f32 {
    if v > 0.0 {
        1.0
    } else if v < 0.0 {
        -1.0
    } else {
        v // preserves ±0.0 / NaN
    }
}

/// A mathematical constant.
#[derive(Copy, Clone, PartialEq, Eq, css::DefineEnumProperty)]
pub enum Constant {
    /// The base of the natural logarithm
    E,
    /// The ratio of a circle's circumference to its diameter
    Pi,
    /// infinity
    Infinity,
    /// -infinity
    #[css(keyword = "-infinity")]
    NegInfinity,
    /// Not a number.
    Nan,
}

impl Constant {
    pub(crate) fn into_f32(self) -> f32 {
        match self {
            Constant::E => core::f32::consts::E,
            Constant::Pi => core::f32::consts::PI,
            Constant::Infinity => f32::INFINITY,
            Constant::NegInfinity => f32::NEG_INFINITY,
            Constant::Nan => f32::NAN,
        }
    }
}

fn absf(a: f32) -> f32 {
    a.abs()
}

// ───────────────────────── CalcValue impls ─────────────────────────────────
// One impl per concrete `V` that `Calc<V>` is instantiated with. The
// numeric-protocol surface (`mul_f32`/`try_sign`/`try_map`/`try_op{,_to}`/
// `partial_cmp`/`try_from_angle`/`parse`/`to_css`/`is_compatible`) is
// satisfied via `crate::values::protocol::*` supertraits; only the
// calc-specific methods live here.
//
// Any type whose protocol impls don't already exist elsewhere gets them
// immediately below its `CalcValue` impl as one-line forwarders to the
// inherent method.

impl CalcValue for CSSNumber {
    #[inline]
    fn add_internal(self, rhs: Self) -> Option<Self> {
        Some(self + rhs)
    }
}

impl CalcValue for Angle {
    #[inline]
    fn add_internal(self, rhs: Self) -> Option<Self> {
        Some(Angle::add_internal(self, rhs))
    }
}

// ─────────────────────────────────────────────────────────────────────────────
// `protocol::*` forwarder stamper for `CalcValue` leaf types.
//
// Each leaf
// opts in per-trait; only the listed arms are stamped — `Parse`/`ToCss`/
// `IsCompatible` already supplied by `impl_parse_tocss_via_inherent!` /
// `bridge_is_compatible!` stay out of the invocation.
//
// Arm vocab (each `arm: spec,` — trailing comma required):
//   mul_f32:        forward
//   partial_cmp:    forward
//   try_from_angle: forward | none
//   try_sign:       forward | <ident>   (ident = infallible inherent → `Some`)
//   try_map:        forward | <ident>
//   try_op:         forward | |rhs, ctx, f| { <body> }   (idents = param names;
//   try_op_to:      |rhs, ctx, f| { <body, generic R> }   captured for hygiene)
//   is_compatible:  forward | always_true
//   parse_to_css:   forward             (stamps both `Parse` + `ToCss`)
macro_rules! calc_protocol_forwarders {
    ($T:ty { $($arms:tt)* }) => { calc_protocol_forwarders!(@ $T; $($arms)*); };
    (@ $T:ty;) => {};
    (@ $T:ty; mul_f32: forward, $($r:tt)*) => {
        impl protocol::MulF32 for $T { #[inline] fn mul_f32(self, rhs: f32) -> Self { <$T>::mul_f32(self, rhs) } }
        calc_protocol_forwarders!(@ $T; $($r)*);
    };
    (@ $T:ty; partial_cmp: forward, $($r:tt)*) => {
        impl protocol::PartialCmp for $T { #[inline] fn partial_cmp(&self, rhs: &Self) -> Option<Ordering> { <$T>::partial_cmp(self, rhs) } }
        calc_protocol_forwarders!(@ $T; $($r)*);
    };
    (@ $T:ty; partial_cmp: forward_copy, $($r:tt)*) => {
        impl protocol::PartialCmp for $T { #[inline] fn partial_cmp(&self, rhs: &Self) -> Option<Ordering> { <$T>::partial_cmp(*self, *rhs) } }
        calc_protocol_forwarders!(@ $T; $($r)*);
    };
    (@ $T:ty; try_from_angle: forward, $($r:tt)*) => {
        impl protocol::TryFromAngle for $T { #[inline] fn try_from_angle(a: Angle) -> Option<Self> { <$T>::try_from_angle(a) } }
        calc_protocol_forwarders!(@ $T; $($r)*);
    };
    (@ $T:ty; try_from_angle: none, $($r:tt)*) => {
        impl protocol::TryFromAngle for $T { #[inline] fn try_from_angle(_: Angle) -> Option<Self> { None } }
        calc_protocol_forwarders!(@ $T; $($r)*);
    };
    (@ $T:ty; try_sign: forward, $($r:tt)*) => {
        impl protocol::TrySign for $T { #[inline] fn try_sign(&self) -> Option<f32> { <$T>::try_sign(self) } }
        calc_protocol_forwarders!(@ $T; $($r)*);
    };
    (@ $T:ty; try_sign: $m:ident, $($r:tt)*) => {
        impl protocol::TrySign for $T { #[inline] fn try_sign(&self) -> Option<f32> { Some(self.$m()) } }
        calc_protocol_forwarders!(@ $T; $($r)*);
    };
    (@ $T:ty; try_map: forward, $($r:tt)*) => {
        impl protocol::TryMap for $T { #[inline] fn try_map(&self, f: impl Fn(f32) -> f32) -> Option<Self> { <$T>::try_map(self, f) } }
        calc_protocol_forwarders!(@ $T; $($r)*);
    };
    (@ $T:ty; try_map: forward_copy, $($r:tt)*) => {
        impl protocol::TryMap for $T { #[inline] fn try_map(&self, f: impl Fn(f32) -> f32) -> Option<Self> { <$T>::try_map(*self, f) } }
        calc_protocol_forwarders!(@ $T; $($r)*);
    };
    (@ $T:ty; try_map: $m:ident, $($r:tt)*) => {
        impl protocol::TryMap for $T { #[inline] fn try_map(&self, f: impl Fn(f32) -> f32) -> Option<Self> { Some(self.$m(f)) } }
        calc_protocol_forwarders!(@ $T; $($r)*);
    };
    (@ $T:ty; try_op: forward, $($r:tt)*) => {
        impl protocol::TryOp for $T {
            #[inline] fn try_op<C>(&self, rhs: &Self, ctx: C, f: impl Fn(C, f32, f32) -> f32) -> Option<Self> { <$T>::try_op(*self, *rhs, ctx, f) }
        }
        calc_protocol_forwarders!(@ $T; $($r)*);
    };
    // Closure-ish syntax so `$this/$rhs/$ctx/$f` carry call-site hygiene into
    // the param list (macro_rules! fn-params are hygienic — `self` does not
    // resolve in a `:block` from the call site, so the caller binds it via
    // `$this`).
    (@ $T:ty; try_op: |$this:ident, $rhs:ident, $ctx:ident, $f:ident| $body:block, $($r:tt)*) => {
        impl protocol::TryOp for $T {
            #[inline] fn try_op<C>(&self, $rhs: &Self, $ctx: C, $f: impl Fn(C, f32, f32) -> f32) -> Option<Self> {
                let $this = self;
                $body
            }
        }
        calc_protocol_forwarders!(@ $T; $($r)*);
    };
    (@ $T:ty; try_op_to: |$this:ident, $rhs:ident, $ctx:ident, $f:ident| $body:block, $($r:tt)*) => {
        impl protocol::TryOpTo for $T {
            #[inline] fn try_op_to<R, C>(&self, $rhs: &Self, $ctx: C, $f: impl Fn(C, f32, f32) -> R) -> Option<R> {
                let $this = self;
                $body
            }
        }
        calc_protocol_forwarders!(@ $T; $($r)*);
    };
    (@ $T:ty; is_compatible: forward, $($r:tt)*) => {
        impl protocol::IsCompatible for $T { #[inline] fn is_compatible(&self, b: &css::targets::Browsers) -> bool { <$T>::is_compatible(self, b) } }
        calc_protocol_forwarders!(@ $T; $($r)*);
    };
    (@ $T:ty; is_compatible: always_true, $($r:tt)*) => {
        impl protocol::IsCompatible for $T { #[inline] fn is_compatible(&self, _: &css::targets::Browsers) -> bool { true } }
        calc_protocol_forwarders!(@ $T; $($r)*);
    };
    (@ $T:ty; parse_to_css: forward, $($r:tt)*) => {
        impl<'bump> protocol::Parse<'bump> for $T { #[inline] fn parse(input: &mut css::Parser<'_, 'bump>) -> CssResult<'bump, Self> { <$T>::parse(input) } }
        impl protocol::ToCss for $T { #[inline] fn to_css(&self, dest: &mut Printer) -> Result<(), PrintErr> { <$T>::to_css(self, dest) } }
        calc_protocol_forwarders!(@ $T; $($r)*);
    };
    (@ $T:ty; parse_to_css: forward_copy, $($r:tt)*) => {
        impl<'bump> protocol::Parse<'bump> for $T { #[inline] fn parse(input: &mut css::Parser<'_, 'bump>) -> CssResult<'bump, Self> { <$T>::parse(input) } }
        impl protocol::ToCss for $T { #[inline] fn to_css(&self, dest: &mut Printer) -> Result<(), PrintErr> { <$T>::to_css(*self, dest) } }
        calc_protocol_forwarders!(@ $T; $($r)*);
    };
}

calc_protocol_forwarders!(Percentage {
    mul_f32: forward,
    try_from_angle: none,
    try_sign: sign,
    try_map: forward_copy,
    try_op: forward,
    try_op_to: |this, rhs, ctx, f| { Some(this.op_to(*rhs, ctx, f)) },
    partial_cmp: forward_copy,
    is_compatible: always_true,
    parse_to_css: forward_copy,
});
impl CalcValue for Percentage {
    #[inline]
    fn add_internal(self, rhs: Self) -> Option<Self> {
        Some(Percentage::add_internal(self, rhs))
    }
}

calc_protocol_forwarders!(Time {
    mul_f32: forward,
    try_from_angle: none,
    try_sign: sign,
    try_map: map,
    try_op: |this, rhs, ctx, f| {
        // Inline `Time::op` body so `ctx` (no `Copy` bound) is consumed once.
        Some(match (*this, *rhs) {
            (Time::Seconds(a), Time::Seconds(b)) => Time::Seconds(f(ctx, a, b)),
            (Time::Milliseconds(a), Time::Milliseconds(b)) => Time::Milliseconds(f(ctx, a, b)),
            (Time::Seconds(a), Time::Milliseconds(b)) => Time::Seconds(f(ctx, a, b / 1000.0)),
            (Time::Milliseconds(a), Time::Seconds(b)) => Time::Milliseconds(f(ctx, a, b * 1000.0)),
        })
    },
    try_op_to: |this, rhs, ctx, f| {
        Some(match (*this, *rhs) {
            (Time::Seconds(a), Time::Seconds(b)) => f(ctx, a, b),
            (Time::Milliseconds(a), Time::Milliseconds(b)) => f(ctx, a, b),
            (Time::Seconds(a), Time::Milliseconds(b)) => f(ctx, a, b / 1000.0),
            (Time::Milliseconds(a), Time::Seconds(b)) => f(ctx, a, b * 1000.0),
        })
    },
    partial_cmp: forward_copy,
    is_compatible: always_true,
});
impl CalcValue for Time {
    #[inline]
    fn add_internal(self, rhs: Self) -> Option<Self> {
        Some(Time::add_internal(self, rhs))
    }
}

calc_protocol_forwarders!(Length {
    mul_f32: forward,
    try_from_angle: none,
    try_sign: forward,
    try_map: forward,
    try_op: |this, rhs, ctx, f| {
        if let (Length::Value(a), Length::Value(b)) = (this, rhs) {
            return <LengthValue as protocol::TryOp>::try_op(a, b, ctx, f).map(Length::Value);
        }
        None
    },
    try_op_to: |this, rhs, ctx, f| {
        if let (Length::Value(a), Length::Value(b)) = (this, rhs) {
            return <LengthValue as protocol::TryOpTo>::try_op_to(a, b, ctx, f);
        }
        None
    },
    partial_cmp: forward,
});
impl CalcValue for Length {
    const CAN_HOLD_CALC: bool = true;
    #[inline]
    fn add_internal(self, rhs: Self) -> Option<Self> {
        self.try_add(&rhs)
    }
}

/// `protocol::*` + `CalcValue` impls for the two concrete `DimensionPercentage<D>`
/// instantiations that participate in `Calc<V>`. Kept as a macro (rather than
/// a blanket `impl<D: …>`) so coherence doesn't tangle with the `where Self:
/// CalcValue` bounds on the inherent methods these forward to. Trailing extra
/// arms (e.g. `parse_to_css: forward,`) are forwarded into
/// `calc_protocol_forwarders!` — `LengthPercentage` already gets `Parse`/`ToCss`
/// from `impl_parse_tocss_via_inherent!`, only `Angle` needs them stamped here.
macro_rules! dim_pct_protocol {
    ($D:ty $(, $($extra:tt)*)?) => {
        calc_protocol_forwarders!(DimensionPercentage<$D> {
            mul_f32: forward,
            try_from_angle: forward,
            try_sign: forward,
            try_map: forward,
            try_op: |this, rhs, ctx, f| {
                match (this, rhs) {
                    (DimensionPercentage::Dimension(a), DimensionPercentage::Dimension(b)) => {
                        Some(DimensionPercentage::Dimension(<$D as protocol::TryOp>::try_op(a, b, ctx, f)?))
                    }
                    (DimensionPercentage::Percentage(a), DimensionPercentage::Percentage(b)) => {
                        Some(DimensionPercentage::Percentage(Percentage { v: f(ctx, a.v, b.v) }))
                    }
                    _ => None,
                }
            },
            try_op_to: |this, rhs, ctx, f| {
                match (this, rhs) {
                    (DimensionPercentage::Dimension(a), DimensionPercentage::Dimension(b)) => {
                        <$D as protocol::TryOpTo>::try_op_to(a, b, ctx, f)
                    }
                    (DimensionPercentage::Percentage(a), DimensionPercentage::Percentage(b)) => {
                        Some(f(ctx, a.v, b.v))
                    }
                    _ => None,
                }
            },
            partial_cmp: forward,
            is_compatible: forward,
            $($($extra)*)?
        });
        impl CalcValue for DimensionPercentage<$D> {
            const CAN_HOLD_CALC: bool = true;
            #[inline] fn is_percentage(&self) -> bool { matches!(self, Self::Percentage(_)) }
            #[inline] fn add_internal(self, rhs: Self) -> Option<Self> { self.try_add(&rhs) }
        }
    };
}
dim_pct_protocol!(LengthValue);
dim_pct_protocol!(Angle, parse_to_css: forward,);
