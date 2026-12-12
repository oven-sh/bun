use super::answers::{
    ClassDeclaration, ClassMember, ClassMemberSource, ClassRef, ClassShape, FunctionRef, GaveUp,
    MemberForm, MemberName, ObjectMemberKind, PositionTypes,
};
use super::class_stores::{
    BindingStore, BindingStoreKind, DefinedName, StoreForm, StoreIndex, ThisOwner, WrittenStores,
    find_prototype_object_held_by, find_stored_function, is_prototype_property,
    prototype_object_symbol,
};
use super::queries::Queries;
use crate::atom::{Atom, known};
use crate::bind::decorator_metadata::is_legacy_decorated_member;
use crate::bind::{Bound, Decl, FnOwner, Parent, SymbolId};
use crate::hir::{
    self, ClassId, ExprId, ExprKind, ExprTag, Flags, FnId, FnKind, MemberId, MemberKey, MemberKind,
    ModifierKind, PatKind, PropKey, TypeNodeId, has_body,
};
use crate::program::{FileId, Sym};
use crate::types::TypeId;
use crate::util::{FxHashMap, FxHashSet, SharedSort};
use std::cell::OnceCell;

/// A method that stores so many fields beside those of the constructor fills its objects: `init`, `reset`.
const FEWEST_FIELDS_OF_INITIALIZER: usize = 4;

#[derive(Copy, Clone, PartialEq, Eq, Hash)]
enum StorePlace {
    Instance,
    Prototype,
    Class,
}

struct StoreCandidate {
    name: Atom,
    kind: ObjectMemberKind,
    place: StorePlace,
    store: ExprId,
    value: ExprId,
    form: StoreForm,
    is_in_every_construction: bool,
    defined: MemberForm,
    is_stored_by_callee: bool,
    birth: u32,
}

impl StoreCandidate {
    fn source(&self) -> ClassMemberSource {
        match self.place {
            StorePlace::Instance => ClassMemberSource::ThisStore(self.store),
            StorePlace::Prototype => ClassMemberSource::PrototypeStore(self.store),
            StorePlace::Class => ClassMemberSource::StaticStore(self.store),
        }
    }

    fn is_of_constructor_function(&self) -> bool {
        match self.place {
            StorePlace::Instance => self.form == StoreForm::Plain,
            StorePlace::Prototype => true,
            StorePlace::Class => false,
        }
    }
}

struct StoreCandidates {
    stores: Vec<StoreCandidate>,
    prototype_accessor_names: FxHashSet<Atom>,
    /// What is defined under them is not seen: an accessor may stand in the place of the field.
    names_defined_on_prototype: FxHashSet<Atom>,
}

#[derive(Default)]
struct ComputedNames {
    has_instance_name: bool,
}

impl<'c, 'p, 's> Queries<'c, 'p, 's> {
    pub(super) fn compute_class_shape(&mut self, class: ClassRef) -> &'c ClassShape<'c> {
        let declaration = ClassDeclaration::Class(class);
        let ClassRef { file, class } = class;
        let (hir, bound) = (self.c.hir(file), self.c.bound(file));
        let mut members = Vec::new();
        self.add_parameter_properties(file, class, &mut members);
        let computed = self.add_written_members(file, class, &mut members);
        let mut names_stored_in_prototype = Vec::new();
        if bound.runtime.is_computed() {
            let index = self.store_index(file);
            let mut candidates = store_candidates(
                hir,
                bound,
                &index,
                &[ThisOwner::Instance(class), ThisOwner::Static(class)],
                bound.declared_symbol(Decl::Class(class)).some(),
                bound.inner_class_symbol(class).some(),
            );
            move_stores_of_setters(hir, class, &mut candidates.stores);
            names_stored_in_prototype = self.names_stored_in_prototype(&candidates);
            self.add_stores(file, &mut members, candidates);
        }
        self.arena.alloc(ClassShape {
            declaration,
            members: self.list(&members),
            names_stored_in_prototype: self.list(&names_stored_in_prototype),
            has_computed_instance_name: computed.has_instance_name,
        })
    }

