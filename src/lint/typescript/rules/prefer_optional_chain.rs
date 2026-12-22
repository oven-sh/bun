use bun_lint::prelude::*;
use bun_lint::types::tsutils::{intersection_constituents, union_constituents};
use bun_lint::types::utils::{
    get_constrained_type_at_location, get_type_flags, is_possibly_falsy, is_type_flag_set,
};
use bun_lint::types::{Literal as LiteralValue, Type, TypeFlags};
use bun_lint::utils::eslint_utils::{HasSideEffectOptions, has_side_effect};
use bun_lint::utils::ts_scope::is_reference_to_global_function;
use bun_lint::utils::ts_utils::{
    FixOrSuggest, OperatorPrecedence, for_each_child_estree, get_operator_precedence,
    get_operator_precedence_for_node, is_only_tested, ts_operator_kind, ts_syntax_kind,
};
use smallvec::{SmallVec, smallvec};

/// Enforce using concise optional chain expressions instead of chained logical ands, negated logical ors, or empty
/// objects.
pub struct PreferOptionalChain {
    allow_potentially_unsafe_fixes_that_modify_the_return_type_i_know_what_im_doing: bool,
    /// The type flags a "loose boolean" operand may have, from `checkAny`, `checkBigInt`, `checkBoolean`,
    /// `checkNumber`, `checkString` and `checkUnknown`.
    allowed_flags: TypeFlags,
    require_nullish: bool,
}

const OPTIONAL_CHAIN_SUGGEST: &Message =
    &Message::new("optionalChainSuggest", "Change to an optional chain.");
const PREFER_OPTIONAL_CHAIN: &Message = &Message::new(
    "preferOptionalChain",
    "Prefer using an optional chain expression instead, as it's more concise and easier to read.",
);

const NULLISH_FLAGS: TypeFlags = TypeFlags::NULL.union(TypeFlags::UNDEFINED);
const MAYBE_UNDEFINED_FLAGS: TypeFlags = TypeFlags::ANY
    .union(TypeFlags::UNKNOWN)
    .union(TypeFlags::INSTANTIABLE_NON_PRIMITIVE)
    .union(TypeFlags::UNDEFINED)
    .union(TypeFlags::VOID);

// ───────────────────────────── compareNodes.ts ─────────────────────────────

#[derive(Copy, Clone, PartialEq, Eq)]
enum NodeComparisonResult {
    /// The two nodes are comparably the same.
    Equal,
    /// The left node is a subset of the right node.
    Subset,
    /// The left node is not the same or is a superset of the right node.
    Invalid,
}
use NodeComparisonResult::{Equal, Invalid, Subset};

/// An ESTree expression. ESTree has two nodes for the root of an optional chain.
#[derive(Copy, Clone)]
enum Compared<'a> {
    /// The `ChainExpression` around the expression.
    Chain(Expr<'a>),
    /// The expression itself. For the root of a chain, that's the node inside the `ChainExpression`.
    Expr(Expr<'a>),
}

/// ESTree's `node.type`, as far as a comparison distinguishes them.
#[derive(Copy, Clone, PartialEq, Eq)]
enum EsType {
    /// A type that creates a new value or changes one each time it's evaluated. Comparing it with anything is
    /// `Invalid`.
    Incomparable,
    As,
    Await,
    Binary,
    Call,
    Chain,
    Conditional,
    Identifier,
    Import,
    Instantiation,
    Literal,
    Logical,
    Member,
    MetaProperty,
    NonNull,
    PrivateIdentifier,
    Satisfies,
    Sequence,
    Spread,
    Super,
    TaggedTemplate,
    Template,
    This,
    TypeAssertion,
    Unary,
}

impl<'a> Compared<'a> {
    /// `e` as its parent's child.
    fn of(e: Expr<'a>) -> Self {
        Self::in_cast(e.with_jsdoc_cast())
    }

    /// `e` as the child of an `As`, an `AsConst` or a `Satisfies`, which can be a JSDoc cast.
    fn in_cast(e: Expr<'a>) -> Self {
        match e.is_chain_root() {
            true => Compared::Chain(e),
            false => Compared::Expr(e),
        }
    }

    fn expr(self) -> Expr<'a> {
        match self {
            Compared::Chain(e) | Compared::Expr(e) => e,
        }
    }

    fn es_type(self) -> EsType {
        let e = match self {
            Compared::Chain(_) => return EsType::Chain,
            Compared::Expr(e) => e,
        };
        match e.kind() {
            ExprKind::Missing
            | ExprKind::Array(_)
            | ExprKind::Object(_)
            | ExprKind::Fn(_)
            | ExprKind::Class(_)
            | ExprKind::New(_)
            | ExprKind::Assign { .. }
            | ExprKind::Yield { .. }
            | ExprKind::Jsx(_)
            | ExprKind::Unary {
                op: UnOp::PreInc | UnOp::PreDec | UnOp::PostInc | UnOp::PostDec,
                ..
            } => EsType::Incomparable,
            ExprKind::Ident(_) => EsType::Identifier,
            ExprKind::PrivateIdentifier(_) => EsType::PrivateIdentifier,
            ExprKind::This => EsType::This,
            ExprKind::Super => EsType::Super,
            ExprKind::Null
            | ExprKind::True
            | ExprKind::False
            | ExprKind::Number(_)
            | ExprKind::String(_)
            | ExprKind::BigInt(_)
            | ExprKind::Regex(_) => EsType::Literal,
            ExprKind::Template(_) => EsType::Template,
            ExprKind::TaggedTemplate(_) => EsType::TaggedTemplate,
            ExprKind::Dot { .. } | ExprKind::Index { .. } => EsType::Member,
            ExprKind::Call(_) => EsType::Call,
            ExprKind::Unary { .. } => EsType::Unary,
            ExprKind::Binary {
                op: BinOp::And | BinOp::Or | BinOp::Nullish,
                ..
            } => EsType::Logical,
            ExprKind::Binary { op: BinOp::Comma, .. } => EsType::Sequence,
            ExprKind::Binary { .. } => EsType::Binary,
            ExprKind::Cond { .. } => EsType::Conditional,
            ExprKind::Spread(_) => EsType::Spread,
            ExprKind::Await(_) => EsType::Await,
            ExprKind::As { .. } | ExprKind::AsConst(_) => match e.is_angle_bracket_assertion() {
                true => EsType::TypeAssertion,
                false => EsType::As,
            },
            ExprKind::Satisfies { .. } => EsType::Satisfies,
            ExprKind::NonNull(_) => EsType::NonNull,
            ExprKind::Instantiation { .. } => EsType::Instantiation,
            ExprKind::ImportCall { .. } => EsType::Import,
            ExprKind::ImportMeta | ExprKind::NewTarget => EsType::MetaProperty,
        }
    }

    /// The `expression` of a `TSNonNullExpression`.
    fn non_null_operand(self) -> Option<Self> {
        match self {
            Compared::Expr(e) => match e.kind() {
                ExprKind::NonNull(operand) => Some(Compared::of(operand)),
                _ => None,
            },
            Compared::Chain(_) => None,
        }
    }
}

/// `isValidChainExpressionToLookThrough` for the `ChainExpression` around `e`. False for `(a?.b).c` and `(a?.b)()`,
/// where the parentheses change the meaning.
fn is_valid_chain_expression_to_look_through(e: Expr) -> bool {
    let Node::Expr(parent) = e.parent() else {
        return true;
    };
    match parent.kind() {
        ExprKind::Dot { obj, .. } | ExprKind::Index { obj, .. } => obj != e,
        ExprKind::Call(call) => call.callee() != e,
        _ => true,
    }
}

#[derive(Copy, Clone)]
enum Property<'a> {
    Name(Ident<'a>),
    Computed(Expr<'a>),
}

/// The `object` and `property` of a `MemberExpression`.
fn as_member_expression(e: Expr<'_>) -> Option<(Expr<'_>, Property<'_>)> {
    match e.kind() {
        ExprKind::Dot { obj, name, .. } => Some((obj, Property::Name(name))),
        ExprKind::Index { obj, index, .. } => Some((obj, Property::Computed(index))),
        _ => None,
    }
}

fn is_private_identifier(property: Property) -> bool {
    matches!(property, Property::Name(name) if name.bytes().starts_with(b"#"))
}

/// `compareArrays`
fn all_equal<T: Copy>(
    mut a: impl Iterator<Item = T>,
    mut b: impl Iterator<Item = T>,
    mut is_equal: impl FnMut(T, T) -> bool,
) -> bool {
    loop {
        match (a.next(), b.next()) {
            (None, None) => return true,
            (Some(a), Some(b)) if is_equal(a, b) => {}
            _ => return false,
        }
    }
}

fn compare_entity_names<'a>(a: EntityName<'a>, b: EntityName<'a>) -> bool {
    a.len() == b.len() && a.parts().zip(b.parts()).all(|(a, b)| a.name() == b.name())
}

/// Compares the `exprName` of two `TSTypeQuery` nodes.
fn compare_type_query_names<'a>(mut a: Expr<'a>, mut b: Expr<'a>) -> bool {
    loop {
        match (a.kind(), b.kind()) {
            (ExprKind::Ident(a), ExprKind::Ident(b)) => return a == b,
            (ExprKind::This, ExprKind::This) => return true,
            (
                ExprKind::Dot {
                    obj: left_a,
                    name: right_a,
                    ..
                },
                ExprKind::Dot {
                    obj: left_b,
                    name: right_b,
                    ..
                },
            ) if right_a.name() == right_b.name() => (a, b) = (left_a, left_b),
            _ => return false,
        }
    }
}

/// Returns whether a number in a type has a `-`, which makes it a `UnaryExpression`, and its `raw`.
fn signed_literal(ty: TypeNode<'_>) -> (bool, &[u8]) {
    let text = ty.text();
    match text.strip_prefix(b"-") {
        Some(raw) => (true, raw.trim_ascii_start()),
        None => (false, text),
    }
}

