use bun_sema::bind::decorator_metadata::{
    is_class_stored_by_legacy_decorators, is_field_moved_by_legacy_decorators,
    is_legacy_decorated_member,
};
use bun_sema::bind::{Binding, Bound, Decl, ScopeId};
use bun_sema::fold::{TreeNode, push_children};
use bun_sema::hir::{
    self, ClassId, ClassSide, ExprKind, Flags, FnBody, FnId, MemberId, MemberKind, ModifierId,
    PropKey, Span,
};
use smallvec::SmallVec;

use crate::builtins::id::BuiltinId;
use crate::ir::{TypeTable, ValueId};
use crate::lower::FunctionLowering;
use crate::lower::class::{
    ClassElement, ClassEvaluation, ClassPlan, ClassTransform, FieldValue, decorators_of,
    find_member_value, has_decorators,
};

type DecoratorList = SmallVec<[ValueId; 8]>;

fn take_decorated_fields(
    hir: &hir::File<'_>,
    elements: &mut Vec<ClassElement>,
) -> Vec<ClassElement> {
    let mut assigned = Vec::new();
    elements.retain(|element| {
        let ClassElement::Field { member, value } = *element else {
            return true;
        };
        if !is_field_moved_by_legacy_decorators(hir, member) {
            return true;
        }
        match value {
            FieldValue::Initializer => assigned.push(ClassElement::AssignedField { member }),
            FieldValue::Undefined => {}
            FieldValue::Decorated { .. } => {
                unreachable!("only standard decorators plan a decorated field")
            }
        }
        false
    });
    assigned
}

pub(in crate::lower) fn move_decorated_fields(hir: &hir::File<'_>, plan: &mut ClassPlan) {
    plan.injected_elements = take_decorated_fields(hir, &mut plan.instance_elements);
    plan.elements_behind_class = take_decorated_fields(hir, &mut plan.static_elements);
}

pub(in crate::lower) fn has_legacy_decorators(hir: &hir::File<'_>, class: ClassId) -> bool {
    let mut members = hir[class].members.iter();
    has_decorators(hir, hir[class].modifiers)
        || members.any(|member| is_legacy_decorated_member(hir, member))
}

/// Where the body of a class declaration names the class, if its decorators store the class. The transpiler writes such a
/// class without a name of its own, so that its body reads what the decorators have stored:
/// `let C = class {..}` for `InBody`, and `let C; C = class { static { C = this; } .. }` for `InStaticInitializer`.
/// There `C` is undefined from the declaration on, and the class as it is written while the static initializers run.
#[derive(Copy, Clone, PartialEq, Eq, Debug)]
pub(in crate::lower) enum NamesItself {
    Nowhere,
    InBody,
    InStaticInitializer,
}

/// A text given to `eval` in the class counts as a name in each place.
pub(in crate::lower) fn find_where_class_names_itself(
    hir: &hir::File<'_>,
    bound: &Bound<'_>,
    plan: &ClassPlan,
    class: ClassId,
) -> NamesItself {
    let node = hir[class];
    let is_stored = plan.transform == ClassTransform::Legacy
        && node.name.is_some()
        && is_class_stored_by_legacy_decorators(hir, class);
    if !is_stored {
        return NamesItself::Nowhere;
    }
    let class_scope = bound.class_scope[class.idx()];
    let is_in_class = |mut scope: ScopeId| {
        while scope != class_scope && scope.is_some() {
            scope = bound.scopes[scope.idx()].parent;
        }
        scope.is_some()
    };
    let mut evals = bound.runtime.eval_scopes().iter();
    let has_eval = evals.any(|(_, eval)| is_in_class(eval.scope));
    let name = Binding::Symbol(bound.declared_symbol(Decl::Class(class)));
    let names_class = |mut pending: Vec<TreeNode>| {
        while let Some(node) = pending.pop() {
            if let TreeNode::Expr(expression) = node
                && matches!(hir[expression].kind, ExprKind::Ident(_))
                && bound.binding(expression) == name
            {
                return true;
            }
            push_children(hir, node, &mut pending);
        }
        false
    };

    let mut in_static_initializers = Vec::new();
    for element in &plan.static_elements {
        let member = match *element {
            ClassElement::StaticBlock(member)
            | ClassElement::Field { member, .. }
            | ClassElement::AccessorStorage { member, .. } => hir[member],
            ClassElement::Brand
            | ClassElement::ParameterPropertyField(_)
            | ClassElement::AssignedField { .. }
            | ClassElement::RunInitializers { .. } => continue,
        };
        in_static_initializers.extend(member.init.some().map(TreeNode::Expr));
        in_static_initializers.extend(member.func.some().map(TreeNode::Function));
    }
    if !in_static_initializers.is_empty() && (has_eval || names_class(in_static_initializers)) {
        return NamesItself::InStaticInitializer;
    }

    // The decorators of the members and of their parameters run behind the class, and so do the values of the static
    // fields that the decorators move there.
    let mut in_body = Vec::new();
    in_body.extend(node.extends.some().map(TreeNode::Expr));
    for member in node.members.iter() {
        let is_behind_class = hir[member].flags.contains(Flags::STATIC)
            && is_field_moved_by_legacy_decorators(hir, member);
        let member = hir[member];
        if let PropKey::Computed(key) = member.key {
            in_body.push(TreeNode::Expr(key));
        }
        if !is_behind_class {
            in_body.extend(member.init.some().map(TreeNode::Expr));
        }
        let Some(function) = member.func.some() else {
            continue;
        };
        for parameter in hir[function].params.iter() {
            in_body.push(TreeNode::Pattern(hir[parameter].pat));
            in_body.extend(hir[parameter].default.some().map(TreeNode::Expr));
        }
        match hir[function].body {
            FnBody::None => {}
            FnBody::Block(statements) => in_body.extend(hir.ids(statements).map(TreeNode::Stmt)),
            FnBody::Expr(expression) => in_body.push(TreeNode::Expr(expression)),
        }
    }
    match has_eval || names_class(in_body) {
        true => NamesItself::InBody,
        false => NamesItself::Nowhere,
    }
}