    fn find_fields_stored_by_methods(
        &mut self,
        FunctionRef { file, function }: FunctionRef,
        candidates: &StoreCandidates,
        own_names: &FxHashSet<Atom>,
    ) -> Vec<StoreCandidate> {
        let (hir, bound) = (self.c.hir(file), self.c.bound(file));
        let index = self.store_index(file);
        let mut known_names = own_names.clone();
        known_names.extend(candidates.stores.iter().map(|store| store.name));
        let mut names: FxHashSet<Atom> = FxHashSet::default();
        let mut stores = Vec::new();
        for method in &candidates.stores {
            if method.place != StorePlace::Prototype {
                continue;
            }
            let Some(method) = find_stored_function(hir, bound, method.value) else {
                continue;
            };
            for store in index.this_stores_of(ThisOwner::Function(method)) {
                if known_names.contains(&store.name) {
                    continue;
                }
                names.insert(store.name);
                stores.push(StoreCandidate {
                    name: store.name,
                    kind: ObjectMemberKind::Field,
                    place: StorePlace::Instance,
                    store: store.assign,
                    value: store.value,
                    form: store.form,
                    is_in_every_construction: false,
                    defined: store.defined,
                    is_stored_by_callee: true,
                    birth: u32::MAX,
                });
            }
        }
        if names.len() > own_names.len() {
            return Vec::new();
        }
        let constructor = bound.declared_symbol(Decl::Fn(function)).some();
        let names_on_prototype = match stores.iter().any(|store| is_under_computed_key(hir, store)) {
            true => self.symbols_stored_on_prototype(file, constructor),
            false => FxHashSet::default(),
        };
        stores.retain(|store| !names_on_prototype.contains(&store.name));
        stores
    }

    fn symbols_stored_on_prototype(
        &mut self,
        file: FileId,
        constructor: Option<SymbolId>,
    ) -> FxHashSet<Atom> {
        let mut names = FxHashSet::default();
        let Some(constructor) = constructor else {
            return names;
        };
        let (hir, bound) = (self.c.hir(file), self.c.bound(file));
        let expressions = self.c.exprs_by_kind(file);
        for &assign in expressions.of(ExprTag::Assign) {
            let ExprKind::Assign { target, .. } = hir[assign].kind else {
                continue;
            };
            let Some((object, MemberKey::Computed(key))) = hir.member_key(target) else {
                continue;
            };
            let object = hir.skip_type_assertions(object);
            let object = find_prototype_object_held_by(hir, bound, object).unwrap_or(object);
            if prototype_object_symbol(hir, bound, object) == Some(constructor) {
                names.extend(self.symbol_member_name(file, key));
            }
        }
        names
    }

