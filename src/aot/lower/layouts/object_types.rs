use bun_sort_by_number::SortByNumber;
use core::cell::{Cell, RefCell};
use core::cmp::Ordering;
use std::rc::Rc;
use std::sync::Arc;

use bun_sema::atom::{Atom, known};
use bun_sema::bind::{
    Binding, BindingInitializer, BindingKind, BindingStability, Bound, CodeUnit, Decl, Parent,
    SymbolId,
};
use bun_sema::check::aot::{
    ListedMember, MemberLookup, MemberName, ObjectMemberKind, ObjectOrigin, ShapeKind, TypeIdentity,
};
use bun_sema::hir::{
    BinOp, ExprId, ExprKind, ExprTag, ExprsByKind, File, FnId, MemberKey, PatId, PatKind, PropKey,
    PropKind, StmtId, StmtKind,
};
use bun_sema::program::FileId;
use bun_sema::util::SharedSort;
use rustc_hash::{FxHashMap, FxHashSet};
use smallvec::{SmallVec, smallvec};

use super::OwnFields;
use crate::builtins::id::BuiltinId;
use crate::builtins::resolve::SourceDialect;
use crate::builtins::table;
use crate::ir::generated::{
    DeclaredRecord, Field, FieldFlags, Layout, LayoutKind, LimitId, NameClass, PositionFlags,
};
use crate::ir::{
    DeclaredType, Id, LayoutId, LayoutKey, PropertyKeyId, PropertyKeyKind, TypeId, TypeTable,
    WellKnownSymbol, classify_name,
};
use crate::lower::said_types::SaidKey;
use crate::lower::{CheckerTypeId, FileLowering, SourceKind};
use crate::modules::ModuleRef;

const _: () = assert!(PropertyKeyKind::COUNT <= 1 << u8::BITS);
const _: () = assert!(WellKnownSymbol::COUNT <= 1 << u8::BITS);

const KIND_OF_TEXT: u8 = PropertyKeyKind::Text.to_wire() as u8;
const KIND_OF_CREATED_SYMBOL: u8 = PropertyKeyKind::CreatedSymbol.to_wire() as u8;

/// What `describe_key()` says of a created symbol: the rest, and the file that creates it.
fn split_home(key: &[u8]) -> Option<(&[u8], FileId)> {
    let [KIND_OF_CREATED_SYMBOL, ..] = key else {
        return None;
    };
    let (rest, home) = key.split_last_chunk()?;
    Some((rest, FileId(u32::from_be_bytes(*home))))
}

/// `mark`: what else tells the layout apart. It is no key.
///
/// Layouts are numbered in the order of their identities, the first word first, and the number of a file moves with the files that are merely listed.
/// So the first word says nothing of the files that create the symbols among the keys, and the file of the first of them breaks ties.
fn identity_of_keys<'a>(
    keys: impl Iterator<Item = (&'a [u8], ObjectMemberKind)> + Clone,
    mark: Option<&'a [u8]>,
) -> TypeIdentity {
    let mark = mark.map(|mark| (mark, ObjectMemberKind::Field));
    let whole = TypeIdentity::of_untyped_members(keys.clone().chain(mark));
    let Some((_, home)) = keys.clone().find_map(|(key, _)| split_home(key)) else {
        return whole;
    };
    let without_home = |key| split_home(key).map_or(key, |(rest, _)| rest);
    let text = keys.map(|(key, kind)| (without_home(key), kind));
    let TypeIdentity([first, _]) = TypeIdentity::of_untyped_members(text.chain(mark));
    TypeIdentity([first, whole.0[1]]).in_file(home)
}

fn literal_writes_functions_alone(hir: &File<'_>, literal: ExprId) -> bool {
    let ExprKind::Object(properties) = hir[literal].kind else {
        return false;
    };
    properties.iter().next().is_some()
        && properties.iter().all(|property| match hir[property].kind {
            PropKind::Method => true,
            PropKind::Init => matches!(hir[hir[property].value].kind, ExprKind::Fn(_)),
            _ => false,
        })
}

/// A literal has a layout of its own for the names that loops store to it, so their number is not bounded by the length of the file.
const MOST_NAMES_FROM_LOOPS: usize = 1 << 16;

type Member = (PropertyKeyId, ObjectMemberKind);
type Members = SmallVec<[Member; 8]>;
type KeyDescription = SmallVec<[u8; 24]>;
pub(super) type SortedMember = (FieldName, ListedMember);

#[derive(Copy, Clone, PartialEq, Eq, Hash, PartialOrd, Ord, Debug)]
pub enum ObjectTypeKey {
    Type {
        origin: ObjectOrigin,
        identity: TypeIdentity,
        is_checked: bool,
    },
    Names {
        flags: TypeIdentity,
        has_place: bool,
    },
    Literals {
        file: FileId,
    },
}

struct FieldsOfType {
    fields: Vec<Field>,
    declared_order: Vec<u32>,
    is_kept: bool,
}

/// What names in the order of a list say of a layout, whichever type lists them.
struct OrderOfNames {
    /// The places of the fields in the list, in the order of the layout.
    places: Box<[u32]>,
    identity: TypeIdentity,
}

type ListOfNames = [(Atom, ObjectMemberKind)];

#[derive(Default)]
pub(in crate::lower) struct KnownOrders {
    of_types: FxHashMap<CheckerTypeId, (usize, Arc<[SortedMember]>)>,
    /// No name of these is one that a task has yet to publish.
    of_names: FxHashMap<Box<ListOfNames>, Arc<OrderOfNames>>,
}

impl KnownOrders {
    pub(in crate::lower) fn hand_on(self) -> KnownOrders {
        KnownOrders {
            of_types: FxHashMap::default(),
            of_names: self.of_names,
        }
    }

    fn find(&self, ty: CheckerTypeId, members: &[ListedMember]) -> Option<Arc<[SortedMember]>> {
        let (address, sorted) = self.of_types.get(&ty)?;
        (*address == members.as_ptr() as usize).then(|| Arc::clone(sorted))
    }

    fn keep(&mut self, ty: CheckerTypeId, members: &[ListedMember], sorted: &Arc<[SortedMember]>) {
        let address = members.as_ptr() as usize;
        self.of_types.insert(ty, (address, Arc::clone(sorted)));
    }
}

#[derive(Copy, Clone, PartialEq, Eq, Hash, Debug)]
pub(super) enum FieldName {
    Text(Atom),
    Key(PropertyKeyId),
}

#[derive(Copy, Clone)]
struct DescribedName {
    first_bytes: u64,
    start: u32,
    end: u32,
    field: u32,
}

impl DescribedName {
    #[inline]
    fn description<'t>(&self, text: &'t [u8]) -> &'t [u8] {
        &text[self.start as usize..self.end as usize]
    }

    #[inline]
    fn is_described(&self) -> bool {
        self.start < self.end
    }

    #[inline]
    fn is_described_like(&self, other: &DescribedName, text: &[u8]) -> bool {
        self.first_bytes == other.first_bytes && self.description(text) == other.description(text)
    }

    #[inline]
    fn compare(&self, other: &DescribedName, text: &[u8]) -> Ordering {
        self.first_bytes
            .cmp(&other.first_bytes)
            .then_with(|| self.description(text).cmp(other.description(text)))
            .then_with(|| self.field.cmp(&other.field))
    }
}

/// The member whose types are being mapped, and the type that lists it.
#[derive(Copy, Clone)]
pub(super) struct HolderInProgress {
    ty: CheckerTypeId,
    member: ListedMember,
    /// Whether the member's types hang on the type arguments of `ty`, once an object type among them asks.
    hangs_on_arguments: Option<bool>,
}

impl HolderInProgress {
    fn new(ty: CheckerTypeId, member: ListedMember) -> HolderInProgress {
        HolderInProgress {
            ty,
            member,
            hangs_on_arguments: None,
        }
    }
}

#[derive(Default)]
pub(super) struct DescribedNames {
    ty: Option<CheckerTypeId>,
    text: Vec<u8>,
    names: Vec<DescribedName>,
    fields: Vec<SortedMember>,
    /// The places of `fields` in the list that they come from.
    places: Vec<u32>,
}

impl DescribedNames {
    fn clear(&mut self) {
        self.ty = None;
        self.text.clear();
        self.names.clear();
        self.fields.clear();
        self.places.clear();
    }

    #[inline]
    fn add_text(&mut self, text: &[u8]) {
        let start = self.text.len();
        self.text.push(KIND_OF_TEXT);
        self.text.extend_from_slice(text);
        self.end_name(start);
    }

    fn add(&mut self, description: Option<&[u8]>) {
        let start = self.text.len();
        if let Some(description) = description {
            self.text.extend_from_slice(description);
        }
        self.end_name(start);
    }

    #[inline]
    fn end_name(&mut self, start: usize) {
        self.names.push(DescribedName {
            first_bytes: 0,
            start: start as u32,
            end: self.text.len() as u32,
            field: self.names.len() as u32,
        });
    }

    fn sort(&mut self) {
        let DescribedNames { text, names, .. } = self;
        text.extend_from_slice(&[0; 8]);
        for name in names.iter_mut() {
            let first_bytes = text[name.start as usize..].first_chunk::<8>();
            let first_bytes = first_bytes.map_or(0, |bytes| u64::from_be_bytes(*bytes));
            name.first_bytes = match name.end - name.start {
                length @ 0..8 => first_bytes & !(u64::MAX >> (8 * length)),
                _ => first_bytes,
            };
        }
        names.sort_unstable_by(|first, second| first.compare(second, text));
    }

    fn drop_repeated_names(&mut self) {
        let DescribedNames {
            text,
            names,
            fields,
            ..
        } = self;
        let mut has_repeated_name = false;
        for index in 1..names.len() {
            has_repeated_name |= names[index - 1].is_described_like(&names[index], text);
        }
        if !has_repeated_name {
            return;
        }
        let mut kept: Vec<DescribedName> = Vec::with_capacity(names.len());
        let mut start_of_run = 0;
        for name in names.iter() {
            if kept
                .last()
                .is_some_and(|last| !last.is_described_like(name, text))
            {
                start_of_run = kept.len();
            }
            let field_name = fields[name.field as usize].0;
            let mut run = kept[start_of_run..].iter();
            if !run.any(|earlier| fields[earlier.field as usize].0 == field_name) {
                kept.push(*name);
            }
        }
        *names = kept;
    }
}

