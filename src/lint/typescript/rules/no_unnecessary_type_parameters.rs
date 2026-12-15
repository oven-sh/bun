use bun_core::strings;
use bun_lint::prelude::*;
use bun_lint::types::tsutils::is_type_reference;
use bun_lint::types::{IdMap, IdSet, Signature, SyntaxKind, TsNode, Type, TypeFlags, TypeStructure};
use rustc_hash::{FxHashMap, FxHashSet};
use std::rc::Rc;

/// Disallow type parameters that aren't used multiple times.
pub struct NoUnnecessaryTypeParameters;

const REPLACE_USAGES_WITH_CONSTRAINT: &Message = &Message::new(
    "replaceUsagesWithConstraint",
    "Replace all usages of type parameter with its constraint.",
);
const SOLE: &Message =
    &Message::new("sole", "Type parameter {{name}} is {{uses}} in the {{descriptor}} signature.");

/// True if ESLint has a `TSClassImplements` or a `TSInterfaceHeritage` for it, not a `TSTypeReference`.
fn is_heritage(ty: TypeNode) -> bool {
    match ty.parent() {
        Node::Class(class) => class.extends_args().around(ty.span().start) != Some(ty),
        Node::Stmt(statement) => statement.tag() == StmtTag::Interface,
        _ => false,
    }
}

/// True if the reference is a whole type argument of anything but `Array` and `ReadonlyArray`, which are handled
/// through the types.
fn is_type_argument(reference: Reference) -> bool {
    let Node::Type(type_reference) = reference.node() else {
        return false;
    };
    if !matches!(type_reference.kind(), TypeKind::Ref { name, .. } if name.len() == 1) || is_heritage(type_reference) {
        return false;
    }
    match type_reference.parent() {
        Node::Type(outer) => match outer.kind() {
            TypeKind::Ref { name, .. } => !(name.is("Array") || name.is("ReadonlyArray")) || is_heritage(outer),
            TypeKind::Heritage { .. } | TypeKind::Typeof { .. } | TypeKind::Import { .. } => true,
            _ => false,
        },
        Node::Expr(outer) => matches!(
            outer.kind(),
            ExprKind::Call(_)
                | ExprKind::New(_)
                | ExprKind::TaggedTemplate(_)
                | ExprKind::Instantiation { .. }
                | ExprKind::Jsx(_)
        ),
        // `extends Base<T>`
        Node::Class(_) => true,
        _ => false,
    }
}

/// What tsgolint's `isTypeParameterRepeatedInAST` takes for it: a whole type argument of a type that isn't an array, of
/// what a class or an interface extends or implements, of an `import()` type, or of a `typeof`, which an instantiation
/// expression also is for TypeScript. Not of a call.
fn tsgolint_is_type_argument(reference: Reference) -> bool {
    let Node::Type(type_reference) = reference.node() else {
        return false;
    };
    if !matches!(type_reference.kind(), TypeKind::Ref { name, .. } if name.len() == 1) || is_heritage(type_reference) {
        return false;
    }
    match type_reference.parent() {
        Node::Type(outer) => match outer.kind() {
            TypeKind::Ref { .. } => is_heritage(outer) || !outer.ty().is_array_type(),
            TypeKind::Heritage { .. } | TypeKind::Typeof { .. } | TypeKind::Import { .. } => true,
            _ => false,
        },
        Node::Expr(outer) => matches!(outer.kind(), ExprKind::Instantiation { .. }),
        // `extends Base<T>`
        Node::Class(_) => true,
        _ => false,
    }
}

/// `own_class` is the class that declares the type parameter.
fn counts_as_reference(reference: Reference, own_class: Option<Class>, tool: Tool) -> bool {
    match tool {
        Tool::Oxlint => {
            is_identifier_of_type_node(reference)
                && !own_class.is_some_and(|class| is_out_of_scope_in_class(reference, class))
        }
        Tool::Eslint => reference.is_type(),
    }
}