    pub(super) fn compute_constructor_function_shape(
        &mut self,
        function: FunctionRef,
    ) -> Option<&'c ClassShape<'c>> {
        let declaration = ClassDeclaration::Function(function);
        let FunctionRef { file, function } = function;
        let (hir, bound) = (self.c.hir(file), self.c.bound(file));
        if !can_be_constructor_function(&hir[function]) || !bound.runtime.is_computed() {
            return None;
        }
        let written = self.c.written_stores(file);
        if is_written_as_method(hir, bound, written, function) {
            return None;
        }
        let index = self.store_index(file);
        let mut candidates = store_candidates(
            hir,
            bound,
            &index,
            &[ThisOwner::Function(function)],
            bound.declared_symbol(Decl::Fn(function)).some(),
            None,
        );
        let mut callees = self.initializers_at_path(FunctionRef { file, function });
        // `function State() {}`: methods such as `init` fill its objects.
        let own_names: FxHashSet<Atom> = candidates
            .stores
            .iter()
            .filter(|store| store.place == StorePlace::Instance)
            .map(|store| store.name)
            .collect();
        if callees.is_empty() {
            let called_off_new_objects = match own_names.is_empty() {
                true => &[],
                false => self.methods_called_off_new_objects(file),
            };
            for method in &candidates.stores {
                if method.place != StorePlace::Prototype {
                    continue;
                }
                let Some(function) = find_stored_function(hir, bound, method.value) else {
                    continue;
                };
                // `this.state = new State(); this.state.init(..)`
                let stores = index.this_stores_of(ThisOwner::Function(function)).iter();
                let is_initializer = own_names.is_empty()
                    || called_off_new_objects.contains(&method.name)
                        && stores
                            .map(|store| store.name)
                            .filter(|name| !own_names.contains(name))
                            .collect::<FxHashSet<Atom>>()
                            .len()
                            >= FEWEST_FIELDS_OF_INITIALIZER;
                if is_initializer {
                    callees.push(function);
                }
            }
        }
        for callee in callees {
            let stores = index.this_stores_of(ThisOwner::Function(callee)).iter();
            candidates.stores.extend(stores.map(|store| StoreCandidate {
                name: store.name,
                kind: ObjectMemberKind::Field,
                place: StorePlace::Instance,
                store: store.assign,
                value: store.value,
                form: store.form,
                is_in_every_construction: false,
                defined: store.defined,
                is_stored_by_callee: true,
                birth: u32::MAX,
            }));
        }
        let constructor = FunctionRef { file, function };
        let stores_by_methods =
            self.find_fields_stored_by_methods(constructor, &candidates, &own_names);
        candidates.stores.extend(stores_by_methods);
        let stores_like_constructor = candidates
            .stores
            .iter()
            .any(StoreCandidate::is_of_constructor_function);
        if !stores_like_constructor && !self.is_named_by_new(FunctionRef { file, function }) {
            return None;
        }
        let stores_by_itself = candidates
            .stores
            .iter()
            .any(|store| store.is_of_constructor_function() && !store.is_stored_by_callee);
        if !stores_by_itself {
            let only_hands_on = FunctionRef { file, function };
            if !self.is_held_by_name_or_returned(only_hands_on)
                || !self.is_used_like_constructor(only_hands_on)
            {
                return None;
            }
        }
        let mut members = Vec::new();
        let names_stored_in_prototype = self.names_stored_in_prototype(&candidates);
        self.add_stores(file, &mut members, candidates);
        let is_constructor = members.iter().any(|member| {
            matches!(
                member.source,
                ClassMemberSource::ThisStore(_) | ClassMemberSource::PrototypeStore(_)
            )
        });
        if !is_constructor && stores_like_constructor {
            return None;
        }
        let shape: &'c ClassShape<'c> = self.arena.alloc(ClassShape {
            declaration,
            members: self.list(&members),
            names_stored_in_prototype: self.list(&names_stored_in_prototype),
            has_computed_instance_name: false,
        });
        Some(shape)
    }

    fn names_stored_in_prototype(&self, candidates: &StoreCandidates) -> Vec<MemberName> {
        let stores = candidates.stores.iter();
        let stored = stores
            .filter(|store| store.place == StorePlace::Prototype)
            .map(|store| store.name);
        let mut names: Vec<Atom> = stored
            .chain(candidates.prototype_accessor_names.iter().copied())
            .collect();
        names.shared_sort_unstable_by_key(|&name| self.atom_bytes(name));
        names.dedup();
        names
            .into_iter()
            .map(|name| self.member_name(name))
            .collect()
    }

    fn add_parameter_properties(
        &mut self,
        file: FileId,
        class: ClassId,
        members: &mut Vec<ClassMember>,
    ) {
        let hir = self.c.hir(file);
        let constructor = hir[class].members.iter().find(|&member| {
            hir.runtime_member_kind(member) == MemberKind::Constructor
                && has_body(&hir[hir[member].func])
        });
        let Some(constructor) = constructor else {
            return;
        };
        for parameter in hir[hir[constructor].func].params.iter() {
            let flags = hir[parameter].flags;
            if !flags.contains(Flags::PARAMETER_PROPERTY) {
                continue;
            }
            let PatKind::Ident(name) = hir[hir[parameter].pat].kind else {
                continue;
            };
            let types = self.declared_position(file, hir[parameter].ty, |queries| {
                let ty = queries.c.type_of_param(file, parameter);
                queries.resolved(ty)
            });
            members.push(ClassMember {
                name: self.member_name(name),
                kind: ObjectMemberKind::Field,
                source: ClassMemberSource::ParameterProperty(parameter),
                is_made_at_birth: true,
                types,
                is_static: false,
                is_optional: flags.contains(Flags::OPTIONAL),
                may_be_defined_above: false,
                form: MemberForm::default(),
            });
        }
    }