/// The `typeAnnotation` of a `TSTypeOperator`. It's `None` for `unique symbol`, whose `symbol` isn't a node here.
fn as_type_operator(ty: TypeNode<'_>) -> Option<Option<TypeNode<'_>>> {
    match ty.kind() {
        TypeKind::Keyof(operand) | TypeKind::Readonly(operand) => Some(Some(operand)),
        TypeKind::UniqueSymbol => Some(None),
        _ => None,
    }
}

/// Counts `node`'s member accesses and calls, down to the expression the first one is applied to.
fn chain_length(node: Compared) -> u32 {
    let (mut e, mut length) = (node.expr(), 0);
    loop {
        e = match e.kind() {
            ExprKind::Dot { obj, .. } | ExprKind::Index { obj, .. } => obj.with_jsdoc_cast(),
            ExprKind::Call(call) => call.callee().with_jsdoc_cast(),
            ExprKind::NonNull(operand) => {
                e = operand;
                continue;
            }
            _ => return length,
        };
        length += 1;
    }
}

/// `compareNodes`
pub struct Comparer {
    stack: bun_core::StackCheck,
}

impl Comparer {
    /// Returns whether `a` is equal to or a subset of `b`.
    ///
    /// Upstream compares `a` with every prefix of the chain `b`, and recursively compares their prefixes. Equal chains
    /// have the same [length](chain_length), and a subset is never longer than its superset. So the lengths tell which
    /// comparisons can succeed: one per link of `b`, which this does in a loop.
    fn compare_nodes<'a>(&self, mut a: Compared<'a>, mut b: Compared<'a>) -> NodeComparisonResult {
        if !self.stack.is_safe_to_recurse() {
            return Invalid;
        }
        let (mut length_a, mut length_b) = (chain_length(a), chain_length(b));
        // True once links have been removed from `b`. Then `a` is a subset of the whole `b` if it matches the rest at
        // all.
        let mut is_shortened = false;
        // If `must_be_equal`, the rest of `a` and `b` has to be equal. If it is, the result is `if_equal`, which is how
        // the links already removed from both compare.
        let (mut must_be_equal, mut if_equal) = (false, Equal);
        loop {
            if length_a > length_b || must_be_equal && length_a != length_b {
                return Invalid;
            }
            let (type_a, type_b) = (a.es_type(), b.es_type());
            if type_a == EsType::Incomparable || type_b == EsType::Incomparable {
                return Invalid;
            }

            if type_a != type_b {
                if let Compared::Chain(e) = a
                    && is_valid_chain_expression_to_look_through(e)
                {
                    a = Compared::Expr(e);
                    continue;
                }
                if let Compared::Chain(e) = b
                    && is_valid_chain_expression_to_look_through(e)
                {
                    b = Compared::Expr(e);
                    continue;
                }
                if let Some(expression) = a.non_null_operand() {
                    a = expression;
                    continue;
                }
                if let Some(expression) = b.non_null_operand() {
                    b = expression;
                    continue;
                }
                // tsgolint's `isNodePrefixOf`: `(a as T) && (a as T).b`
                let is_assertion_for_tsgolint = matches!(type_a, EsType::As | EsType::TypeAssertion)
                    && a.expr().file().language().is_oxlint();
                if must_be_equal
                    || !(is_assertion_for_tsgolint
                        || matches!(
                            type_a,
                            EsType::Call | EsType::Identifier | EsType::Member | EsType::MetaProperty
                        ))
                {
                    return Invalid;
                }
                let Compared::Expr(longer) = b else {
                    return Invalid;
                };
                let shorter = match (as_member_expression(longer), longer.kind()) {
                    (Some((_, property)), _) if is_private_identifier(property) => return Invalid,
                    (Some((object, _)), _) => object,
                    (None, ExprKind::Call(call)) => call.callee(),
                    _ => return Invalid,
                };
                (b, length_b, is_shortened) = (Compared::of(shorter), length_b.saturating_sub(1), true);
                continue;
            }

            let (node_a, node_b) = match (a, b) {
                (Compared::Chain(_), Compared::Chain(e)) => {
                    b = Compared::Expr(e);
                    continue;
                }
                (Compared::Expr(node_a), Compared::Expr(node_b)) => (node_a, node_b),
                _ => return Invalid,
            };
            match (node_a.kind(), node_b.kind()) {
                (ExprKind::Call(call_a), ExprKind::Call(call_b)) => {
                    // `foo() && foo()(bar)`
                    if length_a < length_b {
                        (b, length_b, is_shortened) = (Compared::of(call_b.callee()), length_b - 1, true);
                        continue;
                    }
                    if !self.compare_arrays(call_a.args(), call_b.args())
                        || !self.compare_type_lists(call_a.type_args(), call_b.type_args())
                    {
                        return Invalid;
                    }
                    (a, b) = (Compared::of(call_a.callee()), Compared::of(call_b.callee()));
                }
                (ExprKind::Dot { .. } | ExprKind::Index { .. }, ExprKind::Dot { .. } | ExprKind::Index { .. }) => {
                    let (Some((object_a, property_a)), Some((object_b, property_b))) =
                        (as_member_expression(node_a), as_member_expression(node_b))
                    else {
                        return Invalid;
                    };
                    if is_private_identifier(property_b) {
                        return Invalid;
                    }
                    // `foo.bar && foo.bar.baz`
                    if length_a < length_b {
                        (b, length_b, is_shortened) = (Compared::of(object_b), length_b - 1, true);
                        continue;
                    }
                    match (property_a, property_b) {
                        (Property::Name(name_a), Property::Name(name_b)) if name_a.name() == name_b.name() => {}
                        (Property::Computed(index_a), Property::Computed(index_b)) => {
                            let result = self.compare_nodes(Compared::of(index_a), Compared::of(index_b));
                            if result == Invalid || must_be_equal && result != Equal {
                                return Invalid;
                            }
                            if !must_be_equal {
                                if_equal = result;
                            }
                        }
                        _ => return Invalid,
                    }
                    (a, b) = (Compared::of(object_a), Compared::of(object_b));
                }
                (ExprKind::NonNull(operand_a), ExprKind::NonNull(operand_b)) => {
                    (a, b, must_be_equal) = (Compared::of(operand_a), Compared::of(operand_b), true);
                    continue;
                }
                _ => {
                    return match (self.compare_same_type(node_a, node_b), is_shortened) {
                        (Invalid, _) => Invalid,
                        (_, true) => Subset,
                        (_, false) => if_equal,
                    };
                }
            }
            (length_a, length_b, must_be_equal) = (length_a.saturating_sub(1), length_b.saturating_sub(1), true);
        }
    }

    fn is_equal<'a>(&self, a: Expr<'a>, b: Expr<'a>) -> bool {
        self.compare_nodes(Compared::of(a), Compared::of(b)) == Equal
    }

    fn is_equal_in_cast<'a>(&self, a: Expr<'a>, b: Expr<'a>) -> bool {
        self.compare_nodes(Compared::in_cast(a), Compared::in_cast(b)) == Equal
    }

    fn compare_arrays<'a>(&self, a: List<'a, Expr<'a>>, b: List<'a, Expr<'a>>) -> bool {
        all_equal(a.iter(), b.iter(), |a, b| self.is_equal(a, b))
    }

    /// Compares two nodes of the same type. The type is neither `ChainExpression` nor incomparable, and the nodes
    /// aren't links of a chain.
    fn compare_same_type<'a>(&self, a: Expr<'a>, b: Expr<'a>) -> NodeComparisonResult {
        use ExprKind as K;
        let is_equal = match (a.kind(), b.kind()) {
            (K::Ident(a), K::Ident(b)) | (K::PrivateIdentifier(a), K::PrivateIdentifier(b)) => a == b,
            // Each regex literal's `value` is a different object.
            (K::Regex(_), _) | (_, K::Regex(_)) => false,
            (K::Null | K::True | K::False | K::Number(_) | K::String(_) | K::BigInt(_), _) => {
                a.text() == b.text()
            }
            // The expressions aren't compared.
            (K::Template(a), K::Template(b)) => {
                a.quasi_count() == b.quasi_count()
                    && (0..a.quasi_count()).all(|i| a.cooked(i) == b.cooked(i))
            }
            (K::This, K::This)
            | (K::Super, K::Super)
            | (K::ImportMeta, K::ImportMeta)
            | (K::NewTarget, K::NewTarget) => true,
            (K::AsConst(a), K::AsConst(b)) => self.is_equal_in_cast(a, b),
            (K::Await(a), K::Await(b))
            | (K::Spread(a), K::Spread(b))
            // The operators aren't compared either.
            | (K::Unary { operand: a, .. }, K::Unary { operand: b, .. }) => self.is_equal(a, b),
            (K::Binary { op: BinOp::Comma, .. }, _) => {
                all_equal(a.sequence().into_iter(), b.sequence().into_iter(), |a, b| self.is_equal(a, b))
            }
            (
                K::Binary {
                    left: left_a,
                    right: right_a,
                    ..
                },
                K::Binary {
                    left: left_b,
                    right: right_b,
                    ..
                },
            ) => self.is_equal(left_a, left_b) && self.is_equal(right_a, right_b),
            (
                K::Cond {
                    test: test_a,
                    yes: yes_a,
                    no: no_a,
                },
                K::Cond {
                    test: test_b,
                    yes: yes_b,
                    no: no_b,
                },
            ) => self.is_equal(test_a, test_b) && self.is_equal(yes_a, yes_b) && self.is_equal(no_a, no_b),
            (K::ImportCall { args: a }, K::ImportCall { args: b }) => self.compare_arrays(a, b),
            (K::TaggedTemplate(a), K::TaggedTemplate(b)) => {
                self.is_equal(a.callee(), b.callee())
                    && self.compare_type_lists(a.type_args(), b.type_args())
                    && match (a.template(), b.template()) {
                        (Some(a), Some(b)) => self.is_equal(a, b),
                        _ => false,
                    }
            }
            // tsgolint's `areNodesStructurallyEqual` doesn't compare the types.
            (K::As { expr: a, .. }, K::As { expr: b, .. }) if a.file().language().is_oxlint() => {
                self.is_equal_in_cast(a, b)
            }
            (K::As { expr: a, ty: type_a }, K::As { expr: b, ty: type_b })
            | (K::Satisfies { expr: a, ty: type_a }, K::Satisfies { expr: b, ty: type_b }) => {
                self.is_equal_in_cast(a, b) && self.compare_types(type_a, type_b)
            }
            (
                K::Instantiation {
                    expr: a,
                    type_args: type_args_a,
                },
                K::Instantiation {
                    expr: b,
                    type_args: type_args_b,
                },
            ) => self.is_equal(a, b) && self.compare_type_lists(type_args_a, type_args_b),
            _ => false,
        };
        if is_equal { Equal } else { Invalid }
    }

    /// Also compares two `TSTypeParameterInstantiation` or `null`.
    fn compare_type_lists<'a>(&self, a: List<'a, TypeNode<'a>>, b: List<'a, TypeNode<'a>>) -> bool {
        all_equal(a.iter(), b.iter(), |a, b| self.compare_types(a, b))
    }

    fn compare_optional_types<'a>(&self, a: Option<TypeNode<'a>>, b: Option<TypeNode<'a>>) -> bool {
        match (a, b) {
            (None, None) => true,
            (Some(a), Some(b)) => self.compare_types(a, b),
            _ => false,
        }
    }

    /// `compareByVisiting` for types. It only compares what's a node in ESTree, so `keyof T` equals `readonly T`, and
    /// `(a: A) => R` equals `(a?: B) => R`.
    fn compare_types<'a>(&self, a: TypeNode<'a>, b: TypeNode<'a>) -> bool {
        use TypeKind as K;
        if !self.stack.is_safe_to_recurse() {
            return false;
        }
        if let (Some(operand_a), Some(operand_b)) = (as_type_operator(a), as_type_operator(b)) {
            return match (operand_a, operand_b) {
                (None, None) => true,
                (Some(a), Some(b)) => self.compare_types(a, b),
                (Some(operand), None) | (None, Some(operand)) => operand.is_keyword(Keyword::Symbol),
            };
        }
        match (a.kind(), b.kind()) {
            (K::Keyword(a), K::Keyword(b)) => a == b,
            (
                K::Ref {
                    name: name_a,
                    args: args_a,
                },
                K::Ref {
                    name: name_b,
                    args: args_b,
                },
            ) => compare_entity_names(name_a, name_b) && self.compare_type_lists(args_a, args_b),
            (K::StringLit(value_a), K::StringLit(value_b)) => {
                match (a.text().starts_with(b"`"), b.text().starts_with(b"`")) {
                    (true, true) => value_a == value_b,
                    (false, false) => a.text() == b.text(),
                    _ => false,
                }
            }
            (K::BoolLit(a), K::BoolLit(b)) => a == b,
            (K::NumberLit(_) | K::BigIntLit { .. }, K::NumberLit(_) | K::BigIntLit { .. }) => {
                signed_literal(a) == signed_literal(b)
            }
            // The types aren't compared.
            (K::Template(_), K::Template(_)) => match (a.as_template(), b.as_template()) {
                (Some(a), Some(b)) => {
                    a.quasi_count() == b.quasi_count()
                        && (0..a.quasi_count()).all(|i| a.cooked(i) == b.cooked(i))
                }
                _ => false,
            },
            (K::Array(a), K::Array(b)) => self.compare_types(a, b),
            (K::Tuple(a), K::Tuple(b)) => {
                all_equal(a.iter(), b.iter(), |a, b| self.compare_tuple_elements(a, b))
            }
            (K::Union(a), K::Union(b)) | (K::Intersection(a), K::Intersection(b)) => {
                self.compare_type_lists(a, b)
            }
            (K::Fn(a), K::Fn(b)) => a.kind() == b.kind() && self.compare_function_types(a, b),
            (K::Object(a), K::Object(b)) => all_equal(a.iter(), b.iter(), |a, b| self.compare_members(a, b)),
            (
                K::Cond {
                    check: check_a,
                    extends: extends_a,
                    yes: yes_a,
                    no: no_a,
                },
                K::Cond {
                    check: check_b,
                    extends: extends_b,
                    yes: yes_b,
                    no: no_b,
                },
            ) => {
                self.compare_types(check_a, check_b)
                    && self.compare_types(extends_a, extends_b)
                    && self.compare_types(yes_a, yes_b)
                    && self.compare_types(no_a, no_b)
            }
            (K::Infer(a), K::Infer(b)) => self.compare_type_parameters(a, b),
            (K::Mapped(a), K::Mapped(b)) => {
                a.param().name().name() == b.param().name().name()
                    && self.compare_optional_types(a.param().constraint(), b.param().constraint())
                    && self.compare_optional_types(a.name_type(), b.name_type())
                    && self.compare_optional_types(a.ty(), b.ty())
            }
            (
                K::IndexedAccess {
                    obj: object_a,
                    index: index_a,
                },
                K::IndexedAccess {
                    obj: object_b,
                    index: index_b,
                },
            ) => self.compare_types(object_a, object_b) && self.compare_types(index_a, index_b),
            (
                K::Typeof {
                    expr: name_a,
                    args: args_a,
                },
                K::Typeof {
                    expr: name_b,
                    args: args_b,
                },
            ) => compare_type_query_names(name_a, name_b) && self.compare_type_lists(args_a, args_b),
            (
                K::Import {
                    name: name_a,
                    args: args_a,
                    is_typeof: is_typeof_a,
                    ..
                },
                K::Import {
                    name: name_b,
                    args: args_b,
                    is_typeof: is_typeof_b,
                    ..
                },
            ) => {
                let file = a.file();
                let source = |ty: TypeNode<'a>| ty.import_source_span().map(|span| file.slice(span));
                is_typeof_a == is_typeof_b
                    && source(a) == source(b)
                    // The `options` are an `ObjectExpression`.
                    && a.import_attributes().is_none()
                    && b.import_attributes().is_none()
                    && compare_entity_names(name_a, name_b)
                    && self.compare_type_lists(args_a, args_b)
            }
            (
                K::Predicate {
                    param: param_a,
                    ty: type_a,
                    ..
                },
                K::Predicate {
                    param: param_b,
                    ty: type_b,
                    ..
                },
            ) => param_a == param_b && self.compare_optional_types(type_a, type_b),
            _ => false,
        }
    }

    fn compare_tuple_elements<'a>(&self, a: TupleElem<'a>, b: TupleElem<'a>) -> bool {
        a.is_rest() == b.is_rest()
            && a.name().map(Ident::name) == b.name().map(Ident::name)
            && (a.name().is_some() || a.is_optional() == b.is_optional())
            && self.compare_types(a.ty(), b.ty())
    }

    fn compare_type_parameters<'a>(&self, a: TypeParam<'a>, b: TypeParam<'a>) -> bool {
        a.name().name() == b.name().name()
            && self.compare_optional_types(a.constraint(), b.constraint())
            && self.compare_optional_types(a.default(), b.default())
    }

    /// An `Identifier` is compared by name. Only a `RestElement`'s type is compared.
    fn compare_parameters<'a>(&self, a: Param<'a>, b: Param<'a>) -> bool {
        let (PatKind::Ident(name_a), PatKind::Ident(name_b)) = (a.pat().kind(), b.pat().kind()) else {
            return false;
        };
        name_a == name_b
            && a.is_rest() == b.is_rest()
            && (!a.is_rest() || self.compare_optional_types(a.ty(), b.ty()))
    }

    /// Compares `typeParameters`, `params` and `returnType`.
    fn compare_function_types<'a>(&self, a: Func<'a>, b: Func<'a>) -> bool {
        all_equal(a.type_params().iter(), b.type_params().iter(), |a, b| self.compare_type_parameters(a, b))
            && all_equal(a.params_with_this(), b.params_with_this(), |a, b| self.compare_parameters(a, b))
            && self.compare_optional_types(a.return_type(), b.return_type())
    }

    /// `computed` isn't compared.
    fn compare_keys<'a>(&self, file: &File<'a>, a: Key<'a>, b: Key<'a>) -> bool {
        match (a.kind(), b.kind()) {
            (KeyKind::Ident(a), KeyKind::Ident(b)) => a == b,
            (KeyKind::Computed(a), KeyKind::Computed(b)) => self.is_equal(a, b),
            (KeyKind::Ident(name), KeyKind::Computed(e)) | (KeyKind::Computed(e), KeyKind::Ident(name)) => {
                e.as_ident() == Some(name)
            }
            (KeyKind::Ident(_) | KeyKind::Computed(_), _) | (_, KeyKind::Ident(_) | KeyKind::Computed(_)) => false,
            _ => file.slice(a.inner_span(file)) == file.slice(b.inner_span(file)),
        }
    }

    /// Compares two members of a `TSTypeLiteral`.
    fn compare_members<'a>(&self, a: Member<'a>, b: Member<'a>) -> bool {
        // All three are a `TSMethodSignature`.
        let es_type = |member: Member| match member.kind() {
            MemberKind::Getter | MemberKind::Setter => MemberKind::Method,
            kind => kind,
        };
        es_type(a) == es_type(b)
            && match (a.key(), b.key()) {
                (None, None) => true,
                (Some(key_a), Some(key_b)) => self.compare_keys(a.file(), key_a, key_b),
                _ => false,
            }
            && match (a.func(), b.func()) {
                (None, None) => self.compare_optional_types(a.ty(), b.ty()),
                (Some(a), Some(b)) => self.compare_function_types(a, b),
                _ => false,
            }
    }
}

