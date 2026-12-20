use bun_lint::prelude::*;
use bun_lint::semantic::DeclarationKinds;
use bun_lint::types::IdMap;
use bun_lint::utils::ancestor_memo::AncestorMemo;
use bun_lint::utils::oxlint::AmbientAncestors;
use bun_sort::SortByNumber;
use rustc_hash::FxHashSet;
use smallvec::{SmallVec, smallvec};
use std::cell::{OnceCell, RefCell};
use std::cmp::Reverse;
use std::collections::BinaryHeap;

/// Require `let` or `const` instead of `var`.
pub struct NoVar;

const UNEXPECTED_VAR: &Message =
    &Message::new("unexpectedVar", "Unexpected var, use let or const instead.");

/// ESLint's `getEnclosingFunctionScope`.
fn get_enclosing_function_scope(scope: Scope<'_>) -> Option<Scope<'_>> {
    scope
        .chain()
        .find(|it| matches!(it.kind(), ScopeKind::Function | ScopeKind::Global))
}

/// ESLint's `isReferencedInClosure`.
fn is_referenced_in_closure(variable: Symbol<'_>) -> bool {
    let enclosing = get_enclosing_function_scope(variable.scope());
    variable
        .references()
        .any(|reference| get_enclosing_function_scope(reference.scope()) != enclosing)
}

/// ESLint's `isLoopAssignee`.
fn is_loop_assignee(statement: Stmt<'_>) -> bool {
    matches!(
        statement.parent().as_stmt().map(Stmt::kind),
        Some(StmtKind::ForIn { left, .. } | StmtKind::ForOf { left, .. }) if left == statement
    )
}

/// The range of ESLint's `getScopeNode(statement)`.
fn scope_node_span(statement: Stmt<'_>) -> Span {
    let mut child = Node::Stmt(statement);
    loop {
        let parent = child.parent();
        match parent {
            Node::File(file) => return file.span(),
            Node::Stmt(it)
                if matches!(
                    it.kind(),
                    StmtKind::Block(_)
                        | StmtKind::Switch { .. }
                        | StmtKind::For { .. }
                        | StmtKind::ForIn { .. }
                        | StmtKind::ForOf { .. }
                ) =>
            {
                return it.span();
            }
            // A function's body is a `BlockStatement`. A `StaticBlock` isn't a scope node.
            Node::Func(func)
                if func.kind() != FnKind::StaticBlock && matches!(child, Node::Stmt(_)) =>
            {
                if let Some(body) = func.body_span() {
                    return body;
                }
            }
            _ => {}
        }
        child = parent;
    }
}

/// ESLint's `hasSelfReferenceInTDZ`.
fn has_self_reference_in_tdz(declarator: VarDecl<'_>) -> bool {
    let Some(init) = declarator.init() else {
        return false;
    };
    let init_span = (!ast_utils::is_function(init)).then(|| init.span());
    Node::VarDecl(declarator)
        .declared_symbols()
        .into_iter()
        .any(|variable| {
            let Some(first) = variable.declarations().next() else {
                return false;
            };
            let Some(id) = first.name_span() else {
                return false;
            };
            let default_value = match first {
                Declaration::Var(pat) | Declaration::Param(pat) => match pat.parent() {
                    Node::PatProp(prop) => prop.default(),
                    Node::PatElem(element) => element.default(),
                    Node::Param(param) => param.default(),
                    _ => None,
                },
                _ => None,
            };
            let default_span = default_value.map(Expr::span);
            variable.references().any(|reference| {
                let at = reference.span();
                !reference.is_init()
                    && (at.start < id.start
                        || default_span.is_some_and(|it| it.contains(at))
                        || init_span.is_some_and(|it| it.contains(at)))
            })
        })
}

/// What the loop iterates over, if `statement` is the left side of a `for`-`in` or `for`-`of`.
fn iterated_by(statement: Stmt<'_>) -> Option<Expr<'_>> {
    match statement.parent().as_stmt()?.kind() {
        StmtKind::ForIn { left, expr, .. } | StmtKind::ForOf { left, expr, .. }
            if left == statement =>
        {
            Some(expr)
        }
        _ => None,
    }
}

/// The outermost function that `reference` is in, below `home`, which is a `variable_scope()`.
fn outermost_function<'a>(reference: Reference<'a>, home: Scope<'a>) -> Option<Scope<'a>> {
    let mut outermost = None;
    let mut current = reference.scope().variable_scope();
    while current != home {
        outermost = Some(current);
        current = current.parent()?.variable_scope();
    }
    outermost
}

/// How code of the scope that a function is in can come to run it.
enum Availability<'a> {
    /// From this offset on, without a call that shows: a getter, `toString()`, a static block.
    At(u32),
    /// By any call after this node, which has the function as its value.
    Value(Node<'a>),
    /// By the uses of this symbol: a function declaration, or a variable whose initializer is the function or holds it.
    Symbol(Symbol<'a>),
}

/// True for a key whose function can run without a call: `toString`, `valueOf`, `[Symbol.iterator]`.
fn is_called_implicitly(key: Option<Key<'_>>) -> bool {
    key.is_some_and(|key| {
        let is_conversion = |name: Name<'_>| name.is("toString") || name.is("valueOf");
        key.is_computed() || key.name().is_some_and(is_conversion)
    })
}

/// True for an expression of a kind that can hold a function: `[f]`, `{ f }`.
fn holds_functions(e: Expr<'_>) -> bool {
    matches!(
        e.tag(),
        ExprTag::Fn | ExprTag::Object | ExprTag::Array | ExprTag::Class
    )
}

fn availability_of(function: Scope<'_>) -> Availability<'_> {
    let node = function.node();
    let at = node.span().start;
    let Node::Func(func) = node else {
        return Availability::At(at);
    };
    match func.kind() {
        FnKind::Decl => {
            let name = func.name().filter(|_| func.has_body());
            let symbol = name.zip(function.parent());
            let symbol = symbol.and_then(|(name, upper)| upper.get_name(name.name()));
            return symbol.map_or(Availability::At(at), Availability::Symbol);
        }
        FnKind::Expr | FnKind::Arrow | FnKind::Method | FnKind::Constructor => {}
        _ => return Availability::At(at),
    }
    let mut holder = func.owner();
    loop {
        holder = match holder {
            Node::VarDecl(declarator) => {
                let end = declarator.span().end;
                let symbol = declarator.pat().symbol();
                return symbol.map_or(Availability::At(end), Availability::Symbol);
            }
            Node::Prop(prop) if is_called_implicitly(prop.key()) => return Availability::At(at),
            Node::Member(member) if is_called_implicitly(member.key()) => {
                return Availability::At(at);
            }
            Node::Prop(_) | Node::Member(_) | Node::Class(_) => holder.parent(),
            Node::Expr(e) if holds_functions(e) => holder.parent(),
            _ => return Availability::Value(node),
        };
    }
}

/// Whatever can run a function that it doesn't name: each call, `new`, `await` and class, by the scope that it's in and its
/// start. Only those in a scope that has a `var`.
struct Calls {
    scopes_of_vars: FxHashSet<usize>,
    calls: Vec<(usize, u32)>,
}

impl Calls {
    const EXPRS: [ExprTag; 8] = [
        ExprTag::Call,
        ExprTag::New,
        ExprTag::TaggedTemplate,
        ExprTag::ImportCall,
        ExprTag::Await,
        ExprTag::Yield,
        ExprTag::Jsx,
        ExprTag::Class,
    ];

    fn new<'a>(file: &'a File<'a>) -> Calls {
        let vars = file.stmts_of_kind(StmtTag::Var).filter(|statement| {
            let first = statement.as_var().and_then(|it| it.first());
            first.is_some_and(|it| it.var_kind() == VarKind::Var)
        });
        let scopes_of_vars = vars.map(|it| Node::Stmt(it).scope().variable_scope().id().idx());
        let scopes_of_vars: FxHashSet<usize> = scopes_of_vars.collect();
        let exprs = Self::EXPRS.into_iter();
        let exprs = exprs
            .flat_map(|tag| file.exprs_of_kind(tag))
            .map(Node::Expr);
        let stmts = [StmtTag::Class, StmtTag::ForOf].into_iter();
        let stmts = stmts
            .flat_map(|tag| file.stmts_of_kind(tag))
            .map(Node::Stmt);
        let calls = exprs.chain(stmts).filter_map(|call| {
            let home = call.scope().variable_scope().id().idx();
            scopes_of_vars
                .contains(&home)
                .then(|| (home, call.span().start))
        });
        let mut calls: Vec<(usize, u32)> = calls.collect();
        calls.sort_numbers();
        Calls {
            scopes_of_vars,
            calls,
        }
    }

    /// The offset in `home` from which on a function can run that is the value of `node`.
    fn first_after(&self, node: Node<'_>, home: Scope<'_>) -> u32 {
        let at = node.span().start;
        for ancestor in node.ancestors() {
            let runs_it = match ancestor {
                Node::File(_) | Node::Func(_) => break,
                Node::Expr(e) => Self::EXPRS.contains(&e.tag()),
                Node::Prop(prop) => is_called_implicitly(prop.key()),
                // A call above can run it in the next round.
                Node::Stmt(_) => ast_utils::is_loop(ancestor),
                _ => false,
            };
            if runs_it {
                return at;
            }
        }
        self.next_from(at, home)
    }

    /// The start of the first call in `home` from `at` on.
    fn next_from(&self, at: u32, home: Scope<'_>) -> u32 {
        let home = home.id().idx();
        let next = self.calls.partition_point(|&call| call < (home, at));
        match self.calls.get(next) {
            Some(&(scope, start)) if scope == home => start,
            _ => u32::MAX,
        }
    }
}

/// A function declaration, or a variable that holds a function.
struct FunctionName<'a> {
    symbol: Symbol<'a>,
    /// The end of the variable's declaration. Nobody gets the function before that. 0 for a function declaration.
    ready: u32,
}

impl<'a> FunctionName<'a> {
    fn new(symbol: Symbol<'a>) -> Option<Self> {
        let mut declarations = symbol.declarations().filter_map(Declaration::node);
        let ready = declarations.find_map(|it| match it {
            Node::VarDecl(declarator) => {
                let is_function = declarator.init().is_some_and(holds_functions);
                is_function.then(|| declarator.span().end)
            }
            Node::Func(_) => Some(0),
            _ => None,
        })?;
        Some(FunctionName { symbol, ready })
    }

    /// When the function can run, if what names it can run at `at` and at any call after that.
    fn runs_from(&self, at: u32, calls: &Calls) -> u32 {
        match at >= self.ready {
            true => at,
            false => calls.next_from(self.ready, self.symbol.scope().variable_scope()),
        }
    }
}

/// For each function declaration, and each variable that holds a function, in a scope that has a `var`: the offset from which
/// on the function can run. One that isn't in the map is only called from outside the file.
fn find_first_calls<'a>(file: &'a File<'a>, calls: &Calls) -> IdMap<Symbol<'a>, u32> {
    let kinds = DeclarationKinds::FUNCTION_NAME | DeclarationKinds::VARIABLE;
    let functions = file.symbols_declared_as(kinds);
    let is_beside_var = |function: &Symbol<'a>| {
        let home = function.scope().variable_scope().id().idx();
        calls.scopes_of_vars.contains(&home)
    };
    let functions = functions.filter(is_beside_var);
    let functions: Vec<FunctionName<'a>> = functions.filter_map(FunctionName::new).collect();
    let mut earliest = vec![u32::MAX; functions.len()];
    let mut named_in: IdMap<Symbol<'a>, Vec<usize>> = IdMap::default();
    for (index, function) in functions.iter().enumerate() {
        let home = function.symbol.scope().variable_scope();
        for reference in function.symbol.references() {
            if !reference.is_value()
                || reference.is_init()
                || reference.is_write_only()
                || matches!(reference.node(), Node::ExportSpec(_))
            {
                continue;
            }
            let Some(outermost) = outermost_function(reference, home) else {
                // This reads the variable right here, and not later.
                if reference.span().start >= function.ready {
                    let at = calls.first_after(reference.node(), home);
                    earliest[index] = earliest[index].min(at);
                }
                continue;
            };
            let at = match availability_of(outermost) {
                Availability::At(at) => at,
                Availability::Value(node) => calls.first_after(node, home),
                Availability::Symbol(outer) => {
                    let named = named_in.get_or_insert_with(outer, Vec::new);
                    if named.last() != Some(&index) {
                        named.push(index);
                    }
                    continue;
                }
            };
            earliest[index] = earliest[index].min(function.runs_from(at, calls));
        }
    }
    let direct = earliest.iter().enumerate();
    let direct = direct.filter(|&(_, &at)| at != u32::MAX);
    let mut pending: BinaryHeap<Reverse<(u32, usize)>> =
        direct.map(|(index, &at)| Reverse((at, index))).collect();
    let mut first_calls: IdMap<Symbol<'a>, u32> = IdMap::default();
    while let Some(Reverse((at, index))) = pending.pop() {
        if at != earliest[index] {
            continue;
        }
        let function = &functions[index];
        first_calls.insert(function.symbol, at);
        for &inner in named_in.get(function.symbol).into_iter().flatten() {
            let at = functions[inner].runs_from(at, calls);
            if at < earliest[inner] {
                earliest[inner] = at;
                pending.push(Reverse((at, inner)));
            }
        }
    }
    first_calls
}

/// Where the values of a variable are read or written, found once for all of its declarations.
struct Uses {
    /// The offset of each use, or of the function it's in, in order. With it, the offset from which on one of the uses up to
    /// there can run: 0 for a use that isn't in a function.
    places: Vec<(u32, u32)>,
    /// The offset from which on one of the function declarations, or variables that hold a function, with a use can run.
    first_call: u32,
}

impl Uses {
    /// True if a use can run before the end of the declaration from `start` to `end`. `has_self_reference_in_tdz` decides about
    /// a function in the declaration itself.
    fn is_any_before(&self, start: u32, end: u32) -> bool {
        let before = self.places.partition_point(|it| it.0 < start);
        let first_run = before.checked_sub(1).and_then(|last| self.places.get(last));
        self.first_call < end || first_run.is_some_and(|it| it.1 < end)
    }

    fn is_any_in(&self, span: Span) -> bool {
        let first = self.places.partition_point(|it| it.0 < span.start);
        self.places.get(first).is_some_and(|it| it.0 < span.end)
    }
}

/// The part of the file from the first to the last reference of a variable.
#[derive(Copy, Clone, Default)]
struct Extent {
    initializations: Option<Span>,
    /// That of all other references.
    references: Option<Span>,
    /// True if something other than an initialization writes the variable.
    is_assigned: bool,
}

/// Per-file caches for the fixes.
#[derive(Default)]
pub struct State<'a> {
    /// The start offset of each function's first call.
    first_calls: RefCell<IdMap<Symbol<'a>, u32>>,
    /// ESLint's `isInLoop`
    loops: RefCell<AncestorMemo<'a, bool>>,
    calls: OnceCell<Calls>,
    uses: RefCell<IdMap<Symbol<'a>, Uses>>,
    extents: RefCell<IdMap<Symbol<'a>, Extent>>,
    /// [`is_referenced_in_closure`]
    closures: RefCell<IdMap<Symbol<'a>, bool>>,
    /// [`find_first_calls`]
    first_calls_of_functions: OnceCell<IdMap<Symbol<'a>, u32>>,
    ambient: AmbientAncestors<'a>,
}

