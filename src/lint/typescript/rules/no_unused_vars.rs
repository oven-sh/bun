use bun_core::strings;
use bun_lint::ast::walk::{Visitor, walk_node};
use bun_lint::linter::globals::LibDefinition;
use bun_lint::prelude::*;
use bun_lint::semantic::DeclarationKinds;
use bun_lint::types::IdMap;
use bun_lint::utils::ancestor_memo::AncestorMemo;
use bun_lint::utils::oxlint::AmbientAncestors;
use bun_lint::utils::ts_scope::{
    SymbolSet, UsedMarks, Variable, VariableAnalysis, collect_unused_variables, collect_variables,
    has_rest_sibling, is_defined_in_array_pattern, is_referenced_in_array_pattern,
    is_type_only_reference, is_used_global_variable,
};
use bun_lint::utils::ts_utils::is_definition_file;
use bun_lint_eslint::rules::no_unused_vars::{
    Args, NoUnusedVars as Base, Pattern, UNUSED_VAR, USED_IGNORED_VAR, VariableType, Vars,
    is_first_parameter_named,
};
use smallvec::SmallVec;
use std::cell::RefCell;
use std::cmp::Reverse;

/// Disallow unused variables.
pub struct NoUnusedVars {
    /// The options shared with ESLint's rule.
    base: Base,
    autofixes_imports: bool,
    /// oxlint options.
    fix_imports: FixMode,
    fix_variables: FixMode,
    /// True if the options are an object.
    has_options_object: bool,
    /// An oxlint option.
    reports_vars_only_used_as_types: bool,
}

const REMOVE_UNUSED_IMPORT_DECLARATION: &Message = &Message::new(
    "removeUnusedImportDeclaration",
    "Remove unused import declaration.",
);
const REMOVE_UNUSED_VAR: &Message =
    &Message::new("removeUnusedVar", "Remove unused variable \"{{varName}}\".");
const USED_ONLY_AS_TYPE: &Message = &Message::new(
    "usedOnlyAsType",
    "'{{varName}}' is {{action}} but only used as a type{{additional}}.",
);

/// oxlint doesn't report the names in `/* global a */`.
fn oxlint_ignores_globals_in_comments(file: &File) -> bool {
    file.language().is_oxlint()
}

/// With `vars: "local"`, oxlint ignores a `var` at the top level of the file, even in a module.
fn oxlint_treats_as_global(variable: Variable, def: Declaration) -> bool {
    matches!(
        variable.scope().kind(),
        ScopeKind::Global | ScopeKind::Module
    ) && matches!(def.node(), Some(Node::VarDecl(it)) if it.var_kind() == VarKind::Var)
}

/// oxlint reports a variable that's assigned but never read at its declaration, not at the last assignment.
fn oxlint_reports_at_declaration(file: &File) -> bool {
    file.language().is_oxlint()
}

/// True if oxlint 1.87 counts `variable` as used although typescript-eslint doesn't. This is its rule's `has_usages`,
/// as far as value reads are concerned. It's only called for the few variables that are about to be reported.
fn oxlint_counts_as_used<'a>(
    variable: Variable<'a>,
    reports_vars_only_used_as_types: bool,
    walks: &RefCell<OxlintWalks<'a>>,
) -> bool {
    let (mut is_variable, mut is_function_or_class, mut is_class) = (false, false, false);
    for def in variable.defs() {
        is_variable |= matches!(def, Declaration::Var(_) | Declaration::Param(_));
        is_function_or_class |= matches!(def, Declaration::Fn(_) | Declaration::Class(_));
        is_class |= matches!(def, Declaration::Class(_));
    }
    let symbol = variable.symbol();
    let kinds = symbol.declaration_kinds();
    let statements = DeclarationKinds::TYPE
        | DeclarationKinds::TS_ENUM_NAME
        | DeclarationKinds::TS_MODULE_NAME
        | DeclarationKinds::IMPORT_BINDING;
    // oxlint's `is_maybe_callable`: if the name is also a type, a namespace or an import, a read inside its own
    // function or class is a use.
    let is_callable = (is_variable || is_function_or_class)
        && !kinds.intersects(statements)
        && !(kinds.contains(DeclarationKinds::CATCH_CLAUSE)
            && variable.defs().any(Declaration::is_catch_parameter));
    // A value and a type with the same name are one symbol: `const A = 0; export type A = typeof A;`
    if kinds.intersects(statements)
        && matches!(
            variable.scope().kind(),
            ScopeKind::Global | ScopeKind::Module
        )
        && variable
            .defs()
            .any(|it| matches!(it.node(), Some(Node::Stmt(it)) if it.is_exported()))
    {
        return true;
    }
    let walks = &mut *walks.borrow_mut();
    walks.values = None;
    // For oxlint a class's name is one variable. In a class that's the only declaration, no reference counts as a
    // use, so those outside its scope are enough. In one that merges with an interface or a namespace, some do:
    // `interface A {} class A { m() { return new A(); } }`.
    let all = (is_class && symbol.declarations().nth(1).is_some()).then(|| symbol.references());
    let outer = all.is_none().then(|| variable.references());
    // oxc has no reference to `React` for a JSX element.
    (all.into_iter().flatten())
        .chain(outer.into_iter().flatten())
        .filter(|it| !it.is_jsx_pragma())
        .any(|it| {
            let is_in_own_declaration = || {
                oxlint_is_in_own_declaration(variable, it)
                    || is_class && oxlint_is_type_self_usage(symbol, it)
            };
            if !it.is_value() {
                if is_class {
                    return !is_in_own_declaration();
                }
                return !variable
                    .defs()
                    .filter_map(Declaration::node)
                    .any(|node| node.span().contains(it.span()));
            }
            if is_type_only_reference(variable.symbol(), it) {
                return !reports_vars_only_used_as_types
                    && oxlint_counts_type_query_as_use(variable, it);
            }
            if is_in_own_declaration() && oxlint_is_type_only_read(symbol.file(), it) {
                return false;
            }
            it.is_read()
            && !(is_variable && oxlint_is_self_reassignment(variable, it, walks))
            // `is_definitely_reassignable_variable` is true for a `const` too, because it only excludes a `const`
            // that's also a function.
            && !(is_variable && oxlint_is_discarded_read(variable, it, walks))
            && !(is_callable && oxlint_is_self_call(variable, it, is_function_or_class, walks))
        })
}

/// oxlint's `is_type_self_usage` for a name that a class declares: true if the innermost class, interface or type
/// alias around `reference` declares the name, and `reference` isn't in a variable declaration or in a `typeof` type
/// on the way there. A class contains its decorators, so `@dec<A>() class A {}` doesn't use `A`. A type alias can't
/// declare the name of a class, so it only ends the search.
fn oxlint_is_type_self_usage<'a>(symbol: Symbol<'a>, reference: Reference<'a>) -> bool {
    for ancestor in reference.node().ancestors() {
        match ancestor {
            Node::Class(class) => return class.symbol() == Some(symbol),
            Node::Stmt(statement)
                if matches!(statement.tag(), StmtTag::Interface | StmtTag::TypeAlias) =>
            {
                return symbol.declarations().any(|it| it.node() == Some(ancestor));
            }
            // For oxc, the `e` of `catch (e)` isn't a variable declaration.
            Node::VarDecl(it)
                if !matches!(it.parent(), Node::Stmt(it) if it.tag() == StmtTag::Try) =>
            {
                return false;
            }
            Node::Type(ty) if ty.tag() == TypeTag::Typeof => return false,
            _ => {}
        }
    }
    false
}

/// True if one of its declarations starts with `export`.
fn is_exported(variable: Variable) -> bool {
    let is_export = |owner: Node| matches!(owner, Node::Stmt(statement) if statement.is_exported());
    variable.defs().any(|def| match def {
        Declaration::Param(_) => false,
        def => def.node().is_some_and(|node| match node {
            Node::VarDecl(declaration) => is_export(declaration.parent()),
            Node::Func(func) => is_export(func.owner()),
            Node::Class(class) => is_export(class.owner()),
            node => is_export(node),
        }),
    })
}

/// A deduplicated list of the variables mentioned somewhere.
#[derive(Default)]
struct Mentioned<'a> {
    seen: SymbolSet,
    all: Vec<Symbol<'a>>,
}

impl<'a> Mentioned<'a> {
    #[inline]
    fn add(&mut self, symbol: Symbol<'a>) {
        if !self.seen.contains(symbol) {
            self.seen.insert(symbol);
            self.all.push(symbol);
        }
    }
}

impl<'a> Visitor<'a> for Mentioned<'a> {
    fn enter(&mut self, node: Node<'a>) {
        if let Node::Expr(e) = node
            && e.tag() == ExprTag::Ident
            && let Some(symbol) = e.reference().and_then(Reference::symbol)
        {
            self.add(symbol);
        }
    }

    fn exit(&mut self, _: Node<'a>) {}
}

/// Returns the spans the comma operators `commas` discard: from each operator's start to the end of its left operand,
/// omitting spans nested in another one.
fn oxlint_discarded_parts(commas: &[Expr]) -> Vec<Span> {
    // Sort by end, descending, and put the outer one first among those that end together. The parser creates them in
    // the opposite order.
    let mut operators: Vec<(Reverse<u32>, u32, u32)> = (commas.iter().rev())
        .filter_map(|it| {
            Some((
                Reverse(it.span().end),
                it.span().start,
                it.left()?.span().end,
            ))
        })
        .collect();
    if !operators.is_sorted() {
        utils::sort::sort_unstable(&mut operators);
    }
    let mut parts = Vec::new();
    // The spans that can still contain upcoming operators. The others start after them.
    let mut open: Vec<Span> = Vec::new();
    for (Reverse(end), start, end_of_left) in operators {
        while open.last().is_some_and(|it| it.start >= end) {
            open.pop();
        }
        if !open
            .last()
            .is_some_and(|it| it.contains(Span::new(start, end)))
        {
            open.push(Span::new(start, end_of_left));
            parts.push(Span::new(start, end_of_left));
        }
    }
    parts
}

/// True if `named` holds exactly `others` plus the variables mentioned in the left operands of `commas`.
fn oxlint_matches_tree_walk<'a>(
    named: &Mentioned<'a>,
    mut others: Mentioned<'a>,
    commas: &[Expr<'a>],
) -> bool {
    let mut discarded: Vec<Expr<'a>> = commas.iter().filter_map(|it| it.left()).collect();
    // Walk each operand once, so skip the `a` of `a, b, c`, which is inside the `a, b`.
    utils::sort::sort_unstable_by_key(&mut discarded, |it| {
        (it.span().start, Reverse(it.span().end))
    });
    let mut end = 0;
    for operand in discarded {
        if operand.span().end > end {
            end = operand.span().end;
            walk_node(Node::Expr(operand), &mut others);
        }
    }
    others.all.len() == named.all.len() && others.all.iter().all(|it| named.seen.contains(*it))
}