struct ListedField {
    name: FieldName,
    flags: Cell<FieldFlags>,
    members: RefCell<SmallVec<[(CheckerTypeId, ListedMember); 1]>>,
    said: RefCell<SmallVec<[Option<DeclaredType>; 1]>>,
    declared: Cell<(Option<DeclaredType>, usize)>,
}

#[derive(Default)]
pub(super) struct ListedFields {
    fields: Vec<ListedField>,
    is_known: bool,
    places_of_types: RefCell<FxHashMap<CheckerTypeId, u32>>,
    types_of_literals: RefCell<SmallVec<[bool; 4]>>,
    number_looked_at: Cell<usize>,
    keys: RefCell<SmallVec<[PropertyKeyId; 8]>>,
}

impl ListedFields {
    pub(super) fn find(
        &self,
        file: &FileLowering<'_, '_, '_, '_>,
        key: PropertyKeyId,
    ) -> Option<u32> {
        let found = match file.describe_key(key) {
            Some(description) => self
                .fields
                .binary_search_by(|field| file.compare_name(field.name, &description))
                .ok(),
            None => self
                .fields
                .iter()
                .position(|field| field.name == FieldName::Key(key)),
        };
        found.map(|found| found as u32)
    }

    pub(super) fn keys(&self) -> core::cell::Ref<'_, SmallVec<[PropertyKeyId; 8]>> {
        self.keys.borrow()
    }

    pub(super) fn requires_method(&self) -> bool {
        self.fields.iter().any(|field| {
            let flags = field.flags.get();
            flags.contains(FieldFlags::IS_REQUIRED) && flags.contains(FieldFlags::IS_METHOD)
        })
    }

    pub(super) fn count_types(&self) -> usize {
        (self.fields.first()).map_or(0, |field| field.members.borrow().len())
    }

    pub(super) fn for_each_type_said(&self, first: usize, mut visit: impl FnMut(TypeId)) {
        for field in &self.fields {
            let mut last = None;
            for said in field.said.borrow().iter().skip(first).flatten() {
                if last.replace(said.ty) != Some(said.ty) {
                    visit(said.ty);
                }
            }
        }
    }

    fn find_place_of_type(&self, ty: CheckerTypeId) -> Option<usize> {
        const FEW: usize = 8;
        let members = self.fields.first()?.members.borrow();
        if members.len() <= FEW {
            return members.iter().position(|&(of, _)| of == ty);
        }
        let mut places = self.places_of_types.borrow_mut();
        for (place, &(of, _)) in members.iter().enumerate().skip(places.len()) {
            places.insert(of, place as u32);
        }
        places.get(&ty).map(|&place| place as usize)
    }

    fn add_type(&self, ty: CheckerTypeId, members: &[SortedMember]) {
        debug_assert_eq!(
            self.fields.len(),
            members.len(),
            "types with one layout have the same names"
        );
        for (field, &(name, member)) in self.fields.iter().zip(members) {
            debug_assert_eq!(
                field.name, name,
                "types with one layout have the same names"
            );
            if member.is_optional {
                field
                    .flags
                    .set(field.flags.get().without(FieldFlags::IS_REQUIRED));
            }
            field.members.borrow_mut().push((ty, member));
        }
    }
}

struct UntypedMember {
    description: KeyDescription,
    key: PropertyKeyId,
    kind: ObjectMemberKind,
    source_index: usize,
}

fn is_field_name(class: NameClass) -> bool {
    !matches!(
        class,
        NameClass::Index | NameClass::CanonicalNumericString | NameClass::Proto
    )
}

#[inline]
fn listed_member_flags(member: ListedMember) -> FieldFlags {
    member_flags(member.kind, member.is_optional)
}

#[inline]
fn member_flags(kind: ObjectMemberKind, is_optional: bool) -> FieldFlags {
    let mut flags = 0;
    if !is_optional {
        flags |= FieldFlags::IS_REQUIRED.0;
    }
    if kind == ObjectMemberKind::Method {
        flags |= FieldFlags::IS_METHOD.0;
    }
    FieldFlags::from_wire(flags).unwrap_or_default()
}

pub(in crate::lower) fn can_be_field(
    file: &FileLowering<'_, '_, '_, '_>,
    key: PropertyKeyId,
) -> bool {
    let key = file.fragment.property_keys.get(key);
    match key.kind {
        PropertyKeyKind::Text => {
            debug_assert!(key.text.is_some(), "text key without text");
            let strings = &file.fragment.strings;
            key.text
                .is_some_and(|text| is_field_name(strings.name_class(text)))
        }
        _ => true,
    }
}

fn describe_flags(flags: impl Iterator<Item = FieldFlags>) -> TypeIdentity {
    let mut distinct: SmallVec<[[u8; 4]; 4]> = SmallVec::new();
    for flags in flags {
        let flags = flags.0.to_le_bytes();
        if !distinct.contains(&flags) {
            distinct.push(flags);
        }
    }
    TypeIdentity::of_untyped_members(
        distinct
            .iter()
            .map(|flags| (flags.as_slice(), ObjectMemberKind::Field)),
    )
}

impl FileLowering<'_, '_, '_, '_> {
    fn describe_names(
        &mut self,
        ty: CheckerTypeId,
        members: &[ListedMember],
    ) -> (TypeIdentity, bool) {
        let has_other_optional_members =
            self.queries.has_other_optional_members_than_mapped_type(ty);
        if !has_other_optional_members && let Some(order) = self.find_order_of_names(members) {
            return (order.identity, order.places.is_empty());
        }
        let fields = self.sort_listed_fields(ty, members);
        if self.layouts.described_names.ty != Some(ty) {
            self.describe_sorted_names(ty, &fields);
        }
        let bytes_of_flags: Vec<u8> = match has_other_optional_members {
            true => {
                let flags = fields.iter().map(|field| listed_member_flags(field.1));
                let TypeIdentity(parts) = describe_flags(flags);
                parts.into_iter().flat_map(u64::to_le_bytes).collect()
            }
            false => Vec::new(),
        };
        let described = &self.layouts.described_names;
        let descriptions = described
            .names
            .iter()
            .zip(fields.iter())
            .filter(|(name, _)| name.is_described())
            .map(|(name, field)| (name.description(&described.text), field.1.kind));
        let is_empty = descriptions.clone().next().is_none();
        let flags = has_other_optional_members.then_some(bytes_of_flags.as_slice());
        (identity_of_keys(descriptions, flags), is_empty)
    }

    fn describe_sorted_names(&mut self, ty: CheckerTypeId, fields: &[SortedMember]) {
        let mut described = core::mem::take(&mut self.layouts.described_names);
        described.clear();
        for &(name, _) in fields {
            match name {
                FieldName::Text(text) => described.add_text(self.queries.atom_bytes(text)),
                FieldName::Key(key) => described.add(self.describe_key(key).as_deref()),
            }
        }
        described.ty = Some(ty);
        self.layouts.described_names = described;
    }

    fn grows_without_end(&mut self, ty: CheckerTypeId) -> bool {
        let holder = match self.layouts.holder_in_progress {
            Some(holder) if holder.ty != ty => holder,
            Some(_) | None => return false,
        };
        let hangs_on_arguments = holder.hangs_on_arguments.unwrap_or_else(|| {
            self.queries
                .listed_member_hangs_on_type_arguments(holder.ty, holder.member)
        });
        self.layouts.holder_in_progress = Some(HolderInProgress {
            hangs_on_arguments: Some(hangs_on_arguments),
            ..holder
        });
        if !hangs_on_arguments {
            return false;
        }
        self.layouts.holders.insert(ty, holder.ty);
        let mut path: SmallVec<[CheckerTypeId; 8]> = smallvec![ty];
        let mut last = ty;
        while let Some(&holder) = self.layouts.holders.get(&last) {
            debug_assert!(
                path.len() <= self.layouts.holders.len(),
                "a type is held by one that the file met before it"
            );
            path.push(holder);
            last = holder;
        }
        path.reverse();
        self.queries.grows_along(&path)
    }

    pub(in crate::lower) fn note_declared_record(
        &mut self,
        function: FnId,
        parameter: u32,
        ty: CheckerTypeId,
    ) {
        let is_written_by_declaration = matches!(
            self.queries.object_origin(ty),
            ObjectOrigin::Symbol(_)
                | ObjectOrigin::TypeLiteral { .. }
                | ObjectOrigin::MappedType { .. }
        );
        if !is_written_by_declaration || self.is_dictionary_type(ty) {
            return;
        }
        let Ok(members) = self.queries.listed_members(ty) else {
            return;
        };
        let fields = self.sort_listed_fields(ty, members);
        let required = fields.iter().filter(|field| !field.1.is_optional);
        let names: Vec<PropertyKeyId> = required.map(|field| self.find_key(field.0)).collect();
        if !names.is_empty() {
            let module = self.module_id();
            let declared = DeclaredRecord {
                module,
                position: 0,
                parameter,
                names,
            };
            self.declared_records_without_position
                .push((function, declared));
        }
    }

    pub(crate) fn object_type_layout(&mut self, ty: CheckerTypeId) -> Option<LayoutId> {
        let (row, visit) = (self.queries.row_of_type(ty) as usize, self.task.visit);
        if let Some(layout) = self.task.memo.find_object_layout(row, visit) {
            return layout;
        }
        let layout = self.find_object_type_layout(ty);
        self.task.memo.keep_object_layout(row, visit, layout);
        layout
    }

    fn find_key(&mut self, name: FieldName) -> PropertyKeyId {
        match name {
            FieldName::Text(text) => self.atom_key(text),
            FieldName::Key(key) => key,
        }
    }

