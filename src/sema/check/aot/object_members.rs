use super::answers::{
    CheckedMember, GaveUp, IndexSignature, ListedMember, MemberLookup, MemberName,
    MemberTypedOtherwise, MethodsAbove, ObjectMember, PositionTypes, WrittenType,
};
use super::queries::Queries;
use super::type_shape::{ShapeKind, TypeShape};
use crate::atom::Atom;
use crate::bind::Decl;
use crate::hir::{ExprId, MemberKey};
use crate::program::Sym;
use crate::types::{IndexInfo, MapperId, Origin, Prop, PropSource, TypeData, TypeId};
use smallvec::SmallVec;

#[derive(Copy, Clone, PartialEq, Eq)]
enum ReceiverKind {
    Object,
    Class,
    Container,
    Other,
}

#[derive(Copy, Clone)]
enum UsesReceiverArguments {
    No,
    Yes,
}

#[derive(Copy, Clone)]
enum LookupKey {
    Name(Atom),
    Type(TypeId),
}

fn receiver_kind(shape: TypeShape<'_>) -> ReceiverKind {
    match shape.kind {
        ShapeKind::Object => ReceiverKind::Object,
        ShapeKind::Class(_) => ReceiverKind::Class,
        ShapeKind::Array { .. } | ShapeKind::Tuple { .. } | ShapeKind::Builtin { .. } => {
            ReceiverKind::Container
        }
        _ => ReceiverKind::Other,
    }
}

fn lookup_written_type(lookup: MemberLookup) -> WrittenType {
    match lookup {
        MemberLookup::Member(member) => member.types.written,
        MemberLookup::Index(signature) => signature.types.written,
        MemberLookup::Absent => WrittenType::Unwritten,
    }
}

fn replace_written_type(lookup: MemberLookup, written: WrittenType) -> MemberLookup {
    match lookup {
        MemberLookup::Member(member) => {
            let types = PositionTypes {
                written,
                ..member.types
            };
            MemberLookup::Member(ObjectMember { types, ..member })
        }
        MemberLookup::Index(signature) => {
            let types = PositionTypes {
                written,
                ..signature.types
            };
            MemberLookup::Index(IndexSignature { types, ..signature })
        }
        MemberLookup::Absent => MemberLookup::Absent,
    }
}

impl<'c, 'p, 's> Queries<'c, 'p, 's> {
    /// The type whose members `ty` has: the declared type of `this`, or what is left of a union whose other members
    /// are `never`. `(A | B) & A` is `A | (B & A)`.
    #[inline]
    pub(super) fn resolve_object_type(&mut self, ty: TypeId) -> TypeId {
        match self.c.data(ty) {
            TypeData::ThisParam(symbol) => self.c.declared_type(*symbol),
            TypeData::Union(_) => self.c.reduced(ty),
            _ => ty,
        }
    }