/// Returns the variables that typescript-eslint counts as used and oxlint may not: targets of a logical assignment, as
/// in `a ||= 1;`, variables mentioned where a value is discarded, as in `(a, 0)`, variables modified in the middle
/// of an expression, as in `b && a++` and `for (;; a = a + 1);`, and classes named in their own decorators, as in
/// `@dec<A>() class A {}`. Most files have none.
///
/// `commas` holds the comma operators, `updates` the `++` and `--` expressions.
fn oxlint_unused_candidates<'a>(
    file: &'a File<'a>,
    commas: &[Expr<'a>],
    updates: &[Expr<'a>],
) -> Vec<Symbol<'a>> {
    let changed_by_logical_assignments = || {
        let mut named = Mentioned::default();
        for e in file.exprs_of_kind(ExprTag::Assign) {
            if let Some(Some(BinOp::And | BinOp::Or | BinOp::Nullish)) = e.assign_op()
                && let Some((_, target, _)) = e.as_assign()
            {
                named.enter(Node::Expr(target));
            }
        }
        named
    };
    let mut named = changed_by_logical_assignments();
    for part in oxlint_discarded_parts(commas) {
        let identifiers = file
            .references_within(part)
            .filter(|it| it.expr().is_some());
        identifiers
            .filter_map(Reference::symbol)
            .for_each(|it| named.add(it));
    }
    debug_assert!(oxlint_matches_tree_walk(
        &named,
        changed_by_logical_assignments(),
        commas
    ));
    let is_statement = |e: Expr| matches!(e.parent(), Node::Stmt(it) if it.tag() == StmtTag::Expr);
    // It's only read by `++`, `+=` and the like.
    let only_changed = |target: Expr<'a>| {
        let symbol = target.reference().and_then(Reference::symbol);
        symbol.filter(|it| it.references().all(Reference::is_write))
    };
    for e in updates.iter().filter(|it| !is_statement(**it)) {
        e.operand()
            .and_then(only_changed)
            .into_iter()
            .for_each(|it| named.add(it));
    }
    for e in file
        .exprs_of_kind(ExprTag::Assign)
        .filter(|it| !is_statement(*it))
    {
        match (e.assign_op(), e.as_assign()) {
            (Some(Some(BinOp::And | BinOp::Or | BinOp::Nullish)), _) => {}
            (Some(Some(_)), Some((_, target, _))) => only_changed(target)
                .into_iter()
                .for_each(|it| named.add(it)),
            (Some(None), Some((_, target, _))) => named.enter(Node::Expr(target)),
            _ => {}
        }
    }
    for class in file.classes() {
        // Its decorators are before its scope, so typescript-eslint counts `A` in `@dec<A>() class A {}` as a use.
        if class.decorators().next().is_some()
            && let (Some(name), Node::Stmt(_)) = (class.name(), class.owner())
            && let Some(symbol) = class.symbol()
            && file
                .references_within(Span::new(class.span().start, name.span().start))
                .any(|it| it.symbol() == Some(symbol))
            && !is_exported(Variable::new(symbol))
        {
            named.add(symbol);
        }
    }
    named.all
}

/// See [`oxlint_uses_hidden_by_type_parameters`].
fn can_be_hidden_by_type_parameter(def: Declaration) -> bool {
    matches!(
        def,
        Declaration::TypeParam(_)
            | Declaration::Module(_)
            | Declaration::Enum(_)
            | Declaration::ImportDefault(_)
            | Declaration::ImportNamespace(_)
            | Declaration::ImportSpec(_)
            | Declaration::ImportEquals(_)
    )
}

/// typescript-eslint puts what an `infer` declares in scope for the whole conditional type. For oxlint, as for
/// TypeScript, it's only in scope where the condition holds, so `type A<T> = B<T> extends { c: infer T } ? T : never`
/// uses its parameter. typescript-eslint also resolves the `A` in `A.B` to a type parameter with that name, although it
/// can only be a namespace, an enum or an import: `type C<A> = A.B<A>`. Returns the variables that are used in those
/// ways.
fn oxlint_uses_hidden_by_type_parameters<'a>(file: &'a File<'a>) -> SymbolSet {
    let is_qualified = |it: Reference| matches!(it.node(), Node::Type(ty) if matches!(ty.kind(), TypeKind::Ref { name, .. } if name.len() > 1));
    let mut used = SymbolSet::default();
    for symbol in file.symbols() {
        let Some(Declaration::TypeParam(param)) = symbol.declarations().next() else {
            continue;
        };
        if symbol.references().any(is_qualified)
            && let Some(outer) = symbol
                .scope()
                .parent()
                .and_then(|it| it.resolve_name(symbol.name()))
        {
            used.insert(outer);
        }
        let Node::Type(infer) = param.parent() else {
            continue;
        };
        if infer.tag() != TypeTag::Infer {
            continue;
        }
        let in_scope = Node::Type(infer)
            .ancestors()
            .find_map(|it| match it.as_type()?.kind() {
                TypeKind::Cond { extends, yes, .. }
                    if extends.outer_span().contains(infer.span()) =>
                {
                    Some([extends.outer_span(), yes.outer_span()])
                }
                _ => None,
            });
        let (Some(in_scope), Some(outer_scope)) = (in_scope, symbol.scope().parent()) else {
            continue;
        };
        if symbol
            .references()
            .any(|it| !in_scope.iter().any(|span| span.contains(it.span())))
            && let Some(outer) = outer_scope.resolve_name(symbol.name())
        {
            used.insert(outer);
        }
    }
    used
}

/// `typeof a` in a type, outside `a`'s own declaration. oxlint has an option for it, `reportVarsOnlyUsedAsTypes`, which
/// is off by default.
fn oxlint_counts_type_query_as_use(variable: Variable, reference: Reference) -> bool {
    is_type_only_reference(variable.symbol(), reference)
        && reference.expr().is_some()
        && !oxlint_is_in_own_declaration(variable, reference)
}

/// True for the identifier that oxc flags ([`OxlintTypeFlag`]) in an expression that's never evaluated at run time: the
/// computed name of an interface or type literal member, of an `abstract` or `declare` class member, or of an ambient
/// class's member, and an ambient class's `extends` expression. Inside the variable's own declaration oxlint doesn't
/// count that as a use, just as it doesn't count a type reference there.
fn oxlint_is_type_only_read<'a>(file: &'a File<'a>, reference: Reference<'a>) -> bool {
    let Some(name) = reference.expr() else {
        return false;
    };
    // oxc's `in_ambient_context`
    let is_ambient = |class: Class<'a>| {
        file.is_declaration_file()
            || class.flags().contains(Flags::AMBIENT)
            || AmbientAncestors::default().has_ambient_typescript_ancestor(Node::Class(class))
    };
    let owner = Node::Expr(name)
        .ancestors()
        .find(|it| matches!(it, Node::Member(_) | Node::Class(_) | Node::Stmt(_)));
    let evaluated = match owner {
        Some(Node::Member(member)) => member.computed_key().filter(|_| {
            member.is_signature()
                || member.flags().intersects(Flags::ABSTRACT | Flags::AMBIENT)
                || matches!(member.parent(), Node::Class(class) if is_ambient(class))
        }),
        Some(Node::Class(class)) => class.extends().filter(|_| is_ambient(class)),
        _ => None,
    };
    evaluated.is_some_and(|e| {
        if !e.span().contains(name.span()) {
            return false;
        }
        let mut flag = OxlintTypeFlag {
            name,
            is_set: true,
            tests: SmallVec::new(),
            is_on_name: false,
        };
        walk_node(Node::Expr(e), &mut flag);
        flag.is_on_name
    })
}

/// Follows the flag that oxc sets before it visits an expression that's never evaluated, and that the first
/// identifier takes. After the test of a conditional oxc restores what the conditional started with, so the `B` in
/// `[a ? B.c : 1]` has the flag too. A member expression clears the flag where it ends: the `B` in `[this.a + B.c]`
/// doesn't have it.
struct OxlintTypeFlag<'a> {
    name: Expr<'a>,
    is_set: bool,
    /// The tests of the conditionals around the current node that aren't over, each with the flag at its start.
    tests: SmallVec<[(Expr<'a>, bool); 2]>,
    /// The result: true if `name` took the flag.
    is_on_name: bool,
}

impl<'a> Visitor<'a> for OxlintTypeFlag<'a> {
    fn enter(&mut self, node: Node<'a>) {
        let Node::Expr(e) = node else {
            return;
        };
        if let Some((test, _, _)) = e.as_cond() {
            self.tests.push((test, self.is_set));
        } else if e.reference().is_some() {
            self.is_on_name |= self.is_set && e == self.name;
            self.is_set = false;
        }
    }

    fn exit(&mut self, node: Node<'a>) {
        let Node::Expr(e) = node else {
            return;
        };
        if matches!(e.tag(), ExprTag::Dot | ExprTag::Index) {
            self.is_set = false;
        }
        if let Some(&(test, was_set)) = self.tests.last()
            && test == e
        {
            self.is_set = was_set;
            self.tests.pop();
        }
    }
}

/// True if `reference` is in `variable`'s first declaration, which for a parameter is the parameter.
fn oxlint_is_in_own_declaration(variable: Variable, reference: Reference) -> bool {
    let declaration = match variable.defs().next() {
        Some(Declaration::Param(pat)) => Node::Pat(pat)
            .ancestors()
            .find(|it| matches!(it, Node::Param(_))),
        Some(def) => def.node(),
        None => None,
    };
    declaration.is_some_and(|it| it.span().contains(reference.span()))
}

/// True if oxlint 1.87 doesn't report `variable` because of how it's declared: its rule's `should_skip_symbol`,
/// `is_ignored` and `is_allowed_*`, as far as typescript-eslint would report it. Only the first declaration counts.
fn oxlint_never_reports(variable: Variable) -> bool {
    let has_declare =
        |owner: Node| matches!(owner, Node::Stmt(it) if it.flags().contains(Flags::AMBIENT));
    let is_exempt = match variable.defs().next() {
        Some(Declaration::Class(class)) => has_declare(class.owner()),
        Some(Declaration::Fn(function)) => !function.has_body() && has_declare(function.owner()),
        Some(Declaration::Module(module)) => has_declare(Node::Stmt(module.stmt())),
        // The names JSX can compile to, in a file that can have JSX.
        Some(
            import @ (Declaration::ImportDefault(_)
            | Declaration::ImportNamespace(_)
            | Declaration::ImportSpec(_)
            | Declaration::ImportEquals(_)),
        ) => {
            let file = variable.symbol().file();
            let is_type = match import {
                Declaration::ImportDefault(it) | Declaration::ImportNamespace(it) => {
                    it.is_type_only()
                }
                Declaration::ImportSpec(it) => it.import().is_type_only(),
                _ => false,
            };
            !is_type
                && variable.name().is_any(&["React", "h"])
                && (file.is_javascript() || file.path().ends_with(b".tsx"))
        }
        // An interface's merged declarations must have the same type parameters.
        Some(Declaration::TypeParam(parameter)) => match parameter.parent() {
            Node::Stmt(interface) => {
                interface.tag() == StmtTag::Interface && is_declared_module(interface.parent())
            }
            _ => false,
        },
        Some(Declaration::Param(pat)) => {
            let parameter = Node::Pat(pat).ancestors().find_map(|it| match it {
                Node::Param(parameter) => Some(parameter),
                _ => None,
            });
            parameter.filter(|it| !it.is_rest()).and_then(Param::func).is_some_and(|method| {
                matches!(method.owner(), Node::Member(it) if it.flags().contains(Flags::OVERRIDE))
            })
        }
        _ => false,
    };
    let is_global = |it: Scope| match it.node() {
        Node::Stmt(it) => {
            matches!(it.kind(), StmtKind::Module(it) if matches!(it.name(), ModuleName::Global))
        }
        _ => false,
    };
    // A name in `namespace A.B { }`, which typescript-eslint has no definition for.
    let is_dotted = matches!(variable.symbol().declarations().next(), Some(Declaration::Module(it))
        if it.nested().is_some() || it.outermost() != it);
    is_exempt || is_dotted || variable.scope().chain().any(is_global)
}

