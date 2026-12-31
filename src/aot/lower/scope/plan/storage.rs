use bun_sema::bind::decorator_metadata::has_class_decorators;
use bun_sema::bind::{BindingKind, Decl, ScopeId, SymbolId};
use bun_sema::hir::FnId;
use bun_sema::import_sites::reads_what_wrapper_hands_in;
use bun_sema::util::{SharedSort, find_by_key};
use bun_sort::SortByNumber;

use super::sharing::is_immutable;
use super::{BindingSharing, Context, Placements};
use crate::ir::VariableKey;
use crate::lower::captures::CapturePlan;
use crate::lower::class::{ClassTransform, compute_class_transform};
use crate::lower::scope::analysis::{SlotKey, sort_unique};
use crate::lower::scope::{BindingForm, BindingRef, Placement, Storage};

pub(super) fn place_bindings(
    context: &Context<'_, '_>,
    forms: &[BindingForm],
    sharing: &BindingSharing,
    captures: &CapturePlan,
) -> Placements {
    let bindings = captures.fields.iter().chain(&sharing.fields_for_eval);
    let mut fields_of_others: Vec<BindingRef> = bindings.clone().copied().collect();
    sort_unique(&mut fields_of_others);
    let for_handlers = sharing.fields_for_handlers.iter();
    let has_variable = |binding: &&BindingRef| find_by_key(&sharing.variables, **binding).is_some();
    let bindings = bindings.chain(for_handlers.filter(|binding| !has_variable(binding)));
    let fields = bindings.map(|&binding| (context.storage_scope(binding), binding));
    let mut fields: Vec<(ScopeId, BindingRef)> = fields.collect();
    sort_unique(&mut fields);
    let initial_functions = find_initial_functions(context, &sharing.variables, captures);
    let makes_scope_ahead = context.input.modules.makes_scope_ahead(context.input.file);
    let hoisted = context.walk.hoisted_functions.iter();
    let hoisted = hoisted.filter(|hoisted| makes_scope_ahead && hoisted.0 == context.file_scope);
    let mut made_ahead: Vec<SymbolId> = hoisted.map(|hoisted| hoisted.1).collect();
    made_ahead.sort_numbers();
    let place = |binding: BindingRef| {
        let scope = context.storage_scope(binding);
        let storage = if context.instances.is_some()
            && let Some(field) = find_by_key(&sharing.instance_fields, binding)
        {
            Storage::Instance { field }
        } else if let Some(key) = find_by_key(&sharing.variables, binding) {
            Storage::Variable(key)
        } else if let Ok(position) = fields.binary_search(&(scope, binding)) {
            let first_of_scope = fields.partition_point(|field| field.0 < scope);
            let field = (position - first_of_scope) as u32;
            Storage::Field { scope, field }
        } else {
            Storage::Local
        };
        let starts_as_function = match binding {
            BindingRef::Symbol(symbol) => find_by_key(&initial_functions, symbol).is_some(),
            BindingRef::Slot(..) => false,
        };
        let is_made_ahead = binding.is_listed_in(&made_ahead);
        let is_immutable = is_immutable(context, binding);
        let has_local = match storage {
            Storage::Local => true,
            Storage::Field { .. } if fields_of_others.binary_search(&binding).is_err() => true,
            Storage::Field { .. } | Storage::Variable(_) | Storage::Instance { .. } => {
                is_immutable && !starts_as_function && !is_made_ahead
            }
        };
        Placement {
            storage,
            has_local,
            is_immutable: is_immutable && !has_value_before_initialization(context, binding),
            is_shared: sharing.shared.binary_search(&binding).is_ok(),
        }
    };
    let symbols = (0..).map(SymbolId).zip(forms);
    let symbols = symbols.map(|(symbol, &form)| match form {
        BindingForm::Stored => place(BindingRef::Symbol(symbol)),
        _ => Placement::LOCAL,
    });
    let symbols: Vec<Placement> = symbols.collect();
    let captured = sharing.captured.iter().map(|captured| captured.binding);
    let variables = sharing.variables.iter().map(|variable| variable.0);
    let slots = captured.chain(variables);
    let slots = slots.filter_map(|binding| match binding {
        BindingRef::Symbol(_) => None,
        BindingRef::Slot(scope, slot) => Some(((scope, slot), place(binding))),
    });
    let mut slots: Vec<(SlotKey, Placement)> = slots.collect();
    slots.shared_sort_unstable_by_key(|slot| slot.0);
    Placements {
        symbols,
        slots,
        fields,
        initial_functions,
    }
}

/// The engine takes the first value of an immutable variable for its last.
fn has_value_before_initialization(context: &Context<'_, '_>, binding: BindingRef) -> bool {
    let (hir, bound) = (context.input.hir, context.input.bound);
    let BindingRef::Symbol(symbol) = binding else {
        return false;
    };
    match bound.initializing_declaration(symbol) {
        Some(declaration @ Decl::Class(class)) => {
            bound.declared_symbol(declaration) == symbol
                && has_class_decorators(hir, class)
                && compute_class_transform(hir, bound, class) == ClassTransform::Legacy
        }
        Some(_) => {
            context.walk.wrapper.has_parameters() && reads_what_wrapper_hands_in(hir, bound, symbol)
        }
        None => false,
    }
}

pub(super) fn find_initial_functions(
    context: &Context<'_, '_>,
    variables: &[(BindingRef, VariableKey)],
    captures: &CapturePlan,
) -> Vec<(SymbolId, FnId)> {
    let walk = context.walk;
    let mut functions = Vec::new();
    if context.input.modules.may_be_reevaluated(context.input.file) {
        return functions;
    }
    for &(scope, symbol, function) in &walk.hoisted_functions {
        let walked = walk.function_of_fn[function.idx()];
        if context.is_top_of_module_body(scope)
            && context.input.bound.binding_kind(symbol) != BindingKind::Parameter
            && find_by_key(variables, BindingRef::Symbol(symbol)).is_some()
            && walked.is_some_and(|walked| captures.captures[walked.index()].is_empty())
        {
            functions.push((symbol, function));
        }
    }
    functions.sort_numbers();
    functions
}
