use bun_sema::atom::{Atom, known, written_name};
use bun_sema::bind::{
    Binding, BindingKind, Bound, CodeUnit, Decl, EvalScope, PrivateMembers, ScopeId, ScopeKind,
    SymbolId, is_among_parameters,
};
use bun_sema::hir::{self, ClassId, ClassSide, ExprId, MemberId};
use bun_sema::util::SharedSort;
use smallvec::SmallVec;

use super::EvalContext;
use crate::ir::generated::{EvalBinding, EvalBindingKind, EvalScopeFlags, HomeObjectKind};
use crate::ir::{ClassSlot, StringId, ValueId, VariableKey};
use crate::lower::captures::Capture;
use crate::lower::private_names::{PrivateBinding, PrivateHolder};
use crate::lower::scope::{
    ArgumentsObject, BindingForm, BindingRef, ScopeSlot, Storage, environments, find_entry,
};
use crate::lower::{FileLowering, FunctionLowering, class, commonjs, layouts, module};
use crate::modules::{ImportBinding, Shape, SyntheticExportId};

type ScopeDepths = SmallVec<[(ScopeId, u32); 8]>;
type FunctionScopes = SmallVec<[ScopeId; 1]>;
pub(super) type EvalOperands = SmallVec<[ValueId; 4]>;

struct EvalRecord<'l, 'f, 'a, 'c, 'p, 's> {
    lowering: &'l mut FunctionLowering<'f, 'a, 'c, 'p, 's>,
    context: EvalContext,
    file_declares_arguments: bool,
    entered_from_parameters: FunctionScopes,
    bindings: Vec<EvalBinding>,
    operands: EvalOperands,
    environments: SmallVec<[(ScopeId, u32); 4]>,
    arguments_objects: SmallVec<[(CodeUnit, u32); 1]>,
}

fn create_binding(kind: EvalBindingKind, name: Option<StringId>, depth: u32) -> EvalBinding {
    EvalBinding {
        name,
        kind,
        depth,
        ..EvalBinding::default()
    }
}

fn compute_binding_kind(kind: BindingKind) -> EvalBindingKind {
    match kind {
        BindingKind::Const | BindingKind::ClassInnerName | BindingKind::Import => {
            EvalBindingKind::Constant
        }
        BindingKind::FunctionName => EvalBindingKind::FunctionName,
        BindingKind::SimpleCatchParameter => EvalBindingKind::SimpleCatchParameter,
        _ => EvalBindingKind::Variable,
    }
}

fn compute_scope_depths(file: &FileLowering<'_, '_, '_, '_>, innermost: ScopeId) -> ScopeDepths {
    let mut depths = ScopeDepths::new();
    let (mut scope, mut depth) = (innermost, 1);
    let mut add = |scope: ScopeId| {
        depths.push((scope, depth));
        let parameter_variables = BindingRef::Slot(scope, ScopeSlot::ParameterEvalVariables);
        depth += match file.scopes.placement(parameter_variables) {
            Some(_) => 4,
            // Parameters may lie one deeper than their scope, and constants one less deep than theirs.
            None => 3,
        };
    };
    while scope.is_some() {
        add(scope);
        if let Some(constructor_scope) = file.find_scope_of_evaluating_constructor(scope) {
            add(constructor_scope);
        }
        scope = file.bound.runtime_parent_scope(file.hir, scope);
    }
    depths
}

fn find_functions_entered_from_parameters(
    hir: &hir::File<'_>,
    bound: &Bound<'_>,
    depths: &ScopeDepths,
    call: ExprId,
) -> FunctionScopes {
    let mut entered = FunctionScopes::new();
    let mut from = ScopeKind::Block;
    for &(scope, _) in depths {
        let kind = bound.scopes[scope.idx()].kind;
        if let ScopeKind::Fn(function) = kind
            && is_among_parameters(hir, function, from, hir[call].pos)
        {
            entered.push(scope);
        }
        from = kind;
    }
    entered
}

