use core::ops::Range;

use bun_core::strings;
use bun_sema::bind::{Binding, BindingInitializer, Bound, FnOwner, Parent, PatParent, SymbolId};
use bun_sema::hir::{
    BinOp, CallId, Chain, ExportSpecId, ExprId, ExprKind, File, FnBody, FnId, ImportEqualsId,
    PatId, StmtId, StmtKind,
};
use rustc_hash::FxHashSet;

use crate::builtins::table;
use crate::report::blocks::{Blocks, sort_by_id};

#[derive(Copy, Clone, PartialEq, Eq, Debug)]
pub(super) enum Node {
    Expr(ExprId),
    Stmt(StmtId),
}

/// The way from a node to one right below it.
#[derive(Copy, Clone, PartialEq, Eq, Debug)]
pub(super) enum Way {
    Always,
    /// One of several, of which only one is taken.
    Branch(u32),
    Sometimes,
    Repeatedly,
}

pub(super) struct Tree<'a, 's> {
    pub hir: &'a File<'s>,
    pub bound: &'a Bound<'s>,
    references: Vec<(SymbolId, ExprId)>,
    references_by_symbol: Blocks,
    named_by_exports: FxHashSet<Binding>,
    named_without_expression: FxHashSet<Binding>,
    pub mentions_callee: bool,
    pub refreshes_timers: bool,
}

impl<'a, 's> Tree<'a, 's> {
    pub(super) fn new(hir: &'a File<'s>, bound: &'a Bound<'s>) -> Tree<'a, 's> {
        let exports = (0..hir.export_specs.len() as u32).map(ExportSpecId);
        let aliases = (0..hir.import_equals.len() as u32).map(ImportEqualsId);
        let implicit = bound.runtime.implicit_references().iter();
        let mut tree = Tree {
            hir,
            bound,
            references: Vec::new(),
            references_by_symbol: Blocks::default(),
            named_by_exports: exports.map(|it| bound.exported_binding(it)).collect(),
            named_without_expression: (aliases.map(|it| bound.entity_root_binding(it)))
                .chain(implicit.map(|it| it.binding))
                .collect(),
            mentions_callee: strings::contains(&hir.text, b"callee"),
            refreshes_timers: strings::contains(&hir.text, b"refresh"),
        };
        let with_symbol = |it| Some((tree.symbol_of(it)?, it));
        let mut references: Vec<_> = tree.expressions().filter_map(with_symbol).collect();
        tree.references_by_symbol = sort_by_id(&mut references, |it| it.0.0);
        tree.references = references;
        tree
    }

    pub(super) fn expressions(&self) -> impl Iterator<Item = ExprId> + use<> {
        (0..self.hir.exprs.len() as u32).map(ExprId)
    }

    pub(super) fn statements(&self) -> impl Iterator<Item = StmtId> + use<> {
        (0..self.hir.stmts.len() as u32).map(StmtId)
    }

    pub(super) fn kind(&self, expression: ExprId) -> ExprKind {
        self.hir[expression].kind
    }

    pub(super) fn range(&self, expression: ExprId) -> Range<u32> {
        self.hir[expression].pos..self.hir[expression].end
    }

    pub(super) fn range_of_node(&self, node: Node) -> Range<u32> {
        match node {
            Node::Expr(expression) => self.range(expression),
            Node::Stmt(statement) => self.hir[statement].start..self.hir[statement].loc.end,
        }
    }

