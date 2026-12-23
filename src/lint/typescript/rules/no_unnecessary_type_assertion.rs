use bun_lint::ast::walk::{Visitor, walk_node};
use bun_lint::prelude::*;
use bun_lint::types::tsutils::{
    CompilerOption, is_boolean_literal_type, is_compiler_option_enabled,
    is_property_readonly_in_type, is_strict_compiler_option_enabled, is_type_parameter,
    is_type_reference, union_constituents,
};
use bun_lint::types::utils::{
    can_replace_assertion, get_constrained_type_at_location, get_constraint_of_type_parameter, get_contextual_type,
    get_declaration, is_nullable_type, is_type_flag_set,
};
use bun_lint::types::{IdSet, Signature, SignatureKind, SyntaxKind, TsNode, TsSymbol, Type, TypeFlags};
use bun_lint::utils::ast_utils::{
    TokenOrText, UNARY_PRECEDENCE, can_tokens_be_adjacent, get_binary_operator_precedence, get_precedence,
    is_member_expression, is_start_of_expression_statement, needs_preceding_semicolon, semicolon_in_place_of_type,
};
use bun_lint::utils::estree_compat::get_node_by_range_index;
use bun_lint::utils::ts_utils::{
    is_start_of_arrow_function_body_needing_parentheses,
    is_start_of_expression_statement_needing_parentheses,
};
use rustc_hash::FxHashSet;
use smallvec::SmallVec;

/// Disallow type assertions that do not change the type of an expression.
pub struct NoUnnecessaryTypeAssertion {
    check_literal_const_assertions: bool,
    types_to_ignore: Vec<Vec<u8>>,
}

const CONTEXTUALLY_INFERRED_TYPE_ARGUMENTS: &Message = &Message::new(
    "contextuallyInferredTypeArguments",
    "The type arguments for this generic call may be inferred from the assertion. Specify them explicitly instead.",
);
const CONTEXTUALLY_UNNECESSARY: &Message = &Message::new(
    "contextuallyUnnecessary",
    "This assertion is unnecessary since the receiver accepts the original type of the expression.",
);
const UNNECESSARY_ASSERTION: &Message = &Message::new(
    "unnecessaryAssertion",
    "This assertion is unnecessary since it does not change the type of the expression.",
);

/// `expression as T`, `<T>expression`
#[derive(Copy, Clone)]
struct Assertion<'a> {
    node: Expr<'a>,
    expression: Expr<'a>,
    /// `None` for `const`.
    type_annotation: Option<TypeNode<'a>>,
}

fn as_assertion(node: Expr<'_>) -> Option<Assertion<'_>> {
    let (expression, type_annotation) = match node.kind() {
        ExprKind::As { expr, ty } => (expr, Some(ty)),
        ExprKind::AsConst(expr) => (expr, None),
        _ => return None,
    };
    Some(Assertion {
        node,
        expression,
        type_annotation,
    })
}

/// True if the variable might be used before a value is assigned to it.
fn is_possibly_used_before_assigned(node: Expr) -> bool {
    let Some(declaration) = get_declaration(node) else {
        return true;
    };
    let options = node.file().type_checker().compiler_options();
    // Properties and parameters can't be used before they're defined.
    if !is_strict_compiler_option_enabled(options, CompilerOption::StrictNullChecks)
        || declaration.kind() != SyntaxKind::VariableDeclaration
    {
        return false;
    }
    let list = declaration.parent().filter(|it| it.kind() == SyntaxKind::VariableDeclarationList);

    // A `var` may be used outside the block that declares it.
    if list.is_some()
        && declaration.flags().is_empty()
        && let Some(declarator_node) = declaration.to_ast()
        && !has_parser_context_flags(declarator_node)
    {
        let scope = Node::Expr(node).scope();
        let mut parent_scope = declarator_node.scope().parent();
        while let Some(it) = parent_scope {
            if it == scope {
                return true;
            }
            parent_scope = it.parent();
        }
    }

    if declaration.initializer().is_none()
        && !declaration.has_exclamation_token()
        && let Some(type_node) = declaration.type_node()
    {
        // Anything declared with `declare` is never narrowed.
        let is_declare = list.and_then(|it| it.parent()).is_some_and(|statement| {
            statement.kind() == SyntaxKind::VariableStatement
                && statement.children().any(|it| it.kind() == SyntaxKind::DeclareKeyword)
        });
        // The type hasn't changed since the declaration, so maybe nothing was assigned.
        if !is_declare && type_node.get_type_from_type_node() == get_constrained_type_at_location(node) {
            return true;
        }
    }
    false
}

/// True if TypeScript's parser sets context flags on the nodes at `node`, so that a `var`'s flags aren't
/// `NodeFlags.None`.
fn has_parser_context_flags(node: Node) -> bool {
    node.file().is_javascript()
        || node.enclosing_function().is_some_and(|func| {
            func.is_async() || func.is_generator() || func.kind() == FnKind::StaticBlock
        })
}

fn is_template_literal_with_expressions(expression: Expr) -> bool {
    matches!(expression.kind(), ExprKind::Template(template) if !template.exprs().is_empty())
}

fn is_implicitly_narrowed_literal_declaration(assertion: Assertion) -> bool {
    // Even in a `const` declaration a template with expressions can be widened.
    if is_template_literal_with_expressions(assertion.expression) {
        return false;
    }
    match assertion.node.parent() {
        Node::VarDecl(declarator) => declarator.var_kind() == VarKind::Const,
        Node::Member(member) => {
            member.kind() == MemberKind::Property
                && member.flags().contains(Flags::READONLY)
                && !member.is_signature()
                && match assertion.node.file().language().tool() {
                    // A `PropertyDeclaration`, even with `accessor` or `abstract`, is its initializer's parent.
                    Tool::Oxlint => member.init() == Some(assertion.node),
                    Tool::Eslint => {
                        !member.flags().intersects(Flags::ACCESSOR | Flags::ABSTRACT)
                            && !member.decorators().any(|decorator| decorator == assertion.node)
                    }
                }
        }
        _ => false,
    }
}

/// tsgolint's `hasEnumType`.
fn tsgolint_has_enum_type(ty: Type) -> bool {
    let is_enum = |it: Type| is_type_flag_set(it, TypeFlags::ENUM_LIKE);
    is_enum(ty)
        || (ty.is_union() || ty.is_intersection())
            && ty.types().iter().any(|part| is_enum(part) || part.is_intersection() && part.types().iter().any(is_enum))
}

/// tsgolint's `isReceiverOfWriteAccess`, for the assertions around `expression`: `(a as B).c.d = 1`.
fn tsgolint_is_receiver_of_write_access(expression: Expr) -> bool {
    let (mut current, mut is_access) = (expression, false);
    while let Node::Expr(parent) = current.parent() {
        match parent.kind() {
            ExprKind::As { .. } if !is_access => {}
            ExprKind::Dot { obj, .. } | ExprKind::Index { obj, .. } if obj == current => is_access = true,
            ExprKind::Assign { target, .. } => return is_access && target == current,
            ExprKind::Unary { op: UnOp::PreInc | UnOp::PreDec | UnOp::PostInc | UnOp::PostDec, .. } => return is_access,
            _ => return false,
        }
        current = parent;
    }
    false
}

fn is_type_unchanged<'a>(
    type_annotation: Option<TypeNode<'a>>,
    expression: Expr<'a>,
    uncast: Type<'a>,
    cast: Type<'a>,
) -> bool {
    if uncast == cast {
        return true;
    }
    let tool = expression.file().language().tool();
    // tsgolint's `utils.IsTypeFlagSet` checks the type's own flags. typescript-eslint's `isTypeFlagSet` also checks a
    // union's constituents.
    let has_flags = |ty: Type<'a>, flags: TypeFlags| match tool {
        Tool::Oxlint => ty.has_flags(flags),
        Tool::Eslint => is_type_flag_set(ty, flags),
    };
    // Extra checks in tsgolint 7.0. A numeric enum and `number` are assignable to each other but aren't the same.
    if tool == Tool::Oxlint
        && (tsgolint_has_enum_type(uncast)
            || tsgolint_has_enum_type(cast)
            || is_type_parameter(uncast) && tsgolint_is_receiver_of_write_access(expression))
    {
        return false;
    }
    if type_annotation.is_some_and(|it| it.tag() == TypeTag::Intersection) && contains_type_variable(cast) {
        return false;
    }
    if has_flags(uncast, TypeFlags::UNDEFINED)
        && has_flags(cast, TypeFlags::UNDEFINED)
        && is_compiler_option_enabled(
            expression.file().type_checker().compiler_options(),
            CompilerOption::ExactOptionalPropertyTypes,
        )
    {
        return are_union_parts_equivalent_ignoring_undefined(uncast, cast);
    }
    if expression.tag() != ExprTag::Object && is_conceptually_literal(expression) {
        return false;
    }
    if (has_flags(uncast, TypeFlags::NON_PRIMITIVE) && !has_flags(cast, TypeFlags::NON_PRIMITIVE))
        || has_index_signature(uncast) != has_index_signature(cast)
        || contains_any(uncast)
        || contains_any(cast)
        || (contains_type_variable(cast) && !contains_type_variable(uncast))
    {
        return false;
    }
    if let ExprKind::Object(properties) = expression.kind()
        && (properties.is_empty() || cast.get_properties().iter().any(|p| is_type_literal(p.get_type())))
    {
        return false;
    }
    if cast.is_intersection() && !uncast.is_intersection() {
        return is_non_nullable_type_parameter_and_empty_object(uncast, cast, tool);
    }
    // The properties come last, because each one is looked up in every constituent of a union.
    have_same_type_arguments(uncast, cast)
        && are_mutually_assignable(uncast, cast)
        && has_same_properties(uncast, cast)
        // tsgolint stops here. An overloaded function and one of its overloads are assignable to each other, but a call
        // resolves against different signatures.
        && (tool == Tool::Oxlint || has_same_signatures(uncast, cast, &mut Compared::starting_with(uncast, cast)))
}