fn name_private_functions_by_index(bindings: &mut [EvalBinding]) {
    for (index, binding) in bindings.iter_mut().enumerate() {
        if matches!(
            binding.kind,
            EvalBindingKind::PrivateMethod | EvalBindingKind::PrivateAccessor
        ) {
            for distance in [&mut binding.function, &mut binding.setter]
                .into_iter()
                .flatten()
            {
                *distance = index as u32 - *distance;
            }
        }
    }
}
fn class_slot(scope: ScopeId, slot: ClassSlot) -> BindingRef {
    BindingRef::Slot(scope, ScopeSlot::Class(slot))
}

impl FileLowering<'_, '_, '_, '_> {
    fn has_location(&self, stored: BindingRef) -> bool {
        let placement = self.scopes.placement(stored);
        placement.is_some_and(|placement| match placement.storage {
            Storage::Field { .. } | Storage::Variable(_) | Storage::Instance { .. } => true,
            Storage::Local => false,
        })
    }

    fn is_reached_without_operand(&self, symbol: SymbolId) -> bool {
        match self.scopes.form(symbol) {
            BindingForm::Stored => {
                let placement = self.scopes.placement(BindingRef::Symbol(symbol));
                placement.is_none_or(|placement| matches!(placement.storage, Storage::Variable(_)))
            }
            BindingForm::Import => match self.inputs.modules.import_binding(self.file, symbol) {
                ImportBinding::Variable(variable) => {
                    !self.may_be_answered_by_mock(symbol)
                        && !self.inputs.modules.has_instances(variable.file)
                }
                ImportBinding::Synthetic(export) => is_filled_by_loader(self, export),
                ImportBinding::CapturedBuiltin { .. }
                | ImportBinding::BuiltinMember { .. }
                | ImportBinding::Unbound
                | ImportBinding::Unused
                | ImportBinding::Local => true,
                _ => false,
            },
            BindingForm::ContainerMember { .. } | BindingForm::NotAValue => true,
            BindingForm::Callee { .. } | BindingForm::MappedArgument { .. } => false,
        }
    }

    pub(super) fn find_spelled_name(&self, symbol: SymbolId) -> Atom {
        let data = self.bound.symbol(symbol);
        if data.name != known::default {
            return data.name;
        }
        for &declaration in data.decls.iter() {
            if let Decl::Fn(function) = declaration {
                return self.hir[function].name;
            }
            if let Decl::Class(class) = declaration {
                return self.hir[class].name;
            }
        }
        data.name
    }
}