// ───────────────────────────── gatherLogicalOperands.ts ─────────────────────────────

/// The side of a comparison that the `comparedName` is on.
#[derive(Copy, Clone)]
enum Side {
    Left,
    /// `isYoda`
    Right,
}

#[derive(Copy, Clone, PartialEq, Eq)]
enum ComparisonValueType {
    Null,
    Undefined,
    UndefinedStringLiteral,
}

#[derive(Copy, Clone, PartialEq, Eq)]
enum NullishComparisonType {
    /// `x != null`, `x != undefined`
    NotEqualNullOrUndefined,
    /// `x == null`, `x == undefined`
    EqualNullOrUndefined,
    /// `x !== null`
    NotStrictEqualNull,
    /// `x === null`
    StrictEqualNull,
    /// `x !== undefined`, `typeof x !== 'undefined'`
    NotStrictEqualUndefined,
    /// `x === undefined`, `typeof x === 'undefined'`
    StrictEqualUndefined,
    /// `!x`
    NotBoolean,
    /// `x`
    Boolean,
    /// None of the above: the [`ComparisonType`] of a reported [`LastChainOperand`].
    Other,
}

#[derive(Copy, Clone, PartialEq, Eq)]
enum ComparisonType {
    NotEqual,
    Equal,
    NotStrictEqual,
    StrictEqual,
}

#[derive(Copy, Clone)]
struct ValidOperand<'a> {
    compared_name: Compared<'a>,
    comparison_type: NullishComparisonType,
    /// `None` if `node` isn't a `BinaryExpression`.
    compared_side: Option<Side>,
    node: Expr<'a>,
    /// The next operand tests the same expression for the other of `null` and `undefined` and isn't in the chain:
    /// `x !== null && x !== undefined`.
    has_complementary_check: bool,
}

#[derive(Copy, Clone)]
struct LastChainOperand<'a> {
    compared_name: Expr<'a>,
    comparison_type: ComparisonType,
    comparison_value: Expr<'a>,
    /// `None` for `Yoda.Unknown`, where `compared_name` is the left side until `resolve_operand_subset` decides.
    compared_side: Option<Side>,
    node: Expr<'a>,
}

enum Operand<'a> {
    Valid(ValidOperand<'a>),
    Last(LastChainOperand<'a>),
    Invalid,
}

type Operands<'a> = SmallVec<[ValidOperand<'a>; 8]>;

/// Flattens `left operator right` into its operands, recursing into operands with the same operator.
fn flatten_logical_operands<'a>(operator: BinOp, left: Expr<'a>, right: Expr<'a>) -> SmallVec<[Expr<'a>; 8]> {
    let mut operands = SmallVec::new();
    let mut stack: SmallVec<[Expr<'a>; 8]> = smallvec![right, left];
    while let Some(current) = stack.pop() {
        let current = current.with_jsdoc_cast();
        match current.kind() {
            ExprKind::Binary { op, left, right } if op == operator => {
                stack.push(right);
                stack.push(left);
            }
            _ => operands.push(current),
        }
    }
    operands
}

/// True if `operand` tests a member access or a call. Another operand can only be a subset of one of those.
fn tests_member_or_call(operand: Expr) -> bool {
    fn is_member_or_call(mut e: Expr) -> bool {
        if let ExprKind::Unary {
            op: UnOp::Typeof,
            operand,
        } = e.kind()
        {
            e = operand;
        }
        while let ExprKind::NonNull(operand) = e.kind() {
            e = operand;
        }
        matches!(e.tag(), ExprTag::Dot | ExprTag::Index | ExprTag::Call)
    }
    match operand.kind() {
        ExprKind::Binary {
            op: BinOp::And | BinOp::Or | BinOp::Nullish | BinOp::Comma,
            ..
        } => false,
        ExprKind::Binary { left, right, .. } => is_member_or_call(left) || is_member_or_call(right),
        ExprKind::Unary {
            op: UnOp::Not,
            operand,
        } => is_member_or_call(operand),
        _ => is_member_or_call(operand),
    }
}

fn get_comparison_value_type(node: Expr) -> Option<ComparisonValueType> {
    match node.kind() {
        ExprKind::Null => Some(ComparisonValueType::Null),
        ExprKind::String(value) if value.is("undefined") => Some(ComparisonValueType::UndefinedStringLiteral),
        ExprKind::Ident(name) if name.is("undefined") => Some(ComparisonValueType::Undefined),
        _ => None,
    }
}

/// True for a `MemberExpression`. The root of an optional chain isn't one.
fn is_member_expression(node: Expr) -> bool {
    matches!(node.tag(), ExprTag::Dot | ExprTag::Index) && !node.is_chain_root()
}

fn is_member_based_expression(node: Expr) -> bool {
    is_member_expression(node)
        || matches!(node.kind(), ExprKind::Call(call) if is_member_expression(call.callee()) && !node.is_chain_root())
}

/// True for `false`, `''`, `0` or `0n`. `flags` are `ty`'s flags.
fn is_falsy_literal_type(ty: Type, flags: TypeFlags) -> bool {
    if flags.intersects(TypeFlags::BOOLEAN_LITERAL) {
        return ty.intrinsic_name() == Some("false");
    }
    if !flags.intersects(TypeFlags::STRING_LITERAL | TypeFlags::NUMBER_LITERAL | TypeFlags::BIG_INT_LITERAL) {
        return false;
    }
    match ty.value() {
        Some(LiteralValue::String(value)) => value.is_empty(),
        Some(LiteralValue::Number(value)) => value == 0.0,
        Some(LiteralValue::BigInt { base10, .. }) => base10 == b"0",
        None => false,
    }
}

impl PreferOptionalChain {
    fn is_valid_false_boolean_check_type(&self, node: Expr, disallow_falsey_literal: bool) -> bool {
        let ty = node.ty();
        if ty.is_unresolved() {
            return false;
        }
        // tsgolint checks the options once per chain, in `tsgolint_should_skip_by_type`.
        let is_oxlint = node.file().language().is_oxlint();
        union_constituents(ty).iter().all(|ty| {
            intersection_constituents(ty).iter().all(|part| {
                let flags = get_type_flags(part);
                // The test narrows these out, but `?.` doesn't.
                !(disallow_falsey_literal && is_falsy_literal_type(part, flags))
                    && (is_oxlint || flags.intersects(self.allowed_flags))
            })
        })
    }

    /// `gatherLogicalOperands` for the `BinaryExpression` `operand`, which is `left op right`.
    fn get_binary_operand<'a>(
        operator: BinOp,
        operand: Expr<'a>,
        op: BinOp,
        left: Expr<'a>,
        right: Expr<'a>,
    ) -> Operand<'a> {
        use NullishComparisonType as T;
        let is_negated = matches!(op, BinOp::NotEq | BinOp::NotEqEq);
        let (compared_expression, compared_value, compared_side) = match get_comparison_value_type(right) {
            Some(value) => (left, Some(value), Side::Left),
            None => (right, get_comparison_value_type(left), Side::Right),
        };
        let valid = |compared_name: Expr<'a>, comparison_type: T| {
            Operand::Valid(ValidOperand {
                compared_name: Compared::of(compared_name),
                comparison_type,
                compared_side: Some(compared_side),
                node: operand,
                has_complementary_check: false,
            })
        };

        if compared_value == Some(ComparisonValueType::UndefinedStringLiteral) {
            let ExprKind::Unary {
                op: UnOp::Typeof,
                operand: argument,
            } = compared_expression.kind()
            else {
                return Operand::Invalid;
            };
            // `typeof window === 'undefined'`, which tsgolint accepts.
            if !operand.file().language().is_oxlint()
                && let ExprKind::Ident(name) = argument.kind()
                && is_reference_to_global_function(name, argument)
            {
                return Operand::Invalid;
            }
            return valid(
                argument,
                if is_negated { T::NotStrictEqualUndefined } else { T::StrictEqualUndefined },
            );
        }

        if is_negated != (operator == BinOp::Or) {
            let comparison_type = match (op, compared_value) {
                (BinOp::NotEq, Some(_)) => Some(T::NotEqualNullOrUndefined),
                (BinOp::EqEq, Some(_)) => Some(T::EqualNullOrUndefined),
                (BinOp::NotEqEq, Some(ComparisonValueType::Null)) => Some(T::NotStrictEqualNull),
                (BinOp::EqEqEq, Some(ComparisonValueType::Null)) => Some(T::StrictEqualNull),
                (BinOp::NotEqEq, Some(ComparisonValueType::Undefined)) => Some(T::NotStrictEqualUndefined),
                (BinOp::EqEqEq, Some(ComparisonValueType::Undefined)) => Some(T::StrictEqualUndefined),
                _ => None,
            };
            if let Some(comparison_type) = comparison_type {
                return valid(compared_expression, comparison_type);
            }
        }

        let comparison_type = match op {
            BinOp::EqEq => ComparisonType::Equal,
            BinOp::EqEqEq => ComparisonType::StrictEqual,
            BinOp::NotEq => ComparisonType::NotEqual,
            BinOp::NotEqEq => ComparisonType::NotStrictEqual,
            _ => return Operand::Invalid,
        };
        let (compared_name, comparison_value, compared_side) = match (is_member_based_expression(left), is_member_based_expression(right)) {
            (true, false) => (left, right, Some(Side::Left)),
            (false, true) => (right, left, Some(Side::Right)),
            // tsgolint 7.0 skips it because the fix would change when the other side is evaluated.
            (true, true) if operand.file().language().is_oxlint() => return Operand::Invalid,
            (true, true) => (left, right, None),
            (false, false) => return Operand::Invalid,
        };
        // For tsgolint a call is such a side too: `a && a.b === f(a)` doesn't call `f` without an `a`.
        if operand.file().language().is_oxlint() && comparison_value.tag() == ExprTag::Call {
            return Operand::Invalid;
        }
        Operand::Last(LastChainOperand {
            compared_name,
            comparison_type,
            comparison_value,
            compared_side,
            node: operand,
        })
    }

    /// `gatherLogicalOperands` for one operand of `operator`.
    fn get_operand<'a>(&self, operator: BinOp, operand: Expr<'a>, are_more_operands: bool) -> Operand<'a> {
        let is_oxlint = operand.file().language().is_oxlint();
        // tsgolint's `parseOperand`: `(a || b).c && (a || b).c.d`
        if is_oxlint
            && matches!(
                tsgolint_base_expression(operand).kind(),
                ExprKind::Binary {
                    op: BinOp::And | BinOp::Or,
                    ..
                }
            )
        {
            return Operand::Invalid;
        }
        let (compared_name, comparison_type) = match operand.kind() {
            // Mixed logical expressions are ignored.
            ExprKind::Binary {
                op: BinOp::And | BinOp::Or | BinOp::Nullish,
                ..
            } => return Operand::Invalid,
            ExprKind::Binary { op, left, right } if op != BinOp::Comma => {
                return Self::get_binary_operand(operator, operand, op, left, right);
            }
            ExprKind::Unary {
                op: UnOp::Not,
                operand: argument,
            } => (argument, NullishComparisonType::NotBoolean),
            ExprKind::Unary {
                op: UnOp::Plus | UnOp::Minus | UnOp::BitNot | UnOp::Typeof | UnOp::Void | UnOp::Delete,
                ..
            } => return Operand::Invalid,
            _ => (operand, NullishComparisonType::Boolean),
        };
        let disallow_falsey_literal = match comparison_type {
            NullishComparisonType::NotBoolean => operator == BinOp::Or,
            _ => operator == BinOp::And,
        };
        if are_more_operands && !self.is_valid_false_boolean_check_type(compared_name, disallow_falsey_literal) {
            return Operand::Invalid;
        }
        Operand::Valid(ValidOperand {
            compared_name: Compared::of(compared_name),
            comparison_type,
            compared_side: None,
            node: operand,
            has_complementary_check: false,
        })
    }
}

