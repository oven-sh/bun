use bun_sema::atom::known;
use bun_sema::hir::{FnId, FnKind};
use smallvec::SmallVec;

use super::EntryArguments;
use crate::builtins::id::BuiltinId;
use crate::ir::generated::{EntryParameter, FunctionFlags, MethodKind};
use crate::ir::{DeclaredType, FunctionId, TypeTable, ValueId};
use crate::lower::member::{self, GivenName, PropertyName};
use crate::lower::{FunctionLowering, convert};

impl FunctionLowering<'_, '_, '_, '_, '_> {
    pub(crate) fn lower_function_expression(
        &mut self,
        function: FnId,
        name: Option<GivenName>,
    ) -> ValueId {
        let hir = self.file.hir;
        if !hir.is_evaluated_function(function) {
            return self.create_named_closure(function, name, None);
        }
        let mut name = Some(name);
        let mut lower_written = |lowering: &mut Self| {
            lowering.set_position(hir.replaced_callee_position(hir[function].start));
            lowering.emit_test_of_replaced_callee(known::Function, BuiltinId::Function);
            lowering.builder.check_evaluation(true);
            lowering.create_named_closure(function, name.take().flatten(), None)
        };
        let replaced = hir.replaced_evaluation_of(function);
        match replaced.filter(|_| self.file.inputs.may_replace_evaluators) {
            Some(replaced) => self.lower_in_place_of_evaluation(replaced, &mut lower_written),
            None => lower_written(self),
        }
    }

    pub(crate) fn lower_method(
        &mut self,
        function: FnId,
        name: impl Into<GivenName>,
        home: ValueId,
    ) -> ValueId {
        self.create_named_closure(function, Some(name.into()), Some(home))
    }

    pub(crate) fn emit_closure(&mut self, function: FunctionId, home: Option<ValueId>) -> ValueId {
        let key = self.file.function_key(function);
        let values = self.collect_capture_values(key, home);
        self.builder.new_closure(function, &values)
    }

    pub(crate) fn emit_direct_call(
        &mut self,
        function: FunctionId,
        arguments: EntryArguments<'_>,
    ) -> ValueId {
        let key = self.file.function_key(function);
        super::header::complete_header(self.file, function);
        let header = self.file.function_header(function);
        let flags = header.flags;
        let this_type = header.this_type;
        let parameters: SmallVec<[DeclaredType; 4]> = SmallVec::from_slice(&header.parameters);
        let values = arguments.parameters;

        let has_rest_parameter = flags.contains(FunctionFlags::HAS_REST_PARAMETER);
        let mut operands: SmallVec<[ValueId; 8]> = SmallVec::new();
        for kind in EntryParameter::ALL {
            if !flags.contains(kind.present_with()) {
                continue;
            }
            match kind {
                EntryParameter::Capture => {
                    operands.extend(self.collect_capture_values(key, None));
                }
                EntryParameter::This => {
                    let this = arguments.this.unwrap_or_else(|| self.builder.undefined());
                    operands.push(convert::convert(self, this, this_type, None));
                }
                EntryParameter::Callee => operands.push(self.emit_closure(function, None)),
                EntryParameter::NewTarget => {
                    let new_target = arguments.new_target;
                    operands.push(new_target.unwrap_or_else(|| self.builder.undefined()));
                }
                EntryParameter::ArgumentCount => {
                    operands.push(self.builder.integer(values.len() as i64));
                }
                EntryParameter::Parameter => {
                    debug_assert!(
                        !has_rest_parameter || !parameters.is_empty(),
                        "a rest parameter is a declared parameter"
                    );
                    let positional = parameters
                        .len()
                        .saturating_sub(usize::from(has_rest_parameter));
                    for (index, &position) in parameters[..positional].iter().enumerate() {
                        let value = match values.get(index) {
                            Some(&value) => value,
                            None => self.builder.undefined(),
                        };
                        operands.push(convert::convert(self, value, position, None));
                    }
                    if let Some(&position) = parameters.get(positional) {
                        let rest = values.get(positional..).unwrap_or(&[]);
                        let rest = self.emit_argument_list(rest);
                        operands.push(convert::convert(self, rest, position, None));
                    }
                }
                EntryParameter::HiddenRest => {
                    let rest = values.get(parameters.len()..).unwrap_or(&[]);
                    operands.push(self.emit_argument_list(rest));
                }
            }
        }
        self.builder.call_direct(function, &operands)
    }

    pub(in crate::lower) fn create_named_closure(
        &mut self,
        function: FnId,
        name: Option<GivenName>,
        home: Option<ValueId>,
    ) -> ValueId {
        let func = self.file.hir[function];
        let has_own_name = match func.kind {
            FnKind::Decl | FnKind::Expr => self.file.shows_own_name(function),
            _ => false,
        };
        let inferred_name = name.filter(|_| !has_own_name);
        let constant_key = match inferred_name.map(|given| given.name) {
            Some(PropertyName::Constant(key)) => Some(key),
            Some(PropertyName::Computed(_)) | None => None,
        };
        let text_name = constant_key.and_then(|key| member::find_function_name(self.file, key));
        let name_under_computed_key = match text_name {
            Some(name) => inferred_name
                .is_some_and(|given| given.is_under_computed_key)
                .then_some(name),
            None => constant_key.and_then(|key| self.file.find_name_under_symbol(key)),
        };
        if let Some(name) = name_under_computed_key {
            let id = super::declare_source_function_with(self.file, function, &mut |_, header| {
                header.name = Some(name);
                header.flags |= FunctionFlags::IS_NAMED_BY_COMPUTED_KEY;
            });
            return self.emit_closure(id, home);
        }
        let id = match inferred_name.and_then(|given| given.name_that_key_spells) {
            Some(name) => {
                super::declare_source_function_with(self.file, function, &mut |_, header| {
                    header.name = Some(name);
                    header.flags |= FunctionFlags::IS_NAMED_BY_COMPUTED_KEY;
                })
            }
            None => super::declare_source_function(self.file, function, text_name),
        };
        let closure = self.emit_closure(id, home);
        if let (Some(given), None) = (inferred_name, text_name)
            && self.file.names_functions_by_keys()
        {
            let key = self.emit_name_value(given.name);
            let kind = match func.kind {
                FnKind::Getter => MethodKind::Getter,
                FnKind::Setter => MethodKind::Setter,
                _ => MethodKind::Method,
            };
            self.builder.set_function_name(closure, key, kind);
        }
        closure
    }

    pub(in crate::lower) fn declare_function_named_by(&mut self, function: FnId, given: GivenName) {
        let text_name = match given.name {
            PropertyName::Constant(key) => member::find_function_name(self.file, key),
            PropertyName::Computed(_) => None,
        };
        super::declare_source_function(self.file, function, text_name);
    }

    fn emit_argument_list(&mut self, values: &[ValueId]) -> ValueId {
        self.builder.new_array(TypeTable::ANYTHING, &[], values)
    }
}