/// `cast` is `T & {}` and `uncast` is that `T`, which can't be `null` or `undefined`.
fn is_non_nullable_type_parameter_and_empty_object<'a>(uncast: Type<'a>, cast: Type<'a>, tool: Tool) -> bool {
    let cast_parts = cast.types();
    is_type_parameter(uncast)
        && cast_parts.len() == 2
        && cast_parts.contains(uncast)
        && cast_parts
            .iter()
            .find(|part| *part != uncast)
            .is_some_and(|other_part| is_empty_object_type(other_part) && !contains_type_variable(other_part))
        && uncast.get_base_constraint_of_type().is_some_and(|constraint| match tool {
            // The checker's `isNullableType` goes by type facts, so `any`, `unknown` and `void` aren't nullable.
            Tool::Oxlint => !is_type_flag_set(constraint, TypeFlags::NULL | TypeFlags::UNDEFINED),
            Tool::Eslint => !is_nullable_type(constraint),
        })
}

/// How many signatures deep typescript-eslint compares the types of parameters and return types.
const MAX_SIGNATURE_DEPTH: usize = 50;

/// The pairs of types whose signatures [`has_same_signatures`] has compared or is comparing. One that comes up again
/// counts as equivalent: a pair that differs ends the whole comparison. typescript-eslint only remembers the pairs
/// around the current one, and compares a type that `n` nested function types mention twice each `2^n` times.
struct Compared<'a> {
    pairs: SmallVec<[(Type<'a>, Type<'a>); 8]>,
    /// How many of the pairs are around the current one.
    depth: usize,
}

impl<'a> Compared<'a> {
    fn starting_with(uncast: Type<'a>, cast: Type<'a>) -> Self {
        let mut pairs = SmallVec::new();
        pairs.push((uncast, cast));
        Compared { pairs, depth: 1 }
    }
}

/// typescript-eslint 8.77's `hasSameSignatures`: the same call signatures and the same construct signatures, in the
/// same order.
fn has_same_signatures<'a>(uncast: Type<'a>, cast: Type<'a>, compared: &mut Compared<'a>) -> bool {
    [SignatureKind::Call, SignatureKind::Construct].into_iter().all(|kind| {
        let (uncast_signatures, cast_signatures) = (uncast.get_signatures(kind), cast.get_signatures(kind));
        uncast_signatures.len() == cast_signatures.len()
            && uncast_signatures.iter().zip(cast_signatures.iter()).all(|(uncast_signature, cast_signature)| {
                is_signature_equivalent(uncast_signature, cast_signature, compared)
            })
    })
}

fn is_signature_equivalent<'a>(uncast: Signature<'a>, cast: Signature<'a>, compared: &mut Compared<'a>) -> bool {
    // Comparing two generic signatures would take matching their type parameters, so they count as different.
    if has_type_params(uncast) || has_type_params(cast) {
        return false;
    }
    let (uncast_parameters, cast_parameters) = (uncast.parameters(), cast.parameters());
    uncast_parameters.len() == cast_parameters.len()
        && uncast_parameters.iter().zip(cast_parameters.iter()).all(|(uncast_parameter, cast_parameter)| {
            has_same_optionality(uncast_parameter, cast_parameter)
                && is_type_equivalent(uncast_parameter.get_type(), cast_parameter.get_type(), compared)
        })
        && is_type_equivalent(uncast.get_return_type(), cast.get_return_type(), compared)
}

/// typescript-eslint 8.77's `hasSameOptionality`
fn has_same_optionality<'a>(uncast: TsSymbol<'a>, cast: TsSymbol<'a>) -> bool {
    let is_optional = |declaration: TsNode| {
        declaration.kind() == SyntaxKind::Parameter
            && (declaration.has_question_token() || declaration.initializer().is_some())
    };
    match (uncast.value_declaration(), cast.value_declaration()) {
        (Some(uncast), Some(cast)) => is_optional(uncast) == is_optional(cast),
        _ => false,
    }
}

/// typescript-eslint 8.77's `isTypeEquivalent`, for the types that a signature mentions.
fn is_type_equivalent<'a>(uncast: Type<'a>, cast: Type<'a>, compared: &mut Compared<'a>) -> bool {
    if compared.depth > MAX_SIGNATURE_DEPTH || !bun_core::StackCheck::init().is_safe_to_recurse() {
        return false;
    }
    if uncast == cast || compared.pairs.contains(&(uncast, cast)) {
        return true;
    }
    if is_type_flag_set(uncast, TypeFlags::UNDEFINED)
        && is_type_flag_set(cast, TypeFlags::UNDEFINED)
        && is_compiler_option_enabled(
            uncast.file().type_checker().compiler_options(),
            CompilerOption::ExactOptionalPropertyTypes,
        )
    {
        return are_union_parts_equivalent_ignoring_undefined(uncast, cast);
    }
    if (is_type_flag_set(uncast, TypeFlags::NON_PRIMITIVE) && !is_type_flag_set(cast, TypeFlags::NON_PRIMITIVE))
        || has_index_signature(uncast) != has_index_signature(cast)
        || is_number_to_enum_assertion(uncast, cast)
        || contains_any(uncast)
        || contains_any(cast)
        || (contains_type_variable(cast) && !contains_type_variable(uncast))
    {
        return false;
    }
    if cast.is_intersection() && !uncast.is_intersection() {
        return is_non_nullable_type_parameter_and_empty_object(uncast, cast, Tool::Eslint);
    }
    // If `T` and `U` are functions, `T & U` and `U & T` pick different overloads.
    if uncast.is_intersection()
        && cast.is_intersection()
        && (contains_type_variable(uncast) || contains_type_variable(cast))
    {
        return uncast.types().iter().eq(cast.types().iter());
    }
    if !have_same_type_arguments(uncast, cast) || !has_same_properties(uncast, cast) {
        return false;
    }
    compared.pairs.push((uncast, cast));
    compared.depth += 1;
    let is_same = has_same_signatures(uncast, cast, compared);
    compared.depth -= 1;
    is_same && are_mutually_assignable(uncast, cast)
}

/// typescript-eslint 8.77's `isNumberToEnumAssertion`: `number` and a numeric enum are assignable to each other.
fn is_number_to_enum_assertion<'a>(uncast: Type<'a>, cast: Type<'a>) -> bool {
    let is_enum = |part: Type<'a>| is_type_flag_set(part, TypeFlags::ENUM_LIKE);
    let has_enum = |ty: Type<'a>| union_constituents(ty).iter().any(is_enum);
    let has_plain_number = |ty: Type<'a>| {
        union_constituents(ty).iter().any(|part| is_type_flag_set(part, TypeFlags::NUMBER_LIKE) && !is_enum(part))
    };
    (has_enum(cast) && has_plain_number(uncast)) || (has_enum(uncast) && has_plain_number(cast))
}

fn is_type_literal(ty: Type) -> bool {
    ty.is_literal() || is_boolean_literal_type(ty)
}

