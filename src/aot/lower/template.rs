use bun_sema::atom::known;
use bun_sema::hir::{CallId, ExprId, ExprKind, TemplatePart};
use smallvec::SmallVec;

use super::call::Arguments;
use super::expression::Tail;
use super::scope::{BindingRef, ScopeSlot};
use super::{FunctionLowering, module};
use crate::ir::generated::TemplateString;
use crate::ir::{TypeTable, ValueId};

pub(in crate::lower) fn lower_template_literal(
    lowering: &mut FunctionLowering<'_, '_, '_, '_, '_>,
    template: ExprId,
) -> ValueId {
    let hir = lowering.file.hir;
    let ExprKind::Template { exprs } = hir[template].kind else {
        unreachable!("lower_template_literal takes a Template expression");
    };
    let mut parts = hir.template_parts(template).iter();
    let mut strings: SmallVec<[ValueId; 8]> = SmallVec::new();
    for substitution in hir.ids(exprs) {
        strings.extend(lowering.emit_cooked_string(parts.next()));
        let value = lowering.lower_expression(substitution);
        strings.push(lowering.builder.to_string(value));
    }
    strings.extend(lowering.emit_cooked_string(parts.next()));
    if let [string] = strings[..] {
        return string;
    }
    lowering.set_position(hir[template].pos);
    lowering.builder.strcat(&strings)
}

pub(in crate::lower) fn lower_tagged_template(
    lowering: &mut FunctionLowering<'_, '_, '_, '_, '_>,
    expression: ExprId,
    tagged: CallId,
    tail: Tail<'_>,
) -> ValueId {
    let hir = lowering.file.hir;
    let site = hir[tagged];
    let callee = lowering.lower_callee(site.callee, None, None);
    let mut arguments: SmallVec<[ValueId; 4]> = SmallVec::with_capacity(site.args.len() + 1);
    lowering.set_position(hir[hir.template_of(tagged)].pos);
    let modules = lowering.file.inputs.modules;
    let object = match modules.has_template_objects_of_each_run(lowering.file.file) {
        true => get_template_object_of_run(lowering, expression),
        false => emit_template_object(lowering, expression),
    };
    arguments.push(object);
    for substitution in hir.ids(site.args) {
        arguments.push(lowering.lower_expression(substitution));
    }
    lowering.emit_call_expression(expression, callee, Arguments::Values(arguments), tail)
}

fn get_template_object_of_run(
    lowering: &mut FunctionLowering<'_, '_, '_, '_, '_>,
    expression: ExprId,
) -> ValueId {
    let scope = module::file_scope(lowering.file);
    let slot = ScopeSlot::TemplateObject(expression);
    let held = lowering.get_slot(scope, slot);
    let result = lowering.builder.create_variable(None);
    let first_use = lowering.create_block();
    let join = lowering.create_block();
    let held = lowering.branch_if_undefined(held, first_use);
    lowering.builder.write_variable(result, held);
    lowering.jump(join);
    lowering.continue_in(first_use);
    let mut object = emit_template_object(lowering, expression);
    lowering.set_slot(scope, slot, object);
    if (lowering.file).keeps_first_object(BindingRef::Slot(scope, slot)) {
        let kept = lowering.get_slot(scope, slot);
        object = lowering.emit_first_object(kept, TypeTable::UNDEFINED, object);
    }
    lowering.builder.write_variable(result, object);
    lowering.jump(join);
    lowering.continue_in(join);
    lowering.builder.read_variable(result)
}

fn emit_template_object(
    lowering: &mut FunctionLowering<'_, '_, '_, '_, '_>,
    expression: ExprId,
) -> ValueId {
    let hir = lowering.file.hir;
    let ExprKind::TaggedTemplate(tagged) = hir[expression].kind else {
        unreachable!("emit_template_object takes a TaggedTemplate expression");
    };
    let template = hir.template_of(tagged);
    lowering.set_position(hir[template].pos);
    let parts = hir.template_parts(template);
    debug_assert!(
        !parts.is_empty(),
        "a template has one more part than substitutions"
    );
    let mut strings: SmallVec<[TemplateString; 4]> = SmallVec::with_capacity(parts.len());
    for part in parts {
        let cooked = part.cooked.map(|cooked| lowering.file.intern_atom(cooked));
        let raw = lowering.file.intern_atom(part.raw);
        strings.push(TemplateString { cooked, raw });
    }
    lowering.builder.emit_at_site(hir[template].pos, |builder| {
        builder.new_template_object(&strings)
    })
}

impl FunctionLowering<'_, '_, '_, '_, '_> {
    fn emit_cooked_string(&mut self, part: Option<&TemplatePart>) -> Option<ValueId> {
        let cooked = part?.cooked?;
        if cooked == known::empty {
            return None;
        }
        Some(self.builder.string(self.file.intern_atom(cooked)))
    }
}
