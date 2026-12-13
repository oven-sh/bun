// Copyright (c) Meta Platforms, Inc. and affiliates.
//
// This source code is licensed under the MIT license found in the
// LICENSE file in the root directory of this source tree.

//! Validates hooks usage rules.
//!
//! Port of ValidateHooksUsage.ts.
//! Ensures hooks are called unconditionally, not passed as values,
//! and not called dynamically. Also validates that hooks are not
//! called inside function expressions.

use crate::collections::IndexMap;
use crate::diagnostics::{
    CompilerDiagnostic, CompilerError, CompilerErrorDetail, ErrorCategory, SourceLocation,
};
use crate::hir::dominator::{BlockSet, compute_unconditional_blocks};
use crate::hir::environment::{Environment, is_hook_name};
use crate::hir::object_shape::HookKind;
use crate::hir::visitors::terminal_operands;
use crate::hir::{
    BlockId, FunctionId, HirFunction, Identifier, IdentifierId, InstructionValue, Place,
    PropertyLiteral, Type, visitors,
};

/// Value classification for hook validation.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Kind {
    Error,
    KnownHook,
    PotentialHook,
    Global,
    Local,
}

/// By identifier.
struct ValueKinds(Vec<Option<Kind>>);

impl ValueKinds {
    #[inline]
    fn get(&self, id: IdentifierId) -> Option<Kind> {
        self.0[id.0 as usize]
    }

    #[inline]
    fn insert(&mut self, id: IdentifierId, kind: Kind) {
        self.0[id.0 as usize] = Some(kind);
    }
}

fn join_kinds(a: Kind, b: Kind) -> Kind {
    if a == Kind::Error || b == Kind::Error {
        Kind::Error
    } else if a == Kind::KnownHook || b == Kind::KnownHook {
        Kind::KnownHook
    } else if a == Kind::PotentialHook || b == Kind::PotentialHook {
        Kind::PotentialHook
    } else if a == Kind::Global || b == Kind::Global {
        Kind::Global
    } else {
        Kind::Local
    }
}

fn get_kind_for_place(place: &Place, value_kinds: &ValueKinds, identifiers: &[Identifier]) -> Kind {
    let known_kind = value_kinds.get(place.identifier);
    let ident = &identifiers[place.identifier.0 as usize];
    if let Some(ref name) = ident.name {
        if is_hook_name(name.value()) {
            return join_kinds(known_kind.unwrap_or(Kind::Local), Kind::PotentialHook);
        }
    }
    known_kind.unwrap_or(Kind::Local)
}

fn ident_is_hook_name(identifier_id: IdentifierId, identifiers: &[Identifier]) -> bool {
    let ident = &identifiers[identifier_id.0 as usize];
    if let Some(ref name) = ident.name {
        is_hook_name(name.value())
    } else {
        false
    }
}

fn get_hook_kind_for_id<'a>(
    identifier_id: IdentifierId,
    identifiers: &[Identifier],
    types: &[Type],
    env: &'a Environment,
) -> Result<Option<&'a HookKind>, CompilerDiagnostic> {
    let identifier = &identifiers[identifier_id.0 as usize];
    let ty = &types[identifier.type_.0 as usize];
    env.get_hook_kind_for_type(ty)
}

fn visit_place(
    place: &Place,
    value_kinds: &ValueKinds,
    errors_by_loc: &mut IndexMap<SourceLocation, CompilerErrorDetail>,
    env: &mut Environment,
) -> Result<(), CompilerError> {
    let kind = value_kinds.get(place.identifier);
    if kind == Some(Kind::KnownHook) {
        record_invalid_hook_usage_error(place, errors_by_loc, env)?;
    }
    Ok(())
}

