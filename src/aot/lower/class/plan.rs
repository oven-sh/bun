use bun_sema::atom::known;
use bun_sema::bind::{Bound, ClassOwner, PrivateMembers, PrivateName};
use bun_sema::fold::{TreeNode, push_children};
use bun_sema::hir::{
    self, ClassId, ClassSide, ExprId, ExprKind, Flags, FnBody, FnId, FnKind, MemberId, MemberKind,
    ModifierId, PropKey, Span,
};
use bun_sema::program::CompiledModule;
use smallvec::{SmallVec, smallvec};

use super::constructor::find_initial_fields;
use super::{
    ClassElement, ClassPlan, ClassText, ClassTransform, FieldSemantics, FieldValue,
    FieldsInConstructor, InitializerCall, InjectionPoint, KeyThatHoldsDecorators,
    PrintedConstructor, PrintedForEachObject,
};
use crate::ir::ClassSlot;
use crate::lower::decorators::{self, InitializerLists};

pub(in crate::lower) fn runtime_members(
    hir: &hir::File<'_>,
    class: ClassId,
) -> impl Iterator<Item = MemberId> {
    let members = hir[class].members.iter();
    members.filter(move |&member| hir::has_runtime_member(hir, member))
}

pub(in crate::lower) fn decorators_of<'h>(
    hir: &'h hir::File<'_>,
    modifiers: Span<ModifierId>,
) -> impl Iterator<Item = ExprId> + 'h {
    modifiers
        .iter()
        .filter_map(move |modifier| match hir[modifier].kind {
            hir::ModifierKind::Decorator(expression) => Some(expression),
            hir::ModifierKind::Keyword(_) => None,
        })
}

pub(in crate::lower) fn has_decorators(hir: &hir::File<'_>, modifiers: Span<ModifierId>) -> bool {
    decorators_of(hir, modifiers).next().is_some()
}

/// The slot is undefined until the decorators have run, and what they run may read it.
pub(in crate::lower) fn is_filled_by_decorators(hir: &hir::File<'_>, slot: ClassSlot) -> bool {
    matches!(slot, ClassSlot::PrivateMethod(member) if has_decorators(hir, hir[member].modifiers))
}

pub(in crate::lower) fn is_declaration_only(hir: &hir::File<'_>, member: MemberId) -> bool {
    let node = hir[member];
    let is_legacy = hir.has_typescript_semantics() && hir.legacy_decorators;
    let is_private = matches!(node.key, PropKey::Private(_));
    node.flags.intersects(Flags::AMBIENT | Flags::ABSTRACT)
        && (is_legacy || is_private || !hir::has_runtime_member(hir, member))
}

pub(in crate::lower) fn is_auto_accessor(hir: &hir::File<'_>, member: MemberId) -> bool {
    let node = hir[member];
    node.kind == MemberKind::Property && node.flags.contains(Flags::ACCESSOR)
}

pub(in crate::lower) fn is_derived_class(hir: &hir::File<'_>, class: ClassId) -> bool {
    hir[class].extends.is_some()
}

pub(in crate::lower) fn has_private_static_storage(hir: &hir::File<'_>, member: MemberId) -> bool {
    let node = hir[member];
    node.kind == MemberKind::Property
        && node.flags.contains(Flags::STATIC)
        && !is_declaration_only(hir, member)
        && (node.flags.contains(Flags::ACCESSOR)
            || matches!(hir.runtime_member_key(member), PropKey::Private(_)))
}

pub(in crate::lower) fn brand_is_of_methods(
    hir: &hir::File<'_>,
    bound: &Bound<'_>,
    class: ClassId,
) -> bool {
    let has_private_method = bound.runtime.is_computed()
        && bound.private_names_of_class(class).any(|(_, name)| {
            name.side == ClassSide::Instance && !matches!(name.members, PrivateMembers::Field(_))
        });
    has_private_method
        || runtime_members(hir, class).any(|member| {
            let node = hir[member];
            is_auto_accessor(hir, member)
                && !node.flags.contains(Flags::STATIC)
                && !is_declaration_only(hir, member)
        })
}

pub(in crate::lower) fn has_instance_brand(
    hir: &hir::File<'_>,
    bound: &Bound<'_>,
    class: ClassId,
) -> bool {
    let has_private_name = bound.runtime.is_computed()
        && bound
            .private_names_of_class(class)
            .any(|(_, name)| name.side == ClassSide::Instance);
    has_private_name
        || runtime_members(hir, class).any(|member| {
            let node = hir[member];
            is_auto_accessor(hir, member)
                && !node.flags.contains(Flags::STATIC)
                && !is_declaration_only(hir, member)
        })
}

