//! Moves the initializer of a variable into the only use of it.

use super::visit_binary::BinaryExpressionVisitor;
use crate::defines::DefineFlags;
use crate::p::P;
use crate::parser::{ARGUMENTS_STR, Consumer, ExprOut, Ref, TransposeState, UsedAs};
use crate::scan::scan_side_effects::SideEffects;
use bun_ast::b::B;
use bun_ast::simplify::is_optional_chain;
use bun_ast::symbol::{Kind, follow_symbols};
use bun_ast::{AssignTarget, E, Expr, ExprData, G, Loc, OpCode, Stmt, StmtData, StoreRef, flags};
use core::ops::ControlFlow::{self, Break, Continue};

/// Each variable is searched for from the start of the statement. After this many operands in all, the search
/// no longer goes past side effects or into the body of an "if", which in generated code would be quadratic.
const MAX_STEPS: usize = 2048;

/// An "if" or "switch" statement as it was before it was minified.
#[derive(Clone, Copy)]
pub(crate) struct OriginalBranch {
    loc: Loc,
    body: Loc,
    test: Test,
}

#[derive(Clone, Copy, PartialEq)]
enum Test {
    Operator,
    /// Until its value is inlined.
    Variable(Ref),
    Other,
}

impl Test {
    fn of(expr: Expr) -> Test {
        match expr.data {
            ExprData::EIdentifier(id) => Test::Variable(id.ref_),
            _ if is_operator(expr) => Test::Operator,
            _ => Test::Other,
        }
    }
}

struct Substitution {
    ref_: Ref,
    replacement: Expr,
    replacement_can_be_removed: bool,
    folds: bool,
    /// See `resolves_inlined_values`.
    resolves: bool,
    /// Where the body starts, in an expression that was an "if" statement.
    body_start: i32,
    steps: usize,
    is_limited: bool,
}

#[derive(PartialEq, Eq)]
enum Outcome {
    Success,
    Failure,
}

/// `Continue`: the use is not in here, and the replacement can be moved past this expression.
type SubstituteStatus = ControlFlow<Outcome>;

const SUCCESS: SubstituteStatus = Break(Outcome::Success);
const FAILURE: SubstituteStatus = Break(Outcome::Failure);

impl<const TYPESCRIPT: bool> P<'_, '_, TYPESCRIPT> {
    pub(crate) fn substitute_single_use_symbol_in_stmt(
        &mut self,
        mut stmt: Stmt,
        ref_: Ref,
        decl: &G::Decl,
        steps: &mut usize,
    ) -> bool {
        let replacement =
            (decl.value).unwrap_or_else(|| Expr::init(E::Undefined {}, decl.binding.loc));
        let original = stmt;
        let expr = match &mut stmt.data {
            StmtData::SExpr(s) => Some(&mut s.value),
            StmtData::SThrow(s) => Some(&mut s.value),
            // `const value = call(); return value` is not a tail call. `return call()` is one, and it drops the frame of the function.
            StmtData::SReturn(s) => s.value.as_mut().filter(|value| {
                !replacement.ends_in_call()
                    || !value.any_in_tail_position(&mut |last| self.is_use_of(last, ref_))
            }),
            StmtData::SIf(s) => Some(&mut s.test),
            StmtData::SSwitch(s) => Some(&mut s.test),
            // Destructuring could evaluate code
            StmtData::SLocal(s) => (s.decls.first_mut())
                .filter(|first| matches!(first.binding.data, B::BIdentifier(_)))
                .and_then(|first| first.value.as_mut()),
            _ => None,
        };
        let Some(expr) = expr else { return false };
        let (resolves, body_start) = self.resolves_inlined_values(original, *expr);

        // Only continue trying to insert this replacement into sub-expressions
        // after the first one if the replacement has no side effects:
        //
        //   // Substitution is ok
        //   let replacement = 123;
        //   return x + replacement;
        //
        //   // Substitution is not ok because "fn()" may change "x"
        //   let replacement = fn();
        //   return x + replacement;
        //
        //   // Substitution is not ok because "x == x" may change "x" due to "valueOf()" evaluation
        //   let replacement = [x];
        //   return (x == x) + replacement;
        //
        let mut substitution = Substitution {
            ref_,
            replacement,
            replacement_can_be_removed: (!self.options.features.keeps_read_order
                || self.is_taken_for_constant(replacement))
                && self.expr_can_be_removed_if_unused(&replacement),
            // In `bun run` too: "require.main === module" only works in an ES module once it is folded.
            folds: is_operator(*expr)
                || ((self.options.bundle || self.should_mangle()) && *steps <= MAX_STEPS),
            resolves,
            body_start,
            steps: *steps,
            is_limited: decl.value.is_none(),
        };
        let status = match original.data {
            StmtData::SLocal(_) => self.substitute_in_named_value(expr, &mut substitution),
            _ => self.substitute_single_use_symbol_in_expr(expr, &mut substitution),
        };
        // At the start of a function it would be a directive
        if matches!(original.data, StmtData::SExpr(_))
            && (expr.data.e_string()).is_some_and(|it| it.eql_comptime(b"use strict"))
        {
            expr.data = ExprData::EUndefined(E::Undefined {});
        }
        *steps = substitution.steps;
        if status == SUCCESS
            && let Some(branch) = self.original_branch(original)
            && branch.test == Test::Variable(ref_)
        {
            branch.test = Test::of(replacement);
        }
        status == SUCCESS
    }