    fn sort_listed_fields(
        &mut self,
        ty: CheckerTypeId,
        members: &[ListedMember],
    ) -> Arc<[SortedMember]> {
        if let Some(sorted) = self.layouts.sorted_members.get(&ty) {
            return Arc::clone(sorted);
        }
        let mut names = members.iter().map(|member| member.name);
        let is_alike_in_every_file = matches!(self.source.dialect(), SourceDialect::Program)
            && !names.any(|name| matches!(name, MemberName::Symbol(_)));
        if is_alike_in_every_file && let Some(sorted) = self.task.orders.find(ty, members) {
            let memo = &mut self.layouts.sorted_members;
            memo.insert(ty, Arc::clone(&sorted));
            return sorted;
        }
        let sorted: Arc<[SortedMember]> = match self.find_order_of_names(members) {
            Some(order) => {
                let in_order = order.places.iter().map(|&place| members[place as usize]);
                in_order
                    .map(|member| (FieldName::Text(member.name.atom()), member))
                    .collect()
            }
            None => {
                let mut described = core::mem::take(&mut self.layouts.described_names);
                self.describe_in_order(members, &mut described);
                let in_order = described.names.iter();
                let in_order = in_order.map(|name| described.fields[name.field as usize]);
                let sorted = in_order.collect();
                described.ty = Some(ty);
                self.layouts.described_names = described;
                sorted
            }
        };
        if is_alike_in_every_file {
            self.task.orders.keep(ty, members, &sorted);
        }
        self.layouts.sorted_members.insert(ty, Arc::clone(&sorted));
        sorted
    }

    fn find_order_of_names(&mut self, members: &[ListedMember]) -> Option<Arc<OrderOfNames>> {
        if !matches!(self.source.dialect(), SourceDialect::Program) {
            return None;
        }
        let mut names: SmallVec<[(Atom, ObjectMemberKind); 32]> = SmallVec::new();
        for member in members {
            match member.name {
                MemberName::String(name) if !name.is_own() => names.push((name, member.kind)),
                MemberName::String(_) | MemberName::Symbol(_) | MemberName::Private(_) => {
                    return None;
                }
            }
        }
        if let Some(known) = self.task.orders.of_names.get(&*names) {
            return Some(Arc::clone(known));
        }
        let mut described = core::mem::take(&mut self.layouts.described_names);
        self.describe_in_order(members, &mut described);
        let in_order = described.names.iter();
        let keys = in_order.clone().map(|name| {
            let field = &described.fields[name.field as usize];
            (name.description(&described.text), field.1.kind)
        });
        let order = Arc::new(OrderOfNames {
            identity: identity_of_keys(keys, None),
            places: (in_order.map(|name| described.places[name.field as usize])).collect(),
        });
        self.layouts.described_names = described;
        let known = &mut self.task.orders.of_names;
        known.insert(names.into_boxed_slice(), Arc::clone(&order));
        Some(order)
    }

    fn describe_in_order(&mut self, members: &[ListedMember], described: &mut DescribedNames) {
        described.clear();
        for (place, &listed_member) in (0..).zip(members) {
            let name = match (listed_member.name, self.source.dialect()) {
                (MemberName::String(name), SourceDialect::Program) => FieldName::Text(name),
                (MemberName::String(name), SourceDialect::Runtime) => {
                    FieldName::Key(self.name_key(name))
                }
                (MemberName::Symbol(name), _) => match self.symbol_key_of_member(name) {
                    Some(key) => FieldName::Key(key),
                    None => continue,
                },
                (MemberName::Private(_), _) => continue,
            };
            match name {
                FieldName::Text(text) => {
                    let text = self.queries.atom_bytes(text);
                    if !is_field_name(classify_name(text)) {
                        continue;
                    }
                    described.add_text(text);
                }
                FieldName::Key(key) => {
                    if !can_be_field(self, key) {
                        continue;
                    }
                    described.add(self.describe_key(key).as_deref());
                }
            }
            described.fields.push((name, listed_member));
            described.places.push(place);
        }
        described.sort();
        described.drop_repeated_names();
        let limit = self.inputs.limits.get(LimitId::FieldsInKeyOrder) as usize;
        described.names.truncate(limit);
    }

    fn compute_listed_fields(&mut self, layout: LayoutId) -> ListedFields {
        let types: SmallVec<[CheckerTypeId; 4]> =
            SmallVec::from_slice(self.layouts.source_types(layout));
        debug_assert!(
            !types.is_empty(),
            "object type layout without a source type"
        );
        let mut listed = ListedFields::default();
        for (index, &ty) in types.iter().enumerate() {
            let Ok(members) = self.queries.listed_members(ty) else {
                return ListedFields::default();
            };
            let fields_of_type = self.sort_listed_fields(ty, members);
            if index > 0 {
                listed.add_type(ty, &fields_of_type);
                continue;
            }
            let fields = fields_of_type.iter().map(|&(name, member)| ListedField {
                name,
                flags: Cell::new(listed_member_flags(member)),
                members: RefCell::new(smallvec![(ty, member)]),
                said: RefCell::default(),
                declared: Cell::new((None, 0)),
            });
            listed.fields = fields.collect();
            listed.is_known = true;
        }
        listed
    }

    pub(crate) fn lists_some_field(&mut self, layout: LayoutId) -> bool {
        !self.list_fields(layout).fields.is_empty()
    }

    pub(super) fn list_fields(&mut self, layout: LayoutId) -> Rc<ListedFields> {
        if let Some(listed) = self.layouts.stored_listed_fields(layout) {
            return listed;
        }
        let listed = Rc::new(self.compute_listed_fields(layout));
        let place = self.layouts.places.place(layout.index());
        let stored = &mut self.layouts.listed_fields;
        if stored.len() <= place {
            stored.resize_with(place + 1, Default::default);
        }
        stored[place] = Some(Rc::clone(&listed));
        listed
    }

    fn is_type_of_literal(&mut self, ty: CheckerTypeId) -> bool {
        matches!(
            self.queries.object_origin(ty),
            ObjectOrigin::ObjectLiteral { .. }
        )
    }

    fn is_listed_type_of_literal(
        &mut self,
        listed: &ListedFields,
        place: usize,
        ty: CheckerTypeId,
    ) -> bool {
        if let Some(&known) = listed.types_of_literals.borrow().get(place) {
            return known;
        }
        let is_of_literal = self.is_type_of_literal(ty);
        let mut known = listed.types_of_literals.borrow_mut();
        if known.len() == place {
            known.push(is_of_literal);
        }
        is_of_literal
    }

    pub(super) fn listed_field_position(
        &mut self,
        layout: LayoutId,
        listed: &ListedFields,
        field: u32,
    ) -> DeclaredType {
        let (united, number_united) = listed.fields[field as usize].declared.get();
        if !self.make_positions_of_members(layout, listed, field) {
            return DeclaredType::untyped();
        }
        let field = &listed.fields[field as usize];
        if number_united == field.said.borrow().len() {
            return united.unwrap_or_else(DeclaredType::untyped);
        }
        let mut said: SmallVec<[DeclaredType; 4]> = SmallVec::new();
        if let Some(united) = united {
            said.push(united);
        }
        let number_said = {
            let by_each_member = field.said.borrow();
            let by_each_member: &[Option<DeclaredType>] = &by_each_member;
            for &position in by_each_member[number_united..].iter().flatten() {
                said.push(position);
            }
            by_each_member.len()
        };
        let united = self.unite_all_positions(&said);
        field.declared.set((united, number_said));
        united.unwrap_or_else(DeclaredType::untyped)
    }

    fn make_positions_of_members(
        &mut self,
        layout: LayoutId,
        listed: &ListedFields,
        field: u32,
    ) -> bool {
        let field = &listed.fields[field as usize];
        let number_seen = field.said.borrow().len();
        let number_listed = field.members.borrow().len();
        let mut made: SmallVec<[Option<DeclaredType>; 4]> = SmallVec::new();
        for place in number_seen..number_listed {
            if self.layouts.is_growing(layout) {
                return false;
            }
            let Some((ty, member)) = field.members.borrow().get(place).copied() else {
                break;
            };
            if self.is_listed_type_of_literal(listed, place, ty) {
                made.push(None);
                continue;
            }
            made.push(Some(self.position_declared_by_member(ty, member)));
        }
        if self.layouts.is_growing(layout) {
            return false;
        }
        let mut said = field.said.borrow_mut();
        if said.len() > number_seen {
            said.truncate(number_seen);
        }
        for &position in made.iter() {
            said.push(position);
        }
        if said.len() < listed.number_looked_at.get() {
            listed.number_looked_at.set(said.len());
        }
        true
    }

    pub(super) fn list_fields_without_unions(
        &mut self,
        layout: LayoutId,
    ) -> Option<Rc<ListedFields>> {
        let listed = self.find_fields_without_types(layout)?;
        loop {
            let number_of_types = self.layouts.source_types(layout).len();
            let number_listed = listed.count_types();
            if listed.number_looked_at.get() < number_listed {
                let is_looked_at = (0..listed.fields.len() as u32)
                    .all(|index| self.make_positions_of_members(layout, &listed, index));
                if is_looked_at {
                    listed.number_looked_at.set(number_listed);
                }
            }
            if self.layouts.source_types(layout).len() == number_of_types {
                break;
            }
        }
        if listed.keys.borrow().len() < listed.fields.len() {
            let names = listed.fields.iter().map(|field| field.name);
            *listed.keys.borrow_mut() = names.map(|name| self.find_key(name)).collect();
        }
        Some(listed)
    }

    pub(in crate::lower) fn make_positions_of_fields(&mut self, layout: LayoutId) {
        if self.list_fields_without_unions(layout).is_none() {
            super::own_fields(self, layout);
        }
    }

    fn field_position_under_written_type(
        &mut self,
        layout: LayoutId,
        field: u32,
        ty: CheckerTypeId,
    ) -> Option<DeclaredType> {
        let LayoutKey::ObjectType { .. } = self.fragment.layout_key(layout) else {
            return None;
        };
        let listed = self.list_fields(layout);
        if !self.make_positions_of_members(layout, &listed, field) {
            return None;
        }
        let place = listed.find_place_of_type(ty)?;
        let said = listed.fields[field as usize].said.borrow();
        said.get(place).copied().flatten()
    }

    fn position_declared_by_member(
        &mut self,
        ty: CheckerTypeId,
        member: ListedMember,
    ) -> DeclaredType {
        let outer = self.layouts.holder_in_progress;
        self.layouts.holder_in_progress = Some(HolderInProgress::new(ty, member));
        let types = self.queries.listed_member_types(ty, member);
        let declared = self.create_member_position(types);
        self.layouts.holder_in_progress = outer;
        match member.is_optional {
            true => self.add_undefined(declared),
            false => declared,
        }
    }