/// True where TypeScript doesn't resolve a type parameter of the class, so tsgolint finds no reference to it: in the
/// expression that the class extends, as in `class A<T> extends (B<T>) {}`, in a static member, and in the computed
/// name of a member.
fn is_out_of_scope_in_class(reference: Reference, class: Class) -> bool {
    let span = reference.span();
    if class.extends().is_some_and(|base| base.span().contains(span)) {
        return true;
    }
    let Some(member) = class.members().around(span.start) else {
        return false;
    };
    member.kind() == MemberKind::StaticBlock
        || member.is_static()
        || matches!(member.key().map(|key| key.kind()), Some(KeyKind::Computed(name)) if name.span().contains(span))
}

/// True if tsgolint counts it as a reference: an identifier whose parent is a type node. Not the `T` in `T.Member`,
/// whose parent is a qualified name.
fn is_identifier_of_type_node(reference: Reference) -> bool {
    match reference.node() {
        Node::Type(ty) => match ty.kind() {
            TypeKind::Ref { name, .. } => name.len() == 1,
            TypeKind::Predicate { .. } => true,
            _ => false,
        },
        // `typeof T`, where a value with that name shares a symbol with the type parameter.
        Node::Expr(expr) => {
            matches!(expr.parent(), Node::Type(ty) if matches!(ty.kind(), TypeKind::Typeof { .. }))
        }
        _ => false,
    }
}

/// Where `name` is a type in `text`, which starts at `offset`. Not the `T` in `T.Member`, `typeof T`, `"T"`, or a key as
/// in `{ T: string }`.
fn type_names_in<'a>(text: &'a [u8], offset: u32, name: &'a [u8]) -> impl Iterator<Item = Span> + 'a {
    let is_part_of_name = |byte: &u8| byte.is_ascii_alphanumeric() || matches!(byte, b'_' | b'$' | 0x80..);
    let mut from = 0;
    let found = std::iter::from_fn(move || {
        let at = from + strings::index_of(text.get(from..)?, name)?;
        from = at + name.len().max(1);
        Some(at)
    });
    found.filter_map(move |at| {
        let (before, after) = (text.get(..at)?, text.get(at + name.len()..)?);
        if before.last().is_some_and(is_part_of_name) || after.first().is_some_and(is_part_of_name) {
            return None;
        }
        let (before, after) = (before.trim_ascii_end(), after.trim_ascii_start());
        let is_key = match after {
            // `A extends B ? T : never`
            [b':', ..] => before.last() != Some(&b'?'),
            [b'?', rest @ ..] => rest.trim_ascii_start().starts_with(b":"),
            [b'(', ..] => true,
            _ => false,
        };
        let is_type = (!matches!(before.last(), Some(b'.' | b'"' | b'\'')) || before.ends_with(b"..."))
            && !after.starts_with(b".")
            && !is_key
            && !before.ends_with(b"typeof");
        let start = offset + u32::try_from(at).ok()?;
        is_type.then(|| Span::new(start, start + name.len() as u32))
    })
}

/// tsgolint also walks the `/** */` comments in front of a declaration. TypeScript parses the `{}` of these tags as a
/// type, so a type parameter in there is a reference like any other.
fn references_in_jsdoc<'a>(declaration: TsNode<'a>, file: &'a File<'a>, name: &'a [u8]) -> impl Iterator<Item = Span> + 'a {
    // A comment in front of a function type belongs to whatever the type is in.
    let has_comments = !matches!(declaration.kind(), SyntaxKind::FunctionType | SyntaxKind::ConstructorType);
    // A comment on the line of the token before it belongs to that token, except in front of these.
    let mut is_leading = matches!(declaration.kind(), SyntaxKind::FunctionExpression | SyntaxKind::ArrowFunction);
    let comments = file.comments_before(declaration.span()).filter(move |it| {
        let before = file.text().get(..it.start() as usize).unwrap_or_default();
        let code = before.trim_ascii_end();
        is_leading |= code.is_empty() || strings::contains_char(&before[code.len()..], b'\n');
        has_comments && is_leading
    });
    let tags = comments.filter_map(|it| file.jsdoc().at(it.start())).flat_map(|it| it.tags());
    let types = tags.filter_map(|tag| match tag.kind.parsed() {
        b"param" | b"arg" | b"argument" | b"returns" | b"return" | b"type" | b"this" | b"throws" | b"exception"
        | b"satisfies" | b"typedef" | b"template" | b"implements" | b"augments" | b"extends" => tag.type_comment().0,
        _ => None,
    });
    types.flat_map(move |it| type_names_in(it.raw(), it.span.start, name))
}