    /// A node that the loader has written may have no text.
    pub(super) fn text(&self, range: Range<u32>) -> &'a [u8] {
        let text = self.hir.text.get(range.start as usize..range.end as usize);
        text.unwrap_or_default()
    }

    pub(super) fn between_quotes(&self, literal: ExprId) -> Range<u32> {
        self.hir[literal].pos + 1..self.hir[literal].end.saturating_sub(1)
    }

    pub(super) fn identifier(&self, expression: ExprId) -> &'a [u8] {
        match self.kind(expression) {
            ExprKind::Ident(_) => self.text(self.range(expression)),
            _ => b"",
        }
    }

    /// The name of a variable that the file doesn't declare.
    pub(super) fn global(&self, expression: ExprId) -> &'a [u8] {
        match self.symbol_of(expression) {
            Some(_) => b"",
            None => self.identifier(expression),
        }
    }

    /// The object, and the name. That is empty if it's computed.
    pub(super) fn member(&self, member: ExprId) -> Option<(ExprId, Range<u32>)> {
        let hir = self.hir;
        match hir.written_kind(member) {
            ExprKind::Dot { obj, .. } => Some((obj, hir.name_pos(member)..hir[member].end)),
            ExprKind::Index { obj, index, .. } => match self.kind(index) {
                ExprKind::String(_) => Some((obj, self.between_quotes(index))),
                _ => Some((obj, 0..0)),
            },
            _ => None,
        }
    }

    pub(super) fn named_member(&self, member: ExprId) -> Option<(ExprId, &'a [u8])> {
        let (object, name) = self.member(member)?;
        Some((self.hir.skip_type_assertions(object), self.text(name)))
    }

    pub(super) fn callee(&self, site: CallId) -> ExprId {
        self.hir.skip_type_assertions(self.hir[site].callee)
    }

    pub(super) fn argument(&self, site: CallId, index: usize) -> Option<ExprId> {
        let mut up_to_it = self.hir.ids(self.hir[site].args).take(index + 1);
        let is_spread = |it: ExprId| matches!(self.kind(it), ExprKind::Spread(_));
        match up_to_it.clone().any(is_spread) {
            true => None,
            false => up_to_it.nth(index),
        }
    }

    pub(super) fn symbol_of(&self, expression: ExprId) -> Option<SymbolId> {
        let is_reference = matches!(self.kind(expression), ExprKind::Ident(_))
            && self.bound.is_evaluated_ident(expression);
        match is_reference.then(|| self.bound.binding(expression))? {
            Binding::Symbol(symbol) => Some(symbol),
            Binding::Arguments(_) | Binding::CommonJs(_) | Binding::Free => None,
        }
    }

    pub(super) fn references_to(&self, symbol: SymbolId) -> impl ExactSizeIterator<Item = ExprId> {
        let references = &self.references[self.references_by_symbol.around(symbol.0)];
        references.iter().map(|it| it.1)
    }

    pub(super) fn is_exported(&self, symbol: SymbolId) -> bool {
        self.bound.symbol(symbol).parent.is_some()
            || self.named_by_exports.contains(&Binding::Symbol(symbol))
    }

    /// It keeps its first value, and each use in the file is among its references.
    pub(super) fn is_constant(&self, symbol: SymbolId) -> bool {
        let local = self.bound.symbol(symbol);
        let is_member_of_namespace = local.parent.is_none()
            && (local.decls.iter()).any(|&it| self.bound.is_exported_by_container(it));
        self.bound.is_stable_binding(symbol)
            && !(self.named_without_expression).contains(&Binding::Symbol(symbol))
            && !is_member_of_namespace
    }

    /// The function that is written there, or that a constant holds.
    pub(super) fn function_at(&self, expression: ExprId) -> Option<FnId> {
        if let ExprKind::Fn(function) = self.kind(expression) {
            return Some(function);
        }
        let symbol = self.symbol_of(expression)?;
        let initializer = match self.bound.is_stable_binding(symbol) {
            true => self.bound.binding_initializer(self.hir, symbol),
            false => BindingInitializer::Opaque,
        };
        initializer.function(self.hir)
    }

    pub(super) fn root_of_pattern(&self, mut name: PatId) -> PatParent {
        loop {
            match self.bound.pat_parent[name.idx()] {
                PatParent::Prop(outer, _) | PatParent::Elem(outer, _) => name = outer,
                root => return root,
            }
        }
    }

    pub(super) fn is_conversion(&self, function: ExprId) -> bool {
        matches!(
            self.identifier(function),
            b"BigInt" | b"Boolean" | b"Number" | b"String"
        )
    }

    /// `readFileSync` and the like.
    pub(super) fn is_blocking_function(&self, function: ExprId) -> bool {
        let member = self.named_member(function);
        let name = member.map_or_else(|| self.identifier(function), |it| it.1);
        name.ends_with(b"Sync")
            && table::find_name(name).is_some()
            && self.function_at(function).is_none()
    }

    /// What it returns or yields.
    pub(super) fn results_of(&self, function: FnId) -> impl Iterator<Item = ExprId> {
        let (hir, bound) = (self.hir, self.bound);
        let info = &bound.fns[function.idx()];
        let body = match hir[function].body {
            FnBody::Expr(body) => Some(body),
            FnBody::Block(_) | FnBody::None => None,
        };
        let returned = bound.ids(info.returns).map(|it| match hir[it].kind {
            StmtKind::Return(value) => value,
            _ => ExprId::NONE,
        });
        let yields = bound.yields_of(function);
        let yielded = bound.ids(yields).map(|it| match hir[it].kind {
            ExprKind::Yield { value, .. } => value,
            _ => ExprId::NONE,
        });
        (body.into_iter().chain(returned).chain(yielded)).filter(|it| it.is_some())
    }

    /// The function is written as an argument, or as a property of an object.
    pub(super) fn is_handed_on(&self, function: FnId) -> bool {
        match self.bound.fns[function.idx()].owner {
            FnOwner::Expr(it) => {
                self.call_with(it).is_some()
                    || matches!(self.bound.parent_of_expr(it), Parent::Prop(_))
            }
            _ => false,
        }
    }

    /// `expression` with the type assertions around it, and the expression that holds these.
    pub(super) fn user_of(&self, expression: ExprId) -> (ExprId, Option<ExprId>) {
        let outer = self.bound.outermost_type_assertion(self.hir, expression);
        match self.bound.parent_of_expr(outer) {
            Parent::Expr(user) => (outer, user.some()),
            _ => (outer, None),
        }
    }

    pub(super) fn call_of(&self, callee: ExprId) -> Option<CallId> {
        let (outer, user) = self.user_of(callee);
        match self.kind(user?) {
            ExprKind::Call(site) | ExprKind::New(site) if self.hir[site].callee == outer => {
                Some(site)
            }
            _ => None,
        }
    }

    /// The call that gets `argument`, and its index there.
    pub(super) fn call_with(&self, argument: ExprId) -> Option<(ExprId, CallId, usize)> {
        let (outer, user) = self.user_of(argument);
        let (ExprKind::Call(site) | ExprKind::New(site)) = self.kind(user?) else {
            return None;
        };
        let index = (self.hir.ids(self.hir[site].args)).position(|it| it == outer)?;
        Some((user?, site, index))
    }

    pub(super) fn member_of(&self, object: ExprId) -> Option<ExprId> {
        let (outer, user) = self.user_of(object);
        user.filter(|&user| self.member(user).is_some_and(|it| it.0 == outer))
    }

    fn parent_of(&self, node: Node) -> Parent {
        match node {
            Node::Expr(expression) => self.bound.parent_of_expr(expression),
            Node::Stmt(statement) => self.bound.parent_of_stmt(statement),
        }
    }

    /// Of a function, or of what is evaluated like one.
    pub(super) fn is_at_top(&self, node: Node) -> bool {
        matches!(
            self.parent_of(node),
            Parent::File | Parent::FnBody(_) | Parent::MemberInit(_) | Parent::Module(_)
        )
    }

    /// Nothing at the top, in a pattern or in the head of a class.
    pub(super) fn above(&self, node: Node) -> Option<(Node, Way)> {
        let bound = self.bound;
        let statement = |it: StmtId| it.some().map(Node::Stmt);
        let above = match self.parent_of(node) {
            Parent::Expr(expression) => Node::Expr(expression.some()?),
            Parent::Stmt(it) => statement(it)?,
            Parent::VarInit(declaration) => statement(bound.var_stmt[declaration.idx()])?,
            Parent::Prop(property) | Parent::PropKey(property) => {
                Node::Expr(bound.prop_owner[property.idx()].some()?)
            }
            Parent::Case(case) => statement(bound.case_stmt[case.idx()])?,
            _ => return None,
        };
        Some((above, self.way_between(above, node)))
    }

    /// The range of the clause of a `switch`.
    fn case_with(&self, above: Node, below: Node) -> Option<Range<u32>> {
        let Node::Stmt(statement) = above else {
            return None;
        };
        let StmtKind::Switch { cases, .. } = self.hir[statement].kind else {
            return None;
        };
        let (cases, at) = (
            &self.hir.cases[cases.range()],
            self.range_of_node(below).start,
        );
        let case = cases[..cases.partition_point(|it| it.pos <= at)].last()?;
        Some(case.pos..case.end)
    }

    /// The branch of `above` that holds `below`.
    pub(super) fn range_of_branch(&self, above: Node, below: Node) -> Range<u32> {
        (self.case_with(above, below)).unwrap_or_else(|| self.range_of_node(below))
    }

    /// The block of the `try` that catches what is thrown at `statement`.
    pub(super) fn block_that_catches(&self, statement: StmtId) -> Option<Node> {
        let mut below = Node::Stmt(statement);
        for (above, _) in self.ways_above(below) {
            if let Node::Stmt(it) = above
                && let StmtKind::Try { block, handler, .. } = self.hir[it].kind
                && handler.is_some()
                && below == Node::Stmt(block)
            {
                return Some(below);
            }
            below = above;
        }
        None
    }

    /// Nothing for a `return`.
    pub(super) fn target_of_jump(&self, jump: StmtId) -> Option<Node> {
        let (label, leaves_switch) = match self.hir[jump].kind {
            StmtKind::Break(label) => (label, true),
            StmtKind::Continue(label) => (label, false),
            StmtKind::Throw(_) => return self.block_that_catches(jump),
            _ => return None,
        };
        if label.is_some() {
            return self.bound.jump_target(jump).map(Node::Stmt);
        }
        let is_switch = |it| match it {
            Node::Stmt(it) => matches!(self.hir[it].kind, StmtKind::Switch { .. }),
            Node::Expr(_) => false,
        };
        let mut ways = self.ways_above(Node::Stmt(jump));
        let target = ways.find(|it| it.1 == Way::Repeatedly || leaves_switch && is_switch(it.0));
        Some(target?.0)
    }

    fn way_between(&self, above: Node, below: Node) -> Way {
        let unless = |is_always: bool, way| if is_always { Way::Always } else { way };
        match above {
            Node::Expr(expression) => match self.kind(expression) {
                ExprKind::Cond { test, branches } => {
                    let is_yes = below == Node::Expr(self.hir.branches(branches).yes);
                    unless(below == Node::Expr(test), Way::Branch(is_yes.into()))
                }
                ExprKind::Binary {
                    op: BinOp::And | BinOp::Or | BinOp::Nullish,
                    left,
                    ..
                }
                | ExprKind::Assign {
                    op: Some(BinOp::And | BinOp::Or | BinOp::Nullish),
                    target: left,
                    ..
                } => unless(below == Node::Expr(left), Way::Sometimes),
                ExprKind::Call(site) if self.hir[site].chain != Chain::No => {
                    unless(below == Node::Expr(self.hir[site].callee), Way::Sometimes)
                }
                ExprKind::Index { obj, chain, .. } if chain != Chain::No => {
                    unless(below == Node::Expr(obj), Way::Sometimes)
                }
                _ => Way::Always,
            },
            Node::Stmt(statement) => match self.hir[statement].kind {
                StmtKind::If { test, yes, .. } => {
                    let is_yes = below == Node::Stmt(yes);
                    unless(below == Node::Expr(test), Way::Branch(is_yes.into()))
                }
                StmtKind::Try { handler, .. } => {
                    unless(below != Node::Stmt(handler), Way::Sometimes)
                }
                StmtKind::For { init, .. } => unless(below == Node::Stmt(init), Way::Repeatedly),
                StmtKind::ForIn { expr, .. } | StmtKind::ForOf { expr, .. } => {
                    unless(below == Node::Expr(expr), Way::Repeatedly)
                }
                StmtKind::While { .. } | StmtKind::DoWhile { .. } => Way::Repeatedly,
                StmtKind::Switch { .. } => (self.case_with(above, below))
                    .map_or(Way::Always, |case| Way::Branch(case.start)),
                _ => Way::Always,
            },
        }
    }

    pub(super) fn ways_above(&self, node: Node) -> impl Iterator<Item = (Node, Way)> {
        core::iter::successors(self.above(node), |&(above, _)| self.above(above))
    }

    /// The function whose body holds `expression`, with no other function in between.
    pub(super) fn function_around(&self, expression: ExprId) -> Option<FnId> {
        let node = Node::Expr(expression);
        match self.parent_of(self.ways_above(node).last().map_or(node, |it| it.0)) {
            Parent::FnBody(function) => Some(function),
            _ => None,
        }
    }
}