    pub(in crate::lower) fn position_of_member(
        &mut self,
        layout: LayoutId,
        field: u32,
        value: Option<ExprId>,
    ) -> DeclaredType {
        let Some(Parent::Prop(property)) = value.map(|value| self.bound.parent_of_expr(value))
        else {
            return self.field_position(layout, field);
        };
        let literal = self.bound.prop_owner[property.idx()];
        let written_types = &self.layouts.written_types_of_literals;
        let written = written_types.get(&literal).copied();
        let under_written_type = written
            .filter(|&(of_literal, _)| of_literal == layout)
            .and_then(|(_, ty)| self.field_position_under_written_type(layout, field, ty));
        if let Some(position) = under_written_type {
            return position;
        }
        let united = self.field_position(layout, field);
        if !crate::lower::positions::has_int32_promise(self)
            || self.layouts.literals.get(&literal) != Some(&layout)
            || self.layouts.is_growing(layout)
        {
            return united;
        }
        match self.queries.contextual_type(literal) {
            Ok(Some(context)) => {
                let LayoutKey::ObjectType { .. } = self.fragment.layout_key(layout) else {
                    return united;
                };
                let listed = self.list_fields(layout);
                let member = listed.find_place_of_type(context).and_then(|place| {
                    let field = listed.fields.get(field as usize)?;
                    field.members.borrow().get(place).copied()
                });
                match member {
                    Some((ty, member)) => self.position_declared_by_member(ty, member),
                    None => united,
                }
            }
            Ok(None) if self.is_reached_through_members_alone(literal) => DeclaredType::untyped(),
            _ => united,
        }
    }

    fn is_reached_through_members_alone(&mut self, literal: ExprId) -> bool {
        let (hir, bound) = (self.hir, self.bound);
        let (ExprKind::Object(properties), Parent::VarInit(declaration)) =
            (hir[literal].kind, bound.parent_of_expr(literal))
        else {
            return false;
        };
        let name = hir[declaration].pat;
        let Some(variable) = bound.declared_symbol(Decl::Var(name)).some() else {
            return false;
        };
        matches!(hir[name].kind, PatKind::Ident(_))
            && properties.iter().all(|property| {
                matches!(
                    hir[property].kind,
                    PropKind::Init | PropKind::Shorthand | PropKind::Method
                )
            })
            && matches!(
                bound.binding_kind(variable),
                BindingKind::Const | BindingKind::Let
            )
            && bound.binding_stability(variable) == BindingStability::Stable
            && !bound.is_visible_to_eval(variable)
            && matches!(
                bound.code_unit(bound.symbol_scope(variable)),
                CodeUnit::Function(_)
            )
            && !self.variables_that_leave_whole().contains(&variable)
    }

    fn variables_that_leave_whole(&mut self) -> Rc<FxHashSet<SymbolId>> {
        if let Some(found) = &self.layouts.variables_that_leave_whole {
            return Rc::clone(found);
        }
        let (hir, bound) = (self.hir, self.bound);
        let mut found = FxHashSet::default();
        for (mention, node) in (0..).map(ExprId).zip(hir.exprs.iter()) {
            if matches!(node.kind, ExprKind::Ident(_))
                && bound.is_evaluated_ident(mention)
                && let Binding::Symbol(variable) = bound.binding(mention)
                && !reaches_member_alone(hir, bound, mention)
            {
                found.insert(variable);
            }
        }
        let found = Rc::new(found);
        self.layouts.variables_that_leave_whole = Some(Rc::clone(&found));
        found
    }

    pub(super) fn compute_object_type_fields(&mut self, layout: LayoutId) -> OwnFields {
        let listed = self.list_fields(layout);
        if !listed.is_known {
            return OwnFields::default();
        }
        loop {
            let number_of_types = self.layouts.source_types(layout).len();
            for index in 0..listed.fields.len() as u32 {
                self.listed_field_position(layout, &listed, index);
            }
            if self.layouts.source_types(layout).len() == number_of_types {
                break;
            }
        }
        let is_growing = self.layouts.is_growing(layout);
        let mut fields = OwnFields::default();
        for field in &listed.fields {
            let declared = field.declared.get().0.filter(|_| !is_growing);
            fields.add(Field {
                key: Some(self.find_key(field.name)),
                declared: declared.unwrap_or_else(DeclaredType::untyped),
                flags: field.flags.get(),
                ..Field::default()
            });
        }
        fields.finish()
    }

    fn find_object_type_key(
        &mut self,
        ty: CheckerTypeId,
        origin: ObjectOrigin,
    ) -> Option<ObjectTypeKey> {
        let origin = match origin {
            ObjectOrigin::Computed => return None,
            origin @ (ObjectOrigin::Symbol(_)
            | ObjectOrigin::TypeLiteral { .. }
            | ObjectOrigin::MappedType { .. }
            | ObjectOrigin::ObjectLiteral { .. }) => origin,
        };
        Some(ObjectTypeKey::Type {
            origin,
            identity: self.queries.type_identity(ty).ok()?,
            is_checked: self.is_checked(),
        })
    }

    fn compute_fields_of_type(&mut self, ty: CheckerTypeId) -> Option<FieldsOfType> {
        let members = self.queries.listed_members(ty).ok()?;
        let listed = self.sort_listed_fields(ty, members);
        let mut fields = Vec::with_capacity(listed.len());
        let mut is_kept = true;
        let outer = self.layouts.holder_in_progress;
        for &(name, member) in listed.iter() {
            self.layouts.holder_in_progress = Some(HolderInProgress::new(ty, member));
            let types = self.queries.listed_member_types(ty, member);
            is_kept = is_kept && self.queries.keeps_listed_member_types(ty, member);
            let declared = self.create_member_position(types);
            let declared = match member.is_optional {
                true => self.add_undefined(declared),
                false => declared,
            };
            fields.push(Field {
                key: Some(self.find_key(name)),
                declared,
                flags: listed_member_flags(member),
                ..Field::default()
            });
        }
        self.layouts.holder_in_progress = outer;
        Some(FieldsOfType {
            fields,
            declared_order: self.find_declared_order(ty, &listed),
            is_kept,
        })
    }

    pub(super) fn has_module(&self, home: FileId) -> bool {
        self.queries.files().is_compiled(home) && !self.inputs.is_left_out(home)
    }

    pub(super) fn define_names_of_type(&mut self, layout: LayoutId, ty: CheckerTypeId) {
        self.define_names_of_type_from(layout, ty, None);
    }

    fn define_names_of_type_from(
        &mut self,
        layout: LayoutId,
        ty: CheckerTypeId,
        origin: Option<ObjectOrigin>,
    ) {
        let Ok(members) = self.queries.listed_members(ty) else {
            return;
        };
        let listed = self.sort_listed_fields(ty, members);
        let place = self.find_place(ty, origin);
        let key = ObjectTypeKey::Names {
            flags: describe_flags(listed.iter().map(|field| listed_member_flags(field.1))),
            has_place: place.is_some(),
        };
        let said = self.layouts.named_types.get(&(layout, key)).copied();
        if said.is_some_and(|(_, place_of_speaker)| place_of_speaker <= place) {
            return;
        }
        let said_key = self.said_key(layout, key);
        if said.is_none() && self.is_key_said_by_an_earlier_file(said_key) {
            return;
        }
        let mut fields = Vec::with_capacity(listed.len());
        for &(name, member) in listed.iter() {
            fields.push(Field {
                key: Some(self.find_key(name)),
                declared: DeclaredType::unsaid(),
                flags: listed_member_flags(member),
                ..Field::default()
            });
        }
        let order = self.find_declared_order(ty, &listed);
        let definition = self.create_definition(place, fields, order);
        let index = match said {
            Some((index, _)) => {
                self.fragment.define_object_type_anew(index, definition);
                index
            }
            None => {
                if let Some((names, key)) = said_key {
                    self.fragment.note_said_key(names, key);
                }
                (self.fragment).define_object_type(layout, definition, Some(key))
            }
        };
        self.layouts
            .named_types
            .insert((layout, key), (index, place));
    }

    fn said_key(&self, layout: LayoutId, key: ObjectTypeKey) -> Option<SaidKey> {
        match self.fragment.layout_key(layout) {
            LayoutKey::ObjectType {
                origin: ObjectOrigin::Computed,
                instantiation,
            } => Some((instantiation, key)),
            _ => None,
        }
    }

    fn is_key_said_by_an_earlier_file(&self, key: Option<SaidKey>) -> bool {
        let said_by = key.and_then(|key| self.inputs.said_types.find_key(&key));
        said_by.is_some_and(|said_by| said_by < self.file)
    }

    pub(super) fn define_object_type_layout(&mut self, layout: LayoutId, types: &[CheckerTypeId]) {
        let has_home = self.fragment.layout_key(layout).home_file().is_some();
        let mut literals: SmallVec<[CheckerTypeId; 4]> = SmallVec::new();
        let mut has_written_type = false;
        for &ty in types {
            let origin = match has_home {
                true => None,
                false => Some(self.queries.object_origin(ty)),
            };
            if let Some(ObjectOrigin::ObjectLiteral { file, .. }) = origin {
                self.define_names_of_type_from(layout, ty, origin);
                if file == self.file {
                    literals.push(ty);
                }
                continue;
            }
            has_written_type = true;
            if !has_home && self.is_said_by_an_earlier_file(ty) {
                continue;
            }
            let unstable_answers = self.queries.count_unstable_answers();
            let key = origin.and_then(|origin| self.find_object_type_key(ty, origin));
            let said_key = key.and_then(|key| self.said_key(layout, key));
            if self.is_key_said_by_an_earlier_file(said_key) {
                continue;
            }
            let Some(found) = self.compute_fields_of_type(ty) else {
                continue;
            };
            let place = self.find_place(ty, origin);
            let definition = self.create_definition(place, found.fields, found.declared_order);
            let is_computed = matches!(origin, Some(ObjectOrigin::Computed));
            if (key.is_some() || is_computed)
                && found.is_kept
                && self.queries.count_unstable_answers() == unstable_answers
            {
                self.note_that_the_file_has_said(ty);
                if let Some((names, key)) = said_key {
                    self.fragment.note_said_key(names, key);
                }
            }
            self.define_type(layout, definition, key);
        }
        if !has_written_type
            && !self.layouts.is_growing(layout)
            && (self.is_checked() || self.are_tables_of_instances(&literals))
        {
            self.define_types_of_literals(layout, &literals);
        }
    }