pub(in crate::lower) fn is_decorated_private_name(
    hir: &hir::File<'_>,
    transform: ClassTransform,
    name: &PrivateName,
) -> bool {
    let is_decorated = |member: MemberId| has_decorators(hir, hir[member].modifiers);
    match transform {
        ClassTransform::None | ClassTransform::Legacy => false,
        ClassTransform::Standard => match name.members {
            PrivateMembers::Field(member)
            | PrivateMembers::Method(member)
            | PrivateMembers::AutoAccessor(member) => is_decorated(member),
            PrivateMembers::Accessor { getter, setter } => {
                getter.into_iter().chain(setter).any(is_decorated)
            }
        },
    }
}

fn has_decorated_private_name(
    hir: &hir::File<'_>,
    bound: &Bound<'_>,
    transform: ClassTransform,
    member: MemberId,
) -> bool {
    let name = bound.private_name_of_member(member);
    name.is_some_and(|name| is_decorated_private_name(hir, transform, bound.private_name(name)))
}

fn compute_class_transform(
    hir: &hir::File<'_>,
    bound: &Bound<'_>,
    class: ClassId,
) -> ClassTransform {
    if hir.has_typescript_semantics() && hir.legacy_decorators {
        return match bound.class_owner[class.idx()] {
            ClassOwner::Stmt(_) if decorators::has_legacy_decorators(hir, class) => {
                ClassTransform::Legacy
            }
            ClassOwner::Stmt(_) | ClassOwner::Expr(_) => ClassTransform::None,
        };
    }
    let is_standard = has_decorators(hir, hir[class].modifiers)
        || runtime_members(hir, class).any(|member| has_decorators(hir, hir[member].modifiers));
    if is_standard {
        ClassTransform::Standard
    } else {
        ClassTransform::None
    }
}

fn has_computed_field_key(hir: &hir::File<'_>, member: MemberId) -> bool {
    let node = hir[member];
    node.kind == MemberKind::Property
        && !is_declaration_only(hir, member)
        && matches!(hir.runtime_member_key(member), PropKey::Computed(_))
}

/// Follows `has_only_plain_fields` of the transpiler.
fn has_only_plain_fields(hir: &hir::File<'_>, class: ClassId, transform: ClassTransform) -> bool {
    transform != ClassTransform::Standard
        && !runtime_members(hir, class).any(|member| {
            (is_auto_accessor(hir, member) && !is_declaration_only(hir, member))
                || (has_computed_field_key(hir, member)
                    && !hir[member].flags.contains(Flags::STATIC))
        })
}

/// Follows `may_override_well_known_symbol` of the transpiler.
fn may_override_well_known_symbol(hir: &hir::File<'_>, class: ClassId) -> bool {
    is_derived_class(hir, class)
        && runtime_members(hir, class).any(|member| {
            let PropKey::Computed(key) = hir.runtime_member_key(member) else {
                return false;
            };
            let target =
                (hir.member_key(hir.skip_type_assertions(key))).map(|(target, _)| hir[target].kind);
            matches!(target, Some(ExprKind::Ident(known::Symbol)))
                && hir[member].init.is_some()
                && !hir[member].flags.contains(Flags::STATIC)
        })
}

fn find_injection_point(hir: &hir::File<'_>, class: ClassId, constructor: FnId) -> InjectionPoint {
    if !is_derived_class(hir, class) {
        return InjectionPoint::Start;
    }
    let FnBody::Block(statements) = hir[constructor].body else {
        return InjectionPoint::Start;
    };
    let top_level = hir::find_super_call_statement(hir, constructor);
    let in_front = hir.ids(statements);
    let in_front = in_front.take_while(|&it| top_level.is_none_or(|found| found.0 != it));
    let mut stack: Vec<TreeNode> = in_front.map(TreeNode::Stmt).collect();
    while let Some(node) = stack.pop() {
        match node {
            TreeNode::Function(function) if hir[function].kind != FnKind::Arrow => continue,
            TreeNode::Expr(expression) => {
                if let ExprKind::Call(call) = hir[expression].kind
                    && matches!(hir[hir[call].callee].kind, ExprKind::Super)
                {
                    return InjectionPoint::AfterEachSuperCall;
                }
            }
            _ => {}
        }
        push_children(hir, node, &mut stack);
    }
    match top_level {
        Some((_, call)) => InjectionPoint::AfterSuperCall(call),
        None => InjectionPoint::Start,
    }
}