    fn add_written_members(
        &mut self,
        file: FileId,
        class: ClassId,
        members: &mut Vec<ClassMember>,
    ) -> ComputedNames {
        let hir = self.c.hir(file);
        let mut computed = ComputedNames::default();
        for id in hir[class].members.iter() {
            let member = &hir[id];
            match hir.runtime_member_key(id) {
                PropKey::None => {}
                PropKey::Computed(key) => {
                    let is_field = member.kind == MemberKind::Property
                        && !member.flags.contains(Flags::ACCESSOR);
                    match is_field
                        .then(|| self.symbol_member_name(file, key))
                        .flatten()
                    {
                        Some(name) => {
                            members.extend(self.written_member(ClassRef { file, class }, id, name));
                        }
                        None => {
                            computed.has_instance_name |= !member.flags.contains(Flags::STATIC);
                        }
                    }
                }
                PropKey::Name(name) | PropKey::Private(name) => {
                    members.extend(self.written_member(ClassRef { file, class }, id, name));
                }
            }
        }
        computed
    }

    fn written_member(&mut self, class: ClassRef, id: MemberId, name: Atom) -> Option<ClassMember> {
        let file = class.file;
        let hir = self.c.hir(file);
        let member = &hir[id];
        let is_static = member.flags.contains(Flags::STATIC);
        let (kind, types, is_optional) = match member.kind {
            MemberKind::Property => (
                if member.flags.contains(Flags::ACCESSOR) {
                    ObjectMemberKind::GetterAndSetter
                } else {
                    ObjectMemberKind::Field
                },
                self.declared_position(file, member.ty, |queries| {
                    queries.checked_member_type(class, name, is_static)
                }),
                member
                    .flags
                    .intersects(Flags::OPTIONAL | Flags::AMBIENT | Flags::ABSTRACT),
            ),
            MemberKind::Method if has_body(&hir[member.func]) => (
                ObjectMemberKind::Method,
                PositionTypes::unwritten(
                    self.ask(|queries| queries.checked_member_type(class, name, is_static)),
                ),
                false,
            ),
            MemberKind::Getter if has_body(&hir[member.func]) => (
                ObjectMemberKind::Getter,
                self.declared_position(file, hir[member.func].ret, |queries| {
                    let ty = queries.c.return_type_of_fn(file, member.func);
                    queries.resolved(ty)
                }),
                false,
            ),
            MemberKind::Setter if has_body(&hir[member.func]) => {
                let node = hir[member.func].effective_set_accessor_type_annotation_node(hir);
                let value = hir[member.func].set_accessor_value_parameter().some();
                let types = self.declared_position(file, node, |queries| {
                    let ty = queries
                        .c
                        .type_of_param(file, value.ok_or(GaveUp::ErrorType)?);
                    queries.resolved(ty)
                });
                (ObjectMemberKind::Setter, types, false)
            }
            _ => return None,
        };
        Some(ClassMember {
            name: self.member_name(name),
            kind,
            source: ClassMemberSource::Member(id),
            is_made_at_birth: kind == ObjectMemberKind::Field
                && !member.flags.intersects(Flags::AMBIENT | Flags::ABSTRACT),
            types,
            is_static,
            is_optional,
            may_be_defined_above: false,
            form: MemberForm::default(),
        })
    }

    fn declared_position(
        &mut self,
        file: FileId,
        node: TypeNodeId,
        checked: impl FnOnce(&mut Self) -> Result<TypeId, GaveUp>,
    ) -> PositionTypes {
        PositionTypes {
            written: self.ask_written(|queries| queries.compute_written_type(file, node)),
            checked: self.ask(checked),
        }
    }