    /// `const types = { num: new TokenType("num"), .. }` of an unchecked file: every field holds an instance of a class.
    fn are_tables_of_instances(&mut self, literals: &[CheckerTypeId]) -> bool {
        const FEWEST_FIELDS_OF_TABLE: usize = 8;
        !literals.is_empty()
            && literals.iter().all(|&ty| {
                let Ok(members) = self.queries.listed_members(ty) else {
                    return false;
                };
                members.len() >= FEWEST_FIELDS_OF_TABLE
                    && members
                        .iter()
                        .all(|&member| self.is_member_instance(ty, member))
            })
    }

    fn is_member_instance(&mut self, ty: CheckerTypeId, member: ListedMember) -> bool {
        let Ok(checked) = self.queries.listed_member_types(ty, member).checked else {
            return false;
        };
        matches!(
            self.queries.type_shape(checked).map(|shape| shape.kind),
            Ok(ShapeKind::Class(_) | ShapeKind::ConstructorFunctionInstance(_))
        )
    }

    /// The types that the checker infers for the fields of literals without a written type.
    /// They say what a field is expected to hold, and only where no written type does.
    fn define_types_of_literals(&mut self, layout: LayoutId, literals: &[CheckerTypeId]) {
        let mut united: Option<FieldsOfType> = None;
        for &ty in literals {
            let Some(found) = self.infer_fields_of_literal(ty) else {
                return;
            };
            let Some(united) = &mut united else {
                united = Some(found);
                continue;
            };
            for (field, other) in united.fields.iter_mut().zip(&found.fields) {
                debug_assert_eq!(field.key, other.key, "one layout has one set of names");
                let types = &mut self.fragment.types;
                field.declared.ty = types.union(field.declared.ty, other.declared.ty);
                field.declared.flags = field.declared.flags & other.declared.flags;
            }
        }
        let Some(mut united) = united else {
            return;
        };
        let says_nothing = |field: &Field| field.declared.ty == TypeTable::ANYTHING;
        if united.fields.iter().all(says_nothing) || self.layouts.is_growing(layout) {
            return;
        }
        for field in &mut united.fields {
            field.declared = field.declared.inferred();
        }
        let key = ObjectTypeKey::Literals { file: self.file };
        let definition = self.create_definition(None, united.fields, united.declared_order);
        self.fragment
            .define_object_type(layout, definition, Some(key));
    }

    fn infer_fields_of_literal(&mut self, ty: CheckerTypeId) -> Option<FieldsOfType> {
        let members = self.queries.listed_members(ty).ok()?;
        let listed = self.sort_listed_fields(ty, members);
        let mut fields = Vec::with_capacity(listed.len());
        for &(name, member) in listed.iter() {
            let declared = match self.is_member_function(ty, member) {
                true => DeclaredType::untyped(),
                false => self.position_declared_by_member(ty, member),
            };
            fields.push(Field {
                key: Some(self.find_key(name)),
                declared,
                flags: listed_member_flags(member),
                ..Field::default()
            });
        }
        Some(FieldsOfType {
            fields,
            declared_order: self.find_declared_order(ty, &listed),
            is_kept: true,
        })
    }

    fn is_member_function(&mut self, ty: CheckerTypeId, member: ListedMember) -> bool {
        if member.kind == ObjectMemberKind::Method {
            return true;
        }
        let Ok(checked) = self.queries.listed_member_types(ty, member).checked else {
            return false;
        };
        let Ok(shape) = self.queries.type_shape(checked) else {
            return false;
        };
        matches!(
            shape.kind,
            ShapeKind::Function(_) | ShapeKind::ClassConstructor(_)
        )
    }

    fn find_place(
        &mut self,
        ty: CheckerTypeId,
        origin: Option<ObjectOrigin>,
    ) -> Option<(FileId, u32)> {
        let declaration = self.find_declaration(ty, origin);
        declaration.filter(|&(home, _)| self.has_module(home))
    }

    fn create_definition(
        &mut self,
        place: Option<(FileId, u32)>,
        fields: Vec<Field>,
        declared_order: Vec<u32>,
    ) -> Layout {
        let (module, position) = match place {
            Some((home, position)) => {
                let module = self.fragment.declare_module(ModuleRef::File(home));
                (Some(module), position)
            }
            None => (None, 0),
        };
        Layout {
            kind: LayoutKind::Record,
            module,
            position,
            fields,
            declared_order,
            ..Layout::default()
        }
    }

    fn define_type(
        &mut self,
        layout: LayoutId,
        mut definition: Layout,
        key: Option<ObjectTypeKey>,
    ) {
        if self.layouts.is_growing(layout) {
            for field in &mut definition.fields {
                field.declared = DeclaredType::untyped();
            }
        }
        self.fragment.define_object_type(layout, definition, key);
    }

    fn compare_name(&self, name: FieldName, description: &[u8]) -> Ordering {
        match name {
            FieldName::Text(text) => match description.split_first() {
                Some((kind, rest)) => KIND_OF_TEXT
                    .cmp(kind)
                    .then_with(|| self.queries.atom_bytes(text).cmp(rest)),
                None => Ordering::Greater,
            },
            FieldName::Key(key) => {
                let written = self.fragment.property_keys.get(key);
                match (written.kind, written.text, description.split_first()) {
                    (PropertyKeyKind::Text, Some(text), Some((kind, rest))) => KIND_OF_TEXT
                        .cmp(kind)
                        .then_with(|| self.fragment.strings.get(text).cmp(rest)),
                    _ => match self.describe_key(key) {
                        Some(described) => described.as_slice().cmp(description),
                        None => Ordering::Less,
                    },
                }
            }
        }
    }

    fn describe_key(&self, key: PropertyKeyId) -> Option<KeyDescription> {
        let key = self.fragment.property_keys.get(key);
        let mut description = KeyDescription::new();
        description.push(key.kind.to_wire() as u8);
        match key.kind {
            PropertyKeyKind::Text
            | PropertyKeyKind::EnginePrivateName
            | PropertyKeyKind::ModulePrivateName
            | PropertyKeyKind::RegisteredSymbol => {
                description.extend_from_slice(self.fragment.strings.get(key.text?));
            }
            PropertyKeyKind::WellKnownSymbol => description.push(key.symbol?.to_wire() as u8),
            PropertyKeyKind::CreatedSymbol => {
                let ModuleRef::File(home) = self.fragment.module_ref(key.module?) else {
                    return None;
                };
                description.extend_from_slice(&key.call_number?.to_be_bytes());
                if let Some(text) = key.text {
                    description.extend_from_slice(self.fragment.strings.get(text));
                }
                description.extend_from_slice(&home.0.to_be_bytes());
            }
            PropertyKeyKind::PrivateName => return None,
        }
        Some(description)
    }

    pub(crate) fn untyped_layout(&mut self, members: &[Member]) -> LayoutId {
        self.untyped_layout_made_at(members, None)
    }

    pub(in crate::lower) fn untyped_layout_made_at(
        &mut self,
        members: &[Member],
        site: Option<ExprId>,
    ) -> LayoutId {
        let site = site.map(|site| [b"\xffmade at ".as_slice(), &site.0.to_le_bytes()].concat());
        self.untyped_layout_identified_by(members, site.as_deref())
    }

    /// The object that a module of a bundle finds as its exports. No other object shares its layout.
    pub(in crate::lower) fn inner_module_exports_layout(&mut self, callback: FnId) -> LayoutId {
        let site = [b"\xffexports of ".as_slice(), &callback.0.to_le_bytes()].concat();
        self.untyped_layout_identified_by(&[], Some(&site))
    }

    fn untyped_layout_identified_by(
        &mut self,
        members: &[Member],
        site: Option<&[u8]>,
    ) -> LayoutId {
        let mut sorted = Vec::with_capacity(members.len());
        for (source_index, &(key, kind)) in members.iter().enumerate() {
            match kind {
                ObjectMemberKind::Field | ObjectMemberKind::Method => {}
                _ => continue,
            }
            if !can_be_field(self, key) {
                continue;
            }
            let Some(description) = self.describe_key(key) else {
                continue;
            };
            sorted.push(UntypedMember {
                description,
                key,
                kind,
                source_index,
            });
        }
        sorted.shared_sort_by(|a, b| a.description.cmp(&b.description));
        sorted.dedup_by(|later, earlier| {
            let is_repeated = later.key == earlier.key;
            if is_repeated {
                earlier.kind = later.kind;
            }
            is_repeated
        });
        let limit = self.inputs.limits.get(LimitId::FieldsInKeyOrder);
        if sorted.len() as u64 > limit {
            let mut source_indexes: Vec<usize> =
                sorted.iter().map(|member| member.source_index).collect();
            source_indexes.sort_unstable();
            let first_dropped = source_indexes[limit as usize];
            sorted.retain(|member| member.source_index < first_dropped);
        }
        let descriptions = sorted
            .iter()
            .map(|member| (member.description.as_slice(), member.kind));
        let layout = self.fragment.declare_layout(LayoutKey::UntypedLiteral {
            file: self.file,
            members: identity_of_keys(descriptions, site),
        });
        if self.fragment.is_layout_defined(layout) {
            return layout;
        }
        let mut fields = OwnFields::default();
        for member in &sorted {
            fields.add(Field {
                key: Some(member.key),
                declared: DeclaredType::untyped(),
                flags: member_flags(member.kind, true),
                ..Field::default()
            });
        }
        let fields = self.layouts.store_fields(layout, fields.finish());
        let definition = Layout {
            kind: LayoutKind::Record,
            module: Some(self.module_id()),
            fields: fields.as_slice().to_vec(),
            declared_order: order_fields_by(sorted.len(), |field| {
                sorted[field].source_index as u32
            }),
            ..Layout::default()
        };
        self.fragment.define_layout(layout, definition);
        layout
    }

