use bun_lint::prelude::*;
use bun_lint::types::tsutils::{
    is_intersection_type, is_literal_type, is_object_flag_set, is_object_type, is_type_flag_set,
};
use bun_lint::types::utils::type_is_or_has_base_type;
use bun_lint::types::{IdMap, IdSet, NameOf, ObjectFlags, Type, TypeFlags};
use bun_lint::utils::eslint_utils::find_variable;
use bun_lint::utils::ts_scope::is_type_definition;
use bun_lint::utils::ts_utils::{
    MemberAccessValue, get_member_head_loc, get_parameter_property_head_loc,
    get_static_member_access_value,
};
use rustc_hash::FxHashMap;
use smallvec::SmallVec;
use std::borrow::Cow;

/// Require private members to be marked as `readonly` if they're never modified outside of the constructor.
pub struct PreferReadonly {
    only_inline_lambdas: bool,
}

const PREFER_READONLY: &Message = &Message::new(
    "preferReadonly",
    "Member '{{name}}' is never reassigned; mark it as `readonly`.",
);

#[derive(Copy, Clone, PartialEq, Eq)]
enum TypeToClassRelation {
    ClassAndInstance,
    Class,
    Instance,
    None,
}

#[derive(Copy, Clone)]
enum ParameterOrPropertyDeclaration<'a> {
    Parameter(Param<'a>),
    Property(Member<'a>),
}

/// An entry of upstream's `privateModifiableMembers` or `privateModifiableStatics`.
struct PrivateModifiable<'a> {
    name: &'a [u8],
    node: ParameterOrPropertyDeclaration<'a>,
    side: ClassSide,
    is_modified: bool,
    has_constructor_modifications: bool,
}

struct ClassScope<'a> {
    class: Class<'a>,
    class_type: Option<Type<'a>>,
    private_modifiables: SmallVec<[PrivateModifiable<'a>; 4]>,
    /// Maps a name and its side of the class to its index in `private_modifiables`.
    positions: FxHashMap<(&'a [u8], ClassSide), usize>,
}

/// The classes that have a private member that isn't `readonly`.
pub struct ClassScopes<'a> {
    scopes: Vec<ClassScope<'a>>,
    /// Maps each class to its scope's index in `scopes`.
    positions: IdMap<Class<'a>, usize>,
}

fn get_member_name<'a>(key: Key<'a>, file: &'a File<'a>) -> Option<&'a [u8]> {
    match key.kind() {
        KeyKind::Ident(name)
        | KeyKind::Private(name)
        | KeyKind::String(name)
        | KeyKind::ComputedNumber(name) => Some(name.bytes()),
        // A `bigint` isn't a `NumericLiteral`. tsgolint uses its source text as the name.
        KeyKind::Number(name) => {
            let text = file.slice(key.span(file));
            match text.ends_with(b"n") {
                true => file.language().is_oxlint().then_some(text),
                false => Some(name.bytes()),
            }
        }
        KeyKind::ComputedString(_) => None,
        KeyKind::Computed(expression) => match expression.kind() {
            ExprKind::Dot { obj, .. }
                if !expression.is_parenthesized()
                    && !obj.is_parenthesized()
                    && obj.is_ident("Symbol") =>
            {
                Some(expression.text())
            }
            _ => None,
        },
    }
}

/// tsgolint's `typeIsOrHasBaseType`: true if the type or any of its base types, at any depth, has `base_type`'s symbol.
fn tsgolint_type_is_or_has_base_type<'a>(ty: Type<'a>, base_type: Type<'a>) -> bool {
    let Some(base_symbol) = base_type.get_symbol() else {
        return false;
    };
    let mut queue: SmallVec<[Type<'a>; 4]> = SmallVec::new();
    let mut seen: IdSet<Type<'a>> = IdSet::new();
    queue.push(ty);
    while let Some(current) = queue.pop() {
        if !seen.insert(current) {
            continue;
        }
        if current.get_symbol() == Some(base_symbol) {
            return true;
        }
        if is_object_type(current)
            && is_object_flag_set(current, ObjectFlags::CLASS | ObjectFlags::INTERFACE)
        {
            queue.extend(current.get_base_types());
        }
    }
    false
}

