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

    /// `__assign(target, source)`, where `__assign` is most likely `Object.assign` by then.
    pub(super) fn lower_call_of_assign_helper(
        &mut self,
        call: ExprId,
        site: Call,
    ) -> Option<ValueId> {
        let hir = self.file.hir;
        let arguments: SmallVec<[ExprId; 4]> = hir.ids(site.args).collect();
        let is_spread = |&argument: &ExprId| matches!(hir[argument].kind, ExprKind::Spread(_));
        if arguments.len() < 2
            || !self.names_assign_helper(site.callee)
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
        if !has_literal || target_is_literal && !copies_first {
            let lowered = self.lower_call_operands(call, site);
            let function = lowered.callee.function;
            self.guard_builtin(function, BuiltinId::ObjectAssign, lowered.slow_path);
            let made = match copies_first {
                true => {
                    let sources: SmallVec<[ValueId; 4]> = lowered.arguments[1..].into();
                    self.emit_assignment_to_new_object(&sources, false)
                }
                false => self.emit_builtin_call(BuiltinId::ObjectAssign, &lowered.arguments),
            };
            let made = self.claim_call_result(call, made);
            return Some(self.finish_with_slow_path(lowered, made));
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
            true => self.emit_copy_and_stores(lowered.arguments[1], &stored, false),
            false => {
                let outer = self.builder.set_tail_position(false);
                let made = self.store_sources_into_object(target, &stored, false);
                self.builder.set_tail_position(outer);
                made
            }
        };
        let made = self.claim_call_result(call, made);
        Some(
            self.finish_with_slow_path_of(lowered, made, |lowering, mut arguments| {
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

    fn names_assign_helper(&self, callee: ExprId) -> bool {
        let hir = self.file.hir;
        let callee = self.file.skip_type_syntax(callee);
        match hir[callee].kind {
            ExprKind::Binary {
                op: BinOp::Comma,
                right,
                ..
            } => self.names_assign_helper(right),
            ExprKind::Dot { name, .. } => self.file.queries.atom_bytes(name) == b"__assign",
            ExprKind::Ident(name) => matches!(
                self.file.queries.atom_bytes(name),
                b"__assign" | b"assign" | b"_assign" | b"objectAssign" | b"_objectAssign"
            ),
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