    pub(super) fn compute_object_members(
        &mut self,
        ty: TypeId,
    ) -> Result<&'c [ObjectMember], GaveUp> {
        let ty = self.resolve_object_type(ty);
        let shape = self.type_shape(ty)?;
        if !shape.has_members() {
            return Ok(&[]);
        }
        let Some(members) = self.c.members(ty) else {
            return Ok(&[]);
        };
        let skips_private_names = receiver_kind(shape) == ReceiverKind::Object;
        let props = &members.shape().props;
        let mut list = Vec::with_capacity(props.len());
        for prop in props.iter() {
            let is_private = matches!(self.member_name(prop.name), MemberName::Private(_));
            if (is_private && skips_private_names) || self.c.p.aot_symbols.is_layout_tag(prop.name)
            {
                continue;
            }
            list.push(self.member_of_prop(prop, members.mapper, members.mapper));
        }
        Ok(self.list(&list))
    }

    pub(super) fn compute_checked_members_for_now(
        &mut self,
        ty: TypeId,
    ) -> Result<Vec<CheckedMember>, GaveUp> {
        let ty = self.resolve_object_type(ty);
        let shape = self.type_shape(ty)?;
        if !shape.has_members() {
            return Ok(Vec::new());
        }
        let Some(members) = self.c.members(ty) else {
            return Ok(Vec::new());
        };
        let skips_private_names = receiver_kind(shape) == ReceiverKind::Object;
        let props = &members.shape().props;
        let mut list = Vec::with_capacity(props.len());
        for prop in props.iter() {
            let is_private = matches!(self.member_name(prop.name), MemberName::Private(_));
            if (is_private && skips_private_names) || self.c.p.aot_symbols.is_layout_tag(prop.name)
            {
                continue;
            }
            list.push(self.checked_member_of_prop(prop, members.mapper));
        }
        Ok(list)
    }

    pub(super) fn compute_members_typed_otherwise(
        &mut self,
        instance: TypeId,
        base: TypeId,
    ) -> Result<Option<(Vec<MemberTypedOtherwise>, Option<MethodsAbove>)>, GaveUp> {
        let instance = self.resolve_object_type(instance);
        let base = self.resolve_object_type(base);
        let (&TypeData::Ref { target: class, .. }, &TypeData::Ref { target: above, .. }) =
            (self.c.data(instance), self.c.data(base))
        else {
            return Ok(None);
        };
        let Some((declared, Some(extended))) = self.c.declared_by_plain_class(class) else {
            return Ok(None);
        };
        let Some((typed_by_this, declared_above)) = self
            .names_typed_by_this(above)
            .filter(|_| extended == above)
        else {
            return Ok(None);
        };
        if typed_by_this.len() * 4 > declared_above {
            return Ok(None);
        }
        let inherited = typed_by_this.iter().copied();
        let mut names: Vec<Atom> = (declared.shape.props.iter().map(|prop| prop.name))
            .chain(inherited.filter(|&name| declared.prop(name).is_none()))
            .collect();
        let mut methods = crate::util::FxHashSet::default();
        let mut at = Some(above);
        while let Some(current) =
            at.filter(|it| !self.memo.classes_compared_with_an_heir.contains(it))
        {
            let declared_there = self.memo.methods_typed_by_this.get(&current).copied();
            for &name in declared_there.unwrap_or_default() {
                if methods.insert(name) && declared.prop(name).is_none() {
                    names.push(name);
                }
            }
            at = self.c.declared_by_plain_class(current).and_then(|it| it.1);
        }
        if !methods.is_empty() {
            let mut seen = crate::util::FxHashSet::default();
            names.retain(|&name| seen.insert(name));
        }
        let mut is_every_type_known = true;
        let mut found = Vec::new();
        for name in names {
            let Some((in_base, mapper)) = self.c.get_property_of_type_ex(base, name, true) else {
                continue;
            };
            let to = self.checked_member_of_prop(in_base, mapper);
            let Some((in_class, mapper)) = self.c.get_property_of_type_ex(instance, name, true)
            else {
                continue;
            };
            let from = self.checked_member_of_prop(in_class, mapper);
            is_every_type_known &= from.checked.is_ok() && to.checked.is_ok();
            if let (MemberName::String(_), Ok(from), Ok(checked)) =
                (to.name, from.checked, to.checked)
                && from != checked
            {
                let Some(place) = self.c.place_in_list_of_plain_class(above, in_base) else {
                    return Ok(None);
                };
                let member = MemberTypedOtherwise {
                    kind_in_base: to.kind,
                    checked: from,
                    in_base: checked,
                    is_method_above: methods.contains(&name),
                };
                found.push(((place, self.atom_bytes(name)), member));
            }
        }
        found.sort_unstable_by_key(|member| member.0);
        let found = found.into_iter().map(|member| member.1).collect();
        let methods = MethodsAbove {
            class: above,
            count: methods.len(),
        };
        Ok(Some((found, is_every_type_known.then_some(methods))))
    }

    fn names_typed_by_this(&mut self, class: Sym) -> Option<(&'c [Atom], usize)> {
        let mut heirs: SmallVec<[Sym; 8]> = SmallVec::new();
        let (mut names, mut count): (&'c [Atom], usize) = (&[], 0);
        let mut at = Some(class);
        while let Some(current) = at {
            if let Some(&known) = self.memo.names_typed_by_this.get(&current) {
                (names, count) = known;
                break;
            }
            at = self.c.declared_by_plain_class(current)?.1;
            heirs.push(current);
        }
        while let Some(current) = heirs.pop() {
            let declared = self.c.declared_by_plain_class(current)?.0;
            let reference = self.c.declared_type(current);
            let mapper = self.c.mapper_of_reference(reference, current)?;
            let mut all = Vec::new();
            let mut methods = Vec::new();
            for prop in &declared.shape.props {
                let with_this = self.checked_member_of_prop(prop, MapperId::IDENTITY);
                let with_class = self.checked_member_of_prop(prop, mapper);
                match (with_this.checked, with_class.checked) {
                    (Ok(with_this), Ok(with_class)) if with_this == with_class => {}
                    (Ok(with_this), Ok(with_class))
                        if self.are_functions_of_one_declaration(with_this, with_class) =>
                    {
                        methods.push(prop.name);
                    }
                    _ => all.push(prop.name),
                }
            }
            let methods = self.list(&methods);
            self.memo.methods_typed_by_this.insert(current, methods);
            if !all.is_empty() || names.iter().any(|&name| declared.prop(name).is_some()) {
                all.extend((names.iter().copied()).filter(|&name| declared.prop(name).is_none()));
                names = self.list(&all);
            }
            count += declared.shape.props.len();
            (self.memo.names_typed_by_this).insert(current, (names, count));
        }
        Some((names, count))
    }

    pub(super) fn compute_find_checked_member(
        &mut self,
        receiver: TypeId,
        name: Atom,
    ) -> Result<Option<CheckedMember>, GaveUp> {
        let receiver = self.resolved(receiver)?;
        let found = self.c.get_property_of_type(receiver, name);
        Ok(found.map(|(prop, mapper)| self.checked_member_of_prop(prop, mapper)))
    }

    pub(super) fn compute_listed_members(
        &mut self,
        ty: TypeId,
    ) -> Result<&'c [ListedMember], GaveUp> {
        let ty = self.resolve_object_type(ty);
        let shape = self.type_shape(ty)?;
        if !shape.has_members() {
            return Ok(&[]);
        }
        let Some(members) = self.c.members(ty) else {
            return Ok(&[]);
        };
        let skips_private_names = receiver_kind(shape) == ReceiverKind::Object;
        let props = &members.shape().props;
        let mut list = Vec::with_capacity(props.len());
        for (property_index, prop) in (0u32..).zip(props.iter()) {
            let member = self.listed_member_of_prop(prop, property_index);
            let is_private = matches!(member.name, MemberName::Private(_));
            if (is_private && skips_private_names) || self.c.p.aot_symbols.is_layout_tag(prop.name)
            {
                continue;
            }
            list.push(member);
        }
        Ok(self.list(&list))
    }

    /// The place of each property in the order in which plain stores create them, by its number. Empty: the order of the numbers.
    pub(super) fn compute_creation_places(&mut self, ty: TypeId) -> Result<Vec<u32>, GaveUp> {
        let ty = self.resolve_object_type(ty);
        let Some(members) = self.c.members(ty) else {
            return Ok(Vec::new());
        };
        let props = &members.shape().props;
        let is_assigned = |prop: &Prop| match prop.source {
            PropSource::Symbol(symbol) => {
                let declared = &self.c.bound(symbol.file).symbol(symbol.id).decls;
                matches!(declared.first(), Some(Decl::Expando(_)))
            }
            _ => false,
        };
        if !props.iter().any(is_assigned) {
            return Ok(Vec::new());
        }
        let mut file = None;
        let mut numbered = Vec::with_capacity(props.len());
        for (number, prop) in (0u32..).zip(props.iter()) {
            let assignment = match prop.source {
                PropSource::Symbol(symbol) if file.is_none_or(|file| file == symbol.file) => {
                    match self
                        .c
                        .bound(symbol.file)
                        .symbol(symbol.id)
                        .decls
                        .iter()
                        .next()
                    {
                        Some(&Decl::Expando(assignment)) => {
                            file = Some(symbol.file);
                            Some(assignment)
                        }
                        _ => None,
                    }
                }
                _ => None,
            };
            numbered.push((number, assignment));
        }
        let Some(file) = file else {
            return Ok(Vec::new());
        };
        let (hir, bound) = (self.c.hir(file), self.c.bound(file));
        let ordered =
            bound.move_inner_assignments_first(hir, numbered, |&(_, assignment)| assignment);
        let mut places = vec![0; ordered.len()];
        for (place, (number, _)) in (0u32..).zip(ordered) {
            places[number as usize] = place;
        }
        Ok(places)
    }

    pub(super) fn compute_listed_member_types(
        &mut self,
        ty: TypeId,
        member: ListedMember,
    ) -> PositionTypes {
        let ty = self.resolve_object_type(ty);
        let members = self.c.members(ty);
        let Some(members) = members else {
            debug_assert!(false, "a listed member belongs to a type with members");
            return PositionTypes::unwritten(Err(GaveUp::Unresolved));
        };
        let listed = members.shape().props.get(member.property_index as usize);
        let Some(prop) = listed.filter(|prop| prop.name == member.name.atom()) else {
            self.c.discard_until_recheck();
            assert!(
                self.c.was_discarded(),
                "the members of a type have changed under a task that runs alone"
            );
            return PositionTypes::unwritten(Err(GaveUp::Unresolved));
        };
        self.types_of_prop(prop, members.mapper, members.mapper)
    }

    pub(super) fn compute_listed_member_hangs_on_type_arguments(
        &mut self,
        ty: TypeId,
        member: ListedMember,
    ) -> bool {
        let ty = self.resolve_object_type(ty);
        let Some(members) = self.c.members(ty) else {
            return true;
        };
        let listed = members.shape().props.get(member.property_index as usize);
        let Some(prop) = listed.filter(|prop| prop.name == member.name.atom()) else {
            return true;
        };
        let is_written_out = matches!(
            prop.source,
            PropSource::Symbol(_) | PropSource::Literal(..) | PropSource::Type(_)
        );
        if !is_written_out || prop.mapper != MapperId::IDENTITY {
            return true;
        }
        let declared = self.ask(|queries| {
            let declared = queries.c.type_of_prop(prop, MapperId::IDENTITY);
            queries.resolved(declared)
        });
        match declared {
            Ok(declared) => self.c.could_contain_type_variables(declared),
            Err(_) => true,
        }
    }

    pub(super) fn compute_index_signatures(
        &mut self,
        ty: TypeId,
    ) -> Result<&'c [IndexSignature], GaveUp> {
        let ty = self.resolve_object_type(ty);
        if !self.type_shape(ty)?.has_members() {
            return Ok(&[]);
        }
        let Some(members) = self.c.members(ty) else {
            return Ok(&[]);
        };
        let members = self.c.structured(members);
        if members.index_infos().is_empty() {
            return Ok(&[]);
        }
        let mut list = Vec::with_capacity(members.index_infos().len());
        for info in members.index_infos() {
            if !info.is_enum_number_index_info {
                list.push(self.index_signature(ty, info, members.mapper, members.mapper));
            }
        }
        Ok(self.list(&list))
    }

    pub(super) fn compute_find_member(
        &mut self,
        receiver: TypeId,
        name: Atom,
    ) -> Result<MemberLookup, GaveUp> {
        self.lookup_member(receiver, name, UsesReceiverArguments::Yes)
    }

    pub(super) fn compute_member_access(&mut self, access: ExprId) -> Result<MemberLookup, GaveUp> {
        let file = self.file;
        let Some((object, key)) = self.c.hir(file).member_key(access) else {
            return Ok(MemberLookup::Absent);
        };
        let object_type = self.c.type_of_expr(file, object);
        let receiver = self.without_nullish(object_type)?;
        if receiver.is_never() {
            return Ok(MemberLookup::Absent);
        }
        let arguments = UsesReceiverArguments::No;
        match key {
            MemberKey::Name(name) | MemberKey::PrivateName(name) => {
                self.lookup_member(receiver, name, arguments)
            }
            MemberKey::Computed(index) => self.find_computed_member(receiver, index, arguments),
        }
    }

    fn lookup_member(
        &mut self,
        receiver: TypeId,
        name: Atom,
        arguments: UsesReceiverArguments,
    ) -> Result<MemberLookup, GaveUp> {
        let receiver = self.resolved(receiver)?;
        Ok(self.find_member_by_key(receiver, LookupKey::Name(name), arguments))
    }

    fn find_computed_member(
        &mut self,
        receiver: TypeId,
        index: ExprId,
        arguments: UsesReceiverArguments,
    ) -> Result<MemberLookup, GaveUp> {
        if receiver_kind(self.type_shape(receiver)?) == ReceiverKind::Container {
            return Ok(MemberLookup::Absent);
        }
        let file = self.file;
        if let Some(name) = self.c.literal_key(file, index) {
            return self.lookup_member(receiver, name, arguments);
        }
        let key = self.c.type_of_expr(file, index);
        let key = self.resolved(key)?;
        if let Some(name) = self.c.property_name_of_type(key) {
            return self.lookup_member(receiver, name, arguments);
        }
        Ok(self.find_member_by_key(receiver, LookupKey::Type(key), arguments))
    }

    fn find_member_by_key(
        &mut self,
        receiver: TypeId,
        key: LookupKey,
        arguments: UsesReceiverArguments,
    ) -> MemberLookup {
        let found = self.find_member_in_type(receiver, key);
        match arguments {
            UsesReceiverArguments::Yes => found,
            UsesReceiverArguments::No => self.remove_receiver_arguments(found, receiver, key),
        }
    }

    fn find_member_in_type(&mut self, ty: TypeId, key: LookupKey) -> MemberLookup {
        if let LookupKey::Name(name) = key {
            if let Some((prop, mapper)) = self.c.get_property_of_type(ty, name) {
                return MemberLookup::Member(self.member_of_prop(prop, mapper, mapper));
            }
            if matches!(self.member_name(name), MemberName::Private(_)) {
                return MemberLookup::Absent;
            }
        }
        let Some(members) = self.c.members_for_index_infos(ty) else {
            return MemberLookup::Absent;
        };
        let info = match key {
            LookupKey::Name(name) => self.c.applicable_index_info_for_name(&members, name),
            LookupKey::Type(key_type) => self.c.applicable_index_info(&members, key_type),
        };
        match info {
            Some(info) => self.index_lookup(ty, &info),
            None => MemberLookup::Absent,
        }
    }

    fn index_lookup(&mut self, owner: TypeId, info: &IndexInfo) -> MemberLookup {
        let signature = self.index_signature(owner, info, MapperId::IDENTITY, MapperId::IDENTITY);
        MemberLookup::Index(signature)
    }

    fn remove_receiver_arguments(
        &mut self,
        found: MemberLookup,
        receiver: TypeId,
        key: LookupKey,
    ) -> MemberLookup {
        let instantiated = lookup_written_type(found);
        match instantiated {
            WrittenType::Written(_) => {
                let written = self.ask_written(|queries| {
                    queries.declared_written_type(receiver, key, instantiated)
                });
                replace_written_type(found, written)
            }
            WrittenType::Unwritten | WrittenType::GaveUp(_) => found,
        }
    }

    fn declared_written_type(
        &mut self,
        receiver: TypeId,
        key: LookupKey,
        instantiated: WrittenType,
    ) -> WrittenType {
        let apparent = self.c.reduced_apparent_type(receiver);
        let Some(declared) = self.declared_form(apparent) else {
            return WrittenType::Unwritten;
        };
        if declared == apparent {
            return instantiated;
        }
        match self.resolved(declared) {
            Ok(declared) => lookup_written_type(self.find_member_in_type(declared, key)),
            Err(reason) => WrittenType::GaveUp(reason),
        }
    }

    fn declared_form(&mut self, ty: TypeId) -> Option<TypeId> {
        match self.c.data(ty) {
            TypeData::Ref { target, .. } => Some(self.reference_declared_form(ty, *target)),
            TypeData::Anon { origin, .. } => Some(self.origin_declared_form(ty, *origin)),
            TypeData::Union(parts) => {
                let forms: Option<SmallVec<[TypeId; 4]>> =
                    parts.iter().map(|&part| self.declared_form(part)).collect();
                let forms = forms?;
                Some(match forms[..] == parts[..] {
                    true => ty,
                    false => self.c.union(&forms),
                })
            }
            TypeData::Intersection(parts) => {
                let forms: SmallVec<[TypeId; 4]> = parts
                    .iter()
                    .filter_map(|&part| self.declared_form(part))
                    .collect();
                if forms.is_empty() {
                    return None;
                }
                Some(match forms[..] == parts[..] {
                    true => ty,
                    false => self.c.intersection(&forms),
                })
            }
            _ => None,
        }
    }

    fn reference_declared_form(&mut self, reference: TypeId, target: Sym) -> TypeId {
        let declared = self.c.declared_type(target);
        let parameters = self.c.type_arguments(declared);
        match self.c.type_arguments(reference).starts_with(parameters) {
            true => reference,
            false => declared,
        }
    }

    fn origin_declared_form(&mut self, ty: TypeId, origin: Origin) -> TypeId {
        match origin {
            Origin::TypeLiteral(file, node) | Origin::Mapped(file, node) => {
                self.c.type_from_node(file, node)
            }
            Origin::ClassStatic(symbol) | Origin::Function(symbol) => self.c.type_of_symbol(symbol),
            _ => ty,
        }
    }
}