    pub(in crate::lower) fn layout_of_names(
        &mut self,
        literal: ExprId,
        members: &[Member],
    ) -> LayoutId {
        if let Some(&layout) = self.layouts.literals.get(&literal) {
            return layout;
        }
        let layout = self.untyped_layout(members);
        self.layouts.literals.insert(literal, layout);
        layout
    }

    pub(in crate::lower) fn layout_of_names_made_at(
        &mut self,
        site: ExprId,
        members: &[Member],
    ) -> LayoutId {
        if let Some(&layout) = self.layouts.literals.get(&site) {
            return layout;
        }
        let layout = self.untyped_layout_made_at(members, Some(site));
        self.layouts.literals.insert(site, layout);
        layout
    }

    pub(in crate::lower) fn is_field_name(&mut self, name: Atom) -> bool {
        let key = self.name_key(name);
        can_be_field(self, key)
    }

    pub(in crate::lower) fn is_name_on_object_prototype(&self, name: Atom) -> bool {
        let is_listed = self.inputs.builtin_names.get(name).is_some_and(|name| {
            !matches!(
                table::member(BuiltinId::ObjectPrototype, name),
                table::MemberLookup::Absent
            )
        });
        let added = self.inputs.names_added_to_builtins;
        is_listed || added.contains(&(BuiltinId::ObjectPrototype, name))
    }

    fn collect_names_copied_from_literal(&mut self, source: ExprId, members: &mut Members) {
        if let Ok(ty) = self.queries.expression_type(source)
            && matches!(
                self.queries.object_origin(ty),
                ObjectOrigin::ObjectLiteral { .. }
            )
        {
            self.collect_names_listed_by(ty, members);
        } else if let Some(ty) = self.find_literal_type_expected_of_parameter(source) {
            self.collect_names_listed_by(ty, members);
        }
    }

    pub(in crate::lower) fn find_literal_type_expected_of_parameter(
        &mut self,
        source: ExprId,
    ) -> Option<CheckerTypeId> {
        if self.is_checked() || !matches!(self.hir[source].kind, ExprKind::Ident(_)) {
            return None;
        }
        let named = self.bound.symbol_of_expr(source);
        if named.is_none() {
            return None;
        }
        let [Decl::Param(pattern)] = *self.bound.symbol(named).decls else {
            return None;
        };
        if !self.queries.is_given_by_written_calls_alone(pattern) {
            return None;
        }
        let expected = self.queries.binding_type(pattern).ok()?;
        let expected = self.queries.without_nullish(expected).ok()?;
        let is_written_literal = matches!(
            self.queries.object_origin(expected),
            ObjectOrigin::ObjectLiteral { .. }
        );
        is_written_literal.then_some(expected)
    }

    pub(in crate::lower) fn adds_names_to_literal_expected_of_parameter(
        &mut self,
        literal: ExprId,
    ) -> bool {
        let hir = self.hir;
        let ExprKind::Object(properties) = hir[literal].kind else {
            return false;
        };
        let mut rest = properties.iter();
        let Some(first) = rest.next().map(|first| hir[first]) else {
            return false;
        };
        if first.kind != PropKind::Spread {
            return false;
        }
        let Some(expected) = self.find_literal_type_expected_of_parameter(first.value) else {
            return false;
        };
        let mut copied = Members::new();
        self.collect_names_listed_by(expected, &mut copied);
        let copied: FxHashSet<PropertyKeyId> = copied.iter().map(|&(listed, _)| listed).collect();
        rest.any(|property| {
            let is_written_value = matches!(
                hir[property].kind,
                PropKind::Init | PropKind::Shorthand | PropKind::Method
            );
            match hir.runtime_property_key(property) {
                PropKey::Name(name) if is_written_value => !copied.contains(&self.name_key(name)),
                _ => false,
            }
        })
    }

    fn collect_literal_members(&mut self, literal: ExprId) -> Members {
        let hir = self.hir;
        let mut members = Members::new();
        let ExprKind::Object(properties) = hir[literal].kind else {
            debug_assert!(false, "an object literal was expected");
            return members;
        };
        for property in properties.iter() {
            let kind = match hir[property].kind {
                PropKind::Init | PropKind::Shorthand => ObjectMemberKind::Field,
                PropKind::Method => ObjectMemberKind::Method,
                PropKind::Spread => {
                    self.collect_names_copied_from_literal(hir[property].value, &mut members);
                    continue;
                }
                PropKind::Getter | PropKind::Setter => continue,
            };
            match hir.runtime_property_key(property) {
                PropKey::Name(name) => members.push((self.name_key(name), kind)),
                PropKey::Computed(computed) => {
                    if let Some(key) = self.find_locked_symbol_key(computed) {
                        members.push((key, kind));
                    }
                }
                PropKey::None | PropKey::Private(_) => {}
            }
        }
        members
    }

    fn writes_name_under_index_signature(&mut self, literal: ExprId, ty: CheckerTypeId) -> bool {
        let signatures = self.queries.index_signatures(ty);
        if !signatures.is_ok_and(|signatures| !signatures.is_empty()) {
            return false;
        }
        let hir = self.hir;
        let ExprKind::Object(properties) = hir[literal].kind else {
            return false;
        };
        properties.iter().any(|property| {
            let PropKey::Name(name) = hir.runtime_property_key(property) else {
                return false;
            };
            matches!(
                self.queries.find_member(ty, name),
                Ok(MemberLookup::Index(_))
            )
        })
    }

    fn find_contextual_layout(&mut self, literal: ExprId) -> Option<LayoutId> {
        if let Some(found) = self.find_target_layout(literal) {
            return Some(found);
        }
        let ty = self.queries.contextual_type(literal).ok()??;
        if self.writes_name_under_index_signature(literal, ty) {
            return None;
        }
        let layout = self.object_type_layout(ty)?;
        let is_written = matches!(
            self.queries.object_origin(ty),
            ObjectOrigin::Symbol(_)
                | ObjectOrigin::TypeLiteral { .. }
                | ObjectOrigin::MappedType { .. }
        );
        if is_written && self.is_checked() {
            let written = &mut self.layouts.written_types_of_literals;
            written.insert(literal, (layout, ty));
        }
        Some(layout)
    }

    fn collect_names_listed_by(&mut self, ty: CheckerTypeId, members: &mut Members) {
        let mut pending: SmallVec<[CheckerTypeId; 4]> = smallvec![ty];
        while let Some(ty) = pending.pop() {
            let Ok(shape) = self.queries.type_shape(ty) else {
                continue;
            };
            match shape.kind {
                ShapeKind::Union(parts) => pending.extend(parts.iter().rev().copied()),
                ShapeKind::Object if !self.is_dictionary_type(ty) => {
                    let Ok(listed) = self.queries.listed_members(ty) else {
                        continue;
                    };
                    let mut listed: SmallVec<[ListedMember; 8]> = listed.iter().copied().collect();
                    listed.sort_by_key(|member| member.property_index);
                    for member in listed {
                        if let MemberName::String(name) = member.name {
                            members.push((self.name_key(name), ObjectMemberKind::Field));
                        }
                    }
                }
                _ => {}
            }
        }
    }

    fn find_layout_of_assigned_names(&mut self, literal: ExprId) -> Option<LayoutId> {
        let hir = self.hir;
        let Parent::Expr(parent) = self.bound.parent_of_expr(literal) else {
            return None;
        };
        let ExprKind::Call(call) = hir[parent].kind else {
            return None;
        };
        let call = hir[call];
        let mut arguments = hir.ids(call.args);
        if arguments.next() != Some(literal) {
            return None;
        }
        let callee = hir.skip_type_assertions(call.callee);
        let builtin = self.builtins.builtin_of_expression(callee)?;
        if table::canonical_id(builtin) != BuiltinId::ObjectAssign {
            return None;
        }
        let mut members = self.collect_literal_members(literal);
        let number_written = members.len();
        for source in arguments {
            if matches!(hir[source].kind, ExprKind::Spread(_)) {
                return None;
            }
            if let Ok(ty) = self.queries.expression_type(source) {
                self.collect_names_listed_by(ty, &mut members);
            }
        }
        (members.len() > number_written).then(|| self.untyped_layout(&members))
    }

    /// `Object.defineProperty(record, "size", { get() { .. } })`: the object, the name, and whether the descriptor writes an accessor.
    fn find_definition_by(&self, call: ExprId) -> Option<(ExprId, Atom, bool)> {
        let hir = self.hir;
        let ExprKind::Call(call) = hir[call].kind else {
            return None;
        };
        let call = hir[call];
        if call.args.len() != 3 {
            return None;
        }
        let ExprKind::String(name) = hir[hir.skip_type_assertions(hir.id_at(call.args, 1))].kind
        else {
            return None;
        };
        let descriptor = hir.skip_type_assertions(hir.id_at(call.args, 2));
        let writes_accessor = match hir[descriptor].kind {
            ExprKind::Object(properties) => properties.iter().any(|property| {
                matches!(
                    hir.runtime_property_key(property),
                    PropKey::Name(known::get | known::set)
                )
            }),
            _ => false,
        };
        let callee = hir.skip_type_assertions(call.callee);
        let builtin = table::canonical_id(self.builtins.builtin_of_expression(callee)?);
        let defines = builtin == BuiltinId::ObjectDefineProperty;
        defines.then(|| (hir.id_at(call.args, 0), name, writes_accessor))
    }

    /// The literal that `object` is or is initialized with.
    fn find_literal_held_by(&self, object: ExprId) -> Option<ExprId> {
        let (hir, bound) = (self.hir, self.bound);
        let mut object = hir.skip_type_assertions(object);
        if let (ExprKind::Ident(_), Binding::Symbol(symbol)) =
            (hir[object].kind, bound.binding(object))
            && let BindingInitializer::Expression(value) = bound.binding_initializer(hir, symbol)
        {
            object = hir.skip_type_assertions(value);
        }
        matches!(hir[object].kind, ExprKind::Object(_) | ExprKind::Array(_)).then_some(object)
    }

