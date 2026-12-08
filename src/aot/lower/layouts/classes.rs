use bun_sema::atom::{Atom, known, written_name};
use bun_sema::bind::{Binding, BindingInitializer, Decl, FnOwner, Parent, PrivateNameId, SymbolId};
use bun_sema::check::aot::{
    CircleOfNames, ClassDeclaration, ClassMember, ClassMemberSource, ClassParent, ClassRef,
    ClassShape, FunctionRef, MemberLookup, MemberName, ObjectMember, ObjectMemberKind,
    PositionTypes, ShapeKind, UnknownParent,
};
use bun_sema::hir::{
    self, BinOp, ClassId, ExprId, ExprKind, Flags, FnId, FnKind, MemberId, PropKey,
};
use bun_sema::program::{FileId, Sym};
use rustc_hash::{FxHashMap, FxHashSet};
use smallvec::SmallVec;

use super::OwnFields;
use super::object_types::can_be_field;
use crate::diagnostic_codes::Code;
use crate::ir::generated::{
    Field, FieldFlags, FieldForm, Layout, LayoutFlags, LayoutKind, LimitId, StaticField,
};
use crate::ir::{
    ClassSlot, DeclaredType, FunctionId, FunctionKey, LayoutId, LayoutKey, OpaqueKind,
    PositionFlags, Primitives, PropertyKey, PropertyKeyId, StringId, Type, TypeId, TypeTable,
    VariableKey,
};
use crate::known_helpers::StateOwner;
use crate::lower::class::ClassElement;
use crate::lower::module::LibraryFunctionForm;
use crate::lower::positions::is_made_by_its_file;
use crate::lower::{
    CheckerTypeId, FileLowering, NameOfHeir, SourceKind, class, known_call, module,
};
use crate::modules::{InnerModuleKind, ModuleRef};

type Supertypes = SmallVec<[LayoutId; 4]>;

/// The engine holds the slots of such a class to what its constructor stores.
const FEWEST_FIELDS_OF_LARGE_CLASS: usize = 8;

/// The names that every function has or inherits and that a program may assign.
fn is_name_of_functions(name: Atom) -> bool {
    const NAMES: [Atom; 9] = [
        known::length,
        known::prototype,
        known::caller,
        known::arguments,
        known::constructor,
        known::apply,
        known::bind,
        known::call,
        known::__proto__,
    ];
    NAMES.contains(&name)
}

const MOST_PARENTS_THAT_A_CLASS_HAS_ROOM_FOR: usize = 4;

impl FileLowering<'_, '_, '_, '_> {
    pub(in crate::lower) fn class_binding(&self, class: ClassId) -> Binding {
        Binding::Symbol(self.bound.declared_symbol(Decl::Class(class)))
    }

    pub(in crate::lower) fn intern_class_name(&mut self, class: ClassId) -> StringId {
        let node = self.hir[class];
        if self.has_standard_class_decorators(class) {
            return self.intern_atom(node.name);
        }
        let binding = self.class_binding(class);
        self.intern_function_name(binding, node.name)
    }

    fn hidden_key(&mut self, owner: LayoutId, text: &[u8]) -> PropertyKeyId {
        let text = self.intern_bytes(text);
        self.private_key_of_text(owner, text)
    }

    fn private_key_of_text(&mut self, owner: LayoutId, text: StringId) -> PropertyKeyId {
        let key = PropertyKey::from_private_name(text, owner);
        self.fragment.property_keys.intern(key)
    }

    fn create_field_position(&mut self, home: FileId, types: PositionTypes) -> DeclaredType {
        if home != self.file {
            return DeclaredType::untyped();
        }
        self.create_written_position(types)
    }

    fn create_position_of_declared_field(
        &mut self,
        home: FileId,
        types: PositionTypes,
    ) -> DeclaredType {
        if home != self.file || types.written.written().is_some() || !self.is_checked() {
            return self.create_field_position(home, types);
        }
        let position = self.create_position(types);
        match [TypeTable::UNDEFINED, TypeTable::NULL, TypeTable::NULLISH].contains(&position.ty) {
            true => DeclaredType::untyped(),
            false => position,
        }
    }

    fn find_declared_this_type(&mut self, function: FunctionRef) -> Option<CheckerTypeId> {
        if function.file != self.file {
            return None;
        }
        let signature = self.queries.function_signature(function);
        let written = signature.this_type.written.written()?;
        self.queries.without_nullish(written).ok()
    }

    fn find_declared_member(
        &mut self,
        receiver: CheckerTypeId,
        name: MemberName,
    ) -> Option<ObjectMember> {
        let (MemberName::String(name) | MemberName::Symbol(name)) = name else {
            return None;
        };
        match self.queries.find_member(receiver, name) {
            Ok(MemberLookup::Member(member)) if member.kind == ObjectMemberKind::Field => {
                Some(member)
            }
            Ok(MemberLookup::Member(_) | MemberLookup::Index(_) | MemberLookup::Absent)
            | Err(_) => None,
        }
    }