impl FunctionLowering<'_, '_, '_, '_, '_> {
    fn can_reach_environment(&self, scope: ScopeId) -> bool {
        self.scopes.find_environment(scope).is_some()
            || self
                .find_captured_value(Capture::Environment(scope))
                .is_some()
    }

    pub(super) fn collect_bindings_of_file(
        &mut self,
        eval_scope: EvalScope,
    ) -> (Vec<EvalBinding>, Vec<SymbolId>) {
        let file_scope = module::file_scope(self.file);
        let variables_of_evals = [ScopeSlot::EvalVariables, ScopeSlot::ParameterEvalVariables];
        let holds_variables_of_evals = variables_of_evals.into_iter().any(|slot| {
            let variables = BindingRef::Slot(file_scope, slot);
            self.file.scopes.placement(variables).is_some()
        });
        let names = self.file.bound.ids(eval_scope.names_of_file());
        let (listed_once, handed_over): (Vec<SymbolId>, Vec<SymbolId>) =
            names.partition(|&symbol| {
                !holds_variables_of_evals && self.file.is_reached_without_operand(symbol)
            });
        let mut record = EvalRecord {
            lowering: self,
            context: EvalContext {
                flags: EvalScopeFlags::default(),
                this_scope: None,
                class: None,
            },
            file_declares_arguments: false,
            entered_from_parameters: FunctionScopes::new(),
            bindings: Vec::with_capacity(listed_once.len()),
            operands: SmallVec::new(),
            environments: SmallVec::new(),
            arguments_objects: SmallVec::new(),
        };
        for symbol in listed_once {
            record.add_symbol(symbol, 1);
        }
        debug_assert!(
            record.operands.is_empty(),
            "what is listed once for a file needs no operand of a call"
        );
        record.bindings.shared_sort_by_key(|binding| binding.depth);
        (record.bindings, handed_over)
    }

    pub(super) fn collect_eval_bindings(
        &mut self,
        call: ExprId,
        eval_scope: EvalScope,
        context: EvalContext,
        names_of_file: &[SymbolId],
    ) -> (Vec<EvalBinding>, EvalOperands) {
        let bound = self.file.bound;
        let depths = compute_scope_depths(self.file, eval_scope.scope);
        let entered_from_parameters =
            find_functions_entered_from_parameters(self.file.hir, bound, &depths, call);
        let file_declares_arguments = context.this_scope.is_none()
            && (self.file)
                .find_name_of_file(&eval_scope, known::arguments)
                .is_some();
        let mut record = EvalRecord {
            lowering: self,
            context,
            file_declares_arguments,
            entered_from_parameters,
            bindings: Vec::new(),
            operands: SmallVec::new(),
            environments: SmallVec::new(),
            arguments_objects: SmallVec::new(),
        };
        let names_of_file = names_of_file.iter().copied();
        for symbol in bound.ids(eval_scope.symbols).chain(names_of_file) {
            let Some(depth) = find_entry(&depths, bound.symbol_scope(symbol)) else {
                debug_assert!(
                    false,
                    "a binding visible to eval is declared in an enclosing scope"
                );
                continue;
            };
            record.add_symbol(symbol, depth);
        }
        for symbol in bound.ids(eval_scope.constructor_symbols) {
            if let Some(depth) = find_entry(&depths, bound.symbol_scope(symbol)) {
                record.add_symbol(symbol, depth);
            }
        }
        let mut from = ScopeKind::Block;
        for &(scope, depth) in &depths {
            record.add_scope_bindings(scope, depth, from);
            from = bound.scopes[scope.idx()].kind;
        }
        record.bindings.shared_sort_by_key(|binding| binding.depth);
        name_private_functions_by_index(&mut record.bindings);
        (record.bindings, record.operands)
    }
}

impl EvalRecord<'_, '_, '_, '_, '_, '_> {
    fn compute_parameter_depth(&self, parameter: Binding, scope: ScopeId, depth: u32) -> u32 {
        let file = &*self.lowering.file;
        let variables = BindingRef::Slot(scope, ScopeSlot::EvalVariables);
        let is_outside_variables = self.entered_from_parameters.contains(&scope)
            || (file.scopes.placement(variables).is_some()
                && file.bound.is_outside_body_variables(parameter));
        depth + u32::from(is_outside_variables)
    }

    fn add_symbol(&mut self, symbol: SymbolId, depth: u32) {
        let bound = self.lowering.file.bound;
        let declared_as = bound.binding_kind(symbol);
        let depth = match declared_as {
            BindingKind::Let | BindingKind::Const | BindingKind::Class => depth - 1,
            BindingKind::Parameter => {
                let scope = bound.symbol_scope(symbol);
                self.compute_parameter_depth(Binding::Symbol(symbol), scope, depth)
            }
            _ => depth,
        };
        let file = &mut *self.lowering.file;
        let name = file.intern_atom(file.find_spelled_name(symbol));
        let binding = create_binding(compute_binding_kind(declared_as), Some(name), depth);
        match file.scopes.form(symbol) {
            BindingForm::Stored => self.add_stored(binding, BindingRef::Symbol(symbol)),
            BindingForm::Callee { function } => {
                let scope = bound.fns[function.idx()].scope;
                self.add_stored(binding, BindingRef::Slot(scope, ScopeSlot::Callee));
            }
            BindingForm::MappedArgument { unit, index } => {
                self.add_mapped_argument(binding, unit, index);
            }
            BindingForm::Import => self.add_import(binding, symbol, name),
            BindingForm::ContainerMember { .. } | BindingForm::NotAValue => {}
        }
    }