    fn texts_of_written_list(&self, list: ExprId) -> Option<SmallVec<[Atom; 2]>> {
        let hir = self.hir;
        let ExprKind::Array(elements) = hir[list].kind else {
            return None;
        };
        let texts =
            hir.ids(elements).map(
                |element| match hir[hir.skip_type_assertions(element)].kind {
                    ExprKind::String(text) => Some(text),
                    _ => None,
                },
            );
        texts.collect()
    }

    /// `for (const key of ["x", "y"])`, `["x", "y"].forEach(key => ..)`: the lists that the variables go through.
    fn collect_iterated_lists(&self, calls: &[ExprId]) -> FxHashMap<SymbolId, ExprId> {
        let (hir, bound) = (self.hir, self.bound);
        let mut lists = FxHashMap::default();
        let mut note = |declaration: Decl, pattern: PatId, list: ExprId| {
            if matches!(hir[pattern].kind, PatKind::Ident(_))
                && let Some(symbol) = bound.declared_symbol(declaration).some()
            {
                lists.insert(symbol, list);
            }
        };
        for statement in (0..hir.stmts.len() as u32).map(StmtId) {
            if let StmtKind::ForOf {
                left,
                expr,
                is_await: false,
                ..
            } = hir[statement].kind
                && let StmtKind::Var(declarations) = hir[left].kind
                && let Some(declaration) = declarations.iter().next()
            {
                let pattern = hir[declaration].pat;
                note(Decl::Var(pattern), pattern, expr);
            }
        }
        for &call in calls {
            let ExprKind::Call(site) = hir[call].kind else {
                continue;
            };
            if let Some(callback) = hir.ids(hir[site].args).next()
                && let ExprKind::Fn(function) = hir[hir.skip_type_assertions(callback)].kind
                && let Some((list, MemberKey::Name(name))) =
                    hir.member_key(hir.skip_type_assertions(hir[site].callee))
                && self.queries.atom_bytes(name) == b"forEach"
                && let Some(parameter) = hir[function].params.iter().next()
            {
                let pattern = hir[parameter].pat;
                note(Decl::Param(pattern), pattern, list);
            }
        }
        lists
    }

    /// `for (const level of ["info", "warn"]) logger[level] = ..`
    fn add_names_from_loops(
        &self,
        expressions: &ExprsByKind,
        laid: &mut FxHashMap<ExprId, SmallVec<[Atom; 2]>>,
    ) {
        let (hir, bound) = (self.hir, self.bound);
        let mut stores: Vec<(SymbolId, ExprId)> = Vec::new();
        for &expression in expressions.of(ExprTag::Assign) {
            let ExprKind::Assign {
                op: None, target, ..
            } = hir[expression].kind
            else {
                continue;
            };
            let ExprKind::Index { obj, index, .. } = hir[hir.skip_type_assertions(target)].kind
            else {
                continue;
            };
            let index = hir.skip_type_assertions(index);
            let (ExprKind::Ident(_), Binding::Symbol(key)) =
                (hir[index].kind, bound.binding(index))
            else {
                continue;
            };
            if let Some(literal) = self.find_literal_held_by(obj)
                && let ExprKind::Object(_) = hir[literal].kind
            {
                stores.push((key, literal));
            }
        }
        if stores.is_empty() {
            return;
        }
        let lists = self.collect_iterated_lists(expressions.of(ExprTag::Call));
        let mut texts_of_lists: FxHashMap<ExprId, Option<SmallVec<[Atom; 2]>>> =
            FxHashMap::default();
        let mut added: FxHashSet<(ExprId, ExprId)> = FxHashSet::default();
        let mut number_of_names = 0;
        for (key, literal) in stores {
            let Some(list) = (lists.get(&key)).and_then(|&list| self.find_literal_held_by(list))
            else {
                continue;
            };
            let texts = texts_of_lists
                .entry(list)
                .or_insert_with(|| self.texts_of_written_list(list));
            if let Some(texts) = texts
                && number_of_names + texts.len() <= MOST_NAMES_FROM_LOOPS
                && added.insert((literal, list))
            {
                number_of_names += texts.len();
                laid.entry(literal).or_default().extend_from_slice(texts);
            }
        }
    }

    fn compute_literal_names(&mut self) -> FxHashMap<ExprId, SmallVec<[Atom; 2]>> {
        let (hir, bound) = (self.hir, self.bound);
        let expressions = self.queries.expressions_by_kind(self.file);
        let mut defined: FxHashMap<ExprId, SmallVec<[Atom; 2]>> = FxHashMap::default();
        let mut defined_otherwise: FxHashSet<(ExprId, Atom)> = FxHashSet::default();
        for &call in expressions.of(ExprTag::Call) {
            let Some((object, name, writes_accessor)) = self.find_definition_by(call) else {
                continue;
            };
            let mut object = hir.skip_type_assertions(object);
            if let (ExprKind::Ident(_), Binding::Symbol(symbol)) =
                (hir[object].kind, bound.binding(object))
                && let BindingInitializer::Expression(value) =
                    bound.binding_initializer(hir, symbol)
            {
                object = hir.skip_type_assertions(value);
            }
            if !matches!(hir[object].kind, ExprKind::Object(_)) {
                continue;
            }
            if !writes_accessor {
                defined_otherwise.insert((object, name));
                continue;
            }
            defined.entry(object).or_default().push(name);
        }
        for (literal, names) in &mut defined {
            names.retain(|name| !defined_otherwise.contains(&(*literal, *name)));
        }
        defined.retain(|_, names| !names.is_empty());
        self.add_names_from_loops(&expressions, &mut defined);
        for names in defined.values_mut() {
            let mut known: FxHashSet<Atom> = FxHashSet::default();
            names.retain(|name| known.insert(*name));
        }
        defined
    }

    fn find_layout_of_added_names(&mut self, literal: ExprId) -> Option<LayoutId> {
        if self.layouts.names_on_literals.is_none() {
            self.layouts.names_on_literals = Some(self.compute_literal_names());
        }
        let laid = self.layouts.names_on_literals.as_ref()?;
        let names = laid.get(&literal)?.clone();
        let mut members = self.collect_literal_members(literal);
        let mut laid = Members::new();
        if let Ok(ty) = self.queries.expression_type(literal) {
            self.collect_names_listed_by(ty, &mut laid);
        }
        for name in names {
            let key = self.name_key(name);
            if self.find_element_index(key).is_none() {
                laid.push((key, ObjectMemberKind::Field));
            }
        }
        let mut listed: FxHashSet<PropertyKeyId> = members.iter().map(|&(key, _)| key).collect();
        members.extend(laid.into_iter().filter(|&(key, _)| listed.insert(key)));
        Some(self.untyped_layout_made_at(&members, Some(literal)))
    }

    fn find_layout_of_copied_names(&mut self, literal: ExprId) -> Option<LayoutId> {
        let hir = self.hir;
        let ExprKind::Object(properties) = hir[literal].kind else {
            return None;
        };
        let mut copied = Members::new();
        let mut holds_spread = false;
        for property in properties.iter() {
            if hir[property].kind == PropKind::Spread {
                holds_spread = true;
                self.collect_names_copied_from_literal(hir[property].value, &mut copied);
            }
        }
        if !holds_spread {
            return None;
        }
        let ty = self.queries.expression_type(literal).ok()?;
        let listed = self.queries.listed_members(ty);
        if listed.is_ok_and(|listed| !listed.is_empty()) {
            return None;
        }
        let members = self.collect_literal_members(literal);
        if members.is_empty() {
            return None;
        }
        if copied.is_empty() {
            self.layouts.literals_opened_at_once.insert(literal);
        }
        Some(self.untyped_layout_made_at(&members, Some(literal)))
    }

    pub(in crate::lower) fn is_opened_at_once(&self, literal: ExprId) -> bool {
        self.layouts.literals_opened_at_once.contains(&literal)
    }

    pub(in crate::lower) fn literal_layout(&mut self, literal: ExprId) -> LayoutId {
        if let Some(&layout) = self.layouts.literals.get(&literal) {
            return layout;
        }
        let first = self.find_first_namespace_literal(literal);
        let is_first_in_progress =
            first != literal && self.layouts.literals_in_progress.contains(&first);
        self.layouts.literals_in_progress.push(literal);
        if first != literal && !is_first_in_progress {
            let layout = self.literal_layout(first);
            self.layouts.literals_in_progress.pop();
            self.layouts.literals.insert(literal, layout);
            return layout;
        }
        let checked = self
            .find_contextual_layout(literal)
            .or_else(|| self.find_layout_of_assigned_names(literal))
            .or_else(|| self.find_layout_of_added_names(literal))
            .or_else(|| self.find_layout_of_enclosing_list(literal))
            .or_else(|| self.find_layout_of_copied_names(literal))
            .or_else(|| self.find_checked_layout(literal));
        let layout = checked.unwrap_or_else(|| {
            let members = self.collect_literal_members(literal);
            self.untyped_layout(&members)
        });
        self.layouts.literals_in_progress.pop();
        if !is_first_in_progress {
            self.layouts.literals.insert(literal, layout);
        }
        layout
    }

    fn number_object_type(
        &mut self,
        ty: CheckerTypeId,
        literal: Option<ExprId>,
        origin: Option<ObjectOrigin>,
    ) -> Option<LayoutId> {
        let members = self.queries.listed_members(ty).ok()?;
        let (identity, is_empty) = self.describe_names(ty, members);
        let origin = origin.unwrap_or_else(|| self.queries.object_origin(ty));
        let home_of_functions = match (origin, literal) {
            (_, Some(expression)) => {
                literal_writes_functions_alone(self.hir, expression).then_some(self.file)
            }
            (ObjectOrigin::ObjectLiteral { file, expression }, None) => {
                literal_writes_functions_alone(self.queries.files().hir(file), expression)
                    .then_some(file)
            }
            (_, None) => None,
        };
        let identity = match home_of_functions {
            Some(file) if !is_empty => identity.in_file(file),
            _ => identity,
        };
        let origin = match (origin, literal) {
            _ if !is_empty => ObjectOrigin::Computed,
            (_, Some(expression)) => ObjectOrigin::ObjectLiteral {
                file: self.file,
                expression,
            },
            (origin @ ObjectOrigin::ObjectLiteral { .. }, None) => origin,
            (_, None) => ObjectOrigin::Computed,
        };
        Some(self.fragment.number_layout(LayoutKey::ObjectType {
            origin,
            instantiation: identity,
        }))
    }