    fn add_named_fields(
        &mut self,
        fields: &mut OwnFields,
        home: FileId,
        layout: LayoutId,
        shape: &ClassShape<'_>,
        declared_this: Option<CheckerTypeId>,
        mut public_capacity: u64,
    ) {
        let hir = self.queries.files().hir(home);
        let mut accessor_keys: SmallVec<[PropertyKeyId; 8]> = SmallVec::new();
        for entry in shape.members.iter().filter(|entry| !entry.is_static) {
            match entry.kind {
                ObjectMemberKind::Getter
                | ObjectMemberKind::Setter
                | ObjectMemberKind::GetterAndSetter => {}
                ObjectMemberKind::Field | ObjectMemberKind::Method => continue,
            }
            match entry.name {
                MemberName::String(name) => accessor_keys.push(self.name_key(name)),
                MemberName::Symbol(_) | MemberName::Private(_) => {}
            }
        }
        accessor_keys.sort_unstable();
        accessor_keys.dedup();
        let is_field =
            |entry: &&ClassMember| !entry.is_static && entry.kind == ObjectMemberKind::Field;
        let is_large =
            shape.members.iter().filter(is_field).count() >= FEWEST_FIELDS_OF_LARGE_CLASS;
        for entry in shape.members.iter().filter(|entry| !entry.is_static) {
            match entry.kind {
                ObjectMemberKind::Field => {}
                _ => continue,
            }
            let is_declared = match entry.source {
                ClassMemberSource::Member(node) if class::is_declaration_only(hir, node) => {
                    continue;
                }
                ClassMemberSource::Member(_) | ClassMemberSource::ParameterProperty(_) => true,
                ClassMemberSource::ThisStore(_) => false,
                ClassMemberSource::PrototypeStore(_) | ClassMemberSource::StaticStore(_) => {
                    continue;
                }
            };
            let Some((key, mut flags)) = self.find_field_key(layout, home, entry) else {
                continue;
            };
            let is_decorated = matches!(entry.source, ClassMemberSource::Member(node) if class::has_decorators(hir, hir[node].modifiers));
            if is_decorated && flags.contains(FieldFlags::IS_PRIVATE) {
                flags |= FieldFlags::IS_HIDDEN;
            }
            if !is_declared
                && (accessor_keys.binary_search(&key).is_ok()
                    || self.queries.inherits_accessor(shape, entry.name))
            {
                continue;
            }
            if !entry.is_optional {
                flags |= FieldFlags::IS_REQUIRED;
            }
            if entry.may_be_defined_above {
                flags |= FieldFlags::MAY_BE_DEFINED_ABOVE;
            }
            let declared_member = match (is_declared, declared_this) {
                (false, Some(receiver)) => self.find_declared_member(receiver, entry.name),
                (true, _) | (false, None) => None,
            };
            let types = declared_member.map_or(entry.types, |member| member.types);
            let known = fields.find_unindexed(key);
            if known.is_none() && !flags.contains(FieldFlags::IS_PRIVATE) {
                if public_capacity == 0 {
                    continue;
                }
                public_capacity -= 1;
            }
            let mut field = match known {
                Some(index) => *fields.get(index),
                None => Field {
                    key: Some(key),
                    ..Field::default()
                },
            };
            field.flags |= flags;
            if known.is_none() {
                let given_above = match is_declared {
                    true => None,
                    false => self.queries.find_form_given_above(shape, entry.name),
                };
                let form = given_above.unwrap_or(entry.form);
                let forms = [
                    (form.is_read_only, FieldForm::IS_READ_ONLY),
                    (form.is_not_enumerable, FieldForm::IS_NOT_ENUMERABLE),
                    (form.is_not_configurable, FieldForm::IS_NOT_CONFIGURABLE),
                ];
                for (_, form) in forms.into_iter().filter(|&(is_so, _)| is_so) {
                    field.form |= form;
                }
            }
            if known.is_none() || types.written.written().is_some() {
                field.declared = match is_declared {
                    true => {
                        let declared = self.create_position_of_declared_field(home, types);
                        let says_nothing = home == self.file
                            && declared.ty == TypeTable::ANYTHING
                            && types.written.written().is_none();
                        let mut drawn = declared;
                        if says_nothing {
                            let mut expected = self.create_position_from_later_stores(shape, entry);
                            if !expected.is_expected() {
                                let checked = self.queries.what_uses_of_field_say(shape, entry);
                                let types = PositionTypes { checked, ..types };
                                expected = self.create_expected_position(types, false);
                            }
                            if self.names_built_in_classes_alone(expected) {
                                drawn = DeclaredType {
                                    ty: self.without_contents_that_are_never(expected.ty),
                                    ..expected
                                };
                            }
                        }
                        drawn
                    }
                    false if home == self.file && types.written.written().is_none() => {
                        let admits_records = self.stores_value_of_its_file(entry.source);
                        let mut expected = self.create_expected_position(types, admits_records);
                        if !expected.is_expected()
                            && let Some(default) = self.find_default_of_store(entry.source)
                        {
                            let checked = self.queries.expression_type(default);
                            let types = PositionTypes { checked, ..types };
                            expected = self.create_expected_position(types, false);
                        }
                        if !expected.is_expected()
                            && let Some(call) = self.find_call_of_store(entry.source)
                        {
                            let checked = self.queries.predicted_expression_type(call);
                            let types = PositionTypes { checked, ..types };
                            expected = self.create_expected_position(types, false);
                        }
                        if self.says_nullish_alone(expected) {
                            let later = self.create_position_from_later_stores(shape, entry);
                            if later.is_expected() {
                                expected = later;
                            }
                        }
                        let mut is_drawn_from_use = false;
                        if !expected.is_expected() {
                            let checked = self.queries.what_uses_of_field_say(shape, entry);
                            let types = PositionTypes { checked, ..types };
                            expected = self.create_expected_position(types, false);
                            is_drawn_from_use = expected.is_expected();
                        }
                        if self.says_nullish_alone(expected) {
                            let checked = self.queries.typed_array_in_named_fields(shape, entry);
                            let types = PositionTypes { checked, ..types };
                            let named_alike = self.create_expected_position(types, false);
                            if named_alike.is_expected() {
                                expected = named_alike;
                            }
                        }
                        let keeps_parameter = !is_drawn_from_use && self.stores_name(entry.source);
                        let names_kept_classes = self.names_built_in_classes_alone(expected)
                            || (keeps_parameter && self.names_only_program_classes(expected));
                        match names_kept_classes {
                            true if is_drawn_from_use => DeclaredType {
                                ty: self.without_contents_that_are_never(expected.ty),
                                ..expected
                            },
                            true => DeclaredType {
                                ty: self.without_contents_that_are_never(expected.ty),
                                flags: expected.flags | PositionFlags::IS_FROM_COMPILER,
                                ..expected
                            },
                            false
                                if !is_drawn_from_use
                                    && (self.names_layouts_alone(expected)
                                        || is_large && self.names_strings_alone(expected)) =>
                            {
                                DeclaredType {
                                    flags: expected.flags | PositionFlags::IS_FROM_COMPILER,
                                    ..expected
                                }
                            }
                            false => self.find_inherited_expectation(shape, entry.name),
                        }
                    }
                    false => self.create_field_position(home, types),
                };
                if declared_member.is_some_and(|member| member.is_optional) {
                    field.declared = self.add_undefined(field.declared);
                }
            }
            match known {
                Some(index) => fields.replace(index, field),
                None => _ = fields.add(field),
            }
        }
    }

    fn create_position_from_later_stores(
        &mut self,
        shape: &ClassShape<'_>,
        entry: &ClassMember,
    ) -> DeclaredType {
        let checked = self.queries.type_from_later_field_stores(shape, entry);
        let types = PositionTypes {
            checked,
            ..entry.types
        };
        let expected = self.create_expected_position(types, false);
        match self.names_built_in_classes_alone(expected) {
            true => expected,
            false => DeclaredType::untyped(),
        }
    }