    fn add_mapped_argument(&mut self, binding: EvalBinding, unit: CodeUnit, index: u32) {
        let operand = match find_entry(&self.arguments_objects, unit) {
            Some(operand) => operand,
            None => {
                let arguments = self.lowering.get_arguments_object(unit);
                let operand = self.add_value_operand(arguments);
                self.arguments_objects.push((unit, operand));
                operand
            }
        };
        self.bindings.push(EvalBinding {
            kind: EvalBindingKind::MappedArgument,
            field: Some(index),
            operand: Some(operand),
            ..binding
        });
    }

    fn add_import(&mut self, binding: EvalBinding, symbol: SymbolId, name: StringId) {
        let file = &*self.lowering.file;
        let import = file.inputs.modules.import_binding(file.file, symbol);
        match import {
            ImportBinding::Variable(variable)
                if file.may_be_answered_by_mock(symbol)
                    || file.inputs.modules.has_instances(variable.file) =>
            {
                let value = self.lowering.get_import(symbol);
                self.add_value(binding, value);
            }
            ImportBinding::Variable(variable) => {
                self.add_variable(binding, VariableKey::Symbol(variable));
            }
            ImportBinding::Synthetic(export) if !is_filled_by_loader(file, export) => {
                let value = module::emit_import_binding(self.lowering, import, name);
                self.add_value(binding, value);
            }
            ImportBinding::Synthetic(export) | ImportBinding::CapturedBuiltin { export, .. } => {
                self.add_variable(binding, VariableKey::SyntheticExport(export));
            }
            ImportBinding::BuiltinMember { .. } => {
                self.add_variable(binding, file.imported_copy_key(symbol));
            }
            ImportBinding::Unbound | ImportBinding::Unused | ImportBinding::Local => {}
            _ => {
                let value = module::emit_import_binding(self.lowering, import, name);
                self.add_value(binding, value);
            }
        }
    }

    fn add_scope_bindings(&mut self, scope: ScopeId, depth: u32, from: ScopeKind) {
        if !self.entered_from_parameters.contains(&scope) {
            let binding = create_binding(EvalBindingKind::EvalVariables, None, depth);
            self.add_stored(binding, BindingRef::Slot(scope, ScopeSlot::EvalVariables));
        }
        let binding = create_binding(EvalBindingKind::EvalVariables, None, depth + 2);
        let parameter_variables = BindingRef::Slot(scope, ScopeSlot::ParameterEvalVariables);
        self.add_stored(binding, parameter_variables);
        if self.context.this_scope == Some(scope) {
            self.add_owner_bindings(scope, depth);
        }
        match self.lowering.file.bound.scopes[scope.idx()].kind {
            ScopeKind::With(_) => {
                let binding = create_binding(EvalBindingKind::WithObject, None, depth);
                self.add_stored(binding, BindingRef::Slot(scope, ScopeSlot::WithObject));
            }
            ScopeKind::Class(_) if from == ScopeKind::BaseExpression => {}
            ScopeKind::Class(class) => self.add_class_bindings(class, depth),
            ScopeKind::File => self.add_commonjs_bindings(depth),
            ScopeKind::Module(_)
            | ScopeKind::Fn(_)
            | ScopeKind::Block
            | ScopeKind::Interface(_)
            | ScopeKind::TypeAlias(_)
            | ScopeKind::TypeParams
            | ScopeKind::Enum(_)
            | ScopeKind::TypeParamList(_)
            | ScopeKind::Param(_)
            | ScopeKind::ReturnType(_)
            | ScopeKind::Extends
            | ScopeKind::InferConstraint
            | ScopeKind::StaticMember
            | ScopeKind::ComputedName
            | ScopeKind::BaseExpression
            | ScopeKind::FunctionName(_)
            | ScopeKind::PropertyDeclaration(..)
            | ScopeKind::PropertyType(..)
            | ScopeKind::FieldInitializer(_)
            | ScopeKind::ClassDecorators(_)
            | ScopeKind::ImplicitBlock(_) => {}
        }
    }

