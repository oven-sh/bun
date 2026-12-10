//! `Exact<T>` and `Value<T>` of "bun". The engine's half is described in its `aot/object/AOTEmbeddedValue.h`.
//!
//! Every embedded read and store has the ordinary one beside it, so a wrong type changes no result. The errors in `rules`
//! refuse what would take the ordinary way without saying so.

mod arithmetic;
mod rules;
mod store;

use std::rc::Rc;

use bun_sema::atom::Atom;
use bun_sema::bind::{Binding, BindingKind, Parent};
use bun_sema::check::aot::{
    LayoutTag, MemberLookup, MemberName, ObjectMember, ObjectMemberKind, ObjectOrigin, ShapeKind,
    TupleElementKind,
};
use bun_sema::hir::{
    Chain, ExprFlags, ExprId, ExprKind, MemberKey, PatId, PatKind, PropKey, PropKind,
};
use rustc_hash::FxHashMap;
use smallvec::{SmallVec, smallvec};

use self::rules::UseOfValue;
use self::store::WrittenValue;
use super::member::{PropertyName, Reference, emit_member_read};
use super::scope::{BindingRef, Storage};
use super::{CheckerTypeId, FileLowering, FunctionLowering, object};
use crate::diagnostic_codes::Code;
use crate::ir::generated::BlockFrequency;
use crate::ir::{BlockId, LayoutId, PropertyKeyId, TypeTable, ValueId};

/// Leaves and inner values together. It also ends a type that contains itself.
const MOST_PARTS_OF_VALUE: usize = 64;

#[derive(Copy, Clone, PartialEq, Eq)]
enum Leaf {
    Int32,
    Number,
    Boolean,
}

/// A value or a part of one.
#[derive(Clone)]
pub(super) struct Part {
    ty: CheckerTypeId,
    /// None in a tuple and for the whole.
    name: Option<Atom>,
    /// Of the first leaf, in bytes.
    offset: u32,
    leaf: Option<Leaf>,
    parts: Vec<Part>,
}

impl Part {
    fn is_tuple(&self) -> bool {
        self.parts.first().is_some_and(|part| part.name.is_none())
    }

    fn is_flat(&self) -> bool {
        self.parts.iter().all(|part| part.leaf.is_some())
    }

    fn names(&self) -> impl Iterator<Item = Atom> {
        self.parts.iter().filter_map(|part| part.name)
    }
}

pub(super) struct ValueType {
    whole: Part,
    description: Vec<u8>,
}

/// Of `node.loc.start.line`, the holder is `node`, the root `node.loc`, and the links the other two accesses, the last one first.
struct Path {
    holder: ExprId,
    root: ExprId,
    links: SmallVec<[ExprId; 4]>,
    name: Atom,
    ty: Rc<ValueType>,
    /// Whether the rules apply.
    is_of_exact: bool,
}

/// A part of what a holder has under a key. `place` is 0 unless that is embedded, and counts until code runs.
pub(super) struct Located {
    holder: ValueId,
    key: PropertyKeyId,
    place: ValueId,
    part: Part,
}

impl Located {
    pub(super) fn under(&self, name: Atom) -> Option<Located> {
        let mut parts = self.part.parts.iter();
        let part = parts.find(|it| it.name == Some(name))?.clone();
        Some(Located { part, ..*self })
    }
}

#[derive(Default)]
pub(super) struct ExactTypes {
    is_in_ordinary_arithmetic: bool,
    values: FxHashMap<CheckerTypeId, Result<Rc<ValueType>, &'static str>>,
    of_literals: FxHashMap<ExprId, Option<CheckerTypeId>>,
}

#[derive(Default)]
struct Describing {
    text: Vec<u8>,
    size: u32,
    parts: usize,
}

impl FileLowering<'_, '_, '_, '_> {
    pub(super) fn has_exact_types(&self) -> bool {
        self.queries.is_exact_written() && self.is_checked()
    }

    /// The members of a union or of a constraint, without `undefined` and `null`.
    fn alternatives_of(&mut self, ty: CheckerTypeId) -> SmallVec<[CheckerTypeId; 4]> {
        let mut seen: SmallVec<[CheckerTypeId; 4]> = smallvec![ty];
        let mut found = SmallVec::new();
        let mut next = 0;
        while let Some(&ty) = seen.get(next) {
            next += 1;
            match self.queries.type_shape(ty).map(|shape| shape.kind) {
                Ok(ShapeKind::Union(members)) => seen.extend_from_slice(members),
                Ok(ShapeKind::TypeVariable {
                    constraint: Some(constraint),
                }) if !seen.contains(&constraint) => seen.push(constraint),
                Ok(ShapeKind::Undefined | ShapeKind::Null | ShapeKind::Never) => {}
                _ => found.push(ty),
            }
        }
        found
    }