impl<'a> State<'a> {
    /// Returns the start offset of the first call to `function`.
    fn first_call(&self, function: Symbol<'a>) -> u32 {
        *self
            .first_calls
            .borrow_mut()
            .get_or_insert_with(function, || {
                let calls = function
                    .references()
                    .filter(|it| it.expr().is_some_and(ast_utils::is_callee));
                calls.map(|it| it.span().start).min().unwrap_or(u32::MAX)
            })
    }

    fn is_in_loop(&self, statement: Stmt<'a>) -> bool {
        let is_in_loop =
            self.loops.borrow_mut().find(
                statement.into(),
                |_, parent| match ast_utils::is_function(parent) {
                    true => Some(false),
                    false => ast_utils::is_loop(parent).then_some(true),
                },
            );
        is_in_loop == Some(true)
    }

    /// ESLint's `hasUnsafeHoistedFunctionReference`. `declaration_start` is the declarator's start offset.
    fn has_unsafe_hoisted_function_reference(
        &self,
        variable: Symbol<'a>,
        declaration_start: u32,
    ) -> bool {
        let home = variable.scope();
        for reference in variable.references() {
            if reference.is_init() || reference.span().start < declaration_start {
                continue;
            }
            let mut current = reference.scope().variable_scope();
            while current != home {
                if let Node::Func(func) = current.node()
                    && func.kind() == FnKind::Decl
                    && func.has_body()
                    && let Some(name) = func.name()
                    && let Some(function) = current
                        .parent()
                        .and_then(|upper| upper.get_name(name.name()))
                    && self.first_call(function) < declaration_start
                {
                    return true;
                }
                match current.parent() {
                    Some(upper) => current = upper.variable_scope(),
                    None => break,
                }
            }
        }
        false
    }