fn has_index_signature(ty: Type) -> bool {
    union_constituents(ty).iter().any(|part| part.get_index_infos().len() > 0)
}

fn get_type_arguments<'a>(ty: Type<'a>) -> impl ExactSizeIterator<Item = Type<'a>> {
    let alias_type_arguments = ty.alias_type_arguments();
    match alias_type_arguments.is_empty() && is_type_reference(ty) {
        true => ty.get_type_arguments().iter(),
        false => alias_type_arguments.iter(),
    }
}

/// How many instantiations of one declaration [`type_contains`] follows into each other. TypeScript's comparisons follow as
/// many of a conditional type, which can also have a few levels and then end. They end after 3 of any other type.
const MAX_DEPTH: usize = 10;

/// The types [`type_contains`] has visited.
#[derive(Default)]
struct Visited<'a> {
    seen: IdSet<Type<'a>>,
    /// The types around the one being examined, the outermost first.
    stack: SmallVec<[Type<'a>; 8]>,
    /// The declarations of the signatures currently being examined. Only used for tsgolint.
    active_signatures: SmallVec<[TsNode<'a>; 8]>,
}

/// `None` if the type is infinite: it contains larger and larger instantiations of one declaration. Upstream runs out of
/// stack, which ends the walk. Continuing with the rest of each level instead would take exponential time.
fn type_contains<'a>(ty: Type<'a>, predicate: fn(Type<'a>) -> bool, visited: &mut Visited<'a>) -> Option<bool> {
    if !bun_core::StackCheck::init().is_safe_to_recurse() {
        return None;
    }
    if !visited.seen.insert(ty) {
        return Some(false);
    }
    if predicate(ty) {
        return Some(true);
    }
    if ty.is_deeply_nested_in(&visited.stack, MAX_DEPTH) {
        return None;
    }
    visited.stack.push(ty);
    let is_found = part_contains(ty, predicate, visited)?;
    visited.stack.pop();
    Some(is_found)
}

/// [`type_contains`] for what `ty` consists of.
fn part_contains<'a>(ty: Type<'a>, predicate: fn(Type<'a>) -> bool, visited: &mut Visited<'a>) -> Option<bool> {
    if ty.is_union_or_intersection() {
        for part in ty.types() {
            if type_contains(part, predicate, visited)? {
                return Some(true);
            }
        }
        return Some(false);
    }
    for type_argument in get_type_arguments(ty) {
        if type_contains(type_argument, predicate, visited)? {
            return Some(true);
        }
    }
    let is_oxlint = ty.file().language().is_oxlint();
    for signature in ty.get_call_signatures() {
        // A signature's instantiation inside that signature's own parameters or return type. tsgolint assumes that the
        // type is infinite and may contain what we're looking for. All instantiations share one declaration.
        let declaration = signature.declaration().filter(|_| is_oxlint);
        if declaration.is_some_and(|it| visited.active_signatures.contains(&it)) {
            return Some(true);
        }
        visited.active_signatures.extend(declaration);
        // tsgolint starts with the parameters. The order matters, because each type is only examined once.
        if !is_oxlint && type_contains(signature.get_return_type(), predicate, visited)? {
            return Some(true);
        }
        for parameter in signature.parameters() {
            if type_contains(parameter.get_type(), predicate, visited)? {
                return Some(true);
            }
        }
        if is_oxlint && type_contains(signature.get_return_type(), predicate, visited)? {
            return Some(true);
        }
        if declaration.is_some() {
            visited.active_signatures.pop();
        }
    }
    Some(false)
}

// What upstream decides about `any` in an infinite type, once it has run out of stack, depends on the rest of the file.
// Mostly it decides there is one, which is also the answer that reports nothing.
fn contains_any(ty: Type) -> bool {
    type_contains(ty, |t| is_type_flag_set(t, TypeFlags::ANY), &mut Visited::default()).unwrap_or(true)
}

fn contains_type_variable(ty: Type) -> bool {
    let is_type_variable_or_index = |t| is_type_flag_set(t, TypeFlags::TYPE_VARIABLE | TypeFlags::INDEX);
    type_contains(ty, is_type_variable_or_index, &mut Visited::default()).unwrap_or(false)
}

fn has_phantom_type_arguments(ty: Type) -> bool {
    is_empty_object_type(ty) && get_type_arguments(ty).len() > 0
}

fn has_type_params(signature: Signature) -> bool {
    !signature.type_parameters().is_empty()
}

fn has_generic_call_signature(ty: Type) -> bool {
    ty.get_call_signatures().iter().any(has_type_params)
}

fn generics_mismatch<'a>(uncast: Type<'a>, contextual: Type<'a>) -> bool {
    contextual.get_properties().iter().any(|prop| {
        has_generic_call_signature(prop.get_type())
            && uncast
                .get_property(prop.escaped_name())
                .is_none_or(|uncast_prop| !has_generic_call_signature(uncast_prop.get_type()))
    })
}

fn has_same_properties<'a>(uncast: Type<'a>, cast: Type<'a>) -> bool {
    let (uncast_props, cast_props) = (uncast.get_properties(), cast.get_properties());
    if uncast_props.len() != cast_props.len() {
        return false;
    }
    let cast_prop_names: FxHashSet<&[u8]> = cast_props.iter().map(|p| p.escaped_name()).collect();
    uncast_props.iter().all(|prop| {
        let name = prop.escaped_name();
        cast_prop_names.contains(name)
            && is_property_readonly_in_type(uncast, name) == is_property_readonly_in_type(cast, name)
    })
}

fn have_same_type_arguments<'a>(uncast: Type<'a>, cast: Type<'a>) -> bool {
    get_type_arguments(uncast).eq(get_type_arguments(cast))
}

fn are_mutually_assignable<'a>(a: Type<'a>, b: Type<'a>) -> bool {
    a.is_assignable_to(b) && b.is_assignable_to(a)
}

fn are_union_parts_equivalent_ignoring_undefined<'a>(uncast: Type<'a>, cast: Type<'a>) -> bool {
    let parts = |ty: Type<'a>| {
        union_constituents(ty).iter().filter(|part| !is_type_flag_set(*part, TypeFlags::UNDEFINED))
    };
    if parts(uncast).count() != parts(cast).count() {
        return false;
    }
    let uncast_parts: IdSet<Type<'a>> = parts(uncast).collect();
    parts(cast).all(|part| uncast_parts.contains(part))
}

fn get_original_expression(assertion: Assertion<'_>) -> Expr<'_> {
    let mut current = assertion.expression;
    while let Some(inner) = as_assertion(current) {
        current = inner.expression;
    }
    current
}

/// tsgolint's `isConstrainedTo`: true if `source` is `target`, or reaches it through type parameter constraints.
fn tsgolint_is_constrained_to<'a>(source: Type<'a>, target: Type<'a>, seen: &mut IdSet<Type<'a>>) -> bool {
    if source == target {
        return true;
    }
    if !seen.insert(source) {
        return false;
    }
    if is_type_parameter(source) {
        return get_constraint_of_type_parameter(source)
            .is_some_and(|constraint| tsgolint_is_constrained_to(constraint, target, seen));
    }
    source.is_intersection() && source.types().iter().any(|part| tsgolint_is_constrained_to(part, target, seen))
}

fn is_double_assertion_unnecessary<'a>(
    assertion: Assertion<'a>,
    contextual_type: Option<Type<'a>>,
) -> Option<&'static Message> {
    let inner_expression = assertion.expression;
    as_assertion(inner_expression)?;
    let original_type = get_original_expression(assertion).ty();
    let cast_type = assertion.node.ty();
    if is_type_unchanged(assertion.type_annotation, inner_expression, original_type, cast_type)
        && !is_type_flag_set(cast_type, TypeFlags::ANY)
    {
        return Some(UNNECESSARY_ASSERTION);
    }
    let contextual_type = contextual_type?;
    // tsgolint keeps a double assertion between two type parameters if the first isn't constrained to the second.
    if cast_type.file().language().is_oxlint()
        && original_type != cast_type
        && is_type_parameter(original_type)
        && is_type_parameter(cast_type)
        && !tsgolint_is_constrained_to(original_type, cast_type, &mut IdSet::new())
    {
        return None;
    }
    (is_type_flag_set(inner_expression.ty(), TypeFlags::ANY | TypeFlags::UNKNOWN)
        && original_type.is_assignable_to(contextual_type))
    .then_some(CONTEXTUALLY_UNNECESSARY)
}

