use bstr::ByteSlice;
use bun_lint::prelude::*;
use bun_lint::rule::Plugin;
use bun_lint::utils::ts_scope::keeps_value_out_of_rest;
use rustc_hash::FxHashSet;

/// Checks for arguments that are only used in recursion with no side effects.
pub struct OnlyUsedInRecursion;

const ONLY_USED_IN_RECURSION: &Message = &Message::new("", "Parameter `{{param_name}}` is only used in recursive calls");

#[derive(Default)]
pub struct State<'a> {
    /// The names the module exports. Computed lazily, once there's something to report.
    exported_bindings: Option<FxHashSet<Name<'a>>>,
}

impl Rule for OnlyUsedInRecursion {
    const META: Meta = Meta::oxlint(Plugin::Oxc, "only-used-in-recursion", Kind::Problem).fixable(Fixable::Code);
    const ON: On = On::new().funcs();
    type State<'a> = State<'a>;

    fn new(_: &Options) -> Self {
        OnlyUsedInRecursion
    }

    fn start<'a>(&self, _: &'a File<'a>) -> Option<Self::State<'a>> {
        Some(State::default())
    }

    fn func<'a>(&self, func: Func<'a>, cx: &mut Cx<'a, Self>) {
        if !matches!(func.kind(), FnKind::Decl | FnKind::Expr | FnKind::Arrow) || !func.has_body() || func.params().is_empty() {
            return;
        }
        let Some(function) = function_symbol(func) else {
            return;
        };
        // Computed lazily, once a parameter qualifies.
        let mut known = None;
        let mut is_reassigned = || *known.get_or_insert_with(|| is_function_reassigned(function));
        let parameter_count = func.params().iter().filter(|it| !it.is_rest()).count();
        for (parameter_index, parameter) in func.params().iter().take(parameter_count).enumerate() {
            let pattern = parameter.pat();
            match pattern.kind() {
                PatKind::Ident(_) => {
                    if let Some(symbol) = pattern.symbol()
                        && is_parameter_only_used_in_recursion(function, symbol, parameter_index)
                        && !is_reassigned()
                    {
                        let is_last = parameter_index + 1 == parameter_count;
                        report_parameter(cx, func, function, pattern, symbol, is_last.then_some(parameter_index));
                    }
                }
                PatKind::Object(properties) => {
                    for property in properties.iter().filter(|it| !it.is_rest()) {
                        if let Some(symbol) = property.value().symbol()
                            && let Some(name) = property.key().and_then(Key::name)
                            && is_jsx_property_only_used_in_recursion(symbol, name, function)
                            && !is_reassigned()
                        {
                            report_jsx_property(cx, function, property, symbol, name);
                        }
                    }
                }
                _ => {}
            }
        }
    }
}