/// For oxlint a property with a default value has siblings too: `const { a = 1, ...rest } = b`.
fn oxlint_has_rest_sibling(def: Declaration) -> bool {
    let (Declaration::Var(pat) | Declaration::Param(pat)) = def else {
        return false;
    };
    let Node::PatProp(property) = pat.parent() else {
        return false;
    };
    property.default().is_some()
        && matches!(property.parent(), Node::Pat(object) if matches!(
            object.kind(),
            PatKind::Object(properties) if properties.last().is_some_and(PatProp::is_rest)
        ))
}

fn is_member_expression(e: Expr) -> bool {
    matches!(e.tag(), ExprTag::Dot | ExprTag::Index)
}

/// Returns `node`'s parent as oxc sees it, skipping what oxc calls transparent: parentheses, which aren't nodes here,
/// and type-only wrappers. A function and a sequence are one node each. `None` for the file.
fn oxlint_relevant_parent<'a>(node: Node<'a>, walks: &mut OxlintWalks<'a>) -> Option<Node<'a>> {
    let is_left_of_comma = |child: Node<'a>, parent: Node<'a>| matches!(parent, Node::Expr(it) if it.binary_op() == Some(BinOp::Comma) && it.left().map(Node::Expr) == Some(child));
    let mut at = node;
    while !matches!(at, Node::File(_)) {
        at = at.parent();
        let Node::Expr(e) = at else {
            return Some(at);
        };
        match e.tag() {
            ExprTag::As
            | ExprTag::AsConst
            | ExprTag::Satisfies
            | ExprTag::NonNull
            | ExprTag::Instantiation => {}
            ExprTag::Fn | ExprTag::Class => {}
            ExprTag::Binary if e.binary_op() == Some(BinOp::Comma) => {
                return walks.sequences.find(at, |child, parent| {
                    (!is_left_of_comma(child, parent)).then_some(child)
                });
            }
            _ => return Some(at),
        }
    }
    None
}

/// Memoizes the upward walks from a file's references, for the ones that start deep down: the operands of
/// `a = a + a + ..` and `a(), b(), ..`.
#[derive(Default)]
struct OxlintWalks<'a> {
    /// The outermost `a, b` that a node is, or is the left operand of.
    sequences: AncestorMemo<'a, Node<'a>>,
    /// The enclosing statement.
    statements: AncestorMemo<'a, Stmt<'a>>,
    /// The enclosing loop, function or file.
    loops: AncestorMemo<'a, Node<'a>>,
    /// The first ancestor that `oxlint_is_self_reassignment` examines.
    examined_ancestors: AncestorMemo<'a, Node<'a>>,
    /// `oxlint_outermost_operation`
    operations: AncestorMemo<'a, Node<'a>>,
    /// The outermost `a && b`, `a || b` or `a ?? b` in the unbroken chain of logical operators a node is an operand of.
    logical: AncestorMemo<'a, Node<'a>>,
    /// The spans of the values assigned to the variable being checked.
    values: Option<SmallVec<[Span; 2]>>,
}

/// True if `oxlint_is_self_reassignment` ignores `node`.
fn oxlint_self_reassignment_ignores(node: Node) -> bool {
    matches!(node, Node::Expr(e)
        if !matches!(
            e.kind(),
            ExprKind::Call(_)
                | ExprKind::New(_)
                | ExprKind::Dot { .. }
                | ExprKind::Index { .. }
                | ExprKind::Cond { .. }
                | ExprKind::Unary { .. }
                | ExprKind::Assign { .. }
                | ExprKind::Yield { .. }
        ) && !is_logical(node)
            && e.jsx_container_span().is_none())
}

fn is_logical(node: Node) -> bool {
    matches!(node, Node::Expr(e)
        if matches!(e.kind(), ExprKind::Binary { op: BinOp::And | BinOp::Or | BinOp::Nullish, .. }))
}

/// From the first argument to the last.
fn arguments_span(call: Call) -> Option<Span> {
    Some(Span::new(
        call.args().first()?.outer_span().start,
        call.args().last()?.outer_span().end,
    ))
}

/// Returns `node`, or the outermost `a + b`, `a * b`, .. in the unbroken chain of such operations `node` is an operand
/// of. The walks that examine a node together with its parent do nothing when both are such operations.
fn oxlint_outermost_operation<'a>(node: Node<'a>, walks: &mut OxlintWalks<'a>) -> Node<'a> {
    let is_operation = |it: Node| {
        matches!(it, Node::Expr(e) if matches!(e.kind(), ExprKind::Binary { op, .. }
        if !matches!(
            op,
            BinOp::And
                | BinOp::Or
                | BinOp::Nullish
                | BinOp::Lt
                | BinOp::Le
                | BinOp::Gt
                | BinOp::Ge
                | BinOp::In
                | BinOp::Instanceof
                | BinOp::Comma
        )))
    };
    walks
        .operations
        .find(node, |child, parent| {
            (!is_operation(parent)).then_some(child)
        })
        .unwrap_or(node)
}

fn refers_to<'a>(e: Expr<'a>, variable: Variable<'a>) -> bool {
    e.tag() == ExprTag::Ident
        && e.reference().and_then(Reference::symbol) == Some(variable.symbol())
}

/// oxlint's `is_self_reassignment`: the read is only used to modify the variable itself, as in `a++;` and `a = a + 1;`.
fn oxlint_is_self_reassignment<'a>(
    variable: Variable<'a>,
    reference: Reference<'a>,
    walks: &mut OxlintWalks<'a>,
) -> bool {
    let Some(e) = reference.expr() else {
        return false;
    };
    let at = e.span();
    if e.jsx_container_span().is_some() {
        return false;
    }
    let (mut is_used_by_others, mut saw_self_update) = (true, false);
    let mut inner = Node::Expr(e);
    while let Some(node) = walks.examined_ancestors.find(inner, |_, it| {
        (!oxlint_self_reassignment_ignores(it)).then_some(it)
    }) {
        inner = node;
        match node {
            Node::VarDecl(_) => return false,
            Node::Member(member) if member.kind() == MemberKind::Property => return false,
            Node::Param(_) if saw_self_update => {
                return oxlint_is_discarded_read(variable, reference, walks);
            }
            Node::Expr(parent) => {
                match parent.kind() {
                    ExprKind::Call(call)
                        if arguments_span(call).is_some_and(|it| it.contains(at)) =>
                    {
                        return false;
                    }
                    ExprKind::New(call)
                        if call.callee().outer_span().contains(at)
                            || arguments_span(call).is_some_and(|it| it.contains(at)) =>
                    {
                        return false;
                    }
                    ExprKind::Dot { .. } | ExprKind::Index { .. } => is_used_by_others = true,
                    ExprKind::Cond { test, .. } if test.span().contains(at) => {
                        is_used_by_others = true
                    }
                    // The enclosing logical operators don't change anything after this.
                    ExprKind::Binary { left, .. }
                        if is_logical(node) && left.span().contains(at) =>
                    {
                        is_used_by_others = true;
                        let outermost = |child: Node<'a>, enclosing_node: Node<'a>| {
                            (!is_logical(enclosing_node)).then_some(child)
                        };
                        inner = walks.logical.find(node, outermost).unwrap_or(node);
                        if inner
                            .as_expr()
                            .is_some_and(|it| it.jsx_container_span().is_some())
                        {
                            return false;
                        }
                    }
                    ExprKind::Unary {
                        op: UnOp::PreInc | UnOp::PreDec | UnOp::PostInc | UnOp::PostDec,
                        operand,
                    } => {
                        // `for (let x = 0; x++; ) {}`: whether the body runs depends on it.
                        let head = walks
                            .statements
                            .find(node, |_, it| it.as_stmt())
                            .map(Stmt::kind);
                        let is_in_head = matches!(head, Some(StmtKind::For { test, update, .. })
                            if test.is_some_and(|it| it.span().contains(at)) || update.is_some_and(|it| it.span().contains(at)));
                        if !is_in_head && !is_member_expression(operand.skip_type_wrappers()) {
                            (is_used_by_others, saw_self_update) = (false, true);
                        }
                    }
                    ExprKind::Assign { target, .. } if !parent.is_assignment_target() => {
                        match target.tag() {
                            ExprTag::Ident if refers_to(target, variable) => {
                                // In another function, the value can still be observed later.
                                if reference.scope().variable_scope()
                                    != variable.scope().variable_scope()
                                {
                                    return false;
                                }
                                is_used_by_others = false;
                            }
                            ExprTag::Ident | ExprTag::Dot | ExprTag::Index => return false,
                            _ if target.operand().is_some_and(is_member_expression) => {
                                return false;
                            }
                            _ => {}
                        }
                    }
                    ExprKind::Yield { .. } => return false,
                    _ => {}
                }
                if parent.jsx_container_span().is_some() {
                    return false;
                }
            }
            Node::Stmt(statement) => match statement.kind() {
                StmtKind::If { test, .. }
                | StmtKind::While { test, .. }
                | StmtKind::DoWhile { test, .. }
                    if test.span().contains(at) =>
                {
                    return false;
                }
                StmtKind::Switch { expr, .. } if expr.span().contains(at) => return false,
                StmtKind::ForIn { .. } | StmtKind::ForOf { .. } | StmtKind::While { .. } => break,
                StmtKind::Expr(_) => {
                    if oxlint_is_in_loop_body(statement, walks)
                        || oxlint_is_in_return_statement(statement)
                    {
                        return false;
                    }
                    break;
                }
                // True if it's returned by the function that the variable holds.
                StmtKind::Return(_) => {
                    return oxlint_nearest_function(node, variable, walks)
                        == Some(variable.symbol());
                }
                _ => {}
            },
            Node::Case(case) if case.test().is_some_and(|it| it.span().contains(at)) => {
                return false;
            }
            Node::Func(func) if func.kind() == FnKind::Decl => break,
            Node::Func(func) if func.is_arrow() && matches!(func.body(), FnBody::Expr(_)) => {
                return false;
            }
            _ => {}
        }
    }
    !is_used_by_others
}

