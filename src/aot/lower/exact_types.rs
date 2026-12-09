//! `Exact<T>` and `Value<T>` of "bun". The engine's half is described in its `aot/object/AOTEmbeddedValue.h`.
//!
//! Every embedded read and store has the ordinary one beside it, so a wrong type changes no result. The errors in `rules`
//! refuse what would take the ordinary way without saying so.

mod arithmetic;
mod rules;

use std::rc::Rc;

use bun_sema::atom::Atom;
use bun_sema::bind::Parent;
use bun_sema::check::aot::{
    LayoutTag, MemberLookup, MemberName, ObjectMember, ObjectMemberKind, PositionTypes, ShapeKind,
    TupleElementKind, WrittenType,
};
use bun_sema::hir::{
    BinOp, Chain, ExprFlags, ExprId, ExprKind, MemberKey, PropId, PropKey, PropKind,
};
use rustc_hash::FxHashMap;
use smallvec::{SmallVec, smallvec};

use self::rules::UseOfValue;
use super::member::{PropertyName, Reference, emit_member_read};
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

    fn for_each_leaf(&self, visit: &mut dyn FnMut(Leaf, u32)) {
        if let Some(leaf) = self.leaf {
            visit(leaf, self.offset);
        }
        for part in &self.parts {
            part.for_each_leaf(visit);
        }
    }
}

pub(super) struct ValueType {
    whole: Part,
    description: Vec<u8>,
}

/// An expression, and the property whose value it is.
type Written = (ExprId, Option<(Atom, PropId)>);

/// A literal whose leaves are evaluated, in order, and which is not made.
pub(super) struct WrittenValue {
    ty: Rc<ValueType>,
    leaves: SmallVec<[ValueId; 8]>,
}

/// Of `node.loc.start.line`, the root is `node.loc`, and the links are the other two accesses, the last one first.
struct Path {
    root: ExprId,
    links: SmallVec<[ExprId; 4]>,
    name: Atom,
    ty: Rc<ValueType>,
    is_of_exact: bool,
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
        let alternatives = self.alternatives_of(declared);
        if !(alternatives.iter()).any(|&ty| self.queries.has_layout_tag(ty, LayoutTag::Value)) {
            return None;
        }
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

    /// For `node.loc`: the name, the type of the value, and whether `node` may be an `Exact`.
    fn find_value_at(&mut self, access: ExprId) -> Option<(Atom, Rc<ValueType>, bool)> {
        let (object, key) = self.hir.member_key(access)?;
        let name = self.name_written_by(key)?;
        if matches!(self.hir[object].kind, ExprKind::Super) || self.is_statically_resolved(access) {
            return None;
        }
        let holder = self.queries.expression_type(object).ok()?;
        let value = self.find_value_under(holder, name)?;
        let alternatives = self.alternatives_of(holder);
        let is_inner = |&ty: &CheckerTypeId| self.queries.has_layout_tag(ty, LayoutTag::Value);
        (!alternatives.iter().any(is_inner)).then(|| (name, value, self.may_be_exact(holder)))
    }

