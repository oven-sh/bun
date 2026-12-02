use core::mem::{replace, take};
use core::ops::Range;

use bun_core::strings;
use bun_sema::atom::Atom;
use bun_sema::bind::{Binding, BindingInitializer, BindingKind};
use bun_sema::hir::{Chain, ExprId, ExprKind, FnBody, FnId, StmtId, StmtKind};
use bun_sema::util::SharedSort;
use rustc_hash::{FxHashMap, FxHashSet};

use super::tree::{Node, Tree, Way};
use super::{Links, Load, Outline, RegionKind, Scope, load_of};
use crate::report::blocks::sort_by_offset;

const MAX_JUMPS_LOOKED_AT: usize = 32;
const MAX_STEPS_TO_RUNTIME: usize = 8;
const CONSOLE_METHODS_THAT_PRINT: [&[u8]; 8] = [
    b"debug", b"dir", b"error", b"info", b"log", b"table", b"trace", b"warn",
];

/// Code that only runs together with an `await`, with I/O or with an exception of the runtime in the same loop or function.
pub(super) struct Wait {
    scope: Option<Scope>,
    range: Range<u32>,
}

/// For each block that a jump leaves, the end of the first one.
type FirstJumps = FxHashMap<Node, u32>;

impl Tree<'_, '_> {
    fn waits_at(&self, expression: ExprId) -> bool {
        let callee = match self.kind(expression) {
            ExprKind::Await(_) => return true,
            ExprKind::Call(site) if self.hir[site].chain == Chain::No => self.callee(site),
            _ => return false,
        };
        let Some((object, name)) = self.named_member(callee) else {
            return self.is_blocking_function(callee) || self.global(callee) == b"fetch";
        };
        let is_standard_stream = |(process, stream): (ExprId, &[u8])| {
            matches!(stream, b"stdout" | b"stderr") && self.global(process) == b"process"
        };
        self.is_blocking_function(callee)
            || self.global(object) == b"console" && CONSOLE_METHODS_THAT_PRINT.contains(&name)
            || name == b"write" && self.named_member(object).is_some_and(is_standard_stream)
    }

    fn is_of_runtime(&self, mut value: ExprId, links: &Links<'_>) -> bool {
        let (hir, bound) = (self.hir, self.bound);
        for _ in 0..MAX_STEPS_TO_RUNTIME {
            value = hir.skip_type_assertions(value);
            value = match self.kind(value) {
                ExprKind::Dot { obj, .. } | ExprKind::Index { obj, .. } => obj,
                ExprKind::Await(operand) => operand,
                ExprKind::Ident(_) => match bound.binding(value) {
                    Binding::Symbol(it) if bound.binding_kind(it) == BindingKind::Import => {
                        return (links.is_import_of_runtime)(it);
                    }
                    Binding::Symbol(it) if bound.is_stable_binding(it) => {
                        match bound.binding_initializer(hir, it) {
                            BindingInitializer::Expression(source)
                            | BindingInitializer::PatternProperty { source, .. } => source,
                            _ => return false,
                        }
                    }
                    binding => return binding == Binding::Free,
                },
                _ if let Some(load) = load_of(self, value) => return load == Load::BuiltinModule,
                // `__importStar(require("fs"))`
                ExprKind::Call(site) if let Some(module) = self.argument(site, 0) => module,
                _ => return false,
            };
        }
        false
    }

    fn blocking_function_called_by(&self, expression: ExprId) -> Option<ExprId> {
        let ExprKind::Call(site) = self.kind(expression) else {
            return None;
        };
        Some(self.callee(site)).filter(|&it| self.is_blocking_function(it))
    }

    /// Of a function that only its name makes look like one of the runtime.
    fn name_to_check(&self, call: ExprId, links: &Links<'_>) -> Option<Atom> {
        let function = self.blocking_function_called_by(call)?;
        let name = match self.kind(function) {
            ExprKind::Index { index, .. } => self.kind(index),
            kind => kind,
        };
        match name {
            ExprKind::Ident(name) | ExprKind::Dot { name, .. } | ExprKind::String(name) => {
                (!self.is_of_runtime(function, links)).then_some(name)
            }
            _ => None,
        }
    }