/// oxlint's `get_nearest_function`: the variable that the function around `node` declares, or is the value of.
fn oxlint_nearest_function<'a>(
    node: Node<'a>,
    variable: Variable<'a>,
    walks: &mut OxlintWalks<'a>,
) -> Option<Symbol<'a>> {
    let (mut is_arrow, mut assigned, mut child) = (false, None, node);
    while let Some(parent) = oxlint_relevant_parent(child, walks) {
        match parent {
            Node::Func(func) if func.is_arrow() => is_arrow = true,
            Node::Func(func) => return func.symbol(),
            Node::VarDecl(declarator) if is_arrow => return declarator.pat().symbol(),
            Node::Expr(e) if is_arrow => match e.kind() {
                // A function assigned to the variable itself can still be passed on to somewhere else.
                ExprKind::Assign { target, .. } if !e.is_assignment_target() => {
                    if !refers_to(target, variable) {
                        let name = target
                            .reference()
                            .filter(|_| target.tag() == ExprTag::Ident);
                        return name.and_then(Reference::symbol);
                    }
                    assigned = Some(variable.symbol());
                }
                // An argument can be called later.
                ExprKind::Call(call) | ExprKind::New(call)
                    if !call.callee().outer_span().contains(child.span()) =>
                {
                    return None;
                }
                _ => {}
            },
            _ => {}
        }
        child = parent;
    }
    assigned
}

/// oxlint's `is_discarded_read`: true if it's in a sequence, but not in its last part.
fn oxlint_is_discarded_read<'a>(
    variable: Variable<'a>,
    reference: Reference<'a>,
    walks: &mut OxlintWalks<'a>,
) -> bool {
    let Some(e) = reference.expr() else {
        return false;
    };
    let at = e.span();
    let is_assignment = |it: Expr| it.skip_type_wrappers().tag() == ExprTag::Assign;
    let mut parent = oxlint_outermost_operation(Node::Expr(e), walks);
    while let Some(grandparent) = oxlint_relevant_parent(parent, walks) {
        let (inner, outer) = (
            std::mem::replace(&mut parent, grandparent),
            grandparent.as_expr().map(Expr::kind),
        );
        let Node::Expr(inner) = inner else {
            // A function.
            if let Some(ExprKind::Binary {
                op: BinOp::Comma,
                right: last,
                ..
            }) = outer
                && !last.outer_span().contains(inner.span())
            {
                return true;
            }
            continue;
        };
        if matches!(outer, Some(ExprKind::Call(_) | ExprKind::New(_))) {
            if inner == e {
                continue;
            }
            break;
        }
        match (inner.kind(), outer) {
            (
                ExprKind::Dot { .. } | ExprKind::Index { .. },
                Some(ExprKind::Unary {
                    op: UnOp::PreInc | UnOp::PreDec | UnOp::PostInc | UnOp::PostDec,
                    ..
                }),
            ) => break,
            (ExprKind::Assign { target, .. }, _) if !refers_to(target, variable) => break,
            (ExprKind::Cond { test, .. }, _) if test.span().contains(at) => return false,
            // Whether the right operand is evaluated depends on the left one.
            (
                ExprKind::Binary {
                    op: BinOp::And | BinOp::Or | BinOp::Nullish,
                    left,
                    ..
                },
                _,
            ) if left.span().contains(at) => {
                return false;
            }
            (ExprKind::Dot { .. } | ExprKind::Index { .. }, _) => return false,
            (ExprKind::Binary { op, left, right }, _)
                if matches!(
                    op,
                    BinOp::Lt | BinOp::Le | BinOp::Gt | BinOp::Ge | BinOp::In | BinOp::Instanceof
                ) && left.span().contains(at)
                    && is_assignment(right) =>
            {
                return false;
            }
            (
                kind,
                Some(ExprKind::Binary {
                    op: BinOp::Comma,
                    right: last,
                    ..
                }),
            ) => {
                let is_kept = matches!(
                    kind,
                    ExprKind::Call(_) | ExprKind::Await(_) | ExprKind::Yield { .. }
                ) || inner.is_chain_root();
                if !is_kept && !last.outer_span().contains(inner.span()) {
                    return true;
                }
            }
            _ => {}
        }
    }
    false
}

/// oxlint's `is_self_call`: true if it's inside the function or class that the variable holds.
fn oxlint_is_self_call<'a>(
    variable: Variable<'a>,
    reference: Reference<'a>,
    is_function_or_class: bool,
    walks: &mut OxlintWalks<'a>,
) -> bool {
    if is_function_or_class {
        // Of several declarations, only the functions count.
        let is_only = variable.symbol().declarations().nth(1).is_none();
        let mut own = variable.defs().filter_map(|it| match it {
            Declaration::Fn(func) => Some(func.estree_span()),
            Declaration::Class(class) if is_only => Some(class.estree_span()),
            _ => None,
        });
        return own.any(|it| it.contains(reference.span()));
    }
    // A function that's assigned to the variable doesn't contain the variable's declaration.
    let can_be = reference.scope().variable_scope() != variable.scope().variable_scope() && {
        let values = || {
            variable
                .references()
                .filter_map(Reference::write_expr)
                .map(|it| it.span())
                .collect()
        };
        let at = reference.ident().start();
        walks
            .values
            .get_or_insert_with(values)
            .iter()
            .any(|it| it.contains_offset(at))
    };
    debug_assert!(can_be || !oxlint_is_in_function_held_by_variable(variable, reference, walks));
    can_be && oxlint_is_in_function_held_by_variable(variable, reference, walks)
}

/// What a node's parent assigns or passes the node's value to.
enum PassedTo {
    Nothing,
    TheVariable,
    SomethingElse,
}

fn oxlint_is_in_function_held_by_variable<'a>(
    variable: Variable<'a>,
    reference: Reference<'a>,
    walks: &mut OxlintWalks<'a>,
) -> bool {
    let start = oxlint_outermost_operation(reference.node(), walks);
    let mut next_parent = oxlint_relevant_parent(start, walks);
    let mut is_value_of_variable = false;
    while let Some(parent) = next_parent {
        next_parent = oxlint_relevant_parent(parent, walks);
        let is_function_expression = matches!(parent, Node::Func(func) if matches!(func.kind(), FnKind::Expr | FnKind::Arrow));
        let passed_to = match next_parent {
            Some(Node::VarDecl(declarator)) if declarator.pat().symbol() == Some(variable.symbol()) => {
                PassedTo::TheVariable
            }
            Some(Node::VarDecl(_)) => PassedTo::SomethingElse,
            Some(Node::Expr(next_parent)) => match next_parent.kind() {
                ExprKind::Assign { target, .. } if refers_to(target, variable) => PassedTo::TheVariable,
                ExprKind::Assign { .. } => PassedTo::SomethingElse,
                ExprKind::Call(call) | ExprKind::New(call) if !call.callee().outer_span().contains(parent.span()) => {
                    PassedTo::SomethingElse
                }
                _ => PassedTo::Nothing,
            },
            _ => PassedTo::Nothing,
        };
        match passed_to {
            PassedTo::SomethingElse if is_value_of_variable => return false,
            PassedTo::TheVariable => is_value_of_variable |= is_function_expression,
            PassedTo::SomethingElse | PassedTo::Nothing => {}
        }
    }
    is_value_of_variable
}

/// oxlint's `is_in_loop_body`: the value a variable gets in one iteration can be seen by the next.
fn oxlint_is_in_loop_body<'a>(statement: Stmt<'a>, walks: &mut OxlintWalks<'a>) -> bool {
    let loop_or_boundary = walks.loops.find(Node::Stmt(statement), |_, it| match it {
        Node::Stmt(loop_or_not) => loop_or_not.is_loop().then_some(it),
        Node::Func(_) | Node::File(_) => Some(it),
        _ => None,
    });
    match loop_or_boundary.and_then(Node::as_stmt).map(Stmt::kind) {
        Some(
            StmtKind::For { body, .. }
            | StmtKind::ForIn { body, .. }
            | StmtKind::ForOf { body, .. }
            | StmtKind::While { body, .. }
            | StmtKind::DoWhile { body, .. },
        ) => body.span().contains(statement.span()),
        _ => false,
    }
}

/// oxlint's `is_in_return_statement`: true if it's at the top level of a function that's part of a returned value. For
/// oxc, declarations other than variable declarations aren't statements.
fn oxlint_is_in_return_statement(statement: Stmt) -> bool {
    for node in Node::Stmt(statement).ancestors() {
        match node {
            Node::Stmt(it) if it.tag() == StmtTag::Return => return true,
            Node::Stmt(it)
                if matches!(
                    it.tag(),
                    StmtTag::Expr
                        | StmtTag::Fn
                        | StmtTag::Class
                        | StmtTag::Interface
                        | StmtTag::TypeAlias
                        | StmtTag::Enum
                        | StmtTag::Module
                ) => {}
            Node::Stmt(_) | Node::File(_) => return false,
            Node::Func(func) if func.is_arrow() && matches!(func.body(), FnBody::Expr(_)) => {
                return true;
            }
            _ => {}
        }
    }
    false
}

/// oxlint's `pronoun_for_symbol`: what it calls a variable, in the singular and the plural.
fn oxlint_pronoun_for_symbol(variable: Variable) -> (&'static str, &'static str) {
    static PRONOUNS: [(&str, &str); 9] = [
        ("Function", "functions"),
        ("Class", "classes"),
        ("Interface", "interfaces"),
        ("Type alias", "type aliases"),
        ("Enum", "enums"),
        ("Enum member", "enum members"),
        ("Type", "types"),
        ("Identifier", "identifiers"),
        ("Catch parameter", "caught errors"),
    ];
    let first = variable.defs().map(|def| match def {
        Declaration::Fn(_) => 0,
        Declaration::Class(_) => 1,
        Declaration::Interface(_) => 2,
        Declaration::TypeAlias(_) => 3,
        Declaration::Enum(_) => 4,
        Declaration::EnumMember(_) => 5,
        Declaration::ImportDefault(import) | Declaration::ImportNamespace(import)
            if import.is_type_only() =>
        {
            6
        }
        Declaration::ImportSpec(specifier)
            if specifier.is_type_only() || specifier.import().is_type_only() =>
        {
            6
        }
        Declaration::ImportDefault(_)
        | Declaration::ImportNamespace(_)
        | Declaration::ImportSpec(_)
        | Declaration::ImportEquals(_) => 7,
        _ if def.is_catch_parameter() => 8,
        _ => PRONOUNS.len(),
    });
    first
        .min()
        .and_then(|it| PRONOUNS.get(it))
        .copied()
        .unwrap_or(("Variable", "variables"))
}

const UPDATES: [UnOp; 4] = [UnOp::PreInc, UnOp::PreDec, UnOp::PostInc, UnOp::PostDec];

pub struct State<'a> {
    is_definition_file: bool,
    /// Caches that a node is in a `declare namespace`.
    declared: AncestorMemo<'a, ()>,
    /// For oxlint: the comma operators.
    commas: Vec<Expr<'a>>,
    /// For oxlint: the `++` and `--`.
    updates: Vec<Expr<'a>>,
}

// ───────────────────────────── ambient declarations ─────────────────────────────