    fn is_exact(&mut self, ty: CheckerTypeId) -> bool {
        self.queries.has_layout_tag(ty, LayoutTag::Exact)
    }

    fn may_be_exact(&mut self, ty: CheckerTypeId) -> bool {
        let alternatives = self.alternatives_of(ty);
        alternatives.iter().any(|&ty| self.is_exact(ty))
    }

    fn may_be_value(&mut self, ty: CheckerTypeId) -> bool {
        let alternatives = self.alternatives_of(ty);
        (alternatives.iter()).any(|&ty| self.queries.has_layout_tag(ty, LayoutTag::Value))
    }

    fn leaf_of(&mut self, ty: CheckerTypeId) -> Option<Leaf> {
        match self.queries.type_shape(ty).ok()?.kind {
            ShapeKind::Int32 { .. } => Some(Leaf::Int32),
            ShapeKind::NumberLiteral(number) | ShapeKind::NumericEnumMember(number) => {
                let is_int32 = f64::from(number as i32).to_bits() == number.to_bits();
                Some(if is_int32 { Leaf::Int32 } else { Leaf::Number })
            }
            ShapeKind::Number => Some(Leaf::Number),
            ShapeKind::Boolean | ShapeKind::BooleanLiteral(_) => Some(Leaf::Boolean),
            ShapeKind::Union(members) => self.leaf_of_all(members),
            _ => None,
        }
    }

    fn leaf_of_all(&mut self, types: &[CheckerTypeId]) -> Option<Leaf> {
        let first = self.leaf_of(*types.first()?)?;
        (types.iter()).try_fold(first, |all, &ty| match (all, self.leaf_of(ty)?) {
            (all, leaf) if all == leaf => Some(all),
            (Leaf::Boolean, _) | (_, Leaf::Boolean) => None,
            _ => Some(Leaf::Number),
        })
    }