fn is_type_parameter_repeated_in_ast<'a>(
    node: TypeParam<'a>,
    references: impl Iterator<Item = Reference<'a>>,
    start_of_body: u32,
    own_class: Option<Class<'a>>,
    tool: Tool,
    in_jsdoc: usize,
) -> bool {
    let definition = node.span();
    let mut total = in_jsdoc;
    if total >= 2 {
        return true;
    }
    let mut only = None;
    for reference in references {
        let identifier = reference.span();
        // These don't count: anything inside the type parameter's definition, anything outside the signature, and a
        // value with the same name.
        if (identifier.start < definition.end && identifier.end > definition.start)
            || identifier.start > start_of_body
        {
            continue;
        }
        let is_reference = counts_as_reference(reference, own_class, tool);
        if !is_reference {
            continue;
        }
        if tool == Tool::Eslint && is_type_argument(reference) {
            return true;
        }
        total += 1;
        if total >= 2 {
            return true;
        }
        only = Some(reference);
    }
    // tsgolint asks each reference that it counts. Two of them are repeated anyway, so only a single one needs the type
    // of what it's an argument of.
    tool == Tool::Oxlint && only.is_some_and(tsgolint_is_type_argument)
}

/// Keyed by the type parameter's declaration.
type Counts<'a> = FxHashMap<TsNode<'a>, u32>;

#[derive(Default)]
pub struct State<'a> {
    /// The counts for a function's type.
    counts_by_type: IdMap<Type<'a>, Rc<Counts<'a>>>,
    without_type_parameters: TypesWithoutTypeParameters<'a>,
}

/// Types that were walked to the end without finding a type parameter. Walking one again wouldn't count anything,
/// whatever was visited before, and many functions mention the same large types.
type TypesWithoutTypeParameters<'a> = IdSet<Type<'a>>;

/// Upstream's `collectTypeParameterUsageCounts`: how often each type parameter appears in a type.
struct UsageCounter<'a, 'c> {
    found_identifier_usages: &'c mut Counts<'a>,
    /// True if the type parameters belong to a class or one of its methods.
    from_class: bool,
    /// Upstream stores the property lists. Each type has its own.
    visited_symbol_lists: IdSet<Type<'a>>,
    type_usages: IdMap<Type<'a>, u32>,
    visited_constraints: FxHashSet<TsNode<'a>>,
    visited_default: bool,
    without_type_parameters: &'c mut TypesWithoutTypeParameters<'a>,
    /// The number of type parameters found, plus the number of times something wasn't walked.
    found_or_skipped: u32,
}

/// Upstream's `assumeMultipleUses`: how much one appearance of a type parameter counts.
#[derive(Copy, Clone, PartialEq, Eq)]
enum Uses {
    One,
    Multiple,
}

/// Upstream's `isReturnType`.
#[derive(Copy, Clone, PartialEq, Eq)]
enum TypePosition {
    Return,
    Other,
}

