use core::cell::OnceCell;
use core::ops::Range;

use bun_core::identifier::is_identifier_part;
use bun_core::strings;
use bun_sema::bind::{Binding, BindingInitializer, Bound, FnOwner, Parent, PatParent, SymbolId};
use bun_sema::hir::{
    BinOp, CallId, Case, Chain, ExportSpecId, ExprId, ExprKind, File, FnBody, FnId, ImportEqualsId,
    KnownEvaluation, PatId, StmtId, StmtKind, UnOp,
};
use rustc_hash::{FxHashMap, FxHashSet};

use crate::builtins::table;
use crate::report::blocks::{Blocks, sort_by_id};

const MAX_CASES_LOOKED_AT: usize = 32;
const MAX_ARGUMENTS_LOOKED_AT: usize = 256;

#[derive(Copy, Clone, PartialEq, Eq, Hash, Debug)]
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
    evaluations_by_function: FxHashMap<ExprId, &'a KnownEvaluation>,
    pub mentions_callee: bool,
    pub mentions_other_require: bool,
    pub refreshes_timers: bool,
    end_of_first_effect: OnceCell<u32>,
}

/// And doesn't run it.
pub(super) fn gives_function(evaluation: &KnownEvaluation) -> bool {
    !evaluation.is_called() && !evaluation.is_script
}