fn create_field_element(hir: &hir::File<'_>, member: MemberId, value: FieldValue) -> ClassElement {
    if is_auto_accessor(hir, member) {
        ClassElement::AccessorStorage { member, value }
    } else {
        ClassElement::Field { member, value }
    }
}

/// Follows `analyze_property` of the transpiler.
fn plan_field(
    hir: &hir::File<'_>,
    lists: &InitializerLists,
    member: MemberId,
    may_have_static_setters: bool,
    plan: &mut ClassPlan,
) {
    let (node, key) = (hir[member], hir.runtime_member_key(member));
    let initializers = lists.get(&member).copied();
    let value = match initializers {
        Some(initializers) => FieldValue::Decorated {
            initializers: initializers.value,
        },
        None if node.init.is_some() => FieldValue::Initializer,
        None => FieldValue::Undefined,
    };

    let is_static = node.flags.contains(Flags::STATIC);
    let is_accessor = is_auto_accessor(hir, member);
    let has_private_storage = is_accessor || matches!(key, PropKey::Private(_));
    let semantics = match is_static {
        true if value == FieldValue::Undefined => plan.static_field_semantics,
        true => FieldSemantics::Define,
        false => plan.field_semantics,
    };
    let is_asked_to_assign = semantics == FieldSemantics::Assign
        || (plan.transform == ClassTransform::Legacy
            && !has_private_storage
            && has_decorators(hir, node.modifiers));
    let is_read_only = key == PropKey::Name(known::name) || key == PropKey::Name(known::length);
    let is_assigned = is_asked_to_assign
        && match is_static {
            true if has_private_storage => false,
            true => value == FieldValue::Undefined || (may_have_static_setters && !is_read_only),
            false => !is_accessor || initializers.is_none(),
        };

    plan.initializes_outer_name_early |= plan.transform == ClassTransform::Legacy
        && is_static
        && node.init.is_some()
        && has_decorators(hir, node.modifiers);
    if is_assigned && has_private_storage {
        let storage = create_field_element(hir, member, FieldValue::Undefined);
        plan.this_binding_elements.push(storage);
    }
    let elements = match is_static {
        true => &mut plan.static_elements,
        false => &mut plan.instance_elements,
    };
    if !is_assigned {
        elements.push(create_field_element(hir, member, value));
    } else if value != FieldValue::Undefined {
        elements.push(ClassElement::AssignedField { member, value });
    }
    if let Some(initializers) = initializers {
        elements.push(ClassElement::RunInitializers {
            initializers: initializers.extra,
        });
    }
}

/// Follows `may_read_later_static_member` of the transpiler.
fn may_read_later_static_member(hir: &hir::File<'_>, class: ClassId) -> bool {
    let is_static_field = |member: MemberId, is_decorated: bool| {
        hir[member].kind == MemberKind::Property
            && hir[member].flags.contains(Flags::STATIC)
            && has_decorators(hir, hir[member].modifiers) == is_decorated
    };
    let may_read = |value: ExprId| {
        !matches!(
            hir[hir.skip_type_assertions(value)].kind,
            ExprKind::Null
                | ExprKind::True
                | ExprKind::False
                | ExprKind::Number(_)
                | ExprKind::String(_)
                | ExprKind::BigInt(_)
                | ExprKind::Fn(_)
        )
    };
    let mut rest = runtime_members(hir, class);
    rest.any(|it| is_static_field(it, true) && hir[it].init.some().is_some_and(may_read))
        && rest.any(|it| hir[it].kind == MemberKind::StaticBlock || is_static_field(it, false))
}