fn get_declared_constraint_type(type_parameter: Type<'_>) -> Option<Type<'_>> {
    let mut declarations = type_parameter.get_symbol()?.declarations();
    let declaration = declarations.find(|it| it.kind() == SyntaxKind::TypeParameter)?;
    Some(declaration.constraint()?.get_type_at_location())
}

impl<'a> UsageCounter<'a, '_> {
    fn visit_type(&mut self, ty: Type<'a>, uses: Uses, position: TypePosition) {
        // Seeing the same type more than 3 ** 2 times probably means it's recursive, like
        // `type T = { [P in keyof T]: T }`. If not, whatever it refers to has been counted often enough.
        if self.without_type_parameters.contains(ty) {
            return;
        }
        let usages = self.type_usages.get_or_insert_with(ty, || 0);
        *usages += 1;
        let usages = *usages;
        if usages > 9 || !bun_core::StackCheck::init().is_safe_to_recurse() {
            self.found_or_skipped += 1;
            return;
        }
        let before = self.found_or_skipped;
        self.visit_parts(ty, uses, position);
        if self.found_or_skipped == before {
            self.without_type_parameters.insert(ty);
        }
    }

    fn visit_types_list(&mut self, types: impl IntoIterator<Item = Type<'a>>, uses: Uses) {
        for ty in types {
            self.visit_type(ty, uses, TypePosition::Other);
        }
    }

    fn visit_parts(&mut self, ty: Type<'a>, uses: Uses, position: TypePosition) {
        let flags = ty.flags();
        if flags.contains(TypeFlags::TYPE_PARAMETER) {
            self.visit_type_parameter(ty, uses);
        } else if !ty.alias_type_arguments().is_empty() {
            // The type alias's definition isn't examined, so we don't know how often it uses them.
            self.visit_types_list(ty.alias_type_arguments(), Uses::Multiple);
        } else if flags.intersects(TypeFlags::UNION_OR_INTERSECTION) {
            self.visit_types_list(ty.types(), uses);
        } else if is_type_reference(ty) {
            // A readonly array or tuple uses the type parameter once. A mutable one uses it several times if it's
            // returned. So does any other reference.
            let is_return_type = position == TypePosition::Return;
            let is_multiple_uses = match ty.tuple_target() {
                Some(target) => is_return_type && !target.readonly(),
                None if ty.is_array_type() => {
                    is_return_type && ty.symbol().is_some_and(|symbol| symbol.name() == b"Array")
                }
                None => true,
            };
            let uses = match self.from_class || is_multiple_uses {
                true => Uses::Multiple,
                false => uses,
            };
            for type_argument in ty.get_type_arguments() {
                self.visit_type(type_argument, uses, position);
            }
        } else if flags.contains(TypeFlags::OBJECT) {
            self.visit_object_type(ty);
        } else {
            match ty.structure() {
                TypeStructure::IndexedAccess { object_type, index_type } => {
                    self.visit_type(object_type, uses, TypePosition::Other);
                    self.visit_type(index_type, uses, TypePosition::Other);
                }
                TypeStructure::TemplateLiteral { types, .. } => self.visit_types_list(types, uses),
                TypeStructure::Conditional { check_type, extends_type, .. } => {
                    self.visit_type(check_type, uses, TypePosition::Other);
                    self.visit_type(extends_type, uses, TypePosition::Other);
                }
                // `keyof T`, `Uppercase<T>`
                TypeStructure::Index { ty } | TypeStructure::StringMapping { ty } => {
                    self.visit_type(ty, uses, TypePosition::Other);
                }
                _ => {}
            }
        }
    }

    fn visit_type_parameter(&mut self, ty: Type<'a>, uses: Uses) {
        self.found_or_skipped += 1;
        let Some(declaration) = ty.get_symbol().and_then(|symbol| symbol.declarations().next()) else {
            return;
        };
        // The `this` type is declared by the class.
        if declaration.kind() != SyntaxKind::TypeParameter {
            return;
        }
        *self.found_identifier_usages.entry(declaration).or_insert(0) += match uses {
            Uses::One => 1,
            Uses::Multiple => 2,
        };

        if let Some(constraint) = declaration.constraint()
            && self.visited_constraints.insert(constraint)
        {
            self.visit_type(constraint.get_type_at_location(), Uses::One, TypePosition::Other);
        }
        if let Some(default) = declaration.default_type()
            && !self.visited_default
        {
            self.visited_default = true;
            self.visit_type(default.get_type_at_location(), Uses::One, TypePosition::Other);
        }
    }

    /// For anything but a reference. The properties of a generic interface or class reference, like `Map<K, V>`, aren't
    /// examined.
    fn visit_object_type(&mut self, ty: Type<'a>) {
        let properties = ty.get_properties();
        let is_oxlint = ty.file().language().is_oxlint();
        // tsgolint visits the properties every time, so `{ a: T }` in a parameter and in the return type is two uses.
        if self.visited_symbol_lists.insert(ty) || is_oxlint {
            for symbol in properties {
                self.visit_type(symbol.get_type(), Uses::One, TypePosition::Other);
            }
        } else {
            self.found_or_skipped += 1;
        }

        if let TypeStructure::Mapped {
            type_parameter,
            constraint_type,
            name_type,
            template_type,
            ..
        } = ty.structure()
        {
            self.visit_type(type_parameter, Uses::One, TypePosition::Other);
            // `{ [k in "a"]: T }` is like `{ a: T }`, whose properties have already been counted.
            if properties.is_empty() && is_oxlint {
                // tsgolint reads the template type from where the checker stores it, which isn't on an instantiation.
                // For an instantiation it visits the constraint type instead. An instantiation has its own type
                // parameter.
                let declared = type_parameter.get_symbol().map(|symbol| symbol.get_declared_type());
                let visited = match declared.is_some_and(|declared| declared != type_parameter) {
                    true => constraint_type,
                    false => template_type,
                };
                self.visit_type(visited, Uses::One, TypePosition::Other);
            } else if properties.is_empty() {
                self.visit_type(template_type, Uses::One, TypePosition::Other);
                // The type parameter's declaration has the constraint from before the instantiation.
                if get_declared_constraint_type(type_parameter) != Some(constraint_type) {
                    self.visit_type(constraint_type, Uses::One, TypePosition::Other);
                }
            }
            // tsgolint doesn't visit the name type.
            if let Some(name_type) = name_type.filter(|_| !is_oxlint) {
                self.visit_type(name_type, Uses::One, TypePosition::Other);
            }
        }

        self.visit_types_list(ty.get_number_index_type(), Uses::Multiple);
        self.visit_types_list(ty.get_string_index_type(), Uses::Multiple);

        for signature in ty.get_call_signatures() {
            self.visit_signature(signature);
        }
        for signature in ty.get_construct_signatures() {
            self.visit_signature(signature);
        }
    }

    fn visit_signature(&mut self, signature: Signature<'a>) {
        if let Some(this_parameter) = signature.this_parameter() {
            self.visit_type(this_parameter.get_type(), Uses::One, TypePosition::Other);
        }
        for parameter in signature.parameters() {
            self.visit_type(parameter.get_type(), Uses::One, TypePosition::Other);
        }
        self.visit_types_list(signature.type_parameters(), Uses::One);

        let predicate_type = signature.get_type_predicate().and_then(|predicate| predicate.ty());
        self.visit_type(predicate_type.unwrap_or_else(|| signature.get_return_type()), Uses::One, TypePosition::Return);
    }
}

