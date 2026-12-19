use bun_sema::bind::{Bound, ClassOwner, PrivateMembers, PrivateName};
use bun_sema::fold::{TreeNode, push_children};
use bun_sema::hir::{
    self, ClassId, ClassSide, ExprId, ExprKind, Flags, FnBody, FnId, FnKind, MemberId, MemberKind,
    ModifierId, PropKey, Span,
};
use bun_sema::program::{CompiledModule, FileId};
use smallvec::{SmallVec, smallvec};

use super::constructor::find_initial_fields;
use super::{
    ClassElement, ClassPlan, ClassText, ClassTransform, FieldSemantics, FieldValue,
    FieldsInConstructor, InitializerCall, InjectionPoint, KeyThatHoldsDecorators,
    PrintedConstructor, PrintedForEachObject,
};
use crate::ir::ClassSlot;
use crate::lower::decorators::{self, InitializerLists};
use crate::modules::KnownObjects;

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

/// A layout has room for 4,095 fields. The members behind the first few thousand keep what is private in layouts of their own.
const MEMBERS_PER_LAYOUT: u32 = 4000;

pub(in crate::lower) fn find_first_of_more_private_names(
    hir: &hir::File<'_>,
    class: ClassId,
    member: MemberId,
) -> Option<MemberId> {
    let start = hir[class].members.start;
    let place = member.0 - start;
    (place >= MEMBERS_PER_LAYOUT).then(|| MemberId(start + place - place % MEMBERS_PER_LAYOUT))
}