    /// True if a function that uses one of the variables can run before its declaration. A `var` is `undefined` then,
    /// and a `let` throws. ESLint and oxlint only look for calls by name.
    fn can_be_used_early(&self, statement: Stmt<'a>, declarations: List<'a, VarDecl<'a>>) -> bool {
        let iterated = iterated_by(statement).map(Expr::span);
        let mut uses = self.uses.borrow_mut();
        declarations.iter().any(|declarator| {
            let Span { start, end } = declarator.span();
            let end = iterated.map_or(end, |it| it.end);
            let variables = Node::VarDecl(declarator).declared_symbols();
            variables.into_iter().any(|variable| {
                let uses =
                    uses.get_or_insert_with(variable, || self.uses_of(variable, declarator.file()));
                uses.is_any_before(start, end) || iterated.is_some_and(|it| uses.is_any_in(it))
            })
        })
    }

    fn extent_of(&self, variable: Symbol<'a>) -> Extent {
        let mut extents = self.extents.borrow_mut();
        *extents.get_or_insert_with(variable, || {
            let mut extent = Extent::default();
            for reference in variable.references() {
                let is_init = reference.is_init();
                extent.is_assigned |= reference.is_write() && !is_init;
                let part = match is_init {
                    true => &mut extent.initializations,
                    false => &mut extent.references,
                };
                let span = reference.span();
                *part = Some(part.map_or(span, |it| {
                    Span::new(it.start.min(span.start), it.end.max(span.end))
                }));
            }
            extent
        })
    }