fn collect_type_parameter_usage_counts<'a>(
    node: TsNode<'a>,
    found_identifier_usages: &mut Counts<'a>,
    from_class: bool,
    without_type_parameters: &mut TypesWithoutTypeParameters<'a>,
) {
    let mut counter = UsageCounter {
        found_identifier_usages,
        from_class,
        visited_symbol_lists: IdSet::new(),
        type_usages: IdMap::new(),
        visited_constraints: FxHashSet::default(),
        visited_default: false,
        without_type_parameters,
        found_or_skipped: 0,
    };
    match node.kind() {
        SyntaxKind::CallSignature | SyntaxKind::Constructor => {
            if let Some(signature) = node.get_signature_from_declaration() {
                counter.visit_signature(signature);
            }
        }
        _ => counter.visit_type(node.get_type_at_location(), Uses::One, TypePosition::Other),
    }
}

fn replace_usages_with_constraint<'a>(
    fixer: Fixer<'a>,
    type_parameters: List<'a, TypeParam<'a>>,
    es_type_parameter: TypeParam<'a>,
    variable: Symbol<'a>,
    own_class: Option<Class<'a>>,
) -> Option<Vec<Fix>> {
    let file = fixer.file();
    let constraint = es_type_parameter.constraint();
    // A constraint of `any` acts like `unknown`.
    let constraint_text: &[u8] = match constraint {
        Some(constraint) if !constraint.is_keyword(Keyword::Any) => constraint.text(),
        _ => b"unknown",
    };
    let is_weak_precedence_constraint = constraint.is_some_and(|it| {
        matches!(
            it.kind(),
            TypeKind::Union(_)
                | TypeKind::Intersection(_)
                | TypeKind::Cond { .. }
                | TypeKind::Keyof(_)
                | TypeKind::Readonly(_)
                | TypeKind::UniqueSymbol
                | TypeKind::Fn(_)
        )
    });

    let removed = if type_parameters.len() == 1 {
        type_parameters.angle_brackets_span()?
    } else if type_parameters.first() == Some(es_type_parameter) {
        let comma_after = file.tokens_after(es_type_parameter).find(|token| token.value() == b",")?;
        let token_after_comma = file.tokens_after(comma_after).with_comments().next()?;
        Span::new(es_type_parameter.span().start, token_after_comma.start())
    } else {
        let comma_before = file.tokens_before(es_type_parameter).find(|token| token.value() == b",")?;
        Span::new(comma_before.start(), es_type_parameter.span().end)
    };
    let tool = file.language().tool();

    let mut fixes = Vec::new();
    for reference in variable.references() {
        let is_reference = counts_as_reference(reference, own_class, tool);
        let type_reference = match reference.node() {
            Node::Type(type_reference) if is_reference => type_reference,
            // tsgolint replaces the identifier's parent, which is the `typeof T` for a value with that name.
            Node::Expr(operand) if is_reference && tool == Tool::Oxlint => match operand.parent() {
                Node::Type(type_query) => type_query,
                _ => continue,
            },
            _ => continue,
        };
        // tsgolint skips references that are removed along with the type parameter, as in `<T extends { a: T }>`.
        let identifier = reference.span();
        if tool == Tool::Oxlint && identifier.start < removed.end && identifier.end > removed.start {
            continue;
        }
        // tsgolint has a node for parentheses, so `(T)[]` doesn't need more of them.
        let is_weak_precedence_type_parent = matches!(
            type_reference.parent(),
            Node::Type(grandparent) if matches!(
                grandparent.kind(),
                TypeKind::Array(_)
                    | TypeKind::IndexedAccess { .. }
                    | TypeKind::Intersection(_)
                    | TypeKind::Union(_)
                    | TypeKind::Cond { .. }
                    | TypeKind::Keyof(_)
                    | TypeKind::Readonly(_)
            )
        ) && !(tool == Tool::Oxlint && type_reference.is_parenthesized());
        fixes.push(match is_weak_precedence_constraint && is_weak_precedence_type_parent {
            true => fixer.replace(type_reference, [&b"("[..], constraint_text, b")"].concat()),
            false => fixer.replace(type_reference, constraint_text),
        });
    }

    fixes.push(fixer.remove(removed));
    Some(fixes)
}