fn is_conceptually_literal(node: Expr) -> bool {
    matches!(
        node.kind(),
        ExprKind::Null
            | ExprKind::True
            | ExprKind::False
            | ExprKind::Number(_)
            | ExprKind::String(_)
            | ExprKind::BigInt(_)
            | ExprKind::Regex(_)
            | ExprKind::Array(_)
            | ExprKind::Object(_)
            | ExprKind::Template(_)
            | ExprKind::Class(_)
            | ExprKind::Fn(_)
            | ExprKind::Jsx(_)
    )
}

fn is_empty_object_type(ty: Type) -> bool {
    is_type_flag_set(ty, TypeFlags::NON_PRIMITIVE)
        || (ty.get_properties().is_empty()
            && ty.get_call_signatures().is_empty()
            && ty.get_construct_signatures().is_empty()
            && ty.get_string_index_type().is_none()
            && ty.get_number_index_type().is_none())
}

fn get_innermost_call(expression: Expr<'_>) -> Option<Call<'_>> {
    let mut expression = expression;
    loop {
        expression = match expression.kind() {
            ExprKind::Call(call) => return Some(call),
            ExprKind::Await(argument) | ExprKind::NonNull(argument) => argument,
            ExprKind::Binary {
                op: BinOp::Comma,
                right,
                ..
            } => right,
            _ => return None,
        };
    }
}

fn is_generic_call_with_inferred_type_arguments(expression: Expr) -> bool {
    get_innermost_call(expression)
        .is_some_and(|call| call.type_args().is_empty() && has_generic_call_signature(call.callee().ty()))
}

/// Returns the call or `new` that `node` is an argument of, and the argument's index.
fn as_argument(node: Expr<'_>) -> Option<(Call<'_>, usize)> {
    let Node::Expr(parent) = node.parent() else {
        return None;
    };
    let (ExprKind::Call(call) | ExprKind::New(call)) = parent.kind() else {
        return None;
    };
    let index = call.args().index_of_start(node.span().start)?;
    (call.args().get(index) == Some(node)).then_some((call, index))
}

fn is_argument_to_overloaded_function(assertion: Assertion) -> bool {
    let Some((call, arg_index)) = as_argument(assertion.node) else {
        return false;
    };
    // The callee of `foo?.bar(..)` can be `undefined`, and a union has no call signatures.
    let signatures = call.callee().ty().get_non_nullable_type().get_call_signatures();
    if signatures.len() <= 1 {
        return false;
    }
    let mut param_types: SmallVec<[Type; 4]> = SmallVec::new();
    for signature in signatures {
        let Some(param) = signature.parameters().get(arg_index) else {
            return true;
        };
        let param_type = param.get_type();
        let is_rest = param
            .value_declaration()
            .is_some_and(|it| it.kind() == SyntaxKind::Parameter && it.has_dot_dot_dot_token());
        let element_type = if is_rest { get_type_arguments(param_type).next() } else { None };
        param_types.push(element_type.unwrap_or(param_type));
    }
    if param_types.iter().all(|ty| Some(ty) == param_types.first()) {
        return false;
    }
    let uncast_type = assertion.expression.ty();
    !param_types.iter().all(|ty| uncast_type.is_assignable_to(*ty))
}

fn is_in_destructuring_declaration(node: Expr) -> bool {
    matches!(
        node.parent(),
        Node::VarDecl(declarator) if declarator.init() == Some(node)
            && matches!(declarator.pat().tag(), PatTag::Object | PatTag::Array)
    )
}

/// ESTree's `Property`, in an object or a pattern.
fn is_property(prop: Prop) -> bool {
    prop.kind() != PropKind::Spread && !prop.is_jsx_attribute() && !prop.is_import_attribute()
}

fn is_property_in_problematic_context(assertion: Assertion) -> bool {
    let node = assertion.node;
    let Node::Prop(parent) = node.parent() else {
        return false;
    };
    if !is_property(parent) || parent.value() != Some(node) {
        return false;
    }
    let Node::Expr(object_expr) = parent.parent() else {
        return false;
    };
    if object_expr.is_assignment_target() {
        return false;
    }
    if object_expr.contextual_type().is_some_and(|it| it.is_union()) {
        let Some(prop_contextual_type) = node.contextual_type() else {
            return true;
        };
        let non_nullable_contextual_type = prop_contextual_type.get_non_nullable_type();
        return non_nullable_contextual_type.is_union()
            || !assertion.expression.ty().is_assignable_to(non_nullable_contextual_type);
    }
    let is_satisfies = |node: Node| matches!(node, Node::Expr(e) if e.tag() == ExprTag::Satisfies);
    let object_parent = object_expr.parent();
    // tsgolint 7.0 also skips one that gets its context from another assertion: `{ a: "b" as C } as D`.
    let is_assertion = |node: Node| matches!(node, Node::Expr(e) if matches!(e.tag(), ExprTag::As | ExprTag::AsConst));
    let tool = node.file().language().tool();
    // Between the call and the `satisfies` ESLint has a `ChainExpression` around `f?.({})`, tsgolint a
    // `ParenthesizedExpression` around `(f({}))`.
    let is_child_of_satisfies = |call: Expr| match tool {
        Tool::Oxlint => !call.is_parenthesized() && is_satisfies(call.parent()),
        Tool::Eslint => !call.is_chain_root() && is_satisfies(call.parent()),
    };
    is_satisfies(object_parent)
        || tool == Tool::Oxlint && is_assertion(object_parent)
        || matches!(object_parent, Node::Expr(call) if call.tag() == ExprTag::Call && is_child_of_satisfies(call))
}

/// Returns the `AssignmentExpression` whose right side is `node`.
fn as_assigned_value(node: Expr<'_>) -> Option<(Expr<'_>, Option<BinOp>)> {
    let Node::Expr(parent) = node.parent() else {
        return None;
    };
    match parent.kind() {
        ExprKind::Assign { op, value, .. } if value == node && !parent.is_assignment_target() => Some((parent, op)),
        _ => None,
    }
}

fn is_assignment_in_non_statement_context(node: Expr) -> bool {
    as_assigned_value(node).is_some_and(|(assignment, _)| {
        !matches!(assignment.parent(), Node::Stmt(statement) if matches!(statement.kind(), StmtKind::Expr(_)))
    })
}

fn is_right_hand_side_of_logical_assignment(node: Expr) -> bool {
    matches!(as_assigned_value(node), Some((_, Some(BinOp::And | BinOp::Or | BinOp::Nullish))))
}

fn is_in_generic_context(node: Expr) -> bool {
    let mut seen_function = false;
    for current in Node::Expr(node).ancestors() {
        match current {
            // For tsgolint a method isn't a function expression, so it keeps looking further out.
            Node::Func(func)
                if !matches!(func.kind(), FnKind::Arrow | FnKind::Expr | FnKind::Decl)
                    && node.file().language().is_oxlint() => {}
            Node::Func(func) if func.has_body() && func.kind() != FnKind::StaticBlock => {
                if seen_function || !matches!(func.body(), FnBody::Expr(_)) {
                    return false;
                }
                seen_function = true;
            }
            Node::Expr(current) => {
                let (call, is_new) = match current.kind() {
                    ExprKind::Call(call) => (call, false),
                    ExprKind::New(call) => (call, true),
                    _ => continue,
                };
                let callee = call.callee();
                if !call.type_args().is_empty()
                    || (!is_new
                        && is_member_expression(callee)
                        && !callee.is_chain_root()
                        && call.args().around(node.span().start) == Some(node))
                {
                    continue;
                }
                if has_generic_call_signature(callee.ty()) {
                    return true;
                }
            }
            _ => {}
        }
    }
    false
}

fn has_phantom_type_argument_mismatch<'a>(node: Expr<'a>, uncast_type: Type<'a>, contextual_type: Type<'a>) -> bool {
    is_in_generic_context(node)
        && (has_phantom_type_arguments(uncast_type) || has_phantom_type_arguments(contextual_type))
        && !have_same_type_arguments(uncast_type, contextual_type)
}

/// True if the parent is a `TSAsExpression`, a `TSTypeAssertion`, a `SpreadElement` or a `TSSatisfiesExpression`.
fn has_parent_to_skip(node: Expr) -> bool {
    match node.parent() {
        Node::Expr(parent) => match parent.kind() {
            ExprKind::As { .. } | ExprKind::AsConst(_) | ExprKind::Satisfies { .. } => true,
            ExprKind::Spread(_) => !parent.is_assignment_target() && parent.jsx_container_span().is_none(),
            _ => false,
        },
        Node::Prop(parent) => {
            parent.kind() == PropKind::Spread
                && !parent.is_jsx_attribute()
                && !matches!(parent.parent(), Node::Expr(object) if object.is_assignment_target())
        }
        _ => false,
    }
}