    /// `this.state = saved` in a subclass: the constructor above says what the field holds.
    fn find_inherited_expectation(
        &mut self,
        shape: &ClassShape<'_>,
        name: MemberName,
    ) -> DeclaredType {
        let mut silent: SmallVec<[ClassDeclaration; 4]> = SmallVec::new();
        let mut above = self.queries.nearest_field_above(shape.declaration, name);
        let found = loop {
            let Some((class, types)) = above else {
                break DeclaredType::untyped();
            };
            if let Some(&known) = self.expectations_at_or_above.get(&(class, name)) {
                break known;
            }
            silent.push(class);
            let expected = self.create_expected_position(types, false);
            if self.names_layouts_alone(expected) || self.names_built_in_classes_alone(expected) {
                break DeclaredType {
                    ty: self.without_contents_that_are_never(expected.ty),
                    flags: expected.flags | PositionFlags::IS_FROM_COMPILER,
                    ..expected
                };
            }
            above = self.queries.nearest_field_above(class, name);
        };
        let known = silent.into_iter().map(|class| ((class, name), found));
        self.expectations_at_or_above.extend(known);
        found
    }

    fn says_nullish_alone(&self, position: DeclaredType) -> bool {
        let said = self.fragment.types.get(position.ty);
        !position.is_expected()
            || (said.primitives & Primitives::NULLISH == said.primitives
                && said.classes.is_empty()
                && said.layouts.is_empty()
                && said.functions.is_empty()
                && said.builtins.is_empty())
    }

    fn names_built_in_classes_alone(&self, position: DeclaredType) -> bool {
        let said = self.fragment.types.get(position.ty);
        position.is_expected()
            && !said.classes.is_empty()
            && said.layouts.is_empty()
            && said.functions.is_empty()
            && said.primitives & Primitives::NULLISH == said.primitives
    }

    fn names_layouts_alone(&self, position: DeclaredType) -> bool {
        let said = self.fragment.types.get(position.ty);
        position.is_expected()
            && !said.layouts.is_empty()
            && said.classes.is_empty()
            && said.builtins.is_empty()
            && said.functions.is_empty()
            && said.primitives & Primitives::NULLISH == said.primitives
    }

    /// `this.input = String(input)`, but no literal, to which anything may be assigned later.
    fn names_strings_alone(&self, position: DeclaredType) -> bool {
        let said = self.fragment.types.get(position.ty);
        position.is_expected()
            && said.primitives.contains(Primitives::STRING)
            && (said.primitives & Primitives::NULLISH) | Primitives::STRING == said.primitives
            && said.layouts.is_empty()
            && said.classes.is_empty()
            && said.builtins.is_empty()
            && said.functions.is_empty()
    }

    fn names_only_program_classes(&self, position: DeclaredType) -> bool {
        let said = self.fragment.types.get(position.ty);
        position.is_expected()
            && said.classes.is_empty()
            && !said.layouts.is_empty()
            && said.functions.is_empty()
            && said.primitives & Primitives::NULLISH == said.primitives
    }

    fn without_contents_that_are_never(&mut self, ty: TypeId) -> TypeId {
        self.find_without_contents_that_are_never(ty, &mut FxHashMap::default())
    }

    fn find_without_contents_that_are_never(
        &mut self,
        ty: TypeId,
        found: &mut FxHashMap<TypeId, TypeId>,
    ) -> TypeId {
        let said = self.fragment.types.get(ty);
        if said.classes.iter().all(|part| part.contents.is_empty()) {
            return ty;
        }
        if let Some(&answer) = found.get(&ty) {
            return answer;
        }
        let mut rebuilt = Type {
            primitives: said.primitives,
            flags: said.flags,
            opaque: said.opaque,
            environment: said.environment,
            minimum: said.minimum,
            maximum: said.maximum,
            strings: said.strings.to_vec(),
            layouts: said.layouts.to_vec(),
            classes: said.classes.to_vec(),
            builtins: said.builtins.to_vec(),
            functions: said.functions.to_vec(),
        };
        let mut is_changed = false;
        for part in &mut rebuilt.classes {
            for held in &mut part.contents {
                let said_of_contents = match *held {
                    TypeTable::NEVER => TypeTable::ANYTHING,
                    other => self.find_without_contents_that_are_never(other, found),
                };
                is_changed |= said_of_contents != *held;
                *held = said_of_contents;
            }
        }
        let answer = match is_changed {
            true => self.fragment.types.intern(rebuilt),
            false => ty,
        };
        found.insert(ty, answer);
        answer
    }

    fn find_value_of_store(&self, source: ClassMemberSource) -> Option<ExprId> {
        let ClassMemberSource::ThisStore(store) = source else {
            return None;
        };
        let assignment = match self.bound.parent_of_expr(store) {
            Parent::Expr(parent) if !matches!(self.hir[store].kind, ExprKind::Assign { .. }) => {
                parent
            }
            _ => store,
        };
        match self.hir[assignment].kind {
            ExprKind::Assign {
                op: None, value, ..
            } => Some(value),
            _ => None,
        }
    }

    fn find_last_value_of_store(&self, source: ClassMemberSource) -> Option<ExprId> {
        let mut value = self.find_value_of_store(source)?;
        while let ExprKind::Assign {
            op: None,
            value: inner,
            ..
        } = self.hir[value].kind
        {
            value = inner;
        }
        Some(value)
    }

    /// `this.startPlace = this.endPlace = this.findPlace()`
    fn find_call_of_store(&self, source: ClassMemberSource) -> Option<ExprId> {
        let value = self.find_last_value_of_store(source)?;
        matches!(self.hir[value].kind, ExprKind::Call(_)).then_some(value)
    }

    /// `this.options = options = readOptions(options)`, where the file declares `readOptions`.
    fn stores_value_of_its_file(&self, source: ClassMemberSource) -> bool {
        self.find_last_value_of_store(source)
            .is_some_and(|value| is_made_by_its_file(self.hir, self.bound, value))
    }

    /// A parameter, most likely one with a default: what the constructor makes itself is followed.
    fn stores_name(&self, source: ClassMemberSource) -> bool {
        let value = self.find_value_of_store(source);
        value.is_some_and(|value| matches!(self.hir[value].kind, ExprKind::Ident(_)))
    }

    fn find_default_of_store(&self, source: ClassMemberSource) -> Option<ExprId> {
        let value = self.find_value_of_store(source)?;
        match self.hir[value].kind {
            ExprKind::Binary {
                op: BinOp::Or | BinOp::Nullish,
                right,
                ..
            } => Some(right),
            _ => None,
        }
    }

    fn find_layout_of_parent(&mut self, parent: ClassParent) -> Option<LayoutId> {
        match parent {
            ClassParent::Declared(ClassDeclaration::Class(parent)) => {
                Some(self.class_layout(parent))
            }
            ClassParent::Declared(ClassDeclaration::Function(parent)) => {
                self.declare_constructor_function_layout(parent)
            }
            ClassParent::Library(parent) => {
                Some(self.fragment.declare_layout(LayoutKey::Library(parent)))
            }
        }
    }

