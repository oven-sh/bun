//! Moves the initializer of a variable into the only use of it.

use super::visit_binary::BinaryExpressionVisitor;
use crate::p::P;
use crate::parser::{Consumer, ExprOut, Ref, TransposeState, UsedAs};
use crate::scan::scan_side_effects::SideEffects;
use bun_ast::b::B;
use bun_ast::{AssignTarget, E, Expr, ExprData, G, OpCode, Stmt, StmtData, flags};
use core::ops::ControlFlow::{self, Break, Continue};

/// Each variable is searched for from the start of the statement. After this many operands in all,
/// only a statement that is an operator is still folded. In generated code it would be quadratic.
const MAX_STEPS: usize = 2048;

struct Substitution {
    ref_: Ref,
    replacement: Expr,
    replacement_can_be_removed: bool,
    folds: bool,
    /// Where the source has an operator, the inlined "x" of "a = import(x)" is bundled, "x.y" can be a define and "x(y)" a "require".
    /// Builds depend on that, and on a variable hiding its value from the bundler everywhere else.
    resolves: bool,
    steps: usize,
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
        replacement: Expr,
        steps: &mut usize,
    ) -> bool {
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
            replacement_can_be_removed: self.expr_can_be_removed_if_unused(&replacement),
            // In `bun run` too: a fold can leave "return f(", which libraries look for in `fn.toString()`.
            folds: (self.options.bundle && (*steps <= MAX_STEPS || is_operator(*expr)))
                || is_return_of_operator(original),
            resolves: is_operator(*expr),
            steps: *steps,
        };
        let status = match original.data {
            StmtData::SLocal(_) => self.substitute_in_named_value(expr, &mut substitution),
            _ => self.substitute_single_use_symbol_in_expr(expr, &mut substitution),
        };
        *steps = substitution.steps;
        status == SUCCESS
    }

    /// Resolves what was inlined into the start of `expr` while that was not under an operator.
    /// Returns whether anything was: it comes earlier in the source than its parent.
    #[inline(never)]
    fn resolve_inlined_operand(&mut self, expr: &mut Expr) -> bool {
        let is_evaluated = |it: &&mut Expr| !it.is_primitive_literal();
        let operand = match &mut expr.data {
            ExprData::EDot(e) => Some(&mut e.target),
            ExprData::EIndex(e) => Some(&mut e.target),
            ExprData::ECall(e) => Some(&mut e.target),
            ExprData::ENew(e) => Some(&mut e.target),
            ExprData::EAwait(e) => Some(&mut e.value),
            ExprData::ESpread(e) => Some(&mut e.value),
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
            || self.resolve_inlined_operand(operand)
            || is_inlined;
        if has_inlined && let Some(resolved) = self.resolve_after_substitution(*expr) {
            *expr = resolved;
        }
        has_inlined
    }

    #[inline(always)]
    fn is_use_of(&self, expr: &Expr, ref_: Ref) -> bool {
        matches!(expr.data, ExprData::EIdentifier(id) if id.ref_.eql(ref_)
            || self.symbols[id.ref_.inner_index() as usize].link.get().eql(ref_))
    }

    #[inline(never)]
    fn substitute_single_use_symbol_in_expr(
        &mut self,
        expr: &mut Expr,
        sub: &mut Substitution,
    ) -> SubstituteStatus {
        sub.steps += 1;

        // We can always reorder past primitive values
        if expr.is_primitive_literal() {
            return Continue(());
        }

        let status = self.substitute_in_operands(expr, sub);
        if status == SUCCESS
            && sub.resolves
            && let Some(resolved) = self.resolve_after_substitution(*expr)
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
    fn resolve_after_substitution(&mut self, expr: Expr) -> Option<Expr> {
        let name = match expr.data {
            ExprData::ECall(e) if matches!(e.target.data, ExprData::ERequireCallTarget) => {
                let state = TransposeState {
                    was_aliased_require: true,
                    loc: expr.loc,
                    ..Default::default()
                };
                return match e.args[..] {
                    [path] if matches!(path.data, ExprData::EString(_) | ExprData::EIf(_)) => {
                        self.maybe_transpose_if_require(path, &state)
                    }
                    _ => None,
                };
            }
            ExprData::EDot(e) => e.name.slice(),
            ExprData::EIndex(e) => e.index.data.e_string()?.slice(self.arena),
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
                    loc: expr.loc,
                    ..Default::default()
                };
                return self.maybe_transpose_if_import(e.expr, &state);
            }
            _ => return None,
        };
        let define = self.find_dot_define(expr, name, UsedAs::Value)?;
        let value = define.data.expr.as_ref()?;
        Some(self.instantiate_define_expr(expr.loc, value, UsedAs::Value))
    }

    #[inline(never)]
    fn fold_after_substitution(&mut self, expr: Expr) -> Option<Expr> {
        let loc = expr.loc;
        match expr.data {
            ExprData::ETemplate(mut e)
                if e.parts()
                    .iter()
                    .any(|part| part.value.is_primitive_literal()) =>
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
                    self.resolve_inlined_operand(expr);
                }
                return SUCCESS;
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
                        sub.replacement.data,
                        ExprData::EString(_) | ExprData::EIf(_)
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

                self.substitute_single_use_symbol_in_expr(&mut e.target, sub)?;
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
                    if property.kind == G::PropertyKind::Spread && !sub.replacement.can_be_moved() {
                        return FAILURE;
                    }
                }
            }
            ExprData::ETemplate(mut e) => {
                // Folding it reads every part
                sub.steps += e.parts().len();
                if let Some(tag) = &mut e.tag {
                    self.substitute_single_use_symbol_in_expr(&mut tag.expr, sub)?;
                }
                for part in e.parts_mut() {
                    self.substitute_single_use_symbol_in_expr(&mut part.value, sub)?;
                }
            }
            _ => {}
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

fn is_return_of_operator(stmt: Stmt) -> bool {
    matches!(stmt.data, StmtData::SReturn(s) if s.value.is_some_and(is_operator))
}