fn get_type_to_class_relation<'a>(ty: Type<'a>, class_type: Type<'a>) -> TypeToClassRelation {
    if ty.is_intersection() {
        let mut result = TypeToClassRelation::None;
        for sub_type in ty.types() {
            match get_type_to_class_relation(sub_type, class_type) {
                TypeToClassRelation::Class => {
                    if result == TypeToClassRelation::Instance {
                        return TypeToClassRelation::ClassAndInstance;
                    }
                    result = TypeToClassRelation::Class;
                }
                TypeToClassRelation::Instance => {
                    if result == TypeToClassRelation::Class {
                        return TypeToClassRelation::ClassAndInstance;
                    }
                    result = TypeToClassRelation::Instance;
                }
                _ => {}
            }
        }
        return result;
    }
    if ty.is_union() {
        // A union of the class or an instance with anything else can't access private members. That's a separate error.
        return match ty.types().first() {
            Some(first) => get_type_to_class_relation(first, class_type),
            None => TypeToClassRelation::None,
        };
    }
    if ty.get_symbol().is_none() {
        return TypeToClassRelation::None;
    }
    let is_or_has_base_type = match class_type.file().language().tool() {
        Tool::Oxlint => tsgolint_type_is_or_has_base_type(ty, class_type),
        Tool::Eslint => type_is_or_has_base_type(ty, class_type),
    };
    if !is_or_has_base_type {
        return TypeToClassRelation::None;
    }
    match is_object_type(ty) && is_object_flag_set(ty, ObjectFlags::ANONYMOUS) {
        true => TypeToClassRelation::Class,
        false => TypeToClassRelation::Instance,
    }
}

impl<'a> ClassScope<'a> {
    fn position(&self, name: &[u8], side: ClassSide) -> Option<usize> {
        self.positions.get(&(name, side)).copied()
    }

    fn push(&mut self, member: PrivateModifiable<'a>) {
        self.positions.insert(
            (member.name, member.side),
            self.private_modifiables.len(),
        );
        self.private_modifiables.push(member);
    }

    fn add_declared_variable(
        &mut self,
        node: ParameterOrPropertyDeclaration<'a>,
        only_inline_lambdas: bool,
    ) {
        let (flags, initializer, key) = match node {
            ParameterOrPropertyDeclaration::Parameter(param) => {
                (param.flags(), param.default(), None)
            }
            ParameterOrPropertyDeclaration::Property(member) => {
                (member.flags(), member.init(), member.key())
            }
        };
        if !(flags.contains(Flags::PRIVATE) || key.is_some_and(Key::is_private))
            || flags.intersects(Flags::ACCESSOR | Flags::READONLY)
        {
            return;
        }
        let is_oxlint = match node {
            ParameterOrPropertyDeclaration::Parameter(param) => param.file().language().is_oxlint(),
            ParameterOrPropertyDeclaration::Property(member) => member.file().language().is_oxlint(),
        };
        // tsgolint doesn't count a member without an initializer as a lambda either.
        if only_inline_lambdas
            && initializer.map_or(is_oxlint, |it| {
                it.is_parenthesized() || !it.as_fn().is_some_and(Func::is_arrow)
            })
        {
            return;
        }
        // tsgolint 7.0 skips `private [a] = 1`.
        if is_oxlint && key.is_some_and(Key::is_computed) {
            return;
        }
        let member_name = match node {
            ParameterOrPropertyDeclaration::Parameter(param) => {
                param.pat().as_ident().map(|name| name.bytes())
            }
            ParameterOrPropertyDeclaration::Property(member) => {
                key.and_then(|key| get_member_name(key, member.file()))
            }
        };
        let Some(member_name) = member_name else {
            return;
        };
        // tsgolint skips `private "" = 1`.
        if is_oxlint && member_name.is_empty() {
            return;
        }
        let side = if flags.contains(Flags::STATIC) { ClassSide::Static } else { ClassSide::Instance };
        let existing = self.position(member_name, side);
        match existing.and_then(|i| self.private_modifiables.get_mut(i)) {
            Some(existing) => existing.node = node,
            None => self.push(PrivateModifiable {
                name: member_name,
                node,
                side,
                is_modified: false,
                has_constructor_modifications: false,
            }),
        }
    }

    fn add_variable_modification_by_name(
        &mut self,
        expression: Expr<'a>,
        member_name: &[u8],
        is_directly_inside_constructor: bool,
    ) {
        let named = [ClassSide::Instance, ClassSide::Static].map(|side| self.position(member_name, side));
        if named == [None, None] {
            return;
        }
        let class = self.class;
        let class_type = *self.class_type.get_or_insert_with(|| {
            let class_type = class.type_at_location();
            match is_intersection_type(class_type) {
                true => class_type.types().first().unwrap_or(class_type),
                false => class_type,
            }
        });
        let modifier_type = expression.ty();
        let relation = match modifier_type.is_unresolved() {
            true => TypeToClassRelation::ClassAndInstance,
            false => get_type_to_class_relation(modifier_type, class_type),
        };
        for i in named.into_iter().flatten() {
            let Some(it) = self.private_modifiables.get_mut(i) else {
                continue;
            };
            if relation == TypeToClassRelation::Instance && is_directly_inside_constructor {
                it.has_constructor_modifications = true;
                continue;
            }
            it.is_modified |= match it.side {
                ClassSide::Static => matches!(
                    relation,
                    TypeToClassRelation::Class | TypeToClassRelation::ClassAndInstance
                ),
                ClassSide::Instance => matches!(
                    relation,
                    TypeToClassRelation::Instance | TypeToClassRelation::ClassAndInstance
                ),
            };
        }
    }
}