    fn number_object_type_once_in_task(
        &mut self,
        ty: CheckerTypeId,
        origin: Option<ObjectOrigin>,
    ) -> Option<LayoutId> {
        if let Some(known) = self.find_number_of_object_type(ty) {
            return known;
        }
        let unstable_answers = self.queries.count_unstable_answers();
        let layout = self.number_object_type(ty, None, origin);
        if self.queries.count_unstable_answers() == unstable_answers {
            self.keep_number_of_object_type(ty, layout);
        }
        layout
    }

    fn declare_object_type(
        &mut self,
        ty: CheckerTypeId,
        literal: Option<ExprId>,
        origin: Option<ObjectOrigin>,
    ) -> Option<LayoutId> {
        let layout = match literal {
            Some(_) => self.number_object_type(ty, literal, origin)?,
            None => self.number_object_type_once_in_task(ty, origin)?,
        };
        self.fragment.name_layout(layout);
        if self.layouts.is_growing(layout) || !self.layouts.add_source_type(layout, ty) {
            return Some(layout);
        }
        if self.grows_without_end(ty) {
            self.layouts.mark_growing(layout);
            return Some(layout);
        }
        if let Some(listed) = self.layouts.stored_listed_fields(layout)
            && listed.is_known
            && let Ok(members) = self.queries.listed_members(ty)
        {
            listed.add_type(ty, &self.sort_listed_fields(ty, members));
        }
        let origin = origin.unwrap_or_else(|| self.queries.object_origin(ty));
        if let ObjectOrigin::Symbol(interface) = origin {
            let bases = self.queries.declared_base_types(interface);
            for base in bases.unwrap_or_default() {
                if let Some(extended) = self.object_type_layout(base)
                    && extended != layout
                {
                    self.fragment.add_supertype(layout, extended);
                }
            }
        }
        if self.source == SourceKind::Program {
            for declaration in self.queries.library_declarations_of_type(ty) {
                let key = LayoutKey::Library(declaration);
                let made = self.fragment.declare_layout(key);
                self.add_conversion(made, layout);
            }
        }
        Some(layout)
    }

    fn find_object_type_layout(&mut self, ty: CheckerTypeId) -> Option<LayoutId> {
        let shape = self.queries.type_shape(ty).ok()?;
        if !matches!(shape.kind, ShapeKind::Object) || self.is_dictionary_type(ty) {
            return None;
        }
        let origin = self.queries.object_origin(ty);
        if let ObjectOrigin::ObjectLiteral {
            file: home,
            expression,
        } = origin
            && home == self.file
            && matches!(self.hir[expression].kind, ExprKind::Object(_))
            && !self.layouts.literals_in_progress.contains(&expression)
        {
            return Some(self.literal_layout(expression));
        }
        self.declare_object_type(ty, None, Some(origin))
    }

    fn find_declaration(
        &mut self,
        ty: CheckerTypeId,
        origin: Option<ObjectOrigin>,
    ) -> Option<(FileId, u32)> {
        let files = self.queries.files();
        match origin.unwrap_or_else(|| self.queries.object_origin(ty)) {
            ObjectOrigin::Symbol(_) => self.queries.type_name_site(ty),
            ObjectOrigin::TypeLiteral { file: home, node }
            | ObjectOrigin::MappedType { file: home, node } => {
                Some((home, files.hir(home)[node].pos))
            }
            ObjectOrigin::ObjectLiteral {
                file: home,
                expression,
            } => Some((home, files.hir(home)[expression].pos)),
            ObjectOrigin::Computed => None,
        }
    }

    fn unite_all_positions(&mut self, said: &[DeclaredType]) -> Option<DeclaredType> {
        let (&first, others) = said.split_first()?;
        if others.iter().all(|&other| other == first) {
            return Some(first);
        }
        let mut flags = first.flags;
        let mut in_any = first.flags;
        for other in others {
            flags = PositionFlags(flags.0 & other.flags.0);
            in_any |= other.flags;
        }
        if in_any.contains(PositionFlags::IS_EXPECTED) {
            flags |= PositionFlags::IS_EXPECTED;
        }
        let types = said.iter().map(|said| said.ty);
        Some(DeclaredType {
            ty: self.fragment.types.union_all(types),
            site: said.iter().find_map(|said| said.site),
            flags,
        })
    }

    fn find_layout_of_enclosing_list(&mut self, literal: ExprId) -> Option<LayoutId> {
        let Parent::Expr(list) = self.bound.parent_of_expr(literal) else {
            return None;
        };
        if !matches!(self.hir[list].kind, ExprKind::Array(_)) {
            return None;
        }
        let list_type = self.queries.expression_type(list).ok()?;
        let element = self.find_array_element_type(list_type)?;
        let ObjectOrigin::ObjectLiteral {
            file: home,
            expression,
        } = self.queries.object_origin(element)
        else {
            return None;
        };
        if home != self.file || expression == literal {
            return None;
        }
        self.object_type_layout(element)
    }

    fn find_checked_layout(&mut self, literal: ExprId) -> Option<LayoutId> {
        let ty = self.queries.expression_type(literal).ok()?;
        let origin = ObjectOrigin::ObjectLiteral {
            file: self.file,
            expression: literal,
        };
        let members = self.queries.listed_members(ty);
        let has_names = members.is_ok_and(|members| !members.is_empty());
        let found = has_names.then(|| self.queries.object_origin(ty));
        if found.is_some_and(|found| found != origin)
            && let Some(layout) = self.object_type_layout(ty)
        {
            return Some(layout);
        }
        self.declare_object_type(ty, Some(literal), found)
    }
}

fn reaches_member_alone(hir: &File<'_>, bound: &Bound<'_>, mention: ExprId) -> bool {
    match bound.parent_of_expr(mention) {
        Parent::Expr(user) => match hir[user].kind {
            ExprKind::Dot { obj, .. } | ExprKind::Index { obj, .. } => {
                obj == mention && !is_called(hir, bound, user)
            }
            ExprKind::Binary {
                op: BinOp::In,
                right,
                ..
            } => right == mention,
            _ => false,
        },
        Parent::VarInit(declaration) => match hir[hir[declaration].pat].kind {
            PatKind::Object(members) => members.iter().all(|member| !hir[member].is_rest),
            _ => false,
        },
        _ => false,
    }
}

fn is_called(hir: &File<'_>, bound: &Bound<'_>, mut callee: ExprId) -> bool {
    loop {
        let Parent::Expr(user) = bound.parent_of_expr(callee) else {
            return false;
        };
        if hir.type_assertion_operand(user).is_none() {
            return match hir[user].kind {
                ExprKind::Call(call) => hir[call].callee == callee,
                ExprKind::TaggedTemplate(_) => true,
                _ => false,
            };
        }
        callee = user;
    }
}

impl FileLowering<'_, '_, '_, '_> {
    fn find_declared_order(&mut self, ty: CheckerTypeId, listed: &[SortedMember]) -> Vec<u32> {
        let places = self.queries.creation_places(ty);
        order_fields_by(listed.len(), |field| {
            let number = listed[field].1.property_index;
            places.get(number as usize).copied().unwrap_or(number)
        })
    }
}

fn order_fields_by(number_of_fields: usize, place_in_source: impl Fn(usize) -> u32) -> Vec<u32> {
    if (1..number_of_fields).all(|field| place_in_source(field - 1) <= place_in_source(field)) {
        return Vec::new();
    }
    let mut order: Vec<u32> = (0..number_of_fields as u32).collect();
    order.sort_by_u32(|&field| place_in_source(field as usize));
    order
}

#[cfg(test)]
mod tests {
    use bun_sema::atom::known;

    use super::*;
    use crate::compile::testing::lower_program_without;
    use crate::lower::LeftOutDeclarations;

    fn count_fields_of_layouts(program: &str) -> Vec<usize> {
        let lowered =
            lower_program_without(&[("a.js", program)], |_| LeftOutDeclarations::default());
        let layouts = lowered[0].1.fragment.layouts.iter();
        layouts.map(|(_, layout)| layout.fields.len()).collect()
    }

    #[test]
    fn names_of_lists_are_fields_of_literals() {
        const PROGRAM: &str = r#"const o = {}, first = ["c", "a"], second = ["b", "a", "b"];
for (const name of first) o[name] = 1;
for (const name of second) o[name] = 2;
for (const name of first) o[name] = 3;
["d", "c"].forEach(name => { o[name] = 4; });
Object.defineProperty(o, "e", { get() { return 1; } });
Object.defineProperty(o, "e", { get() { return 2; } });
Object.defineProperty(o, "a", { get() { return 3; } });
"#;
        let counts = count_fields_of_layouts(PROGRAM);
        assert!(counts.contains(&5), "{counts:?}");
    }

    #[test]
    fn few_literals_hold_the_names_of_a_long_list() {
        let names: Vec<String> = (0..1000).map(|it| format!("\"n{it}\"")).collect();
        let stores = "({})[name] = 1;\n".repeat(200);
        let program = format!("for (const name of [{}]) {{\n{stores}}}", names.join(","));
        let count: usize = count_fields_of_layouts(&program).into_iter().sum();
        assert!((1000..=MOST_NAMES_FROM_LOOPS).contains(&count), "{count}");
    }

    #[test]
    fn order_is_known_of_the_list_that_was_put_in_order() {
        let member = ListedMember {
            name: MemberName::String(known::default),
            kind: ObjectMemberKind::Field,
            is_optional: false,
            property_index: 0,
        };
        let (list, other_list) = ([member], [member]);
        let sorted: Arc<[SortedMember]> = vec![(FieldName::Text(known::default), member)].into();
        let (ty, other_type) = (CheckerTypeId(3), CheckerTypeId(4));
        let mut orders = KnownOrders::default();
        assert!(orders.find(ty, &list).is_none());
        orders.keep(ty, &list, &sorted);
        assert!(orders.find(ty, &list).is_some());
        assert!(orders.find(ty, &other_list).is_none());
        assert!(orders.find(other_type, &list).is_none());
    }
}