    /// These have to be inlined as without threads, because a define can depend on it.
    fn is_taken_for_constant(&self, expr: Expr) -> bool {
        match expr.data {
            ExprData::EImportMeta(_) => true,
            ExprData::EDot(e) => {
                matches!(e.target.data, ExprData::EImportMeta(_)) && e.name == b"env"
            }
            ExprData::EIdentifier(id) => {
                (self.symbols.get(id.ref_.inner_index() as usize))
                    .is_some_and(|symbol| symbol.kind == Kind::Unbound)
                    && self.load_name_from_ref(id.ref_) == b"globalThis"
            }
            _ => expr.is_primitive_literal(),
        }
    }

    #[inline(never)]
    pub(crate) fn save_original_branch(
        &mut self,
        loc: Loc,
        written: Expr,
        visited: Expr,
        body: Loc,
    ) {
        // Only folding a constant takes an operator away. "a ? true : false" => "a" does not.
        let test = match written.data {
            ExprData::EUnary(_) => Test::Operator,
            ExprData::EIf(e) if SideEffects::to_boolean(self, &e.test.data).is_none() => {
                Test::Operator
            }
            ExprData::EIf(_) | ExprData::EBinary(_) | ExprData::EIdentifier(_) => Test::of(visited),
            _ => Test::Other,
        };
        let branch = OriginalBranch { loc, body, test };
        // Those in the test came first
        let branches = &mut self.original_branches;
        let index = match branches.last() {
            Some(last) if last.loc.start < loc.start => branches.len(),
            _ => branches.partition_point(|it| it.loc.start < loc.start),
        };
        branches.insert(index, branch);
    }

    fn original_branch(&mut self, stmt: Stmt) -> Option<&mut OriginalBranch> {
        if !matches!(
            stmt.data,
            StmtData::SExpr(_) | StmtData::SIf(_) | StmtData::SSwitch(_)
        ) {
            return None;
        }
        let branches = &mut self.original_branches;
        let index = branches.binary_search_by_key(&stmt.loc.start, |it| it.loc.start);
        branches.get_mut(index.ok()?)
    }

    /// Where the source has an operator, the inlined "x" of "a = import(x)" is bundled, "x.y" can be a define and "x(y)" a "require".
    /// Builds depend on that, and on a variable hiding its value from the bundler everywhere else.
    fn resolves_inlined_values(&mut self, stmt: Stmt, expr: Expr) -> (bool, i32) {
        if let Some(branch) = self.original_branch(stmt) {
            return (branch.test == Test::Operator, branch.body.start);
        }
        let resolves =
            is_operator(expr) || (self.should_mangle() && merged_call_arg(stmt, expr).is_some());
        (resolves, i32::MAX)
    }