/// tsgolint's `isPropertyInInferredCallbackReturn`: `a.map(b => ({ c: "d" as C }))`. The callback's return type is
/// inferred from the property's type.
fn tsgolint_is_property_in_inferred_callback_return(node: Expr) -> bool {
    let Node::Prop(parent) = node.parent() else {
        return false;
    };
    if parent.kind() != PropKind::Init || parent.value() != Some(node) {
        return false;
    }
    let Node::Expr(object) = parent.parent() else {
        return false;
    };
    object.tag() == ExprTag::Object
        && matches!(object.parent(), Node::Func(callback)
            if callback.is_arrow() && matches!(callback.body(), FnBody::Expr(body) if body == object))
        && is_in_generic_context(node)
}

/// tsgolint's `hasGenericInferenceParameterAtArgument`: true if the parameter's declared type has a type variable at
/// `element_path`, which leads from the argument inward.
fn tsgolint_has_generic_inference_parameter_at_argument<'a>(
    call: Expr<'a>,
    arg_index: usize,
    element_path: &mut dyn Iterator<Item = usize>,
) -> bool {
    let Some(declaration) = call.resolved_signature().and_then(|it| it.declaration()) else {
        return false;
    };
    let has_type_parameters = |node: TsNode| node.children().any(|it| it.kind() == SyntaxKind::TypeParameter);
    // A constructor signature's type parameters are the class's.
    if !has_type_parameters(declaration)
        && !(declaration.kind() == SyntaxKind::Constructor && declaration.parent().is_some_and(has_type_parameters))
    {
        return false;
    }
    let is_parameter =
        |it: &TsNode| it.kind() == SyntaxKind::Parameter && it.name().is_none_or(|name| name.text() != b"this");
    let params: SmallVec<[TsNode; 8]> = declaration.children().filter(is_parameter).collect();
    let param_index = arg_index.min(params.len().saturating_sub(1));
    let Some(param) = params.get(param_index) else {
        return false;
    };
    let Some(mut param_type) = param.type_node().map(TsNode::get_type_at_location) else {
        return false;
    };
    if param.has_dot_dot_dot_token() {
        let mut type_arguments = get_type_arguments(param_type);
        let last = type_arguments.len().saturating_sub(1);
        param_type = type_arguments.nth((arg_index - param_index).min(last)).unwrap_or(param_type);
    }
    // An optional parameter's symbol type includes `undefined`, so it isn't a tuple and has nothing at an index.
    let options = call.file().type_checker().compiler_options();
    let is_optional =
        param.has_question_token() && is_strict_compiler_option_enabled(options, CompilerOption::StrictNullChecks);
    for element_index in element_path.take(if is_optional { 0 } else { usize::MAX }) {
        let element_type = match param_type.is_tuple_type() {
            true => {
                let type_arguments = param_type.get_type_arguments();
                type_arguments.get(element_index.min(type_arguments.len().saturating_sub(1)))
            }
            false => param_type.get_number_index_type(),
        };
        match element_type {
            Some(element_type) => param_type = element_type,
            None => break,
        }
    }
    contains_type_variable(param_type)
}

/// tsgolint's `isNestedInArrayLiteralArgumentToGenericCall`: `new Map([["a", b as string]])`. Even if the context
/// accepts the element, that doesn't determine what's inferred from it.
fn tsgolint_is_nested_in_array_literal_argument_to_generic_call<'a>(
    node: Expr<'a>,
) -> bool {
    // From the innermost array outward.
    let mut element_path: SmallVec<[usize; 4]> = SmallVec::new();
    let mut child = Node::Expr(node);
    for current in Node::Expr(node).ancestors() {
        let element = std::mem::replace(&mut child, current);
        let array = match current {
            Node::Func(func) if matches!(func.kind(), FnKind::Expr | FnKind::Arrow) => return false,
            Node::Expr(array) => array,
            _ => continue,
        };
        let ExprKind::Array(elements) = array.kind() else {
            continue;
        };
        let is_element = |it: Expr<'a>| Node::Expr(it) == element;
        let element_index = elements.iter().position(is_element).unwrap_or_else(|| elements.len());
        element_path.push(element_index);

        let (argument, is_spread) = match array.parent() {
            Node::Expr(spread) if spread.tag() == ExprTag::Spread => (spread, true),
            _ => (array, false),
        };
        let Node::Expr(parent) = argument.parent() else {
            continue;
        };
        let (ExprKind::Call(call) | ExprKind::New(call)) = parent.kind() else {
            continue;
        };
        if !call.type_args().is_empty() {
            return false;
        }
        if call.callee() == argument {
            continue;
        }
        let arg_index = call.args().iter().position(|it| it == argument).unwrap_or_else(|| call.args().len());
        let (arg_index, skipped) = if is_spread { (arg_index + element_index, 1) } else { (arg_index, 0) };
        let mut element_path = element_path.into_iter().rev().skip(skipped);
        return tsgolint_has_generic_inference_parameter_at_argument(parent, arg_index, &mut element_path);
    }
    false
}