/// Returns the variable that the function initializes, or else the symbol its own name declares.
fn function_symbol(func: Func<'_>) -> Option<Symbol<'_>> {
    let declared = match func.owner() {
        Node::Expr(e) => match e.parent() {
            Node::VarDecl(declarator) if declarator.pat().tag() == PatTag::Ident => declarator.pat().symbol(),
            _ => None,
        },
        _ => None,
    };
    declared.or_else(|| func.symbol())
}

/// Returns what oxlint counts as references to a symbol: not the name in a declaration with an initializer, nor the `a`
/// in `a is T`.
fn symbol_references(symbol: Symbol<'_>) -> impl Iterator<Item = Reference<'_>> {
    symbol.references().filter(|it| {
        !it.is_jsx_pragma()
            && match it.node() {
                Node::Pat(_) => false,
                Node::Type(ty) => ty.tag() != TypeTag::Predicate,
                _ => true,
            }
    })
}

/// Returns the call that directly contains the reference, as an argument or as the callee.
fn enclosing_call(reference: Reference<'_>) -> Option<(Expr<'_>, Call<'_>)> {
    let identifier = reference.expr().filter(|it| !it.is_parenthesized())?;
    let parent = identifier.parent().as_expr()?;
    Some((parent, parent.as_call()?))
}

impl<'a> State<'a> {
    fn is_exported(&mut self, function: Symbol<'a>) -> bool {
        self.exported_bindings.get_or_insert_with(|| exported_bindings(function.file())).contains(&function.name())
    }
}

fn exported_bindings<'a>(file: &'a File<'a>) -> FxHashSet<Name<'a>> {
    let mut names = FxHashSet::default();
    for statement in file.body() {
        match statement.kind() {
            StmtKind::ExportNamed(export) => names.extend(export.items().iter().map(|it| it.exported().name())),
            StmtKind::ExportStar { alias, .. } => names.extend(alias.map(Ident::name)),
            StmtKind::ImportEquals(import) if import.flags().contains(Flags::EXPORT) => {
                names.insert(import.name().name());
            }
            _ if !statement.is_exported() || statement.is_default_export() => {}
            StmtKind::Var(declarations) => {
                for declarator in declarations {
                    declarator.pat().for_each_binding(&mut |pat| names.extend(pat.as_ident()));
                }
            }
            StmtKind::Fn(func) => names.extend(func.name().map(Ident::name)),
            StmtKind::Class(class) => names.extend(class.name().map(Ident::name)),
            StmtKind::Interface(interface) => {
                names.insert(interface.name().name());
            }
            StmtKind::TypeAlias(alias) => {
                names.insert(alias.name().name());
            }
            StmtKind::Enum(declaration) => {
                names.insert(declaration.name().name());
            }
            StmtKind::Module(module) => {
                if let ModuleName::Ident(name) = module.name() {
                    names.insert(name.name());
                }
            }
            _ => {}
        }
    }
    names
}

/// `last_index`: the parameter's index, if it's the last parameter.
fn report_parameter<'a>(
    cx: &mut Cx<'a, OnlyUsedInRecursion>,
    func: Func<'a>,
    function: Symbol<'a>,
    parameter: Pat<'a>,
    symbol: Symbol<'a>,
    last_index: Option<usize>,
) {
    let fixable = last_index.filter(|_| !cx.state.is_exported(function));
    let report = cx.report(parameter, ONLY_USED_IN_RECURSION).data("param_name", symbol.name());
    let Some(parameter_index) = fixable else {
        return;
    };
    report.fix_dangerously(|fixer| {
        let mut fix = vec![delete_with_preceding_separator(fixer, parameter.span())];
        fix.extend(symbol_references(symbol).map(|it| delete_with_preceding_separator(fixer, it.span())));
        // Also remove the argument from calls outside the function.
        let function_span = func.estree_span();
        for (call_expr, call) in symbol_references(function).filter_map(enclosing_call) {
            if call.args().len() == parameter_index + 1
                && !function_span.contains(call_expr.span())
                && let Some(argument) = call.args().get(parameter_index)
            {
                fix.push(delete_with_preceding_separator(fixer, argument.outer_span()));
            }
        }
        fix
    });
}

fn report_jsx_property<'a>(
    cx: &mut Cx<'a, OnlyUsedInRecursion>,
    function: Symbol<'a>,
    property: PatProp<'a>,
    symbol: Symbol<'a>,
    property_name: Name<'a>,
) {
    let is_exported = cx.state.is_exported(function);
    let report = cx.report(property, ONLY_USED_IN_RECURSION).data("param_name", property_name);
    if is_exported || keeps_value_out_of_rest(property.value()) {
        return;
    }
    report.fix_dangerously(|fixer| {
        // The property could also come from a spread attribute.
        if symbol_references(symbol).any(is_used_with_spread_attribute) {
            return None;
        }
        let mut fix = vec![delete_with_surrounding_separators(fixer, property.span())];
        fix.extend(symbol_references(symbol).filter_map(|it| enclosing_jsx_attribute(it.node())).map(|it| fixer.remove(it)));
        Some(fix)
    });
}