pub(in crate::lower) fn list_more_private_names(
    hir: &hir::File<'_>,
    class: ClassId,
) -> Vec<MemberId> {
    let later = hir[class].members.iter().skip(MEMBERS_PER_LAYOUT as usize);
    let stored = later.filter(|&member| {
        let node = hir[member];
        node.kind == MemberKind::Property
            && !node.flags.contains(Flags::STATIC)
            && hir::has_runtime_member(hir, member)
            && !is_declaration_only(hir, member)
            && (node.flags.contains(Flags::ACCESSOR)
                || matches!(hir.runtime_member_key(member), PropKey::Private(_)))
    });
    let mut firsts: Vec<MemberId> = stored
        .filter_map(|member| find_first_of_more_private_names(hir, class, member))
        .collect();
    firsts.dedup();
    firsts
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

pub(in crate::lower) fn find_fields_under_signed_members(
    members: KnownObjects<'_, '_>,
    file: FileId,
) -> Vec<MemberId> {
    let hir = members.files.hir(file);
    if hir.enums.is_empty() {
        return Vec::new();
    }
    let classes = (0..hir.classes.len() as u32).map(ClassId);
    let fields = classes.flat_map(|class| runtime_members(hir, class));
    fields
        .filter(|&member| match hir.runtime_member_key(member) {
            PropKey::Computed(key) => members.find_signed_member_in_place(file, key).is_some(),
            _ => false,
        })
        .collect()
}

fn has_key_folded_by_bun_run(
    hir: &hir::File<'_>,
    compiled: &CompiledModule<'_>,
    member: MemberId,
) -> bool {
    let PropKey::Computed(key) = hir.runtime_member_key(member) else {
        return false;
    };
    let (decisions, key) = (&compiled.analysis.decisions, hir.skip_type_assertions(key));
    match compiled.settings.bun_run_assigns_class_fields {
        true => decisions.is_string_or_number_under_minify_syntax(hir, key),
        false => decisions.is_string_or_number_in_bun_run(hir, key),
    }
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

fn push_defined_field(
    hir: &hir::File<'_>,
    lists: &InitializerLists,
    elements: &mut Vec<ClassElement>,
    member: MemberId,
) {
    let initializers = lists.get(&member).copied();
    let value = match initializers {
        Some(initializers) => FieldValue::Decorated {
            initializers: initializers.value,
        },
        None if hir[member].init.is_some() => FieldValue::Initializer,
        None => FieldValue::Undefined,
    };
    elements.push(create_field_element(hir, member, value));
    if let Some(initializers) = initializers {
        elements.push(ClassElement::RunInitializers {
            initializers: initializers.extra,
        });
    }
}

fn plan_instance_field(
    hir: &hir::File<'_>,
    lists: &InitializerLists,
    member: MemberId,
    plan: &mut ClassPlan,
) {
    let is_private = matches!(hir.runtime_member_key(member), PropKey::Private(_));
    let is_public_accessor = is_auto_accessor(hir, member) && !is_private;
    if plan.field_semantics == FieldSemantics::Define || is_public_accessor {
        push_defined_field(hir, lists, &mut plan.instance_elements, member);
        return;
    }
    if is_private {
        let value = FieldValue::Undefined;
        plan.this_binding_elements
            .push(create_field_element(hir, member, value));
    }
    if hir[member].init.is_some() {
        plan.instance_elements
            .push(ClassElement::AssignedField { member });
    }
}

fn plan_elements(
    hir: &hir::File<'_>,
    bound: &Bound<'_>,
    class: ClassId,
    lists: &InitializerLists,
    declares_parameter_properties: bool,
    plan: &mut ClassPlan,
) {
    if has_instance_brand(hir, bound, class) {
        plan.instance_elements.push(ClassElement::Brand);
    }
    if let Some(initializers) = plan.instance_method_initializers {
        plan.instance_elements
            .push(ClassElement::RunInitializers { initializers });
    }
    if declares_parameter_properties {
        let parameters = plan.parameter_properties.iter().copied();
        plan.instance_elements
            .extend(parameters.map(ClassElement::ParameterPropertyField));
    }
    for member in runtime_members(hir, class) {
        let node = hir[member];
        match node.kind {
            MemberKind::StaticBlock => plan.static_elements.push(ClassElement::StaticBlock(member)),
            MemberKind::Property if is_declaration_only(hir, member) => {}
            MemberKind::Property if node.flags.contains(Flags::STATIC) => {
                push_defined_field(hir, lists, &mut plan.static_elements, member);
            }
            MemberKind::Property => plan_instance_field(hir, lists, member, plan),
            MemberKind::Method
            | MemberKind::Getter
            | MemberKind::Setter
            | MemberKind::Constructor
            | MemberKind::CallSignature
            | MemberKind::ConstructSignature
            | MemberKind::IndexSignature => {}
        }
    }
}

/// Follows `remove_static_fields_without_value` of the transpiler.
fn remove_static_fields_without_value(hir: &hir::File<'_>, plan: &mut ClassPlan) {
    let has_literal_key = |member: MemberId| match hir.runtime_member_key(member) {
        PropKey::Name(_) => true,
        PropKey::Computed(key) => matches!(
            hir[hir.skip_type_assertions(key)].kind,
            ExprKind::String(_) | ExprKind::Number(_) | ExprKind::BigInt(_)
        ),
        PropKey::None | PropKey::Private(_) => false,
    };
    plan.static_elements.retain(|element| match *element {
        ClassElement::Field {
            member,
            value: FieldValue::Undefined,
        } => !has_literal_key(member),
        _ => true,
    });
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
    fields_under_signed_members: &[MemberId],
    class: ClassId,
) -> ClassPlan {
    let transform = compute_class_transform(hir, bound, class);
    let is_define_turned_off = hir.has_typescript_semantics()
        && compiled.settings.use_define_for_class_fields == Some(false);
    let is_asked_to_assign = is_define_turned_off
        && transform != ClassTransform::Standard
        && (hir.legacy_decorators
            || !runtime_members(hir, class)
                .any(|member| is_auto_accessor(hir, member) && !is_declaration_only(hir, member)));
    let keeps_fields = runtime_members(hir, class).any(|member| {
        has_computed_field_key(hir, member)
            && !is_auto_accessor(hir, member)
            && !hir[member].flags.contains(Flags::STATIC)
            && !has_key_folded_by_bun_run(hir, compiled, member)
            && !fields_under_signed_members.contains(&member)
    });
    let field_semantics = if is_asked_to_assign && !keeps_fields {
        FieldSemantics::Assign
    } else {
        FieldSemantics::Define
    };
    let constructor = hir::find_runtime_constructor(hir, class);
    let mut plan = ClassPlan {
        transform,
        field_semantics,
        constructor: constructor.map(|member| hir[member].func),
        injection_point: InjectionPoint::Start,
        initializer_call: InitializerCall::AtThisBinding,
        parameter_properties: SmallVec::new(),
        this_binding_elements: Vec::new(),
        instance_elements: Vec::new(),
        injected_elements: Vec::new(),
        static_elements: Vec::new(),
        elements_behind_class: Vec::new(),
        decorations: Vec::new(),
        instance_method_initializers: None,
        initializer_list_count: 0,
    };
    if let Some(constructor) = plan.constructor {
        plan.injection_point = find_injection_point(hir, class, constructor);
        plan.parameter_properties = hir::parameter_properties(hir, constructor).collect();
    }
    let no_lists = InitializerLists::default();
    let declares = !is_asked_to_assign;
    match transform {
        ClassTransform::None => plan_elements(hir, bound, class, &no_lists, declares, &mut plan),
        ClassTransform::Legacy => {
            plan_elements(hir, bound, class, &no_lists, declares, &mut plan);
            decorators::move_decorated_fields(hir, &mut plan);
        }
        ClassTransform::Standard => {
            debug_assert_eq!(field_semantics, FieldSemantics::Define);
            let lists = decorators::plan_decorations(hir, class, &mut plan);
            plan_elements(hir, bound, class, &lists, declares, &mut plan);
        }
    }
    if is_define_turned_off {
        remove_static_fields_without_value(hir, &mut plan);
    }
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
    fields_under_signed_members: &[MemberId],
    class: ClassId,
    get_text: &dyn Fn() -> ClassText<'t, 's>,
) -> FieldsInConstructor {
    let plan = plan_class(hir, bound, compiled, fields_under_signed_members, class);
    let assigned = plan.injected_elements.iter();
    let assigned = assigned.filter_map(|element| match *element {
        ClassElement::AssignedField { member } => Some(member),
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
        if is_private {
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
    fields_under_signed_members: &[MemberId],
    class: ClassId,
) -> PrintedForEachObject {
    let plan = plan_class(hir, bound, compiled, fields_under_signed_members, class);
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
    }
}

pub(in crate::lower) fn class_slots(
    hir: &hir::File<'_>,
    bound: &Bound<'_>,
    compiled: &CompiledModule<'_>,
    fields_under_signed_members: &[MemberId],
    class: ClassId,
) -> SmallVec<[ClassSlot; 4]> {
    let plan = plan_class(hir, bound, compiled, fields_under_signed_members, class);
    let mut slots: SmallVec<[ClassSlot; 4]> = smallvec![ClassSlot::ClassObject];
    if has_instance_brand(hir, bound, class) {
        slots.push(ClassSlot::ClassToken);
        let firsts = list_more_private_names(hir, class);
        slots.extend(firsts.into_iter().map(ClassSlot::TokenOfMorePrivateNames));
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