    fn uses_of(&self, variable: Symbol<'a>, file: &'a File<'a>) -> Uses {
        let home = variable.scope().variable_scope();
        let calls = || self.calls.get_or_init(|| Calls::new(file));
        let mut uses = Uses {
            places: Vec::new(),
            first_call: u32::MAX,
        };
        let references = variable.references();
        for reference in references.filter(|it| !it.is_init() && it.is_value()) {
            let Some(outermost) = outermost_function(reference, home) else {
                uses.places.push((reference.span().start, 0));
                continue;
            };
            let place = match availability_of(outermost) {
                Availability::At(at) => (at, at),
                Availability::Value(node) => (node.span().start, calls().first_after(node, home)),
                Availability::Symbol(function) => {
                    let first_calls = self
                        .first_calls_of_functions
                        .get_or_init(|| find_first_calls(file, calls()));
                    let first_call = first_calls.get(function).copied();
                    uses.first_call = uses.first_call.min(first_call.unwrap_or(u32::MAX));
                    continue;
                }
            };
            uses.places.push(place);
        }
        uses.places.sort_numbers();
        let mut first = u32::MAX;
        for (_, run) in &mut uses.places {
            first = first.min(*run);
            *run = first;
        }
        uses
    }

    /// ESLint's `canFix`.
    fn can_fix(&self, statement: Stmt<'a>, declarations: List<'a, VarDecl<'a>>) -> bool {
        let parent = statement.parent();
        // Its parent is an `ExportNamedDeclaration`.
        if statement.is_exported() || matches!(parent, Node::Case(_)) {
            return false;
        }
        let is_in_statement_list = ast_utils::is_statement_list_parent(parent)
            || matches!(parent, Node::Stmt(it) if it.tag() == StmtTag::Module)
                && knows_typescript(statement.file());
        if !is_in_statement_list && !utils::is_for_init(statement) {
            return false;
        }

        // The checks that don't need the references come first. After them every variable is declared once, so its
        // references are only scanned for one declaration.
        let variables = Node::Stmt(statement).declared_symbols();
        let is_never_let = |variable: &Symbol<'a>| {
            variable.scope().kind() == ScopeKind::Global
                || variable.declarations().len() >= 2
                || variable.name().is("let")
        };
        if variables.iter().any(is_never_let) || declarations.iter().any(has_self_reference_in_tdz)
        {
            return false;
        }