// ───────────────────────────── analyzeChain.ts ─────────────────────────────

fn includes_type(node: Expr, type_flag: TypeFlags) -> bool {
    let type_flag = type_flag | TypeFlags::ANY | TypeFlags::UNKNOWN;
    union_constituents(node.ty()).iter().any(|ty| is_type_flag_set(ty, type_flag))
}

/// tsgolint's `wouldChangeReturnType`: `node`'s type includes a literal type, as `boolean` does, and neither `null` nor
/// `undefined`.
fn tsgolint_would_change_return_type(node: Expr) -> bool {
    let literal =
        TypeFlags::BOOLEAN_LITERAL | TypeFlags::NUMBER_LITERAL | TypeFlags::STRING_LITERAL | TypeFlags::BIG_INT_LITERAL;
    let types = union_constituents(node.ty());
    types.iter().any(|ty| is_type_flag_set(ty, literal)) && !types.iter().any(|ty| is_type_flag_set(ty, NULLISH_FLAGS))
}

/// When the converted chain short-circuits, the operand after it compares `undefined`. tsgolint 7.0 skips the whole
/// chain if that comparison decides differently than the chain did: `a && a.b && a.b.c == null`,
/// `!a || !a.b || a.b.c != null`. `operand` extends the chain's last expression but isn't part of the chain. `first` is
/// the comparison type of the chain's first operand.
fn tsgolint_skips_chain_before(operator: BinOp, first: NullishComparisonType, operand: ValidOperand) -> bool {
    use NullishComparisonType as T;
    let is_typeof = |e: Expr| matches!(e.kind(), ExprKind::Unary { op: UnOp::Typeof, .. });
    if matches!(operand.node.kind(), ExprKind::Binary { left, right, .. } if is_typeof(left) || is_typeof(right)) {
        return false;
    }
    match (operator, operand.comparison_type) {
        (BinOp::And, T::EqualNullOrUndefined | T::StrictEqualUndefined | T::NotStrictEqualNull) => true,
        (BinOp::Or, T::NotEqualNullOrUndefined | T::NotStrictEqualUndefined | T::StrictEqualNull) => true,
        (BinOp::Or, T::Boolean) => first == T::NotBoolean,
        _ => false,
    }
}

/// tsgolint's `containsOptionalChain`, for the tested expression.
fn tsgolint_contains_optional_chain(mut node: Expr) -> bool {
    loop {
        if node.is_optional() {
            return true;
        }
        node = match node.kind() {
            ExprKind::Dot { obj, .. } | ExprKind::Index { obj, .. } => obj,
            ExprKind::Call(call) => call.callee(),
            _ => return false,
        };
    }
}

