use bun_sema::bind::{
    Binding, Bound, CodeUnit, Decl, ScopeId, SymbolId, has_simple_parameter_list,
};
use bun_sema::hir::{self, FnId, FnKind, ParamId, PatId, PatKind};
use bun_sema::util::SharedSort;
use bun_sort::SortByNumber;
use smallvec::SmallVec;

use crate::ir::generated::FunctionFlags;
use crate::ir::{DeclaredType, ValueId};
use crate::lower::captures::Capture;
use crate::lower::pattern::{DefaultHolder, PatternNode, apply_default_with};
use crate::lower::scope::{BindingForm, BindingRef, DeadZone, ScopeSlot, Storage};
use crate::lower::{FileLowering, FunctionLowering, scope};

impl FunctionLowering<'_, '_, '_, '_, '_> {
    pub(crate) fn lower_parameters(&mut self, source: FnId) {
        let hir = self.file.hir;
        let top = self.file.bound.fns[source.idx()].scope;
        let positions = self.file.function_positions(source);
        let parameters = hir[source].params;
        let count = self.builder.function().parameters.len() as u32;
        let get_parameter = |index| self.builder.parameter(index);
        let values: SmallVec<[ValueId; 4]> = (0..count).map(get_parameter).collect();
        let mut initial: SmallVec<[(BindingRef, ValueId); 4]> = SmallVec::new();
        let unit = CodeUnit::Function(source);
        if let Some(object) = self.create_arguments_object(unit, &values) {
            initial.push((BindingRef::Slot(top, ScopeSlot::Arguments), object));
        }
        if has_simple_parameter_list(hir, source) {
            for (index, parameter) in parameters.iter().enumerate() {
                let node = hir[parameter];
                self.set_position(node.pos);
                let symbol = self.file.bound.declared_symbol(Decl::Param(node.pat));
                match self.file.scopes.form(symbol) {
                    BindingForm::Stored => {
                        initial.push((BindingRef::Symbol(symbol), values[index]));
                    }
                    BindingForm::NotAValue
                    | BindingForm::Import
                    | BindingForm::Callee { .. }
                    | BindingForm::MappedArgument { .. }
                    | BindingForm::ContainerMember { .. } => {}
                }
            }
            initial.reverse();
            initial.shared_sort_by_key(|entry| entry.0);
            initial.dedup_by_key(|entry| entry.0);
            self.allocate_scope_of_function(top, &initial);
        } else {
            self.allocate_scope_of_function(top, &initial);
            for (index, parameter) in parameters.iter().enumerate() {
                let node = hir[parameter];
                self.set_position(node.pos);
                let value =
                    apply_default(self, parameter, values[index], positions.parameters[index]);
                match hir[node.pat].kind {
                    PatKind::Ident(name) => {
                        let symbol = self.file.bound.declared_symbol(Decl::Param(node.pat));
                        self.initialize_converted_symbol(symbol, name, value);
                    }
                    PatKind::Object(_) | PatKind::Array(_) => {
                        self.bind_parameter_pattern(node.pat, value);
                    }
                    PatKind::Missing => {}
                }
            }
            self.destructured_position = None;
        }
        let bound = self.file.bound;
        let copies = bound.runtime.parameter_var_copies();
        let start = copies.partition_point(|copy| copy.function < source);
        let end = copies.partition_point(|copy| copy.function <= source);
        for copy in &copies[start..end] {
            let name = bound.symbol(copy.variable).name;
            let copied = match copy.parameter.some() {
                Some(parameter) => Binding::Symbol(parameter),
                None => Binding::Arguments(unit),
            };
            let value = self.get_binding(copied, name);
            scope::initialize_binding(self, Binding::Symbol(copy.variable), name, value);
        }
        self.instantiate_functions(top);
        self.list_held_bindings(source);
    }

    fn list_held_bindings(&mut self, source: FnId) {
        let flags = self.builder.function().flags;
        if !flags.intersects(FunctionFlags::IS_ASYNC | FunctionFlags::IS_GENERATOR) {
            return;
        }
        let top = self.file.bound.fns[source.idx()].scope;
        let symbols = parameter_symbols(self.file.hir, self.file.bound, source);
        let names = symbols.into_iter().map(BindingRef::Symbol);
        let slots = [ScopeSlot::This, ScopeSlot::Arguments];
        let slots = slots.map(|slot| BindingRef::Slot(top, slot));
        self.coroutine.held = names.chain(slots).collect();
    }

    pub(in crate::lower) fn get_held_values(&mut self) -> SmallVec<[ValueId; 4]> {
        let mut values: SmallVec<[ValueId; 4]> = SmallVec::new();
        for index in 0..self.coroutine.held.len() {
            let binding = self.coroutine.held[index];
            let placement = self.file.scopes.placement(binding);
            let value = match (self.scopes.find_local(binding), placement) {
                (Some(local), _) => self.builder.read_variable(local.variable),
                (None, Some(placement)) => match placement.storage {
                    Storage::Field { scope, .. } => self.get_environment(scope),
                    Storage::Local | Storage::Variable(_) | Storage::Instance { .. } => continue,
                },
                (None, None) => continue,
            };
            if !values.contains(&value) {
                values.push(value);
            }
        }
        for index in 0..self.file.scopes.list_registries().len() {
            let (scope, binding) = self.file.scopes.list_registries()[index];
            match self.find_holder_of_registry(scope, binding) {
                Some(value) if !values.contains(&value) => values.push(value),
                Some(_) | None => {}
            }
        }
        values
    }

    fn find_holder_of_registry(&mut self, scope: ScopeId, binding: BindingRef) -> Option<ValueId> {
        if let Some(copy) = self.find_captured_value(Capture::Value(binding)) {
            return Some(copy);
        }
        match self.file.scopes.placement(binding)?.storage {
            Storage::Field { scope, .. } => {
                let captured = self.find_captured_value(Capture::Environment(scope));
                let entered = self.scopes.find_environment(scope);
                (captured.is_some() || entered.is_some()).then(|| self.get_environment(scope))
            }
            Storage::Local if self.scopes.is_entered(scope) => {
                let local = self.scopes.find_local(binding)?;
                let is_initialized = local.dead_zone != DeadZone::Uninitialized;
                is_initialized.then(|| self.builder.read_variable(local.variable))
            }
            Storage::Local | Storage::Variable(_) | Storage::Instance { .. } => None,
        }
    }
}

