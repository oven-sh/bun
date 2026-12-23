//! Resolves declarations and type nodes to types.

use super::aot::enum_constants::{
    ALL_RUN_TIME_INPUTS, READS_OTHER_FILE_OR_VARIABLE, run_time_inputs_of_operator,
};
use super::errors_aliases::SpecifierSite;
use super::errors_enums_names::{Location, is_ambient_enum, is_declared_before_use};
use super::errors_names_and_exports::fully_qualified_name_of;
use super::*;
use crate::bind::{Decl, PatParent, ScopeId, ScopeKind};
use crate::util::SharedSort;
use bun_core::strings;
use smallvec::SmallVec;

#[derive(Copy, Clone, Debug, PartialEq, Eq)]
pub struct Predicate {
    /// The index of the parameter it's about. `None` means `this`. `NO_PARAMETER` means the name
    /// doesn't match any parameter (1225).
    pub param: Option<usize>,
    /// `parameterName`. Empty for `this`.
    pub name: Atom,
    /// `None` for `asserts x`.
    pub ty: Option<TypeId>,
    pub asserts: bool,
}

impl Predicate {
    /// `parameterIndex` -1
    pub const NO_PARAMETER: usize = usize::MAX;
}

/// What `fillMissingTypeArguments` gives a parameter without a default.
#[derive(Copy, Clone, PartialEq, Eq)]
pub(super) enum MissingTypeArgument {
    Unknown,
    /// `isJavaScriptImplicitAny`. Also in place of a default identical to `unknown` or `{}`.
    Any,
}

impl MissingTypeArgument {
    pub(super) fn in_file(hir: &File) -> Self {
        match hir.is_js() {
            true => MissingTypeArgument::Any,
            false => MissingTypeArgument::Unknown,
        }
    }
}

/// `signature.thisParameter` in `Checker::resolved_parameter_types`.
const THIS_PARAMETER: u32 = u32::MAX;

/// What `sig_params_early` passes as the number of parameters. The type of one that has a default or a pattern for a name, and no
/// type annotation, isn't requested.
const TO_COUNT: usize = usize::MAX - 1;

/// The parameters whose types `sig_params_of_declaration` instantiates, besides a rest parameter.
#[derive(Copy, Clone)]
enum Read {
    /// See `sig_params_with_first`.
    First(usize),
    /// Only the parameter at this index, and the result contains no other.
    Only(usize),
}

impl Read {
    /// True if the result has the parameter at `index`.
    #[inline]
    fn has(self, index: usize) -> bool {
        match self {
            Read::First(_) => true,
            Read::Only(only) => index == only,
        }
    }

    /// True if the caller reads the type of the parameter at `index`, which isn't a rest parameter.
    #[inline]
    fn asks_for(self, index: usize) -> bool {
        match self {
            Read::First(count) => index < count,
            Read::Only(only) => index == only,
        }
    }
}

/// The enclosing type parameters that a piece of type syntax may reference.
#[derive(Default)]
struct Mentioned {
    /// The names of the enclosing type parameters. A type reference with any other name isn't
    /// resolved.
    candidates: SmallVec<[Atom; 8]>,
    /// The symbols that the type references with those names resolve to, and the type parameters
    /// declared by `infer`.
    type_params: SmallVec<[Sym; 8]>,
    this: bool,
    /// The scopes that declare the values queried with `typeof`. Their types can involve the type
    /// parameters visible from there.
    values_in: Vec<(FileId, ScopeId)>,
    /// The references can't be determined.
    everything: bool,
    /// `getOuterTypeParameters`: the `infer` type parameters of the conditional types around the
    /// syntax. `isTypeParameterPossiblyReferenced` never reaches their container, an `infer` type.
    enclosing_infer_params: SmallVec<[TypeId; 4]>,
}

/// One of the `type_params_in_scope` of a type node.
#[derive(Copy, Clone)]
struct OuterTypeParam {
    /// `None` for a `this` type.
    symbol: Option<Sym>,
    /// Its index among them.
    index: usize,
}

/// `toInt32` of jsnum.go
fn to_int32(n: f64) -> i32 {
    if !n.is_finite() {
        return 0;
    }
    (n.trunc() % 4294967296.0) as i64 as i32
}

const EXPONENT_MASK: u64 = 0x7FF << 52;

/// `normalize` of Go's math/bits.go
fn normalize(x: f64) -> (f64, i32) {
    if x.abs() < f64::MIN_POSITIVE {
        (x * (1u64 << 52) as f64, -52)
    } else {
        (x, 0)
    }
}

/// `math.Frexp`
fn frexp(f: f64) -> (f64, i32) {
    if f == 0.0 || !f.is_finite() {
        return (f, 0);
    }
    let (f, exponent) = normalize(f);
    let bits = f.to_bits();
    (
        f64::from_bits((bits & !EXPONENT_MASK) | (1022 << 52)),
        exponent + ((bits & EXPONENT_MASK) >> 52) as i32 - 1022,
    )
}

/// `math.Ldexp`
fn ldexp(frac: f64, exponent: i32) -> f64 {
    if frac == 0.0 || !frac.is_finite() {
        return frac;
    }
    let (frac, normalized_exponent) = normalize(frac);
    let bits = frac.to_bits();
    let mut exponent =
        exponent + normalized_exponent + ((bits & EXPONENT_MASK) >> 52) as i32 - 1023;
    if exponent < -1075 {
        return 0f64.copysign(frac);
    }
    if exponent > 1023 {
        return f64::INFINITY.copysign(frac);
    }
    let mut m = 1.0;
    if exponent < -1022 {
        exponent += 53;
        m = 1.0 / (1u64 << 53) as f64;
    }
    m * f64::from_bits((bits & !EXPONENT_MASK) | (((exponent + 1023) as u64) << 52))
}

const LN2_HI: f64 = 6.93147180369123816490e-01;
const LN2_LO: f64 = 1.90821492927058770002e-10;

/// `math.Log` as Go compiles it for arm64, where `x * y + z` is rounded once. For amd64 Go has
/// other code for it and for `math.Exp`, which rounds differently depending on the processor.
fn log(x: f64) -> f64 {
    const L1: f64 = 6.666666666666735130e-01;
    const L2: f64 = 3.999999999940941908e-01;
    const L3: f64 = 2.857142874366239149e-01;
    const L4: f64 = 2.222219843214978396e-01;
    const L5: f64 = 1.818357216161805012e-01;
    const L6: f64 = 1.531383769920937332e-01;
    const L7: f64 = 1.479819860511658591e-01;
    if x.is_nan() || x == f64::INFINITY {
        return x;
    }
    if x < 0.0 {
        return f64::NAN;
    }
    if x == 0.0 {
        return f64::NEG_INFINITY;
    }
    let (mut f1, mut ki) = frexp(x);
    if f1 < std::f64::consts::FRAC_1_SQRT_2 {
        f1 *= 2.0;
        ki -= 1;
    }
    let f = f1 - 1.0;
    let k = f64::from(ki);
    let s = f / (2.0 + f);
    let s2 = s * s;
    let s4 = s2 * s2;
    let t1 = s4.mul_add(s4.mul_add(s4.mul_add(L7, L5), L3), L1);
    let t2 = s4 * s4.mul_add(s4.mul_add(L6, L4), L2);
    let r = s2.mul_add(t1, t2);
    let half_f = 0.5 * f;
    let inner = s.mul_add(half_f.mul_add(f, r), k * LN2_LO);
    k.mul_add(LN2_HI, -(half_f.mul_add(f, -inner) - f))
}

/// `math.Log2`
fn log2(x: f64) -> f64 {
    let (frac, exponent) = frexp(x);
    if frac == 0.5 {
        return f64::from(exponent - 1);
    }
    log(frac).mul_add(std::f64::consts::LOG2_E, f64::from(exponent))
}

/// `math.Exp`: Go's math/exp_arm64.s
fn exp(x: f64) -> f64 {
    const P1: f64 = 1.66666666666666657415e-01;
    const P2: f64 = -2.77777777770155933842e-03;
    const P3: f64 = 6.61375632143793436117e-05;
    const P4: f64 = -1.65339022054652515390e-06;
    const P5: f64 = 4.13813679705723846039e-08;
    if x.is_nan() {
        return x;
    }
    if x > 7.09782712893383973096e+02 {
        return f64::INFINITY;
    }
    if x < -7.45133219101941108420e+02 {
        return 0.0;
    }
    if x.abs() < 1.0 / (1u64 << 28) as f64 {
        return 1.0 + x;
    }
    let k = std::f64::consts::LOG2_E.mul_add(x, if x < 0.0 { -0.5 } else { 0.5 }) as i64;
    let hi = (-(k as f64)).mul_add(LN2_HI, x);
    let lo = k as f64 * LN2_LO;
    let r = hi - lo;
    let t = r * r;
    let c = (-t).mul_add(
        t.mul_add(t.mul_add(t.mul_add(t.mul_add(P5, P4), P3), P2), P1),
        r,
    );
    let y = 1.0 - ((lo - r * c / (2.0 - c)) - hi);
    let bits = y.to_bits();
    let mut exponent = (bits >> 52) as i64 + k;
    let mut m = 1.0;
    if exponent < 1 {
        exponent += 52;
        m = 1.0 / (1u64 << 52) as f64;
    }
    m * f64::from_bits((bits & !EXPONENT_MASK) | ((exponent as u64) << 52))
}

/// `isOddInt` of Go's math/pow.go
fn is_odd_int(x: f64) -> bool {
    x.abs() < (1u64 << 53) as f64 && x.fract() == 0.0 && x as i64 & 1 == 1
}

/// `math.Pow`
fn pow(x: f64, y: f64) -> f64 {
    if y == 0.0 || x == 1.0 {
        return 1.0;
    }
    if y == 1.0 {
        return x;
    }
    if x.is_nan() || y.is_nan() {
        return f64::NAN;
    }
    if x == 0.0 {
        return match (y < 0.0, x.is_sign_negative() && is_odd_int(y)) {
            (true, true) => f64::NEG_INFINITY,
            (true, false) => f64::INFINITY,
            (false, true) => x,
            (false, false) => 0.0,
        };
    }
    // An even integer, or an infinity, that leads to overflow or to underflow.
    let to_the_limit = |is_positive: bool| {
        if x == -1.0 {
            1.0
        } else if (x.abs() < 1.0) == is_positive {
            0.0
        } else {
            f64::INFINITY
        }
    };
    if y.is_infinite() {
        return to_the_limit(y > 0.0);
    }
    if x.is_infinite() {
        return if x < 0.0 {
            pow(1.0 / x, -y)
        } else if y < 0.0 {
            0.0
        } else {
            f64::INFINITY
        };
    }
    if y == 0.5 {
        return x.sqrt();
    }
    if y == -0.5 {
        return 1.0 / x.sqrt();
    }
    let (mut yi, mut yf) = (y.abs().trunc(), y.abs().fract());
    if yf != 0.0 && x < 0.0 {
        return f64::NAN;
    }
    if yi >= (1u64 << 63) as f64 {
        return to_the_limit(y > 0.0);
    }
    // The result is `a1 * 2 ** ae`.
    let (mut a1, mut ae) = (1.0, 0);
    if yf != 0.0 {
        if yf > 0.5 {
            yf -= 1.0;
            yi += 1.0;
        }
        a1 = exp(yf * log(x));
    }
    let (mut x1, mut xe) = frexp(x);
    let mut i = yi as i64;
    while i != 0 {
        if xe < -(1 << 12) || xe > 1 << 12 {
            ae += xe;
            break;
        }
        if i & 1 == 1 {
            a1 *= x1;
            ae += xe;
        }
        x1 *= x1;
        xe <<= 1;
        if x1 < 0.5 {
            x1 += x1;
            xe -= 1;
        }
        i >>= 1;
    }
    if y < 0.0 {
        a1 = 1.0 / a1;
        ae = -ae;
    }
    ldexp(a1, ae)
}

/// `big.Float.SetPrec(precision)`: rounds the integer `limbs`, least significant first, to that
/// many significant bits, ties to even.
fn round_to_nearest_even(limbs: &mut Vec<u64>, precision: usize) {
    let leading_zeros = limbs.last().map_or(0, |limb| limb.leading_zeros() as usize);
    let length = limbs.len() * 64 - leading_zeros;
    if length <= precision {
        return;
    }
    let dropped = length - precision;
    let bit = |i: usize| (limbs[i / 64] >> (i % 64)) & 1 == 1;
    let is_up = bit(dropped - 1) && (bit(dropped) || (0..dropped - 1).any(bit));
    for i in 0..dropped {
        limbs[i / 64] &= !(1 << (i % 64));
    }
    let (mut at, mut carry) = (dropped / 64, u64::from(is_up) << (dropped % 64));
    while carry != 0 {
        if at == limbs.len() {
            limbs.push(0);
        }
        let (sum, has_overflowed) = limbs[at].overflowing_add(carry);
        limbs[at] = sum;
        carry = u64::from(has_overflowed);
        at += 1;
    }
}

/// `big.Int.Exp(base, exponent)`, then `big.Float.SetPrec(256).SetInt(..).Float64()`.
fn exact_integer_power(base: i64, exponent: u64) -> f64 {
    let factor = u128::from(base.unsigned_abs());
    let mut limbs = vec![1u64];
    for _ in 0..exponent {
        let mut carry = 0u128;
        for limb in &mut limbs {
            let product = u128::from(*limb) * factor + carry;
            *limb = product as u64;
            carry = product >> 64;
        }
        if carry != 0 {
            limbs.push(carry as u64);
        }
    }
    round_to_nearest_even(&mut limbs, 256);
    round_to_nearest_even(&mut limbs, 53);
    // This is exact, because only 53 bits are left.
    let magnitude = limbs
        .iter()
        .rev()
        .fold(0.0, |sum, &limb| sum * 18446744073709551616.0 + limb as f64);
    if base < 0 && exponent & 1 == 1 {
        -magnitude
    } else {
        magnitude
    }
}

/// `Number.Exponentiate` of jsnum.go
fn exponentiate(base: f64, exponent: f64) -> f64 {
    if (base == 1.0 || base == -1.0) && exponent.is_infinite() || base == 1.0 && exponent.is_nan() {
        return f64::NAN;
    }
    if base >= i64::MIN as f64
        && base <= i64::MAX as f64
        && base == base.trunc()
        && exponent >= 0.0
        && exponent <= i64::MAX as f64
        && exponent == exponent.trunc()
    {
        let magnitude = exponent * log2(base.abs());
        if magnitude > 53.0 && magnitude <= log2(f64::MAX) {
            return exact_integer_power(base as i64, exponent as u64);
        }
    }
    pow(base, exponent)
}

/// The operators `evaluate` supports, applied to numbers.
fn number_operation(op: BinOp, a: f64, b: f64) -> Option<f64> {
    let shift = to_int32(b) as u32 & 31;
    Some(match op {
        BinOp::BitOr => f64::from(to_int32(a) | to_int32(b)),
        BinOp::BitAnd => f64::from(to_int32(a) & to_int32(b)),
        BinOp::BitXor => f64::from(to_int32(a) ^ to_int32(b)),
        BinOp::Shr => f64::from(to_int32(a) >> shift),
        BinOp::UShr => f64::from(to_int32(a) as u32 >> shift),
        BinOp::Shl => f64::from(to_int32(a) << shift),
        BinOp::Mul => a * b,
        BinOp::Div => a / b,
        BinOp::Add => a + b,
        BinOp::Sub => a - b,
        BinOp::Rem => a % b,
        BinOp::Pow => exponentiate(a, b),
        _ => return None,
    })
}

/// `evaluator.Result`
#[derive(Copy, Clone, Default, PartialEq)]
pub(super) struct Evaluated {
    pub(super) value: Option<EnumValue>,
    pub(super) is_syntactically_string: bool,
    pub(super) resolved_other_files: bool,
    pub(super) has_external_references: bool,
    /// What of the value a build leaves to the run time: the bits of `aot::enum_constants`. Found
    /// for the members of enums.
    pub(super) run_time_inputs: u8,
}

crate::types::follow_struct!(Evaluated {
    value,
    is_syntactically_string,
    resolved_other_files,
    has_external_references,
    run_time_inputs,
});

impl Evaluated {
    /// Normalizes every `NaN` to one bit pattern.
    pub(super) fn number(n: f64) -> Evaluated {
        let n = if n.is_nan() { f64::NAN } else { n };
        Evaluated {
            value: Some(EnumValue::Number(n.to_bits())),
            ..Evaluated::default()
        }
    }

    /// The result for a `PrefixUnaryExpression`, given its operand's result.
    fn prefix_unary(self, op: UnOp) -> Evaluated {
        let value = match (op, self.value) {
            (UnOp::Plus, Some(EnumValue::Number(n))) => Some(f64::from_bits(n)),
            (UnOp::Minus, Some(EnumValue::Number(n))) => Some(-f64::from_bits(n)),
            (UnOp::BitNot, Some(EnumValue::Number(n))) => {
                Some(f64::from(!to_int32(f64::from_bits(n))))
            }
            _ => None,
        };
        Evaluated {
            value: value.and_then(|n| Evaluated::number(n).value),
            is_syntactically_string: false,
            ..self
        }
    }
}

/// An expression that `evaluate` has started. It says how to continue once the operand being
/// evaluated has a result.
enum Evaluating {
    PrefixUnary(UnOp),
    /// The left operand of a `BinaryExpression` is being evaluated, and this right operand is next.
    /// `None` is an operator that yields no value.
    Left(Option<BinOp>, ExprId),
    /// The right operand is being evaluated. This has the left operand's result.
    Right(Option<BinOp>, Evaluated),
    /// `evaluateTemplateExpression`: the span at `index` of `exprs` is being evaluated. `text` is
    /// everything before it.
    TemplateSpan {
        exprs: IdList<ExprId>,
        index: usize,
        text: Vec<u8>,
        result: Evaluated,
    },
    /// A constant's initializer is being evaluated, for a use of the constant at this location. The
    /// number is `evaluations_of_the_moment` from before.
    Initializer(Location, u32),
    /// A build leaves the entity name that is being evaluated to the run time.
    LeftToRunTime,
}

/// The result of `evaluateEntity`.
enum Entity {
    Result(Evaluated),
    /// The result of `evaluate(declaration.Initializer(), declaration)` for this constant.
    Constant(FileId, VarDeclId),
}

impl<'p, 's> Checker<'p, 's> {
    /// `evaluate`. `location` is the declaration `e` is evaluated for (the enum member or constant
    /// whose initializer it's part of), or else the queried expression. Parentheses aren't in the
    /// HIR, and nothing else is skipped. It only recurses to compute another enum's values, because
    /// constants can refer to one another thousands of times in a row.
    pub(super) fn evaluate(&mut self, file: FileId, e: ExprId, location: Location) -> Evaluated {
        if self.is_stack_low() {
            self.bailed_out();
            self.evaluations_of_the_moment += 1;
            return Evaluated::default();
        }
        let is_for_build = match location {
            Location::Member(of, _) => self.is_compiled_file(of),
            Location::Variable(..) | Location::Expr(..) => false,
        };
        let (mut file, mut e, mut location) = (file, e, location);
        let mut begun: SmallVec<[Evaluating; 4]> = SmallVec::new();
        let mut begun_constants: SmallVec<[(FileId, VarDeclId); 4]> = SmallVec::new();
        'operand: loop {
            let hir = self.hir(file);
            let mut result = match hir.checked_kind(e) {
                // A `PrefixUnaryExpression`. `typeof`, `void` and `delete` aren't.
                ExprKind::Unary {
                    op:
                        op @ (UnOp::Plus
                        | UnOp::Minus
                        | UnOp::BitNot
                        | UnOp::Not
                        | UnOp::PreInc
                        | UnOp::PreDec),
                    operand,
                } => {
                    begun.push(Evaluating::PrefixUnary(op));
                    e = operand;
                    continue;
                }
                ExprKind::Binary { op, left, right } => {
                    begun.push(Evaluating::Left(Some(op), right));
                    e = left;
                    continue;
                }
                // An assignment is a `BinaryExpression` with an operator that yields no value.
                ExprKind::Assign { target, value, .. } => {
                    begun.push(Evaluating::Left(None, value));
                    e = target;
                    continue;
                }
                ExprKind::String(text) => Evaluated {
                    value: Some(EnumValue::String(text)),
                    is_syntactically_string: true,
                    ..Evaluated::default()
                },
                ExprKind::Template { exprs } => {
                    let head = hir.id_at(hir.template_texts(exprs), 0);
                    let result = Evaluated {
                        is_syntactically_string: true,
                        ..Evaluated::default()
                    };
                    if !exprs.is_empty() {
                        begun.push(Evaluating::TemplateSpan {
                            exprs,
                            index: 0,
                            text: self.atoms().bytes(head).to_vec(),
                            result,
                        });
                        e = hir.id_at(exprs, 0);
                        continue;
                    }
                    Evaluated {
                        value: Some(EnumValue::String(head)),
                        ..result
                    }
                }
                ExprKind::Number(n) => Evaluated::number(hir.numbers[n as usize]),
                ExprKind::Dot { .. } if !is_property_access_entity_name_expression(hir, e) => {
                    Evaluated::default()
                }
                ExprKind::Ident(_) | ExprKind::Index { .. } | ExprKind::Dot { .. } => {
                    if is_for_build && self.is_left_to_run_time(file, e) {
                        begun.push(Evaluating::LeftToRunTime);
                    }
                    match self.evaluate_entity(file, e, location) {
                        Entity::Result(result) => result,
                        Entity::Constant(of, d) => {
                            self.constants_in_evaluation.insert((of, d));
                            let before = self.evaluations_of_the_moment;
                            begun.push(Evaluating::Initializer(location, before));
                            begun_constants.push((of, d));
                            file = of;
                            match self.evaluated_initializers.get(&(of, d, is_for_build)) {
                                Some(&known) => known,
                                None => {
                                    e = self.hir(of)[d].init;
                                    location = Location::Variable(of, d);
                                    continue;
                                }
                            }
                        }
                    }
                }
                _ => Evaluated::default(),
            };
            loop {
                let Some(outer) = begun.pop() else {
                    return result;
                };
                match outer {
                    Evaluating::PrefixUnary(op) => result = result.prefix_unary(op),
                    Evaluating::Left(op, right) => {
                        begun.push(Evaluating::Right(op, result));
                        e = right;
                        continue 'operand;
                    }
                    Evaluating::Right(op, left) => result = self.evaluate_binary(op, left, result),
                    Evaluating::TemplateSpan {
                        exprs,
                        index,
                        mut text,
                        result: mut template_result,
                    } => {
                        let Some(value) = result.value else {
                            result = Evaluated {
                                is_syntactically_string: true,
                                ..Evaluated::default()
                            };
                            continue;
                        };
                        let (hir, index) = (self.hir(file), index + 1);
                        let literal = hir.id_at(hir.template_texts(exprs), index);
                        self.append_constant_text(&mut text, self.constant_text(value));
                        self.append_constant_text(&mut text, self.atoms().bytes(literal));
                        template_result.resolved_other_files |= result.resolved_other_files;
                        template_result.has_external_references |= result.has_external_references;
                        template_result.run_time_inputs |= result.run_time_inputs;
                        if index < exprs.len() {
                            e = hir.id_at(exprs, index);
                            begun.push(Evaluating::TemplateSpan {
                                exprs,
                                index,
                                text,
                                result: template_result,
                            });
                            continue 'operand;
                        }
                        template_result.value = Some(EnumValue::String(self.atoms().intern(&text)));
                        result = template_result;
                    }
                    Evaluating::Initializer(used_at, before) => {
                        let constant = begun_constants.pop();
                        if let Some((of, d)) = constant {
                            self.constants_in_evaluation.remove(&(of, d));
                            // The same at every use, unless it was cut short by what else was in progress.
                            if before == self.evaluations_of_the_moment {
                                let key = (of, d, is_for_build);
                                self.evaluated_initializers.insert(key, result);
                            }
                        }
                        if is_for_build {
                            result.run_time_inputs |= READS_OTHER_FILE_OR_VARIABLE;
                        }
                        result = if used_at.file() != file {
                            Evaluated {
                                value: result.value,
                                is_syntactically_string: false,
                                resolved_other_files: true,
                                has_external_references: true,
                                run_time_inputs: result.run_time_inputs,
                            }
                        } else {
                            Evaluated {
                                has_external_references: true,
                                ..result
                            }
                        };
                        (file, location) = (used_at.file(), used_at);
                    }
                    Evaluating::LeftToRunTime => result.run_time_inputs = ALL_RUN_TIME_INPUTS,
                }
            }
        }
    }

    /// The result for a `BinaryExpression`, given its operands' results.
    fn evaluate_binary(&self, op: Option<BinOp>, l: Evaluated, r: Evaluated) -> Evaluated {
        let value = match (l.value, r.value, op) {
            (Some(EnumValue::Number(a)), Some(EnumValue::Number(b)), Some(op)) => {
                number_operation(op, f64::from_bits(a), f64::from_bits(b))
                    .and_then(|n| Evaluated::number(n).value)
            }
            (Some(a), Some(b), Some(BinOp::Add)) => {
                let mut text = self.constant_text(a).to_vec();
                self.append_constant_text(&mut text, self.constant_text(b));
                Some(EnumValue::String(self.atoms().intern(&text)))
            }
            _ => None,
        };
        Evaluated {
            value,
            is_syntactically_string: (l.is_syntactically_string || r.is_syntactically_string)
                && op == Some(BinOp::Add),
            resolved_other_files: l.resolved_other_files || r.resolved_other_files,
            has_external_references: l.has_external_references || r.has_external_references,
            run_time_inputs: l.run_time_inputs
                | r.run_time_inputs
                | run_time_inputs_of_operator(op, l.value, r.value),
        }
    }

    /// `evaluateEntity`: goes by the symbols the names resolve to, never by the expression's type.
    fn evaluate_entity(&mut self, file: FileId, e: ExprId, location: Location) -> Entity {
        let (hir, files) = (self.hir(file), self.files());
        let no_value = Entity::Result(Evaluated::default());
        if let ExprKind::Index { obj, index, .. } = hir.checked_kind(e) {
            let name = match hir[index].kind {
                ExprKind::String(name) => name,
                ExprKind::Template { exprs } if exprs.is_empty() => {
                    hir.id_at(hir.template_texts(exprs), 0)
                }
                _ => return no_value,
            };
            // Neither `(a)["b"]` nor `a[("b")]`.
            if is_parenthesized(hir, index) || !is_entity_name_expression(hir, obj) {
                return no_value;
            }
            // A namespace that merges with the enum exports what isn't a member.
            if let Some(root) = self.resolve_entity_name_expression(file, obj, SymFlags::VALUE)
                && files.flags(root).intersects(SymFlags::ENUM)
                && let Some(member) = files.export(root, name)
                && files.flags(member).contains(SymFlags::ENUM_MEMBER)
            {
                return Entity::Result(self.evaluate_enum_member(file, e, member, location));
            }
            return no_value;
        }
        let Some(symbol) = self.resolve_entity_name_expression(file, e, SymFlags::VALUE) else {
            return no_value;
        };
        // `Infinity` and `NaN`, unless they are shadowed.
        if let ExprKind::Ident(name) = hir[e].kind
            && let Some(n) = match self.atoms().bytes(name) {
                b"Infinity" => Some(f64::INFINITY),
                b"NaN" => Some(f64::NAN),
                _ => None,
            }
            && files.global(name, SymFlags::VALUE) == Some(symbol)
        {
            return Entity::Result(Evaluated::number(n));
        }
        if files.flags(symbol).contains(SymFlags::ENUM_MEMBER) {
            return Entity::Result(self.evaluate_enum_member(file, e, symbol, location));
        }
        // There's no declaration order between files, so constants of two files may be initialized
        // with each other.
        match self.constant_variable_declaration(symbol, location) {
            Some((of, d)) if !self.constants_in_evaluation.contains(&(of, d)) => {
                Entity::Constant(of, d)
            }
            Some(_) => {
                self.evaluations_of_the_moment += 1;
                no_value
            }
            None => no_value,
        }
    }

    /// `evaluateEnumMember`
    fn evaluate_enum_member(
        &mut self,
        file: FileId,
        e: ExprId,
        symbol: Sym,
        location: Location,
    ) -> Evaluated {
        let used = (location.file(), location.node(self.hir(location.file())));
        let declaration = self.files().value_declaration(symbol);
        let declaration = declaration.map(|(of, decl)| (decl, (of, self.hir(of).node(decl))));
        let Some((declaration, declared @ (of, _))) = declaration.filter(|it| it.1 != used) else {
            let at = self.span_of_expr(file, e);
            self.error_at(at, 2565, &[Arg::Sym(symbol)]);
            self.evaluations_of_the_moment += 1;
            return Evaluated::default();
        };
        if !is_declared_before_use(self, declared, location) {
            let at = self.span_of_expr(file, e);
            self.error_at(at, 2651, &[]);
            self.evaluations_of_the_moment += 1;
            return Evaluated {
                run_time_inputs: ALL_RUN_TIME_INPUTS,
                ..Evaluated::number(0.0)
            };
        }
        // What merges with an enum member (an alias, a namespace without values) has no value
        // declaration.
        let Decl::EnumMember(member) = declaration else {
            return Evaluated::default();
        };
        let value = self.enum_member_value_at(of, member, location);
        // `location.Parent != declaration.Parent`
        let owner = &self.bound(of).enum_member_owner;
        let is_same_enum = matches!(location, Location::Member(file, using)
            if file == of && owner[using.idx()] == owner[member.idx()]);
        let has_no_own_value =
            of != location.file() || is_ambient_enum(self.hir(of), owner[member.idx()]);
        Evaluated {
            has_external_references: value.has_external_references || !is_same_enum,
            run_time_inputs: value.run_time_inputs
                | (u8::from(has_no_own_value) * READS_OTHER_FILE_OR_VARIABLE),
            ..value
        }
    }

    /// `computeEnumMemberValues` processes a declaration in order. In an ambient context, where
    /// declaration order isn't enforced, a later member of the declaration in progress has no value
    /// yet.
    fn enum_member_value_at(
        &mut self,
        file: FileId,
        member: EnumMemberId,
        location: Location,
    ) -> Evaluated {
        let owner = &self.bound(file).enum_member_owner;
        if let Location::Member(of, using) = location
            && of == file
            && member.0 > using.0
            && owner[using.idx()] == owner[member.idx()]
        {
            self.evaluations_of_the_moment += 1;
            return Evaluated::default();
        }
        if let Some(known) = self.p.enum_values.get(&self.task, &(file, member)) {
            return known;
        }
        self.evaluations_of_the_moment += 1;
        self.get_enum_member_value(file, member)
    }
}

/// `EnumLiteralKey`: the key by which two enum member values are compared. `0` and `-0` are equal,
/// and every `NaN` is the same.
fn enum_value_key(value: EnumValue) -> EnumValue {
    match value {
        EnumValue::Number(bits) if f64::from_bits(bits) == 0.0 => EnumValue::Number(0f64.to_bits()),
        EnumValue::Number(bits) if f64::from_bits(bits).is_nan() => {
            EnumValue::Number(f64::NAN.to_bits())
        }
        _ => value,
    }
}

/// `isVariadicTupleElement`: `...T` where `T` isn't an array type node.
pub(super) fn is_variadic_tuple_element(hir: &hir::File, elem: &TupleElem) -> bool {
    elem.is_rest() && elem.ty.is_some() && array_element_type_node(hir, elem.ty).is_none()
}

/// `getTupleElementInfo`
fn tuple_element_info(file: FileId, hir: &hir::File, elem: &TupleElem) -> ElemFlags {
    let flags = match elem.form {
        TupleElemForm::Rest if array_element_type_node(hir, elem.ty).is_none() => {
            ElemFlags::VARIADIC
        }
        TupleElemForm::Rest => ElemFlags::REST,
        TupleElemForm::Optional | TupleElemForm::OptionalAfterDots => ElemFlags::OPTIONAL,
        TupleElemForm::Required => ElemFlags::REQUIRED,
    };
    flags.with_label(LabeledDeclaration {
        name: elem.name,
        file,
        pos: elem.start,
    })
}

impl<'p, 's> Checker<'p, 's> {
    // ───────────────────────────── type parameters in scope ─────────────────────────────