/// TypeScript's `getAssignmentReducedType`: the members of the union `declared` that remain after `assigned` is
/// assigned to a variable of that type.
fn get_assignment_reduced_type<'a>(declared: Type<'a>, assigned: Type<'a>) -> SmallVec<[Type<'a>; 8]> {
    if assigned.has_flags(TypeFlags::NEVER) {
        return SmallVec::new();
    }
    let members: SmallVec<[Type<'a>; 8]> = declared.types().iter().collect();
    let assigned: SmallVec<[Type<'a>; 8]> = union_constituents(assigned).iter().collect();
    if members == assigned {
        return members;
    }
    let accepts_some = |target: &Type<'a>| assigned.iter().any(|it| it.is_assignable_to(*target));
    let left: SmallVec<[Type<'a>; 8]> = members.iter().copied().filter(accepts_some).collect();
    match assigned.iter().all(|it| left.iter().any(|target| it.is_assignable_to(*target))) {
        true => left,
        false => members,
    }
}

/// tsgolint's `isInNarrowingAssignment`, for an assertion that's the whole assigned value. `a = b as C;` narrows `a`
/// for the following statements, so the fact that `a` accepts `b` doesn't make the assertion unnecessary.
fn tsgolint_is_in_narrowing_assignment<'a>(node: Expr<'a>, uncast_type: Type<'a>, cast_type: Type<'a>) -> bool {
    // Walk up to the assignment whose value is `node`, or contains it: `a = b && (a as C)`, `[a] = [a as C]`. Other
    // kinds of values aren't handled, so this skips more than tsgolint does.
    let (mut current, mut is_in_literal) = (node, false);
    let target = loop {
        let parent = match current.parent() {
            Node::Expr(parent) => parent,
            Node::Prop(property) if property.value() == Some(current) => match property.parent() {
                Node::Expr(object) => object,
                _ => return false,
            },
            _ => return false,
        };
        match parent.kind() {
            ExprKind::Binary { op: BinOp::Or | BinOp::Nullish, left, .. } if left == current && !is_in_literal => {
                // These discard `null` and `undefined` themselves.
                if uncast_type.get_non_nullable_type() == cast_type.get_non_nullable_type() {
                    return false;
                }
            }
            ExprKind::Binary { op: BinOp::And | BinOp::Or | BinOp::Nullish, .. } => {}
            ExprKind::Binary { op: BinOp::Comma, right, .. } if right == current => {}
            ExprKind::Cond { test, .. } if test != current => {}
            ExprKind::Array(_) | ExprKind::Object(_) | ExprKind::Spread(_) if !parent.is_assignment_target() => {
                is_in_literal = true;
            }
            ExprKind::Assign { op: None, target, value } if value == current && !parent.is_assignment_target() => {
                break target;
            }
            _ => return false,
        }
        current = parent;
    };
    let receiver_type = match (is_in_literal, target.tag()) {
        (false, _) => target.ty(),
        (true, ExprTag::Array | ExprTag::Object) => match node.contextual_type() {
            Some(it) => it,
            None => return false,
        },
        (true, _) => return false,
    };
    let receiver_type = receiver_type.get_base_constraint_of_type().unwrap_or(receiver_type);
    receiver_type.is_union()
        && get_assignment_reduced_type(receiver_type, uncast_type)
            != get_assignment_reduced_type(receiver_type, cast_type)
}

fn should_skip_contextual_type_fallback<'a>(
    assertion: Assertion<'a>,
    cast_is_any: bool,
    (uncast_type, cast_type): (Type<'a>, Type<'a>),
) -> bool {
    let Assertion { node, expression, .. } = assertion;
    if node.file().language().is_oxlint() && tsgolint_is_in_narrowing_assignment(node, uncast_type, cast_type) {
        return true;
    }
    if cast_is_any {
        let is_in_logical_expression = matches!(
            node.parent(),
            Node::Expr(parent) if matches!(
                parent.kind(),
                ExprKind::Binary { op: BinOp::And | BinOp::Or | BinOp::Nullish, .. }
            )
        );
        return is_in_logical_expression
            || is_in_generic_context(node)
            || node.file().language().is_oxlint() && is_property_in_problematic_context(assertion);
    }
    // A template with expressions can be widened to `string` even if the contextual type still accepts it.
    if is_template_literal_with_expressions(expression)
        || has_parent_to_skip(node)
        || expression.tag() == ExprTag::Array
        || is_in_destructuring_declaration(node)
        || is_property_in_problematic_context(assertion)
        || is_assignment_in_non_statement_context(node)
        || is_right_hand_side_of_logical_assignment(node)
        || is_argument_to_overloaded_function(assertion)
        || node.file().language().is_oxlint() && tsgolint_is_property_in_inferred_callback_return(node)
    {
        return true;
    }
    is_in_generic_context(node)
        && !is_conceptually_literal(get_original_expression(assertion))
        && !matches!(node.parent(), Node::Prop(parent) if is_property(parent))
}

fn get_uncast_type(expression: Expr<'_>) -> Type<'_> {
    let tool = expression.file().language().tool();
    // For an IIFE, the function's return type. ESLint has a `ChainExpression` around an optional call, tsgolint
    // doesn't.
    if let ExprKind::Call(call) = expression.kind()
        && (tool == Tool::Oxlint || !expression.is_chain_root())
        && let Some(callee) = call.callee().as_fn()
        && let Some(signature) = call.callee().ty().get_call_signatures().first()
    {
        let return_type = signature.get_return_type();
        // tsgolint's `utils.IsTypeFlagSet` checks the type's own flags, so a union with `undefined` is left as is.
        let is_undefined = match tool {
            Tool::Oxlint => return_type.has_flags(TypeFlags::UNDEFINED),
            Tool::Eslint => is_type_flag_set(return_type, TypeFlags::UNDEFINED),
        };
        // The type inferred for `() => {}` should be `void`.
        if callee.return_type().is_none() && is_undefined {
            return expression.file().type_checker().get_void_type();
        }
        return return_type;
    }
    // tsgolint 7.0: a call's type arguments aren't inferred from the asserted type.
    if tool == Tool::Oxlint {
        let (mut call, mut awaits) = (expression, 0);
        while let ExprKind::Await(argument) = call.kind() {
            (call, awaits) = (argument, awaits + 1);
        }
        if let ExprKind::Call(it) | ExprKind::New(it) | ExprKind::TaggedTemplate(it) = call.kind()
            && it.type_args().is_empty()
        {
            let ty = call.context_free_type_of_freshly_resolved_call();
            return (0..awaits).fold(ty, |ty, _| ty.get_awaited_type().unwrap_or(ty));
        }
    }
    expression.ty()
}

/// Looks for a call that infers its type arguments. It skips functions and assertions, which have their own contextual
/// types.
#[derive(Default)]
struct InferringCallFinder {
    /// The number of enclosing functions and assertions.
    hidden: u32,
    is_found: bool,
}

impl InferringCallFinder {
    fn hides(node: Node) -> bool {
        matches!(node, Node::Expr(e) if e.as_fn().is_some()
            || matches!(e.tag(), ExprTag::As | ExprTag::AsConst | ExprTag::Satisfies))
    }
}

impl<'a> Visitor<'a> for InferringCallFinder {
    fn enter(&mut self, node: Node<'a>) {
        self.hidden += u32::from(Self::hides(node));
        if self.hidden == 0
            && !self.is_found
            && let Node::Expr(e) = node
            && type_arguments_of(e) == TypeArguments::Inferred
        {
            // If its type is the same without a contextual type, the assertion doesn't affect it.
            self.is_found = e.context_free_type_of_freshly_resolved_call() != e.ty();
        }
    }

    fn exit(&mut self, node: Node<'a>) {
        self.hidden = self.hidden.saturating_sub(u32::from(Self::hides(node)));
    }
}

#[derive(Copy, Clone, PartialEq, Eq)]
enum TypeArguments {
    Inferred,
    /// They're written out, or there are no type parameters.
    NotInferred,
    /// It isn't a call, a `new` or a tagged template, or the signature it resolves to has no declaration.
    Unknown,
}

fn type_arguments_of(node: Expr) -> TypeArguments {
    let (ExprKind::Call(call) | ExprKind::New(call) | ExprKind::TaggedTemplate(call)) = node.kind() else {
        return TypeArguments::Unknown;
    };
    if !call.type_args().is_empty() {
        return TypeArguments::NotInferred;
    }
    let Some(declaration) = node.resolved_signature().and_then(|it| it.declaration()) else {
        return TypeArguments::Unknown;
    };
    // A constructor signature's type parameters are the class's.
    let generic = match declaration.kind() {
        SyntaxKind::Constructor => declaration.parent(),
        _ => Some(declaration),
    };
    let mut parts = generic.into_iter().flat_map(TsNode::children);
    match parts.any(|it| it.kind() == SyntaxKind::TypeParameter) {
        true => TypeArguments::Inferred,
        false => TypeArguments::NotInferred,
    }
}

/// `Array.from(a.querySelectorAll("b")) as C[]`: the asserted type also becomes the inner call's contextual type,
/// through the outer call's type parameters. Such an assertion isn't reported.
fn asserted_type_reaches_call_in_arguments(expression: Expr) -> bool {
    let mut call = expression;
    while let ExprKind::Await(argument) = call.kind() {
        call = argument;
    }
    let (ExprKind::Call(it) | ExprKind::New(it) | ExprKind::TaggedTemplate(it)) = call.kind() else {
        return false;
    };
    // Without type parameters to infer, an argument's contextual type doesn't depend on the assertion.
    let type_arguments = type_arguments_of(call);
    if type_arguments == TypeArguments::NotInferred {
        return false;
    }
    // Arguments can be matched to parameters if nothing is spread.
    let is_by_index = type_arguments == TypeArguments::Inferred
        && !matches!(call.kind(), ExprKind::TaggedTemplate(_))
        && !it.args().iter().any(|argument| argument.tag() == ExprTag::Spread);
    let mut calls = InferringCallFinder::default();
    for (index, argument) in it.args().iter().enumerate() {
        // The same goes for a parameter without a type variable.
        if !is_by_index || tsgolint_has_generic_inference_parameter_at_argument(call, index, &mut std::iter::empty()) {
            walk_node(Node::Expr(argument), &mut calls);
        }
    }
    calls.is_found
}

/// `a + b as T * c` is `(a + b) * c` without the assertion `node`, and `-a as T ** b` is `(-a) ** b`.
fn operand_needs_parentheses(node: Expr, mut operand: Expr) -> bool {
    // The fix of an assertion in the operand can be applied together with the one of `node`.
    while !operand.is_parenthesized()
        && !operand.is_angle_bracket_assertion()
        && let ExprKind::As { expr, .. } | ExprKind::AsConst(expr) | ExprKind::Satisfies { expr, .. } = operand.kind()
    {
        operand = expr;
    }
    if node.is_parenthesized() || operand.is_parenthesized() {
        return false;
    }
    let Node::Expr(parent) = node.parent() else {
        return false;
    };
    let ExprKind::Binary { op, left, .. } = parent.kind() else {
        return false;
    };
    let precedence = match operand.is_angle_bracket_assertion() {
        true => UNARY_PRECEDENCE,
        false => get_operand_precedence(operand),
    };
    // The left side of `**` is an update expression.
    let is_lower = precedence < get_precedence(parent) || op == BinOp::Pow && precedence <= UNARY_PRECEDENCE;
    left == node && is_lower || would_compare_type_arguments(node, operand)
}

/// `f<A> as T + b` would be `(f < A) > +b` without the assertion `node`.
fn would_compare_type_arguments(node: Expr, operand: Expr) -> bool {
    use BinOp::{Add, EqEq, EqEqEq, Ge, Gt, Lt, Shr, Sub, UShr};
    let Node::Expr(parent) = node.parent() else {
        return false;
    };
    let ExprKind::Binary { op, left, .. } = parent.kind() else {
        return false;
    };
    let file = node.file();
    let is_before_operator = match op {
        Add | Sub | Lt | Gt | Ge | Shr | UShr => true,
        // `>==` is read as `>=` and `=`.
        EqEq | EqEqEq => file.token_after(node).is_some_and(|it| it.start() == node.span().end),
        _ => false,
    };
    left == node
        && is_before_operator
        && !node.is_parenthesized()
        && operand.tag() != ExprTag::Jsx
        && file.last_token(operand).is_some_and(|it| it.text().ends_with(b">"))
}

/// [`get_precedence`], with one for `a!` and `f<T>` too.
fn get_operand_precedence(operand: Expr) -> i32 {
    match operand.kind() {
        ExprKind::NonNull(_) | ExprKind::Instantiation { .. } => get_precedence(operand).max(UNARY_PRECEDENCE + 1),
        _ => get_precedence(operand),
    }
}

fn is_as_or_satisfies(e: Expr) -> bool {
    matches!(e.kind(), ExprKind::As { .. } | ExprKind::AsConst(_) | ExprKind::Satisfies { .. })
        && !e.is_angle_bracket_assertion()
}

/// True for `a as T ** b`, whose `as` would take `c % a` in `c % a as T ** b`.
fn starts_with_operand_of_as(mut operand: Expr) -> bool {
    while let ExprKind::Binary { left, .. } = operand.kind()
        && !left.is_parenthesized()
    {
        operand = left;
    }
    is_as_or_satisfies(operand)
}

/// True for `a ^ b as T`, whose type would be `T | c` in `a ^ b as T | c`.
fn ends_with_type(mut operand: Expr) -> bool {
    while let ExprKind::Binary { right, .. } = operand.kind()
        && !right.is_parenthesized()
    {
        operand = right;
    }
    is_as_or_satisfies(operand)
}

/// True if `operand`, which is in parentheses, has to stay in them in the place of `node`.
fn parentheses_are_needed(node: Expr, operand: Expr) -> bool {
    let highest = match node.parent() {
        _ if node.is_parenthesized() => return false,
        Node::Expr(parent) => match parent.kind() {
            ExprKind::Binary { op: BinOp::Pow, .. }
            | ExprKind::Unary { .. }
            | ExprKind::Await(_)
            | ExprKind::As { .. }
            | ExprKind::AsConst(_)
            | ExprKind::Satisfies { .. } => UNARY_PRECEDENCE,
            // `a && b ?? c` is a syntax error.
            ExprKind::Binary { op: BinOp::Nullish, .. } => get_binary_operator_precedence(BinOp::And),
            ExprKind::Binary { .. } | ExprKind::Cond { .. } => get_precedence(parent),
            _ => get_binary_operator_precedence(BinOp::Comma),
        },
        _ => get_binary_operator_precedence(BinOp::Comma),
    };
    get_operand_precedence(operand) <= highest
        || would_compare_type_arguments(node, operand)
        || starts_with_operand_of_as(operand) && get_binary_operator_precedence(BinOp::Lt) <= highest
        || ends_with_type(operand) && matches!(node.parent(), Node::Expr(it) if it.tag() == ExprTag::Binary)
}

/// True if `first`, at the start of `node`, would continue the token before it: `-` and `-a`, `typeof` and `a`.
fn joins_token_before<'a>(node: Expr<'a>, first: impl Into<TokenOrText<'a>>) -> bool {
    let before = node.file().token_before(node);
    before.is_some_and(|it| it.end() == node.span().start && !can_tokens_be_adjacent(it, first))
}

/// What to write before the operand of `node` to put it in parentheses.
fn opening_parenthesis(node: Expr) -> &'static str {
    let needs_semicolon = || needs_preceding_semicolon(node) || follows_assertion(node);
    match is_start_of_expression_statement(node) && needs_semicolon() {
        true => ";(",
        false => "(",
    }
}