    /// Resolves what was inlined into the start of `expr` while that was not under an operator.
    /// Returns whether anything was: it comes earlier in the source than its parent.
    #[inline(never)]
    fn resolve_inlined_operand(&mut self, expr: &mut Expr, used_as: UsedAs) -> bool {
        let operand_used_as = match expr.data {
            ExprData::ECall(_) => UsedAs::CallTarget,
            _ => UsedAs::Value,
        };
        let is_evaluated = |it: &&mut Expr| !it.is_primitive_literal();
        let operand = match &mut expr.data {
            ExprData::EDot(e) => Some(&mut e.target),
            ExprData::EIndex(e) => Some(&mut e.target),
            ExprData::ECall(e) => Some(&mut e.target),
            ExprData::ENew(e) => Some(&mut e.target),
            ExprData::EAwait(e) => Some(&mut e.value),
            ExprData::ESpread(e) => Some(&mut e.value),
            ExprData::EUnary(e)
                if e.op != OpCode::UnDelete
                    && OpCode::unary_assign_target(e.op) == AssignTarget::None =>
            {
                Some(&mut e.value)
            }
            ExprData::EIf(e) => Some(&mut e.test),
            ExprData::EBinary(e) if e.op.binary_assign_target() == AssignTarget::None => {
                Some(&mut e.left)
            }
            ExprData::ETemplate(e) => e.parts_mut().first_mut().map(|it| &mut it.value),
            ExprData::EArray(e) => e.items.iter_mut().find(is_evaluated),
            ExprData::EObject(e) => (e.properties.iter_mut())
                .filter_map(|it| it.value.as_mut())
                .find(is_evaluated),
            _ => None,
        };
        let Some(operand) = operand.filter(|_| self.stack_check.is_safe_to_recurse()) else {
            return false;
        };
        // An inlined operator was resolved in its own statement
        let is_inlined = operand.loc.start < expr.loc.start;
        let has_inlined = (is_inlined && is_operator(*operand))
            || self.resolve_inlined_operand(operand, operand_used_as)
            || is_inlined;
        if has_inlined && let Some(resolved) = self.resolve_after_substitution(*expr, used_as) {
            *expr = resolved;
        }
        has_inlined
    }

    fn is_unassigned_local(&mut self, expr: Expr) -> bool {
        use bun_ast::scope::Kind::{ClassStaticInit, Entry, FunctionArgs, FunctionBody};
        let ExprData::EIdentifier(id) = expr.data else {
            return false;
        };
        let name = self.load_name_from_ref(id.ref_);
        let local = |name| {
            let member = (self.open_scopes())
                .take_while(|scope| !matches!(scope.kind, Entry | FunctionArgs | ClassStaticInit))
                .find_map(|scope| scope.members.get(name))?;
            Some(&self.symbols[follow_symbols(&self.symbols, member.ref_).inner_index() as usize])
        };
        if local(name).is_none_or(|it| it.has_been_assigned_to()) {
            return false;
        }

        // "arguments[0] = a" assigns to a parameter
        let arguments = local(ARGUMENTS_STR).filter(|_| !self.is_strict_mode());
        match self.current_scope.kind {
            // All of the function has been visited by now
            FunctionBody => arguments.is_none_or(|it| it.use_count_estimate == 0),
            _ => arguments.is_none() && !self.reassignments.may_assign(name, self.define),
        }
    }

    /// Only the uses that have been visited count.
    pub(crate) fn starts_with_single_use_local(&self, expr: Expr) -> bool {
        let first = core::iter::successors(Some(expr), first_operand).last();
        let Some(id) = first.and_then(|it| it.data.e_identifier()) else {
            return false;
        };
        (self.symbols.get(id.ref_.inner_index() as usize)).is_some_and(|symbol| {
            matches!(symbol.kind, Kind::Constant | Kind::Other)
                && symbol.use_count_estimate == 1
                && (self.module_scope().members.get(symbol.original_name))
                    .is_none_or(|it| !it.ref_.eql(id.ref_))
        })
    }

