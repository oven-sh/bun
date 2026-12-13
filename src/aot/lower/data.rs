mod values;

use bun_sema::atom::known;
use bun_sema::bind::BindingInitializer;
use bun_sema::check::aot::ObjectMemberKind;
use bun_sema::fold::{Constant, Decision};
use bun_sema::hir::{EnumId, ExprId};
use rustc_hash::FxHashMap;
use smallvec::smallvec;

use self::values::Part;
use super::call::Arguments;
use super::{FileLowering, FunctionLowering};
use crate::builtins::id::BuiltinId;
use crate::diagnostic_codes::Code;
use crate::ir::generated::{Data, DataNode, LimitId};
use crate::ir::{DataId, LayoutId, PropertyKeyId, ValueId};
use crate::modules::{ExportBinding, KnownObjects};

#[derive(Default)]
pub(crate) struct DataState {
    records: FxHashMap<ExprId, DataId>,
    enums: FxHashMap<EnumId, DataId>,
}

impl FunctionLowering<'_, '_, '_, '_, '_> {
    pub(crate) fn lower_decided_data(&mut self, expression: ExprId) -> ValueId {
        if let Some(&data) = self.file.modules.data.records.get(&expression) {
            return self.builder.data(data);
        }
        let root = match self.file.decisions().decision(expression) {
            Decision::Data(value) => values::create_node(self.file, Part::Value(value)),
            Decision::DeferredData => match self.file.create_deferred_node() {
                Some(node) => node,
                None => return self.emit_refusal_of_unbundled_page(),
            },
            Decision::Unknown | Decision::Constant(_) | Decision::GlobalPath(_) => {
                debug_assert!(
                    self.file.decisions().is_data_literal(expression),
                    "an expression without a data decision is a data literal"
                );
                values::create_node(self.file, Part::Expression(expression))
            }
        };
        self.convert_int32_members(expression);
        let data = add_record(self.file, expression, root);
        self.builder.data(data)
    }

    /// An array or an object of a data file that the program holds without the rest of the file.
    pub(in crate::lower) fn lower_data_member(&mut self, access: ExprId) -> Option<ValueId> {
        let file = &mut *self.file;
        let members = KnownObjects::new(
            file.queries.files(),
            file.inputs.modules,
            &file.modules.known_member_values,
        );
        let (object, value) = members.find_data_member(file.file, access)?;
        let left_out = file.inputs.library_functions.left_out_declarations();
        if !left_out.is_object_never_handed_on(object.file, object.id) {
            return None;
        }
        let data = match file.modules.data.records.get(&access) {
            Some(&data) => data,
            None => {
                let root = values::create_node(file, Part::Value(value));
                add_record(file, access, root)
            }
        };
        Some(self.builder.data(data))
    }

    pub(in crate::lower) fn lower_data_of_object(
        &mut self,
        literal: ExprId,
        layout: LayoutId,
        entries: &[(Constant, Constant)],
    ) -> ValueId {
        if let Some(&data) = self.file.modules.data.records.get(&literal) {
            return self.builder.data(data);
        }
        let root = values::create_object_node(self.file, layout, entries);
        let data = add_record(self.file, literal, root);
        self.builder.data(data)
    }

    pub(in crate::lower) fn lower_data_of_enum(
        &mut self,
        declaration: EnumId,
        names: &[(PropertyKeyId, ObjectMemberKind)],
        entries: &[(Constant, Constant)],
    ) -> ValueId {
        if let Some(&data) = self.file.modules.data.enums.get(&declaration) {
            return self.builder.data(data);
        }
        let layout = self.file.untyped_layout(names);
        let root = values::create_object_node(self.file, layout, entries);
        let module = Some(self.file.module_id());
        let data = self.file.fragment.add_data(Data { root, module });
        self.file.modules.data.enums.insert(declaration, data);
        self.builder.data(data)
    }

    fn emit_refusal_of_unbundled_page(&mut self) -> ValueId {
        let path = self.file.inputs.sources.diagnostic_path(self.file.file);
        let reason = b"': the page isn't bundled into this executable, because no import or require() names it";
        let message = [b"Cannot load '", bun_paths::basename(path), reason].concat();
        let message = self.emit_text(&message);
        let constructor = self.emit_builtin_itself(BuiltinId::Error);
        let error = self.emit_construct(constructor, Arguments::Values(smallvec![message]), None);
        self.emit_throw(error);
        self.builder.undefined()
    }
}

impl FileLowering<'_, '_, '_, '_> {
    pub(in crate::lower) fn declare_module_data(&mut self) -> Option<DataId> {
        let exports = self.inputs.modules.exports(self.file);
        let default_export = exports
            .iter()
            .find(|export| export.name == known::default)?;
        let ExportBinding::Variable(symbol) = default_export.binding else {
            return None;
        };
        let left_out = self.inputs.library_functions.left_out_declarations();
        let is_read_as_constants = !self.inputs.options.runs_tests
            && left_out.is_object_never_handed_on(self.file, symbol.id);
        if symbol.file != self.file || is_read_as_constants {
            return None;
        }
        let BindingInitializer::Expression(expression) =
            self.bound.binding_initializer(self.hir, symbol.id)
        else {
            return None;
        };
        let root = match self.decisions().decision(expression) {
            Decision::Data(value) => values::create_node(self, Part::Value(value)),
            Decision::DeferredData => self.create_deferred_node()?,
            Decision::Unknown | Decision::Constant(_) | Decision::GlobalPath(_) => return None,
        };
        Some(add_record(self, expression, root))
    }
}

fn nesting_depth(root: &DataNode) -> u64 {
    let mut deepest = 0;
    let mut pending = vec![(root, 1)];
    while let Some((node, depth)) = pending.pop() {
        match node {
            DataNode::Array { elements, .. } => {
                deepest = deepest.max(depth);
                pending.extend(elements.iter().map(|element| (element, depth + 1)));
            }
            DataNode::Object { members, .. } => {
                deepest = deepest.max(depth);
                pending.extend(members.iter().map(|member| (&member.value, depth + 1)));
            }
            DataNode::Undefined
            | DataNode::Null
            | DataNode::Hole
            | DataNode::Boolean { .. }
            | DataNode::Number { .. }
            | DataNode::String { .. }
            | DataNode::BigInt { .. } => {}
        }
    }
    deepest
}

fn add_record(
    file: &mut FileLowering<'_, '_, '_, '_>,
    expression: ExprId,
    mut root: DataNode,
) -> DataId {
    let maximum = file.inputs.limits.get(LimitId::MaxDataNestingDepth);
    if nesting_depth(&root) > maximum {
        let position = file.hir[expression].pos;
        file.queries.answer_nothing_from_now_on();
        let span = file.span_at(position);
        let depth = maximum.to_string();
        file.diagnostics
            .report(Code::NestedTooDeeply, span, &[depth.as_bytes()]);
        root = DataNode::Undefined;
    }
    let module = Some(file.module_id());
    let data = file.fragment.add_data(Data { root, module });
    file.modules.data.records.insert(expression, data);
    data
}