#[cold]
#[inline(never)]
fn record_conditional_hook_error(
    place: &Place,
    value_kinds: &mut ValueKinds,
    errors_by_loc: &mut IndexMap<SourceLocation, CompilerErrorDetail>,
    env: &mut Environment,
) -> Result<(), CompilerError> {
    value_kinds.insert(place.identifier, Kind::Error);
    let reason = "Hooks must always be called in a consistent order, and may not be called conditionally. See the Rules of Hooks (https://react.dev/warnings/invalid-hook-call-warning)".to_string();
    if let Some(loc) = place.loc {
        let previous = errors_by_loc.get(&loc);
        if previous.is_none() || previous.unwrap().reason != reason {
            errors_by_loc.insert(
                loc,
                CompilerErrorDetail {
                    category: ErrorCategory::Hooks,
                    reason,
                    description: None,
                    loc: Some(loc),
                    suggestions: None,
                },
            );
        }
    } else {
        env.record_error(CompilerErrorDetail {
            category: ErrorCategory::Hooks,
            reason,
            description: None,
            loc: None,
            suggestions: None,
        })?;
    }
    Ok(())
}

#[cold]
#[inline(never)]
fn record_invalid_hook_usage_error(
    place: &Place,
    errors_by_loc: &mut IndexMap<SourceLocation, CompilerErrorDetail>,
    env: &mut Environment,
) -> Result<(), CompilerError> {
    let reason = "Hooks may not be referenced as normal values, they must be called. See https://react.dev/reference/rules/react-calls-components-and-hooks#never-pass-around-hooks-as-regular-values".to_string();
    if let Some(loc) = place.loc {
        if !errors_by_loc.contains_key(&loc) {
            errors_by_loc.insert(
                loc,
                CompilerErrorDetail {
                    category: ErrorCategory::Hooks,
                    reason,
                    description: None,
                    loc: Some(loc),
                    suggestions: None,
                },
            );
        }
    } else {
        env.record_error(CompilerErrorDetail {
            category: ErrorCategory::Hooks,
            reason,
            description: None,
            loc: None,
            suggestions: None,
        })?;
    }
    Ok(())
}

#[cold]
#[inline(never)]
fn record_dynamic_hook_usage_error(
    place: &Place,
    errors_by_loc: &mut IndexMap<SourceLocation, CompilerErrorDetail>,
    env: &mut Environment,
) -> Result<(), CompilerError> {
    let reason = "Hooks must be the same function on every render, but this value may change over time to a different function. See https://react.dev/reference/rules/react-calls-components-and-hooks#dont-dynamically-use-hooks".to_string();
    if let Some(loc) = place.loc {
        if !errors_by_loc.contains_key(&loc) {
            errors_by_loc.insert(
                loc,
                CompilerErrorDetail {
                    category: ErrorCategory::Hooks,
                    reason,
                    description: None,
                    loc: Some(loc),
                    suggestions: None,
                },
            );
        }
    } else {
        env.record_error(CompilerErrorDetail {
            category: ErrorCategory::Hooks,
            reason,
            description: None,
            loc: None,
            suggestions: None,
        })?;
    }
    Ok(())
}

/// The unconditional blocks of a function, computed for the first block asked for that is not the entry,
/// which is always one of them.
pub(crate) struct UnconditionalBlocks<'a> {
    func: &'a HirFunction,
    next_block_id: u32,
    blocks: Option<BlockSet>,
}

impl<'a> UnconditionalBlocks<'a> {
    pub(crate) fn new(func: &'a HirFunction, next_block_id: u32) -> Self {
        debug_assert!(
            compute_unconditional_blocks(func, next_block_id)
                .is_ok_and(|blocks| blocks.contains(&func.body.entry))
        );
        UnconditionalBlocks {
            func,
            next_block_id,
            blocks: None,
        }
    }

    pub(crate) fn contains(&mut self, id: BlockId) -> Result<bool, CompilerDiagnostic> {
        if id == self.func.body.entry {
            return Ok(true);
        }
        let blocks = match &self.blocks {
            Some(blocks) => blocks,
            None => {
                (self.blocks).insert(compute_unconditional_blocks(self.func, self.next_block_id)?)
            }
        };
        Ok(blocks.contains(&id))
    }
}

