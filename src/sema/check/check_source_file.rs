//! `checkSourceFile`: checks a file's statements from top to bottom, each with everything nested in
//! it, then the nodes deferred along the way (`checkDeferredNodes`).
//!
//! Each function here is named after the checker.go function it ports. It visits the same nodes in
//! the same order and returns at the same points. So every query is first made at the point where
//! TypeScript makes it, and a result that depends on what's in progress comes out the same.

use super::errors_operators::{
    check_grammar_rest_element, check_instance_of_expression, check_satisfies,
    check_tagged_template, check_template_spans, check_yield_result,
};
use super::errors_type_nodes::rest_element_type_node;
use super::shape::ThisAssignmentDeclaration;
use super::sink::MAX_SERIALIZATION_LEVEL;
use super::*;
use crate::bind::{Decl, FnOwner, Parent, PatParent};
use crate::check::errors_signatures::TypeParameterOwner;
use crate::util::SharedSort;
use smallvec::SmallVec;

/// How much native stack a checker may use, measured from `Checker::begin_stack_budget`. It's the
/// same constant on every thread and platform, in the product and in the test harness, because the
/// point where a task runs out of stack has to be a function of the program. The smallest pool
/// thread stack is 4 MB (`DEFAULT_THREAD_STACK_SIZE`: Linux with glibc or musl, macOS).
/// `StackCheck` reserves up to 512 KB of that (under a sanitizer), and the pool's and the driver's
/// frames come out of it too.
const TASK_STACK: usize = 3 << 20;

/// The same on a thread with `bun_sema_driver::WORKER_STACK_SIZE`, which the product checks on. What recurses between two
/// looks at the stack has the rest.
const TASK_STACK_OF_WORKER: usize = 24 << 20;

/// The same on a thread with one of `bun_sema_driver::LAST_ROUND_STACK_SIZES`, for the files that need more.
const TASK_STACK_OF_LAST_ROUND: usize = 252 << 20;
/// `stack_limit_of_rings` there. In a ring of calls with functions as arguments, TypeScript goes around many times.
const RING_STACK_OF_LAST_ROUND: usize = 1020 << 20;
const WORKER_STACK_LEFT_OVER: usize = 4 << 20;

/// One of the two entries of a class expression in `Checker::deferred_nodes`.
#[derive(Copy, Clone, PartialEq, Eq)]
pub(super) enum ClassEntry {
    TypeParameters,
    Members,
}

