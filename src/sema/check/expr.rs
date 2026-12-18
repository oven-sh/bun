//! Computes expression types.

use super::call::AllowMembers;
use super::context::PatternNames;
use super::errors::{both_are_bigint_like, can_be_equal, can_be_ordered, may_be_added};
use super::errors_operators::{
    check_instance_of_expression, check_satisfies, is_literal_expression_of_object,
    language_version,
};
use super::infer::Inference;
use super::services::SignatureKind;
use super::shape::{Access, Found, FoundProperty, SymbolOfSpread};
use super::*;
use crate::bind::{Decl, FnOwner, MemberOwner, Parent, PatParent, ScopeId, SymbolId};
use crate::check::errors_jsx::JsxFactory;
use crate::util::SharedSort;
use bun_sort::SortByNumber;
use smallvec::SmallVec;
use std::ops::ControlFlow;

/// See `Checker::pattern_implying_contextual_type`.
#[derive(Copy, Clone, PartialEq, Eq)]
enum PatternKind {
    Binding,
    Assignment,
}

#[derive(Copy, Clone)]
enum WalkOutwards {
    ConstContext,
    AssignmentTarget,
    ImplyingPattern,
    CallArgument,
}

impl WalkOutwards {
    const COUNT: u32 = 4;
}

/// Whether `e` is inside `literal`, by their positions. `None` if they share a boundary, as they can
/// where a bracket is missing.
fn is_strictly_around(hir: &File, literal: ExprId, e: ExprId) -> Option<bool> {
    let (outer, inner) = (&hir[literal], &hir[e]);
    if literal == e {
        return Some(false);
    }
    if outer.pos == inner.pos
        || outer.end == inner.end
        || outer.pos == inner.end
        || outer.end == inner.pos
    {
        return None;
    }
    Some(outer.pos < inner.pos && inner.end < outer.end)
}

/// The facts `checkObjectLiteral` computes about the literal before its member loop.
#[derive(Copy, Clone)]
struct ObjectLiteralContext {
    /// `inDestructuringPattern`
    in_destructuring_pattern: bool,
    /// `contextualType`, if `contextualTypeHasPattern` is set and the pattern doesn't have
    /// `ObjectFlagsObjectLiteralPatternWithComputedProperties`.
    implied: Option<TypeId>,
    /// `inConstContext`
    in_const_context: bool,
}

#[derive(Default)]
struct ReplacedMembers {
    places: crate::util::FxHashMap<Atom, usize>,
    replaced: Vec<usize>,
}

impl ReplacedMembers {
    fn note_member(&mut self, name: Atom, place: usize) {
        if let Some(earlier) = self.places.insert(name, place) {
            self.replaced.push(earlier);
        }
    }

    fn drop_from(&mut self, members: &mut Shape<'_>) {
        self.places.clear();
        if self.replaced.is_empty() {
            return;
        }
        self.replaced.sort_numbers();
        let mut replaced = self.replaced.drain(..).peekable();
        let mut place = 0;
        members.props.retain(|_| {
            let is_replaced = replaced.next_if_eq(&place).is_some();
            place += 1;
            !is_replaced
        });
    }
}

/// The types `checkPropertyAccessExpressionOrQualifiedName` computes first.
#[derive(Copy, Clone)]
pub(super) struct LeftOfPropertyAccess {
    /// `leftType`
    pub(super) left: TypeId,
    /// `widenedType`
    pub(super) widened: TypeId,
    /// `apparentType`
    pub(super) apparent: TypeId,
    /// Set if `isAnyLike`. It's `errorType` or `apparentType`, and it's the type of the whole
    /// access.
    pub(super) any_like: Option<TypeId>,
}

/// True if the receiver of `call` has a call in it, as in `a.b().c()`.
fn has_call_in_receiver(hir: &File, call: CallId) -> bool {
    let mut at = hir[call].callee;
    while at.is_some() {
        at = match hir[at].kind {
            ExprKind::Call(_) => return true,
            ExprKind::Dot { obj, .. } | ExprKind::Index { obj, .. } => obj,
            ExprKind::NonNull(x) => x,
            _ => return false,
        };
    }
    false
}

impl<'p, 's> Checker<'p, 's> {
    /// `getQuickTypeOfExpression`
    pub(super) fn quick_type_of_expr(&mut self, file: FileId, e: ExprId) -> Option<TypeId> {
        if e.is_none() {
            return None;
        }
        let hir = self.hir(file);
        match hir[e].kind {
            ExprKind::Await(x) => {
                let ty = self.quick_type_of_expr(file, x)?;
                Some(self.awaited(ty))
            }
            ExprKind::New(_) => self.quick_type_of_new(file, e),
            ExprKind::Call(_) => self.quick_type_of_call(file, e),
            // The operand isn't checked. `x as const` is `ExprKind::AsConst`.
            ExprKind::As { ty, .. } => Some(self.type_from_node(file, ty)),
            // `IsLiteralExpression(node) || IsBooleanLiteral(node)`. tsgo's `node` still has its
            // parentheses, so a parenthesized literal doesn't match.
            ExprKind::Number(_)
            | ExprKind::BigInt(_)
            | ExprKind::String(_)
            | ExprKind::JsxText(_)
            | ExprKind::Regex { .. }
            | ExprKind::True
            | ExprKind::False
                if !is_parenthesized(hir, e) =>
            {
                Some(self.type_of_expr(file, e))
            }
            ExprKind::Template { exprs } if exprs.is_empty() && !is_parenthesized(hir, e) => {
                Some(self.type_of_expr(file, e))
            }
            _ => None,
        }
    }

    /// `checkExpression`, or `checkExpressionEx` when `e`'s parent is checked under a mode that it
    /// passes down.
    pub fn type_of_expr(&mut self, file: FileId, e: ExprId) -> TypeId {
        let check_mode = self.check_mode();
        if check_mode.is_empty() || e.is_none() {
            return self.check_expression_worker(file, e);
        }
        cold_path();
        // `getTypeOfExpression(e)` doesn't check `e` on behalf of its parent.
        if self.type_only_node == Some((file, e)) {
            return self.check_expression_ex(file, e, check_mode);
        }
        let check_mode = self.check_mode_passed_to(file, e, check_mode);
        self.check_expression_ex(file, e, check_mode)
    }

    /// Returns the `checkMode` that `e` gets from its parent, which is checked under `check_mode`.
    /// Mirrors what the function that `checkExpressionWorker` calls for the parent passes down.
    fn check_mode_passed_to(&self, file: FileId, e: ExprId, check_mode: CheckMode) -> CheckMode {
        let hir = self.hir(file);
        match self.bound(file).parent_of_expr(e) {
            Parent::Prop(p) if hir[p].kind == PropKind::Spread => {
                check_mode & CheckMode::INFERENTIAL
            }
            Parent::Prop(_) => check_mode,
            Parent::Expr(parent) if parent.is_some() => match hir[parent].kind {
                ExprKind::Array(_)
                | ExprKind::Spread(_)
                | ExprKind::Cond { .. }
                | ExprKind::Binary { .. }
                | ExprKind::Assign { .. }
                | ExprKind::As { .. }
                | ExprKind::AsConst(_) => check_mode,
                ExprKind::Jsx(j) if hir.ids(hir[j].children).any(|child| child == e) => check_mode,
                _ => CheckMode::empty(),
            },
            _ => CheckMode::empty(),
        }
    }

    /// `checkExpressionEx`, for contexts where expressions are rechecked.
    pub(super) fn check_expression_ex(
        &mut self,
        file: FileId,
        e: ExprId,
        check_mode: CheckMode,
    ) -> TypeId {
        let mode_outside = std::mem::replace(&mut self.mode_of_recheck, check_mode);
        let ty = self.check_expression_worker(file, e);
        self.mode_of_recheck = mode_outside;
        if check_mode.intersects(CheckMode::INFERENTIAL | CheckMode::SKIP_GENERIC_FUNCTIONS) {
            self.instantiate_type_with_single_generic_call_signature(file, e, ty, check_mode)
        } else {
            ty
        }
    }

    /// `instantiateTypeWithSingleGenericCallSignature`, after its first rule.
    #[inline(never)]
    pub(super) fn instantiate_type_with_single_generic_call_signature(
        &mut self,
        file: FileId,
        e: ExprId,
        ty: TypeId,
        check_mode: CheckMode,
    ) -> TypeId {
        // `checkExpressionEx` restores `currentNode` after this function returns.
        let outer_expression = self
            .expression_without_query
            .replace((CurrentNode::Expr(file, e), self.stack.len()));
        let ty = self.instantiate_single_generic_signature(file, e, ty, check_mode);
        self.expression_without_query = outer_expression;
        ty
    }

    #[inline]
    fn instantiate_single_generic_signature(
        &mut self,
        file: FileId,
        e: ExprId,
        ty: TypeId,
        check_mode: CheckMode,
    ) -> TypeId {
        self.signature_requests_for_inference.push(self.stack.len());
        let call_signature = self.single_signature(ty, SignatureKind::Call, AllowMembers::Yes);
        let kind = match call_signature {
            Some(_) => SignatureKind::Call,
            None => SignatureKind::Construct,
        };
        let signature = call_signature
            .or_else(|| self.single_signature(ty, SignatureKind::Construct, AllowMembers::Yes));
        self.signature_requests_for_inference.pop();
        let Some(signature) = signature else {
            return ty;
        };
        let type_params = self.sig_type_params(signature);
        if type_params.is_empty() {
            return ty;
        }
        let Some(contextual_type) =
            self.apparent_type_of_contextual_type(file, e, ContextFlags::NO_CONSTRAINTS)
        else {
            return ty;
        };
        let non_null = self.non_nullable(contextual_type);
        let Some(contextual_signature) = self.single_signature(non_null, kind, AllowMembers::No)
        else {
            return ty;
        };
        if !self.sig_type_params(contextual_signature).is_empty() {
            return ty;
        }
        let level = self.get_inference_context(file, e);
        if check_mode.contains(CheckMode::SKIP_GENERIC_FUNCTIONS) {
            // `skippedGenericFunction`
            if check_mode.contains(CheckMode::INFERENTIAL)
                && let Some(level) = level
                && let Some(n) = &mut self.inference_contexts[level].context
            {
                n.skipped_generic_function = true;
            }
            return self.any_function_type();
        }
        let Some(level) = level else {
            return ty;
        };
        let instantiated = self.with_inference_context(level, |c, n| {
            let returns_plain_function = n.sig.is_some_and(|sig| {
                let returned = c.sig_return(sig);
                c.single_call_or_construct_signature(returned)
                    .is_some_and(|(s, _)| c.sig_type_params(s).is_empty())
            });
            if returns_plain_function
                && let Some(unique) = c.unique_type_params(
                    &n.inferred_type_params,
                    &type_params,
                    ((file.0 as usize) << 32) | e.0 as usize,
                )
            {
                let instantiated = if unique[..] == type_params[..] {
                    signature
                } else {
                    // Each `getUniqueTypeParameters` call creates new type parameters whose
                    // constraints aren't resolved yet.
                    for (renamed, declared) in unique.iter().zip(&type_params) {
                        if renamed != declared {
                            c.unresolved_renamed_params.insert(*renamed);
                        }
                    }
                    c.pinned_restrictive_instantiations.clear();
                    c.links.forget_restrictive_instantiations();
                    c.with_own_type_params(signature, &type_params, &unique)
                };
                if c.adopt_generic_argument(n, instantiated, contextual_signature) {
                    n.inferred_type_params.extend(unique);
                    return c.without_filling_in_type_arguments(instantiated);
                }
            }
            // `instantiateSignatureInContextOf`. `applyToParameterTypes` reads as many parameters
            // of the contextual signature as `signature` has.
            let (expected, signature_params) =
                (c.sig_params(contextual_signature), c.sig_params(signature));
            let has_rest = c.effective_rest_type(&signature_params).is_some();
            let count = c.parameter_count(&signature_params) - usize::from(has_rest);
            let mut read: SmallVec<[TypeId; 8]> = SmallVec::new();
            if c.sig_this_type(signature).is_some() {
                c.read_this_parameter_of_instantiation(contextual_signature, &mut read);
            }
            for (i, param) in expected.iter().enumerate() {
                if has_rest || i < count {
                    c.read_parameter_of_instantiation(contextual_signature, param, &mut read);
                }
            }
            let source =
                c.instantiate_signature_in_inference_context(n, contextual_signature, &read, true);
            c.instantiate_sig_in_context(signature, source, false, &mut |c, s, t| {
                c.is_assignable(s, t)
            })
        });
        match instantiated {
            Some(instantiated) => self.type_of_signature(instantiated, kind),
            None => ty,
        }
    }

    /// Returns `e`'s cached type.
    #[inline]
    pub(super) fn cached_type_of_expr(&mut self, file: FileId, e: ExprId) -> Option<TypeId> {
        self.p.expr_types.get(&self.task, &(file, e))
    }

    /// `links.resolvedType = c.checkExpressionEx(..)`. When two visits of `e` nest, the outer one
    /// assigns last.
    #[inline]
    fn cache_type_of_expr(&mut self, file: FileId, e: ExprId, ty: TypeId, stored: Stored) {
        self.p.expr_types.rewrite(&self.task, (file, e), ty, stored);
    }

    /// See `cached_in_cycles`. `leave` has just returned `Err` for `e`.
    #[cold]
    fn note_cached_in_cycle(&mut self, file: FileId, e: ExprId, ty: TypeId) {
        let Some(serial) = self.left_frame.as_ref().map(|frame| frame.serial) else {
            return;
        };
        if !self.hir(file).is_js() || !self.is_in_cached_expression(file, e) {
            return;
        }
        let outermost = self.frames.first().map_or(serial, |frame| frame.serial);
        let cached = self.cached_in_cycles.entry(file).or_default();
        if cached.last().is_some_and(|it| it.0 < outermost) {
            cached.clear();
        }
        cached.push((serial, CachedInCycle::Expr(e), ty));
    }

    /// `note_cached_in_cycle` for a member of an object literal in a JavaScript file.
    #[cold]
    fn note_member_cached_in_cycle(&mut self, file: FileId, p: PropId, ty: TypeId) {
        let hir = self.hir(file);
        if let Some(serial) = self.left_frame.as_ref().map(|frame| frame.serial)
            && hir.is_js()
            && matches!(hir[p].kind, PropKind::Init | PropKind::Shorthand)
            && hir[p].value.is_some()
            && self.is_in_cached_expression(file, hir[p].value)
        {
            let cached = self.cached_in_cycles.entry(file).or_default();
            cached.push((serial, CachedInCycle::Member(p), ty));
        }
    }

    /// True if `checkExpressionCached` stores the type of `e` or of an expression around it, so that nothing checks `e`
    /// again.
    fn is_in_cached_expression(&self, file: FileId, e: ExprId) -> bool {
        let hir = self.hir(file);
        let mut node = hir.node(e);
        while node.is_some() && !hir.kind(node).is_function_like() {
            if let NodeData::Expr(around) = hir.data(node) {
                if self.is_checked_by_check_expression_cached(file, around) {
                    return !self.is_return_checked_again(file, around);
                }
                match self.bound(file).parent_of_expr(around) {
                    // `getTypeFromPropertyDescriptor`
                    Parent::Expr(call)
                        if crate::bind::define_property_call(hir, call).is_some()
                            && let ExprKind::Call(c) = hir[call].kind
                            && hir.id_at(hir[c].args, 2) == around =>
                    {
                        return true;
                    }
                    // `checkRightHandSideOfForOf`, which `checkForOfStatement` calls only if nothing is declared.
                    Parent::Stmt(s)
                        if s.is_some()
                            && let StmtKind::ForOf { left, expr, .. } = hir[s].kind
                            && expr == around =>
                    {
                        return matches!(hir[left].kind, StmtKind::Var(_));
                    }
                    _ => {}
                }
            }
            node = hir.parent(node);
        }
        false
    }

    /// tsc caches a `return` statement's expression without its parentheses, so the walk checks it again. It caches an
    /// initializer with its parentheses.
    fn is_return_checked_again(&self, file: FileId, e: ExprId) -> bool {
        matches!(
            self.bound(file).parent_of_expr(e),
            crate::bind::Parent::Stmt(_)
        ) && (is_parenthesized(self.hir(file), e)
            || !self.context_checking.is_empty()
                && (self.get_containing_function(file, e))
                    .is_some_and(|func| self.infers_return_type_with_check_mode(file, func)))
    }

    /// Removes the `cached_in_cycles` of `file` whose frames began after `serial`. They're the last ones, because frames nest.
    pub(super) fn take_cached_in_cycle(
        &mut self,
        file: FileId,
        serial: u64,
    ) -> Vec<(u64, CachedInCycle, TypeId)> {
        let Some(cached) = self.cached_in_cycles.get_mut(&file) else {
            return Vec::new();
        };
        let before = cached.iter().rposition(|it| it.0 <= serial);
        cached.split_off(before.map_or(0, |i| i + 1))
    }

    /// Stores the `cached_in_cycles` of `file` whose frames began after `serial`. The first type wins.
    pub(super) fn cache_types_of_exprs_in_cycle(&mut self, file: FileId, serial: u64) {
        for (_, node, ty) in self.take_cached_in_cycle(file, serial) {
            let e = match node {
                CachedInCycle::Expr(e) => e,
                CachedInCycle::Member(p) => self.hir(file)[p].value,
            };
            if self.task.file != Some(file) && self.has_side_effect_for_check_file(file, e) {
                continue;
            }
            match node {
                CachedInCycle::Expr(e) => {
                    (self.p.expr_types).insert(&self.task, (file, e), ty, Stored::new());
                }
                CachedInCycle::Member(p) => {
                    (self.p.literal_prop_types).insert(&self.task, (file, p), ty, Stored::new());
                }
            }
        }
    }

    /// True if evaluating `e` has a side effect on the checker that `check_file` reads in a later
    /// pass over `file` (`deferred_nodes`, `unresolved_identifiers`). A cache hit would skip the
    /// side effect, so only the task checking `file` stores the entry and every other task
    /// re-evaluates `e`. A class expression also checks its decorators and heritage clauses, which
    /// nothing else visits.
    #[cold]
    fn has_side_effect_for_check_file(&self, file: FileId, e: ExprId) -> bool {
        match self.hir(file)[e].kind {
            ExprKind::Jsx(_) | ExprKind::Class(_) => true,
            ExprKind::Ident(_) => {
                let mut noted = self.unresolved_identifiers.iter();
                noted.any(|it| it.0 == file && it.1 == e)
            }
            _ => false,
        }
    }

    /// `checkExpressionWorker`
    #[inline]
    fn check_expression_worker(&mut self, file: FileId, e: ExprId) -> TypeId {
        // A required expression is missing from the source.
        if e.is_none() {
            return TypeId::UNRESOLVED;
        }
        // tsgo gets to `checkExpressionEx` even if `e` is only checked once here.
        if self.is_rechecking() {
            self.reset_instantiation_count();
        }
        let is_rechecked = self.is_rechecked(file, e);
        if !is_rechecked
            && self.contextual_binding_patterns.is_empty()
            && let Some(known) = self.cached_type_of_expr(file, e)
        {
            return known;
        }
        self.type_of_expr_on_cache_miss(file, e, is_rechecked)
    }

    /// True if `e` is rechecked without caching. tsgo rechecks everything in an argument for every
    /// contextual type it pushes. Flow analysis runs on identifiers, `this` and access expressions,
    /// and an access's object and key have no contextual type. Their type is the same under every
    /// contextual type, so they're checked once, unless a type parameter is in scope:
    /// `getNarrowableTypeForReference` may substitute a type parameter's constraint, depending on
    /// the check mode and `hasContextualTypeWithNoGenericTypes`. It does the same for `this["p"]`
    /// and `keyof this`, and every method has a `this` type in scope. There the single check
    /// detects the substitution, see `is_reference_to_recheck`. The next walk after one that ended
    /// with an incomplete type may compute another type too.
    #[inline]
    fn is_rechecked(&mut self, file: FileId, e: ExprId) -> bool {
        self.is_rechecking()
            && (self.contextual.has_only_caches() || self.depends_on_pushed_type(file, e))
    }

    fn depends_on_pushed_type(&mut self, file: FileId, e: ExprId) -> bool {
        if !matches!(
            self.hir(file)[e].kind,
            ExprKind::Ident(_) | ExprKind::This | ExprKind::Dot { .. } | ExprKind::Index { .. }
        ) || self.is_checked_with_incomplete_walk(file, e)
        {
            return true;
        }
        if !self.hir(file).type_params.is_empty() {
            let scope = self.enclosing_scope_of_expr(file, e);
            if self
                .type_params_in_scope(file, scope)
                .iter()
                .any(|&p| matches!(self.data(p), TypeData::TypeParam(..)))
            {
                return true;
            }
        }
        // `sig.typeParameters = context.typeParameters`
        let mut func = self.enclosing_fn_of_expr(file, e).unwrap_or(FnId::NONE);
        while func.is_some() {
            if let Some(Some(sig)) = self.context_checked(file, func)
                && !self.sig_type_params(sig).is_empty()
            {
                return true;
            }
            func = self.bound(file).fns[func.idx()].enclosing;
        }
        false
    }

    /// True if the innermost frame `may_substitute_constraints`. That frame belongs to a reference
    /// that's checked once, in `CheckModeNormal`, while its parent is rechecked. In that case its
    /// diagnostics are dropped, none of its results are stored, and the caller rechecks the
    /// reference.
    fn is_reference_to_recheck(&mut self) -> bool {
        let Some(frame) = self.frames.last_mut() else {
            return false;
        };
        if frame.may_substitute_constraints {
            frame.marks.drop_reported();
        }
        frame.may_substitute_constraints
    }

    #[inline(never)]
    fn known_type_of_rechecked_expr(&mut self, file: FileId, e: ExprId) -> Option<TypeId> {
        if let Some(&known) = self.rechecked_exprs.get(&(file, e)) {
            return Some(known);
        }
        let raw = self.provisional_unassigned_type(Query::Expr(file, e))?;
        Some(TypeId(raw as u32))
    }

    /// `checkExpressionWorker` for an `e` that isn't missing and whose type isn't cached or may be
    /// rechecked.
    fn type_of_expr_on_cache_miss(
        &mut self,
        file: FileId,
        e: ExprId,
        is_rechecked: bool,
    ) -> TypeId {
        if is_rechecked
            || self.is_rechecking()
            || !self.declared_index_infos_in_progress.is_empty()
            || !self.contextual_binding_patterns.is_empty()
            || !self.provisional.is_empty()
            || self.check_in_flow_loop.is_some()
            || self.is_flow_loop_or_exhaustive_state_in_progress()
        {
            cold_path();
            return self.check_expression_in_any_state(file, e, is_rechecked);
        }
        self.check_expression_and_cache::<true>(file, e, false)
    }

    #[inline(never)]
    fn check_expression_in_any_state(
        &mut self,
        file: FileId,
        e: ExprId,
        is_rechecked: bool,
    ) -> TypeId {
        self.check_expression_and_cache::<false>(file, e, is_rechecked)
    }

    /// FOR SPEED: `IS_PLAIN` means that nothing is rechecked and that no pattern's implied type, no
    /// index signature of a class, no loop and no provisional result is in progress. Nearly every
    /// expression is checked in that state, and the tests for the other states are compiled out.
    #[inline(always)]
    fn check_expression_and_cache<const IS_PLAIN: bool>(
        &mut self,
        file: FileId,
        e: ExprId,
        is_rechecked: bool,
    ) -> TypeId {
        let is_rechecked = !IS_PLAIN && is_rechecked;
        let is_checked_once = !IS_PLAIN && !is_rechecked && self.is_rechecking();
        // `getTypeFromBindingElement` rechecks a pattern's defaults every time it computes the type
        // the pattern implies for its initializer. The pattern's names are typed as any during
        // that, so the result isn't valid for other callers.
        let is_memoised = is_rechecked && self.contextual_binding_patterns.is_empty();
        if is_memoised && let Some(known) = self.known_type_of_rechecked_expr(file, e) {
            return known;
        }
        let mut is_uncached = is_rechecked;
        let mut visible_from = self.resolution_start;
        // `checkExpression` has no re-entrancy guard. If an expression was being checked when a
        // class's members were requested and their index signatures re-enter it, it's checked
        // again, and this time it finds the members resolved (`resolveDeclaredMembers`).
        if !IS_PLAIN && let Some(&(floor, ..)) = self.declared_index_infos_in_progress.last() {
            cold_path();
            visible_from = visible_from.max(floor);
        }
        if !IS_PLAIN && !self.contextual_binding_patterns.is_empty() {
            cold_path();
            // `getTypeFromBindingElement` checks the pattern's defaults with `checkExpressionWithContextualType`,
            // which neither reads nor assigns `links.resolvedType`, and the pattern's names are
            // `nonInferrableAnyType` in them. Only what `checkExpressionCached` checks there has a stored type.
            if let Some(floor) = self.contextual_pattern_floor(file, e) {
                is_uncached |= !self.is_check_expression_cached_in_pattern(file, e);
                visible_from = visible_from.max(floor.min(self.stack.len()));
            }
            if !is_uncached && let Some(known) = self.cached_type_of_expr(file, e) {
                return known;
            }
        }
        if !IS_PLAIN
            && !is_uncached
            && let Some(raw) = self.provisional(Query::Expr(file, e))
        {
            return TypeId(raw as u32);
        }
        // Resolving the enclosing calls may already have computed it.
        if !is_rechecked
            && self.prepare_query_for_expr(file, e)
            && !is_uncached
            && let Some(known) = self.cached_type_of_expr(file, e)
        {
            return known;
        }
        if !self.reporting_nonexistent.is_empty() {
            cold_path();
            if let Some(ty) = self.type_of_access_being_reported(file, e) {
                return ty;
            }
        }
        if !IS_PLAIN && self.is_flow_loop_or_exhaustive_state_in_progress() {
            cold_path();
            if !is_uncached
                && !self.flow_loop_checks.is_empty()
                && let Some(ty) = self.type_of_flow_loop_check(file, e)
            {
                return ty;
            }
            let before = (self.work, self.interruptions());
            if let Some(ty) = self.recheck_in_flow_loop(file, e, is_rechecked) {
                if !is_uncached && !self.flow_loop_checks.is_empty() {
                    self.note_type_in_flow_loop(file, e, ty, before);
                }
                return ty;
            }
        }
        let before = (self.work, self.interruptions());
        let hir = self.hir(file);
        let kind = hir.checked_kind(e);
        match kind {
            ExprKind::Binary { left, .. }
                if left.is_some() && matches!(hir[left].kind, ExprKind::Binary { .. }) =>
            {
                cold_path();
                self.resolve_chain_innermost_first(file, e);
            }
            ExprKind::Call(call) if has_call_in_receiver(hir, call) => {
                self.resolve_chain_innermost_first(file, e);
            }
            // `checkNonNullExpression(expr)`: the object is checked in `CheckModeNormal`.
            ExprKind::Dot { obj, .. }
                if !is_rechecked && matches!(hir.checked_kind(obj), ExprKind::Dot { .. }) =>
            {
                let outer = self.suspend_recheck();
                self.resolve_chain_innermost_first(file, e);
                self.end_recheck(outer);
            }
            _ => {}
        }
        // `checkWithStatement` doesn't check the body.
        if !hir.with_bodies.is_empty() && hir.is_in_with(hir[e].pos) {
            cold_path();
            self.keep_until_checked();
        }
        // `checkExpressionEx`
        self.reset_instantiation_count();
        let (ty, stored, may_be_nested) = match self.type_of_plain_literal(hir, kind) {
            Some(ty) => (ty, Some(Stored::new()), true),
            None => {
                // `checkExpressionWithContextualType` has no re-entrancy guard. A visit that began
                // before the pattern's implied type was requested used the declared types of its
                // names, so this visit takes a different path.
                let resolution_start = self.resolution_start;
                if !IS_PLAIN {
                    self.resolution_start = visible_from;
                }
                let entered = self.enter(Query::Expr(file, e));
                if !IS_PLAIN {
                    self.resolution_start = resolution_start;
                }
                if !entered {
                    return TypeId::UNRESOLVED;
                }
                let ty = match hir[e].kind {
                    ExprKind::Ident(name) if IS_PLAIN => self.type_of_identifier(file, e, name),
                    _ => self.type_of_entered_expr(file, e, is_rechecked),
                };
                if is_checked_once && self.is_reference_to_recheck() {
                    cold_path();
                    let _ = self.leave(Query::Expr(file, e));
                    return self.type_of_expr_on_cache_miss(file, e, true);
                }
                if is_uncached
                    && self.inference_contexts.len() != self.context_free_level
                    && !(self.frames.last()).is_some_and(|it| it.is_stored_by_nested_visit)
                {
                    self.drop_reported();
                }
                if !is_uncached && self.is_innermost_tainted() {
                    cold_path();
                    self.keep_type_of_returned_expression_in_cycle(file, e, ty);
                }
                let (is_final, may_be_nested) = match self.frames.last() {
                    Some(it) => (
                        it.in_place_members == InPlaceMembers::Unread,
                        it.next_of_class != 0,
                    ),
                    None => (true, true),
                };
                let is_checked_again = (self.frames.last())
                    .is_some_and(|it| it.in_place_members == InPlaceMembers::ReadAndCheckedAgain);
                if !is_final && !self.checks_around_failed_calls.is_empty() {
                    cold_path();
                    self.end_check_around_failed_call();
                }
                let left = self.leave(Query::Expr(file, e));
                if let Err(open) = left {
                    cold_path();
                    if !is_uncached {
                        if !self.flow_loop_checks.is_empty() {
                            self.note_type_in_flow_loop(file, e, ty, before);
                        }
                        if !self.is_left_with_errors() {
                            self.note_cached_in_cycle(file, e, ty);
                        }
                        self.cache_provisionally(Query::Expr(file, e), u64::from(ty.0), open);
                        if is_checked_again {
                            self.hide_provisional_from_call_in_progress(Query::Expr(file, e));
                        }
                    } else if is_memoised && self.has_left_unassigned_type() {
                        self.cache_provisionally(Query::Expr(file, e), u64::from(ty.0), open);
                    }
                }
                let stored = match left {
                    Ok(stored) if is_final => Some(stored),
                    _ => {
                        cold_path();
                        // The rest of the same `checkExpressionEx` finds it.
                        if !is_final && !self.type_only_roots.is_empty() {
                            self.keep_type_under_type_only_root(file, e, ty);
                        }
                        None
                    }
                };
                (ty, stored, may_be_nested)
            }
        };
        if let Some(stored) = stored
            && !is_uncached
            && (self.task.file == Some(file) || !self.has_side_effect_for_check_file(file, e))
        {
            self.cache_type_of_expr(file, e, ty, stored);
            if may_be_nested {
                self.note_stored_by_nested_visit(Query::Expr(file, e));
            }
            if self.serialization_level >= super::sink::MAX_SERIALIZATION_LEVEL {
                self.note_cached_discarding(file, e);
            } else if !self.expressions_cached_with_errors_discarded.is_empty()
                && self.task.file == Some(file)
            {
                cold_path();
                // An outer check of `e`, around the one that assigned first, did report its errors.
                self.expressions_cached_with_errors_discarded
                    .retain(|&it| it != e);
            }
        }
        if stored.is_some() && is_memoised {
            self.rechecked_exprs.insert((file, e), ty);
        }
        ty
    }

    /// `checkExpressionCached` assigns `links.resolvedType` no matter what's in progress, and `checkReturnStatement`
    /// finds it. Where `popTypeResolution` finds a cycle, `getReturnTypeOfSignature` resolves to `anyType`, and the
    /// returned expression keeps its type and isn't checked again, when `this` or a parameter may have another type.
    /// So the innermost frame, of `e` with the type `ty`, is final if it's directly under such a resolution and depends
    /// on nothing but cycles.
    #[inline(never)]
    fn keep_type_of_returned_expression_in_cycle(&mut self, file: FileId, e: ExprId, ty: TypeId) {
        if !self.type_only_roots.is_empty() {
            self.note_type_of_node_in_cycle(file, e, ty);
        }
        let [.., resolution, returned] = &self.frames[..] else {
            return;
        };
        let since = |at: u64| at >= returned.serial;
        let is_initializer = matches!(self.stack[self.stack.len() - 2], Query::Pat(..));
        if !resolution.circular
            || returned.incomplete_flow
            || since(self.limit_at)
            || since(self.rejected_at)
            || since(self.any_signature_read_at)
            || since(self.members_in_place_hit_at)
            || !self.check_mode().is_empty()
            || self.is_under_eager_request_without_result()
            || !match self.stack[self.stack.len() - 2] {
                Query::Return(..) | Query::Pat(..) => true,
                // `getTypeOfAccessors` calls `getReturnTypeFromBody` itself.
                Query::LiteralProp(of, p) => self.hir(of)[p].kind == PropKind::Getter,
                _ => false,
            }
            || !self.is_checked_by_check_expression_cached(file, e)
            || (self.types().object_flags(ty)).contains(ObjectFlags::HAS_UNRESOLVED)
        {
            return;
        }
        // `checkDeclarationInitializer`: an outer resolution of the variable that's still in `getQuickTypeOfExpression`
        // finds this type if it gets to `checkExpressionCached`. `getTypeOfExpression` doesn't get there.
        if is_initializer {
            let from = returned.reported_from as usize;
            let outer = &self.stack[..self.stack.len() - 1];
            if let Some(at) = outer.iter().rposition(|&q| q == Query::Expr(file, e))
                && self.frames[at].is_quick_type
                && at > 0
                && self.stack[at - 1] == self.stack[self.stack.len() - 2]
                && !(self.initializers_checked_inside.iter()).any(|it| it.quick_type_frame == at)
            {
                let serial = returned.serial;
                let reported = self.take_reported_from(from);
                // Bits 1 and 16: it depends on nothing but cycles. Bit 128 is about what it reported.
                let return_types = self.provisional.iter().filter_map(|(&q, it)| match q {
                    Query::Return(of, func)
                        if it.own_serial > serial && it.event_bits & !(17 | 128) == 0 =>
                    {
                        Some(((of, func), TypeId(it.raw as u32)))
                    }
                    _ => None,
                });
                let return_types = return_types.collect();
                let signature = self.provisional(Query::Call(file, e));
                let call_errors = self.errors_of_provisional_call.take();
                self.initializers_checked_inside
                    .push(super::InitializerCheckedInside {
                        quick_type_frame: at,
                        signature: signature.map(crate::table::Packed::unpack),
                        call_errors: call_errors
                            .filter(|it| (it.0, it.1) == (file, e))
                            .map(|it| it.2),
                        return_types,
                        reported,
                        ty,
                    });
            }
            return;
        }
        // tsc caches a `return` statement's expression without its parentheses, so the walk checks it again. The errors
        // of this visit stay reported.
        if is_parenthesized(self.hir(file), e) {
            let from = returned.reported_from as usize;
            return self.log_reported_of(self.stack[self.stack.len() - 2], from);
        }
        if let Some(returned) = self.frames.last_mut() {
            returned.marks.clear_tainted(&mut self.fully_marked);
            (returned.marks).set_drops_reported(false, &mut self.fully_marked);
        }
    }

    /// `assign_signature_of_failed_call` has replaced the signature of `call`. The node of a `getTypeOfExpression`
    /// around `call` keeps the type that the check of its statement stored (`is_node_checked_with_statement`) or
    /// computed in a cycle (`note_type_of_node_in_cycle`), and the next `getTypeOfExpression` computes its type again,
    /// from the new signature.
    #[cold]
    #[inline(never)]
    pub(super) fn keep_type_of_node_around_failed_call(&mut self, file: FileId, call: ExprId) {
        for root in (0..self.type_only_roots.len()).rev() {
            let Some(at) = self.frame_of_type_only_root(root) else {
                continue;
            };
            let Some(&Query::Expr(of, node)) = self.stack.get(at) else {
                continue;
            };
            if of != file
                || self.frames[at].is_quick_type
                || !(node == call
                    || self.is_part_of(Query::Expr(file, call), Query::Expr(file, node)))
            {
                continue;
            }
            let key = (at, self.frames[at].serial);
            let in_cycle = self.types_of_nodes_in_cycles.iter();
            if let Some(&(.., ty)) = in_cycle.rev().find(|it| (it.0, it.1) == key)
                && !self.frames[at].is_stored_by_nested_visit
                && (self.task.file == Some(file)
                    || !self.has_side_effect_for_check_file(file, node))
            {
                self.cache_type_of_expr(file, node, ty, Stored::new());
                self.frames[at].is_stored_by_nested_visit = true;
                self.frames[at].in_place_members.count_as_read();
            }
            if self.frames[at].is_stored_by_nested_visit
                && self.frames[at].in_place_members == InPlaceMembers::Unread
                && self.is_statement_of_node_checked(file, node)
            {
                self.frames[at].in_place_members.count_as_read();
            }
            let frame = &self.frames[at];
            let is_kept = frame.in_place_members != InPlaceMembers::Unread;
            if is_kept && frame.is_stored_by_nested_visit {
                self.note_type_from_replaced_signature(file, node);
            }
        }
    }