fn plan_elements(
    hir: &hir::File<'_>,
    bound: &Bound<'_>,
    class: ClassId,
    lists: &InitializerLists,
    plan: &mut ClassPlan,
) {
    if has_instance_brand(hir, bound, class) {
        plan.instance_elements.push(ClassElement::Brand);
    }
    let defines_fields = plan.field_semantics == FieldSemantics::Define;
    let method_initializers = (plan.instance_method_initializers)
        .map(|initializers| ClassElement::RunInitializers { initializers });
    if defines_fields {
        plan.instance_elements.extend(method_initializers);
        let parameters = plan.parameter_properties.iter().copied();
        plan.instance_elements
            .extend(parameters.map(ClassElement::ParameterPropertyField));
    }
    let has_setters = hir::may_have_static_setters(hir, class);
    let defers_static_fields =
        plan.transform == ClassTransform::Legacy && may_read_later_static_member(hir, class);
    let mut deferred = Vec::new();
    for member in runtime_members(hir, class) {
        match hir[member].kind {
            MemberKind::StaticBlock => plan.static_elements.push(ClassElement::StaticBlock(member)),
            MemberKind::Property if is_declaration_only(hir, member) => {}
            MemberKind::Property
                if defers_static_fields
                    && hir[member].flags.contains(Flags::STATIC)
                    && has_decorators(hir, hir[member].modifiers) =>
            {
                let start = plan.static_elements.len();
                plan_field(hir, lists, member, true, plan);
                if let Some(ClassElement::AssignedField { .. }) = plan.static_elements.get(start) {
                    deferred.extend(plan.static_elements.pop());
                }
            }
            MemberKind::Property => plan_field(hir, lists, member, has_setters, plan),
            MemberKind::Method
            | MemberKind::Getter
            | MemberKind::Setter
            | MemberKind::Constructor
            | MemberKind::CallSignature
            | MemberKind::ConstructSignature
            | MemberKind::IndexSignature => {}
        }
    }
    plan.static_elements.append(&mut deferred);
    if !defines_fields {
        plan.this_binding_elements.extend(method_initializers);
    }
    if plan.transform == ClassTransform::Legacy {
        let elements = &mut plan.instance_elements;
        let assigned: Vec<_> = elements
            .extract_if(.., |it| matches!(it, ClassElement::AssignedField { .. }))
            .collect();
        elements.extend(assigned);
    }
}

fn plan_initializer_call(plan: &mut ClassPlan) {
    let has_defined_field = plan.instance_elements.iter().any(|element| {
        matches!(
            element,
            ClassElement::ParameterPropertyField(_)
                | ClassElement::AccessorStorage { .. }
                | ClassElement::Field { .. }
        )
    });
    let is_assigned =
        |element: &ClassElement| matches!(element, ClassElement::AssignedField { .. });
    // An injected element is lowered once, into the constructor itself.
    let can_inject = plan.injection_point != InjectionPoint::AfterEachSuperCall;
    let is_at_injection_point = plan.field_semantics == FieldSemantics::Assign
        || (plan.transform == ClassTransform::Standard && !has_defined_field);
    if !is_at_injection_point {
        if can_inject {
            let last_defined = plan.instance_elements.iter().rposition(|element| {
                !is_assigned(element) && !matches!(element, ClassElement::RunInitializers { .. })
            });
            let end = last_defined.map_or(0, |index| index + 1);
            plan.injected_elements = plan.instance_elements.split_off(end);
        }
        return;
    }
    plan.initializer_call = InitializerCall::AtInjectionPoint;
    if plan.instance_elements.first() == Some(&ClassElement::Brand) {
        plan.instance_elements.remove(0);
        plan.this_binding_elements.insert(0, ClassElement::Brand);
    }
    if plan.field_semantics == FieldSemantics::Assign
        && can_inject
        && !plan.instance_elements.is_empty()
        && plan.instance_elements.iter().all(is_assigned)
    {
        let assigned = std::mem::take(&mut plan.instance_elements);
        plan.injected_elements.splice(0..0, assigned);
        return;
    }
    if plan.instance_elements.is_empty() {
        plan.initializer_call = InitializerCall::AtThisBinding;
        std::mem::swap(&mut plan.instance_elements, &mut plan.this_binding_elements);
    }
}