/// A node of TypeScript's AST, as far as `is_destructuring_assignment` needs it.
#[derive(Copy, Clone)]
enum TsNodeLike<'a> {
    /// The expression wrapped in that many of its parentheses.
    Expr(Expr<'a>, usize),
    /// A `PropertyAssignment`, a `ShorthandPropertyAssignment` or a `SpreadAssignment`.
    Prop(Prop<'a>),
    Other,
}

/// If `e` is the `a = 1` in the `{ a = 1 }` of a destructuring assignment, returns that property. TypeScript has no
/// node for the `a = 1`.
fn shorthand_with_default(e: Expr<'_>) -> Option<Prop<'_>> {
    match (e.kind(), e.parent()) {
        (ExprKind::Assign { .. }, Node::Prop(prop)) if prop.kind() == PropKind::Shorthand => {
            Some(prop)
        }
        _ => None,
    }
}

fn ts_parent(node: TsNodeLike<'_>) -> TsNodeLike<'_> {
    match node {
        TsNodeLike::Expr(e, parens) => {
            if e.is_parenthesized() && parens < e.parens().len() {
                return TsNodeLike::Expr(e, parens + 1);
            }
            match e.parent() {
                // `a!!` is two nodes in TypeScript, and the outer one is the inner one's parent.
                Node::Expr(parent) if parent.non_null_count() > 1 => TsNodeLike::Other,
                Node::Expr(parent) => match shorthand_with_default(parent) {
                    Some(prop) => TsNodeLike::Prop(prop),
                    None => TsNodeLike::Expr(parent, 0),
                },
                Node::Prop(prop) if prop.value() == Some(e) && !prop.is_jsx_attribute() => {
                    TsNodeLike::Prop(prop)
                }
                _ => TsNodeLike::Other,
            }
        }
        TsNodeLike::Prop(prop) => match prop.parent() {
            Node::Expr(object) => TsNodeLike::Expr(object, 0),
            _ => TsNodeLike::Other,
        },
        TsNodeLike::Other => TsNodeLike::Other,
    }
}

fn is_destructuring_assignment(node: Expr<'_>) -> bool {
    let mut current = ts_parent(TsNodeLike::Expr(node, 0));
    loop {
        let parent = ts_parent(current);
        let is_part_of_pattern = match parent {
            TsNodeLike::Expr(parent_expr, 0) => match parent_expr.kind() {
                ExprKind::Object(_) | ExprKind::Array(_) => true,
                ExprKind::Spread(_) => {
                    matches!(ts_parent(parent), TsNodeLike::Expr(it, 0) if matches!(it.kind(), ExprKind::Array(_)))
                }
                ExprKind::Assign {
                    op: None, target, ..
                } => {
                    return match current {
                        TsNodeLike::Expr(it, 0) if matches!(it.kind(), ExprKind::Dot { .. }) => {
                            false
                        }
                        TsNodeLike::Expr(it, _) => it == target,
                        _ => false,
                    };
                }
                _ => false,
            },
            TsNodeLike::Prop(prop) => prop.kind() == PropKind::Spread,
            _ => false,
        };
        if !is_part_of_pattern {
            return false;
        }
        current = parent;
    }
}

/// Upstream's `handlePropertyAccessExpression`. Returns true if it adds a modification.
fn is_modified_property_access(node: Expr<'_>) -> bool {
    if !node.is_parenthesized()
        && let Node::Expr(parent) = node.parent()
    {
        match parent.kind() {
            ExprKind::Assign { target, .. } if shorthand_with_default(parent).is_none() => {
                return target == node;
            }
            ExprKind::Binary { .. } => return false,
            ExprKind::Unary {
                op: UnOp::Delete | UnOp::PreInc | UnOp::PreDec | UnOp::PostInc | UnOp::PostDec,
                ..
            } => return true,
            _ => {}
        }
    }
    is_destructuring_assignment(node)
}

/// tsgolint uses the TypeScript parser's idea of a constructor: `static constructor() {}` is one,
/// `"constructor"<T>() {}` and `*"constructor"() {}` are methods.
fn is_constructor(member: Member<'_>) -> bool {
    match member.file().language().tool() {
        Tool::Oxlint => member.kind() == MemberKind::Constructor,
        Tool::Eslint => member.is_constructor(),
    }
}

/// Returns the innermost class around `node`, and whether `node` is directly in its constructor, not in a function
/// nested in it.
fn enclosing_class(node: Expr<'_>) -> Option<(Class<'_>, bool)> {
    let mut innermost_function = None;
    for ancestor in Node::Expr(node).ancestors() {
        match ancestor {
            Node::Func(func) if innermost_function.is_none() => innermost_function = Some(func),
            Node::Class(class) => {
                let is_directly_inside_constructor = innermost_function.is_some_and(
                    |func| matches!(func.owner(), Node::Member(member) if is_constructor(member)),
                );
                return Some((class, is_directly_inside_constructor));
            }
            _ => {}
        }
    }
    None
}

/// Returns the type to annotate the `PropertyDefinition` with. Once the property is `readonly`, its literal
/// initializer's type is no longer widened.
fn get_type_annotation<'a>(member: Member<'a>, key: Key<'a>) -> Option<Vec<u8>> {
    // typescript-eslint and tsgolint don't annotate `#a = 0`, so the constructor can't assign other numbers anymore.
    if member.ty().is_some() || !matches!(key.kind(), KeyKind::Ident(_) | KeyKind::Private(_)) {
        return None;
    }
    let violating_type = member.type_at_location();
    let initializer_type = member.init()?.ty();
    if initializer_type == violating_type || !is_literal_type(initializer_type) {
        return None;
    }
    let annotation = violating_type.to_text();
    // The enum's name has to resolve to the enum here.
    if is_type_flag_set(initializer_type, TypeFlags::ENUM_LITERAL) {
        let variable = find_variable(Node::Member(member).scope(), &annotation)?;
        let definition = variable.declarations().find(|it| is_type_definition(*it))?;
        let definition_type = match definition {
            // tsgolint resolves the name through the import to the enum.
            Declaration::ImportSpec(specifier) if member.file().language().is_oxlint() => {
                NameOf(specifier).ts_symbol()?.skip_alias().get_declared_type()
            }
            _ => definition.node()?.ty(),
        };
        if definition_type != violating_type {
            return None;
        }
    }
    Some(annotation)
}

fn report<'a>(cx: &Cx<'a, PreferReadonly>, violating: &PrivateModifiable<'a>) {
    let file = cx.file();
    let member = match violating.node {
        ParameterOrPropertyDeclaration::Parameter(param) => {
            // The `?` and the type annotation are part of the `Identifier`.
            let mut loc = get_parameter_property_head_loc(param, violating.name);
            if cx.language().is_oxlint() {
                loc.start = param.span().start;
            }
            // tsgolint's message has only the name.
            let name = if cx.language().is_oxlint() {
                param.pat().span()
            } else {
                param.binding_span()
            };
            cx.report(loc, PREFER_READONLY)
                .data("name", file.slice(name))
                .fix(|fixer| fixer.insert_before(param.pat(), "readonly "));
            return;
        }
        ParameterOrPropertyDeclaration::Property(member) => member,
    };
    let Some(key) = member.key() else {
        return;
    };
    let name_node = key.inner_span(file);
    let is_property_definition = !member.flags().contains(Flags::ABSTRACT);
    let tool = cx.language().tool();
    let loc = match (tool, is_property_definition) {
        // tsgolint reports every property from its decorators to the end of its name.
        (Tool::Oxlint, _) => Span::new(member.span().start, key.span(file).end),
        (Tool::Eslint, true) => get_member_head_loc(member),
        (Tool::Eslint, false) => member.span(),
    };
    let has_constructor_modifications = violating.has_constructor_modifications;
    cx.report(loc, PREFER_READONLY)
        .data("name", file.slice(name_node))
        .fix(|fixer| {
            let readonly_insertion_target = match is_property_definition && key.is_computed() {
                true => key.span(file),
                false => name_node,
            };
            let mut fixes = vec![fixer.insert_before(readonly_insertion_target, "readonly ")];
            // tsgolint also annotates an abstract property.
            if (is_property_definition || tool == Tool::Oxlint)
                && has_constructor_modifications
                && let Some(type_annotation) = get_type_annotation(member, key)
            {
                // tsgolint writes the type before the `?` of `x? = 1`, which doesn't parse.
                let question_or_exclamation = (tool == Tool::Oxlint)
                    .then(|| skip_trivia(file.text(), name_node.end))
                    .filter(|&at| matches!(file.text().get(at as usize), Some(b'?' | b'!')));
                let annotated = match question_or_exclamation {
                    Some(at) => Span::new(at, at + 1),
                    None => name_node,
                };
                fixes.push(
                    fixer.insert_after(annotated, [&b": "[..], &type_annotation[..]].concat()),
                );
            }
            fixes
        });
}

impl PreferReadonly {
    fn new_class_scope<'a>(&self, class: Class<'a>) -> ClassScope<'a> {
        let mut scope = ClassScope {
            class,
            class_type: None,
            private_modifiables: SmallVec::new(),
            positions: FxHashMap::default(),
        };
        for member in class.members() {
            if member.kind() == MemberKind::Property {
                scope.add_declared_variable(
                    ParameterOrPropertyDeclaration::Property(member),
                    self.only_inline_lambdas,
                );
            }
        }
        for constructor in class
            .members()
            .iter()
            .filter(|member| is_constructor(*member))
        {
            let parameters = constructor.func().into_iter().flat_map(Func::params);
            for parameter in parameters.filter(|it| it.flags().contains(Flags::PRIVATE)) {
                scope.add_declared_variable(
                    ParameterOrPropertyDeclaration::Parameter(parameter),
                    self.only_inline_lambdas,
                );
            }
        }
        scope
    }
}