    /// Records that `e`'s `links.resolvedType` was assigned at `maxSerializationLevel`. See
    /// `expressions_cached_with_errors_discarded`.
    #[cold]
    fn note_cached_discarding(&mut self, file: FileId, e: ExprId) {
        if self.task.file == Some(file)
            && self.is_checked_by_check_expression_cached(file, e)
            && !self.is_return_checked_again(file, e)
        {
            self.expressions_cached_with_errors_discarded.push(e);
        }
    }

    /// Returns `e`'s type if it's a literal that doesn't need a query: no cycle can re-enter it,
    /// and no result can become provisional while it's computed. Leaves the same state as `enter`
    /// and `leave` would. Also returns `None` where `enter` would fail.
    #[inline(always)]
    fn type_of_plain_literal(&mut self, hir: &File, kind: ExprKind) -> Option<TypeId> {
        if !matches!(
            kind,
            ExprKind::Null
                | ExprKind::True
                | ExprKind::False
                | ExprKind::Number(_)
                | ExprKind::String(_)
                | ExprKind::JsxText(_)
        ) || self.is_most_of_stack_in_use()
        {
            return None;
        }
        let ty = match kind {
            ExprKind::Null => self.null_widening(),
            ExprKind::True => TypeId::FRESH_TRUE,
            ExprKind::False => TypeId::FRESH_FALSE,
            ExprKind::Number(n) => self.number_literal(hir.numbers[n as usize], true),
            ExprKind::String(s) | ExprKind::JsxText(s) => self.string_literal(s, true),
            _ => return None,
        };
        self.found_cycle = false;
        self.last_enter = EnterOutcome::Entered;
        self.left_a_cycle = false;
        Some(ty)
    }

    /// `reportNonexistentProperty` returns immediately for a property access whose error is already
    /// being reported, and the access gets the error type. Returns `None` if `e` isn't such an
    /// access, or if `enter` has to mark the circularity that the second visit closes.
    fn type_of_access_being_reported(&mut self, file: FileId, e: ExprId) -> Option<TypeId> {
        let &(_, _, depth) = self
            .reporting_nonexistent
            .iter()
            .rev()
            .find(|r| r.0 == file && r.1 == e)?;
        if self.is_in_pattern_implied_since(file, e, depth) {
            return None;
        }
        // `getResolvedSignature`: a call hides the resolutions below it (`resolutionStart`).
        let after_call = self.stack[depth..]
            .iter()
            .rposition(|q| matches!(q, Query::Call(..)))
            .map_or(depth, |i| depth + i + 1);
        let visible = after_call.max(self.resolution_start).min(self.stack.len());
        // tsgo resolves the type of a variable, a parameter or a member before it checks the
        // initializer. That resolution is always in progress when the access is first checked, and
        // printing re-enters it. `enter` marks that circularity.
        if !self.stack[visible..].iter().all(|&q| {
            matches!(q, Query::Return(..) | Query::ReturnOfSignature(_)) || !self.is_resolution(q)
        }) {
            return None;
        }
        // What was evaluated since then depends on the message. The check of an earlier file may get there without it.
        self.discard_task_unless_first_at(depth);
        // `checkFunctionExpressionOrObjectLiteralMethodDeferred` resolves a function's return type
        // before it checks the body. For other functions `checkReturnStatement` is the first to do
        // so. In a full check the return types of the functions around the access, and of those that
        // lead to them, are in progress when the access is first checked, and printing re-enters
        // them, which reports 7023. When the access is queried first, as here, it closes no
        // circularity and the functions keep their inferred return types.
        // `contextuallyCheckFunctionExpressionOrObjectLiteralMethod` has already called
        // `getReturnTypeFromBody`, outside any resolution, for a function with a contextual signature. So has
        // `checkAllCodePathsInNonVoidFunctionReturnOrThrow`, for an access in the callee of a call in a comma expression.
        let hir = self.hir(file);
        let innermost = self.stack[visible..].iter().rposition(|&q| match q {
            Query::Return(f, func) if f == file => {
                let around = hir.node(func);
                hir.find_ancestor(hir.node(e), |n| n == around).is_some()
            }
            _ => false,
        });
        for i in visible..innermost.map_or(visible, |last| visible + last + 1) {
            if let Query::Return(f, func) = self.stack[i]
                && self.hir(f)[func].ret.is_none()
                && self.is_function_expression_or_object_literal_method(f, func)
                && !self.stack[..depth].contains(&self.stack[i])
                && self.checking_end_of != Some((f, func))
                && self.contextual_signature(f, func).is_none()
            {
                (self.p.circular_returns).insert(&self.task, (f, func), (), Stored::new());
                self.report_circular_return_type(Some(Query::Return(f, func)), f, func);
            }
        }
        Some(TypeId::ERROR)
    }

    /// `getTypeOfExpression` has no re-entrancy guard. If a loop's back edge evaluates an
    /// expression that's already being checked, the expression is checked again. It takes the same
    /// path, but this time the flow analysis that led to the loop stops there with the types
    /// collected so far (`flowLoopStack`, `getTypeAtFlowLoopLabel`). Returns `None` if no loop was
    /// pushed since `e` was entered.
    fn recheck_in_flow_loop(
        &mut self,
        file: FileId,
        e: ExprId,
        is_rechecked: bool,
    ) -> Option<TypeId> {
        let first = self.positions_in_progress(Query::Expr(file, e)).next()?;
        let pushed_at = self.flow_loop_pushed_since(first)?;
        let is_checked_once = !is_rechecked && self.is_rechecking();
        // Hides the first visit from `enter`, which still fails when time, native stack or query
        // depth run out.
        let resolution_start = std::mem::replace(&mut self.resolution_start, self.stack.len());
        self.reset_instantiation_count();
        let entered = self.enter(Query::Expr(file, e));
        self.resolution_start = resolution_start;
        if !entered {
            return Some(TypeId::UNRESOLVED);
        }
        // The loop type is incomplete, so nothing computed since the loop was pushed is cached.
        self.taint_from(pushed_at);
        let ty = self.type_of_entered_expr(file, e, is_rechecked);
        let is_checked_again = is_checked_once && self.is_reference_to_recheck();
        let _ = self.leave(Query::Expr(file, e));
        if is_checked_again {
            return self.recheck_in_flow_loop(file, e, true);
        }
        Some(ty)
    }

    /// `checkExpressionWorker(e, checkMode)`, after `enter`. With `is_rechecked`, `e`'s
    /// subexpressions are checked under the mode `e` passes to them and aren't cached either.
    fn type_of_entered_expr(&mut self, file: FileId, e: ExprId, is_rechecked: bool) -> TypeId {
        if !is_rechecked {
            return self.type_of_expr_uncached(file, e);
        }
        cold_path();
        let outer = self.begin_recheck();
        let ty = self.type_of_expr_uncached(file, e);
        self.end_recheck(outer);
        ty
    }

    /// True if `e` is inside a pattern whose implied type was requested since `stack` had `depth` queries. The pattern's
    /// names are typed as any there, so checking `e` again takes a different path.
    fn is_in_pattern_implied_since(&self, file: FileId, e: ExprId, depth: usize) -> bool {
        let hir = self.hir(file);
        (self.contextual_binding_patterns.iter().rev())
            .take_while(|implied| implied.2 >= depth)
            .filter(|implied| implied.0 == file)
            .any(|implied| {
                let pattern = hir.node(implied.1);
                hir.find_ancestor(hir.node(e), |n| n == pattern).is_some()
            })
    }

    /// True if the check of `e`, which is in a pattern whose implied type is being computed, is a
    /// `checkExpressionCached`. That's the check of a default by `getBindingElementTypeFromParentType`
    /// (`checkDeclarationInitializer` without a contextual type) or by `checkVariableLikeDeclaration`, and that of an
    /// initializer or a returned expression under a resolution in a default. When two such checks nest, the outer
    /// one assigns last.
    #[cold]
    #[inline(never)]
    fn is_check_expression_cached_in_pattern(&self, file: FileId, e: ExprId) -> bool {
        match self.bound(file).parent_of_expr(e) {
            Parent::PatPropDefault(_) | Parent::PatElemDefault(_) => {
                !self.is_checked_by_get_type_from_binding_element(file, e)
            }
            _ => self.is_checked_by_check_expression_cached(file, e),
        }
    }

    /// `getTypeFromBindingElement` checks a default with `checkExpressionWithContextualType`: `checkExpressionEx`
    /// checks the default and everything in it again each time, and `links.resolvedType` of the default is neither
    /// read nor assigned. So the type that `getBindingElementTypeFromParentType` stored for the default, which can be
    /// from before a call in it failed (`assign_signature_of_failed_call`), isn't the type of that check.
    ///
    /// True if `e` is in a default that's being checked that way, and that check is the one that asks for `e`: no
    /// resolution that stores its result was entered since it began. `getBindingElementTypeFromParentType` is under
    /// the resolution of the element's name.
    #[cold]
    #[inline(never)]
    fn is_checked_by_get_type_from_binding_element(&self, file: FileId, e: ExprId) -> bool {
        let is_asking = |began_at: usize| {
            let since = &self.stack[began_at.min(self.stack.len())..];
            !since.iter().any(|q| q.is_stored_in_any_state())
        };
        // The last check began at the greatest depth: what was entered since then was entered since each of the
        // others began.
        if !(self.defaults_of_implied_types.last()).is_some_and(|it| is_asking(it.2)) {
            return false;
        }
        let hir = self.hir(file);
        let mut began_at = None;
        hir.find_ancestor(hir.node(e), |n| {
            if let NodeData::Expr(outer) = hir.data(n) {
                let mut checks = self.defaults_of_implied_types.iter().rev();
                began_at = (checks.find(|it| it.0 == file && it.1 == outer)).map(|it| it.2);
            }
            began_at.is_some()
        });
        began_at.is_some_and(is_asking)
    }

    /// If `e` is in a default inside a pattern whose implied initializer type is being computed,
    /// returns `stack`'s depth when that computation began.
    fn contextual_pattern_floor(&self, file: FileId, e: ExprId) -> Option<usize> {
        let hir = self.hir(file);
        let mut floor = None;
        hir.find_ancestor(hir.node(e), |n| {
            if let NodeData::Pat(outer) = hir.data(n) {
                floor = (self.contextual_binding_patterns.iter())
                    .find(|p| p.0 == file && p.1 == outer)
                    .map(|p| p.2);
            }
            floor.is_some()
        });
        floor
    }

    /// Resolves a long chain one link at a time, innermost first, so that no resolution recurses
    /// all the way down: `a.b().c().d()` with hundreds of links, `a + b + c + ..` with hundreds of
    /// operands, `A.B.C. ..` with hundreds of names.
    fn resolve_chain_innermost_first(&mut self, file: FileId, e: ExprId) {
        let hir = self.hir(file);
        let chain = match hir.checked_kind(e) {
            // `checkBinaryLikeExpression` descends through left operands to any depth, and
            // `checkPropertyAccessExpression` through objects.
            ExprKind::Binary { left: first, .. } | ExprKind::Dot { obj: first, .. } => {
                let tag = hir[e].kind.tag();
                // `at`'s left operand or object, if `at` has the same kind as `e`.
                let next_link = |at: ExprId| {
                    if at.is_none() {
                        return None;
                    }
                    match hir.checked_kind(at) {
                        ExprKind::Binary { left: next, .. } | ExprKind::Dot { obj: next, .. } => {
                            (hir[at].kind.tag() == tag).then_some(next)
                        }
                        _ => None,
                    }
                };
                let mut at = first;
                for _ in 0..16 {
                    let Some(next) = next_link(at) else {
                        return;
                    };
                    at = next;
                }
                let mut chain: Vec<ExprId> = Vec::new();
                // Stop at the first link whose type is cached.
                at = first;
                while let Some(next) = next_link(at)
                    && !self.has_type_of_expr(file, at)
                {
                    chain.push(at);
                    at = next;
                }
                if chain.len() < 16 {
                    return;
                }
                chain
            }
            ExprKind::Call(_) => {
                // Returns `at`'s receiver, and whether `at` is a call before `e`. Returns `None` at
                // the start of the chain, or at a call that's already resolved.
                let next_link = |c: &mut Self, at: ExprId| match hir.checked_kind(at) {
                    ExprKind::Call(call) => {
                        let is_link = at != e;
                        if is_link && c.has_type_of_expr(file, at) {
                            return None;
                        }
                        Some((hir[call].callee, is_link))
                    }
                    ExprKind::Dot { obj, .. } | ExprKind::Index { obj, .. } => Some((obj, false)),
                    ExprKind::NonNull(x) => Some((x, false)),
                    _ => None,
                };
                let (mut at, mut len) = (e, 0usize);
                while let Some((next, is_link)) = next_link(self, at) {
                    len += usize::from(is_link);
                    at = next;
                }
                if len < 16 {
                    return;
                }
                let mut chain: Vec<ExprId> = Vec::with_capacity(len);
                at = e;
                while let Some((next, is_link)) = next_link(self, at) {
                    if is_link {
                        chain.push(at);
                    }
                    at = next;
                }
                chain
            }
            _ => return,
        };
        for link in chain.into_iter().rev() {
            self.check_expression_worker(file, link);
            // If the type wasn't cached, every later link would recompute it.
            if !self.has_type_of_expr(file, link) {
                break;
            }
        }
    }

    /// `isConstContext`
    pub fn is_const_context(&mut self, file: FileId, e: ExprId) -> bool {
        self.is_const_context_walking(file, e, 8)
    }

    /// Past `most_steps` literals around `e`, it's `is_const_context_far_inside`.
    fn is_const_context_walking(&mut self, file: FileId, e: ExprId, most_steps: usize) -> bool {
        // FOR SPEED. A literal's parts derive their contextual types from the literal's. If neither
        // that type nor a contextual type pushed for a part along the way has type variables, no
        // `const` type variable can be the contextual type further in.
        let (mut top, mut highest, mut may_be_expected) = (e, ExprId::NONE, false);
        if !self.has_pushed_with_type_variables(file) {
            let (outermost, is_const_assertion) = self.end_of_const_context(file, e);
            if is_const_assertion {
                return true;
            }
            top = self.highest_in_const_context(file, e, outermost);
            if self.is_valid_const_assertion_argument(file, top) {
                highest = top;
            }
        } else {
            let mut steps = 0;
            loop {
                // `isValidConstAssertionArgument`. The contextual type isn't requested for anything
                // else.
                if self.is_valid_const_assertion_argument(file, top) {
                    highest = top;
                    may_be_expected =
                        may_be_expected || self.is_pushed_with_type_variables(file, top);
                }
                top = match self.const_context_parent(file, top) {
                    ControlFlow::Continue(outer) => outer,
                    ControlFlow::Break(true) => return true,
                    ControlFlow::Break(false) => break,
                };
                steps += 1;
                if steps > most_steps {
                    let pushed = self.pushed_with_type_variables(file);
                    return self.is_const_context_far_inside(file, e, &pushed);
                }
            }
        }
        if highest.is_none()
            || !may_be_expected
                && !self
                    .contextual_type(file, highest, ContextFlags::empty())
                    .is_some_and(|c| self.has_type_variables(c))
        {
            return false;
        }
        self.is_const_type_variable_expected_around(file, e)
    }

    fn is_const_type_variable_expected_around(&mut self, file: FileId, e: ExprId) -> bool {
        let mut at = e;
        loop {
            if self.is_valid_const_assertion_argument(file, at) {
                let expected = self.contextual_type(file, at, ContextFlags::empty());
                if expected.is_some_and(|c| self.is_const_type_variable(c, 0)) {
                    return true;
                }
            }
            at = match self.const_context_parent(file, at) {
                ControlFlow::Continue(outer) => outer,
                ControlFlow::Break(is_const_assertion) => return is_const_assertion,
            };
        }
    }

    fn end_of_const_context(&self, file: FileId, e: ExprId) -> (ExprId, bool) {
        self.walk_outwards(WalkOutwards::ConstContext, file, e, |at| {
            self.const_context_parent(file, at)
        })
    }

    /// `...` isn't a valid argument, so its operand may be the highest one.
    fn highest_in_const_context(&self, file: FileId, e: ExprId, outermost: ExprId) -> ExprId {
        match self.hir(file)[outermost].kind {
            ExprKind::Spread(operand) if outermost != e => operand,
            _ => outermost,
        }
    }

    /// `is_const_context_walking` without a step for each literal around `e`.
    fn is_const_context_far_inside(
        &mut self,
        file: FileId,
        e: ExprId,
        pushed_with_type_variables: &[ExprId],
    ) -> bool {
        let (outermost, is_const_assertion) = self.end_of_const_context(file, e);
        if is_const_assertion {
            return true;
        }
        let hir = self.hir(file);
        let highest = self.highest_in_const_context(file, e, outermost);
        if !self.is_valid_const_assertion_argument(file, highest) {
            return false;
        }
        let mut expected_around: SmallVec<[ExprId; 4]> = SmallVec::new();
        for &pushed in pushed_with_type_variables {
            let Some(is_around) = is_strictly_around(hir, pushed, e) else {
                return self.is_const_context_walking(file, e, usize::MAX);
            };
            if (is_around || pushed == e)
                && self.is_valid_const_assertion_argument(file, pushed)
                && self.end_of_const_context(file, pushed).0 == outermost
            {
                expected_around.push(pushed);
            }
        }
        if expected_around.is_empty()
            && !self
                .contextual_type(file, highest, ContextFlags::empty())
                .is_some_and(|c| self.has_type_variables(c))
        {
            return false;
        }
        if !self.are_literals_around_pushed(file, e) {
            return self.is_const_type_variable_expected_around(file, e);
        }
        // The contextual type of a literal around `e` is the one pushed for it.
        if !expected_around.contains(&e) && self.is_valid_const_assertion_argument(file, e) {
            expected_around.push(e);
        }
        expected_around.sort_by_number(|&literal| std::cmp::Reverse(hir[literal].pos));
        expected_around.dedup();
        expected_around.into_iter().any(|literal| {
            let expected = self.contextual_type(file, literal, ContextFlags::empty());
            expected.is_some_and(|c| self.is_const_type_variable(c, 0))
        })
    }

    /// True if a contextual type is pushed for each literal whose const context `e` shares, each
    /// below the one for the literal inside it, so that it stays for as long as that one does.
    fn are_literals_around_pushed(&mut self, file: FileId, e: ExprId) -> bool {
        let mut places: SmallVec<[usize; 4]> = SmallVec::new();
        let (mut at, mut below) = (e, usize::MAX);
        let are_pushed = loop {
            let literal = match self.const_context_parent(file, at) {
                ControlFlow::Continue(outer)
                    if matches!(self.hir(file)[outer].kind, ExprKind::Spread(_)) =>
                {
                    self.const_context_parent(file, outer).continue_value()
                }
                around => around.continue_value(),
            };
            let Some(literal) = literal else {
                break true;
            };
            let place = self.contextual.place_of(file, literal, true);
            let Some(place) = place.filter(|&place| place < below) else {
                break false;
            };
            if let Some(known) = *self.contextual.are_literals_around_pushed(place) {
                break known;
            }
            places.push(place);
            (at, below) = (literal, place);
        };
        for place in places {
            *self.contextual.are_literals_around_pushed(place) = Some(are_pushed);
        }
        are_pushed
    }

    /// The `node.Parent` tests in `isConstContext`. `Continue` carries the array literal, spread
    /// element, template expression or object literal whose const context `e` shares. `Break` means
    /// there's none, and carries `IsConstAssertion(parent)`.
    fn const_context_parent(&self, file: FileId, e: ExprId) -> ControlFlow<bool, ExprId> {
        let (hir, bound) = (self.hir(file), self.bound(file));
        let property = match bound.parent_of_expr(e) {
            Parent::Expr(parent) => match hir[parent].kind {
                ExprKind::AsConst(_) => return ControlFlow::Break(true),
                ExprKind::Array(_) | ExprKind::Spread(_) | ExprKind::Template { .. } => {
                    return ControlFlow::Continue(parent);
                }
                // In `{ a = d }`, the parent of both `a` and `d` is the shorthand property
                // assignment.
                ExprKind::Assign { op: None, .. } => match bound.parent_of_expr(parent) {
                    Parent::Prop(p) if hir[p].kind == PropKind::Shorthand => p,
                    _ => return ControlFlow::Break(false),
                },
                _ => return ControlFlow::Break(false),
            },
            Parent::Prop(p) => p,
            _ => return ControlFlow::Break(false),
        };
        // `IsPropertyAssignment(parent)`. A computed name's expression has the name as its parent,
        // and a JSX attribute isn't a property assignment.
        let owner = bound.prop_owner[property.idx()];
        if matches!(hir[property].kind, PropKind::Init | PropKind::Shorthand)
            && !matches!(hir[property].key, PropKey::Computed(k) if k == e)
            && matches!(hir[owner].kind, ExprKind::Object(_))
        {
            if self.is_inline_import_attributes(file, e, property) {
                return ControlFlow::Break(true);
            }
            ControlFlow::Continue(owner)
        } else {
            ControlFlow::Break(false)
        }
    }

    /// `isInlineImportAttributes`: true if `e`, the value of `property`, is the `{ .. }` of
    /// `import("m", { with: { .. } })`.
    fn is_inline_import_attributes(&self, file: FileId, e: ExprId, property: PropId) -> bool {
        let (hir, bound) = (self.hir(file), self.bound(file));
        let options = bound.prop_owner[property.idx()];
        hir[property].kind == PropKind::Init
            && hir[property].key == PropKey::Name(known::with)
            && matches!(
                hir[property].name_kind,
                NameKind::Identifier | NameKind::StringLiteral
            )
            && matches!(hir[e].kind, ExprKind::Object(_))
            && matches!(bound.parent_of_expr(options), Parent::Expr(call)
                if matches!(hir[call].kind, ExprKind::ImportCall { args, .. }
                    if args.len() > 1 && hir.id_at(args, 1) == options))
    }

    /// True if literals passed for `ty` keep their exact types: `ty` is a `<const T>` or is built
    /// from one.
    pub(super) fn is_const_type_variable(&mut self, ty: TypeId, depth: u32) -> bool {
        if depth >= 5 || !self.has_type_variables(ty) {
            return false;
        }
        // Cached for these kinds because a conditional type's constraint is often a union of conditional types, nested
        // five levels deep.
        let is_cached = matches!(
            self.data(ty),
            TypeData::Union(_) | TypeData::Intersection(_) | TypeData::Cond { .. }
        );
        if !is_cached {
            return self.is_const_type_variable_worker(ty, depth);
        }
        if let Some(known) = self.recent_const_type_variables.get(ty.0, depth + 1) {
            return known != 0;
        }
        let mark = self.non_cacheable_mark();
        let is_const = self.is_const_type_variable_worker(ty, depth);
        if self.non_cacheable_mark() == mark {
            (self.recent_const_type_variables).put(ty.0, depth + 1, u32::from(is_const));
        }
        is_const
    }

    fn is_const_type_variable_worker(&mut self, ty: TypeId, depth: u32) -> bool {
        match self.data(self.non_distributed(ty)) {
            // `core.Some(t.symbol.Declarations, ..)`. Same-named type parameters across a class's
            // or interface's declarations share one symbol.
            &TypeData::TypeParam(f, tp, ..) => {
                let symbol = self.bound(f).type_param_symbol[tp.idx()];
                let is_declared_const = if symbol.is_none() {
                    self.hir(f)[tp].flags.contains(Flags::CONST)
                } else {
                    let files = self.files();
                    let declarations = files.decls_of(files.sym(f, symbol));
                    declarations.iter().any(|&(decl_file, declaration)| {
                        matches!(declaration, Decl::TypeParam(p)
                            if self.hir(decl_file)[p].flags.contains(Flags::CONST))
                    })
                };
                is_declared_const && !self.is_renamed_type_param(ty)
            }
            TypeData::Union(parts) | TypeData::Intersection(parts) => {
                parts.iter().any(|&p| self.is_const_type_variable(p, depth))
            }
            &TypeData::IndexedAccess { obj, .. } => self.is_const_type_variable(obj, depth + 1),
            // `getConstraintOfConditionalType`
            TypeData::Cond { .. } => match self.constraint_of(ty) {
                Some(constraint) => self.is_const_type_variable(constraint, depth + 1),
                None => false,
            },
            // A substitution type follows its base type.
            &TypeData::Substitution { base, .. } => self.is_const_type_variable(base, depth),
            // `getHomomorphicTypeVariable`: `{ [K in keyof T]: .. }` follows `T`.
            &TypeData::Anon {
                origin: Origin::Mapped(file, node),
                mapper,
            } => match self.homomorphic_type_variable(file, node, mapper) {
                Some(variable) => self.is_const_type_variable(variable, depth),
                None => false,
            },
            TypeData::Tuple { flags, .. } => {
                let elems = self.type_arguments(ty);
                elems.iter().zip(flags.iter()).any(|(&e, f)| {
                    f.contains(ElemFlags::VARIADIC) && self.is_const_type_variable(e, depth)
                })
            }
            _ => false,
        }
    }

    /// `isValidConstAssertionArgument`
    pub(super) fn is_valid_const_assertion_argument(&self, file: FileId, e: ExprId) -> bool {
        let hir = self.hir(file);
        match hir.checked_kind(e) {
            ExprKind::String(_)
            | ExprKind::Template { .. }
            | ExprKind::Number(_)
            | ExprKind::BigInt(_)
            | ExprKind::True
            | ExprKind::False
            | ExprKind::Array(_)
            | ExprKind::Object(_) => true,
            ExprKind::Unary { op, operand } => {
                !is_parenthesized(hir, operand)
                    && matches!(
                        (op, hir[operand].kind),
                        (UnOp::Minus, ExprKind::Number(_) | ExprKind::BigInt(_))
                            | (UnOp::Plus, ExprKind::Number(_))
                    )
            }
            // An enum member.
            ExprKind::Dot { obj, .. } | ExprKind::Index { obj, .. } => self
                .resolve_entity_name_expression(file, obj, SymFlags::VALUE)
                .is_some_and(|sym| self.files().flags(sym).intersects(SymFlags::ENUM)),
            _ => false,
        }
    }

    pub fn is_in_optional_chain(&self, file: FileId, e: ExprId) -> bool {
        let hir = self.hir(file);
        match hir.checked_kind(e) {
            ExprKind::Dot { chain, .. } | ExprKind::Index { chain, .. } => chain != Chain::No,
            ExprKind::Call(c) => hir[c].chain != Chain::No,
            ExprKind::NonNull(x) => self.is_in_optional_chain(file, x),
            _ => false,
        }
    }

    /// Returns the receiver type of a member access or call in a chain, and whether the chain may
    /// have short-circuited earlier.
    #[inline]
    pub(super) fn chain_receiver(
        &mut self,
        file: FileId,
        obj: ExprId,
        chain: Chain,
    ) -> (TypeId, bool) {
        let ty = self.type_of_expr(file, obj);
        match chain {
            Chain::No => (ty, false),
            Chain::Start | Chain::Continue => self.optional_chain_receiver(file, obj, chain, ty),
        }
    }

    #[inline(never)]
    fn optional_chain_receiver(
        &mut self,
        file: FileId,
        obj: ExprId,
        chain: Chain,
        ty: TypeId,
    ) -> (TypeId, bool) {
        match chain {
            Chain::No => (ty, false),
            Chain::Start => {
                cold_path();
                let non_null = self.non_nullable(ty);
                let may_short_circuit = non_null != ty && !self.is_any(ty);
                // An earlier link may have short-circuited too. That shows up as `undefined` in its
                // type.
                (non_null, may_short_circuit)
            }
            // The type of the previous link when the chain reaches it, including `undefined` if the
            // link itself can be `undefined`.
            Chain::Continue if self.is_in_optional_chain(file, obj) => {
                cold_path();
                self.type_of_link(file, obj)
            }
            Chain::Continue => {
                cold_path();
                (ty, false)
            }
        }
    }

    /// `tryReparseOptionalChain`. True if `e`'s `!` is a link in an optional chain that continues
    /// after it, as in `a?.b!.c`. It isn't one if nothing, `?.` or a parenthesis follows.
    fn is_non_null_chain(&self, file: FileId, e: ExprId) -> bool {
        let (hir, bound) = (self.hir(file), self.bound(file));
        let mut at = e;
        loop {
            let Parent::Expr(parent) = bound.parent_of_expr(at) else {
                return false;
            };
            match hir.checked_kind(parent) {
                ExprKind::NonNull(_) => at = parent,
                ExprKind::Dot { obj, chain, .. } | ExprKind::Index { obj, chain, .. } => {
                    return obj == at && chain == Chain::Continue;
                }
                ExprKind::Call(c) => return hir[c].callee == at && hir[c].chain == Chain::Continue,
                _ => return false,
            }
        }
    }

    /// Runs the start of `checkPropertyAccessExpressionOrQualifiedName` for the access `e`
    /// (`obj.name`), whose `target_kind` is `target`. Also returns whether the chain may
    /// short-circuit before it.
    pub(super) fn left_type_of_property_access(
        &mut self,
        file: FileId,
        e: ExprId,
        obj: ExprId,
        chain: Chain,
        target: AssignmentKind,
    ) -> (LeftOfPropertyAccess, bool) {
        let (receiver, mut may_short_circuit) = self.chain_receiver(file, obj, chain);
        // `x.a` on `any` is `any`, regardless of narrowing. (Not so `x["a"]`.)
        let is_any = self.is_any(receiver) || receiver == TypeId::SILENT_NEVER;
        let left = if is_any {
            cold_path();
            may_short_circuit = false;
            receiver
        } else {
            self.check_non_null_type(file, obj, receiver)
        };
        // An assignment target or callee is looked up in the object's widened type.
        let is_widened = !is_any && (target != AssignmentKind::None || self.is_called(file, e));
        let widened = if is_widened {
            self.get_widened_type(left)
        } else {
            left
        };
        let apparent = self.apparent_type(widened);
        let any_like = if self.is_error_type(apparent) {
            Some(TypeId::ERROR)
        } else if self.is_any(apparent) || apparent == TypeId::SILENT_NEVER {
            Some(apparent)
        } else {
            None
        };
        let access = LeftOfPropertyAccess {
            left,
            widened,
            apparent,
            any_like,
        };
        (access, may_short_circuit)
    }

    /// `getApparentType`. A type that may be anything has no guaranteed members, not even the ones
    /// every object has.
    pub(super) fn is_apparently_unknown(&mut self, ty: TypeId) -> bool {
        self.p.files.options.strict_null_checks
            && self.is_deferred(ty)
            && self.base_constraint(ty) == TypeId::UNKNOWN
    }

    /// `GetErrorRangeForNode(right)` for a property access's name. A missing identifier has an
    /// empty range.
    pub(super) fn span_of_right(
        &self,
        file: FileId,
        name: Atom,
        name_pos: u32,
    ) -> (FileId, u32, u32) {
        if name == known::empty {
            (file, name_pos, name_pos)
        } else {
            self.span_of_token(file, name_pos)
        }
    }