#[optimize(size)]
pub(super) fn plan_class(
    hir: &hir::File<'_>,
    bound: &Bound<'_>,
    compiled: &CompiledModule<'_>,
    class: ClassId,
) -> ClassPlan {
    let transform = compute_class_transform(hir, bound, class);
    let configured = match compiled.settings.use_define_for_class_fields {
        Some(false) if hir.has_typescript_semantics() => FieldSemantics::Assign,
        _ => FieldSemantics::Define,
    };
    let (field_semantics, static_field_semantics) = match compiled.is_in_node_modules {
        false if may_override_well_known_symbol(hir, class) => (FieldSemantics::Define, configured),
        false => (configured, configured),
        true if has_only_plain_fields(hir, class, transform) => {
            (configured, FieldSemantics::Define)
        }
        true => (FieldSemantics::Define, FieldSemantics::Define),
    };
    let constructor = hir::find_runtime_constructor(hir, class);
    let mut plan = ClassPlan {
        transform,
        field_semantics,
        static_field_semantics,
        names_assigned_functions: configured == FieldSemantics::Assign
            && !has_only_plain_fields(hir, class, transform),
        constructor: constructor.map(|member| hir[member].func),
        injection_point: InjectionPoint::Start,
        initializer_call: InitializerCall::AtThisBinding,
        parameter_properties: SmallVec::new(),
        this_binding_elements: Vec::new(),
        instance_elements: Vec::new(),
        injected_elements: Vec::new(),
        static_elements: Vec::new(),
        initializes_outer_name_early: false,
        decorations: Vec::new(),
        instance_method_initializers: None,
        initializer_list_count: 0,
    };
    if let Some(constructor) = plan.constructor {
        plan.injection_point = find_injection_point(hir, class, constructor);
        plan.parameter_properties = hir::parameter_properties(hir, constructor).collect();
    }
    let lists = match transform {
        ClassTransform::None | ClassTransform::Legacy => InitializerLists::default(),
        ClassTransform::Standard => decorators::plan_decorations(hir, class, &mut plan),
    };
    plan_elements(hir, bound, class, &lists, &mut plan);
    plan_initializer_call(&mut plan);
    plan
}

fn find_member_slot(
    hir: &hir::File<'_>,
    bound: &Bound<'_>,
    transform: ClassTransform,
    member: MemberId,
) -> Option<ClassSlot> {
    match hir[member].kind {
        MemberKind::Property if has_computed_field_key(hir, member) => {
            Some(ClassSlot::ComputedKey(member))
        }
        MemberKind::Property => {
            let has_decorated_pair = is_auto_accessor(hir, member)
                && has_decorated_private_name(hir, bound, transform, member);
            has_decorated_pair.then_some(ClassSlot::PrivateMethod(member))
        }
        MemberKind::Method | MemberKind::Getter | MemberKind::Setter => {
            match hir.runtime_member_key(member) {
                PropKey::Private(_) => Some(ClassSlot::PrivateMethod(member)),
                PropKey::Name(_) | PropKey::Computed(_) | PropKey::None => None,
            }
        }
        _ => None,
    }
}

pub(in crate::lower) fn find_fields_evaluated_in_constructor<'t, 's>(
    hir: &hir::File<'_>,
    bound: &Bound<'_>,
    compiled: &CompiledModule<'_>,
    class: ClassId,
    get_text: &dyn Fn() -> ClassText<'t, 's>,
) -> FieldsInConstructor {
    let plan = plan_class(hir, bound, compiled, class);
    let assigned = plan.injected_elements.iter();
    let assigned = assigned.filter_map(|element| match *element {
        ClassElement::AssignedField { member, .. } => Some(member),
        _ => None,
    });
    let with_value = plan.instance_elements.iter();
    let with_value = with_value.filter_map(|element| match *element {
        ClassElement::Field {
            member,
            value: FieldValue::Initializer,
        } => Some(member),
        _ => None,
    });
    let mut defined: SmallVec<[MemberId; 4]> = with_value.collect();
    let is_at_birth = |constructor| {
        !is_derived_class(hir, class)
            && find_initial_fields(get_text(), &plan, constructor).is_some()
    };
    if !defined.is_empty() && !plan.constructor.is_some_and(is_at_birth) {
        defined.clear();
    }
    FieldsInConstructor {
        assigned: assigned.collect(),
        defined,
    }
}

pub(in crate::lower) fn is_printed_as_getter_and_setter(
    hir: &hir::File<'_>,
    member: MemberId,
) -> bool {
    is_auto_accessor(hir, member)
        && !is_declaration_only(hir, member)
        && !matches!(hir.runtime_member_key(member), PropKey::Private(_))
}