    #[inline(always)]
    fn is_use_of(&self, expr: &Expr, ref_: Ref) -> bool {
        matches!(expr.data, ExprData::EIdentifier(id) if id.ref_.eql(ref_)
            || self.symbols[id.ref_.inner_index() as usize].link.get().eql(ref_))
    }

    #[inline]
    fn substitute_single_use_symbol_in_expr(
        &mut self,
        expr: &mut Expr,
        sub: &mut Substitution,
    ) -> SubstituteStatus {
        self.substitute_in_expr_as(expr, UsedAs::Value, sub)
    }

    #[inline(never)]
    fn substitute_in_expr_as(
        &mut self,
        expr: &mut Expr,
        used_as: UsedAs,
        sub: &mut Substitution,
    ) -> SubstituteStatus {
        if expr.loc.start >= sub.body_start {
            sub.resolves = false;
            sub.is_limited = true;
        }
        sub.steps += 1;
        if sub.is_limited && sub.steps > MAX_STEPS {
            return FAILURE;
        }

        // We can always reorder past primitive values
        if expr.is_primitive_literal() {
            return Continue(());
        }

        let status = self.substitute_in_operands(expr, sub);
        if status == SUCCESS
            && self.macro_call_count > 0
            && let Some(value) = self.member_of_macro_result(*expr)
        {
            *expr = value;
        }
        if status == SUCCESS
            && sub.resolves
            && let Some(resolved) = self.resolve_after_substitution(*expr, used_as)
        {
            *expr = resolved;
        }
        if status == SUCCESS
            && sub.folds
            && let Some(folded) = self.fold_after_substitution(*expr)
        {
            *expr = folded;
        }
        status
    }

    /// Keeps the rest of the result out of the output.
    #[cold]
    fn member_of_macro_result(&mut self, expr: Expr) -> Option<Expr> {
        let (target, name) = match expr.data {
            ExprData::EIndex(e)
                if e.target
                    .data
                    .e_array()
                    .is_some_and(|it| it.was_originally_macro) =>
            {
                return self.fold_index_of_literal(expr.loc, &e);
            }
            _ if is_optional_chain(expr) => return None,
            ExprData::EDot(e) => (e.target, e.name.slice()),
            ExprData::EIndex(e) => (e.target, e.index.data.e_string()?.slice(self.arena)),
            _ => return None,
        };
        target
            .data
            .e_object()
            .filter(|it| it.was_originally_macro)?;
        target.get(name)
    }

    /// See `keep_unnamed`.
    fn substitute_in_named_value(
        &mut self,
        value: &mut Expr,
        sub: &mut Substitution,
    ) -> SubstituteStatus {
        let before = *value;
        let status = self.substitute_single_use_symbol_in_expr(value, sub);
        if status == SUCCESS {
            let is_replaced = self.is_use_of(&before, sub.ref_);
            self.keep_unnamed(if is_replaced { sub.replacement } else { before }, value);
        }
        status
    }