/// True if the token before `node` ends an `a as T`, whose fix can be applied together with the one of `node` and doesn't
/// add a `;` itself.
fn follows_assertion(node: Expr) -> bool {
    let file = node.file();
    file.token_before(node).is_some_and(|before| {
        let at = get_node_by_range_index(file, before.start());
        // The type in `a as (T)` ends before the `)`.
        std::iter::once(at)
            .chain(at.ancestors())
            .take_while(|it| it.span().end <= before.end())
            .any(|it| {
                matches!(it, Node::Expr(e) if matches!(e.tag(), ExprTag::As | ExprTag::AsConst)
                    && e.span().end == before.end()
                    && semicolon_in_place_of_type(e).is_empty())
            })
    })
}

fn fix_assertion<'a>(fixer: Fixer<'a>, assertion: Assertion<'a>) -> Option<Vec<Fix>> {
    let file = fixer.file();
    let Assertion {
        node,
        expression,
        type_annotation,
    } = assertion;
    if node.is_angle_bracket_assertion() {
        let type_annotation = match type_annotation {
            Some(it) => it.span(),
            None => node.const_keyword_span()?,
        };
        let opening_angle_bracket = file.tokens_before(type_annotation).find(|it| it.is_punctuator("<"))?;
        let closing_angle_bracket = file.tokens_after(type_annotation).find(|it| it.is_punctuator(">"))?;
        // Without the angle brackets the operand starts where the assertion did. There a `{`, a `function` or a `class`
        // can be mistaken for a block or a declaration.
        let first_operand_token = file.token_after(closing_angle_bracket)?;
        let needs_parens = is_start_of_expression_statement_needing_parentheses(node, &first_operand_token)
            || is_start_of_arrow_function_body_needing_parentheses(node, &first_operand_token)
            || joins_token_before(node, first_operand_token);
        let remove = fixer.remove(Span::new(opening_angle_bracket.start(), closing_angle_bracket.end()));
        return Some(match needs_parens {
            true => vec![fixer.insert_before(node, "("), remove, fixer.insert_after(node, ")")],
            false => vec![remove],
        });
    }
    let as_token = file.tokens_after(expression).find(|it| it.kind() == TokenKind::Identifier && it.is("as"))?;
    let token_before_as = file.tokens_before(as_token).with_comments().next()?;
    let remove = fixer.replace(
        Span::new(token_before_as.end(), node.span().end),
        semicolon_in_place_of_type(node),
    );
    Some(match operand_needs_parentheses(node, expression) {
        true => vec![
            fixer.insert_before(expression, opening_parenthesis(node)),
            fixer.insert_after(expression, ")"),
            remove,
        ],
        false => vec![remove],
    })
}

/// `node` is the range of a `TSNonNullExpression`, which ends with its `!`.
fn fix_non_null_assertion(fixer: Fixer, node: Span) -> Fix {
    fixer.remove(Span::new(node.end.saturating_sub(1), node.end))
}

impl NoUnnecessaryTypeAssertion {
    fn check_assertion<'a>(&self, node: Expr<'a>, cx: &mut Cx<'a, Self>) {
        let Some(assertion) = as_assertion(node) else {
            return;
        };
        let Assertion {
            expression,
            type_annotation,
            ..
        } = assertion;
        let type_annotation_text = type_annotation.map_or(&b"const"[..], |it| it.text());
        if self.types_to_ignore.iter().any(|it| it == type_annotation_text) {
            return;
        }

        let cast_type = node.ty();
        let cast_type_is_literal = is_type_literal(cast_type);
        let type_annotation_is_const_assertion = type_annotation.is_none();
        if !self.check_literal_const_assertions && cast_type_is_literal && type_annotation_is_const_assertion {
            return;
        }