    /// The type parameters that can be referenced in `scope`, outermost first.
    pub(super) fn type_params_in_scope(&mut self, file: FileId, scope: ScopeId) -> &'p [TypeId] {
        let scope = self.scope_with_same_type_params(file, scope);
        if scope.is_none() {
            return &[];
        }
        self.cached_outer_type_params(file, scope)
    }

    /// FOR SPEED: few scopes declare type parameters, so the others share the entries of a scope around them. Returns
    /// `NONE` if there are no type parameters.
    fn scope_with_same_type_params(&self, file: FileId, mut scope: ScopeId) -> ScopeId {
        const MOST_STEPS: usize = 16;
        if self.declares_no_type_params(file) {
            return ScopeId::NONE;
        }
        let (hir, bound) = (self.hir(file), self.bound(file));
        for _ in 0..MOST_STEPS {
            if scope.is_none() || hir.is_js() {
                break;
            }
            let s = &bound.scopes[scope.idx()];
            match s.kind {
                ScopeKind::Fn(f) if !hir[f].type_params.is_empty() => break,
                ScopeKind::Class(_)
                | ScopeKind::Interface(_)
                | ScopeKind::TypeAlias(_)
                | ScopeKind::TypeParams => break,
                _ => scope = s.parent,
            }
        }
        scope
    }

    /// True if `func` gets the type parameters of its contextual signature.
    #[inline]
    fn may_adopt_type_params(&self, file: FileId, func: FnId) -> bool {
        self.hir(file)[func].type_params.is_empty()
            && (self.takes_context(file, func))
                .is_some_and(|owner| self.is_context_sensitive(file, owner))
    }

    /// True if no type parameter is visible in any scope of `file`, including the `this` types of
    /// classes and interfaces.
    #[inline]
    fn declares_no_type_params(&self, file: FileId) -> bool {
        let hir = self.hir(file);
        hir.type_params.is_empty() && hir.classes.is_empty() && hir.interfaces.is_empty()
    }

    fn cached_outer_type_params(&mut self, file: FileId, scope: ScopeId) -> &'p [TypeId] {
        let p = self.p;
        if let Some(known) = p.outer_type_params.get_ref(&self.task, &(file, scope)) {
            return known;
        }
        let bound = self.bound(file);
        let s = &bound.scopes[scope.idx()];
        let outer = self.type_params_in_scope(file, s.parent);
        let mut own: Vec<(u32, TypeId)> = Vec::new();
        if matches!(
            s.kind,
            ScopeKind::Fn(_)
                | ScopeKind::Class(_)
                | ScopeKind::Interface(_)
                | ScopeKind::TypeAlias(_)
                | ScopeKind::TypeParams
        ) {
            for &(_, symbol) in bound.table(s.locals) {
                let symbol = bound.symbol(symbol);
                if !symbol.flags.contains(SymFlags::TYPE_PARAMETER) {
                    continue;
                }
                for decl in symbol.decls {
                    if let Decl::TypeParam(tp) = *decl {
                        own.push((tp.0, self.type_param(file, tp)));
                    }
                }
            }
        }
        own.shared_sort_unstable_by_key(|own| own.0);
        let this = match s.kind {
            ScopeKind::Class(c) => Some(self.files().sym(file, bound.class_symbol[c.idx()])),
            ScopeKind::Interface(i) => {
                Some(self.files().sym(file, bound.interface_symbol[i.idx()]))
            }
            _ => None,
        };
        let this = this.map(|this| self.intern(TypeData::ThisParam(this)));
        let own = own.iter().map(|o| o.1);
        let result = self.list_of(outer.iter().copied().chain(own).chain(this));
        p.outer_type_params
            .insert_ref(&self.task, (file, scope), result, Stored::new())
    }

    /// Maps every type parameter in scope to itself.
    pub fn identity_mapper(&mut self, file: FileId, scope: ScopeId) -> MapperId {
        let scope = self.scope_with_same_type_params(file, scope);
        if scope.is_none() {
            return MapperId::IDENTITY;
        }
        if let Some(cached) = self.p.identity_mappers.get(&self.task, &(file, scope)) {
            return cached;
        }
        let params = self.type_params_in_scope(file, scope);
        let mapper = if params.is_empty() {
            MapperId::IDENTITY
        } else {
            self.types()
                .mapper(params.iter().map(|&p| (p, p)).collect())
        };
        (self.p.identity_mappers).insert(&self.task, (file, scope), mapper, Stored::new())
    }

    /// `getOuterTypeParameters`: also those that a context sensitive function enclosing `scope` has
    /// adopted.
    pub(super) fn identity_mapper_with_adopted(
        &mut self,
        file: FileId,
        scope: ScopeId,
    ) -> MapperId {
        let declared = self.identity_mapper(file, scope);
        let bound = self.bound(file);
        // FOR SPEED: only a function with a contextual type adopts anything.
        let mut at = scope;
        loop {
            if at.is_none() {
                return declared;
            }
            let s = &bound.scopes[at.idx()];
            if let ScopeKind::Fn(f) = s.kind
                && self.may_adopt_type_params(file, f)
            {
                break;
            }
            at = s.parent;
        }
        let known = (self.p.identity_mappers_with_adopted).get(&self.task, &(file, scope));
        if let Some(cached) = known {
            return cached;
        }
        let computation = self.begin_scope();
        let mapper = self.with_adopted_type_params(declared, file, scope, u32::MAX);
        match self.end_scope_by_counters(computation) {
            Ok(stored) => {
                let table = &self.p.identity_mappers_with_adopted;
                table.insert(&self.task, (file, scope), mapper, stored)
            }
            Err(_) => mapper,
        }
    }

    /// `isTypeParameterPossiblyReferenced`: an identity mapper for the type parameters in scope
    /// that are in `mentioned`, or that count as referenced because of where they're declared. A
    /// type inside a generic declaration that doesn't reference its parameters isn't generic. `pos`
    /// is its position.
    fn identity_mapper_of_mentioned(
        &mut self,
        file: FileId,
        scope: ScopeId,
        pos: u32,
        mentioned: &Mentioned,
    ) -> MapperId {
        let mapper = self.identity_mapper_of_mentioned_in_scope(file, scope, pos, mentioned);
        self.with_infer_params(mapper, &mentioned.enclosing_infer_params)
    }

    /// `mapper`, which also maps each of `infer_params` to itself.
    fn with_infer_params(&self, mapper: MapperId, infer_params: &[TypeId]) -> MapperId {
        if infer_params.is_empty() {
            return mapper;
        }
        // They're in scope in the true branch.
        let mapping = self.types().mapping(mapper);
        let is_missing = |param: &&TypeId| !mapping.iter().any(|pair| pair.0 == **param);
        let mut pairs = mapping.to_vec();
        pairs.extend(infer_params.iter().filter(is_missing).map(|&p| (p, p)));
        self.types().mapper(pairs)
    }

    fn identity_mapper_of_mentioned_in_scope(
        &mut self,
        file: FileId,
        scope: ScopeId,
        pos: u32,
        mentioned: &Mentioned,
    ) -> MapperId {
        if mentioned.everything {
            return self.identity_mapper(file, scope);
        }
        let params = self.type_params_in_scope(file, scope);
        // The outermost come first, so those that count because of where they're declared form a
        // prefix.
        let mut referenced_prefix_len = self.params_beyond_a_block(file, scope, pos);
        for &(of, declared_in) in &mentioned.values_in {
            let seen = self.type_params_in_scope(of, declared_in).len();
            // A declaration of the method in another file. What's visible from there isn't what's
            // visible from `scope`.
            if of != file && seen > 0 {
                return self.identity_mapper(file, scope);
            }
            referenced_prefix_len = referenced_prefix_len.max(seen);
        }
        let mut pairs: Vec<(TypeId, TypeId)> = Vec::new();
        for (i, &p) in params.iter().enumerate() {
            let is_possibly_referenced = i < referenced_prefix_len
                || match *self.data(p) {
                    TypeData::TypeParam(f, tp, _) => {
                        let id = self.bound(f).type_param_symbol[tp.idx()];
                        mentioned.type_params.contains(&Sym { file: f, id })
                            || !self.type_param_has_one_declaration(f, tp)
                    }
                    // `tp.symbol` is the class or interface. `getOuterTypeParameters` lists no
                    // `this` type for an interface that has none.
                    TypeData::ThisParam(owner) => {
                        mentioned.this
                            || self.files().decls_of(owner).len() != 1 && self.has_this_type(owner)
                    }
                    _ => true,
                };
            if is_possibly_referenced {
                pairs.push((p, p));
            }
        }
        self.mapper_of_pairs(pairs)
    }

    /// `len(tp.symbol.Declarations) == 1`. `infer U` occurring twice is one symbol of its scope.
    /// The type parameters of a class or an interface are among its members.
    fn type_param_has_one_declaration(&self, file: FileId, tp: TypeParamId) -> bool {
        let bound = self.bound(file);
        let symbol = bound.type_param_symbol[tp.idx()];
        let files = self.files();
        symbol.is_none() || files.decls_of(files.sym(file, symbol)).len() == 1
    }

    fn type_param_names_in_scope(&mut self, file: FileId, scope: ScopeId) -> SmallVec<[Atom; 8]> {
        let params = self.type_params_in_scope(file, scope);
        params
            .iter()
            .filter_map(|&p| Some(self.type_param_decl(p)?.1.name))
            .collect()
    }

    /// The number of `type_params_in_scope(file, scope)`, outermost first, that have a statement
    /// block between their declaration and `pos`. `isTypeParameterPossiblyReferenced` treats those
    /// as referenced.
    fn params_beyond_a_block(&mut self, file: FileId, mut scope: ScopeId, pos: u32) -> usize {
        let (hir, bound) = (self.hir(file), self.bound(file));
        while scope.is_some() {
            let s = &bound.scopes[scope.idx()];
            match s.kind {
                ScopeKind::Block => return self.type_params_in_scope(file, scope).len(),
                ScopeKind::Fn(f) => {
                    // A function's body shares its scope with the signature, so the body's start
                    // position distinguishes them.
                    if let FnBody::Block(stmts) = hir[f].body
                        && hir
                            .ids(stmts)
                            .next()
                            .is_some_and(|first| pos >= hir[first].start)
                    {
                        return self.type_params_in_scope(file, scope).len();
                    }
                    // The separate scope for a function expression's name isn't a block.
                    if hir[f].kind == FnKind::Expr && hir[f].name.is_some() {
                        scope = bound.scopes[s.parent.idx()].parent;
                        continue;
                    }
                }
                _ => {}
            }
            scope = s.parent;
        }
        0
    }

    /// The types in the JSDoc comments of `file` that `checkSourceFile` never reaches: those of the
    /// `@type` tags for which TypeScript has no annotation (`jsdoc_types`) other than a function's,
    /// the class names of `@augments` tags, and the `T` of `T=` and `...T`. `getTypeFromTypeNode`
    /// only resolves them as far as something requests, so a pass over all of a file's nodes skips
    /// what they contain.
    pub(super) fn unchecked_jsdoc_types(&self, file: FileId) -> &'p RangeSet<Box<[TextRange]>> {
        self.hir(file).unchecked_jsdoc_types()
    }

    /// `getAliasSymbolForTypeNode`: the type alias declaration whose body is `node`, which is in
    /// `scope`. A `readonly` operator around `node` is skipped.
    pub(super) fn alias_with_body(
        &self,
        file: FileId,
        scope: ScopeId,
        node: TypeNodeId,
    ) -> Option<AliasId> {
        let (hir, bound) = (self.hir(file), self.bound(file));
        if !bound.type_by_alias[node.idx()] {
            return None;
        }
        let ScopeKind::TypeAlias(alias) = bound.scopes[scope.idx()].kind else {
            return None;
        };
        let mut body = hir[alias].ty;
        while body.is_some()
            && let TypeNodeKind::Readonly(operand) = hir[body].kind
        {
            body = operand;
        }
        (body == node).then_some(alias)
    }

    /// True if `node`, in `scope`, is the body of a type alias that has type parameters.
    fn is_body_of_generic_alias(&self, file: FileId, scope: ScopeId, node: TypeNodeId) -> bool {
        self.alias_with_body(file, scope, node)
            .is_some_and(|alias| !self.hir(file)[alias].type_params.is_empty())
    }

    /// Returns the body of the type alias whose type parameters `scope` declares, if that's an
    /// intersection type node and `node` is the first of its members that stores a mapper.
    fn intersection_alias_body_pinned_by(
        &self,
        file: FileId,
        scope: ScopeId,
        node: TypeNodeId,
    ) -> Option<TypeNodeId> {
        let (hir, bound) = (self.hir(file), self.bound(file));
        let ScopeKind::TypeAlias(alias) = bound.scopes[scope.idx()].kind else {
            return None;
        };
        let body = hir[alias].ty;
        if body.is_none() {
            return None;
        }
        let TypeNodeKind::Intersection(types) = hir[body].kind else {
            return None;
        };
        let first = hir.ids(types).find(|&t| match hir[t].kind {
            TypeNodeKind::Fn(_) | TypeNodeKind::Mapped(_) | TypeNodeKind::Cond { .. } => true,
            TypeNodeKind::Object(members) => !members.is_empty(),
            _ => false,
        })?;
        (first == node).then_some(body)
    }

    /// `Provenance` of the type of `node`, a type literal, a function type or a mapped type whose mapper is `mapper`, if
    /// it has one. `couldContainTypeVariables` is true for such a type whatever it references, so `instantiateType`
    /// gets to it. Here `instantiate` returns a type without a mapper as it is. That would skip the first
    /// `getObjectTypeInstantiation` of a type for which `resolves_names_at_first_instantiation`, which resolves names
    /// if a type parameter is in scope. So that type gets `ObjectFlags::HAS_OTHER_INSTANTIATION`.
    #[inline]
    fn provenance_of_node(
        &mut self,
        file: FileId,
        node: TypeNodeId,
        mapper: MapperId,
    ) -> Option<ProvenanceKey<'static>> {
        if mapper != MapperId::IDENTITY || !self.resolves_names_at_first_instantiation(file, node) {
            return None;
        }
        cold_path();
        let scope = self.bound(file).type_scope[node.idx()];
        (self.identity_mapper(file, scope) != MapperId::IDENTITY).then_some(ProvenanceKey {
            alias: None,
            origin: OriginKey::None,
            is_enum: false,
            stored_under: None,
            array_clone: ArrayClone::No,
            has_other_instantiation: true,
        })
    }

    /// Interns the type of `node`, a type literal or a mapped type whose mapper is `mapper`, with `provenance_of_node`.
    #[inline]
    pub(super) fn intern_type_of_node(
        &mut self,
        file: FileId,
        node: TypeNodeId,
        origin: Origin,
        mapper: MapperId,
    ) -> TypeId {
        let created = TypeData::Anon { origin, mapper };
        match self.provenance_of_node(file, node, mapper) {
            Some(provenance) => self
                .types()
                .intern_key_with(TypeKey::Data(&created), &provenance),
            None => self.intern(created),
        }
    }

    fn mapper_of_pairs(&self, pairs: Vec<(TypeId, TypeId)>) -> MapperId {
        match pairs.is_empty() {
            true => MapperId::IDENTITY,
            false => self.types().mapper(pairs),
        }
    }

    /// `links.outerTypeParameters` of `getObjectTypeInstantiation` for the type of `node`, each mapped to itself.
    pub(super) fn possibly_referenced_type_params(
        &mut self,
        file: FileId,
        scope: ScopeId,
        node: TypeNodeId,
    ) -> MapperId {
        let declared = self.identity_mapper_of_declared_for_node(file, scope, node);
        #[cfg(feature = "baselines")]
        if self.is_asked_before_check() {
            self.resolve_contexts_of_type_queries(file, node);
        }
        self.with_adopted_type_params(declared, file, scope, self.hir(file)[node].pos)
    }

    /// True if `node` is a type literal, a function type or a mapped type in the type arguments of an import type. No
    /// check visits it, so the first `getObjectTypeInstantiation` of its type is what resolves the names that
    /// `isTypeParameterPossiblyReferenced` looks at. See `resolve_names_at_first_instantiation`.
    #[inline]
    pub(super) fn resolves_names_at_first_instantiation(
        &self,
        file: FileId,
        node: TypeNodeId,
    ) -> bool {
        // FOR SPEED: most files have no such node.
        if self.bound(file).resolved_on_demand.is_empty() {
            return false;
        }
        let node = &self.hir(file)[node];
        self.bound(file).is_resolved_on_demand(node.pos)
            && matches!(
                node.kind,
                TypeNodeKind::Object(_) | TypeNodeKind::Fn(_) | TypeNodeKind::Mapped(_)
            )
    }

    /// Call before something in `file` for which `Bound::is_resolved_on_demand` is resolved. What tsc reports there, and
    /// which names count as used, depends on what it has resolved by the end of the check of `file`. So that check, and
    /// those of the earlier files, have to get there themselves. They must not find what follows from a resolution that
    /// comes later in tsc, or from one by a task that was discarded.
    /// - `Emit` runs after every check. Nothing that follows from what it resolves is stored.
    /// - The check of a later file waits for the end of the check of `file`, as for a cycle.
    #[cold]
    fn note_resolved_on_demand(&mut self, file: FileId) {
        let Some(visited) = self.task.file else {
            return;
        };
        if self.is_type_checked {
            if visited != file && self.are_type_errors_read() {
                self.mark_tainted_from(0);
            }
        } else if self.is_checked_no_later_than(visited, file) {
            self.note_effect_on_errors_of(file);
            self.task.commit_after_file_only();
        } else if self.reports_semantic_errors(file) {
            let end = super::commit::end_of_check(file);
            if !(self.p).is_cycle_resolved(&[end], 0, self.p.last_commit()) {
                self.task.close_cycle(|| false, std::iter::once(end));
            }
        }
    }

    /// `getObjectTypeInstantiation` with `mapper` of a type made from `node`, for which
    /// `resolves_names_at_first_instantiation`. `own` is the type's mapper. Returns the mapper of the result.
    #[cold]
    pub(super) fn instantiate_below_import_type_arguments(
        &mut self,
        file: FileId,
        node: TypeNodeId,
        own: MapperId,
        mapper: MapperId,
    ) -> MapperId {
        self.note_resolved_on_demand(file);
        if !self.is_resolved_too_late(file, self.hir(file)[node].pos) {
            (self.p.instantiated_below_import_type_arguments.lock()).insert((file, node));
        }
        self.map_mapper(own, mapper)
    }

    /// `getObjectTypeInstantiation` has got to the type of `node`. For each type parameter in scope,
    /// `isTypeParameterPossiblyReferenced` resolves the type references without type arguments and the first identifier
    /// of each type query in `node`, up to the first reference to that type parameter. Resolves the same names, and adds
    /// the ranges of those that report something or count as a use to `names_resolved_on_demand`.
    pub(super) fn resolve_names_at_first_instantiation(&mut self, file: FileId, node: TypeNodeId) {
        let hir = self.hir(file);
        let scope = self.bound(file).type_scope[node.idx()];
        let params = self.type_params_in_scope(file, scope);
        for (index, &tp) in params.iter().enumerate() {
            let (declaration, symbol) = match *self.data(tp) {
                TypeData::TypeParam(of, declared, _)
                    if of == file && self.type_param_has_one_declaration(of, declared) =>
                {
                    let symbol = self.bound(file).type_param_symbol[declared.idx()];
                    (hir.node(declared), Some(self.files().sym(file, symbol)))
                }
                TypeData::ThisParam(owner) => match self.files().decls_of(owner)[..] {
                    [(of, declaration)] if of == file => (hir.node(declaration), None),
                    _ => continue,
                },
                _ => continue,
            };
            let tp = OuterTypeParam { symbol, index };
            let (container, mut at) = (hir.parent(declaration), hir.node(node));
            loop {
                if at == container {
                    self.contains_reference(file, tp, hir.node(node));
                    break;
                }
                let extends = match hir.data(at) {
                    NodeData::Type(t) => match hir[t].kind {
                        TypeNodeKind::Cond { extends, .. } => extends,
                        _ => TypeNodeId::NONE,
                    },
                    _ => TypeNodeId::NONE,
                };
                if at.is_none()
                    || hir.kind(at) == Kind::Block
                    || extends.is_some() && self.contains_reference(file, tp, hir.node(extends))
                {
                    break;
                }
                at = hir.parent(at);
            }
        }
    }

    /// `containsReference` of `isTypeParameterPossiblyReferenced`. See `resolve_names_at_first_instantiation`.
    fn contains_reference(&mut self, file: FileId, tp: OuterTypeParam, node: Node) -> bool {
        let hir = self.hir(file);
        let is_this_type = tp.symbol.is_none();
        if let NodeData::Type(t) = hir.data(node) {
            match hir[t].kind {
                TypeNodeKind::Keyword(Keyword::This) => return is_this_type,
                TypeNodeKind::Ref { name, args } if !is_this_type && args.is_empty() => {
                    let scope = self.bound(file).type_scope[t.idx()];
                    let found = self.resolve_type_reference_name(file, scope, name, false);
                    if found.is_some() && found == tp.symbol {
                        return true;
                    }
                    if found.is_none() {
                        (self.names_resolved_on_demand).push((hir[t].pos, hir[t].end));
                    }
                }
                TypeNodeKind::Typeof { expr, args, .. } => {
                    let first = first_identifier(hir, expr);
                    let ExprKind::Ident(name) = hir[first].kind else {
                        return true;
                    };
                    let range = (hir[first].pos, self.end_of_expr(file, first));
                    self.names_resolved_on_demand.push(range);
                    // `checkIdentifier` of a name that doesn't resolve reports that, and no more.
                    if self.symbol_of_identifier(file, first, name).is_none() {
                        self.type_of_expr(file, first);
                    }
                    let mut mentioned = Mentioned::default();
                    self.collect_mentions(file, t, &mut mentioned);
                    return mentioned.everything
                        || mentioned.values_in.iter().any(|&(of, declared_in)| {
                            tp.index < self.type_params_in_scope(of, declared_in).len()
                        })
                        || (hir.ids(args))
                            .any(|it| self.contains_reference(file, tp, hir.node(it)));
                }
                _ => {}
            }
        }
        hir.for_each_child(node, &mut |child| self.contains_reference(file, tp, child))
    }

    /// Returns `declared` plus `adopted_type_params_in_scope`, each mapped to itself.
    fn with_adopted_type_params(
        &mut self,
        declared: MapperId,
        file: FileId,
        scope: ScopeId,
        pos: u32,
    ) -> MapperId {
        let adopted = self.adopted_type_params_in_scope(file, scope, pos);
        if adopted.is_empty() {
            return declared;
        }
        let mut pairs = self.types().mapping(declared).to_vec();
        pairs.extend(adopted.into_iter().map(|param| (param, param)));
        self.types().mapper(pairs)
    }

    /// `links.outerTypeParameters` of `getObjectTypeInstantiation` for an
    /// `InstantiationExpressionType` with that `node`, each mapped to itself.
    pub(super) fn identity_mapper_for_instantiation_expression(
        &mut self,
        node: InstantiationExpression,
    ) -> MapperId {
        let (file, e) = match node {
            InstantiationExpression::TypeNode(file, node) => {
                let scope = self.bound(file).type_scope[node.idx()];
                return self.possibly_referenced_type_params(file, scope, node);
            }
            InstantiationExpression::Expr(file, e) => (file, e),
        };
        let (hir, scope) = (self.hir(file), self.enclosing_scope_of_expr(file, e));
        let mut declared = MapperId::IDENTITY;
        if !self.type_params_in_scope(file, scope).is_empty() {
            let mut mentioned = Mentioned {
                candidates: self.type_param_names_in_scope(file, scope),
                ..Mentioned::default()
            };
            self.collect_mentions_in_node(file, hir.node(e), &mut mentioned);
            declared = self.identity_mapper_of_mentioned(file, scope, hir[e].pos, &mentioned);
        }
        self.with_adopted_type_params(declared, file, scope, hir[e].pos)
    }

    /// `getOuterTypeParameters`: a context sensitive function expression, arrow function or object
    /// literal method has the type parameters of its contextual signature
    /// (`assignContextualParameterTypes`). Returns those of the functions whose bodies contain
    /// `pos`, in `scope`. `isTypeParameterPossiblyReferenced` is true for all of them, because
    /// walking up from a node never reaches their declaration.
    fn adopted_type_params_in_scope(
        &mut self,
        file: FileId,
        mut scope: ScopeId,
        pos: u32,
    ) -> Vec<TypeId> {
        let (hir, bound) = (self.hir(file), self.bound(file));
        let mut adopted = Vec::new();
        while scope.is_some() {
            let s = &bound.scopes[scope.idx()];
            if let ScopeKind::Fn(f) = s.kind
                && self.may_adopt_type_params(file, f)
                && match hir[f].body {
                    FnBody::Block(stmts) => hir
                        .ids(stmts)
                        .next()
                        .is_some_and(|first| pos >= hir[first].start),
                    FnBody::Expr(body) => pos >= hir[body].pos,
                    FnBody::None => false,
                }
            {
                let sig = self.sig_of_fn(file, f);
                adopted.extend(self.adopted_type_params(sig));
            }
            scope = s.parent;
        }
        adopted
    }

    fn identity_mapper_of_declared_for_node(
        &mut self,
        file: FileId,
        scope: ScopeId,
        node: TypeNodeId,
    ) -> MapperId {
        let is_in_conditional_type = self.files().has_conditional_or_mapped_type(file)
            && self.is_in_conditional_type_with_infer(file, node);
        if self.type_params_in_scope(file, scope).is_empty() && !is_in_conditional_type {
            return MapperId::IDENTITY;
        }
        // `getObjectTypeInstantiation`, `getTypeFromConditionalTypeNode`: the type a generic alias
        // refers to depends on all of them, referenced or not. That of a type query has no alias.
        let is_type_query = matches!(
            self.hir(file)[node].kind,
            TypeNodeKind::Typeof { .. } | TypeNodeKind::Import { .. }
        );
        if !is_type_query && self.is_body_of_generic_alias(file, scope, node) {
            return self.identity_mapper(file, scope);
        }
        let mut mentioned = Mentioned {
            candidates: self.type_param_names_in_scope(file, scope),
            ..Mentioned::default()
        };
        self.collect_mentions(file, node, &mut mentioned);
        self.collect_mentions_of_enclosing_extends_types(file, node, &mut mentioned);
        if is_in_conditional_type {
            mentioned.enclosing_infer_params = self.enclosing_infer_params(file, node);
        }
        let mapper =
            self.identity_mapper_of_mentioned(file, scope, self.hir(file)[node].pos, &mentioned);
        // `getIntersectionType`: the alias and all its type arguments are part of the identity of
        // the type (`getAliasKey`). Where the body omits a type parameter, one member carries it
        // instead.
        if let Some(body) = self.intersection_alias_body_pinned_by(file, scope, node) {
            self.collect_mentions(file, body, &mut mentioned);
            let all = self.identity_mapper(file, scope);
            let pos = self.hir(file)[body].pos;
            if self.identity_mapper_of_mentioned(file, scope, pos, &mentioned) != all {
                return all;
            }
        }
        mapper
    }

    /// Same for a method's declarations. A body's inferred return type can involve anything in
    /// scope.
    pub(super) fn identity_mapper_for_fns(
        &mut self,
        file: FileId,
        scope: ScopeId,
        decls: &[(FileId, FnId)],
    ) -> MapperId {
        let enclosing_infer_params = match decls.first() {
            Some(&(f, func)) => self.infer_params_around_signature(f, func),
            None => SmallVec::new(),
        };
        if self.type_params_in_scope(file, scope).is_empty() && enclosing_infer_params.is_empty() {
            return MapperId::IDENTITY;
        }
        let mut mentioned = Mentioned {
            candidates: self.type_param_names_in_scope(file, scope),
            enclosing_infer_params,
            ..Mentioned::default()
        };
        for &(f, func) in decls {
            self.collect_fn_mentions(f, func, &mut mentioned);
            let bound = self.bound(f);
            if let crate::bind::FnOwner::Member(member) = bound.fns[func.idx()].owner
                && let crate::bind::MemberOwner::TypeLiteral(literal) =
                    bound.member_owner[member.idx()]
            {
                self.collect_mentions_of_enclosing_extends_types(f, literal, &mut mentioned);
            }
        }
        let pos = decls
            .iter()
            .find(|d| d.0 == file)
            .map_or(0, |&(f, func)| self.hir(f)[func].start);
        self.identity_mapper_of_mentioned(file, scope, pos, &mentioned)
    }

    /// `containsReference` for the declaration `func` and `tp`, one of its own type parameters.
    pub(super) fn is_own_type_parameter_possibly_referenced(
        &self,
        file: FileId,
        func: FnId,
        tp: TypeParamId,
    ) -> bool {
        let mut mentioned = Mentioned {
            candidates: SmallVec::from_slice(&[self.hir(file)[tp].name]),
            ..Mentioned::default()
        };
        self.collect_fn_mentions(file, func, &mut mentioned);
        let id = self.bound(file).type_param_symbol[tp.idx()];
        mentioned.everything
            || !mentioned.values_in.is_empty()
            || mentioned.type_params.contains(&Sym { file, id })
    }

    /// `isTypeParameterPossiblyReferenced`, `IsConditionalTypeNode(n) &&
    /// ForEachChild(n.ExtendsType, containsReference)` walking up from `node`: the `extends` type
    /// of a conditional type appears in the substitution types below it.
    fn collect_mentions_of_enclosing_extends_types(
        &self,
        file: FileId,
        mut node: TypeNodeId,
        out: &mut Mentioned,
    ) {
        if !self.files().has_conditional_or_mapped_type(file) {
            return;
        }
        while let Some(parent) = Self::type_node_parent(self.hir(file), node).some() {
            if let TypeNodeKind::Cond { extends, .. } = self.hir(file)[parent].kind {
                self.collect_mentions(file, extends, out);
            }
            node = parent;
        }
    }

    /// `getTypeFromConditionalTypeNode` calls `isTypeParameterPossiblyReferenced` for each outer type parameter. That
    /// resolves the names in the conditional type until one refers to the parameter, and reports the others. A type
    /// node of TypeScript is checked anyway.
    #[cold]
    fn resolve_names_in_conditional_type(
        &mut self,
        file: FileId,
        scope: ScopeId,
        node: TypeNodeId,
    ) {
        let params = self.type_params_in_scope(file, scope);
        if params.is_empty()
            || self.bound(file).is_unchecked_type(node.idx())
            || self.is_inferred_file(file)
            || self.is_body_of_generic_alias(file, scope, node)
        {
            return;
        }
        let hir = self.hir(file);
        let mut resolved = SmallVec::<[TypeNodeId; 8]>::new();
        for &param in params {
            let TypeData::TypeParam(declared_in, tp, _) = *self.data(param) else {
                continue;
            };
            if declared_in != file || !self.type_param_has_one_declaration(file, tp) {
                continue;
            }
            let id = self.bound(file).type_param_symbol[tp.idx()];
            let container = hir.parent(hir.node(tp));
            let mut names = Vec::new();
            let mut around = hir.node(node);
            while around.is_some() && around != container && hir.kind(around) != Kind::Block {
                if let NodeData::Type(t) = hir.data(around)
                    && let TypeNodeKind::Cond { extends, .. } = hir[t].kind
                {
                    collect_names_of_types(hir, hir.node(extends), &mut names);
                }
                around = hir.parent(around);
            }
            if around == container {
                collect_names_of_types(hir, hir.node(node), &mut names);
            }
            for name in names {
                let is_found = match hir[name].kind {
                    TypeNodeKind::Ref { name: text, .. } => {
                        if self.bound(file).is_unchecked_type(name.idx()) {
                            continue;
                        }
                        let scope = self.bound(file).type_scope[name.idx()];
                        let is_resolved = resolved.contains(&name);
                        resolved.push(name);
                        self.resolve_type_reference_name(file, scope, text, is_resolved)
                            == Some(Sym { file, id })
                    }
                    TypeNodeKind::Typeof { expr, .. } if expr.is_some() => {
                        let first = first_identifier(hir, expr);
                        let bound = self.bound(file);
                        let symbol = bound.symbol_of_expr(first);
                        if matches!(hir[first].kind, ExprKind::This) {
                            true
                        } else if symbol.is_none() {
                            // What another file declares isn't inside `container`.
                            self.type_from_node(file, name);
                            false
                        } else {
                            // `isNodeDescendantOf`
                            (bound.symbol(symbol).decls.iter()).any(|&decl| {
                                hir.find_ancestor(hir.node(decl), |it| it == container)
                                    .is_some()
                            })
                        }
                    }
                    TypeNodeKind::Typeof { .. } => true,
                    _ => false,
                };
                if is_found {
                    break;
                }
            }
        }
    }

    /// True if a conditional type around `node` has an `infer` type.
    fn is_in_conditional_type_with_infer(&self, file: FileId, mut node: TypeNodeId) -> bool {
        let (hir, bound) = (self.hir(file), self.bound(file));
        while let Some(parent) = Self::type_node_parent(hir, node).some() {
            if let TypeNodeKind::Cond { extends, .. } = hir[parent].kind
                && bound.type_scope[extends.idx()].is_some()
            {
                return true;
            }
            node = parent;
        }
        false
    }

    /// `getOuterTypeParameters` for a function type or a member of a type literal: the `infer` type parameters of the
    /// conditional types around it.
    fn infer_params_around_signature(&mut self, file: FileId, func: FnId) -> SmallVec<[TypeId; 4]> {
        use crate::bind::{FnOwner, MemberOwner};
        let bound = self.bound(file);
        if !bound.fns[func.idx()].is_in_conditional_type {
            return SmallVec::new();
        }
        let node = match bound.fns[func.idx()].owner {
            FnOwner::Type(function_type) => function_type,
            FnOwner::Member(member) => match bound.member_owner[member.idx()] {
                MemberOwner::TypeLiteral(literal) => literal,
                _ => return SmallVec::new(),
            },
            _ => return SmallVec::new(),
        };
        self.enclosing_infer_params(file, node)
    }

    fn enclosing_infer_params(
        &mut self,
        file: FileId,
        mut node: TypeNodeId,
    ) -> SmallVec<[TypeId; 4]> {
        let mut declared = Vec::new();
        while let Some(parent) = Self::type_node_parent(self.hir(file), node).some() {
            if let TypeNodeKind::Cond { extends, .. } = self.hir(file)[parent].kind {
                self.collect_infer_params(file, extends, &mut declared);
            }
            node = parent;
        }
        declared
            .into_iter()
            .map(|tp| self.type_param(file, tp))
            .collect()
    }

    fn collect_fn_mentions(&self, file: FileId, func: FnId, out: &mut Mentioned) {
        let hir = self.hir(file);
        let f = &hir[func];
        if !matches!(f.body, FnBody::None) && f.ret.is_none() {
            out.everything = true;
            return;
        }
        for tp in f.type_params.iter() {
            self.collect_mentions(file, hir[tp].constraint, out);
            self.collect_mentions(file, hir[tp].default, out);
        }
        for p in f.params.iter() {
            // FOR SPEED: the type is the only child that has children.
            if hir[p].default.is_none()
                && matches!(hir[hir[p].pat].kind, PatKind::Ident(_))
                && hir.param_modifiers(p).is_empty()
            {
                self.collect_mentions(file, hir[p].ty, out);
            } else {
                self.collect_mentions_in_node(file, hir.node(p), out);
            }
        }
        self.collect_mentions(file, f.this_ty(hir), out);
        self.collect_mentions(file, f.ret, out);
    }

    /// `containsReference` for a node that need not be a type node.
    fn collect_mentions_in_node(&self, file: FileId, node: Node, out: &mut Mentioned) {
        let hir = self.hir(file);
        let mut left = SmallVec::<[Node; 16]>::new();
        left.push(node);
        while let Some(node) = left.pop()
            && !out.everything
        {
            let is_method = match hir.data(node) {
                NodeData::Type(t) => {
                    self.collect_mentions(file, t, out);
                    continue;
                }
                NodeData::Member(m) => hir[m].kind == MemberKind::Method,
                NodeData::Prop(p) => hir[p].kind == PropKind::Method,
                _ => false,
            };
            if is_method && hir.function_of(node).is_some() {
                self.collect_fn_mentions(file, hir.function_of(node), out);
                continue;
            }
            hir.for_each_child(node, &mut |child| {
                left.push(child);
                false
            });
        }
    }

    fn collect_mentions(&self, file: FileId, node: TypeNodeId, out: &mut Mentioned) {
        if node.is_none() || out.everything {
            return;
        }
        let hir = self.hir(file);
        let list = |c: &Self, nodes: IdList<TypeNodeId>, out: &mut Mentioned| {
            for n in hir.ids(nodes) {
                c.collect_mentions(file, n, out);
            }
        };
        match hir[node].kind {
            TypeNodeKind::Error
            | TypeNodeKind::StringLit(_)
            | TypeNodeKind::NumberLit(_)
            | TypeNodeKind::BigIntLit { .. }
            | TypeNodeKind::BoolLit(_)
            | TypeNodeKind::UniqueSymbol => {}
            TypeNodeKind::Heritage { args, .. } => list(self, args, out),
            TypeNodeKind::Keyword(keyword) => out.this |= keyword == Keyword::This,
            TypeNodeKind::Ref { name, args } => {
                if name.len() == 1
                    && args.is_empty()
                    && let Some(name) = hir.texts(name).next()
                {
                    // `getSymbolFromTypeReference`: an inner type parameter can shadow an outer one
                    // of the same name.
                    if out.candidates.contains(&name) {
                        let bound = self.bound(file);
                        let scope = bound.type_scope[node.idx()];
                        let found = self.files().resolve_name(file, scope, name, SymFlags::TYPE);
                        if let Some(found) = found
                            && !out.type_params.contains(&found)
                        {
                            out.type_params.push(found);
                        }
                    }
                }
                list(self, args, out);
            }
            TypeNodeKind::Template { types, .. }
            | TypeNodeKind::Union(types)
            | TypeNodeKind::Intersection(types) => list(self, types, out),
            TypeNodeKind::Array(t)
            | TypeNodeKind::Keyof(t)
            | TypeNodeKind::Readonly(t)
            | TypeNodeKind::Unique(t)
            | TypeNodeKind::JSDoc { ty: t, .. } => self.collect_mentions(file, t, out),
            TypeNodeKind::Tuple(elems) => {
                for e in elems.iter() {
                    self.collect_mentions(file, hir[e].ty, out);
                }
            }
            TypeNodeKind::Fn(func) => self.collect_fn_mentions(file, func, out),
            TypeNodeKind::Object(members) => {
                for m in members.iter() {
                    // The type of an index signature is the return type of its function, the same
                    // node.
                    if hir[m].func.is_some() {
                        self.collect_fn_mentions(file, hir[m].func, out);
                    } else {
                        self.collect_mentions(file, hir[m].ty, out);
                    }
                }
            }
            TypeNodeKind::Cond {
                check,
                extends,
                yes,
                no,
            } => {
                for n in [check, extends, yes, no] {
                    self.collect_mentions(file, n, out);
                }
            }
            TypeNodeKind::Infer(tp) => {
                let declared = Sym {
                    file,
                    id: self.bound(file).type_param_symbol[tp.idx()],
                };
                if !out.type_params.contains(&declared) {
                    out.type_params.push(declared);
                }
                self.collect_mentions(file, hir[tp].constraint, out);
            }
            TypeNodeKind::Mapped(m) => {
                let mapped = &hir[m];
                self.collect_mentions(file, hir[mapped.param].constraint, out);
                self.collect_mentions(file, mapped.name_ty, out);
                self.collect_mentions(file, mapped.ty, out);
            }
            TypeNodeKind::IndexedAccess { obj, index } => {
                self.collect_mentions(file, obj, out);
                self.collect_mentions(file, index, out);
            }
            // `isTypeParameterPossiblyReferenced`: the type of a value can involve the type
            // parameters that enclose its declaration.
            TypeNodeKind::Typeof { args, expr, .. } => {
                list(self, args, out);
                if expr.is_none() {
                    out.everything = true;
                    return;
                }
                let root = first_identifier(hir, expr);
                // `typeof this.x`
                let ExprKind::Ident(name) = hir[root].kind else {
                    out.everything = true;
                    return;
                };
                let bound = self.bound(file);
                let symbol = bound.symbol_of_expr(root);
                // Nothing in the file declares it, so its declaration has no enclosing type
                // parameter.
                if symbol.is_none() {
                    return;
                }
                let decls = bound.symbol(symbol).decls;
                let mut scope = bound.type_scope[node.idx()];
                while scope.is_some() {
                    let s = &bound.scopes[scope.idx()];
                    // A function or a class is inside itself (`isNodeDescendantOf`).
                    let is_its_own = match s.kind {
                        ScopeKind::Fn(f) => decls.contains(&Decl::Fn(f)),
                        ScopeKind::Class(c) => decls.contains(&Decl::Class(c)),
                        _ => false,
                    };
                    let local = bound.lookup(s.locals, name);
                    let local = local.map(|it| bound.export_symbol_of_value_symbol_if_exported(it));
                    if is_its_own || local == Some(symbol) {
                        break;
                    }
                    scope = s.parent;
                }
                if scope.is_some() && !out.values_in.contains(&(file, scope)) {
                    out.values_in.push((file, scope));
                }
            }
            TypeNodeKind::Import { args, .. } => list(self, args, out),
            TypeNodeKind::Predicate { param, ty, .. } => {
                out.this |= param == known::this;
                self.collect_mentions(file, ty, out);
            }
        }
    }

    /// `getDeclaredTypeOfSymbol(getSymbolOfDeclaration(tp))`: the declarations of one symbol
    /// declare one type parameter (`infer T` twice in one `extends` type, `<A, A>`).
    pub(super) fn declared_type_of_type_parameter(
        &mut self,
        file: FileId,
        tp: TypeParamId,
    ) -> TypeId {
        let symbol = self.bound(file).type_param_symbol[tp.idx()];
        if symbol.is_none() {
            return self.type_param(file, tp);
        }
        let sym = self.files().sym(file, symbol);
        self.declared_type(sym)
    }

    /// Returns `params` without those that have the same name, and therefore the same symbol, as an earlier
    /// one. `core.AppendIfUnique` in `getTypeParametersFromDeclaration` and `appendTypeParameters`.
    fn distinct_type_params(
        &self,
        file: FileId,
        params: Span<TypeParamId>,
    ) -> impl Iterator<Item = TypeParamId> + use<'p, 's> {
        let hir = self.hir(file);
        let mut names = OrderedSet::default();
        params.iter().filter(move |&tp| {
            let name = hir[tp].name;
            name == Atom::NONE || name == known::empty || names.insert(name)
        })
    }

    /// `getLocalTypeParametersOfClassOrInterfaceOrTypeAlias`: the type parameters of all the
    /// declarations of a class, an interface or an alias, in order of first occurrence. Those with
    /// the same name are one type parameter.
    pub fn type_params_of_symbol(&self, sym: Sym) -> List<'p, TypeId> {
        List::from(self.local_type_params_of_symbol(sym).into_vec())
    }

    /// Same, for callers that only read them.
    pub(super) fn local_type_params_of_symbol(&self, sym: Sym) -> SmallVec<[TypeId; 4]> {
        match self.files().only_type_param_list(sym) {
            Some((file, params)) => self.types_of_distinct_type_params(file, params),
            None => self.local_type_params_of_several_declarations(sym),
        }
    }

    fn types_of_distinct_type_params(
        &self,
        file: FileId,
        params: Span<TypeParamId>,
    ) -> SmallVec<[TypeId; 4]> {
        let hir = self.hir(file);
        let mut types = SmallVec::new();
        'params: for tp in params.iter() {
            let name = hir[tp].name;
            if name != Atom::NONE && name != known::empty {
                for earlier in params.iter() {
                    if earlier == tp {
                        break;
                    }
                    if hir[earlier].name == name {
                        continue 'params;
                    }
                }
            }
            types.push(self.type_param(file, tp));
        }
        types
    }

    #[inline(never)]
    fn local_type_params_of_several_declarations(&self, sym: Sym) -> SmallVec<[TypeId; 4]> {
        let files = self.files();
        let lists = files.type_param_lists(sym);
        if files.can_have_several_type_param_owners(sym, &lists) {
            return self.local_type_params_by_owners(sym);
        }
        self.local_type_params_of_lists(&lists)
    }

    #[inline(never)]
    fn local_type_params_by_owners(&self, sym: Sym) -> SmallVec<[TypeId; 4]> {
        self.local_type_params_of_lists(&self.files().type_param_lists_and_owners(sym))
    }

    #[inline(always)]
    fn local_type_params_of_lists<O: Copy + Eq + std::hash::Hash>(
        &self,
        lists: &[(FileId, Span<TypeParamId>, O)],
    ) -> SmallVec<[TypeId; 4]> {
        if let [(file, params, _)] = *lists {
            return self.types_of_distinct_type_params(file, params);
        }
        // Each declaration has its own type parameters here. They're taken from a single
        // declaration as far as it has them, so that whatever a constraint or a default references
        // is among them. That's the declaration with the most type parameters, and among those the
        // first that specifies defaults.
        let mut best: Option<(FileId, Span<TypeParamId>, O, bool)> = None;
        for &(file, params, owner) in lists {
            let hir = self.hir(file);
            let has_defaults = params.iter().any(|tp| hir[tp].default.is_some());
            if best.is_none_or(|(_, most, _, with_defaults)| {
                params.len() > most.len()
                    || params.len() == most.len() && has_defaults && !with_defaults
            }) {
                best = Some((file, params, owner, has_defaults));
            }
        }
        let Some((best_file, best, best_owner, _)) = best else {
            return SmallVec::new();
        };
        let (mut names_in_best, mut first_in_best) =
            (OrderedSet::default(), SmallVec::<[_; 4]>::new());
        for b in best.iter() {
            if names_in_best.insert(self.hir(best_file)[b].name) {
                first_in_best.push(b);
            }
        }
        let (mut names, mut all) = (OrderedSet::default(), SmallVec::new());
        for &(file, params, owner) in lists {
            for tp in params.iter() {
                let name = self.hir(file)[tp].name;
                if names.insert((name, owner)) {
                    all.push(match names_in_best.index_of(name) {
                        Some(index) if owner == best_owner => {
                            self.type_param(best_file, first_in_best[index])
                        }
                        _ => self.type_param(file, tp),
                    });
                }
            }
        }
        all
    }

    /// `getOuterTypeParametersOfClassOrInterface`: the type parameters of the declarations that
    /// enclose `sym`, outermost first, without the `this` types.
    pub fn outer_type_params_of_symbol(&mut self, sym: Sym) -> List<'p, TypeId> {
        let symbol = self.files().symbol(sym);
        // A merged symbol is declared at the top level of a file or of a namespace in each of its
        // declarations.
        if symbol.flags.contains(SymFlags::MERGED) {
            return List::default();
        }
        let (file, bound) = (sym.file, self.bound(sym.file));
        // The class if it's one, or else the interface's first declaration.
        let scope_of_class = symbol.decls.iter().find_map(|d| match *d {
            Decl::Class(c) => Some(bound.class_scope[c.idx()]),
            _ => None,
        });
        let own = scope_of_class.or_else(|| {
            symbol.decls.iter().find_map(|d| match *d {
                Decl::Interface(i) => Some(bound.interface_scope[i.idx()]),
                _ => None,
            })
        });
        let Some(own) = own.filter(|scope| scope.is_some()) else {
            return List::default();
        };
        let all = self.type_params_in_scope(file, bound.scopes[own.idx()].parent);
        if !all
            .iter()
            .any(|&p| matches!(self.data(p), TypeData::ThisParam(_)))
        {
            return List::Permanent(all);
        }
        let others = all.iter().copied();
        List::from(
            others
                .filter(|&p| !matches!(self.data(p), TypeData::ThisParam(_)))
                .collect::<Vec<_>>(),
        )
    }

    /// The type parameters that the `args` of a `TypeData::Ref` to `sym` correspond to: the outer
    /// ones of the declaration, then its own.
    pub(super) fn all_type_params_of_symbol(&mut self, sym: Sym) -> List<'p, TypeId> {
        if self
            .files()
            .flags(sym)
            .intersects(SymFlags::CLASS | SymFlags::INTERFACE)
        {
            // The declared type has them as its type arguments.
            let declared = self.declared_type(sym);
            if matches!(self.data(declared), TypeData::Ref { .. }) {
                return List::Permanent(self.type_arguments(declared));
            }
        }
        List::from(self.local_type_params_of_symbol(sym).into_vec())
    }

    pub(super) fn type_param_decl(&self, param: TypeId) -> Option<(FileId, &'p TypeParam)> {
        match *self.data(param) {
            TypeData::TypeParam(file, tp, _) => Some((file, &self.hir(file)[tp])),
            _ => None,
        }
    }

    /// `getConstraintOfTypeParameter`. Returns `None` for a circular constraint.
    pub fn constraint_of_type_param(&mut self, param: TypeId) -> Option<TypeId> {
        if !self.unresolved_renamed_params.is_empty() {
            cold_path();
            self.unresolved_renamed_params.remove(&param);
        }
        if let Some(cached) = self.p.type_param_constraints.get(&self.task, &param) {
            return cached;
        }
        cold_path();
        let TypeData::TypeParam(file, tp, enclosing_mapper) = *self.data(param) else {
            if matches!(self.data(param), TypeData::Marker(Marker::Distributed(_)))
                && !self.has_non_circular_base_constraint(param)
            {
                return None;
            }
            // The constraint of a `this` type or a marker type is assigned when the type is
            // created.
            return self.constraint_from_type_param(param);
        };
        let (before, scope) = (self.non_cacheable_mark(), self.begin_scope());
        let in_progress = &mut self.type_param_constraints_in_progress;
        let is_inner = in_progress.iter().any(|it| it.0 == param);
        in_progress.push((param, false));
        let constraint = self.resolve_constraint_of_type_param(param, file, tp, enclosing_mapper);
        let in_progress = &mut self.type_param_constraints_in_progress;
        let was_assigned_inside = in_progress.pop().is_some_and(|it| it.1);
        let ended = self.end_scope(scope);
        if self.non_cacheable_mark() == before
            && let Ok(stored) = ended
        {
            // `getConstraintFromTypeParameter` assigns `tp.constraint` no matter what's in progress. Of two evaluations,
            // one inside the other, the outer one assigns last.
            let stored = match is_inner {
                true => stored.held_back(),
                false => stored,
            };
            let constraints = &self.p.type_param_constraints;
            match was_assigned_inside {
                true => constraints.rewrite(&self.task, param, constraint, stored),
                false => constraints.insert(&self.task, param, constraint, stored),
            };
            for outer in self.type_param_constraints_in_progress.iter_mut() {
                outer.1 |= outer.0 == param;
            }
        }
        constraint
    }

    #[inline(never)]
    fn resolve_constraint_of_type_param(
        &mut self,
        param: TypeId,
        file: FileId,
        tp: TypeParamId,
        enclosing_mapper: MapperId,
    ) -> Option<TypeId> {
        // FOR SPEED: where `getConstraintFromTypeParameter` finds nothing, and resolves nothing but
        // the constraint of `tp.target`, there's no base constraint to resolve first.
        if enclosing_mapper != MapperId::IDENTITY {
            let declared = self.type_param(file, tp);
            self.constraint_of_type_param(declared)?;
        } else if self.bound(file).infer_positions.is_empty() {
            let (of, declaring_param, _) =
                self.type_param_declaration_with(file, tp, |p: &TypeParam| p.constraint);
            if self.hir(of)[declaring_param].constraint.is_none() {
                return None;
            }
        }
        if !self.has_non_circular_base_constraint(param) {
            return None;
        }
        // What an evaluation inside this one has assigned to `tp.constraint` isn't what this one assigns.
        self.declared_constraint_of_type_param(param, file, tp, enclosing_mapper)
    }

    /// `getConstraintFromTypeParameter`: same, whether or not it's circular.
    pub(super) fn constraint_from_type_param(&mut self, param: TypeId) -> Option<TypeId> {
        if !self.unresolved_renamed_params.is_empty() {
            self.unresolved_renamed_params.remove(&param);
        }
        let (file, tp, enclosing_mapper) = match *self.data(param) {
            TypeData::TypeParam(file, tp, enclosing_mapper) => (file, tp, enclosing_mapper),
            TypeData::ThisParam(sym) => return Some(self.declared_type(sym)),
            TypeData::Marker(Marker::Distributed(of)) => return Some(of),
            _ if param == TypeId::MARKER_SUB => return Some(TypeId::MARKER_SUPER),
            _ if param == TypeId::MARKER_SUB_FOR_CHECK => {
                return Some(TypeId::MARKER_SUPER_FOR_CHECK);
            }
            _ => return None,
        };
        // `tp.constraint`, if it's known not to be circular or has been assigned.
        if let Some(Some(cached)) = self.p.type_param_constraints.get(&self.task, &param) {
            return Some(cached);
        }
        self.declared_constraint_of_type_param(param, file, tp, enclosing_mapper)
    }

    /// What `getConstraintFromTypeParameter` assigns to `tp.constraint` of the type parameter `param`, declared at `tp`.
    fn declared_constraint_of_type_param(
        &mut self,
        param: TypeId,
        file: FileId,
        tp: TypeParamId,
        enclosing_mapper: MapperId,
    ) -> Option<TypeId> {
        // A cloned type parameter's constraint is the declared constraint instantiated with the
        // clone's mapper.
        if enclosing_mapper != MapperId::IDENTITY {
            let declared = self.type_param(file, tp);
            let constraint = self.constraint_of_type_param(declared)?;
            let mapper = self.clone_mapper(file, tp, enclosing_mapper);
            return Some(self.instantiate(constraint, mapper));
        }
        let (of, declaring_param, lists) =
            self.type_param_declaration_with(file, tp, |p: &TypeParam| p.constraint);
        let node = self.hir(of)[declaring_param].constraint;
        if node.is_none() {
            if self.bound(file).infer_positions.is_empty() {
                return None;
            }
            return self.inferred_type_param_constraint(param, file, tp, false);
        }
        let mut constraint = self.type_from_node(of, node);
        // A constraint of `any` isn't a constraint. A mapped type's key type is still constrained
        // to keys.
        if self.has_any_flag(constraint) && !self.is_error_type(constraint) {
            constraint = if self
                .hir(of)
                .mapped
                .iter()
                .any(|m| m.param == declaring_param)
            {
                self.union(&[TypeId::STRING, TypeId::NUMBER, TypeId::SYMBOL])
            } else {
                TypeId::UNKNOWN
            };
        }
        Some(match lists {
            Some((theirs, own)) => {
                self.in_terms_of_own_type_params(constraint, (of, theirs), (file, own))
            }
            None => constraint,
        })
    }

    /// `getConstraintDeclaration`, `getResolvedTypeParameterDefault`: returns the first of all the
    /// type parameter's declarations that has the requested `part`, or else its own declaration.
    /// Type parameters with the same name in the declarations of a class or an interface are one
    /// type parameter. A result from another declaration is returned with that declaration's type
    /// parameters and this one's.
    pub(super) fn type_param_declaration_with(
        &self,
        file: FileId,
        tp: TypeParamId,
        part: fn(&TypeParam) -> TypeNodeId,
    ) -> (
        FileId,
        TypeParamId,
        Option<(Span<TypeParamId>, Span<TypeParamId>)>,
    ) {
        let (hir, bound) = (self.hir(file), self.bound(file));
        // `infer U` occurring twice is one type parameter.
        let symbol = bound.type_param_symbol[tp.idx()];
        if symbol.is_some() && bound.symbol(symbol).decls.len() > 1 {
            for &decl in bound.symbol(symbol).decls {
                if let Decl::TypeParam(p) = decl
                    && part(&hir[p]).is_some()
                {
                    return (file, p, None);
                }
            }
        }
        let scope = bound.type_param_scope[tp.idx()];
        if scope.is_none() {
            return (file, tp, None);
        }
        let (owner, own) = match bound.scopes[scope.idx()].kind {
            ScopeKind::Interface(i) => (bound.interface_symbol[i.idx()], hir[i].type_params),
            ScopeKind::Class(c) => (bound.class_symbol[c.idx()], hir[c].type_params),
            _ => return (file, tp, None),
        };
        if owner.is_none() {
            return (file, tp, None);
        }
        let declared = bound.symbol(owner);
        if declared.decls.len() < 2 && !declared.flags.contains(SymFlags::MERGED) {
            return (file, tp, None);
        }
        let name = hir[tp].name;
        for (of, decl) in self.files().decls_of(self.files().sym(file, owner)) {
            let other = self.hir(of);
            let Some(theirs) = decl.type_params_of_class_or_interface(other) else {
                continue;
            };
            if let Some(p) = theirs
                .iter()
                .find(|&p| other[p].name == name && part(&other[p]).is_some())
            {
                return if (of, p) == (file, tp) {
                    (file, tp, None)
                } else {
                    (of, p, Some((theirs, own)))
                };
            }
        }
        (file, tp, None)
    }

    /// Rewrites a type that one declaration of a class or an interface expresses in `theirs`, its
    /// type parameters, in terms of `own`, those of another declaration. They correspond by name.
    fn in_terms_of_own_type_params(
        &mut self,
        ty: TypeId,
        theirs: (FileId, Span<TypeParamId>),
        own: (FileId, Span<TypeParamId>),
    ) -> TypeId {
        if self.is_closed_type(ty) {
            return ty;
        }
        let mut pairs = Vec::with_capacity(theirs.1.len());
        for p in theirs.1.iter() {
            let name = self.hir(theirs.0)[p].name;
            if let Some(q) = own.1.iter().find(|&q| self.hir(own.0)[q].name == name) {
                pairs.push((self.type_param(theirs.0, p), self.type_param(own.0, q)));
            }
        }
        let mapper = self.types().mapper(pairs);
        self.instantiate(ty, mapper)
    }

    /// The type parameter list that `tp` is in.
    fn type_params_declared_with(&self, file: FileId, tp: TypeParamId) -> Span<TypeParamId> {
        let (hir, bound) = (self.hir(file), self.bound(file));
        let scope = bound.type_param_scope[tp.idx()];
        match scope.is_some().then(|| bound.scopes[scope.idx()].kind) {
            Some(ScopeKind::Fn(f)) => hir[f].type_params,
            Some(ScopeKind::Class(c)) => hir[c].type_params,
            Some(ScopeKind::Interface(i)) => hir[i].type_params,
            _ => Span::new(tp.0, 1),
        }
    }

    /// The outer type parameters that the constraints and defaults of `param` and its siblings can mention. Empty for a
    /// clone whose mapper already has them.
    pub(super) fn unmapped_outer_type_params(&mut self, param: TypeId) -> Vec<TypeId> {
        let TypeData::TypeParam(file, tp, mapper) = *self.data(param) else {
            return Vec::new();
        };
        let (hir, bound) = (self.hir(file), self.bound(file));
        let scope = bound.type_param_scope[tp.idx()];
        if scope.is_none()
            || (self.types().mapping(mapper).iter())
                .any(|pair| self.flags(pair.0) & tf::TYPE_PARAMETER != 0)
        {
            return Vec::new();
        }
        let outer = self.identity_mapper(file, bound.scopes[scope.idx()].parent);
        let referenced: SmallVec<[MapperId; 4]> = (self.type_params_declared_with(file, tp).iter())
            .flat_map(|it| [hir[it].constraint, hir[it].default])
            .filter(|node| node.is_some() && outer != MapperId::IDENTITY)
            .map(|node| self.identity_mapper_of_declared_for_node(file, scope, node))
            .collect();
        (self.mapping_in_declaration_order(outer).iter())
            .map(|pair| pair.0)
            .filter(|&it| {
                referenced
                    .iter()
                    .any(|&by| self.types().map(by, it).is_some())
            })
            .collect()
    }

    /// `instantiateSignatureEx`, the mapper assigned to a cloned type parameter: the mappings of
    /// `enclosing_mapper`, plus the clones for the type parameters declared in the same list as `tp`.
    /// `getUniqueTypeParameters`: its mapper only has the renamed type parameters. The others are
    /// the clones for `enclosing_mapper` without the new names.
    fn clone_mapper(&self, file: FileId, tp: TypeParamId, enclosing_mapper: MapperId) -> MapperId {
        let (hir, list) = (self.hir(file), self.type_params_declared_with(file, tp));
        let mapping = self.types().mapping(enclosing_mapper);
        // The entries of a renamed clone: its new name, and the serial that distinguishes its
        // clones (`renamed_type_param`, `unique_type_params`).
        let is_new_name = |pair: &(TypeId, TypeId)| {
            matches!(
                self.data(pair.0),
                TypeData::StringLit { .. } | TypeData::NumberLit { .. }
            )
        };
        let before_renaming = if mapping.iter().any(is_new_name) {
            let without_new_names = (mapping.iter().copied())
                .filter(|pair| !is_new_name(pair))
                .collect();
            self.types().mapper(without_new_names)
        } else {
            enclosing_mapper
        };
        let fresh: SmallVec<[(TypeId, TypeId); 4]> = list
            .iter()
            .map(|t| {
                let declared = self.type_param(file, t);
                let keeps_name = before_renaming != enclosing_mapper
                    && self
                        .new_type_param_name(hir[t].name, enclosing_mapper)
                        .is_none();
                let enclosing_mapper = if keeps_name {
                    before_renaming
                } else {
                    enclosing_mapper
                };
                (declared, self.cloned_type_param(file, t, enclosing_mapper))
            })
            .collect();
        let mut pairs = Vec::with_capacity(mapping.len() + fresh.len());
        pairs.extend(
            mapping
                .iter()
                .copied()
                .filter(|p| !fresh.iter().any(|f| f.0 == p.0)),
        );
        pairs.extend_from_slice(&fresh);
        self.types().mapper(pairs)
    }

    /// `getInferredTypeParameterConstraint`: the constraint implied for `infer T` by its position.
    #[inline(never)]
    pub(super) fn inferred_type_param_constraint(
        &mut self,
        param: TypeId,
        file: FileId,
        tp: TypeParamId,
        omit_type_references: bool,
    ) -> Option<TypeId> {
        use crate::bind::InferPosition;
        let bound = self.bound(file);
        let symbol = bound.type_param_symbol[tp.idx()];
        if symbol.is_none() {
            return None;
        }
        let position_of = |p: TypeParamId| {
            bound
                .infer_positions
                .binary_search_by_key(&p, |e| e.0)
                .ok()
                .map(|i| bound.infer_positions[i].1)
        };
        let decls = bound.symbol(symbol).decls;
        if !decls
            .iter()
            .any(|d| matches!(*d, Decl::TypeParam(p) if position_of(p).is_some()))
        {
            return None;
        }
        if !omit_type_references {
            if let Some(known) = self.p.inferred_constraints.get(&self.task, &param) {
                return known;
            }
            if let Some(raw) = self.provisional(Query::InferredConstraint(param)) {
                return (raw != 0).then(|| TypeId(raw as u32 - 1));
            }
            if !self.enter(Query::InferredConstraint(param)) {
                return None;
            }
        }
        let mut inferences = Vec::new();
        for &decl in decls {
            let Decl::TypeParam(p) = decl else { continue };
            match position_of(p) {
                Some(InferPosition::TypeArgument(node, index)) if !omit_type_references => {
                    let hir = self.hir(file);
                    let TypeNodeKind::Ref { name, args } = hir[node].kind else {
                        continue;
                    };
                    let names: SmallVec<[Atom; 4]> = hir.texts(name).collect();
                    let Some(sym) = self.files().resolve_entity(
                        file,
                        bound.type_scope[node.idx()],
                        &names,
                        SymFlags::TYPE,
                    ) else {
                        continue;
                    };
                    let Some(sym) = self.files().resolve_alias_as(sym, SymFlags::TYPE) else {
                        continue;
                    };
                    let sym = self.merged_symbol_of_class_or_interface(sym);
                    // `getTypeParametersForTypeReferenceOrImport`
                    let reference = self.type_from_node(file, node);
                    if self.is_error_type(reference) {
                        continue;
                    }
                    let params = self.local_type_params_of_symbol(sym);
                    let Some(&target) = params.get(index as usize) else {
                        continue;
                    };
                    let Some(declared) = self.constraint_of_type_param(target) else {
                        continue;
                    };
                    // `newDeferredTypeMapper`: the type arguments aren't resolved unless the
                    // constraint references a type parameter.
                    let constraint = if !self.is_closed_type(declared) {
                        let actual = self.types_from_nodes(file, args);
                        let filled = self.fill_type_args(&params, &actual);
                        let mapper = self.mapper_from(&params, &filled);
                        self.instantiate(declared, mapper)
                    } else {
                        declared
                    };
                    // `U extends T` in `Foo<infer X, infer X>` says that X extends X.
                    if constraint != param {
                        inferences.push(constraint);
                    }
                }
                Some(InferPosition::Rest) => inferences.push(self.array_of(TypeId::UNKNOWN)),
                Some(InferPosition::Template) => inferences.push(TypeId::STRING),
                Some(InferPosition::MappedKey) => {
                    inferences.push(self.union(&[TypeId::STRING, TypeId::NUMBER, TypeId::SYMBOL]))
                }
                // `{ [K in X]: E } extends { [_ in Y]: infer T } ? ..`: `E`, with the constraint of
                // `K` substituted for `K`.
                Some(InferPosition::MappedTemplate(checked)) => {
                    let mapped = self.hir(file)[checked];
                    let template = self.type_from_node(file, mapped.ty);
                    let key = self.type_param(file, mapped.param);
                    let over = match self.hir(file)[mapped.param].constraint {
                        declared_constraint if declared_constraint.is_some() => {
                            self.type_from_node(file, declared_constraint)
                        }
                        _ => self.union(&[TypeId::STRING, TypeId::NUMBER, TypeId::SYMBOL]),
                    };
                    let mapper = self.mapper_from(&[key], &[over]);
                    inferences.push(self.instantiate(template, mapper));
                }
                Some(InferPosition::TypeArgument(..)) | None => {}
            }
        }
        let constraint = if inferences.is_empty() {
            None
        } else {
            Some(self.intersection(&inferences))
        };
        if !omit_type_references {
            match self.leave(Query::InferredConstraint(param)) {
                Ok(stored) => {
                    self.p
                        .inferred_constraints
                        .insert(&self.task, param, constraint, stored);
                }
                Err(open) => {
                    let raw = constraint.map_or(0, |ty| u64::from(ty.0) + 1);
                    self.cache_provisionally(Query::InferredConstraint(param), raw, open);
                }
            }
        }
        constraint
    }

    /// `hasTypeParameterDefault`: nothing is resolved, and a circular default counts.
    pub(super) fn has_type_parameter_default(&self, param: TypeId) -> bool {
        let TypeData::TypeParam(file, tp, _) = *self.data(param) else {
            return false;
        };
        let (of, declaring_param, _) =
            self.type_param_declaration_with(file, tp, |p: &TypeParam| p.default);
        self.hir(of)[declaring_param].default.is_some() && !self.is_renamed_type_param(param)
    }

    /// `getDefaultFromTypeParameter`
    pub fn default_of_type_param(&mut self, param: TypeId) -> Option<TypeId> {
        if let Some(cached) = self.p.type_param_defaults.get(&self.task, &param) {
            return cached;
        }
        let TypeData::TypeParam(file, tp, enclosing_mapper) = *self.data(param) else {
            return None;
        };
        let mut in_progress = self.defaults_in_progress.iter_mut();
        if let Some(resolving) = in_progress.find(|resolving| resolving.0 == param) {
            resolving.2 = true;
            let height = resolving.1;
            // The default that's requested twice is the circular one. With another default, a guarded query or a
            // measurement of variances in between, whether it's this one depends on where the cycle was entered.
            let innermost = self.defaults_in_progress.last();
            let has_other_default = innermost.is_some_and(|innermost| innermost.0 != param);
            let mut measurements = self.unfinished_measurements.iter();
            let is_measuring = measurements.any(|it| it.stack_height >= height);
            self.note_state_was_read();
            // The measurement gets its result all the same, and it's one that no other task may take before the commit.
            self.has_uncommitted_measurement_cycle |= is_measuring;
            if has_other_default
                || is_measuring
                || self.stack[height..].iter().any(|&q| is_guarded(q))
            {
                self.close_cycle(height);
            }
            return None;
        }
        let (before, scope) = (self.non_cacheable_mark(), self.begin_scope());
        let default = self.resolve_default_of_type_param(param, file, tp, enclosing_mapper);
        let ended = self.end_scope(scope);
        if self.non_cacheable_mark() == before
            && let Ok(stored) = ended
        {
            self.p
                .type_param_defaults
                .insert(&self.task, param, default, stored);
        }
        default
    }

    /// `getResolvedTypeParameterDefault(t) == circularConstraintType`
    pub(super) fn has_circular_default(&mut self, param: TypeId) -> bool {
        self.default_of_type_param(param);
        let circular = &self.p.circular_type_param_defaults;
        circular.get(&self.task, &param).is_some()
    }

    /// `getResolvedTypeParameterDefault`. Returns `None` for `noConstraintType` and
    /// `circularConstraintType`.
    #[inline(never)]
    fn resolve_default_of_type_param(
        &mut self,
        param: TypeId,
        file: FileId,
        tp: TypeParamId,
        enclosing_mapper: MapperId,
    ) -> Option<TypeId> {
        // A cloned type parameter's default is the declared default instantiated with the clone's
        // mapper.
        if enclosing_mapper != MapperId::IDENTITY {
            let declared = self.type_param(file, tp);
            let default = self.default_of_type_param(declared)?;
            let mapper = self.clone_mapper(file, tp, enclosing_mapper);
            return Some(self.instantiate(default, mapper));
        }
        let (of, declaring_param, lists) =
            self.type_param_declaration_with(file, tp, |p: &TypeParam| p.default);
        let node = self.hir(of)[declaring_param].default;
        if node.is_none() {
            return None;
        }
        self.defaults_in_progress
            .push((param, self.stack.len(), false));
        let default = self.type_from_node(of, node);
        let resolving = self.defaults_in_progress.pop();
        if resolving.is_some_and(|resolving| resolving.2) {
            // This result is final, whatever else is in progress. Store in this order, so that
            // another task that finds no default also finds the reason.
            (self.p.circular_type_param_defaults).insert(&self.task, param, (), Stored::new());
            (self.p.type_param_defaults).insert(&self.task, param, None, Stored::new());
            return None;
        }
        Some(match lists {
            Some((theirs, own)) => {
                self.in_terms_of_own_type_params(default, (of, theirs), (file, own))
            }
            None => default,
        })
    }

    /// `fill_type_args` for `sig`'s type parameters, whose defaults may reference those of the type
    /// it was found in.
    pub fn fill_sig_type_args(
        &mut self,
        sig: SigId,
        params: &[TypeId],
        args: &[TypeId],
    ) -> Vec<TypeId> {
        self.fill_sig_type_args_as(sig, params, args, MissingTypeArgument::Unknown)
    }

    pub(super) fn fill_sig_type_args_as(
        &mut self,
        sig: SigId,
        params: &[TypeId],
        args: &[TypeId],
        missing: MissingTypeArgument,
    ) -> Vec<TypeId> {
        let mut filled = self.fill_type_args_as(params, args, missing);
        let outer = self.outer_mapper_of_sig(sig);
        for (ty, &param) in filled.iter_mut().zip(params).skip(args.len()) {
            // A cloned type parameter's default is already instantiated with them.
            if matches!(*self.data(param), TypeData::TypeParam(_, _, enclosing_mapper) if enclosing_mapper == MapperId::IDENTITY)
            {
                *ty = self.instantiate(*ty, outer);
            }
        }
        filled
    }

    /// `fillMissingTypeArguments`: returns `args`, with defaults for the parameters that weren't
    /// given one.
    pub fn fill_type_args(&mut self, params: &[TypeId], args: &[TypeId]) -> Vec<TypeId> {
        self.fill_type_args_as(params, args, MissingTypeArgument::Unknown)
    }

    pub(super) fn fill_type_args_as(
        &mut self,
        params: &[TypeId],
        args: &[TypeId],
        missing: MissingTypeArgument,
    ) -> Vec<TypeId> {
        let actual = args.len().min(params.len());
        let mut filled: Vec<TypeId> = Vec::with_capacity(params.len());
        filled.extend_from_slice(&args[..actual]);
        // Invalid forward references in default types are mapped to the error type.
        filled.resize(params.len(), TypeId::ERROR);
        // The index of each parameter in `params`. Filled in when a default first needs it.
        let mut places: FxHashMap<TypeId, usize> = FxHashMap::default();
        for i in actual..params.len() {
            filled[i] = match self.default_of_type_param(params[i]) {
                Some(default)
                    if missing == MissingTypeArgument::Any
                        && (default == TypeId::UNKNOWN
                            || self.is_identical(default, TypeId::EMPTY_OBJECT)) =>
                {
                    TypeId::ANY
                }
                // `filled` changes with every default, so each one would get a new mapper. Most don't need one.
                Some(default) => match self.types().instantiation_class(default) {
                    InstantiationClass::Unchanged => default,
                    InstantiationClass::TypeParameter
                    | InstantiationClass::DistributedTypeParameter => {
                        let default = self.non_distributed(default);
                        if places.is_empty() {
                            // Like a mapper, keep the first of two equal parameters.
                            for (at, &param) in params.iter().enumerate() {
                                places.entry(param).or_insert(at);
                            }
                        }
                        let target = places.get(&default).map(|&at| filled[at]);
                        self.instantiate_type_parameter_once(default, target)
                    }
                    InstantiationClass::Other => {
                        let mapper = self.mapper_from(params, &filled);
                        self.instantiate(default, mapper)
                    }
                },
                None => match missing {
                    MissingTypeArgument::Any => TypeId::ANY,
                    MissingTypeArgument::Unknown => TypeId::UNKNOWN,
                },
            };
        }
        filled
    }

    // ───────────────────────────── declared types of symbols ─────────────────────────────

    /// The type that `sym` denotes in a type position.
    #[inline]
    pub fn declared_type(&mut self, sym: Sym) -> TypeId {
        if let Some((known, _)) = self.p.declared_types.get(&self.task, &sym) {
            return known;
        }
        self.resolve_declared_type(sym)
    }

    #[inline(never)]
    fn resolve_declared_type(&mut self, sym: Sym) -> TypeId {
        let evaluations = self.evaluations.len();
        if self.awaits_evaluations
            && self.files().flags(sym).contains(SymFlags::TYPE_ALIAS)
            && self.waits_for_evaluation(Query::Declared(sym), sym.file)
            && let Some((known, _)) = self.p.declared_types.get(&self.task, &sym)
        {
            return known;
        }
        loop {
            let ty = self.resolve_declared_type_once(sym);
            if self.unwind_to != self.stack.len()
                || !self.retry_too_deep_query(Query::Declared(sym))
            {
                self.evaluated(evaluations);
                return ty;
            }
            if let Some((known, _)) = self.p.declared_types.get(&self.task, &sym) {
                self.evaluated(evaluations);
                return known;
            }
        }
    }

    /// Inlined. See `resolve_type_of_symbol_once`.
    #[inline(always)]
    fn resolve_declared_type_once(&mut self, sym: Sym) -> TypeId {
        if let Some(raw) = self.provisional(Query::Declared(sym)) {
            return TypeId(raw as u32);
        }
        if !self.enter(Query::Declared(sym)) {
            return if self.found_cycle {
                TypeId::ERROR
            } else {
                TypeId::UNRESOLVED
            };
        }
        let flags = self.files().flags(sym);
        let is_type_alias = flags.contains(SymFlags::TYPE_ALIAS);
        // The case where `declared_type_uncached` would reach `getDeclaredTypeOfEnum`, which also
        // assigns the members' declared types.
        let is_enum = flags.intersects(SymFlags::ENUM)
            && !flags.intersects(SymFlags::CLASS | SymFlags::INTERFACE | SymFlags::TYPE_ALIAS);
        let (ty, member_types) = if is_enum {
            self.get_declared_type_of_enum(sym)
        } else {
            (self.declared_type_uncached(sym), Vec::new())
        };
        let left = self.leave(Query::Declared(sym));
        // `getDeclaredTypeOfTypeAlias`: `popTypeResolution` fails.
        if self.left_a_cycle {
            let stored = self.cycle_result();
            if let Some((file, alias)) = self.alias_declaration(sym) {
                let start = self.hir(file)[alias].name_pos;
                let at = (file, start, self.end_of_token_at(file, start));
                let err = self.new_diagnostic(at, 2456, &[Arg::Sym(sym)]);
                self.add_diagnostic_of(Some(Query::Declared(sym)), err);
            }
            // `if links.declaredType == nil`: the value of an inner evaluation above a `resolution_start` barrier stays, and
            // `links.typeParameters` stays as that evaluation left it.
            return match self.p.declared_types.get(&self.task, &sym) {
                Some((known, _)) => known,
                None => {
                    let error = (TypeId::ERROR, true);
                    self.p
                        .declared_types
                        .insert(&self.task, sym, error, stored)
                        .0
                }
            };
        }
        match left {
            // `getDeclaredTypeOfEnum` assigns `declaredType` of the enum and of each of its members, whatever a nested
            // call has assigned.
            Ok(stored) if is_enum => {
                for &(member, member_type) in &member_types {
                    (self.p.declared_types).rewrite(
                        &self.task,
                        member,
                        (member_type, false),
                        stored,
                    );
                }
                self.p
                    .declared_types
                    .rewrite(&self.task, sym, (ty, false), stored);
            }
            // `getDeclaredTypeOfTypeAlias` assigns `links.typeParameters` after a `popTypeResolution` that succeeds, and
            // keeps the `declaredType` of an inner evaluation above a `resolution_start` barrier.
            Ok(stored) if is_type_alias => {
                if let Some((known, _)) = self.p.declared_types.get(&self.task, &sym) {
                    (self.p.declared_types).rewrite(&self.task, sym, (known, false), stored);
                    return known;
                }
                self.p
                    .declared_types
                    .insert(&self.task, sym, (ty, false), stored);
            }
            Ok(stored) => {
                self.p
                    .declared_types
                    .insert(&self.task, sym, (ty, false), stored);
            }
            Err(open) => self.cache_provisionally(Query::Declared(sym), u64::from(ty.0), open),
        }
        // `getDeclaredTypeOfClassOrInterface` calls `isThislessInterface` once `links.declaredType`
        // is assigned. In a cycle of `extends`, the answers depend on which interface is created
        // first.
        if self.files().flags(sym).contains(SymFlags::INTERFACE) {
            self.has_this_type(sym);
        }
        ty
    }

    /// `tryGetDeclaredTypeOfSymbol`
    fn declared_type_uncached(&mut self, sym: Sym) -> TypeId {
        let flags = self.files().flags(sym);
        if flags.intersects(SymFlags::CLASS | SymFlags::INTERFACE) {
            // `getDeclaredTypeOfClassOrInterface`: a reference to itself whose type arguments are
            // its outer type parameters and its own.
            let outer = self.outer_type_params_of_symbol(sym);
            let local = self.local_type_params_of_symbol(sym);
            let args: SmallVec<[TypeId; 8]> = outer.iter().chain(local.iter()).copied().collect();
            return self.intern_key(TypeKey::Ref {
                target: sym,
                args: &args,
            });
        }
        if flags.contains(SymFlags::TYPE_ALIAS)
            && let Some((file, a)) = self.alias_declaration(sym)
        {
            return self.type_from_node(file, self.hir(file)[a].ty);
        }
        if flags.intersects(SymFlags::ENUM) {
            return self.enum_type(sym);
        }
        if flags.contains(SymFlags::ENUM_MEMBER) {
            return self.enum_member_type(sym);
        }
        if flags.contains(SymFlags::TYPE_PARAMETER) {
            for (file, decl) in self.files().decls_of(sym) {
                if let Decl::TypeParam(tp) = decl {
                    return self.type_param(file, tp);
                }
            }
        }
        // `getDeclaredTypeOfAlias`
        if flags.contains(SymFlags::ALIAS)
            && let Some(target) = self
                .files()
                .resolve_alias(sym)
                .filter(|&target| target != sym)
        {
            let target = self.merged_symbol_of_class_or_interface(target);
            return self.declared_type(target);
        }
        TypeId::UNRESOLVED
    }

    /// `getDeclaredTypeOfEnum`: the union of its member types. An enum without members gets a
    /// distinct type.
    pub fn enum_type(&mut self, sym: Sym) -> TypeId {
        self.get_declared_type_of_enum(sym).0
    }

    /// `getEnumLiteralType`: one type for each value of an enum, named after the member that
    /// requests it first.
    fn get_enum_literal_type(&mut self, value: EnumValue, enum_symbol: Sym, symbol: Sym) -> TypeId {
        let key = (enum_symbol, enum_value_key(value));
        if let Some(&known) = self.enum_literal_types.get(&key) {
            return known;
        }
        // The type that another task's run, whose results are published, assigned to the member for
        // this value.
        let assigned = (self.p.declared_types.get(&self.task, &symbol)).filter(|&(assigned, _)| {
            matches!(*self.data(assigned), TypeData::EnumLit { value: of, .. } if enum_value_key(of) == key.1)
        });
        let ty = match assigned {
            Some((assigned, _)) => assigned,
            None => self.intern(TypeData::EnumLit {
                member: symbol,
                value,
                fresh: false,
            }),
        };
        self.enum_literal_types.insert(key, ty);
        ty
    }

    /// `getDeclaredTypeOfEnum`, with what it assigns to `declaredType` of each member, in its regular form.
    fn get_declared_type_of_enum(&mut self, sym: Sym) -> (TypeId, Vec<(Sym, TypeId)>) {
        let mut member_types = Vec::new();
        for (file, decl) in self.files().decls_of(sym) {
            let Decl::Enum(e) = decl else { continue };
            for m in self.hir(file)[e].members.iter() {
                // `hasBindableName`
                if self.hir(file)[m].name.is_none() {
                    continue;
                }
                let member = self
                    .files()
                    .sym(file, self.bound(file).enum_member_symbol[m.idx()]);
                let member_type = match self.enum_member_value(file, m) {
                    Some(value) => self.get_enum_literal_type(value, sym, member),
                    // `createComputedEnumType`
                    None => self.intern(TypeData::Enum {
                        symbol: member,
                        fresh: false,
                    }),
                };
                member_types.push((member, member_type));
            }
        }
        if member_types.is_empty() {
            let enum_type = self.intern(TypeData::Enum {
                symbol: sym,
                fresh: false,
            });
            return (enum_type, member_types);
        }
        let members: Vec<TypeId> = member_types.iter().map(|it| it.1).collect();
        let union = self.union(&members);
        let enum_type = if self.is_union(union) {
            self.with_alias(union, sym, &[])
        } else {
            union
        };
        (enum_type, member_types)
    }

    /// `getBaseTypeOfEnumLikeType`: the enum type that `member` belongs to.
    pub fn enum_type_of_member(&mut self, member: Sym) -> TypeId {
        let parent = self.files().symbol(member).parent;
        if parent.is_none() {
            return TypeId::NUMBER;
        }
        let parent = self.files().sym(member.file, parent);
        // A class, interface or alias declared under the same name takes precedence in
        // `declared_type`.
        if self
            .files()
            .flags(parent)
            .intersects(SymFlags::CLASS | SymFlags::INTERFACE | SymFlags::TYPE_ALIAS)
        {
            return self.enum_type(parent);
        }
        self.declared_type(parent)
    }

    /// `getDeclaredTypeOfEnumMember`, in its regular form. Only `getDeclaredTypeOfEnum` assigns it.
    pub fn enum_member_type(&mut self, member: Sym) -> TypeId {
        if let Some((known, _)) = self.p.declared_types.get(&self.task, &member) {
            return known;
        }
        for (file, decl) in self.files().decls_of(member) {
            let Decl::EnumMember(m) = decl else { continue };
            let enum_type = self.enum_type_of_member(member);
            if let Some((known, _)) = self.p.declared_types.get(&self.task, &member) {
                return known;
            }
            // `hasBindableName`: `links.declaredType = enumType`
            if self.hir(file)[m].name.is_none() {
                return enum_type;
            }
            // Nothing the run assigned is stored, because its result is provisional, or because a class, an interface
            // or an alias has the enum's name. What it assigned to the member is among the constituents.
            let parts = self.parts(enum_type);
            let computed = parts.iter().copied().find(|&part| {
                matches!(*self.data(part), TypeData::Enum { symbol, .. } if symbol == member)
            });
            if let Some(computed) = computed {
                return computed;
            }
            let value = self.enum_member_value(file, m).map(enum_value_key);
            let literal = parts.iter().copied().find(|&part| match *self.data(part) {
                TypeData::EnumLit {
                    value: part_value, ..
                } => Some(enum_value_key(part_value)) == value,
                _ => false,
            });
            return literal.unwrap_or(enum_type);
        }
        TypeId::UNRESOLVED
    }

    /// `getEnumMemberValue(ast.GetDeclarationOfKind(symbol, ast.KindEnumMember)).Value`
    pub(super) fn enum_member_value_of_symbol(&mut self, member: Sym) -> Option<EnumValue> {
        let (file, m) = self
            .files()
            .decls_of(member)
            .into_iter()
            .find_map(|(file, decl)| match decl {
                Decl::EnumMember(m) => Some((file, m)),
                _ => None,
            })?;
        self.enum_member_value(file, m)
    }

    pub fn enum_member_value(&mut self, file: FileId, member: EnumMemberId) -> Option<EnumValue> {
        self.get_enum_member_value(file, member).value
    }

    /// `getEnumMemberValue`
    pub(super) fn get_enum_member_value(
        &mut self,
        file: FileId,
        member: EnumMemberId,
    ) -> Evaluated {
        if let Some(known) = self.p.enum_values.get(&self.task, &(file, member)) {
            return known;
        }
        let en = self.bound(file).enum_member_owner[member.idx()];
        let at = (member.0 - self.hir(file)[en].members.start) as usize;
        let mut in_progress = self.enum_values_in_progress.iter().rev();
        if let Some((_, so_far)) = in_progress.find(|it| it.0 == (file, en)) {
            return so_far.get(at).copied().unwrap_or_default();
        }
        let values = self.compute_enum_member_values(file, en);
        values.get(at).copied().unwrap_or_default()
    }

    /// `computeEnumMemberValues`, where `NodeCheckFlagsEnumValuesComputed` isn't set. Returns the
    /// members' values. One that depends on a query in progress isn't stored, and the next request
    /// computes it again.
    fn compute_enum_member_values(&mut self, file: FileId, en: EnumId) -> Vec<Evaluated> {
        let members = self.hir(file)[en].members;
        let run = self.enum_values_in_progress.len();
        self.enum_values_in_progress
            .push(((file, en), Vec::with_capacity(members.len())));
        let mut auto_value = Some(0.0);
        let mut previous = None;
        for member in members.iter() {
            let known = self.p.enum_values.get(&self.task, &(file, member));
            let result = match known {
                Some(known) => known,
                None if self.enter(Query::Enum(file, member)) => {
                    let result = self.compute_enum_member_value(file, member, auto_value, previous);
                    let q = Query::Enum(file, member);
                    // `computeEnumMemberValues` assigns the value no matter what's on
                    // `flowLoopStack`, and `NodeCheckFlagsEnumValuesComputed` keeps the initializer
                    // from being checked again.
                    let stored = match self.leave(q) {
                        Ok(stored) => Some(stored),
                        Err(_) => self.incomplete_flow_result(q),
                    };
                    if let Some(stored) = stored {
                        self.p
                            .enum_values
                            .insert(&self.task, (file, member), result, stored);
                    }
                    result
                }
                None => Evaluated::default(),
            };
            self.enum_values_in_progress[run].1.push(result);
            auto_value = match result.value {
                Some(EnumValue::Number(bits)) => Some(f64::from_bits(bits) + 1.0),
                _ => None,
            };
            previous = Some((member, result));
        }
        let finished = self.enum_values_in_progress.pop();
        finished.map_or_else(Vec::new, |it| it.1)
    }

    /// `computeEnumMemberValue`. `previous` is the previous member with its value.
    fn compute_enum_member_value(
        &mut self,
        file: FileId,
        member: EnumMemberId,
        auto_value: Option<f64>,
        previous: Option<(EnumMemberId, Evaluated)>,
    ) -> Evaluated {
        let hir = self.hir(file);
        let (name, pos) = (hir[member].name, hir[member].pos);
        let at = (file, pos, self.end_of_name_at(file, pos));
        // `IsComputedNonLiteralName`
        if hir[member].computed_name.is_some() {
            self.error_at(at, 1164, &[]);
        } else if is_bigint_literal_at(hir, pos)
            || name.is_some()
                && self.is_numeric_name(name)
                && !matches!(
                    self.atoms().bytes(name),
                    b"Infinity" | b"-Infinity" | b"NaN"
                )
        {
            self.error_at(at, 2452, &[]);
        }
        if hir[member].init.is_some() {
            return self.compute_constant_enum_member_value(file, member);
        }
        let en = self.bound(file).enum_member_owner[member.idx()];
        if is_ambient_enum(hir, en) && !hir[en].flags.contains(Flags::CONST) {
            return Evaluated::default();
        }
        let Some(auto_value) = auto_value else {
            self.error_at(at, 1061, &[]);
            return Evaluated::default();
        };
        if self.module_options(file).isolated_modules
            && let Some((previous, before)) = previous
            && hir[previous].init.is_some()
            && (!matches!(before.value, Some(EnumValue::Number(_))) || before.resolved_other_files)
        {
            self.error_at(at, 18056, &[]);
        }
        Evaluated {
            run_time_inputs: previous.map_or(0, |(_, before)| before.run_time_inputs),
            ..Evaluated::number(auto_value)
        }
    }

    /// `computeConstantEnumMemberValue`
    fn compute_constant_enum_member_value(
        &mut self,
        file: FileId,
        member: EnumMemberId,
    ) -> Evaluated {
        let hir = self.hir(file);
        let en = self.bound(file).enum_member_owner[member.idx()];
        let is_const = hir[en].flags.contains(Flags::CONST);
        let initializer = hir[member].init;
        let result = self.evaluate(file, initializer, Location::Member(file, member));
        // The parser has reported it.
        if matches!(hir[initializer].kind, ExprKind::Missing) {
            return result;
        }
        let at = self.span_of_parenthesized_expr(file, initializer);
        match result.value {
            Some(value) => {
                if is_const
                    && let EnumValue::Number(n) = value
                    && !f64::from_bits(n).is_finite()
                {
                    let is_nan = f64::from_bits(n).is_nan();
                    self.error_at(at, if is_nan { 2478 } else { 2477 }, &[]);
                }
                if self.module_options(file).isolated_modules
                    && matches!(value, EnumValue::String(_))
                    && !result.is_syntactically_string
                {
                    let atoms = self.atoms();
                    let name = cat!(
                        atoms.bytes(hir[en].name),
                        b".",
                        atoms.bytes(hir[member].name)
                    );
                    self.error_at(at, 18055, &[Arg::Bytes(&name)]);
                }
            }
            None if is_const => {
                self.error_at(at, 2474, &[]);
            }
            None if is_ambient_enum(hir, en) => {
                self.error_at(at, 1066, &[]);
            }
            None => {
                let ty = self.type_of_expr(file, initializer);
                self.check_type_assignable_to(ty, TypeId::NUMBER, Some(at), Some(18033));
            }
        }
        result
    }

    /// `evaluate(e, e)`: the value `e` evaluates to, if it consists only of literals, enum members
    /// and constants that themselves do.
    pub(super) fn constant_value(&mut self, file: FileId, e: ExprId) -> Option<EnumValue> {
        self.evaluate(file, e, Location::Expr(file, e)).value
    }

    fn constant_text(&self, value: EnumValue) -> &'p [u8] {
        let atom = match value {
            EnumValue::String(s) => s,
            EnumValue::Number(bits) => self.number_name(f64::from_bits(bits)),
        };
        self.atoms().bytes(atom)
    }

    /// `text += more`. Two halves of a surrogate pair that meet are one character in a compiled program.
    /// TypeScript's types keep them apart.
    fn append_constant_text(&self, text: &mut Vec<u8>, more: &[u8]) {
        if self.files().is_compile_build() {
            strings::push_wtf8(text, more);
        } else {
            text.extend_from_slice(more);
        }
    }

    /// `isConstantVariable(symbol)` and the conditions `evaluateEntity` checks on its
    /// `ValueDeclaration`: a constant declared by an identifier, whose type is inferred from its
    /// initializer, declared before `location`.
    pub(super) fn constant_variable_declaration(
        &mut self,
        symbol: Sym,
        location: Location,
    ) -> Option<(FileId, VarDeclId)> {
        let files = self.files();
        let flags = files.flags(symbol);
        if !flags.intersects(SymFlags::VARIABLE) || !flags.contains(SymFlags::CONST) {
            return None;
        }
        let declarations = files.decls_of(symbol);
        let (of, pat) = declarations.iter().find_map(|&(of, decl)| match decl {
            Decl::Var(pat) => Some((of, pat)),
            _ => None,
        })?;
        let PatParent::Var(d) = self.bound(of).pat_parent[pat.idx()] else {
            return None;
        };
        let (declaration, declared) = (&self.hir(of)[d], (of, self.hir(of).node(d)));
        (declaration.ty.is_none()
            && declaration.init.is_some()
            && Location::Variable(of, d) != location
            && is_declared_before_use(self, declared, location))
        .then_some((of, d))
    }

    /// `resolveEntityName(e, meaning, ignoreErrors)` for `e` with its enclosing parentheses
    /// stripped: every name but the last resolves as a namespace. Also returns `None` if that isn't
    /// an `IsEntityNameExpression`, like `(a).b`.
    pub(super) fn resolve_entity_name_expression(
        &self,
        file: FileId,
        e: ExprId,
        meaning: SymFlags,
    ) -> Option<Sym> {
        let hir = self.hir(file);
        let found = match hir.checked_kind(e) {
            // `resolveName(e, name, meaning)`. The binder has already resolved the value meaning of
            // an identifier.
            ExprKind::Ident(name) if meaning == SymFlags::VALUE => {
                let found = self.resolve_identifier(file, e, name, false).ok()??;
                // Without `SymbolFlagsExportValue` the local symbol of an export isn't found, and the name is what the
                // merged module or namespace exports: another declaration's, where the two couldn't merge.
                match self.files().is_rejected_export(found) {
                    true => {
                        let scope = self.enclosing_scope_of_expr(file, e);
                        self.files().resolve_name(file, scope, name, meaning)?
                    }
                    false => found,
                }
            }
            ExprKind::Ident(name) => {
                let scope = self.enclosing_scope_of_expr(file, e);
                self.files().resolve_name(file, scope, name, meaning)?
            }
            ExprKind::Dot { obj, name, .. } if !is_parenthesized(hir, obj) => {
                let namespace =
                    self.resolve_entity_name_expression(file, obj, SymFlags::NAMESPACE)?;
                self.files().namespace_member(namespace, name)?
            }
            _ => return None,
        };
        let mut sym = self.files().resolve_alias_as(found, meaning)?;
        // See `AliasSymbolLinks::immediate_target`.
        if meaning == SymFlags::VALUE {
            sym = self.files().canonical(sym);
        }
        self.files().flags(sym).intersects(meaning).then_some(sym)
    }

    // ───────────────────────────── type syntax ─────────────────────────────

    pub fn types_from_nodes(&mut self, file: FileId, nodes: IdList<TypeNodeId>) -> Vec<TypeId> {
        if nodes.is_empty() {
            return Vec::new();
        }
        let hir = self.hir(file);
        hir.ids(nodes)
            .map(|n| self.type_from_node(file, n))
            .collect()
    }

    /// The type `node` denotes, with the type parameters in scope left uninstantiated.
    #[inline]
    pub fn type_from_node(&mut self, file: FileId, node: TypeNodeId) -> TypeId {
        if node.is_none() {
            return TypeId::UNRESOLVED;
        }
        if let Some(known) = self.p.type_node_types.get(&self.task, &(file, node)) {
            return known;
        }
        self.resolve_type_from_node(file, node)
    }

    /// `resolutions_below` for a type node: the frames down to the nearest one that's neither a
    /// type resolution nor a type node, a conditional type or a declaration whose name is a
    /// pattern. `getTypeFromTypeNode` and `getConditionalType` don't push anything, and nothing
    /// between a resolution and the node calls `checkExpressionCached`.
    fn resolutions_below_type_node(&self) -> (usize, usize) {
        let passes = |q: Query| {
            matches!(q, Query::TypeNode(..) | Query::Cond(..) | Query::Pat(..))
                || self.is_resolution(q)
        };
        let mut frames = self.stack.iter();
        let from = frames.rposition(|&q| !passes(q)).map_or(0, |i| i + 1);
        (from, self.stack.len())
    }

    #[inline(never)]
    fn resolve_type_from_node(&mut self, file: FileId, node: TypeNodeId) -> TypeId {
        let hir = self.hir(file);
        // `checkWithStatement` doesn't check the body.
        if !hir.with_bodies.is_empty() && hir.is_in_with(hir[node].pos) {
            cold_path();
            self.keep_until_checked();
        }
        let q = Query::TypeNode(file, node);
        let is_type_query = matches!(hir[node].kind, TypeNodeKind::Typeof { .. });
        // `getTypeFromTypeQueryNode` has no re-entrancy guard, and its operand is checked with
        // `flowLoopStack` as it is. A back edge of a loop that leads to the node again ends at that
        // loop, as in `recheck_in_flow_loop`.
        let in_flow_loop = is_type_query && self.is_flow_loop_or_exhaustive_state_in_progress();
        if in_flow_loop {
            let resolutions = self.resolutions_below_type_node();
            self.quick_initializers.push(resolutions);
        }
        let provisional = self.provisional(q);
        let pushed_at = match provisional {
            None if in_flow_loop => {
                let first = self.innermost_in_flight(q);
                first.and_then(|first| self.flow_loop_pushed_since(first))
            }
            _ => None,
        };
        let resolution_start = self.resolution_start;
        if pushed_at.is_some() {
            self.resolution_start = self.stack.len();
        }
        let entered = provisional.is_none() && self.enter(q);
        self.resolution_start = resolution_start;
        if entered && let Some(pushed_at) = pushed_at {
            self.taint_from(pushed_at);
        }
        if in_flow_loop {
            self.pop_quick_initializer();
        }
        if let Some(raw) = provisional {
            return TypeId(raw as u32);
        }
        if !entered {
            // `getTypeFromTypeNode` doesn't detect re-entry. tsgo recurses until it hits an
            // instantiation limit.
            return self.excessively_deep();
        }
        if (self.bound(file)).is_resolved_on_demand(self.hir(file)[node].pos) {
            self.note_resolved_on_demand(file);
        }
        let ty = self.type_from_node_uncached(file, node);
        let ty = self.conditional_flow_type_of_type(file, ty, node);
        let ty = self.with_alias_for_type_node(file, node, ty);
        if self.is_innermost_tainted() {
            self.keep_type_of_annotation_in_cycle(ty);
            if let Some(frame) = self.frames.last() {
                let from = (frame.reported_from as usize).min(self.reported.len());
                self.reported_in_cycle = (frame.serial, self.reported[from..].to_vec());
            }
        }
        match self.leave(Query::TypeNode(file, node)) {
            // If the node was in progress several times, the outermost frame stores last.
            Ok(stored) => {
                self.p
                    .type_node_types
                    .rewrite(&self.task, (file, node), ty, stored);
            }
            Err(open) => {
                // `getTypeFromTypeQueryNode` assigns `links.resolvedType` no matter what's on
                // `flowLoopStack`, and so does the function of every node around it:
                // `(typeof x)["a"]`.
                let left_frame = self.left_frame;
                let stored = self.incomplete_flow_result(Query::TypeNode(file, node));
                match stored {
                    Some(stored) => {
                        self.p
                            .type_node_types
                            .rewrite(&self.task, (file, node), ty, stored);
                    }
                    None => {
                        self.left_frame = left_frame;
                        let q = Query::TypeNode(file, node);
                        // It's assigned in a cycle as well.
                        if ty != TypeId::UNRESOLVED
                            && let Some(stored) = self.stored_in_cycle()
                        {
                            self.log_reported_in_cycle(q);
                            self.p
                                .type_node_types
                                .rewrite(&self.task, (file, node), ty, stored);
                        } else {
                            self.cache_provisionally(q, u64::from(ty.0), open);
                        }
                    }
                }
            }
        }
        ty
    }

    /// `getTypeFromTypeNode` assigns `links.resolvedType` no matter what's in progress. Where
    /// `popTypeResolution` finds a cycle, `getTypeOfAccessors`, `getWriteTypeOfAccessors` and
    /// `getReturnTypeOfSignature` resolve to `anyType`, and their annotation keeps what followed
    /// from the `errorType` of the `pushTypeResolution` that failed. If it were computed again, it
    /// would follow from `anyType`. So the innermost frame, of a type node that resolves to `ty`,
    /// is final if it's directly under such a resolution and depends on nothing but cycles.
    #[cold]
    #[inline(never)]
    fn keep_type_of_annotation_in_cycle(&mut self, ty: TypeId) {
        let [.., resolution, annotation] = &self.frames[..] else {
            return;
        };
        let since = |at: u64| at >= annotation.serial;
        if !resolution.circular
            || annotation.incomplete_flow
            || since(self.limit_at)
            || since(self.rejected_at)
            || since(self.any_signature_read_at)
            || !self.inference_contexts.is_empty()
            || (self.types().object_flags(ty)).contains(ObjectFlags::HAS_UNRESOLVED)
        {
            return;
        }
        let resolves_to_any = match self.stack[self.stack.len() - 2] {
            Query::Return(..)
            | Query::ReturnOfSignature(_)
            | Query::WriteType(..)
            | Query::LiteralProp(..) => true,
            Query::Symbol(symbol) => self.files().flags(symbol).intersects(SymFlags::ACCESSOR),
            _ => false,
        };
        if resolves_to_any && let Some(annotation) = self.frames.last_mut() {
            annotation.marks.clear_tainted(&mut self.fully_marked);
            annotation
                .marks
                .set_drops_reported(false, &mut self.fully_marked);
        }
    }

    /// `globalReadonlyArrayType`, which is `globalArrayType` if there's no `ReadonlyArray`, or
    /// `globalArrayType`. Returns `None` for `emptyGenericType`.
    fn global_array_type(&self, readonly: bool) -> Option<Sym> {
        let name = if readonly {
            known::ReadonlyArray
        } else {
            known::Array
        };
        self.global_type_of_arity(name, 1)
            .or_else(|| self.global_type_of_arity(known::Array, 1))
    }

    /// `getTypeFromArrayOrTupleTypeNode`. `readonly` is `isReadonlyTypeOperator(node.Parent)`.
    fn array_or_tuple_type_from_node(
        &mut self,
        file: FileId,
        scope: ScopeId,
        node: TypeNodeId,
        readonly: bool,
    ) -> TypeId {
        let hir = self.hir(file);
        // `getArrayOrTupleTargetType`. `None` means a tuple's target.
        let array = match array_element_type_node(hir, node) {
            Some(_) => {
                let Some(array) = self.global_array_type(readonly) else {
                    return TypeId::EMPTY_OBJECT;
                };
                Some(array)
            }
            None => None,
        };
        // A tuple type with a variadic element is never deferred, and `[]` is its target.
        let may_be_deferred = match hir[node].kind {
            TypeNodeKind::Tuple(elems) => {
                !elems.is_empty()
                    && !elems
                        .iter()
                        .any(|e| is_variadic_tuple_element(hir, &hir[e]))
            }
            _ => true,
        };
        if may_be_deferred && self.is_deferred_type_reference_node(file, scope, node, false) {
            let arguments = self.deferred_type_arguments_of_node(file, scope, node);
            let target = match (array, hir[node].kind) {
                (Some(target), _) => Some(TypeData::Ref {
                    target,
                    args: arguments,
                }),
                (None, TypeNodeKind::Tuple(elems)) => Some(TypeData::Tuple {
                    elems: arguments,
                    flags: self.packed_list_of(
                        elems.iter().map(|e| tuple_element_info(file, hir, &hir[e])),
                    ),
                    readonly,
                }),
                (None, _) => None,
            };
            if let Some(target) = target {
                return self.deferred_type_reference_of_node(file, scope, node, target);
            }
        }
        // `ObjectFlagsFromTypeNode`
        let first_new_type_id = self.types().first_new_type_id();
        let ty = match hir[node].kind {
            TypeNodeKind::Array(element) => {
                let element = self.type_from_node(file, element);
                self.array_as(element, readonly, FirstRequest::FROM_TYPE_NODE)
            }
            // `createTypeReferenceEx(target, elementTypes, ..)`: the target of `[...X[]]`.
            TypeNodeKind::Tuple(elems) if array.is_some() => {
                let element = self.type_from_tuple_element(file, hir[elems.at(0)]);
                self.array_as(element, readonly, FirstRequest::FROM_TYPE_NODE)
            }
            TypeNodeKind::Tuple(elems) => {
                let mut types = self.tuple_element_types_from_nodes(file, elems);
                let mut flags: Vec<ElemFlags> = elems
                    .iter()
                    .map(|e| tuple_element_info(file, hir, &hir[e]))
                    .collect();
                // `X` in `...X` may resolve to an array type regardless of its syntax.
                for (ty, flag) in types.iter_mut().zip(&mut flags) {
                    if flag.contains(ElemFlags::VARIADIC)
                        && let Some(element) = self.array_element(*ty)
                    {
                        let label = flag.labeled_declaration();
                        (*ty, *flag) = (element, ElemFlags::REST.with_label(label));
                    }
                }
                self.normalized_tuple_as(&types, &flags, readonly, FirstRequest::FROM_TYPE_NODE)
            }
            _ => TypeId::ERROR,
        };
        self.mark_from_type_node(ty, first_new_type_id);
        ty
    }

    /// `Types::mark_from_type_node`, except for the declared type of a class or interface, which `T[]` is in `interface Array<T>`.
    /// Outside a build a type keeps the flags of its first request, as in `createTypeReferenceEx`: how deep a
    /// comparison goes before it is deeply nested, and so what is printed below an error, follows from the flag.
    fn mark_from_type_node(&self, ty: TypeId, first_new_type_id: NewTypes) {
        if !self.files.is_compile_build() || self.types().is_from_type_node(ty) {
            return;
        }
        if !ty.is_local()
            && let TypeData::Ref { target, .. } = self.data(ty)
            && let Some((declared, _)) = self.p.declared_types.get(&self.task, target)
            && declared == ty
        {
            return;
        }
        self.types().mark_from_type_node(ty, first_new_type_id);
    }

    /// `node` and `mapper` of `createDeferredTypeReference(target, node, nil, nil)`
    fn deferred_type_arguments_of_node(
        &mut self,
        file: FileId,
        scope: ScopeId,
        node: TypeNodeId,
    ) -> TypeArguments<'s> {
        let mapper = self.possibly_referenced_type_params(file, scope, node);
        TypeArguments::deferred_in(file, node, mapper, self.arena)
    }

    /// `createDeferredTypeReference(target, node, nil, nil)`. `reference` is the same reference
    /// with the result of `deferred_type_arguments_of_node`.
    fn deferred_type_reference_of_node(
        &mut self,
        file: FileId,
        scope: ScopeId,
        node: TypeNodeId,
        reference: TypeData<'s>,
    ) -> TypeId {
        let alias = self.alias_for_type_node(file, scope, node);
        let alias = alias
            .as_ref()
            .map(|(alias, type_arguments)| (*alias, &type_arguments[..]));
        let first_new_type_id = self.types().first_new_type_id();
        let ty = (self.types()).as_first_request(FirstRequest::FROM_TYPE_NODE, || {
            self.deferred_type_reference(reference, alias)
        });
        if self.files.is_compile_build() {
            self.types().mark_from_type_node(ty, first_new_type_id);
        }
        ty
    }

    /// `core.Map(node.Elements(), c.getTypeFromTypeNode)` for a tuple type node.
    fn tuple_element_types_from_nodes(
        &mut self,
        file: FileId,
        elems: Span<TupleElemId>,
    ) -> Vec<TypeId> {
        let hir = self.hir(file);
        (elems.iter())
            .map(|e| self.type_from_tuple_element(file, hir[e]))
            .collect()
    }

    fn type_from_node_uncached(&mut self, file: FileId, node: TypeNodeId) -> TypeId {
        let hir = self.hir(file);
        let scope = self.bound(file).type_scope[node.idx()];
        // `getTypeFromLiteralTypeNode` checks the literal (`checkExpressionEx`), which begins with
        // `c.instantiationCount = 0`. `null` isn't checked.
        if matches!(
            hir[node].kind,
            TypeNodeKind::StringLit(_)
                | TypeNodeKind::NumberLit(_)
                | TypeNodeKind::BigIntLit { .. }
                | TypeNodeKind::BoolLit(_)
        ) {
            self.reset_instantiation_count();
        }
        match hir[node].kind {
            TypeNodeKind::Error | TypeNodeKind::Heritage { .. } => TypeId::UNRESOLVED,
            TypeNodeKind::Keyword(k) => match k {
                Keyword::Any => TypeId::ANY,
                Keyword::Unknown => TypeId::UNKNOWN,
                Keyword::Never => TypeId::NEVER,
                Keyword::Void => TypeId::VOID,
                // `undefinedType`, `nullType`: as type nodes they are never widened.
                Keyword::Undefined => TypeId::UNDEFINED,
                Keyword::Null => TypeId::NULL,
                Keyword::String => TypeId::STRING,
                Keyword::Number => TypeId::NUMBER,
                Keyword::Boolean => TypeId::BOOLEAN,
                Keyword::BigInt => TypeId::BIGINT,
                Keyword::Symbol => TypeId::SYMBOL,
                Keyword::Object => TypeId::OBJECT,
                Keyword::Intrinsic => TypeId::INTRINSIC_MARKER,
                Keyword::This => self.get_this_type(file, node, scope),
            },
            TypeNodeKind::StringLit(value) => self.string_literal(value, false),
            TypeNodeKind::NumberLit(n) => self.number_literal(hir.numbers[n as usize], false),
            TypeNodeKind::BigIntLit { text, negative } => {
                // `NewPseudoBigInt`: zero has no sign.
                let digits = self.atoms().bytes(text);
                let negative = negative && !digits.iter().all(|&c| c == b'0' || c == b'n');
                self.intern(TypeData::BigIntLit {
                    text,
                    negative,
                    fresh: false,
                })
            }
            TypeNodeKind::BoolLit(value) => self.bool_literal(value, false),
            // `getTypeFromTypeOperatorNode`
            TypeNodeKind::UniqueSymbol => {
                self.es_symbol_like_type_for_declaration(file, hir.parent(hir.node(node)))
            }
            TypeNodeKind::Unique(_) => TypeId::ERROR,
            TypeNodeKind::JSDoc { ty, kind, .. } => {
                let of = self.type_from_node(file, ty);
                match kind {
                    // `getNullableType(t, TypeFlagsNull)`
                    JSDocTypeKind::Nullable => self.union(&[of, TypeId::NULL]),
                    JSDocTypeKind::NonNullable => of,
                    // `addOptionality`
                    JSDocTypeKind::Optional => self.union(&[of, TypeId::UNDEFINED]),
                    // `createArrayType`
                    JSDocTypeKind::Variadic => self.array_of(of),
                }
            }
            TypeNodeKind::Array(_) | TypeNodeKind::Tuple(_) => {
                self.array_or_tuple_type_from_node(file, scope, node, false)
            }
            // `getTypeFromTypeOperatorNode`: `c.getTypeFromTypeNode(node.Type())`, which calls
            // `isReadonlyTypeOperator(node.Parent)`.
            TypeNodeKind::Readonly(operand) => {
                // `readonly` only applies to an array or tuple type that directly follows it. Parentheses have no node, so the
                // position check below rejects `readonly (T[])`.
                if operand.is_none()
                    || !matches!(
                        hir[operand].kind,
                        TypeNodeKind::Array(_) | TypeNodeKind::Tuple(_)
                    )
                    || !hir.text.is_empty()
                        && self.skip_trivia_from(file, hir[node].pos + b"readonly".len() as u32)
                            != hir[operand].pos
                {
                    return self.type_from_node(file, operand);
                }
                let scope = self.bound(file).type_scope[operand.idx()];
                self.array_or_tuple_type_from_node(file, scope, operand, true)
            }
            TypeNodeKind::Union(members) => {
                let members = self.types_from_nodes(file, members);
                self.union(&members)
            }
            TypeNodeKind::Intersection(nodes) => {
                let members = self.types_from_nodes(file, nodes);
                // `getTypeFromIntersectionTypeNode`: `string & {}` isn't reduced, so that
                // `"a" | "b" | (string & {})` preserves its literals. The same applies to `number`,
                // `bigint` and a non-generic template literal type.
                // `types.indexOf(emptyTypeLiteralType)` compares by type identity, so
                // `string & NonNullable<unknown>` qualifies and `string & E` with `type E = {}`
                // doesn't.
                if let [a, b] = members[..]
                    && let Some(empty) = members
                        .iter()
                        .position(|&m| m == TypeId::EMPTY_TYPE_LITERAL)
                {
                    let other = members[1 - empty];
                    if matches!(other, TypeId::STRING | TypeId::NUMBER | TypeId::BIGINT)
                        || matches!(self.data(other), TypeData::Template { .. })
                            && self.is_pattern_literal(other)
                    {
                        let ty = self.intern_key(TypeKey::Intersection(&[a, b]));
                        return match self.alias_for_type_node(file, scope, node) {
                            Some((alias, type_arguments)) => {
                                self.with_alias(ty, alias, &type_arguments)
                            }
                            None => ty,
                        };
                    }
                }
                let alias = self.alias_for_type_node(file, scope, node);
                let alias = alias
                    .as_ref()
                    .map(|(alias, type_arguments)| (*alias, &type_arguments[..]));
                self.intersection_with_alias(&members, alias)
            }
            TypeNodeKind::Fn(func) => {
                let mapper = self.possibly_referenced_type_params(file, scope, node);
                let decls = &[(file, func)];
                let key = TypeKey::Fns { decls, mapper };
                match self.provenance_of_node(file, node, mapper) {
                    Some(provenance) => self.types().intern_key_with(key, &provenance),
                    None => self.intern_key(key),
                }
            }
            TypeNodeKind::Object(members) => {
                // `emptyTypeLiteralType`, unless it's the body of an alias. That of a generic alias is instantiated like
                // any other type literal.
                if members.is_empty() && !self.is_body_of_generic_alias(file, scope, node) {
                    return match self.alias_for_type_node(file, scope, node) {
                        Some((alias, type_arguments)) => {
                            self.with_alias(TypeId::EMPTY_TYPE_LITERAL, alias, &type_arguments)
                        }
                        None => TypeId::EMPTY_TYPE_LITERAL,
                    };
                }
                self.get_members_of_type_literal(file, members);
                let mapper = self.possibly_referenced_type_params(file, scope, node);
                self.intern_type_of_node(file, node, Origin::TypeLiteral(file, node), mapper)
            }
            TypeNodeKind::Mapped(m) => {
                // `getTypeFromMappedTypeNode` sets `links.resolvedType` before it resolves the
                // constraint of the key.
                if (self.mapped_type_nodes_in_progress.iter()).any(|it| it.1 == (file, node)) {
                    let mapper = self.possibly_referenced_type_params(file, scope, node);
                    let origin = Origin::Mapped(file, node);
                    return self.intern_type_of_node(file, node, origin, mapper);
                }
                // The constraint is resolved eagerly, through the key's base constraint
                // (`hasNonCircularBaseConstraint`), which detects a cycle through a type alias.
                let key = self.type_param(file, hir[m].param);
                let height = self.stack.len();
                self.mapped_type_nodes_in_progress
                    .push((height, (file, node)));
                self.base_constraint(key);
                self.mapped_type_nodes_in_progress.pop();
                let mapper = self.possibly_referenced_type_params(file, scope, node);
                self.instantiate_mapped(file, node, mapper)
            }
            TypeNodeKind::Cond { .. } => {
                if hir.is_js() {
                    self.resolve_names_in_conditional_type(file, scope, node);
                }
                let mapper = self.possibly_referenced_type_params(file, scope, node);
                self.conditional_type(file, node, mapper)
            }
            TypeNodeKind::Infer(param) => self.declared_type_of_type_parameter(file, param),
            TypeNodeKind::IndexedAccess { obj, index } => {
                let (obj, index) = (
                    self.type_from_node(file, obj),
                    self.type_from_node(file, index),
                );
                let alias = self.alias_for_type_node(file, scope, node);
                let alias = alias
                    .as_ref()
                    .map(|(alias, type_arguments)| (*alias, &type_arguments[..]));
                self.indexed_access_of_type_node(obj, index, (file, node), alias)
                    .unwrap_or(TypeId::ERROR)
            }
            TypeNodeKind::Keyof(inner) => {
                let inner = self.type_from_node(file, inner);
                self.keyof(inner)
            }
            TypeNodeKind::Template { types, texts } => {
                let types = self.types_from_nodes(file, types);
                let texts: Vec<Atom> = hir.ids(texts).collect();
                self.template_type(&texts, &types)
            }
            TypeNodeKind::Predicate { asserts, .. } => {
                if asserts {
                    TypeId::VOID
                } else {
                    TypeId::BOOLEAN
                }
            }
            TypeNodeKind::Typeof {
                name,
                args,
                has_type_arguments,
                expr,
            } => {
                // `getTypeFromTypeQueryNode`: `getRegularTypeOfLiteralType(getWidenedType(t))`
                // `checkExpressionWithTypeArguments` isn't a `checkExpressionCached`, so the
                // resolutions that request the node don't hide any loop from the operand.
                let resolutions = self.resolutions_below_type_node();
                self.quick_initializers.push(resolutions);
                let narrowed = self.type_of_expr(file, expr);
                self.pop_quick_initializer();
                let narrowed = self.get_widened_type(narrowed);
                // `checkPropertyAccessExpressionOrQualifiedName`: the missing name of `typeof a.`
                // doesn't resolve to a property, so the result is the error type.
                if narrowed == TypeId::UNRESOLVED
                    && hir.texts(name).next_back() == Some(known::empty)
                {
                    return TypeId::ERROR;
                }
                let ty = if narrowed == TypeId::UNRESOLVED {
                    let names: SmallVec<[Atom; 4]> = hir.texts(name).collect();
                    self.type_of_entity_at(file, scope, &names, expr)
                } else {
                    self.regular(narrowed)
                };
                // `getInstantiationExpressionType`: `typeArguments == nil`
                if !has_type_arguments {
                    return ty;
                }
                // `checkExpressionWithTypeArguments`: `checkSourceElements(node.TypeArguments())`
                self.types_from_nodes(file, args);
                self.with_type_arguments(ty, InstantiationExpression::TypeNode(file, node))
            }
            TypeNodeKind::Import { .. } => self.get_type_from_import_type_node(file, scope, node),
            TypeNodeKind::Ref { .. } => {
                match self.get_intended_type_from_jsdoc_type_reference(file, node) {
                    Some(intended) => intended,
                    None => {
                        let ty = self.get_type_reference_type(file, node);
                        self.distributed_type_parameter(file, node, ty)
                    }
                }
            }
        }
    }

    /// `getDistributedTypeParameter`. `ty` is the type of the type reference `node`.
    fn distributed_type_parameter(&mut self, file: FileId, node: TypeNodeId, ty: TypeId) -> TypeId {
        let TypeData::TypeParam(of, tp, _) = *self.data(ty) else {
            return ty;
        };
        if !self.files().has_conditional_or_mapped_type(file) {
            return ty;
        }
        let (hir, name) = (self.hir(file), self.hir(of)[tp].name);
        let symbol_of = |c: &mut Self, reference: TypeNodeId| match hir[reference].kind {
            TypeNodeKind::Ref { name, .. } => {
                let scope = c.bound(file).type_scope[reference.idx()];
                c.resolve_type_reference_name(file, scope, name, true)
            }
            _ => None,
        };
        let mut above = hir.parent(hir.node(node));
        loop {
            match hir.data(above) {
                NodeData::Type(conditional) => {
                    if let TypeNodeKind::Cond { check, .. } = hir[conditional].kind
                        // `isSimpleIdentifierTypeReference`
                        && let TypeNodeKind::Ref {
                            name: checked,
                            args,
                        } = hir[check].kind
                        && args.is_empty()
                        && hir.texts(checked).eq([name])
                        && (self.parenthesized_types_around(file, check, hir[conditional].pos))
                            .next()
                            .is_none()
                        && (check == node || symbol_of(self, check) == symbol_of(self, node))
                    {
                        return self.intern(TypeData::Marker(Marker::Distributed(ty)));
                    }
                }
                NodeData::Stmt(_) | NodeData::File | NodeData::None => return ty,
                _ => {}
            }
            above = hir.parent(above);
        }
    }

    /// `isInDistributiveContext(node, nil)`: the distributed form of each type parameter that a conditional type
    /// distributes over, for the conditional types that `node` is or is contained in, innermost first. It's empty where
    /// tsgo returns false. A type declared at `node` may reference them.
    pub(super) fn distributed_type_params_around(
        &mut self,
        file: FileId,
        node: Node,
    ) -> SmallVec<[TypeId; 2]> {
        let mut found = SmallVec::new();
        if !self.files().has_conditional_or_mapped_type(file) {
            return found;
        }
        let (hir, mut at) = (self.hir(file), node);
        loop {
            match hir.data(at) {
                NodeData::Type(conditional) => {
                    if let TypeNodeKind::Cond { check, .. } = hir[conditional].kind
                        // `isSimpleIdentifierTypeReference`
                        && let TypeNodeKind::Ref { name, args } = hir[check].kind
                        && args.is_empty()
                        && name.len() == 1
                        && (self.parenthesized_types_around(file, check, hir[conditional].pos))
                            .next()
                            .is_none()
                    {
                        let scope = self.bound(file).type_scope[check.idx()];
                        let symbol = self.resolve_type_reference_name(file, scope, name, true);
                        if let Some(symbol) = symbol
                            && (self.files().flags(symbol)).contains(SymFlags::TYPE_PARAMETER)
                            && let declared = self.declared_type(symbol)
                            && matches!(self.data(declared), TypeData::TypeParam(..))
                        {
                            let distributed =
                                self.intern(TypeData::Marker(Marker::Distributed(declared)));
                            if !found.contains(&distributed) {
                                found.push(distributed);
                            }
                        }
                    }
                }
                NodeData::Stmt(_) | NodeData::File | NodeData::None => return found,
                _ => {}
            }
            at = hir.parent(at);
        }
    }

    /// `getTypeReferenceType(node, getSymbolFromTypeReference(node))`
    pub(super) fn get_type_reference_type(&mut self, file: FileId, node: TypeNodeId) -> TypeId {
        let hir = self.hir(file);
        let scope = self.bound(file).type_scope[node.idx()];
        let TypeNodeKind::Ref { name, args } = hir[node].kind else {
            return TypeId::ERROR;
        };
        // `resolveTypeReferenceName`: `getUnresolvedSymbolForEntityName`
        // `NameResolver.Resolve`: for `const` the walk ends without an error at an `as const`.
        let is_const_assertion = |n| matches!(hir.data(n), NodeData::Expr(e) if matches!(hir[e].kind, ExprKind::AsConst(_)));
        let ignore_errors = self.bound(file).is_unchecked_type(node.idx())
            && !self.is_asked_before_check()
            || hir.texts(name).next() == Some(known::r#const)
                && (hir.find_ancestor(hir.node(node), is_const_assertion)).is_some();
        let Some(sym) = self.resolve_type_reference_name(file, scope, name, ignore_errors) else {
            // A type name in a comment of a package's JavaScript is no error if it does not resolve.
            if self.is_inferred_file(file) {
                return TypeId::ANY;
            }
            let names: SmallVec<[Atom; 4]> = hir.texts(name).collect();
            let args = self.types_from_nodes(file, args);
            return self.unresolved_name_type(&names, &args);
        };
        self.type_reference_type_of_node(file, scope, node, sym, args)
    }

    /// `getTypeFromImportTypeNode`
    fn get_type_from_import_type_node(
        &mut self,
        file: FileId,
        scope: ScopeId,
        node: TypeNodeId,
    ) -> TypeId {
        let TypeNodeKind::Import {
            args, is_typeof, ..
        } = self.hir(file)[node].kind
        else {
            return TypeId::ERROR;
        };
        let reports_errors = !self.bound(file).is_unchecked_type(node.idx());
        let Some(symbol) = self.resolve_import_type(file, node, reports_errors) else {
            return TypeId::ERROR;
        };
        // `resolveImportSymbolType`
        if is_typeof {
            let ty = self.type_of_alias_target(symbol);
            // `getInstantiationExpressionType`: `typeArguments == nil`
            if args.is_empty()
                && self
                    .empty_type_argument_list_of_import_type(file, node)
                    .is_none()
            {
                return ty;
            }
            let node = InstantiationExpression::TypeNode(file, node);
            return self.with_type_arguments(ty, node);
        }
        let AliasTarget::Symbol(sym) = self.resolve_symbol(symbol) else {
            return TypeId::ERROR;
        };
        // `resolveSymbol` only follows a non-local alias. An `export =` symbol that's also a namespace is returned
        // unchanged (`getDeclaredTypeOfAlias`).
        let flags = self.files().flags(sym);
        if flags.contains(SymFlags::ALIAS) && !flags.intersects(SymFlags::TYPE) {
            let Some(target) = self.files().resolve_alias(sym) else {
                return TypeId::ERROR;
            };
            // `checkNoTypeArguments`
            if !args.is_empty() || !self.files().flags(target).intersects(SymFlags::TYPE) {
                return TypeId::ERROR;
            }
            let target = self.merged_symbol_of_class_or_interface(target);
            let ty = self.declared_type(target);
            return self.regular(ty);
        }
        // `getTypeReferenceType`
        if !flags.intersects(SymFlags::TYPE) {
            return TypeId::ERROR;
        }
        self.type_reference_type_of_node(file, scope, node, sym, args)
    }

    /// The qualifier loop of `getTypeFromImportTypeNode`. Returns the final `currentNamespace` (the module symbol if
    /// there's no qualifier), or `None` where tsgo returns `errorType`.
    pub(super) fn resolve_import_type(
        &mut self,
        file: FileId,
        node: TypeNodeId,
        reports_errors: bool,
    ) -> Option<AliasTarget> {
        let (hir, files) = (self.hir(file), self.files());
        let TypeNodeKind::Import {
            spec,
            name,
            is_typeof,
            ..
        } = hir[node].kind
        else {
            return None;
        };
        let target_meaning = if is_typeof {
            SymFlags::VALUE
        } else {
            SymFlags::TYPE
        };
        let Some(inner_module_symbol) = files.module_of_import_type(file, node) else {
            let range = hir[node].pos..hir[node].end;
            let mut uses = hir.specifier_uses.iter();
            if reports_errors
                && hir.is_js()
                && let Some(&used) = uses.find(|it| it.spec == spec && range.contains(&it.pos))
            {
                if self.unchecked_jsdoc_types(file).contain(used.pos) {
                    self.resolve_external_module(file, used, SpecifierSite::default());
                } else {
                    self.note_error_in(file);
                }
            }
            return None;
        };
        let module_symbol = self.resolve_external_module_symbol(inner_module_symbol);
        if name.is_empty() {
            let flags = match module_symbol {
                AliasTarget::Symbol(symbol) => self.get_symbol_flags(symbol),
                _ => SymFlags::PROPERTY,
            };
            if !flags.intersects(target_meaning) {
                if reports_errors {
                    let code = if is_typeof { 1339 } else { 1340 };
                    self.error(file, node, code, &[Arg::Atom(spec)]);
                }
                return None;
            }
        }
        let mut current_namespace = module_symbol;
        for (i, current) in name.iter().enumerate() {
            let text = hir[current].text;
            let meaning = if is_typeof || i + 1 == name.len() {
                target_meaning
            } else {
                SymFlags::NAMESPACE
            };
            let merged_resolved_symbol = self.resolve_symbol(current_namespace);
            // `includeTypeOnlyMembers`: the object type of a module or namespace omits type-only exports, so look in the export table first.
            let container = match merged_resolved_symbol.symbol() {
                Some(symbol) if is_typeof => self.symbol_of_module_value(symbol),
                symbol => symbol,
            };
            // `getPropertyOfType` resolves the members of the module's type, and with them the aliases that it exports. An alias
            // in a JavaScript file may need types.
            if is_typeof && container.is_some_and(|it| files.module(it.file).facts.kind.is_js()) {
                let ty = self.type_of_alias_target(merged_resolved_symbol);
                let _ = self.members(ty);
            }
            let exported = container.and_then(|symbol| files.namespace_member(symbol, text));
            let mut next = self.get_symbol(exported, meaning).map(AliasTarget::Symbol);
            if next.is_none() && is_typeof {
                let ty = self.type_of_alias_target(merged_resolved_symbol);
                if let Some((prop, mapper)) = self.get_property_of_type(ty, text) {
                    next = Some(AliasTarget::Property(
                        ty,
                        text,
                        Some(self.type_of_prop(prop, mapper)),
                    ));
                }
            }
            let Some(next) = next else {
                let says_nothing_of_members = (merged_resolved_symbol.symbol())
                    .is_some_and(|module| self.is_declared_in_place_of_bun_types(module));
                if reports_errors && !says_nothing_of_members {
                    let namespace = fully_qualified_name_of(self, current_namespace);
                    let right = self.hir(file).node(current);
                    let declaration_name = self.declaration_name_to_string(file, right);
                    let args = [Arg::Bytes(&namespace), Arg::Bytes(&declaration_name)];
                    let subject = (merged_resolved_symbol.symbol())
                        .map_or_else(Default::default, |symbol| self.member_container(symbol));
                    self.error(file, current, 2694, &args).subject = subject;
                }
                return None;
            };
            current_namespace = next;
        }
        Some(current_namespace)
    }

    /// `resolveTypeReferenceName`
    pub(super) fn resolve_type_reference_name(
        &mut self,
        file: FileId,
        scope: ScopeId,
        name: Span<NameId>,
        ignore_errors: bool,
    ) -> Option<Sym> {
        let found = self.resolve_entity_name(file, scope, name, SymFlags::TYPE, ignore_errors)?;
        // `resolveEntityName` resolves an alias to the first symbol in the chain that has a type meaning.
        let files = self.files();
        let mut target = match files.flags(found).contains(SymFlags::ALIAS) {
            true => files.resolve_alias_as_with(found, SymFlags::TYPE, &mut &mut *self)?,
            false => found,
        };
        if !files.flags(target).intersects(SymFlags::TYPE)
            && let Some(alias) = self.alias_in_combined_symbol(target)
        {
            target = files.resolve_alias_as(alias, SymFlags::TYPE)?;
        }
        // `getSymbol` only returns a symbol that has the requested meaning.
        self.files()
            .flags(target)
            .intersects(SymFlags::TYPE)
            .then(|| self.merged_symbol_of_class_or_interface(target))
    }

    /// `getMergedSymbol(symbol)` of `getTypeFromClassOrInterfaceReference`, for a symbol that
    /// `resolveEntityName` returns. `resolveAlias` returns it as it is in its module's table
    /// (`AliasSymbolLinks::alias_target`), and `getTypeReferenceType` takes an enum's declared type
    /// from that.
    fn merged_symbol_of_class_or_interface(&self, symbol: Sym) -> Sym {
        let files = self.files();
        let merges = SymFlags::CLASS | SymFlags::INTERFACE;
        match files.flags(symbol).intersects(merges) {
            true => files.canonical(symbol),
            false => symbol,
        }
    }

    /// `getTypeReferenceType` for the type reference node `node`, which names `sym` and has the type argument nodes `args`.
    fn type_reference_type_of_node(
        &mut self,
        file: FileId,
        scope: ScopeId,
        node: TypeNodeId,
        sym: Sym,
        args: IdList<TypeNodeId>,
    ) -> TypeId {
        let hir = self.hir(file);
        let flags = self.files().flags(sym);
        let is_class_or_interface = flags.intersects(SymFlags::CLASS | SymFlags::INTERFACE);
        // `Promise<T, E>`: what it rejects with is a qualifier.
        let args = match args.len() == 2
            && self.global_type_symbol(known::Promise) == Some(sym)
            && self.takes_rejection(file, node)
        {
            true => IdList::new(args.start, 1),
            false => args,
        };
        // Nothing says how many type arguments a class of the run time takes where Bun's types are not installed.
        if !args.is_empty() && self.files().is_of_last_resort(sym.file) {
            return self.declared_type(sym);
        }
        let Some(most) = self.check_type_argument_count(sym, args.len(), file, Ok(node)) else {
            return TypeId::ERROR;
        };
        if is_class_or_interface
            && most != 0
            && matches!(hir[node].kind, TypeNodeKind::Ref { .. })
            && self.is_deferred_type_reference_node(file, scope, node, args.len() != most)
        {
            let reference = TypeData::Ref {
                target: sym,
                args: self.deferred_type_arguments_of_node(file, scope, node),
            };
            return self.deferred_type_reference_of_node(file, scope, node, reference);
        }
        let mut args = self.types_from_nodes(file, args);
        // In a JavaScript file a generic class or interface accepts any number of type arguments.
        if hir.is_js() && is_class_or_interface && most != 0 {
            let params = self.local_type_params_of_symbol(sym);
            args = self.fill_type_args_as(&params, &args, MissingTypeArgument::Any);
        }
        if most != 0 && !is_class_or_interface && flags.contains(SymFlags::TYPE_ALIAS) {
            self.type_from_type_alias_reference(file, node, sym, &args)
        } else {
            self.type_reference_of_node(sym, &args)
        }
    }

    /// `getDeclaredTypeOfSymbol(sym)` for a type alias, then `typeAliasLinks.Get(sym)`. Returns `declaredType`, and
    /// true if `typeParameters` is nil whatever the alias declares. `getDeclaredTypeOfTypeAlias` assigns it after a
    /// `popTypeResolution` that succeeds, so not while the alias is being resolved, and not after a cycle.
    fn type_alias_links(&mut self, sym: Sym) -> (TypeId, bool) {
        if let Some(known) = self.p.declared_types.get(&self.task, &sym) {
            return known;
        }
        let declared = self.resolve_declared_type(sym);
        let has_no_type_parameters = match self.p.declared_types.get(&self.task, &sym) {
            Some((_, has_no_type_parameters)) => has_no_type_parameters,
            // `pushTypeResolution` has just failed.
            None => {
                declared == TypeId::ERROR
                    && self.found_cycle
                    && self.is_resolving(Query::Declared(sym))
            }
        };
        (declared, has_no_type_parameters)
    }

    /// The type argument count checks of `getTypeFromClassOrInterfaceReference`,
    /// `getTypeFromTypeAliasReference` and `checkNoTypeArguments`. Returns the number of type
    /// parameters of `sym`, or `None` if `actual` isn't a valid number of type arguments, in which
    /// case the reference is the error type.
    /// `node` is the reference, or the class in `file` whose `extends` clause has it.
    pub(super) fn check_type_argument_count(
        &mut self,
        sym: Sym,
        actual: usize,
        file: FileId,
        node: Result<TypeNodeId, ClassId>,
    ) -> Option<usize> {
        let flags = self.files().flags(sym);
        let is_class_or_interface = flags.intersects(SymFlags::CLASS | SymFlags::INTERFACE);
        // `getTypeFromTypeAliasReference`: without `links.typeParameters` it reaches
        // `checkNoTypeArguments`.
        let has_no_type_parameters = !is_class_or_interface
            && flags.contains(SymFlags::TYPE_ALIAS)
            && self.type_alias_links(sym).1;
        let declares_none = has_no_type_parameters
            || (self.files().only_type_param_list(sym)).is_some_and(|list| list.1.is_empty());
        let (least, most) = if declares_none {
            (0, 0)
        } else {
            self.files().type_argument_arity(sym)
        };
        if (least..=most).contains(&actual) {
            return Some(most);
        }
        let hir = self.hir(file);
        let is_js = hir.is_js() && is_class_or_interface && most != 0;
        // `isJsImplicitAny`
        if is_js && !self.module_options(file).no_implicit_any {
            return Some(most);
        }
        let at = match node {
            Ok(node) => {
                let (start, end) = self.get_error_range_for_node(file, hir.node(node));
                (file, start, end)
            }
            // Type arguments from an `@extends` tag are located elsewhere in the source.
            Err(class) => {
                let start = self.start_of(file, hir[class].extends);
                let end = super::errors::end_of_extends(self, file, &hir[class]);
                (
                    file,
                    start,
                    end.max(self.end_of_expr(file, hir[class].extends)),
                )
            }
        };
        if most == 0 {
            if has_no_type_parameters {
                self.keep_until_checked();
            }
            self.error_at(at, 2315, &[Arg::Sym(sym)]);
            return None;
        }
        // `missingAugmentsTag`: `isJs && ast.IsExpressionWithTypeArguments(node)`. The class name of an `@implements`
        // tag is a type reference.
        let missing_augments_tag = is_js
            && match node {
                Ok(node) => hir.kind(hir.node(node)) == Kind::ExpressionWithTypeArguments,
                Err(_) => true,
            };
        let code = match (least == most, missing_augments_tag) {
            (true, false) => 2314,
            (false, false) => 2707,
            (true, true) => 8026,
            (false, true) => 8027,
        };
        let name = if is_class_or_interface {
            let declared = self.declared_type(sym);
            self.type_to_string_with_generic_arrays(declared)
        } else {
            self.symbol_to_string(sym)
        };
        self.error_at(
            at,
            code,
            &[Arg::Bytes(&name), Arg::Number(least), Arg::Number(most)],
        );
        is_js.then_some(most)
    }

    /// `isHeritageTypeReference` for a type reference in a JSDoc comment: true if `node` is the class name of an
    /// `@implements`, `@augments` or `@extends` tag. The binder gives those the scope of their class.
    fn is_heritage_type_reference(&self, file: FileId, node: TypeNodeId) -> bool {
        let (hir, bound) = (self.hir(file), self.bound(file));
        let scope = bound.type_scope[node.idx()];
        match scope.is_some().then(|| bound.scopes[scope.idx()].kind) {
            Some(ScopeKind::Class(class)) => {
                hir.ids(hir[class].implements).any(|it| it == node)
                    || (hir.augments_tags_of(class).iter()).any(|tag| tag.class_name == node)
            }
            _ => false,
        }
    }

    /// `getIntendedTypeFromJSDocTypeReference`
    pub(super) fn get_intended_type_from_jsdoc_type_reference(
        &mut self,
        file: FileId,
        node: TypeNodeId,
    ) -> Option<TypeId> {
        let hir = self.hir(file);
        let TypeNodeKind::Ref { name, args } = hir[node].kind else {
            return None;
        };
        if name.len() != 1
            || !hir.is_in_jsdoc(hir[node].pos)
            || self.is_heritage_type_reference(file, node)
        {
            return None;
        }
        let name = hir[name.at(0)].text;
        let no_implicit_any = self.module_options(file).no_implicit_any;
        let ty = match self.atoms().bytes(name) {
            b"String" => TypeId::STRING,
            b"Number" => TypeId::NUMBER,
            b"BigInt" => TypeId::BIGINT,
            b"Boolean" => TypeId::BOOLEAN,
            b"Void" => TypeId::VOID,
            b"Undefined" => TypeId::UNDEFINED,
            b"Null" => TypeId::NULL,
            b"Function" | b"function" => self.global_ref(known::Function, &[]),
            b"array" if args.is_empty() && !no_implicit_any => {
                return Some(self.array_of(TypeId::ANY));
            }
            b"promise" if args.is_empty() && !no_implicit_any => {
                return Some(self.promise_of(TypeId::ANY));
            }
            b"Object" if args.len() == 2 => {
                if let Some(record) = self.get_global_type_alias_symbol(known::Record, 2, true) {
                    let key = self.type_from_node(file, hir.id_at(args, 0));
                    if self.is_valid_index_key_type(key) {
                        let value = self.type_from_node(file, hir.id_at(args, 1));
                        return Some(self.type_reference_of_node(record, &[key, value]));
                    }
                }
                return Some(TypeId::ANY);
            }
            b"Object" if !no_implicit_any => TypeId::ANY,
            _ => return None,
        };
        // `checkNoTypeArguments`
        if !args.is_empty() {
            let at = (file, hir[node].pos, self.end_of_type_node(file, node));
            self.error_at(at, 2315, &[Arg::Atom(name)]);
        }
        Some(ty)
    }

    /// The first type alias declaration of `sym`.
    fn alias_declaration(&self, sym: Sym) -> Option<(FileId, AliasId)> {
        self.files()
            .decls_of(sym)
            .into_iter()
            .find_map(|(file, decl)| match decl {
                Decl::Alias(alias) => Some((file, alias)),
                _ => None,
            })
    }

    /// `isLocalTypeAlias`: true if the type alias `sym` is declared inside a function.
    fn is_local_type_alias(&self, sym: Sym) -> bool {
        let Some((file, alias)) = self.alias_declaration(sym) else {
            return false;
        };
        let (hir, bound) = (self.hir(file), self.bound(file));
        let mut scope = bound.alias_scope[alias.idx()];
        while scope.is_some() {
            let s = &bound.scopes[scope.idx()];
            if let ScopeKind::Fn(f) = s.kind
                && hir[f].kind != FnKind::StaticBlock
            {
                return true;
            }
            scope = s.parent;
        }
        false
    }

    /// `getESSymbolLikeTypeForNode`
    fn es_symbol_like_type_for_declaration(&mut self, file: FileId, node: Node) -> TypeId {
        use crate::bind::{MemberOwner, Parent};
        let (hir, bound) = (self.hir(file), self.bound(file));
        // `isValidESSymbolDeclaration`
        match hir.data(node) {
            NodeData::VarDecl(d) => {
                let (decl, stmt) = (&hir[d], bound.var_stmt[d.idx()]);
                match hir[decl.pat].kind {
                    PatKind::Ident(name)
                        if decl.kind == VarKind::Const
                            && stmt.is_some()
                            && matches!(hir[stmt].kind, StmtKind::Var(_))
                            && !matches!(bound.parent_of_stmt(stmt), Parent::Stmt(parent) if parent.is_some() && matches!(hir[parent].kind, StmtKind::For { init, .. } if init == stmt)) =>
                    {
                        self.unique_symbol_of_variable(file, decl.pat, name)
                    }
                    _ => TypeId::SYMBOL,
                }
            }
            NodeData::Member(m) => {
                if !self.is_valid_es_symbol_declaration(file, m) {
                    return TypeId::SYMBOL;
                }
                let name = Self::name_of_unique_symbol(&hir[m]);
                let symbol = match bound.member_owner[m.idx()] {
                    // By symbol: `declare global { interface SymbolConstructor }` counts.
                    MemberOwner::Interface(i)
                        if bound.interface_symbol[i.idx()].is_some()
                            && self.global_type_symbol(known::SymbolConstructor)
                                == Some(
                                    self.files().sym(file, bound.interface_symbol[i.idx()]),
                                ) =>
                    {
                        UniqueSymbolDeclaration::SymbolConstructor
                    }
                    _ => self.unique_symbol_declaration(file, m, name),
                };
                self.intern(TypeData::UniqueSymbol { symbol, name })
            }
            _ => TypeId::SYMBOL,
        }
    }

    /// `getThisType` for the `this` type node `node` in `scope`.
    fn get_this_type(&mut self, file: FileId, node: TypeNodeId, scope: ScopeId) -> TypeId {
        match self.class_or_interface_of_this_type(file, node, scope) {
            Some(sym) if self.has_this_type(sym) => self.intern(TypeData::ThisParam(sym)),
            Some(_) => TypeId::ERROR,
            None => {
                self.error(file, node, 2526, &[]);
                TypeId::ERROR
            }
        }
    }

    /// The conditions of `getThisType`. Returns the symbol of `container.Parent`, or `None` if no
    /// `this` type is available at `node`.
    fn class_or_interface_of_this_type(
        &self,
        file: FileId,
        node: TypeNodeId,
        mut scope: ScopeId,
    ) -> Option<Sym> {
        use crate::bind::{FnOwner, MemberOwner};
        let (hir, bound) = (self.hir(file), self.bound(file));
        // FOR SPEED: a file's node parents are computed on request, and for most declaration files
        // nothing else requests them. Between a member's signature and a type in one of these
        // scopes there's no decorator, and a computed name only in a type literal.
        let is_in_signature =
            !bound.this_in_type_literal.contains(&node) && !hir.is_in_jsdoc(hir[node].pos);
        while is_in_signature && scope.is_some() {
            let s = &bound.scopes[scope.idx()];
            match s.kind {
                ScopeKind::Fn(f) => match (hir[f].kind, bound.fns[f.idx()].owner) {
                    (FnKind::FunctionType | FnKind::ConstructorType, _) => {}
                    (
                        FnKind::Method
                        | FnKind::Getter
                        | FnKind::Setter
                        | FnKind::CallSignature
                        | FnKind::ConstructSignature,
                        FnOwner::Member(m),
                    ) if !hir[m].flags.contains(Flags::STATIC) => {
                        let symbol = match bound.member_owner[m.idx()] {
                            MemberOwner::Class(c) => bound.class_symbol[c.idx()],
                            MemberOwner::Interface(i) => bound.interface_symbol[i.idx()],
                            MemberOwner::TypeLiteral(_) | MemberOwner::None => break,
                        };
                        return Some(self.files().sym(file, symbol));
                    }
                    _ => break,
                },
                ScopeKind::TypeParams
                | ScopeKind::TypeParamList(_)
                | ScopeKind::Param(_)
                | ScopeKind::ReturnType(_)
                | ScopeKind::Extends
                | ScopeKind::InferConstraint => {}
                _ => break,
            }
            scope = s.parent;
        }
        let this = hir.node(node);
        let container = hir.get_this_container(this);
        if container.is_none() {
            return None;
        }
        let parent = hir.parent(container);
        let class = hir.class_of(parent);
        let symbol = if class.is_some() {
            bound.class_symbol[class.idx()]
        } else if let NodeData::Stmt(s) = hir.data(parent)
            && let StmtKind::Interface(i) = hir[s].kind
        {
            bound.interface_symbol[i.idx()]
        } else {
            return None;
        };
        let body = hir.body(container);
        if hir.is_static(container)
            || hir.kind(container) == Kind::Constructor
                && hir.find_ancestor(this, |n| n == body).is_none()
        {
            return None;
        }
        Some(self.files().sym(file, symbol))
    }

    /// The symbol of the class or interface enclosing `scope`.
    fn enclosing_class_or_interface(&self, file: FileId, mut scope: ScopeId) -> Option<Sym> {
        let bound = self.bound(file);
        while scope.is_some() {
            let s = &bound.scopes[scope.idx()];
            match s.kind {
                ScopeKind::Class(c) => {
                    return Some(self.files().sym(file, bound.class_symbol[c.idx()]));
                }
                ScopeKind::Interface(i) => {
                    return Some(self.files().sym(file, bound.interface_symbol[i.idx()]));
                }
                _ => scope = s.parent,
            }
        }
        None
    }

    /// The `this` type of the class or interface enclosing `scope`.
    pub fn this_type_in_scope(&mut self, file: FileId, scope: ScopeId) -> TypeId {
        match self.enclosing_class_or_interface(file, scope) {
            Some(sym) => self.intern(TypeData::ThisParam(sym)),
            None => TypeId::UNRESOLVED,
        }
    }

    /// `getTypeFromTypeAliasReference` for the generic alias `sym`, after the type argument count
    /// check. `args` has the type arguments at `node`.
    fn type_from_type_alias_reference(
        &mut self,
        file: FileId,
        node: TypeNodeId,
        sym: Sym,
        args: &[TypeId],
    ) -> TypeId {
        let scope = self.bound(file).type_scope[node.idx()];
        let new_alias = match self.alias_for_type_node(file, scope, node) {
            // An alias declared in a function doesn't host a reference to a top-level alias.
            Some(alias) if self.is_local_type_alias(sym) || !self.is_local_type_alias(alias.0) => {
                Some(alias)
            }
            // "refers to an alias import/export/reexport"
            _ => self
                .resolve_type_reference_name_as_alias(file, scope, node)
                .and_then(|alias| self.resolve_alias(alias).symbol())
                .filter(|&resolved| self.files().flags(resolved).contains(SymFlags::TYPE_ALIAS))
                .map(|resolved| (resolved, SmallVec::from_slice(args))),
        };
        let new_alias = new_alias
            .as_ref()
            .map(|(alias, type_arguments)| (*alias, &type_arguments[..]));
        self.type_reference_type(sym, args, new_alias)
    }

    /// `resolveTypeReferenceName(node, SymbolFlagsAlias, ignoreErrors)`, if
    /// `IsTypeReferenceType(node)`. It's `Resolve` with `isUse`, so the symbol found is marked as
    /// referenced, whatever it aliases.
    fn resolve_type_reference_name_as_alias(
        &self,
        file: FileId,
        scope: ScopeId,
        node: TypeNodeId,
    ) -> Option<Sym> {
        let hir = self.hir(file);
        let TypeNodeKind::Ref { name, .. } = hir[node].kind else {
            return None;
        };
        let names: SmallVec<[Atom; 4]> = hir.texts(name).collect();
        let files = self.files();
        let alias = files.resolve_entity(file, scope, &names, SymFlags::ALIAS)?;
        // In `a.b` the first name is resolved as a namespace, as it was before.
        if names.len() == 1 {
            self.symbol_referenced(file, hir[name.at(0)].pos(), alias, SymFlags::ALIAS);
        }
        Some(alias)
    }

    /// `type_reference` for a type reference node, or for the `extends` clause of a class.
    pub(super) fn type_reference_of_node(&mut self, sym: Sym, args: &[TypeId]) -> TypeId {
        if !self
            .files()
            .flags(sym)
            .intersects(SymFlags::CLASS | SymFlags::INTERFACE)
        {
            return self.type_reference(sym, args);
        }
        // `getTypeFromClassOrInterfaceReference` passes `ObjectFlagsFromTypeNode`. The declared type is resolved first,
        // so it isn't the type created here. The target of an alias reference is created by instantiation and gets no
        // flag.
        self.declared_type(sym);
        let first_new_type_id = self.types().first_new_type_id();
        let ty = self.class_or_interface_reference(sym, args, FirstRequest::FROM_TYPE_NODE);
        self.mark_from_type_node(ty, first_new_type_id);
        ty
    }

    /// `isDeferredTypeReferenceNode` for `node` in `scope`: an array type, a tuple type or a
    /// reference to a generic class or interface.
    fn is_deferred_type_reference_node(
        &mut self,
        file: FileId,
        scope: ScopeId,
        node: TypeNodeId,
        has_default_type_arguments: bool,
    ) -> bool {
        // `isResolvedByTypeAlias`, which also holds for the body of an alias.
        if !self.bound(file).type_by_alias[node.idx()] {
            return false;
        }
        if self.alias_with_body(file, scope, node).is_some() {
            return true;
        }
        let hir = self.hir(file);
        match hir[node].kind {
            TypeNodeKind::Array(element) => self.may_resolve_type_alias(file, element),
            TypeNodeKind::Tuple(elems) => elems.iter().any(|e| {
                let elem = &hir[e];
                // A rest element without a name is a `RestType` node.
                if elem.is_rest() && elem.name.is_none() && elem.ty.is_some() {
                    return match hir[elem.ty].kind {
                        TypeNodeKind::Array(element) => self.may_resolve_type_alias(file, element),
                        _ => true,
                    };
                }
                self.may_resolve_type_alias(file, elem.ty)
            }),
            TypeNodeKind::Ref { args, .. } => {
                has_default_type_arguments
                    || hir
                        .ids(args)
                        .any(|arg| self.may_resolve_type_alias(file, arg))
            }
            _ => false,
        }
    }

    /// `mayResolveTypeAlias`: true if resolving `node` can resolve a type alias.
    fn may_resolve_type_alias(&mut self, file: FileId, node: TypeNodeId) -> bool {
        if node.is_none() {
            return false;
        }
        let hir = self.hir(file);
        match hir[node].kind {
            TypeNodeKind::Ref { name, .. } => {
                let scope = self.bound(file).type_scope[node.idx()];
                match self.resolve_type_reference_name(file, scope, name, true) {
                    Some(sym) => self.files().flags(sym).contains(SymFlags::TYPE_ALIAS),
                    // `getUnresolvedSymbolForEntityName`: a type alias, unless the name is missing.
                    None => (hir.texts(name).next_back()).is_some_and(|text| text != known::empty),
                }
            }
            TypeNodeKind::Typeof { .. } => true,
            TypeNodeKind::Keyof(operand) | TypeNodeKind::Readonly(operand) => {
                self.may_resolve_type_alias(file, operand)
            }
            TypeNodeKind::Union(types) | TypeNodeKind::Intersection(types) => {
                hir.ids(types).any(|t| self.may_resolve_type_alias(file, t))
            }
            TypeNodeKind::IndexedAccess { obj, index } => {
                self.may_resolve_type_alias(file, obj) || self.may_resolve_type_alias(file, index)
            }
            TypeNodeKind::Cond {
                check,
                extends,
                yes,
                no,
            } => [check, extends, yes, no]
                .into_iter()
                .any(|t| self.may_resolve_type_alias(file, t)),
            _ => false,
        }
    }

    /// `createDeferredTypeReference`. `reference` is the target with the node and the mapper.
    pub(super) fn deferred_type_reference(
        &self,
        reference: TypeData<'s>,
        alias: Option<(Sym, &[TypeId])>,
    ) -> TypeId {
        match alias {
            Some((alias, type_arguments)) => self.types().intern_with(
                reference,
                Provenance {
                    alias: Some((alias, self.list(type_arguments))),
                    ..Provenance::default()
                },
            ),
            None => self.intern(reference),
        }
    }

    /// `typeArguments` in `getTypeArguments`: the type arguments resolved from `node`, the node of
    /// the deferred type reference `ty`, before `d.mapper` is applied.
    pub(super) fn type_arguments_from_node(
        &mut self,
        ty: TypeId,
        file: FileId,
        node: TypeNodeId,
    ) -> Vec<TypeId> {
        let hir = self.hir(file);
        match (self.data(ty), hir[node].kind) {
            // `append(n.OuterTypeParameters(), c.getEffectiveTypeArguments(node, n.LocalTypeParameters())...)`
            (&TypeData::Ref { target, .. }, TypeNodeKind::Ref { args, .. }) => {
                let mut args = self.types_from_nodes(file, args);
                if hir.is_js() {
                    let params = self.local_type_params_of_symbol(target);
                    args = self.fill_type_args_as(&params, &args, MissingTypeArgument::Any);
                }
                let reference = self.type_reference(target, &args);
                self.type_arguments(reference).to_vec()
            }
            (TypeData::Ref { .. }, _) => match array_element_type_node(hir, node) {
                Some(element) => vec![self.type_from_node(file, element)],
                None => Vec::new(),
            },
            (TypeData::Tuple { .. }, TypeNodeKind::Tuple(elems)) => {
                self.tuple_element_types_from_nodes(file, elems)
            }
            _ => Vec::new(),
        }
    }

    /// `sym<args>`, where `sym` isn't an import alias.
    pub fn type_reference(&mut self, sym: Sym, args: &[TypeId]) -> TypeId {
        self.type_reference_type(sym, args, None)
    }

    /// `getTypeFromClassOrInterfaceReference`. See `Types::as_first_request` for `first_request`.
    fn class_or_interface_reference(
        &mut self,
        sym: Sym,
        args: &[TypeId],
        first_request: FirstRequest,
    ) -> TypeId {
        let declared = self.declared_type(sym);
        let params = self.local_type_params_of_symbol(sym);
        if params.is_empty() {
            return declared;
        }
        let filled = self.fill_type_args(&params, args);
        // Only its own type parameters get type arguments. The outer type parameters of the
        // declaration are passed through unchanged.
        let all = self.type_arguments(declared);
        let outer = &all[..all.len().saturating_sub(params.len())];
        let args = if outer.is_empty() {
            filled
        } else {
            outer.iter().copied().chain(filled).collect()
        };
        let key = TypeKey::Ref {
            target: sym,
            args: &args,
        };
        self.intern_key_as(key, first_request)
    }

    /// `getTypeReferenceType`. `alias` is the alias passed to `getTypeAliasInstantiation`, if `sym`
    /// is a generic type alias.
    pub(super) fn type_reference_type(
        &mut self,
        sym: Sym,
        args: &[TypeId],
        alias: Option<(Sym, &[TypeId])>,
    ) -> TypeId {
        let flags = self.files().flags(sym);
        if flags.intersects(SymFlags::CLASS | SymFlags::INTERFACE) {
            return self.class_or_interface_reference(sym, args, FirstRequest::NONE);
        }
        if flags.contains(SymFlags::TYPE_ALIAS) {
            let (declared, has_no_type_parameters) = self.type_alias_links(sym);
            let params = match has_no_type_parameters {
                true => SmallVec::new(),
                false => self.local_type_params_of_symbol(sym),
            };
            if params.is_empty() {
                // `getDeclaredTypeOfTypeAlias`: `type BuiltinIteratorReturn = intrinsic`
                if self.is_declared_intrinsic(sym)
                    && self.atoms().bytes(self.files().symbol(sym).name) == b"BuiltinIteratorReturn"
                {
                    return self.builtin_iterator_return();
                }
                return declared;
            }
            let args = self.fill_type_args(&params, args);
            if let Some(kind) = self.intrinsic_alias(sym) {
                return match kind {
                    Ok(kind) => self.string_mapping(kind, args[0]),
                    Err(()) => self.no_infer(args[0]),
                };
            }
            let declared = self.declared_type(sym);
            let mapper = self.mapper_from(&params, &args);
            return match alias {
                Some(alias) => self.type_alias_instantiation_with_alias(declared, mapper, alias),
                None => self.type_alias_instantiation(declared, mapper),
            };
        }
        if flags.intersects(SymFlags::TYPE) {
            return self.declared_type(sym);
        }
        TypeId::UNRESOLVED
    }

    /// True if the alias `sym` is declared `= intrinsic`.
    fn is_declared_intrinsic(&self, sym: Sym) -> bool {
        let Some(&Decl::Alias(a)) = self.files().symbol(sym).decls.first() else {
            return false;
        };
        let hir = self.hir(sym.file);
        hir[a].ty.is_some()
            && matches!(
                hir[hir[a].ty].kind,
                TypeNodeKind::Keyword(Keyword::Intrinsic)
            )
    }

    /// `intrinsicTypeKinds`: `type Uppercase<S extends string> = intrinsic` and the like. `Err`
    /// means `NoInfer`.
    pub(super) fn intrinsic_alias(&self, sym: Sym) -> Option<Result<StringMappingKind, ()>> {
        if !self.is_declared_intrinsic(sym) {
            return None;
        }
        match self.files().symbol(sym).name {
            known::Uppercase => Some(Ok(StringMappingKind::Uppercase)),
            known::Lowercase => Some(Ok(StringMappingKind::Lowercase)),
            known::Capitalize => Some(Ok(StringMappingKind::Capitalize)),
            known::Uncapitalize => Some(Ok(StringMappingKind::Uncapitalize)),
            known::NoInfer => Some(Err(())),
            _ => None,
        }
    }

    /// The type of the value `a.b.c` names in `scope`: `typeof a.b.c`.
    pub fn type_of_entity(&mut self, file: FileId, scope: ScopeId, names: &[Atom]) -> TypeId {
        self.type_of_entity_at(file, scope, names, ExprId::NONE)
    }

    /// Same, where `e` is `a.b.c` as an expression that's being checked. `checkExpression` has no
    /// guard against re-entry. `this` is checked again, so `typeof this` in the annotation of a
    /// `this` parameter requests that parameter's type.
    fn type_of_entity_at(
        &mut self,
        file: FileId,
        scope: ScopeId,
        names: &[Atom],
        e: ExprId,
    ) -> TypeId {
        let Some((&first, rest)) = names.split_first() else {
            return TypeId::UNRESOLVED;
        };
        let mut ty = if first == known::this && e.is_some() {
            self.check_this_expression(file, first_identifier(self.hir(file), e))
        } else if first == known::this {
            self.this_type_in_scope(file, scope)
        } else {
            match self
                .files()
                .resolve_name(file, scope, first, SymFlags::VALUE)
            {
                Some(sym) => {
                    let ty = self.type_of_symbol(sym);
                    self.convert_auto_to_any(ty)
                }
                None => return TypeId::UNRESOLVED,
            }
        };
        for &name in rest {
            ty = self
                .type_of_property(ty, name)
                .unwrap_or(TypeId::UNRESOLVED);
        }
        ty
    }

    // ───────────────────────────── signatures ─────────────────────────────

    /// `getSignatureFromDeclaration`
    pub fn sig_of_fn(&mut self, file: FileId, func: FnId) -> SigId {
        use crate::bind::{FnOwner, MemberOwner};
        let bound = self.bound(file);
        if self.hir(file)[func].kind == FnKind::Constructor
            && let FnOwner::Member(member) = bound.fns[func.idx()].owner
            && let MemberOwner::Class(class) = bound.member_owner[member.idx()]
        {
            let sym = self.files().sym(file, bound.class_symbol[class.idx()]);
            return self.sig_of_constructor(sym, file, class, func);
        }
        let scope = bound.fns[func.idx()].scope;
        let parent = if scope.is_some() {
            bound.scopes[scope.idx()].parent
        } else {
            ScopeId::NONE
        };
        let mut mapper = self.identity_mapper_with_adopted(file, parent);
        if bound.fns[func.idx()].is_in_conditional_type {
            let infer_params = self.infer_params_around_signature(file, func);
            mapper = self.with_infer_params(mapper, &infer_params);
        }
        self.types()
            .intern_sig(SigData::Decl { file, func, mapper })
    }

    /// `getSignatureFromDeclaration` for the constructor `func` in the declaration `class` of
    /// `sym`: its type parameters are those of the class, and its return type is the class type.
    pub(super) fn sig_of_constructor(
        &mut self,
        sym: Sym,
        file: FileId,
        class: ClassId,
        func: FnId,
    ) -> SigId {
        // `resolveAnonymousTypeMembers` also instantiates the signatures with the mappings of the
        // class's outer type parameters, and `instantiate_sig` only instantiates the type
        // parameters that the signature's mapper covers.
        let scope = self.bound(file).class_scope[class.idx()];
        let mapper = if scope.is_some() {
            let parent = self.bound(file).scopes[scope.idx()].parent;
            self.identity_mapper(file, parent)
        } else {
            MapperId::IDENTITY
        };
        self.types().intern_sig(SigData::Construct {
            class: sym,
            file,
            func,
            mapper,
        })
    }

    /// `getSignatureOfFullSignatureType`: the signature that a JSDoc `@type` tag declares for the
    /// whole of `func`.
    pub(super) fn full_signature(&mut self, file: FileId, func: FnId) -> Option<SigId> {
        let hir = self.hir(file);
        let node = hir.jsdoc_type(JsDocTypeOwner::Fn(func));
        if node.is_none()
            || !matches!(
                hir[func].kind,
                FnKind::Decl | FnKind::Method | FnKind::Expr | FnKind::Arrow
            )
        {
            return None;
        }
        let ty = self.type_from_node(file, node);
        self.single_call_signature(ty)
    }

    /// `getSignaturesOfSymbol`: the signature the declaration `func` adds to its symbol.
    pub(super) fn sig_of_declaration(&mut self, file: FileId, func: FnId) -> SigId {
        match self.full_signature(file, func) {
            Some(full) => full,
            None => self.sig_of_fn(file, func),
        }
    }

    /// `getParameterTypeOfFullSignature` for the parameter of `func` at `index`.
    pub(super) fn param_type_of_full_signature(
        &mut self,
        file: FileId,
        func: FnId,
        index: usize,
    ) -> Option<TypeId> {
        let sig = self.full_signature(file, func)?;
        let params = self.sig_params(sig);
        let hir = self.hir(file);
        if hir[hir[func].params.at(index)].flags.contains(Flags::REST) {
            return Some(self.rest_type_at_position(&params, index, false));
        }
        Some(self.param_type_at(&params, index).unwrap_or(TypeId::ANY))
    }

    /// `getReturnTypeOfFullSignature`
    pub(super) fn return_type_of_full_signature(
        &mut self,
        file: FileId,
        func: FnId,
    ) -> Option<TypeId> {
        let sig = self.full_signature(file, func)?;
        Some(self.sig_return(sig))
    }

    /// The type parameters that haven't been instantiated yet.
    #[inline]
    pub fn sig_type_params(&mut self, sig: SigId) -> List<'p, TypeId> {
        if self.sig_facts(sig).contains(SigFacts::NO_TYPE_PARAMETERS) {
            return List::default();
        }
        self.possible_sig_type_params(sig)
    }

    /// `sig_type_params` for a signature that may have some.
    fn possible_sig_type_params(&mut self, sig: SigId) -> List<'p, TypeId> {
        let recent = self.recent_sig_type_params[sig.0 as usize % RECENT_SIGS];
        if recent.0 == sig {
            return List::Permanent(recent.1);
        }
        let params = self.look_up_sig_type_params(sig);
        // A list that's stored somewhere is final.
        if let List::Permanent(cached) = params {
            self.recent_sig_type_params[sig.0 as usize % RECENT_SIGS] = (sig, cached);
        }
        params
    }

    /// `sig_type_params` for a signature that wasn't queried recently.
    fn look_up_sig_type_params(&mut self, sig: SigId) -> List<'p, TypeId> {
        match self.types().sig(sig) {
            SigData::Synth(SynthSig { type_params, .. }) => return List::Permanent(type_params),
            SigData::WithReturn { sig: inner, .. } => return self.sig_type_params(*inner),
            // Most functions have none.
            SigData::Decl { file, func, .. }
                if self.trees_of_any_file(*file).hir[*func]
                    .type_params
                    .is_empty() =>
            {
                // `assignContextualParameterTypes`: `sig.typeParameters = context.typeParameters`
                // It isn't final until the function is checked, so it isn't cached.
                return match self.takes_context(*file, *func) {
                    Some(owner) if self.is_context_sensitive(*file, owner) => {
                        List::from(self.adopted_type_params(sig))
                    }
                    _ => List::default(),
                };
            }
            _ => {}
        }
        if let Some(cached) = self.p.sig_type_params.get_ref(&self.task, &sig) {
            return List::Permanent(cached);
        }
        let scope = self.begin_scope();
        let params = self.sig_type_params_of_declaration(sig);
        if let Ok(stored) = self.end_scope_by_counters(scope) {
            let params = self.list(&params);
            let cached = (self.p.sig_type_params).insert_ref(&self.task, sig, params, stored);
            return List::Permanent(cached.1);
        }
        List::from(params)
    }

    #[inline(never)]
    fn sig_type_params_of_declaration(&mut self, sig: SigId) -> Vec<TypeId> {
        match self.types().sig(sig) {
            SigData::Decl { file, func, mapper } => {
                let (file, mapper) = (*file, *mapper);
                let params = self.hir(file)[*func].type_params;
                self.distinct_type_params(file, params)
                    .filter_map(|tp| {
                        let declared = self.type_param(file, tp);
                        match self.types().map(mapper, declared) {
                            None => Some(declared),
                            // `instantiateSignatureEx`: its own fresh type parameter. The declared
                            // one is an ordinary type argument: `f<T>(x)` inside `f`.
                            Some(actual) => match *self.data(actual) {
                                TypeData::TypeParam(f, t, enclosing_mapper)
                                    if f == file
                                        && t == tp
                                        && enclosing_mapper != MapperId::IDENTITY =>
                                {
                                    Some(actual)
                                }
                                _ => None,
                            },
                        }
                    })
                    .collect()
            }
            SigData::Construct { class, mapper, .. }
            | SigData::DefaultConstruct { class, mapper, .. } => {
                let mapper = *mapper;
                let params = self.local_type_params_of_symbol(*class);
                params
                    .iter()
                    .copied()
                    .filter(|&tp| self.types().map(mapper, tp).is_none())
                    .collect()
            }
            SigData::Synth(SynthSig { type_params, .. }) => type_params.to_vec(),
            SigData::WithReturn { sig: inner, .. } => {
                let inner = *inner;
                self.sig_type_params(inner).into_vec()
            }
        }
    }

    pub fn sig_decl(&self, sig: SigId) -> Option<(FileId, FnId, MapperId)> {
        match *self.types().sig(sig) {
            SigData::Decl { file, func, mapper }
            | SigData::Construct {
                file, func, mapper, ..
            } => Some((file, func, mapper)),
            SigData::WithReturn { sig: inner, .. } => {
                cold_path();
                self.sig_decl(inner)
            }
            _ => None,
        }
    }

    /// `getDefaultConstructSignatures`: returns the base signature that the default construct
    /// signature `sig` clones, instantiated with `sig`'s mapper. Skips base classes that have no
    /// constructor either, so the result is never a default construct signature. Only the base
    /// constructor type counts, because the base types may be empty (the base signature returns
    /// `any`, `object`, a type parameter). Returns `None` if the base constructor type has no such
    /// signature.
    pub(super) fn default_construct_base_sig(&mut self, mut sig: SigId) -> Option<SigId> {
        loop {
            sig = match *self.types().sig(sig) {
                SigData::WithReturn { sig: inner, .. } => inner,
                SigData::DefaultConstruct { base, mapper, .. } => {
                    self.instantiate_sig(base?, mapper)
                }
                _ => return Some(sig),
            };
        }
    }

    /// `SignatureFlagsIsUntypedSignatureInJSFile`: a JavaScript function with untyped parameters
    /// and no contextual type. `getSignatureFromDeclaration` requests the contextual type once,
    /// when the function is first checked, and the flag stays no matter what's in progress.
    pub(super) fn is_untyped_signature_in_js_file(&mut self, file: FileId, func: FnId) -> bool {
        let (hir, bound) = (self.hir(file), self.bound(file));
        if !hir.is_js()
            || !matches!(
                hir[func].kind,
                FnKind::Decl
                    | FnKind::Expr
                    | FnKind::Arrow
                    | FnKind::Method
                    | FnKind::Getter
                    | FnKind::Setter
                    | FnKind::Constructor
            )
            || !hir[func].params.iter().all(|p| hir[p].ty.is_none())
            || hir[func].this_ty(hir).is_some()
            || (bound.get_immediately_invoked_function_expression(hir, func)).is_some()
        {
            return false;
        }
        // The parent of an object literal's method or accessor is the literal, for which
        // `getContextualType` has no case.
        let e = match bound.fns[func.idx()].owner {
            crate::bind::FnOwner::Expr(e)
                if matches!(hir[func].kind, FnKind::Expr | FnKind::Arrow) =>
            {
                e
            }
            _ => return true,
        };
        if let Some(known) = (self.p.untyped_signatures_in_js).get(&self.task, &(file, func)) {
            return known;
        }
        let is_untyped = (self.contextual_type(file, e, ContextFlags::empty())).is_none();
        let (key, stored) = ((file, func), Stored::new());
        (self.p.untyped_signatures_in_js).insert(&self.task, key, is_untyped, stored);
        is_untyped
    }

    #[inline]
    pub fn sig_params(&mut self, sig: SigId) -> List<'p, SigParam> {
        self.sig_params_with_first(sig, usize::MAX)
    }

    /// `sig_params` before TypeScript requests the types of the parameters. If the list can't be stored, or one of the
    /// parameters has a default or a pattern for a name, and no type annotation, the caller has to request the ones it
    /// reads (`request_compared_parameters`).
    pub(super) fn sig_params_early(&mut self, sig: SigId) -> List<'p, SigParam> {
        let recent = self.recent_sig_params[sig.0 as usize % RECENT_SIGS];
        if recent.0 == sig {
            return List::Permanent(recent.1);
        }
        let early = self.begin_early_parameter();
        let params = self.look_up_sig_params(sig, TO_COUNT);
        self.end_early_parameter(early);
        if self.recent_sig_params[sig.0 as usize % RECENT_SIGS].0 == sig {
            return params;
        }
        // Not a complete one.
        match params {
            List::Permanent(params)
                if (params.iter()).any(|param| param.ty == TypeId::UNRESOLVED) =>
            {
                List::from(params.to_vec())
            }
            params => params,
        }
    }

    /// `sig_params` for a caller that reads the types of the first `count` parameters and of a rest
    /// parameter. tsgo instantiates a parameter's type when it's requested
    /// (`getTypeOfInstantiatedSymbol`), so hitting a limit in another parameter's type isn't an
    /// error. Such a type is `UNRESOLVED` unless it's known, and a list that has one is in
    /// `partial_sig_params`.
    #[inline]
    pub(super) fn sig_params_with_first(&mut self, sig: SigId, count: usize) -> List<'p, SigParam> {
        let recent = self.recent_sig_params[sig.0 as usize % RECENT_SIGS];
        if recent.0 == sig {
            return List::Permanent(recent.1);
        }
        self.look_up_sig_params(sig, count)
    }

    /// `param_type_at`, where `params` is such a list for `sig`. A type that the list lacks is
    /// requested.
    pub(super) fn param_type_asked_at(
        &mut self,
        sig: SigId,
        params: &[SigParam],
        index: usize,
    ) -> Option<TypeId> {
        match params.get(index) {
            Some(param) if param.ty == TypeId::UNRESOLVED && !param.is_rest() => {
                cold_path();
                self.type_of_open_parameter(sig, param, index)
            }
            _ => self.param_type_at(params, index),
        }
    }

    #[inline(never)]
    fn type_of_open_parameter(
        &mut self,
        sig: SigId,
        param: &SigParam,
        index: usize,
    ) -> Option<TypeId> {
        if (param.optional || param.name.is_none())
            && let Some(requested) = self.request_undeclared_type_of_parameter(sig, param)
        {
            return Some(requested);
        }
        self.get_type_of_parameter(param);
        if let Some((file, p)) = param.declaration
            && Self::is_typed_by_declaration(&self.hir(file)[p])
        {
            self.type_of_param(file, p);
        }
        Some(self.type_of_parameter_asked_for(sig, index))
    }

    /// The same for the contextual type of an argument. tsgo checks the arguments of a call that has the wrong number of them
    /// when nothing is in progress (`checkNodeDeferred`), so it isn't a request.
    pub(super) fn contextual_param_type_at(
        &mut self,
        sig: SigId,
        params: &[SigParam],
        index: usize,
    ) -> Option<TypeId> {
        match params.get(index) {
            Some(param) if param.ty == TypeId::UNRESOLVED && !param.is_rest() => {
                cold_path();
                self.get_type_of_parameter(param);
                if let Some((file, p)) = param.declaration
                    && Self::is_typed_by_declaration(&self.hir(file)[p])
                {
                    self.type_of_param(file, p);
                }
                Some(self.type_of_parameter_asked_for(sig, index))
            }
            _ => self.param_type_at(params, index),
        }
    }

    /// True if the type of `parameter` comes from its annotation or from checking its default.
    fn is_typed_by_declaration(parameter: &Param) -> bool {
        (parameter.ty.is_some() || parameter.default.is_some())
            && !parameter.flags.contains(Flags::REST)
    }

    /// `getTypeOfSymbol(sig.parameters[index])`
    pub(super) fn type_of_parameter_asked_for(&mut self, sig: SigId, index: usize) -> TypeId {
        if let Some(declared) = self.default_construct_base_sig(sig)
            && let SigData::Decl { file, func, mapper }
            | SigData::Construct {
                file, func, mapper, ..
            } = *self.types().sig(declared)
            && index < self.hir(file)[func].params.len()
        {
            let target = self.instantiated_target(declared);
            let read = Read::Only(index);
            let hir = self.hir(file);
            let only = self.sig_params_of_declaration(hir, file, func, mapper, target, read);
            return only.first().map_or(TypeId::UNRESOLVED, |param| param.ty);
        }
        TypeId::UNRESOLVED
    }

    /// `sig_params` for a caller at a point where tsgo requests the types of the first `count`
    /// parameters (`getTypeAtPosition`). A cycle through one of them is a real cycle, and
    /// `sig_params_of_declaration` would treat it as caused by itself.
    pub(super) fn sig_params_up_to(&mut self, sig: SigId, count: usize) -> List<'p, SigParam> {
        // `getDefaultConstructSignatures` clones the base signature with its parameter symbols.
        if self.recent_sig_params[sig.0 as usize % RECENT_SIGS].0 != sig
            && let Some(declared) = self.default_construct_base_sig(sig)
            && let SigData::Decl { file, func, .. } | SigData::Construct { file, func, .. } =
                *self.types().sig(declared)
            && self.p.sig_params.get_ref(&self.task, &declared).is_none()
        {
            for p in self.hir(file)[func].params.iter().take(count) {
                self.type_of_param(file, p);
            }
        }
        let params = self.sig_params_with_first(sig, count);
        self.note_parameter_types_resolved(sig, &params, count);
        params
    }

    /// The same request for `getParameterCount` and `getEffectiveRestType`, which only resolve the
    /// type of a rest parameter.
    pub(super) fn request_type_of_rest_parameter(&mut self, sig: SigId) {
        if self.recent_sig_params[sig.0 as usize % RECENT_SIGS].0 != sig
            && let Some(declared) = self.default_construct_base_sig(sig)
            && let SigData::Decl { file, func, .. } | SigData::Construct { file, func, .. } =
                *self.types().sig(declared)
            && let Some(rest) = self.hir(file)[func].params.iter().next_back()
            && self.hir(file)[rest].flags.contains(Flags::REST)
            && self.p.sig_params.get_ref(&self.task, &declared).is_none()
        {
            self.type_of_param(file, rest);
        }
    }

    /// `sig_params_up_to` for `assignContextualParameterTypes(.., sig)`: tsgo requests the type at
    /// the position of every parameter of `func` that has no annotation (`tryGetTypeAtPosition`,
    /// `getRestTypeAtPosition`), while `c.currentNode` is `func`.
    pub(super) fn sig_params_assigned_to(
        &mut self,
        sig: SigId,
        file: FileId,
        func: FnId,
    ) -> List<'p, SigParam> {
        if self.recent_sig_params[sig.0 as usize % RECENT_SIGS].0 != sig
            && let Some(declared) = self.default_construct_base_sig(sig)
            && let SigData::Decl {
                file: of,
                func: context,
                ..
            } = *self.types().sig(declared)
            && self.p.sig_params.get_ref(&self.task, &declared).is_none()
        {
            let (hir, declaring) = (self.hir(file), self.hir(of));
            let (own, params) = (hir[func].params, declaring[context].params);
            let rest = params.iter().next_back();
            let rest = rest.filter(|&p| declaring[p].flags.contains(Flags::REST));
            for (i, p) in own.iter().enumerate() {
                if hir[p].ty.is_some() {
                    continue;
                }
                let is_rest = hir[p].flags.contains(Flags::REST) && i + 1 == own.len();
                let end = if is_rest { params.len() } else { 0 };
                for position in i..end.max(i + 1) {
                    if let Some(parameter) = params.iter().nth(position).or(rest) {
                        self.type_of_param(of, parameter);
                    }
                }
            }
        }
        self.sig_params(sig)
    }

    /// The same request for one parameter of a list that `sig_params` couldn't store.
    pub(super) fn request_type_of_parameter(&mut self, parameter: &SigParam) {
        if let Some((file, p)) = parameter.declaration {
            self.type_of_param(file, p);
        }
    }

    /// The same request for one that has a default or a pattern for a name, and no type annotation. Returns the answer.
    #[inline(never)]
    fn request_undeclared_type_of_parameter(
        &mut self,
        sig: SigId,
        parameter: &SigParam,
    ) -> Option<TypeId> {
        let (file, p) = parameter.declaration?;
        let declaration = &self.hir(file)[p];
        let has_default = declaration.default.is_some();
        if !(has_default || parameter.name.is_none()) || declaration.ty.is_some() {
            return None;
        }
        let mapper = match *self.types().sig(sig) {
            SigData::Decl { mapper, .. } | SigData::Construct { mapper, .. } => mapper,
            _ => return None,
        };
        let requested = self.type_of_param(file, p);
        if requested == TypeId::UNRESOLVED {
            return None;
        }
        let declared = match Self::has_default_or_question_token(declaration) {
            true => self.optional(requested),
            false => requested,
        };
        Some(self.instantiate(declared, mapper))
    }

    /// Records that tsgo has assigned `links.resolvedType` of the first `count` of `params`, the
    /// parameters of `sig`. Only recorded for those that `keep_closed_types_of_target` looks up:
    /// `sig` is an instantiation that has type parameters, and its mapper has left no type variable
    /// in a type that's declared with some.
    pub(super) fn note_parameter_types_resolved(
        &mut self,
        sig: SigId,
        params: &[SigParam],
        count: usize,
    ) {
        if self.sig_facts(sig).contains(SigFacts::NO_TYPE_PARAMETERS) {
            return;
        }
        let (file, func, mapper) = match *self.types().sig(sig) {
            SigData::Decl { file, func, mapper }
                if !self.trees_of_any_file(file).hir[func]
                    .type_params
                    .is_empty() =>
            {
                (file, func, mapper)
            }
            SigData::Construct {
                file, func, mapper, ..
            } => (file, func, mapper),
            _ => return,
        };
        if !self.is_instantiating(mapper) || self.sig_type_params(sig).is_empty() {
            return;
        }
        for (i, param) in params.iter().enumerate().take(count) {
            let ty = match param.ty {
                TypeId::UNRESOLVED => self.type_of_parameter_asked_for(sig, i),
                known => known,
            };
            if !self.could_contain_type_variables(ty)
                && let Some((of, declaration)) = param.declaration
                && let declared = self.type_of_param(of, declaration)
                && self.has_type_variables(declared)
            {
                self.resolved_parameter_types.insert((sig, i as u32));
            }
        }
        // The callers also request `getThisTypeOfSignature`.
        if self.hir(file)[func].this_param.is_some()
            && let Some(this_type) = self.sig_this_type(sig)
            && !self.could_contain_type_variables(this_type)
            && let declared = self.type_of_this_parameter(file, func)
            && self.has_type_variables(declared)
        {
            self.resolved_parameter_types.insert((sig, THIS_PARAMETER));
        }
    }

    /// `signature.target`, if that's an instantiation too. In that case `sig` has the type
    /// arguments for a signature whose outer type parameters are instantiated.
    fn instantiated_target(&self, sig: SigId) -> Option<SigId> {
        let target = match *self.types().sig(sig) {
            SigData::Decl { file, func, mapper } => {
                let (mapper, _) = self.steps_of_sig_mapper(file, func, mapper)?;
                SigData::Decl { file, func, mapper }
            }
            SigData::Construct {
                class,
                file,
                func,
                mapper,
            } if mapper != MapperId::IDENTITY => {
                let mapper = self.without_type_arguments_of_class(class, mapper)?;
                if !self.is_instantiating(mapper) {
                    return None;
                }
                SigData::Construct {
                    class,
                    file,
                    func,
                    mapper,
                }
            }
            _ => return None,
        };
        Some(self.types().intern_sig(target))
    }

    /// `stored_params` is the stored result of `sig_params(sig)`.
    fn cached_sig_params(
        &mut self,
        sig: SigId,
        stored_params: &'p [SigParam],
    ) -> List<'p, SigParam> {
        self.recent_sig_params[sig.0 as usize % RECENT_SIGS] = (sig, stored_params);
        List::Permanent(stored_params)
    }

    /// `sig_params_with_first` for a signature that wasn't queried recently.
    fn look_up_sig_params(&mut self, sig: SigId, count: usize) -> List<'p, SigParam> {
        let (file, func, mapper) = match self.types().sig(sig) {
            SigData::WithReturn { sig: inner, .. } => {
                return self.sig_params_with_first(*inner, count);
            }
            SigData::Synth(SynthSig { params, .. }) => return self.cached_sig_params(sig, params),
            // Nothing is cached for these.
            SigData::DefaultConstruct { .. } => {
                return match self.default_construct_base_sig(sig) {
                    Some(base) => self.sig_params_with_first(base, count),
                    None => List::default(),
                };
            }
            SigData::Decl { file, func, mapper }
            | SigData::Construct {
                file, func, mapper, ..
            } => (*file, *func, *mapper),
        };
        if let Some(cached) = self.p.sig_params.get_ref(&self.task, &sig) {
            return self.cached_sig_params(sig, cached);
        }
        self.sig_params_on_cache_miss(sig, count, (file, func, mapper))
    }

    #[inline(never)]
    fn sig_params_on_cache_miss(
        &mut self,
        sig: SigId,
        count: usize,
        (file, func, mapper): (FileId, FnId, MapperId),
    ) -> List<'p, SigParam> {
        let trees = self.trees_of_any_file(file);
        let may_infer = trees.bound.fns[func.idx()].may_infer_parameter_types;
        let (count, is_counted) = match count {
            TO_COUNT if may_infer && self.has_type_to_request(file, func) => (0, true),
            TO_COUNT => (usize::MAX, false),
            _ => (count, false),
        };
        if count != usize::MAX
            && let Some(&(first, partial)) = self.partial_sig_params.get(&sig)
            && count.min(partial.len()) <= first
        {
            return List::Permanent(partial);
        }
        let scope = self.begin_scope();
        let target = self.instantiated_target(sig);
        let cut_around = std::mem::replace(&mut self.cut_parameters, 0);
        let is_requested = may_infer
            && target.is_none()
            && count != usize::MAX
            && (is_counted || self.has_type_to_request(file, func));
        let params = match is_requested {
            true => self.requested_sig_params(file, func, mapper, count),
            false => {
                let read = Read::First(count);
                self.sig_params_of_declaration(&trees.hir, file, func, mapper, target, read)
            }
        };
        let is_cut = std::mem::replace(&mut self.cut_parameters, cut_around) != 0;
        let first = (params.iter()).position(|param| param.ty == TypeId::UNRESOLVED);
        match (self.end_scope_by_counters(scope), first) {
            (Ok(_), Some(first)) if count != usize::MAX && !is_cut => {
                let partial: &'p [SigParam] = params.leak();
                self.partial_sig_params.insert(sig, (first, partial));
                List::Permanent(partial)
            }
            (Ok(stored), _) if !is_cut => {
                // Where such a type is requested it's requested before the list is, and a task that finds the list doesn't
                // request it. So the list waits for the type.
                let waits = may_infer
                    && self.task.writes_immediately()
                    && self.has_undeclared_type(&params);
                let stored = if waits { stored.held_back() } else { stored };
                let cached = (self.p.sig_params).insert_ref(&self.task, sig, params.into(), stored);
                self.cached_sig_params(sig, cached.1)
            }
            _ => List::from(params.to_vec()),
        }
    }

    /// True if a parameter of `func` whose type isn't known has a default or a pattern for a name, and no type annotation, so that
    /// finding its type may find a cycle. Also true if there's a rest parameter, whose type `getParameterCount` requests. False
    /// for an immediately invoked function expression, see `sig_params_of_declaration`. Without a body, only a default counts.
    #[inline(never)]
    fn has_type_to_request(&self, file: FileId, func: FnId) -> bool {
        let hir = self.hir(file);
        let has_body = !matches!(hir[func].body, FnBody::None);
        let is_requested = |p: ParamId| {
            let param = &hir[p];
            let may_need_request = has_body && param.flags.contains(Flags::REST)
                || param.ty.is_none()
                    && (param.default.is_some()
                        || has_body
                            && !matches!(
                                hir[param.pat].kind,
                                PatKind::Ident(_) | PatKind::Missing
                            ));
            may_need_request && (self.p.pat_types.get(&self.task, &(file, param.pat))).is_none()
        };
        (hir[func].params.iter()).any(is_requested)
            && (self.bound(file))
                .get_immediately_invoked_function_expression(hir, func)
                .is_none()
    }

    /// True if `param_type_asked_at` requests the type of one of `params`.
    #[inline]
    pub(super) fn has_undeclared_type(&self, params: &[SigParam]) -> bool {
        (params.iter())
            .any(|param| (param.optional || param.name.is_none()) && self.is_type_undeclared(param))
    }

    /// The same for a caller that has a list of its own.
    #[cold]
    #[inline(never)]
    pub(super) fn requests_each_parameter(&self, params: &[SigParam]) -> bool {
        self.has_undeclared_type(params)
    }

    #[inline(never)]
    fn is_type_undeclared(&self, param: &SigParam) -> bool {
        param.declaration.is_some_and(|(file, p)| {
            let declaration = &self.hir(file)[p];
            declaration.ty.is_none() && (declaration.default.is_some() || param.name.is_none())
        })
    }

    /// True if `links.resolvedType` of the parameter at `index` is nil after it has been requested, so that the next request may
    /// find another type.
    #[cold]
    pub(super) fn is_type_of_parameter_unassigned(
        &self,
        params: &[SigParam],
        index: usize,
    ) -> bool {
        let Some((file, p)) = params.get(index).and_then(|param| param.declaration) else {
            return false;
        };
        let declaration = &self.hir(file)[p];
        if declaration.ty.is_some() || !self.has_undeclared_type(params) {
            return false;
        }
        match params[index].name.is_none() {
            true => !self.is_parameter_symbol_resolved(file, p),
            false => {
                declaration.default.is_some()
                    && (self.p.pat_types.get(&self.task, &(file, declaration.pat))).is_none()
            }
        }
    }

    /// `sig_params_of_declaration` for such a function and a caller that requests the types of the first `count` parameters.
    /// TypeScript requests the type of a parameter where an argument is checked against it, or where `getMinArgumentCount` needs
    /// it. Which cycle is found depends on that.
    #[cold]
    #[inline(never)]
    fn requested_sig_params(
        &mut self,
        file: FileId,
        func: FnId,
        mapper: MapperId,
        count: usize,
    ) -> Vec<SigParam, &'s Arena> {
        let hir = self.hir(file);
        let len = hir[func].params.len();
        let mut out = Vec::with_capacity_in(len, self.arena);
        let is_untyped_in_js = self.is_untyped_signature_in_js_file(file, func);
        let maps_this_only = self.maps_this_only(mapper);
        for i in 0..len {
            let parameter = self
                .requested_parameter(file, func, i, count, is_untyped_in_js)
                .unwrap_or_else(|| {
                    let (mapper, read) = (MapperId::IDENTITY, Read::Only(i));
                    self.sig_params_of_declaration(hir, file, func, mapper, None, read)[0]
                });
            let ty = self.instantiate_parameter(&parameter, mapper, maps_this_only, i < count);
            out.push(SigParam { ty, ..parameter });
        }
        out
    }

    /// Returns the parameter of `func` at `i`, unless nothing has to be requested for its type, or it's known. The type of one at
    /// `count` or later is `UNRESOLVED`, unless it's a rest parameter.
    fn requested_parameter(
        &mut self,
        file: FileId,
        func: FnId,
        i: usize,
        count: usize,
        is_untyped_in_js: bool,
    ) -> Option<SigParam> {
        let hir = self.hir(file);
        let p = self.declaration_of_parameter_symbol(file, func, hir[func].params.at(i));
        let param = &hir[p];
        let rest = Rest::of(param.flags);
        let name = match hir[param.pat].kind {
            PatKind::Ident(name) => name,
            _ => Atom::NONE,
        };
        let has_default = param.default.is_some();
        let is_optional = Self::has_default_or_question_token(param);
        let is_known = (self.p.pat_types.get(&self.task, &(file, param.pat))).is_some();
        if is_known || rest == Rest::No && (param.ty.is_some() || !has_default && !name.is_none()) {
            return None;
        }
        let ty = match rest != Rest::No || i < count {
            true => {
                let declared = self.type_of_param(file, p);
                match is_optional {
                    true => self.optional(declared),
                    false => declared,
                }
            }
            false => {
                if has_default
                    && !matches!(hir[func].body, FnBody::None)
                    && self.task.commits()
                    && !self.task.is_trusted_about_every_cycle()
                    && !self.task.was_discarded()
                {
                    // Nothing requests it, but it may lead into a cycle that an earlier file enters. A task that finds it is
                    // discarded. Without a body nothing checks the default, so only a request reports its errors.
                    let cycles = self.cycles;
                    let early = self.begin_early_parameter();
                    self.type_of_param(file, p);
                    self.end_early_parameter(early);
                    if self.cycles != cycles {
                        self.task.discard();
                    }
                }
                TypeId::UNRESOLVED
            }
        };
        Some(SigParam {
            name,
            ty,
            optional: is_optional || is_untyped_in_js && rest == Rest::No,
            rest,
            declaration: Some((file, p)),
        })
    }

    /// `getSignatureFromDeclaration`: "Include parameter symbol instead of property symbol in the
    /// signature". `param.Symbol()` of a parameter property is the property, so `resolveName` looks
    /// its name up from `param`, in the locals of the constructor `func`. That finds the first
    /// parameter of that name. Returns the declaration of the symbol in the signature.
    #[inline]
    fn declaration_of_parameter_symbol(&self, file: FileId, func: FnId, param: ParamId) -> ParamId {
        let (hir, bound) = (self.hir(file), self.bound(file));
        if hir[param].flags.contains(Flags::PARAMETER_PROPERTY)
            && hir[func].kind == FnKind::Constructor
            && let PatKind::Ident(name) = hir[hir[param].pat].kind
            && let locals = bound.scopes[bound.fns[func.idx()].scope.idx()].locals
            && let Some(resolved) = bound.lookup(locals, name)
            && let resolved = bound.symbol(resolved)
            && let Some(&Decl::Param(pat)) = resolved.decls.get(resolved.value_declaration as usize)
            && let PatParent::Param(declaration) = bound.pat_parent[pat.idx()]
        {
            return declaration;
        }
        param
    }

    /// For `target`, see `instantiated_target`.
    #[inline(never)]
    fn sig_params_of_declaration(
        &mut self,
        hir: &crate::hir::File<'s>,
        file: FileId,
        func: FnId,
        mapper: MapperId,
        target: Option<SigId>,
        read: Read,
    ) -> Vec<SigParam, &'s Arena> {
        let len = hir[func].params.len();
        let capacity = match read {
            Read::First(_) => len,
            Read::Only(_) => 1,
        };
        let mut out = Vec::with_capacity_in(capacity, self.arena);
        if len == 0 {
            return out;
        }
        let cached = self.declared_parameters.get(&(file, func)).copied();
        let (mut actual, mut is_untyped_in_js) = (None, false);
        if cached.is_none() {
            // `getImmediatelyInvokedFunctionExpression`: the argument count of the call of an
            // immediately invoked function expression.
            let call = (self.bound(file)).get_immediately_invoked_function_expression(hir, func);
            actual = call.map(|call| hir[call].args.len());
            // `getMinArgumentCount`: it has no minimum argument count.
            is_untyped_in_js = self.is_untyped_signature_in_js_file(file, func);
        }
        let maps_this_only = self.maps_this_only(mapper);
        // All of them, unless they're cached, or only one is read and there's no target.
        let mut declared: SmallVec<[SigParam; 8]> = SmallVec::new();
        let mut can_cache = cached.is_none();
        for i in 0..len {
            if !read.has(i) && target.is_none() {
                can_cache = false;
                continue;
            }
            let parameter = match cached {
                Some(cached) => cached[i],
                None => {
                    let is_asked = read.asks_for(i);
                    let it =
                        self.declared_parameter(file, func, i, actual, is_untyped_in_js, is_asked);
                    can_cache = can_cache && self.is_declared_parameter_settled(&it);
                    declared.push(it);
                    it
                }
            };
            if read.has(i) {
                let is_asked = read.asks_for(i);
                let ty = self.instantiate_parameter(&parameter, mapper, maps_this_only, is_asked);
                out.push(SigParam { ty, ..parameter });
            }
        }
        if can_cache {
            let mut cached = Vec::with_capacity_in(len, self.arena);
            cached.extend_from_slice(&declared);
            self.declared_parameters.insert((file, func), cached.leak());
        }
        if let Some(target) = target {
            let declared = cached.unwrap_or(&declared);
            self.keep_closed_types_of_target(target, declared, read, &mut out);
        }
        out
    }

    /// True if `declared_parameter` computes nothing and returns `parameter` for the rest of the task. That requires a
    /// name and a type annotation, and that the type is stored and no evaluation in progress will replace it.
    fn is_declared_parameter_settled(&self, parameter: &SigParam) -> bool {
        let Some((file, p)) = parameter.declaration else {
            return false;
        };
        let declaration = &self.hir(file)[p];
        let q = Query::Pat(file, declaration.pat);
        !parameter.name.is_none()
            && declaration.ty.is_some()
            && (self.p.pat_types.get(&self.task, &(file, declaration.pat))).is_some()
            && !self.is_in_flight(q)
    }

    /// `m.MapsThisOnly()`
    pub(super) fn maps_this_only(&self, mapper: MapperId) -> bool {
        matches!(
            self.types().mapping(mapper),
            &[(source, _)] if matches!(self.data(source), TypeData::ThisParam(_))
        )
    }

    /// Returns the parameter of `func` at `i` with its declared type. For `actual` and `is_untyped_in_js`, see
    /// `sig_params_of_declaration`. Unless `is_asked`, the type that an annotation or a default gives is `UNRESOLVED` if it
    /// isn't known.
    fn declared_parameter(
        &mut self,
        file: FileId,
        func: FnId,
        i: usize,
        actual: Option<usize>,
        is_untyped_in_js: bool,
        is_asked: bool,
    ) -> SigParam {
        let hir = self.hir(file);
        let node = hir[func].params.at(i);
        let param = &hir[node];
        let name = match hir[param.pat].kind {
            PatKind::Ident(name) => name,
            _ => Atom::NONE,
        };
        // `paramSymbol.ValueDeclaration`
        let p = self.declaration_of_parameter_symbol(file, func, node);
        let value_declaration = &hir[p];
        // TypeScript resolves a parameter's type when there's an argument to check against it. The
        // one caller of an immediately invoked function expression has `actual` arguments.
        let has_argument = actual.is_some_and(|actual| i < actual);
        let name_of_declaration = (file, value_declaration.pat);
        let is_left_out = !is_asked
            && actual.is_none()
            && Self::is_typed_by_declaration(value_declaration)
            && (self.p.pat_types.get(&self.task, &name_of_declaration)).is_none();
        let early = (!has_argument).then(|| self.begin_early_parameter());
        let declared = match is_left_out {
            true => TypeId::UNRESOLVED,
            false => self.type_of_param(file, p),
        };
        if let Some(early) = early {
            self.end_early_parameter(early);
        }
        // `isOptionalParameter`: it has no other caller, so a parameter that gets no argument
        // is optional.
        let is_omitted = actual.is_some_and(|actual| i >= actual)
            && param.ty.is_none()
            && !param.flags.contains(Flags::REST);
        let is_optional = Self::has_default_or_question_token(param) || is_omitted;
        // `getTypeOfParameter`: for callers, an optional parameter also accepts `undefined`.
        let ty = match !is_left_out
            && (Self::has_default_or_question_token(value_declaration) || is_omitted)
        {
            true => self.optional(declared),
            false => declared,
        };
        let rest = Rest::of(param.flags);
        SigParam {
            name,
            ty,
            optional: is_optional || is_untyped_in_js && rest == Rest::No,
            rest,
            declaration: Some((file, p)),
        }
    }

    fn has_default_or_question_token(param: &crate::hir::Param) -> bool {
        param.flags.contains(Flags::OPTIONAL) || param.default.is_some()
    }

    /// `isThislessVariableLikeDeclaration`: if a mapper `maps_this_only`, `instantiateSymbol` returns the parameter `p`
    /// unchanged, whatever its type is.
    pub(super) fn is_thisless_parameter(&self, file: FileId, p: ParamId) -> bool {
        let hir = self.hir(file);
        match hir[p].ty.is_some() {
            true => super::errors_unused::is_thisless_type(hir, hir[p].ty),
            false => hir[p].default.is_none(),
        }
    }

    /// Returns the type of `declared`, a result of `declared_parameter`, in a signature that has `mapper`.
    /// `UNRESOLVED` if it isn't known and neither `is_asked` nor a rest parameter.
    fn instantiate_parameter(
        &mut self,
        declared: &SigParam,
        mapper: MapperId,
        maps_this_only: bool,
        is_asked: bool,
    ) -> TypeId {
        if maps_this_only
            && let Some((file, p)) = declared.declaration
            && self.is_thisless_parameter(file, p)
        {
            return declared.ty;
        }
        if is_asked || declared.is_rest() {
            return self.instantiate(declared.ty, mapper);
        }
        self.instantiation_if_known(declared.ty, mapper)
            .unwrap_or(TypeId::UNRESOLVED)
    }

    /// True if `could_contain_type_variables(instantiate(ty, mapper))` is known to hold without instantiating. False if
    /// it doesn't hold, or if finding out takes the instantiation or more than `levels` levels of `ty`.
    fn stays_open(&self, ty: TypeId, mapper: MapperId, levels: u32) -> bool {
        let types = self.types();
        match types.instantiation_class(ty) {
            InstantiationClass::Unchanged => return false,
            InstantiationClass::TypeParameter | InstantiationClass::DistributedTypeParameter => {
                return self.could_contain_type_variables(types.mapped_type(mapper, ty));
            }
            InstantiationClass::Other if levels == 0 => return false,
            InstantiationClass::Other => {}
        }
        match self.data(ty) {
            // The instantiation has the instantiated type arguments.
            TypeData::Ref {
                args: TypeArguments::Given(arguments),
                ..
            } => (arguments.iter()).any(|&argument| self.stays_open(argument, mapper, levels - 1)),
            TypeData::Fns { mapper: own, .. } => {
                (types.mapping(*own).iter()).any(|pair| self.stays_open(pair.1, mapper, levels - 1))
            }
            TypeData::Anon {
                origin,
                mapper: own,
            } if !matches!(origin, Origin::Mapped(..)) => {
                (types.mapping(*own).iter()).any(|pair| self.stays_open(pair.1, mapper, levels - 1))
            }
            // Only `any` and `unknown` can remove a type variable or an object type from a union.
            TypeData::Union(members) => {
                let stays_below_the_top = |&member: &TypeId| match types.instantiation_class(member)
                {
                    InstantiationClass::Unchanged => true,
                    InstantiationClass::TypeParameter
                    | InstantiationClass::DistributedTypeParameter => {
                        let actual = types.mapped_type(mapper, member);
                        self.flags(actual) & (tf::ANY | tf::UNKNOWN) == 0
                    }
                    InstantiationClass::Other => types.is_plain_object(member),
                };
                members.iter().all(stays_below_the_top)
                    && (members.iter()).any(|&member| self.stays_open(member, mapper, levels - 1))
            }
            _ => false,
        }
    }

    /// `instantiateSignatureEx` instantiates the parameters of `signature.target`, and `instantiateSymbol` returns one
    /// of them unchanged if its type is resolved (`links.resolvedType != nil`) and can't contain type variables. For
    /// any other it goes back to the declared parameter and combines the mappers, which is what `out` has.
    ///
    /// `hasCorrectArity` comes before `getSignatureInstantiation`, and `getMinArgumentCount` requests the type of a
    /// rest parameter and of the required parameters, from the last one down to one that doesn't accept `void`.
    ///
    /// `declared` has all parameters, from `declared_parameter`. Only the types that decide are instantiated for
    /// `target`.
    fn keep_closed_types_of_target(
        &mut self,
        target: SigId,
        declared: &[SigParam],
        read: Read,
        out: &mut [SigParam],
    ) {
        let (SigData::Decl { mapper, .. } | SigData::Construct { mapper, .. }) =
            *self.types().sig(target)
        else {
            return;
        };
        let maps_this_only = self.maps_this_only(mapper);
        let required = Self::min_args(declared);
        let mut min_count = None;
        for (at, own) in out.iter_mut().enumerate() {
            let i = match read {
                Read::First(_) => at,
                Read::Only(only) => only,
            };
            // Every mapper leaves it unchanged, or this one leaves a type variable in it.
            if self.types().instantiation_class(declared[i].ty) == InstantiationClass::Unchanged
                || self.stays_open(declared[i].ty, mapper, 3)
            {
                continue;
            }
            let mut is_resolved = declared[i].is_rest()
                || (self.resolved_parameter_types).contains(&(target, i as u32));
            if !is_resolved && i < required {
                let min_count = *min_count.get_or_insert_with(|| {
                    let target_params: SmallVec<[SigParam; 8]> = (declared.iter().enumerate())
                        .map(|(index, parameter)| SigParam {
                            ty: match parameter.is_rest() || index + 1 == required {
                                true => self.instantiate_parameter(
                                    parameter,
                                    mapper,
                                    maps_this_only,
                                    true,
                                ),
                                false => TypeId::UNRESOLVED,
                            },
                            ..*parameter
                        })
                        .collect();
                    self.min_argument_count_for(Some(target), &target_params)
                });
                is_resolved = i + 1 >= min_count;
            }
            if !is_resolved {
                continue;
            }
            let is_asked = read.asks_for(i);
            let open = self.instantiate_parameter(&declared[i], mapper, maps_this_only, is_asked);
            if open != own.ty
                && open != TypeId::UNRESOLVED
                && !self.could_contain_type_variables(open)
            {
                own.ty = open;
            }
        }
    }

    /// `getReturnTypeOfSignature`
    #[inline]
    pub fn sig_return(&mut self, sig: SigId) -> TypeId {
        match self.cached_return_type(sig) {
            Some(cached) => cached,
            None => {
                cold_path();
                self.derive_and_cache_return_type(sig)
            }
        }
    }

    pub(super) fn derive_return_type(&mut self, sig: SigId) -> TypeId {
        match *self.types().sig(sig) {
            // `case sig.composite != nil`
            SigData::Synth(&SynthSig {
                ret: TypeId::UNRESOLVED,
                ref of,
                composite,
                ref type_params,
                ..
            }) if of.len() > 1 => self.resolve_return_type(sig, |c| {
                if let Some(as_before) = c.return_type_of_grown_signature(sig) {
                    return as_before;
                }
                let returns: Vec<TypeId> = of.iter().map(|&member| c.sig_return(member)).collect();
                let combined = match composite {
                    CompositeKind::Union => c.union_reduced(&returns),
                    CompositeKind::Intersection => c.intersection(&returns),
                };
                // `sig.mapper`, the `paramMapper` of `combineUnionOrIntersectionMemberSignatures`:
                // the type parameters of each later signature become those of the first. Applied
                // after the union is reduced, so `Promise<A> | PromiseLike<B>` stays two types.
                let mut pairs = Vec::new();
                for &member in of.iter() {
                    let own = c.sig_type_params(member);
                    if !own.is_empty() && !type_params.is_empty() && own[..] != type_params[..] {
                        pairs.extend(own.iter().copied().zip(type_params.iter().copied()));
                    }
                }
                if pairs.is_empty() {
                    combined
                } else {
                    let mapper = c.types().mapper(pairs);
                    c.instantiate(combined, mapper)
                }
            }),
            // `getOptionalCallSignature`: the clone has no `resolvedReturnType`.
            SigData::WithReturn {
                sig: of,
                ret: TypeId::UNRESOLVED,
            } if self.is_optional_call_signature_of(of) => {
                self.resolve_return_type(sig, |c| c.return_type_of_optional_call_signature(of))
            }
            SigData::Synth(&SynthSig { ret, .. }) | SigData::WithReturn { ret, .. } => ret,
            // `case sig.target != nil`
            SigData::Decl { file, func, mapper } if self.is_instantiating(mapper) => self
                .resolve_return_type(sig, |c| {
                    let declared = c.return_type_of_fn(file, func);
                    c.instantiate_result_of_sig(declared, file, func, mapper)
                }),
            SigData::Decl { file, func, mapper } => {
                let declared = self.return_type_of_fn(file, func);
                self.instantiate_result_of_sig(declared, file, func, mapper)
            }
            SigData::Construct { class, mapper, .. }
            | SigData::DefaultConstruct { class, mapper, .. } => {
                let declared = self.declared_type(class);
                self.instantiate(declared, mapper)
            }
        }
    }

    /// The return type of a signature that combines one signature more than another (`grown_signatures`), none with type
    /// parameters, if the one more returns what one of the others returns: the same types are united and reduced.
    fn return_type_of_grown_signature(&mut self, sig: SigId) -> Option<TypeId> {
        let &(so_far, added) = self.grown_signatures.get(&sig)?;
        let so_far = self.p.resolved_return_types.get(&self.task, &so_far)?;
        let added = self.sig_return(added);
        self.parts(so_far).contains(&added).then_some(so_far)
    }

    /// True if `WithReturn { sig: of, ret: UNRESOLVED }` is the clone that
    /// `optional_call_signature` creates, which is always of a call signature. With a construct
    /// signature it's a mixin's signature whose return type was rejected, and it stays unresolved.
    pub(super) fn is_optional_call_signature_of(&self, of: SigId) -> bool {
        matches!(*self.types().sig(of), SigData::Decl { file, func, .. }
        if !matches!(
            self.hir(file)[func].kind,
            FnKind::Constructor | FnKind::ConstructSignature | FnKind::ConstructorType
        ))
    }

    /// `getOptionalCallSignature`: `cloneSignature(sig)`, which has `sig`'s declaration and no
    /// `resolvedReturnType`, so `sig_return` resolves it under its own entry. Only for the declared
    /// signature or an instantiation of it. The clone of any other signature gets its return type
    /// from `sig.target`, as `sig` does.
    pub(super) fn optional_call_signature(&self, sig: SigId) -> SigId {
        if let SigData::Decl { file, func, mapper } = *self.types().sig(sig)
            && self.is_of_declared_signature(file, func, mapper)
        {
            return self.types().intern_sig(SigData::WithReturn {
                sig,
                ret: TypeId::UNRESOLVED,
            });
        }
        sig
    }

    /// True if the signature of `func` that has `mapper` is the declared one (`sig.target == nil`)
    /// or an instantiation of it, that is, no outer type parameter is mapped to another type.
    fn is_of_declared_signature(&self, file: FileId, func: FnId, mapper: MapperId) -> bool {
        let own = self.hir(file)[func].type_params;
        let mapping = self.types().mapping(mapper);
        (mapping.iter()).all(|&(from, to)| from == to || self.is_declared_among(from, file, own))
    }

    /// `getReturnTypeOfSignature` between `pushTypeResolution` and `popTypeResolution`, for the
    /// clone of `of` that `getOptionalCallSignature` creates.
    fn return_type_of_optional_call_signature(&mut self, of: SigId) -> TypeId {
        if let SigData::Decl { file, func, mapper } = *self.types().sig(of)
            && self.is_of_declared_signature(file, func, mapper)
        {
            let declared = if self.is_instantiating(mapper) {
                // `instantiateSignatureEx` of a candidate: `sig.target` is the clone of the
                // declared signature.
                let target = self.sig_of_fn(file, func);
                let target = self.optional_call_signature(target);
                self.sig_return(target)
            } else {
                // `getReturnTypeFromAnnotation`, else `getReturnTypeFromBody` once more. The
                // declared signature, which may be in progress further down the stack, isn't
                // entered.
                self.return_type_of_fn_uncached(file, func, CheckMode::empty())
            };
            return self.instantiate_result_of_sig(declared, file, func, mapper);
        }
        // The clone has `sig.target` and `sig.composite` of the original.
        self.sig_return(of)
    }

    /// `getReturnTypeOfSignature` for a signature that isn't the declared signature of a
    /// declaration: `sig.resolvedReturnType`, or the result of `resolve` between
    /// `pushTypeResolution` and `popTypeResolution`.
    fn resolve_return_type(
        &mut self,
        sig: SigId,
        resolve: impl FnOnce(&mut Self) -> TypeId,
    ) -> TypeId {
        if let Some(resolved) = self.resolved_return_type(sig) {
            return resolved;
        }
        match self.resolve_return_type_once(sig, resolve) {
            Ok((ty, left)) => self.assign_return_type(sig, ty, left),
            Err(circular) => self.assign_circular_return_type(sig, circular),
        }
    }

    /// `assign_return_type` for the `Err` of `resolve_return_type_once`. Only `popTypeResolution` ends in `any`, which is
    /// assigned. Nothing is assigned where `pushTypeResolution` fails.
    fn assign_circular_return_type(&mut self, sig: SigId, circular: TypeId) -> TypeId {
        if circular != TypeId::ANY {
            return circular;
        }
        let stored = self.cycle_result();
        // `sig.resolvedReturnType` is assigned only if it's nil.
        let assigned = self.signature_return_types_assigned_within.remove(&sig);
        let ty = assigned.unwrap_or(circular);
        (self.p.resolved_return_types).insert(&self.task, sig, ty, stored)
    }

    /// `sig.resolvedReturnType`
    fn resolved_return_type(&mut self, sig: SigId) -> Option<TypeId> {
        if let Some(resolved) = self.p.resolved_return_types.get(&self.task, &sig) {
            return Some(resolved);
        }
        let raw = self.provisional(Query::ReturnOfSignature(sig))?;
        Some(TypeId(raw as u32))
    }

    /// `if sig.resolvedReturnType == nil { sig.resolvedReturnType = t }`. Returns `sig.resolvedReturnType`. `left` is
    /// what `leave` returned.
    fn assign_return_type(&mut self, sig: SigId, ty: TypeId, left: Result<Stored, Open>) -> TypeId {
        if let Some(resolved) = self.p.resolved_return_types.get(&self.task, &sig) {
            return resolved;
        }
        match left {
            Ok(stored) => {
                self.p
                    .resolved_return_types
                    .insert(&self.task, sig, ty, stored);
            }
            Err(open) => {
                // As `note_return_type_assigned_within` does.
                if ty != TypeId::UNRESOLVED
                    && self.is_in_flight(Query::ReturnOfSignature(sig))
                    && self.stored_in_cycle().is_some()
                {
                    (self.signature_return_types_assigned_within)
                        .entry(sig)
                        .or_insert(ty);
                }
                self.cache_provisionally(Query::ReturnOfSignature(sig), u64::from(ty.0), open);
            }
        }
        ty
    }

    /// `getReturnTypeOfSignature` for the instantiation `sig` of the signature of `func` that
    /// `createSignatureInstantiation` made for one call. Here `sig` is also the signature that
    /// `getSignatureInstantiation` returns for the same type arguments, and its `resolvedReturnType` isn't this one's.
    pub(super) fn return_type_of_own_instantiation(
        &mut self,
        sig: SigId,
        (file, func, mapper): (FileId, FnId, MapperId),
    ) -> TypeId {
        let resolved = self.resolve_return_type_once(sig, |c| {
            let declared = c.return_type_of_fn(file, func);
            c.instantiate_result_of_sig(declared, file, func, mapper)
        });
        match resolved {
            Ok((ty, _)) => ty,
            Err(circular) => circular,
        }
    }

    /// The result of `resolve` between `pushTypeResolution` and `popTypeResolution`, and what `leave` returned. `Err` if
    /// either of the two found a cycle, with the type that `getReturnTypeOfSignature` returns then.
    fn resolve_return_type_once(
        &mut self,
        sig: SigId,
        resolve: impl FnOnce(&mut Self) -> TypeId,
    ) -> Result<(TypeId, Result<Stored, Open>), TypeId> {
        self.push_return_type_resolution(sig)?;
        let ty = resolve(self);
        self.pop_return_type_resolution(sig, ty)
    }

    fn push_return_type_resolution(&mut self, sig: SigId) -> Result<(), TypeId> {
        if self.enter(Query::ReturnOfSignature(sig)) {
            Ok(())
        } else if self.found_cycle {
            Err(TypeId::ERROR)
        } else {
            Err(TypeId::UNRESOLVED)
        }
    }

    fn pop_return_type_resolution(
        &mut self,
        sig: SigId,
        ty: TypeId,
    ) -> Result<(TypeId, Result<Stored, Open>), TypeId> {
        let left = self.leave(Query::ReturnOfSignature(sig));
        if !self.left_a_cycle {
            return Ok((ty, left));
        }
        if let Some((file, func, _)) = self.sig_decl(self.types().sig_origin(sig)) {
            self.report_circular_return_type(Some(Query::ReturnOfSignature(sig)), file, func);
        }
        Err(TypeId::ANY)
    }

    /// True if `mapper` maps any type parameter to another type. A declared type or signature has
    /// no mapper in tsgo. Here it has a mapper of identity pairs.
    pub(super) fn is_instantiating(&self, mapper: MapperId) -> bool {
        self.types()
            .mapping(mapper)
            .iter()
            .any(|pair| pair.0 != pair.1)
    }

    /// `getThisTypeOfSignature`
    pub fn sig_this_type(&mut self, sig: SigId) -> Option<TypeId> {
        Some(self.sig_this_parameter(sig)?.0)
    }

    /// `signature.thisParameter`: its type and the signature that declares it. A context-sensitive
    /// function without a `this` parameter takes its contextual signature's
    /// (`assignContextualParameterTypes`: `createSymbolWithType(context.thisParameter, nil)`).
    #[inline]
    pub(super) fn sig_this_parameter(&mut self, sig: SigId) -> Option<(TypeId, SigId)> {
        if self.sig_facts(sig).contains(SigFacts::NO_THIS_PARAMETER) {
            return None;
        }
        self.possible_sig_this_parameter(sig)
    }

    /// `sig_this_parameter` for a signature that may have one.
    fn possible_sig_this_parameter(&mut self, sig: SigId) -> Option<(TypeId, SigId)> {
        let (file, func, mapper) = match *self.types().sig(sig) {
            SigData::WithReturn { sig: inner, .. } => {
                cold_path();
                return self.sig_this_parameter(inner);
            }
            SigData::Synth(&SynthSig { this, .. }) => return Some((this?, sig)),
            SigData::Decl { file, func, mapper } => (file, func, mapper),
            _ => return None,
        };
        let trees = self.trees_of_any_file(file);
        let declaration = &trees.hir[func];
        if declaration.this_param.is_some() {
            let this_parameter = declaration.this_param;
            let declared = self.type_of_this_parameter(file, func);
            if self.maps_this_only(mapper) && self.is_thisless_parameter(file, this_parameter) {
                return Some((declared, sig));
            }
            let ty = self.instantiate(declared, mapper);
            // `instantiateSymbol(sig.thisParameter, m)`, as for the parameters.
            if let Some(target) = self.instantiated_target(sig)
                && let Some(open) = self.sig_this_type(target)
                && open != ty
                && !self.could_contain_type_variables(open)
                && (self.resolved_parameter_types).contains(&(target, THIS_PARAMETER))
            {
                return Some((open, sig));
            }
            return Some((ty, sig));
        }
        // `getSignatureFromDeclaration`: "If only one accessor includes a this-type annotation, the
        // other behaves as if it had the same type annotation"
        let other_kind = match declaration.kind {
            FnKind::Getter => {
                cold_path();
                Some(FnKind::Setter)
            }
            FnKind::Setter => {
                cold_path();
                Some(FnKind::Getter)
            }
            _ => None,
        };
        if let Some(other_kind) = other_kind
            && let Some((of, other)) = self.sibling_accessor(file, func, other_kind)
            && self.hir(of)[other].accessor_this_parameter().is_some()
        {
            let declared = self.type_of_this_parameter(of, other);
            let declared_by = self.sig_of_fn(of, other);
            return Some((self.instantiate(declared, mapper), declared_by));
        }
        let takes_one_from_context = match trees.bound.fns[func.idx()].owner {
            crate::bind::FnOwner::Expr(owner) => self.is_context_sensitive(file, owner),
            _ => false,
        };
        // After type argument inference the contextual signature can be the function's own signature, or combine it
        // with others. `assignContextualParameterTypes` hasn't assigned its `thisParameter` yet.
        if !takes_one_from_context
            || self.is_stack_low()
            || self.this_parameters_in_progress.contains(&(file, func))
        {
            return None;
        }
        self.this_parameters_in_progress.push((file, func));
        let contextual = self.adopted_signature(file, func);
        let this = contextual.and_then(|contextual| self.sig_this_parameter(contextual));
        self.this_parameters_in_progress.pop();
        let (this, declared_by) = this?;
        Some((self.instantiate(this, mapper), declared_by))
    }

    /// `getTypePredicateOfSignature`
    #[inline]
    pub fn sig_predicate(&mut self, sig: SigId) -> Option<Predicate> {
        if self.sig_facts(sig).contains(SigFacts::NO_TYPE_PREDICATE) {
            return None;
        }
        match self.cached_type_predicate(sig) {
            Some(cached) => cached,
            None => self.derive_and_cache_type_predicate(sig),
        }
    }

    pub(super) fn derive_type_predicate(&mut self, sig: SigId) -> Option<Predicate> {
        let (file, func, mapper) = match *self.types().sig(sig) {
            SigData::WithReturn { sig: inner, .. } => return self.sig_predicate(inner),
            SigData::Synth(&SynthSig {
                ref of, composite, ..
            }) => {
                return match of[..] {
                    [] => None,
                    // `cloneSignature`, `instantiateSignatureEx`: the declaration, the target and
                    // the mapper are those of the signature it was made from.
                    [only] => self.sig_predicate(only),
                    _ => self.union_or_intersection_type_predicate(of, composite),
                };
            }
            SigData::Decl { file, func, mapper } => (file, func, mapper),
            _ => return None,
        };
        let hir = &self.trees_of_any_file(file).hir;
        let f = &hir[func];
        if f.ret.is_none() {
            return self.inferred_predicate(file, func).map(|mut p| {
                p.ty =
                    p.ty.map(|t| self.instantiate_result_of_sig(t, file, func, mapper));
                p
            });
        }
        let TypeNodeKind::Predicate { param, ty, asserts } = hir[f.ret].kind else {
            return None;
        };
        // `IsTypePredicateNode(typeNode)`: a `ParenthesizedType`, which has no node, isn't one. The
        // type of a `@returns` tag comes before the function.
        if (self.parenthesized_types_around(file, f.ret, 0))
            .next()
            .is_some()
        {
            return None;
        }
        let (index, name) = if param == known::this {
            (None, known::empty)
        } else {
            let is_named =
                |p: ParamId| matches!(hir[hir[p].pat].kind, PatKind::Ident(n) if n == param);
            let index = f.params.iter().position(is_named);
            (Some(index.unwrap_or(Predicate::NO_PARAMETER)), param)
        };
        let ty = if ty.is_some() {
            let declared = self.type_from_node(file, ty);
            Some(self.instantiate_result_of_sig(declared, file, func, mapper))
        } else {
            None
        };
        Some(Predicate {
            param: index,
            name,
            ty,
            asserts,
        })
    }

    /// `getUnionOrIntersectionTypePredicate`
    fn union_or_intersection_type_predicate(
        &mut self,
        sigs: &[SigId],
        composite: CompositeKind,
    ) -> Option<Predicate> {
        let mut last: Option<Predicate> = None;
        let mut types = Vec::with_capacity(sigs.len());
        for &sig in sigs {
            match self.sig_predicate(sig) {
                // All predicates must have the same target, and assertion predicates aren't
                // combined.
                Some(predicate) => {
                    let differs = last.is_some_and(|last| last.param != predicate.param);
                    if predicate.asserts || differs {
                        return None;
                    }
                    types.push(predicate.ty?);
                    last = Some(predicate);
                }
                // In a union, a signature that returns `false` is skipped.
                None => {
                    if composite == CompositeKind::Intersection
                        || !matches!(self.sig_return(sig), TypeId::FALSE | TypeId::FRESH_FALSE)
                    {
                        return None;
                    }
                }
            }
        }
        let last = last?;
        let ty = match composite {
            CompositeKind::Union => self.union(&types),
            CompositeKind::Intersection => self.intersection(&types),
        };
        Some(Predicate {
            ty: Some(ty),
            ..last
        })
    }

    pub fn min_args(params: &[SigParam]) -> usize {
        params
            .iter()
            .rposition(|p| !p.optional && p.rest != Rest::MayBeEmpty)
            .map_or(0, |i| i + 1)
    }

    /// `getTypeOfParameter`, and `getTypeOfSymbol` of a rest parameter. `sig_params` has computed
    /// the type, but hasn't requested the type of a symbol that `is_resolved_on_request`.
    #[inline]
    pub(super) fn get_type_of_parameter(&mut self, parameter: &SigParam) -> TypeId {
        if parameter.name.is_none()
            && let Some((file, p)) = parameter.declaration
        {
            cold_path();
            self.resolve_parameter_symbol_on_request(file, p);
        }
        parameter.ty
    }

    /// `tryGetTypeAtPosition`: the parameter type for the argument at `index`, indexing into the
    /// rest parameter if `index` reaches it.
    #[inline]
    pub fn param_type_at(&mut self, params: &[SigParam], index: usize) -> Option<TypeId> {
        match params.get(index) {
            Some(param) if !param.is_rest() && !param.name.is_none() => Some(param.ty),
            _ => self.param_type_at_slow(params, index),
        }
    }

    fn param_type_at_slow(&mut self, params: &[SigParam], index: usize) -> Option<TypeId> {
        let last = params.last()?;
        if index < params.len() - usize::from(last.is_rest()) {
            return Some(self.get_type_of_parameter(&params[index]));
        }
        if !last.is_rest() {
            return None;
        }
        let rest = self.get_type_of_parameter(last);
        let offset = index - (params.len() - 1);
        // There's no parameter past the end of a tuple of fixed length.
        if let TypeData::Tuple { flags, .. } = self.data(rest)
            && offset >= flags.len()
            && !flags
                .iter()
                .any(|f| f.intersects(ElemFlags::REST | ElemFlags::VARIADIC))
        {
            return None;
        }
        Some(self.rest_element_type(rest, offset))
    }

    /// `getIndexedAccessType(rest, getNumberLiteralType(offset))` for the type `rest` of a rest
    /// parameter. FOR SPEED: an array or a tuple isn't searched for a property named `offset`,
    /// unless an array can have one that isn't an element.
    pub fn rest_element_type(&mut self, rest: TypeId, offset: usize) -> TypeId {
        let has_elements_only = !self.files().arrays_have_numeric_members;
        if has_elements_only && let Some(element) = self.array_element(rest) {
            return element;
        }
        match self.data(rest) {
            TypeData::Tuple { flags, .. } if has_elements_only => {
                let elems = self.type_arguments(rest);
                if let Some(&e) = elems.get(offset)
                    && !flags[..=offset]
                        .iter()
                        .any(|f| f.intersects(ElemFlags::REST | ElemFlags::VARIADIC))
                {
                    return if flags[offset].contains(ElemFlags::OPTIONAL) {
                        self.optional_property(e)
                    } else {
                        e
                    };
                }
                match flags
                    .iter()
                    .position(|f| f.intersects(ElemFlags::REST | ElemFlags::VARIADIC))
                {
                    Some(first) => {
                        // `shouldDeferIndexedAccessType`: in a tuple with a variadic `...T`, only
                        // indexes within the fixed elements at either end can be resolved.
                        let fixed_at_end = flags
                            .iter()
                            .rev()
                            .take_while(|f| !f.intersects(ElemFlags::REST | ElemFlags::VARIADIC))
                            .count();
                        if flags.iter().any(|f| f.contains(ElemFlags::VARIADIC))
                            && offset >= first + fixed_at_end
                        {
                            let index = self.number_literal(offset as f64, false);
                            return self.indexed_access(rest, index);
                        }
                        // `getRestTypeOfTupleType`: from the first variable-length element on, the
                        // type is the union of the remaining elements.
                        self.tuple_element_union(&elems[first..], &flags[first..])
                    }
                    None => TypeId::UNRESOLVED,
                }
            }
            _ if self.is_any(rest) => rest,
            _ => {
                let index = self.number_literal(offset as f64, false);
                self.indexed_access(rest, index)
            }
        }
    }
}

/// The type references without type arguments and the type queries in `node`, in source order.
fn collect_names_of_types(hir: &hir::File, node: Node, out: &mut Vec<TypeNodeId>) {
    if let NodeData::Type(t) = hir.data(node) {
        match hir[t].kind {
            TypeNodeKind::Ref { args, .. } if args.is_empty() => {
                out.push(t);
                return;
            }
            TypeNodeKind::Typeof { .. } => out.push(t),
            _ => {}
        }
    }
    hir.for_each_child(node, &mut |child| {
        collect_names_of_types(hir, child, out);
        false
    });
}