/// Validates hooks usage rules for a function.
pub(crate) fn validate_hooks_usage(
    func: &HirFunction,
    env: &mut Environment,
) -> Result<(), crate::diagnostics::CompilerDiagnostic> {
    let mut unconditional_blocks = UnconditionalBlocks::new(func, env.next_block_id().0);
    let mut errors_by_loc: IndexMap<SourceLocation, CompilerErrorDetail> = IndexMap::new();
    let mut value_kinds = ValueKinds(vec![None; env.identifiers.len()]);

    // Process params
    for param in &func.params {
        let place = param.place();
        let kind = get_kind_for_place(place, &value_kinds, &env.identifiers);
        value_kinds.insert(place.identifier, kind);
    }

    // Process blocks
    for (_block_id, block) in &func.body.blocks {
        // Process phis
        for phi in &block.phis {
            let mut kind = if ident_is_hook_name(phi.place.identifier, &env.identifiers) {
                Kind::PotentialHook
            } else {
                Kind::Local
            };
            for (_, operand) in &phi.operands {
                if let Some(operand_kind) = value_kinds.get(operand.identifier) {
                    kind = join_kinds(kind, operand_kind);
                }
            }
            value_kinds.insert(phi.place.identifier, kind);
        }

        // Process instructions
        for &instr_id in &block.instructions {
            let instr = &func.instructions[instr_id.0 as usize];
            let lvalue_id = instr.lvalue.identifier;

            match &instr.value {
                InstructionValue::LoadGlobal { .. } => {
                    if get_hook_kind_for_id(lvalue_id, &env.identifiers, &env.types, env)?.is_some()
                    {
                        value_kinds.insert(lvalue_id, Kind::KnownHook);
                    } else {
                        value_kinds.insert(lvalue_id, Kind::Global);
                    }
                }
                InstructionValue::LoadContext { place, .. }
                | InstructionValue::LoadLocal { place, .. } => {
                    visit_place(place, &value_kinds, &mut errors_by_loc, env)?;
                    let kind = get_kind_for_place(place, &value_kinds, &env.identifiers);
                    value_kinds.insert(lvalue_id, kind);
                }
                InstructionValue::StoreLocal { lvalue, value, .. }
                | InstructionValue::StoreContext { lvalue, value, .. } => {
                    visit_place(value, &value_kinds, &mut errors_by_loc, env)?;
                    let kind = join_kinds(
                        get_kind_for_place(value, &value_kinds, &env.identifiers),
                        get_kind_for_place(&lvalue.place, &value_kinds, &env.identifiers),
                    );
                    value_kinds.insert(lvalue.place.identifier, kind);
                    value_kinds.insert(lvalue_id, kind);
                }
                InstructionValue::ComputedLoad { object, .. } => {
                    visit_place(object, &value_kinds, &mut errors_by_loc, env)?;
                    let kind = get_kind_for_place(object, &value_kinds, &env.identifiers);
                    let lvalue_kind =
                        get_kind_for_place(&instr.lvalue, &value_kinds, &env.identifiers);
                    value_kinds.insert(lvalue_id, join_kinds(lvalue_kind, kind));
                }
                InstructionValue::PropertyLoad {
                    object, property, ..
                } => {
                    let object_kind = get_kind_for_place(object, &value_kinds, &env.identifiers);
                    let is_hook_property = match property {
                        PropertyLiteral::String(s) => is_hook_name(s),
                        PropertyLiteral::Number(_) => false,
                    };
                    let kind = match object_kind {
                        Kind::Error => Kind::Error,
                        Kind::KnownHook => {
                            if is_hook_property {
                                Kind::KnownHook
                            } else {
                                Kind::Local
                            }
                        }
                        Kind::PotentialHook => Kind::PotentialHook,
                        Kind::Global => {
                            if is_hook_property {
                                Kind::KnownHook
                            } else {
                                Kind::Global
                            }
                        }
                        Kind::Local => {
                            if is_hook_property {
                                Kind::PotentialHook
                            } else {
                                Kind::Local
                            }
                        }
                    };
                    value_kinds.insert(lvalue_id, kind);
                }
                InstructionValue::CallExpression { callee, args, .. } => {
                    let ty = &env.types[env.identifiers[lvalue_id.0 as usize].type_.0 as usize];
                    // Not in upstream: a module that `require("x")` returned is a global, and a hook read off it is a hook.
                    if crate::hir::is_bun_module_type(ty) {
                        value_kinds.insert(lvalue_id, Kind::Global);
                    }
                    let callee_kind = get_kind_for_place(callee, &value_kinds, &env.identifiers);
                    let is_hook_callee =
                        callee_kind == Kind::KnownHook || callee_kind == Kind::PotentialHook;
                    if is_hook_callee && !unconditional_blocks.contains(block.id)? {
                        record_conditional_hook_error(
                            callee,
                            &mut value_kinds,
                            &mut errors_by_loc,
                            env,
                        )?;
                    } else if callee_kind == Kind::PotentialHook {
                        record_dynamic_hook_usage_error(callee, &mut errors_by_loc, env)?;
                    }
                    // Visit all operands except callee
                    for arg in args {
                        let place = arg.place();
                        visit_place(place, &value_kinds, &mut errors_by_loc, env)?;
                    }
                }
                InstructionValue::MethodCall {
                    receiver,
                    property,
                    args,
                    ..
                } => {
                    let callee_kind = get_kind_for_place(property, &value_kinds, &env.identifiers);
                    let is_hook_callee =
                        callee_kind == Kind::KnownHook || callee_kind == Kind::PotentialHook;
                    if is_hook_callee && !unconditional_blocks.contains(block.id)? {
                        record_conditional_hook_error(
                            property,
                            &mut value_kinds,
                            &mut errors_by_loc,
                            env,
                        )?;
                    } else if callee_kind == Kind::PotentialHook {
                        record_dynamic_hook_usage_error(property, &mut errors_by_loc, env)?;
                    }
                    // Visit receiver and args (not property)
                    visit_place(receiver, &value_kinds, &mut errors_by_loc, env)?;
                    for arg in args {
                        let place = arg.place();
                        visit_place(place, &value_kinds, &mut errors_by_loc, env)?;
                    }
                }
                InstructionValue::Destructure { value, .. } => {
                    visit_place(value, &value_kinds, &mut errors_by_loc, env)?;
                    let object_kind = get_kind_for_place(value, &value_kinds, &env.identifiers);
                    // Process instr.lvalue and all pattern operands (matching TS eachInstructionLValue)
                    let mut set_kind = |place: &Place| {
                        let is_hook_property =
                            ident_is_hook_name(place.identifier, &env.identifiers);
                        let kind = match object_kind {
                            Kind::Error => Kind::Error,
                            Kind::KnownHook => Kind::KnownHook,
                            Kind::PotentialHook => Kind::PotentialHook,
                            Kind::Global => {
                                if is_hook_property {
                                    Kind::KnownHook
                                } else {
                                    Kind::Global
                                }
                            }
                            Kind::Local => {
                                if is_hook_property {
                                    Kind::PotentialHook
                                } else {
                                    Kind::Local
                                }
                            }
                        };
                        value_kinds.insert(place.identifier, kind);
                    };
                    set_kind(&instr.lvalue);
                    visitors::value_lvalues(&instr.value).for_each(set_kind);
                }
                InstructionValue::ObjectMethod { lowered_func, .. }
                | InstructionValue::FunctionExpression { lowered_func, .. } => {
                    let mut errors = Vec::new();
                    visit_function_expression(env, lowered_func.func, &mut errors);
                    for error in errors {
                        env.record_error(error)?;
                    }
                }
                _ => {
                    // For all other instructions: visit operands, set lvalue kinds
                    // Matches TS which uses eachInstructionOperand + eachInstructionLValue
                    visit_all_operands(&instr.value, &value_kinds, &mut errors_by_loc, env)?;
                    // Set kind for instr.lvalue
                    let kind = get_kind_for_place(&instr.lvalue, &value_kinds, &env.identifiers);
                    value_kinds.insert(lvalue_id, kind);
                    // Also set kind for value-level lvalues (e.g. DeclareLocal, PrefixUpdate, PostfixUpdate)
                    for lv in visitors::value_lvalues(&instr.value) {
                        let lv_kind = get_kind_for_place(lv, &value_kinds, &env.identifiers);
                        value_kinds.insert(lv.identifier, lv_kind);
                    }
                }
            }
        }

        // Visit terminal operands
        for place in terminal_operands(&block.terminal) {
            visit_place(place, &value_kinds, &mut errors_by_loc, env)?;
        }
    }

    // Record all accumulated errors (in insertion order, matching TS Map iteration)
    for (_, error_detail) in errors_by_loc {
        env.record_error(error_detail)?;
    }
    Ok(())
}