/// `any_default` gives oxlint's `has_explicit_exports`.
fn has_overriding_export_statement<'a>(body: List<'a, Stmt<'a>>, any_default: bool) -> bool {
    body.iter().any(|statement| match statement.kind() {
        StmtKind::ExportNamed(_) | StmtKind::ExportStar { .. } | StmtKind::ExportAssign(_) => true,
        StmtKind::ExportDefault(declaration) => any_default || declaration.tag() == ExprTag::Ident,
        _ => false,
    })
}

/// Sets `variable.eslintUsed`, which other rules see as well, such as ESLint's own `no-unused-vars`. `only_types`
/// follows oxlint, which reports an ambient namespace's variables, classes and enums.
fn mark_declaration_child_as_used(node: Stmt, only_types: bool) {
    // For something that's declared several times, oxlint goes by the first declaration: `class A {} interface A {}`.
    let is_marked = |it: &Symbol| {
        let first = it.declarations().next();
        !only_types
            || !matches!(
                first,
                Some(Declaration::Class(_) | Declaration::Enum(_) | Declaration::Var(_))
            )
    };
    match node.kind() {
        // A `FunctionDeclaration` isn't ambient, a `TSDeclareFunction` is.
        StmtKind::Fn(function) if function.has_body() => {}
        StmtKind::Fn(function) => function
            .symbol()
            .into_iter()
            .filter(is_marked)
            .for_each(Symbol::mark_used),
        StmtKind::Class(_) | StmtKind::Enum(_) | StmtKind::Var(_) if only_types => {}
        StmtKind::Class(class) => class.symbol().into_iter().for_each(Symbol::mark_used),
        StmtKind::Interface(_)
        | StmtKind::TypeAlias(_)
        | StmtKind::Enum(_)
        | StmtKind::Module(_)
        | StmtKind::Var(_) => {
            Node::Stmt(node)
                .declared_symbols()
                .into_iter()
                .filter(is_marked)
                .for_each(Symbol::mark_used);
        }
        _ => {}
    }
}

/// Marks what the statements of a declaration file or an ambient namespace declare, unless an export statement there
/// overrides that. With `as_oxlint`, that check was already made on the namespace that has the `declare`.
fn mark_ambient_declarations<'a>(body: List<'a, Stmt<'a>>, as_oxlint: bool) {
    if !as_oxlint && has_overriding_export_statement(body, false) {
        return;
    }
    for statement in body.iter().filter(|it| !it.is_exported()) {
        mark_declaration_child_as_used(statement, as_oxlint);
    }
}

/// `TSModuleDeclaration[declare = true]`
fn is_declared_module(node: Node) -> bool {
    matches!(node, Node::Stmt(it) if it.tag() == StmtTag::Module && it.flags().contains(Flags::AMBIENT))
}

// ───────────────────────────── definitions and references ─────────────────────────────

/// `def.name.type === AST_NODE_TYPES.Identifier`
fn is_named_by_identifier(def: Declaration) -> bool {
    match def {
        Declaration::EnumMember(member) => {
            matches!(member.key().map(Key::kind), Some(KeyKind::Ident(_)))
        }
        _ => true,
    }
}

/// Returns the function if `isFunction(def.name.parent)`, that is, if the name is a whole parameter. For oxlint the
/// parameter can have a default value.
fn function_of_plain_parameter(def: Declaration<'_>, tool: Tool) -> Option<Func<'_>> {
    let Declaration::Param(pat) = def else {
        return None;
    };
    let Node::Param(param) = pat.parent() else {
        return None;
    };
    if param.is_rest() || param.default().is_some() && tool == Tool::Eslint || param.is_parameter_property() {
        return None;
    }
    param.func().filter(|function| function.has_body())
}

/// Returns the start of `function`'s last used parameter, or 0 if none is used.
fn last_used_arg<'a>(function: Func<'a>, is_used: impl Fn(Symbol<'a>) -> bool) -> u32 {
    let mut last = 0;
    for param in function.params().iter() {
        param.pat().for_each_binding(&mut |pat| {
            if let Some(it) = pat.symbol()
                && is_used(it)
                && is_first_parameter_named(it, pat)
            {
                last = pat.span().start;
            }
        });
    }
    last
}

// ───────────────────────────── fixes ─────────────────────────────

/// How to remove an unused import.
#[derive(Copy, Clone)]
enum ImportFix<'a> {
    /// The whole `ImportDeclaration` or `TSImportEqualsDeclaration`.
    Declaration(Span),
    /// `import Unused, { Used } from 'module'`
    Default(Import<'a>),
    /// One of several specifiers, some of which are used.
    Specifier(ImportSpec<'a>),
}

/// `getDeclaredVariables(declaration)`, last to first. They're reported first to last, so this order finds one that
/// hasn't been reported yet right away.
fn imported_variables<'a>(declaration: Import<'a>) -> impl Iterator<Item = Symbol<'a>> {
    let scope = Node::Stmt(declaration.stmt()).scope();
    let named = declaration
        .named()
        .iter()
        .map(|specifier| specifier.local());
    let locals = declaration
        .default()
        .into_iter()
        .chain(declaration.namespace())
        .chain(named);
    locals
        .rev()
        .filter_map(move |local| scope.get_name(local.name()))
}

fn are_all_specifiers_unused(declaration: Import, reported: &SymbolSet) -> bool {
    imported_variables(declaration).all(|it| reported.contains(it))
}

fn get_import_fixer<'a>(variable: Variable<'a>, reported: &SymbolSet) -> Option<ImportFix<'a>> {
    let mut defs = variable.defs();
    let def = defs.next()?;
    // With several definitions, all of them would have to be removed.
    if defs.next().is_some() {
        return None;
    }
    let is_removed_entirely = |declaration: Import<'a>| {
        let specifiers = usize::from(declaration.default().is_some())
            + usize::from(declaration.namespace().is_some())
            + declaration.named().len();
        specifiers == 1 || are_all_specifiers_unused(declaration, reported)
    };
    Some(match def {
        Declaration::ImportEquals(declaration) => {
            ImportFix::Declaration(declaration.stmt().span_without_export())
        }
        Declaration::ImportNamespace(declaration) => ImportFix::Declaration(declaration.span()),
        Declaration::ImportDefault(declaration) if is_removed_entirely(declaration) => {
            ImportFix::Declaration(declaration.span())
        }
        Declaration::ImportDefault(declaration) => ImportFix::Default(declaration),
        Declaration::ImportSpec(specifier) if is_removed_entirely(specifier.import()) => {
            ImportFix::Declaration(specifier.import().span())
        }
        Declaration::ImportSpec(specifier) => ImportFix::Specifier(specifier),
        _ => return None,
    })
}

/// Removes `node`, along with its lines if there's nothing else on them.
fn remove_node_with_trailing_newline(fixer: Fixer, node: Span) -> Fix {
    let file = fixer.file();
    let end_line = file.line_of(node.end);
    let line_range_start = file.line_span(file.line_of(node.start)).start;
    let line_range_end = match end_line < file.line_count() {
        true => file.line_span(end_line + 1).start,
        false => file.span().end,
    };
    let lines = Span::new(line_range_start, line_range_end);
    match file.slice(node) == strings::trim_js_whitespace(file.slice(lines)) {
        true => fixer.remove(lines),
        false => fixer.remove(node),
    }
}

/// Removes `node` and the `comma` next to it.
fn remove_with_comma(fixer: Fixer, node: Span, comma: Token) -> Fix {
    fixer.remove(Span::new(
        node.start.min(comma.start()),
        node.end.max(comma.end()),
    ))
}

fn fix_import_specifier<'a>(
    fixer: Fixer<'a>,
    specifier: ImportSpec<'a>,
    reported: &SymbolSet,
) -> Option<Fix> {
    let file = fixer.file();
    let declaration = specifier.import().stmt();
    let is_used_named_specifier = |it: Symbol<'a>| {
        !reported.contains(it)
            && matches!(it.declarations().next(), Some(Declaration::ImportSpec(_)))
    };
    if !imported_variables(specifier.import()).any(is_used_named_specifier) {
        // `import Used, { Unused } from 'module'`: from the `,` to the `}`.
        let left_curly = file
            .tokens_in(declaration)
            .find(|token| token.is_punctuator("{"))?;
        let left_token = file
            .token_before(left_curly)
            .filter(|token| token.is_punctuator(","))?;
        let right_token = file
            .tokens_in(declaration)
            .find(|token| token.is_punctuator("}"))?;
        return Some(fixer.remove(Span::new(left_token.start(), right_token.end())));
    }
    // Removing the `,` before it gives the nicer result. The first specifier has none.
    let node = specifier.span();
    let comma = file
        .token_before(node)
        .filter(|token| token.is_punctuator(","))
        .or_else(|| {
            file.token_after(node)
                .filter(|token| token.is_punctuator(","))
        })?;
    Some(remove_with_comma(fixer, node, comma))
}

fn fix_import<'a>(fixer: Fixer<'a>, fix: ImportFix<'a>, reported: &SymbolSet) -> Option<Fix> {
    match fix {
        ImportFix::Declaration(node) => Some(remove_node_with_trailing_newline(fixer, node)),
        ImportFix::Default(declaration) => {
            let node = declaration.default()?.span();
            let comma = fixer
                .file()
                .token_after(node)
                .filter(|token| token.is_punctuator(","))?;
            Some(remove_with_comma(fixer, node, comma))
        }
        ImportFix::Specifier(specifier) => fix_import_specifier(fixer, specifier, reported),
    }
}

// ───────────────────────────── oxlint's fixes ─────────────────────────────

/// oxlint's `fix.imports` and `fix.variables`.
#[derive(Copy, Clone, PartialEq, Eq)]
enum FixMode {
    Off,
    Suggestion,
    Fix,
    SafeFix,
}

impl FixMode {
    fn new(options: Object, key: &str) -> FixMode {
        match options.str(key) {
            Some("off") => FixMode::Off,
            Some("fix") => FixMode::Fix,
            Some("safe-fix") => FixMode::SafeFix,
            _ => FixMode::Suggestion,
        }
    }
}

/// Returns the end of the whitespace that starts at `from`, including commas if `with_commas`.
fn end_of_whitespace(text: &[u8], from: u32, with_commas: bool) -> u32 {
    let rest = text.get(from as usize..).unwrap_or_default();
    let is_whitespace =
        |it: &&u8| it.is_ascii_whitespace() || **it == 0x0B || with_commas && **it == b',';
    from + rest.iter().take_while(is_whitespace).count() as u32
}

/// Returns the start of the whitespace that ends at `to`. It includes commas and line breaks only if `with_commas`.
fn start_of_whitespace(text: &[u8], to: u32, with_commas: bool) -> u32 {
    let before = text.get(..to as usize).unwrap_or_default();
    let is_whitespace = |it: &&u8| match **it {
        b',' | b'\n' | b'\r' => with_commas,
        it => it.is_ascii_whitespace() || it == 0x0B,
    };
    to - before.iter().rev().take_while(is_whitespace).count() as u32
}