    fn checked_member_type(
        &mut self,
        class: ClassRef,
        name: Atom,
        is_static: bool,
    ) -> Result<TypeId, GaveUp> {
        if self.c.bound(class.file).class_symbol[class.class.idx()].is_none() {
            return Err(GaveUp::UnreachedNode);
        }
        let symbol = self.c.class_sym(class.file, class.class);
        let receiver = match is_static {
            true => self.c.type_of_symbol(symbol),
            false => self.c.declared_type(symbol),
        };
        let receiver = self.resolved(receiver)?;
        let Some((prop, mapper)) = self.c.get_property_of_type(receiver, name) else {
            return Err(GaveUp::Unresolved);
        };
        let ty = self.c.type_of_prop(prop, mapper);
        self.resolved(ty)
    }

    fn add_stores(
        &mut self,
        file: FileId,
        members: &mut Vec<ClassMember>,
        candidates: StoreCandidates,
    ) {
        let StoreCandidates {
            stores,
            prototype_accessor_names,
            names_defined_on_prototype,
        } = candidates;
        let mut declared: FxHashSet<(MemberName, bool)> = members
            .iter()
            .map(|member| (member.name, member.is_static))
            .collect();
        let mut added_accessors = FxHashSet::default();
        let in_every_construction = stores.iter().filter(|store| store.is_in_every_construction);
        let in_every_construction: FxHashSet<Atom> =
            in_every_construction.map(|store| store.name).collect();
        let made_at_birth = stores.iter().filter(|store| store.birth != u32::MAX);
        let made_at_birth: FxHashSet<Atom> = made_at_birth.map(|store| store.name).collect();
        let forms = forms_of_instance_fields(&stores);
        let methods_of_prototype = stores.iter().filter(|store| {
            store.place == StorePlace::Prototype && store.kind == ObjectMemberKind::Method
        });
        let methods_of_prototype: FxHashSet<Atom> =
            methods_of_prototype.map(|store| store.name).collect();
        let hir = self.c.hir(file);
        let mut only_declared: FxHashMap<MemberName, Vec<usize>> = FxHashMap::default();
        for (place, member) in members.iter().enumerate().rev() {
            let is_only_declared = match member.source {
                ClassMemberSource::Member(id) => hir[id].flags.contains(Flags::AMBIENT),
                _ => false,
            };
            if is_only_declared && !member.is_static && member.kind == ObjectMemberKind::Field {
                only_declared.entry(member.name).or_default().push(place);
            }
        }
        let values_stored = OnceCell::new();
        for candidate in &stores {
            let name = self.member_name(candidate.name);
            let is_static = candidate.place == StorePlace::Class;
            if candidate.place == StorePlace::Instance && candidate.kind == ObjectMemberKind::Field
            {
                let place = only_declared.get_mut(&name).and_then(Vec::pop);
                if let Some(member) = place.map(|place| &mut members[place]) {
                    member.source = candidate.source();
                    member.is_optional = !in_every_construction.contains(&candidate.name);
                    member.is_made_at_birth = made_at_birth.contains(&candidate.name);
                    continue;
                }
            }
            let is_new = if is_getter_or_setter(candidate.kind) {
                !declared.contains(&(name, is_static))
                    && added_accessors.insert((name, candidate.kind))
            } else {
                let is_accessor = !is_static && prototype_accessor_names.contains(&candidate.name);
                let hides_method = candidate.place == StorePlace::Instance
                    && methods_of_prototype.contains(&candidate.name);
                !is_accessor && !hides_method && declared.insert((name, is_static))
            };
            if !is_new {
                continue;
            }
            let checked = match find_stored_value(&stores, &values_stored, candidate) {
                Some(value) if file == self.file => self.ask(|queries| {
                    let ty = queries.c.type_of_expr(file, value);
                    let ty = queries.c.widen_literal(ty);
                    queries.resolved(ty)
                }),
                Some(_) => Err(GaveUp::Unresolved),
                None => Ok(TypeId::ANY),
            };
            let is_always_stored = candidate.place == StorePlace::Instance
                && in_every_construction.contains(&candidate.name);
            members.push(ClassMember {
                name,
                kind: candidate.kind,
                source: candidate.source(),
                types: PositionTypes::unwritten(checked),
                is_static,
                is_optional: !is_always_stored,
                is_made_at_birth: candidate.place == StorePlace::Instance
                    && made_at_birth.contains(&candidate.name),
                may_be_defined_above: candidate.place == StorePlace::Instance
                    && names_defined_on_prototype.contains(&candidate.name),
                form: match candidate.place {
                    StorePlace::Instance => forms.get(&candidate.name).copied().unwrap_or_default(),
                    StorePlace::Prototype | StorePlace::Class => candidate.defined,
                },
            });
        }
    }

