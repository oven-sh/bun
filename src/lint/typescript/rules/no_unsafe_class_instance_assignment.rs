use bun_lint::prelude::*;
use bun_lint::types::tsutils::{
    intersection_constituents, is_object_type, is_type_reference, is_union_or_intersection_type,
};
use bun_lint::types::utils::matches_type_or_base_type;
use bun_lint::types::{IdMap, IdSet, IndexKind, ObjectFlags, Type, TypeFlags};
use rustc_hash::FxHashMap;

/// Disallow assigning non-instance values to class instance typed locations.
pub struct NoUnsafeClassInstanceAssignment;

const NON_INSTANCE: &Message = &Message::new(
    "nonInstance",
    "This value is used where an instance of class `{{type}}` is expected, but was not created by its constructor.",
);
const OBJECT_LITERAL: &Message = &Message::new(
    "objectLiteral",
    "This object literal is used where an instance of class `{{type}}` is expected.",
);

type Context<'a> = Cx<'a, NoUnsafeClassInstanceAssignment>;

/// A type whose parts nest deeper than this is infinite, like `type A<T> = { [key: string]: A<T[]> }`. Upstream follows
/// such a type until it overflows its stack.
const MAX_TYPE_DEPTH: u32 = 1000;

#[derive(Default)]
pub struct State<'a> {
    /// Caches [`ClassSearch::contains_class`] of a type. `None` for an infinite type. Most sites expect a type without a
    /// class, and few distinct ones.
    expects_class: IdMap<Type<'a>, Option<bool>>,
    /// Caches [`find_violation`] of a site's type and the type that's expected there, for a literal and for anything
    /// else. Comparing two unions takes a question to the type checker per pair of their members, and code that passes
    /// one such union around has many sites with the same two types.
    violations: FxHashMap<(Type<'a>, Type<'a>, bool), Option<Type<'a>>>,
    /// The comparisons in progress, outermost first. A recursive type would otherwise be compared with itself endlessly.
    active_comparisons: Vec<(Type<'a>, Type<'a>)>,
    /// True if a type at the site being checked turned out to be infinite. Nothing is reported for the site then.
    is_infinite: bool,
}

/// The declared type of the class that `ty` is or instantiates.
fn get_class_target(ty: Type<'_>) -> Option<Type<'_>> {
    if !is_object_type(ty) {
        return None;
    }
    let target = match is_type_reference(ty) {
        true => ty.target().unwrap_or(ty),
        false => ty,
    };
    target
        .object_flags()
        .contains(ObjectFlags::CLASS)
        .then_some(target)
}

/// `ty` if it's a class instance type, otherwise the first class instance type that it extends.
fn get_nominal_class(ty: Type<'_>) -> Option<Type<'_>> {
    // Only an object type is a class or has base types.
    if !is_object_type(ty) {
        return None;
    }
    let mut found = None;
    matches_type_or_base_type(
        |candidate| {
            if get_class_target(candidate).is_some() {
                found = Some(candidate);
            }
            found.is_some()
        },
        ty,
    );
    found
}

fn resolve_constraint(ty: Type<'_>) -> Option<Type<'_>> {
    match ty.has_flags(TypeFlags::INSTANTIABLE) {
        true => ty.get_base_constraint_of_type(),
        false => Some(ty),
    }
}

/// One search of a type for a class.
#[derive(Default)]
struct ClassSearch<'a> {
    seen: IdSet<Type<'a>>,
    depth: u32,
    /// True if the type turned out to be infinite. Nothing else is searched then.
    is_infinite: bool,
}

impl<'a> ClassSearch<'a> {
    /// True if a value of type `ty` is, or has in a type argument or behind an index signature, a class instance.
    fn contains_class(&mut self, ty: Type<'a>) -> bool {
        // Every other type is a primitive, whose apparent type has neither a class nor a class behind an index
        // signature.
        const CAN_CONTAIN_CLASS: TypeFlags = TypeFlags::OBJECT
            .union(TypeFlags::UNION_OR_INTERSECTION)
            .union(TypeFlags::INSTANTIABLE);
        if !ty.has_flags(CAN_CONTAIN_CLASS) {
            return false;
        }
        self.is_infinite |=
            self.depth == MAX_TYPE_DEPTH || !bun_core::StackCheck::init().is_safe_to_recurse();
        if self.is_infinite || !self.seen.insert(ty) {
            return false;
        }
        self.depth += 1;
        let found = self.contains_class_at_this_depth(ty);
        self.depth -= 1;
        found
    }

    fn contains_class_at_this_depth(&mut self, ty: Type<'a>) -> bool {
        let Some(resolved) = resolve_constraint(ty) else {
            return false;
        };
        if is_union_or_intersection_type(resolved) {
            return resolved
                .types()
                .iter()
                .any(|part| self.contains_class(part));
        }
        get_nominal_class(resolved).is_some()
            || (is_type_reference(resolved)
                && resolved
                    .get_type_arguments()
                    .iter()
                    .any(|type_argument| self.contains_class(type_argument)))
            || resolved
                .get_index_infos()
                .any(|index_info| self.contains_class(index_info.ty()))
    }
}

/// True if `ty` [contains a class](ClassSearch::contains_class). For an infinite type it's false, and the site is given
/// up.
fn expects_class<'a>(cx: &mut Context<'a>, ty: Type<'a>) -> bool {
    let found = *cx.state.expects_class.get_or_insert_with(ty, || {
        let mut search = ClassSearch::default();
        let found = search.contains_class(ty);
        (!search.is_infinite).then_some(found)
    });
    cx.state.is_infinite |= found.is_none();
    found == Some(true)
}

/// True if `source` is an instance of the class `class_type` or of a class that extends it. A mapped type counts as
/// one: `Readonly<Point>` of an instance is still that instance.
fn is_instance_of<'a>(source: Type<'a>, class_type: Type<'a>) -> bool {
    let class_target = get_class_target(class_type);
    intersection_constituents(source).iter().any(|part| {
        (is_object_type(part) && part.object_flags().contains(ObjectFlags::MAPPED))
            || matches_type_or_base_type(|ty| get_class_target(ty) == class_target, part)
    })
}

