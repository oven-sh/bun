//! Small independent checks: 2481, 2774 2801 2845, 2698, 2432 2473.
//!
//! Mirrors `checkVarDeclaredNamesNotShadowed`, `checkTestingKnownTruthyCallableOrAwaitableOrEnumMemberType`,
//! `getSymbolAtLocation`, `isValidSpreadType` and the end of `checkEnumDeclaration` in TypeScript 7.1's checker.go.

use super::*;
use crate::bind::{
    Decl, Parent, PatParent, ScopeKind, SymbolId, is_module_exports_inside_parentheses,
};
use crate::check::services::SignatureKind;

/// The result of `getSymbolAtLocation`.
#[derive(Copy, Clone, PartialEq, Eq)]
pub(super) enum SymbolAtLocation<'p> {
    /// `getMergedSymbol` of a binder symbol.
    Symbol(Sym),
    /// The symbol `instantiateSymbol` created from that member for that type's table.
    Instantiated(Sym, TypeId),
    /// A property without a binder symbol. All properties of a mapped type share one source.
    Property(&'p PropSource<'p>, Atom),
    /// `IndexInfo.indexSymbol` of that type's index signature.
    Index(TypeId, (FileId, MemberId)),
    /// `findApplicableIndexInfo` creates a new `IndexInfo` every time several apply, so this one never equals another.
    IndexOfSeveral,
    /// `signature.thisParameter` of that function.
    ThisParameter(FileId, FnId),
    /// `__object`, `__type`, `__function`: the symbol that only that node declares.
    Anonymous(FileId, Node),
}

impl SymbolAtLocation<'_> {
    /// The symbol, if the binder or the file merge created it.
    pub(super) fn as_binder_symbol(&self) -> Option<Sym> {
        if let SymbolAtLocation::Symbol(symbol) = *self {
            Some(symbol)
        } else {
            None
        }
    }
}

/// `a == b`
fn is_same_symbol<'p>(a: &Option<SymbolAtLocation<'p>>, b: &Option<SymbolAtLocation<'p>>) -> bool {
    a == b && !matches!(a, Some(SymbolAtLocation::IndexOfSeveral))
}