    pub(super) fn compute_class_of_binding(&self, symbol: Sym) -> Option<ClassRef> {
        let class = self.compiled_class(symbol)?;
        let declarations = self.files().decls_of(symbol);
        let has_only_class_merges = declarations
            .iter()
            .all(|&(_, decl)| can_merge_with_class(decl));
        let (hir, bound) = (self.c.hir(class.file), self.c.bound(class.file));
        let mut modifiers = hir[class.class].modifiers.iter();
        let has_decorated_constructor = hir[class.class].members.iter().any(|member| {
            hir[member].kind == MemberKind::Constructor && is_legacy_decorated_member(hir, member)
        });
        let is_decorated = has_decorated_constructor
            || modifiers.any(|modifier| matches!(hir[modifier].kind, ModifierKind::Decorator(_)));
        let is_stable = bound.is_stable_binding(bound.declared_symbol(Decl::Class(class.class)));
        (has_only_class_merges && !is_decorated && is_stable).then_some(class)
    }
}

fn can_merge_with_class(decl: Decl) -> bool {
    matches!(decl, Decl::Class(_) | Decl::Interface(_) | Decl::Module(_))
}

fn can_be_constructor_function(function: &hir::Func) -> bool {
    match function.kind {
        FnKind::Decl | FnKind::Expr => !function.flags.intersects(Flags::ASYNC | Flags::GENERATOR),
        _ => false,
    }
}

pub(super) fn is_prototype_object(hir: &hir::File<'_>, bound: &Bound<'_>, object: ExprId) -> bool {
    let object = hir.skip_type_assertions(object);
    is_prototype_property(hir, object)
        || find_prototype_object_held_by(hir, bound, object).is_some()
}

fn is_stored_into(
    hir: &hir::File<'_>,
    bound: &Bound<'_>,
    value: ExprId,
    is_place: impl Fn(ExprId) -> bool,
) -> bool {
    let Parent::Expr(parent) = bound.parent_of_expr(value) else {
        return false;
    };
    let Some(parent) = parent.some() else {
        return false;
    };
    matches!(
        hir[parent].kind,
        ExprKind::Assign { op: None, target, value: stored } if stored == value && is_place(target)
    )
}

fn is_written_as_method(
    hir: &hir::File<'_>,
    bound: &Bound<'_>,
    written: WrittenStores<'_>,
    function: FnId,
) -> bool {
    let FnOwner::Expr(expression) = bound.fns[function.idx()].owner else {
        return false;
    };
    if let Parent::Prop(property) = bound.parent_of_expr(expression) {
        let is_accessor_of_descriptor = matches!(
            hir.runtime_property_key(property),
            PropKey::Name(name) if name == known::get || name == known::set
        );
        let literal = bound.prop_owner[property.idx()];
        return is_accessor_of_descriptor
            || written.is_named_prototype_literal(literal)
            || is_stored_into(hir, bound, literal, |place| {
                is_prototype_property(hir, hir.skip_type_assertions(place))
            });
    }
    is_stored_into(
        hir,
        bound,
        expression,
        |place| matches!(hir.member_key(place), Some((object, _)) if is_prototype_object(hir, bound, object)),
    )
}