    #[inline(never)]
    fn resolve_after_substitution(&mut self, expr: Expr, used_as: UsedAs) -> Option<Expr> {
        let loc = expr.loc;
        let (target, name) = match expr.data {
            ExprData::ECall(e) => return self.resolve_call_after_substitution(loc, e),
            ExprData::EDot(e) => (e.target, e.name.slice()),
            ExprData::EIndex(e)
                if !e.index.is_string() && !used_as.is_callee() && e.optional_chain.is_none() =>
            {
                // The function in "{ a: [() => {}][0] }" must not get a name
                return self
                    .fold_index_of_literal(loc, &e)
                    .filter(|it| !it.is_anonymous_named());
            }
            ExprData::EIndex(e) => (e.target, e.index.data.e_string()?.slice(self.arena)),
            ExprData::EImport(e)
                if self.options.bundle
                    && matches!(e.expr.data, ExprData::EString(_) | ExprData::EIf(_))
                    && self.expr_can_be_removed_if_unused(&e.options) =>
            {
                let state = TransposeState {
                    // A path that cannot be resolved is left to run time, as it is without minifying
                    consumer: Consumer::CatchChain,
                    import_options: e.options,
                    import_phase: e.phase_without_record()?,
                    loc,
                    ..Default::default()
                };
                return self.maybe_transpose_if_import(e.expr, &state);
            }
            _ => return None,
        };
        if let Some(define) = self.find_dot_define(expr, name, UsedAs::Value)
            && let Some(value) = &define.data.expr
        {
            return Some(self.instantiate_define_expr(loc, value, UsedAs::Value));
        }

        match target.data {
            ExprData::ERequireCallTarget if name == b"resolve" => {
                let data = ExprData::ERequireResolveCallTarget;
                return Some(Expr { data, loc });
            }
            _ if is_optional_chain(expr) => return None,
            // "module.require" would turn into a local that is named "require"
            _ if name == b"require"
                && !self.options.bundle
                && !(self.find_symbol_with_record_usage::<false>(loc, name).r#ref)
                    .eql(self.require_ref) =>
            {
                return None;
            }
            ExprData::EImportMeta(_) | ExprData::ERequireCallTarget | ExprData::EObject(_) => {}
            // The use of "module" stays counted, so that the file stays CommonJS
            ExprData::EIdentifier(id) if id.ref_.eql(self.module_ref) && name != b"exports" => {
                self.record_usage(id.ref_)
            }
            _ => return None,
        }
        let out = &mut ExprOut::default();
        self.maybe_rewrite_property_access(loc, target, name, loc, used_as, out)
    }

    fn resolve_call_after_substitution(
        &mut self,
        loc: Loc,
        mut call: StoreRef<E::Call>,
    ) -> Option<Expr> {
        // What was inlined comes earlier in the source. Any other macro has been tried already.
        let name = (call.target.data.e_dot()).map_or(call.target, |dot| dot.target);
        if name.loc.start < loc.start
            && let Some(ref_) = self.macro_ref_of(&call.target)
        {
            let data = ExprData::ECall(call);
            return self.expand_macro_call(ref_, Expr { data, loc }, call.target);
        }
        if self.bundler_feature_flag_ref.is_valid() {
            // Wherever it is, since the import is gone at run time
            let was_in_condition = core::mem::replace(&mut self.in_branch_condition, true);
            let flag = Self::maybe_replace_bundler_feature_call(self, &mut call, loc);
            self.in_branch_condition = was_in_condition;
            if flag.is_some() {
                return flag;
            }
        }

        let is_path = |it: Expr| matches!(it.data, ExprData::EString(_) | ExprData::EIf(_));
        match (call.target.data, &call.args[..]) {
            (ExprData::ERequireCallTarget, &[path]) if is_path(path) => {
                let state = TransposeState {
                    was_aliased_require: true,
                    loc,
                    ..Default::default()
                };
                self.maybe_transpose_if_require(path, &state)
            }
            (ExprData::ERequireCallTarget, _) if self.options.features.allow_runtime => {
                self.record_usage_of_runtime_require();
                None
            }
            (ExprData::ERequireResolveCallTarget, &[path]) if is_path(path) => {
                // As in a "try", a path that cannot be resolved is left to run time
                self.fn_or_arrow_data_visit.try_body_count += 1;
                let resolved = self.maybe_transpose_if_require_resolve(path, call.target);
                self.fn_or_arrow_data_visit.try_body_count -= 1;
                resolved
            }
            _ => None,
        }
    }

    #[inline(never)]
    fn fold_after_substitution(&mut self, expr: Expr) -> Option<Expr> {
        let loc = expr.loc;
        match expr.data {
            ExprData::ETemplate(mut e)
                if e.parts()
                    .iter()
                    .any(|part| part.value.unwrap_inlined().is_primitive_literal()) =>
            {
                Some(e.fold(self.arena, loc))
            }
            // Anything but a constant could be the target of a call
            ExprData::EDot(e)
                if e.optional_chain.is_none()
                    && matches!(e.target.data, ExprData::EString(_) | ExprData::EObject(_)) =>
            {
                self.maybe_rewrite_property_access(
                    loc,
                    e.target,
                    e.name.slice(),
                    e.name_loc,
                    UsedAs::Value,
                    &mut ExprOut::default(),
                )
                .filter(Expr::is_primitive_literal)
            }
            ExprData::EUnary(e) => match e.op {
                OpCode::UnNot => SideEffects::simplify_boolean(self, e.value).maybe_simplify_not(),
                OpCode::UnTypeof => {
                    Some(Expr::init(E::String::init(e.value.data.to_typeof()?), loc))
                }
                OpCode::UnPos => Some(Expr::init(E::Number::new(e.value.data.to_number()?), loc)),
                OpCode::UnNeg => Some(Expr::init(E::Number::new(-e.value.data.to_number()?), loc)),
                _ => None,
            },
            ExprData::EBinary(e) => {
                let mut visitor = BinaryExpressionVisitor {
                    e,
                    loc,
                    left_used_as: UsedAs::Value,
                };
                Some(BinaryExpressionVisitor::fold_visited_operands(
                    &mut visitor,
                    self,
                ))
            }
            ExprData::EIf(mut e) => {
                e.test = SideEffects::simplify_boolean(self, e.test);
                let is_true = SideEffects::to_boolean(self, &e.test.data)?.value;
                let taken = if is_true { e.yes } else { e.no };
                // "class extends a {}" tests whether "a" is a constructor
                let effects = SideEffects::simplify_unused_expr(self, e.test).filter(|it| {
                    !matches!(it.data, ExprData::EClass(class) if class.extends.is_none())
                        || !self.can_skip_evaluating(it)
                });
                Some(effects.map_or(taken, |effects| effects.join_with_comma(taken)))
            }
            _ => None,
        }
    }

    fn substitute_in_operands(
        &mut self,
        expr: &mut Expr,
        sub: &mut Substitution,
    ) -> SubstituteStatus {
        if !self.stack_check.is_safe_to_recurse() {
            return FAILURE;
        }

        match expr.data {
            ExprData::EIdentifier(_) if self.is_use_of(expr, sub.ref_) => {
                self.ignore_usage(sub.ref_);
                *expr = sub.replacement;
                if sub.resolves && !is_operator(*expr) {
                    self.resolve_inlined_operand(expr, UsedAs::Value);
                }
                return SUCCESS;
            }
            // In a "try" it is not removable because it may throw, but it changes nothing
            ExprData::EIdentifier(_)
                if sub.replacement_can_be_removed
                    && self.may_be_feature_test()
                    && (self
                        .unbound_name(expr)
                        .and_then(|name| self.define.for_identifier(name)))
                    .is_some_and(|it| it.flags.contains(DefineFlags::CAN_BE_REMOVED_IF_UNUSED)) =>
            {
                return Continue(());
            }
            ExprData::ENew(mut e) => {
                self.substitute_single_use_symbol_in_expr(&mut e.target, sub)?;
                if sub.replacement_can_be_removed {
                    for arg in e.args.iter_mut() {
                        self.substitute_single_use_symbol_in_expr(arg, sub)?;
                    }
                }
            }
            ExprData::ESpread(mut e) => {
                self.substitute_single_use_symbol_in_expr(&mut e.value, sub)?
            }
            ExprData::EAwait(mut e) => {
                self.substitute_single_use_symbol_in_expr(&mut e.value, sub)?
            }
            ExprData::EYield(mut e) => {
                if let Some(value) = &mut e.value {
                    self.substitute_single_use_symbol_in_expr(value, sub)?;
                }
            }
            ExprData::EImport(mut e) => {
                // This statement can yet be inlined under an operator
                let must_stay = !sub.resolves
                    && matches!(
                        sub.replacement.unwrap_inlined().data,
                        ExprData::EString(_) | ExprData::ENumber(_) | ExprData::EIf(_)
                    );
                if must_stay && self.options.bundle && e.phase_without_record().is_some() {
                    return FAILURE;
                }
                self.substitute_single_use_symbol_in_expr(&mut e.expr, sub)?;

                // The "import()" expression has side effects but the side effects are
                // always asynchronous so there is no way for the side effects to modify
                // the replacement value. So it's ok to reorder the replacement value
                // past the "import()" expression assuming everything else checks out.
                if sub.replacement_can_be_removed
                    && self.expr_can_be_removed_if_unused(&e.expr)
                    && self.expr_can_be_removed_if_unused(&e.options)
                {
                    return Continue(());
                }
            }
            ExprData::EUnary(mut e) => match e.op {
                // Do not substitute into an assignment position
                OpCode::UnPreInc
                | OpCode::UnPostInc
                | OpCode::UnPreDec
                | OpCode::UnPostDec
                | OpCode::UnDelete => {}
                _ => {
                    let status = self.substitute_single_use_symbol_in_expr(&mut e.value, sub);
                    if status == SUCCESS {
                        // "let x = unbound; typeof x" must still throw
                        e.flags
                            .remove(E::UnaryFlags::WAS_ORIGINALLY_TYPEOF_IDENTIFIER);
                    }
                    status?;
                }
            },
            ExprData::EDot(mut e) => {
                self.substitute_single_use_symbol_in_expr(&mut e.target, sub)?
            }
            ExprData::EBinary(mut e) => {
                // Do not substitute into an assignment position
                let assign_target = e.op.binary_assign_target();
                if assign_target == AssignTarget::None {
                    self.substitute_single_use_symbol_in_expr(&mut e.left, sub)?;
                } else if !self.expr_can_be_removed_if_unused(&e.left) {
                    // Do not reorder past a side effect in an assignment target, as that may
                    // change the replacement value. For example, "fn()" may change "a" here:
                    //
                    //   let a = 1;
                    //   foo[fn()] = a;
                    //
                    return FAILURE;
                } else if assign_target == AssignTarget::Update && !sub.replacement_can_be_removed {
                    // If this is a read-modify-write assignment and the replacement has side
                    // effects, don't reorder it past the assignment target. The assignment
                    // target is being read so it may be changed by the side effect. For
                    // example, "fn()" may change "foo" here:
                    //
                    //   let a = fn();
                    //   foo += a;
                    //
                    return FAILURE;
                }

                // Do not substitute our unconditionally-executed value into a branch
                // unless the value itself has no side effects
                if sub.replacement_can_be_removed
                    || !matches!(
                        e.op,
                        OpCode::BinLogicalAnd | OpCode::BinLogicalOr | OpCode::BinNullishCoalescing
                    )
                {
                    match e.left.data {
                        ExprData::EIdentifier(_) if e.op.names_anonymous_function() => {
                            self.substitute_in_named_value(&mut e.right, sub)?
                        }
                        _ => self.substitute_single_use_symbol_in_expr(&mut e.right, sub)?,
                    }
                }
            }
            ExprData::EIf(mut e) => {
                self.substitute_single_use_symbol_in_expr(&mut e.test, sub)?;

                if sub.replacement_can_be_removed {
                    // Unlike other branches in this function such as "a && b" or "a?.[b]",
                    // the "a ? b : c" form has potential code evaluation along both control
                    // flow paths. Handle this by allowing substitution into either branch.
                    // Side effects in one branch should not prevent the substitution into
                    // the other branch.
                    let yes = self.substitute_single_use_symbol_in_expr(&mut e.yes, sub);
                    if yes != SUCCESS {
                        self.substitute_single_use_symbol_in_expr(&mut e.no, sub)?;
                    }
                    yes?;
                }
            }
            ExprData::EIndex(mut e) => {
                self.substitute_single_use_symbol_in_expr(&mut e.target, sub)?;
                if sub.replacement_can_be_removed || e.optional_chain.is_none() {
                    self.substitute_single_use_symbol_in_expr(&mut e.index, sub)?;
                }
            }
            ExprData::ECall(mut e) => {
                // Don't substitute something into a call target that could change "this"
                if sub.replacement.has_value_for_this_in_call()
                    && self.is_use_of(&e.target, sub.ref_)
                {
                    return FAILURE;
                }

                // A variable hides its path from the bundler
                if matches!(e.target.data, ExprData::ERequireCallTarget) {
                    return FAILURE;
                }

                // As in `visit_callee` and unlike in esbuild, this gives it a "this".
                // Libraries look for "f(" in `fn.toString()`, which "(0, ns.f)(" lacks.
                if self.options.bundle
                    && !self.should_mangle()
                    && matches!(
                        sub.replacement.data,
                        ExprData::EImportIdentifier(_) | ExprData::ECommonjsExportIdentifier(_)
                    )
                    && self.is_use_of(&e.target, sub.ref_)
                {
                    e.kind = E::CallKind::AsPrinted;
                }

                self.substitute_in_expr_as(&mut e.target, UsedAs::CallTarget, sub)?;
                if sub.replacement_can_be_removed || e.optional_chain.is_none() {
                    for arg in e.args.iter_mut() {
                        self.substitute_single_use_symbol_in_expr(arg, sub)?;
                    }
                }
            }
            ExprData::EArray(mut e) => {
                for item in e.items.iter_mut() {
                    self.substitute_single_use_symbol_in_expr(item, sub)?;
                }
            }
            ExprData::EObject(mut e) => {
                for property in e.properties.iter_mut() {
                    if property.flags.contains(flags::Property::IsComputed) {
                        if let Some(key) = &mut property.key {
                            self.substitute_single_use_symbol_in_expr(key, sub)?;
                        }

                        // Stop now because a computed key has side effects
                        return FAILURE;
                    }

                    if let Some(value) = &mut property.value {
                        self.substitute_in_named_value(value, sub)?;
                    }

                    // "..." runs getters
                    if property.kind == G::PropertyKind::Spread
                        && !sub.replacement.can_be_moved()
                        && (self.should_mangle() || !self.is_unassigned_local(sub.replacement))
                    {
                        return FAILURE;
                    }
                }
            }
            ExprData::ETemplate(mut e) => {
                // Folding it reads every part
                sub.steps += e.parts().len();
                if let Some(tag) = &mut e.tag {
                    self.substitute_in_expr_as(&mut tag.expr, UsedAs::TemplateTag, sub)?;
                }
                for part in e.parts_mut() {
                    self.substitute_single_use_symbol_in_expr(&mut part.value, sub)?;
                }
            }
            _ => {}
        }

        // A path stays hidden behind "a == null", unless that was "a === null || a === undefined"
        if sub.resolves
            && let ExprData::EBinary(e) = expr.data
            && matches!(e.op, OpCode::BinLooseEq | OpCode::BinLooseNe)
            && matches!(e.left.data, ExprData::EIdentifier(_))
        {
            let (left, right) = (e.left.loc.i(), e.right.loc.i());
            let between = self.source.contents.get(left.min(right)..left.max(right));
            sub.resolves = matches!(
                between.map(<[u8]>::trim_ascii_end),
                Some([.., b'=' | b'!', b'=', b'='])
            );
        }

        if self.should_mangle() && sub.replacement.is_primitive_literal() {
            if (sub.resolves || !sub.is_limited) && !self.expr_can_be_removed_if_unused(expr) {
                sub.resolves = false;
                sub.is_limited = true;
            }
            return Continue(());
        }

        // If both the replacement and this expression have no observable side
        // effects, then we can reorder the replacement past this expression
        if sub.replacement_can_be_removed && self.expr_can_be_removed_if_unused(expr) {
            return Continue(());
        }

        FAILURE
    }
}

fn is_operator(expr: Expr) -> bool {
    matches!(
        expr.data,
        ExprData::EBinary(_) | ExprData::EUnary(_) | ExprData::EIf(_)
    )
}

/// The argument of "b(a ? c : d)", if that was written as "a ? b(c) : b(d)".
fn merged_call_arg(stmt: Stmt, expr: Expr) -> Option<Expr> {
    let call = expr.data.e_call()?;
    let before_target = stmt.loc.start..call.target.loc.start;
    (call.args.first().copied()).filter(|arg| before_target.contains(&arg.loc.start))
}

fn first_operand(expr: &Expr) -> Option<Expr> {
    match expr.data {
        ExprData::EIf(e) => Some(e.test),
        ExprData::EBinary(e) => Some(e.left),
        ExprData::EUnary(e) => Some(e.value),
        ExprData::EDot(e) => Some(e.target),
        ExprData::EIndex(e) => Some(e.target),
        _ => None,
    }
}