    fn find_names_of_functions_that_do_not_block(&self, links: &Links<'_>) -> Vec<Atom> {
        if !strings::contains(&self.hir.text, b"Sync") {
            return Vec::new();
        }
        let blocks = |&it: &ExprId| {
            (self.blocking_function_called_by(it)).is_some_and(|it| self.is_of_runtime(it, links))
        };
        let calls = self.expressions().filter(blocks);
        let blocking: FxHashSet<_> =
            (calls.filter_map(|it| self.function_around(Node::Expr(it)))).collect();
        let functions = (0..self.hir.fns.len() as u32).map(FnId);
        let with_body = functions.filter(|&it| !matches!(self.hir[it].body, FnBody::None));
        let others = with_body.filter(|it| !blocking.contains(it));
        others.filter_map(|it| self.name_of_function(it)).collect()
    }

    /// The largest node that can't run without getting to `node`, apart from what a jump in front of `node` cuts off.
    fn range_that_reaches(&self, mut node: Node, first_jumps: &FirstJumps) -> Range<u32> {
        let at = self.range_of_node(node).start;
        loop {
            if first_jumps.get(&node).is_some_and(|&end| end <= at) {
                return self.range_of_node(node);
            }
            match self.above(node) {
                Some((above, Way::Always)) => node = above,
                Some((above, Way::Repeatedly)) => return self.range_of_node(above),
                Some((above, Way::Branch(_) | Way::Sometimes)) => {
                    return self.range_of_branch(above, node);
                }
                None if self.is_at_top(node) => return 0..u32::MAX,
                None => return self.range_of_node(node),
            }
        }
    }

    /// The `catch` and `finally` blocks that `jump` or a call in front of `node` leads to, the innermost first.
    fn clauses_behind(
        &self,
        node: Node,
        jump: Option<StmtId>,
        first_calls: &FirstJumps,
    ) -> impl Iterator<Item = Range<u32>> {
        let (hir, at) = (self.hir, self.range_of_node(node).start);
        let clauses = self.ways_above(node).flat_map(move |(above, _)| {
            if let Node::Stmt(it) = above
                && let StmtKind::Try {
                    block,
                    handler,
                    finalizer,
                    ..
                } = hir[it].kind
            {
                let first_call = first_calls.get(&Node::Stmt(block));
                let has_call = first_call.is_some_and(|&end| end <= at);
                let has_jump = jump.is_some_and(|jump| hir[it].start <= hir[jump].start);
                return [
                    handler.some().filter(|_| has_call),
                    finalizer.some().filter(|_| has_jump),
                ];
            }
            [None; 2]
        });
        let clauses = clauses
            .flatten()
            .map(|it| self.range_of_node(Node::Stmt(it)));
        clauses.filter(move |it| at < it.start)
    }

    /// The engine may put its code in the place of the call, which makes a `throw` there a jump.
    fn may_throw_in_place(&self, expression: ExprId) -> bool {
        let (ExprKind::Call(site) | ExprKind::New(site)) = self.kind(expression) else {
            return false;
        };
        let callee = self.callee(site);
        let object = self.named_member(callee).map_or(callee, |it| it.0);
        let user = self.user_of(expression).1.map(|it| self.kind(it));
        self.global(object).is_empty() && !matches!(user, Some(ExprKind::Await(_)))
    }
}

fn merge(waits: &mut Vec<Wait>) {
    waits.shared_sort_unstable_by_key(|it| (it.scope, it.range.start));
    waits.dedup_by(|later, earlier| {
        let overlaps = later.scope == earlier.scope && later.range.start <= earlier.range.end;
        if overlaps {
            earlier.range.end = earlier.range.end.max(later.range.end);
        }
        overlaps
    });
}

impl Outline {
    /// For each block with a handler, the end of the first call that may lead there at no cost.
    fn find_first_calls(&self, tree: &Tree<'_, '_>) -> FirstJumps {
        let mut first_calls = FirstJumps::default();
        if !(self.regions.iter()).any(|it| it.kind == RegionKind::Handler) {
            return first_calls;
        }
        for call in tree.expressions().filter(|&it| tree.may_throw_in_place(it)) {
            let Range { start, end } = tree.range(call);
            let region = self
                .innermost_at(start)
                .map(|it| &self.regions[it as usize]);
            if region.is_some_and(|it| it.is_in_try_block)
                && let Some(block) = tree.block_that_catches(Node::Expr(call))
            {
                let first = first_calls.entry(block).or_insert(end);
                *first = end.min(*first);
            }
        }
        first_calls
    }