/// tsgolint's `parseOperand` and `getBaseIdentifier`: the expression that `node`'s accesses and calls start from.
fn tsgolint_base_expression(mut node: Expr<'_>) -> Expr<'_> {
    loop {
        node = match node.kind() {
            ExprKind::Dot { obj, .. } | ExprKind::Index { obj, .. } => obj,
            ExprKind::Call(call) => call.callee(),
            ExprKind::NonNull(expression)
            | ExprKind::As {
                expr: expression, ..
            }
            | ExprKind::AsConst(expression) => expression,
            _ => return node,
        };
    }
}

/// tsgolint's `IsAccessExpression`
fn tsgolint_is_access_expression(node: Expr) -> bool {
    matches!(node.tag(), ExprTag::Dot | ExprTag::Index | ExprTag::Call)
}

/// tsgolint's `OperandTypeTypeofCheck`: `typeof x !== 'undefined'`, `typeof x === 'undefined'`.
fn tsgolint_is_typeof_check(operand: ValidOperand) -> bool {
    let is_undefined_string =
        |node: Expr| get_comparison_value_type(node) == Some(ComparisonValueType::UndefinedStringLiteral);
    matches!(
        operand.node.kind(),
        ExprKind::Binary { left, right, .. } if is_undefined_string(left) || is_undefined_string(right)
    )
}

/// tsgolint's `TypeInfo`: whether `node`'s type includes `null`, `undefined`, and `any` or `unknown`.
fn tsgolint_nullable_types(node: Expr) -> (bool, bool, bool) {
    let types = union_constituents(node.ty());
    let has = |flags: TypeFlags| types.iter().any(|ty| is_type_flag_set(ty, flags));
    (has(TypeFlags::NULL), has(TypeFlags::UNDEFINED), has(TypeFlags::ANY | TypeFlags::UNKNOWN))
}

/// tsgolint's `shouldSkipForRequireNullish`
fn tsgolint_should_skip_for_require_nullish(operator: BinOp, chain: &[ValidOperand]) -> bool {
    use NullishComparisonType as T;
    if operator == BinOp::Or && chain.first().is_some_and(|it| it.comparison_type == T::NotBoolean) {
        return true;
    }
    for (i, operand) in chain.iter().enumerate() {
        if operand.comparison_type != T::Boolean {
            return false;
        }
        if operator == BinOp::And && i + 1 < chain.len() && is_maybe_nullish(operand.compared_name.expr()) {
            return false;
        }
    }
    true
}

/// tsgolint's `hasIncompleteNullishCheck`. Before its last operand, an `&&` chain tests with `!==` for only `null` or
/// only `undefined`, and the type of the first tested expression doesn't rule out the other one. An optional chain
/// tests for both.
fn tsgolint_has_incomplete_nullish_check(chain: &[ValidOperand]) -> bool {
    use NullishComparisonType as T;
    let Some((&last, before)) = chain.split_last() else {
        return false;
    };
    // A trailing `x !== null && x !== undefined` puts its second half after the chain.
    let guards = if last.has_complementary_check || tsgolint_is_typeof_check(last) { chain } else { before };
    let (mut tests_null, mut tests_undefined) = (false, false);
    for (i, operand) in guards.iter().enumerate() {
        let tests_both = operand.has_complementary_check && i + 1 < chain.len();
        match operand.comparison_type {
            T::NotStrictEqualNull if !tests_both => tests_null = true,
            T::NotStrictEqualUndefined if !tests_both && !tsgolint_is_typeof_check(*operand) => tests_undefined = true,
            _ => return false,
        }
    }
    if tests_null == tests_undefined {
        return false;
    }
    if guards.len() < chain.len()
        && (last.comparison_type == T::NotEqualNullOrUndefined
            || tsgolint_contains_optional_chain(last.compared_name.expr()))
    {
        return false;
    }
    let Some(first) = guards.first() else {
        return false;
    };
    match tsgolint_nullable_types(first.compared_name.expr()) {
        (_, _, true) | (true, true, _) => true,
        (false, false, _) => false,
        (has_null, _, _) => has_null != tests_null,
    }
}

/// tsgolint's `isUnsafeTrailingComparison` for an `&&` chain that ends with `a.b !== null`. If `a?.b` short-circuits,
/// that's `true`, where `a !== null && a.b !== null` is `false`. It's only the end of the chain for tsgolint if it
/// tests more than the operand before it does: `a.b !== null && a.b` also has the `a.b` in the chain.
fn tsgolint_ends_with_unsafe_comparison(chain: &[ValidOperand]) -> bool {
    matches!(
        chain,
        [.., previous, last]
            if last.comparison_type == NullishComparisonType::NotStrictEqualNull
                && !last.has_complementary_check
                && chain_length(last.compared_name) > chain_length(previous.compared_name)
    )
}

/// tsgolint's `compareNodes` doesn't extend a chain past `f()`, because each `f()` is a separate call.
/// `shouldAllowCallChainExtension` allows it again where both operands are tested the same way: `f() && f().a`,
/// `!f() || !f().a`, `f() == null || f().a == null`.
fn tsgolint_stops_chain_after(operator: BinOp, previous: ValidOperand, next: NullishComparisonType) -> bool {
    use NullishComparisonType as T;
    let e = previous.compared_name.expr();
    let is_nullish = |it: T| matches!(it, T::StrictEqualNull | T::StrictEqualUndefined | T::EqualNullOrUndefined);
    matches!(e.kind(), ExprKind::Call(call) if call.callee().as_ident().is_some())
        && !tsgolint_contains_optional_chain(e)
        && !match (operator, previous.comparison_type, next) {
            (BinOp::And, T::Boolean, T::Boolean) | (BinOp::Or, T::NotBoolean, T::NotBoolean) => true,
            (BinOp::Or, first, second) => is_nullish(first) && is_nullish(second),
            _ => false,
        }
}

/// tsgolint's `validateAndChainForReporting` for two operands of `&&`. It skips `a && a.b?.c`, where the part the
/// second operand adds has a `?.`. It reports `a && a?.b`, unless that's compared with something.
fn tsgolint_skips_optional_extension(first: ValidOperand, second: ValidOperand) -> bool {
    let links = chain_length(second.compared_name).saturating_sub(chain_length(first.compared_name));
    let (mut e, mut left, mut has_optional) = (second.compared_name.expr(), links, false);
    while left > 0 {
        has_optional |= e.is_optional();
        e = match e.kind() {
            ExprKind::Dot { obj, .. } | ExprKind::Index { obj, .. } => obj,
            ExprKind::Call(call) => call.callee(),
            ExprKind::NonNull(operand) => {
                e = operand;
                continue;
            }
            _ => break,
        };
        left -= 1;
    }
    // `isRedundantCheck` also requires the shared part to have its `?.` in the same positions, so not `a.b && a?.b?.c`.
    let (mut shared, mut is_same_optional) = (first.compared_name.expr(), true);
    loop {
        while let ExprKind::NonNull(operand) = e.kind() {
            e = operand;
        }
        while let ExprKind::NonNull(operand) = shared.kind() {
            shared = operand;
        }
        is_same_optional &= e.is_optional() == shared.is_optional();
        (e, shared) = match (e.kind(), shared.kind()) {
            (
                ExprKind::Dot { obj: a, .. } | ExprKind::Index { obj: a, .. },
                ExprKind::Dot { obj: b, .. } | ExprKind::Index { obj: b, .. },
            ) => (a, b),
            (ExprKind::Call(a), ExprKind::Call(b)) => (a.callee(), b.callee()),
            _ => break,
        };
    }
    match links {
        _ if !has_optional => false,
        1 => second.comparison_type == NullishComparisonType::Other || !is_same_optional,
        _ => true,
    }
}

/// tsgolint's `strictCheckRequiresSuggestion`. The chain tests with `===` for only `null` or only `undefined`, and the
/// tested types don't include the other one. An optional chain tests for both.
fn tsgolint_strict_check_requires_suggestion(chain: &[ValidOperand]) -> bool {
    use NullishComparisonType as T;
    let has = |types: [T; 2]| chain.iter().any(|it| types.contains(&it.comparison_type));
    let (tests_null, tests_undefined) =
        (has([T::StrictEqualNull, T::NotStrictEqualNull]), has([T::StrictEqualUndefined, T::NotStrictEqualUndefined]));
    if has([T::EqualNullOrUndefined, T::NotEqualNullOrUndefined]) || tests_null == tests_undefined {
        return false;
    }
    let mut is_any_nullable = false;
    for operand in chain {
        let types = union_constituents(operand.compared_name.expr().ty());
        let has = |flags: TypeFlags| types.iter().any(|ty| is_type_flag_set(ty, flags));
        if has(TypeFlags::ANY | TypeFlags::UNKNOWN) {
            return false;
        }
        match (has(TypeFlags::NULL), has(TypeFlags::UNDEFINED)) {
            (false, false) => {}
            (true, true) => return false,
            (has_null, _) if has_null == tests_null => is_any_nullable = true,
            _ => return false,
        }
    }
    is_any_nullable
}

/// tsgolint's `isOrChainComparisonSafe`, which looks at the syntax and not at the type.
fn tsgolint_is_or_chain_comparison_safe(comparison_value: Expr, comparison_type: ComparisonType) -> bool {
    let tag = comparison_value.tag();
    let is_undefined = ast_utils::is_specific_id(comparison_value, "undefined");
    let is_literal = matches!(
        tag,
        ExprTag::Number | ExprTag::String | ExprTag::True | ExprTag::False | ExprTag::Object | ExprTag::Array
    );
    match comparison_type {
        ComparisonType::NotStrictEqual => is_literal || tag == ExprTag::Null,
        ComparisonType::StrictEqual => is_undefined,
        ComparisonType::NotEqual => is_literal,
        ComparisonType::Equal => is_undefined || tag == ExprTag::Null,
    }
}

/// `isValidAndLastChainOperand`, `isValidOrLastChainOperand`
fn is_valid_last_chain_operand(operator: BinOp, comparison_value: Expr, comparison_type: ComparisonType) -> bool {
    let tool = comparison_value.file().language().tool();
    if operator == BinOp::Or && tool == Tool::Oxlint {
        return tsgolint_is_or_chain_comparison_safe(comparison_value, comparison_type);
    }
    // tsgolint's `isSafeTrailingComparisonValue` uses the type unchanged and treats `void` as `undefined`.
    let (ty, maybe_undefined, undefined) = match tool {
        Tool::Oxlint => (
            comparison_value.ty(),
            TypeFlags::ANY | TypeFlags::UNKNOWN | TypeFlags::UNDEFINED | TypeFlags::VOID,
            TypeFlags::UNDEFINED | TypeFlags::VOID,
        ),
        Tool::Eslint => {
            (get_constrained_type_at_location(comparison_value), MAYBE_UNDEFINED_FLAGS, TypeFlags::UNDEFINED)
        }
    };
    let types = union_constituents(ty);
    let some = |flags: TypeFlags| types.iter().any(|ty| is_type_flag_set(ty, flags));
    let every = |flags: TypeFlags| types.iter().all(|ty| is_type_flag_set(ty, flags));
    // An `||` chain ends with the negation of what an `&&` chain ends with.
    let is_equality = matches!(comparison_type, ComparisonType::Equal | ComparisonType::StrictEqual);
    let is_strict = matches!(comparison_type, ComparisonType::StrictEqual | ComparisonType::NotStrictEqual);
    match (is_equality == (operator == BinOp::And), is_strict) {
        (true, false) => !some(maybe_undefined | TypeFlags::NULL),
        (true, true) => !some(maybe_undefined),
        (false, true) => every(undefined),
        (false, false) => every(undefined | TypeFlags::NULL),
    }
}

/// True if the optional chain gives what `chain` gave where it ended early, or if only its truthiness matters. `a?.b` is
/// `undefined` then, while `a && a.b` was `a`, and `a !== undefined && a.b` was `false`.
fn keeps_result(node: Expr, operator: BinOp, chain: &[ValidOperand]) -> bool {
    use NullishComparisonType as T;
    let Some((last, earlier)) = chain.split_last() else {
        return true;
    };
    let gives_boolean = |it: &ValidOperand| it.comparison_type != T::Boolean;
    match (operator, gives_boolean(last)) {
        // `a == null || a.b` is true without an `a`.
        (BinOp::Or, false) => false,
        (_, true) => earlier.iter().all(gives_boolean) || is_only_tested(node),
        (_, false) => {
            let is_undefined_or_truthy = |it: &ValidOperand| {
                let ty = it.compared_name.expr().ty();
                let unsure = TypeFlags::ANY | TypeFlags::UNKNOWN | TypeFlags::INSTANTIABLE_NON_PRIMITIVE;
                let mut types = union_constituents(ty).iter();
                !gives_boolean(it)
                    && types.all(|it| {
                        it.has_flags(TypeFlags::UNDEFINED) || !it.has_flags(unsure) && !is_possibly_falsy(it)
                    })
            };
            earlier.iter().all(is_undefined_or_truthy) || is_only_tested(node)
        }
    }
}

/// `canValidOperandEndChain`. When the optional chain short-circuits, its last operand tests `undefined`. That has to
/// be falsy after `&&` and truthy after `||`, as the operand it replaces was.
fn can_valid_operand_end_chain(operator: BinOp, comparison_type: NullishComparisonType) -> bool {
    use NullishComparisonType as T;
    match comparison_type {
        T::Boolean | T::NotEqualNullOrUndefined | T::StrictEqualNull | T::NotStrictEqualUndefined => {
            operator == BinOp::And
        }
        T::NotBoolean | T::EqualNullOrUndefined | T::NotStrictEqualNull | T::StrictEqualUndefined => {
            operator == BinOp::Or
        }
        // A [`LastChainOperand`], which `is_valid_last_chain_operand` has accepted.
        T::Other => true,
    }
}

/// `analyzeAndChainOperand` and `analyzeOrChainOperand` for `chain[index]`. Returns how many operands, starting there,
/// form one unit of the chain, or `None` if it can't be part of a chain. `is_last_chain_next` is true if a
/// [`LastChainOperand`] follows `chain`.
fn analyze_operand(
    comparer: &Comparer,
    operator: BinOp,
    index: usize,
    chain: &[ValidOperand],
    is_last_chain_next: bool,
) -> Option<usize> {
    use NullishComparisonType as T;
    let operand = chain.get(index)?;
    let next_operand = chain.get(index + 1);
    let name = operand.compared_name.expr();
    let is_oxlint = name.file().language().is_oxlint();
    // `x !== null && x !== undefined`
    let is_followed_by = |comparison_type: T| {
        next_operand.is_some_and(|next| {
            next.comparison_type == comparison_type
                && comparer.compare_nodes(operand.compared_name, next.compared_name) == Equal
        })
    };
    // If the type includes the one of `null` and `undefined` that isn't tested, an optional chain would behave
    // differently.
    match (operator, operand.comparison_type) {
        (BinOp::And, T::Boolean | T::NotEqualNullOrUndefined) | (BinOp::Or, T::NotBoolean | T::EqualNullOrUndefined) => {
            Some(1)
        }
        (BinOp::And, T::NotStrictEqualNull) => match () {
            () if is_followed_by(T::NotStrictEqualUndefined) => Some(2),
            // It can't end a chain, and nothing follows that could: whatever the type is, no chain has it.
            () if next_operand.is_none() && !is_last_chain_next => None,
            // tsgolint checks this for the whole chain, in `tsgolint_has_incomplete_nullish_check`.
            () if is_oxlint || !includes_type(name, TypeFlags::UNDEFINED) => Some(1),
            () => None,
        },
        (BinOp::And, T::NotStrictEqualUndefined) => match () {
            () if is_followed_by(T::NotStrictEqualNull) => Some(2),
            () if is_oxlint && next_operand.is_some() => Some(1),
            () if includes_type(name, TypeFlags::NULL) => None,
            () => Some(1),
        },
        (BinOp::Or, T::StrictEqualNull) => match () {
            () if is_followed_by(T::StrictEqualUndefined) => Some(2),
            () if includes_type(name, TypeFlags::UNDEFINED) => None,
            () => Some(1),
        },
        (BinOp::Or, T::StrictEqualUndefined) => match () {
            () if is_followed_by(T::StrictEqualNull) => Some(2),
            () if includes_type(name, TypeFlags::NULL) => None,
            () => Some(1),
        },
        _ => None,
    }
}

/// `resolveOperandSubset`: the `comparedName`, the `comparisonValue` and the side of the first. `None` unless
/// `previous_operand` is a subset of exactly one side of the comparison.
fn resolve_operand_subset<'a>(
    comparer: &Comparer,
    previous_operand: ValidOperand<'a>,
    last_chain_operand: LastChainOperand<'a>,
    accepts_equal: bool,
) -> Option<(Expr<'a>, Expr<'a>, Side)> {
    let (name, value) = (last_chain_operand.compared_name, last_chain_operand.comparison_value);
    let is_subset_of = |e: Expr<'a>| {
        let result = comparer.compare_nodes(previous_operand.compared_name, Compared::of(e));
        result == Subset || (accepts_equal && result == Equal)
    };
    let is_name_subset = is_subset_of(name);
    if let Some(compared_side) = last_chain_operand.compared_side {
        return is_name_subset.then_some((name, value, compared_side));
    }
    match (is_name_subset, is_subset_of(value)) {
        (true, false) => Some((name, value, Side::Left)),
        (false, true) => Some((value, name, Side::Right)),
        _ => None,
    }
}

/// `getReportRange`: from `chain`'s first operand to its last, plus the adjacent parentheses inside `boundary`.
fn get_report_range<'a>(file: &'a File<'a>, chain: &[ValidOperand<'a>], boundary: Span) -> Span {
    let (Some(first), Some(last)) = (chain.first(), chain.last()) else {
        return boundary;
    };
    let (mut start, mut end) = (first.node.span().start, last.node.span().end);
    for token in file.tokens_before(Span::empty(start)) {
        if !token.is_punctuator("(") || token.start() < boundary.start {
            break;
        }
        start = token.start();
    }
    for token in file.tokens_after(Span::empty(end)) {
        if !token.is_punctuator(")") || token.end() > boundary.end {
            break;
        }
        end = token.end();
    }
    Span::new(start, end)
}

enum PartText {
    Node(Span),
    /// In brackets.
    Computed(Span),
    Call {
        type_arguments: Option<Span>,
        arguments: Span,
    },
}

struct FlattenedChain {
    non_null: bool,
    optional: bool,
    precedence: OperatorPrecedence,
    requires_dot: bool,
    text: PartText,
}

/// `flattenChainExpression`. `None` if a call's parentheses can't be found.
fn flatten_chain_expression(mut node: Expr, parts: &mut Vec<FlattenedChain>) -> Option<()> {
    let is_non_null = |object: Expr| object.tag() == ExprTag::NonNull && !object.is_chain_root();
    let first = parts.len();
    // From the last part to the first.
    loop {
        node = match node.kind() {
            ExprKind::Call(call) => {
                let type_arguments = call.type_args().angle_brackets_span();
                let closing_paren = Span::new(node.span().end.checked_sub(1)?, node.span().end);
                let after = type_arguments.unwrap_or_else(|| call.callee().span());
                let opening_paren =
                    node.file().tokens_between(after, closing_paren).find(|token| token.is_punctuator("("))?;
                parts.push(FlattenedChain {
                    non_null: false,
                    optional: call.is_optional(),
                    precedence: OperatorPrecedence::Invalid,
                    requires_dot: false,
                    text: PartText::Call {
                        type_arguments,
                        arguments: opening_paren.span().to(closing_paren),
                    },
                });
                call.callee().with_jsdoc_cast()
            }
            ExprKind::Dot { obj, name, chain } => {
                parts.push(FlattenedChain {
                    non_null: is_non_null(obj),
                    optional: chain == Chain::Start,
                    precedence: OperatorPrecedence::Primary,
                    requires_dot: true,
                    text: PartText::Node(name.span()),
                });
                obj.with_jsdoc_cast()
            }
            ExprKind::Index { obj, index, chain } => {
                parts.push(FlattenedChain {
                    non_null: is_non_null(obj),
                    optional: chain == Chain::Start,
                    precedence: OperatorPrecedence::Invalid,
                    requires_dot: false,
                    text: PartText::Computed(index.span()),
                });
                obj.with_jsdoc_cast()
            }
            ExprKind::NonNull(expression) => expression,
            _ => {
                parts.push(FlattenedChain {
                    non_null: false,
                    optional: false,
                    precedence: get_operator_precedence_for_node(node),
                    requires_dot: false,
                    text: PartText::Node(node.span()),
                });
                break;
            }
        };
    }
    parts.get_mut(first..)?.reverse();
    Some(())
}

/// The operator of a `UnaryExpression`.
fn unary_operator(node: Expr) -> Option<&'static str> {
    match node.kind() {
        ExprKind::Unary {
            op: UnOp::PreInc | UnOp::PreDec | UnOp::PostInc | UnOp::PostDec,
            ..
        } => None,
        ExprKind::Unary { op, .. } => Some(un_op_text(op)),
        _ => None,
    }
}