impl FunctionLowering<'_, '_, '_, '_, '_> {
    pub(in crate::lower) fn apply_legacy_decorators(
        &mut self,
        plan: &ClassPlan,
        evaluation: &ClassEvaluation,
    ) -> Option<ValueId> {
        let hir = self.file.hir;
        let class = evaluation.class;
        let is_static = |member: &MemberId| hir[*member].flags.contains(Flags::STATIC);
        let decorated_members = hir[class].members.iter().filter(|&member| {
            is_legacy_decorated_member(hir, member)
                && hir.runtime_member_kind(member) != MemberKind::Constructor
        });
        for on_class_object in [false, true] {
            let members = decorated_members.clone();
            for member in members.filter(|member| is_static(member) == on_class_object) {
                decorate_member(self, evaluation, member);
            }
        }

        let mut list = DecoratorList::new();
        self.lower_decorator_list(hir[class].modifiers, &mut list);
        if let Some(constructor) = plan.constructor {
            self.lower_parameter_decorators(constructor, &mut list);
        }
        if list.is_empty() {
            return None;
        }
        self.set_position(hir[class].name_pos);
        if let Some(constructor) = plan.constructor
            && self.file.compiled.settings.emits_decorator_metadata
        {
            list.push(self.emit_constructor_metadata(class, constructor));
        }
        let decorators = self.builder.new_array(TypeTable::ANYTHING, &[], &list);
        let arguments = [decorators, evaluation.class_object];
        Some(self.emit_builtin_call(BuiltinId::CompilerHelpersDecorateClass, &arguments))
    }

    fn lower_decorator_list(&mut self, modifiers: Span<ModifierId>, list: &mut DecoratorList) {
        for decorator in decorators_of(self.file.hir, modifiers) {
            list.push(self.lower_expression(decorator));
        }
    }

    fn lower_parameter_decorators(&mut self, function: FnId, list: &mut DecoratorList) {
        let hir = self.file.hir;
        for (index, parameter) in hir[function].params.iter().enumerate() {
            for decorator in decorators_of(hir, hir.param_modifiers(parameter)) {
                let index = self.builder.integer(index as i64);
                let decorator = self.lower_expression(decorator);
                let helper = BuiltinId::CompilerHelpersDecorateParameter;
                list.push(self.emit_builtin_call(helper, &[index, decorator]));
            }
        }
    }
}

fn emit_key_as_written(
    lowering: &mut FunctionLowering<'_, '_, '_, '_, '_>,
    evaluation: &ClassEvaluation,
    member: MemberId,
) -> ValueId {
    if let Some(unconverted) = find_member_value(&evaluation.unconverted_keys, member) {
        return unconverted;
    }
    if let Some(constant) = lowering.file.find_constant_written_as_key(member) {
        return lowering.emit_constant(constant);
    }
    let name = match find_member_value(&evaluation.member_names, member) {
        Some(name) => name,
        None => lowering.lower_property_name(lowering.file.hir.runtime_member_key(member)),
    };
    lowering.emit_name_value(name)
}

fn decorate_member(
    lowering: &mut FunctionLowering<'_, '_, '_, '_, '_>,
    evaluation: &ClassEvaluation,
    member: MemberId,
) {
    let hir = lowering.file.hir;
    let node = hir[member];
    let is_method_or_accessor = matches!(
        node.kind,
        MemberKind::Method | MemberKind::Getter | MemberKind::Setter
    );

    let mut list = DecoratorList::new();
    lowering.lower_decorator_list(node.modifiers, &mut list);
    if is_method_or_accessor {
        lowering.lower_parameter_decorators(node.func, &mut list);
    }
    debug_assert!(!list.is_empty(), "decorate_member takes a decorated member");
    lowering.set_position(node.name_pos);
    if lowering.file.compiled.settings.emits_decorator_metadata {
        lowering.emit_member_metadata(evaluation.class, member, &mut list);
    }

    let decorators = lowering.builder.new_array(TypeTable::ANYTHING, &[], &list);
    let side = ClassSide::of(node.flags);
    let target = lowering.emit_holder(evaluation.class_object, side);
    let key = emit_key_as_written(lowering, evaluation, member);
    let helper = if is_method_or_accessor {
        BuiltinId::CompilerHelpersDecorateMethod
    } else {
        BuiltinId::CompilerHelpersDecorateProperty
    };
    lowering.emit_builtin_call(helper, &[decorators, target, key]);
}