    pub(super) fn add_waits(&mut self, tree: &Tree<'_, '_>, links: &Links<'_>) {
        let hir = tree.hir;
        let is_jump = |&it: &StmtId| match hir[it].kind {
            StmtKind::Break(_) | StmtKind::Continue(_) | StmtKind::Return(_) => true,
            StmtKind::Throw(_) => tree.block_that_catches(Node::Stmt(it)).is_some(),
            _ => false,
        };
        let mut jumps: Vec<StmtId> = tree.statements().filter(is_jump).collect();
        sort_by_offset(&mut jumps, |&it| hir[it].loc.end);
        let mut first_jumps = FirstJumps::default();
        for &jump in &jumps {
            let may_leave_block = match hir[jump].kind {
                StmtKind::Break(label) => label.is_some(),
                kind => matches!(kind, StmtKind::Throw(_)),
            };
            if may_leave_block && let Some(target) = tree.target_of_jump(jump) {
                first_jumps.entry(target).or_insert(hir[jump].loc.end);
            }
        }

        let first_calls = self.find_first_calls(tree);

        let mut waits = Vec::new();
        for expression in tree.expressions().filter(|&it| tree.waits_at(it)) {
            let (at, node, first) = (hir[expression].pos, Node::Expr(expression), waits.len());
            let mut range = tree.range_that_reaches(node, &first_jumps);
            let scope = self.scope_of(at);
            if let Some(Scope(index)) = scope {
                range.start = range.start.max(self.regions[index as usize].range.start);
            }
            let function_around = |at| (self.scopes_around(at)).find(|it| it.1 != RegionKind::Loop);
            let function = function_around(at);
            let passes_by = |jump: StmtId| match tree.target_of_jump(jump) {
                Some(target) => tree.range_of_node(target).contains(&at),
                None => function_around(hir[jump].start) == function,
            };
            let before = &jumps[..jumps.partition_point(|&it| hir[it].loc.end <= at)];
            let inside = (before.iter().rev()).take_while(|&&it| hir[it].start >= range.start);
            let mut inside = inside.enumerate();
            let jump = inside.find(|&(index, &it)| index == MAX_JUMPS_LOOKED_AT || passes_by(it));
            let jump = jump.map(|it| *it.1);
            range.start = jump.map_or(range.start, |it| hir[it].loc.end);
            if jump.is_some() || !first_calls.is_empty() {
                let (holes, end) = (tree.clauses_behind(node, jump, &first_calls), range.end);
                for hole in holes.take_while(|it| it.end <= end) {
                    let range = replace(&mut range.start, hole.end)..hole.start;
                    waits.push(Wait { scope, range });
                }
            }
            waits.push(Wait { scope, range });
            if let Some(name) = tree.name_to_check(expression, links) {
                (self.waits_by_name).extend(waits.drain(first..).map(|it| (name, it)));
            }
        }
        for statement in tree.statements() {
            let range = match hir[statement].kind {
                StmtKind::ForOf { is_await: true, .. } => tree.range_of_node(Node::Stmt(statement)),
                StmtKind::Try { block, handler, .. }
                    if handler.is_some() && !first_jumps.contains_key(&Node::Stmt(block)) =>
                {
                    let clause = hir[block].loc.end..hir[handler].loc.end;
                    if first_calls.contains_key(&Node::Stmt(block)) {
                        if let Some(region) = self.innermost_at(clause.start) {
                            self.regions[region as usize].follows_failed_call = true;
                        }
                        continue;
                    }
                    clause
                }
                _ => continue,
            };
            let scope = self.scope_of(range.start);
            waits.push(Wait { scope, range });
        }
        merge(&mut waits);
        self.waits = waits;
        self.names_of_functions_that_do_not_block =
            tree.find_names_of_functions_that_do_not_block(links);
    }

    pub(super) fn add_waits_by_name(&mut self, misleading_names: &FxHashSet<Atom>) {
        if !self.waits_by_name.is_empty() {
            let waits = take(&mut self.waits_by_name).into_iter();
            let waits = waits.filter(|it| !misleading_names.contains(&it.0));
            self.waits.extend(waits.map(|it| it.1));
            merge(&mut self.waits);
        }
    }

    pub(in crate::report) fn is_beside_wait(&self, offset: u32) -> bool {
        (self.places_that_run(offset)).any(|it| self.has_wait_around(it))
    }

    fn has_wait_around(&self, offset: u32) -> bool {
        let scope = self.scope_of(offset);
        let before =
            (self.waits).partition_point(|it| (it.scope, it.range.start) <= (scope, offset));
        (self.waits[..before].last())
            .is_some_and(|it| it.scope == scope && it.range.contains(&offset))
    }
}