    fn find_layout_of_written_type(&mut self, ty: CheckerTypeId) -> Option<LayoutId> {
        match self.queries.type_shape(ty).ok()?.kind {
            ShapeKind::Object => self.object_type_layout(ty),
            ShapeKind::Class(class) => Some(self.class_layout(class)),
            ShapeKind::ClassConstructor(_) => None,
            _ => None,
        }
    }

    fn set_field_origins(&mut self, fields: &mut [Field], supertypes: &[LayoutId]) {
        for field in fields {
            let Some(key) = field.key else {
                continue;
            };
            if field.flags.contains(FieldFlags::IS_PRIVATE) {
                continue;
            }
            let origin = supertypes.iter().find_map(|&supertype| {
                self.make_positions_of_fields(supertype);
                Some((supertype, self.find_field(supertype, key)?))
            });
            if let Some((origin_layout, origin_field)) = origin {
                field.origin_layout = Some(origin_layout);
                field.origin_field = Some(origin_field);
            }
        }
    }

    fn record_type_arguments_of_base(&mut self, class: ClassRef, base: ClassRef) {
        for inherited in self.queries.base_types_of_class(class).unwrap_or_default() {
            if let Ok(pairs) = self.queries.class_type_arguments(base, inherited) {
                self.record_type_arguments(pairs);
            }
        }
    }

    pub(super) fn record_type_arguments_of_class_types(&mut self) {
        let mut recorded: FxHashSet<(ClassRef, CheckerTypeId)> = FxHashSet::default();
        while !self.layouts.class_types.is_empty() {
            for (class, ty) in core::mem::take(&mut self.layouts.class_types) {
                if recorded.insert((class, ty))
                    && let Ok(pairs) = self.queries.class_type_arguments(class, ty)
                {
                    self.record_type_arguments(pairs);
                }
            }
        }
    }

    fn record_heritage_flows(&mut self, class: ClassRef, base: Option<ClassRef>) {
        if let Some(base) = base {
            let derived_type = self.find_class_function_type(class);
            let base_type = self.find_class_function_type(base);
            self.fragment
                .add_function_type_edge(derived_type, base_type);
            self.record_type_arguments_of_base(class, base);
        }
        let Ok(instance) = self.queries.declared_class_type(class) else {
            return;
        };
        let hir = self.hir;
        let mut inherited: SmallVec<[CheckerTypeId; 2]> = SmallVec::new();
        match base {
            Some(base) => {
                if let Ok(base) = self.queries.declared_class_type(base) {
                    self.record_base_class_flow(instance, base);
                }
            }
            None => inherited.extend(self.queries.base_types_of_class(class).unwrap_or_default()),
        }
        for node in hir.ids(hir[class.class].implements) {
            inherited.extend(self.queries.written_type(node).written());
        }
        for inherited in inherited {
            self.record_heritage_flow(instance, inherited);
        }
    }

    fn is_stored_as_property(&self, function: FnId) -> bool {
        let FnOwner::Expr(expression) = self.bound.fns[function.idx()].owner else {
            return false;
        };
        match self.bound.parent_of_expr(expression) {
            Parent::Prop(_) => true,
            Parent::Expr(parent) => match self.hir[parent].kind {
                ExprKind::Assign {
                    op: None,
                    target,
                    value,
                } => {
                    let is_member = matches!(
                        self.hir[target].kind,
                        ExprKind::Dot { .. } | ExprKind::Index { .. }
                    );
                    value == expression && is_member
                }
                _ => false,
            },
            _ => false,
        }
    }

    fn find_declared_this_layout(&mut self, function: FunctionRef) -> Option<LayoutId> {
        if self.is_stored_as_property(function.function) {
            return None;
        }
        let signature = self.queries.function_signature(function);
        let ty = signature.this_type.written.written()?;
        self.find_layout_of_written_type(ty)
    }

    fn define_constructor_function_layout(
        &mut self,
        layout: LayoutId,
        function: FunctionRef,
        constructor: Option<FunctionId>,
    ) {
        let node = self.hir[function.function];
        let declared_this = self.find_declared_this_layout(function);
        let supertypes: Supertypes = declared_this
            .into_iter()
            .filter(|&it| it != layout)
            .collect();
        let mut fields = super::own_fields(self, layout).as_slice().to_vec();
        self.set_field_origins(&mut fields, &supertypes);
        let parent = self.queries.constructor_function_parent(function);
        let base = parent.and_then(|parent| self.find_layout_of_parent(parent));
        let base = base.filter(|&it| it != layout);
        let mut flags = LayoutFlags::IS_CONSTRUCTOR_FUNCTION;
        if base.is_none()
            && let Some(parent) = self.queries.unknown_parent_of_function(function)
        {
            flags |= LayoutFlags::HAS_HERITAGE;
            self.note_names_of_heir(layout, ClassDeclaration::Function(function), parent);
        }
        let definition = Layout {
            kind: LayoutKind::Instance,
            name: node
                .name
                .is_some()
                .then(|| self.intern_own_name(function.function)),
            module: Some(self.module_id()),
            position: node.start,
            base,
            constructor,
            fields,
            flags,
            ..Layout::default()
        };
        self.fragment.define_layout(layout, definition);
        for supertype in supertypes {
            self.add_conversion(layout, supertype);
        }
    }

    /// The names speak for the class that the heir is below.
    fn note_names_of_heir(
        &mut self,
        heir: LayoutId,
        class: ClassDeclaration,
        parent: UnknownParent,
    ) {
        for name in self.queries.names_used_off_instances(class) {
            let name = self.name_key(name);
            if can_be_field(self, name) {
                let parent_is_parameter = parent == UnknownParent::Parameter;
                self.fragment.note_name_of_heir(NameOfHeir {
                    heir,
                    parent_is_parameter,
                    name,
                });
            }
        }
    }

    pub(in crate::lower) fn declare_constructor_function_layout(
        &mut self,
        function: FunctionRef,
    ) -> Option<LayoutId> {
        let node = &self.queries.files().hir(function.file)[function.function];
        if !matches!(node.kind, FnKind::Decl | FnKind::Expr)
            || !hir::has_body(node)
            || node.flags.intersects(Flags::ASYNC | Flags::GENERATOR)
        {
            return None;
        }
        self.queries.constructor_function_shape(function)?;
        // `this` of such a body is the exports of its module.
        let wrapped = self.inputs.modules.wrapped();
        if (wrapped.of_callback(function.file, function.function)).is_some_and(|it| it.reads_this) {
            return None;
        }
        if function.file == self.file {
            match module::library_function_form(self, function.function) {
                Some(LibraryFunctionForm::Method | LibraryFunctionForm::NakedConstructor) => {
                    return None;
                }
                Some(LibraryFunctionForm::Constructor) | None => {}
            }
        }
        let key = LayoutKey::ConstructorFunction(function);
        Some(self.fragment.declare_layout(key))
    }