/// Returns the optional chain that's equivalent to `chain`'s operands.
fn get_new_code<'a>(file: &'a File<'a>, chain: &[ValidOperand<'a>]) -> Option<Vec<u8>> {
    // Each operand appends the parts that the operands before it don't have, after a `?.`.
    let mut parts: Vec<FlattenedChain> = Vec::new();
    let mut next_operand = Vec::new();
    let mut known = 0;
    for current in chain {
        flatten_chain_expression(current.compared_name.expr(), &mut next_operand)?;
        known = parts.len();
        for (i, mut part) in next_operand.drain(..).skip(known).enumerate() {
            part.optional |= i == 0 && known > 0;
            parts.push(part);
        }
    }
    // tsgolint 7.0: if only a name is tested, every access after it becomes optional, except a call at the end.
    // `a && a.b.c()` becomes `a?.b?.c()`.
    let is_filled = file.language().is_oxlint()
        && known == 1
        && chain.last().is_some_and(|it| it.comparison_type == NullishComparisonType::Boolean)
        // Not after `a == null ||`, because `generateOrChainFixAndReport` doesn't do this.
        && !chain.first().is_some_and(|it| {
            matches!(
                it.comparison_type,
                NullishComparisonType::EqualNullOrUndefined
                    | NullishComparisonType::StrictEqualNull
                    | NullishComparisonType::StrictEqualUndefined
            )
        });
    let ends_with_call = matches!(parts.last(), Some(FlattenedChain { text: PartText::Call { .. }, .. }));
    let filled = if is_filled { 1..parts.len() - usize::from(ends_with_call) } else { 0..0 };

    let mut new_code = Vec::new();
    for (i, part) in parts.iter().enumerate() {
        if part.optional {
            new_code.extend_from_slice(b"?.");
        } else if filled.contains(&i) {
            new_code.extend_from_slice(if part.non_null { &b"!?."[..] } else { &b"?."[..] });
        } else {
            if part.non_null {
                new_code.push(b'!');
            }
            if part.requires_dot {
                new_code.push(b'.');
            }
        }
        match part.text {
            PartText::Node(span)
                if part.precedence != OperatorPrecedence::Invalid
                    && part.precedence < OperatorPrecedence::Member =>
            {
                new_code.push(b'(');
                new_code.extend_from_slice(file.slice(span));
                new_code.push(b')');
            }
            PartText::Node(span) => new_code.extend_from_slice(file.slice(span)),
            PartText::Computed(span) => {
                new_code.push(b'[');
                new_code.extend_from_slice(file.slice(span));
                new_code.push(b']');
            }
            PartText::Call {
                type_arguments,
                arguments,
            } => {
                new_code.extend_from_slice(type_arguments.map_or(&b""[..], |span| file.slice(span)));
                new_code.extend_from_slice(file.slice(arguments));
            }
        }
    }

    let last_operand = chain.last()?;
    match (last_operand.node.kind(), last_operand.compared_side) {
        // Keep the comparison at the end: `x && x.a != null`, `x && typeof x.a !== 'undefined'`
        (ExprKind::Binary { op, left, right }, Some(compared_side)) => {
            let (tested, other) = match compared_side {
                Side::Left => (left, right),
                Side::Right => (right, left),
            };
            let mut tested_code = Vec::new();
            if let Some(operator) = unary_operator(tested) {
                tested_code.extend_from_slice(operator.as_bytes());
                tested_code.push(b' ');
            }
            tested_code.extend_from_slice(&new_code);
            // Its parentheses aren't part of it: `a && a.b === (c || d)`
            let mut other_code = other.text().to_vec();
            if get_operator_precedence_for_node(other) <= OperatorPrecedence::Equality {
                other_code.insert(0, b'(');
                other_code.push(b')');
            }
            let (left, right) = match compared_side {
                Side::Left => (&tested_code, &other_code),
                Side::Right => (&other_code, &tested_code),
            };
            Some([&left[..], b" ", bin_op_text(op).as_bytes(), b" ", &right[..]].concat())
        }
        _ if last_operand.comparison_type == NullishComparisonType::NotBoolean => {
            new_code.insert(0, b'!');
            Some(new_code)
        }
        _ => Some(new_code),
    }
}

/// Replaces `report_range`, which is inside `node`, with `new_code`. If the range opens parentheses that are closed after
/// it, those closing parentheses go too. If it closes some that are opened before it, they stay:
/// `(a && b) && b.c` becomes `(a && b?.c)`.
fn fix_chain<'a>(fixer: Fixer<'a>, node: Span, report_range: Span, mut new_code: Vec<u8>) -> Fix {
    let file = fixer.file();
    let mut unclosed_parens = 0i32;
    for token in file.tokens_in(report_range) {
        if token.is_punctuator("(") {
            unclosed_parens += 1;
        } else if token.is_punctuator(")") {
            unclosed_parens -= 1;
        }
    }
    if let Ok(closed_outside) = usize::try_from(-unclosed_parens) {
        new_code.resize(new_code.len() + closed_outside, b')');
    }
    if unclosed_parens <= 0 || report_range.end >= node.end {
        return fixer.replace(report_range, new_code);
    }

    // Upstream uses indices into the whole text as indices into the node's text, and drops what the node has before the
    // range. Where that makes a difference it loses code, so this doesn't.
    let mut code = [file.slice(Span::new(node.start, report_range.start)), &new_code[..]].concat();
    let mut open_parens_outside_range = 0usize;
    let mut kept_from = report_range.end;
    for token in file.tokens_in(Span::new(report_range.end, node.end)) {
        if token.is_punctuator("(") {
            open_parens_outside_range += 1;
        } else if token.is_punctuator(")") {
            if let Some(rest) = open_parens_outside_range.checked_sub(1) {
                open_parens_outside_range = rest;
            } else if unclosed_parens > 0 {
                unclosed_parens -= 1;
                code.extend_from_slice(file.slice(Span::new(kept_from, token.start())));
                kept_from = token.end();
            }
        }
    }
    code.extend_from_slice(file.slice(Span::new(kept_from, node.end)));
    fixer.replace(node, code)
}