/// oxlint's `remove_unused_import_declaration`. `reported` holds everything that's unused in the file.
#[cold]
#[inline(never)]
fn oxlint_remove_import<'a>(
    fixer: Fixer<'a>,
    def: Declaration<'a>,
    reported: &SymbolSet,
) -> Option<Vec<Fix>> {
    let (file, text) = (fixer.file(), fixer.file().text());
    let import = match def {
        Declaration::ImportDefault(it) | Declaration::ImportNamespace(it) => it,
        Declaration::ImportSpec(it) => it.import(),
        _ => return None,
    };
    let whole = import.span();
    if are_all_specifiers_unused(import, reported) {
        let has_break = matches!(text.get(whole.end as usize), Some(b'\n' | b'\r'));
        let lines = Span::new(
            start_of_whitespace(text, whole.start, false),
            whole.end + u32::from(has_break),
        );
        return Some(vec![fixer.remove(lines)]);
    }
    let default = import.default().map(|it| it.span());
    let Declaration::ImportSpec(specifier) = def else {
        // `import a, * as b from "c"`, `import a, { b } from "c"`
        let others = match import.namespace_span() {
            Some(namespace) => namespace,
            None => file
                .tokens_in(Span::after(default?, whole.end))
                .find(|it| it.is_punctuator("{"))?
                .span(),
        };
        return Some(vec![fixer.remove(match def {
            Declaration::ImportDefault(_) => Span::before(default?.start, others),
            _ => Span::after(default?, others.end),
        })]);
    };
    let own = specifier.span();
    let (before, after) = (file.token_before(own)?, file.token_after(own)?);
    let next = if after.is_punctuator(",") {
        file.token_after(after)?
    } else {
        after
    };
    let (is_first, is_last) = (before.is_punctuator("{"), next.is_punctuator("}"));
    if is_first && is_last {
        // `import a, { b } from "c"`: from the `,` to the `}`.
        let comma = file
            .token_after(default?)
            .filter(|it| it.is_punctuator(","))?;
        return Some(vec![fixer.remove(Span::new(comma.start(), next.end()))]);
    }
    if is_last {
        // Including the `,` before it. One after it stays.
        let whitespace_end = end_of_whitespace(text, own.end, false);
        let end = if text.get(whitespace_end as usize) == Some(&b',') {
            whitespace_end
        } else {
            own.end
        };
        return Some(vec![
            fixer.remove(Span::after(file.token_before(before)?.span(), end)),
        ]);
    }
    let whitespace_end = end_of_whitespace(text, own.end, true);
    Some(match after.start() >= whitespace_end {
        // There's a comment before the `,`.
        true => vec![fixer.remove(own), fixer.remove(after)],
        false => vec![fixer.remove(Span::new(own.start, whitespace_end))],
    })
}

/// oxlint's `would_capture_existing_reference`: true if something in `symbol`'s scope uses `name` for something else.
fn oxlint_would_capture<'a>(symbol: Symbol<'a>, name: &[u8]) -> bool {
    let scope = symbol.scope();
    let is_captured = |it: Reference<'a>| it.is_value() && scope.contains(it.scope());
    let outer = scope.parent().and_then(|it| it.resolve_bytes(name));
    outer.is_some_and(|it| it.references().any(is_captured))
        || symbol
            .file()
            .unresolved_references_to(name)
            .any(is_captured)
}

/// oxlint's `Symbol::rename` to the name from `get_unused_name`: a `_` prefix, plus a number suffix if that name is
/// taken.
#[cold]
#[inline(never)]
fn oxlint_rename<'a>(fixer: Fixer<'a>, variable: Variable<'a>) -> Option<Vec<Fix>> {
    let symbol = variable.symbol();
    let mut name = [b"_", variable.name().bytes()].concat();
    let len = name.len();
    let mut number = 0u32;
    while symbol.scope().get_bytes(&name).is_some() || oxlint_would_capture(symbol, &name) {
        name.truncate(len);
        name.extend_from_slice(number.to_string().as_bytes());
        number += 1;
    }
    let mut name_spans = vec![variable.defs().next()?.name_span()?];
    // For oxc a declaration's initialization isn't a reference, and neither is the `a` in `a is T`.
    let is_in_predicate =
        |it: &Reference<'a>| matches!(it.node(), Node::Type(it) if it.tag() == TypeTag::Predicate);
    name_spans.extend(
        variable
            .references()
            .filter(|it| !it.is_init() && !is_in_predicate(it))
            .map(Reference::span),
    );
    name_spans.dedup();
    Some(
        name_spans
            .into_iter()
            .map(|it| fixer.replace(it, name.as_slice()))
            .collect(),
    )
}

/// oxlint's `delete_from_list`, for a declarator that's one of several.
fn oxlint_remove_declarator<'a>(fixer: Fixer<'a>, declarator: VarDecl<'a>) -> Option<Fix> {
    let file = fixer.file();
    let mut removed = declarator.span();
    let is_comma = |it: &Token<'a>| it.is_punctuator(",");
    let (before, after) = (
        file.token_before(removed).filter(is_comma),
        file.token_after(removed).filter(is_comma),
    );
    if let Some(comma) = before {
        removed.start = file.token_before(comma)?.end();
    }
    if let Some(comma) = after {
        removed.end = file.token_after(comma)?.start();
    }
    Some(fixer.replace(
        removed,
        if before.is_some() && after.is_some() {
            ", "
        } else {
            ""
        },
    ))
}

// ───────────────────────────── the rule ─────────────────────────────

impl NoUnusedVars {
    /// Unless its options are an object, oxlint defaults `varsIgnorePattern` and `argsIgnorePattern` to `^_`.
    fn oxlint_ignores_underscore_by_default(&self, file: &File) -> bool {
        file.language().is_oxlint() && !self.has_options_object
    }

    fn def_to_variable_type(&self, def: Declaration) -> VariableType {
        if self.base.destructured_array_ignore_pattern.is_some() && is_defined_in_array_pattern(def)
        {
            return VariableType::ArrayDestructure;
        }
        match def.kind() {
            Some(DeclarationKind::CatchClause) => VariableType::CatchClause,
            Some(DeclarationKind::Parameter) => VariableType::Parameter,
            _ => VariableType::Variable,
        }
    }

    /// The `additional` of `getDefinedMessageData` and `getAssignedMessageData`.
    fn get_unused_message_data(&self, unused_var: Variable, file: &File) -> String {
        (unused_var.defs().next()).map_or_else(String::new, |def| {
            self.base
                .unused_message_data(self.def_to_variable_type(def), file)
        })
    }

    /// The end of an oxlint message: how unused `plural` should be named. `has_default` means the pattern is `^_`
    /// without options.
    fn oxlint_hint(&self, pattern: Option<&Pattern>, has_default: bool, plural: &str) -> String {
        match pattern.map(Pattern::source) {
            None if !has_default || self.has_options_object => String::new(),
            None | Some("^_") => format!(" Unused {plural} should start with a '_'."),
            Some(source) => format!(" Unused {plural} should match /{source}/."),
        }
    }

    /// oxlint's text for `variable` where typescript-eslint's message is `message`.
    fn oxlint_text(&self, variable: Variable, message: &'static Message) -> Vec<u8> {
        let name = variable.name().bytes();
        let (pronoun, plural) = oxlint_pronoun_for_symbol(variable);
        let message_text = |what: &str, hint: &str| {
            [
                pronoun.as_bytes(),
                b" '",
                name,
                b"' is ",
                what.as_bytes(),
                b".",
                hint.as_bytes(),
            ]
            .concat()
        };
        if message.id == USED_IGNORED_VAR.id {
            return message_text("marked as ignored but is used", "");
        }
        let is_only_used_as_type = message.id == USED_ONLY_AS_TYPE.id;
        let hint_for_vars =
            || self.oxlint_hint(self.base.vars_ignore_pattern.as_ref(), true, plural);
        match variable.defs().next() {
            Some(
                Declaration::ImportDefault(_)
                | Declaration::ImportNamespace(_)
                | Declaration::ImportSpec(_),
            ) => message_text("imported but never used", ""),
            Some(Declaration::Param(_)) => {
                let is_default =
                    self.base.args_ignore_pattern.is_none() && !self.has_options_object;
                let hint = match is_default && name == b"_" {
                    true => String::new(),
                    false => {
                        self.oxlint_hint(self.base.args_ignore_pattern.as_ref(), true, "parameters")
                    }
                };
                let what: &[u8] = match is_only_used_as_type {
                    true => b"' is declared but only used as a type.",
                    false => b"' is declared but never used.",
                };
                [&b"Parameter '"[..], name, what, hint.as_bytes()].concat()
            }
            Some(def @ Declaration::Var(_)) if def.is_catch_parameter() => message_text(
                "caught but never used",
                &self.oxlint_hint(
                    self.base.caught_errors_ignore_pattern.as_ref(),
                    false,
                    plural,
                ),
            ),
            Some(Declaration::Var(_))
                if variable
                    .references()
                    .any(|it| it.is_write() && !it.is_init()) =>
            {
                message_text("assigned a value but never used", &hint_for_vars())
            }
            Some(Declaration::Var(_)) if is_only_used_as_type => [
                pronoun.as_bytes(),
                b" is declared but only used as a type.",
                hint_for_vars().as_bytes(),
            ]
            .concat(),
            Some(Declaration::Var(_) | Declaration::TypeParam(_)) => {
                message_text("declared but never used", &hint_for_vars())
            }
            _ => message_text("declared but never used", ""),
        }
    }

    /// oxlint's `help`.
    #[cold]
    #[inline(never)]
    fn oxlint_help(&self, variable: Variable, message: &'static Message) -> String {
        if message.id == USED_IGNORED_VAR.id {
            let without_underscore = variable.name().bytes().strip_prefix(b"_");
            let to = match (
                self.base.vars_ignore_pattern.as_ref().map(Pattern::source),
                without_underscore,
            ) {
                (None, _) if self.has_options_object => ".".to_owned(),
                (None | Some("^_"), Some(name)) => format!(" to '{}'.", bstr::BStr::new(name)),
                (None | Some("^_"), None) => ".".to_owned(),
                (Some(source), _) => format!(" to match the pattern /{source}/."),
            };
            let pronoun = oxlint_pronoun_for_symbol(variable).0.to_ascii_lowercase();
            return format!("Consider renaming this {pronoun}{to}");
        }
        let help = match variable.defs().next() {
            Some(
                Declaration::ImportDefault(_)
                | Declaration::ImportNamespace(_)
                | Declaration::ImportSpec(_),
            ) => "Consider removing this import.",
            Some(Declaration::Param(_)) => "Consider removing this parameter.",
            Some(def @ Declaration::Var(_)) if def.is_catch_parameter() => {
                "Consider handling this error."
            }
            Some(Declaration::Var(_))
                if variable
                    .references()
                    .any(|it| it.is_write() && !it.is_init()) =>
            {
                "Did you mean to use this variable?"
            }
            _ => "Consider removing this declaration.",
        };
        help.to_owned()
    }