fn check_node<'a>(
    cx: &mut Cx<'a, NoUnnecessaryTypeParameters>,
    declaration: TsNode<'a>,
    type_parameters: List<'a, TypeParam<'a>>,
    start_of_body: u32,
    own_class: Option<Class<'a>>,
    descriptor: &'static str,
    count_type_parameter_usage: impl Fn(&mut State<'a>) -> Rc<Counts<'a>>,
) {
    let mut counts = None;
    for type_parameter in type_parameters {
        let Some(variable) = type_parameter.symbol() else {
            continue;
        };
        // If it's written several times, there's no need to look at the types.
        let tool = cx.language().tool();
        let name = type_parameter.name();
        let file = cx.file();
        let in_jsdoc = || references_in_jsdoc(declaration, file, name.bytes());
        let count_in_jsdoc = match tool {
            Tool::Oxlint => in_jsdoc().count(),
            Tool::Eslint => 0,
        };
        let references = variable.references();
        if is_type_parameter_repeated_in_ast(type_parameter, references, start_of_body, own_class, tool, count_in_jsdoc) {
            continue;
        }
        // Inferred types need the type checker.
        let counts = counts.get_or_insert_with(|| count_type_parameter_usage(&mut cx.state));
        // tsgolint counts by symbol, which a class shares with an interface of the same name.
        let declaration = match tool {
            Tool::Oxlint => {
                let symbol = type_parameter.ts_node().get_type_at_location().get_symbol();
                symbol.and_then(|symbol| symbol.declarations().next())
            }
            Tool::Eslint => Some(type_parameter.ts_node()),
        };
        let uses = match declaration.and_then(|declaration| counts.get(&declaration).copied()) {
            Some(1) => "never used",
            Some(2) => "used only once",
            _ => continue,
        };
        // oxlint points at the first use.
        let report_span = match tool {
            Tool::Oxlint => {
                let is_counted = |reference: &Reference| counts_as_reference(*reference, own_class, tool);
                let in_ast = || variable.references().find(is_counted);
                let first = in_jsdoc().next().or_else(|| in_ast().map(|reference| reference.span()));
                first.unwrap_or_else(|| name.span())
            }
            Tool::Eslint => type_parameter.span(),
        };
        cx.report(report_span, SOLE)
            .comments_apply_at(type_parameter.span())
            .data("name", type_parameter.name())
            .data("descriptor", descriptor)
            .data("uses", uses)
            .labels_with(|labels| {
                let name = bstr::BStr::new(type_parameter.name().bytes());
                labels.first(format!("This is the only usage of type parameter {name} in the signature."));
                labels.push(type_parameter.span(), "");
            })
            .suggest(REPLACE_USAGES_WITH_CONSTRAINT, |fixer| {
                replace_usages_with_constraint(fixer, type_parameters, type_parameter, variable, own_class)
            });
    }
}