impl<'p> Checker<'p, '_> {
    /// True if `checkSourceFile` doesn't visit the declaration of `pat` because it's in the body of a `with` statement. A
    /// query for the type of `pat` doesn't visit it either, unlike a function around it.
    fn is_skipped_by_with_statement(&self, file: FileId, pat: PatId) -> bool {
        let hir = self.hir(file);
        if !hir.is_in_with(hir[pat].pos) {
            return false;
        }
        let node = hir.node(pat);
        let with = hir.find_ancestor(node, |n| hir.kind(n) == Kind::WithStatement);
        let container = hir.get_containing_function_or_class_static_block(node);
        with.is_some() && (container.is_none() || hir.start(container) < hir.start(with))
    }

    /// `checkVarDeclaredNamesNotShadowed`: 2481. A `var` can't be hoisted past a `let` or a `const` of the same name.
    fn check_vars_not_shadowed(&mut self, file: FileId) {
        let (hir, bound) = (self.hir(file), self.bound(file));
        for &(pat, written_in) in &bound.hoisted_vars {
            let PatKind::Ident(name) = hir[pat].kind else {
                continue;
            };
            if self.is_skipped_by_with_statement(file, pat) {
                continue;
            }
            let own = bound.pat_symbol[pat.idx()];
            let mut scope = written_in;
            // `namesShareScope`: in the body of a function, a module or a file.
            while scope.is_some()
                && match bound.scopes[scope.idx()].kind {
                    ScopeKind::Block | ScopeKind::With(_) => true,
                    // A `ClassStaticBlockDeclaration` isn't function-like.
                    ScopeKind::Fn(f) => hir[f].kind == FnKind::StaticBlock,
                    _ => false,
                }
            {
                let found = bound
                    .lookup(bound.scopes[scope.idx()].locals, name)
                    .filter(|&s| bound.symbol(s).flags.intersects(SymFlags::VARIABLE));
                if let Some(found) = found {
                    let is_lexical = found != own
                        && bound.symbol(found).decls.iter().any(|&d| {
                            let Decl::Var(mut root) = d else { return false };
                            loop {
                                match bound.pat_parent[root.idx()] {
                                    PatParent::Prop(outer, _) | PatParent::Elem(outer, _) => {
                                        root = outer
                                    }
                                    // A `catch` binding doesn't count.
                                    PatParent::Var(d) => {
                                        let stmt = bound.var_stmt[d.idx()];
                                        return hir[d].kind != VarKind::Var
                                            && stmt.is_some()
                                            && matches!(hir[stmt].kind, StmtKind::Var(_));
                                    }
                                    _ => return false,
                                }
                            }
                        });
                    if is_lexical {
                        let name = Arg::Atom(name);
                        self.early_error_at((file, hir[pat].pos, 0), 2481, &[name, name]);
                    }
                    break;
                }
                scope = bound.scopes[scope.idx()].parent;
            }
        }
    }

    pub(super) fn check_misc(&mut self, file: FileId) {
        self.check_vars_not_shadowed(file);
    }

    /// `checkTestingKnownTruthyCallableOrAwaitableOrEnumMemberType`: 2774 2801 2845
    pub(super) fn check_testing_known_truthy_callable_or_awaitable_or_enum_member_type(
        &mut self,
        file: FileId,
        cond_expr: ExprId,
        body: Parent,
    ) {
        if self.reports_null_checks(file) {
            let body = match body {
                Parent::Expr(e) => self.hir(file).child(e),
                body => self.hir(file).node(body),
            };
            self.check_known_truthy_types(file, cond_expr, cond_expr, body);
        }
    }

    /// From `checkBinaryLikeExpression`, for `e`, which is `left && ..`, `left || ..` or `left ?? ..`.
    pub(super) fn check_testing_known_truthy_left_operand(
        &mut self,
        file: FileId,
        e: ExprId,
        op: BinOp,
        left: ExprId,
    ) {
        if !self.reports_null_checks(file) {
            return;
        }
        let hir = self.hir(file);
        let body = match self.parent_of_logical_chain(file, e) {
            Parent::Stmt(s) if s.is_some() => match hir[s].kind {
                StmtKind::If { yes, .. } => Some(hir.node(yes)),
                _ => None,
            },
            _ => None,
        };
        if op == BinOp::And || body.is_some() {
            let body = body.unwrap_or(Node::NONE);
            // Each `||` and `??` of a chain in the condition of an `if` comes here with what stands to its left.
            match op != BinOp::And && self.files().is_compile_build() {
                true => self.check_known_truthy_types_of_chain(file, left, body),
                false => self.check_known_truthy_types(file, left, left, body),
            }
        }
    }

    /// Walks up from `e`, which is `&&`, `||` or `??`, out of the chain of such operators that it's part of.
    fn parent_of_logical_chain(&mut self, file: FileId, e: ExprId) -> Parent {
        let (hir, bound) = (self.hir(file), self.bound(file));
        let mut parent = bound.parent_of_expr(e);
        // A chain's operators are checked one after the other, outward or inward. The walk from each of them would
        // make a chain of n operators take n * n steps.
        let (last_file, last, answer) = self.last_logical_chain;
        if last_file == file
            && (parent == Parent::Expr(last) || bound.parent_of_expr(last) == Parent::Expr(e))
        {
            self.last_logical_chain.1 = e;
            return answer;
        }
        // FOR SPEED, as in `parent_of_whole_expression`: a long walk notes where it ends for every `LONG`th node it
        // passes.
        const LONG: u32 = 32;
        let mut steps = 0;
        let mut passed = smallvec::SmallVec::<[ExprId; 4]>::new();
        while let Parent::Expr(p) = parent
            && matches!(
                hir[p].kind,
                ExprKind::Binary {
                    op: BinOp::And | BinOp::Or | BinOp::Nullish,
                    ..
                }
            )
        {
            steps += 1;
            if steps >= LONG {
                let known = &self.flow_memo.parents_of_logical_chains;
                if let Some(&above) = known.get(&(file, p)) {
                    parent = above;
                    break;
                }
                if steps % LONG == 0 {
                    passed.push(p);
                }
            }
            parent = bound.parent_of_expr(p);
        }
        for below in passed {
            (self.flow_memo.parents_of_logical_chains).insert((file, below), parent);
        }
        self.last_logical_chain = (file, e, parent);
        parent
    }

    /// FOR SPEED, in a build, where nobody holds the list of mistakes against tsgo's: `check_known_truthy_types` for the left operand of an operator of a chain
    /// whose every operator comes here. What stands deeper than `LONG` operators was the left operand of one of them and was tested there. Without this, the n
    /// operands of a chain take n * n tests.
    fn check_known_truthy_types_of_chain(&mut self, file: FileId, whole: ExprId, body: Node) {
        const LONG: u32 = 32;
        let hir = self.hir(file);
        let (mut test, mut passed) = (whole, 0);
        self.check_known_truthy_type(file, test, whole, body);
        while let ExprKind::Binary {
            op: BinOp::Or | BinOp::Nullish,
            left,
            ..
        } = hir[test].kind
            && passed < LONG
        {
            (test, passed) = (left, passed + 1);
            self.check_known_truthy_type(file, test, whole, body);
        }
    }

    /// `checkTestingKnownTruthyTypes`. `whole` is the condition the check was first called with, whose type is
    /// `condType`.
    fn check_known_truthy_types(&mut self, file: FileId, test: ExprId, whole: ExprId, body: Node) {
        let hir = self.hir(file);
        let is_logical = |e: ExprId| {
            matches!(
                hir[e].kind,
                ExprKind::Binary {
                    op: BinOp::And | BinOp::Or | BinOp::Nullish,
                    ..
                }
            )
        };
        // Each `||` of a chain in the condition of an `if` visits all the operators to its left, which would make a
        // chain of n operators take n * n steps. Only the check of the leftmost operand depends on `whole`, unless a
        // right operand is itself a chain. The other checks are the same each time, so those that reported nothing
        // aren't repeated. What a check reports or resolves isn't final in a loop or while something is in resolution.
        let is_repeatable =
            !self.is_prechecking && !self.is_rechecking() && !self.is_in_flow_loop();
        let known = if is_repeatable {
            let known = self.last_known_truthy_chain.take();
            known.filter(|known| (known.file, known.body) == (file, body))
        } else {
            None
        };
        let mut repeated = smallvec::SmallVec::new();
        let mut at = test;
        loop {
            if let Some(known) = &known
                && (at == known.top
                    || matches!(hir[known.top].kind, ExprKind::Binary { op: BinOp::Or | BinOp::Nullish, left, .. } if left == at))
            {
                for &again in &known.repeated {
                    if again != known.top || at == known.top {
                        self.check_known_truthy_type(file, again, whole, body);
                        repeated.push(again);
                    }
                }
                at = known.leftmost;
            }
            let reported = self.reported.len();
            self.check_known_truthy_type(file, at, whole, body);
            let ExprKind::Binary {
                op: BinOp::Or | BinOp::Nullish,
                left,
                right,
            } = hir[at].kind
            else {
                break;
            };
            if is_logical(right) || self.reported.len() != reported {
                repeated.push(at);
            }
            at = left;
        }
        if is_repeatable {
            self.last_known_truthy_chain = Some(KnownTruthyChain {
                file,
                top: test,
                leftmost: at,
                body,
                repeated,
            });
        }
    }

    /// `checkTestingKnownTruthyType`
    fn check_known_truthy_type(&mut self, file: FileId, test: ExprId, whole: ExprId, body: Node) {
        let hir = self.hir(file);
        let is_logical = |e: ExprId| {
            matches!(
                hir[e].kind,
                ExprKind::Binary {
                    op: BinOp::And | BinOp::Or | BinOp::Nullish,
                    ..
                }
            )
        };
        let location = match hir[test].kind {
            ExprKind::Binary {
                op: BinOp::And | BinOp::Or | BinOp::Nullish,
                right,
                ..
            } => right,
            _ => test,
        };
        if is_module_exports_inside_parentheses(hir, location) {
            return;
        }
        if is_logical(location) {
            return self.check_known_truthy_types(file, location, whole, body);
        }
        // Only a right operand is tested by its own type: `c.checkExpression(location)`, in `CheckModeNormal` whatever
        // mode `test` is checked under, so a comparison in it is reported with the types that a loop has collected so
        // far. Anything else uses the type of the whole condition.
        let ty = if location == test {
            self.type_of_expr(file, whole)
        } else if self.is_rechecking() {
            self.check_expression_ex(file, location, CheckMode::empty())
        } else {
            let outside = (self.type_only_node.take(), self.check_in_flow_loop);
            if let Some(check) = &mut self.check_in_flow_loop {
                check.is_second_visit = false;
            }
            // What's kept while a loop is analyzed was computed in `CheckModeTypeOnly`.
            let ty = if self.is_in_flow_loop() {
                self.check_expression_anew(file, location)
            } else {
                self.check_expression_again(file, location)
            };
            (self.type_only_node, self.check_in_flow_loop) = outside;
            ty
        };
        // An enum member has a constant value.
        if let (TypeData::EnumLit { value, .. }, ExprKind::Dot { obj, .. }) =
            (self.data(ty), hir.checked_kind(location))
            && self.is_resolved_to_an_enum(file, obj)
        {
            // `evaluator.IsTruthy`
            let is_truthy = match *value {
                EnumValue::String(text) => !self.atoms().bytes(text).is_empty(),
                EnumValue::Number(bits) => {
                    let number = f64::from_bits(bits);
                    number != 0.0 && !number.is_nan()
                }
            };
            let start = self.start_inside_parentheses(file, location);
            let end = self.end_inside_parentheses(file, location);
            self.error_at(
                (file, start, end),
                2845,
                &[Arg::Text(if is_truthy { "true" } else { "false" })],
            );
            return;
        }
        // `isPropertyExpressionCast`
        if matches!(hir.checked_kind(location), ExprKind::Dot { obj, .. } if matches!(hir[obj].kind, ExprKind::As { .. } | ExprKind::AsConst(_)))
            || !self.can_be_truthy(ty)
        {
            return;
        }
        // `getAwaitedTypeOfPromise(t) != nil`
        let is_promise = self
            .thenable_value(ty)
            .and_then(|promised| self.awaited_or_none(promised))
            .is_some();
        if self.signatures(ty, SignatureKind::Call).is_empty() && !is_promise {
            return;
        }
        let (cond_expr, location_node) = (hir.node(test), hir.node(location));
        let tested_node = match hir.kind(location_node) {
            Kind::Identifier => location_node,
            Kind::PropertyAccessExpression => hir.name(location_node),
            _ => Node::NONE,
        };
        let tested_symbol = self.get_symbol_at_location(file, tested_node);
        if tested_symbol.is_none() && !is_promise {
            return;
        }
        let (chain, target) = (hir.parent(cond_expr), Some((cond_expr, tested_node)));
        let is_used = tested_symbol.is_some()
            && (self.is_symbol_used_in_binary_expression_chain(file, chain, &tested_symbol)
                || body.is_some() && self.is_symbol_used_below(file, body, &tested_symbol, target));
        if !is_used {
            let at = (
                file,
                self.error_start_inside_parentheses(file, location),
                self.error_end_inside_parentheses(file, location),
            );
            if is_promise {
                // `getTypeNameForErrorDisplay`: two types that print identically are both printed with qualified names.
                let name = self.type_names_for_error_display(ty, ty).0;
                // `errorAndMaybeSuggestAwait`
                self.error_at(at, 2801, &[Arg::Bytes(&name)])
                    .add_related_info(Reported::bare(at, 2773));
            } else {
                self.error_at(at, 2774, &[]);
            }
        }
    }

    /// `getResolvedSymbolOrNil(e).Flags&SymbolFlagsEnum`: true if the name `e`, or the name after its dot, resolved to
    /// an enum. An imported name resolves to the import alias, not to the enum.
    fn is_resolved_to_an_enum(&mut self, file: FileId, e: ExprId) -> bool {
        if is_parenthesized(self.hir(file), e) {
            return false;
        }
        match self.hir(file).checked_kind(e) {
            ExprKind::Ident(name) => {
                // `declareModuleMember`: where an exported declaration is in scope, its name resolves to a local
                // symbol, which has `SymbolFlagsExportValue` and no other flag. `expr_symbol` has its `ExportSymbol`. A
                // name found among the exports of an enclosing namespace, declared in another block of it, resolves to
                // that symbol itself.
                let bound = self.bound(file);
                let recorded = bound.symbol_of_expr(e);
                if recorded.is_some() {
                    let mut scope = self.enclosing_scope_of_expr(file, e);
                    while scope.is_some() {
                        if bound.export_symbol_of_local(scope, name) == recorded {
                            return false;
                        }
                        scope = bound.scopes[scope.idx()].parent;
                    }
                }
                self.symbol_of_identifier(file, e, name)
                    .is_some_and(|s| self.files().flags(s).intersects(SymFlags::ENUM))
            }
            ExprKind::Dot { obj, name, .. } => {
                let of = self.type_of_expr(file, obj);
                let of = self.apparent_type(of);
                self.prop_ref(of, name).is_some_and(|(prop, _)| matches!(prop.source, PropSource::Symbol(s) if self.files().flags(s).intersects(SymFlags::ENUM)))
            }
            _ => false,
        }
    }

    /// `isSymbolUsedInBinaryExpressionChain`
    fn is_symbol_used_in_binary_expression_chain(
        &mut self,
        file: FileId,
        mut node: Node,
        tested_symbol: &Option<SymbolAtLocation<'p>>,
    ) -> bool {
        let hir = self.hir(file);
        while let NodeData::Expr(e) = hir.data(node)
            && let ExprKind::Binary {
                op: BinOp::And,
                right,
                ..
            } = hir[e].kind
        {
            if self.is_symbol_used_below(file, hir.child(right), tested_symbol, None) {
                return true;
            }
            node = hir.parent(node);
        }
        false
    }

    /// `node.ForEachChild(visit)`. Without `target` it's the `visit` of `isSymbolUsedInBinaryExpressionChain`. With
    /// `target`, which is `expr` and `testedNode`, it's the `visit` of `isSymbolUsedInConditionBody`.
    fn is_symbol_used_below(
        &mut self,
        file: FileId,
        node: Node,
        tested_symbol: &Option<SymbolAtLocation<'p>>,
        target: Option<(Node, Node)>,
    ) -> bool {
        let hir = self.hir(file);
        !self.is_stack_low()
            && hir.for_each_child(node, &mut |child| {
                if hir.kind(child) != Kind::Identifier {
                    return self.is_symbol_used_below(file, child, tested_symbol, target);
                }
                // `getSymbolAtLocation` resolves the name, which counts as a use even if it's only assigned.
                if let NodeData::Expr(e) = hir.data(child)
                    && let ExprKind::Ident(name) = hir[e].kind
                    && !hir.is_declaration_name(child)
                    && !hir.is_in_with(hir.start(child))
                    && self.bound(file).is_write_only_access(hir, e)
                {
                    let scope = self.enclosing_scope_of_expr(file, e);
                    self.note_use_of_tracked_name(file, scope, name, SymFlags::VALUE);
                }
                let child_symbol = self.get_symbol_at_location(file, child);
                is_same_symbol(&child_symbol, tested_symbol)
                    && target.is_none_or(|(expr, tested_node)| {
                        self.is_called_on_same_target(file, expr, tested_node, child)
                    })
            })
    }

    /// The rest of the `visit` of `isSymbolUsedInConditionBody`, for a `childNode` that has the tested symbol.
    fn is_called_on_same_target(
        &mut self,
        file: FileId,
        expr: Node,
        tested_node: Node,
        child_node: Node,
    ) -> bool {
        let hir = self.hir(file);
        let mut tested_expression = hir.parent(tested_node);
        if hir.kind(expr) == Kind::Identifier
            || hir.kind(tested_node) == Kind::Identifier
                && hir.kind(tested_expression) == Kind::BinaryExpression
        {
            return true;
        }
        let mut child_expression = hir.parent(child_node);
        while tested_expression.is_some() && child_expression.is_some() {
            match (hir.kind(tested_expression), hir.kind(child_expression)) {
                (Kind::Identifier, Kind::Identifier) | (Kind::ThisKeyword, Kind::ThisKeyword) => {
                    return self.have_same_symbol(file, tested_expression, child_expression);
                }
                (Kind::PropertyAccessExpression, Kind::PropertyAccessExpression) => {
                    let (tested, child) = (hir.name(tested_expression), hir.name(child_expression));
                    if !self.have_same_symbol(file, tested, child) {
                        return false;
                    }
                }
                (Kind::CallExpression, Kind::CallExpression) => {}
                _ => return false,
            }
            tested_expression = hir.expression(tested_expression);
            child_expression = hir.expression(child_expression);
        }
        false
    }

    /// `getSymbolAtLocation(a) == getSymbolAtLocation(b)`
    fn have_same_symbol(&mut self, file: FileId, a: Node, b: Node) -> bool {
        let a = self.get_symbol_at_location(file, a);
        is_same_symbol(&a, &self.get_symbol_at_location(file, b))
    }

    /// `getSymbolAtLocation` for an identifier or a `this`. Returns `None` for the name of a member, an object literal
    /// property, a label or a declared type, and for the right side of a qualified name in a type reference, because no
    /// tested expression has their symbols.
    pub(super) fn get_symbol_at_location(
        &mut self,
        file: FileId,
        node: Node,
    ) -> Option<SymbolAtLocation<'p>> {
        let (hir, bound, files) = (self.hir(file), self.bound(file), self.files());
        if node.is_none() || hir.is_in_with(hir.start(node)) {
            return None;
        }
        let parent = hir.parent(node);
        if hir.is_declaration_name(node) {
            // `getSymbolOfDeclaration(parent)`
            let declared = match (hir.data(node), hir.kind(parent)) {
                (NodeData::Pat(name), _) => bound.pat_symbol[name.idx()],
                (_, Kind::FunctionDeclaration | Kind::FunctionExpression) => {
                    bound.fn_symbol[hir.function_of(parent).idx()]
                }
                (_, Kind::ClassDeclaration | Kind::ClassExpression) => {
                    bound.class_symbol[hir.class_of(parent).idx()]
                }
                _ => SymbolId::NONE,
            };
            return Some(SymbolAtLocation::Symbol(files.sym(file, declared.some()?)));
        }
        match hir.data(node) {
            NodeData::Expr(e) => match hir[e].kind {
                // `getSymbolOfNameOrPropertyAccessExpression`
                ExprKind::Ident(name) => {
                    if hir.is_jsx_tag_name(node)
                        && let Some(prop_name) = self.jsx_intrinsic_tag_name(file, e)
                    {
                        return self.get_intrinsic_tag_symbol(file, parent, prop_name);
                    }
                    let symbol = self.resolve_identifier(file, e, name, true).ok()??;
                    Some(SymbolAtLocation::Symbol(files.canonical(symbol)))
                }
                ExprKind::This => {
                    let container = hir.get_this_container(node);
                    if hir.kind(container).is_function_like()
                        && let Some(function) = hir.function_of(container).some()
                    {
                        let signature = self.sig_of_fn(file, function);
                        if self.sig_this_parameter(signature).is_some() {
                            return Some(SymbolAtLocation::ThisParameter(file, function));
                        }
                    }
                    let ty = self.type_of_expr(file, e);
                    self.symbol_of_type(ty)
                }
                _ => None,
            },
            NodeData::Part(Part::Name, named) => match hir.data(named) {
                NodeData::Expr(e) => match hir[e].kind {
                    // `checkNewTargetMetaProperty(parent).symbol`. The `meta` of `import.meta` has its own symbol, and
                    // no other meta property has one.
                    ExprKind::NewTarget(name) if self.atoms().bytes(name) == b"target" => {
                        let ty = self.type_of_expr(file, e);
                        self.symbol_of_type(ty)
                    }
                    // `IsRightSideOfQualifiedNameOrPropertyAccess`: `links.resolvedSymbol` of the access.
                    _ => self.symbol_at_name(file, e),
                },
                // `name.Parent.Kind == KindTypePredicate`
                NodeData::Type(predicate) => {
                    let TypeNodeKind::Predicate { param, .. } = hir[predicate].kind else {
                        return None;
                    };
                    let meaning = SymFlags::FUNCTION_SCOPED_VARIABLE;
                    let scope = bound.type_scope[predicate.idx()];
                    let symbol = files.resolve_name(file, scope, param, meaning)?;
                    let symbol = files.resolve_alias_as(symbol, meaning)?;
                    Some(SymbolAtLocation::Symbol(files.canonical(symbol)))
                }
                _ => None,
            },
            // `{ name: local }`: the property of the pattern's type.
            NodeData::Part(Part::PropertyName, element) => {
                let NodeData::PatProp(p) = hir.data(element) else {
                    return None;
                };
                let (PropKey::Name(name), PatParent::Prop(pattern, _)) =
                    (hir[p].key, bound.pat_parent[hir[p].value.idx()])
                else {
                    return None;
                };
                let ty = self.type_of_pat(file, pattern);
                self.symbol_of_property(ty, name)
            }
            // `isTypeReferenceIdentifier`
            NodeData::Name(name) if hir.name(parent) != node => {
                let mut reference = parent;
                while hir.kind(reference) == Kind::QualifiedName {
                    reference = hir.parent(reference);
                }
                let NodeData::Type(ty) = hir.data(reference) else {
                    return None;
                };
                if hir.kind(reference) != Kind::TypeReference {
                    return None;
                }
                let meaning = if reference == parent {
                    SymFlags::TYPE
                } else {
                    SymFlags::NAMESPACE
                };
                let scope = bound.type_scope[ty.idx()];
                let symbol = files.resolve_name(file, scope, hir[name].text, meaning)?;
                Some(SymbolAtLocation::Symbol(files.canonical(symbol)))
            }
            _ => None,
        }
    }

    /// `t.symbol`
    pub(super) fn symbol_of_type(&self, ty: TypeId) -> Option<SymbolAtLocation<'p>> {
        let files = self.files();
        Some(match *self.data(self.non_distributed(ty)) {
            TypeData::ThisParam(symbol) | TypeData::Enum { symbol, .. } => {
                SymbolAtLocation::Symbol(symbol)
            }
            TypeData::Ref { target, .. } => SymbolAtLocation::Symbol(target),
            TypeData::EnumLit { member, .. } => SymbolAtLocation::Symbol(member),
            TypeData::TypeParam(file, parameter, _) => {
                let symbol = self.bound(file).type_param_symbol[parameter.idx()].some()?;
                SymbolAtLocation::Symbol(files.sym(file, symbol))
            }
            TypeData::Anon { origin, .. } => match origin {
                Origin::ClassStatic(symbol)
                | Origin::Function(symbol)
                | Origin::EnumObject(symbol)
                | Origin::Module(symbol) => SymbolAtLocation::Symbol(symbol),
                // `cloneTypeAsModuleType`
                Origin::Namespace {
                    originating_import, ..
                } => SymbolAtLocation::Symbol(self.module_clone(originating_import)),
                Origin::ObjectLiteral(file, e, ..) | Origin::WidenedLiteral(file, e, ..) => {
                    SymbolAtLocation::Anonymous(file, self.hir(file).node(e))
                }
                Origin::TypeLiteral(file, node) | Origin::Mapped(file, node) => {
                    SymbolAtLocation::Anonymous(file, self.hir(file).node(node))
                }
                Origin::GlobalThis => SymbolAtLocation::Symbol(files.global_this_symbol),
            },
            TypeData::Fns { ref decls, .. } => {
                let &(file, function) = decls.first()?;
                // A name in a function expression resolves to `node.Symbol`.
                match self.bound(file).fn_symbol[function.idx()].some() {
                    Some(symbol) => SymbolAtLocation::Symbol(files.sym(file, symbol)),
                    None => SymbolAtLocation::Anonymous(file, self.hir(file).node(function)),
                }
            }
            TypeData::Synth(ref shape) => match (shape.symbol(), shape.symbol_declared_at) {
                (Some(symbol), _) => SymbolAtLocation::Symbol(symbol),
                // `getSpreadType`, `getWidenedTypeOfObjectLiteral`
                (None, Some((file, _, literal))) if literal.is_some() => {
                    SymbolAtLocation::Anonymous(file, self.hir(file).node(literal))
                }
                _ => return None,
            },
            _ => return None,
        })
    }

    /// `getPropertyOfType(ty, name)`
    fn symbol_of_property(&mut self, ty: TypeId, name: Atom) -> Option<SymbolAtLocation<'p>> {
        let (prop, mapper) = self.get_property_of_type(ty, name)?;
        Some(match prop.source {
            PropSource::Symbol(symbol) => {
                let symbol = self.files().canonical(symbol);
                let mapper = self.compose(prop.mapper, mapper);
                match self.instantiation_of_member(symbol, mapper) {
                    Some(instantiation) => SymbolAtLocation::Instantiated(symbol, instantiation),
                    None => SymbolAtLocation::Symbol(symbol),
                }
            }
            ref source => SymbolAtLocation::Property(source, name),
        })
    }

    /// `instantiateSymbol` in `getPropertyAt` and `createInstantiatedSymbolTable`: returns the instantiation of the
    /// class, interface or type literal that declares `member` whose properties have an instantiated symbol for it.
    /// `mapper` is the mapper that a property with that symbol is read with. Returns `None` if they have `member`
    /// itself. The type of `member` is assumed to be resolved at that point.
    pub(super) fn instantiation_of_member(
        &mut self,
        member: Sym,
        mapper: MapperId,
    ) -> Option<TypeId> {
        if mapper == MapperId::IDENTITY {
            return None;
        }
        let files = self.files();
        let parent = files.parent_of_symbol(member)?;
        let declared = if (files.flags(parent)).intersects(SymFlags::CLASS | SymFlags::INTERFACE) {
            let this = self.intern(TypeData::ThisParam(parent));
            let declared = self.declared_type(parent);
            self.type_with_this_argument(declared, this)
        } else if let Some(&(file, Decl::TypeLiteral(node))) = files.decls_of(parent).first() {
            self.type_from_node(file, node)
        } else {
            return None;
        };
        let instantiation = self.instantiate(declared, mapper);
        // `slices.Equal(typeParameters, typeArguments)`, `mappingThisOnly && isThisless(symbol)`
        if instantiation == declared || self.is_thisless_for_this_mapper(member) {
            return None;
        }
        // `instantiateSymbol`: nothing has requested a setter's `links.writeType`.
        let is_setter = (self.flags_of_property(member)).contains(SymFlags::SET_ACCESSOR);
        let ty = self.type_of_symbol(member);
        (is_setter || self.could_contain_type_variables(ty)).then_some(instantiation)
    }

    /// `getIntrinsicTagSymbol` of `node`, whose tag has the name `prop_name`. `None` is `unknownSymbol`. `check_jsx`
    /// reports the error.
    fn get_intrinsic_tag_symbol(
        &mut self,
        file: FileId,
        node: Node,
        prop_name: Atom,
    ) -> Option<SymbolAtLocation<'p>> {
        let intrinsic_elements_type = self.jsx_type(file, node, known::IntrinsicElements)?;
        if let Some(intrinsic_prop) = self.symbol_of_property(intrinsic_elements_type, prop_name) {
            return Some(intrinsic_prop);
        }
        let index_symbol = self.get_applicable_index_symbol(intrinsic_elements_type, prop_name);
        if index_symbol.is_some() {
            return index_symbol;
        }
        // `getTypeOfPropertyOrIndexSignatureOfType`
        let members = self.members_for_index_infos(intrinsic_elements_type)?;
        self.applicable_index_info_for_name(&members, prop_name)?;
        self.symbol_of_type(intrinsic_elements_type)
    }

    /// `links.resolvedSymbol` of the property access or the qualified name `e`, as
    /// `getSymbolOfNameOrPropertyAccessExpression` leaves it.
    fn symbol_at_name(&mut self, file: FileId, e: ExprId) -> Option<SymbolAtLocation<'p>> {
        let ExprKind::Dot { obj, name, .. } = self.hir(file).checked_kind(e) else {
            return None;
        };
        let receiver = self.type_of_expr(file, obj);
        let ty = self.non_nullable(receiver);
        if let Some(property) = self.symbol_of_property(ty, name) {
            return Some(property);
        }
        self.get_applicable_index_symbol(receiver, name)
    }

    /// `getApplicableIndexSymbol(ty, getStringLiteralType(name))`. There's only one if an index signature is declared.
    fn get_applicable_index_symbol(
        &mut self,
        ty: TypeId,
        name: Atom,
    ) -> Option<SymbolAtLocation<'p>> {
        let ty = self.reduced(ty);
        let ty = self.apparent_type(ty);
        let members = self.structured_members(ty)?;
        let info = self.applicable_index_info_for_name(&members, name)?;
        if let Some(declaration) = info.declaration {
            return Some(SymbolAtLocation::Index(ty, declaration));
        }
        let key_type = self.string_literal(name, false);
        let is_declared = members.index_infos().iter().any(|info| {
            info.declaration.is_some() && self.is_applicable_index_type(key_type, info.key)
        });
        is_declared.then_some(SymbolAtLocation::IndexOfSeveral)
    }

    /// `isValidSpreadType`
    pub(super) fn is_valid_spread_type(&mut self, ty: TypeId) -> bool {
        let ty = self.map_type(ty, |c, m| c.base_constraint_or_type(m));
        // `removeDefinitelyFalsyTypes`: a definitely falsy value doesn't spread any properties.
        let ty = self.remove_definitely_falsy(ty);
        match self.data(ty) {
            TypeData::Union(parts) | TypeData::Intersection(parts) => {
                parts.iter().all(|&p| self.is_valid_spread_type(p))
            }
            // `TypeFlagsInstantiableNonPrimitive` doesn't include `keyof T`.
            TypeData::Keyof(_) => false,
            _ => {
                self.is_any(ty)
                    || ty == TypeId::OBJECT
                    || self.is_object_type(ty)
                    || self.is_deferred(ty)
            }
        }
    }

    /// `checkObjectLiteral`, `createJsxAttributesTypeFromAttributesProperty`: 2698 for the spread `p` in `owner`. For
    /// an assignment target, `type_of_object_literal` reports it.
    pub(super) fn check_spread(&mut self, file: FileId, owner: ExprId, p: PropId) {
        let hir = self.hir(file);
        let prop = &hir[p];
        if prop.value.is_none() || self.is_definite_assignment_target(file, owner) {
            return;
        }
        let ty = self.type_of_expr(file, prop.value);
        let ty = self.reduced(ty);
        if self.is_valid_spread_type(ty) {
            return;
        }
        let at = self.span_of_spread(file, owner, p);
        self.error_at(at, 2698, &[]);
    }

    /// JSX reports on the spread expression, an object literal on the whole `SpreadAssignment`.
    fn span_of_spread(&self, file: FileId, owner: ExprId, p: PropId) -> (FileId, u32, u32) {
        let hir = self.hir(file);
        if matches!(hir[owner].kind, ExprKind::Jsx(_)) {
            return self.span_of_parenthesized_expr(file, hir[p].value);
        }
        let (start, end) = self.get_error_range_for_node(file, hir.node(p));
        (file, start, end)
    }

    /// 2698 for the spread `p` in `owner`, whose type isn't valid in `CheckModeInferential`. The argument is checked
    /// again without that mode, so what its frames report is dropped. The call only infers once, so the error is
    /// attached to the call.
    pub(super) fn report_spread_in_inference(&mut self, file: FileId, owner: ExprId, p: PropId) {
        let at = self.span_of_spread(file, owner, p);
        let diagnostic = self.new_diagnostic(at, 2698, &[]);
        let is_call = |q: &&Query| matches!(q, Query::Call(..));
        let call = self.stack.iter().rev().find(is_call).copied();
        self.add_diagnostic_of(call, diagnostic);
    }

    /// `allTypesAssignableToKind(ty, TypeFlagsPrimitive)`
    pub(super) fn is_all_assignable_to_primitives(&mut self, ty: TypeId) -> bool {
        const KINDS: [TypeId; 8] = [
            TypeId::NUMBER,
            TypeId::BIGINT,
            TypeId::STRING,
            TypeId::BOOLEAN,
            TypeId::VOID,
            TypeId::NULL,
            TypeId::UNDEFINED,
            TypeId::SYMBOL,
        ];
        match self.data(ty) {
            TypeData::Union(parts) => parts
                .iter()
                .all(|&p| self.is_all_assignable_to_primitives(p)),
            _ => self.is_primitive(ty) || KINDS.iter().any(|&kind| self.is_assignable(ty, kind)),
        }
    }

    /// The end of `checkEnumDeclaration`: 2473, 2432.
    pub(super) fn check_first_members_of_enum_declarations(&mut self, file: FileId, e: EnumId) {
        let symbol = self.bound(file).enum_symbol[e.idx()];
        if symbol.is_none() {
            return;
        }
        let files = self.files();
        let enum_symbol = files.sym(file, symbol);
        let declarations = files.decls_of(enum_symbol);
        let enums = declarations.into_iter().filter_map(|(f, d)| match d {
            Decl::Enum(e) => Some((f, e)),
            _ => None,
        });
        let enums: smallvec::SmallVec<[(FileId, EnumId); 2]> = enums.collect();
        if enums.len() < 2 {
            return;
        }
        // "Only perform this check once per symbol": at the first declaration that `checkSourceElement` reaches and for
        // which `getSymbolOfDeclaration` returns the symbol. An exported declaration's local symbol lists that
        // declaration too.
        let name_pos = self.hir(file)[e].name_pos;
        let is_checked_before = |&(f, other): &(FileId, EnumId)| {
            files.sym(f, self.bound(f).enum_symbol[other.idx()]) == enum_symbol
                && self.is_checked_no_later_than(f, file)
                && (f != file || self.hir(f)[other].name_pos < name_pos)
        };
        if enums.iter().any(is_checked_before) {
            return;
        }
        // `GetDeclarationOfKind(enumSymbol, KindEnumDeclaration)`
        let (first_file, first) = enums[0];
        let enum_is_const = self.hir(first_file)[first].flags.contains(Flags::CONST);
        for &(f, e) in &enums {
            if self.hir(f)[e].flags.contains(Flags::CONST) != enum_is_const {
                self.error(f, self.hir(f).name(self.hir(f).node(e)), 2473, &[]);
            }
        }
        let mut seen_enum_missing_initial_initializer = false;
        for (f, e) in enums {
            if let Some(first) = self.hir(f)[e].members.iter().next()
                && self.hir(f)[first].init.is_none()
            {
                if seen_enum_missing_initial_initializer {
                    self.error(f, self.hir(f).name(self.hir(f).node(first)), 2432, &[]);
                }
                seen_enum_missing_initial_initializer = true;
            }
        }
    }
}