    /// oxlint's `rename_or_remove_var_declaration`. `own` is where the declarator binds the name.
    #[cold]
    #[inline(never)]
    fn oxlint_fix_variable<'a>(
        &self,
        fixer: Fixer<'a>,
        variable: Variable<'a>,
        own: Pat<'a>,
    ) -> Option<Vec<Fix>> {
        let (file, text) = (fixer.file(), fixer.file().text());
        let Some(Node::VarDecl(declarator)) = Declaration::Var(own).node() else {
            return None;
        };
        let blocks_removal = |init: Expr<'a>| match init.skip_type_wrappers().tag() {
            ExprTag::Fn => variable.scope() == file.top_level_scope(),
            tag => tag == ExprTag::Await,
        };
        let Node::Stmt(statement) = declarator.parent() else {
            return None;
        };
        let StmtKind::Var(declarators) = statement.kind() else {
            return None;
        };
        if declarator.init().is_some_and(blocks_removal) {
            return None;
        }
        let is_in_head = matches!(statement.parent(), Node::Stmt(it) if matches!(it.tag(), StmtTag::ForIn | StmtTag::ForOf));
        if is_in_head || variable.references().any(|it| !it.is_init()) {
            let can_rename = match &self.base.vars_ignore_pattern {
                Some(pattern) => pattern.source() == "^_",
                None => self.oxlint_ignores_underscore_by_default(file),
            };
            return if can_rename {
                oxlint_rename(fixer, variable)
            } else {
                None
            };
        }
        // Whether the pattern is an array, its length, its last item, and whether that item is a `...a`.
        let (is_in_array, count, last, has_rest) = match declarator.pat().kind() {
            PatKind::Object(all) => (false, all.len(), all.last()?.span(), all.last()?.is_rest()),
            PatKind::Array(all) => (true, all.len(), all.last()?.span(), all.last()?.is_rest()),
            _ if declarators.len() > 1 => {
                return Some(vec![oxlint_remove_declarator(fixer, declarator)?]);
            }
            _ => return Some(vec![fixer.remove(statement)]),
        };
        // What's removed: a whole `...a` if the name is anywhere inside it, or else the name's own item in the pattern.
        let is_rest = has_rest && last.contains(own.span());
        let is_in_whole = |parent: Node<'a>| parent == Node::Pat(declarator.pat());
        let part = match own.parent() {
            _ if is_rest => last,
            Node::PatProp(it) if is_in_whole(it.parent()) => it.span(),
            Node::PatElem(it) if is_in_whole(it.parent()) => it.span(),
            _ => return None,
        };
        let is_last = !is_in_array || part == last;
        match (is_rest, count) {
            (false, 1) => return (declarators.len() == 1).then(|| vec![fixer.remove(statement)]),
            (true, 3..) => return None,
            _ => {}
        }
        let start = match is_in_array && is_last && count > 1 {
            true => start_of_whitespace(text, part.start, true),
            false => part.start,
        };
        let removed = Span::new(start, end_of_whitespace(text, part.end, true));
        // In an array the items after it must keep their positions.
        Some(vec![fixer.replace(removed, if is_last { "" } else { "," })])
    }

    /// oxlint's fix for a variable that `def` declares. `reported` holds everything that's unused in the file.
    #[cold]
    #[inline(never)]
    fn oxlint_fix<'a>(
        &self,
        fixer: Fixer<'a>,
        variable: Variable<'a>,
        def: Declaration<'a>,
        reported: &SymbolSet,
    ) -> Option<Vec<Fix>> {
        let file = fixer.file();
        match def {
            // oxlint's `remove_unused_catch_parameter`, which also removes the parentheses.
            Declaration::Var(_) if def.is_catch_parameter() => {
                let Some(Node::VarDecl(parameter)) = def.node() else {
                    return None;
                };
                let open = file
                    .token_before(parameter.pat())
                    .filter(|it| it.is_punctuator("("))?;
                let close = file
                    .token_after(parameter.binding_span())
                    .filter(|it| it.is_punctuator(")"))?;
                Some(vec![fixer.remove(Span::new(open.start(), close.end()))])
            }
            Declaration::Var(own) => self.oxlint_fix_variable(fixer, variable, own),
            // oxlint's `rename_unused_function_parameter`
            Declaration::Param(own) => {
                let can_rename = match &self.base.args_ignore_pattern {
                    Some(pattern) => pattern.source() == "^_",
                    None => self.oxlint_ignores_underscore_by_default(file),
                };
                let is_plain = matches!(own.parent(), Node::Param(it) if !it.is_rest() && !it.is_parameter_property());
                if can_rename && is_plain {
                    oxlint_rename(fixer, variable)
                } else {
                    None
                }
            }
            _ => oxlint_remove_import(fixer, def, reported),
        }
    }

    fn report<'a>(
        &self,
        cx: &Cx<'a, Self>,
        reported: &mut SymbolSet,
        unused_var: Variable<'a>,
        message: &'static Message,
        (action, additional): (&'static str, String),
    ) {
        // oxlint's fixes use it as the set of unused variables.
        if message.id != USED_IGNORED_VAR.id || !cx.language().is_oxlint() {
            reported.insert(unused_var.symbol());
        }
        let reported = &*reported;

        // The last assignment in the function that declares the variable, or the first declaration.
        let scope = unused_var.scope().variable_scope();
        let last_write = unused_var
            .references()
            .filter(|it| {
                it.is_write()
                    && it.scope().variable_scope() == scope
                    && !oxlint_reports_at_declaration(cx.file())
            })
            .last();
        let id = match last_write {
            Some(reference) => Some(reference.span()),
            None => unused_var.defs().next().and_then(Declaration::name_span),
        };
        let Some(id) = id else {
            return;
        };
        let name = unused_var.name();
        let is_oxlint = cx.language().is_oxlint();
        let mut report = cx.report(
            id,
            if is_oxlint {
                // `message` is one of the three this rule reports.
                if message.id == USED_IGNORED_VAR.id {
                    const { &Message::new(USED_IGNORED_VAR.id, "{{text}}") }
                } else if message.id == USED_ONLY_AS_TYPE.id {
                    const { &Message::new(USED_ONLY_AS_TYPE.id, "{{text}}") }
                } else {
                    const { &Message::new(UNUSED_VAR.id, "{{text}}") }
                }
            } else {
                message
            },
        );
        // As many columns as the name is long, however it's written. oxlint labels the source text.
        if !is_oxlint && (cx.file().slice(id) != name.bytes() || !name.bytes().is_ascii()) {
            let start = cx.position(id.start);
            report = report.end_at(Position {
                line: start.line,
                column: start.column + strings::wtf8_len_utf16(name.bytes()),
            });
        }
        report = report
            .data("varName", name)
            .data("action", action)
            .data("additional", additional);
        if message.id == UNUSED_VAR.id {
            let hint = |def| self.base.hint(def, self.def_to_variable_type(def));
            report = report.hint(unused_var.defs().next().map_or("", hint));
        }
        if is_oxlint {
            report = report
                .data("text", self.oxlint_text(unused_var, message))
                .help_with(|| self.oxlint_help(unused_var, message))
                .labels_with(|labels| {
                    let def = unused_var
                        .defs()
                        .next()
                        .filter(|_| message.id != USED_IGNORED_VAR.id);
                    let how = match def.and_then(Declaration::kind) {
                        _ if matches!(def, Some(Declaration::ImportEquals(_))) => "declared",
                        Some(DeclarationKind::ImportBinding) => "imported",
                        _ => "declared",
                    };
                    labels.first(format!("'{}' is {how} here", bstr::BStr::new(name.bytes())));
                    if matches!(def, Some(def @ Declaration::Var(_)) if !def.is_catch_parameter())
                        && let Some(last_write) = unused_var
                            .references()
                            .filter(|it| it.is_write() && !it.is_init())
                            .last()
                    {
                        labels.push(last_write.span(), "it was last assigned here");
                    }
                });
            let Some(def) = unused_var
                .defs()
                .next()
                .filter(|_| message.id != USED_IGNORED_VAR.id)
            else {
                return;
            };
            let is_import = def.kind() == Some(DeclarationKind::ImportBinding);
            let fix = |fixer: Fixer<'a>| self.oxlint_fix(fixer, unused_var, def, reported);
            match if is_import {
                self.fix_imports
            } else {
                self.fix_variables
            } {
                FixMode::Off => {}
                _ if matches!(def, Declaration::ImportEquals(_)) => {}
                FixMode::SafeFix => drop(report.fix(fix)),
                FixMode::Suggestion if is_import || def.is_catch_parameter() => {
                    report.suggest_with(REMOVE_UNUSED_VAR, &[("varName", name.bytes())], fix);
                }
                _ => drop(report.fix_dangerously(fix)),
            }
            return;
        }
        let Some(fix) = get_import_fixer(unused_var, reported) else {
            return;
        };
        if self.autofixes_imports {
            report.fix(|fixer| fix_import(fixer, fix, reported));
            return;
        }
        let suggestion = match fix {
            ImportFix::Declaration(_) => REMOVE_UNUSED_IMPORT_DECLARATION,
            ImportFix::Default(_) | ImportFix::Specifier(_) => REMOVE_UNUSED_VAR,
        };
        report.suggest_with(suggestion, &[("varName", name.bytes())], |fixer| {
            fix_import(fixer, fix, reported)
        });
    }

    fn has_rest_spread_sibling(&self, variable: Variable) -> bool {
        self.base.ignore_rest_siblings
            && (variable.defs().any(|def| match def {
                Declaration::Var(pat) | Declaration::Param(pat) => has_rest_sibling(Node::Pat(pat)),
                _ => false,
            }) || variable
                .references()
                .any(|reference| has_rest_sibling(reference.node())))
    }

    /// One iteration of the loop in upstream's `collectUnusedVariables`: returns true if `variable` should be reported
    /// as unused. A variable that's used despite its ignored name is reported here.
    fn is_unused_variable<'a>(
        &self,
        cx: &Cx<'a, Self>,
        (analysis, unused_for_oxlint, walks): (
            &VariableAnalysis<'a>,
            &SymbolSet,
            &RefCell<OxlintWalks<'a>>,
        ),
        (reported, last_used_args): (&mut SymbolSet, &mut IdMap<Func<'a>, u32>),
        (used, variable): (bool, Variable<'a>),
    ) -> bool {
        let Some(def) = variable.defs().next() else {
            return false;
        };
        let tool = cx.file().language().tool();
        let is_global = match tool {
            Tool::Oxlint => oxlint_treats_as_global(variable, def),
            Tool::Eslint => variable.scope().kind() == ScopeKind::Global,
        };
        if self.base.vars == Vars::Local && is_global {
            return false;
        }
        let name = variable.name();
        let ignores_underscore = self.oxlint_ignores_underscore_by_default(cx.file());
        let is_ignored = |pattern: &Option<Pattern>| {
            // A parameter named `_` isn't ignored.
            let is_underscore_ignored = ignores_underscore
                && name.bytes().starts_with(b"_")
                && (std::ptr::eq(pattern, &raw const self.base.vars_ignore_pattern)
                    || std::ptr::eq(pattern, &raw const self.base.args_ignore_pattern)
                        && !name.is("_"));
            is_named_by_identifier(def)
                && (is_underscore_ignored || pattern.as_ref().is_some_and(|it| it.test(name)))
        };
        let mut report_if_used = |variable_type: VariableType| {
            if self.base.report_used_ignore_pattern && used {
                let additional = self.base.used_ignored_message_data(variable_type);
                self.report(cx, reported, variable, USED_IGNORED_VAR, ("", additional));
            }
        };

        if is_ignored(&self.base.destructured_array_ignore_pattern)
            && (is_defined_in_array_pattern(def)
                || variable.references().any(is_referenced_in_array_pattern))
        {
            report_if_used(VariableType::ArrayDestructure);
            return false;
        }

        if self.base.ignore_class_with_static_init_block
            && let Declaration::Class(class) = def
            && class
                .members()
                .iter()
                .any(|member| member.kind() == MemberKind::StaticBlock)
        {
            return false;
        }

        match def.kind() {
            Some(DeclarationKind::CatchClause) => {
                if !self.base.checks_caught_errors {
                    return false;
                }
                if is_ignored(&self.base.caught_errors_ignore_pattern) {
                    report_if_used(VariableType::CatchClause);
                    return false;
                }
            }
            Some(DeclarationKind::Parameter) => {
                if self.base.args == Args::None {
                    return false;
                }
                if is_ignored(&self.base.args_ignore_pattern) {
                    report_if_used(VariableType::Parameter);
                    return false;
                }
                // Upstream's `isAfterLastUsedArg`.
                if self.base.args == Args::AfterUsed
                    && let Some(function) = function_of_plain_parameter(def, tool)
                    && let Declaration::Param(pat) = def
                    && pat.span().start
                        < *last_used_args.get_or_insert_with(function, || {
                            // Upstream counts every reference as a use, even the default value. oxlint doesn't.
                            last_used_arg(function, |it| match (tool, Variable::new(it)) {
                                (Tool::Oxlint, it) if unused_for_oxlint.contains(it.symbol()) => false,
                                (Tool::Oxlint, it) => {
                                    !analysis.is_unused(it.symbol())
                                        || oxlint_counts_as_used(
                                            it,
                                            self.reports_vars_only_used_as_types,
                                            walks,
                                        )
                                }
                                (Tool::Eslint, it) => {
                                    it.references().next().is_some() || analysis.is_eslint_used(it)
                                }
                            })
                        })
                {
                    return false;
                }
            }
            kind => {
                if is_ignored(&self.base.vars_ignore_pattern) {
                    // Enum members always count as used, whether they are or not.
                    if kind != Some(DeclarationKind::TsEnumMember) {
                        report_if_used(VariableType::Variable);
                    }
                    return false;
                }
            }
        }

        if self.base.ignore_using_declarations
            && def.kind() == Some(DeclarationKind::Variable)
            && matches!(
                def.node(),
                Some(Node::VarDecl(it)) if matches!(it.var_kind(), VarKind::Using | VarKind::AwaitUsing)
            )
        {
            return false;
        }

        !used
            && !self.has_rest_spread_sibling(variable)
            && !(tool == Tool::Oxlint
                && self.base.ignore_rest_siblings
                && variable.defs().any(oxlint_has_rest_sibling))
            && !analysis.is_eslint_used(variable)
    }

    fn check_module<'a>(&self, node: Stmt<'a>, cx: &mut Cx<'a, Self>) {
        let StmtKind::Module(module) = node.kind() else {
            return;
        };
        // oxlint skips declaration files.
        let as_oxlint = cx.language().is_oxlint() && !cx.state.is_definition_file;
        let counts = |it: Node<'a>| match it {
            Node::Stmt(it) if as_oxlint => matches!(it.kind(), StmtKind::Module(module)
                if is_declared_module(it.into()) && !has_overriding_export_statement(module.innermost().body(), true)),
            it => is_declared_module(it),
        };
        if cx.state.is_definition_file
            || counts(Node::Stmt(node))
            || (cx
                .state
                .declared
                .find(Node::Stmt(node), |_, it| counts(it).then_some(())))
            .is_some()
        {
            mark_ambient_declarations(module.innermost().body(), as_oxlint);
        }
    }

    /// Reports the names in `/* global a, b */` comments that nothing refers to.
    fn check_globals_in_comments<'a>(cx: &Cx<'a, Self>) {
        let file = cx.file();
        for it in file.globals_in_comments() {
            let name: &'a [u8] = &it.name;
            let Some(variable) = file.global(name) else {
                continue;
            };
            let Some(&directive_comment) = variable.comments.first() else {
                continue;
            };
            // A name that a script also declares has definitions, and is checked through those.
            if variable.lib != LibDefinition::Absent
                || variable.is_exported
                || file.is_global_marked_used(name)
                || file.scope().get_bytes(name).is_some()
                || is_used_global_variable(file, name)
            {
                continue;
            }
            cx.report(
                file.name_in_global_comment(directive_comment, name),
                UNUSED_VAR,
            )
            .data("varName", name)
            .data("action", "defined")
            .data("additional", "");
        }
    }

    fn check_program<'a>(&self, cx: &mut Cx<'a, Self>) {
        let file = cx.file();
        // Like upstream's, it sets `variable.eslintUsed` for the rules that finish after this one.
        let analysis = match self.base.report_used_ignore_pattern {
            true => collect_variables(file, UsedMarks::default()),
            false => collect_unused_variables(file, UsedMarks::default()),
        };

        let mut reported = SymbolSet::default();
        let used_variables = analysis.used_variables();
        // Variables that are unused only for oxlint.
        let candidates = match file.language().tool() {
            Tool::Oxlint => oxlint_unused_candidates(file, &cx.state.commas, &cx.state.updates),
            Tool::Eslint => Vec::new(),
        };
        let walks = RefCell::default();
        let is_added = |it: &Variable<'a>| {
            !analysis.is_unused(it.symbol())
                && !analysis.is_eslint_used(*it)
                && !oxlint_counts_as_used(*it, self.reports_vars_only_used_as_types, &walks)
                && !is_exported(*it)
        };
        let added: Vec<Variable<'a>> = candidates
            .into_iter()
            .map(Variable::new)
            .filter(is_added)
            .collect();
        let mut unused_for_oxlint = SymbolSet::default();
        for variable in &added {
            unused_for_oxlint.insert(variable.symbol());
        }
        let used_variables = used_variables
            .iter()
            .filter(|it| !unused_for_oxlint.contains(it.symbol()));
        let variables = (analysis
            .unused_variables()
            .iter()
            .chain(&added)
            .map(|it| (false, *it)))
        .chain(used_variables.map(|it| (true, *it)));
        let mut unused_vars = Vec::new();
        let mut last_used_args = IdMap::new();
        for variable in variables {
            let seen = (&analysis, &unused_for_oxlint, &walks);
            if self.is_unused_variable(cx, seen, (&mut reported, &mut last_used_args), variable) {
                unused_vars.push(variable.1);
            }
        }

        let mut uses_hidden_by_type_parameters = None;
        let mut found = Vec::new();
        for unused_var in unused_vars {
            if file.language().is_oxlint()
                && (oxlint_never_reports(unused_var)
                    || oxlint_counts_as_used(
                        unused_var,
                        self.reports_vars_only_used_as_types,
                        &walks,
                    )
                    || unused_var.defs().any(can_be_hidden_by_type_parameter)
                        && (uses_hidden_by_type_parameters
                            .get_or_insert_with(|| oxlint_uses_hidden_by_type_parameters(file)))
                        .contains(unused_var.symbol()))
            {
                continue;
            }
            let used_only_as_type = unused_var
                .references()
                .any(|it| is_type_only_reference(unused_var.symbol(), it));
            // Before version 8, that counted as a use.
            let counts_as_use = (file.language().eslint_8.as_ref())
                .is_some_and(|it| it.has_typescript_eslint_before_8());
            if used_only_as_type
                && (counts_as_use
                    || unused_var
                        .defs()
                        .any(|def| def.kind() == Some(DeclarationKind::ImportBinding)))
            {
                continue;
            }
            found.push((unused_var, used_only_as_type));
        }
        // oxlint's fix for an import depends on which of the other imports are unused.
        if file.language().is_oxlint() {
            for (unused_var, _) in &found {
                reported.insert(unused_var.symbol());
            }
        }
        for (unused_var, used_only_as_type) in found {
            let action = match unused_var.references().any(Reference::is_write) {
                true => "assigned a value",
                false => "defined",
            };
            let message = if used_only_as_type {
                USED_ONLY_AS_TYPE
            } else {
                UNUSED_VAR
            };
            let additional = self.get_unused_message_data(unused_var, file);
            self.report(cx, &mut reported, unused_var, message, (action, additional));
        }

        if !oxlint_ignores_globals_in_comments(file) {
            Self::check_globals_in_comments(cx);
        }
    }
}