        let scope_node = scope_node_span(statement);
        let scope = Node::Stmt(statement).scope();
        let cannot_be_let = |variable: Symbol<'a>| {
            if variable.references().any(|reference| !scope_node.contains(reference.span()))
                // A `catch` parameter shadows it.
                || scope.resolve_name(variable.name()) != Some(variable)
            {
                return true;
            }
            let Some(declarator) = variable.declarations().next().and_then(Declaration::node)
            else {
                return true;
            };
            let declaration_start = declarator.span().start;
            variable
                .references()
                .any(|reference| !reference.is_init() && reference.span().start < declaration_start)
                || self.has_unsafe_hoisted_function_reference(variable, declaration_start)
        };
        if variables.iter().any(|&variable| cannot_be_let(variable)) {
            return false;
        }

        !self.keeps_value_between_iterations(statement, declarations)
    }

    /// True if a loop runs `statement` several times and that can be seen: a function refers to one of the variables,
    /// or one without an initializer still has the last iteration's value.
    fn keeps_value_between_iterations(
        &self,
        statement: Stmt<'a>,
        declarations: List<'a, VarDecl<'a>>,
    ) -> bool {
        self.is_in_loop(statement)
            && (Node::Stmt(statement)
                .declared_symbols()
                .iter()
                .any(|&variable| {
                    *(self.closures.borrow_mut())
                        .get_or_insert_with(variable, || is_referenced_in_closure(variable))
                })
                || !is_loop_assignee(statement)
                    && !declarations.iter().all(|it| it.init().is_some()))
    }
}