/// True if `target` is a union with the member `source`. Such a value violates nothing: it's compared with that member
/// too, and a type doesn't violate itself.
fn is_member_of_union<'a>(source: Type<'a>, target: Type<'a>) -> bool {
    target.is_union()
        && !source.has_flags(TypeFlags::INSTANTIABLE)
        && target.types().contains(source)
}

/// Returns the class that `target` expects an instance of and `source` isn't one of.
fn find_violation<'a>(
    cx: &mut Context<'a>,
    source: Type<'a>,
    target: Type<'a>,
    shallow: bool,
) -> Option<Type<'a>> {
    if cx.state.is_infinite {
        return None;
    }
    let resolved_source = resolve_constraint(source)?;
    let resolved_target = resolve_constraint(target)?;
    if resolved_source == resolved_target
        || resolved_source.has_flags(TypeFlags::ANY | TypeFlags::UNKNOWN | TypeFlags::NEVER)
        || is_member_of_union(resolved_source, resolved_target)
        || !expects_class(cx, resolved_target)
        || cx
            .state
            .active_comparisons
            .contains(&(resolved_source, resolved_target))
    {
        return None;
    }
    cx.state.is_infinite |= cx.state.active_comparisons.len() == MAX_TYPE_DEPTH as usize
        || !bun_core::StackCheck::init().is_safe_to_recurse();
    if cx.state.is_infinite {
        return None;
    }
    cx.state
        .active_comparisons
        .push((resolved_source, resolved_target));
    let violation = find_resolved_violation(cx, resolved_source, resolved_target, shallow);
    cx.state.active_comparisons.pop();
    violation
}

fn find_resolved_violation<'a>(
    cx: &mut Context<'a>,
    resolved_source: Type<'a>,
    resolved_target: Type<'a>,
    shallow: bool,
) -> Option<Type<'a>> {
    if resolved_source.is_union() {
        return resolved_source
            .types()
            .iter()
            .filter(|&part| {
                !is_member_of_union(part, resolved_target) && part.is_assignable_to(resolved_target)
            })
            .find_map(|part| find_violation(cx, part, resolved_target, shallow));
    }

    if !is_object_type(resolved_source)
        && !(resolved_source.is_intersection()
            && !resolved_source
                .is_assignable_to(resolved_source.file().type_checker().get_never_type()))
    {
        return None;
    }

    if resolved_target.is_union() {
        // The source has to violate every member of the union that it's assignable to, and each has to expect a class:
        // `const point: Point | { x: number } = { x: 1 };` is fine.
        let mut first_violation = None;
        for candidate in resolved_target.types() {
            if !resolved_source.is_assignable_to(candidate) {
                continue;
            }
            if !expects_class(cx, candidate) {
                return None;
            }
            let violation = find_violation(cx, resolved_source, candidate, shallow)?;
            first_violation.get_or_insert(violation);
        }
        return first_violation;
    }

    if resolved_target.is_intersection() {
        return resolved_target
            .types()
            .iter()
            .find_map(|part| find_violation(cx, resolved_source, part, shallow));
    }

    if let Some(nominal_class) = get_nominal_class(resolved_target)
        && !is_instance_of(resolved_source, nominal_class)
    {
        return Some(nominal_class);
    }

    // An array or object literal is reported element by element and property by property.
    if shallow {
        return None;
    }

    // Set<{ x: number }> -> Set<Point>
    if is_type_reference(resolved_source)
        && is_type_reference(resolved_target)
        && resolved_source.has_same_target_as(resolved_target)
    {
        return resolved_source
            .get_type_arguments()
            .iter()
            .zip(resolved_target.get_type_arguments())
            .find_map(|(source_argument, target_argument)| {
                find_violation(cx, source_argument, target_argument, false)
            });
    }

    // { x: number }[] -> readonly Point[], Record<string, { x: number }> -> Record<string, Point>
    [IndexKind::Number, IndexKind::String]
        .into_iter()
        .find_map(|index_kind| {
            let source_index_type = resolved_source.get_index_info(index_kind)?.ty();
            let target_index_type = resolved_target.get_index_info(index_kind)?.ty();
            find_violation(cx, source_index_type, target_index_type, false)
        })
}