    fn find_path(&mut self, access: ExprId, is_in_chain: bool) -> Option<Path> {
        let hir = self.hir;
        let mut links: SmallVec<[ExprId; 4]> = SmallVec::new();
        let mut root = access;
        while links.len() < MOST_PARTS_OF_VALUE && (is_in_chain || !self.is_chain_root(root)) {
            if let Some((name, ty, is_of_exact)) = self.find_value_at(root) {
                return Some(Path {
                    root,
                    links,
                    name,
                    ty,
                    is_of_exact,
                });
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

    fn find_part_at<'v>(&self, path: &'v Path) -> Option<&'v Part> {
        (path.links.iter().rev())
            .try_fold(&path.ty.whole, |part, &it| self.find_part_read_by(part, it))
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

    /// Lists where each leaf is written, or answers the first expression that is no literal of its part.
    fn list_written_leaves(
        &self,
        part: &Part,
        written: Written,
        leaves: &mut Vec<(CheckerTypeId, Written)>,
    ) -> Result<(), ExprId> {
        if part.leaf.is_some() {
            leaves.push((part.ty, written));
            return Ok(());
        }
        let hir = self.hir;
        let (expression, _) = written;
        let inner: Option<SmallVec<[Written; 4]>> =
            match hir[hir.skip_type_assertions(expression)].kind {
                ExprKind::Array(items) => (hir.ids(items))
                    .map(|item| match hir[item].kind {
                        ExprKind::Spread(_) | ExprKind::Missing => None,
                        _ => Some((item, None)),
                    })
                    .collect(),
                ExprKind::Object(properties) => (properties.iter())
                    .map(|id| match (hir[id].kind, hir.runtime_property_key(id)) {
                        (PropKind::Init | PropKind::Shorthand, PropKey::Name(name)) => {
                            Some((hir[id].value, Some((name, id))))
                        }
                        _ => None,
                    })
                    .collect(),
                _ => None,
            };
        let inner = inner.ok_or(expression)?;
        let names = inner.iter().map(|&(_, under)| under.map(|(name, _)| name));
        if !names.eq(part.parts.iter().map(|part| part.name)) {
            return Err(expression);
        }
        (part.parts.iter().zip(inner))
            .try_for_each(|(part, inner)| self.list_written_leaves(part, inner, leaves))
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

    fn lower_written_value(
        &mut self,
        name: Atom,
        ty: Rc<ValueType>,
        expression: ExprId,
        must_be_literal: bool,
    ) -> Option<WrittenValue> {
        let mut written = Vec::new();
        if let Err(other) =
            (self.file).list_written_leaves(&ty.whole, (expression, None), &mut written)
        {
            if must_be_literal && !self.file.is_nullish_by_type(expression) {
                self.file.report_value_not_written_out(other, name, &ty);
            }
            return None;
        }
        let lower_leaf = |(ty, (leaf, under)): (CheckerTypeId, Written)| {
            let value = match under {
                Some((name, property)) => {
                    let prop = self.file.hir[property];
                    let key = PropertyName::Constant(self.file.name_key(name));
                    let given = self.name_under_property(&prop, PropKey::Name(name), key);
                    self.lower_named_evaluation(leaf, given)
                }
                None => self.lower_expression(leaf),
            };
            let written = WrittenType::Written(ty);
            let checked = Ok(ty);
            let types = PositionTypes { written, checked };
            match self.file.find_int32_position(types, written, false) {
                Some(position) => self.convert_initializer(value, position, Some(leaf)),
                None => value,
            }
        };
        let leaves = written.into_iter().map(lower_leaf).collect();
        Some(WrittenValue { ty, leaves })
    }

    /// `target = value` where nothing takes the result. False if that is an ordinary assignment, of which `value` is not lowered yet.
    pub(super) fn try_assign_value(&mut self, reference: &Reference, value: ExprId) -> bool {
        let &Reference::Property {
            object,
            name: PropertyName::Constant(key),
            access: Some(access),
        } = reference
        else {
            return false;
        };
        let Some((name, ty, is_of_exact)) = self.file.find_value_at(access) else {
            return false;
        };
        let Some(written) = self.lower_written_value(name, ty, value, is_of_exact) else {
            return false;
        };
        self.embed_value(object, key, &written, &mut |lowering, ordinary| {
            lowering.report_at_member(access);
            lowering.emit_set(object, PropertyName::Constant(key), ordinary);
        });
        true
    }

    fn continue_if(&mut self, split: super::condition::Split, otherwise: BlockId) -> ValueId {
        (self.builder).set_frequency(split.not_taken, BlockFrequency::Unlikely);
        self.builder.switch_to(split.not_taken);
        self.jump(otherwise);
        self.builder.switch_to(split.taken);
        split.taken_value
    }

    fn embed_value(
        &mut self,
        object: ValueId,
        key: PropertyKeyId,
        value: &WrittenValue,
        store_ordinary: &mut dyn FnMut(&mut Self, ValueId),
    ) {
        let ordinary = self.create_block();
        let join = self.create_block();
        let mut tested: SmallVec<[(Leaf, u32, ValueId); 8]> = SmallVec::new();
        value.ty.whole.for_each_leaf(&mut |leaf, offset| {
            let mut held = value.leaves[tested.len()];
            if leaf == Leaf::Boolean {
                let split = self.split_on_type(held, TypeTable::BOOLEAN);
                let boolean = self.continue_if(split, ordinary);
                let zero = self.builder.integer(0);
                held = self.emit_binary(BinOp::BitOr, boolean, zero);
            }
            let split = match leaf {
                Leaf::Number => self.split_on_type(held, TypeTable::NUMBER),
                Leaf::Int32 | Leaf::Boolean => self.split_on_type(held, TypeTable::INT32),
            };
            tested.push((leaf, offset, self.continue_if(split, ordinary)));
        });
        let description = self.file.key_of_description(&value.ty);
        let place = self.builder.claim_embedded_value(object, key, description);
        let split = self.split_on_truthiness(place);
        let place = self.continue_if(split, ordinary);
        for (leaf, offset, held) in tested {
            let builder = &mut self.builder;
            match leaf {
                Leaf::Number => builder.put_embedded_number(object, place, held, key, offset),
                _ => builder.put_embedded_int32(object, place, held, key, offset),
            };
        }
        self.jump(join);

        // The engine's analyses see this store alone. It has to stand for the object that a read may make of an embedded value.
        (self.builder).set_frequency(ordinary, BlockFrequency::Unlikely);
        self.continue_in(ordinary);
        let made = self.make_part(&value.ty.whole, &mut value.leaves.iter().copied());
        let made = self.builder.forget_origin(made);
        store_ordinary(self, made);
        self.jump(join);
        self.continue_in(join);
    }

    fn make_part(&mut self, part: &Part, leaves: &mut dyn Iterator<Item = ValueId>) -> ValueId {
        if part.leaf.is_some() {
            return leaves.next().expect("there is a value for each leaf");
        }
        let inner = part.parts.iter().map(|inner| self.make_part(inner, leaves));
        let inner: SmallVec<[ValueId; 4]> = inner.collect();
        if part.is_tuple() {
            return self.builder.new_array(TypeTable::ANYTHING, &[], &inner);
        }
        let mut object = match self.file.object_type_layout(part.ty) {
            Some(layout) => self.begin_object(layout),
            None => self.begin_dictionary(),
        };
        for (name, value) in part.parts.iter().filter_map(|it| it.name).zip(inner) {
            let key = self.file.name_key(name);
            self.add_unconverted_property(&mut object, key, value);
        }
        object::finish_object(self, object)
    }

    fn find_embedded(
        &mut self,
        holder: ValueId,
        key: PropertyKeyId,
        ty: &ValueType,
        otherwise: BlockId,
    ) -> ValueId {
        let description = self.file.key_of_description(ty);
        let place = self.builder.find_embedded_value(holder, key, description);
        let split = self.split_on_truthiness(place);
        self.continue_if(split, otherwise)
    }

    fn read_embedded(
        &mut self,
        holder: ValueId,
        key: PropertyKeyId,
        place: ValueId,
        part: &Part,
    ) -> ValueId {
        let mut leaves: SmallVec<[ValueId; 8]> = SmallVec::new();
        let builder = &mut self.builder;
        part.for_each_leaf(&mut |leaf, offset| {
            let read = match leaf {
                Leaf::Number => builder.get_embedded_number(holder, place, key, offset),
                _ => builder.get_embedded_int32(holder, place, key, offset),
            };
            leaves.push(match leaf {
                Leaf::Boolean => builder.to_boolean(read),
                _ => read,
            });
        });
        self.make_part(part, &mut leaves.into_iter())
    }

    /// `node.loc.start.line`, and a shorter path where `UseOfValue` allows one.
    pub(super) fn try_lower_read_of_value(
        &mut self,
        access: ExprId,
        exit: Option<BlockId>,
    ) -> Option<ValueId> {
        let hir = self.file.hir;
        let path = self.file.find_path(access, exit.is_some())?;
        let part = self.file.find_part_at(&path)?;
        let Path {
            root,
            ref links,
            name,
            ref ty,
            is_of_exact,
        } = path;
        let Some(usage) = self.file.find_use_of_value(access, part) else {
            if is_of_exact {
                (self.file).report_about_name(Code::ValueUsedAsObject, access, name);
            }
            return None;
        };

        let holder = self.lower_member_base(root, hir.member_key(root)?.0, exit);
        let key = self.file.name_key(name);
        let result = self.builder.create_variable(None);
        let ordinary = self.create_block();
        let join = self.create_block();
        let place = self.find_embedded(holder, key, ty, ordinary);
        let embedded = match usage {
            UseOfValue::IsTested => self.builder.boolean(true),
            UseOfValue::LeavesAreRead => self.read_embedded(holder, key, place, part),
        };
        self.builder.write_variable(result, embedded);
        self.jump(join);

        (self.builder).set_frequency(ordinary, BlockFrequency::Unlikely);
        self.continue_in(ordinary);
        let mut read = emit_member_read(self, root, holder, PropertyName::Constant(key));
        for &link in links.iter().rev() {
            let (object, key) = hir.member_key(link).expect("a link is a member access");
            if let ExprKind::Dot { chain, .. } | ExprKind::Index { chain, .. } = hir[link].kind
                && let (Chain::Start, Some(exit)) = (chain, exit)
            {
                read = self.branch_if_expression_nullish(object, read, exit);
            }
            let name = self.lower_member_key(key);
            read = emit_member_read(self, link, read, name);
        }
        self.builder.write_variable(result, read);
        self.jump(join);
        self.continue_in(join);
        Some(self.builder.read_variable(result))
    }
}
