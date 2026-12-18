use bun_sema::bind::{Binding, BindingInitializer, BindingKind, Parent, SymbolId};
use bun_sema::hir::{BinOp, Call, ExprId, ExprKind};
use smallvec::SmallVec;

use super::assignment_of_literals::Source;
use crate::builtins::id::BuiltinId;
use crate::ir::ValueId;
use crate::lower::expression::Tail;
use crate::lower::object::MOST_VALUES_THAT_WAIT_IN_REGISTERS;
use crate::lower::{FileLowering, FunctionLowering};

/// How a call is lowered that may be one of Object.assign.
struct PlanOfAssignment {
    arguments: SmallVec<[ExprId; 4]>,
    /// The target is `{}`, so the first source is copied.
    copies_first: bool,
    /// The last sources are literals, whose properties are stored one by one.
    stores_literals: bool,
}

impl FunctionLowering<'_, '_, '_, '_, '_> {
    pub(in crate::lower) fn lower_assignment_to_new_object(
        &mut self,
        call: ExprId,
        site: Call,
        tail: Tail<'_>,
    ) -> Option<ValueId> {
        let hir = self.file.hir;
        let sources = self.find_empty_literal_sources(site)?;

        self.emit_locked_builtin(BuiltinId::ObjectAssign);
        let is_tail = matches!(tail, Tail::Yes { .. });
        if self.has_small_literal_of_plain_names(&sources[1..]) {
            let copied = self.lower_expression(sources[0]);
            let stored =
                self.lower_sources_of_assignment(&sources[1..], MOST_VALUES_THAT_WAIT_IN_REGISTERS);
            self.set_position(self.file.call_position(site));
            let made = self.emit_copy_and_stores(copied, &stored, is_tail);
            self.set_position(hir[call].pos);
            return Some(self.claim_call_result(call, made));
        }
        let mut written: SmallVec<[ValueId; 4]> = SmallVec::new();
        written.push(self.builder.undefined());
        for source in sources {
            written.push(self.lower_expression(source));
        }
        self.convert_arguments(call, &mut written);
        self.set_position(self.file.call_position(site));
        let made = self.emit_assignment_to_new_object(&written[1..], is_tail);
        self.set_position(hir[call].pos);
        Some(self.claim_call_result(call, made))
    }

    /// `assign({}, source)` or `assign(assign({}, source), { name })`, where the function may be `Object.assign`. Outside loops it is asked of a copy of one source alone.
    pub(super) fn lower_call_that_may_assign(
        &mut self,
        call: ExprId,
        site: Call,
        tail: Tail<'_>,
    ) -> Option<ValueId> {
        let PlanOfAssignment {
            arguments,
            copies_first,
            stores_literals,
        } = self.plan_call_that_may_assign(call, site)?;
        let hir = self.file.hir;
        let is_tail = matches!(tail, Tail::Yes { .. });
        if !stores_literals {
            let lowered = self.lower_call_operands(call, site);
            let function = lowered.callee.function;
            self.guard_builtin(function, BuiltinId::ObjectAssign, lowered.slow_path);
            let made = match copies_first {
                true => {
                    let sources: SmallVec<[ValueId; 4]> = lowered.arguments[1..].into();
                    self.emit_assignment_to_new_object(&sources, is_tail)
                }
                false => {
                    let outer = self.builder.set_tail_position(is_tail);
                    let made = self.emit_builtin_call(BuiltinId::ObjectAssign, &lowered.arguments);
                    self.builder.set_tail_position(outer);
                    made
                }
            };
            let made = self.claim_call_result(call, made);
            let joined = self.begin_slow_path(&lowered, made);
            return Some(self.finish_slow_path(lowered, joined, tail));
        }

        let (target, sources) = (arguments[0], &arguments[1..]);
        let mut lowered = self.lower_called_function(call, site);
        let target = self.lower_expression(target);
        lowered.arguments.push(target);
        let sources = match copies_first {
            true => {
                let copied = self.lower_expression(sources[0]);
                lowered.arguments.push(copied);
                &sources[1..]
            }
            false => sources,
        };
        let stored = self.lower_sources_of_assignment(sources, MOST_VALUES_THAT_WAIT_IN_REGISTERS);
        self.set_position(hir[call].pos);
        let function = lowered.callee.function;
        self.guard_builtin(function, BuiltinId::ObjectAssign, lowered.slow_path);
        let made = match copies_first {
            true => self.emit_copy_and_stores(lowered.arguments[1], &stored, is_tail),
            false => {
                let outer = self.builder.set_tail_position(false);
                let made = self.store_sources_into_object(target, &stored, is_tail);
                self.builder.set_tail_position(outer);
                made
            }
        };
        let made = self.claim_call_result(call, made);
        let joined = self.begin_slow_path(&lowered, made);
        let sources = self.make_sources(&stored);
        lowered.arguments.extend(sources);
        Some(self.finish_slow_path(lowered, joined, tail))
    }

    fn plan_call_that_may_assign(&mut self, call: ExprId, site: Call) -> Option<PlanOfAssignment> {
        let hir = self.file.hir;
        let arguments: SmallVec<[ExprId; 4]> = hir.ids(site.args).collect();
        let is_spread = |&argument: &ExprId| matches!(hir[argument].kind, ExprKind::Spread(_));
        if arguments.len() < 2
            || !self.begins_with_new_object(site)
            || !self.names_same_function(site.callee, site.callee)
            || arguments.iter().any(is_spread)
        {
            return None;
        }
        let is_in_loop = self.file.is_in_loop(call);
        if !self.may_name_object_assign(site.callee, is_in_loop) {
            return None;
        }
        let (target, sources) = (arguments[0], &arguments[1..]);
        let target_is_literal = matches!(
            hir[hir.skip_type_assertions(target)].kind,
            ExprKind::Object(_)
        );
        let copies_first =
            (is_in_loop || sources.len() == 1) && self.find_empty_literal_sources(site).is_some();
        let has_literal = is_in_loop
            && self.has_small_literal_of_plain_names(&sources[usize::from(copies_first)..]);
        (has_literal || copies_first).then(|| PlanOfAssignment {
            stores_literals: has_literal && (!target_is_literal || copies_first),
            copies_first,
            arguments,
        })
    }

    fn has_small_literal_of_plain_names(&mut self, sources: &[ExprId]) -> bool {
        let most_names = MOST_VALUES_THAT_WAIT_IN_REGISTERS;
        (sources.iter()).any(|&source| self.is_literal_of_plain_names(source, most_names))
    }

    /// Copies a source and stores the others' properties into the copy.
    fn emit_copy_and_stores(
        &mut self,
        copied: ValueId,
        stored: &[Source],
        is_tail: bool,
    ) -> ValueId {
        let outer = self.builder.set_tail_position(false);
        let made = self.builder.copy_object(copied, &[], &[], true);
        self.store_sources(made, stored, is_tail);
        self.builder.set_tail_position(outer);
        made
    }

    /// Whether the first argument is `{}`, or a call of the same function whose first argument is a literal or such a call.
    fn begins_with_new_object(&self, site: Call) -> bool {
        let hir = self.file.hir;
        let (mut inner, mut is_nested) = (site, false);
        loop {
            let Some(target) = hir.ids(inner.args).next() else {
                return false;
            };
            match hir[self.file.skip_type_syntax(target)].kind {
                ExprKind::Object(properties) => return is_nested || properties.is_empty(),
                ExprKind::Call(number)
                    if self.names_same_function(site.callee, hir[number].callee) =>
                {
                    (inner, is_nested) = (hir[number], true);
                }
                _ => return false,
            }
        }
    }

    /// Whether Object.assign is stored into the variable somewhere. What another file holds is guessed in loops alone.
    fn may_name_object_assign(&self, callee: ExprId, is_in_loop: bool) -> bool {
        let (hir, bound) = (self.file.hir, self.file.bound);
        let callee = self.file.skip_type_syntax(callee);
        match hir[callee].kind {
            ExprKind::Ident(_) => match bound.binding(callee) {
                Binding::Symbol(symbol) if bound.binding_kind(symbol) == BindingKind::Import => {
                    is_in_loop
                }
                Binding::Symbol(symbol) => self.file.holds_object_assign(symbol),
                Binding::Arguments(_) | Binding::CommonJs(_) | Binding::Free => false,
            },
            ExprKind::Dot { .. } => is_in_loop,
            ExprKind::Binary {
                op: BinOp::Comma,
                right,
                ..
            } => self.may_name_object_assign(right, is_in_loop),
            _ => false,
        }
    }

    fn names_same_function(&self, one: ExprId, other: ExprId) -> bool {
        let (hir, bound) = (self.file.hir, self.file.bound);
        let [one, other] = [one, other].map(|callee| self.file.skip_type_syntax(callee));
        match (hir[one].kind, hir[other].kind) {
            (ExprKind::Ident(name), ExprKind::Ident(other_name)) => {
                name == other_name && bound.binding(one) == bound.binding(other)
            }
            (
                ExprKind::Dot { obj, name, .. },
                ExprKind::Dot {
                    obj: other_obj,
                    name: other_name,
                    ..
                },
            ) => name == other_name && self.names_same_function(obj, other_obj),
            (
                ExprKind::Binary {
                    op: BinOp::Comma,
                    right,
                    ..
                },
                ExprKind::Binary {
                    op: BinOp::Comma,
                    right: other_right,
                    ..
                },
            ) => self.names_same_function(right, other_right),
            _ => false,
        }
    }

    fn find_empty_literal_sources(&mut self, site: Call) -> Option<SmallVec<[ExprId; 4]>> {
        let hir = self.file.hir;
        let mut arguments = hir.ids(site.args);
        let target = arguments.next()?;
        let sources: SmallVec<[ExprId; 4]> = arguments.collect();
        let &first = sources.first()?;
        let is_spread = |&argument: &ExprId| matches!(hir[argument].kind, ExprKind::Spread(_));
        let is_empty_literal =
            matches!(hir[target].kind, ExprKind::Object(properties) if properties.is_empty());
        (is_empty_literal
            && !sources.iter().any(is_spread)
            && self.file.has_names_known_only_at_run_time(first))
        .then_some(sources)
    }

    /// Copies the first source and assigns the others to the copy.
    fn emit_assignment_to_new_object(&mut self, sources: &[ValueId], is_tail: bool) -> ValueId {
        let outer = self
            .builder
            .set_tail_position(is_tail && sources.len() == 1);
        let mut made = self.builder.copy_object(sources[0], &[], &[], true);
        if sources.len() > 1 {
            let mut written: SmallVec<[ValueId; 4]> = sources.into();
            written[0] = made;
            self.builder.set_tail_position(is_tail);
            made = self.emit_builtin_call(BuiltinId::ObjectAssign, &written);
        }
        self.builder.set_tail_position(outer);
        made
    }
}

impl FileLowering<'_, '_, '_, '_> {
    fn holds_object_assign(&self, symbol: SymbolId) -> bool {
        let (hir, bound) = (self.hir, self.bound);
        if let BindingInitializer::Expression(value) = bound.binding_initializer(hir, symbol)
            && self.may_yield_object_assign(value)
        {
            return true;
        }
        bound.stores_to(symbol).iter().any(|store| {
            let Parent::Expr(assignment) = bound.parent_of_expr(store.target) else {
                return false;
            };
            matches!(hir[assignment].kind, ExprKind::Assign { value, .. } if self.may_yield_object_assign(value))
        })
    }

    fn may_yield_object_assign(&self, value: ExprId) -> bool {
        let value = self.skip_type_syntax(value);
        match self.hir[value].kind {
            ExprKind::Binary {
                op: BinOp::Or | BinOp::Nullish,
                left,
                right,
            } => self.may_yield_object_assign(left) || self.may_yield_object_assign(right),
            _ => self.builtins.builtin_of_expression(value) == Some(BuiltinId::ObjectAssign),
        }
    }
}