/// Reports `node` if its type, `source`, has no instance where `contextual_type` expects one. Without a `literal`, the
/// node is treated as neither an object nor an array literal.
fn check_types<'a>(
    cx: &mut Context<'a>,
    node: Span,
    literal: Option<ExprTag>,
    source: impl FnOnce() -> Type<'a>,
    contextual_type: Option<Type<'a>>,
) {
    let Some(contextual_type) = contextual_type else {
        return;
    };
    cx.state.is_infinite = false;
    if !resolve_constraint(contextual_type).is_some_and(|resolved| expects_class(cx, resolved)) {
        return;
    }
    let is_literal = matches!(literal, Some(ExprTag::Object | ExprTag::Array));
    let key = (source(), contextual_type, is_literal);
    let violation = match cx.state.violations.get(&key) {
        Some(&known) => known,
        None => {
            let found = find_violation(cx, key.0, contextual_type, is_literal);
            let found = found.filter(|_| !cx.state.is_infinite);
            cx.state.violations.insert(key, found);
            found
        }
    };
    if let Some(violation) = violation {
        let message = match literal {
            Some(ExprTag::Object) => OBJECT_LITERAL,
            _ => NON_INSTANCE,
        };
        cx.report(node, message).data("type", violation.to_text());
    }
}

/// Checks `node` against the type that its position expects.
fn check_site<'a>(cx: &mut Context<'a>, node: Expr<'a>) {
    // For TypeScript 7 and tsgolint, JavaScript's `/** @type {T} */ (e)` is an `(e as T)`: a site of type `T`, and then
    // `e` is the operand of the `as`.
    let has_cast = node.with_jsdoc_cast() != node;
    if has_cast {
        let cast = node.outer_span();
        check_types(cx, cast, None, || node.ty(), node.contextual_type());
    }
    match node.tag() {
        // Upstream skips functions, conditionals, logical expressions and sequences: their parts are sites themselves.
        // The other operators and these literals produce primitives, which are never reported.
        ExprTag::Missing
        | ExprTag::Fn
        | ExprTag::Cond
        | ExprTag::Binary
        | ExprTag::Unary
        | ExprTag::Null
        | ExprTag::True
        | ExprTag::False
        | ExprTag::Number
        | ExprTag::String
        | ExprTag::BigInt
        | ExprTag::Template => return,
        _ => {}
    }
    let literal = Some(node.tag());
    if has_cast {
        let operand = node.ts_node();
        let source = || operand.get_type_at_location();
        check_types(cx, node.span(), literal, source, operand.get_contextual_type());
    } else {
        check_types(cx, node.span(), literal, || node.ty(), node.contextual_type());
    }
}

/// ESLint's `JSXExpressionContainer` around a JSX attribute's value or a JSX child.
fn check_jsx_container<'a>(cx: &mut Context<'a>, expression: Expr<'a>) {
    if expression.tag() != ExprTag::Spread && expression.jsx_container_span().is_some() {
        check_site(cx, expression);
    }
}

impl Rule for NoUnsafeClassInstanceAssignment {
    const META: Meta = Meta::typescript("no-unsafe-class-instance-assignment", Kind::Problem)
        .presets(Presets::STRICT_TYPE_CHECKED)
        .requires_types();
    const ON: On = On::new()
        .exprs(&[
            ExprTag::Array,
            ExprTag::Object,
            ExprTag::Fn,
            ExprTag::Assign,
            ExprTag::Call,
            ExprTag::New,
            ExprTag::Cond,
            ExprTag::As,
            ExprTag::Satisfies,
            ExprTag::AsConst,
            ExprTag::Yield,
            ExprTag::Jsx,
        ])
        .binaries(&[BinOp::And, BinOp::Or, BinOp::Nullish, BinOp::Comma])
        .stmts(&[StmtTag::Return])
        .pats(&[PatTag::Object, PatTag::Array])
        .members()
        .params()
        .var_decls();
    type State<'a> = State<'a>;