pub(in crate::lower) fn find_keys_that_hold_decorators(
    hir: &hir::File<'_>,
    class: ClassId,
    printed: &PrintedForEachObject,
) -> SmallVec<[KeyThatHoldsDecorators; 2]> {
    let mut keys = SmallVec::<[KeyThatHoldsDecorators; 2]>::new();
    let mut waiting = SmallVec::<[MemberId; 2]>::new();
    let mut stands_behind_text_of_class = true;
    for member in runtime_members(hir, class) {
        let node = hir[member];
        let kind = hir.runtime_member_kind(member);
        let is_static = node.flags.contains(Flags::STATIC);
        let is_decorated = has_decorators(hir, node.modifiers);
        let is_private = matches!(hir.runtime_member_key(member), PropKey::Private(_));
        let is_accessor = is_auto_accessor(hir, member) && (is_decorated || !is_private);
        let is_moved = printed.field_semantics == FieldSemantics::Assign
            && kind == MemberKind::Property
            && !is_accessor;
        if is_private || is_moved {
            waiting.extend(is_decorated.then_some(member));
        } else if !matches!(kind, MemberKind::Constructor | MemberKind::StaticBlock) {
            keys.push(KeyThatHoldsDecorators {
                member,
                lists: waiting.len() + usize::from(is_decorated),
                members_without_a_key: core::mem::take(&mut waiting),
                stands_behind_text_of_class,
            });
        }
        stands_behind_text_of_class = match kind {
            MemberKind::Property if is_accessor && is_private && !is_static => {
                stands_behind_text_of_class
            }
            MemberKind::Property if is_accessor || (is_static && is_decorated) => true,
            MemberKind::Property if is_moved && !is_static => {
                !is_private && stands_behind_text_of_class
            }
            MemberKind::Property => {
                node.init.is_none()
                    && (is_decorated || printed.fields_given_a_value.contains(&member))
            }
            _ => false,
        };
    }
    if let Some(last) = keys.last_mut() {
        last.lists += waiting.len();
        last.members_without_a_key.extend(waiting);
    }
    keys.retain(|key| key.lists > 0);
    keys
}

pub(in crate::lower) fn find_what_is_printed_for_each_object(
    hir: &hir::File<'_>,
    bound: &Bound<'_>,
    compiled: &CompiledModule<'_>,
    class: ClassId,
) -> PrintedForEachObject {
    let plan = plan_class(hir, bound, compiled, class);
    let mut fields_given_a_value = SmallVec::new();
    let mut waits_for_field = plan.decorations.iter().any(|decoration| {
        decoration.side == ClassSide::Instance
            && hir[decoration.member].kind != MemberKind::Property
    });
    for &element in plan.instance_elements.iter().chain(&plan.injected_elements) {
        match element {
            ClassElement::Brand | ClassElement::StaticBlock(_) => {}
            ClassElement::RunInitializers { initializers } => {
                waits_for_field |= plan.instance_method_initializers != Some(initializers);
            }
            ClassElement::AssignedField { .. } => waits_for_field = true,
            _ if plan.field_semantics == FieldSemantics::Assign => {}
            ClassElement::ParameterPropertyField(_) => waits_for_field = false,
            ClassElement::Field { member, value }
            | ClassElement::AccessorStorage { member, value } => {
                if core::mem::take(&mut waits_for_field)
                    && value == FieldValue::Undefined
                    && !is_printed_as_getter_and_setter(hir, member)
                {
                    fields_given_a_value.push(member);
                }
            }
        }
    }
    let constructor = match plan.constructor {
        Some(written) => PrintedConstructor::Written(written),
        None if waits_for_field => PrintedConstructor::Made,
        None => PrintedConstructor::None,
    };
    let stands_at_statement = constructor == PrintedConstructor::Made
        || !fields_given_a_value.is_empty()
        || plan
            .decorations
            .iter()
            .any(|it| it.side == ClassSide::Instance);
    PrintedForEachObject {
        constructor,
        stands_at_statement,
        fields_given_a_value,
        field_semantics: plan.field_semantics,
    }
}

pub(in crate::lower) fn class_slots(
    hir: &hir::File<'_>,
    bound: &Bound<'_>,
    compiled: &CompiledModule<'_>,
    class: ClassId,
) -> SmallVec<[ClassSlot; 4]> {
    let plan = plan_class(hir, bound, compiled, class);
    let mut slots: SmallVec<[ClassSlot; 4]> = smallvec![ClassSlot::ClassObject];
    if has_instance_brand(hir, bound, class) {
        slots.push(ClassSlot::ClassToken);
    }
    for member in runtime_members(hir, class) {
        slots.extend(find_member_slot(hir, bound, plan.transform, member));
        if has_private_static_storage(hir, member) {
            slots.push(ClassSlot::StaticField(member));
        }
    }
    if plan.initializer_list_count > 0 {
        slots.push(ClassSlot::DecoratorState);
    }
    slots
}