/// Visit a function expression to check for hook calls inside it.
/// Processes instructions in order, visiting nested functions immediately
/// (before processing subsequent calls) to match TS error ordering.
fn visit_function_expression(
    env: &Environment,
    func_id: FunctionId,
    errors: &mut Vec<CompilerErrorDetail>,
) {
    if !env.has_stack() {
        return;
    }
    let func = &env.functions[func_id.0 as usize];
    for (_block_id, block) in &func.body.blocks {
        for &instr_id in &block.instructions {
            let instr = &func.instructions[instr_id.0 as usize];
            match &instr.value {
                InstructionValue::ObjectMethod { lowered_func, .. }
                | InstructionValue::FunctionExpression { lowered_func, .. } => {
                    visit_function_expression(env, lowered_func.func, errors);
                }
                InstructionValue::CallExpression { callee, .. }
                | InstructionValue::MethodCall {
                    property: callee, ..
                } => {
                    if let Ok(Some(hook_kind)) = env.get_hook_kind_for_id(callee.identifier) {
                        errors.push(hook_in_function_expression_error(hook_kind, callee.loc));
                    }
                }
                _ => {}
            }
        }
    }
}

#[cold]
#[inline(never)]
fn hook_in_function_expression_error(
    hook_kind: &HookKind,
    loc: Option<SourceLocation>,
) -> CompilerErrorDetail {
    let description = format!(
        "Cannot call {} within a function expression",
        if *hook_kind == HookKind::Custom {
            "hook"
        } else {
            hook_kind_display(hook_kind)
        }
    );
    CompilerErrorDetail {
        category: ErrorCategory::Hooks,
        reason: "Hooks must be called at the top level in the body of a function component or custom hook, and may not be called within function expressions. See the Rules of Hooks (https://react.dev/warnings/invalid-hook-call-warning)".to_string(),
        description: Some(description),
        loc,
        suggestions: None,
    }
}