fn has_word(text: &[u8], word: &[u8]) -> bool {
    let goes_on = |next: Option<&u8>| next.is_some_and(|&it| is_identifier_part(it.into()));
    let mut from = 0;
    while let Some(found) = strings::index_of(&text[from..], word) {
        let before = text[..from + found].last();
        from += found + word.len();
        if !goes_on(before) && !goes_on(text.get(from)) {
            return true;
        }
    }
    false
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
            evaluations_by_function: (hir.known_evaluations.iter())
                .map(|it| (it.function, it))
                .collect(),
            mentions_callee: strings::contains(&hir.text, b"callee"),
            mentions_other_require: strings::contains(&hir.text, b"createRequire")
                || strings::contains(&hir.text, b".require"),
            refreshes_timers: has_word(&hir.text, b"refresh"),
            end_of_first_effect: OnceCell::new(),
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

    pub(super) fn statements(&self) -> impl Iterator<Item = StmtId> + Clone + use<> {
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
        if index >= MAX_ARGUMENTS_LOOKED_AT {
            return None;
        }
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

    pub(super) fn symbols_named_without_expression(&self) -> impl Iterator<Item = SymbolId> {
        let bindings = self.named_without_expression.iter();
        bindings.filter_map(|&it| match it {
            Binding::Symbol(symbol) => Some(symbol),
            Binding::Arguments(_) | Binding::CommonJs(_) | Binding::Free => None,
        })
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
        let Some(symbol) = self.symbol_of(expression) else {
            return self.function_evaluated_by(expression);
        };
        let initializer = match self.bound.is_stable_binding(symbol) {
            true => self.bound.binding_initializer(self.hir, symbol),
            false => BindingInitializer::Opaque,
        };
        initializer
            .function(self.hir)
            .or_else(|| match initializer {
                BindingInitializer::Expression(it) => self.function_evaluated_by(it),
                _ => None,
            })
    }

    fn function_evaluated_by(&self, call: ExprId) -> Option<FnId> {
        let hir = self.hir;
        if !self.evaluations_by_function.is_empty()
            && let ExprKind::Call(site) | ExprKind::New(site) =
                self.kind(hir.skip_type_assertions(call))
            && let [only] = hir.known_evaluations_of(site)
            && let ExprKind::Fn(function) = self.kind(hir.skip_type_assertions(only.function))
        {
            return gives_function(only).then_some(function);
        }
        None
    }

    /// The call whose string has `function` at its top. The loader makes it an argument of that call.
    pub(super) fn evaluation_of(&self, function: ExprId) -> Option<(ExprId, &'a KnownEvaluation)> {
        if self.evaluations_by_function.is_empty() {
            return None;
        }
        let outer = self.bound.outermost_type_assertion(self.hir, function);
        match self.bound.parent_of_expr(outer) {
            Parent::Expr(call) => Some((call.some()?, self.evaluations_by_function.get(&outer)?)),
            _ => None,
        }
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
        let yielded = bound.ids(info.yields).map(|it| match hir[it].kind {
            ExprKind::Yield { value, .. } => value,
            _ => ExprId::NONE,
        });
        (body.into_iter().chain(returned).chain(yielded)).filter(|it| it.is_some())
    }

    /// The function is written as an argument, or as a property of an object.
    pub(super) fn is_handed_on(&self, function: FnId) -> bool {
        match self.bound.fns[function.idx()].owner {
            FnOwner::Expr(it) => {
                let parent = self.bound.parent_of_expr(self.user_of(it).0);
                self.call_with(it).is_some() || matches!(parent, Parent::Prop(_))
            }
            _ => false,
        }
    }

    /// `expression` with the type assertions around it, and the expression that holds these.
    pub(super) fn user_of(&self, mut expression: ExprId) -> (ExprId, Option<ExprId>) {
        if let Some((call, evaluation)) = self.evaluation_of(expression)
            && gives_function(evaluation)
        {
            expression = call;
        }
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
        let arguments = &self.hir.ids[self.hir[site].args.range()];
        let at = self.hir[outer].pos;
        let index = arguments.partition_point(|&it| self.hir[ExprId(it)].pos < at);
        match arguments.get(index) == Some(&outer.0) {
            true => Some((user?, site, index)),
            false if self.hir[site].callee == outer => None,
            // The loader has written it.
            false => Some((user?, site, arguments.iter().position(|&it| it == outer.0)?)),
        }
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

    fn cases_of(&self, node: Node) -> &'a [Case] {
        if let Node::Stmt(statement) = node
            && let StmtKind::Switch { cases, .. } = self.hir[statement].kind
        {
            return &self.hir.cases[cases.range()];
        }
        &[]
    }

    /// The range of the clause of a `switch`.
    fn case_with(&self, above: Node, below: Node) -> Option<Range<u32>> {
        let (cases, at) = (self.cases_of(above), self.range_of_node(below).start);
        let case = cases[..cases.partition_point(|it| it.pos <= at)].last()?;
        Some(case.pos..case.end)
    }

    /// The last one in it, if it's a block.
    pub(super) fn last_statement_from(&self, mut last: Option<StmtId>) -> Option<StmtId> {
        while let StmtKind::Block(body) = self.hir[last?].kind {
            last = self.hir.ids(body).next_back();
        }
        last
    }

    fn ends_with_jump(&self, case: &Case) -> bool {
        use StmtKind::{Break, Continue, Return, Throw};
        let last = self.last_statement_from(self.hir.ids(case.body).next_back());
        matches!(
            last.map(|it| self.hir[it].kind),
            Some(Break(_) | Continue(_) | Return(_) | Throw(_))
        )
    }

    /// From one branch of `node` to another.
    pub(super) fn falls_through(&self, node: Node, a: u32, b: u32) -> bool {
        let cases = self.cases_of(node);
        let up_to = |start| cases.partition_point(|it| it.pos < start);
        let between = cases[up_to(a.min(b))..up_to(a.max(b))].iter();
        !cases.is_empty() && !(between.take(MAX_CASES_LOOKED_AT)).any(|it| self.ends_with_jump(it))
    }

    /// From the clause in front of it.
    pub(super) fn is_fallen_into(&self, node: Node, branch: u32) -> bool {
        let cases = self.cases_of(node);
        let in_front = cases[..cases.partition_point(|it| it.pos < branch)].last();
        in_front.is_some_and(|it| !self.ends_with_jump(it))
    }

    /// The branch of `above` that holds `below`.
    pub(super) fn range_of_branch(&self, above: Node, below: Node) -> Range<u32> {
        (self.case_with(above, below)).unwrap_or_else(|| self.range_of_node(below))
    }

    /// The block of the `try` that catches what is thrown there.
    pub(super) fn block_that_catches(&self, mut below: Node) -> Option<Node> {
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
            StmtKind::Throw(_) => return self.block_that_catches(Node::Stmt(jump)),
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
                ExprKind::Assign { value, .. } if below == Node::Expr(value) => {
                    let pattern = self.bound.get_assignment_target(self.hir, expression);
                    unless(pattern.is_none(), Way::Sometimes)
                }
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
                StmtKind::Switch { .. } => match (self.case_with(above, below), below) {
                    (None, _) => Way::Always,
                    (Some(_), Node::Expr(_)) => Way::Sometimes,
                    (Some(case), Node::Stmt(_)) => Way::Branch(case.start),
                },
                _ => Way::Always,
            },
        }
    }

    pub(super) fn ways_above(&self, node: Node) -> impl Iterator<Item = (Node, Way)> {
        core::iter::successors(self.above(node), |&(above, _)| self.above(above))
    }

    /// There's no way around it, and nothing catches its failure.
    pub(super) fn is_awaited_at_top_level(&self, expression: ExprId) -> bool {
        let mut top = Node::Expr(expression);
        let is_try =
            |it| matches!(it, Node::Stmt(it) if matches!(self.hir[it].kind, StmtKind::Try { .. }));
        (self.user_of(expression).1).is_some_and(|it| matches!(self.kind(it), ExprKind::Await(_)))
            && self.ways_above(top).all(|(above, way)| {
                top = above;
                way == Way::Always && !is_try(above)
            })
            && self.parent_of(top) == Parent::File
    }

    /// Of what another module may notice.
    fn find_end_of_first_effect(&self) -> u32 {
        use ExprKind::{Assign, Await, Call, ImportCall, New, TaggedTemplate, Unary};
        use UnOp::{Delete, PostDec, PostInc, PreDec, PreInc};
        let may_export = strings::contains(&self.hir.text, b"export");
        let expressions = self.expressions().filter(|&it| match self.kind(it) {
            Assign { .. } | Await(_) | Call(_) | ImportCall { .. } => true,
            New(_) | TaggedTemplate(_) => true,
            Unary { op, .. } => matches!(op, Delete | PostDec | PostInc | PreDec | PreInc),
            _ => false,
        });
        let statements = self.statements().filter(|&it| match self.hir[it].kind {
            StmtKind::Throw(_) => true,
            StmtKind::Class(_) | StmtKind::Enum(_) | StmtKind::Var(_) => may_export,
            StmtKind::ExportDefault(_) => true,
            _ => false,
        });
        let mut first = u32::MAX;
        for effect in (expressions.map(Node::Expr)).chain(statements.map(Node::Stmt)) {
            let end = self.range_of_node(effect).end;
            if end < first && self.function_around(effect).is_none() {
                first = end;
            }
        }
        first
    }

    /// And behind the static imports.
    pub(super) fn is_before_first_effect(&self, expression: ExprId) -> bool {
        let (hir, at) = (self.hir, self.hir[expression].pos);
        let first = (self.end_of_first_effect).get_or_init(|| self.find_end_of_first_effect());
        let loads_file = |it: StmtId| match hir[it].kind {
            StmtKind::Import(it) => !hir[it].type_only,
            StmtKind::ExportNamed(it) => hir[it].has_module_specifier && !hir[it].type_only,
            StmtKind::ExportStar { type_only, .. } => !type_only,
            _ => false,
        };
        at < *first && (self.statements()).all(|it| hir[it].start < at || !loads_file(it))
    }

    /// The function whose body holds `node`, with no other function in between.
    pub(super) fn function_around(&self, node: Node) -> Option<FnId> {
        match self.parent_of(self.ways_above(node).last().map_or(node, |it| it.0)) {
            Parent::FnBody(function) => Some(function),
            _ => None,
        }
    }
}
