use bun_sema::bind::{Binding, BindingInitializer};
use bun_sema::hir::{BinOp, Call, ExprId, ExprKind};
use smallvec::SmallVec;

use super::assignment_of_literals::Source;
use crate::builtins::id::BuiltinId;
use crate::ir::ValueId;
use crate::lower::FunctionLowering;
use crate::lower::expression::Tail;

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
        if self.has_literal_of_plain_names(&sources[1..]) {
            let copied = self.lower_expression(sources[0]);
            let stored = self.lower_sources_of_assignment(&sources[1..]);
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

    /// `assign({}, source)` or `assign(assign({}, source), { name })`, where the function may be `Object.assign`.
    pub(super) fn lower_call_that_may_assign(
        &mut self,
        call: ExprId,
        site: Call,
        tail: Tail<'_>,
    ) -> Option<ValueId> {
        let hir = self.file.hir;
        let arguments: SmallVec<[ExprId; 4]> = hir.ids(site.args).collect();
        let is_spread = |&argument: &ExprId| matches!(hir[argument].kind, ExprKind::Spread(_));
        if arguments.len() < 2
            || !self.begins_with_new_object(site)
            || !self.names_same_function(site.callee, site.callee)
            || self.names_written_function(site.callee)
            || arguments.iter().any(is_spread)
        {
            return None;
        }
        let (target, sources) = (arguments[0], &arguments[1..]);
        let target_is_literal = matches!(
            hir[hir.skip_type_assertions(target)].kind,
            ExprKind::Object(_)
        );
        let copies_first = self.find_empty_literal_sources(site).is_some();
        let has_literal = self.has_literal_of_plain_names(&sources[usize::from(copies_first)..]);
        if !has_literal && !copies_first {
            return None;
        }
        let is_tail = matches!(tail, Tail::Yes { .. });
        if !has_literal || target_is_literal && !copies_first {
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
            return Some(
                self.finish_with_slow_path_of(lowered, made, tail, |_, arguments| arguments),
            );
        }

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
        let stored = self.lower_sources_of_assignment(sources);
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
        Some(
            self.finish_with_slow_path_of(lowered, made, tail, |lowering, mut arguments| {
                arguments.extend(lowering.make_sources(&stored));
                arguments
            }),
        )
    }

    fn has_literal_of_plain_names(&mut self, sources: &[ExprId]) -> bool {
        (sources.iter()).any(|&source| self.is_literal_of_plain_names(source))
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

    /// Whether nothing is stored into the variable but the function that it is declared with.
    fn names_written_function(&self, callee: ExprId) -> bool {
        let (hir, bound) = (self.file.hir, self.file.bound);
        let callee = self.file.skip_type_syntax(callee);
        if !matches!(hir[callee].kind, ExprKind::Ident(_)) {
            return false;
        }
        let Binding::Symbol(symbol) = bound.binding(callee) else {
            return false;
        };
        let BindingInitializer::Expression(value) = bound.binding_initializer(hir, symbol) else {
            return false;
        };
        bound.is_stable_binding(symbol)
            && matches!(hir[self.file.skip_type_syntax(value)].kind, ExprKind::Fn(_))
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