    /// `checkPropertyAccessExpressionOrQualifiedName`. Returns the type of `a.b` when it's reached,
    /// and whether the chain may short-circuit before it.
    fn type_of_property_access(&mut self, file: FileId, e: ExprId) -> (TypeId, bool) {
        let (hir, bound) = (self.hir(file), self.bound(file));
        let ExprKind::Dot {
            obj, name, chain, ..
        } = hir.checked_kind(e)
        else {
            return (TypeId::UNRESOLVED, false);
        };
        let name_pos = hir.name_pos(e);
        let target = self.target_kind(file, e);
        let (access, may_short_circuit) =
            self.left_type_of_property_access(file, e, obj, chain, target);
        let (left, receiver) = (access.left, access.widened);
        let is_private = self.atoms().is_private_name(name);
        let lexical = if is_private {
            cold_path();
            self.lookup_symbol_for_private_identifier_declaration(file, e, name)
        } else {
            None
        };
        if target != AssignmentKind::None
            && lexical.is_some_and(|(_, m)| hir[m].kind == MemberKind::Method)
        {
            cold_path();
            let name_text = self.declaration_name_at(file, name_pos);
            let right = self.span_of_token(file, name_pos);
            self.grammar_error_at(right, 2803, &[Arg::Bytes(&name_text)]);
        }
        // A `#b` that no enclosing class declares is still looked up.
        if let Some(any) = access.any_like {
            if !is_private
                && target == AssignmentKind::None
                && let Some(listed) = self.type_predicate_listed_for_any(file, e)
            {
                return (listed, may_short_circuit);
            }
            if !is_private || lexical.is_some() {
                return (any, may_short_circuit);
            }
            if self
                .classes_enclosing_private_name(file, e)
                .next()
                .is_none()
            {
                self.early_grammar_error_at(self.span_of_token(file, name_pos), 18016, &[]);
                return (TypeId::ANY, may_short_circuit);
            }
        }
        let (cycles_before, work_before) = (self.cycles, self.work);
        // `isThisPropertyAccessInConstructor`. The property is `autoType`, and `getTypeOfSymbol`
        // isn't called.
        if hir.is_js()
            && !is_private
            && let Some(initial) = self.auto_this_property(file, e, receiver, name)
        {
            cold_path();
            return (
                self.flow_type_of_auto_access(file, e, initial, target),
                may_short_circuit,
            );
        }
        let is_super = matches!(hir[obj].kind, ExprKind::Super);
        // `getPrivateIdentifierPropertyOfType` is given `leftType`.
        let holder = if is_private {
            cold_path();
            receiver
        } else {
            self.apparent_type_or_type_variable(receiver, access.apparent)
        };
        let found = if is_private && !self.is_private_name_in_reach(file, e, left, name)
            || self.is_apparently_unknown(receiver)
        {
            None
        } else if target != AssignmentKind::None {
            cold_path();
            // You can't assign through an index signature of a type parameter's constraint.
            let to_write = self.property_type_in(file, left, holder, name, Access::Written);
            let is_read = to_write.is_some_and(|found| match found.how {
                // `NoUncheckedIndexedAccess`
                Found::ByIndex => target != AssignmentKind::Definite,
                // `getWriteTypeOfSymbol`
                _ => !bound.is_write_only_access(hir, e),
            });
            if is_read {
                self.property_type_in(file, left, holder, name, Access::Read)
            } else {
                to_write
            }
        } else {
            self.property_type_in(file, left, holder, name, Access::Read)
        };
        let found = match found {
            // `getPropertyOfTypeEx` with `includeTypeOnlyMembers`: used for a qualified name in
            // `typeof a.b`.
            None if bound.is_in_type_query(e) => {
                cold_path();
                self.type_only_member_of_module(receiver, name)
                    .map(|ty| FoundProperty {
                        ty,
                        how: Found::Property,
                        prop: None,
                    })
            }
            found => found,
        };
        // `getPropertyOfType(apparentType, ..)` reduces the apparent type, but nothing reduces `leftType`. Reducing
        // `U & { id: string }` lists the properties of `U`'s constraint, which creates them.
        if !self.never_in_progress.is_empty() {
            self.reduce_apparent_type_of_intersection_in_progress(access.apparent);
        }
        let apparent = self.reduced(access.apparent);
        let Some(FoundProperty {
            ty: declared,
            how,
            prop: found,
        }) = found
        else {
            cold_path();
            // The lookup hit a cycle whose head is this expression or a caller, so not all members
            // are known. A cycle that began and ended inside the lookup, like two interfaces that
            // extend each other, is final. So is any cycle for a resolved enum object: its members
            // are its symbol's exports, and only its index signature depends on what
            // `resolveAnonymousTypeMembers` requests. The same goes for a class or interface whose
            // base types a caller is resolving, because `getBaseTypes` returns the ones found so
            // far.
            if self.cycles != cycles_before
                && self.lowest_taint_since(work_before + 1) <= self.frames.len()
                && !self.are_base_types_in_progress(apparent)
                && !(matches!(
                    self.data(apparent),
                    TypeData::Anon {
                        origin: Origin::EnumObject(_),
                        ..
                    }
                ) && !self.is_in_flight(Query::Shape(apparent)))
            {
                return (TypeId::UNRESOLVED, may_short_circuit);
            }
            // A single checker would have checked `file`, including this access, before those base
            // types were requested. Nothing is stored, so `file`'s task evaluates the access and
            // reports the error.
            if let TypeData::Ref { target, .. } = *self.data(apparent)
                && let Some(height) = self.outermost_in_flight(Query::Bases(target), 0)
                && !self.is_reported_in_time_under_resolution(height, file)
            {
                self.mark_tainted_from(self.frames.len().saturating_sub(1));
                return (TypeId::ERROR, may_short_circuit);
            }
            if is_private {
                // `#x in o` is narrowed like `"#x" in o`, not to the class. That produces a `#x`
                // that no class declares, and `o`'s correct type isn't known.
                if self
                    .prop_ref(apparent, name)
                    .is_some_and(|(prop, _)| !matches!(prop.source, PropSource::Symbol(_)))
                {
                    return (TypeId::UNRESOLVED, may_short_circuit);
                }
                if self.check_private_identifier_property_access(
                    file, e, left, name, name_pos, lexical,
                ) {
                    return (TypeId::ERROR, may_short_circuit);
                }
                if self.is_plain_js(file)
                    && self
                        .classes_enclosing_private_name(file, e)
                        .next()
                        .is_some()
                {
                    let name_text = self.declaration_name_at(file, name_pos);
                    let right = self.span_of_token(file, name_pos);
                    self.early_grammar_error_at(right, 1111, &[Arg::Bytes(&name_text)]);
                }
            }
            // `isJSLiteralType`. A property missing from a JavaScript object literal's type is
            // `any`.
            let is_unchecked_js = self.is_unchecked_js_suggestion(file, e, left);
            if target == AssignmentKind::None
                && let Some(held) = self.type_of_name_that_some_literals_have(left, name)
            {
                return (held, may_short_circuit);
            }
            if (!is_unchecked_js || self.p.files.is_compile_build())
                && self.is_js_literal_type(left)
            {
                return (TypeId::ANY, may_short_circuit);
            }
            // `leftType.symbol == c.globalThisSymbol`
            if self.is_global_this_type(left) {
                let right = self.span_of_right(file, name, name_pos);
                if self.is_block_scoped_global(name) {
                    self.error_at(right, 2339, &[Arg::Atom(name), Arg::Type(left)]);
                } else if self.module_options(file).no_implicit_any {
                    self.error_at(right, 7017, &[Arg::Type(left)]);
                }
                return (TypeId::ANY, may_short_circuit);
            }
            if !self.atoms().bytes(name).is_empty()
                && !self.check_and_report_error_for_extending_interface(file, e)
            {
                let containing = if matches!(self.data(left), TypeData::ThisParam(_)) {
                    apparent
                } else {
                    left
                };
                self.report_nonexistent_property_later(
                    (file, name_pos),
                    NonexistentProperty {
                        access: e,
                        name,
                        containing,
                        is_unchecked_js,
                    },
                );
            }
            // The error type isn't narrowed.
            return (TypeId::ERROR, may_short_circuit);
        };
        let prop = match how {
            Found::ByIndex => {
                cold_path();
                None
            }
            // The same lookup.
            _ if found.is_some() && holder == apparent && self.is_object_type(apparent) => found,
            _ => match self.prop_ref(apparent, name) {
                Some((prop, _)) => Some(prop),
                // A property of a union, or of `Object` or `Function`.
                None => self
                    .get_property_of_type(apparent, name)
                    .map(|found| found.0),
            },
        };
        if how == Found::ByIndex {
            cold_path();
            // `indexInfo.isReadonly && (IsAssignmentTarget(node) || isDeleteTarget(node))`
            let is_deleted = matches!(bound.parent_of_expr(e), Parent::Expr(p)
                if matches!(hir[p].kind, ExprKind::Unary { op: UnOp::Delete, .. }));
            if (target != AssignmentKind::None || is_deleted)
                && self.is_index_info_for_name_readonly(apparent, name)
            {
                let start = self.start_inside_parentheses(file, e);
                let node = (file, start, self.end_inside_parentheses(file, e));
                let printed = self.apparent_type_of_intersection(apparent);
                self.error_at(node, 2542, &[Arg::Type(printed)]);
            }
            if self
                .module_options(file)
                .no_property_access_from_index_signature
                && !bound.is_in_type_query(e)
                && !self.is_of_class_below_undeclared_class(apparent)
            {
                let right = self.span_of_right(file, name, name_pos);
                self.error_at(right, 4111, &[Arg::Atom(name)]);
            }
        } else {
            // `isSetonlyAccessor`
            if is_private
                && target != AssignmentKind::Definite
                && prop.is_some_and(|prop| prop.flags.contains(PropFlags::WRITE_ONLY))
            {
                cold_path();
                let start = self.start_inside_parentheses(file, e);
                let node = (file, start, self.end_inside_parentheses(file, e));
                self.error_at(node, 2806, &[]);
            }
            if (is_private || prop.is_some_and(|prop| prop.flags.contains(PropFlags::PRIVATE)))
                && prop.is_none_or(|prop| self.may_mark_property(prop))
            {
                self.mark_property_as_referenced(file, left, name, Some(e), None);
            }
            // Every `a.b` gets here. `check_property_accessibility_at_location` looks the property
            // up again and then starts with this same test. For an object type, which is its own
            // apparent type, it finds the same property, so the call is skipped.
            let is_within_reach = !is_super
                && self.is_object_type(apparent)
                && prop.is_some_and(|prop| {
                    !prop.flags.intersects(PropFlags::MAY_BE_OUT_OF_REACH)
                        && !matches!(prop.source, PropSource::Intersected(..))
                });
            if !is_within_reach {
                self.check_property_accessibility(file, e, is_super, apparent, name, name_pos);
            }
        }
        if target != AssignmentKind::None
            && let Some(prop) = prop
            && self.is_assignment_to_readonly_entity(file, e, obj, prop)
        {
            cold_path();
            let right = self.span_of_right(file, name, name_pos);
            let text = self.source_text(file, right.1, right.2);
            self.error_at(right, 2540, &[Arg::Bytes(&text)]);
            return (TypeId::ERROR, may_short_circuit);
        }
        self.note_property_type_asked(prop, declared);
        // The access ends with its name.
        let right = (file, name_pos, hir[e].end);
        (
            self.get_flow_type_of_access_expression(file, e, prop, declared, right, target),
            may_short_circuit,
        )
    }

    /// `note_member_type_asked`, for `getTypeOfSymbol(prop)` in the check of `a.b` or `a[b]`. An optional method is in a
    /// union with `undefined`.
    #[inline]
    fn note_property_type_asked(&mut self, prop: Option<&Prop>, declared: TypeId) {
        match prop {
            Some(prop) if prop.flags.contains(PropFlags::OPTIONAL) => {
                for &member in self.parts(declared) {
                    self.note_member_type_asked(member);
                }
            }
            Some(_) => self.note_member_type_asked(declared),
            None => {}
        }
    }

    /// `isUncheckedJSSuggestion(node, suggestion, true)`, where `suggestion` is `ty.symbol`.
    pub(super) fn is_unchecked_js_suggestion(
        &self,
        file: FileId,
        node: ExprId,
        ty: TypeId,
    ) -> bool {
        if !self.is_plain_js(file) {
            return false;
        }
        let (hir, files) = (self.hir(file), self.files());
        let declaration_file = self.symbol_declaration_of_object_type(ty).map(|it| it.0);
        let suggestion = match self.symbol_of_type(ty) {
            Some(super::errors_small::SymbolAtLocation::Symbol(symbol)) => Some(symbol),
            _ => None,
        };
        // A type's symbol of any other kind never has a class as its value declaration.
        let value_declaration = suggestion.and_then(|symbol| files.value_declaration(symbol));
        let suggestion_has_no_extends_or_decorators = match value_declaration {
            // `ClassOrConstructorParameterIsDecorated(false, ..)`: no parameter can be decorated.
            Some((decl_file, Decl::Class(class))) => {
                let owner = DecoratorOwner::Class(class);
                self.hir(decl_file)[class].extends.is_some()
                    || self
                        .hir(decl_file)
                        .decorators
                        .iter()
                        .any(|it| it.0 == owner)
            }
            _ => true,
        };
        let is_class = suggestion.is_some_and(|it| files.flags(it).contains(SymFlags::CLASS));
        let is_property_of_this = !self.bound(file).is_in_type_query(node)
            && matches!(hir.checked_kind(node), ExprKind::Dot { obj, .. }
                if matches!(hir[obj].kind, ExprKind::This) && !is_parenthesized(hir, obj));
        !declaration_file
            .is_some_and(|decl_file| decl_file != file && !files.module(decl_file).is_module())
            && !((is_class || is_property_of_this) && suggestion_has_no_extends_or_decorators)
    }

    /// `getFlowTypeOfAccessExpression` for a property whose type is `autoType`. `initial` is
    /// `auto_this_property`'s result and `target` is `e`'s `target_kind`.
    fn flow_type_of_auto_access(
        &mut self,
        file: FileId,
        e: ExprId,
        initial: TypeId,
        target: AssignmentKind,
    ) -> TypeId {
        if target == AssignmentKind::Definite {
            TypeId::AUTO
        } else {
            self.flow_type_of_property(file, e, initial)
        }
    }

    /// `isAutoTypedProperty`
    fn is_auto_typed_property(&mut self, sym: Sym) -> bool {
        let Some((file, Decl::Member(member))) = self.value_declaration_of_property(sym) else {
            return false;
        };
        let hir = self.hir(file);
        hir.kind(hir.node(member)) == Kind::PropertyDeclaration
            && hir[member].ty.is_none()
            && hir[member].init.is_none()
            && self.follows_untyped_variables(file)
    }

    /// `getDeclaringConstructor` for the symbol in `file` whose `Declarations` are `declarations`.
    pub(super) fn get_declaring_constructor(
        &self,
        file: FileId,
        declarations: &[(FileId, Decl)],
    ) -> Option<FnId> {
        let hir = self.hir(file);
        declarations.iter().find_map(|&(decl_file, declaration)| {
            let node = match declaration {
                Decl::ThisProperty(e) if decl_file == file => hir.node(e),
                Decl::Member(member) if decl_file == file => hir.node(member),
                _ => return None,
            };
            let container = hir.get_this_container(node);
            (hir.kind(container) == Kind::Constructor).then(|| hir.function_of(container))
        })
    }

    /// FOR SPEED. Returns the nearest ancestor of `e` that isn't a plain expression. A walk of more
    /// than `LONG` steps notes where it ends for every `LONG`th node it passes, and the next one
    /// stops at the first such node. Without this, the n terms of a sum take n * n steps.
    fn parent_of_whole_expression(&mut self, file: FileId, e: ExprId) -> Node {
        const LONG: u32 = 32;
        let hir = self.hir(file);
        let mut node = hir.parent(hir.node(e));
        let mut steps = 0;
        let mut passed = SmallVec::<[Node; 4]>::new();
        while hir.is_plain_expression(node) {
            steps += 1;
            if steps >= LONG {
                let known = &self.flow_memo.parents_of_long_expressions;
                if let Some(&above) = known.get(&(file, node)) {
                    node = above;
                    break;
                }
                if steps % LONG == 0 {
                    passed.push(node);
                }
            }
            node = hir.parent(node);
        }
        for below in passed {
            (self.flow_memo.parents_of_long_expressions).insert((file, below), node);
        }
        node
    }

    /// `hir.this_container_from`, including arrow functions.
    fn this_container_or_arrow_function_from(&self, file: FileId, mut node: Node) -> Node {
        // As in `enclosing_scope_of_expr`.
        const UNCACHED_STEPS: usize = 32;
        let hir = self.hir(file);
        for _ in 0..UNCACHED_STEPS {
            node = match hir.this_container_or_node_around(
                node,
                IncludeArrowFunctions::Yes,
                IncludeClassComputedPropertyName::No,
            ) {
                ControlFlow::Continue(around) => around,
                ControlFlow::Break(container) => return container,
            };
        }
        self.this_container_or_arrow_function_far_out(file, node)
    }

    #[cold]
    #[inline(never)]
    fn this_container_or_arrow_function_far_out(&self, file: FileId, mut node: Node) -> Node {
        let hir = self.hir(file);
        let mut passed = Vec::new();
        let container = loop {
            if let Some(&known) = self.this_containers_around.borrow().get(&(file, node)) {
                break known;
            }
            passed.push(node);
            node = match hir.this_container_or_node_around(
                node,
                IncludeArrowFunctions::Yes,
                IncludeClassComputedPropertyName::No,
            ) {
                ControlFlow::Continue(around) => around,
                ControlFlow::Break(container) => break container,
            };
        };
        let mut known = self.this_containers_around.borrow_mut();
        known.extend(passed.into_iter().map(|at| ((file, at), container)));
        container
    }

    /// `isThisPropertyAccessInConstructor`. `this.name = value` is a declaration only in a
    /// JavaScript file, so only there does `getDeclaringConstructor` find one. `e` accesses
    /// `receiver`'s property `name`. Returns `getFlowTypeOfProperty`'s initial type if `e` is
    /// directly in the constructor that declares the property.
    fn auto_this_property(
        &mut self,
        file: FileId,
        e: ExprId,
        receiver: TypeId,
        name: Atom,
    ) -> Option<TypeId> {
        let above = self.parent_of_whole_expression(file, e);
        let hir = self.hir(file);
        let container = self.this_container_or_arrow_function_from(file, above);
        if hir.kind(container) != Kind::Constructor {
            return None;
        }
        let container = hir.function_of(container);
        let apparent = self.apparent_type(receiver);
        let (prop, _) = self.prop_ref(apparent, name)?;
        let PropSource::Symbol(sym) = prop.source else {
            return None;
        };
        if sym.file != file {
            return None;
        }
        let declarations = self.declarations_of_property(sym);
        let is_auto_typed = self.is_auto_typed_property(sym);
        let constructor = if self.is_declared_by_assignment(sym) {
            match self.is_constructor_declared_this_property(file, &declarations) {
                super::shape::ThisAssignmentDeclaration::Constructor(declaring) => Some(declaring),
                _ => None,
            }
        } else if is_auto_typed && hir.is_this_property(hir.node(e)) {
            self.get_declaring_constructor(file, &declarations)
        } else {
            None
        };
        if constructor != Some(container) {
            return None;
        }
        // `getFlowTypeOfProperty`
        let has_declare_modifier = matches!(
            self.value_declaration_of_property(sym),
            Some((decl_file, Decl::Member(member)))
                if (self.hir(decl_file).find_modifier(self.hir(decl_file)[member].modifiers, Flags::AMBIENT))
                    .is_some()
        );
        if is_auto_typed && !has_declare_modifier {
            return Some(TypeId::UNDEFINED);
        }
        let class = self.class_of_member_fn(file, container)?;
        let inherited = self.type_of_property_in_base_class(file, class, name);
        Some(inherited.unwrap_or(TypeId::UNDEFINED))
    }

    /// `lookupSymbolForPrivateIdentifierDeclaration` and `getPrivateIdentifierPropertyOfType`.
    /// `e`'s `#name` is the one declared by the innermost enclosing class that declares one, and
    /// `receiver` must have that same member.
    pub(super) fn is_private_name_in_reach(
        &mut self,
        file: FileId,
        e: ExprId,
        receiver: TypeId,
        name: Atom,
    ) -> bool {
        self.bound(file).private_class.contains_key(&e)
            && self.get_property_of_type(receiver, name).is_some()
    }

    /// Returns the type of the export `name` of the module whose type is `ty`, if it resolves to a
    /// value even though it's exported or imported as type-only. An alias that doesn't resolve is
    /// an error, and an error symbol has every meaning, including value.
    pub(super) fn type_only_member_of_module(&mut self, ty: TypeId, name: Atom) -> Option<TypeId> {
        let module = match *self.data(ty) {
            TypeData::Anon {
                origin: Origin::Module(module),
                ..
            } => module,
            // With a `default` of its own, it's a copy of the properties (`getSpreadType`), which
            // aren't type-only.
            TypeData::Anon {
                origin:
                    Origin::Namespace {
                        module,
                        default: SyntheticDefault::Absent,
                        ..
                    },
                ..
            } => self.symbol_of_module_value(module)?,
            _ => return None,
        };
        let export = self.files().module_export(module, name)?;
        let flags = self.get_symbol_flags(export);
        // `resolveAlias` reports why it finds no target.
        if flags == SymFlags::all() {
            self.check_target_of_alias_symbol(export);
        }
        flags
            .intersects(SymFlags::VALUE)
            .then(|| self.type_of_symbol(export))
    }

    /// `templateConstraintType`
    pub(super) fn template_constraint_type(&mut self) -> TypeId {
        self.union(&[
            TypeId::STRING,
            TypeId::NUMBER,
            TypeId::BOOLEAN,
            TypeId::BIGINT,
            TypeId::NULL,
            TypeId::UNDEFINED,
        ])
    }

    /// `isTypeAssignableTo(t, c.templateConstraintType)`
    fn is_assignable_to_template_constraint_type(&mut self, t: TypeId) -> bool {
        // FOR SPEED: most spans are strings and numbers. Such a type, or its base primitive type,
        // is a member of the union, and the comparison wouldn't resolve anything else.
        const MEMBERS: u32 =
            tf::STRING_LIKE | tf::NUMBER_LIKE | tf::BIGINT_LIKE | tf::BOOLEAN_LIKE | tf::NULLABLE;
        let flags = self.flags(t);
        if flags & MEMBERS != 0 && flags & tf::UNION == 0 || t == TypeId::BOOLEAN {
            return true;
        }
        let constraint = self.template_constraint_type();
        self.is_assignable(t, constraint)
    }

    /// `checkElementAccessExpression`. Returns the type of `a[b]` when it's reached, as
    /// `getFlowTypeOfAccessExpression` returns it, and whether the chain may short-circuit before
    /// it. `checkIndexedAccessIndexType` hasn't run yet. 2536, 4105 and 2542 use this type.
    pub(super) fn type_of_element_access_unchecked(
        &mut self,
        file: FileId,
        e: ExprId,
    ) -> (TypeId, bool) {
        let hir = self.hir(file);
        let ExprKind::Index { obj, index, chain } = hir.checked_kind(e) else {
            return (TypeId::UNRESOLVED, false);
        };
        let (object, may_short_circuit) = self.chain_receiver(file, obj, chain);
        let receiver = self.check_non_null_type(file, obj, object);
        let target = self.target_kind(file, e);
        // `getWidenedType(exprType)`. An assignment target or callee is looked up in the object's
        // widened type.
        let receiver = if target != AssignmentKind::None || self.is_called(file, e) {
            self.get_widened_type(receiver)
        } else {
            receiver
        };
        let key = self.type_of_expr(file, index);
        if self.is_any(receiver)
            && target == AssignmentKind::None
            && let Some(listed) = self.type_predicate_listed_for_any(file, e)
        {
            return (listed, may_short_circuit);
        }
        // `isErrorType(objectType) || objectType == silentNeverType`. The object type is returned
        // as is, neither indexed nor narrowed.
        if self.is_error_type(receiver) || receiver == TypeId::SILENT_NEVER {
            return (receiver, may_short_circuit);
        }
        // A `const` enum can only be indexed by a string literal.
        if !is_string_literal_like(hir, index) && self.is_const_enum_object(receiver) {
            if !hir.has_errors {
                self.error_at(self.span_of_parenthesized_expr(file, index), 2476, &[]);
            }
            return (TypeId::ERROR, may_short_circuit);
        }
        // `isForInVariableForNumericPropertyNames`: the variable of a `for..in` over an object with
        // numeric property names is treated as a number here.
        let key = if self.is_for_in_variable_for_numeric_names(file, index) {
            TypeId::NUMBER
        } else {
            key
        };
        // `AccessFlagsNoIndexSignatures`
        let no_index_signatures = target != AssignmentKind::None
            && self.is_generic_object_type(receiver)
            && !matches!(self.data(receiver), TypeData::ThisParam(_));
        let (cycles_before, work_before) = (self.cycles, self.work);
        // `getPropertyTypeForIndexType`. `isThisPropertyAccessInConstructor` makes the property
        // `autoType`.
        if hir.is_js()
            && let Some(name) = self.property_name_of_type(key)
            && let Some(initial) = self.auto_this_property(file, e, receiver, name)
        {
            return (
                self.flow_type_of_auto_access(file, e, initial, target),
                may_short_circuit,
            );
        }
        let mut access_flags = AccessFlags::empty();
        access_flags.set(AccessFlags::WRITING, target != AssignmentKind::None);
        access_flags.set(
            AccessFlags::EXPRESSION_POSITION,
            target != AssignmentKind::Definite,
        );
        access_flags.set(AccessFlags::NO_INDEX_SIGNATURES, no_index_signatures);
        let found = self.indexed_access_of_element_access(receiver, key, access_flags, (file, e));
        let declared = match found {
            Some(found) => found,
            // The lookup hit a cycle whose head is this expression or a caller, so not all members
            // are known.
            None if self.cycles != cycles_before
                && self.lowest_taint_since(work_before + 1) <= self.frames.len() =>
            {
                TypeId::UNRESOLVED
            }
            // `core.OrElse(c.getIndexedAccessTypeOrUndefined(..), c.errorType)`
            None => TypeId::ERROR,
        };
        // `getPropertyTypeForIndexType`. Each member of a union of keys is a property name.
        if (self.reports_unused() || self.can_mark_properties_as_referenced(file))
            && !self.is_generic(key)
            && !self
                .keys_that_name_no_private_member
                .contains(&(receiver, key))
        {
            let mut none_is_private = true;
            for &k in self.parts(key) {
                if let Some(name) = self.property_name_of_type(k) {
                    none_is_private &=
                        self.mark_property_as_referenced(file, receiver, name, Some(e), None);
                }
            }
            if none_is_private {
                self.keys_that_name_no_private_member
                    .insert((receiver, key));
            }
        }
        // `getResolvedSymbolOrNil(node)`: the property `getPropertyTypeForIndexType` found for a
        // key that is a property name, unless it returned nil.
        let prop = match self.property_name_of_type(key).filter(|_| found.is_some()) {
            Some(name) => {
                let apparent = self.apparent_type(receiver);
                match self.prop_ref(apparent, name) {
                    Some((prop, _)) => Some(prop),
                    // A property of a union, or of `Object` or `Function`.
                    None => self
                        .get_property_of_type(apparent, name)
                        .map(|found| found.0),
                }
            }
            None => None,
        };
        self.note_property_type_asked(prop, declared);
        let index_expression = (
            file,
            self.start_of(file, index),
            self.end_of_expr(file, index),
        );
        (
            self.get_flow_type_of_access_expression(
                file,
                e,
                prop,
                declared,
                index_expression,
                target,
            ),
            may_short_circuit,
        )
    }

    /// `checkIndexedAccessIndexType`
    pub(super) fn check_indexed_access_index_type(
        &mut self,
        ty: TypeId,
        access_node: (FileId, u32, u32),
        e: Option<ExprId>,
    ) -> TypeId {
        let TypeData::IndexedAccess { obj, index, .. } = *self.data(ty) else {
            return ty;
        };
        match self.invalid_index_key_code(obj, index) {
            Some(4105) => {
                let name = self.property_name_of_type(index).unwrap_or(Atom::NONE);
                self.error_at(access_node, 4105, &[Arg::Atom(name)]);
            }
            Some(code) => {
                self.error_at(access_node, code, &[Arg::Type(index), Arg::Type(obj)]);
            }
            None => {
                if e.is_some_and(|e| self.is_assignment_target(access_node.0, e))
                    && let Some((mapped_file, node, _)) = self.mapped_origin(obj)
                    && self.mapped_decl(mapped_file, node).readonly() == MappedModifier::Add
                {
                    self.error_at(access_node, 2542, &[Arg::Type(obj)]);
                }
                return ty;
            }
        }
        TypeId::ERROR
    }

    /// Returns the type of `a.b`, `a[b]` or `a()` when it's reached, and whether its optional chain
    /// may short-circuit before it.
    fn type_of_link(&mut self, file: FileId, e: ExprId) -> (TypeId, bool) {
        let hir = self.hir(file);
        match hir.checked_kind(e) {
            ExprKind::Dot { .. } => self.type_of_property_access(file, e),
            ExprKind::Index { .. } => {
                let (ty, may_short_circuit) = self.type_of_element_access_unchecked(file, e);
                // Its source position is only computed when there is something to check.
                if !matches!(self.data(ty), TypeData::IndexedAccess { .. }) {
                    return (ty, may_short_circuit);
                }
                let access_node = self.span_of_expr(file, e);
                (
                    self.check_indexed_access_index_type(ty, access_node, Some(e)),
                    may_short_circuit,
                )
            }
            // `checkCallExpression`: the type of a `require` call is the module.
            // `resolveExternalModuleTypeByLiteral`
            ExprKind::Call(_) if self.is_commonjs_require(file, e) => {
                // `getEmitSyntaxForUsageLocationWorker`. `require`'s argument resolves as CommonJS
                // in every file.
                let module = crate::bind::required_specifier(hir, e).and_then(|spec| {
                    let files = self.files();
                    files.module_of_specifier_as(file, spec, files.mode_of_require(file))
                });
                match module {
                    Some(module) => {
                        let value = self.resolve_external_module_symbol(module);
                        (self.type_of_alias_target(value), false)
                    }
                    None => (TypeId::ANY, false),
                }
            }
            ExprKind::Call(c) => {
                // Under `CheckModeSkipGenericFunctions`, `resolveCallExpression` defers a call to a
                // generic function that returns a function. It returns `resolvingSignature`, which
                // `checkCallExpression` turns into `silentNeverType`. `getResolvedSignature`
                // returns a cached signature before that.
                if self
                    .check_mode()
                    .contains(CheckMode::SKIP_GENERIC_FUNCTIONS)
                    && self.p.calls.get(&self.task, &(file, e)).is_none()
                    && self.defers_call_of_generic_function(file, e)
                {
                    // `skippedGenericFunction`
                    if self.check_mode().contains(CheckMode::INFERENTIAL)
                        && let Some(level) = self.get_inference_context(file, e)
                        && let Some(n) = &mut self.inference_contexts[level].context
                    {
                        n.skipped_generic_function = true;
                    }
                    return (TypeId::SILENT_NEVER, false);
                }
                let resolved = self.resolved_call_with_return(file, e);
                let call = &hir[c];
                let may_short_circuit = match call.chain {
                    Chain::No => false,
                    Chain::Start => {
                        let callee = self.type_of_expr(file, call.callee);
                        self.is_some_type_of_kind(callee, tf::NULLABLE | tf::VOID)
                    }
                    // `getOptionalExpressionType`. Whether the callee itself may be `undefined`
                    // doesn't count.
                    Chain::Continue => self.chain_receiver(file, call.callee, Chain::Continue).1,
                };
                // `checkCallExpression`
                if self.is_symbol_like(resolved.ret) && self.is_symbol_or_symbol_for_call(file, e) {
                    return (
                        self.get_es_symbol_like_type_for_node(file, e),
                        may_short_circuit,
                    );
                }
                (resolved.ret, may_short_circuit)
            }
            // `checkNonNullChain` removes the previous link's own nullability but keeps the
            // possibility that the chain short-circuited.
            ExprKind::NonNull(x) if self.is_in_optional_chain(file, x) => {
                let (ty, may_short_circuit) = self.type_of_link(file, x);
                (self.non_nullable(ty), may_short_circuit)
            }
            _ => (self.type_of_expr(file, e), false),
        }
    }

    pub(super) fn type_of_expr_uncached(&mut self, file: FileId, e: ExprId) -> TypeId {
        let hir = self.hir(file);
        match hir.checked_kind(e) {
            // `checkIdentifier`: the placeholder the parser synthesizes for a missing expression is
            // an error, so it is compatible with anything. A hole in an array literal is handled
            // differently.
            ExprKind::Missing => match self.bound(file).parent_of_expr(e) {
                Parent::Expr(parent) if matches!(hir[parent].kind, ExprKind::Array(_)) => {
                    self.undefined_widening()
                }
                _ => TypeId::ERROR,
            },
            ExprKind::Ident(name) => self.type_of_identifier(file, e, name),
            ExprKind::This => self.check_this_expression(file, e),
            ExprKind::Super => self.check_super_expression(file, e),
            ExprKind::Null => self.null_widening(),
            ExprKind::True => TypeId::FRESH_TRUE,
            ExprKind::False => TypeId::FRESH_FALSE,
            ExprKind::Number(n) => self.number_literal(hir.numbers[n as usize], true),
            // `checkPrivateIdentifierExpression`
            ExprKind::PrivateIdentifier(name) => {
                if let Some((_, m)) =
                    self.lookup_symbol_for_private_identifier_declaration(file, e, name)
                {
                    let symbol = self.symbol_of_member(file, m);
                    self.property_referenced(symbol);
                }
                TypeId::ANY
            }
            ExprKind::String(s) | ExprKind::JsxText(s) => self.string_literal(s, true),
            ExprKind::BigInt(text) => self.fresh_bigint_literal(text, false),
            ExprKind::Regex { .. } => self.global_ref(known::RegExp, &[]),
            // `checkTemplateExpression`
            ExprKind::Template { exprs } => {
                // The comparison runs for every span, whether or not the types are used. Comparing
                // `this` with a union resolves the type of every property of the class.
                let mut types: SmallVec<[TypeId; 4]> = SmallVec::new();
                for x in hir.ids(exprs) {
                    let t = self.type_of_expr(file, x);
                    types.push(
                        if t == TypeId::UNRESOLVED
                            || self.is_assignable_to_template_constraint_type(t)
                        {
                            t
                        } else {
                            TypeId::STRING
                        },
                    );
                }
                // The value it evaluates to, if that can be determined from the source text alone.
                // `IsTaggedTemplateExpression(node.Parent)`: neither the tag nor the template of a
                // tagged template is evaluated.
                let is_tag = matches!(self.bound(file).parent_of_expr(e), Parent::Expr(p)
                    if matches!(hir[p].kind, ExprKind::TaggedTemplate(c) if hir[c].callee == e || hir.template_of(c) == e))
                    && !is_parenthesized(hir, e);
                if !is_tag && let Some(EnumValue::String(text)) = self.constant_value(file, e) {
                    return self.string_literal(text, true);
                }
                let expects_literal = self.is_const_context(file, e)
                    // `isTemplateLiteralContext`: as an element access key it is typed by its
                    // possible values.
                    || matches!(self.bound(file).parent_of_expr(e), Parent::Expr(p) if matches!(hir.checked_kind(p), ExprKind::Index { index, .. } if index == e))
                    || self.contextual_type(file, e, ContextFlags::empty()).is_some_and(|c| self.parts(c).iter().any(|&m| self.is_template_literal_contextual_type(m)));
                if !expects_literal {
                    return TypeId::STRING;
                }
                let texts: Vec<Atom> = hir.ids(hir.template_texts(exprs)).collect();
                self.template_type(&texts, &types)
            }
            ExprKind::TaggedTemplate(_) | ExprKind::New(_) => {
                self.resolved_call_with_return(file, e).ret
            }
            ExprKind::Array(items) => {
                self.push_cached_contextual_type(file, e);
                let ty = self.type_of_array_literal(file, e, items);
                self.pop_contextual_type();
                ty
            }
            ExprKind::Object(props) => {
                self.push_cached_contextual_type(file, e);
                let checked = self.members_checked_in_literal.len();
                let kept = self.members_that_read_unassigned_type.len();
                let ty = self.type_of_object_literal(file, e, props);
                self.members_checked_in_literal.truncate(checked);
                self.members_that_read_unassigned_type.truncate(kept);
                self.pop_contextual_type();
                ty
            }
            ExprKind::Fn(func) => {
                self.check_node_deferred(file, e);
                self.check_function_expression_or_object_literal_method(file, e, func)
            }
            // `checkClassExpression`
            ExprKind::Class(class) => {
                // `checkClassLikeDeclaration` has no check mode.
                let outer = self.suspend_recheck();
                self.check_class_like_declaration(file, class);
                self.end_recheck(outer);
                self.check_node_deferred(file, e);
                let sym = self.class_sym(file, class);
                self.type_of_symbol(sym)
            }
            ExprKind::Dot { .. } | ExprKind::Index { .. } | ExprKind::Call(_) => {
                let (ty, may_short_circuit) = self.type_of_link(file, e);
                if may_short_circuit {
                    cold_path();
                    self.optional(ty)
                } else {
                    ty
                }
            }
            ExprKind::Unary { op, operand } => self.type_of_unary(file, e, op, operand),
            ExprKind::Binary { op, left, right } => self.type_of_binary(file, e, op, left, right),
            ExprKind::Assign { op, target, value } => match op {
                None => {
                    // `checkBinaryLikeExpression`: the left operand first. A pattern is
                    // destructured, not checked as an expression.
                    let is_pattern = target.is_some()
                        && matches!(hir[target].kind, ExprKind::Object(_) | ExprKind::Array(_))
                        && !is_parenthesized(hir, target);
                    if !is_pattern {
                        self.type_of_expr(file, target);
                    }
                    let source = self.type_of_expr(file, value);
                    self.precheck_assignment(file, e, target, source);
                    // `checkObjectLiteralAssignment`
                    if is_pattern
                        && self.p.files.options.strict_null_checks
                        && matches!(hir[target].kind, ExprKind::Object(props) if props.is_empty())
                    {
                        self.non_null_type(source)
                    } else {
                        source
                    }
                }
                Some(op) => self.type_of_binary(file, e, op, target, value),
            },
            // `checkConditionalExpression`
            ExprKind::Cond { test, branches } => {
                let Branches { yes, no } = hir.branches(branches);
                let tested = self.type_of_expr(file, test);
                self.check_truthiness_of_type(file, test, tested);
                self.precheck_with(|c| {
                    let body = Parent::Expr(yes);
                    c.check_testing_known_truthy_callable_or_awaitable_or_enum_member_type(
                        file, test, body,
                    );
                });
                let (yes, no) = (self.type_of_expr(file, yes), self.type_of_expr(file, no));
                self.union_reduced(&[yes, no])
            }
            ExprKind::Spread(x) => self.type_of_expr(file, x),
            // `checkSatisfiesExpression`
            ExprKind::Satisfies { expr: x, ty } => {
                self.precheck_type_node(file, ty);
                let source = self.type_of_expr(file, x);
                let target = self.type_from_node(file, ty);
                if self.is_error_type(target) {
                    return target;
                }
                // `check_source_file` reports errors for the stored type. A type derived from what
                // a loop has collected so far isn't stored, and the next check doesn't see one that
                // isn't `links.resolvedType`, but their errors are reported too. In each case the
                // comparison, the elaboration and the printing of a message can close a circularity.
                let incomplete = (self.frames.last())
                    .is_some_and(|frame| frame.incomplete_flow || frame.has_read_unassigned_type);
                let mut reported_later = Vec::new();
                let output = (!incomplete).then_some(&mut reported_later);
                check_satisfies(self, file, e, x, source, ty, output);
                source
            }
            ExprKind::AsConst(x) => {
                let ty = self.type_of_expr(file, x);
                self.regular(ty)
            }
            // `checkAwaitExpression`
            ExprKind::Await(x) => {
                let ty = self.type_of_expr(file, x);
                self.check_awaited_type(ty, true, self.span_of_expr(file, e), 1320)
            }
            ExprKind::Yield { value, star } => self.type_of_yield(file, e, value, star),
            // `checkAssertion`. The callers of `getQuickTypeOfExpression` call `quick_type_of_expr`
            // first.
            ExprKind::As { expr, ty } => {
                self.type_of_expr(file, expr);
                self.precheck_type_node(file, ty);
                self.check_node_deferred(file, e);
                self.type_from_node(file, ty)
            }
            // `checkNonNullAssertion`
            ExprKind::NonNull(x) => {
                if self.is_in_optional_chain(file, x) && self.is_non_null_chain(file, e) {
                    let (ty, may_short_circuit) = self.type_of_link(file, e);
                    return if may_short_circuit {
                        self.optional(ty)
                    } else {
                        ty
                    };
                }
                let ty = self.type_of_expr(file, x);
                self.non_nullable(ty)
            }
            // `checkExpressionWithTypeArguments`
            ExprKind::Instantiation { expr, type_args } => {
                let type_args = hir.list_at(type_args);
                self.precheck_type_nodes(file, type_args);
                let ty = self.type_of_expr(file, expr);
                self.with_type_arguments(ty, InstantiationExpression::Expr(file, e))
            }
            ExprKind::Jsx(j) => {
                let is_fragment = hir[j].tag.is_none();
                if !is_fragment {
                    self.check_node_deferred(file, e);
                }
                // `checkJsxFragment` defers nothing. It calls
                // `checkJsxOpeningLikeElementOrOpeningFragment`, then
                // `checkJsxChildren(node, CheckModeNormal)`.
                if is_fragment {
                    self.resolved_signature(file, e);
                    let outer = self.suspend_recheck();
                    self.jsx_child_types(file, e);
                    self.end_recheck(outer);
                }
                match self.jsx_element_type(file, hir.node(e)) {
                    // `checkJsxFragment`: `any` where `getJsxElementTypeAt` is the error type.
                    ty if is_fragment && self.is_error_type(ty) => TypeId::ANY,
                    ty => ty,
                }
            }
            ExprKind::ImportCall { args, phase } => {
                self.precheck_with(|c| c.aliases_import_call_or_meta_property(file, e));
                let hir = self.hir(file);
                let specifier = hir.id_at(args, 0);
                if phase == ImportPhase::Source && !matches!(hir[specifier].kind, ExprKind::Missing)
                {
                    let source = self.global_ref_checked(known::AbstractModuleSource, &[]);
                    let node = self.span_of_expr(file, e);
                    return self.create_promise_return_type(node, PromiseSite::ImportCall, source);
                }
                self.type_of_import_call(file, e, specifier)
            }
            // `checkImportMetaProperty`: `getGlobalImportMetaType`
            ExprKind::ImportMeta => self.global_ref_checked(known::ImportMeta, &[]),
            ExprKind::NewTarget(_) => self.type_of_new_target(file, e),
        }
    }