impl Rule for PreferReadonly {
    const META: Meta = Meta::typescript("prefer-readonly", Kind::Suggestion)
        .fixable(Fixable::Code)
        .requires_types()
        .reports_on_exit();
    const ON: On = On::new().exprs(&[ExprTag::Dot, ExprTag::Index]).finish();
    type State<'a> = ClassScopes<'a>;

    fn new(options: &Options) -> Self {
        PreferReadonly {
            only_inline_lambdas: options.object(0).bool_or("onlyInlineLambdas", false),
        }
    }

    fn start<'a>(&self, file: &'a File<'a>) -> Option<ClassScopes<'a>> {
        let mut class_scopes = ClassScopes {
            scopes: Vec::new(),
            positions: IdMap::new(),
        };
        for class in file.classes() {
            let class_scope = self.new_class_scope(class);
            if !class_scope.private_modifiables.is_empty() {
                class_scopes.positions.insert(class, class_scopes.scopes.len());
                class_scopes.scopes.push(class_scope);
            }
        }
        (!class_scopes.scopes.is_empty()).then_some(class_scopes)
    }

    fn expr<'a>(&self, node: Expr<'a>, cx: &mut Cx<'a, Self>) {
        let is_modified = match node.kind() {
            ExprKind::Dot { .. } => is_modified_property_access(node),
            // tsgolint ignores writes through brackets.
            ExprKind::Index { .. } => {
                !cx.language().is_oxlint()
                    && !node.is_parenthesized()
                    && matches!(
                        node.parent(),
                        Node::Expr(parent) if matches!(parent.kind(), ExprKind::Assign { target, .. } if target == node)
                    )
            }
            _ => false,
        };
        if !is_modified {
            return;
        }
        let Some((class, is_directly_inside_constructor)) = enclosing_class(node) else {
            return;
        };
        let Some(&position) = cx.state.positions.get(class) else {
            return;
        };
        let Some(class_scope) = cx.state.scopes.get_mut(position) else {
            return;
        };
        let (expression, member_name) = match node.kind() {
            ExprKind::Dot { obj, name, .. } => (obj, Cow::Borrowed(name.bytes())),
            ExprKind::Index { obj, .. } => match get_static_member_access_value(node) {
                Some(MemberAccessValue::String(member_name)) => (obj, member_name),
                _ => return,
            },
            _ => return,
        };
        class_scope.add_variable_modification_by_name(
            expression,
            &member_name,
            is_directly_inside_constructor,
        );
    }

    fn finish(&self, cx: &mut Cx<'_, Self>) {
        // tsgolint reports a class's statics after its other members.
        let passes: &[Option<ClassSide>] = match cx.language().tool() {
            Tool::Oxlint => &[Some(ClassSide::Instance), Some(ClassSide::Static)],
            Tool::Eslint => &[None],
        };
        for class_scope in utils::sort::collect_sorted_by_key(&cx.state.scopes, |it| it.class.span().start) {
            for &side in passes {
                for violating in class_scope.private_modifiables.iter().filter(|it| {
                    !it.is_modified && side.is_none_or(|side| it.side == side)
                }) {
                    report(cx, violating);
                }
            }
        }
    }
}