impl Rule for NoUnusedVars {
    const META: Meta = Meta::typescript("no-unused-vars", Kind::Problem)
        .fixable(Fixable::Code)
        .has_suggestions()
        .recommended()
        .extends_base_rule("no-unused-vars")
        .reports_at_the_end()
        .hints();
    const ON: On = On::new()
        .stmts(&[StmtTag::Module])
        .finish()
        .binaries(&[BinOp::Comma])
        .unaries(&UPDATES);
    type State<'a> = State<'a>;

    fn new(options: &Options) -> Self {
        let object = options.object(0);
        NoUnusedVars {
            base: Base::new(options),
            autofixes_imports: object
                .object("enableAutofixRemoval")
                .bool_or("imports", false),
            fix_imports: FixMode::new(object.object("fix"), "imports"),
            fix_variables: FixMode::new(object.object("fix"), "variables"),
            has_options_object: options.get(0).is_some_and(|it| it.as_object().is_some()),
            reports_vars_only_used_as_types: object.bool_or("reportVarsOnlyUsedAsTypes", false),
        }
    }

    fn narrow<'a>(&self, file: &'a File<'a>) -> On {
        let mut on = On::new().stmts(&[StmtTag::Module]).finish();
        if file.language().is_oxlint() {
            on = on.binaries(&[BinOp::Comma]).unaries(&UPDATES);
        }
        on
    }

    fn start<'a>(&self, file: &'a File<'a>) -> Option<State<'a>> {
        let is_definition_file = is_definition_file(file.path());
        if is_definition_file {
            mark_ambient_declarations(file.body(), false);
        }
        Some(State {
            is_definition_file,
            declared: AncestorMemo::default(),
            commas: Vec::new(),
            updates: Vec::new(),
        })
    }

    #[inline]
    fn binary<'a>(&self, e: Expr<'a>, cx: &mut Cx<'a, Self>) {
        cx.state.commas.push(e);
    }

    #[inline]
    fn unary<'a>(&self, e: Expr<'a>, cx: &mut Cx<'a, Self>) {
        cx.state.updates.push(e);
    }

    fn stmt<'a>(&self, node: Stmt<'a>, cx: &mut Cx<'a, Self>) {
        self.check_module(node, cx);
    }

    fn finish(&self, cx: &mut Cx<'_, Self>) {
        self.check_program(cx);
    }
}