/// Returns the JSX attributes that contain `node`, innermost first, including spread attributes.
fn enclosing_jsx_attribute_items(node: Node<'_>) -> impl Iterator<Item = Prop<'_>> {
    node.ancestors().filter_map(|it| match it {
        Node::Prop(prop) if prop.is_jsx_attribute() => Some(prop),
        _ => None,
    })
}

fn enclosing_jsx_attribute(node: Node<'_>) -> Option<Prop<'_>> {
    enclosing_jsx_attribute_items(node).find(|it| it.kind() != PropKind::Spread)
}

fn jsx_element_of(attribute: Prop<'_>) -> Option<Jsx<'_>> {
    match attribute.parent().as_expr()?.kind() {
        ExprKind::Jsx(jsx) => Some(jsx),
        _ => None,
    }
}

fn is_used_with_spread_attribute(reference: Reference) -> bool {
    enclosing_jsx_attribute_items(reference.node())
        .filter_map(jsx_element_of)
        .any(|element| element.attrs().iter().any(|it| it.kind() == PropKind::Spread))
}

fn is_parameter_only_used_in_recursion<'a>(function: Symbol<'a>, parameter: Symbol<'a>, parameter_index: usize) -> bool {
    let mut is_used = false;
    for reference in symbol_references(parameter) {
        is_used = true;
        let Some((_, call)) = enclosing_call(reference) else {
            return false;
        };
        let Some(call_arg) = call.args().get(parameter_index) else {
            return false;
        };
        if call_arg.as_ident().is_some_and(|name| name != parameter.name()) && !call_arg.is_parenthesized() {
            return false;
        }
        let callee = call.callee();
        if callee.is_parenthesized() || callee.symbol() != Some(function) {
            return false;
        }
    }
    is_used
}

fn is_jsx_property_only_used_in_recursion<'a>(symbol: Symbol<'a>, property_name: Name<'a>, function: Symbol<'a>) -> bool {
    let mut is_used = false;
    for reference in symbol_references(symbol) {
        is_used = true;
        // It has to be the whole content of the braces.
        let Some(identifier) = reference.expr().filter(|it| it.jsx_container_span().is_some() && !it.is_parenthesized()) else {
            return false;
        };
        let node = Node::Expr(identifier);
        // `a:b` isn't an identifier.
        let is_same_name = |key: Key<'a>| {
            matches!(key.kind(), KeyKind::Ident(name) if name == property_name && !bun_core::strings::contains_char(name.bytes(), b':'))
        };
        if !enclosing_jsx_attribute(node).and_then(Prop::key).is_some_and(is_same_name) {
            return false;
        }
        let element = enclosing_jsx_attribute_items(node).next().and_then(jsx_element_of);
        if element.and_then(get_jsx_element_symbol) != Some(function) {
            return false;
        }
    }
    is_used
}

fn is_function_reassigned(function: Symbol) -> bool {
    function.has_modifying_references()
        && symbol_references(function).filter_map(Reference::expr).any(|identifier| {
            matches!(identifier.parent(), Node::Expr(parent)
                if parent.tag() == ExprTag::Assign && parent.left() == Some(identifier) && !parent.is_assignment_target())
        })
}

/// Returns what the `A` in `<A>` or `<A.b.c>` refers to. `<a>` doesn't refer to anything.
fn get_jsx_element_symbol(element: Jsx<'_>) -> Option<Symbol<'_>> {
    let tag = element.tag()?;
    let mut identifier = tag;
    while let ExprKind::Dot { obj, .. } = identifier.kind() {
        identifier = obj;
    }
    let is_intrinsic = identifier == tag && identifier.as_ident()?.bytes().first().is_some_and(u8::is_ascii_lowercase);
    (!is_intrinsic).then(|| identifier.symbol()).flatten()
}

fn is_separator(c: char) -> bool {
    c.is_whitespace() || c == ','
}

/// Returns the start of the whitespace and commas before `at`.
fn skip_separators_back(text: &[u8], at: u32) -> u32 {
    let before = text.get(..at as usize).unwrap_or_default();
    before.char_indices().rev().take_while(|it| is_separator(it.2)).last().map_or(at, |it| it.0 as u32)
}

fn delete_with_preceding_separator(fixer: Fixer, span: Span) -> Fix {
    fixer.remove(Span::new(skip_separators_back(fixer.file().text(), span.start), span.end))
}

fn delete_with_surrounding_separators(fixer: Fixer, span: Span) -> Fix {
    let text = fixer.file().text();
    let after = text.get(span.end as usize..).unwrap_or_default();
    // If only separators follow up to the end of the text, none of them are deleted.
    let end = after.char_indices().find(|it| !is_separator(it.2)).map_or(span.end, |it| span.end + it.0 as u32);
    fixer.remove(Span::new(skip_separators_back(text, span.start), end))
}