/// True if the rule treats TypeScript's blocks as ESLint 9 and later do. ESLint 8's rule only knows JavaScript.
fn knows_typescript(file: &File<'_>) -> bool {
    file.language().eslint_major >= 9
}

/// True if `node` is a `global { }` block.
fn is_global_block(node: Node<'_>) -> bool {
    let module = node.as_stmt().and_then(Stmt::as_module);
    module.is_some_and(|it| matches!(it.name(), ModuleName::Global))
}

/// Returns the `var` keyword of `statement`, which can come after modifiers.
fn var_keyword(statement: Stmt<'_>) -> Option<Span> {
    let source = statement.file().text();
    let start = match statement.modifiers().last() {
        Some(last) => skip_trivia(source, last.span().end),
        None => statement.span().start,
    };
    source
        .get(start as usize..)?
        .starts_with(b"var")
        .then(|| Span::new(start, start + 3))
}

/// oxlint's `is_written_to`: true if one of the variables is assigned after the declaration. A default value counts as
/// an assignment, and an array pattern's rest element isn't checked.
fn oxlint_is_written_to<'a>(pat: Pat<'a>, state: &State<'a>) -> bool {
    let mut pending: SmallVec<[Pat; 8]> = smallvec![pat];
    while let Some(pat) = pending.pop() {
        match pat.kind() {
            PatKind::Missing => {}
            PatKind::Ident(_) => {
                if pat
                    .symbol()
                    .is_some_and(|it| state.extent_of(it).is_assigned)
                {
                    return true;
                }
            }
            PatKind::Object(props) => {
                if props.iter().any(|it| it.default().is_some()) {
                    return true;
                }
                pending.extend(props.iter().map(PatProp::value));
            }
            PatKind::Array(elems) => {
                if elems.iter().any(|it| it.default().is_some()) {
                    return true;
                }
                pending.extend(
                    elems
                        .iter()
                        .filter(|it| !it.is_rest())
                        .filter_map(PatElem::pat),
                );
            }
        }
    }
    false
}