fn hook_kind_display(kind: &HookKind) -> &'static str {
    match kind {
        HookKind::UseContext => "useContext",
        HookKind::UseState => "useState",
        HookKind::UseActionState => "useActionState",
        HookKind::UseReducer => "useReducer",
        HookKind::UseRef => "useRef",
        HookKind::UseEffect => "useEffect",
        HookKind::UseLayoutEffect => "useLayoutEffect",
        HookKind::UseInsertionEffect => "useInsertionEffect",
        HookKind::UseMemo => "useMemo",
        HookKind::UseCallback => "useCallback",
        HookKind::UseTransition => "useTransition",
        HookKind::UseImperativeHandle => "useImperativeHandle",
        HookKind::UseEffectEvent => "useEffectEvent",
        HookKind::UseOptimistic => "useOptimistic",
        HookKind::Custom => "hook",
    }
}

/// Visit all operands of an instruction value that is not a function (generic fallback).
fn visit_all_operands(
    value: &InstructionValue,
    value_kinds: &ValueKinds,
    errors_by_loc: &mut IndexMap<SourceLocation, CompilerErrorDetail>,
    env: &mut Environment,
) -> Result<(), CompilerError> {
    for place in visitors::operands(value, &[]) {
        visit_place(place, value_kinds, errors_by_loc, env)?;
    }
    Ok(())
}