    pub(crate) fn constructor_function_layout(
        &mut self,
        function: FunctionRef,
    ) -> Option<LayoutId> {
        let layout = self.declare_constructor_function_layout(function)?;
        if function.file == self.file && !self.fragment.is_layout_defined(layout) {
            let is_never_made = self.decisions().is_dead_function(function.function)
                || known_call::is_left_out(self, self.file, function.function);
            let constructor = match is_never_made {
                true => None,
                false => Some(self.reference_function(FunctionKey::Source(function))),
            };
            self.define_constructor_function_layout(layout, function, constructor);
        }
        Some(layout)
    }

    fn find_field_key(
        &mut self,
        owner: LayoutId,
        home: FileId,
        entry: &ClassMember,
    ) -> Option<(PropertyKeyId, FieldFlags)> {
        match entry.name {
            MemberName::String(name) => {
                let key = self.name_key(name);
                can_be_field(self, key).then_some((key, FieldFlags::default()))
            }
            MemberName::Private(name) => {
                let text = match entry.source {
                    ClassMemberSource::Member(member) => {
                        self.intern_private_name_of_member(home, member, name)
                    }
                    _ => self.intern_bytes(written_name(self.queries.atom_bytes(name))),
                };
                let key = self.private_key_of_text(owner, text);
                Some((key, FieldFlags::IS_PRIVATE))
            }
            MemberName::Symbol(name) => {
                let key = self.created_symbol_key(name)?;
                Some((key, FieldFlags::default()))
            }
        }
    }

    pub(super) fn compute_class_fields(&mut self, layout: LayoutId, class: ClassRef) -> OwnFields {
        let files = self.queries.files();
        let (hir, bound) = (files.hir(class.file), files.bound(class.file));
        let shape = self.queries.class_shape(class);
        let home = class.file;
        let mut fields = OwnFields::default();
        if class::has_instance_brand(hir, bound, class.class) {
            let token = Type::opaque(OpaqueKind::ClassToken);
            let token = self.fragment.types.intern(token);
            fields.add(Field {
                key: Some(self.hidden_key(layout, b"class brand")),
                declared: DeclaredType::from_compiler(token),
                flags: FieldFlags::IS_REQUIRED
                    | FieldFlags::IS_PRIVATE
                    | FieldFlags::IS_HIDDEN
                    | FieldFlags::IS_BRAND
                    | FieldFlags::IS_IMMUTABLE
                    | if class::brand_is_of_methods(hir, bound, class.class) {
                        FieldFlags::IS_BRAND_OF_METHODS
                    } else {
                        FieldFlags::default()
                    },
                ..Field::default()
            });
        }
        let written_private_field_count = fields.as_slice().len()
            + count_private_fields(shape)
            + instance_accessor_members(hir, class.class).count();
        let limit = self.inputs.limits.get(LimitId::FieldsInKeyOrder);
        let owner = StateOwner::Class(class.class);
        let mut states = self.private_state_fields(layout, home, owner);
        states.truncate(limit.saturating_sub(written_private_field_count as u64) as usize);
        let private_field_count = written_private_field_count + states.len();
        let public_capacity = limit.saturating_sub(private_field_count as u64);
        self.add_named_fields(&mut fields, home, layout, shape, None, public_capacity);
        for member in instance_accessor_members(hir, class.class) {
            let flags = FieldFlags::IS_REQUIRED | FieldFlags::IS_PRIVATE;
            let (key, flags) = match hir.runtime_member_key(member) {
                PropKey::Private(name) => {
                    let text = self.intern_private_name_of_member(home, member, name);
                    (self.private_key_of_text(layout, text), flags)
                }
                PropKey::None | PropKey::Name(_) | PropKey::Computed(_) => {
                    let text = format!("#{}", member.0 - hir[class.class].members.start);
                    let key = self.hidden_key(layout, text.as_bytes());
                    (key, flags | FieldFlags::IS_HIDDEN)
                }
            };
            let source = ClassMemberSource::Member(member);
            let declared = match shape.members.iter().find(|entry| entry.source == source) {
                Some(entry) => self.create_field_position(home, entry.types),
                None => DeclaredType::untyped(),
            };
            let storage = Field {
                key: Some(key),
                declared,
                flags,
                ..Field::default()
            };
            fields.add_accessor_storage(member, storage);
        }
        for state in states {
            fields.add(state);
        }
        let count = fields.as_slice().len() as u64;
        if count > limit && class.file == self.file {
            let position = class_position(&hir[class.class]);
            let span = self.span_at(position);
            let (limit, count) = (limit.to_string(), count.to_string());
            let purpose = LimitId::FieldsInKeyOrder.purpose();
            let arguments = [purpose.as_bytes(), limit.as_bytes(), count.as_bytes()];
            self.diagnostics
                .report(Code::ProgramLimitExceeded, span, &arguments);
        }
        fields.finish()
    }

    pub(super) fn compute_constructor_function_fields(
        &mut self,
        function: FunctionRef,
    ) -> OwnFields {
        let Some(shape) = self.queries.constructor_function_shape(function) else {
            return OwnFields::default();
        };
        let key = LayoutKey::ConstructorFunction(function);
        let (home, layout) = (function.file, self.fragment.declare_layout(key));
        let limit = self.inputs.limits.get(LimitId::FieldsInKeyOrder);
        let declared_this = self.find_declared_this_type(function);
        let owner = StateOwner::Function(function.function);
        let mut states = self.private_state_fields(layout, home, owner);
        states.truncate(limit as usize);
        let public_capacity = limit - states.len() as u64;
        let mut fields = OwnFields::default();
        self.add_named_fields(
            &mut fields,
            home,
            layout,
            shape,
            declared_this,
            public_capacity,
        );
        for state in states {
            fields.add(state);
        }
        fields.finish()
    }

    pub(in crate::lower) fn find_base_class(&mut self, derived: ClassRef) -> Option<ClassRef> {
        let extends = self.hir[derived.class].extends.some()?;
        let ty = self.queries.expression_type(extends).ok()?;
        match self.queries.type_shape(ty).ok()?.kind {
            ShapeKind::ClassConstructor(base) if base != derived => Some(base),
            ShapeKind::ClassConstructor(_) => None,
            _ => {
                let base = (self.queries.only_class_stored_in_variable(extends))
                    .or_else(|| self.find_class_exported_by_inner_module(extends));
                base.filter(|&base| base != derived)
            }
        }
    }

