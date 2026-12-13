use bun_lint::prelude::*;
use bun_lint::types::utils::is_type_reference_type;
use bun_lint::types::{IdSet, SyntaxKind, TsNode, TsSymbol, Type};
use smallvec::SmallVec;

/// Disallow type arguments that are equal to the default.
pub struct NoUnnecessaryTypeArguments;

const UNNECESSARY_TYPE_PARAMETER: &Message = &Message::new(
    "unnecessaryTypeParameter",
    "This is the default value for this type parameter, so it can be omitted.",
);

/// `ts.TypeParameterDeclaration[]`
type TypeParameters<'a> = SmallVec<[TsNode<'a>; 4]>;

/// `declaration.typeParameters`. `None` if it has none.
fn type_parameters_of(declaration: TsNode<'_>) -> Option<TypeParameters<'_>> {
    // The type parameters are consecutive and come before the members.
    let is_type_parameter = |child: &TsNode| child.kind() == SyntaxKind::TypeParameter;
    let children = declaration.children().skip_while(|child| !is_type_parameter(child));
    let type_parameters: TypeParameters = children.take_while(is_type_parameter).collect();
    (!type_parameters.is_empty()).then_some(type_parameters)
}

fn is_type_context_declaration(decl: TsNode) -> bool {
    matches!(decl.kind(), SyntaxKind::TypeAliasDeclaration | SyntaxKind::InterfaceDeclaration)
}

/// `checker.getSymbolAtLocation(expression)`, which returns nothing for a `ParenthesizedExpression`.
fn get_symbol_at_location(expression: Expr<'_>) -> Option<TsSymbol<'_>> {
    if expression.is_parenthesized() {
        return None;
    }
    expression.ts_symbol()
}

fn get_construct_signature_declaration(symbol: TsSymbol<'_>) -> Option<TsNode<'_>> {
    symbol.get_type().get_construct_signatures().first()?.declaration()
}

/// `sym_at_location` is the symbol of the name the type arguments follow. `is_in_type_context` means it's a type name,
/// not the class that a class extends or that `new` is applied to.
fn get_type_parameters_from_type(
    sym_at_location: Option<TsSymbol<'_>>,
    is_in_type_context: bool,
    tool: Tool,
) -> Option<TypeParameters<'_>> {
    let sym_at_location = sym_at_location?;
    let symbol = sym_at_location.skip_alias();
    let mut declarations: SmallVec<[TsNode; 4]> = symbol.declarations().collect();
    if tool == Tool::Oxlint {
        // tsgolint keeps the relative order of the type declarations and of the others. The first declaration that can
        // have type parameters decides, even if it has none.
        utils::sort::sort_by_key(&mut declarations, |&decl| {
            is_type_context_declaration(decl) != is_in_type_context
        });
        let declaration = declarations.into_iter().find_map(|decl| match decl.kind() {
            SyntaxKind::TypeAliasDeclaration
            | SyntaxKind::InterfaceDeclaration
            | SyntaxKind::ClassDeclaration
            | SyntaxKind::ClassExpression => Some(decl),
            SyntaxKind::VariableDeclaration => get_construct_signature_declaration(symbol),
            _ => None,
        })?;
        return type_parameters_of(declaration);
    }
    utils::sort::sort_by_key(&mut declarations, |&decl| !is_type_context_declaration(decl));
    if !is_in_type_context {
        declarations.reverse();
    }
    declarations.into_iter().find_map(|decl| match decl.kind() {
        SyntaxKind::TypeAliasDeclaration
        | SyntaxKind::InterfaceDeclaration
        | SyntaxKind::ClassDeclaration
        | SyntaxKind::ClassExpression => type_parameters_of(decl),
        SyntaxKind::VariableDeclaration => {
            type_parameters_of(get_construct_signature_declaration(sym_at_location)?)
        }
        _ => None,
    })
}

/// tsgolint's `constructorArgumentsCanInferTypeParameters`: true if a parameter type of `constructor` mentions one of
/// `type_parameters`, so that without type arguments they'd be inferred from the arguments of `new`.
fn tsgolint_arguments_can_infer<'a>(constructor: TsNode<'a>, type_parameters: &[TsNode<'a>]) -> bool {
    let names = type_parameters.iter().filter_map(|it| it.name());
    let symbols: IdSet<TsSymbol> = names.filter_map(|it| it.get_symbol_at_location()).collect();
    let parameters = constructor.children().filter(|it| it.kind() == SyntaxKind::Parameter);
    let mut pending: SmallVec<[TsNode; 8]> = parameters.filter_map(TsNode::type_node).collect();
    while let Some(node) = pending.pop() {
        if node.kind() == SyntaxKind::Identifier
            && node.get_symbol_at_location().is_some_and(|it| symbols.contains(it))
        {
            return true;
        }
        pending.extend(node.children());
    }
    false
}

/// True if two distinct types are references to the same generic type with the same type arguments.
fn is_same_type_reference<'a>(a: Type<'a>, b: Type<'a>) -> bool {
    match (is_type_reference_type(a), is_type_reference_type(b)) {
        (true, true) => {
            a.has_same_target_as(b) && a.get_type_arguments().iter().eq(b.get_type_arguments())
        }
        (true, false) => a.target() == Some(b) && a.get_type_arguments().is_empty(),
        (false, true) => b.target() == Some(a) && b.get_type_arguments().is_empty(),
        (false, false) => false,
    }
}

fn check_ts_args_and_parameters<'a>(
    es_parameters: List<'a, TypeNode<'a>>,
    type_parameters: &[TsNode<'a>],
    cx: &Cx<'a, NoUnnecessaryTypeArguments>,
) {
    // Only the last one. The ones before it have to stay as long as it's there.
    let Some(i) = es_parameters.len().checked_sub(1) else {
        return;
    };
    let (Some(arg), Some(param)) = (es_parameters.get(i), type_parameters.get(i)) else {
        return;
    };
    let Some(default) = param.default_type() else {
        return;
    };
    let (default_type, arg_type) = (default.get_type_at_location(), arg.ty());
    if default_type.is_unresolved() || arg_type.is_unresolved() {
        return;
    }
    if default_type != arg_type && !is_same_type_reference(default_type, arg_type) {
        return;
    }
    cx.report(arg, UNNECESSARY_TYPE_PARAMETER).fix(|fixer| {
        let range = match i.checked_sub(1).and_then(|before| es_parameters.get(before)) {
            Some(previous) => Span::new(previous.span().end, arg.span().end),
            None => es_parameters.angle_brackets_span()?,
        };
        Some(fixer.remove(range))
    });
}

impl NoUnnecessaryTypeArguments {
    /// A `TSTypeReference`, a `TSInterfaceHeritage` or a `TSClassImplements`.
    fn check_type<'a>(&self, node: TypeNode<'a>, cx: &mut Cx<'a, Self>) {
        let (TypeKind::Ref { args, .. } | TypeKind::Heritage { args, .. }) = node.kind() else {
            return;
        };
        if args.is_empty() {
            return;
        }
        // `typeName` of a `TypeReference`, `expression` of an `ExpressionWithTypeArguments`
        let name = node.ts_node().children().next();
        let symbol = name.and_then(|name| name.get_symbol_at_location());
        let tool = cx.language().tool();
        // For tsgolint an interface's `extends` entry isn't in a type context.
        let is_interface_heritage = matches!(
            node.parent(),
            Node::Stmt(statement) if matches!(statement.tag(), StmtTag::Interface)
        );
        let is_in_type_context = !(tool == Tool::Oxlint && is_interface_heritage);
        if let Some(type_parameters) =
            get_type_parameters_from_type(symbol, is_in_type_context, tool)
        {
            check_ts_args_and_parameters(args, &type_parameters, cx);
        }
    }

    fn check_class<'a>(&self, class: Class<'a>, cx: &mut Cx<'a, Self>) {
        let args = class.extends_args();
        if args.is_empty() {
            return;
        }
        let symbol = class.extends().and_then(get_symbol_at_location);
        let tool = cx.language().tool();
        if let Some(type_parameters) = get_type_parameters_from_type(symbol, false, tool) {
            check_ts_args_and_parameters(args, &type_parameters, cx);
        }
    }

    fn check_call<'a>(&self, node: Expr<'a>, cx: &mut Cx<'a, Self>) {
        let (args, class) = match node.kind() {
            ExprKind::Call(call) | ExprKind::TaggedTemplate(call) => (call.type_args(), None),
            ExprKind::New(call) => (call.type_args(), Some(call)),
            ExprKind::Jsx(jsx) => (jsx.type_args(), None),
            _ => return,
        };
        if args.is_empty() {
            return;
        }
        let tool = cx.language().tool();
        let class_type_parameters =
            || get_type_parameters_from_type(get_symbol_at_location(class?.callee()), false, tool);
        let sig_decl = node.resolved_signature().and_then(|sig| sig.declaration());
        let type_parameters = match sig_decl {
            // A constructor has none. tsgolint falls back to the class's.
            Some(sig_decl) => {
                type_parameters_of(sig_decl).or_else(|| class_type_parameters().filter(|_| tool == Tool::Oxlint))
            }
            None => class_type_parameters(),
        };
        let Some(type_parameters) = type_parameters else {
            return;
        };
        if tool == Tool::Oxlint
            && args.len() == 1
            && class.is_some_and(|it| !it.args().is_empty())
            && sig_decl.is_some_and(|it| tsgolint_arguments_can_infer(it, &type_parameters))
        {
            return;
        }
        check_ts_args_and_parameters(args, &type_parameters, cx);
    }

    /// An `A<B>` that isn't called. tsgolint treats it like the class that a class extends.
    fn check_instantiation<'a>(&self, node: Expr<'a>, cx: &mut Cx<'a, Self>) {
        let tool = cx.language().tool();
        if let ExprKind::Instantiation { expr, type_args } = node.kind()
            && let Some(type_parameters) =
                get_type_parameters_from_type(get_symbol_at_location(expr), false, tool)
        {
            check_ts_args_and_parameters(type_args, &type_parameters, cx);
        }
    }
}