        let mut uncast_type = get_uncast_type(expression);
        if cast_type.is_unresolved() || uncast_type.is_unresolved() {
            return;
        }
        if cx.language().is_oxlint() && asserted_type_reaches_call_in_arguments(expression) {
            return;
        }
        // If an identifier with a conditional type has its constraint as its type, tsgolint uses the declared type.
        if cx.language().is_oxlint()
            && uncast_type == cast_type
            && expression.tag() == ExprTag::Ident
            && let Some(symbol_type) = expression.ts_symbol().map(|symbol| symbol.get_type())
            && symbol_type.has_flags(TypeFlags::CONDITIONAL)
        {
            uncast_type = symbol_type;
        }
        let would_same_type_be_inferred = match cast_type_is_literal {
            true => is_implicitly_narrowed_literal_declaration(assertion),
            false => !type_annotation_is_const_assertion,
        };
        if would_same_type_be_inferred
            && is_type_unchanged(type_annotation, expression, uncast_type, cast_type)
        {
            if !cx.language().is_oxlint() && is_generic_call_with_inferred_type_arguments(expression) {
                cx.report(node, CONTEXTUALLY_INFERRED_TYPE_ARGUMENTS);
            } else {
                let is_safe = || can_replace_assertion(node, expression);
                let report = cx.report(node, UNNECESSARY_ASSERTION);
                report.fix_where_safe(is_safe, |fixer| fix_assertion(fixer, assertion));
            }
            return;
        }

        let cast_is_any = is_type_flag_set(cast_type, TypeFlags::ANY) && !has_parent_to_skip(node);
        let types = (uncast_type, cast_type);
        let skips_contextual_type = should_skip_contextual_type_fallback(assertion, cast_is_any, types)
            || cx.language().is_oxlint()
                && !cast_is_any
                && tsgolint_is_nested_in_array_literal_argument_to_generic_call(node);
        let contextual_type = match skips_contextual_type {
            true => None,
            false => node.contextual_type(),
        };

        if let Some(contextual_type) = contextual_type {
            let contextual_type_is_any = is_type_flag_set(contextual_type, TypeFlags::ANY);
            let any_involved_in_contextual_check = || match contextual_type_is_any {
                true => as_argument(node).is_some() && !contains_any(cast_type),
                false => !contains_any(contextual_type),
            };
            let is_nullish_literal_to_union = cast_type.is_union()
                && (expression.tag() == ExprTag::Null || expression.is_ident("undefined"));
            let is_contextually_unnecessary = !type_annotation_is_const_assertion
                && !is_nullish_literal_to_union
                && !contextual_type.is_unresolved()
                && !contains_any(uncast_type)
                && any_involved_in_contextual_check()
                && !has_phantom_type_argument_mismatch(node, uncast_type, contextual_type)
                && (cast_is_any || !generics_mismatch(uncast_type, contextual_type))
                && (contextual_type_is_any || uncast_type.is_assignable_to(contextual_type));
            if is_contextually_unnecessary {
                let is_safe = || can_replace_assertion(node, expression);
                let report = cx.report(node, CONTEXTUALLY_UNNECESSARY);
                report.fix_where_safe(is_safe, |fixer| fix_assertion(fixer, assertion));
                return;
            }
        }

        if let Some(message) = is_double_assertion_unnecessary(assertion, contextual_type) {
            let original_expr = get_original_expression(assertion);
            let is_safe = || can_replace_assertion(node, original_expr);
            cx.report(node, message).fix_where_safe(is_safe, |fixer| {
                let text = original_expr.text();
                let is_body_of_arrow_function = matches!(
                    node.parent(),
                    Node::Func(func) if matches!(func.body(), FnBody::Expr(body) if body == node)
                );
                // In `-<T>(a + b as U)` and `(a + b as T) as U as T` the parentheses are around the inner assertion.
                let is_grouped = node.is_angle_bracket_assertion()
                    || std::iter::successors(Some(assertion.expression), |it| as_assertion(*it).map(|it| it.expression))
                        .any(|it| it.is_parenthesized());
                let needs_parens = original_expr.tag() == ExprTag::Object && is_body_of_arrow_function
                    || is_grouped && parentheses_are_needed(node, original_expr)
                    || operand_needs_parentheses(node, original_expr)
                    || joins_token_before(node, text);
                let semicolon = semicolon_in_place_of_type(node).as_bytes();
                match needs_parens {
                    true => fixer.replace(
                        node,
                        [opening_parenthesis(node).as_bytes(), text, b")", semicolon].concat(),
                    ),
                    false => fixer.replace(node, [text, semicolon].concat()),
                }
            });
        }
    }

    fn check_non_null_assertion<'a>(&self, node: Expr<'a>, cx: &mut Cx<'a, Self>) {
        let ExprKind::NonNull(expression) = node.kind() else {
            return;
        };
        // `x!!` is one node here. For ESLint it's `x!` inside another assertion, and each one is checked.
        let mut inner = node.inner_non_null_spans();
        let innermost = inner.next();
        let is_run = innermost.is_some();
        let outermost = node.span();

        let actual_type = expression.ty();
        let is_resolved = !actual_type.is_unresolved();
        let constrained_type = get_constrained_type_at_location(expression);
        // A type parameter's constraint can be `any`, which is nullable, while TypeScript treats the type parameter
        // itself as what it is.
        let is_nullable = is_nullable_type(constrained_type) || is_nullable_type(actual_type);
        // In a run, the operand type of every assertion after the first: the type of the previous one.
        let asserted_type = node.ty();
        if let Some(innermost) = innermost
            && is_resolved
        {
            // We don't know what an assertion accepts, so `x!` is only reported if `x` can't be null.
            if !is_nullable && !(expression.tag() == ExprTag::Ident && is_possibly_used_before_assigned(expression)) {
                cx.report(innermost, UNNECESSARY_ASSERTION).fix(|fixer| fix_non_null_assertion(fixer, innermost));
            }
            if !is_nullable_type(asserted_type) {
                for between in inner {
                    cx.report(between, UNNECESSARY_ASSERTION).fix(|fixer| fix_non_null_assertion(fixer, between));
                }
            }
        }

        if let Node::Expr(parent) = node.parent()
            && let ExprKind::Assign { op: None, target, .. } = parent.kind()
            && !parent.is_assignment_target()
        {
            if target == node {
                cx.report(node, CONTEXTUALLY_UNNECESSARY).fix(|fixer| fix_non_null_assertion(fixer, outermost));
            }
            // The assigned value isn't checked. An assertion that the assignment doesn't need can still change the
            // variable's type in the code that follows.
            return;
        }
        if !is_resolved {
            return;
        }
        let (actual_type, constrained_type, is_nullable) = match is_run {
            true => (asserted_type, asserted_type, is_nullable_type(asserted_type)),
            false => (actual_type, constrained_type, is_nullable),
        };

        if !is_nullable {
            if !is_run && expression.tag() == ExprTag::Ident && is_possibly_used_before_assigned(expression) {
                return;
            }
            cx.report(node, UNNECESSARY_ASSERTION).fix(|fixer| fix_non_null_assertion(fixer, outermost));
            return;
        }

        // It's nullable. Does the receiver accept that?
        if constrained_type != actual_type {
            return;
        }
        let Some(contextual_type) = get_contextual_type(node) else {
            return;
        };
        if is_type_flag_set(constrained_type, TypeFlags::UNKNOWN)
            && !is_type_flag_set(contextual_type, TypeFlags::UNKNOWN)
        {
            return;
        }
        // `null` isn't assignable to `undefined`, so each of them has to be accepted.
        let is_valid = [TypeFlags::UNDEFINED, TypeFlags::NULL, TypeFlags::VOID]
            .into_iter()
            .all(|flag| !is_type_flag_set(constrained_type, flag) || is_type_flag_set(contextual_type, flag));
        if is_valid {
            let is_safe = || can_replace_assertion(node, expression);
            let report = cx.report(node, CONTEXTUALLY_UNNECESSARY);
            report.fix_where_safe(is_safe, |fixer| fix_non_null_assertion(fixer, outermost));
        }
    }
}

impl Rule for NoUnnecessaryTypeAssertion {
    const META: Meta = Meta::typescript("no-unnecessary-type-assertion", Kind::Suggestion)
        .fixable(Fixable::Code)
        .presets(Presets::RECOMMENDED_TYPE_CHECKED)
        .requires_types();
    const ON: On = On::new().exprs(&[ExprTag::As, ExprTag::AsConst, ExprTag::NonNull]);
    no_state!();

    fn new(options: &Options) -> Self {
        let options = options.object(0);
        NoUnnecessaryTypeAssertion {
            check_literal_const_assertions: options.bool_or("checkLiteralConstAssertions", false),
            types_to_ignore: options.strings("typesToIgnore").into_iter().map(|it| it.as_bytes().to_vec()).collect(),
        }
    }

    fn expr<'a>(&self, expr: Expr<'a>, cx: &mut Cx<'a, Self>) {
        match expr.tag() {
            ExprTag::As | ExprTag::AsConst => self.check_assertion(expr, cx),
            ExprTag::NonNull => self.check_non_null_assertion(expr, cx),
            _ => {}
        }
    }
}