    /// The class that a module of a bundle exports as a whole, where `heritage` holds the result of its require.
    fn find_class_exported_by_inner_module(&mut self, heritage: ExprId) -> Option<ClassRef> {
        let (hir, bound, modules) = (self.hir, self.bound, self.inputs.modules);
        if modules.wrapped().of_file(self.file).is_empty() {
            return None;
        }
        let mut circle = CircleOfNames::default();
        let mut required = hir.skip_type_assertions(heritage);
        while let (ExprKind::Ident(_), Binding::Symbol(symbol)) =
            (hir[required].kind, bound.binding(required))
        {
            let BindingInitializer::Expression(initializer) =
                bound.binding_initializer(hir, symbol)
            else {
                return None;
            };
            if circle.is_closed_by(symbol) {
                return None;
            }
            required = hir.skip_type_assertions(initializer);
        }
        let inner = modules
            .wrapped()
            .of_call(self.queries.files(), self.file, required)?;
        if inner.kind != InnerModuleKind::CommonJs {
            return None;
        }
        let module = ModuleRef::Inner {
            file: self.file,
            callback: inner.callback,
        };
        let exported = modules.commonjs().replacing_value(module)?;
        let ty = self.queries.expression_type(exported).ok()?;
        match self.queries.type_shape(ty).ok()?.kind {
            ShapeKind::ClassConstructor(class) => Some(class),
            _ => self.queries.only_class_stored_in_variable(exported),
        }
    }

    fn find_several_parents(&mut self, derived: ClassRef) -> Vec<ClassRef> {
        let Some(extends) = self.hir[derived.class].extends.some() else {
            return Vec::new();
        };
        let Ok(ty) = self.queries.predicted_expression_type(extends) else {
            return Vec::new();
        };
        let most = MOST_PARENTS_THAT_A_CLASS_HAS_ROOM_FOR;
        let members = match self.queries.type_shape(ty).map(|shape| shape.kind) {
            Ok(ShapeKind::Union(members)) => members,
            Ok(ShapeKind::ClassConstructor(parent)) if parent != derived => return vec![parent],
            Ok(ShapeKind::TypeVariable { .. }) => {
                let mut parents = self.queries.classes_handed_to_mixin(extends, most);
                parents.retain(|&parent| parent != derived);
                return parents;
            }
            _ => {
                let mut parents = self.queries.classes_stored_in_variable(extends, most);
                parents.retain(|&parent| parent != derived);
                return parents;
            }
        };
        let parents =
            members
                .iter()
                .filter_map(|&member| match self.queries.type_shape(member).ok()?.kind {
                    ShapeKind::ClassConstructor(parent) if parent != derived => Some(parent),
                    _ => None,
                });
        let parents: Vec<ClassRef> = parents.collect();
        match parents.len() > most {
            true => Vec::new(),
            false => parents,
        }
    }

    fn compute_static_fields(&mut self, layout: LayoutId, class: ClassRef) -> Vec<StaticField> {
        let hir = self.hir;
        let shape = self.queries.class_shape(class);
        let plan = self.class_plan(class.class);
        let defined: FxHashSet<MemberId> = (plan.static_elements.iter())
            .filter_map(|element| match *element {
                ClassElement::Field { member, .. } => Some(member),
                _ => None,
            })
            .collect();
        let is_defined = |node: MemberId| defined.contains(&node);
        let mut static_fields = Vec::new();
        let mut keys = FxHashSet::default();
        let names_of_functions: FxHashSet<MemberName> = shape
            .members
            .iter()
            .filter(|entry| entry.is_static && entry.kind != ObjectMemberKind::Field)
            .map(|entry| entry.name)
            .collect();
        for entry in shape.members.iter().filter(|entry| entry.is_static) {
            match entry.kind {
                ObjectMemberKind::Field if !names_of_functions.contains(&entry.name) => {}
                _ => continue,
            }
            let node = match entry.source {
                ClassMemberSource::Member(node) if is_defined(node) => node,
                _ => continue,
            };
            if class::has_private_static_storage(hir, node) {
                continue;
            }
            let Some((key, _)) = self.find_field_key(layout, class.file, entry) else {
                continue;
            };
            if keys.insert(key) {
                let slot = ClassSlot::StaticField(node);
                static_fields.push(StaticField {
                    key,
                    variable: self.ensure_variable(VariableKey::ClassSlot { class, slot }),
                });
            }
        }
        for property in self.added_statics(class) {
            let key = self.name_key(self.bound.symbol(property).name);
            if can_be_field(self, key) && keys.insert(key) {
                let variable = VariableKey::AddedStatic(Sym {
                    file: class.file,
                    id: property,
                });
                static_fields.push(StaticField {
                    key,
                    variable: self.ensure_variable(variable),
                });
            }
        }
        static_fields
    }

    /// The names that plain assignments add to a class without heritage, in the order of the first
    /// assignment of each. Until one has run the field is absent, as before its initializer.
    fn added_statics(&self, class: ClassRef) -> Vec<SymbolId> {
        if class.file != self.file || class::is_derived_class(self.hir, class.class) {
            return Vec::new();
        }
        let owner = self.bound.class_symbol[class.class.idx()];
        let mut added: Vec<(ExprId, SymbolId)> = Vec::new();
        for &(name, property) in self.bound.table(self.bound.symbol(owner).exports) {
            let decls = self.bound.symbol(property).decls;
            let is_assigned = |decl: &Decl| match *decl {
                Decl::Expando(expression) => {
                    matches!(self.hir[expression].kind, ExprKind::Assign { .. })
                }
                _ => false,
            };
            if let Some(&Decl::Expando(first)) = decls.first()
                && decls.iter().all(is_assigned)
                && name != known::assignment_declaration
                && !is_name_of_functions(name)
            {
                added.push((first, property));
            }
        }
        added.sort_unstable();
        added.into_iter().map(|(_, property)| property).collect()
    }

    pub(in crate::lower) fn class_with_added_static(&self, property: SymbolId) -> ClassRef {
        let owner = self.bound.symbol(self.bound.symbol(property).parent);
        let class = owner.decls.iter().find_map(|decl| match *decl {
            Decl::Class(class) => Some(class),
            _ => None,
        });
        ClassRef {
            file: self.file,
            class: class.expect("a static field is added to a class"),
        }
    }