    /// `isTemplateLiteralContextualType`
    fn is_template_literal_contextual_type(&mut self, ty: TypeId) -> bool {
        match self.data(ty) {
            TypeData::StringLit { .. }
            | TypeData::Template { .. }
            | TypeData::EnumLit {
                value: EnumValue::String(_),
                ..
            } => true,
            // Among generic types, `keyof T` is a primitive.
            TypeData::Keyof(_) => false,
            _ => {
                self.is_deferred(ty) && {
                    let constraint = self.base_constraint(ty);
                    self.maybe_type_of_kind(constraint, tf::STRING_LIKE)
                }
            }
        }
    }

    /// `maybeTypeOfKind`: true if `ty` has one of the flags in `kind`. For a union or an intersection, true if any
    /// member does. The flags of the union itself, such as `boolean`, don't count.
    #[inline]
    pub(super) fn maybe_type_of_kind(&self, ty: TypeId, kind: u32) -> bool {
        self.types().member_flags(ty) & kind != 0
    }

    /// `maybeTypeOfKindConsideringBaseConstraint`
    pub(super) fn maybe_type_of_kind_considering_base_constraint(
        &mut self,
        ty: TypeId,
        kind: u32,
    ) -> bool {
        self.maybe_type_of_kind(ty, kind)
            || self
                .base_constraint_of(ty)
                .is_some_and(|base| self.maybe_type_of_kind(base, kind))
    }

    /// `getFreshTypeOfLiteralType(getBigIntLiteralType(..))`
    fn fresh_bigint_literal(&mut self, text: Atom, negative: bool) -> TypeId {
        self.intern(TypeData::BigIntLit {
            text,
            negative,
            fresh: true,
        })
    }

    /// `checkImportCallExpression`, for the call `e`, which is `import(specifier)`.
    fn type_of_import_call(&mut self, file: FileId, e: ExprId, specifier: ExprId) -> TypeId {
        let (hir, files) = (self.hir(file), self.files());
        let node = self.span_of_expr(file, e);
        // `getEmitSyntaxForUsageLocationWorker`. An `import()`'s emit format doesn't depend only on
        // the file.
        let usage = (file, files.emit_syntax_of_import_call(file));
        let mode = files.mode_of_import_call(file);
        let module = match hir[specifier].kind {
            // `resolveExternalModuleName`: `IsStringLiteralLike(moduleReferenceExpression)`
            ExprKind::String(text) if !is_parenthesized(hir, specifier) => {
                let options = match hir[e].kind {
                    ExprKind::ImportCall { args, .. } => hir.ids(args).nth(1),
                    _ => None,
                };
                self.module_of_import_call(file, text, mode, options)
            }
            _ => None,
        };
        // An unresolved module is an error, so the result is compatible with anything.
        let Some(module) = module else {
            return self.create_promise_return_type(node, PromiseSite::ImportCall, TypeId::ANY);
        };
        // The value of `export =`, if the module has one.
        let value = self.resolve_external_module_symbol(module);
        let mut ty = self.type_of_alias_target(value);
        if !self.is_any(ty) {
            // `createDefaultPropertyWrapperForModule`
            let default = Prop {
                name: known::default,
                flags: PropFlags::empty(),
                source: PropSource::Type(ty),
                mapper: MapperId::IDENTITY,
                name_type: TypeId::UNRESOLVED,
            };
            let wrapper = self.synth(Shape {
                props: vec_from_iter_in([default], self.arena),
                default_of: Some(module),
                ..Shape::new_in(self.arena)
            });
            // `isOnlyImportableAsDefault`: under Node a JSON module has only a default export.
            if files.is_only_importable_as_default(usage, module) {
                // `getTypeWithSyntheticDefaultOnly`
                ty = wrapper;
            } else if self.has_synthetic_default_import_type(ty, usage, module) {
                // `getTypeWithSyntheticDefaultImportType`: a module that may be its own default
                // export gets a synthetic default, which overrides its own.
                let with_default = if self.is_valid_spread_type(ty) {
                    self.spread(ty, wrapper)
                } else {
                    wrapper
                };
                // The symbol synthesized for it is a type literal without members, so
                // `IsEmptyAnonymousObjectType` treats it as `{}`.
                ty = self.map_type(with_default, |c, m| match c.data(m) {
                    TypeData::Synth(shape) => {
                        let is_spread = shape.literal.is_of_expression();
                        c.synth(Shape {
                            literal: match is_spread {
                                true => Literalness::SyntheticDefaultLiteral,
                                false => Literalness::SyntheticDefault,
                            },
                            is_regular: is_spread,
                            default_of: Some(module),
                            ..shape.to_shape(self.arena)
                        })
                    }
                    _ => m,
                });
            }
        }
        self.create_promise_return_type(node, PromiseSite::ImportCall, ty)
    }

    /// `resolveExternalModule` for the specifier `spec` of an `import()` of `file`, resolved in `mode`. `options` is the
    /// second argument, and `importAttributesType` is `getTypeOfPropertyOfType(checkExpressionCached(options), "with")`.
    pub(super) fn module_of_import_call(
        &mut self,
        file: FileId,
        spec: Atom,
        mode: ResolutionMode,
        options: Option<ExprId>,
    ) -> Option<Sym> {
        let files = self.files();
        let attributes = options.and_then(|options| {
            let options_type = self.type_of_expr(file, options);
            self.type_of_property_of_type(options_type, known::with)
        });
        let Some(attributes) = attributes else {
            return files.module_of_specifier_as(file, spec, mode);
        };
        let is_empty = self.is_empty_object_type(attributes);
        files.module_of_specifier_with_type(file, spec, mode, is_empty, &mut |module| {
            // `getTypeOfModuleImportAttributes`
            let expected = match files.attributes_type_literal_of_module(module) {
                Some((file, type_literal)) => self.type_from_node(file, type_literal),
                None => TypeId::EMPTY_OBJECT,
            };
            self.is_assignable(attributes, expected)
        })
    }

    // ───────────────────────────── names ─────────────────────────────

    /// `isCommonJSRequire`: `require("m")` in JavaScript, where the program itself doesn't define
    /// `require`.
    pub(super) fn is_commonjs_require(&mut self, file: FileId, e: ExprId) -> bool {
        let hir = self.hir(file);
        if !hir.is_js() || crate::bind::required_specifier(hir, e).is_none() {
            return false;
        }
        let ExprKind::Call(c) = hir[e].kind else {
            return false;
        };
        let Some(sym) = self.symbol_of_identifier(file, hir[c].callee, known::require) else {
            return true;
        };
        let flags = self.files().flags(sym);
        if flags.contains(SymFlags::ALIAS) {
            return false;
        }
        // `GetDeclarationOfKind`. The first function declaration (for a function) or else the first
        // variable declaration has to be ambient.
        let is_first_ambient = self.files().decls_of(sym).iter().find_map(|&(f, decl)| {
            let decl_hir = self.hir(f);
            let is_ambient = |flags: Flags| {
                flags.contains(Flags::AMBIENT) || decl_hir.kind == FileKind::Declaration
            };
            match decl {
                Decl::Fn(func) if flags.contains(SymFlags::FUNCTION) => {
                    Some(is_ambient(decl_hir[func].flags))
                }
                Decl::Var(pat) if !flags.contains(SymFlags::FUNCTION) => {
                    match self.bound(f).pat_parent[pat.idx()] {
                        PatParent::Var(d) => Some(is_ambient(decl_hir[d].flags)),
                        // A binding element isn't a variable declaration.
                        _ => None,
                    }
                }
                _ => None,
            }
        });
        is_first_ambient == Some(true)
    }

    /// `getResolvedSymbol`. Returns the symbol an identifier resolves to as a value, or `None` for
    /// `unknownSymbol` and `argumentsSymbol`.
    pub fn symbol_of_identifier(&mut self, file: FileId, e: ExprId, name: Atom) -> Option<Sym> {
        let found = self.resolve_identifier(file, e, name, false).ok()??;
        self.value_symbol_of_identifier(file, e, name, found)
    }

    /// Looks up what `resolveName` with `SymbolFlagsValue` finds in the symbol tables for an
    /// identifier expression. See `value_symbol_of_identifier`. `Err` carries the error code from
    /// `Files::resolve`.
    pub fn resolve_identifier(
        &self,
        file: FileId,
        e: ExprId,
        name: Atom,
        ignore_errors: bool,
    ) -> Result<Option<Sym>, u32> {
        let (files, bound) = (self.files(), self.bound(file));
        let local = bound.symbol_of_expr(e);
        if local.is_some() {
            let sym = files.sym(file, local);
            if let Some(export) = self.value_of_other_declaration(file, e) {
                return Ok(Some(export));
            }
            // `getSymbol`: an alias that doesn't resolve to a value doesn't match the value
            // meaning, and the search continues in outer scopes. If that finds nothing it is an
            // error, and the alias is the only symbol available.
            let in_exports = (SymFlags::VALUE | SymFlags::EXPORT_VALUE) - SymFlags::ENUM_MEMBER;
            if !files.flags(sym).intersects(SymFlags::VALUE)
                && let Ok(i) = bound.alias_idents.binary_search_by_key(&e, |alias| alias.0)
                && !files.means(sym, in_exports)
            {
                // `SymbolFlagsModuleMember`: the exports of a module or a namespace are searched
                // without the aliases of enum members. A compiled program finds them.
                let is_enum_member = files.means(sym, SymFlags::ENUM_MEMBER);
                if !(is_enum_member && files.is_compile_build()) {
                    let scope = bound.alias_idents[i].1;
                    let found = files.resolve_name(file, scope, name, SymFlags::VALUE);
                    if found.is_some() || is_enum_member {
                        return Ok(found);
                    }
                }
            }
            return Ok(Some(sym));
        }
        // `NameResolver.Resolve`: the arguments object of an enclosing function shadows any outer
        // declaration of that name.
        if name == known::arguments && bound.is_arguments_object(e) {
            return Ok(None);
        }
        // The exports of other declarations of an enclosing module, namespace or enum, in any file,
        // are in scope too, and take precedence over the globals.
        match bound.free_idents.binary_search_by_key(&e, |free| free.0) {
            Ok(i) => files
                .resolve(
                    file,
                    bound.free_idents[i].1,
                    name,
                    SymFlags::VALUE,
                    !ignore_errors,
                )
                .map_err(|error| error.0),
            Err(_) => Ok(files.global(name, SymFlags::VALUE)),
        }
    }

    /// What the identifier `e` resolves to instead of the symbol that the binder found in `e`'s own file: the exports of
    /// the module, namespace or enum around `e`, which other files declare too, come before the names declared around it.
    #[inline]
    pub(super) fn value_of_other_declaration(&self, file: FileId, e: ExprId) -> Option<Sym> {
        match self.file_without_augmentation.get() == Some(file) {
            true => None,
            false => self.value_in_reach_of_augmentation(file, e),
        }
    }

    #[cold]
    #[inline(never)]
    fn value_in_reach_of_augmentation(&self, file: FileId, e: ExprId) -> Option<Sym> {
        let hir::Expr { pos, kind, .. } = self.hir(file)[e];
        if !self.is_in_augmentation(file, pos) {
            return None;
        }
        let ExprKind::Ident(name) = kind else {
            return None;
        };
        let scope = self.enclosing_scope_of_expr(file, e);
        let meaning = SymFlags::VALUE | SymFlags::EXPORT_VALUE;
        let files = self.files();
        let local = files.sym(file, self.bound(file).symbol_of_expr(e));
        // An export of the block itself is among its locals, also if it can't merge with the module's.
        let found = files.resolve_name(file, scope, name, meaning)?;
        let found = files.export_symbol_of_value_symbol_if_exported(found);
        let local_export = files.export_symbol_of_value_symbol_if_exported(local);
        (found != local && found != local_export).then_some(found)
    }

    /// Whether `pos` is in a `declare module "m"`, a `declare global`, or a namespace or enum that another file declares
    /// too. `file_without_augmentation` is `file` from now on if it has none.
    fn is_in_augmentation(&self, file: FileId, pos: u32) -> bool {
        if let Some((of, start, end)) = self.reach_of_augmentations.get()
            && of == file
            && !(start..end).contains(&pos)
        {
            return false;
        }
        let hir = self.hir(file);
        if hir.modules.is_empty() && hir.enums.is_empty() {
            self.file_without_augmentation.set(Some(file));
            return false;
        }
        let mut known = self.augmentation_ranges.borrow_mut();
        let ranges = known.entry(file).or_insert_with(|| {
            let bound = self.bound(file);
            let is_merged = |symbol: SymbolId| {
                symbol.is_some() && bound.symbol(symbol).flags.contains(SymFlags::MERGED)
            };
            let modules = hir.modules.iter().zip(bound.module_symbol.iter());
            let modules = modules.filter(|&(module, &symbol)| {
                !matches!(module.name, hir::ModuleName::Ident(_)) || is_merged(symbol)
            });
            let enums = hir.enums.iter().zip(bound.enum_symbol.iter());
            let enums = enums.filter(|&(_, &symbol)| is_merged(symbol));
            let statements = (modules.map(|(module, _)| module.stmt))
                .chain(enums.map(|(declaration, _)| declaration.stmt));
            let mut ranges: Vec<_> = statements.map(|statement| hir[statement].loc).collect();
            ranges.shared_sort_unstable_by_key(|loc| (loc.pos, std::cmp::Reverse(loc.end)));
            ranges.dedup_by(|inner, outer| inner.end <= outer.end);
            ranges.into_boxed_slice()
        });
        let (Some(first), Some(last)) = (ranges.first(), ranges.last()) else {
            self.file_without_augmentation.set(Some(file));
            return false;
        };
        let reach = (file, first.pos, last.end);
        self.reach_of_augmentations.set(Some(reach));
        let before = ranges.partition_point(|loc| loc.pos <= pos);
        before > 0 && pos < ranges[before - 1].end
    }

    /// `getSymbol` for `found`, the symbol `resolve_identifier` returned for `e`, this time using
    /// types. The symbol tables assume every name imported from `export = value` is a property of
    /// the value. An alias that doesn't resolve to a value doesn't match the value meaning, so the
    /// search continues in outer scopes. Returns `None` if `getResolvedSymbol` is `unknownSymbol`.
    #[inline]
    pub(super) fn value_symbol_of_identifier(
        &mut self,
        file: FileId,
        e: ExprId,
        name: Atom,
        found: Sym,
    ) -> Option<Sym> {
        let (symbol, _) = self.value_symbol_and_flags_of_identifier(file, e, name, found)?;
        Some(symbol)
    }

    fn value_symbol_and_flags_of_identifier(
        &mut self,
        file: FileId,
        e: ExprId,
        name: Atom,
        found: Sym,
    ) -> Option<(Sym, SymFlags)> {
        let own = self.files().flags(found);
        if !own.contains(SymFlags::ALIAS)
            || own.intersects(SymFlags::VALUE)
            || (self.get_symbol(Some(found), SymFlags::VALUE | SymFlags::EXPORT_VALUE)).is_some()
        {
            return Some((found, own));
        }
        let bound = self.bound(file);
        let scope = [&bound.alias_idents[..], &bound.free_idents[..]]
            .into_iter()
            .find_map(|idents| {
                let i = idents.binary_search_by_key(&e, |ident| ident.0).ok()?;
                Some(idents[i].1)
            })?;
        let outer = self
            .resolve(file, scope, name, SymFlags::VALUE, false)
            .unwrap_or(None)?;
        Some((outer, self.files().flags(outer)))
    }

    /// `checkIdentifier`
    #[inline(never)]
    fn type_of_identifier(&mut self, file: FileId, e: ExprId, name: Atom) -> TypeId {
        // `Err` means `Resolve` returned nil, so `getResolvedSymbol` is `unknownSymbol`.
        let Ok(found) = self.resolve_identifier(file, e, name, false) else {
            cold_path();
            self.note_unresolved_identifier(file, e, name);
            return TypeId::ERROR;
        };
        let Some(sym) = found else {
            return match name {
                known::arguments if self.bound(file).is_arguments_object(e) => {
                    let hir = self.hir(file);
                    if hir.is_in_property_initializer_or_class_static_block(hir.node(e), true) {
                        let node = self.span_of_token(file, self.hir(file)[e].pos);
                        let is_early_error = Self::is_in_class_initializer(hir, hir.node(e));
                        self.error_at(node, 2815, &[]).class = DiagnosticClass::early_error_if(
                            is_early_error,
                            DiagnosticClass::Semantic,
                        );
                        return TypeId::ERROR;
                    }
                    self.global_ref(known::IArguments, &[])
                }
                // `RequireSymbol`
                known::require
                    if self.hir(file).is_js()
                        && matches!(self.bound(file).parent_of_expr(e), Parent::Expr(call) if crate::bind::require_argument(self.hir(file), call).is_some()) =>
                {
                    TypeId::ANY
                }
                // The binder never reached it, so nothing is reported.
                _ if matches!(self.bound(file).parent_of_expr(e), Parent::None) => {
                    TypeId::UNRESOLVED
                }
                // `getResolvedSymbol` returns `unknownSymbol`.
                _ => {
                    self.note_unresolved_identifier(file, e, name);
                    TypeId::ERROR
                }
            };
        };
        let Some((sym, flags)) = self.value_symbol_and_flags_of_identifier(file, e, name, sym)
        else {
            self.note_unresolved_identifier(file, e, name);
            return TypeId::ERROR;
        };
        if !self.contextual_binding_patterns.is_empty()
            && self.is_reference_within_contextual_pattern(file, e, sym)
        {
            cold_path();
            return TypeId::NON_INFERRABLE_ANY;
        }
        let cycles_before = self.cycles;
        let declared = self.type_of_symbol(sym);
        // `getTypeOfVariableOrParameterOrProperty` returns the type it computed to the first caller
        // and `links.resolvedType` to every later caller. The two differ after a circularity that
        // goes through a call. A reference in the variable's own initializer is never the first
        // caller, because the declaration is. While that call is in progress, the reference makes a
        // nested call.
        let declared = if self.cycles != cycles_before
            && let Some(cached) = self.p.symbol_types.get(&self.task, &sym)
            && cached != declared
            && self.is_in_own_initializer(file, e, sym)
            && !self.is_type_of_variable_in_progress(sym)
        {
            cold_path();
            cached
        } else {
            declared
        };
        // Of the variables of another file, only a `const` can come from a pattern that narrows it.
        let declared = if flags.intersects(SymFlags::VARIABLE)
            && (sym.file == file || flags.contains(SymFlags::CONST))
        {
            self.narrow_binding(file, e, sym, declared)
        } else {
            declared
        };
        let target = self.target_kind(file, e);
        if target != AssignmentKind::None {
            let is_variable = flags.intersects(SymFlags::VARIABLE);
            let assignment_error = if is_variable
                || self.hir(file).is_js() && flags.contains(SymFlags::VALUE_MODULE)
            {
                // `isReadonlySymbol`: `NodeFlagsConstant`, or `CheckFlagsReadonly`, which
                // `globalThis` has.
                let is_readonly = if is_variable {
                    flags.contains(SymFlags::CONST)
                } else {
                    sym == self.files().global_this_symbol
                };
                is_readonly.then_some(if is_variable { 2588 } else { 2540 })
            } else if flags.intersects(SymFlags::ENUM) {
                Some(2628)
            } else if flags.contains(SymFlags::CLASS) {
                Some(2629)
            } else if flags.intersects(SymFlags::MODULE) {
                Some(2631)
            } else if flags.contains(SymFlags::FUNCTION) {
                Some(2630)
            } else if flags.contains(SymFlags::ALIAS) {
                Some(2632)
            } else {
                Some(2539)
            };
            if let Some(assignment_error) = assignment_error {
                let node = self.span_of_token(file, self.hir(file)[e].pos);
                self.error_at(node, assignment_error, &[Arg::Atom(name)]);
                return TypeId::ERROR;
            }
        }
        // An import is narrowed like a variable.
        if !flags.intersects(SymFlags::VARIABLE | SymFlags::ALIAS)
            || target == AssignmentKind::Definite
        {
            if target == AssignmentKind::Definite
                && flags.intersects(SymFlags::VARIABLE)
                && self.is_in_compound_like_assignment(file, e)
            {
                return self.base_of_literal(declared);
            }
            return declared;
        }
        let narrowed = self.narrow_reference(file, e, sym, declared);
        // `getBaseTypeOfLiteralType(flowType)`, for the target of an operator that reads it and
        // then assigns it, including `++` and `--`.
        if target != AssignmentKind::None {
            self.base_of_literal(narrowed)
        } else {
            narrowed
        }
    }

    /// True if `e` is inside the initializer of the declaration `var sym = ..`.
    fn is_in_own_initializer(&self, file: FileId, e: ExprId, sym: Sym) -> bool {
        if sym.file != file {
            return false;
        }
        let (hir, bound) = (self.hir(file), self.bound(file));
        hir.find_ancestor(hir.node(e), |n| {
            matches!(hir.data(n), NodeData::VarDecl(d) if bound.pat_symbol[hir[d].pat.idx()] == sym.id)
        })
        .is_some()
    }

    /// True if a `getTypeOfVariableOrParameterOrPropertyWorker` call for the variable `sym` is in
    /// progress. `Query::Symbol` and `Query::Pat` are one resolution in tsgo.
    fn is_type_of_variable_in_progress(&self, sym: Sym) -> bool {
        self.stack.iter().any(|&q| match q {
            Query::Symbol(symbol) => symbol == sym,
            Query::Pat(file, name) => {
                let symbol = self.bound(file).pat_symbol[name.idx()];
                symbol.is_some() && self.files().sym(file, symbol) == sym
            }
            _ => false,
        })
    }

    /// True if `e` is assigned and not read: the left side of `=`, or part of a pattern there.
    #[inline]
    pub fn is_definite_assignment_target(&self, file: FileId, e: ExprId) -> bool {
        matches!(
            self.get_assignment_target(file, e),
            Some(AssignmentTarget::Assign(None) | AssignmentTarget::ForInOrOf)
        )
    }

    /// `getAssignmentTargetKind`
    #[inline]
    pub(super) fn target_kind(&self, file: FileId, e: ExprId) -> AssignmentKind {
        AssignmentKind::of_target(self.get_assignment_target(file, e))
    }

    /// `getAssignmentTargetKind(e) != AssignmentKindNone`: `e` is assigned, by `=` or in a pattern
    /// on its left, by an operator that reads it first, or by `++` and `--`.
    #[inline]
    pub(super) fn is_assignment_target(&self, file: FileId, e: ExprId) -> bool {
        self.get_assignment_target(file, e).is_some()
    }

    /// `GetAssignmentTarget`
    fn get_assignment_target(&self, file: FileId, e: ExprId) -> Option<AssignmentTarget> {
        let (hir, bound) = (self.hir(file), self.bound(file));
        let walk = WalkOutwards::AssignmentTarget;
        let around = |at| bound.get_assignment_target_or_pattern_around(hir, at);
        self.walk_outwards(walk, file, e, around).1
    }

    /// Follows `around` from `e` until it breaks. Returns the last expression reached and what it
    /// broke with. Where a walk ends is cached, so `around` may depend on the syntax alone.
    #[inline]
    fn walk_outwards<End>(
        &self,
        walk: WalkOutwards,
        file: FileId,
        e: ExprId,
        around: impl Fn(ExprId) -> ControlFlow<End, ExprId>,
    ) -> (ExprId, End) {
        match around(e) {
            ControlFlow::Continue(outer) => self.walk_further_outwards(walk, file, outer, around),
            ControlFlow::Break(end) => (e, end),
        }
    }

    #[inline(never)]
    fn walk_further_outwards<End>(
        &self,
        walk: WalkOutwards,
        file: FileId,
        mut at: ExprId,
        around: impl Fn(ExprId) -> ControlFlow<End, ExprId>,
    ) -> (ExprId, End) {
        let key = file.0 * WalkOutwards::COUNT + walk as u32 + 1;
        let mut passed: SmallVec<[ExprId; 4]> = SmallVec::new();
        let end = loop {
            let outer = match around(at) {
                ControlFlow::Continue(outer) => outer,
                ControlFlow::Break(end) => break end,
            };
            match self.recent_walks_outwards.borrow().get(key, at.0) {
                Some(outermost) => at = ExprId(outermost),
                None => {
                    passed.push(at);
                    at = outer;
                }
            }
        };
        if !passed.is_empty() {
            let mut recent = self.recent_walks_outwards.borrow_mut();
            for inner in passed {
                recent.put(key, inner.0, at.0);
            }
        }
        (at, end)
    }

    /// `isMethodAccessForCall`. A call doesn't see through `x!`.
    #[inline(always)]
    pub(super) fn is_called(&self, file: FileId, e: ExprId) -> bool {
        let hir = self.hir(file);
        matches!(self.bound(file).parent_of_expr(e), Parent::Expr(parent)
            if matches!(hir[parent].kind, ExprKind::Call(c) | ExprKind::New(c) if hir[c].callee == e))
    }

    /// Returns the class that `func` is a member of.
    pub(super) fn class_of_member_fn(&self, file: FileId, func: FnId) -> Option<ClassId> {
        let FnOwner::Member(m) = self.bound(file).fns[func.idx()].owner else {
            return None;
        };
        let MemberOwner::Class(c) = self.bound(file).member_owner[m.idx()] else {
            return None;
        };
        Some(c)
    }

    /// `GetThisContainer(e, false, false)`. Returns `e`'s nearest enclosing non-arrow function, or
    /// the class whose field initializer contains `e` and the side of that field. Returns
    /// `None` for any other container.
    pub(super) fn this_container(
        &self,
        file: FileId,
        e: ExprId,
    ) -> Option<Result<FnId, (ClassId, ClassSide)>> {
        let hir = self.hir(file);
        let mut inside = e;
        while let Some(function) = self.function_directly_around(file, inside) {
            match self.bound(file).fns[function.idx()].owner {
                FnOwner::Expr(arrow) if hir[function].kind == FnKind::Arrow => inside = arrow,
                _ => return Some(Ok(function)),
            }
        }
        Self::function_or_class_of(hir, hir.get_this_container(hir.node(inside)))
    }

    fn function_or_class_of(
        hir: &File,
        container: Node,
    ) -> Option<Result<FnId, (ClassId, ClassSide)>> {
        match hir.function_of(container).some() {
            Some(function) => Some(Ok(function)),
            None if hir.kind(container) == Kind::PropertyDeclaration => Some(Err((
                hir.class_of(hir.parent(container)),
                hir.class_side(container),
            ))),
            None => None,
        }
    }

    /// `this_container` for a node directly in `parent`. `Parent::Expr(e)` represents `e` itself.
    pub(super) fn this_container_from(
        &self,
        file: FileId,
        parent: Parent,
    ) -> Option<Result<FnId, (ClassId, ClassSide)>> {
        let hir = self.hir(file);
        let container = match parent {
            Parent::Expr(e) => hir.get_this_container(hir.node(e)),
            Parent::ClassDecorator(_) | Parent::MemberDecorator(_) | Parent::ParamDecorator(_) => {
                let class = self.bound(file).class_of_decorator(parent);
                hir.get_this_container(hir.node(class))
            }
            _ => hir.this_container_from(
                hir.node(parent),
                IncludeArrowFunctions::No,
                IncludeClassComputedPropertyName::No,
            ),
        };
        Self::function_or_class_of(hir, container)
    }

    #[inline(never)]
    pub(super) fn class_sym(&self, file: FileId, c: ClassId) -> Sym {
        self.files()
            .sym(file, self.bound(file).class_symbol[c.idx()])
    }

    /// `checkThisBeforeSuper`
    fn check_this_before_super(&mut self, file: FileId, e: ExprId, container: FnId, code: u32) {
        let (hir, flow) = (self.hir(file), self.bound(file).flow_of_expr(e));
        if let Some(class) = self.class_of_member_fn(file, container)
            && hir[class].extends.is_some()
            && !self.class_declaration_extends_null(self.class_sym(file, class))
            && flow.is_some()
            && !self.is_post_super(file, flow, &mut Vec::new())
        {
            self.error_at(self.span_of_token(file, hir[e].pos), code, &[]);
        }
    }

    /// `t.symbol == c.globalThisSymbol`
    fn is_global_this_type(&self, ty: TypeId) -> bool {
        matches!(
            self.data(ty),
            TypeData::Anon {
                origin: Origin::GlobalThis,
                ..
            }
        )
    }

    /// `checkThisExpression`
    pub(super) fn check_this_expression(&mut self, file: FileId, e: ExprId) -> TypeId {
        let hir = self.hir(file);
        let this = hir.node(e);
        let node = |c: &Self| c.span_of_expr(file, e);
        let mut container = match self.function_directly_around(file, e) {
            Some(function) => hir.node(function),
            None => hir.get_this_container_ex(
                this,
                IncludeArrowFunctions::Yes,
                IncludeClassComputedPropertyName::Yes,
            ),
        };
        let (mut captured_by_arrow_function, mut this_in_computed_property_name) = (false, false);
        if hir.kind(container) == Kind::Constructor {
            self.check_this_before_super(file, e, hir.function_of(container), 17009);
        }
        loop {
            if hir.kind(container) == Kind::ArrowFunction {
                // The next arrow function out is skipped the same way.
                container = match self.bound(file).fns[hir.function_of(container).idx()].owner {
                    FnOwner::Expr(arrow) => self.function_directly_around(file, arrow),
                    _ => None,
                }
                .map_or_else(
                    || {
                        let names = match this_in_computed_property_name {
                            true => IncludeClassComputedPropertyName::No,
                            false => IncludeClassComputedPropertyName::Yes,
                        };
                        hir.get_this_container_ex(container, IncludeArrowFunctions::No, names)
                    },
                    |function| hir.node(function),
                );
                captured_by_arrow_function = true;
                continue;
            }
            if hir.kind(container) != Kind::ComputedPropertyName {
                break;
            }
            let arrows = match captured_by_arrow_function {
                true => IncludeArrowFunctions::No,
                false => IncludeArrowFunctions::Yes,
            };
            container =
                hir.get_this_container_ex(container, arrows, IncludeClassComputedPropertyName::No);
            this_in_computed_property_name = true;
        }
        // `checkThisInStaticClassFieldInitializerInDecoratedClass`
        if hir.kind(container) == Kind::PropertyDeclaration
            && hir.is_static(container)
            && self.module_options(file).experimental_decorators
            && hir
                .find_ancestor(this, |n| n == hir.initializer(container))
                .is_some()
            && hir
                .decorators
                .iter()
                .any(|d| d.0 == DecoratorOwner::Class(hir.class_of(hir.parent(container))))
        {
            self.error_at(node(self), 2816, &[]);
        }
        match hir.kind(container) {
            _ if this_in_computed_property_name => {
                self.error_at(node(self), 2465, &[]);
            }
            Kind::ModuleDeclaration => {
                self.error_at(node(self), 2331, &[]);
            }
            Kind::EnumDeclaration => {
                self.error_at(node(self), 2332, &[]);
            }
            _ => {}
        }
        let Some(t) = self.try_get_this_type_at_ex(file, this, container) else {
            if !self.module_options(file).no_implicit_this {
                return TypeId::ANY;
            }
            let is_shadowed = self
                .try_get_this_type_at(file, container)
                .is_some_and(|t| !self.is_global_this_type(t));
            let (from, to) = self.get_error_range_for_node(file, container);
            let shadowed = is_shadowed.then(|| self.new_diagnostic((file, from, to), 2738, &[]));
            let diagnostic = self.error_at(node(self), 2683, &[]);
            if let Some(shadowed) = shadowed {
                diagnostic.add_related_info(shadowed);
            }
            return TypeId::ANY;
        };
        if captured_by_arrow_function
            && self.module_options(file).no_implicit_this
            && self.is_global_this_type(t)
        {
            self.error_at(node(self), 7041, &[]);
        }
        // `getFlowTypeOfReference(node, thisType)`
        if container != Node::FILE {
            self.flow_type_of_reference(file, e, t)
        } else {
            t
        }
    }

    /// FOR SPEED. `GetThisContainer(e, true, ..)`, if that's a function and only expressions,
    /// statements and object literals are between its body and `e`.
    pub(super) fn function_directly_around(&self, file: FileId, e: ExprId) -> Option<FnId> {
        let bound = self.bound(file);
        if bound.is_in_type_query(e) {
            return None;
        }
        let mut parent = bound.parent_of_expr(e);
        loop {
            parent = match parent {
                Parent::Expr(e) if e.is_some() => bound.parent_of_expr(e),
                Parent::Stmt(s) if s.is_some() => bound.parent_of_stmt(s),
                Parent::VarInit(d) => Parent::Stmt(bound.var_stmt[d.idx()]),
                Parent::Prop(p) | Parent::PropKey(p) => Parent::Expr(bound.prop_owner[p.idx()]),
                Parent::Case(c) => Parent::Stmt(bound.case_stmt[c.idx()]),
                Parent::FnBody(function) => return Some(function),
                _ => return None,
            };
        }
    }

    /// `tryGetThisTypeAt`
    fn try_get_this_type_at(&mut self, file: FileId, node: Node) -> Option<TypeId> {
        let container = self.hir(file).get_this_container(node);
        self.try_get_this_type_at_ex(file, node, container)
    }

    /// `tryGetThisTypeAtEx`, before control flow narrowing.
    fn try_get_this_type_at_ex(
        &mut self,
        file: FileId,
        node: Node,
        container: Node,
    ) -> Option<TypeId> {
        let hir = self.hir(file);
        if let Some((of, member, known)) = self.last_this_type
            && (of, member) == (file, container)
        {
            return Some(known);
        }
        if hir.kind(container).is_function_like() {
            let func = hir.function_of(container);
            let f = &hir[func];
            // In a parameter default only a declared `this` parameter counts.
            if f.this_param.is_some()
                || !hir.is_in_parameter_initializer_before_containing_function(node)
            {
                // `getSignatureOfFullSignatureType` comes before `getSignatureFromDeclaration`.
                let full_signature = self.full_signature(file, func);
                if let Some(sig) = full_signature
                    && let Some(this) = self.sig_this_type(sig)
                {
                    return Some(this);
                }
                if full_signature.is_none() && f.this_param.is_some() {
                    return Some(self.type_of_this_parameter(file, func));
                }
                // FOR SPEED: among functions that don't declare a `this` parameter, only an
                // accessor gets one in its `getSignatureFromDeclaration` signature. It comes from
                // the other accessor.
                if matches!(f.kind, FnKind::Getter | FnKind::Setter) {
                    let sig = self.sig_of_fn(file, func);
                    if let Some(this) = self.sig_this_type(sig) {
                        return Some(this);
                    }
                }
                if let FnOwner::Expr(owner) = self.bound(file).fns[func.idx()].owner {
                    let this = self.contextual_this_parameter_type_at(file, func, owner, node);
                    if this.is_some() {
                        return this;
                    }
                }
            }
        }
        let class = hir.class_of(hir.parent(container));
        if class.is_some() {
            let sym = self.class_sym(file, class);
            if hir.is_static(container) {
                return Some(self.type_of_symbol(sym));
            }
            let this = self.intern(TypeData::ThisParam(sym));
            // Nothing above depends on where `node` is in such a member.
            if !hir.is_js()
                && matches!(
                    hir.kind(container),
                    Kind::MethodDeclaration | Kind::Constructor
                )
            {
                self.last_this_type = Some((file, container, this));
            }
            return Some(this);
        }
        if container != Node::FILE {
            return None;
        }
        // `undefinedType` in a file with an `ExternalModuleIndicator`, `globalThis` in any other
        // file, including a CommonJS module.
        Some(if !hir.has_module_syntax {
            self.intern(TypeData::Anon {
                origin: Origin::GlobalThis,
                mapper: MapperId::IDENTITY,
            })
        } else {
            TypeId::UNDEFINED
        })
    }