impl Rule for NoUnnecessaryTypeParameters {
    const META: Meta = Meta::typescript("no-unnecessary-type-parameters", Kind::Problem)
        .has_suggestions()
        .presets(Presets::STRICT_TYPE_CHECKED)
        .requires_types();
    const ON: On = On::new().funcs().classes();
    type State<'a> = State<'a>;

    fn new(_: &Options) -> Self {
        NoUnnecessaryTypeParameters
    }

    fn start<'a>(&self, _: &'a File<'a>) -> Option<State<'a>> {
        Some(State::default())
    }

    fn func<'a>(&self, node: Func<'a>, cx: &mut Cx<'a, Self>) {
        let type_parameters = node.type_params();
        // Upstream doesn't listen for a `TSConstructSignatureDeclaration`.
        if type_parameters.is_empty() || node.kind() == FnKind::ConstructSignature {
            return;
        }
        let start_of_body = match node.body() {
            FnBody::Block(_) => node.body_span().map(|body| body.start),
            // For tsgolint whatever a returned function mentions is part of the signature.
            FnBody::Expr(body) if cx.language().is_oxlint() && body.as_fn().is_some() && !body.is_parenthesized() => {
                None
            }
            FnBody::Expr(body) => Some(body.span().start),
            FnBody::None => node.return_type().map(|return_type| return_type.annotation_span().end),
        };
        let start_of_body = start_of_body.unwrap_or(u32::MAX);
        check_node(cx, node.ts_node(), type_parameters, start_of_body, None, "function", |known| {
            let ts_node = node.ts_node();
            let State { counts_by_type, without_type_parameters } = known;
            let mut count = || {
                let mut counts = Counts::default();
                collect_type_parameter_usage_counts(ts_node, &mut counts, false, without_type_parameters);
                Rc::new(counts)
            };
            match ts_node.kind() {
                SyntaxKind::CallSignature | SyntaxKind::Constructor => count(),
                // Each overload of a function has the function's type, with the signatures of all overloads.
                _ => {
                    let ty = ts_node.get_type_at_location();
                    Rc::clone(counts_by_type.get_or_insert_with(ty, count))
                }
            }
        });
    }

    fn class<'a>(&self, node: Class<'a>, cx: &mut Cx<'a, Self>) {
        let type_parameters = node.type_params();
        if type_parameters.is_empty() {
            return;
        }
        let is_oxlint = cx.language().is_oxlint();
        let start_of_body = node.body_span().start;
        check_node(cx, node.ts_node(), type_parameters, start_of_body, Some(node), "class", |known| {
            let (mut counts, known) = (Counts::default(), &mut known.without_type_parameters);
            for type_parameter in type_parameters {
                collect_type_parameter_usage_counts(type_parameter.ts_node(), &mut counts, true, known);
            }
            // tsgolint also looks at the `extends` and `implements` clauses. Upstream has already exempted a type
            // parameter that's used as a type argument.
            let clauses = node.ts_node().children().filter(|it| is_oxlint && it.kind() == SyntaxKind::HeritageClause);
            for heritage_type in clauses.flat_map(|clause| clause.children()) {
                collect_type_parameter_usage_counts(heritage_type, &mut counts, true, known);
            }
            // A static block has no type.
            for member in node.members().iter().filter(|member| member.kind() != MemberKind::StaticBlock) {
                collect_type_parameter_usage_counts(member.ts_node(), &mut counts, true, known);
            }
            Rc::new(counts)
        });
    }
}