    pub(super) fn define_remaining_class_layouts(&mut self) {
        let (hir, bound) = (self.hir, self.bound);
        for class in (0..hir.classes.len() as u32).map(ClassId) {
            let is_ambient = hir[class].flags.contains(Flags::AMBIENT);
            if is_ambient
                || bound.class_scope[class.idx()].is_none()
                || self.is_class_of_other_part(class)
            {
                continue;
            }
            let reference = ClassRef {
                file: self.file,
                class,
            };
            let layout = self.class_layout(reference);
            if !self.fragment.is_layout_defined(layout) {
                let constructor = self.constructor_of_class_evaluated_elsewhere(class);
                define_class_layout(self, class, constructor);
            }
        }
        for function in (0..hir.fns.len() as u32).map(FnId) {
            if self.is_of_other_part(function) {
                continue;
            }
            let reference = FunctionRef {
                file: self.file,
                function,
            };
            if let Some(layout) = self.declare_constructor_function_layout(reference)
                && !self.fragment.is_layout_defined(layout)
            {
                self.define_constructor_function_layout(layout, reference, None);
            }
        }
    }
}

pub(in crate::lower) fn private_key(
    file: &mut FileLowering<'_, '_, '_, '_>,
    owner: LayoutId,
    name: PrivateNameId,
) -> PropertyKeyId {
    let text = file.intern_private_name(file.file, name);
    file.private_key_of_text(owner, text)
}

pub(in crate::lower) fn private_state_key(
    file: &mut FileLowering<'_, '_, '_, '_>,
    owner: LayoutId,
    home: FileId,
    state: SymbolId,
) -> PropertyKeyId {
    let text = file.intern_private_state_name(home, state);
    file.private_key_of_text(owner, text)
}

pub(in crate::lower) fn class_position(node: &hir::Class) -> u32 {
    match node.name.is_some() {
        true => node.name_pos,
        false => node.start,
    }
}

fn count_private_fields(shape: &ClassShape<'_>) -> usize {
    let members = shape.members.iter();
    members
        .filter(|entry| !entry.is_static && entry.kind == ObjectMemberKind::Field)
        .filter(|entry| match entry.name {
            MemberName::Private(_) => true,
            MemberName::String(_) | MemberName::Symbol(_) => false,
        })
        .count()
}

fn instance_accessor_members(
    hir: &hir::File<'_>,
    class: ClassId,
) -> impl Iterator<Item = MemberId> {
    class::runtime_members(hir, class).filter(move |&member| {
        let node = hir[member];
        class::is_auto_accessor(hir, member)
            && !node.flags.contains(Flags::STATIC)
            && !class::is_declaration_only(hir, member)
    })
}

pub(in crate::lower) fn define_class_layout(
    file: &mut FileLowering<'_, '_, '_, '_>,
    class: ClassId,
    constructor: Option<FunctionId>,
) -> LayoutId {
    let reference = ClassRef {
        file: file.file,
        class,
    };
    let layout = file.class_layout(reference);
    if file.fragment.is_layout_defined(layout) {
        debug_assert!(false, "a class is defined once");
        return layout;
    }
    let node = file.hir[class];
    let base_class = file.find_base_class(reference);
    let is_defined = |file: &FileLowering<'_, '_, '_, '_>, parent: ClassRef| {
        constructor.is_some() || file.has_module(parent.file)
    };
    let is_parent_left_out = base_class.is_some_and(|base| !is_defined(file, base));
    let base_class = base_class.filter(|_| !is_parent_left_out);
    let base = match base_class {
        Some(base) => Some(file.class_layout(base)),
        None if is_parent_left_out => None,
        None => {
            let is_of_program = file.source == SourceKind::Program;
            let parent = file.queries.class_parent(reference);
            let parent = parent.filter(|&parent| match parent {
                ClassParent::Declared(ClassDeclaration::Class(parent)) => {
                    is_of_program && is_defined(file, parent)
                }
                ClassParent::Declared(ClassDeclaration::Function(parent)) => {
                    is_of_program || file.has_module(parent.file)
                }
                ClassParent::Library(_) => is_of_program,
            });
            parent.and_then(|parent| file.find_layout_of_parent(parent))
        }
    };
    let base = base.filter(|&it| it != layout);
    let mut supertypes: Supertypes = base.into_iter().collect();
    if base.is_none() && !is_parent_left_out {
        for parent in file.find_several_parents(reference) {
            let parent_layout = file.class_layout(parent);
            if is_defined(file, parent) && !supertypes.contains(&parent_layout) {
                supertypes.push(parent_layout);
            }
        }
    }
    if supertypes.is_empty()
        && let Some(parent) = file.queries.unknown_parent_of_class(reference)
    {
        file.note_names_of_heir(layout, ClassDeclaration::Class(reference), parent);
    }
    for written in file.hir.ids(node.implements) {
        if let Some(ty) = file.queries.written_type(written).written()
            && let Some(implemented) = file.find_layout_of_written_type(ty)
            && implemented != layout
            && !supertypes.contains(&implemented)
        {
            supertypes.push(implemented);
        }
    }
    let mut fields = super::own_fields(file, layout).as_slice().to_vec();
    file.set_field_origins(&mut fields, &supertypes);
    let flags = match class::is_derived_class(file.hir, class) {
        true => LayoutFlags::HAS_HERITAGE,
        false => LayoutFlags::default(),
    };
    let definition = Layout {
        kind: LayoutKind::Instance,
        name: node.name.is_some().then(|| file.intern_class_name(class)),
        module: Some(file.module_id()),
        position: class_position(&node),
        base,
        constructor,
        fields,
        static_fields: file.compute_static_fields(layout, reference),
        flags,
        ..Layout::default()
    };
    file.fragment.define_layout(layout, definition);
    for supertype in supertypes {
        file.add_conversion(layout, supertype);
    }
    file.record_heritage_flows(reference, base_class);
    layout
}

#[cfg(test)]
mod tests {
    use bun_sema::hir::StmtKind;
    use bun_sema::program::Files;

    use crate::compile::testing::lower_program_without;
    use crate::ir::FunctionId;
    use crate::ir::generated::{LayoutFlags, LayoutKind};
    use crate::lower::LeftOutDeclarations;

    const PROGRAM: &str = "export function Kept(x) { this.x = x; }
export const dropped = function Dropped(y) { this.y = y; }, made = [new Kept(1), new dropped(2)];
";

    fn leave_out_variables(files: &Files<'_>) -> LeftOutDeclarations {
        let file = files.entry_points()[0];
        let hir = files.hir(file);
        let mut left_out = LeftOutDeclarations::default();
        for statement in hir.ids(hir.body) {
            if let StmtKind::Var(_) = hir[statement].kind {
                left_out.leave_out_statement(file, hir, statement);
            }
        }
        left_out
    }