/// What `operand` compares the chain with: the `c` in `a.b === c`.
fn compared_with(operand: ValidOperand<'_>) -> Option<Expr<'_>> {
    let ExprKind::Binary { left, right, .. } = operand.node.kind() else {
        return None;
    };
    Some(match operand.compared_side? {
        Side::Left => right,
        Side::Right => left,
    })
}

/// The `a` in `a`, `a.b` and `a!.b().c`.
fn root_of(mut e: Expr<'_>) -> Expr<'_> {
    loop {
        e = match e.kind() {
            ExprKind::Dot { obj, .. } | ExprKind::Index { obj, .. } => obj,
            ExprKind::Call(call) => call.callee(),
            ExprKind::NonNull(operand) | ExprKind::As { expr: operand, .. } => operand,
            _ => return e,
        };
    }
}

/// True if the variable gets its type along with others, so that a test of one of them can narrow it: `b` in
/// `const { a, b } = c`, or a parameter without a type of its own.
fn is_declared_with_others(variable: Expr) -> bool {
    let is_on_its_own = |it: Declaration| match it.node() {
        Some(Node::VarDecl(it)) => it.pat().as_ident().is_some(),
        Some(Node::Param(it)) => it.pat().as_ident().is_some() && it.ty().is_some(),
        _ => false,
    };
    !variable.symbol().is_some_and(|it| it.declarations().any(is_on_its_own))
}

/// True if what the last operand of `chain` compares with can be `undefined` where the optional chain short-circuits,
/// or also `null` for `==` and `!=`. In `a && a.b === a` the second `a` can't be, because the first one was tested. In
/// `a?.b === a` it can, and `undefined === undefined` is true.
fn compares_with_tested_variable(chain: &[ValidOperand]) -> bool {
    let (Some(first), Some(last)) = (chain.first(), chain.last()) else {
        return false;
    };
    let Some(other) = compared_with(*last) else {
        return false;
    };
    // `a !== undefined && a.b !== undefined`
    if ast_utils::is_specific_id(other, "undefined") {
        return false;
    }
    let is_strict = last.node.as_binary().is_some_and(|it| matches!(it.0, BinOp::EqEqEq | BinOp::NotEqEq));
    let nullish = match is_strict {
        true => MAYBE_UNDEFINED_FLAGS,
        false => MAYBE_UNDEFINED_FLAGS | TypeFlags::NULL,
    };
    let can_be = |ty: Type, flags: TypeFlags| union_constituents(ty).iter().any(|it| is_type_flag_set(it, flags));
    let mut variable = other;
    while let ExprKind::NonNull(operand)
    | ExprKind::As { expr: operand, .. }
    | ExprKind::Satisfies { expr: operand, .. } = variable.kind()
    {
        variable = operand;
    }
    let root = root_of(first.compared_name.expr());
    let is_root = match (root.symbol(), variable.symbol()) {
        (Some(a), Some(b)) => a == b,
        (None, None) => match root.tag() {
            ExprTag::This => variable.tag() == ExprTag::This,
            ExprTag::Ident => variable.as_ident() == root.as_ident(),
            _ => false,
        },
        _ => false,
    };
    if is_root {
        // Its type before the chain has tested it.
        return can_be(root.ty(), nullish);
    }
    // `a && a.b === (c ? a : d)`
    let is_in_other = |it: Reference| it.expr().is_some_and(|it| other.outer_span().contains(it.span()));
    if root.symbol().is_some_and(|it| it.references().any(is_in_other)) {
        return can_be(root.ty(), MAYBE_UNDEFINED_FLAGS | TypeFlags::NULL);
    }
    variable.tag() == ExprTag::Ident
        && variable.ts_symbol().is_some_and(|it| can_be(it.get_type(), nullish))
        && is_declared_with_others(variable)
}

/// True if evaluating what `operand` compares the chain with can do something. The optional chain is also compared where
/// it short-circuits: `a?.b === f(a)` calls `f` with a missing `a`, and `a !== null && a.b === f(a)` doesn't.
fn compares_with_effect(operand: ValidOperand) -> bool {
    let Some(other) = compared_with(operand) else {
        return false;
    };
    // eslint-utils doesn't count a tagged template, which is a call.
    let is_tagged = |it: Node| matches!(it, Node::Expr(it) if it.tag() == ExprTag::TaggedTemplate).then_some(());
    has_side_effect(other, HasSideEffectOptions { consider_getters: true, ..Default::default() })
        || for_each_child_estree(other, is_tagged).is_some()
}

/// The operands that may become one optional chain.
#[derive(Default)]
struct SubChain<'a> {
    /// `subChain.flat()`
    operands: Operands<'a>,
    /// `subChain.length`: `x !== null && x !== undefined` at the start counts as one.
    len: usize,
    last_chain: Option<ValidOperand<'a>>,
}

impl<'a> SubChain<'a> {
    fn push(&mut self, operand: ValidOperand<'a>) {
        self.operands.push(operand);
        self.len += 1;
    }
}

/// What the last operand of a reported chain is.
#[derive(Copy, Clone, PartialEq, Eq)]
enum ChainEnd {
    Check,
    /// `lastChain`
    LastChainOperand,
    /// tsgolint ended the chain before the last operand that continues it, so there's no fix or suggestion.
    Truncated,
}

/// True if `node`'s type includes `null` or `undefined`.
fn is_maybe_nullish(node: Expr) -> bool {
    union_constituents(node.ty()).iter().any(|ty| is_type_flag_set(ty, NULLISH_FLAGS))
}

impl PreferOptionalChain {
    /// tsgolint's `shouldSkipByType`: an option excludes the type of the first operand's base expression.
    fn tsgolint_should_skip_by_type(&self, node: Expr) -> bool {
        let types = union_constituents(tsgolint_base_expression(node).ty());
        let has = |flags: TypeFlags| types.iter().any(|ty| is_type_flag_set(ty, flags));
        if self.require_nullish && has(NULLISH_FLAGS) {
            return false;
        }
        let checked = TypeFlags::ANY
            | TypeFlags::UNKNOWN
            | TypeFlags::STRING_LIKE
            | TypeFlags::NUMBER_LIKE
            | TypeFlags::BOOLEAN_LIKE
            | TypeFlags::BIG_INT_LIKE;
        has(checked.difference(self.allowed_flags))
    }

    /// tsgolint's `shouldStopAtStrictNullishCheck`. After `f() !== null` or `a[i] !== undefined`, where the type has
    /// both `null` and `undefined` or neither, it stops looking at the logical expression.
    fn tsgolint_should_stop_at_strict_nullish_check(&self, previous: ValidOperand) -> bool {
        use NullishComparisonType as T;
        if !matches!(previous.comparison_type, T::NotStrictEqualNull | T::NotStrictEqualUndefined)
            || tsgolint_is_typeof_check(previous)
        {
            return false;
        }
        let tested = previous.compared_name.expr();
        let is_call = match tested.tag() {
            ExprTag::Call | ExprTag::New => true,
            ExprTag::Index => false,
            _ => return false,
        };
        let (has_null, has_undefined, is_any) = tsgolint_nullable_types(tested);
        let is_incomplete = has_null && has_undefined;
        let is_mismatched = !has_null && !has_undefined;
        let allows_unsafe_fixes = self.allow_potentially_unsafe_fixes_that_modify_the_return_type_i_know_what_im_doing;
        !is_any && (is_mismatched || is_incomplete && (is_call || !allows_unsafe_fixes))
    }

    /// More of tsgolint's `validateAndChainForReporting` and `validateOrChainForReporting`. Returns true if it skips
    /// the whole chain.
    fn tsgolint_skips_chain<'a>(&self, cx: &Cx<'a, Self>, operator: BinOp, chain: &[ValidOperand<'a>]) -> bool {
        use NullishComparisonType as T;
        let allows_unsafe_fixes = self.allow_potentially_unsafe_fixes_that_modify_the_return_type_i_know_what_im_doing;
        let (Some(&first), Some(&last)) = (chain.first(), chain.last()) else {
            return false;
        };
        if operator == BinOp::And {
            let tested = first.compared_name.expr();
            // The first tested expression is `void`, has a type that an option excludes, or is `"a" | "b"`.
            if first.comparison_type == T::Boolean
                && (union_constituents(tested.ty()).iter().any(|ty| is_type_flag_set(ty, TypeFlags::VOID))
                    || self.tsgolint_should_skip_by_type(tested)
                    || !allows_unsafe_fixes && tsgolint_would_change_return_type(tested))
            {
                return true;
            }
            // `typeof a !== 'undefined' && a.f()`, where `a` is neither `null` nor `undefined`.
            if chain.len() == 2
                && !first.has_complementary_check
                && !last.has_complementary_check
                && matches!(last.compared_name.expr().kind(), ExprKind::Call(_))
                && chain.iter().any(|it| {
                    tsgolint_is_typeof_check(*it) && !includes_type(it.compared_name.expr(), NULLISH_FLAGS)
                })
            {
                return true;
            }
            return !allows_unsafe_fixes
                && (tsgolint_ends_with_unsafe_comparison(chain) || tsgolint_has_incomplete_nullish_check(chain));
        }
        // `!a.f || a.f() == null`
        let negates_callee = chain.iter().enumerate().any(|(i, negated)| {
            negated.comparison_type == T::NotBoolean
                && chain.iter().skip(i + 1).any(|other| {
                    other.comparison_type != T::NotBoolean
                        && matches!(
                            other.compared_name.expr().kind(),
                            ExprKind::Call(call)
                                if cx.state.compare_nodes(negated.compared_name, Compared::of(call.callee())) == Equal
                        )
                })
        });
        if negates_callee || allows_unsafe_fixes {
            return negates_callee;
        }
        // After `typeof a === 'undefined'` it accepts neither `!a.b` nor `a.b === null`.
        if tsgolint_is_typeof_check(first)
            && chain.iter().skip(1).any(|it| match it.comparison_type {
                T::Boolean | T::NotBoolean => true,
                T::StrictEqualNull => tsgolint_is_access_expression(it.compared_name.expr()),
                _ => false,
            })
        {
            return true;
        }
        // `validateOrChainNullishChecks` also rejects `a === null || a.b === null` where no type has `null`.
        let has = |types: &[T]| chain.iter().any(|it| types.contains(&it.comparison_type));
        has(&[T::StrictEqualNull])
            && !has(&[T::StrictEqualUndefined, T::EqualNullOrUndefined, T::NotBoolean])
            && !chain.iter().any(|it| it.has_complementary_check)
            && !tsgolint_strict_check_requires_suggestion(chain)
    }

    /// `checkNullishAndReport` on the result of `getReportDescriptor`. `chain` is the operands plus `lastChain`, if
    /// there is one. `node` is the whole logical expression.
    fn report_chain<'a>(
        &self,
        cx: &Cx<'a, Self>,
        node: Expr<'a>,
        operator: BinOp,
        chain: &[ValidOperand<'a>],
        end: ChainEnd,
    ) {
        use NullishComparisonType as T;
        let Some((last_operand, maybe_nullish)) = chain.split_last() else {
            return;
        };
        if self.require_nullish
            && match cx.language().tool() {
                Tool::Oxlint => tsgolint_should_skip_for_require_nullish(operator, chain),
                Tool::Eslint => !maybe_nullish.iter().any(|operand| is_maybe_nullish(operand.node)),
            }
        {
            return;
        }
        // tsgolint skips `!a || !a.b` where `b` is a `boolean`.
        if cx.language().is_oxlint()
            && operator == BinOp::Or
            && !self.allow_potentially_unsafe_fixes_that_modify_the_return_type_i_know_what_im_doing
            && chain.iter().any(|operand| {
                matches!(operand.comparison_type, T::Boolean | T::NotBoolean)
                    && tsgolint_would_change_return_type(operand.compared_name.expr())
            })
        {
            return;
        }

        let is_oxlint = cx.language().is_oxlint();
        let first = chain.first().map_or(T::Other, |it| it.comparison_type);
        // tsgolint skips `!a || a.b === null`.
        if is_oxlint
            && end != ChainEnd::Truncated
            && matches!((operator, first, last_operand.comparison_type), (BinOp::Or, T::NotBoolean, T::StrictEqualNull))
        {
            return;
        }
        // It also skips a chain that starts with an optional chain, except `a?.b != null && a.b.c` and more than two
        // operands of `||`.
        if is_oxlint
            && chain.first().is_some_and(|it| tsgolint_contains_optional_chain(it.compared_name.expr()))
            && match operator {
                // Not `typeof a?.b !== 'undefined' && a?.b.c`.
                BinOp::And => {
                    matches!(first, T::Boolean | T::NotStrictEqualNull | T::NotStrictEqualUndefined)
                        && !chain.first().is_some_and(|it| tsgolint_is_typeof_check(*it))
                }
                _ => chain.len() == 2,
            }
        {
            return;
        }
        if is_oxlint
            && operator == BinOp::And
            && let [first_operand, second_operand] = chain
            && tsgolint_skips_optional_extension(*first_operand, *second_operand)
        {
            return;
        }
        // It also skips a chain that tests `a!`.
        if is_oxlint
            && !self.allow_potentially_unsafe_fixes_that_modify_the_return_type_i_know_what_im_doing
            && chain.iter().any(|it| it.node.tag() == ExprTag::NonNull)
        {
            return;
        }

        // It also skips anything in JSX, where `a && a.b` can be `false` or `null`.
        let is_jsx = |it: Node| matches!(it, Node::Expr(it) if it.tag() == ExprTag::Jsx);
        if is_oxlint && cx.file().has_exprs([ExprTag::Jsx]) && Node::Expr(node).ancestors().any(is_jsx) {
            return;
        }
        if is_oxlint && self.tsgolint_skips_chain(cx, operator, chain) {
            return;
        }

        // An optional chain adds `undefined` to the type, which is only safe if the difference can't be observed.
        let use_suggestion_fixer = match last_operand.comparison_type {
            _ if self.allow_potentially_unsafe_fixes_that_modify_the_return_type_i_know_what_im_doing => false,
            // tsgolint fixes a chain that ends in a comparison, except `a === undefined || a.b === undefined`.
            T::StrictEqualUndefined if is_oxlint && operator == BinOp::Or => {
                tsgolint_strict_check_requires_suggestion(chain)
            }
            // After `a == null || a.b` it fixes if a type is `any`, or has both `null` and `undefined`.
            T::Boolean if is_oxlint && operator == BinOp::Or => !chain.iter().any(|it| {
                let (has_null, has_undefined, is_any) = tsgolint_nullable_types(it.compared_name.expr());
                is_any || has_null && has_undefined
            }),
            _ if is_oxlint && end == ChainEnd::LastChainOperand => {
                operator == BinOp::Or && tsgolint_strict_check_requires_suggestion(chain)
            }
            // After `typeof a !== 'undefined'` it fixes if a type has `undefined`.
            T::Boolean
                if is_oxlint
                    && operator == BinOp::And
                    && chain.first().is_some_and(|it| tsgolint_is_typeof_check(*it) && !it.has_complementary_check) =>
            {
                !chain.iter().any(|it| includes_type(it.compared_name.expr(), TypeFlags::UNDEFINED))
            }
            // It only suggests `a?.b` for `a != null && a.b`.
            T::Boolean
                if is_oxlint
                    && operator == BinOp::And
                    && matches!(first, T::NotEqualNullOrUndefined | T::NotStrictEqualNull | T::NotStrictEqualUndefined)
                    && !chain.first().is_some_and(|it| includes_type(it.compared_name.expr(), TypeFlags::empty())) =>
            {
                true
            }
            _ if end == ChainEnd::LastChainOperand => true,
            T::EqualNullOrUndefined
            | T::NotEqualNullOrUndefined
            | T::StrictEqualUndefined
            | T::NotStrictEqualUndefined => false,
            T::NotBoolean if operator == BinOp::Or => false,
            _ => !chain.iter().any(|operand| includes_type(operand.node, TypeFlags::UNDEFINED)),
        };

        // tsgolint's fix keeps the `typeof` check of an undeclared name, because `a?.b` would throw without it.
        let fixed = match chain {
            [typeof_check, rest @ ..]
                if is_oxlint
                    && operator == BinOp::And
                    && tsgolint_is_typeof_check(*typeof_check)
                    && rest.iter().any(|it| !tsgolint_is_typeof_check(*it))
                    && (typeof_check.compared_name.expr().ts_symbol())
                        .is_none_or(|symbol| symbol.declarations().len() == 0) =>
            {
                rest
            }
            _ => chain,
        };
        // tsgolint's `a?.b === null || !a.b.c` is `false` where `!a || a.b === null || !a.b.c` is `true`.
        let fix_or_suggest = match use_suggestion_fixer {
            _ if end == ChainEnd::Truncated => FixOrSuggest::None,
            true => FixOrSuggest::Suggest,
            false => FixOrSuggest::Fix,
        };
        let report_range = get_report_range(cx.file(), fixed, node.span());
        // oxlint reports the whole logical expression.
        let report = cx.report(if is_oxlint { node.span() } else { report_range }, PREFER_OPTIONAL_CHAIN);
        let fix = |fixer: Fixer<'a>| {
            let new_code = get_new_code(fixer.file(), chain)?;
            Some(fix_chain(fixer, node.span(), report_range, new_code))
        };
        // `a === null || a.b === null` isn't `a?.b === null`. Only tsgolint has chains that end like this.
        let keeps_answer = can_valid_operand_end_chain(operator, last_operand.comparison_type);
        let is_safe = || {
            keeps_answer
                && !(end == ChainEnd::LastChainOperand
                    && (compares_with_effect(*last_operand) || compares_with_tested_variable(chain)))
        };
        let keeps_behavior = || is_safe() && keeps_result(node, operator, chain);
        match fix_or_suggest {
            FixOrSuggest::None => report,
            FixOrSuggest::Fix => report.fix_where_safe(keeps_behavior, fix),
            FixOrSuggest::Suggest if keeps_behavior() => report.suggest(OPTIONAL_CHAIN_SUGGEST, fix),
            FixOrSuggest::Suggest => report.suggest_behavior_change(OPTIONAL_CHAIN_SUGGEST, &[], fix),
        };
    }

    /// `new_chain_seed` is what the next chain starts with. Returns true if there was a chain of more than one operand.
    fn maybe_report_then_reset<'a>(
        &self,
        cx: &Cx<'a, Self>,
        node: Expr<'a>,
        operator: BinOp,
        sub_chain: &mut SubChain<'a>,
        new_chain_seed: &[ValidOperand<'a>],
    ) -> bool {
        let last_chain = sub_chain.last_chain.take();
        // tsgolint decides in `tsgolint_skips_chain` what a chain can end with.
        if last_chain.is_none() && !cx.language().is_oxlint() {
            // `a && a.b && a.b.c !== null` has the chain `a && a.b`, and `a && a.b !== null` has none. Of a pair that
            // can't end the chain upstream keeps the first operand, which is all that a pair is here.
            while sub_chain.len > 1
                && sub_chain.operands.last().is_some_and(|it| !can_valid_operand_end_chain(operator, it.comparison_type))
            {
                sub_chain.operands.pop();
                sub_chain.len -= 1;
            }
        }
        let is_chain = sub_chain.len + usize::from(last_chain.is_some()) > 1;
        if is_chain {
            sub_chain.operands.extend(last_chain);
            let end = if last_chain.is_some() { ChainEnd::LastChainOperand } else { ChainEnd::Check };
            self.report_chain(cx, node, operator, &sub_chain.operands, end);
        }
        sub_chain.operands.clear();
        sub_chain.operands.extend_from_slice(new_chain_seed);
        sub_chain.len = usize::from(!new_chain_seed.is_empty());
        is_chain
    }

    /// Returns true if tsgolint stops looking at the whole logical expression.
    fn analyze_chain<'a>(
        &self,
        cx: &mut Cx<'a, Self>,
        node: Expr<'a>,
        operator: BinOp,
        chain: &[ValidOperand<'a>],
        last_chain_operand: Option<LastChainOperand<'a>>,
    ) -> bool {
        use NullishComparisonType as T;
        if chain.len() + usize::from(last_chain_operand.is_some()) <= 1 {
            return false;
        }

        let is_oxlint = cx.language().is_oxlint();
        let stops_at_calls =
            is_oxlint && !self.allow_potentially_unsafe_fixes_that_modify_the_return_type_i_know_what_im_doing;
        // tsgolint's `buildOrChains` builds one chain. Its `buildAndChains` stops at `shouldStopAtStrictNullishCheck`.
        let builds_one_chain = is_oxlint && operator == BinOp::Or;
        let stops_at_strict_checks = is_oxlint && operator == BinOp::And;
        // tsgolint's `buildAndChains` also appends an operand that tests the same expression as the one before it.
        // That's only done here where the chain would otherwise end with an unsafe comparison and not be reported.
        let keeps_same_test = stops_at_strict_checks && stops_at_calls;
        let mut sub_chain = SubChain::default();
        let mut i = 0;
        while let Some(&operand) = chain.get(i) {
            let last_operand = sub_chain.operands.last().copied();
            let previous = i.checked_sub(1).and_then(|index| chain.get(index));
            if stops_at_strict_checks
                && !matches!(operand.comparison_type, T::NotBoolean | T::StrictEqualUndefined)
                && previous.is_some_and(|it| self.tsgolint_should_stop_at_strict_nullish_check(*it))
            {
                self.maybe_report_then_reset(cx, node, operator, &mut sub_chain, &[]);
                return true;
            }
            let count = analyze_operand(&cx.state, operator, i, chain, last_chain_operand.is_some());
            // tsgolint's `validateOrChainForReporting`: whether `a == null || a.b === null` is a chain depends on `a`'s
            // type.
            let count = match sub_chain.operands.first() {
                Some(first)
                    if builds_one_chain
                        && stops_at_calls
                        && operand.comparison_type == T::StrictEqualNull
                        && i + 1 == chain.len()
                        && last_chain_operand.is_none()
                        && matches!(
                            first.comparison_type,
                            T::EqualNullOrUndefined | T::StrictEqualNull | T::StrictEqualUndefined
                        )
                        && !tsgolint_is_typeof_check(*first) =>
                {
                    let tested = first.compared_name.expr();
                    let (has_null, has_undefined, is_any) = tsgolint_nullable_types(tested);
                    let is_unsafe = is_any || has_null && has_undefined;
                    (tsgolint_is_access_expression(tested) || !is_unsafe).then_some(1)
                }
                _ => count,
            };
            let Some(count) = count else {
                let comparison = last_operand
                    .map(|last_operand| cx.state.compare_nodes(last_operand.compared_name, operand.compared_name));
                let continues_chain = comparison == Some(Subset)
                    && !last_operand.is_some_and(|last_operand| {
                        stops_at_calls && tsgolint_stops_chain_after(operator, last_operand, operand.comparison_type)
                    });
                // `a !== null && a.b !== null && a.b !== null`
                if comparison == Some(Equal)
                    && keeps_same_test
                    && matches!(operand.comparison_type, T::NotStrictEqualNull | T::NotStrictEqualUndefined)
                    && tsgolint_ends_with_unsafe_comparison(&sub_chain.operands)
                {
                    sub_chain.push(operand);
                }
                let first = sub_chain.operands.first().map_or(T::Other, |it| it.comparison_type);
                // tsgolint's `validateOrChainNullishChecks` ends the chain at `a.b === null` where `a.b` can also be
                // `undefined` and more of the chain follows: `!a || a.b === null || !a.b.c`.
                if continues_chain
                    && builds_one_chain
                    && stops_at_calls
                    && first == T::NotBoolean
                    && operand.comparison_type == T::StrictEqualNull
                    && sub_chain
                        .operands
                        .first()
                        .is_some_and(|it| !tsgolint_is_access_expression(it.compared_name.expr()))
                    && matches!(tsgolint_nullable_types(operand.compared_name.expr()), (true, true, _))
                    && chain.get(i + 1).is_some_and(|next| {
                        cx.state.compare_nodes(operand.compared_name, next.compared_name) == Subset
                    })
                {
                    sub_chain.push(operand);
                    self.report_chain(cx, node, operator, &sub_chain.operands, ChainEnd::Truncated);
                    return true;
                }
                if continues_chain && cx.language().is_oxlint() && tsgolint_skips_chain_before(operator, first, operand)
                {
                    if builds_one_chain {
                        return true;
                    }
                    sub_chain = SubChain::default();
                } else if continues_chain
                    && match (operator, operand.comparison_type) {
                        // tsgolint accepts `a == null || a.b`. After more tests it leaves `a.b.c` unchanged.
                        (BinOp::Or, T::Boolean) if is_oxlint => {
                            first != T::NotBoolean
                                && sub_chain.operands.len() == 1
                                && !last_operand.is_some_and(|it| it.has_complementary_check)
                        }
                        (_, comparison_type) => can_valid_operand_end_chain(operator, comparison_type),
                    }
                {
                    // `foo == null || foo.bar === undefined` isn't an operand of a chain, but it can end one.
                    sub_chain.last_chain = Some(operand);
                }
                let was_chain = self.maybe_report_then_reset(cx, node, operator, &mut sub_chain, &[]);
                if was_chain && builds_one_chain {
                    return true;
                }
                i += 1;
                continue;
            };
            let validated_operands = chain.get(i..i + count).unwrap_or_default();
            i += count;
            let Some(last_validated) = validated_operands.last() else {
                continue;
            };
            let operand = ValidOperand {
                has_complementary_check: count == 2,
                ..operand
            };
            let result = match last_operand {
                // The first operand of a chain.
                None => Subset,
                Some(last_operand)
                    if stops_at_calls
                        && tsgolint_stops_chain_after(operator, last_operand, operand.comparison_type) =>
                {
                    Invalid
                }
                Some(last_operand) => cx.state.compare_nodes(last_operand.compared_name, last_validated.compared_name),
            };
            match result {
                Subset => sub_chain.push(operand),
                Invalid => {
                    let was_chain =
                        self.maybe_report_then_reset(cx, node, operator, &mut sub_chain, validated_operands);
                    if was_chain && builds_one_chain {
                        return true;
                    }
                }
                // `a !== null && a.b !== null && a.b`
                Equal if keeps_same_test && tsgolint_ends_with_unsafe_comparison(&sub_chain.operands) => {
                    sub_chain.push(operand);
                }
                // `foo && foo`
                Equal => {}
            }
            // The second half of `a[0] !== undefined && a[0] !== null` also follows a strict check.
            if stops_at_strict_checks && count == 2 && self.tsgolint_should_stop_at_strict_nullish_check(operand) {
                self.maybe_report_then_reset(cx, node, operator, &mut sub_chain, &[]);
                return true;
            }
        }
        if stops_at_strict_checks
            && last_chain_operand.is_some()
            && chain.last().is_some_and(|it| self.tsgolint_should_stop_at_strict_nullish_check(*it))
        {
            self.maybe_report_then_reset(cx, node, operator, &mut sub_chain, &[]);
            return true;
        }

        // tsgolint 7.0 also accepts a comparison of the chain's last tested expression: `a && a.b && a.b === 1`. After
        // `||` it only does if that's compared with `null` or `undefined`.
        let accepts_equal = is_oxlint
            && sub_chain.operands.len() >= 2
            && sub_chain.operands.last().is_some_and(|it| {
                operator == BinOp::And
                    || matches!(
                        it.comparison_type,
                        T::StrictEqualNull | T::StrictEqualUndefined | T::EqualNullOrUndefined
                    )
            });
        if let Some(&last_operand) = sub_chain.operands.last()
            && let Some(last_chain_operand) = last_chain_operand
            && !(stops_at_calls && tsgolint_stops_chain_after(operator, last_operand, T::Other))
            && let Some((compared_name, comparison_value, compared_side)) =
                resolve_operand_subset(&cx.state, last_operand, last_chain_operand, accepts_equal)
        {
            if is_valid_last_chain_operand(operator, comparison_value, last_chain_operand.comparison_type) {
                sub_chain.last_chain = Some(ValidOperand {
                    compared_name: Compared::of(compared_name),
                    comparison_type: T::Other,
                    compared_side: Some(compared_side),
                    node: last_chain_operand.node,
                    has_complementary_check: false,
                });
            } else if is_oxlint {
                // `a && a.b && a.b.c !== 1`: tsgolint skips the whole chain.
                return builds_one_chain;
            }
        }
        self.maybe_report_then_reset(cx, node, operator, &mut sub_chain, &[]) && builds_one_chain
    }

    /// `foo && foo.bar`, `!foo || !foo.bar`
    fn check_logical_chain<'a>(
        &self,
        node: Expr<'a>,
        operator: BinOp,
        left: Expr<'a>,
        right: Expr<'a>,
        cx: &mut Cx<'a, Self>,
    ) {
        // The parent handles it as one of its own operands.
        if let Node::Expr(parent) = node.parent()
            && matches!(parent.kind(), ExprKind::Binary { op, .. } if op == operator)
            && node.with_jsdoc_cast() == node
        {
            return;
        }
        let operands = flatten_logical_operands(operator, left, right);
        if !operands.iter().skip(1).any(|operand| tests_member_or_call(*operand)) {
            return;
        }

        let mut current_chain = Operands::new();
        for (i, &operand) in operands.iter().enumerate() {
            let last_chain_operand = match self.get_operand(operator, operand, i + 1 < operands.len()) {
                Operand::Valid(operand) => {
                    current_chain.push(operand);
                    continue;
                }
                Operand::Last(operand) => Some(operand),
                Operand::Invalid => None,
            };
            if self.analyze_chain(cx, node, operator, &current_chain, last_chain_operand) {
                return;
            }
            current_chain.clear();
        }
        self.analyze_chain(cx, node, operator, &current_chain, None);
    }

    /// `(foo ?? {}).bar`, `(foo || {}).bar`
    fn check_empty_object_fallback<'a>(&self, node: Expr<'a>, left: Expr<'a>, right: Expr<'a>, cx: &Cx<'a, Self>) {
        if !matches!(right.kind(), ExprKind::Object(properties) if properties.is_empty()) {
            return;
        }
        let Node::Expr(parent) = node.parent() else {
            return;
        };
        let (property, is_computed, chain) = match parent.kind() {
            ExprKind::Dot { name, chain, .. } => (name.span(), false, chain),
            ExprKind::Index { index, chain, .. } => (index.span(), true, chain),
            _ => return,
        };
        if chain == Chain::Start || self.require_nullish && !is_maybe_nullish(left) {
            return;
        }
        cx.report(parent, PREFER_OPTIONAL_CHAIN).suggest(OPTIONAL_CHAIN_SUGGEST, |fixer| {
            let left_precedence = get_operator_precedence(ts_syntax_kind(left), ts_operator_kind(node), false);
            let (open, close) = match left_precedence < OperatorPrecedence::LeftHandSide {
                true => (&b"("[..], &b")"[..]),
                false => (&b""[..], &b""[..]),
            };
            let (open_bracket, close_bracket) = match is_computed {
                true => (&b"["[..], &b"]"[..]),
                false => (&b""[..], &b""[..]),
            };
            let property = fixer.file().slice(property);
            fixer.replace(
                parent,
                [open, left.text(), close, b"?.", open_bracket, property, close_bracket].concat(),
            )
        });
    }
}