fn store_candidates(
    hir: &hir::File<'_>,
    bound: &Bound<'_>,
    index: &StoreIndex<'_>,
    this_owners: &[ThisOwner],
    outer: Option<SymbolId>,
    inner: Option<SymbolId>,
) -> StoreCandidates {
    let mut stores = Vec::new();
    for &owner in this_owners {
        let place = match owner {
            ThisOwner::Instance(_) | ThisOwner::Function(_) => StorePlace::Instance,
            ThisOwner::Static(_) => StorePlace::Class,
        };
        let this_stores = index.this_stores_of(owner).iter();
        stores.extend(this_stores.map(|store| StoreCandidate {
            name: store.name,
            kind: ObjectMemberKind::Field,
            place,
            store: store.assign,
            value: store.value,
            form: store.form,
            is_in_every_construction: store.is_in_every_construction,
            defined: store.defined,
            is_stored_by_callee: store.is_stored_by_callee,
            birth: store.birth,
        }));
    }
    let inner = inner.filter(|&inner| outer != Some(inner));
    let binding_stores = [outer, inner]
        .into_iter()
        .flatten()
        .flat_map(|symbol| index.binding_stores_of(symbol));
    let defined_names =
        (this_owners.iter()).flat_map(|&owner| index.names_defined_on_prototype_of(owner));
    let defined_accessors = defined_names.clone().filter(|name| name.is_accessor);
    let names_defined_on_prototype = defined_names
        .filter(|name| !name.is_accessor)
        .map(|name| name.name)
        .collect();
    let prototype_accessor_names = binding_stores
        .clone()
        .filter(|store| match store.kind {
            BindingStoreKind::Prototype(kind) => is_getter_or_setter(kind),
            BindingStoreKind::Static => false,
        })
        .map(|store| store.name)
        .chain(defined_accessors.clone().map(|accessor| accessor.name))
        .collect();
    let is_binding_stable = outer.is_none_or(|outer| bound.is_stable_beside_evals(outer));
    if is_binding_stable {
        stores.extend(binding_stores.map(binding_candidate));
    }
    stores.shared_sort_unstable_by_key(|candidate| {
        (
            candidate.is_stored_by_callee,
            hir[candidate.store].pos,
            candidate.store,
        )
    });
    let stores = bound.move_inner_assignments_first(hir, stores, |candidate| {
        let is_own = candidate.place == StorePlace::Instance && !candidate.is_stored_by_callee;
        is_own.then_some(candidate.store)
    });
    let mut stores = stores;
    for accessor in defined_accessors {
        add_stores_of_setter(hir, index, accessor, &mut stores);
    }
    StoreCandidates {
        stores,
        prototype_accessor_names,
        names_defined_on_prototype,
    }
}

/// The setter of a defined accessor runs in the place of the constructor's store under its name.
fn add_stores_of_setter(
    hir: &hir::File<'_>,
    index: &StoreIndex<'_>,
    accessor: &DefinedName,
    stores: &mut Vec<StoreCandidate>,
) {
    let runs_setter = |store: &StoreCandidate| {
        store.place == StorePlace::Instance
            && store.name == accessor.name
            && store.is_in_every_construction
    };
    let (Some(setter), Some(place)) = (accessor.setter, stores.iter().position(runs_setter)) else {
        return;
    };
    let birth = hir[stores[place].store].pos;
    let of_setter = index.this_stores_of(ThisOwner::Function(setter)).iter();
    let of_setter: Vec<_> = of_setter
        .filter(|store| !store.is_stored_by_callee)
        .map(|store| StoreCandidate {
            name: store.name,
            kind: ObjectMemberKind::Field,
            place: StorePlace::Instance,
            store: store.assign,
            value: store.value,
            form: store.form,
            is_in_every_construction: store.is_in_every_construction,
            defined: store.defined,
            is_stored_by_callee: false,
            birth: match store.is_in_every_construction {
                true => birth,
                false => u32::MAX,
            },
        })
        .collect();
    stores.splice(place..place, of_setter);
}