    fn add_owner_bindings(&mut self, scope: ScopeId, depth: u32) {
        let flags = self.context.flags;
        let owner = self.lowering.file.bound.code_unit(scope);
        let arguments_depth = self.compute_parameter_depth(Binding::Arguments(owner), scope, depth);
        self.add_arguments_binding(owner, arguments_depth);
        let new_target = BindingRef::Slot(scope, ScopeSlot::NewTarget);
        if self.lowering.file.has_location(new_target) {
            let binding = create_binding(EvalBindingKind::NewTarget, None, depth);
            self.add_stored(binding, new_target);
        }
        let this = BindingRef::Slot(scope, ScopeSlot::This);
        if flags.contains(EvalScopeFlags::IS_IN_DERIVED_CONSTRUCTOR)
            || self.lowering.file.has_location(this)
        {
            let mut binding = create_binding(EvalBindingKind::This, None, depth);
            let class = self.context.class;
            let class = class.filter(|_| flags.contains(EvalScopeFlags::IS_IN_DERIVED_CONSTRUCTOR));
            let parts = class.and_then(|class| self.lowering.get_super_call_parts(class, scope));
            if let Some((constructor, initializer)) = parts {
                binding.function = Some(self.add_value_operand(constructor));
                binding.setter = initializer.map(|function| self.add_value_operand(function));
            }
            self.add_stored(binding, this);
        }
        if flags.contains(EvalScopeFlags::ALLOWS_SUPER_PROPERTY) {
            let binding = create_binding(EvalBindingKind::HomeObject, None, depth);
            let lowering = &mut *self.lowering;
            let home_object = match lowering.get_home_object() {
                (HomeObjectKind::Object, object) => object,
                (HomeObjectKind::ClassPrototype, class_object) => {
                    let key = lowering.file.atom_key(known::prototype);
                    lowering.builder.prop_get(class_object, key, false, false)
                }
            };
            self.add_value(binding, home_object);
        }
    }

    fn add_arguments_binding(&mut self, owner: CodeUnit, depth: u32) {
        let file = &mut *self.lowering.file;
        match file.scopes.arguments_object(owner) {
            ArgumentsObject::Unmapped | ArgumentsObject::Mapped => {
                let name = file.intern_atom(known::arguments);
                let binding = create_binding(EvalBindingKind::Arguments, Some(name), depth);
                let stored = file.code_unit_slot(owner, ScopeSlot::ArgumentsBinding);
                self.add_stored(binding, stored);
            }
            ArgumentsObject::None => {}
        }
    }