/// oxlint 1.87's fix. There's none if a variable is referenced outside the declaration's parent. The keyword is `const`
/// if nothing is assigned later and every variable has an initializer. The fix replaces the whole declaration, so that
/// no other fix changes it in the same pass.
fn fix_as_oxlint<'a>(
    fixer: Fixer<'a>,
    statement: Stmt<'a>,
    declarations: List<'a, VarDecl<'a>>,
    state: &State<'a>,
) -> Option<Fix> {
    let var = var_keyword(statement)?;
    // Only a `var` can have the name of another `var`, a parameter or a function of its scope, or of a `catch` parameter.
    let scope = Node::Stmt(statement).scope();
    let is_value = |it: &Declaration<'a>| {
        !matches!(
            it.kind(),
            Some(DeclarationKind::Type | DeclarationKind::TsModuleName)
        )
    };
    let is_declared_again = |variable: &Symbol<'a>| {
        variable.declarations().filter(is_value).nth(1).is_some()
            || scope.resolve_name(variable.name()) != Some(*variable)
    };
    let variables = Node::Stmt(statement).declared_symbols();
    if variables.iter().any(is_declared_again) {
        return None;
    }
    // A variable can't escape the file. A parameter's default value is outside the function's body.
    let enclosing_span = match statement.parent() {
        _ if statement.is_exported() => Some(statement.span()),
        Node::Stmt(parent) => Some(parent.span()),
        Node::Case(case) => Some(case.span()),
        Node::Func(func) => func.body_span(),
        _ => None,
    };
    if let Some(enclosing_span) = enclosing_span {
        let is_body = matches!(statement.parent(), Node::Func(_));
        let mut escapes = false;
        for declaration in declarations {
            declaration.pat().for_each_binding(&mut |pat| {
                let Some(extent) = pat.symbol().map(|it| state.extent_of(it)) else {
                    return;
                };
                let is_outside = |it: Span| !enclosing_span.contains(it);
                // oxlint doesn't count a parameter getting its default value as a reference.
                escapes |= extent.references.is_some_and(is_outside)
                    || !is_body && extent.initializations.is_some_and(is_outside);
            });
        }
        if escapes {
            return None;
        }
    }
    let is_let = declarations
        .iter()
        .any(|it| it.init().is_none() || oxlint_is_written_to(it.pat(), state));
    let (file, span) = (fixer.file(), statement.span_without_export());
    let before = file.slice(Span::before(span.start, var));
    let after = file.slice(Span::after(var, span.end));
    let keyword: &[u8] = if is_let { b"let" } else { b"const" };
    Some(fixer.replace(span, [before, keyword, after].concat()))
}

impl Rule for NoVar {
    const META: Meta = Meta::eslint("no-var", Kind::Suggestion)
        .fixable(Fixable::Code)
        .reports_on_exit();
    const ON: On = On::new().stmts(&[StmtTag::Var]);
    type State<'a> = State<'a>;

    fn new(_: &Options) -> Self {
        NoVar
    }

    fn start<'a>(&self, _: &'a File<'a>) -> Option<State<'a>> {
        Some(State::default())
    }

    fn stmt<'a>(&self, statement: Stmt<'a>, cx: &mut Cx<'a, Self>) {
        // `const`, `let`
        if matches!(
            cx.text().get(statement.span().start as usize),
            Some(b'c' | b'l')
        ) {
            return;
        }
        let Some(declarations) = statement.as_var() else {
            return;
        };
        if declarations
            .first()
            .is_none_or(|it| it.var_kind() != VarKind::Var)
        {
            return;
        }
        let span = statement.span_without_export();
        let is_oxlint = cx.language().is_oxlint();
        let is_eslint = !is_oxlint && !cx.language().has_no_foreign_config();
        // ESLint reports every ambient `var` that isn't directly in a `global` block, and projects have comments that
        // disable those reports. ESLint 8 reports that one too. oxlint reports `declare var`, but no `var` in an ambient
        // block.
        // Without either config, no ambient `var` is reported. It declares that a global exists. Only a `var` becomes a
        // property of `globalThis`, and only a `var` can be declared in two files, so with `let` the project would stop
        // type checking.
        let is_allowed = match is_eslint {
            true => {
                knows_typescript(cx)
                    && !statement.is_exported()
                    && is_global_block(statement.parent())
            }
            false => {
                (!is_oxlint && statement.flags().contains(Flags::AMBIENT))
                    || cx
                        .state
                        .ambient
                        .has_ambient_typescript_ancestor(statement.into())
            }
        };
        if is_allowed {
            return;
        }
        // oxlint reports only the `var` keyword.
        let location = var_keyword(statement).filter(|_| is_oxlint).unwrap_or(span);
        cx.report(location, UNEXPECTED_VAR)
            .called_with(statement)
            .fix_where_safe(
                || {
                    !cx.state.can_be_used_early(statement, declarations)
                        // `can_fix` checks it without an oxlint config. oxlint 1.87's fix doesn't.
                        && !(is_oxlint && cx.state.keeps_value_between_iterations(statement, declarations))
                },
                |fixer| {
                    if is_oxlint {
                        return fix_as_oxlint(fixer, statement, declarations, &cx.state);
                    }
                    let var = var_keyword(statement)?;
                    cx.state
                        .can_fix(statement, declarations)
                        .then(|| fixer.replace(var, "let"))
                },
            );
    }
}