const CALLS: [ExprTag; 4] = [
    ExprTag::Call,
    ExprTag::New,
    ExprTag::TaggedTemplate,
    ExprTag::Jsx,
];

impl Rule for NoUnnecessaryTypeArguments {
    const META: Meta = Meta::typescript("no-unnecessary-type-arguments", Kind::Suggestion)
        .fixable(Fixable::Code)
        .presets(Presets::STRICT_TYPE_CHECKED)
        .requires_types();
    const ON: On = On::new()
        .exprs(&[ExprTag::Instantiation])
        .types(&[TypeTag::Ref, TypeTag::Heritage])
        .classes()
        .exprs(&CALLS);
    no_state!();

    fn new(_: &Options) -> Self {
        NoUnnecessaryTypeArguments
    }

    // Not checked: the type arguments of a `TSInstantiationExpression`, where defaults don't apply, of a `TSTypeQuery`
    // and of a `TSImportType`.
    fn narrow<'a>(&self, file: &'a File<'a>) -> On {
        let mut on = On::new();
        if file.language().is_oxlint() {
            on = on.exprs(&[ExprTag::Instantiation]);
        }
        on.types(&[TypeTag::Ref, TypeTag::Heritage])
            .classes()
            .exprs(&CALLS)
    }

    fn expr<'a>(&self, node: Expr<'a>, cx: &mut Cx<'a, Self>) {
        match node.tag() {
            ExprTag::Instantiation => self.check_instantiation(node, cx),
            ExprTag::Call | ExprTag::New | ExprTag::TaggedTemplate | ExprTag::Jsx => {
                self.check_call(node, cx);
            }
            _ => {}
        }
    }

    fn ty<'a>(&self, node: TypeNode<'a>, cx: &mut Cx<'a, Self>) {
        self.check_type(node, cx);
    }

    fn class<'a>(&self, class: Class<'a>, cx: &mut Cx<'a, Self>) {
        self.check_class(class, cx);
    }
}