    fn add_class_bindings(&mut self, class: ClassId, depth: u32) {
        let (bound, context) = (self.lowering.file.bound, self.context);
        let scope = bound.class_scope[class.idx()];
        let stored_class_object = class_slot(scope, ClassSlot::ClassObject);
        let allows_super_call = context.class == Some(class)
            && context.flags.contains(EvalScopeFlags::ALLOWS_SUPER_CALL);
        let names = || bound.private_names_of_class(class);
        let has_static_name = names().any(|(_, name)| name.side == ClassSide::Static);
        let has_instance_name = names().any(|(_, name)| name.side == ClassSide::Instance);
        if allows_super_call || has_static_name {
            let binding = create_binding(EvalBindingKind::ClassObject, None, depth);
            self.add_stored(binding, stored_class_object);
        }
        let stored_token = class_slot(scope, ClassSlot::ClassToken);
        let token = has_instance_name.then(|| self.add_stored_operand(stored_token));
        let class_object = has_static_name.then(|| self.add_stored_operand(stored_class_object));
        let mut tokens = vec![(ClassSlot::ClassToken, token)];
        for first in class::list_more_private_names(self.lowering.file.hir, class) {
            let slot = ClassSlot::TokenOfMorePrivateNames(first);
            let token = self.add_stored_operand(class_slot(scope, slot));
            tokens.push((slot, Some(token)));
        }
        for (id, name) in names() {
            let file = &mut *self.lowering.file;
            let resolved = file.resolve_private_name(id);
            let text = written_name(file.queries.atom_bytes(name.name));
            let text = file.intern_bytes(text);
            let binding = create_binding(EvalBindingKind::PrivateName, Some(text), depth);
            let binding = match resolved.holder {
                PrivateHolder::Instance { layout, field } => {
                    let slot = self.lowering.file.token_slot(layout);
                    let token = tokens.iter().find(|entry| entry.0 == slot);
                    EvalBinding {
                        layout: Some(layout),
                        field: Some(field),
                        operand: token.and_then(|entry| entry.1),
                        ..binding
                    }
                }
                PrivateHolder::ClassObject => EvalBinding {
                    operand: class_object,
                    ..binding
                },
            };
            self.add_private_name(binding, resolved, scope);
        }
    }

    fn add_private_name(
        &mut self,
        mut binding: EvalBinding,
        resolved: PrivateBinding,
        scope: ScopeId,
    ) {
        let depth = binding.depth;
        let (kind, function, setter) = match resolved.members {
            PrivateMembers::AutoAccessor(member) if resolved.is_decorated => {
                match resolved.holder {
                    PrivateHolder::Instance { layout, .. } => {
                        binding.field = layouts::own_fields(self.lowering.file, layout).brand();
                    }
                    PrivateHolder::ClassObject => {}
                }
                let kind = EvalBindingKind::PrivateAccessorPair;
                let pair = self.add_private_function(kind, scope, Some(member), depth);
                (EvalBindingKind::PrivateAccessor, pair, pair)
            }
            PrivateMembers::Field(member) | PrivateMembers::AutoAccessor(member) => {
                match resolved.holder {
                    PrivateHolder::Instance { .. } => self.bindings.push(binding),
                    PrivateHolder::ClassObject => {
                        self.add_stored(binding, class_slot(scope, ClassSlot::StaticField(member)));
                    }
                }
                return;
            }
            PrivateMembers::Method(member) => {
                let kind = EvalBindingKind::PrivateFunction;
                let function = self.add_private_function(kind, scope, Some(member), depth);
                (EvalBindingKind::PrivateMethod, function, None)
            }
            PrivateMembers::Accessor { getter, setter } => {
                let kind = EvalBindingKind::PrivateFunction;
                let function = self.add_private_function(kind, scope, getter, depth);
                let setter = self.add_private_function(kind, scope, setter, depth);
                (EvalBindingKind::PrivateAccessor, function, setter)
            }
        };
        let position = self.bindings.len() as u32;
        let distance_to = |function: Option<u32>| function.map(|function| position - function);
        self.bindings.push(EvalBinding {
            kind,
            function: distance_to(function),
            setter: distance_to(setter),
            ..binding
        });
    }

    fn add_private_function(
        &mut self,
        kind: EvalBindingKind,
        scope: ScopeId,
        member: Option<MemberId>,
        depth: u32,
    ) -> Option<u32> {
        let stored = class_slot(scope, ClassSlot::PrivateMethod(member?));
        let position = self.bindings.len() as u32;
        self.add_stored(create_binding(kind, None, depth), stored);
        (self.bindings.len() as u32 > position).then_some(position)
    }