    fn describe_part(
        &mut self,
        ty: CheckerTypeId,
        name: Option<Atom>,
        out: &mut Describing,
    ) -> Result<Part, &'static str> {
        const OTHER_TYPE: &str = "it can only hold int32, number, boolean and other Value types";
        const NOT_FIXED: &str = "it must be an object or a tuple with at least one member, and none that is optional, a method or an index signature";
        out.parts += 1;
        if out.parts > MOST_PARTS_OF_VALUE {
            return Err("it has more than 64 parts");
        }
        let mut part = Part {
            ty,
            name,
            offset: out.size,
            leaf: self.leaf_of(ty),
            parts: Vec::new(),
        };
        if let Some(leaf) = part.leaf {
            let (letter, size) = match leaf {
                Leaf::Int32 => (b'#', 4),
                Leaf::Number => (b'.', 8),
                Leaf::Boolean => (b'?', 4),
            };
            out.text.push(letter);
            out.size += size;
            return Ok(part);
        }
        if !self.queries.has_layout_tag(ty, LayoutTag::Value) {
            return Err(OTHER_TYPE);
        }
        match self.queries.type_shape(ty).map(|shape| shape.kind) {
            Ok(ShapeKind::Tuple { elements, .. }) => {
                out.text.push(b'[');
                for element in elements {
                    if element.kind != TupleElementKind::Required {
                        return Err(NOT_FIXED);
                    }
                    part.parts.push(self.describe_part(element.ty, None, out)?);
                }
                out.text.push(b']');
            }
            Ok(ShapeKind::Object) if matches!(self.queries.index_signatures(ty), Ok([])) => {
                out.text.push(b'{');
                for member in self.queries.object_members(ty).map_err(|_| NOT_FIXED)? {
                    let (MemberName::String(name), ObjectMemberKind::Field, false) =
                        (member.name, member.kind, member.is_optional)
                    else {
                        return Err(NOT_FIXED);
                    };
                    let text = self.queries.atom_bytes(name);
                    let is_word = |&c: &u8| c.is_ascii_alphanumeric() || c == b'_' || c == b'$';
                    if !self.is_name_of_field(name)
                        || text.first().is_none_or(u8::is_ascii_digit)
                        || !text.iter().all(is_word)
                    {
                        return Err("the names of its properties must be ASCII identifiers");
                    }
                    out.text.extend_from_slice(text);
                    let ty = member.types.checked.map_err(|_| OTHER_TYPE)?;
                    part.parts.push(self.describe_part(ty, Some(name), out)?);
                }
                out.text.push(b'}');
            }
            _ => {}
        }
        match part.parts.is_empty() {
            true => Err(NOT_FIXED),
            false => Ok(part),
        }
    }

    fn is_name_of_field(&mut self, name: Atom) -> bool {
        let key = self.name_key(name);
        super::layouts::can_be_field(self, key)
    }

    /// None if the member is declared with no `Value`.
    fn value_type_of(
        &mut self,
        member: &ObjectMember,
    ) -> Option<Result<Rc<ValueType>, &'static str>> {
        let declared = member.types.checked.ok()?;
        if let Some(known) = self.exact_types.values.get(&declared) {
            return Some(known.clone());
        }
        if !self.may_be_value(declared) {
            return None;
        }
        let alternatives = self.alternatives_of(declared);
        let mut described = alternatives.iter().map(|&ty| {
            let mut out = Describing::default();
            let whole = self.describe_part(ty, None, &mut out)?;
            let description = out.text;
            Ok(Rc::new(ValueType { whole, description }))
        });
        let answer = described.next()?.and_then(|first| {
            match described.all(|other| other.is_ok_and(|it| it.description == first.description)) {
                true => Ok(first),
                false => Err("it can only be in a union with null and undefined"),
            }
        });
        self.exact_types.values.insert(declared, answer.clone());
        Some(answer)
    }

    fn find_value_under(&mut self, holder: CheckerTypeId, name: Atom) -> Option<Rc<ValueType>> {
        let holder = self.queries.without_nullish(holder).ok()?;
        match self.queries.find_member(holder, name).ok()? {
            MemberLookup::Member(member) => self.value_type_of(&member)?.ok(),
            MemberLookup::Index(_) | MemberLookup::Absent => None,
        }
    }

    fn name_written_by(&self, key: MemberKey) -> Option<Atom> {
        match key {
            MemberKey::Name(name) => Some(name),
            MemberKey::Computed(key) => match self.hir[key].kind {
                ExprKind::String(name) => Some(name),
                _ => None,
            },
            MemberKey::PrivateName(_) => None,
        }
    }

    /// As in `lower_static_member`. The object of such an access, a module for one, may not exist when the program runs.
    fn is_read_without_its_object(&mut self, access: ExprId) -> bool {
        let modules = self.inputs.modules;
        self.is_statically_resolved(access)
            || modules.member_binding(self.file, access).is_some()
            || modules.member(self.file, access).is_some()
            || modules.answer_member(self.file, access).is_some()
            || self.find_data_member_read(access).is_some()
    }

    /// The path without links that `node.loc` is.
    fn find_value_at(&mut self, root: ExprId) -> Option<Path> {
        let (holder, key) = self.hir.member_key(root)?;
        let name = self.name_written_by(key)?;
        if matches!(self.hir[holder].kind, ExprKind::Super) || self.is_read_without_its_object(root)
        {
            return None;
        }
        let own = self.queries.expression_type(holder).ok()?;
        let ty = self.find_value_held_by(own, name)?;
        Some(Path {
            holder,
            root,
            links: SmallVec::new(),
            name,
            ty,
            is_of_exact: self.may_be_exact(own),
        })
    }

    /// None for a value inside another, and in an instance of a class.
    fn find_value_held_by(&mut self, own: CheckerTypeId, name: Atom) -> Option<Rc<ValueType>> {
        let created_as = self.find_exact_type_behind(own).unwrap_or(own);
        let ty = self.find_value_under(created_as, name)?;
        let is_instance = self.alternatives_of(own).into_iter().all(|it| {
            let kind = self.queries.type_shape(it).map(|shape| shape.kind);
            matches!(kind, Ok(ShapeKind::Class(_)))
        });
        (!is_instance && !self.may_be_value(own)).then_some(ty)
    }

    fn find_whole_path(&mut self, mut expression: ExprId) -> Option<Path> {
        while let ExprKind::NonNull(operand) = self.hir[expression].kind {
            expression = operand;
        }
        self.find_path(expression, false)
    }

    /// Behind `satisfies` and a generic function, a literal that was created as an `Exact` has its own type.
    fn find_exact_type_behind(&mut self, ty: CheckerTypeId) -> Option<CheckerTypeId> {
        if !matches!(self.queries.type_shape(ty).ok()?.kind, ShapeKind::Object) {
            return None;
        }
        match self.queries.object_origin(ty) {
            ObjectOrigin::ObjectLiteral { file, expression } if file == self.file => {
                self.exact_type_of_literal(expression)
            }
            _ => None,
        }
    }

    fn find_value_referred_to(
        &mut self,
        reference: &Reference,
    ) -> Option<((ValueId, PropertyKeyId), Path)> {
        match *reference {
            Reference::Property {
                object,
                name: PropertyName::Constant(key),
                access: Some(access),
            } if self.has_exact_types() => Some(((object, key), self.find_value_at(access)?)),
            _ => None,
        }
    }

    fn find_path(&mut self, access: ExprId, is_in_chain: bool) -> Option<Path> {
        let hir = self.hir;
        let mut links: SmallVec<[ExprId; 4]> = SmallVec::new();
        let mut root = access;
        while links.len() < MOST_PARTS_OF_VALUE && (is_in_chain || !self.is_chain_root(root)) {
            if let Some(path) = self.find_value_at(root) {
                let is_walked = !links.iter().any(|&it| self.is_read_without_its_object(it));
                return is_walked.then_some(Path { links, ..path });
            }
            links.push(root);
            root = hir.member_key(root)?.0;
            let mut ends_chain = false;
            loop {
                ends_chain |= hir.expr_flags(root).contains(ExprFlags::PARENTHESIZED);
                match hir[root].kind {
                    ExprKind::NonNull(operand) => root = operand,
                    _ => break,
                }
            }
            if ends_chain && self.is_chain_root(root) {
                break;
            }
        }
        None
    }

    fn follow_links<'v>(&self, whole: &'v Part, links: &[ExprId]) -> Option<&'v Part> {
        (links.iter().rev()).try_fold(whole, |part, &link| self.find_part_read_by(part, link))
    }

    fn find_part_at<'v>(&self, path: &'v Path) -> Option<&'v Part> {
        self.follow_links(&path.ty.whole, &path.links)
    }

    fn find_tuple_measured_by<'v>(&self, path: &'v Path) -> Option<&'v Part> {
        let (&last, links) = path.links.split_first()?;
        let name = self.name_written_by(self.hir.member_key(last)?.1)?;
        let part = self.follow_links(&path.ty.whole, links)?;
        (part.is_tuple() && name == bun_sema::atom::known::length).then_some(part)
    }

    fn find_part_read_by<'v>(&self, outer: &'v Part, access: ExprId) -> Option<&'v Part> {
        let (_, key) = self.hir.member_key(access)?;
        if let MemberKey::Computed(key) = key
            && let Some(index) = self.number_written_by(key)
        {
            let mut parts = (0u32..).zip(&outer.parts);
            let found = parts.find(|&(at, part)| part.name.is_none() && f64::from(at) == index);
            return found.map(|(_, part)| part);
        }
        let name = self.name_written_by(key)?;
        outer.parts.iter().find(|part| part.name == Some(name))
    }

    fn number_written_by(&self, expression: ExprId) -> Option<f64> {
        match self.hir[expression].kind {
            ExprKind::Number(index) => Some(self.hir.numbers[index as usize]),
            _ => None,
        }
    }

    pub(super) fn exact_type_of_literal(&mut self, literal: ExprId) -> Option<CheckerTypeId> {
        if !self.has_exact_types() {
            return None;
        }
        if let Some(&known) = self.exact_types.of_literals.get(&literal) {
            return known;
        }
        let found = self.find_exact_type_of_literal(literal);
        self.exact_types.of_literals.insert(literal, found);
        found
    }

    /// The alternatives of the type that is expected of an expression, if an `Exact` is among them.
    fn find_expected_types_if_exact(
        &mut self,
        expression: ExprId,
    ) -> Option<SmallVec<[CheckerTypeId; 4]>> {
        let contextual = self.queries.contextual_type_or_union(expression).ok()??;
        let expected = match self.may_be_exact(contextual) {
            true => contextual,
            false => self
                .find_written_parameter_taking(expression)
                .filter(|&ty| self.may_be_exact(ty))?,
        };
        Some(self.alternatives_of(expected))
    }

    /// The context that `f<T extends Node>(node: T)` gives an argument is the argument's own type. This is `T`.
    fn find_written_parameter_taking(&mut self, mut argument: ExprId) -> Option<CheckerTypeId> {
        let hir = self.hir;
        loop {
            let Parent::Expr(parent) = self.bound.parent_of_expr(argument) else {
                return None;
            };
            match hir[parent].kind {
                ExprKind::Cond { test, .. } if test != argument => argument = parent,
                ExprKind::Call(call) | ExprKind::New(call) => {
                    let index = hir.ids(hir[call].args).position(|it| it == argument)?;
                    let function = self.queries.resolved_call(parent).ok()??.declaration?;
                    let parameter = self.queries.written_parameters(function).get(index)?;
                    return parameter.written.written();
                }
                _ => return None,
            }
        }
    }

    fn find_exact_type_of_literal(&mut self, literal: ExprId) -> Option<CheckerTypeId> {
        let mut candidates = self.find_expected_types_if_exact(literal)?;
        if let [only] = candidates[..] {
            return Some(only);
        }
        let own = self.queries.expression_type(literal).ok()?;
        let own = self.queries.regular_type_of_literal(own).ok()?;
        candidates.retain(|&mut ty| self.queries.is_assignable(own, ty) == Ok(true));
        // The first Exact type that declares every name, else a type that allows others, else the one to report them against.
        let best = candidates
            .into_iter()
            .min_by_key(|&ty| match self.is_exact(ty) {
                true if self.find_undeclared_name(own, ty).is_none() => 0,
                false => 1,
                true => 2,
            });
        best.filter(|&ty| self.is_exact(ty))
    }

    fn find_undeclared_name(&mut self, own: CheckerTypeId, exact: CheckerTypeId) -> Option<Atom> {
        let declared = self.queries.listed_members(exact).ok()?;
        let mut names = self.queries.listed_members(own).ok()?.iter();
        let found = names.find(|own| declared.iter().all(|member| member.name != own.name));
        found.map(|member| member.name.atom())
    }

    /// Object types with the same names share a layout. This keeps apart the `Exact` ones, and among them those with other values.
    /// It leaves out the other members' types, in which the instantiations of one generic type differ.
    pub(super) fn mark_of_exact_type(&mut self, ty: CheckerTypeId) -> Option<Vec<u8>> {
        if !self.queries.is_exact_written() || !self.is_exact(ty) {
            return None;
        }
        let mut values = vec![b"Exact".to_vec()];
        for member in self.queries.object_members(ty).unwrap_or_default() {
            if let (MemberName::String(name), Some(Ok(value))) =
                (member.name, self.value_type_of(member))
            {
                values.push([self.queries.atom_bytes(name), &value.description].concat());
            }
        }
        values.sort_unstable();
        Some(values.concat())
    }

    fn key_of_description(&mut self, value: &ValueType) -> PropertyKeyId {
        let text = self.intern_bytes(&value.description);
        self.text_key(text)
    }

    /// As `readDeclarationOfExactLayout` of the engine reads it.
    fn letter_of_field(&mut self, member: &ObjectMember) -> u8 {
        let Ok(ty) = member.types.checked else {
            return b'x';
        };
        let alternatives = self.alternatives_of(ty);
        match self.leaf_of_all(&alternatives) {
            Some(Leaf::Int32) => return b'i',
            Some(Leaf::Boolean) => return b'b',
            Some(Leaf::Number) | None => {}
        }
        let holds_references = alternatives.iter().all(|&ty| {
            let kind = self.queries.type_shape(ty).map(|shape| shape.kind);
            self.leaf_of(ty).is_none()
                && !matches!(
                    kind,
                    Err(_) | Ok(ShapeKind::Anything(_) | ShapeKind::TypeVariable { .. })
                )
        });
        if holds_references { b'r' } else { b'x' }
    }
}