    #[test]
    fn functions_stored_as_methods_have_no_layout() {
        const PROGRAM: &str = "function setScope() { this.scope = 1; }
function _call() { this.called = 1; }
function make() { this.made = 1; }
function e() { this.short = 1; }
function lru() { this.size = 1; }
function point() { this.x = 1; }
exports.setScope = setScope;
exports.all = { setScope: setScope, _call, get setScope() { return setScope; }, call: () => _call };
exports.Made = make;
exports.short = e;
module.exports = lru;
exports.point = point;
exports.origin = new point();
";
        let lowered =
            lower_program_without(&[("a.cjs", PROGRAM)], |_| LeftOutDeclarations::default());
        let fragment = &lowered[0].1.fragment;
        let layouts = fragment.layouts.iter().map(|(_, layout)| layout);
        let of_functions =
            layouts.filter(|layout| layout.flags.contains(LayoutFlags::IS_CONSTRUCTOR_FUNCTION));
        assert_eq!(of_functions.count(), 4);
    }

    fn what_constructors_are(program: &str) -> Vec<String> {
        let lowered =
            lower_program_without(&[("a.js", program)], |_| LeftOutDeclarations::default());
        let fragment = &lowered[0].1.fragment;
        let functions = fragment.functions.iter();
        let functions = functions.map(|(_, it)| format!("{:?} {:?}", it.flags, it.this_type));
        let all = &fragment.layouts;
        let layouts = all.iter().filter(|(_, it)| it.kind == LayoutKind::Instance);
        let layouts = layouts.map(|(_, it)| {
            let base = it
                .base
                .and_then(|base| all.iter().find(|(id, _)| *id == base));
            let of_base = base.map(|(_, base)| base.fields.len());
            format!("{:?} {} {of_base:?}", it.flags, it.fields.len())
        });
        functions.chain(layouts).collect()
    }

    /// `P` is a path of names and `Q` the same object behind as many constants.
    fn program_with_path(length: usize, text: &str) -> String {
        let mut program = String::from("const ns = {}; let p = ns;\n");
        let mut path = String::from("ns");
        for at in 1..=length {
            program += &format!("p.x{at} = {{}}; p = p.x{at};\n");
            path += &format!(".x{at}");
        }
        program += "const a1 = ns.x1;\n";
        for at in 2..=length {
            program += &format!("const a{at} = a{}.x{at};\n", at - 1);
        }
        program += "function A() { this.aa = 1; } A.prototype.m = function () { return 1; };\n";
        program += "function B() { this.bb = 'x'; this.bc = 1; } B.prototype.m = function () { return 2; };\n";
        let text = text.replace("Q.", &format!("a{length}."));
        program + &text.replace("P.", &format!("{path}."))
    }

    #[test]
    fn what_is_known_of_a_path_is_the_same_behind_many_names() {
        const PROGRAMS: [&str; 7] = [
            "P.V = function F() { this.a = 1; this.b = 2; }; Q.V = function G() { this.b = 'x'; }; new P.V(); class D extends P.V { constructor() { super(); } } new D();",
            "P.V = function F() { this.q = 1; }; P.V.prototype = Object.create(A.prototype); Q.V.prototype = Object.create(B.prototype); new P.V().m();",
            "P.V = function F() { this.q = 1; }; Object.setPrototypeOf(P.V.prototype, A.prototype); Object.setPrototypeOf(Q.V.prototype, B.prototype); new P.V().m();",
            "function make(parent) { function Child() { this.c = 1; } Child.prototype = Object.create(parent.prototype); return new Child(); } P.make = make; make(A).m(); Q.make(B).m();",
            "P.V = function F() { this.init(); }; P.V.prototype.init = function I() { this.a = 1; }; Q.V.prototype.init = function J() { this.b = 'x'; }; new P.V();",
            "P.V = function F() { Q.V.init.apply(this, arguments); }; P.V.init = function I() { this.a = 1; this.b = 2; }; new Q.V(1);",
            "function G() { this.g = 1; } P.V = G; Q.V.prototype = A.prototype; function C() { this.c = 1; } C.prototype = Object.create(G.prototype); new C().m();",
        ];
        for text in PROGRAMS {
            let few = what_constructors_are(&program_with_path(10, text));
            let many = what_constructors_are(&program_with_path(70, text));
            assert_eq!(many, few, "{text}");
        }
    }

    #[test]
    fn a_circle_of_names_behind_many_ends_the_walk() {
        let mut text = String::from("const y0 = y1.x; const y1 = y0.x; const t0 = y0.w;\n");
        for at in 1..=40 {
            text += &format!("const t{at} = t{}.w;\n", at - 1);
        }
        text += "t40.V = function F() { this.a = 1; }; new t40.V();\n";
        assert!(!what_constructors_are(&text).is_empty());
    }

    #[test]
    fn the_class_behind_many_names_is_the_parent() {
        let program = |length: usize| {
            let mut text = String::from(
                "var b0; function start() { b0 = class { constructor() { this.b = 1; } }; } start();\n",
            );
            for at in 1..=length {
                text += &format!("const b{at} = b{};\n", at - 1);
            }
            text +=
                &format!("class D extends b{length} {{ m() {{ return this.b; }} }} new D().m();");
            text
        };
        let few = what_constructors_are(&program(10));
        assert_eq!(what_constructors_are(&program(70)), few);
    }

    #[test]
    fn a_prototype_object_behind_many_names_has_each_of_its_constructors() {
        let program = |length: usize| {
            let mut text =
                String::from("const p0 = { m() { return this.a; }, set(v) { this.a = v; } };\n");
            for at in 1..=length {
                text += &format!("const p{at} = p{};\n", at - 1);
            }
            text += "function F() { this.a = 1; this.b = 2; } F.prototype = p0;\n";
            text += "function G() { this.b = 'x'; this.a = []; this.c = 0; }\n";
            text += &format!("G.prototype = p{length};\nnew F().m(); new G().m();\n");
            text
        };
        let few = what_constructors_are(&program(10));
        assert_eq!(what_constructors_are(&program(70)), few);
    }

    #[test]
    fn layout_names_only_a_constructor_that_the_file_defines() {
        let lowered = lower_program_without(&[("a.js", PROGRAM)], leave_out_variables);
        assert_eq!(lowered.len(), 1);
        let fragment = &lowered[0].1.fragment;
        let layouts = fragment.layouts.iter().map(|(_, layout)| layout);
        let constructors: Vec<Option<FunctionId>> = layouts
            .filter(|layout| layout.flags.contains(LayoutFlags::IS_CONSTRUCTOR_FUNCTION))
            .map(|layout| layout.constructor)
            .collect();
        let [Some(kept), None] = constructors.as_slice() else {
            panic!("Kept is lowered and Dropped is not: {constructors:?}");
        };
        let mut defined = fragment.functions.iter();
        assert!(defined.any(|(function, _)| function == kept));
    }
}