    fn add_commonjs_bindings(&mut self, depth: u32) {
        if !self.lowering.file.is_commonjs_module() {
            for variable in commonjs::variables_seen_by_direct_eval(self.lowering.file) {
                let name = self.lowering.file.intern_atom(variable.name());
                let binding = create_binding(EvalBindingKind::Variable, Some(name), depth);
                let key = commonjs::path_variable_key(self.lowering.file, variable);
                self.add_variable(binding, key);
            }
            return;
        }
        if self.context.this_scope.is_none() && !self.file_declares_arguments {
            self.add_arguments_binding(CodeUnit::File, depth);
        }
        let scope = module::file_scope(self.lowering.file);
        let arguments_object = self.lowering.file.scopes.arguments_object(CodeUnit::File);
        for variable in commonjs::undeclared_wrapper_parameters(self.lowering.file.bound) {
            let name = self.lowering.file.intern_atom(variable.name());
            let binding = create_binding(EvalBindingKind::Variable, Some(name), depth);
            match arguments_object {
                ArgumentsObject::Mapped => {
                    let index = commonjs::wrapper_parameter_index(variable);
                    self.add_mapped_argument(binding, CodeUnit::File, index);
                }
                ArgumentsObject::None | ArgumentsObject::Unmapped => {
                    let stored = BindingRef::Slot(scope, ScopeSlot::CommonJs(variable));
                    self.add_stored(binding, stored);
                }
            }
        }
    }

    fn add_value_operand(&mut self, value: ValueId) -> u32 {
        let operand = self.operands.len() as u32;
        self.operands.push(value);
        operand
    }

    fn add_stored_operand(&mut self, stored: BindingRef) -> u32 {
        let value = self.lowering.get_stored(stored);
        self.add_value_operand(value)
    }

    fn add_value(&mut self, binding: EvalBinding, value: ValueId) {
        let operand = Some(self.add_value_operand(value));
        self.bindings.push(EvalBinding { operand, ..binding });
    }

    fn add_variable(&mut self, binding: EvalBinding, key: VariableKey) {
        let variable = Some(self.lowering.file.ensure_variable(key));
        self.bindings.push(EvalBinding {
            variable,
            ..binding
        });
    }

    fn add_stored(&mut self, binding: EvalBinding, stored: BindingRef) {
        let Some(placement) = self.lowering.file.scopes.placement(stored) else {
            return;
        };
        match placement.storage {
            Storage::Variable(key) => self.add_variable(binding, key),
            Storage::Instance { field } => {
                let instance = self.lowering.get_module_instance();
                let operand = self.add_value_operand(instance);
                self.bindings.push(EvalBinding {
                    layout: Some(environments::instance_layout(self.lowering.file)),
                    field: Some(field),
                    operand: Some(operand),
                    ..binding
                });
            }
            Storage::Field { scope, field } if self.lowering.can_reach_environment(scope) => {
                let operand = match find_entry(&self.environments, scope) {
                    Some(operand) => operand,
                    None => {
                        let environment = self.lowering.get_environment(scope);
                        let operand = self.add_value_operand(environment);
                        self.environments.push((scope, operand));
                        operand
                    }
                };
                self.bindings.push(EvalBinding {
                    layout: Some(environments::environment_layout(self.lowering.file, scope)),
                    field: Some(field),
                    operand: Some(operand),
                    ..binding
                });
            }
            Storage::Field { .. } | Storage::Local => {
                let value = self.lowering.get_stored(stored);
                self.add_value(binding, value);
            }
        }
    }
}

fn is_filled_by_loader(file: &FileLowering<'_, '_, '_, '_>, export: SyntheticExportId) -> bool {
    let modules = file.inputs.modules;
    match modules.shape(modules.synthetic_export(export).module) {
        Shape::AsToday | Shape::EsModule => true,
        Shape::Names | Shape::Value => false,
    }
}