    /// `getTypeOfSymbol(signature.thisParameter)`, which is `getTypeForVariableLikeDeclaration`.
    /// Uses the declared type if there is one. Otherwise tries the getter's type (for a setter),
    /// then `getContextualThisParameterType`, then falls back to `any`.
    pub(super) fn type_of_this_parameter(&mut self, file: FileId, func: FnId) -> TypeId {
        let hir = &self.trees_of_any_file(file).hir;
        let f = &hir[func];
        let declared = f.this_ty(hir);
        if declared.is_some() {
            return self.declared_type_of_this_parameter(file, f.this_param, declared);
        }
        // "For a parameter of a set accessor, use the type of the get accessor if one is present"
        if f.kind == FnKind::Setter
            && let Some((getter_file, getter)) =
                self.sibling_accessor_at_this_moment(file, func, FnKind::Getter)
        {
            if f.accessor_this_parameter().is_none() {
                let ty = self.return_type_of_fn(getter_file, getter);
                return self.widened_for_declaration(ty, None);
            }
            // "Use the type from the *getter*". If the getter has no `this` parameter,
            // `getterSignature.thisParameter` is this one. That's a circularity, which isn't
            // reported for a parameter without an initializer.
            return if self.hir(getter_file)[getter].this_param.is_some() {
                self.type_of_this_parameter(getter_file, getter)
            } else {
                TypeId::ANY
            };
        }
        if let FnOwner::Expr(owner) = self.bound(file).fns[func.idx()].owner {
            let is_without_context = self.this_parameters_without_context.contains(&(file, func));
            match self.assigned_type_of_this_parameter(file, func) {
                Some(assigned) if !is_without_context => return assigned,
                // What is reported while type arguments are inferred is dropped.
                Some(_) => {}
                None => match self.type_of_this_parameter_from_context(file, func, owner) {
                    Some(this) => return this,
                    // `isParameterOfContextSensitiveSignature`: only `assignParameterType` reports it.
                    None if self.is_context_sensitive_function_or_method(file, func, owner) => {
                        return TypeId::ANY;
                    }
                    None => {}
                },
            }
        }
        // `reportImplicitAny`. The binder doesn't bind the name, so `report_implicit_any_of_name`
        // doesn't handle it.
        let hir = self.hir(file);
        let this = &hir[f.this_param];
        if self.module_options(file).no_implicit_any
            && !this.flags.contains(Flags::REPARSED)
            && !(hir.is_js() && !self.is_check_js(file))
            && !self.is_private_within_ambient(file, func)
            && self.full_signature(file, func).is_none()
        {
            let start = hir[this.pat].pos;
            let args = [Arg::Bytes(b"this"), Arg::Type(TypeId::ANY)];
            self.error_at((file, start, start + 4), 7006, &args);
        }
        TypeId::ANY
    }

    /// `getContextualThisParameterType`, for the type of a `this` parameter without an annotation.
    fn type_of_this_parameter_from_context(
        &mut self,
        file: FileId,
        func: FnId,
        owner: ExprId,
    ) -> Option<TypeId> {
        // `pushTypeResolution` finds the parameter: after type argument inference the function can be its
        // own contextual type. `reportCircularityError` reports nothing for a parameter without an
        // initializer.
        if self.this_parameters_in_progress.contains(&(file, func)) {
            return Some(TypeId::ANY);
        }
        self.this_parameters_in_progress.push((file, func));
        let contextual = self.contextual_this_parameter_type(file, func, owner);
        self.this_parameters_in_progress.pop();
        contextual
    }

    /// `getTypeOfVariableOrParameterOrProperty` for the `this` parameter `p`, whose type annotation
    /// is `declared`. A `typeof this` in the annotation requests the parameter's own type.
    fn declared_type_of_this_parameter(
        &mut self,
        file: FileId,
        p: ParamId,
        declared: TypeNodeId,
    ) -> TypeId {
        let pat = self.trees_of_any_file(file).hir[p].pat;
        if let Some((known, _)) = self.p.pat_types.get(&self.task, &(file, pat)) {
            return known;
        }
        if let Some(known) = self.p.type_node_types.get(&self.task, &(file, declared)) {
            return known;
        }
        if let Some(raw) = self.provisional(Query::Pat(file, pat)) {
            return TypeId(raw as u32);
        }
        let error = TypeId::ERROR;
        let serial = self.work;
        if !self.enter(Query::Pat(file, pat)) {
            if !self.found_cycle {
                return TypeId::UNRESOLVED;
            }
            if !self.is_parameter_of_context_sensitive_signature(file, p) {
                self.cache_circularity_error_type_of_pat(file, pat, error);
            }
            return error;
        }
        let ty = self.type_from_node(file, declared);
        let left = self.leave(Query::Pat(file, pat));
        if !self.left_a_cycle {
            // `getTypeOfVariableOrParameterOrProperty` assigns `links.type` unless it has been assigned meanwhile.
            if self.innermost_in_flight(Query::Pat(file, pat)).is_some()
                && ty != TypeId::UNRESOLVED
                && self.assigns_links_since(serial)
            {
                cold_path();
                self.task.stop_writing_immediately();
                self.note_result(Query::Pat(file, pat));
                let stored = Stored::new();
                (self.p.pat_types).insert(&self.task, (file, pat), (ty, false), stored);
            } else if let Err(open) = left {
                self.cache_provisionally(Query::Pat(file, pat), u64::from(ty.0), open);
            }
            return ty;
        }
        if !self.is_parameter_of_context_sensitive_signature(file, p) {
            let stored = self.cycle_result();
            self.p
                .pat_types
                .rewrite(&self.task, (file, pat), (error, true), stored);
        }
        let (start, end) = self.get_error_range_for_node(file, self.hir(file).node(p));
        // The parameter of a `@this` tag has no name.
        let name: &[u8] = match self.hir(file)[pat].kind {
            PatKind::Missing => b"(Missing)",
            _ => b"this",
        };
        let (at, name) = ((file, start, end), Arg::Bytes(name));
        self.report_circularity_error(Query::Pat(file, pat), at, name, error, false);
        error
    }

    /// `checkNewTargetMetaProperty`
    fn type_of_new_target(&mut self, file: FileId, e: ExprId) -> TypeId {
        // `GetNewTargetContainer` is nil anywhere else: 17013.
        let Some(Ok(func)) = self.this_container(file, e) else {
            return TypeId::ERROR;
        };
        match self.hir(file)[func].kind {
            FnKind::Constructor => match self.class_of_member_fn(file, func) {
                Some(class) => {
                    let sym = self.class_sym(file, class);
                    self.type_of_symbol(sym)
                }
                None => TypeId::ANY,
            },
            FnKind::Decl => {
                let symbol = self.bound(file).fn_symbol[func.idx()];
                if symbol.is_none() {
                    return TypeId::ANY;
                }
                let sym = self.files().sym(file, symbol);
                self.type_of_symbol(sym)
            }
            FnKind::Expr => match self.bound(file).fns[func.idx()].owner {
                FnOwner::Expr(owner) => self.type_of_expr(file, owner),
                _ => TypeId::ANY,
            },
            _ => TypeId::ERROR,
        }
    }

    /// Call when a `this` in a member of `literal` gets its type in the check of another file. While a call with that argument is
    /// resolved, it has another type than later. The check of `file` may find types that follow from the call before it resolves
    /// it, and then it doesn't get there meanwhile.
    #[cold]
    #[inline(never)]
    fn discard_task_if_in_call_around(&self, file: FileId, literal: ExprId) {
        let pos = self.start_of(file, literal);
        let is_around = |q: &Query| {
            matches!(*q, Query::Call(of, call) if of == file
                && (self.start_of(file, call)..self.end_of_expr(file, call)).contains(&pos))
        };
        if let Some(at) = self.stack.iter().position(is_around) {
            self.discard_task_unless_first_at(at);
        }
    }

    /// `getContextualThisParameterType` for `owner`, a function expression or an object literal
    /// method.
    pub(super) fn contextual_this_parameter_type(
        &mut self,
        file: FileId,
        func: FnId,
        owner: ExprId,
    ) -> Option<TypeId> {
        self.contextual_this_parameter_type_at(file, func, owner, Node::NONE)
    }

    /// `getContextualThisParameterType` as `tryGetThisTypeAtEx` requests it for the `this`
    /// expression `node`. `checkExpressionCached(containingLiteral)` returns the results of
    /// different calls for a `this` in `func`'s signature and a `this` in its body.
    fn contextual_this_parameter_type_at(
        &mut self,
        file: FileId,
        func: FnId,
        owner: ExprId,
        node: Node,
    ) -> Option<TypeId> {
        let is_context_sensitive = self.is_context_sensitive_function_or_method(file, func, owner);
        // `getThisTypeOfDeclaration`: the `this` type assigned by `assignContextualParameterTypes`.
        if is_context_sensitive
            && let Some(sig) = self.assigned_contextual_signature(file, func)
            && let Some(this) = self.sig_this_type(sig)
        {
            return Some(this);
        }
        if self.hir(file)[func].kind == FnKind::Arrow {
            return None;
        }
        // `getContextualSignature` isn't cached, and the enclosing call may have been resolved
        // since the signature was assigned.
        if is_context_sensitive
            && let Some(sig) = self.contextual_signature(file, func)
            && let Some(this) = self.sig_this_type(sig)
        {
            return Some(this);
        }
        if !self.module_options(file).no_implicit_this && !self.hir(file).is_js() {
            return None;
        }
        let (hir, bound) = (self.hir(file), self.bound(file));
        if let Parent::Prop(p) = bound.parent_of_expr(owner) {
            let containing = bound.prop_owner[p.idx()];
            // `getContainingObjectLiteral`: for a method, an accessor, or a function that is the
            // whole value of a property.
            let is_member = match hir[p].kind {
                PropKind::Method | PropKind::Getter | PropKind::Setter => true,
                PropKind::Init => !is_parenthesized(hir, owner),
                PropKind::Shorthand | PropKind::Spread => false,
            };
            if is_member
                && containing.is_some()
                && matches!(hir[containing].kind, ExprKind::Object(_))
            {
                if self.task.file != Some(file) {
                    self.discard_task_if_in_call_around(file, containing);
                }
                // `getThisTypeOfObjectLiteralFromContextualType`. `this` comes from a `ThisType<T>`
                // in the literal's contextual type, or in that of a literal that directly contains
                // it as a property value.
                let context =
                    self.apparent_type_of_contextual_type(file, containing, ContextFlags::empty());
                let (mut literal, mut expected) = (containing, context);
                while let Some(ty) = expected {
                    // `getThisTypeFromContextualType` is a `mapType`.
                    if ty.is_never() {
                        return Some(ty);
                    }
                    let mut marked = Vec::new();
                    for &part in self.parts(ty) {
                        let pieces: &[TypeId] = match self.data(part) {
                            TypeData::Intersection(pieces) => pieces,
                            _ => std::slice::from_ref(&part),
                        };
                        // `getThisTypeArgument`: the first one. The apparent type of an
                        // intersection has the `this` argument after it.
                        if let Some(&this) = pieces
                            .iter()
                            .find_map(|&it| self.is_global_ref(it, known::ThisType, 1)?.first())
                        {
                            marked.push(this);
                        }
                    }
                    if !marked.is_empty() {
                        let this = self.union(&marked);
                        let mapper =
                            self.get_inference_context(file, containing)
                                .and_then(|level| {
                                    self.with_inference_context(level, |c, n| {
                                        c.fixing_mapper(n, this)
                                    })
                                });
                        return Some(self.instantiate(this, mapper.unwrap_or(MapperId::IDENTITY)));
                    }
                    let Parent::Prop(outer) = bound.parent_of_expr(literal) else {
                        break;
                    };
                    if hir[outer].kind != PropKind::Init || is_parenthesized(hir, literal) {
                        break;
                    }
                    literal = bound.prop_owner[outer.idx()];
                    if literal.is_none() || !matches!(hir[literal].kind, ExprKind::Object(_)) {
                        break;
                    }
                    expected =
                        self.apparent_type_of_contextual_type(file, literal, ContextFlags::empty());
                }
                // Otherwise it's the literal's contextual type, or else the literal's type.
                let this = match context {
                    Some(context) => self.non_nullable(context),
                    None => {
                        self.check_containing_object_literal_cached(file, containing, func, node)
                    }
                };
                return Some(self.widened(this));
            }
        }
        // In `obj.xxx = function () {}`, with any assignment operator, `this` is `obj`.
        if let Parent::Expr(parent) = bound.parent_of_expr(owner)
            && let ExprKind::Assign { target, value, .. } = hir[parent].kind
            && value == owner
            && target.is_some()
            && !is_parenthesized(hir, target)
            && let ExprKind::Dot { obj, .. } | ExprKind::Index { obj, .. } =
                hir.checked_kind(target)
        {
            // Not in `exports.Point = function (x) { this.x = x }`.
            if hir.is_js()
                && bound.commonjs_indicator.is_some()
                && !is_parenthesized(hir, obj)
                && let ExprKind::Ident(name) = hir[obj].kind
                && self
                    .symbol_of_identifier(file, obj, name)
                    .is_some_and(|s| self.files().flags(s).contains(SymFlags::MODULE_EXPORTS))
            {
                return None;
            }
            let this = self.type_of_expr(file, obj);
            return Some(self.widened(this));
        }
        None
    }

    /// `checkExpressionCached(containingLiteral)` in `getContextualThisParameterType(func)`. It has
    /// no re-entrancy guard, and when calls nest, the outermost one assigns `links.resolvedType`
    /// last. `node` is the `this` expression it's requested for, if any.
    fn check_containing_object_literal_cached(
        &mut self,
        file: FileId,
        literal: ExprId,
        func: FnId,
        node: Node,
    ) -> TypeId {
        /// True if `node` is the `this` of a type query that `checkSignatureDeclaration(func)`
        /// checks. The body's check is deferred.
        fn is_type_query_in_signature(hir: &hir::File, mut node: Node, func: FnId) -> bool {
            if node.is_none() || !hir.is_in_type_query(node) {
                return false;
            }
            loop {
                let parent = hir.parent(node);
                if parent.is_none() {
                    return false;
                }
                if hir.kind(parent).is_function_like() {
                    if hir.body(parent) == node {
                        return false;
                    }
                    if hir.function_of(parent) == func {
                        return true;
                    }
                }
                node = parent;
            }
        }
        /// True if `node` contains a type query's `this` whose `this` container is `func`.
        fn has_type_query_of_this(hir: &hir::File, node: Node, func: FnId) -> bool {
            let body = if hir.kind(node).is_function_like() {
                hir.body(node)
            } else {
                Node::NONE
            };
            hir.for_each_child(node, &mut |child| {
                child != body
                    && match hir.data(child) {
                        NodeData::Expr(e) if matches!(hir[e].kind, ExprKind::This) => {
                            let container = hir.get_this_container(child);
                            hir.is_in_type_query(child) && hir.function_of(container) == func
                        }
                        _ => has_type_query_of_this(hir, child, func),
                    }
            })
        }
        let ty = self.type_of_expr(file, literal);
        let TypeData::Anon {
            origin:
                Origin::ObjectLiteral(
                    _,
                    _,
                    is_js_literal,
                    in_const_context,
                    ObjectLiteralCheck::ForParent,
                    object_flags,
                    is_fresh,
                ),
            mapper,
        } = *self.data(ty)
        else {
            return ty;
        };
        let hir = self.hir(file);
        let ExprKind::Object(props) = hir[literal].kind else {
            return ty;
        };
        // `contextuallyCheckFunctionExpressionOrObjectLiteralMethod` ends with
        // `checkSignatureDeclaration` (an accessor is deferred). That requests the type of an
        // unannotated `this` parameter (`assignNonContextualParameterTypes`). Without a `this`
        // parameter, it requests the type of any `typeof this` in a parameter, the return type or a
        // type parameter.
        let is_typed_with_literal = |f: FnId| {
            matches!(hir[f].kind, FnKind::Method | FnKind::Expr)
                && if hir[f].this_param.is_some() {
                    hir[f].this_ty(hir).is_none()
                } else {
                    has_type_query_of_this(hir, hir.node(f), f)
                }
        };
        let is_requested_by_signature = matches!(hir[func].kind, FnKind::Method | FnKind::Expr)
            && if hir[func].this_param.is_some() {
                hir[func].this_ty(hir).is_none()
            } else {
                is_type_query_in_signature(hir, node, func)
            };
        let created_by = if is_requested_by_signature {
            ObjectLiteralCheck::ForThisParameter(func)
        } else if self.is_object_literal_cached_for_parent(file, literal) {
            return ty;
        } else {
            // The call for the first such function contains the calls for the others.
            let find_first = || {
                props.iter().find_map(|p| {
                    let value = hir[p].value;
                    match hir.exprs.get(value.idx())?.kind {
                        ExprKind::Fn(f) if !is_parenthesized(hir, value) => {
                            is_typed_with_literal(f).then_some(f)
                        }
                        _ => None,
                    }
                })
            };
            let first = *self
                .functions_typed_with_literals
                .entry((file, literal))
                .or_insert_with(find_first);
            first.map_or(
                ObjectLiteralCheck::ForThis,
                ObjectLiteralCheck::ForThisParameter,
            )
        };
        self.intern(TypeData::Anon {
            origin: Origin::ObjectLiteral(
                file,
                literal,
                is_js_literal,
                in_const_context,
                created_by,
                object_flags,
                is_fresh,
            ),
            mapper,
        })
    }

    /// True if the object literal `e`'s parent passes `e` itself to `checkExpressionCached`, so the
    /// type it gets for `e` is `links.resolvedType`. The callers that do:
    /// `checkDeclarationInitializer`, `getTypeOfVariableOrParameterOrPropertyWorker` for an export
    /// assignment, `getAssignmentDeclarationInitializerType` for an assignment to `module.exports`
    /// or to a property of `exports`, `checkAndAggregateReturnExpressionTypes`.
    fn is_object_literal_cached_for_parent(&self, file: FileId, e: ExprId) -> bool {
        use crate::bind::{JsDeclarationKind, assignment_declaration_kind};
        let (hir, bound) = (self.hir(file), self.bound(file));
        let is_returned = |returned: ExprId| {
            matches!(
                bound.parent_of_expr(returned),
                Parent::Stmt(s) if s.is_some() && matches!(hir[s].kind, StmtKind::Return(_))
            )
        };
        // `SkipParentheses`
        if is_returned(e) {
            return true;
        }
        // `GetRightMostAssignedExpression`
        let mut rightmost = e;
        while !is_parenthesized(hir, rightmost)
            && let Parent::Expr(parent) = bound.parent_of_expr(rightmost)
            && parent.is_some()
            && let ExprKind::Assign { value, .. } = hir[parent].kind
            && value == rightmost
        {
            if matches!(
                assignment_declaration_kind(hir, parent),
                JsDeclarationKind::ModuleExports | JsDeclarationKind::ExportsProperty(_)
            ) {
                return true;
            }
            rightmost = parent;
        }
        match bound.parent_of_expr(e) {
            // "`return await` is also safe to unwrap here"
            Parent::Expr(parent) => {
                parent.is_some()
                    && matches!(hir[parent].kind, ExprKind::Await(_))
                    && is_returned(parent)
                    && (self.enclosing_fn_of_expr(file, parent))
                        .is_some_and(|f| hir[f].flags.contains(Flags::ASYNC))
            }
            _ if is_parenthesized(hir, e) => false,
            Parent::VarInit(_)
            | Parent::ParamDefault(_)
            | Parent::PatPropDefault(_)
            | Parent::PatElemDefault(_) => true,
            Parent::MemberInit(m) => hir[m].init == e,
            Parent::Stmt(s) => {
                s.is_some()
                    && matches!(
                        hir[s].kind,
                        StmtKind::ExportDefault(_) | StmtKind::ExportAssign(_)
                    )
            }
            _ => false,
        }
    }

    /// `isContextSensitiveFunctionOrObjectLiteralMethod`. An accessor never is one.
    pub(super) fn is_context_sensitive_function_or_method(
        &self,
        file: FileId,
        func: FnId,
        owner: ExprId,
    ) -> bool {
        !matches!(self.hir(file)[func].kind, FnKind::Getter | FnKind::Setter)
            && self.is_context_sensitive(file, owner)
    }

    /// True if `type_of_expr` has `e`'s type cached.
    fn has_type_of_expr(&mut self, file: FileId, e: ExprId) -> bool {
        if self.is_rechecking() {
            self.rechecked_exprs.contains_key(&(file, e))
        } else {
            self.cached_type_of_expr(file, e).is_some()
        }
    }

    /// `checkPropertyAssignment`, `checkObjectLiteralMethod` and similar functions for the member
    /// `p`, as `checkObjectLiteral` calls them.
    pub(super) fn check_literal_member(&mut self, file: FileId, p: PropId) -> TypeId {
        if !self.is_rechecking() {
            return self.type_of_literal_prop(file, p);
        }
        // `getTypeOfAccessors` resolves an accessor once.
        if matches!(self.hir(file)[p].kind, PropKind::Getter | PropKind::Setter) {
            return self.type_of_literal_prop(file, p);
        }
        if let Some(&known) = self.rechecked_members.get(&(file, p)) {
            return known;
        }
        let query = Query::LiteralProp(file, p);
        if let Some(raw) = self.provisional_unassigned_type(query) {
            return TypeId(raw as u32);
        }
        let literal = self.check_of_literal_around(file, p);
        if let Some(literal) = literal
            && let Some(&(.., known)) = (self.members_checked_in_literal.iter())
                .rfind(|it| it.0 == (file, p) && it.1 == literal)
        {
            return known;
        }
        if !self.enter(query) {
            return TypeId::UNRESOLVED;
        }
        let outer = self.begin_recheck();
        let ty = self.type_of_literal_prop_uncached(file, p);
        self.end_recheck(outer);
        // An uncached check (`checkExpression`) stores nothing in `literal_prop_types`.
        self.settle_reported_without_entry();
        match self.leave(query) {
            Ok(_) => {
                self.rechecked_members.insert((file, p), ty);
            }
            Err(open) => {
                if self.has_left_unassigned_type() {
                    self.cache_provisionally(query, u64::from(ty.0), open);
                }
                if let Some(literal) = literal {
                    self.members_checked_in_literal
                        .push(((file, p), literal, ty));
                }
            }
        }
        let prop = &self.hir(file)[p];
        if matches!(prop.kind, PropKind::Init | PropKind::Method) {
            let literal = self.bound(file).prop_owner[p.idx()];
            self.add_intra_expression_inference_site(file, literal, prop.value, ty);
        }
        ty
    }

    /// If the check of the object literal that `p` is a member of is the innermost query, returns the serial number of its
    /// frame. `checkObjectLiteral` checks a member once, and the type of the literal and its index signatures get the type
    /// of that check, whatever a later check of the member would find.
    fn check_of_literal_around(&self, file: FileId, p: PropId) -> Option<u64> {
        let owner = self.bound(file).prop_owner[p.idx()];
        let is_in_check = owner.is_some()
            && matches!(self.hir(file)[owner].kind, ExprKind::Object(_))
            && self.stack.last() == Some(&Query::Expr(file, owner));
        self.frames
            .last()
            .filter(|_| is_in_check)
            .map(|frame| frame.serial)
    }

    /// `addIntraExpressionInferenceSite`, guarded by the conditions its three callers test first.
    /// `node`, whose type is `ty`, is a member or an element of `literal`. This doesn't test
    /// whether `literal` has a contextual type, because without one `inferFromIntraExpressionSites`
    /// finds nothing.
    fn add_intra_expression_inference_site(
        &mut self,
        file: FileId,
        literal: ExprId,
        node: ExprId,
        ty: TypeId,
    ) {
        let check_mode = self.check_mode();
        if check_mode.contains(CheckMode::INFERENTIAL)
            && !check_mode.contains(CheckMode::SKIP_CONTEXT_SENSITIVE)
            && node.is_some()
            && self.is_context_sensitive(file, node)
            && let Some(level) = self.get_inference_context(file, literal)
            && let Some(n) = &mut self.inference_contexts[level].context
        {
            n.intra_expression_inference_sites.push((file, node, ty));
            n.level = level;
        }
    }

    /// `checkObjectLiteral` gives the property it creates for the member `p` both `p`'s
    /// declarations and the type it just computed (`links.resolvedType`). `PropSource::Literal`
    /// reads `p`'s cached type, so it can represent that property only if the two types are the
    /// same. The cached type comes from the check with nothing pushed, and isn't requested while
    /// something is pushed.
    ///
    /// Also returns `PropFlags::DECLARED_IN_LITERAL` if `PropSource::Literal` can't be used. An accessor isn't
    /// checked (`checkNodeDeferred`): it has its declared type under any contextual type, and its
    /// return type may be circular through whatever the literal is assigned to.
    pub(super) fn source_of_literal_member(
        &mut self,
        file: FileId,
        p: PropId,
        name: Atom,
    ) -> (PropSource<'s>, PropFlags) {
        if self.is_rechecking()
            && !matches!(self.hir(file)[p].kind, PropKind::Getter | PropKind::Setter)
        {
            let ty = self.check_literal_member(file, p);
            if !self.inference_contexts.is_empty() || ty != self.type_of_literal_prop(file, p) {
                let source = Self::literal_member_of_type(file, p, name, ty, self.arena).source;
                return (source, PropFlags::DECLARED_IN_LITERAL);
            }
        }
        (PropSource::Literal(file, p), PropFlags::empty())
    }

    /// `source_of_literal_member`. `is_written` means `p`'s cached type won't be the type it has in
    /// this check, see `object_literal_in_flow_loop`. `members_that_read_unassigned_type` has that type if another
    /// check of `p` wouldn't compute it.
    fn source_of_literal_member_in(
        &mut self,
        file: FileId,
        p: PropId,
        name: Atom,
        is_written: bool,
    ) -> (PropSource<'s>, PropFlags) {
        if is_written && !matches!(self.hir(file)[p].kind, PropKind::Getter | PropKind::Setter) {
            let kept = self.members_that_read_unassigned_type.iter();
            let ty = match kept.rev().find(|kept| (kept.0, kept.1) == (file, p)) {
                Some(kept) => kept.2,
                None => self.check_literal_member(file, p),
            };
            let source = Self::literal_member_of_type(file, p, name, ty, self.arena).source;
            return (source, PropFlags::DECLARED_IN_LITERAL);
        }
        self.source_of_literal_member(file, p, name)
    }

    /// `checkObjectLiteral` creates a new type for the literal's symbol every time. `lazy_type` has the
    /// first check's members, so it's reused if the members are the same and the rank is 0 (`rank_of_literal_check`).
    fn recheck_object_literal(
        &mut self,
        file: FileId,
        e: ExprId,
        in_const_context: bool,
        lazy_type: TypeId,
    ) -> TypeId {
        let mut shape = self.build_object_literal_shape(file, e, in_const_context, false);
        let is_empty_resolved_type = shape.props.is_empty() && shape.index.is_empty();
        let rank = self.rank_of_literal_check();
        if is_empty_resolved_type
            || rank == 0
                && self.inference_contexts.is_empty()
                && self
                    .members(lazy_type)
                    .is_some_and(|members| members.shape().was_built_from(&shape))
        {
            return lazy_type;
        }
        shape.spread_rank = rank;
        self.object_literal_with_shape(lazy_type, shape)
    }

    /// `Shape::spread_rank` of the first type that the check in progress of an object literal creates.
    ///
    /// A call that's resolved inside its own resolution checks its arguments again. `checkObjectLiteral` creates a type
    /// on every call, so that resolution infers from another type than the resolution around it, even if the two have
    /// the same members. A reverse mapped type that's inferred from one has its own properties, and those are read
    /// while the properties of the other one are being inferred.
    fn rank_of_literal_check(&self) -> u32 {
        match self.is_rechecking() {
            true => self.recursive_call_resolutions,
            false => 0,
        }
    }

    /// `checkObjectLiteral` when a member has read a loop's incomplete type
    /// (`getTypeAtFlowLoopLabel`), `anySignature`, or a type that later requests don't get
    /// (`has_read_unassigned_type`). The properties get the types just computed. `lazy_type`'s
    /// members are resolved lazily, from the loop's complete type, the resolved signature or the
    /// assigned type.
    fn object_literal_in_flow_loop(
        &mut self,
        file: FileId,
        e: ExprId,
        in_const_context: bool,
        lazy_type: TypeId,
    ) -> TypeId {
        let shape = self.build_object_literal_shape(file, e, in_const_context, true);
        if shape.props.is_empty() && shape.index.is_empty() {
            return lazy_type;
        }
        self.object_literal_with_shape(lazy_type, shape)
    }

    /// Returns the type that another check of `lazy_type`'s literal produces, with `shape` as its
    /// members.
    fn object_literal_with_shape(&mut self, lazy_type: TypeId, mut shape: Shape<'s>) -> TypeId {
        shape.literal = if self.is_non_inferrable(lazy_type) {
            Literalness::Partial
        } else {
            Literalness::Literal
        };
        shape.symbol_declared_at = self.symbol_declaration_of_object_type(lazy_type);
        shape.mapper = self.mapper_of_object_literal_type(lazy_type);
        // An accessor is the same symbol in every check. Like the members of `lazy_type`, it's instantiated with the
        // literal's outer type parameters.
        for prop in &mut shape.props {
            if matches!(prop.source, PropSource::Literal(..)) {
                prop.mapper = shape.mapper;
            }
        }
        shape.is_js_literal = self.has_js_literal_flag(lazy_type);
        shape.contains_widening_type = self.contains_widening_type(lazy_type);
        self.synth(shape)
    }

    /// `getSpreadType(left, right, symbol, objectFlags, readonly)`. `ty` is the resulting type of
    /// a literal that contains a spread. Gives it the literal's symbol and object flags.
    /// Those flags propagate from the types of the members in the source, even from a member that a
    /// later spread overrides. What the last call of `get_spread_type` created has them already.
    fn with_symbol_of_literal(&mut self, ty: TypeId, symbol: SymbolOfSpread) -> TypeId {
        match self.data(ty) {
            TypeData::Union(_) => self.map_type(ty, |c, m| c.with_symbol_of_literal(m, symbol)),
            // A generic type isn't spread. It becomes `getIntersectionType([left, right])`.
            TypeData::Intersection(parts) => {
                let parts: Vec<TypeId> = parts
                    .iter()
                    .map(|&part| self.with_symbol_of_literal(part, symbol))
                    .collect();
                self.intersection(&parts)
            }
            TypeData::Synth(shape) if shape.literal.is_of_expression() && !symbol.is_on(shape) => {
                let mut shape = shape.to_shape(self.arena);
                symbol.put_on(&mut shape);
                self.synth(shape)
            }
            _ => ty,
        }
    }

    /// `checkSuperExpression`
    fn check_super_expression(&mut self, file: FileId, e: ExprId) -> TypeId {
        let hir = self.hir(file);
        let (sup, node) = (hir.node(e), self.span_of_expr(file, e));
        let is_call_expression = hir.kind(hir.parent(sup)) == Kind::CallExpression
            && hir.expression(hir.parent(sup)) == sup;
        let immediate_container = hir.get_super_container(sup);
        let mut container = immediate_container;
        while !is_call_expression && hir.kind(container) == Kind::ArrowFunction {
            container = hir.get_super_container(container);
        }
        let is_constructor = hir.kind(container) == Kind::Constructor;
        let class = hir.class_of(hir.parent(container)).some();
        let is_in_object_literal = hir.kind(hir.parent(container)) == Kind::ObjectLiteralExpression;
        let is_static = hir.is_static(container);
        // `isLegalUsageOfSuperExpression`
        let is_legal = if is_call_expression {
            is_constructor
        } else {
            (class.is_some() || is_in_object_literal)
                && match hir.kind(container) {
                    Kind::MethodDeclaration
                    | Kind::MethodSignature
                    | Kind::GetAccessor
                    | Kind::SetAccessor
                    | Kind::PropertyDeclaration => true,
                    Kind::ClassStaticBlockDeclaration => is_static,
                    Kind::PropertySignature | Kind::Constructor => !is_static,
                    _ => false,
                }
        };
        if !is_legal {
            let is_computed_property_name = |n: Node| match n == container {
                true => ControlFlow::Break(false),
                false if hir.kind(n) == Kind::ComputedPropertyName => ControlFlow::Break(true),
                false => ControlFlow::Continue(()),
            };
            let code = if hir
                .find_ancestor_or_quit(sup, is_computed_property_name)
                .is_some()
            {
                2466
            } else if is_call_expression {
                2337
            } else if class.is_none() && !is_in_object_literal {
                2660
            } else {
                2338
            };
            self.error_at(node, code, &[]).class = Self::super_error_class(hir, sup);
            return TypeId::ERROR;
        }
        if !is_call_expression && hir.kind(immediate_container) == Kind::Constructor {
            self.check_this_before_super(file, e, hir.function_of(container), 17011);
        }
        // "for object literal assume that type of 'super' is 'any'"
        let Some(class) = class else {
            return TypeId::ANY;
        };
        if hir[class].extends.is_none() {
            self.error_at(node, 2335, &[]).class = Self::super_error_class(hir, sup);
            return TypeId::ERROR;
        }
        let sym = self.class_sym(file, class);
        let constructor = self.base_constructor_type_of_class(sym);
        // `classDeclarationExtendsNull`
        if constructor == self.null_widening() {
            return if is_call_expression {
                TypeId::ERROR
            } else {
                constructor
            };
        }
        let Some(base) = self.base_types(sym).first().copied() else {
            return TypeId::ERROR;
        };
        // `isInConstructorArgumentInitializer`
        let is_argument = |n: Node| match hir.kind(n) {
            kind if kind.is_function_like_declaration() => ControlFlow::Break(false),
            Kind::Parameter if hir.parent(n) == container => ControlFlow::Break(true),
            _ => ControlFlow::Continue(()),
        };
        if is_constructor && hir.find_ancestor_or_quit(sup, is_argument).is_some() {
            self.error_at(node, 2336, &[]);
            return TypeId::ERROR;
        }
        if is_static || is_call_expression {
            constructor
        } else {
            let this = self.intern(TypeData::ThisParam(sym));
            self.type_with_this_argument(base, this)
        }
    }

    // ───────────────────────────── literals ─────────────────────────────