pub(in crate::lower) fn parameter_symbols(
    hir: &hir::File<'_>,
    bound: &Bound<'_>,
    function: FnId,
) -> SmallVec<[SymbolId; 4]> {
    let mut symbols: SmallVec<[SymbolId; 4]> = SmallVec::new();
    let parameters = hir[function].params.iter();
    let mut pending: SmallVec<[PatId; 8]> =
        parameters.map(|parameter| hir[parameter].pat).collect();
    while let Some(pattern) = pending.pop() {
        if pattern.is_none() {
            continue;
        }
        match hir[pattern].kind {
            PatKind::Ident(_) => match bound.initialized_binding(pattern) {
                Binding::Symbol(symbol) => symbols.push(symbol),
                Binding::Arguments(_) | Binding::CommonJs(_) | Binding::Free => {}
            },
            PatKind::Missing => {}
            PatKind::Object(properties) => {
                pending.extend(properties.iter().map(|property| hir[property].value));
            }
            PatKind::Array(elements) => {
                pending.extend(elements.iter().map(|element| hir[element].pat));
            }
        }
    }
    symbols.sort_numbers();
    symbols
}

fn apply_default(
    lowering: &mut FunctionLowering<'_, '_, '_, '_, '_>,
    parameter: ParamId,
    value: ValueId,
    position: DeclaredType,
) -> ValueId {
    let hir = lowering.file.hir;
    let node = hir[parameter];
    let target = PatternNode::Binding(node.pat);
    apply_default_with(
        lowering,
        value,
        node.default,
        target,
        DefaultHolder::Parameter,
        &mut |lowering, default| {
            let initialized = match hir[node.pat].kind {
                PatKind::Ident(_) => {
                    let symbol = lowering.file.bound.declared_symbol(Decl::Param(node.pat));
                    lowering.file.binding_position(symbol)
                }
                PatKind::Object(_) | PatKind::Array(_) | PatKind::Missing => position,
            };
            lowering.convert_initializer(default, initialized, Some(node.default))
        },
    )
}

impl FileLowering<'_, '_, '_, '_> {
    pub(in crate::lower) fn parameters_position(&self, function: FnId) -> u32 {
        let node = self.hir[function];
        match node.kind {
            FnKind::Arrow => node.text_start,
            _ => node.anchor,
        }
    }
}