impl FunctionLowering<'_, '_, '_, '_, '_> {
    pub(super) fn lower_exact_literal(&mut self, literal: ExprId, exact: CheckerTypeId) -> ValueId {
        let hir = self.file.hir;
        let ExprKind::Object(properties) = hir[literal].kind else {
            unreachable!("only an object literal has an exact type");
        };
        self.file.check_exact_literal(literal, exact);
        let layout = self.file.literal_layout(literal);
        self.set_position(hir[literal].pos);
        self.declare_exact_layout(layout, exact);

        let mut object = self.begin_object(layout);
        let mut values: SmallVec<[(PropertyKeyId, WrittenValue); 2]> = SmallVec::new();
        for (index, property) in properties.iter().enumerate() {
            let prop = hir[property];
            if let (PropKind::Init | PropKind::Shorthand, PropKey::Name(name)) =
                (prop.kind, hir.runtime_property_key(property))
                && let Some(ty) = self.file.find_value_under(exact, name)
                && (properties.iter().skip(index + 1)).all(|it| self.file.leaves_alone(it, name))
                && let Some(value) = self.lower_written_value(name, ty, prop.value, true)
            {
                // This takes the name's place in the order of the keys. No code sees the object before it is replaced.
                let key = self.file.name_key(name);
                let placeholder = self.builder.undefined();
                self.add_unconverted_property(&mut object, key, placeholder);
                values.push((key, value));
                continue;
            }
            self.lower_property_of_written_literal(&mut object, property);
        }
        self.set_position(hir[literal].pos);
        let made = object::finish_object(self, object);
        for (key, value) in &values {
            self.embed_value(made, *key, value, &mut |lowering, ordinary| {
                lowering.emit_set(made, PropertyName::Constant(*key), ordinary);
            });
        }
        made
    }

    fn declare_exact_layout(&mut self, layout: LayoutId, exact: CheckerTypeId) {
        let (mut keys, mut descriptions, mut letters) = (Vec::new(), Vec::new(), Vec::new());
        for member in self.file.queries.object_members(exact).unwrap_or_default() {
            let MemberName::String(name) = member.name else {
                continue;
            };
            if !self.file.is_name_of_field(name) {
                continue;
            }
            keys.push(self.file.name_key(name));
            letters.push(match self.file.value_type_of(member) {
                Some(Ok(value)) => {
                    descriptions.push(self.file.key_of_description(&value));
                    b'v'
                }
                Some(Err(_)) | None => self.file.letter_of_field(member),
            });
        }
        keys.append(&mut descriptions);
        let letters = self.file.intern_bytes(&letters);
        self.builder.declare_exact_layout(layout, &keys, letters);
    }

    fn continue_if(&mut self, split: super::condition::Split, otherwise: BlockId) -> ValueId {
        (self.builder).set_frequency(split.not_taken, BlockFrequency::Unlikely);
        self.builder.switch_to(split.not_taken);
        self.jump(otherwise);
        self.builder.switch_to(split.taken);
        split.taken_value
    }

    fn make_part(&mut self, part: &Part, inner: &[ValueId]) -> ValueId {
        if part.is_tuple() {
            return self.builder.new_array(TypeTable::ANYTHING, &[], inner);
        }
        let mut object = match self.file.object_type_layout(part.ty) {
            Some(layout) => self.begin_object(layout),
            None => self.begin_dictionary(),
        };
        for (name, &value) in part.names().zip(inner) {
            let key = self.file.name_key(name);
            self.add_unconverted_property(&mut object, key, value);
        }
        object::finish_object(self, object)
    }

    /// If a value that `is_expected` is not embedded, a loop around this goes on in its generic version.
    fn locate(
        &mut self,
        (holder, key): (ValueId, PropertyKeyId),
        ty: &ValueType,
        part: &Part,
        is_expected: bool,
    ) -> Located {
        let description = self.file.key_of_description(ty);
        let place = (self.builder).find_embedded_value(holder, key, description, is_expected);
        Located {
            holder,
            key,
            place,
            part: part.clone(),
        }
    }

    fn read_embedded(
        &mut self,
        holder: ValueId,
        key: PropertyKeyId,
        place: ValueId,
        part: &Part,
    ) -> ValueId {
        let builder = &mut self.builder;
        match part.leaf {
            Some(Leaf::Number) => builder.get_embedded_number(holder, place, key, part.offset),
            Some(Leaf::Int32) => builder.get_embedded_int32(holder, place, key, part.offset),
            Some(Leaf::Boolean) => {
                let bit = builder.get_embedded_int32(holder, place, key, part.offset);
                builder.to_boolean(bit)
            }
            None => {
                let read = |inner| self.read_embedded(holder, key, place, inner);
                let inner: SmallVec<[ValueId; 4]> = part.parts.iter().map(read).collect();
                self.make_part(part, &inner)
            }
        }
    }

    fn read_value(
        &mut self,
        at: &Located,
        usage: UseOfValue,
        read_ordinary: &mut dyn FnMut(&mut Self) -> ValueId,
    ) -> ValueId {
        let result = self.builder.create_variable(None);
        let ordinary = self.create_block();
        let join = self.create_block();
        let split = self.split_on_truthiness(at.place);
        let place = self.continue_if(split, ordinary);
        let embedded = match usage {
            UseOfValue::IsTested => self.builder.boolean(true),
            UseOfValue::TypeIsAsked => self.builder.null(),
            UseOfValue::LeavesAreRead => self.read_embedded(at.holder, at.key, place, &at.part),
            UseOfValue::LengthIsRead => self.emit_number(at.part.parts.len() as f64),
        };
        self.builder.write_variable(result, embedded);
        self.jump(join);

        (self.builder).set_frequency(ordinary, BlockFrequency::Unlikely);
        self.continue_in(ordinary);
        let read = read_ordinary(self);
        self.builder.write_variable(result, read);
        self.jump(join);
        self.continue_in(join);
        self.builder.read_variable(result)
    }

    fn lower_holder(&mut self, path: &Path, exit: Option<BlockId>) -> (ValueId, PropertyKeyId) {
        let holder = self.lower_member_base(path.root, path.holder, exit);
        (holder, self.file.name_key(path.name))
    }

    fn read_path_of_objects(
        &mut self,
        holder: ValueId,
        path: &Path,
        exit: Option<BlockId>,
    ) -> ValueId {
        let hir = self.file.hir;
        let name = PropertyName::Constant(self.file.name_key(path.name));
        let mut read = emit_member_read(self, path.root, holder, name);
        for &link in path.links.iter().rev() {
            let (object, key) = hir.member_key(link).expect("a link is a member access");
            if let ExprKind::Dot { chain, .. } | ExprKind::Index { chain, .. } = hir[link].kind
                && let (Chain::Start, Some(exit)) = (chain, exit)
            {
                read = self.branch_if_expression_nullish(object, read, exit);
            }
            let name = self.lower_member_key(key);
            read = emit_member_read(self, link, read, name);
        }
        read
    }

    /// `node.loc.start.line`, and a shorter path where `UseOfValue` allows one.
    pub(super) fn try_lower_read_of_value(
        &mut self,
        access: ExprId,
        exit: Option<BlockId>,
    ) -> Option<ValueId> {
        let path = self.file.find_path(access, exit.is_some())?;
        let (part, usage) = match self.file.find_part_at(&path) {
            Some(part) => (part, self.file.find_use_of_value(access, part)),
            None => (
                self.file.find_tuple_measured_by(&path)?,
                Some(UseOfValue::LengthIsRead),
            ),
        };
        let Some(usage) = usage else {
            if path.is_of_exact {
                (self.file).report_about_name(Code::ValueUsedAsObject, access, path.name);
            }
            return None;
        };
        let field = self.lower_holder(&path, exit);
        let has_to_be_there = exit.is_none() && matches!(usage, UseOfValue::LeavesAreRead);
        let at = self.locate(field, &path.ty, part, path.is_of_exact && has_to_be_there);
        Some(self.read_value(&at, usage, &mut |lowering| {
            lowering.read_path_of_objects(at.holder, &path, exit)
        }))
    }

    /// What `{ loc: pattern }` reads from `object`, if that is a value which the pattern takes apart.
    pub(super) fn locate_for_pattern(
        &mut self,
        object: ValueId,
        own: CheckerTypeId,
        name: Atom,
        pattern: PatId,
        has_default: bool,
    ) -> Option<Located> {
        let ty = self.file.find_value_held_by(own, name)?;
        let key = self.file.name_key(name);
        let is_expected = !has_default && self.file.may_be_exact(own);
        (self.file.takes_apart(pattern, &ty.whole))
            .then(|| self.locate((object, key), &ty, &ty.whole, is_expected))
    }

    /// An object pattern reads what is embedded through `at`, so all that it needs of that is something that is not nullish.
    pub(super) fn read_located_for_pattern(
        &mut self,
        at: &Located,
        is_object_pattern: bool,
        object: ValueId,
        name: PropertyName,
    ) -> ValueId {
        let usage = match is_object_pattern {
            true => UseOfValue::IsTested,
            false => UseOfValue::LeavesAreRead,
        };
        self.read_value(at, usage, &mut |lowering| lowering.emit_get(object, name))
    }

    /// Nothing can see when a block-scoped name is bound that lies in no environment and that no default reads.
    fn may_bind_elements_late(&self, pattern: PatId) -> bool {
        let (hir, bound) = (self.file.hir, self.file.bound);
        let PatKind::Array(elements) = hir[pattern].kind else {
            return false;
        };
        let is_unseen = |name| {
            matches!(
                bound.binding_kind(name),
                BindingKind::Const | BindingKind::Let
            ) && (self.file.scopes.placement(BindingRef::Symbol(name)))
                .is_some_and(|it| it.storage == Storage::Local)
        };
        elements.iter().all(|id| match hir[hir[id].pat].kind {
            PatKind::Missing => true,
            PatKind::Ident(_) if hir[id].default.is_none() => {
                matches!(bound.initialized_binding(hir[id].pat), Binding::Symbol(it) if is_unseen(it))
            }
            _ => false,
        })
    }

    fn bind_leaves_of_tuple(&mut self, pattern: PatId, at: &Located, path: &Path, source: ExprId) {
        let hir = self.file.hir;
        let PatKind::Array(elements) = hir[pattern].kind else {
            unreachable!("only an array pattern binds elements");
        };
        let variables: Vec<_> = elements
            .iter()
            .map(|_| self.builder.create_variable(None))
            .collect();
        let names = elements.iter().map(|id| hir[id].pat).enumerate();
        let names: Vec<_> = names
            .filter(|&(_, it)| !matches!(hir[it].kind, PatKind::Missing))
            .collect();
        let ordinary = self.create_block();
        let join = self.create_block();
        let split = self.split_on_truthiness(at.place);
        let place = self.continue_if(split, ordinary);
        for &(index, _) in &names {
            let leaf = self.read_embedded(at.holder, at.key, place, &at.part.parts[index]);
            self.builder.write_variable(variables[index], leaf);
        }
        self.jump(join);

        (self.builder).set_frequency(ordinary, BlockFrequency::Unlikely);
        self.continue_in(ordinary);
        let iterable = self.read_path_of_objects(at.holder, path, None);
        self.read_elements_for_pattern(pattern, iterable, source, &variables);
        self.jump(join);
        self.continue_in(join);
        for (index, name) in names {
            let leaf = self.builder.read_variable(variables[index]);
            self.bind_pattern(name, leaf, None);
        }
    }

    /// `const { line } = node.loc.start`. False, with nothing lowered, for any other declaration.
    pub(super) fn try_bind_parts_of_value(&mut self, pattern: PatId, initializer: ExprId) -> bool {
        if self.file.has_exact_types()
            && let is_object = matches!(self.file.hir[pattern].kind, PatKind::Object(_))
            && (is_object || self.may_bind_elements_late(pattern))
            && let Some(path) = self.file.find_whole_path(initializer)
            && (is_object || path.is_of_exact)
            && let Some(part) = self.file.find_part_at(&path)
            && self.file.takes_apart(pattern, part)
        {
            let counted = self.enter_counted_expression(initializer);
            let field = self.lower_holder(&path, None);
            let at = self.locate(field, &path.ty, part, path.is_of_exact);
            if !is_object {
                self.leave_counted_expression(counted);
                self.bind_leaves_of_tuple(pattern, &at, &path, initializer);
                return true;
            }
            let value = self.read_value(&at, UseOfValue::IsTested, &mut |lowering| {
                lowering.read_path_of_objects(at.holder, &path, None)
            });
            self.leave_counted_expression(counted);
            self.bind_located_pattern(pattern, value, &at, initializer);
            return true;
        }
        false
    }

    /// `get_reference`, where only whether the value is there matters.
    pub(super) fn get_tested_reference(&mut self, reference: &Reference) -> ValueId {
        let Some((field, path)) = self.file.find_value_referred_to(reference) else {
            return self.get_reference(reference);
        };
        let at = self.locate(field, &path.ty, &path.ty.whole, false);
        self.read_value(&at, UseOfValue::IsTested, &mut |lowering| {
            lowering.get_reference(reference)
        })
    }
}