    /// `checkArrayLiteral`
    fn type_of_array_literal(&mut self, file: FileId, e: ExprId, items: IdList<ExprId>) -> TypeId {
        let hir = self.hir(file);
        let is_const = self.is_const_context(file, e);
        // `IsAssignmentTarget`
        let in_pattern = self.is_assignment_target(file, e);
        let context = self.apparent_type_of_contextual_type(file, e, ContextFlags::empty());
        let in_tuple_context = self.is_in_tuple_context(file, e, context);
        let is_forced = self.check_mode().contains(CheckMode::FORCE_TUPLE);
        let expects_tuple = is_const || in_pattern || in_tuple_context || is_forced;
        let exact = self.p.files.options.exact_optional_property_types;
        // `hasOmittedExpression`
        let mut has_hole = false;
        let mut types: SmallVec<[TypeId; 8]> = SmallVec::with_capacity(items.len());
        let mut flags: SmallVec<[ElemFlags; 8]> = SmallVec::with_capacity(items.len());
        for item in hir.ids(items) {
            match hir[item].kind {
                ExprKind::Spread(inner) => {
                    let spread = self.type_of_expr(file, inner);
                    // An array-like type represents its elements, which are expanded once we know
                    // what's being built from them.
                    if self.is_array_like(spread) {
                        types.push(spread);
                        flags.push(ElemFlags::VARIADIC);
                    } else {
                        types.push(if in_pattern {
                            self.rest_element_of_target(spread)
                        } else {
                            let error_node = self.span_of_parenthesized_expr(file, inner);
                            self.check_iterated_type_of_spread(spread, error_node)
                        });
                        flags.push(ElemFlags::REST);
                    }
                }
                // A hole is optional only under exactOptionalPropertyTypes, and then so is
                // everything after it.
                ExprKind::Missing if exact => {
                    has_hole = true;
                    types.push(TypeId::MISSING);
                    flags.push(ElemFlags::OPTIONAL);
                }
                ExprKind::Missing => {
                    types.push(self.undefined_widening());
                    flags.push(ElemFlags::REQUIRED);
                }
                _ => {
                    let ty = self.type_of_expr(file, item);
                    // `checkExpressionForMutableLocation`. An assertion has the asserted type.
                    let ty = if is_const {
                        self.regular(ty)
                    } else if matches!(hir[item].kind, ExprKind::As { .. } | ExprKind::AsConst(_)) {
                        ty
                    } else {
                        // `isConstContext`: the array isn't in one, so only the element's own
                        // contextual type counts.
                        let expected = self.contextual_type(file, item, ContextFlags::empty());
                        if self.is_valid_const_assertion_argument(file, item)
                            && expected.is_some_and(|c| self.is_const_type_variable(c, 0))
                        {
                            self.regular(ty)
                        } else {
                            let no_flags = ContextFlags::empty();
                            let expected = expected
                                .map(|c| self.instantiate_contextual_type(c, file, item, no_flags));
                            self.widen_literal_for_context(ty, expected)
                        }
                    };
                    if in_tuple_context {
                        self.add_intra_expression_inference_site(file, e, item, ty);
                    }
                    types.push(if has_hole {
                        self.optional_property(ty)
                    } else {
                        ty
                    });
                    flags.push(if has_hole {
                        ElemFlags::OPTIONAL
                    } else {
                        ElemFlags::REQUIRED
                    });
                }
            }
        }
        if expects_tuple {
            // Readonly, unless the contextual type is mutable.
            let is_readonly = is_const
                && !context
                    .is_some_and(|c| self.parts(c).iter().any(|&m| self.is_mutable_array_like(m)));
            let ty = self.normalized_tuple(&types, &flags, is_readonly);
            if in_pattern {
                return ty;
            }
            return self.create_array_literal_type(ty);
        }
        // `getIndexedAccessTypeOrUndefined(e, numberType) ?? anyType`
        for (ty, flag) in types.iter_mut().zip(&flags) {
            if flag.contains(ElemFlags::VARIADIC) {
                *ty = self
                    .indexed_access_if_any(*ty, TypeId::NUMBER)
                    .unwrap_or(TypeId::ANY);
            }
        }
        let nothing = if self.p.files.options.strict_null_checks {
            TypeId::IMPLICIT_NEVER
        } else {
            TypeId::UNDEFINED_WIDENING
        };
        let element = if types.is_empty() {
            nothing
        } else {
            self.union_reduced(&types)
        };
        let ty = self.array_of(element);
        self.create_array_literal_type(ty)
    }

    /// `createArrayLiteralType`. `cloneTypeReference(t)` makes a second type with `ty`'s target and
    /// type arguments, plus `ObjectFlagsArrayLiteral`. `cachedTypes` has one per `ty`.
    fn create_array_literal_type(&self, ty: TypeId) -> TypeId {
        let data = self.data(ty);
        if !matches!(data, TypeData::Ref { .. } | TypeData::Tuple { .. }) {
            return ty;
        }
        self.types().intern_key_with(
            TypeKey::Data(data),
            &ProvenanceKey {
                alias: None,
                origin: OriginKey::None,
                is_enum: false,
                stored_under: None,
                array_clone: ArrayClone::OfLiteral,
                has_other_instantiation: false,
            },
        )
    }

    /// `inTupleContext` for the array literal `e`, whose contextual type is `context`.
    pub(super) fn is_in_tuple_context(
        &mut self,
        file: FileId,
        e: ExprId,
        context: Option<TypeId>,
    ) -> bool {
        let (hir, bound) = (self.hir(file), self.bound(file));
        // `isSpreadIntoCallOrNew`
        if let Parent::Expr(spread) = bound.parent_of_expr(e)
            && matches!(hir[spread].kind, ExprKind::Spread(_))
            && let Parent::Expr(call) = bound.parent_of_expr(spread)
            && matches!(
                hir[call].kind,
                ExprKind::Call(_) | ExprKind::New(_) | ExprKind::ImportCall { .. }
            )
        {
            return true;
        }
        let Some(context) = context else { return false };
        // `getApparentTypeOfContextualType` maps the members without union reduction, so `unknown`
        // or `any` doesn't absorb a tuple next to it, and `someType` tests every mapped member. A
        // type parameter maps to its constraint, a mapped type to itself.
        self.parts(context).iter().any(|&member| {
            let apparent = if self.is_deferred(member) {
                self.base_constraint(member)
            } else {
                member
            };
            self.parts(apparent)
                .iter()
                .any(|&m| self.is_homomorphic_generic_mapped(m) || self.is_tuple_like(m))
        })
    }

    /// `isGenericMappedType(t) && t.nameType == nil && getHomomorphicTypeVariable(t.target ?? t) !=
    /// nil`: `{ [P in keyof T]: X }` that is generic in `T` and has no name type, which maps a
    /// tuple to a tuple.
    fn is_homomorphic_generic_mapped(&mut self, ty: TypeId) -> bool {
        let TypeData::Anon {
            origin: Origin::Mapped(file, node),
            ..
        } = *self.data(ty)
        else {
            return false;
        };
        self.mapped_decl(file, node).name_ty.is_none()
            && self.is_generic(ty)
            && self
                .homomorphic_type_variable(file, node, MapperId::IDENTITY)
                .is_some()
    }

    /// Returns the element type of `...c` in a destructuring assignment's target, where `c`'s type
    /// `target` isn't array-like (`checkArrayLiteral`). That's its number index type, else its
    /// iterated type, else `unknown`. Having neither isn't an error here.
    fn rest_element_of_target(&mut self, target: TypeId) -> TypeId {
        if let Some(element) = self.index_type_of_type(target, TypeId::NUMBER) {
            return element;
        }
        let usage = super::symbols::IterationUse::DestructuringInFlow;
        self.iterated_type_or_element_type(usage, target, TypeId::UNDEFINED, None)
            .unwrap_or(TypeId::UNKNOWN)
    }

    /// In a compile build object literals of an untyped file may be widened each by itself (`are_widened_each_by_itself`), and
    /// then none has the names of the others. A name that only some of them have reads as `getWidenedType` would have it: what
    /// those hold, or `undefined`.
    pub(super) fn type_of_name_that_some_literals_have(
        &mut self,
        literals: TypeId,
        name: Atom,
    ) -> Option<TypeId> {
        self.property_that_some_literals_have(literals, name)?;
        let mut held: SmallVec<[TypeId; 8]> = SmallVec::new();
        for &member in self.parts(literals) {
            held.extend(self.type_of_property(member, name));
        }
        held.push(TypeId::UNDEFINED);
        Some(self.union(&held))
    }

    /// The property `name` of the first of the object literals of an untyped file in the union `literals` that has one, in a
    /// compile build.
    pub(super) fn property_that_some_literals_have(
        &mut self,
        literals: TypeId,
        name: Atom,
    ) -> Option<(&'p Prop<'p>, MapperId)> {
        if !self.p.files.is_compile_build()
            || !self.is_union(literals)
            || !self.is_js_literal_type(literals)
        {
            return None;
        }
        (self.parts(literals).iter()).find_map(|&member| self.prop_ref(member, name))
    }

    /// `isJSLiteralType`
    pub(super) fn is_js_literal_type(&mut self, ty: TypeId) -> bool {
        // The flag has no effect under noImplicitAny.
        if self.p.files.options.no_implicit_any && !self.p.files.is_compile_build() {
            return false;
        }
        match self.data(ty) {
            TypeData::Union(members) => members
                .iter()
                .all(|&member| self.is_js_literal_type(member)),
            TypeData::Intersection(members) => members
                .iter()
                .any(|&member| self.is_js_literal_type(member)),
            _ if self.is_deferred(ty) => {
                let constraint = self.base_constraint(ty);
                constraint != ty && self.is_js_literal_type(constraint)
            }
            _ => self.has_js_literal_flag(ty),
        }
    }

    /// `t.objectFlags&ObjectFlagsJSLiteral != 0`
    pub(super) fn has_js_literal_flag(&self, ty: TypeId) -> bool {
        match *self.data(ty) {
            TypeData::Anon {
                origin:
                    Origin::ObjectLiteral(_, _, is_js_literal, ..)
                    | Origin::WidenedLiteral(_, _, is_js_literal, ..),
                ..
            } => is_js_literal,
            TypeData::Synth(ref shape) => shape.is_js_literal,
            _ => false,
        }
    }

    /// `checkObjectLiteral`. True if `literal`'s type gets `ObjectFlagsJSLiteral`: it's in a
    /// JavaScript file, and it either has no contextual type or is empty and has expando members. A
    /// type that `getSpreadType` creates never has the flag.
    pub(super) fn is_js_literal(&mut self, file: FileId, literal: ExprId) -> bool {
        // `isJSLiteralType`, `hasExcessProperties`: nothing reads the flag under noImplicitAny.
        if self.reports_implicit_any(file) {
            return false;
        }
        let (hir, bound) = (self.hir(file), self.bound(file));
        // `isInJSFile(node) && !isInJsonFile(node)`: what a loader has made of data is as closed as a JSON file.
        if !hir.is_js() || self.is_made_by_loader(file) {
            return false;
        }
        let symbol = bound.symbol_of_expr(literal);
        if symbol.is_some()
            && matches!(hir[literal].kind, ExprKind::Object(props) if props.is_empty())
            && !bound.table(bound.symbol(symbol).exports).is_empty()
        {
            return true;
        }
        let Some((call, argument)) = self.enclosing_call_argument(file, literal) else {
            return self
                .contextual_type(file, literal, ContextFlags::empty())
                .is_none();
        };
        // `getContextualTypeForArgumentAtIndex`. An argument always has a contextual type. It's
        // `any` if the signature has no parameter for it.
        if argument == literal {
            return false;
        }
        // `getContextuallyTypedParameterType`: a parameter of an immediately invoked function expression gets the type of its
        // argument as checked under `anySignature`, so the contextual type of that argument is `any`.
        let is_iife = matches!(hir[call].kind, ExprKind::Call(c) if matches!(hir[hir[c].callee].kind, ExprKind::Fn(_)));
        if is_iife {
            self.iife_resolving.push((file, call));
        }
        let context = self.contextual_type(file, literal, ContextFlags::empty());
        if is_iife {
            self.iife_resolving.pop();
        }
        context.is_none()
    }

    /// Returns the nearest call, `new` or tagged template that has `e` inside one of its arguments
    /// with only expressions in between, along with that argument.
    fn enclosing_call_argument(&self, file: FileId, e: ExprId) -> Option<(ExprId, ExprId)> {
        let (hir, bound) = (self.hir(file), self.bound(file));
        let call_or_expression_around = |child: ExprId| {
            let parent = match bound.parent_of_expr(child) {
                Parent::Expr(parent) if parent.is_some() => parent,
                Parent::Prop(prop) => bound.prop_owner[prop.idx()],
                _ => return ControlFlow::Break(None),
            };
            if let ExprKind::Call(call) | ExprKind::New(call) | ExprKind::TaggedTemplate(call) =
                hir[parent].kind
            {
                return ControlFlow::Break((hir[call].callee != child).then_some((parent, child)));
            }
            ControlFlow::Continue(parent)
        };
        let walk = WalkOutwards::CallArgument;
        self.walk_outwards(walk, file, e, call_or_expression_around)
            .1
    }

    /// `checkObjectLiteral` calls `isConstContext` first, which resolves the keys of a mapped type before a computed name asks
    /// for its members. `keyof` of a reverse mapped type infers the index signature, so in that order it can close a cycle.
    fn resolve_keys_of_contextual_type(&mut self, file: FileId, literal: ExprId) {
        if let Some(expected) = self.contextual_type(file, literal, ContextFlags::empty())
            && (self.types().object_flags(expected)).contains(ObjectFlags::HAS_REVERSE_MAPPED)
            && (self.const_context_parent(file, literal) != ControlFlow::Break(true)
                || is_parenthesized(self.hir(file), literal))
        {
            self.apparent_type_of_contextual_type(file, literal, ContextFlags::empty());
            self.resolve_keys_of_mapped_members(expected);
        }
    }

    fn resolve_keys_of_mapped_members(&mut self, ty: TypeId) {
        if let TypeData::Union(parts) | TypeData::Intersection(parts) = self.data(ty) {
            for &part in parts.iter() {
                self.resolve_keys_of_mapped_members(part);
            }
        } else if let Some((file, node, mapper)) = self.mapped_origin(ty) {
            self.mapped_constraint(file, node, mapper);
        }
    }

    /// `checkObjectLiteral`
    fn type_of_object_literal(&mut self, file: FileId, e: ExprId, props: Span<PropId>) -> TypeId {
        let hir = self.hir(file);
        if !self.is_rechecking() {
            self.check_grammar_object_literal_expression(file, e, props, true);
        }
        // `checkObjectLiteral` starts with `getApparentTypeOfContextualType`. Here the shape
        // requests it when it's built, which is too late for the errors the assignment's target
        // reports.
        if self.pattern_implying_contextual_type(file, e) == Some(PatternKind::Assignment) {
            self.apparent_type_of_contextual_type(file, e, ContextFlags::empty());
        }
        let kept = self.members_that_read_unassigned_type.len();
        let reads = (self.taints, self.any_signature_reads, kept);
        // "Spreads may cause an early bail; ensure computed names are always checked (this is cached)"
        for p in props.iter() {
            if let PropKey::Computed(key) = hir[p].key {
                self.resolve_keys_of_contextual_type(file, e);
                self.type_of_expr(file, key);
            }
        }
        let mut object_flags = ObjectFlags::empty();
        if !props.iter().any(|p| hir[p].kind == PropKind::Spread) {
            for p in props.iter() {
                object_flags |= self.precheck_member(file, p);
            }
            return self.create_object_literal_type(file, e, props, object_flags, reads);
        }
        // With spreads, its members depend on the spread types, so they're resolved eagerly.
        let scope = self.enclosing_scope_of_expr(file, e);
        let literal_mapper = self.identity_mapper_with_adopted(file, scope);
        let context = self.object_literal_context(file, e);
        let is_const = context.in_const_context;
        let symbol_with = |object_flags| SymbolOfSpread {
            declared_at: (file, hir[e].pos, e),
            mapper: literal_mapper,
            object_flags,
        };
        let mut result = TypeId::EMPTY_OBJECT;
        let mut rank = self.rank_of_literal_check();
        let mut pending = Shape::new_in(self.arena);
        let mut replaced = ReplacedMembers::default();
        // Start of the members that follow the last spread.
        let mut run = props.start;
        for p in props.iter() {
            let prop = &hir[p];
            if prop.kind == PropKind::Spread {
                let members = Span::new(run, p.0 - run);
                replaced.drop_from(&mut pending);
                if let Some(segment) =
                    self.create_object_literal_segment(file, members, &mut pending, is_const)
                {
                    result = self.get_spread_type(result, segment, is_const, &mut rank, None);
                }
                run = p.0 + 1;
                let spread = self.type_of_expr(file, prop.value);
                let spread = self.reduced(spread);
                // 2698 and `spread = c.errorType`. `check_spread` reports it, except in two cases.
                // The walk doesn't check a destructuring target as an expression. And the reference
                // may have such a type only under `CheckModeInferential`, where
                // `getNarrowableTypeForReference` doesn't substitute constraints.
                if !self.is_valid_spread_type(spread) {
                    if self.check_mode().contains(CheckMode::INFERENTIAL) {
                        self.report_spread_in_inference(file, e, p);
                    } else if self.is_definite_assignment_target(file, e)
                        && self.is_target_of_assignment_in_progress(file, e)
                    {
                        self.error(file, p, 2698, &[]);
                    }
                    result = TypeId::ERROR;
                    continue;
                }
                let spread = self.try_merge_union_of_object_type_and_empty_object(spread);
                // `checkSpreadPropOverrides`. `getPropertiesOfType` creates a union's properties,
                // which resolves each member's type for them. `check_spread_overrides` reports
                // 2783.
                if self.p.files.options.strict_null_checks {
                    self.reduced_apparent_type_as_object(spread);
                }
                if self.is_error_type(result) {
                    continue;
                }
                let is_last = p.0 + 1 == props.start + props.len;
                let symbol = is_last.then(|| symbol_with(object_flags));
                result = self.get_spread_type(result, spread, is_const, &mut rank, symbol);
                continue;
            }
            object_flags |= self.precheck_member(file, p);
            let Some(name) = self.name_of_literal_member(file, p) else {
                continue;
            };
            let (source, flags) = self.property_of_literal_member_in(file, p, name, context);
            replaced.note_member(name, pending.props.len());
            let is_written = self.has_read_unfinished_type_since(reads);
            let (source, source_flags) =
                self.source_of_literal_member_in(file, source, name, is_written);
            pending.props.push(Prop {
                name,
                flags: flags | source_flags,
                source,
                mapper: literal_mapper,
                name_type: TypeId::UNRESOLVED,
            });
        }
        self.check_spread_overrides(file, props);
        // The members after the last spread aren't added to an error type.
        if self.is_error_type(result) {
            return TypeId::ERROR;
        }
        // No spread has added anything, so no member precedes one.
        if result == TypeId::EMPTY_OBJECT {
            return self.create_object_literal_type(file, e, props, object_flags, reads);
        }
        let symbol = symbol_with(object_flags);
        let members = Span::new(run, props.start + props.len - run);
        replaced.drop_from(&mut pending);
        if let Some(segment) =
            self.create_object_literal_segment(file, members, &mut pending, is_const)
        {
            result = self.get_spread_type(result, segment, is_const, &mut rank, Some(symbol));
        }
        result = self.with_symbol_of_literal(result, symbol);
        // "remap the raw emptyObjectType fed in at the top into a fresh empty object literal type,
        // unique to this use site"
        self.map_type(result, |c, t| {
            if t != TypeId::EMPTY_OBJECT {
                return t;
            }
            let is_js_literal = c.is_js_literal(file, e);
            let empty = c.synth(Shape {
                literal: Literalness::Literal,
                is_js_literal,
                ..Shape::new_in(c.arena)
            });
            c.with_symbol_of_literal(empty, symbol)
        })
    }

    /// `createObjectLiteralType` where its result is the type of the literal `e`. The members are
    /// the non-spread entries of `props`. For `reads`, see `has_read_unfinished_type_since`.
    fn create_object_literal_type(
        &mut self,
        file: FileId,
        e: ExprId,
        props: Span<PropId>,
        object_flags: ObjectFlags,
        reads: (u64, u32, usize),
    ) -> TypeId {
        let is_written = self.has_read_unfinished_type_since(reads);
        let scope = self.enclosing_scope_of_expr(file, e);
        let mapper = self.identity_mapper_with_adopted(file, scope);
        let is_js_literal = self.is_js_literal(file, e);
        let in_const_context = self.is_const_context(file, e);
        let lazy_type = self.intern(TypeData::Anon {
            origin: Origin::ObjectLiteral(
                file,
                e,
                is_js_literal,
                in_const_context,
                ObjectLiteralCheck::ForParent,
                object_flags,
                true,
            ),
            mapper,
        });
        if self.is_rechecking() {
            self.recheck_object_literal(file, e, in_const_context, lazy_type)
        } else if is_written {
            self.object_literal_in_flow_loop(file, e, in_const_context, lazy_type)
        } else {
            // `getObjectLiteralIndexInfo` requests the members' types, accessors included, while
            // the literal is checked. `lazy_type`'s members are resolved lazily.
            self.index_infos_of_object_literal(file, props, false);
            lazy_type
        }
    }

    /// One iteration of `checkObjectLiteral`'s member loop, for the non-spread member `p`. Checks
    /// its value, so that a cycle through it is found while the literal is checked. An accessor is
    /// deferred (`checkNodeDeferred`). `type_of_literal_prop` resolves the literal type's members
    /// lazily, so the type is cacheable even if a member type isn't. Returns
    /// `t.objectFlags & ObjectFlagsPropagatingFlags`.
    fn precheck_member(&mut self, file: FileId, p: PropId) -> ObjectFlags {
        let hir = self.hir(file);
        let prop = &hir[p];
        let mut object_flags = ObjectFlags::empty();
        if prop.value.is_none() {
            return object_flags;
        }
        if matches!(hir[prop.value].kind, ExprKind::Fn(_)) {
            self.check_node_deferred(file, prop.value);
        }
        if matches!(prop.kind, PropKind::Getter | PropKind::Setter) {
            return object_flags;
        }
        let ty = self.check_literal_member(file, p);
        if self.contains_widening_type(ty) {
            object_flags |= ObjectFlags::CONTAINS_WIDENING_TYPE;
        }
        if self.is_non_inferrable(ty) {
            object_flags |= ObjectFlags::NON_INFERRABLE_TYPE;
        }
        object_flags
    }

    /// True if a member of the object literal being checked has read a loop's incomplete type, a type that the next check doesn't
    /// see (`note_unassigned_type`) or `anySignature` since `(taints, any_signature_reads)` was `reads`, or is one of those that
    /// `members_that_read_unassigned_type` has got since its length was `reads.2`. See
    /// `object_literal_in_flow_loop`.
    fn has_read_unfinished_type_since(&self, reads: (u64, u32, usize)) -> bool {
        // `recheck_in_flow_loop` taints the frame before anything is read.
        let is_in_flow_loop = self.taints != reads.0
            && (self.frames.last())
                .is_some_and(|frame| frame.incomplete_flow || frame.has_read_unassigned_type);
        // Or a member is `any` because it read `anySignature`. A type resolution in progress stores
        // the literal's type with that `any`: `const a = { k: ((p) => p)(a) }` is `{ k: any }`. See
        // `any_signature_while_arguments_are_checked`.
        is_in_flow_loop
            || self.any_signature_reads != reads.1
            || self.members_that_read_unassigned_type.len() != reads.2
    }

    /// `checkFunctionExpressionOrObjectLiteralMethod`
    fn check_function_expression_or_object_literal_method(
        &mut self,
        file: FileId,
        e: ExprId,
        func: FnId,
    ) -> TypeId {
        let check_mode = self.check_mode();
        if check_mode.contains(CheckMode::SKIP_CONTEXT_SENSITIVE)
            && self.is_context_sensitive(file, e)
        {
            if self.hir(file)[func].ret.is_none()
                && !self.has_context_sensitive_parameters(file, func)
                && let Some(contextual_signature) = self.contextual_signature(file, func)
                && let returned = self.sig_return(contextual_signature)
                && self.could_contain_type_variables(returned)
            {
                if let Some(cached) = (self.p.context_free_types).get(&self.task, &(file, func)) {
                    return cached;
                }
                let ret = self.return_type_of_fn_uncached(file, func, check_mode);
                let return_only_signature = self.types().intern_synth_sig(SynthSig {
                    type_params: ArenaBox::empty(),
                    params: ArenaBox::empty(),
                    ret,
                    this: None,
                    of: ArenaBox::empty(),
                    composite: CompositeKind::Union,
                });
                let return_only_type = self.synth(Shape {
                    call: vec_from_iter_in([return_only_signature], self.arena),
                    literal: Literalness::SkippedFunction,
                    ..Shape::new_in(self.arena)
                });
                // A result that depends on a circular query is provisional.
                if self.is_innermost_tainted() {
                    return return_only_type;
                }
                let stored = Stored::new();
                (self.p.context_free_types).insert(
                    &self.task,
                    (file, func),
                    return_only_type,
                    stored,
                );
                return return_only_type;
            }
            return self.any_function_type();
        }
        self.contextually_check_function_expression_or_object_literal_method(
            file, e, func, check_mode,
        );
        self.type_of_function_expression_symbol(file, func)
    }

    /// `getTypeOfSymbol` for a function expression, an arrow function or a method of an object literal.
    #[inline]
    pub(super) fn type_of_function_expression_symbol(
        &mut self,
        file: FileId,
        func: FnId,
    ) -> TypeId {
        let scope = self.bound(file).fns[func.idx()].scope;
        let parent = self.bound(file).scopes[scope.idx()].parent;
        let mapper = self.identity_mapper_with_adopted(file, parent);
        #[cfg(feature = "baselines")]
        let mapper = self.mapper_for_signature_help(file, func, mapper);
        self.intern_key(TypeKey::Fns {
            decls: &[(file, func)],
            mapper,
        })
    }

    /// `contextuallyCheckFunctionExpressionOrObjectLiteralMethod`
    pub(super) fn contextually_check_function_expression_or_object_literal_method(
        &mut self,
        file: FileId,
        e: ExprId,
        func: FnId,
        check_mode: CheckMode,
    ) {
        if self.is_context_checked(file, e, func) {
            return;
        }
        let contextual_signature = self.contextual_signature(file, func);
        // Computing the contextual type can re-enter this function during overload resolution of
        // the enclosing call.
        if self.is_context_checked(file, e, func) {
            return;
        }
        #[cfg(feature = "baselines")]
        if self.questions.is_checked_without_signature(file, func) {
            return;
        }
        // `links.flags |= NodeCheckFlagsContextChecked`, before anything else is read. The entry has
        // `getContextualSignature` until the signature for `assignContextualParameterTypes` exists.
        let checking = (self.context_checking).push(file, func, (contextual_signature, false));
        self.context_checking.checks[checking].has_check_mode =
            !(check_mode - CheckMode::SKIP_GENERIC_FUNCTIONS).is_empty()
                || self.is_checking_argument(file, e);
        let level = self.get_inference_context(file, e);
        let has_no_inference_context =
            level.is_none_or(|level| self.inference_contexts[level].context.is_none());
        let in_check = has_no_inference_context.then_some(ContextualSignatureInCheck {
            function: (file, func),
            signature: contextual_signature,
            contextual_types: self.contextual.len(),
            inference_contexts: self.inference_contexts.len(),
        });
        let outer_in_check = std::mem::replace(&mut self.contextual_signature_in_check, in_check);
        let (hir, bound) = (self.hir(file), self.bound(file));
        let f = &hir[func];
        // `getSignaturesOfType(getTypeOfSymbol(..))`. `resolveAnonymousTypeMembers` starts with
        // `getExportsOfSymbol`, which binds the names of `f[key] = value`. So that happens under
        // whatever is resolving this expression's type.
        let symbol = bound.symbol_of_function(hir, func);
        if symbol.is_some() && bound.symbol(symbol).exports.is_some() {
            self.late_bound_members(self.files().sym(file, symbol), ClassSide::Static);
        }
        // This creates the signature.
        if hir.is_js() {
            self.is_untyped_signature_in_js_file(file, func);
        }
        let is_inferential = check_mode.contains(CheckMode::INFERENTIAL);
        let is_context_sensitive = self.is_context_sensitive(file, e);
        let mut assigned: AssignedSignature = (None, false);
        if let Some(contextual) = contextual_signature {
            if is_context_sensitive {
                // A type in JavaScript that nothing requests isn't checked either.
                let read = match hir.is_js() && level.is_none() {
                    true => SmallVec::new(),
                    false => self.types_assigned_from_contextual_signature(file, func, contextual),
                };
                let instantiated = level.and_then(|level| {
                    if is_inferential && self.inference_contexts[level].context.is_some() {
                        self.infer_from_annotated_parameters_and_return(
                            file, func, contextual, level,
                        );
                    }
                    self.with_inference_context(level, |c, n| {
                        c.instantiate_signature_in_inference_context(
                            n,
                            contextual,
                            &read,
                            is_inferential,
                        )
                    })
                });
                #[cfg(feature = "baselines")]
                let instantiated = instantiated.map(|it| self.cloned_for_signature_help(it, e));
                assigned = (
                    Some(instantiated.unwrap_or(contextual)),
                    instantiated.is_some(),
                );
            } else if is_inferential
                && f.type_params.is_empty()
                // `len(node.Parameters())` counts a declared `this` parameter.
                && self.sig_params(contextual).len()
                    > f.params.len() + usize::from(f.this_ty(hir).is_some())
                && let Some(level) = level
                && self.inference_contexts[level].context.is_some()
            {
                self.infer_from_annotated_parameters_and_return(file, func, contextual, level);
            }
        }
        self.context_checking.checks[checking].assigned = assigned;
        // tsgo sets `NodeCheckFlagsContextChecked` no matter what's in progress. When a call is
        // resolved again and its callee is in a cycle, the callee is `any`, while the resolution it
        // interrupted continues with the type it computes itself
        // (`getTypeOfVariableOrParameterOrProperty` returns `t`, not `links.resolvedType`). That
        // outer resolution finds a signature, and finds the parameters as
        // `assignNonContextualParameterTypes` left them.
        let is_argument_of_untyped_call = contextual_signature.is_none()
            && self
                .untyped_call_resolved_again
                .is_some_and(|(call_file, call)| {
                    call_file == file && self.bound(file).parent_of_expr(e) == Parent::Expr(call)
                });
        // Results derived from a loop's incomplete type are final too (`taint_from`): nothing
        // resets the flag or a parameter's `links.resolvedType` when the loop completes.
        let is_checked_again = (self.frames.last()).is_some_and(|frame| {
            frame.marks.tainted() && (!frame.incomplete_flow || frame.marks.drops_reported())
        });
        let is_check_final = is_argument_of_untyped_call || !is_checked_again;
        // `assignContextualParameterTypes`, `assignNonContextualParameterTypes`
        if is_context_sensitive {
            // `assignContextualParameterTypes` skips an annotated `this` parameter. What
            // `assignNonContextualParameterTypes` assigns to one without an annotation stays: later the enclosing call
            // is resolved, and `getContextualSignature` is another.
            if contextual_signature.is_none() && f.this_param.is_some() {
                self.assigned_parameters.push(self.stack.len());
                if f.this_ty(hir).is_none() && f.kind != FnKind::Setter {
                    let this = self.type_of_this_parameter_from_context(file, func, e);
                    if this.is_none() {
                        self.this_parameters_without_context.insert((file, func));
                    }
                    self.context_checking.checks[checking].assigned_this =
                        Some(this.unwrap_or(TypeId::ANY));
                }
                self.type_of_this_parameter(file, func);
                self.assigned_parameters.pop();
            }
            for (i, p) in f.params.iter().enumerate() {
                self.assigned_parameters.push(self.stack.len());
                if contextual_signature.is_none() {
                    self.assigned_from_declarations.push(self.stack.len());
                }
                self.type_of_param(file, p);
                self.assigned_parameters.pop();
                if contextual_signature.is_none() {
                    self.assigned_from_declarations.pop();
                }
                self.context_checking.checks[checking].assigned_parameter_count = i + 1;
                // `assignContextualParameterTypes` skips an annotated parameter.
                if contextual_signature.is_none() || hir[p].ty.is_none() {
                    self.assign_binding_element_types(file, hir[p].pat);
                }
            }
        }
        let unmarked_rejections = self.unmarked_rejections;
        self.context_checking.checks[checking].assigned_parameter_count = f.params.len();
        let lacks_first_look = self.expected == Requested::Types
            && self.task.file == Some(file)
            && !self.context_checked_here.contains(&(file, func));
        if contextual_signature.is_some()
            && f.ret.is_none()
            && (lacks_first_look
                || (self.p.fn_return_types.get(&self.task, &(file, func))).is_none())
            && self.enter(Query::ReturnAtFirstLook(file, func))
        {
            // The return type is stored for good, so `anyFunctionType` may not be part of it.
            let check_mode = check_mode - CheckMode::SKIP_CONTEXT_SENSITIVE;
            let ty = self.return_type_of_fn_uncached(file, func, check_mode);
            // Under a check mode, `checkExpressionCachedEx` doesn't touch `flowLoopStack`, and a
            // return type derived from a loop's incomplete type is stored like any other. So
            // nothing resolves it from outside the loop, where walking back to the call that `e` is
            // an argument of would close a cycle. This doesn't apply if the parameters will be
            // assigned again.
            let is_stored_in_flow_loop = (is_check_final || !is_context_sensitive)
                && !(check_mode - CheckMode::SKIP_GENERIC_FUNCTIONS).is_empty();
            let q = Query::ReturnAtFirstLook(file, func);
            if self.is_innermost_tainted() {
                self.log_widening_errors();
            }
            let stored = match self.leave(q) {
                Ok(stored) => Some(stored),
                Err(open) => {
                    let left_frame = self.left_frame;
                    let stored = if is_stored_in_flow_loop {
                        self.incomplete_flow_result(q)
                    } else {
                        None
                    };
                    // While the results it depends on are in progress, requests for it don't push a
                    // resolution.
                    if stored.is_none() {
                        self.left_frame = left_frame;
                        // `signature.resolvedReturnType` is assigned in a cycle as well.
                        if ty != TypeId::UNRESOLVED
                            && let Some(stored) = self.stored_in_cycle()
                        {
                            Some(stored)
                        } else {
                            let returned = Query::Return(file, func);
                            self.cache_provisionally(returned, u64::from(ty.0), open);
                            None
                        }
                    } else {
                        stored
                    }
                }
            };
            // `if signature.resolvedReturnType == nil`: the first value wins.
            if let Some(stored) = stored {
                (self.p.fn_return_types).insert(&self.task, (file, func), (ty, false), stored);
                self.note_result(Query::Return(file, func));
            }
        }
        if let Some(contextual) = contextual_signature {
            self.note_contextual_signature_at_check(file, func, contextual);
        }
        // `checkSignatureDeclaration` has no check mode.
        let outer = self.suspend_recheck();
        self.precheck_signature(file, func);
        self.end_recheck(outer);
        let assigned_this = self.context_checking.checks[checking].assigned_this;
        self.context_checking.pop();
        self.contextual_signature_in_check = outer_in_check;
        // Behind a barrier (`eager`), a cycle isn't marked, and the query TypeScript makes instead of the one in progress there
        // makes the first look at the return type.
        let is_interrupted = self.unmarked_rejections != unmarked_rejections
            && contextual_signature.is_some()
            && f.ret.is_none()
            && self
                .innermost_barrier()
                .is_some_and(|at| at < self.frames.len())
            && !is_context_sensitive;
        if is_check_final && !is_interrupted {
            (self.p.context_checked).insert(&self.task, (file, func), assigned, Stored::new());
            self.context_checked_here.insert((file, func));
            if let Some(this) = assigned_this {
                let name = (file, self.hir(file)[f.this_param].pat);
                (self.p.pat_types).insert(&self.task, name, (this, false), Stored::new());
            }
        } else if let Some(at) = self.fully_marked.outermost_tainted(&self.frames) {
            let barrier = self
                .innermost_barrier()
                .filter(|&at| is_interrupted && at < self.frames.len());
            let at = barrier.map_or(at, |barrier| barrier.max(at));
            let serial = self.frames[at].serial;
            let under = (at, serial, (file, func), assigned, assigned_this);
            self.context_checked_under.push(under);
        }
    }

    /// `assignBindingElementTypes`
    fn assign_binding_element_types(&mut self, file: FileId, pattern: PatId) {
        let hir = self.hir(file);
        match hir[pattern].kind {
            PatKind::Object(props) => {
                for p in props.iter() {
                    self.assign_binding_element_type(file, hir[p].value);
                }
            }
            PatKind::Array(elems) => {
                for e in elems.iter() {
                    self.assign_binding_element_type(file, hir[e].pat);
                }
            }
            _ => {}
        }
    }

    fn assign_binding_element_type(&mut self, file: FileId, element: PatId) {
        // A hole in an array pattern.
        if element.is_none() || matches!(self.hir(file)[element].kind, PatKind::Missing) {
            return;
        }
        self.assigned_parameters.push(self.stack.len());
        self.type_of_pat(file, element);
        self.assigned_parameters.pop();
        self.assign_binding_element_types(file, element);
    }

    /// Returns `func`'s entry in `context_checked_under`.
    pub(super) fn context_checked_under_taint(
        &mut self,
        file: FileId,
        func: FnId,
    ) -> Option<AssignedSignature> {
        if self.context_checked_under.is_empty() {
            return None;
        }
        let frames = &self.frames;
        self.context_checked_under
            .retain(|&(at, serial, ..)| frames.get(at).is_some_and(|frame| frame.serial == serial));
        let mut under = self.context_checked_under.iter();
        under.find(|c| c.2 == (file, func)).map(|c| c.3)
    }