impl Rule for PreferOptionalChain {
    const META: Meta = Meta::typescript("prefer-optional-chain", Kind::Suggestion)
        .fixable(Fixable::Code)
        .has_suggestions()
        .presets(Presets::STYLISTIC_TYPE_CHECKED)
        .requires_types();
    const ON: On = On::new().exprs(&[ExprTag::Binary]);
    type State<'a> = Comparer;

    fn new(options: &Options) -> Self {
        let options = options.object(0);
        let mut allowed_flags = NULLISH_FLAGS | TypeFlags::OBJECT;
        for (option, flags) in [
            ("checkAny", TypeFlags::ANY),
            ("checkUnknown", TypeFlags::UNKNOWN),
            ("checkString", TypeFlags::STRING_LIKE),
            ("checkNumber", TypeFlags::NUMBER_LIKE),
            ("checkBoolean", TypeFlags::BOOLEAN_LIKE),
            ("checkBigInt", TypeFlags::BIG_INT_LIKE),
        ] {
            if options.bool_or(option, true) {
                allowed_flags |= flags;
            }
        }
        PreferOptionalChain {
            allow_potentially_unsafe_fixes_that_modify_the_return_type_i_know_what_im_doing: options.bool_or(
                "allowPotentiallyUnsafeFixesThatModifyTheReturnTypeIKnowWhatImDoing",
                false,
            ),
            allowed_flags,
            require_nullish: options.bool_or("requireNullish", false),
        }
    }

    fn start<'a>(&self, _: &'a File<'a>) -> Option<Comparer> {
        Some(Comparer {
            stack: bun_core::StackCheck::init(),
        })
    }

    fn expr<'a>(&self, node: Expr<'a>, cx: &mut Cx<'a, Self>) {
        let ExprKind::Binary { op, left, right } = node.kind() else {
            return;
        };
        if matches!(op, BinOp::And | BinOp::Or) {
            self.check_logical_chain(node, op, left, right, cx);
        }
        if matches!(op, BinOp::Or | BinOp::Nullish) {
            self.check_empty_object_fallback(node, left, right, cx);
        }
    }
}