impl<'s> Checker<'_, 's> {
    /// Call this before `begin_stack_budget`. A ring that starts over holds more memory than one that's given up.
    pub fn set_has_little_memory(&mut self, has_little_memory: bool) {
        self.has_little_memory = has_little_memory;
    }

    /// Call this before the checker is used. See `TASK_STACK`.
    pub fn begin_stack_budget(&mut self) {
        let left = bun_core::StackCheck::init().remaining();
        assert!(
            left >= TASK_STACK,
            "the thread has too little stack for a task"
        );
        self.stack_base = stack_pointer();
        let has = |limit: &usize| left >= limit + WORKER_STACK_LEFT_OVER;
        let mut limits = [TASK_STACK_OF_LAST_ROUND, TASK_STACK_OF_WORKER].into_iter();
        self.stack_limit = limits.find(has).unwrap_or(TASK_STACK);
        let has_stack_of_rings = self.has_stack_of_last_round() && has(&RING_STACK_OF_LAST_ROUND);
        self.most_stack_of_rings = match has_stack_of_rings {
            true => RING_STACK_OF_LAST_ROUND,
            false => self.stack_limit,
        };
        self.begin_stack_of_file();
        self.has_stack_for_questions =
            self.stack_limit != TASK_STACK && has(&(2 * self.most_stack_of_rings));
    }

    pub(super) fn has_stack_of_last_round(&self) -> bool {
        self.stack_limit == TASK_STACK_OF_LAST_ROUND
    }

    /// Call this before `check_file`. `round` counts from 0, and no other task of the round has `index`. Without this
    /// call the checker shares nothing, and its writes are dropped with it.
    pub fn begin_task(&mut self, round: u32, index: u32) {
        self.task.begin(round, index);
        self.task.own.set_sharing(Sharing::Publishes);
        self.file_with_known_order =
            (self.p.only_checked_file).filter(|_| !self.p.types.has_numbered_bound_types());

        self.order_dependent.clear();
        self.unions_awaited.clear();
        self.encounters.clear();
        self.clones_created.clear();
        self.exporting_modules_built = None;
        self.nodes_deferred_in_earlier_files.clear();
        self.has_uncommitted_measurement_cycle = false;
        self.variances_awaiting_commit.get_mut().clear();
        self.fixed_length_asked_last = None;
        self.refused_instantiations_tried.clear();
        self.return_types_assigned_within.clear();
        self.literal_members_assigned_within.clear();
        self.cached_in_cycles.clear();
        self.checked_for_predicates.clear();
        self.provisional_aliases.clear();
        self.signature_return_types_assigned_within.clear();
    }

    /// The types made from `PrivateBodies` are freed with the task. Call this after `begin_task`, and only if nothing but
    /// `check_file` asks about the nodes of any file, in any task. A second copy of such a type would be a different type.
    pub fn keep_bodies_private(&mut self) {
        self.keeps_bodies_private = true;
    }

    /// Call after `check_file`. Returns true if the native stack ran out in that file, and resets
    /// the flag, because a task checks several files.
    pub fn take_ran_out_of_stack(&mut self) -> bool {
        self.ran_out_of_stack.replace(false)
    }

    /// Call after `check_file`. Returns true if a query in that file is so deep that the task was discarded, and resets the
    /// flag.
    pub fn take_needs_stack_of_last_round(&mut self) -> bool {
        self.needs_stack_of_last_round.replace(false)
    }

    /// `checkSourceFile`
    pub(super) fn check_source_file(&mut self, file: FileId) {
        self.deferred_nodes.clear();
        self.deferred_type_parameters.clear();
        self.is_deferred_node.clear();
        self.renamed_binding_elements_in_types.clear();
        self.unvisited_exprs.clear();
        self.import_types_with_arguments.clear();
        self.names_resolved_on_demand.clear();
        self.unvisited_type_nodes.clear();
        self.unvisited_initializers.clear();
        let hir = self.hir(file);
        // `parseDeclaration`, `parseClassElement`: outside a declaration file only a `declare`
        // sets `NodeFlagsAmbient`.
        let mut modifiers = hir.modifiers.iter();
        self.has_ambient_context = hir.kind == FileKind::Declaration
            || modifiers.any(|modifier| modifier.kind.flag() == Flags::AMBIENT);
        self.reparsed_for_await = None;
        // The kinds that `type_of_expr_uncached` defers. Sorted by position, because a single
        // evaluation reaches them in that order.
        let index = self.exprs_by_kind(file);
        let tags = [
            ExprTag::Fn,
            ExprTag::Class,
            ExprTag::Jsx,
            ExprTag::Unary,
            ExprTag::As,
        ];
        let mut earlier: Vec<ExprId> = (tags.iter())
            .flat_map(|&tag| index.of(tag).iter().copied())
            .filter(|&e| (self.p.deferred_nodes.get(&self.task, &(file, e))).is_some())
            .collect();
        let found = self.nodes_of_later_visits_found_earlier(file);
        if !found.is_empty() {
            let known: crate::util::FxHashSet<ExprId> = earlier.iter().copied().collect();
            earlier.extend(found.into_iter().filter(|e| !known.contains(e)));
        }
        earlier.shared_sort_unstable_by_key(|&e| hir[e].pos);
        #[cfg(feature = "baselines")]
        earlier.splice(
            ..0,
            self.questions
                .deferred_nodes
                .remove(&file)
                .unwrap_or_default(),
        );
        for e in earlier {
            self.check_node_deferred(file, e);
        }
        self.check_source_elements(file, self.hir(file).body);
        self.check_deferred_nodes(file);
        self.check_merged_symbols(file);
        self.check_exprs_visited_by_queries(file);
        self.reported_unreachable_nodes.clear();
    }

    /// Runs `checkSourceFile` on the task's file and discards its diagnostics. For a file that `check_file` skips
    /// because it reports no semantic errors (`// @ts-nocheck`, JavaScript without `checkJs`), when lint rules are
    /// about to request its types out of source order. A diagnostic that belongs to a query stays with that query's
    /// entry.
    pub(super) fn check_source_file_silently(&mut self, file: FileId) {
        let (reported, logged) = (self.reported.len(), self.task.diagnostics.len());
        self.is_type_checked = false;
        self.save_deferred_diagnostics = true;
        self.check_source_file(file);
        self.call_deferred_diagnostics(logged);
        self.is_type_checked = true;
        self.reported.truncate(reported);
        let since = self.task.diagnostics.split_off(logged).into_iter();
        (self.task.diagnostics).extend(since.filter(|(owner, _)| owner.is_some()));
        self.never_checked.get_mut().clear();
    }

    /// Processes `unvisited_exprs`. A query that computes a type from one of them checks all of it
    /// (`checkDeclarationInitializer`, `checkComputedPropertyName`). Any that no query has reached
    /// by the end of `checkSourceFile` is never checked.
    fn check_exprs_visited_by_queries(&mut self, file: FileId) {
        if !self.unvisited_exprs.is_empty() || !self.hir(file).with_bodies.is_empty() {
            self.discard_task_unless_it_sees_earlier_visits(file);
            if self.task.was_discarded() {
                return;
            }
        }
        let mut unvisited = Vec::new();
        loop {
            // `onFailedToResolveSymbol` is part of the walk: `getSpellingSuggestionForName` resolves
            // the aliases among its candidates, and `getTargetOfAliasLikeExpression` checks.
            self.report_unresolved_identifiers();
            unvisited.append(&mut self.unvisited_exprs);
            let (visited, rest): (Vec<_>, Vec<_>) = unvisited.into_iter().partition(|&(_, e)| {
                self.cached_type_of_expr(file, e).is_some()
                    || self.is_passed_over(file, e)
                    || self.checked_with_contextual_type.contains(&(file, e))
                    || (self.p.deferred_nodes.get(&self.task, &(file, e))).is_some()
                    || self.is_initializer_visited(file, e)
            });
            unvisited = rest;
            if visited.is_empty() {
                break;
            }
            for (_, e) in visited {
                self.check_expression(file, e);
            }
            self.check_deferred_nodes(file);
        }
        // The check of an earlier file may still visit one.
        if unvisited
            .iter()
            .any(|it| self.unvisited_initializers.contains(&it.1))
        {
            self.discard_task_unless_first();
        }
        for (start, e) in unvisited {
            let range = (start, self.end_of_expr(file, e));
            self.never_check_unless_visited_by_query(file, self.hir(file).node(e), range);
        }
        self.never_check_with_bodies(file);
        self.never_check_specifier_expressions(file);
        let never_checked = self.never_checked.borrow().len();
        // The check of the type arguments of a type query adds to the list.
        while let Some(node) = self.import_types_with_arguments.pop() {
            self.never_check_deferred_types(file, self.hir(file).node(node));
        }
        self.check_deferred_nodes(file);
        self.never_check_unvisited_arguments_of_import_types(file);
        self.check_names_resolved_on_demand(never_checked);
        let ranges = self.never_checked.borrow();
        let (known, left) = ranges.split_at(never_checked);
        // Only printing resolves what `never_check_unresolved_arguments_of_import_types` has listed. That marks names as used.
        let is_known = |it: &(u32, u32)| known.iter().any(|all| all.0 <= it.0 && it.1 <= all.1);
        if !left.is_empty() && (self.reports_unused() || !left.iter().all(is_known)) {
            // The check of an earlier file that refers to this one may still resolve what's left.
            (self.task).wait_for_earlier_files(self.files().module(file).is_closed());
        }
    }

    /// True if a query of a task of this file or an earlier one has computed the type of a parameter from its initializer `e`.
    /// The function has no body. The entry of a later file's task may have come first.
    fn is_initializer_visited(&self, file: FileId, e: ExprId) -> bool {
        if !self.unvisited_initializers.contains(&e) {
            return false;
        }
        let rank = self.files().rank_of_file(file);
        let ranks = self.p.ranks_of_bodiless_initializers.lock();
        ranks.get(&(file, e)).is_some_and(|&first| first <= rank)
    }

    /// See `is_initializer_visited`.
    pub(super) fn note_initializer_visited(&mut self, file: FileId, p: ParamId) {
        let func = self.bound(file).param_fn[p.idx()];
        if func.is_some()
            && !has_body(&self.hir(file)[func])
            && let Some(visited) = self.task.file
        {
            let rank = self.files().rank_of_file(visited);
            let mut ranks = self.p.ranks_of_bodiless_initializers.lock();
            let known = ranks
                .entry((file, self.hir(file)[p].default))
                .or_insert(rank);
            *known = rank.min(*known);
        }
    }

    /// True if `pos` is in a range given to `never_check`.
    pub(super) fn is_never_checked(&self, pos: u32) -> bool {
        let never_checked = self.never_checked.borrow();
        never_checked
            .iter()
            .any(|&(from, to)| (from..to).contains(&pos))
            || self.is_in_left_out_function(pos)
            || self.is_in_dead_code(pos)
    }

    /// Records that `getTypeFromBindingElement` has checked `initializer`, in the parameter `root`.
    pub(super) fn note_checked_with_contextual_type(
        &mut self,
        file: FileId,
        root: ParamId,
        initializer: ExprId,
    ) {
        let func = self.bound(file).param_fn[root.idx()];
        if func.is_some() && !has_body(&self.hir(file)[func]) {
            self.checked_with_contextual_type.push((file, initializer));
        }
    }

    /// `checkSourceElements`
    fn check_source_elements(&mut self, file: FileId, statements: IdList<StmtId>) {
        for s in self.hir(file).ids(statements) {
            self.idle_between_statements();
            if self.task.was_discarded() {
                return;
            }
            self.check_source_element(file, s);
        }
    }

    /// `checkTruthinessExpression`
    fn check_truthiness_expression(&mut self, file: FileId, node: ExprId) {
        if node.is_some() {
            self.check_expression(file, node);
            let ty = self.type_of_expr(file, node);
            self.check_truthiness_of_type(file, node, ty);
        }
    }

    /// `checkNodeDeferred`. `links.deferredNodes` belongs to the node's file and is in call order,
    /// no matter which file was being checked at the time. So nodes evaluated on demand before
    /// their file's `checkSourceFile` come first. `Program::deferred_nodes` stores them until then.
    pub(super) fn check_node_deferred(&mut self, file: FileId, e: ExprId) {
        #[cfg(feature = "baselines")]
        if self.is_asked_before_check() {
            return self
                .questions
                .deferred_nodes
                .entry(file)
                .or_default()
                .push(e);
        }
        if self.task.file != Some(file) {
            self.check_node_of_another_file_deferred(file, e);
        } else if !self.is_type_checked && self.is_deferred_node.insert(e) {
            self.deferred_nodes.push_back(e);
        }
    }

    /// True if the function `e` is an argument of a call that fails, or in an object or array that is one.
    /// `inferTypeArguments` calls `checkNodeDeferred` for it under `CheckModeSkipContextSensitive`, before
    /// `getCandidateForOverloadFailure` does for the call, whose deferred check is the one that assigns types to the
    /// function's parameters.
    fn is_checked_before_failed_call(&mut self, file: FileId, e: ExprId, func: FnId) -> bool {
        let (hir, bound) = (self.hir(file), self.bound(file));
        // `isContextSensitive` looks for `e` in these.
        let mut argument = e;
        let (call, c) = loop {
            let Some(parent) = bound.parent_expr(argument) else {
                return false;
            };
            match hir[parent].kind {
                ExprKind::Call(c) | ExprKind::New(c) => break (parent, c),
                ExprKind::Object(_)
                | ExprKind::Array(_)
                | ExprKind::Cond { .. }
                | ExprKind::Binary {
                    op: BinOp::Or | BinOp::Nullish,
                    ..
                } => argument = parent,
                _ => return false,
            }
        };
        // With another number of arguments or type arguments, `resolveCall` doesn't check any of them.
        let is_of_arity = |code: u32| matches!(code, 2554..=2558 | 2575 | 2743);
        hir[c].callee != argument
            && (self.p.call_diagnostics.get_ref(&self.task, &(file, call)))
                .is_some_and(|reported| !reported.iter().any(|it| is_of_arity(it.code)))
            && self.is_context_sensitive(file, e)
            && self.context_checked_under_taint(file, func).is_none()
            && (self.p.context_checked.get(&self.task, &(file, func))).is_none()
    }

    /// In tsc, the check of a later file gets there after the check of `file`. The order of the deferred nodes decides where
    /// a cycle is entered.
    #[inline(never)]
    fn check_node_of_another_file_deferred(&mut self, file: FileId, e: ExprId) {
        let files = self.files();
        let rank = files.rank_of_file(file);
        if (self.task.file).is_none_or(|visited| files.rank_of_file(visited) < rank) {
            (self.p.deferred_nodes).insert(&self.task, (file, e), (), Stored::new());
        } else if !self.is_checked_for_good(file) {
            self.nodes_deferred_in_earlier_files.insert((file, e));
        }
    }

    /// `checkNodeDeferred(node)` at the end of `checkTypeParameter`, for the type parameters
    /// `params` of the class expression `e`. It comes before whatever the heritage clauses defer,
    /// and before the class. Only `in` and `out` have a deferred check. A class that another file's
    /// check has deferred has one entry.
    fn check_type_parameters_node_deferred(
        &mut self,
        file: FileId,
        e: ExprId,
        params: Span<TypeParamId>,
    ) {
        let hir = self.hir(file);
        if self.task.file == Some(file)
            && !self.is_type_checked
            && !self.is_deferred_node.contains(&e)
            && !self.deferred_type_parameters.iter().any(|it| it.0 == e)
            && (params.iter()).any(|tp| hir[tp].flags.intersects(Flags::IN | Flags::OUT))
        {
            self.deferred_type_parameters
                .push((e, ClassEntry::TypeParameters));
            self.deferred_nodes.push_back(e);
        }
    }

    /// `checkDeferredNodes`: nodes deferred in the meantime are appended to the queue.
    fn check_deferred_nodes(&mut self, file: FileId) {
        while let Some(e) = self.deferred_nodes.pop_front() {
            self.idle_between_statements();
            if self.task.was_discarded() {
                return;
            }
            let saved = self.enter_source_element(CurrentNode::Expr(file, e));
            self.check_deferred_node(file, e);
            self.current_source_element = saved;
        }
    }

    /// `checkSourceElement`: `c.currentNode = node`, `c.instantiationCount = 0`. Returns
    /// `saveCurrentNode`.
    #[inline]
    pub(super) fn enter_source_element(&mut self, node: CurrentNode) -> Option<CurrentNode> {
        self.reset_instantiation_count();
        self.current_source_element.replace(node)
    }

    /// `checkDeferredNode`
    fn check_deferred_node(&mut self, file: FileId, e: ExprId) {
        let hir = self.hir(file);
        match hir[e].kind {
            ExprKind::Fn(func) if self.is_left_out(file, func) => {}
            // `checkFunctionExpressionOrObjectLiteralMethodDeferred`, `checkAccessorDeclaration`
            ExprKind::Fn(func) => {
                let outer = self.function_without_parameter_types;
                if self.is_checked_before_failed_call(file, e, func) {
                    self.function_without_parameter_types = Some((file, func));
                }
                if matches!(hir[func].kind, FnKind::Getter | FnKind::Setter) {
                    if !self.check_grammar_function_like_declaration(file, func)
                        && !self.check_grammar_accessor(file, func)
                        && let Parent::Prop(p) = self.bound(file).parent_of_expr(e)
                    {
                        self.check_grammar_computed_property_name(file, hir[p].key);
                    }
                    self.check_signature_declaration(file, func);
                    if let Parent::Prop(p) = self.bound(file).parent_of_expr(e)
                        && !hir.prop_modifiers(p).is_empty()
                    {
                        self.check_accessor_pair(file, Decl::Property(p));
                    }
                }
                self.check_getter_returns_a_value(file, func);
                if matches!(hir[func].kind, FnKind::Getter | FnKind::Setter) {
                    // `checkAccessorDeclaration`: `getTypeOfAccessors` of the symbol, whose getter comes first.
                    if let Parent::Prop(p) = self.bound(file).parent_of_expr(e) {
                        let getter = match hir[p].kind {
                            PropKind::Setter => self.accessor_of_literal(file, p, PropKind::Getter),
                            _ => None,
                        };
                        self.type_of_literal_prop(file, getter.unwrap_or(p));
                    }
                } else if hir[func].ret.is_none() {
                    if matches!(hir[func].body, FnBody::Block(_)) {
                        self.check_calls_in_comma_expressions(file, func);
                    }
                    self.return_type_of_fn(file, func);
                }
                self.check_all_code_paths_in_non_void_function_return_or_throw(file, func);
                self.check_function_body(file, func);
                self.function_without_parameter_types = outer;
            }
            // `checkTypeParameterDeferred`, `checkClassExpressionDeferred`
            ExprKind::Class(class) => {
                // `None` means the class has a single entry that covers both.
                let mut entries = self.deferred_type_parameters.iter_mut();
                let entry = (entries.find(|it| it.0 == e))
                    .map(|it| std::mem::replace(&mut it.1, ClassEntry::Members));
                if entry != Some(ClassEntry::Members) {
                    let symbol = self.bound(file).class_symbol[class.idx()];
                    self.check_type_parameters_deferred(
                        file,
                        symbol,
                        hir[class].type_params,
                        TypeParameterOwner::ClassOrInterface,
                    );
                }
                if entry != Some(ClassEntry::TypeParameters) {
                    // `checkClassLikeDeclaration` begins with it. Here no query is in progress.
                    if !hir[class].modifiers.is_empty() {
                        self.check_grammar_class_like_declaration(file, class);
                    }
                    self.check_members(file, hir[class].members);
                    self.check_constructor_declared_properties(file, class);
                }
            }
            ExprKind::Jsx(jsx) => self.check_jsx_element_deferred(file, jsx),
            ExprKind::As { expr, ty } => self.check_assertion_deferred(file, e, expr, ty),
            // `checkVoidExpression`
            ExprKind::Unary { operand, .. } => self.check_expression(file, operand),
            // `resolveUntypedCall`
            ExprKind::Call(c) | ExprKind::New(c) | ExprKind::TaggedTemplate(c) => {
                for x in hir.ids(hir[c].args) {
                    self.check_expression(file, x);
                }
                // `checkExpression(node.Template)`
                if matches!(hir[e].kind, ExprKind::TaggedTemplate(_)) {
                    check_template_spans(self, file, hir[c].args);
                }
            }
            _ => {}
        }
    }

    /// `checkBlock` of an `IsFunctionOrModuleBlock`
    fn check_function_or_module_block(&mut self, file: FileId, statements: IdList<StmtId>) {
        let save_flow_analysis_disabled = self.flow_analysis_disabled.len();
        self.check_source_elements(file, statements);
        self.flow_analysis_disabled
            .truncate(save_flow_analysis_disabled);
    }

    /// `checkSourceElement(node.Body())`, `checkExpressionCached(node.Body())`
    fn check_function_body(&mut self, file: FileId, func: FnId) {
        if self.is_left_out(file, func) {
            return;
        }
        let function = &self.hir(file)[func];
        // `checkBlock`
        if matches!(function.body, FnBody::Block(_)) {
            self.check_grammar_function_body_in_ambient_context(file, func);
        }
        match function.body {
            // A static block isn't function-like.
            FnBody::Block(list) if function.kind == FnKind::StaticBlock => {
                self.check_source_elements(file, list);
            }
            FnBody::Block(list) => self.check_function_or_module_block(file, list),
            FnBody::Expr(e) => {
                self.check_expression_after_cached(file, e);
                self.check_returned_body(file, func, e);
            }
            FnBody::None => {}
        }
    }

    /// `checkConstructorDeclaredProperties`
    fn check_constructor_declared_properties(&mut self, file: FileId, class: ClassId) {
        if !self.hir(file).is_js() {
            return;
        }
        let class_type = self.declared_type(self.class_sym(file, class));
        for property in self.properties_of_type(class_type) {
            let PropSource::Symbol(symbol) = property.source else {
                continue;
            };
            if symbol.file != file || !self.is_declared_by_assignment(symbol) {
                continue;
            }
            let declarations = self.declarations_of_property(symbol);
            if let ThisAssignmentDeclaration::Constructor(constructor) =
                self.is_constructor_declared_this_property(file, &declarations)
                && self.class_of_member_fn(file, constructor) == Some(class)
            {
                self.type_of_prop(property, MapperId::IDENTITY);
            }
        }
    }

    /// `checkDecorators`
    fn check_decorators(
        &mut self,
        file: FileId,
        owner: DecoratorOwner,
        modifiers: Span<ModifierId>,
    ) {
        for modifier in self.hir(file).modifier_list(modifiers) {
            if let ModifierKind::Decorator(e) = modifier.kind {
                self.check_decorator_if_allowed(file, owner, e);
            }
        }
    }

    /// `checkDecorators` returns before it checks the decorators of a node that can't be decorated.
    fn check_decorator_if_allowed(&mut self, file: FileId, owner: DecoratorOwner, e: ExprId) {
        if self.bound(file).rejected_decorators.contains(&e) {
            self.never_check(file, self.start_of(file, e), self.end_of_expr(file, e));
        } else {
            self.check_decorator(file, owner, e);
        }
    }

    /// `checkTypeParameters`: 2300 2706.
    fn check_type_parameters(&mut self, file: FileId, type_params: Span<TypeParamId>) {
        let (hir, bound) = (self.hir(file), self.bound(file));
        let symbols = &bound.type_param_symbol;
        let mut seen_default = false;
        for (index, tp) in type_params.iter().enumerate() {
            self.check_type_parameter(file, tp);
            if hir[tp].default.is_some() {
                seen_default = true;
                self.check_type_parameters_not_referenced(
                    file,
                    hir[tp].default,
                    type_params,
                    index,
                );
            } else if seen_default {
                let at = (file, hir[tp].start, self.end_of_type_param(file, tp));
                self.error_at(at, 2706, &[]);
            }
            let symbol = symbols[tp.idx()];
            let mut earlier = type_params.iter().take(index);
            if symbol.is_some()
                && bound.symbol(symbol).decls.len() > 1
                && earlier.any(|it| symbols[it.idx()] == symbol)
            {
                self.report_on_declaration_name(file, Decl::TypeParam(tp), 2300);
            }
        }
    }

    /// `checkTypeParametersNotReferenced`: 2744, for the nodes in the default `root` of the type
    /// parameter at `index`.
    fn check_type_parameters_not_referenced(
        &mut self,
        file: FileId,
        root: TypeNodeId,
        type_params: Span<TypeParamId>,
        index: usize,
    ) {
        fn visit(hir: &File, node: Node, references: &mut SmallVec<[TypeNodeId; 8]>) {
            if let NodeData::Type(t) = hir.data(node)
                && matches!(hir[t].kind, TypeNodeKind::Ref { name, .. } if name.len() == 1)
            {
                references.push(t);
            }
            hir.for_each_child(node, &mut |child| {
                visit(hir, child, references);
                false
            });
        }
        let hir = self.hir(file);
        let mut references = SmallVec::new();
        visit(hir, hir.node(root), &mut references);
        for node in references {
            // `getTypeFromTypeReference`, which comes before `getConditionalFlowTypeOfType`.
            let t = self.type_from_node(file, node);
            let t = match *self.data(t) {
                TypeData::Substitution { base, .. } => base,
                _ => t,
            };
            // A distributed type parameter has the symbol of the type parameter.
            let t = self.types().non_distributed(t);
            let Some(referenced) = type_params.iter().find(|&p| self.type_param(file, p) == t)
            else {
                continue;
            };
            // Type parameters with the same name share a symbol.
            let symbols = &self.bound(file).type_param_symbol;
            let symbol = symbols[referenced.idx()];
            if (type_params.iter().skip(index))
                .any(|p| p == referenced || symbol.is_some() && symbols[p.idx()] == symbol)
            {
                self.error(file, node, 2744, &[]);
            }
        }
    }

    /// `checkTypeParameter`
    fn check_type_parameter(&mut self, file: FileId, tp: TypeParamId) {
        let decl = &self.hir(file)[tp];
        if !decl.modifiers.is_empty() {
            self.check_grammar_modifiers(file, tp);
        }
        self.check_type_node(file, decl.constraint);
        self.check_type_node(file, decl.default);
        let ty = self.type_param(file, tp);
        self.base_constraint(ty);
        self.check_type_parameter_default(file, tp, ty);
        self.check_type_name_is_reserved(file, tp, decl.name, 2368);
    }

    /// `checkSignatureDeclaration`
    fn check_signature_declaration(&mut self, file: FileId, func: FnId) {
        if self.is_left_out(file, func) {
            return;
        }
        let hir = self.hir(file);
        if matches!(
            hir[func].kind,
            FnKind::FunctionType
                | FnKind::Decl
                | FnKind::ConstructorType
                | FnKind::CallSignature
                | FnKind::Constructor
                | FnKind::ConstructSignature
        ) {
            self.check_grammar_function_like_declaration(file, func);
        }
        self.check_type_parameters(file, hir[func].type_params);
        let saved = self.current_source_element;
        if hir[func].this_param.is_some() {
            self.enter_source_element(CurrentNode::Node(file, hir.node(hir[func].this_param)));
            self.check_parameter(file, func, hir[func].this_param);
            self.type_of_this_parameter(file, func);
        }
        for p in hir[func].params.iter() {
            self.enter_source_element(CurrentNode::Node(file, hir.node(p)));
            self.check_parameter(file, func, p);
        }
        self.current_source_element = saved;
        self.check_signature_implicitly_any(file, func);
        self.check_type_node(file, hir[func].ret);
        self.check_generator_return_type(file, func);
        self.check_async_function_return_type(file, func);
        self.check_generator_return_annotation(file, func);
        self.check_full_signature(file, func);
    }

    /// `checkParameter`
    fn check_parameter(&mut self, file: FileId, func: FnId, p: ParamId) {
        let hir = self.hir(file);
        let (node, kind) = (&hir[p], hir[func].kind);
        if !hir.param_modifiers(p).is_empty() {
            self.check_grammar_modifiers(file, p);
        }
        for modifier in hir.modifier_list(hir.param_modifiers(p)) {
            if let ModifierKind::Decorator(decorator) = modifier.kind {
                self.check_decorator_if_allowed(file, DecoratorOwner::Param(p), decorator);
            }
        }
        self.check_type_node(file, node.ty);
        let name = match hir[node.pat].kind {
            PatKind::Ident(name) => name,
            _ => Atom::NONE,
        };
        // `NodeIsPresent(fn.Body())`: present in the source, whether or not it is stored.
        let has_body = has_body(&hir[func]);
        let is_pattern = matches!(hir[node.pat].kind, PatKind::Object(_) | PatKind::Array(_));
        if p != hir[func].this_param {
            // `checkExpressionCached(initializer)`: a loop that's being analyzed is hidden from it.
            let check = |c: &mut Self| {
                let (exits, _) =
                    c.check_name_and_initializer(file, node.pat, node.default, !has_body);
                if !exits {
                    c.check_parameter_initializer(file, p);
                }
                exits
            };
            let exits = match self.flow_loops.is_empty() {
                true => check(self),
                false => self.outside_flow_loops(check),
            };
            if exits {
                self.error(file, p, 2371, &[]);
            }
        }
        if node.flags.contains(Flags::PARAMETER_PROPERTY) {
            if self.should_check_erasable_syntax(file) {
                self.error(file, p, 1294, &[]);
            }
            if !(kind == FnKind::Constructor && has_body) {
                self.error(file, p, 2369, &[]);
            }
            if kind == FnKind::Constructor && name == known::constructor {
                self.error(file, node.pat, 2398, &[]);
            }
        }
        // `fn.Body() != nil`, which holds for a block whose `{` is missing.
        if node.default.is_none()
            && node.flags.contains(Flags::OPTIONAL)
            && is_pattern
            && (has_body || hir[func].flags.contains(Flags::MISSING_BODY))
        {
            self.error(file, p, 2463, &[]);
        }
        if name == known::this && p != hir[func].this_param {
            self.error(file, p, 2680, &[Arg::Atom(name)]);
        }
        if name == known::this && !node.flags.contains(Flags::REPARSED) {
            match kind {
                FnKind::Constructor | FnKind::ConstructSignature | FnKind::ConstructorType => {
                    self.error(file, p, 2681, &[]);
                }
                FnKind::Arrow => {
                    self.error(file, p, 2730, &[]);
                }
                FnKind::Getter | FnKind::Setter => {
                    self.error(file, p, 2784, &[]);
                }
                _ => {}
            }
        }
        if node.flags.contains(Flags::REST) && !is_pattern {
            self.check_rest_parameter_type(file, func, p);
        }
    }

    /// True if `assignParameterType` adds `undefined` for the `?` of `func`'s parameter `p`. It
    /// only assigns the parameters of a context sensitive function expression or method.
    pub(super) fn is_optional_in_assign_parameter_type(
        &self,
        file: FileId,
        func: FnId,
        p: ParamId,
    ) -> bool {
        let (hir, bound) = (self.hir(file), self.bound(file));
        let (param, f) = (&hir[p], &hir[func]);
        param.flags.contains(Flags::OPTIONAL)
            && param.ty.is_none()
            && param.default.is_none()
            && f.type_params.is_empty()
            && matches!(f.kind, FnKind::Expr | FnKind::Arrow | FnKind::Method)
            && matches!(bound.fns[func.idx()].owner, FnOwner::Expr(_))
    }

    /// The end of `checkParameter`: 2370.
    pub(super) fn check_rest_parameter_type(&mut self, file: FileId, func: FnId, p: ParamId) {
        let mut ty = self.type_of_param(file, p);
        // `assignParameterType`: by the time it's checked, a parameter of a context sensitive
        // function expression already has the `undefined` for its `?`.
        if self.is_optional_in_assign_parameter_type(file, func, p) {
            ty = self.optional(ty);
        }
        let ty = self.reduced(ty);
        let list = self.readonly_array_of(TypeId::ANY);
        if !self.is_assignable(ty, list) {
            self.error(file, p, 2370, &[]);
        }
    }

    /// `shouldCheckErasableSyntax`
    fn should_check_erasable_syntax(&self, file: FileId) -> bool {
        self.module_options(file).erasable_syntax_only && !self.hir(file).is_js()
    }

    /// From `checkAssertion`, for `<T>operand`: reports 7059 in a `.mts` or `.cts` file, and 1294 from the `<` up to
    /// `node.Expression().Pos()`.
    fn check_type_assertion_syntax(&mut self, file: FileId, e: ExprId, operand: ExprId) {
        let hir = self.hir(file);
        let start = self.start_inside_parentheses(file, e);
        let operand_start = self.start_of(file, operand);
        if start >= operand_start {
            return;
        }
        let path = self.files().module(file).file_name();
        if path.ends_with(b".mts") || path.ends_with(b".cts") {
            let end = self.end_inside_parentheses(file, e);
            self.grammar_error_at((file, start, end), 7059, &[]);
        }
        if self.should_check_erasable_syntax(file) {
            let end = skip_trivia_back(&hir.text, operand_start as usize) as u32;
            self.error_at((file, start, end), 1294, &[]);
        }
    }

    /// `checkFunctionOrMethodDeclaration`: the body isn't deferred.
    fn check_function_or_method_declaration(&mut self, file: FileId, func: FnId) {
        if func.is_none() || self.is_left_out(file, func) {
            return;
        }
        let hir = self.hir(file);
        self.check_signature_declaration(file, func);
        self.check_function_or_constructor_symbols_of(file, Decl::Fn(func));
        self.check_function_body(file, func);
        self.check_all_code_paths_in_non_void_function_return_or_throw(file, func);
        if hir[func].ret.is_none()
            && hir[func].flags.contains(Flags::GENERATOR)
            && !matches!(hir[func].body, FnBody::None)
        {
            self.return_type_of_fn(file, func);
        }
    }

    /// The part of `checkVariableLikeDeclaration` from `node.Name()` to the initializer, for a
    /// parameter or a binding element. `is_bodiless` means the declaration belongs to a parameter
    /// of a function without a body. Returns true where tsgo reports TS2371 and returns early. The
    /// caller reports it on its own node. Also returns the result of `check_binding_name`.
    fn check_name_and_initializer(
        &mut self,
        file: FileId,
        name: PatId,
        initializer: ExprId,
        is_bodiless: bool,
    ) -> (bool, Option<TypeId>) {
        let exits = is_bodiless && initializer.is_some();
        // Binding pattern elements are checked before the early return. An identifier's type is
        // resolved after it.
        let mut type_of_name = None;
        if !exits || !matches!(self.hir(file)[name].kind, PatKind::Ident(_)) {
            type_of_name = self.check_binding_name(file, name, is_bodiless);
        }
        if exits || self.is_binding_pattern_in_ambient_or_type_node(file, name) {
            self.leave_unvisited(file, initializer);
            if exits && self.is_walking(file) {
                self.unvisited_initializers.push(initializer);
            }
        } else {
            self.check_expression(file, initializer);
        }
        (exits, type_of_name)
    }

    /// `IsBindingPattern(name) && isInAmbientOrTypeNode(node)`, for `name`'s declaration `node`. If
    /// true, `checkVariableLikeDeclaration` returns before it validates the initializer.
    pub(super) fn is_binding_pattern_in_ambient_or_type_node(
        &self,
        file: FileId,
        name: PatId,
    ) -> bool {
        let hir = self.hir(file);
        name.is_some()
            && matches!(hir[name].kind, PatKind::Object(_) | PatKind::Array(_))
            && hir.is_in_ambient_or_type_node(hir.node(name))
    }

    /// Whether what a check finds in `file` goes on the lists of `check_source_file`. A query can check a type node of
    /// another file, which has its own walk.
    fn is_walking(&self, file: FileId) -> bool {
        self.task.file == Some(file) && !self.is_checking_in_flow_loop
    }

    /// Records that the check of `e`'s parent returns before it checks `e`.
    pub(super) fn leave_unvisited(&mut self, file: FileId, e: ExprId) {
        if e.is_some() && self.is_walking(file) {
            let start = self.start_of(file, e);
            self.unvisited_exprs.push((start, e));
        }
    }

    /// `checkVariableLikeDeclaration`, the part for `node.Name()`: a name, or the elements of a
    /// pattern (`checkBindingElement`). For a name, returns what `getTypeOfSymbol` returned.
    fn check_binding_name(
        &mut self,
        file: FileId,
        pat: PatId,
        is_bodiless: bool,
    ) -> Option<TypeId> {
        if pat.is_none() || self.is_stack_low() {
            return None;
        }
        let hir = self.hir(file);
        match hir[pat].kind {
            PatKind::Missing => {}
            PatKind::Ident(name) => {
                let cuts = self.interruptions();
                let ty = self.type_of_pat(file, pat);
                let is_complete = cuts == self.interruptions();
                self.report_on_circular_pat(file, pat);
                self.check_collisions_for_declaration_name(file, pat, name);
                return is_complete.then_some(ty);
            }
            PatKind::Object(props) => {
                self.check_empty_binding_pattern(file, pat);
                let saved = self.current_source_element;
                for (i, p) in props.iter().enumerate() {
                    self.enter_source_element(CurrentNode::Node(file, hir.node(p)));
                    if hir[p].is_rest && !has_parse_diagnostics(hir) {
                        let (is_last, is_named) =
                            (i + 1 == props.len(), hir[p].key != PropKey::None);
                        check_grammar_rest_element(
                            self,
                            file,
                            hir[p].value,
                            is_last,
                            is_named,
                            hir[p].default,
                        );
                    }
                    let (name, prop) = (hir[p].value, &hir[p]);
                    if let PropKey::Private(_) = prop.key {
                        let end = self.end_of_token_at(file, prop.key_pos);
                        self.grammar_error_at((file, prop.key_pos, end), 18064, &[]);
                    }
                    if is_bodiless && self.is_renamed_binding_element(file, p) {
                        if self.is_walking(file) {
                            self.renamed_binding_elements_in_types.push(p);
                            if let PropKey::Computed(key) = prop.key {
                                self.unvisited_exprs.push((prop.key_pos, key));
                            }
                        }
                        self.leave_unvisited(file, prop.default);
                        // `getTypeOfSymbol` comes before the early return, so the check itself
                        // reports what the type of the name finds, such as its implicit `any` (7031).
                        self.type_of_pat(file, name);
                        self.report_on_circular_pat(file, name);
                        continue;
                    }
                    if let PropKey::Computed(key) = prop.key {
                        self.check_computed_name(file, key);
                    }
                    self.check_binding_element_accessibility(file, pat, name);
                    // "For a commonjs `const x = require`, validate the alias and exit"
                    if matches!(hir[name].kind, PatKind::Ident(_))
                        && self.bound(file).required_by(hir, name).is_some()
                    {
                        continue;
                    }
                    let (exits, type_of_name) =
                        self.check_name_and_initializer(file, name, prop.default, is_bodiless);
                    if exits {
                        self.error(file, name, 2371, &[]);
                    }
                    self.check_binding_element_initializer(file, name, prop.default, type_of_name);
                }
                self.current_source_element = saved;
            }
            PatKind::Array(elems) => {
                self.check_empty_binding_pattern(file, pat);
                let saved = self.current_source_element;
                for (i, e) in elems.iter().enumerate() {
                    self.enter_source_element(CurrentNode::Node(file, hir.node(e)));
                    if hir[e].is_rest && !has_parse_diagnostics(hir) {
                        let is_last = i + 1 == elems.len();
                        check_grammar_rest_element(
                            self,
                            file,
                            hir[e].pat,
                            is_last,
                            false,
                            hir[e].default,
                        );
                    }
                    self.check_binding_element_accessibility(file, pat, hir[e].pat);
                    // "For a commonjs `const x = require`, validate the alias and exit"
                    if matches!(hir[hir[e].pat].kind, PatKind::Ident(_))
                        && self.bound(file).required_by(hir, hir[e].pat).is_some()
                    {
                        continue;
                    }
                    let (name, default) = (hir[e].pat, hir[e].default);
                    let (exits, type_of_name) =
                        self.check_name_and_initializer(file, name, default, is_bodiless);
                    if exits {
                        self.error(file, name, 2371, &[]);
                    }
                    self.check_binding_element_initializer(file, name, default, type_of_name);
                }
                self.current_source_element = saved;
            }
        }
        None
    }

    /// True if the pattern element `p` has a `PropertyName` and a name: `{ a: b }`, not `{ a }`.
    pub(super) fn is_renamed_binding_element(&self, file: FileId, p: PatPropId) -> bool {
        let hir = self.hir(file);
        matches!(hir[hir[p].value].kind, PatKind::Ident(_))
            && hir[hir[p].value].pos != hir[p].key_pos
    }

    /// True if `checkVariableLikeDeclaration` returns before `getTypeOfSymbol` for the parameter or
    /// the binding element whose name is the identifier `name`. That happens if it's part of a
    /// parameter of a function without a body and has an initializer. A renamed element is the
    /// exception: its type is requested before the early return.
    pub(super) fn returns_before_type_of_symbol(&self, file: FileId, name: PatId) -> bool {
        let (hir, bound) = (self.hir(file), self.bound(file));
        let PatParent::Param(root) = root_declaration(bound, name) else {
            return false;
        };
        let func = bound.param_fn[root.idx()];
        func.is_some()
            && !has_body(&hir[func])
            && match bound.pat_parent[name.idx()] {
                PatParent::Prop(_, p) if self.is_renamed_binding_element(file, p) => false,
                declaration => declaration.initializer(hir).is_some(),
            }
    }

    /// `checkVariableDeclarationList`, `checkVariableDeclaration`. `parent` is `node.Parent.Kind`.
    fn check_variable_declaration_list(
        &mut self,
        file: FileId,
        decls: Span<VarDeclId>,
        parent: Kind,
    ) {
        let saved = self.current_source_element;
        for d in decls.iter() {
            self.enter_source_element(CurrentNode::Node(file, self.hir(file).node(d)));
            self.check_grammar_variable_declaration(file, d, parent);
            self.check_variable_declaration(file, d, parent == Kind::ForInStatement);
        }
        self.current_source_element = saved;
    }

    /// Checks a loop's initializer, which is a `VariableDeclarationList` or an expression.
    fn check_for_initializer(&mut self, file: FileId, initializer: StmtId, parent: Kind) {
        match initializer.some().map(|s| self.hir(file)[s].kind) {
            Some(StmtKind::Var(decls)) => self.check_variable_declaration_list(file, decls, parent),
            // `checkForOfStatement`: `checkDestructuringAssignment`
            Some(StmtKind::Expr(target)) if parent == Kind::ForOfStatement => {
                self.check_destructuring_assignment_target(file, target);
            }
            _ => self.check_source_element_worker(file, initializer),
        }
    }

    /// `checkVariableLikeDeclaration` for a variable. `is_in_for_in` is
    /// `IsForInStatement(node.Parent.Parent)`.
    fn check_variable_declaration(&mut self, file: FileId, d: VarDeclId, is_in_for_in: bool) {
        let (hir, bound) = (self.hir(file), self.bound(file));
        let decl = &hir[d];
        self.check_type_node(file, decl.ty);
        // "For a commonjs `const x = require`, validate the alias and exit". `checkAliasSymbol`
        // begins with `resolveAlias`.
        if decl.pat.is_some()
            && matches!(hir[decl.pat].kind, PatKind::Ident(_))
            && bound.required_by(hir, decl.pat).is_some()
        {
            let symbol = bound.pat_symbol[decl.pat.idx()];
            if symbol.is_some() {
                self.resolve_alias(self.files().sym(file, symbol));
            }
            return;
        }
        let type_of_name = self.check_binding_name(file, decl.pat, false);
        // "Don't validate for-in initializer as it is already an error". A later declaration of a name is validated.
        if is_in_for_in
            && (!matches!(hir[decl.pat].kind, PatKind::Ident(_))
                || self.value_declaration_of_variable_name(file, decl.pat) == (file, decl.pat))
        {
            self.leave_unvisited(file, decl.init);
            return;
        }
        if self.is_binding_pattern_in_ambient_or_type_node(file, decl.pat) {
            self.leave_unvisited(file, decl.init);
        } else {
            self.check_expression(file, decl.init);
        }
        self.check_variable_initializer(file, d, type_of_name);
        if matches!(decl.kind, VarKind::Using | VarKind::AwaitUsing) {
            self.check_initializer_of_using_declaration(file, d);
        }
    }

    /// `checkClassLikeDeclaration`
    pub(super) fn check_class_like_declaration(&mut self, file: FileId, class: ClassId) {
        let decl = &self.hir(file)[class];
        self.check_decorators(file, DecoratorOwner::Class(class), decl.modifiers);
        self.check_collisions_for_declaration_name(file, class, decl.name);
        self.check_type_parameters(file, decl.type_params);
        let symbol = self.bound(file).class_symbol[class.idx()];
        // A class expression is checked while its holder is being resolved.
        match self.bound(file).class_owner[class.idx()] {
            crate::bind::ClassOwner::Stmt(_) => self.check_type_parameters_deferred(
                file,
                symbol,
                decl.type_params,
                TypeParameterOwner::ClassOrInterface,
            ),
            crate::bind::ClassOwner::Expr(e) => {
                self.check_type_parameters_node_deferred(file, e, decl.type_params)
            }
        }
        if symbol.is_some() {
            let sym = self.files().sym(file, symbol);
            self.declared_type(sym);
            self.type_of_symbol(sym);
            // `getSymbolOfDeclaration(member)` is the first to request a computed name, before
            // anything requests the class's members.
            let node = self.hir(file).node(class);
            self.check_object_type_for_duplicate_declarations(file, node, decl.members, true);
            self.check_type_nodes(file, decl.extends_args);
            // `getBaseConstructorTypeOfClass` checks it, if this is the first of the classes that share the symbol.
            if self.extending_declaration(sym) != Some((file, class)) {
                self.leave_unvisited(file, decl.extends);
            } else if !self.is_in_flight(Query::BaseConstructor(sym)) {
                self.check_expression(file, decl.extends);
            }
            self.check_type_arguments_of_base(file, class, sym);
            self.report_class_like_declaration(file, class, sym);
        } else {
            self.check_heritage_clause_elements(file, decl.implements);
        }
        for other in self.hir(file).ids(decl.other_extends) {
            self.leave_unvisited(file, other);
        }
        self.leave_heritage_expressions_unvisited(file, decl.implements);
        self.leave_heritage_expressions_unvisited(file, decl.other_implements);
        if symbol.is_some() {
            self.check_class_heritage(file, class);
            self.check_property_initialization(file, class);
        }
    }

    /// `checkInterfaceDeclaration`
    fn check_interface_declaration(&mut self, file: FileId, interface: InterfaceId) {
        let decl = &self.hir(file)[interface];
        self.check_type_parameters(file, decl.type_params);
        self.check_type_name_is_reserved(file, interface, decl.name, 2427);
        let symbol = self.bound(file).interface_symbol[interface.idx()];
        self.check_type_parameters_deferred(
            file,
            symbol,
            decl.type_params,
            TypeParameterOwner::ClassOrInterface,
        );
        if symbol.is_some() {
            self.check_grammar_interface_declaration(file, interface);
            self.check_interface_heritage(file, interface);
            // `getMembersOfSymbol`: `checkInheritedPropertiesAreIdentical` or
            // `checkIndexConstraints` has requested the members.
            self.late_bound_members(self.files().sym(file, symbol), ClassSide::Instance);
        }
        let node = self.hir(file).node(interface);
        self.check_object_type_for_duplicate_declarations(file, node, decl.members, false);
        self.check_bases_of_interface(file, interface);
        self.check_heritage_clause_elements(file, decl.extends);
        self.leave_heritage_expressions_unvisited(file, decl.extends);
        self.leave_heritage_expressions_unvisited(file, decl.other_heritage);
        self.check_members(file, decl.members);
        // Its accessors may pair with those of a class it merges with.
        if symbol.is_some() {
            let files = self.files();
            if (files.flags(files.sym(file, symbol))).contains(SymFlags::CLASS) {
                for m in decl.members.iter() {
                    self.check_abstract_member_or_accessor_pair(file, m);
                }
            }
        }
    }

    /// `checkTypeAliasDeclaration`
    fn check_type_alias_declaration(&mut self, file: FileId, alias: AliasId) {
        let decl = &self.hir(file)[alias];
        self.check_type_name_is_reserved(file, alias, decl.name, 2457);
        let symbol = self.bound(file).alias_symbol[alias.idx()];
        self.check_type_parameters(file, decl.type_params);
        self.check_type_parameters_deferred(
            file,
            symbol,
            decl.type_params,
            TypeParameterOwner::TypeAlias,
        );
        self.check_intrinsic_alias(file, alias);
        self.check_type_node(file, decl.ty);
    }

    /// `checkSourceElements(node.Members())`, of a class, an interface or a type literal: `checkPropertyDeclaration`,
    /// `checkMethodDeclaration`, `checkConstructorDeclaration`, `checkAccessorDeclaration`, `checkClassStaticBlockDeclaration`,
    /// `checkSignatureDeclaration`.
    fn check_members(&mut self, file: FileId, members: Span<MemberId>) {
        let hir = self.hir(file);
        let saved = self.current_source_element;
        for m in members.iter() {
            self.enter_source_element(CurrentNode::Node(file, hir.node(m)));
            let member = &hir[m];
            if !member.modifiers.is_empty() {
                self.check_grammar_modifiers_of_member(file, m);
            }
            if member.kind == MemberKind::IndexSignature {
                self.check_grammar_index_signature_parameters(file, m);
            }
            self.check_private_name_in_signature(file, m);
            match member.kind {
                MemberKind::Property => {
                    if (member.modifiers.is_empty() || !self.check_grammar_modifiers(file, m))
                        && !self.check_grammar_property(file, m)
                    {
                        self.check_grammar_computed_property_name(file, member.key);
                    }
                }
                _ if member.func.is_none() => {}
                MemberKind::Method => {
                    if !self.check_grammar_method(file, member.func) {
                        self.check_grammar_computed_property_name(file, member.key);
                        if hir[member.func].flags.contains(Flags::GENERATOR)
                            && self.is_identifier_named_constructor(file, m)
                        {
                            let class = self.special_constructor_error_class(file, m);
                            self.error(file, hir.name(hir.node(m)), 1368, &[]).class = class;
                        }
                    }
                }
                MemberKind::Getter | MemberKind::Setter => {
                    if !self.check_grammar_function_like_declaration(file, member.func)
                        && !self.check_grammar_accessor(file, member.func)
                    {
                        self.check_grammar_computed_property_name(file, member.key);
                    }
                    if self.is_identifier_named_constructor(file, m)
                        && hir.kind(hir.parent(hir.node(m))).is_class_like()
                    {
                        let class = self.special_constructor_error_class(file, m);
                        self.error(file, hir.name(hir.node(m)), 1341, &[]).class = class;
                    }
                }
                _ => {}
            }
            self.check_decorators(file, DecoratorOwner::Member(m), member.modifiers);
            // `checkVariableLikeDeclaration`. The type of an index signature is the return type of
            // its signature, the same node.
            if member.kind != MemberKind::IndexSignature {
                self.check_type_node(file, member.ty);
            }
            if member.func.is_some() {
                self.check_signature_declaration(file, member.func);
                self.check_getter_returns_a_value(file, member.func);
            }
            if member.kind == MemberKind::Constructor
                && !self.check_grammar_constructor_type_parameters(file, member.func)
            {
                self.check_grammar_constructor_type_annotation(file, member.func);
            }
            // `checkComputedPropertyName`
            if let PropKey::Computed(key) = member.key {
                if self.is_computed_name_never_checked(file, key) {
                    self.leave_unvisited(file, key);
                } else {
                    self.check_computed_name(file, key);
                }
            }
            if member.kind == MemberKind::Method {
                self.check_function_or_constructor_symbols_of(file, Decl::Member(m));
            }
            // `checkAccessorDeclaration`: `getTypeOfAccessors` comes before the body, whose
            // `return` requests the signature's return type, which is a separate resolution.
            if matches!(member.kind, MemberKind::Getter | MemberKind::Setter)
                && self.bound(file).member_symbol[m.idx()].is_some()
                && !self.is_left_out(file, member.func)
            {
                let symbol = self.symbol_of_member(file, m);
                self.type_of_symbol(symbol);
            }
            if member.func.is_some() {
                self.check_function_body(file, member.func);
                self.check_all_code_paths_in_non_void_function_return_or_throw(file, member.func);
            }
            if member.kind == MemberKind::Constructor {
                self.check_function_or_constructor_symbols_of(file, Decl::Member(m));
                self.check_super_call_in_constructor(file, m);
            }
            // `checkVariableLikeDeclaration`: `getTypeOfSymbol` comes before
            // `checkExpressionCached(initializer)`, unless the name is computed.
            if member.kind == MemberKind::Property
                && !matches!(member.key, PropKey::Computed(_))
                && !is_resolved_by_check_source_element(hir, member.ty)
                && self.bound(file).member_symbol[m.idx()].is_some()
            {
                let symbol = self.symbol_of_member(file, m);
                self.type_of_symbol(symbol);
            }
            self.check_expression(file, member.init);
            self.check_property_initializer(file, m);
            if member.kind == MemberKind::Property {
                self.check_variable_like_declaration(file, Decl::Member(m));
            }
            if member
                .flags
                .intersects(Flags::ABSTRACT | Flags::PRIVATE | Flags::PROTECTED)
            {
                self.check_abstract_member_or_accessor_pair(file, m);
            }
            if matches!(member.key, PropKey::Private(_)) && hir.kind(hir.node(m)).is_class_element()
            {
                self.set_node_links_for_private_identifier_scope(file, m);
            }
        }
        self.current_source_element = saved;
    }

    /// `IsIdentifier(node.Name()) && node.Name().Text() == "constructor"`
    fn is_identifier_named_constructor(&self, file: FileId, m: MemberId) -> bool {
        let hir = self.hir(file);
        hir[m].key == PropKey::Name(known::constructor)
            && hir.kind(hir.name(hir.node(m))) == Kind::Identifier
    }

    /// The first test of `checkComputedPropertyName`: `e` is `a in b`, and `[e]` is the name of a
    /// member of a type literal, a class or an interface that isn't an accessor. Its type is the
    /// error type, and it isn't checked.
    pub(super) fn is_computed_name_never_checked(&self, file: FileId, e: ExprId) -> bool {
        let hir = self.hir(file);
        matches!(hir[e].kind, ExprKind::Binary { op: BinOp::In, .. })
            && !is_parenthesized(hir, e)
            && matches!(self.bound(file).parent_of_expr(e), Parent::MemberKey(m)
                if !matches!(hir[m].kind, MemberKind::Getter | MemberKind::Setter))
    }

    /// `checkComputedPropertyName` of the name `[e]`: the regular type of `e`. `check_computed_names` reports 2464.
    pub(super) fn check_computed_property_name(&mut self, file: FileId, e: ExprId) -> TypeId {
        let ty = self.type_of_name_expression(file, e);
        self.regular(ty)
    }

    /// The type of `e` as it is, for the name `[e]` or for the key of `f[e] = v`, which `lateBindMember` reads with
    /// `checkExpressionCached`. `checkExpression(e)` has no test for `a in b`: `checkIndexConstraints` and
    /// `getTypeOfNode` check it.
    pub(super) fn type_of_name_expression(&mut self, file: FileId, e: ExprId) -> TypeId {
        if self.is_computed_name_never_checked(file, e) {
            return TypeId::ERROR;
        }
        // `links.resolvedType = c.circularConstraintType`, which no member can be named by.
        if self.computed_names_in_progress.contains(&(file, e)) {
            return TypeId::EMPTY_OBJECT;
        }
        self.computed_names_in_progress.push((file, e));
        let ty = self.type_of_expr(file, e);
        self.computed_names_in_progress.pop();
        ty
    }

    /// The same, where `checkSourceFile` gets to the name.
    fn check_computed_name(&mut self, file: FileId, e: ExprId) {
        self.computed_names_in_progress.push((file, e));
        self.check_expression(file, e);
        self.computed_names_in_progress.pop();
    }

    /// `checkPropertyDeclaration`: 1267. `checkMethodDeclaration`: 1245.
    /// `checkAccessorDeclaration`: 2676, 2808. For a class member declared `abstract`, `private` or
    /// `protected`.
    fn check_abstract_member_or_accessor_pair(&mut self, file: FileId, m: MemberId) {
        let hir = self.hir(file);
        let (member, name) = (&hir[m], hir.name(hir.node(m)));
        let is_abstract = member.flags.contains(Flags::ABSTRACT);
        let code = match member.kind {
            MemberKind::Property if is_abstract && member.init.is_some() => 1267,
            MemberKind::Method
                if is_abstract && member.func.is_some() && has_body_node(&hir[member.func]) =>
            {
                1245
            }
            MemberKind::Getter | MemberKind::Setter => 0,
            _ => return,
        };
        if !hir.kind(hir.node(m)).is_class_element() {
            return;
        }
        if code != 0 {
            let (start, end) = self.get_error_range_for_node(file, name);
            let text = self.source_text(file, start, end);
            self.error_at((file, start, end), code, &[Arg::Bytes(&text)]);
            return;
        }
        self.check_accessor_pair(file, Decl::Member(m));
    }

    /// `checkAccessorDeclaration`, "Accessors for the same member name must specify the same
    /// accessibility": 2676, 2808. `accessor` belongs to a class or an object literal.
    fn check_accessor_pair(&mut self, file: FileId, accessor: Decl) {
        // `GetDeclarationOfKind(symbol, KindGetAccessor)`, `KindSetAccessor`
        let declarations = self.declarations_of_member(file, accessor);
        let declaration_of_kind = |kind: Kind| {
            (declarations.iter()).find(|&&(declared_in, declaration)| {
                let hir = self.hir(declared_in);
                hir.kind(hir.node(declaration)) == kind
            })
        };
        let (Some(&getter), Some(&setter)) = (
            declaration_of_kind(Kind::GetAccessor),
            declaration_of_kind(Kind::SetAccessor),
        ) else {
            return;
        };
        // `ModifierFlags()`
        let modifier_flags = |(declared_in, declaration): (FileId, Decl)| {
            let hir = self.hir(declared_in);
            match declaration {
                Decl::Member(m) => hir[m].flags,
                Decl::Property(p) => hir.modifiers_to_flags(hir.prop_modifiers(p)),
                _ => Flags::empty(),
            }
        };
        let (get, set) = (modifier_flags(getter), modifier_flags(setter));
        let is_less_accessible = get.contains(Flags::PROTECTED)
            && !set.intersects(Flags::PROTECTED | Flags::PRIVATE)
            || get.contains(Flags::PRIVATE) && !set.contains(Flags::PRIVATE);
        // Each file reports its own.
        let hir = self.hir(file);
        for (_, accessor) in [getter, setter].into_iter().filter(|it| it.0 == file) {
            let name = hir.name(hir.node(accessor));
            if get.contains(Flags::ABSTRACT) != set.contains(Flags::ABSTRACT) {
                self.error(file, name, 2676, &[]);
            }
            if is_less_accessible {
                self.error(file, name, 2808, &[]);
            }
        }
    }

    /// `checkSourceElements` for type nodes.
    pub(super) fn check_type_nodes(&mut self, file: FileId, nodes: IdList<TypeNodeId>) {
        for node in self.hir(file).ids(nodes) {
            self.check_type_node(file, node);
        }
    }

    /// `checkTypeReferenceNode` for the elements of a heritage clause. `checkSourceElement` doesn't
    /// visit them, so `c.currentNode` stays the declaration.
    fn check_heritage_clause_elements(&mut self, file: FileId, elements: IdList<TypeNodeId>) {
        for element in self.hir(file).ids(elements) {
            if element.is_some() {
                self.check_type_node_worker(file, element);
            }
        }
    }

    /// `checkTypeReferenceNode` never visits the expression of an element that isn't an entity
    /// name. The keyword `import` is stored as a missing expression and has nothing below it.
    fn leave_heritage_expressions_unvisited(&mut self, file: FileId, elements: IdList<TypeNodeId>) {
        let hir = self.hir(file);
        for element in hir.ids(elements) {
            if element.is_some()
                && let TypeNodeKind::Heritage { expr, .. } = hir[element].kind
                && !matches!(hir[expr].kind, ExprKind::Missing)
            {
                self.leave_unvisited(file, expr);
            }
        }
    }

    /// `checkSourceElement` for a type node.
    /// `checkJSDocTypeIsInJsFile` for `?T`, `!T`, `T?` and `T!`: 17019 17020.
    pub(super) fn report_jsdoc_type(
        &mut self,
        file: FileId,
        node: TypeNodeId,
        class: DiagnosticClass,
    ) {
        let hir = self.hir(file);
        let TypeNodeKind::JSDoc { ty, kind, fixity } = hir[node].kind else {
            return;
        };
        if has_parse_diagnostics(hir) {
            return;
        }
        let is_nullable = kind == JSDocTypeKind::Nullable;
        let mut suggestion = self.type_from_node(file, ty);
        // `getNullableType`
        if is_nullable && !suggestion.is_never() && suggestion != TypeId::VOID {
            let null: &[TypeId] = match fixity {
                Fixity::Postfix => &[],
                Fixity::Prefix => &[TypeId::NULL],
            };
            suggestion = self.union(&[&[suggestion, TypeId::UNDEFINED], null].concat());
        }
        let token = Arg::Text(if is_nullable { "?" } else { "!" });
        let code = match fixity {
            Fixity::Postfix => 17019,
            Fixity::Prefix => 17020,
        };
        let arguments = [token, Arg::Type(suggestion)];
        self.error(file, node, code, &arguments).class = class;
    }

    pub(super) fn check_type_node(&mut self, file: FileId, node: TypeNodeId) {
        if node.is_none() || self.is_stack_low() {
            return;
        }
        let saved = self.enter_source_element(CurrentNode::TypeNode(file, node));
        self.check_type_node_worker(file, node);
        self.current_source_element = saved;
    }

    /// `checkSourceElementWorker` for a type node.
    pub(super) fn check_type_node_worker(&mut self, file: FileId, node: TypeNodeId) {
        let hir = self.hir(file);
        match hir[node].kind {
            // `checkTypeReferenceNode`
            TypeNodeKind::Ref { args, .. } => {
                self.check_type_nodes(file, args);
                self.check_type_reference_or_import(file, node);
            }
            // `checkTypeReferenceNode`: `getTypeReferenceName` is nil, so it has the error type.
            TypeNodeKind::Heritage { args, .. } => self.check_type_nodes(file, args),
            // `checkImportType` checks the argument, never the type arguments. A non-literal argument is stored in `args` (`spec` is `NONE`).
            TypeNodeKind::Import { spec, args, .. } => {
                if spec.is_none() {
                    self.check_type_nodes(file, args);
                } else if !args.is_empty() && self.task.file == Some(file) {
                    self.import_types_with_arguments.push(node);
                }
                self.check_type_reference_or_import(file, node);
                if !spec.is_none() && !args.is_empty() {
                    self.never_check_unresolved_arguments_of_import_types(file, node);
                }
            }
            // `checkThisType`
            TypeNodeKind::Keyword(Keyword::This) => {
                self.type_from_node(file, node);
            }
            // `checkTypeQuery`: `checkExpressionWithTypeArguments`
            TypeNodeKind::Typeof { args, expr, .. } => {
                self.check_type_nodes(file, args);
                self.type_from_node(file, node);
                // `getTypeFromTypeQueryNode` checks the operand only if it doesn't know the type. A name of the enclosing
                // pattern is `any` if the type is first requested to find out what the pattern implies for its initializer,
                // and it can be circular in a later check.
                let is_any_at_first = self.refers_to_enclosing_pattern(file, expr);
                if !is_any_at_first {
                    self.check_expression(file, expr);
                }
            }
            // `checkTypeLiteral`
            TypeNodeKind::Object(members) => {
                self.check_members(file, members);
                let ty = self.type_from_node(file, node);
                if (members.iter()).any(|m| hir[m].kind == MemberKind::IndexSignature) {
                    self.check_index_constraints(
                        file,
                        ty,
                        Ok(&[(file, members)]),
                        ClassSide::Instance,
                        None,
                    );
                }
                // Another task may have stored `ty`.
                self.get_members_of_type_literal(file, members);
                let literal = hir.node(node);
                self.check_object_type_for_duplicate_declarations(file, literal, members, false);
            }
            // `checkArrayType`, `checkTypeOperator`
            TypeNodeKind::Array(of) | TypeNodeKind::Keyof(of) => self.check_type_node(file, of),
            TypeNodeKind::Readonly(of) | TypeNodeKind::Unique(of) => {
                self.check_grammar_type_operator_node(file, node);
                self.check_type_node(file, of);
            }
            TypeNodeKind::UniqueSymbol => self.check_grammar_type_operator_node(file, node),
            // `checkSourceElementWorker` has no case for these two, so nothing below them is
            // checked.
            TypeNodeKind::JSDoc {
                kind: JSDocTypeKind::Optional | JSDocTypeKind::Variadic,
                ..
            } => {}
            // `checkJSDocType`: `checkJSDocTypeIsInJsFile`
            TypeNodeKind::JSDoc { ty, .. } => {
                if !hir.is_js() {
                    self.report_jsdoc_type(file, node, DiagnosticClass::TypeScriptGrammar);
                }
                self.check_type_node(file, ty);
            }
            // `checkTupleType`, `checkNamedTupleMember`
            TypeNodeKind::Tuple(elems) => {
                self.check_tuple_type(file, elems);
                for elem in elems.iter().map(|elem| &hir[elem]) {
                    self.check_type_node(file, elem.ty);
                    // `getTypeFromNamedTupleTypeNode`
                    if !elem.name.is_none() {
                        let element = match elem.has_dots() {
                            true => rest_element_type_node(hir, elem),
                            false => None,
                        };
                        self.type_from_node(file, element.unwrap_or(elem.ty));
                    }
                }
                self.type_from_node(file, node);
            }
            // `checkUnionOrIntersectionType`
            TypeNodeKind::Union(parts) | TypeNodeKind::Intersection(parts) => {
                self.check_type_nodes(file, parts);
                self.type_from_node(file, node);
            }
            // `checkSignatureDeclaration`
            TypeNodeKind::Fn(func) => self.check_signature_declaration(file, func),
            // `checkConditionalType`
            TypeNodeKind::Cond {
                check,
                extends,
                yes,
                no,
            } => {
                self.check_type_node(file, check);
                self.check_type_node(file, extends);
                self.check_type_node(file, yes);
                self.check_type_node(file, no);
            }
            // `checkInferType`
            TypeNodeKind::Infer(tp) => {
                self.check_infer_type(file, node, tp);
                let saved = self.enter_source_element(CurrentNode::Node(file, hir.node(tp)));
                self.check_type_parameter(file, tp);
                self.current_source_element = saved;
            }
            // `checkTemplateLiteralType`
            TypeNodeKind::Template { types, .. } => {
                for placeholder in hir.ids(types) {
                    self.check_type_node(file, placeholder);
                }
                self.check_template_literal_type(file, types);
                self.type_from_node(file, node);
            }
            // `checkIndexedAccessType`
            TypeNodeKind::IndexedAccess { obj, index } => {
                self.check_type_node(file, obj);
                self.check_type_node(file, index);
                self.check_indexed_access_type(file, node);
            }
            // `checkMappedType`
            TypeNodeKind::Mapped(mapped) => {
                let param = CurrentNode::Node(file, hir.node(hir[mapped].param));
                let saved = self.enter_source_element(param);
                self.check_type_parameter(file, hir[mapped].param);
                self.current_source_element = saved;
                self.check_type_node(file, hir[mapped].name_ty);
                self.check_type_node(file, hir[mapped].ty);
                if hir[mapped].ty.is_none() && self.module_options(file).no_implicit_any {
                    self.error(file, node, 7039, &[]);
                }
                self.type_from_node(file, node);
                self.check_mapped_type_keys(file, mapped);
            }
            TypeNodeKind::Predicate { .. } => self.check_type_predicate(file, node),
            // The rest have no `check` function.
            _ => {}
        }
    }

    /// `checkSourceElement` for a statement. The last call of `checkIfStatement`,
    /// `checkSourceElement(node.ElseStatement)`, is the next loop iteration here, so a chain of
    /// `else if` doesn't use any stack.
    fn check_source_element(&mut self, file: FileId, s: StmtId) {
        if s.is_none() || self.is_stack_low() || self.is_dead_statement(file, s) {
            return;
        }
        let hir = self.hir(file);
        let save_current_node = self.current_source_element;
        let save_within_unreachable_code = self.within_unreachable_code;
        let mut node = s;
        loop {
            self.enter_source_element(CurrentNode::Node(file, hir.node(node)));
            if !self.within_unreachable_code
                && self.module_options(file).allow_unreachable_code != Some(true)
                && self.check_source_element_unreachable(file, node)
            {
                self.within_unreachable_code = true;
            }
            self.check_source_element_worker(file, node);
            match hir[node].kind {
                StmtKind::If { no, .. } if no.is_some() && !self.is_dead_statement(file, no) => {
                    node = no
                }
                _ => break,
            }
        }
        self.current_source_element = save_current_node;
        self.within_unreachable_code = save_within_unreachable_code;
    }

    /// `checkSourceElementWorker`.
    fn check_source_element_worker(&mut self, file: FileId, s: StmtId) {
        if s.is_none() {
            return;
        }
        let (hir, bound) = (self.hir(file), self.bound(file));
        // `checkGrammarStatementInAmbientContext`, for the statements that continue regardless of
        // its result.
        if self.has_ambient_context
            && matches!(
                hir[s].kind,
                StmtKind::Empty
                    | StmtKind::Debugger
                    | StmtKind::Expr(_)
                    | StmtKind::Directive { .. }
                    | StmtKind::Block(_)
                    | StmtKind::If { .. }
                    | StmtKind::While { .. }
                    | StmtKind::DoWhile { .. }
                    | StmtKind::Switch { .. }
                    | StmtKind::Try { .. }
            )
        {
            self.check_grammar_statement_in_ambient_context(file, s);
        }
        if !hir.stmt_modifiers(s).is_empty() {
            self.check_grammar_modifiers_of_statement(file, s);
            // `checkDecorators`: a class is the only statement that can be decorated.
            for modifier in hir.modifier_list(hir.stmt_modifiers(s)) {
                if let ModifierKind::Decorator(e) = modifier.kind
                    && !matches!(hir[s].kind, StmtKind::Class(_))
                {
                    self.never_check(file, self.start_of(file, e), self.end_of_expr(file, e));
                }
            }
        }
        match hir[s].kind {
            StmtKind::Expr(e) | StmtKind::Directive { expr: e, .. } => {
                self.check_expression(file, e)
            }
            // `checkThrowStatement`: after a line break the thrown expression is missing.
            StmtKind::Throw(e) => {
                if !self.check_grammar_statement_in_ambient_context(file, s)
                    && matches!(hir[e].kind, ExprKind::Missing)
                {
                    let at = (file, hir[e].pos, super::explain::NO_LENGTH);
                    self.early_grammar_error_at(at, 1142, &[]);
                }
                self.check_expression(file, e);
            }
            // `checkExportAssignment`
            StmtKind::ExportDefault(e) | StmtKind::ExportAssign(e) => {
                self.check_expression(file, e);
                let is_well_placed = bound.parent_of_stmt(s).allows_export_assignment(hir);
                if is_well_placed && matches!(hir[s].kind, StmtKind::ExportAssign(_)) {
                    self.check_grammar_export_equals(file, s);
                }
                if matches!(hir[s].kind, StmtKind::ExportAssign(_))
                    && matches!(bound.parent_of_stmt(s), Parent::File | Parent::Module(_))
                    && self.should_check_erasable_syntax(file)
                    && !hir.is_ambient(hir.node(s))
                {
                    self.error(file, s, 1294, &[]);
                }
                // `checkExternalModuleExports(container)`
                let container = match bound.parent_of_stmt(s) {
                    Parent::File => Some(bound.file_symbol),
                    Parent::Module(m) if is_well_placed => Some(bound.module_symbol[m.idx()]),
                    _ => None,
                };
                if let Some(container) = container.filter(|container| container.is_some()) {
                    self.resolve_exports_of_checked_module(self.files().sym(file, container));
                }
            }
            // `checkImportBinding` for the default name, `* as ns` and each name in braces:
            // `checkAliasSymbol` begins with `resolveAlias`. A later statement that uses the alias
            // finds it resolved, or being resolved. The first use of a module decides whether it
            // has a synthetic `default`.
            StmtKind::Import(x) => {
                let scope = bound.import_scope[x.idx()];
                if scope.is_some() {
                    let locals = bound.scopes[scope.idx()].locals;
                    let named = hir[x].named.iter().map(|item| hir[item].local);
                    for name in [hir[x].default, hir[x].namespace].into_iter().chain(named) {
                        if name.is_some()
                            && let Some(local) = bound.lookup(locals, name)
                        {
                            self.resolve_alias(self.files().sym(file, local));
                        }
                    }
                }
            }
            // `checkGrammarTypeOnlyNamedImportsOrExports`: `type` on the statement and again on a
            // name in it. Reported on the first such name, after
            // `checkGrammarModuleElementContext`. For an import, see `check_grammar_import_clause`.
            StmtKind::ExportNamed(x) if hir[x].type_only => {
                if matches!(bound.parent_of_stmt(s), Parent::File | Parent::Module(_))
                    && let Some(item) = hir[x].items.iter().find(|&item| hir[item].type_only)
                {
                    self.grammar_error_at((file, hir[item].start, 0), 2207, &[]);
                }
            }
            // `checkImportEqualsDeclaration`, past `checkGrammarModuleElementContext`
            StmtKind::ImportEquals(_) => {
                if matches!(bound.parent_of_stmt(s), Parent::File | Parent::Module(_))
                    && self.should_check_erasable_syntax(file)
                    && !hir.is_ambient(hir.node(s))
                {
                    self.error(file, s, 1294, &[]);
                }
            }
            // `checkReturnStatement`
            StmtKind::Return(e) => {
                if e.is_some() && is_parenthesized(hir, e) {
                    self.check_returned_expression_in_parentheses(file, e);
                } else {
                    self.check_expression(file, e);
                }
                if let Some(func) = self.check_grammar_return_statement(file, s) {
                    self.return_type_of_fn(file, func);
                    self.check_return_statement(file, s, func, e);
                }
            }
            StmtKind::Var(decls) => {
                self.check_grammar_variable_statement(file, s, decls);
                self.check_variable_declaration_list(file, decls, Kind::VariableStatement)
            }
            // `checkFunctionDeclaration`
            StmtKind::Fn(func) => {
                self.check_function_or_method_declaration(file, func);
                self.check_grammar_for_generator(file, func);
                self.check_collisions_for_declaration_name(file, s, hir[func].name);
            }
            // `checkClassDeclaration`
            StmtKind::Class(class) => {
                if !self.container_allows_block_scoped_variable(file, s) {
                    self.early_grammar_error_on_node(file, s, 1156, &[Arg::Text("class")]);
                }
                self.check_class_like_declaration(file, class);
                self.check_members(file, hir[class].members);
                self.check_constructor_declared_properties(file, class);
            }
            StmtKind::Interface(interface) => {
                self.check_grammar_type_declaration(file, s, hir[interface].name_pos, "interface");
                self.check_interface_declaration(file, interface)
            }
            StmtKind::TypeAlias(alias) => {
                self.check_grammar_type_declaration(file, s, hir[alias].name_pos, "type");
                self.check_type_alias_declaration(file, alias)
            }
            // `checkIfStatement`, up to `node.ElseStatement`. See `check_source_element`.
            StmtKind::If { test, yes, .. } => {
                self.check_truthiness_expression(file, test);
                let body = Parent::Stmt(yes);
                self.check_testing_known_truthy_callable_or_awaitable_or_enum_member_type(
                    file, test, body,
                );
                self.check_source_element(file, yes);
                if matches!(hir[yes].kind, StmtKind::Empty) {
                    self.check_empty_then_statement(file, s, yes);
                }
            }
            StmtKind::For {
                init,
                test,
                update,
                body,
            } => {
                if !self.check_grammar_statement_in_ambient_context(file, s)
                    && let Some(StmtKind::Var(decls)) = init.some().map(|init| hir[init].kind)
                {
                    self.check_grammar_variable_declaration_list(file, init, decls);
                }
                self.check_for_initializer(file, init, Kind::ForStatement);
                self.check_truthiness_expression(file, test);
                self.check_expression(file, update);
                self.check_source_element(file, body);
            }
            // `checkForInStatement`: the object expression is checked first.
            StmtKind::ForIn { left, expr, body } => {
                self.check_grammar_for_in_or_for_of_statement(file, s, left);
                self.check_expression(file, expr);
                self.check_for_initializer(file, left, Kind::ForInStatement);
                self.check_for_in_statement(file, left, expr);
                // An object's keys are strings, so there's nothing to destructure.
                match hir[left].kind {
                    StmtKind::Var(decls) => {
                        if let Some(d) = decls.iter().next()
                            && matches!(
                                hir[hir[d].pat].kind,
                                PatKind::Object(_) | PatKind::Array(_)
                            )
                        {
                            self.error(file, hir[d].pat, 2491, &[]);
                        }
                    }
                    StmtKind::Expr(x)
                        if matches!(hir[x].kind, ExprKind::Object(_) | ExprKind::Array(_))
                            && !is_parenthesized(hir, x) =>
                    {
                        let end = self.end_inside_parentheses(file, x);
                        self.error_at((file, hir[x].pos, end), 2491, &[]);
                    }
                    _ => {}
                }
                self.check_source_element(file, body);
            }
            // `checkForOfStatement`: the iterated expression is checked for the variable
            // (`checkRightHandSideOfForOf`), so not at all if none is declared, and before an
            // expression that takes the place of a declaration.
            StmtKind::ForOf {
                left,
                expr,
                body,
                is_await,
            } => {
                self.check_grammar_for_in_or_for_of_statement(file, s, left);
                if is_await {
                    self.check_for_await_in_class_static_block(file, s);
                }
                match hir[left].kind {
                    // `parseVariableDeclarationList` leaves the list empty only before `of Identifier )`.
                    StmtKind::Var(decls) if decls.is_empty() => {
                        let start = self.start_of(file, expr);
                        self.never_check(file, start, start + 1);
                    }
                    StmtKind::Var(_) => {
                        self.check_for_initializer(file, left, Kind::ForOfStatement);
                        self.check_expression(file, expr);
                    }
                    _ => {
                        self.check_expression(file, expr);
                        self.check_for_initializer(file, left, Kind::ForOfStatement);
                        if let StmtKind::Expr(var_expr) = hir[left].kind {
                            self.check_for_of_initializer(file, var_expr, expr, is_await);
                        }
                    }
                }
                self.check_source_element(file, body);
            }
            StmtKind::While { test, body } => {
                self.check_truthiness_expression(file, test);
                self.check_source_element(file, body);
            }
            StmtKind::DoWhile { body, test } => {
                self.check_source_element(file, body);
                self.check_truthiness_expression(file, test);
            }
            // `checkWithStatement`: checks the object, not the body.
            StmtKind::With { object, body } => self.check_with_statement(file, s, object, body),
            StmtKind::Block(list) => self.check_source_elements(file, list),
            StmtKind::Switch { expr, cases } => {
                self.check_expression(file, expr);
                let expression_type = self.type_of_expr(file, expr);
                for c in cases.iter() {
                    if hir[c].test.is_some() {
                        self.check_expression(file, hir[c].test);
                        self.check_case_clause(file, expression_type, hir[c].test);
                    }
                    self.check_source_elements(file, hir[c].body);
                    let fallthrough = bound.case_fallthrough[c.idx()];
                    if self.module_options(file).no_fallthrough_cases_in_switch
                        && fallthrough.is_some()
                        && self.is_reachable(file, fallthrough)
                    {
                        self.error(file, c, 7029, &[]);
                    }
                }
            }
            // `checkTryStatement`, `checkCatchClause`
            StmtKind::Try {
                block,
                param,
                handler,
                finalizer,
            } => {
                self.check_source_element(file, block);
                if param.is_some() {
                    self.check_variable_declaration(file, param, false);
                    self.check_catch_clause(file, param, handler);
                }
                self.check_source_element(file, handler);
                self.check_source_element(file, finalizer);
            }
            // `checkBreakOrContinueStatement`
            StmtKind::Break(_) | StmtKind::Continue(_) => {
                if !self.check_grammar_statement_in_ambient_context(file, s) {
                    self.check_grammar_break_or_continue_statement(file, s);
                }
            }
            StmtKind::Labeled { label, body } => {
                if !self.check_grammar_statement_in_ambient_context(file, s) {
                    self.check_grammar_duplicate_label(file, s, label);
                }
                if self.module_options(file).allow_unused_labels == Some(false)
                    && bound.unused_labels.contains(&s)
                {
                    self.error_at(self.span_of_token(file, hir[s].start), 7028, &[]);
                }
                self.check_source_element(file, body);
            }
            StmtKind::Module(module) => {
                self.check_function_or_module_block(file, hir[module].body);
                // `checkImportAttributesType`
                self.check_type_node(file, hir[module].attributes);
                // `checkGrammarModuleElementContext`
                if matches!(bound.parent_of_stmt(s), Parent::File | Parent::Module(_)) {
                    if let ModuleName::Ident(name) = hir[module].name {
                        self.check_collisions_for_declaration_name(file, s, name);
                    }
                    let options = self.module_options(file);
                    // `ShouldPreserveConstEnums`
                    let preserves_const_enums =
                        options.preserve_const_enums || options.isolated_modules;
                    if self.should_check_erasable_syntax(file)
                        && !hir.is_ambient(hir.node(s))
                        && bound.is_instantiated_module(module, preserves_const_enums)
                    {
                        self.error(file, s, 1294, &[]);
                    }
                }
            }
            StmtKind::Enum(e) => {
                if self.should_check_erasable_syntax(file) && !hir.is_ambient(hir.node(s)) {
                    self.error(file, s, 1294, &[]);
                }
                self.check_collisions_for_declaration_name(file, s, hir[e].name);
                for m in hir[e].members.iter() {
                    self.check_expression(file, hir[m].computed_name);
                    self.check_expression(file, hir[m].init);
                }
                // `computeEnumMemberValues`
                for m in hir[e].members.iter() {
                    self.get_enum_member_value(file, m);
                }
                self.check_first_members_of_enum_declarations(file, e);
            }
            _ => {}
        }
    }

    /// `checkExpression`: checks `e`, then the subexpressions that checking `e` didn't need to
    /// visit.
    pub(super) fn check_expression(&mut self, file: FileId, mut e: ExprId) {
        let hir = self.hir(file);
        loop {
            if e.is_none() || self.is_stack_low() {
                return;
            }
            if self
                .base_type_of_literal_expression(file, hir[e].kind)
                .is_some()
                && !self.is_rechecking()
            {
                if !self.is_passed_over(file, e) && self.cached_type_of_expr(file, e).is_none() {
                    self.prepare_query_for_expr(file, e);
                    self.pass_over_literal(e);
                }
                return;
            }
            let ty = self.type_of_expr(file, e);
            if ty == TypeId::ERROR {
                cold_path();
                self.reach_flow_depth_limit_again(file, e);
            }
            // `checkExpressionEx`
            let ty = match hir[e].kind {
                ExprKind::Spread(_) => {
                    cold_path();
                    self.type_of_spread_expression(file, e, ty)
                }
                _ => ty,
            };
            if self.is_const_enum_object(ty) {
                cold_path();
                self.check_const_enum_access(file, e, ty);
            }
            // FOR SPEED: half of all expressions are one of these.
            match hir.checked_kind(e) {
                ExprKind::Ident(_)
                | ExprKind::This
                | ExprKind::Null
                | ExprKind::True
                | ExprKind::False
                | ExprKind::Number(_)
                | ExprKind::String(_) => return,
                ExprKind::Dot { obj: x, .. } | ExprKind::Spread(x) | ExprKind::NonNull(x) => e = x,
                _ => return self.check_subexpressions(file, e, ty),
            }
        }
    }

    /// `checkExpression(e)` after `getReturnTypeFromBody` has checked `e` with `checkExpressionCached`. It doesn't look
    /// at the stored type.
    fn check_expression_after_cached(&mut self, file: FileId, e: ExprId) {
        if self.is_checked_with_incomplete_walk(file, e) {
            self.check_expression_again(file, e);
        }
        self.check_expression(file, e);
    }

    /// `checkExpressionCached` of `(e)` in `return (e)`. `getReturnTypeFromBody` has stored the type of `e`, not that of
    /// the parenthesized expression, so `e` is checked again. FOR SPEED only where the second check can find something
    /// else: after an incomplete walk, or if the type of `e` is stored and `this` has a contextual type in `e`, which is
    /// in a function expression or in a member of an object literal. That type can be another one by now, like a
    /// `ThisType` whose type arguments were being inferred when `e` was checked.
    fn check_returned_expression_in_parentheses(&mut self, file: FileId, e: ExprId) {
        let has_contextual_this = matches!(self.this_container(file, e), Some(Ok(function))
            if matches!(self.bound(file).fns[function.idx()].owner, FnOwner::Expr(_)));
        if has_contextual_this && self.cached_type_of_expr(file, e).is_some() {
            self.check_expression_anew(file, e);
        }
        self.check_expression_after_cached(file, e);
    }

    /// `check_expression` for the callee or an argument of a call. `getResolvedSignature` returns
    /// `links.resolvedSignature`, so a second check of a call checks neither of them again.
    #[inline]
    fn check_operand_of_call(&mut self, file: FileId, e: ExprId, is_resolved_before: bool) {
        let outer = match is_resolved_before && !self.rechecked_exprs.contains_key(&(file, e)) {
            true => Some(self.suspend_recheck()),
            false => None,
        };
        let has_any = &self.p.has_accesses_of_any_in_cycles;
        let e = match has_any.load(std::sync::atomic::Ordering::Relaxed) {
            true => self.check_access_of_any_in_cycle(file, e),
            false => e,
        };
        self.check_expression(file, e);
        if let Some(outer) = outer {
            self.end_recheck(outer);
        }
    }

    /// `note_signatures_resolved` for the arguments of `call`, which the walk has just checked. If the signature that
    /// `resolveCall` chose has type parameters, it infers from every argument, which resolves the signatures of the
    /// argument's type (`instantiateTypeWithSingleGenericCallSignature`). Otherwise it only compares the argument with
    /// the parameter's type.
    fn note_signatures_resolved_by_arguments(&mut self, file: FileId, call: ExprId) {
        let hir = self.hir(file);
        let (ExprKind::Call(c) | ExprKind::New(c) | ExprKind::TaggedTemplate(c)) = hir[call].kind
        else {
            return;
        };
        // The signature whose parameters the arguments are only compared with, once an argument asks for it.
        let mut compared = None;
        for (index, argument) in hir.ids(hir[c].args).enumerate() {
            // The arguments after it have no known position.
            if matches!(hir[argument].kind, ExprKind::Spread(_)) {
                compared = Some(None);
                continue;
            }
            // FOR SPEED: few arguments are functions of an instantiated type.
            let Some(ty) = (self.cached_type_of_expr(file, argument))
                .filter(|&ty| self.has_function_type_of_instantiation(ty))
            else {
                continue;
            };
            let signature =
                *compared.get_or_insert_with(|| self.signature_without_inference(file, call));
            let is_compared_by_signatures = signature.is_none_or(|signature| {
                let parameters = self.sig_params(signature);
                let parameter = self.param_type_at(&parameters, index);
                self.compares_signatures_with(ty, parameter.unwrap_or(TypeId::ANY))
            });
            if is_compared_by_signatures {
                self.note_signatures_resolved(file, ty);
            }
        }
    }

    /// The signature that `resolveCall` chose for `call`, if it's a call of a signature that is declared without type
    /// parameters.
    fn signature_without_inference(&self, file: FileId, call: ExprId) -> Option<SigId> {
        if !matches!(self.hir(file)[call].kind, ExprKind::Call(_)) {
            return None;
        }
        let signature = self.cached_resolved_signature(file, call)?.sig?;
        let (of, function, _) = self.sig_decl(signature)?;
        let type_parameters = self.trees_of_any_file(of).hir[function].type_params;
        type_parameters.is_empty().then_some(signature)
    }

    /// Returns what is accessed if `e` is among `Program::accesses_of_any_in_cycles`, otherwise `e`. Checks the indexes in
    /// between.
    #[cold]
    #[inline(never)]
    fn check_access_of_any_in_cycle(&mut self, file: FileId, e: ExprId) -> ExprId {
        let hir = self.hir(file);
        let mut accessed = e;
        if e.is_some()
            && matches!(hir[e].kind, ExprKind::Dot { .. } | ExprKind::Index { .. })
            && (self.p.accesses_of_any_in_cycles)
                .get(&self.task, &(file, e))
                .is_some()
        {
            loop {
                accessed = match hir[accessed].kind {
                    ExprKind::Dot { obj, .. } => obj,
                    ExprKind::Index { obj, index, .. } => {
                        self.check_expression(file, index);
                        obj
                    }
                    _ => break,
                };
            }
        }
        accessed
    }

    /// The part of `check_expression` after `checkExpressionEx`. `ty` is the type of `e`.
    #[inline(never)]
    fn check_subexpressions(&mut self, file: FileId, e: ExprId, ty: TypeId) {
        let hir = self.hir(file);
        match hir.checked_kind(e) {
            ExprKind::Template { exprs, .. } | ExprKind::Array(exprs) => {
                for x in hir.ids(exprs) {
                    self.check_expression(file, x);
                }
                // `checkTemplateExpression`. `checkTaggedTemplateExpression` never reaches it.
                if matches!(hir[e].kind, ExprKind::Template { .. }) {
                    check_template_spans(self, file, exprs);
                }
            }
            // `resolveCall`: the type arguments of `super<T>()` are those of the `extends` clause.
            ExprKind::Call(c) | ExprKind::New(c) | ExprKind::TaggedTemplate(c) => {
                let serialization_level = self.serialization_level;
                if self.task.file == Some(file)
                    && self.signatures_resolved_with_errors_discarded.contains(&e)
                {
                    self.serialization_level = serialization_level.max(MAX_SERIALIZATION_LEVEL);
                }
                let callee = hir[c].callee;
                let is_resolved_before =
                    self.is_rechecking() && self.cached_resolved_signature(file, e).is_some();
                self.check_operand_of_call(file, callee, is_resolved_before);
                let orders_clones = self.orders_clones_as_created();
                // `resolveCall` resolves the signatures of the callee's type.
                if orders_clones
                    && callee.is_some()
                    && let Some(callee_type) = self.cached_type_of_expr(file, callee)
                {
                    self.note_signatures_resolved(file, callee_type);
                }
                if callee.is_none() || !matches!(hir[callee].kind, ExprKind::Super) {
                    self.check_type_nodes(file, hir.list_at(hir[c].type_args));
                }
                // The first check of an expression that `checkExpressionCached` hides a loop from hasn't hidden it. Whether
                // the call fails is needed below.
                if self.is_checking_in_flow_loop && !self.is_in_flow_loop() {
                    self.resolved_signature(file, e);
                }
                // `getCandidateForOverloadFailure` begins with `checkNodeDeferred(node)`.
                if (self.p.call_diagnostics)
                    .get_ref(&self.task, &(file, e))
                    .is_some()
                    || self.is_checking_in_flow_loop
                        && (self.checked_in_flow_loop).contains_key(&Query::ExprInFlowLoop(file, e))
                {
                    self.check_node_deferred(file, e);
                } else if ty == TypeId::SILENT_NEVER && self.is_silent_never_signature(file, e)
                    || self.is_super_call_without_candidates(file, e, callee)
                {
                    for x in hir.ids(hir[c].args) {
                        self.leave_unvisited(file, x);
                    }
                } else {
                    for x in hir.ids(hir[c].args) {
                        self.check_operand_of_call(file, x, is_resolved_before);
                    }
                    if orders_clones {
                        self.note_signatures_resolved_by_arguments(file, e);
                    }
                }
                self.serialization_level = serialization_level;
                if matches!(hir[e].kind, ExprKind::TaggedTemplate(_)) {
                    check_tagged_template(self, file, c);
                }
                // Otherwise `check_calls` does this after the walk.
                if self.is_checking_in_flow_loop {
                    self.check_call_like(file, e);
                }
            }
            ExprKind::BigInt(_) => self.check_grammar_big_int_literal(file, e),
            ExprKind::Object(props) => {
                for p in props.iter() {
                    if hir[p].kind == PropKind::Spread {
                        self.check_spread(file, e, p);
                    }
                    if let PropKey::Computed(key) = hir[p].key {
                        self.check_computed_name(file, key);
                    }
                    if matches!(hir[p].kind, PropKind::Getter | PropKind::Setter) {
                        self.check_node_deferred(file, hir[p].value);
                        continue;
                    }
                    let expr = self.checked_expression_of_literal_member(file, p);
                    self.check_expression(file, expr);
                }
            }
            // `checkFunctionExpressionOrObjectLiteralMethod`: `type_of_expr` has run
            // `contextuallyCheckFunctionExpressionOrObjectLiteralMethod`, with the contextual
            // signature that existed the first time it was evaluated.
            ExprKind::Fn(func) => {
                if hir[func].kind == FnKind::Expr {
                    self.check_collisions_for_declaration_name(file, e, hir[func].name);
                }
                // `checkObjectLiteralMethod`
                if hir[func].kind == FnKind::Method {
                    self.check_grammar_method(file, func);
                } else if !self.check_grammar_function_like_declaration(file, func)
                    && hir[func].kind == FnKind::Expr
                {
                    self.check_grammar_for_generator(file, func);
                }
                // `contextuallyCheckFunctionExpressionOrObjectLiteralMethod` checks the signature the first time, and that
                // check is in progress.
                if !self.is_checking_in_flow_loop || !self.context_checking.contains(file, func) {
                    self.check_signature_declaration(file, func);
                }
                self.check_node_deferred(file, e);
            }
            // `checkClassExpression`: `type_of_expr` has run `checkClassLikeDeclaration`.
            ExprKind::Class(_) => self.check_node_deferred(file, e),
            // `checkYieldExpression`
            ExprKind::Yield { value, .. } => {
                self.check_grammar_yield_expression(file, e);
                self.check_expression_after_cached(file, value);
                if matches!(hir[e].kind, ExprKind::Yield { star: false, .. }) {
                    check_yield_result(self, file, e);
                }
            }
            // `checkAwaitExpression`
            ExprKind::Await(x) => {
                self.check_grammar_await_expression(file, e);
                self.check_expression(file, x);
            }
            ExprKind::Super => self.mark_super_property_in_static_initializer(file, e),
            ExprKind::Regex { .. } => self.check_grammar_regular_expression_literal(file, e),
            ExprKind::Unary { op: UnOp::Void, .. } => self.check_node_deferred(file, e),
            ExprKind::Unary { operand: x, .. } => self.check_expression(file, x),
            // `checkAssertion`
            ExprKind::AsConst(x) => {
                self.check_type_assertion_syntax(file, e, x);
                self.check_expression(file, x);
                self.check_const_assertion(file, x);
            }
            // `checkImportCallExpression`
            ExprKind::ImportCall { args, .. } => {
                self.check_grammar_import_call_expression(file, e);
                for x in hir.ids(args) {
                    self.check_expression(file, x);
                }
            }
            // `checkAssertion`
            ExprKind::As { expr, ty } => {
                self.check_type_assertion_syntax(file, e, expr);
                self.check_expression(file, expr);
                self.check_type_node(file, ty);
                self.check_node_deferred(file, e);
            }
            // `checkSatisfiesExpression`
            ExprKind::Satisfies { expr, ty } => {
                self.check_type_node(file, ty);
                self.check_expression(file, expr);
                let source = self.type_of_expr(file, expr);
                check_satisfies(self, file, e, expr, source, ty, None);
            }
            // `checkExpressionWithTypeArguments`
            ExprKind::Instantiation { expr, type_args } => {
                let type_args = hir.list_at(type_args);
                self.check_type_nodes(file, type_args);
                self.check_expression(file, expr);
            }
            // `checkBinaryLikeExpression`: `checkDestructuringAssignment(left, checkExpression(right))`
            ExprKind::Assign {
                op: None,
                target,
                value,
            } if target.is_some()
                && matches!(hir[target].kind, ExprKind::Object(_) | ExprKind::Array(_))
                && !is_parenthesized(hir, target) =>
            {
                self.check_expression(file, value);
                self.check_destructuring_assignment_target(file, target);
                if !self.is_assignment_element_with_initializer(file, e) {
                    let source_type = self.type_of_expr(file, value);
                    // `checkExpressionEx`: `c.currentNode = node`
                    let saved = self.enter_source_element(CurrentNode::Expr(file, e));
                    self.check_destructuring_assignment(file, target, source_type);
                    self.current_source_element = saved;
                }
            }
            // `checkBinaryLikeExpression`. It iterates over the left spine, like TypeScript's
            // trampoline, so that a long chain (`a + b + c + ..`) doesn't recurse. The checks run
            // in the same order as with recursion.
            ExprKind::Binary { .. } => {
                // On the way down, run the start of this function for each operator on the spine.
                let mut spine: SmallVec<[ExprId; 8]> = SmallVec::new();
                spine.push(e);
                while let ExprKind::Binary { left, .. } = hir[spine[spine.len() - 1]].kind
                    && left.is_some()
                    && matches!(hir[left].kind, ExprKind::Binary { .. })
                {
                    let ty = self.type_of_expr(file, left);
                    if self.is_const_enum_object(ty) {
                        self.check_const_enum_access(file, left, ty);
                    }
                    spine.push(left);
                }
                // On the way up, check the leftmost operand, then each operator's right operand and
                // its own checks.
                let mut is_innermost = true;
                while let Some(e) = spine.pop() {
                    let ExprKind::Binary { op, left, right } = hir[e].kind else {
                        unreachable!()
                    };
                    if std::mem::take(&mut is_innermost) {
                        self.check_expression(file, left);
                    }
                    self.check_expression(file, right);
                    match op {
                        BinOp::And | BinOp::Or | BinOp::Nullish => {
                            self.check_testing_known_truthy_left_operand(file, e, op, left)
                        }
                        BinOp::Comma => self.check_comma_operator(file, e, left, right),
                        BinOp::Instanceof => {
                            check_instance_of_expression(self, file, e, left, right)
                        }
                        _ => {}
                    }
                }
            }
            ExprKind::Index { obj, index, .. } => {
                self.check_expression(file, obj);
                self.check_expression(file, index);
            }
            // `checkBinaryLikeExpression`: `checkAssignmentOperator`. `type_of_expr` handles it for
            // a compound assignment.
            ExprKind::Assign { target, value, .. } => {
                self.check_expression(file, target);
                self.check_expression(file, value);
                // `checkExpressionEx`: `c.currentNode = node`
                let saved = self.enter_source_element(CurrentNode::Expr(file, e));
                self.check_plain_assignment_operator(file, e, None);
                self.current_source_element = saved;
            }
            ExprKind::Cond { test, branches } => {
                let Branches { yes, no } = hir.branches(branches);
                self.check_expression(file, test);
                let body = Parent::Expr(yes);
                self.check_testing_known_truthy_callable_or_awaitable_or_enum_member_type(
                    file, test, body,
                );
                self.check_expression(file, yes);
                self.check_expression(file, no);
            }
            // `checkJsxFragment`
            ExprKind::Jsx(jsx) if hir[jsx].tag.is_none() => {
                self.check_jsx_element_deferred(file, jsx)
            }
            // `checkJsxElement`, `checkJsxSelfClosingElement`
            ExprKind::Jsx(_) => self.check_node_deferred(file, e),
            _ => {}
        }
    }

    /// `getTypeAtFlowNode`, `c.flowAnalysisDisabled = true`, for a reference `e` whose stored type
    /// is `errorType`. TypeScript doesn't store a reference's type, so a reference that a query
    /// checked earlier, and whose walk reached the depth limit, reaches the limit again.
    #[cold]
    fn reach_flow_depth_limit_again(&mut self, file: FileId, e: ExprId) {
        if self.bound(file).can_reach_flow_depth_limit()
            && (self.p.flows_too_deep.get(&self.task, &(file, e))).is_some()
        {
            self.disable_flow_analysis(file);
        }
    }

    /// True if `e` is the name of `{ e = 1 }` outside a destructuring pattern. There
    /// `checkShorthandPropertyAssignment` checks the `ObjectAssignmentInitializer` instead, so
    /// nothing resolves the name.
    pub(super) fn is_name_with_object_assignment_initializer(
        &self,
        file: FileId,
        e: ExprId,
    ) -> bool {
        let (hir, bound) = (self.hir(file), self.bound(file));
        let Parent::Expr(assignment) = bound.parent_of_expr(e) else {
            return false;
        };
        matches!(hir[assignment].kind, ExprKind::Assign { op: None, target, .. } if target == e)
            && matches!(bound.parent_of_expr(assignment), Parent::Prop(p)
                if hir[p].kind == PropKind::Shorthand
                    && bound.get_assignment_target(hir, bound.prop_owner[p.idx()]).is_none())
    }

    /// `checkDestructuringAssignment`, restricted to what it visits. A literal is destructured, and
    /// anything else, including a parenthesized literal, is an expression
    /// (`checkReferenceAssignment`). A target with a default is its own assignment.
    fn check_destructuring_assignment_target(&mut self, file: FileId, e: ExprId) {
        let hir = self.hir(file);
        if e.is_none() {
            return;
        }
        match hir[e].kind {
            ExprKind::Object(properties) if !is_parenthesized(hir, e) => {
                for (i, p) in properties.iter().enumerate() {
                    // A rest element that isn't last is rejected and not visited. Neither is a
                    // member that isn't a property assignment, nor its name.
                    let continues = match hir[p].kind {
                        PropKind::Init | PropKind::Shorthand => true,
                        PropKind::Spread => i + 1 == properties.len(),
                        _ => false,
                    };
                    match hir[p].key {
                        PropKey::Computed(key) if continues => self.check_computed_name(file, key),
                        PropKey::Computed(key) => self.leave_unvisited(file, key),
                        _ => {}
                    }
                    if continues {
                        self.check_destructuring_assignment_target(file, hir[p].value);
                    }
                }
            }
            ExprKind::Array(elements) if !is_parenthesized(hir, e) => {
                for (i, element) in hir.ids(elements).enumerate() {
                    match hir[element].kind {
                        ExprKind::Spread(rest) => {
                            let has_default =
                                matches!(hir[rest].kind, ExprKind::Assign { op: None, .. })
                                    && !is_parenthesized(hir, rest);
                            if i + 1 == elements.len() && !has_default {
                                self.check_destructuring_assignment_target(file, rest);
                            }
                        }
                        _ => self.check_destructuring_assignment_target(file, element),
                    }
                }
            }
            _ => self.check_expression(file, e),
        }
    }

    /// `checkJsxElementDeferred`, `checkJsxSelfClosingElementDeferred`
    fn check_jsx_element_deferred(&mut self, file: FileId, jsx: JsxId) {
        let hir = self.hir(file);
        let component = |c: &Self, tag: ExprId| match tag.some() {
            Some(tag) if c.jsx_intrinsic_tag_name(file, tag).is_none() => tag,
            _ => ExprId::NONE,
        };
        self.check_expression(file, component(self, hir[jsx].tag));
        self.check_type_nodes(file, hir[jsx].type_args);
        let first = hir[jsx].attrs.iter().next();
        let element = first.map(|p| self.bound(file).prop_owner[p.idx()]);
        let is_never_checked =
            element.is_some_and(|e| self.are_jsx_attributes_never_checked(file, e));
        for p in hir[jsx].attrs.iter() {
            let value = hir[p].value;
            if is_never_checked {
                if value.is_some() {
                    let start = self.start_of(file, value);
                    self.never_check(file, start, self.end_of_expr(file, value));
                }
                continue;
            }
            self.check_expression(file, value);
            if hir[p].kind == PropKind::Spread {
                self.check_spread(file, self.bound(file).prop_owner[p.idx()], p);
            }
        }
        self.check_expression(file, component(self, hir[jsx].close_tag));
        for x in hir.ids(hir[jsx].children) {
            self.check_expression(file, x);
        }
    }
}

/// FOR SPEED: true if `checkSourceElement(node)` leaves nothing for `getTypeFromTypeNode(node)` to
/// resolve, so `getTypeOfSymbol` of the property that `node` annotates can't close a cycle.
/// `checkTypeOperator`, `checkConditionalType`, `checkArrayType` and `checkJSDocType` visit the
/// children and don't request the type of `node`.
fn is_resolved_by_check_source_element(hir: &File, mut node: TypeNodeId) -> bool {
    // The parser builds `T[][][]..` in a loop, so nothing bounds its depth.
    while node.is_some()
        && let TypeNodeKind::Array(of) | TypeNodeKind::Readonly(of) = hir[node].kind
    {
        node = of;
    }
    node.is_some()
        && !matches!(
            hir[node].kind,
            TypeNodeKind::Keyof(_) | TypeNodeKind::Cond { .. } | TypeNodeKind::JSDoc { .. }
        )
}