    /// `links.resolvedType` of `func`'s `this` parameter, which has no annotation.
    fn assigned_type_of_this_parameter(&mut self, file: FileId, func: FnId) -> Option<TypeId> {
        if let Some(in_progress) = self.context_checking.get(file, func) {
            return in_progress.assigned_this;
        }
        if self.context_checked_under_taint(file, func).is_some() {
            let mut under = self.context_checked_under.iter();
            return under.find(|c| c.2 == (file, func)).and_then(|c| c.4);
        }
        let name = (file, self.hir(file)[self.hir(file)[func].this_param].pat);
        Some(self.p.pat_types.get(&self.task, &name)?.0)
    }

    /// `links.flags&NodeCheckFlagsContextChecked != 0`. The first contextual check of a function
    /// also updates the inference context of the enclosing call. Another thread's check updated
    /// that thread's context, so its entry in `Program::context_checked` counts only if no
    /// inference context of this checker covers `e`.
    fn is_context_checked(&mut self, file: FileId, e: ExprId, func: FnId) -> bool {
        // `context_checked_here` is a subset of `Program::context_checked`.
        self.context_checking.contains(file, func)
            || self.context_checked_under_taint(file, func).is_some()
            || (self.p.context_checked.get(&self.task, &(file, func))).is_some()
                && (self.inference_contexts.is_empty()
                    || self.context_checked_here.contains(&(file, func))
                    || !self
                        .get_inference_context(file, e)
                        .is_some_and(|level| self.inference_contexts[level].context.is_some()))
    }

    /// `links.resolvedType == nil` for parameter `index` of the context-sensitive function `func`,
    /// meaning `assignParameterType` hasn't returned for it. Before the first check that's true of
    /// every parameter.
    pub(super) fn is_parameter_type_unassigned(
        &mut self,
        file: FileId,
        func: FnId,
        index: usize,
    ) -> bool {
        match self.context_checking.get(file, func) {
            Some(checking) => index >= checking.assigned_parameter_count,
            None => {
                self.context_checked_under_taint(file, func).is_none()
                    && (self.p.context_checked.get(&self.task, &(file, func))).is_none()
            }
        }
    }

    /// `NodeCheckFlagsContextChecked`, with the signature passed to
    /// `assignContextualParameterTypes`.
    pub(super) fn context_checked(&mut self, file: FileId, func: FnId) -> Option<Option<SigId>> {
        self.assigned_signature(file, func).map(|it| it.0)
    }

    /// Returns `sig`'s function if its type parameters are a contextual signature's, cloned for it
    /// by `instantiateSignature(contextualSignature,
    /// inferenceContext.mapper)`. In tsgo no other signature has that list (`core.Same`). Here a
    /// clone is identified by its declaration and the mapper, so the list equals the one in the
    /// parameter type instantiated the same way.
    pub(super) fn function_with_type_parameters_cloned_for_it(
        &mut self,
        sig: SigId,
    ) -> Option<(FileId, FnId)> {
        let declared = self.declared_sig(sig);
        let (file, func, _) = self.sig_decl(declared)?;
        if !self.hir(file)[func].type_params.is_empty() {
            return None;
        }
        self.takes_context(file, func)?;
        (self.assigned_signature(file, func)?.1).then_some((file, func))
    }

    fn assigned_signature(&mut self, file: FileId, func: FnId) -> Option<AssignedSignature> {
        match self.context_checking.get(file, func) {
            Some(in_progress) => Some(in_progress.assigned),
            None => match self.context_checked_under_taint(file, func) {
                Some(assigned) => Some(assigned),
                None => self.p.context_checked.get(&self.task, &(file, func)),
            },
        }
    }

    /// Returns the types `assignContextualParameterTypes` reads from `context` for `func`, in the
    /// same order.
    fn types_assigned_from_contextual_signature(
        &mut self,
        file: FileId,
        func: FnId,
        context: SigId,
    ) -> SmallVec<[TypeId; 8]> {
        let hir = self.hir(file);
        let mut read: SmallVec<[TypeId; 8]> = SmallVec::new();
        let type_params = self.sig_type_params(context);
        if !type_params.is_empty() && !hir[func].type_params.is_empty() {
            return read;
        }
        // `sig.typeParameters = context.typeParameters`: their constraints are instantiated with
        // the mapper as well.
        for &own in type_params.iter() {
            read.extend(self.constraint_of_type_param(own));
        }
        if hir[func].this_ty(hir).is_none() {
            self.read_this_parameter_of_instantiation(context, &mut read);
        }
        let params = self.sig_params_assigned_to(context, file, func);
        let rest = params.last().filter(|p| p.is_rest());
        for (i, p) in hir[func].params.iter().enumerate() {
            if hir[p].ty.is_some() {
                continue;
            }
            // `signatureHasRestParameter`
            if hir[p].flags.contains(Flags::REST) && i + 1 == hir[func].params.len() {
                // `getRestTypeAtPosition`
                for param in params.iter().skip(i) {
                    self.read_parameter_of_instantiation(context, param, &mut read);
                }
            }
            // `tryGetTypeAtPosition`
            if let Some(param) = params.get(i).or(rest) {
                self.read_parameter_of_instantiation(context, param, &mut read);
            }
        }
        read
    }

    /// Adds to `read` the types a mapper is applied to when the type of `sig`'s parameter `param`
    /// is read from `instantiateSignature(sig, mapper)`. `instantiateSymbol` returns the symbol
    /// itself if its type is resolved and can't contain type variables. `inferTypes` to `sig`'s
    /// type resolves it, so it's resolved in every call except the first one checked. For any other
    /// symbol, `instantiateSymbol` goes back to the declared parameter and combines `sig`'s mapper
    /// with the new one. The new mapper is then applied to what `sig`'s mapper has for every type
    /// parameter in the declared type, even one that `param.ty` no longer mentions: the other
    /// branch of a conditional type, `U` in `[V, any & F<U>]`.
    fn read_parameter_of_instantiation(
        &mut self,
        sig: SigId,
        param: &SigParam,
        read: &mut SmallVec<[TypeId; 8]>,
    ) {
        read.push(param.ty);
        if let Some((file, declaration)) = param.declaration
            && let Some(own) = self.mapper_combined_by_instantiate_symbol(sig, param.ty)
        {
            let declared = self.type_of_param(file, declaration);
            self.read_type_arguments_for(declared, own, read);
        }
    }

    /// `read_parameter_of_instantiation` for `sig.thisParameter`.
    fn read_this_parameter_of_instantiation(
        &mut self,
        sig: SigId,
        read: &mut SmallVec<[TypeId; 8]>,
    ) {
        let Some(this_type) = self.sig_this_type(sig) else {
            return;
        };
        read.push(this_type);
        if let Some((file, func, _)) = self.sig_decl(sig)
            && self.hir(file)[func].this_param.is_some()
            && let Some(own) = self.mapper_combined_by_instantiate_symbol(sig, this_type)
        {
            let declared = self.type_of_this_parameter(file, func);
            self.read_type_arguments_for(declared, own, read);
        }
    }

    /// Returns `links.mapper` for a parameter of `sig` whose type is `resolved`, or `None` if
    /// `instantiateSymbol` returns the parameter itself.
    fn mapper_combined_by_instantiate_symbol(
        &self,
        sig: SigId,
        resolved: TypeId,
    ) -> Option<MapperId> {
        let (_, _, own) = self.sig_decl(sig)?;
        (self.is_instantiating(own) && self.could_contain_type_variables(resolved)).then_some(own)
    }

    /// Adds to `read` what `own` maps each type parameter in `declared` to.
    fn read_type_arguments_for(
        &self,
        declared: TypeId,
        own: MapperId,
        read: &mut SmallVec<[TypeId; 8]>,
    ) {
        let mapping = self.types().mapping(own);
        let type_params: SmallVec<[TypeId; 8]> = mapping.iter().map(|pair| pair.0).collect();
        let mentioned = self.params_mentioned_in(declared, &type_params);
        for (pair, is_mentioned) in mapping.iter().zip(mentioned) {
            if is_mentioned && !read.contains(&pair.1) {
                read.push(pair.1);
            }
        }
    }

    /// `instantiateSignature(sig, n.mapper)`, or with `n.nonFixingMapper` if `may_not_fix` and
    /// `sig` ends in `...args: T`. The mapper is built for the parts of the instantiation that will
    /// be `read`.
    fn instantiate_signature_in_inference_context(
        &mut self,
        n: &mut Inference,
        sig: SigId,
        read: &[TypeId],
        may_not_fix: bool,
    ) -> SigId {
        let params = self.sig_params(sig);
        let is_fixing = !may_not_fix
            || !self
                .effective_rest_type(&params)
                .is_some_and(|rest| matches!(self.data(rest), TypeData::TypeParam(..)));
        let mut pairs: Vec<(TypeId, TypeId)> = Vec::new();
        for &ty in read {
            let mapper = if is_fixing {
                self.fixing_mapper(n, ty)
            } else {
                self.non_fixing_mapper(n, ty)
            };
            for &pair in self.types().mapping(mapper) {
                if !pairs.contains(&pair) {
                    pairs.push(pair);
                }
            }
        }
        if pairs.is_empty() {
            return sig;
        }
        let mapper = self.types().mapper(pairs);
        self.instantiate_sig(sig, mapper)
    }

    /// `checkExpressionCachedEx`
    pub(super) fn check_expression_cached_ex(
        &mut self,
        file: FileId,
        e: ExprId,
        check_mode: CheckMode,
    ) -> TypeId {
        // FOR SPEED: these only pass the mode to `getResolvedSignature`, which caches its first
        // result.
        let mut inner = e;
        while let ExprKind::Await(x) | ExprKind::NonNull(x) = self.hir(file)[inner].kind {
            inner = x;
        }
        let is_the_same_under_every_mode = matches!(
            self.hir(file)[inner].kind,
            ExprKind::Call(_) | ExprKind::New(_) | ExprKind::TaggedTemplate(_) | ExprKind::Jsx(_)
        ) && !check_mode
            .contains(CheckMode::SKIP_GENERIC_FUNCTIONS);
        if check_mode.is_empty() || is_the_same_under_every_mode {
            let outer = self.suspend_recheck();
            let ty = self.type_of_expr(file, e);
            self.end_recheck(outer);
            return if check_mode.contains(CheckMode::INFERENTIAL) {
                self.instantiate_type_with_single_generic_call_signature(file, e, ty, check_mode)
            } else {
                ty
            };
        }
        self.check_expression_uncached(file, e, check_mode)
    }

    /// `checkExpressionEx` for a caller that isn't rechecking. Doesn't read or store cached types.
    pub(super) fn check_expression_uncached(
        &mut self,
        file: FileId,
        e: ExprId,
        check_mode: CheckMode,
    ) -> TypeId {
        // Results computed under one mode aren't valid under another.
        let found_outside = self.set_rechecked_aside();
        let outer = self.begin_recheck();
        let ty = self.check_expression_ex(file, e, check_mode);
        self.end_recheck(outer);
        self.restore_rechecked(found_outside);
        ty
    }

    /// Whether a part of `checkExpression` that resolves more than the type of the expression is run where tsgo reaches it.
    /// A check always does. It once let that part wait for the walk of the file where nothing was in resolution. The walk of a
    /// file then stored the type of an expression without going around a ring that an earlier file goes around, closed no cycle,
    /// and so was trusted ahead of the order of the program: what `bun check` reported hung on which thread came first.
    /// Whoever asks for types alone (`Requested::Types`, `Requested::EarlyErrors`) walks next to no file, and a build asks for the
    /// types of a file behind its walk and of other files ahead of theirs. There nobody runs it ahead: the walk of the file does,
    /// so that the answer hangs on no order of tasks.
    pub(super) fn runs_checks_ahead_of_the_walk(&self) -> bool {
        !matches!(self.expected, Requested::Types | Requested::EarlyErrors)
            && !self.files().is_compile_build()
    }

    /// `checkSourceElement` for a type node in an expression, run at the point where
    /// `checkExpression` reaches it: `checkAssertion`, `checkSatisfiesExpression`, `resolveCall`,
    /// `checkExpressionWithTypeArguments`, `checkSignatureDeclaration`. It resolves more than
    /// `getTypeFromTypeNode` does, and some of that may already be in resolution:
    /// `class C { x = { a: null! as { p: C["x"] } } }`. Errors are dropped here. `check_expression`
    /// visits the node again and reports them.
    pub(super) fn precheck_type_node(&mut self, file: FileId, node: TypeNodeId) {
        if node.is_none() {
            return;
        }
        // FOR SPEED: `checkSourceElementWorker` has no case for these, and `checkTypeReferenceNode`
        // without type arguments only requests the type.
        let only_needs_type = match self.hir(file)[node].kind {
            TypeNodeKind::Ref { args, .. } if args.is_empty() => true,
            TypeNodeKind::Error
            | TypeNodeKind::Heritage { .. }
            | TypeNodeKind::Keyword(_)
            | TypeNodeKind::StringLit(_)
            | TypeNodeKind::NumberLit(_)
            | TypeNodeKind::BigIntLit { .. }
            | TypeNodeKind::BoolLit(_) => return,
            // Not only with something in resolution: the message of an error prints types, which resolves what the
            // statement around the expression asks for next, like the return type of the function it's in.
            _ => !self.runs_checks_ahead_of_the_walk(),
        };
        if only_needs_type {
            self.resolve_type_queries_within(file, node);
            let outer = self.looked_at_type_node.replace((file, node));
            self.type_from_node(file, node);
            self.looked_at_type_node = outer;
            return;
        }
        let reported = self.reported.len();
        self.check_type_node(file, node);
        self.reported.truncate(reported);
    }

    /// `checkSourceElements` for the type arguments of an expression. See `precheck_type_node`.
    pub(super) fn precheck_type_nodes(&mut self, file: FileId, nodes: IdList<TypeNodeId>) {
        for node in self.hir(file).ids(nodes) {
            self.precheck_type_node(file, node);
        }
    }

    /// `checkSourceElement` visits a type node's children before it requests the node's type. For a
    /// `typeof x` in a loop, `x`'s flow analysis reaches `node` again. `node` isn't in progress at
    /// that point, and the type it gets there is the one that's cached:
    /// `x = cond ? b : ((null! as (typeof x)["p"]), a)`.
    fn resolve_type_queries_within(&mut self, file: FileId, node: TypeNodeId) {
        // FOR SPEED: most files have no `typeof` type, and most type nodes here are a name.
        if !self.bound(file).has_type_queries()
            || matches!(self.hir(file)[node].kind, TypeNodeKind::Ref { args, .. } if args.is_empty())
        {
            return;
        }
        let hir = self.hir(file);
        let mut pending: SmallVec<[Node; 8]> = SmallVec::from_slice(&[hir.node(node)]);
        while let Some(at) = pending.pop() {
            if let NodeData::Type(inner) = hir.data(at)
                && matches!(hir[inner].kind, TypeNodeKind::Typeof { .. })
            {
                if inner != node {
                    // `c.currentNode`, which is where a limit error is reported.
                    let outer = self.looked_at_type_node.replace((file, inner));
                    self.type_from_node(file, inner);
                    self.looked_at_type_node = outer;
                }
                continue;
            }
            // `checkImportType` doesn't visit the type arguments.
            if hir.kind(at) == Kind::ImportType {
                continue;
            }
            let from = pending.len();
            hir.for_each_child(at, &mut |child| {
                pending.push(child);
                false
            });
            pending[from..].reverse();
        }
    }

    /// Runs `check`, a part of `checkExpression` that here belongs to the walk or to a pass over
    /// the file, at the point where tsgo reaches it, because what `check` resolves may be in
    /// resolution, or the statement around the expression asks for it next: the message of an error
    /// prints types. Errors it reports directly are dropped. The walk or the pass runs it again and
    /// reports them.
    fn precheck_with(&mut self, check: impl FnOnce(&mut Self)) {
        if self.runs_checks_ahead_of_the_walk() {
            let (reported, requests) =
                (self.reported.len(), self.reported_iteration_requests.len());
            let outer = std::mem::replace(&mut self.is_prechecking, true);
            check(self);
            self.end_precheck(outer, reported, requests);
        }
    }

    /// The end of `precheck_with`, whose arguments are what it saved before the check.
    fn end_precheck(&mut self, outer: bool, reported: usize, requests: usize) {
        self.is_prechecking = outer;
        if self.reported.len() > reported && !self.checks_around_failed_calls.is_empty() {
            self.keep_reported_around_failed_call(reported);
        }
        // The walk may find other types than a question before the check did.
        if !self.is_asked_before_check() {
            self.reported.truncate(reported);
        }
        self.settle_iteration_requests(requests, true);
    }

    /// See `CheckAroundFailedCall`. The innermost frame has reported the diagnostics from index `from` on, in a part
    /// of its check that the walk runs again. The walk reads the types of the first check, and doesn't find them.
    #[cold]
    #[inline(never)]
    fn keep_reported_around_failed_call(&mut self, from: usize) {
        let at = self.frames.len() - 1;
        let key = (at, self.frames[at].serial);
        let mut checks = self.checks_around_failed_calls.iter();
        if let Query::Expr(file, e) = self.stack[at]
            && checks.any(|it| it.frames.contains(&key))
        {
            self.log_reported_in_flow_loop(from, file, e);
        }
    }

    /// See `CheckAroundFailedCall`. The innermost frame is about to be left.
    #[cold]
    #[inline(never)]
    fn end_check_around_failed_call(&mut self) {
        let at = self.frames.len() - 1;
        let key = (at, self.frames[at].serial);
        let mut checks = std::mem::take(&mut self.checks_around_failed_calls);
        checks.retain(|it| {
            if it.frames[0] != key {
                return true;
            }
            for &(e, stored) in &it.types {
                self.cache_type_of_expr(it.file, e, stored, Stored::new());
            }
            false
        });
        self.checks_around_failed_calls = checks;
    }

    /// `checkBinaryLikeExpression` for `e`, which is `target = ..`. Runs
    /// `checkDestructuringAssignment` or `checkAssignmentOperator`. The comparison resolves
    /// property types: `declare let t: { p: typeof a }; const a = (t = { p: 1 });`.
    fn precheck_assignment(&mut self, file: FileId, e: ExprId, target: ExprId, source: TypeId) {
        let hir = self.hir(file);
        if target.is_none() {
            return;
        }
        self.precheck_with(|c| {
            if !matches!(hir[target].kind, ExprKind::Object(_) | ExprKind::Array(_))
                || is_parenthesized(hir, target)
            {
                c.check_plain_assignment_operator(file, e, Some(source));
            } else if !c.is_assignment_element_with_initializer(file, e) {
                c.check_destructuring_assignment(file, target, source);
            }
        });
    }

    /// `checkSignatureDeclaration`. A function expression's declared signature is checked with the
    /// function, and its body later. `check_signature_declaration` reports the errors.
    fn precheck_signature(&mut self, file: FileId, func: FnId) {
        let hir = self.hir(file);
        let f = &hir[func];
        // `checkTypeParameter`
        for tp in f.type_params.iter() {
            self.precheck_type_node(file, hir[tp].constraint);
            self.precheck_type_node(file, hir[tp].default);
            let ty = self.type_param(file, tp);
            self.base_constraint(ty);
            self.type_from_node(file, hir[tp].default);
        }
        self.precheck_type_node(file, f.this_ty(hir));
        self.type_from_node(file, f.this_ty(hir));
        // `checkParameter`, `checkVariableLikeDeclaration`. The annotation is checked before the
        // parameter is in resolution.
        for p in f.params.iter() {
            let param = &hir[p];
            self.precheck_type_node(file, param.ty);
            let is_name = matches!(hir[param.pat].kind, PatKind::Ident(_));
            if is_name {
                // `assignParameterType` has already typed an unannotated parameter.
                if param.ty.is_some() {
                    self.type_of_param(file, p);
                }
            } else {
                self.precheck_binding_name(file, param.pat);
                self.type_of_pat(file, param.pat);
            }
            if param.default.is_some()
                && !self.is_binding_pattern_in_ambient_or_type_node(file, param.pat)
            {
                // `getTypeOfSymbol(symbol)` comes before `checkExpressionCached(initializer)`. Nothing has typed the name
                // if the function isn't context sensitive.
                let type_of_name = if is_name
                    && param.ty.is_none()
                    && !self.is_parameter_of_context_sensitive_signature(file, p)
                {
                    self.precheck_name_with_initializer(file, param.pat)
                } else {
                    None
                };
                self.type_of_expr(file, param.default);
                self.precheck_with(|c| c.check_parameter_initializer(file, p, type_of_name));
            }
            if is_name && param.flags.contains(Flags::REST) {
                self.precheck_with(|c| c.check_rest_parameter_type(file, func, p));
            }
        }
        // `checkSourceElement(returnTypeNode)` doesn't request the type of every kind of node:
        // `(): keyof T => ..`.
        self.precheck_type_node(file, f.ret);
        self.precheck_with(|c| {
            c.check_generator_return_type(file, func);
            c.check_async_function_return_type(file, func);
            c.check_generator_return_annotation(file, func);
        });
    }

    /// `t := c.getTypeOfSymbol(symbol)` of `checkVariableLikeDeclaration` for the identifier `name`. `getTypeOfSymbol`
    /// returns the type that this request computed, and `links.resolvedType` may be what a request inside it assigned
    /// first. `check_parameter` would then get the latter, so `t` is stored for it.
    fn precheck_name_with_initializer(&mut self, file: FileId, name: PatId) -> Option<TypeId> {
        let cuts = self.cuts_of_requested_type();
        let (ty, is_unassigned) = self.type_of_pat_and_is_unassigned(file, name);
        if cuts != self.cuts_of_requested_type() {
            return None;
        }
        if is_unassigned {
            cold_path();
            let stored = Stored::new();
            (self.p.unassigned_types_of_names).insert(&self.task, (file, name), ty, stored);
        }
        Some(ty)
    }

    /// The `node.Name()` part of `checkVariableLikeDeclaration`. `check_binding_name` reports the
    /// errors.
    fn precheck_binding_name(&mut self, file: FileId, pat: PatId) {
        if pat.is_none() {
            return;
        }
        let hir = self.hir(file);
        match hir[pat].kind {
            PatKind::Missing => {}
            PatKind::Ident(_) => {
                self.type_of_pat(file, pat);
            }
            PatKind::Object(props) => {
                for p in props.iter() {
                    if let PropKey::Computed(key) = hir[p].key {
                        self.type_of_expr(file, key);
                    }
                    self.precheck_binding_element(file, pat, hir[p].value, hir[p].default);
                }
            }
            PatKind::Array(elems) => {
                for e in elems.iter() {
                    self.precheck_binding_element(file, pat, hir[e].pat, hir[e].default);
                }
            }
        }
    }

    /// `checkBindingElement` for the element `name` of `pattern`.
    fn precheck_binding_element(
        &mut self,
        file: FileId,
        pattern: PatId,
        name: PatId,
        initializer: ExprId,
    ) {
        // A hole in an array pattern.
        if name.is_none() {
            return;
        }
        self.precheck_with(|c| c.check_binding_element_accessibility(file, pattern, name));
        self.precheck_binding_name(file, name);
        if initializer.is_some() && !self.is_binding_pattern_in_ambient_or_type_node(file, name) {
            self.type_of_expr(file, initializer);
            self.precheck_with(|c| {
                c.check_binding_element_initializer(file, name, initializer, None);
            });
        }
    }

    /// `createObjectLiteralType` for `run`, the consecutive members between two spreads of an
    /// object literal. `named_members` has the ones with a statically known name, and is emptied.
    /// Returns `None` if `run` is empty.
    fn create_object_literal_segment(
        &mut self,
        file: FileId,
        run: Span<PropId>,
        named_members: &mut Shape<'s>,
        readonly: bool,
    ) -> Option<TypeId> {
        if run.is_empty() {
            return None;
        }
        named_members.index = self.index_infos_of_object_literal(file, run, readonly);
        named_members.literal = Literalness::Written;
        Some(self.synth(std::mem::replace(named_members, Shape::new_in(self.arena))))
    }

    /// `member.Name` at the point where `checkObjectLiteral` adds the member `p` to
    /// `propertiesTable`. It creates a new symbol, named after a computed name's type, for
    /// everything except an accessor, which keeps `getSymbolOfDeclaration(memberDecl)`. Returns
    /// `None` for a name that's only known at run time, and for `InternalSymbolNameComputed`, which
    /// isn't a property.
    pub(super) fn name_of_literal_member(&mut self, file: FileId, p: PropId) -> Option<Atom> {
        let prop = &self.hir(file)[p];
        match prop.kind {
            PropKind::Getter | PropKind::Setter => self.declared_member_name(file, prop.key),
            _ => self.member_name(file, prop.key),
        }
    }

    /// `GetDeclarationOfKind(getSymbolOfDeclaration(memberDecl), kind)` for the member `p` of an object literal.
    pub(super) fn accessor_of_literal(
        &mut self,
        file: FileId,
        p: PropId,
        kind: PropKind,
    ) -> Option<PropId> {
        let hir = self.hir(file);
        self.declarations_of_member(file, Decl::Property(p))
            .iter()
            .find_map(|&(_, declaration)| match declaration {
                Decl::Property(q) if hir[q].kind == kind => Some(q),
                _ => None,
            })
    }

    /// `getSymbolOfDeclaration(memberDecl).Flags` for the member `p` of an object literal.
    pub(super) fn flags_of_literal_member(&mut self, file: FileId, p: PropId) -> SymFlags {
        self.flags_of_declarations_of_member(file, Decl::Property(p))
    }

    /// Describes what `checkObjectLiteral` adds to `propertiesTable` for the member `p`. For an
    /// accessor that's `member`, which is `getSymbolOfDeclaration(memberDecl)`. For anything else
    /// it's a new symbol with `SymbolFlagsProperty|member.Flags`. Returns the declaration that
    /// determines its type (`getTypeOfAccessors` uses the getter if `member` has one) and the flags
    /// derived from `member.Flags`.
    fn property_of_literal_member(&mut self, file: FileId, p: PropId) -> (PropId, PropFlags) {
        let member_flags = self.flags_of_literal_member(file, p);
        let mut flags = PropFlags::empty();
        // `isReadonlySymbol`: an accessor without a setter.
        if member_flags.intersects(SymFlags::ACCESSOR)
            && !member_flags.contains(SymFlags::SET_ACCESSOR)
        {
            flags |= PropFlags::READONLY;
        }
        // Or a `SymbolFlagsProperty` with the modifier (1042), which
        // `getDeclarationModifierFlagsFromSymbol` takes from the getter, else from
        // `ValueDeclaration`.
        let hir = self.hir(file);
        if !hir.modifiers_of_props.is_empty()
            && (member_flags.contains(SymFlags::PROPERTY)
                || !matches!(hir[p].kind, PropKind::Getter | PropKind::Setter))
        {
            let getter = self.accessor_of_literal(file, p, PropKind::Getter);
            let declaration = getter.or_else(|| {
                let declarations = self.declarations_of_member(file, Decl::Property(p));
                declarations.iter().find_map(|it| match it.1 {
                    Decl::Property(first) => Some(first),
                    _ => None,
                })
            });
            if declaration.is_some_and(|it| {
                let modifiers = hir.modifiers_to_flags(hir.prop_modifiers(it));
                modifiers.contains(Flags::READONLY)
            }) {
                flags |= PropFlags::READONLY;
            }
        }
        // `getSpreadSymbol`: an accessor without a getter, whose copy has type `undefined`.
        if member_flags & SymFlags::ACCESSOR == SymFlags::SET_ACCESSOR {
            flags |= PropFlags::WRITE_ONLY;
        }
        match hir[p].kind {
            PropKind::Getter => (p, flags | PropFlags::ACCESSOR),
            PropKind::Setter => {
                let getter = self.accessor_of_literal(file, p, PropKind::Getter);
                (getter.unwrap_or(p), flags | PropFlags::ACCESSOR)
            }
            PropKind::Method if self.is_optional_method(file, p) => {
                (p, flags | PropFlags::METHOD | PropFlags::OPTIONAL)
            }
            PropKind::Method => (p, flags | PropFlags::METHOD),
            _ => (p, flags),
        }
    }

    /// The start of `checkObjectLiteral`, for the literal `e`.
    fn object_literal_context(&mut self, file: FileId, e: ExprId) -> ObjectLiteralContext {
        let in_const_context = self.is_const_context(file, e);
        self.object_literal_context_in(file, e, in_const_context)
    }

    /// `object_literal_context`, given `isConstContext(e)`.
    fn object_literal_context_in(
        &mut self,
        file: FileId,
        e: ExprId,
        in_const_context: bool,
    ) -> ObjectLiteralContext {
        let in_destructuring_pattern = self.is_assignment_target(file, e);
        let implied = if self.pattern_implying_contextual_type(file, e).is_some() {
            self.apparent_type_of_contextual_type(file, e, ContextFlags::empty())
                .filter(|&context| self.pattern_of_type(context) == Some(PatternNames::AllKnown))
        } else {
            None
        };
        ObjectLiteralContext {
            in_destructuring_pattern,
            implied,
            in_const_context,
        }
    }

    /// `property_of_literal_member`, plus what the new symbol gets from the literal's context. An
    /// accessor keeps its symbol.
    fn property_of_literal_member_in(
        &mut self,
        file: FileId,
        p: PropId,
        name: Atom,
        context: ObjectLiteralContext,
    ) -> (PropId, PropFlags) {
        let (source, mut flags) = self.property_of_literal_member(file, p);
        if flags.contains(PropFlags::ACCESSOR) {
            return (source, flags);
        }
        if context.in_const_context {
            flags |= PropFlags::READONLY;
        }
        let value = self.hir(file)[p].value;
        if context.in_destructuring_pattern
            && value.is_some()
            && self.has_default_value(file, value)
            || context.implied.is_some_and(|implied| {
                self.prop_ref(implied, name)
                    .is_some_and(|(p, _)| p.flags.contains(PropFlags::OPTIONAL))
            })
        {
            flags |= PropFlags::OPTIONAL;
        }
        (source, flags)
    }

    /// `getOptionalSymbolFlagForNode`. True if `p` is an object literal method declared as
    /// `name?() {}` (1162).
    pub(super) fn is_optional_method(&self, file: FileId, p: PropId) -> bool {
        let hir = self.hir(file);
        let prop = &hir[p];
        if prop.kind != PropKind::Method || prop.value.is_none() {
            return false;
        }
        let ExprKind::Fn(func) = hir[prop.value].kind else {
            return false;
        };
        let func = &hir[func];
        // The `?` is the token before the `<` of the type parameters, or before the `(` of the parameters.
        let before_signature = match func.type_params.iter().next() {
            Some(first) => {
                let Some(before_name) = hir.text.get(..hir[first].pos as usize) else {
                    return false;
                };
                let mut before = trim_trivia_end(before_name);
                // Skip the first type parameter's modifiers.
                loop {
                    if let [rest @ .., b'<'] = before {
                        break rest;
                    }
                    let word = before
                        .iter()
                        .rev()
                        .take_while(|c| c.is_ascii_alphabetic())
                        .count();
                    if word == 0 {
                        return false;
                    }
                    before = trim_trivia_end(&before[..before.len() - word]);
                }
            }
            None => match hir.text.get(..func.anchor as usize) {
                Some(before) => before,
                None => return false,
            },
        };
        trim_trivia_end(before_signature).ends_with(b"?")
    }

    fn is_assignable_to_key(&mut self, ty: TypeId) -> bool {
        let any_key = self.union(&[TypeId::STRING, TypeId::NUMBER, TypeId::SYMBOL]);
        self.is_assignable(ty, any_key)
    }

    /// Whether the member `p` of an object literal has a name that no property can have. It's no part of the literal's type.
    pub(super) fn has_invalid_name(&mut self, file: FileId, p: PropId) -> bool {
        if self.name_of_literal_member(file, p).is_some() {
            return false;
        }
        let PropKey::Computed(k) = self.hir(file)[p].key else {
            return true;
        };
        let key = self.type_of_expr(file, k);
        !self.is_assignable_to_key(key)
    }