    fn new(_: &Options) -> Self {
        NoUnsafeClassInstanceAssignment
    }

    fn start<'a>(&self, _: &'a File<'a>) -> Option<State<'a>> {
        Some(State::default())
    }

    fn expr<'a>(&self, node: Expr<'a>, cx: &mut Cx<'a, Self>) {
        match node.kind() {
            // A destructuring assignment's target is a pattern for ESLint. Its defaults are `Assign`s.
            ExprKind::Array(elements) if !node.is_assignment_target() => {
                for element in elements {
                    if element.tag() != ExprTag::Spread {
                        check_site(cx, element);
                    }
                }
            }
            ExprKind::Object(properties) if !node.is_assignment_target() => {
                for property in properties {
                    if property.kind() != PropKind::Spread
                        && let Some(value) = property.value()
                    {
                        check_site(cx, value);
                    }
                }
            }
            ExprKind::Fn(func) => {
                if let FnBody::Expr(body) = func.body() {
                    check_site(cx, body);
                }
            }
            ExprKind::Assign {
                op: None | Some(BinOp::And | BinOp::Nullish | BinOp::Or),
                value,
                ..
            } => check_site(cx, value),
            ExprKind::Call(call) | ExprKind::New(call) => {
                for argument in call.args() {
                    if argument.tag() != ExprTag::Spread {
                        check_site(cx, argument);
                    }
                }
            }
            ExprKind::Cond { yes, no, .. } => {
                check_site(cx, yes);
                check_site(cx, no);
            }
            ExprKind::As { expr, .. } | ExprKind::Satisfies { expr, .. } | ExprKind::AsConst(expr) => {
                check_site(cx, expr);
            }
            ExprKind::Yield {
                value: Some(value), ..
            } => check_site(cx, value),
            ExprKind::Jsx(jsx) => {
                for attribute in jsx.attrs() {
                    if attribute.kind() != PropKind::Spread
                        && let Some(value) = attribute.value()
                    {
                        check_jsx_container(cx, value);
                    }
                }
                for child in jsx.children() {
                    check_jsx_container(cx, child);
                }
            }
            _ => {}
        }
    }

    fn binary<'a>(&self, node: Expr<'a>, cx: &mut Cx<'a, Self>) {
        let Some((op, left, right)) = node.as_binary() else {
            return;
        };
        if op != BinOp::Comma {
            check_site(cx, left);
            check_site(cx, right);
            return;
        }
        // `a, b, c` is `(a, b), c` here and one `SequenceExpression` for ESLint, whose last expression is `c`.
        let continues = !node.is_parenthesized()
            && matches!(
                node.parent(),
                Node::Expr(parent)
                    if parent.binary_op() == Some(BinOp::Comma) && parent.left() == Some(node)
            );
        if !continues {
            check_site(cx, right);
        }
    }

    fn stmt<'a>(&self, statement: Stmt<'a>, cx: &mut Cx<'a, Self>) {
        if let StmtKind::Return(Some(argument)) = statement.kind() {
            check_site(cx, argument);
        }
    }

    fn pat<'a>(&self, pattern: Pat<'a>, cx: &mut Cx<'a, Self>) {
        match pattern.kind() {
            PatKind::Object(properties) => {
                for property in properties {
                    if let Some(default) = property.default() {
                        check_site(cx, default);
                    }
                }
            }
            PatKind::Array(elements) => {
                for element in elements {
                    if let Some(default) = element.default() {
                        check_site(cx, default);
                    }
                }
            }
            _ => {}
        }
    }

    fn member<'a>(&self, member: Member<'a>, cx: &mut Cx<'a, Self>) {
        if let Some(value) = member.init() {
            check_site(cx, value);
        }
    }

    fn param<'a>(&self, param: Param<'a>, cx: &mut Cx<'a, Self>) {
        if let Some(default) = param.default() {
            check_site(cx, default);
        }
    }

    fn var_decl<'a>(&self, declarator: VarDecl<'a>, cx: &mut Cx<'a, Self>) {
        if let Some(init) = declarator.init() {
            // Without an annotation, nothing is expected of what initializes a plain variable. In JavaScript the
            // annotation can be a JSDoc comment.
            if declarator.ty().is_none()
                && declarator.pat().tag() == PatTag::Ident
                && !cx.is_javascript()
            {
                return;
            }
            check_site(cx, init);
        }
    }
}