/// `constructor(x) { this.x = x; this.y = 0; }` runs `set x(value) { this._x = value; }`: `_x` is created ahead of `y`.
fn move_stores_of_setters(hir: &hir::File<'_>, class: ClassId, stores: &mut Vec<StoreCandidate>) {
    for id in hir[class].members.iter() {
        let member = &hir[id];
        let PropKey::Name(name) = hir.runtime_member_key(id) else {
            continue;
        };
        if member.kind != MemberKind::Setter || member.flags.contains(Flags::STATIC) {
            continue;
        }
        let is_in_setter = |store: &StoreCandidate| {
            let position = hir[store.store].pos;
            store.place == StorePlace::Instance
                && (member.start..member.loc.end).contains(&position)
        };
        let runs_setter = |store: &StoreCandidate| {
            store.place == StorePlace::Instance
                && store.name == name
                && store.is_in_every_construction
        };
        if !stores.iter().any(runs_setter) {
            continue;
        }
        let (of_setter, others): (Vec<_>, Vec<_>) =
            core::mem::take(stores).into_iter().partition(is_in_setter);
        let place = others.iter().position(runs_setter);
        stores.extend(others);
        let place = place.unwrap_or(stores.len());
        stores.splice(place..place, of_setter);
    }
}

fn is_under_computed_key(hir: &hir::File<'_>, candidate: &StoreCandidate) -> bool {
    let ExprKind::Assign { target, .. } = hir[candidate.store].kind else {
        return false;
    };
    matches!(hir.member_key(target), Some((_, MemberKey::Computed(_))))
}

fn binding_candidate(store: &BindingStore) -> StoreCandidate {
    let (kind, place) = match store.kind {
        BindingStoreKind::Static => (ObjectMemberKind::Field, StorePlace::Class),
        BindingStoreKind::Prototype(kind) => (kind, StorePlace::Prototype),
    };
    StoreCandidate {
        name: store.name,
        kind,
        place,
        store: store.source,
        value: store.value,
        form: store.form,
        is_in_every_construction: false,
        defined: MemberForm::default(),
        is_stored_by_callee: false,
        birth: u32::MAX,
    }
}

fn forms_of_instance_fields(stores: &[StoreCandidate]) -> FxHashMap<Atom, MemberForm> {
    let mut forms = FxHashMap::default();
    if stores
        .iter()
        .all(|store| store.defined == MemberForm::default())
    {
        return forms;
    }
    let mut births: FxHashMap<Atom, u32> = FxHashMap::default();
    for store in stores
        .iter()
        .filter(|store| store.place == StorePlace::Instance)
    {
        let earliest = births.entry(store.name).or_insert(u32::MAX);
        if store.birth < *earliest {
            *earliest = store.birth;
            forms.insert(store.name, store.defined);
        } else if *earliest == u32::MAX {
            let form = forms.entry(store.name).or_insert(store.defined);
            if *form != store.defined {
                *form = MemberForm::default();
            }
        }
    }
    forms
}

fn find_stored_value(
    stores: &[StoreCandidate],
    values_stored: &OnceCell<FxHashMap<(Atom, StorePlace), ExprId>>,
    candidate: &StoreCandidate,
) -> Option<ExprId> {
    match candidate.form {
        StoreForm::Plain | StoreForm::Logical => candidate.value.some(),
        StoreForm::Compound => {
            let list_first_of_each = || {
                let mut first_of_each = FxHashMap::default();
                for other in stores {
                    if other.form != StoreForm::Compound {
                        first_of_each
                            .entry((other.name, other.place))
                            .or_insert(other.value);
                    }
                }
                first_of_each
            };
            let first_of_each = values_stored.get_or_init(list_first_of_each);
            first_of_each
                .get(&(candidate.name, candidate.place))
                .copied()
        }
    }
}

fn is_getter_or_setter(kind: ObjectMemberKind) -> bool {
    match kind {
        ObjectMemberKind::Getter | ObjectMemberKind::Setter => true,
        ObjectMemberKind::Field | ObjectMemberKind::Method | ObjectMemberKind::GetterAndSetter => {
            false
        }
    }
}