    /// `getObjectLiteralIndexInfo` for each of string, number and symbol that's the type of a
    /// computed name among `run`, some members of an object literal (`checkObjectLiteral`). The
    /// value type covers every member of `run` with a name of that kind.
    fn index_infos_of_object_literal(
        &mut self,
        file: FileId,
        run: Span<PropId>,
        readonly: bool,
    ) -> ArenaVec<'s, IndexInfo> {
        let hir = self.hir(file);
        // Strings, numbers, symbols.
        let mut expected = [false; 3];
        for p in run.iter() {
            let PropKey::Computed(k) = hir[p].key else {
                continue;
            };
            if self.member_name(file, hir[p].key).is_some() {
                continue;
            }
            let key = self.type_of_expr(file, k);
            if self.is_assignable(key, TypeId::NUMBER) {
                expected[1] = true;
            } else if self.is_assignable(key, TypeId::SYMBOL) {
                expected[2] = true;
            } else {
                // A key of any other type is an error and contributes nothing.
                expected[0] |= self.is_assignable_to_key(key);
            }
        }
        if !expected.contains(&true) {
            return ArenaVec::new_in(self.arena);
        }
        // For each member: the member that determines its type, `isSymbolWithSymbolName`,
        // `isSymbolWithNumericName`, and `prop.Declarations[0]` if `isSymbolWithComputedName`.
        let mut member_infos: Vec<(PropId, bool, bool, Option<PropId>)> =
            Vec::with_capacity(run.len());
        for p in run.iter() {
            let prop = &hir[p];
            let mut source = p;
            let (is_symbol, is_numeric) = match self.member_name(file, prop.key) {
                Some(name) => {
                    // A getter and a setter form one property, and the getter determines its type.
                    if prop.kind == PropKind::Setter
                        && let Some(getter) = self.accessor_of_literal(file, p, PropKind::Getter)
                    {
                        source = getter;
                    }
                    (
                        self.atoms().is_symbol_name(name),
                        self.is_numeric_name(name),
                    )
                }
                None => {
                    let PropKey::Computed(k) = prop.key else {
                        continue;
                    };
                    let key = self.type_of_expr(file, k);
                    (
                        self.is_assignable(key, TypeId::SYMBOL),
                        self.is_assignable(key, TypeId::NUMBER),
                    )
                }
            };
            let first = self.first_declaration_of_literal_member(file, p);
            let has_computed_name = matches!(hir[first].key, PropKey::Computed(_))
                || hir.text.get(hir[first].pos as usize) == Some(&b'[');
            member_infos.push((
                source,
                is_symbol,
                is_numeric,
                has_computed_name.then_some(first),
            ));
        }
        let mut infos = ArenaVec::new_in(self.arena);
        for (i, key) in [TypeId::STRING, TypeId::NUMBER, TypeId::SYMBOL]
            .into_iter()
            .enumerate()
        {
            if !expected[i] {
                continue;
            }
            let mut values: Vec<TypeId> = Vec::new();
            let mut components: Vec<IndexComponent> = Vec::new();
            for &(source, is_symbol, is_numeric, computed) in &member_infos {
                let counts = match i {
                    0 => !is_symbol,
                    1 => is_numeric,
                    _ => is_symbol,
                };
                if counts {
                    // `getTypeOfSymbol(prop)` is called for these members only.
                    values.push(self.check_literal_member(file, source));
                    components.extend(computed.map(|p| IndexComponent::Property(file, p)));
                }
            }
            let value = if values.is_empty() {
                TypeId::UNDEFINED
            } else {
                self.union_reduced(&values)
            };
            infos.push(IndexInfo {
                components: self.types().intern_components(&components),
                ..IndexInfo::new(key, value, readonly)
            });
        }
        infos
    }

    /// For `in_const_context`, see `Origin::ObjectLiteral`. For `is_written`, see
    /// `source_of_literal_member_in`.
    pub(super) fn build_object_literal_shape(
        &mut self,
        file: FileId,
        e: ExprId,
        in_const_context: bool,
        is_written: bool,
    ) -> Shape<'s> {
        let hir = self.hir(file);
        let ExprKind::Object(props) = hir[e].kind else {
            return Shape::new_in(self.arena);
        };
        let context = match props.is_empty() {
            true => ObjectLiteralContext {
                in_destructuring_pattern: false,
                implied: None,
                in_const_context,
            },
            false => self.object_literal_context_in(file, e, in_const_context),
        };
        let mut shape = Shape::new_in(self.arena);
        shape.props.reserve_exact(props.len());
        // The names in `shape.props`, tracked only for a literal with many members.
        let has_many = props.len() > 16;
        let mut names = crate::util::FxHashSet::<Atom>::default();
        if has_many {
            names.reserve(props.len());
        }
        let mut has_repeated_name = false;
        for p in props.iter() {
            let Some(name) = self.name_of_literal_member(file, p) else {
                continue;
            };
            let (source, flags) = self.property_of_literal_member_in(file, p, name, context);
            let is_accessor = flags.contains(PropFlags::ACCESSOR);
            // `propertiesTable[member.Name] = member`: the last member with a given name wins.
            let may_exist = !has_many || !names.insert(name);
            if may_exist && let Some(existing) = shape.props.iter().position(|x| x.name == name) {
                // The other accessor of the same symbol.
                if is_accessor
                    && matches!(shape.props[existing].source, PropSource::Literal(_, q) if q == source)
                {
                    continue;
                }
                shape.props.remove(existing);
                has_repeated_name = true;
            }
            let (source, source_flags) =
                self.source_of_literal_member_in(file, source, name, is_written);
            shape.props.push(Prop {
                name,
                flags: flags | source_flags,
                source,
                mapper: MapperId::IDENTITY,
                name_type: TypeId::UNRESOLVED,
            });
        }
        // FOR SPEED: in any other literal every member is the first declaration of its symbol. The
        // binder adds a declaration to the symbol of that name where it can, and so does
        // `bindThisPropertyAssignment`.
        if has_repeated_name || hir.is_js() && self.bound(file).symbol_of_expr(e).is_some() {
            self.get_named_members(&mut shape.props);
        }
        shape.index = self.index_infos_of_object_literal(file, props, context.in_const_context);
        // "Expando object literals have empty properties but filled exports"
        let owner = self.bound(file).symbol_of_expr(e);
        self.with_expandos(shape, file, owner)
    }

    /// Returns the kind of pattern whose implied type can be the object literal `e`'s contextual
    /// type. That requires `e` to be the initializer of a pattern without a type annotation, a
    /// default in one, or part of such an expression. Otherwise the contextual type doesn't have to
    /// be requested.
    fn pattern_implying_contextual_type(&self, file: FileId, e: ExprId) -> Option<PatternKind> {
        let (hir, bound) = (self.hir(file), self.bound(file));
        let binding = |pat: PatId| {
            matches!(hir[pat].kind, PatKind::Object(_) | PatKind::Array(_))
                .then_some(PatternKind::Binding)
        };
        let pattern_or_expression_around = |at: ExprId| {
            ControlFlow::Break(match bound.parent_of_expr(at) {
                Parent::VarInit(d) if hir[d].ty.is_none() => binding(hir[d].pat),
                Parent::ParamDefault(p) if hir[p].ty.is_none() => binding(hir[p].pat),
                Parent::PatPropDefault(p) => binding(hir[p].value),
                Parent::PatElemDefault(p) => binding(hir[p].pat),
                Parent::Prop(p) => {
                    let owner = bound.prop_owner[p.idx()];
                    if owner.is_some() && matches!(hir[owner].kind, ExprKind::Object(_)) {
                        return ControlFlow::Continue(owner);
                    }
                    None
                }
                Parent::Expr(parent) => match hir[parent].kind {
                    // `getContextualTypeForBinaryOperand`
                    ExprKind::Assign {
                        op: None | Some(BinOp::And | BinOp::Or | BinOp::Nullish),
                        target,
                        value,
                    } if value == at => (target.is_some()
                        && matches!(hir[target].kind, ExprKind::Object(_) | ExprKind::Array(_)))
                    .then_some(PatternKind::Assignment),
                    ExprKind::Array(_)
                    | ExprKind::Spread(_)
                    | ExprKind::NonNull(_)
                    | ExprKind::AsConst(_)
                    | ExprKind::Cond { .. }
                    | ExprKind::Binary { .. } => return ControlFlow::Continue(parent),
                    _ => None,
                },
                _ => None,
            })
        };
        let walk = WalkOutwards::ImplyingPattern;
        self.walk_outwards(walk, file, e, pattern_or_expression_around)
            .1
    }

    /// True if `e`, which is part of an assignment target, belongs to an assignment that's being
    /// checked. tsgo checks a target pattern as an expression only in
    /// `getContextualTypeForAssignmentExpression`, so only if the assigned value requests its
    /// contextual type. `check_expression` does it for every target, after the assignment.
    fn is_target_of_assignment_in_progress(&self, file: FileId, e: ExprId) -> bool {
        let (hir, bound) = (self.hir(file), self.bound(file));
        let mut at = e;
        while at.is_some() {
            at = match bound.parent_of_expr(at) {
                Parent::Expr(parent) if parent.is_some() => match hir[parent].kind {
                    ExprKind::Assign { .. } => {
                        return self.is_in_flight(Query::Expr(file, parent));
                    }
                    _ => parent,
                },
                Parent::Prop(p) => bound.prop_owner[p.idx()],
                _ => return false,
            };
        }
        false
    }

    /// Returns an object literal property's type, as a mutable location.
    pub(super) fn type_of_literal_prop(&mut self, file: FileId, p: PropId) -> TypeId {
        if let Some(known) = self.p.literal_prop_types.get(&self.task, &(file, p)) {
            return known;
        }
        if let Some(raw) = self.provisional(Query::LiteralProp(file, p)) {
            return TypeId(raw as u32);
        }
        if self.is_flow_loop_or_exhaustive_state_in_progress()
            && let Some(ty) = self.recheck_literal_prop_in_flow_loop(file, p)
        {
            return ty;
        }
        // `getTypeOfAccessors` has a re-entrancy guard, whatever is being checked again.
        let is_accessor = matches!(self.hir(file)[p].kind, PropKind::Getter | PropKind::Setter);
        let outer = is_accessor.then(|| self.suspend_recheck());
        let entered = self.enter(Query::LiteralProp(file, p));
        if let Some(outer) = outer {
            self.end_recheck(outer);
        }
        if !entered {
            // `getTypeOfAccessors`
            return if self.found_cycle {
                // Nothing is assigned, so a later request can get another type.
                self.note_checked_again_with_assigned_type(CheckedAgain::GetterInProgress);
                TypeId::ERROR
            } else {
                TypeId::UNRESOLVED
            };
        }
        let ty = self.type_of_literal_prop_uncached(file, p);
        let is_final =
            (self.frames.last()).is_none_or(|it| it.in_place_members == InPlaceMembers::Unread);
        let is_checked_again = (self.frames.last())
            .is_some_and(|it| it.in_place_members == InPlaceMembers::ReadAndCheckedAgain);
        // Not for what a loop alone has marked: the second visit of the check in the loop computes the type again.
        if (self.frames.last()).is_some_and(|it| it.has_read_unassigned_type)
            && self.is_under_type_only_root_with_unassigned_type()
        {
            self.keep_type_of_member_in_this_check(file, p, ty);
        }
        let left = self.leave(Query::LiteralProp(file, p));
        // `getTypeOfAccessors`: `if links.resolvedType == nil`. When two visits of an accessor nest, the inner one assigns.
        let is_accessor = matches!(self.hir(file)[p].kind, PropKind::Getter | PropKind::Setter);
        let known = (self.p.literal_prop_types.get(&self.task, &(file, p))).filter(|_| is_accessor);
        if self.left_a_cycle {
            let stored = self.cycle_result();
            let assigned = match known {
                Some(known) => known,
                None => {
                    (self.p.literal_prop_types).insert(&self.task, (file, p), TypeId::ANY, stored)
                }
            };
            let hir = self.hir(file);
            if let ExprKind::Fn(accessor) = hir[hir[p].value].kind {
                let owner = Some(Query::LiteralProp(file, p));
                self.report_circular_return_type(owner, file, accessor);
            }
            return assigned;
        }
        // `getTypeOfAccessors`: `links.resolvedType` is assigned only if it's nil, and the caller
        // gets that value. A nested visit may have assigned it.
        if let Some(known) = known {
            return known;
        }
        match left {
            Ok(_) if !is_final => ty,
            // When two visits of any other `p` nest, the outer one assigns last, as for an expression.
            Ok(stored) => {
                if !self.literal_members_assigned_within.is_empty()
                    && self.literal_members_assigned_within.contains(&(file, p))
                {
                    cold_path();
                    return ty;
                }
                (self.p.literal_prop_types).rewrite(&self.task, (file, p), ty, stored)
            }
            Err(_)
                if is_accessor
                    && self.stack.contains(&Query::LiteralProp(file, p))
                    && self
                        .left_frame
                        .is_some_and(|frame| self.rejected_at < frame.serial)
                    && !(self.types().object_flags(ty)).contains(ObjectFlags::HAS_UNRESOLVED) =>
            {
                let first = Query::LiteralProp(file, p);
                (self.p.literal_prop_types).insert(&self.task, (file, p), ty, Stored::new());
                self.note_result(first);
                self.store_results_below_first_result(first);
                ty
            }
            Err(open) => {
                if !self.is_left_with_errors() {
                    self.note_member_cached_in_cycle(file, p, ty);
                }
                self.cache_provisionally(Query::LiteralProp(file, p), u64::from(ty.0), open);
                if is_checked_again {
                    self.hide_provisional_from_call_in_progress(Query::LiteralProp(file, p));
                }
                ty
            }
        }
    }

    /// The innermost frame is that of the member `p`, whose type in this check of its literal is `ty`, and it
    /// `has_read_unassigned_type`: nothing is stored for it, and the next check of `p` computes another type.
    /// `checkObjectLiteral` creates the property with `ty`. Not for a member that's read through the type of the
    /// literal when the literal isn't being checked, nor for a JSX attribute.
    #[cold]
    #[inline(never)]
    fn keep_type_of_member_in_this_check(&mut self, file: FileId, p: PropId, ty: TypeId) {
        let literal = self.bound(file).prop_owner[p.idx()];
        let below = self.stack.len().checked_sub(2);
        if below.is_some_and(|below| self.stack[below] == Query::Expr(file, literal))
            && matches!(self.hir(file)[literal].kind, ExprKind::Object(_))
        {
            self.members_that_read_unassigned_type.push((file, p, ty));
        }
    }

    /// `recheck_in_flow_loop` for the member `p`. `checkPropertyAssignment`,
    /// `checkShorthandPropertyAssignment` and `checkObjectLiteralMethod` have no re-entrancy guard
    /// either. An accessor has one (`getTypeOfAccessors`).
    fn recheck_literal_prop_in_flow_loop(&mut self, file: FileId, p: PropId) -> Option<TypeId> {
        if matches!(self.hir(file)[p].kind, PropKind::Getter | PropKind::Setter) {
            return None;
        }
        let first = self
            .stack
            .iter()
            .rposition(|&q| q == Query::LiteralProp(file, p))?;
        let pushed_at = self.flow_loop_pushed_since(first)?;
        let resolution_start = std::mem::replace(&mut self.resolution_start, self.stack.len());
        let entered = self.enter(Query::LiteralProp(file, p));
        self.resolution_start = resolution_start;
        if !entered {
            return Some(TypeId::UNRESOLVED);
        }
        self.taint_from(pushed_at);
        let ty = self.type_of_literal_prop_uncached(file, p);
        // `object_literal_in_flow_loop` reads it again.
        if let Err(open) = self.leave(Query::LiteralProp(file, p)) {
            self.cache_provisionally(Query::LiteralProp(file, p), u64::from(ty.0), open);
        }
        Some(ty)
    }

    /// `checkShorthandPropertyAssignment`'s `expr`. For `{ a = d }` it checks `a` in a
    /// destructuring pattern and `d`, the `ObjectAssignmentInitializer`, anywhere else. For any
    /// other member, returns its value.
    pub(super) fn checked_expression_of_literal_member(&self, file: FileId, p: PropId) -> ExprId {
        let hir = self.hir(file);
        let prop = &hir[p];
        match hir.exprs.get(prop.value.idx()).map(|value| value.kind) {
            Some(ExprKind::Assign {
                op: None,
                target,
                value,
            }) if prop.kind == PropKind::Shorthand => {
                if self.is_assignment_target(file, prop.value) {
                    target
                } else {
                    value
                }
            }
            _ => prop.value,
        }
    }

    fn type_of_literal_prop_uncached(&mut self, file: FileId, p: PropId) -> TypeId {
        let hir = self.hir(file);
        let prop = &hir[p];
        if prop.value.is_none() {
            // `checkJsxAttribute`: `trueType` for an attribute without an initializer, regardless
            // of its contextual type.
            let owner = self.bound(file).prop_owner[p.idx()];
            return if owner.is_some() && matches!(hir[owner].kind, ExprKind::Jsx(_)) {
                TypeId::FRESH_TRUE
            } else {
                TypeId::UNRESOLVED
            };
        }
        match prop.kind {
            PropKind::Getter => {
                let ExprKind::Fn(f) = hir[prop.value].kind else {
                    return TypeId::UNRESOLVED;
                };
                // `getTypeOfAccessors` calls `getReturnTypeFromBody` on whatever body there is. A
                // block whose `{` is missing returns nothing.
                if hir[f].flags.contains(Flags::MISSING_BODY)
                    && hir[f].ret.is_none()
                    && self.annotated_setter_type(file, f).is_none()
                {
                    return TypeId::VOID;
                }
                // `getAnnotatedAccessorType` of the getter, then of the setter, then
                // `getReturnTypeFromBody`. The last is called directly, because the getter's
                // `getReturnTypeOfSignature` is a separate resolution that a cycle through the
                // property doesn't mark.
                self.return_type_of_fn_uncached(file, f, CheckMode::empty())
            }
            PropKind::Setter => {
                let ExprKind::Fn(f) = hir[prop.value].kind else {
                    return TypeId::UNRESOLVED;
                };
                // `getTypeOfAccessors` of a symbol without a getter: `getAnnotatedAccessorType(setter)`.
                let node = hir[f].effective_set_accessor_type_annotation_node(hir);
                if node.is_some() {
                    self.type_from_node(file, node)
                } else {
                    TypeId::ANY
                }
            }
            // `getTypeOfFuncClassEnumModuleWorker`: `getOptionalType` for an optional method.
            PropKind::Method if self.is_optional_method(file, p) => {
                let ty = self.type_of_expr(file, prop.value);
                self.optional_property(ty)
            }
            // `checkPropertyAssignment`, `checkShorthandPropertyAssignment`, `checkObjectLiteralMethod`
            _ => {
                let expr = self.checked_expression_of_literal_member(file, p);
                self.type_of_literal_prop_checking(file, p, expr)
            }
        }
    }

    /// `checkPropertyAssignment`, `checkShorthandPropertyAssignment` and `checkObjectLiteralMethod` for the member
    /// `p`, from the check of `expr` on. `expr` is the expression they check.
    pub(super) fn type_of_literal_prop_checking(
        &mut self,
        file: FileId,
        p: PropId,
        expr: ExprId,
    ) -> TypeId {
        let hir = self.hir(file);
        let prop = &hir[p];
        let ty = self.type_of_expr(file, expr);
        // `checkExpressionForMutableLocation`, which `checkObjectLiteralMethod` doesn't call. `checkJsxAttribute`
        // passes the initializer, and a `JsxExpression` is neither a valid argument of a const assertion nor an
        // assertion.
        let is_expression = expr.is_some() && jsx_expression_around(hir, expr).is_none();
        let expression_type = if prop.kind == PropKind::Method {
            ty
        } else if is_expression && self.is_const_context(file, expr) {
            self.regular(ty)
        } else if is_expression
            && matches!(hir[expr].kind, ExprKind::As { .. } | ExprKind::AsConst(_))
        {
            ty
        } else {
            // The contextual type is requested for a type that it can't widen too. That resolves the type of the property
            // that the literal's contextual type has for the member here, under the contextual types that are pushed now.
            let expected = self.instantiated_contextual_type(file, prop.value);
            self.widen_literal_for_context(ty, expected)
        };
        // `node.Type()`
        if hir.jsdoc_types.is_empty() {
            return expression_type;
        }
        let annotation = hir.jsdoc_type(JsDocTypeOwner::Prop(p));
        if annotation.is_none() {
            return expression_type;
        }
        let annotated = self.type_from_node(file, annotation);
        if !self.is_assignment_target(file, prop.value)
            || self.is_target_of_assignment_in_progress(file, prop.value)
        {
            self.check_type_assignable_to_and_optionally_elaborate(
                expression_type,
                annotated,
                Some((file, prop.pos, self.end_of_prop(file, p))),
                Some((file, expr)),
                false,
                None,
                None,
            );
        }
        annotated
    }

    // ───────────────────────────── operators ─────────────────────────────

    fn type_of_unary(&mut self, file: FileId, e: ExprId, op: UnOp, operand: ExprId) -> TypeId {
        match op {
            UnOp::Typeof => {
                self.type_of_expr(file, operand);
                let literals = [
                    known::string,
                    known::number,
                    known::bigint,
                    known::boolean,
                    known::symbol,
                    known::undefined,
                    known::object,
                    known::function,
                ]
                .map(|name| self.string_literal(name, false));
                self.union(&literals)
            }
            // `checkVoidExpression`: the operand is deferred.
            UnOp::Void => {
                self.check_node_deferred(file, e);
                self.undefined_widening()
            }
            UnOp::Delete => {
                self.type_of_expr(file, operand);
                self.check_delete_expression(file, operand);
                TypeId::BOOLEAN
            }
            UnOp::Not => {
                let ty = self.type_of_expr(file, operand);
                if ty == TypeId::SILENT_NEVER {
                    return ty;
                }
                self.check_truthiness_of_type(file, operand, ty);
                // `getTypeFacts(operandType, TypeFactsTruthy | TypeFactsFalsy)`
                match (self.can_be_truthy(ty), self.can_be_falsy(ty)) {
                    (true, false) => TypeId::FRESH_FALSE,
                    (false, true) => TypeId::FRESH_TRUE,
                    _ => TypeId::BOOLEAN,
                }
            }
            UnOp::Minus | UnOp::Plus | UnOp::BitNot => {
                let ty = self.type_of_expr(file, operand);
                if ty == TypeId::SILENT_NEVER {
                    return ty;
                }
                let hir = self.hir(file);
                // `checkPrefixUnaryExpression`: only a literal directly after the sign produces a
                // literal type.
                let is_bare = !is_parenthesized(hir, operand);
                match hir[operand].kind {
                    ExprKind::Number(n) if is_bare && op == UnOp::Minus => {
                        self.number_literal(-hir.numbers[n as usize], true)
                    }
                    ExprKind::Number(n) if is_bare && op == UnOp::Plus => {
                        self.number_literal(hir.numbers[n as usize], true)
                    }
                    ExprKind::BigInt(text) if is_bare && op == UnOp::Minus => {
                        // `NewPseudoBigInt`: zero has no sign.
                        let digits = self.atoms().bytes(text);
                        let negative = !digits.iter().all(|&c| c == b'0' || c == b'n');
                        self.fresh_bigint_literal(text, negative)
                    }
                    _ => {
                        self.check_non_null_type(file, operand, ty);
                        let (is_symbol, is_bigint) = (tf::ES_SYMBOL_LIKE, tf::BIGINT_LIKE);
                        if self.maybe_type_of_kind_considering_base_constraint(ty, is_symbol) {
                            let operator = match op {
                                UnOp::Plus => "+",
                                UnOp::Minus => "-",
                                _ => "~",
                            };
                            let at = self.span_of_parenthesized_expr(file, operand);
                            self.error_at(at, 2469, &[Arg::Text(operator)]);
                        }
                        if op != UnOp::Plus {
                            return self.unary_result_type(ty);
                        }
                        if self.maybe_type_of_kind_considering_base_constraint(ty, is_bigint) {
                            let base = self.base_of_literal(ty);
                            let at = self.span_of_parenthesized_expr(file, operand);
                            self.error_at(at, 2736, &[Arg::Bytes(b"+"), Arg::Type(base)]);
                        }
                        TypeId::NUMBER
                    }
                }
            }
            UnOp::PreInc | UnOp::PreDec | UnOp::PostInc | UnOp::PostDec => {
                let ty = self.type_of_expr(file, operand);
                if ty == TypeId::SILENT_NEVER {
                    return ty;
                }
                let non_null_operand = self.check_non_null_type(file, operand, ty);
                if self.check_arithmetic_operand_type(file, operand, non_null_operand, 2356, false)
                {
                    self.check_reference_expression(file, operand, 2357, 2777);
                }
                self.unary_result_type(ty)
            }
        }
    }

    /// `getUnaryResultType`
    fn unary_result_type(&mut self, operand: TypeId) -> TypeId {
        if !self.maybe_type_of_kind(operand, tf::BIGINT_LIKE) {
            return TypeId::NUMBER;
        }
        if self.maybe_type_of_kind(operand, tf::NUMBER_LIKE) {
            self.union(&[TypeId::NUMBER, TypeId::BIGINT])
        } else {
            TypeId::BIGINT
        }
    }

    /// True if `e`'s `checkMode` has `CheckModeTypeOnly`. A recheck carries its mode. Otherwise the
    /// mode comes from `getTypeOfExpression`'s node, if every node between it and `e` passes it
    /// down (`check_mode_passed_to`).
    fn is_checked_type_only(&self, file: FileId, e: ExprId) -> bool {
        if self.is_rechecking() {
            return self.mode_of_recheck.contains(CheckMode::TYPE_ONLY);
        }
        let Some((root_file, root)) = self.type_only_node else {
            return false;
        };
        if root_file != file {
            return false;
        }
        let bound = self.bound(file);
        let mut node = e;
        while node != root {
            let passed = self.check_mode_passed_to(file, node, CheckMode::TYPE_ONLY);
            if !passed.contains(CheckMode::TYPE_ONLY) {
                return false;
            }
            node = match bound.parent_of_expr(node) {
                Parent::Expr(parent) => parent,
                Parent::Prop(p) => bound.prop_owner[p.idx()],
                _ => return false,
            };
        }
        true
    }

    /// The types in the message of an error can lead to what's being resolved, and TypeScript doesn't report it under
    /// `CheckModeTypeOnly`. So nothing is stored for `getTypeOfExpression`'s node, and its check in the normal mode
    /// reports the error.
    #[cold]
    fn leave_errors_to_normal_check(&mut self, file: FileId) {
        let root = self.type_only_node.map(|(_, root)| Query::Expr(file, root));
        let innermost = self.stack.len().saturating_sub(1);
        let from = self.stack.iter().rposition(|&q| Some(q) == root);
        self.mark_tainted_from(from.unwrap_or(innermost));
    }

    /// `checkBinaryLikeExpression`, which checks the left operand and then the right, regardless of
    /// the operator. `e` is `errorNode`, which is `left op right` or `left op= right`.
    fn type_of_binary(
        &mut self,
        file: FileId,
        e: ExprId,
        op: BinOp,
        left: ExprId,
        right: ExprId,
    ) -> TypeId {
        let is_assignment = matches!(self.hir(file)[e].kind, ExprKind::Assign { .. });
        // `&&=`, `||=`, `??=`: whatever the result type, the right operand is assigned to the left.
        if is_assignment && matches!(op, BinOp::And | BinOp::Or | BinOp::Nullish) {
            let (l, r) = self.check_operands(file, left, right);
            self.check_assignment_operator(file, op, left, right, l, r);
        }
        match op {
            BinOp::Lt | BinOp::Le | BinOp::Gt | BinOp::Ge => {
                let (l, r) = self.check_operands(file, left, right);
                if self.check_for_disallowed_es_symbol_operand(file, e, op, left, right, l, r) {
                    let l = self.check_non_null_type(file, left, l);
                    let r = self.check_non_null_type(file, right, r);
                    let (l, r) = (self.base_for_comparison(l), self.base_for_comparison(r));
                    self.report_operator_error_unless(file, e, op, l, r, can_be_ordered);
                }
                TypeId::BOOLEAN
            }
            BinOp::EqEq | BinOp::NotEq | BinOp::EqEqEq | BinOp::NotEqEq => {
                // `checkMode&CheckModeTypeOnly == 0`: while a loop analysis is in progress the
                // operand types may be narrower than the final ones. Outside a loop analysis this
                // check also replaces the later one in the normal mode, so it reports, unless it's
                // a recheck or nothing is stored because a walk ended with an incomplete type or
                // an operand read a type that later requests don't get. It replaces nothing either if the check
                // in the normal mode ran inside this one and stored the type.
                let (l, r) = self.check_operands(file, left, right);
                let is_type_only = self.is_checked_type_only(file, e);
                let is_checked_again = self.is_rechecking()
                    || (self.frames.last()).is_some_and(|frame| {
                        frame.incomplete_flow
                            || frame.has_read_unassigned_type
                            || frame.is_stored_by_nested_visit
                    });
                if let Some(pushed_at) = self.flow_loop_pushed_at()
                    && is_type_only
                {
                    // Nothing was reported, so nothing is stored, and the normal-mode check comes
                    // through here again.
                    self.taint_from(pushed_at);
                } else if !(is_type_only && is_checked_again) {
                    let hir = self.hir(file);
                    let is_equality = matches!(op, BinOp::EqEq | BinOp::EqEqEq);
                    // A JavaScript file reports only `===` and `!==`.
                    if (is_literal_expression_of_object(hir, left)
                        || is_literal_expression_of_object(hir, right))
                        && (!hir.is_js() || matches!(op, BinOp::EqEqEq | BinOp::NotEqEq))
                    {
                        let always = if is_equality { "false" } else { "true" };
                        self.error_at(self.span_of_expr(file, e), 2839, &[Arg::Text(always)]);
                    }
                    self.check_nan_equality(file, e, is_equality, left, right);
                    if is_type_only && self.has_resolution_from(0) && !can_be_equal(self, l, r) {
                        self.leave_errors_to_normal_check(file);
                    } else {
                        self.report_operator_error_unless(file, e, op, l, r, can_be_equal);
                    }
                }
                TypeId::BOOLEAN
            }
            // `checkInExpression`, `checkInstanceOfExpression`
            BinOp::In | BinOp::Instanceof => {
                let (l, r) = self.check_operands(file, left, right);
                if l == TypeId::SILENT_NEVER || r == TypeId::SILENT_NEVER {
                    return TypeId::SILENT_NEVER;
                }
                if op == BinOp::In {
                    self.check_in_expression(file, left, right, l, r);
                } else {
                    check_instance_of_expression(self, file, e, left, right);
                }
                TypeId::BOOLEAN
            }
            BinOp::Comma => {
                let l = self.type_of_expr(file, left);
                let r = self.type_of_expr(file, right);
                self.type_created_by_copied_factory(file, e, l).unwrap_or(r)
            }
            BinOp::And => {
                let l = self.type_of_expr(file, left);
                if !is_assignment {
                    self.check_truthiness_of_type(file, left, l);
                }
                if !self.can_be_truthy(l) {
                    self.type_of_expr(file, right);
                    return l;
                }
                let r = self.type_of_expr(file, right);
                if !is_assignment {
                    self.precheck_with(|c| {
                        c.check_testing_known_truthy_left_operand(file, e, BinOp::And, left);
                    });
                }
                // Without strictNullChecks, the falsy part is taken from the right side's base
                // type. An unresolved left side is passed through as is.
                let falsy_source =
                    if self.p.files.options.strict_null_checks || l == TypeId::UNRESOLVED {
                        l
                    } else {
                        self.base_of_literal(r)
                    };
                let falsy = self.definitely_falsy_part(falsy_source);
                self.union(&[falsy, r])
            }
            BinOp::Or => {
                let l = self.type_of_expr(file, left);
                if !is_assignment {
                    self.check_truthiness_of_type(file, left, l);
                }
                if !self.can_be_falsy(l) {
                    self.type_of_expr(file, right);
                    return l;
                }
                let r = self.type_of_expr(file, right);
                if !is_assignment {
                    self.precheck_with(|c| {
                        c.check_testing_known_truthy_left_operand(file, e, BinOp::Or, left);
                    });
                }
                let truthy = self.remove_definitely_falsy(l);
                let truthy = self.non_nullable(truthy);
                self.union_reduced(&[truthy, r])
            }
            BinOp::Nullish => {
                if !is_assignment {
                    self.check_nullish_coalesce_operands(file, e, left, right);
                }
                let l = self.type_of_expr(file, left);
                if !self.can_be_nullish(l) {
                    self.type_of_expr(file, right);
                    return l;
                }
                let r = self.type_of_expr(file, right);
                if !is_assignment {
                    self.precheck_with(|c| {
                        c.check_testing_known_truthy_left_operand(file, e, BinOp::Nullish, left);
                    });
                }
                let present = self.non_nullable(l);
                self.union_reduced(&[present, r])
            }
            BinOp::Add => {
                let (mut l, mut r) = (
                    self.type_of_expr(file, left),
                    self.type_of_expr(file, right),
                );
                if l == TypeId::SILENT_NEVER || r == TypeId::SILENT_NEVER {
                    return TypeId::SILENT_NEVER;
                }
                // The constraint of a type parameter is only inspected to see whether it is
                // resolved.
                let (lb, rb) = (
                    self.constraint_for_operator(l),
                    self.constraint_for_operator(r),
                );
                if lb == TypeId::UNRESOLVED || rb == TypeId::UNRESOLVED {
                    // A string plus anything yields a string. `never` also counts as a number.
                    let (known, by) = if lb == TypeId::UNRESOLVED {
                        (r, rb)
                    } else {
                        (l, lb)
                    };
                    let is_string = by != TypeId::UNRESOLVED
                        && !by.is_never()
                        && self.is_assignable_to_kind(
                            known,
                            Self::is_string_like,
                            TypeId::STRING,
                            true,
                        );
                    return if is_string {
                        TypeId::STRING
                    } else {
                        TypeId::UNRESOLVED
                    };
                }
                if !self.is_assignable_to_kind(l, Self::is_string_like, TypeId::STRING, false)
                    && !self.is_assignable_to_kind(r, Self::is_string_like, TypeId::STRING, false)
                {
                    l = self.check_non_null_type(file, left, l);
                    r = self.check_non_null_type(file, right, r);
                }
                let result =
                    if self.is_assignable_to_kind(l, Self::is_number_like, TypeId::NUMBER, true)
                        && self.is_assignable_to_kind(r, Self::is_number_like, TypeId::NUMBER, true)
                    {
                        TypeId::NUMBER
                    } else if self.is_assignable_to_kind(
                        l,
                        Self::is_bigint_like,
                        TypeId::BIGINT,
                        true,
                    ) && self.is_assignable_to_kind(
                        r,
                        Self::is_bigint_like,
                        TypeId::BIGINT,
                        true,
                    ) {
                        TypeId::BIGINT
                    } else if self.is_assignable_to_kind(
                        l,
                        Self::is_string_like,
                        TypeId::STRING,
                        true,
                    ) || self.is_assignable_to_kind(
                        r,
                        Self::is_string_like,
                        TypeId::STRING,
                        true,
                    ) {
                        TypeId::STRING
                    } else if self.is_error_type(l) || self.is_error_type(r) {
                        TypeId::ERROR
                    } else if self.is_any(l) || self.is_any(r) {
                        TypeId::ANY
                    } else {
                        self.report_operator_error(file, e, op, l, r, Some(may_be_added));
                        return TypeId::ANY;
                    };
                // Symbol operands are only checked once the two operands can be added.
                if self.check_for_disallowed_es_symbol_operand(file, e, op, left, right, l, r)
                    && is_assignment
                {
                    self.check_assignment_operator(file, op, left, right, l, result);
                }
                result
            }
            _ => {
                let (l, r) = (
                    self.type_of_expr(file, left),
                    self.type_of_expr(file, right),
                );
                if l == TypeId::SILENT_NEVER || r == TypeId::SILENT_NEVER {
                    return TypeId::SILENT_NEVER;
                }
                let l = self.check_non_null_type(file, left, l);
                let r = self.check_non_null_type(file, right, r);
                if matches!(op, BinOp::BitAnd | BinOp::BitOr | BinOp::BitXor)
                    && self.is_every_type_of_kind(l, tf::BOOLEAN_LITERAL)
                    && self.is_every_type_of_kind(r, tf::BOOLEAN_LITERAL)
                    && !l.is_never()
                    && !r.is_never()
                {
                    self.report_boolean_operands(file, e, op, right);
                    return TypeId::NUMBER;
                }
                let left_ok = self.check_arithmetic_operand_type(file, left, l, 2362, true);
                let right_ok = self.check_arithmetic_operand_type(file, right, r, 2363, true);
                let any_or_unknown = |c: &Self, t: TypeId| c.is_any(t) || t == TypeId::UNKNOWN;
                let result = if any_or_unknown(self, l) && any_or_unknown(self, r)
                    || !self.maybe_type_of_kind(l, tf::BIGINT_LIKE)
                        && !self.maybe_type_of_kind(r, tf::BIGINT_LIKE)
                {
                    TypeId::NUMBER
                } else if both_are_bigint_like(self, l, r) {
                    if op == BinOp::UShr {
                        self.report_operator_error(file, e, op, l, r, None);
                    } else if op == BinOp::Pow
                        && language_version(self) < crate::resolve::ScriptTarget::ES2016
                    {
                        self.error_at(self.span_of_expr(file, e), 2791, &[]);
                    }
                    TypeId::BIGINT
                } else {
                    self.report_operator_error(file, e, op, l, r, Some(both_are_bigint_like));
                    TypeId::ERROR
                };
                if left_ok && right_ok {
                    if is_assignment {
                        self.check_assignment_operator(file, op, left, right, l, result);
                    }
                    if matches!(op, BinOp::Shl | BinOp::Shr | BinOp::UShr) {
                        self.check_shift_count(file, e, op, left, right);
                    }
                }
                result
            }
        }
    }

    /// `isTypeAssignableToKindEx` for one of number, bigint, string and symbol. `like` tests
    /// whether a type is directly of that kind, and `target` is the type that every type of that
    /// kind is assignable to.
    pub(super) fn is_assignable_to_kind(
        &mut self,
        source: TypeId,
        like: fn(&Self, TypeId) -> bool,
        target: TypeId,
        strict: bool,
    ) -> bool {
        if like(self, source) {
            return true;
        }
        if strict && (self.is_any(source) || source == TypeId::UNKNOWN || self.is_nullish(source)) {
            return false;
        }
        self.is_assignable(source, target)
    }

    pub(super) fn constraint_for_operator(&mut self, ty: TypeId) -> TypeId {
        self.map_type(ty, |c, m| {
            let m = if c.is_deferred(m) {
                c.base_constraint(m)
            } else {
                m
            };
            // An operator treats `string & { brand: 1 }` as a string.
            match c.data(m) {
                TypeData::Intersection(parts) => parts
                    .iter()
                    .copied()
                    .find(|&p| c.is_primitive(p))
                    .unwrap_or(m),
                _ => m,
            }
        })
    }

    // ───────────────────────────── JSX ─────────────────────────────

    /// `getJsxNamespaceAt`. A `JSX` alias that doesn't resolve counts as absent, so this falls back
    /// to the global one.
    pub(super) fn jsx_namespace_at(&mut self, file: FileId, location: Node) -> Option<Sym> {
        let (files, hir) = (self.files(), self.hir(file));
        // `getJsxNamespaceContainerForImplicitImport`: the module that creates elements, if it
        // resolves.
        let member = match files
            .jsx_runtime(file)
            .and_then(|spec| files.module_of_specifier(file, spec))
        {
            Some(module) => files.module_export(module, known::JSX),
            None => {
                let factory = if hir.kind(location) == Kind::JsxOpeningFragment {
                    JsxFactory::Fragment
                } else {
                    JsxFactory::Element
                };
                let name = super::errors_jsx::jsx_namespace(
                    self.module_options(file),
                    self.atoms(),
                    hir,
                    factory,
                );
                let scope = match hir.data(location.row()) {
                    NodeData::Expr(element) => self.bound(file).expr_scope.get(&element).copied(),
                    _ => None,
                };
                files
                    .resolve_name(file, scope.unwrap_or(ScopeId(0)), name, SymFlags::NAMESPACE)
                    .and_then(|container| files.resolve_alias_if_needed(container))
                    .and_then(|container| files.namespace_member(container, known::JSX))
            }
        };
        if let Some(member) = member
            && files.means(member, SymFlags::NAMESPACE)
            && let Some(found) = files.resolve_alias_if_needed(member)
        {
            return Some(found);
        }
        files
            .global(known::JSX, SymFlags::NAMESPACE)
            .and_then(|global| files.resolve_alias_if_needed(global))
    }

    /// `getJsxElementTypeAt`. Without a `JSX.Element` it's the error type, which is compatible with
    /// anything.
    pub(super) fn jsx_element_type(&mut self, file: FileId, location: Node) -> TypeId {
        self.jsx_type(file, location, known::Element)
            .unwrap_or(TypeId::ERROR)
    }
}
