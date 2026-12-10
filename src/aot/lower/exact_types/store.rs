use std::rc::Rc;

use bun_sema::atom::Atom;
use bun_sema::check::aot::{PositionTypes, ShapeKind, WrittenType};
use bun_sema::hir::{BinOp, Branches, ExprId, ExprKind, PropId, PropKey, PropKind};
use smallvec::SmallVec;

use super::{Describing, Leaf, Part, ValueType};
use crate::ir::generated::BlockFrequency;
use crate::ir::{BlockId, LocalVariable, PropertyKeyId, TypeTable, ValueId};
use crate::lower::member::{PropertyName, Reference};
use crate::lower::{FileLowering, FunctionLowering, object};

const MOST_NESTED_CONDITIONS: usize = 64;

#[derive(Copy, Clone)]
struct Written {
    expression: ExprId,
    /// The property whose value it is.
    under: Option<(Atom, PropId)>,
}

impl From<ExprId> for Written {
    fn from(expression: ExprId) -> Self {
        let under = None;
        Written { expression, under }
    }
}

/// The ways to write a part such that nothing else can refer to it.
enum Source {
    Leaf(Written),
    Literal(Vec<Source>),
    /// `{ ...from, column: 7 }`, with the place of each leaf that is replaced.
    Copy {
        from: PropId,
        replaced: Vec<(usize, Written)>,
    },
    Conditional(ExprId),
    Nullish(ExprId),
}

/// An evaluated part.
struct Held {
    leaf: LocalVariable,
    /// What counts in place of the leaf or the parts where `is_other` holds true: null, a copy with other keys, a leaf that is no number.
    other: LocalVariable,
    is_other: LocalVariable,
    may_be_other: bool,
    parts: Vec<Held>,
}

/// A value whose leaves are evaluated, and which is not made.
pub(super) struct WrittenValue {
    ty: Rc<ValueType>,
    held: Held,
}

impl FileLowering<'_, '_, '_, '_> {
    fn find_written_property(&self, id: PropId) -> Option<(Atom, Written)> {
        let (PropKind::Init | PropKind::Shorthand, PropKey::Name(name)) =
            (self.hir[id].kind, self.hir.runtime_property_key(id))
        else {
            return None;
        };
        let (expression, under) = (self.hir[id].value, Some((name, id)));
        Some((name, Written { expression, under }))
    }

    fn is_typed_like(&mut self, expression: ExprId, part: &Part) -> bool {
        let Ok(ty) = self.queries.expression_type(expression) else {
            return true;
        };
        let fits = |(from, to): (&Part, &Part)| {
            from.leaf == to.leaf || (from.leaf, to.leaf) == (Some(Leaf::Int32), Some(Leaf::Number))
        };
        self.alternatives_of(ty).into_iter().all(|ty| {
            let kind = self.queries.type_shape(ty).map(|shape| shape.kind);
            matches!(kind, Ok(ShapeKind::Anything(_)))
                || (self.describe_part(ty, None, &mut Describing::default())).is_ok_and(|from| {
                    from.names().eq(part.names()) && from.parts.iter().zip(&part.parts).all(fits)
                })
        })
    }

    /// Or the first expression that is none.
    fn find_source_of_part(
        &mut self,
        part: &Part,
        written: Written,
        conditions: usize,
    ) -> Result<Source, ExprId> {
        if part.leaf.is_some() {
            return Ok(Source::Leaf(written));
        }
        let hir = self.hir;
        let refused = written.expression;
        let expression = hir.skip_type_assertions(written.expression);
        let inner: Vec<Written> = match hir[expression].kind {
            ExprKind::Cond { branches, .. } if conditions < MOST_NESTED_CONDITIONS => {
                let Branches { yes, no } = hir.branches(branches);
                for arm in [yes, no] {
                    if !self.decisions().is_dead_expr(arm) {
                        self.find_source_of_part(part, arm.into(), conditions + 1)?;
                    }
                }
                return Ok(Source::Conditional(expression));
            }
            ExprKind::Array(items) if part.is_tuple() => {
                let is_no_element = |item: ExprId| {
                    matches!(hir[item].kind, ExprKind::Missing | ExprKind::Spread(_))
                };
                if hir.ids(items).any(is_no_element) {
                    return Err(refused);
                }
                hir.ids(items).map(Written::from).collect()
            }
            ExprKind::Object(properties) if !part.is_tuple() => {
                let mut properties = properties.iter().peekable();
                let from = properties.next_if(|&id| hir[id].kind == PropKind::Spread);
                let placed = properties.map(|id| {
                    let (name, written) = self.find_written_property(id)?;
                    Some((part.names().position(|it| it == name)?, written))
                });
                let placed: Vec<(usize, Written)> = placed.collect::<Option<_>>().ok_or(refused)?;
                match from {
                    // A spread of an inner value would share it.
                    Some(from) if part.is_flat() && self.is_typed_like(hir[from].value, part) => {
                        return Ok(Source::Copy {
                            from,
                            replaced: placed,
                        });
                    }
                    None if placed.iter().map(|it| it.0).eq(0..placed.len()) => {
                        placed.into_iter().map(|it| it.1).collect()
                    }
                    _ => return Err(refused),
                }
            }
            _ if conditions > 0
                && written.under.is_none()
                && self.is_nullish_by_type(expression) =>
            {
                return Ok(Source::Nullish(written.expression));
            }
            _ => return Err(refused),
        };
        if inner.len() != part.parts.len() {
            return Err(refused);
        }
        let sources = (part.parts.iter().zip(inner))
            .map(|(part, inner)| self.find_source_of_part(part, inner, conditions));
        sources.collect::<Result<_, _>>().map(Source::Literal)
    }
}

impl FunctionLowering<'_, '_, '_, '_, '_> {
    /// None, with nothing lowered, if the expression is stored like any other.
    pub(super) fn lower_written_value(
        &mut self,
        name: Atom,
        ty: Rc<ValueType>,
        expression: ExprId,
        rules_apply: bool,
    ) -> Option<WrittenValue> {
        match self
            .file
            .find_source_of_part(&ty.whole, expression.into(), 0)
        {
            Ok(source) => {
                let mut held = self.create_held(&ty.whole);
                let counted = self.enter_counted_expression(expression);
                self.lower_source(&ty.whole, source, &mut held);
                self.leave_counted_expression(counted);
                Some(WrittenValue { ty, held })
            }
            Err(other) => {
                if rules_apply && !self.file.is_nullish_by_type(expression) {
                    self.file.report_value_not_written_out(other, name, &ty);
                }
                None
            }
        }
    }

    fn create_held(&mut self, part: &Part) -> Held {
        let no = self.builder.boolean(false);
        // Where a leaf is left as it starts, that does not widen its type.
        let zero = match part.leaf {
            Some(Leaf::Boolean) => no,
            _ => self.builder.integer(0),
        };
        let [leaf, other, is_other] = [zero, no, no].map(|start| {
            let variable = self.builder.create_variable(None);
            self.builder.write_variable(variable, start);
            variable
        });
        let parts = part.parts.iter().map(|it| self.create_held(it)).collect();
        Held {
            leaf,
            other,
            is_other,
            may_be_other: false,
            parts,
        }
    }

    fn hold_leaf(&mut self, held: &Held, leaf: ValueId) {
        let no = self.builder.boolean(false);
        self.builder.write_variable(held.is_other, no);
        self.builder.write_variable(held.leaf, leaf);
    }

    fn hold_other(&mut self, held: &mut Held, other: ValueId) {
        let yes = self.builder.boolean(true);
        self.builder.write_variable(held.is_other, yes);
        self.builder.write_variable(held.other, other);
        held.may_be_other = true;
    }

    /// For a leaf that goes on to meet another. A variable that may hold anything else would hold its numbers boxed.
    fn hold_leaf_unboxed(&mut self, part: &Part, held: &mut Held, leaf: ValueId) {
        if part.leaf != Some(Leaf::Number) {
            return self.hold_leaf(held, leaf);
        }
        let other = self.create_block();
        let join = self.create_block();
        let split = self.split_on_type(leaf, TypeTable::NUMBER);
        let number = self.continue_if(split, other);
        self.hold_leaf(held, number);
        self.jump(join);
        self.continue_in(other);
        self.hold_other(held, leaf);
        self.jump(join);
        self.continue_in(join);
    }

    /// Goes on where `is_other` holds false, and answers the block in which it holds true.
    fn branch_if_other(&mut self, held: &Held) -> BlockId {
        let is_other = self.builder.read_variable(held.is_other);
        let split = self.split_on_truthiness(is_other);
        (self.builder).set_frequency(split.taken, BlockFrequency::Unlikely);
        self.builder.switch_to(split.not_taken);
        split.taken
    }

    fn lower_leaf(&mut self, part: &Part, written: Written, held: &mut Held) {
        let Written { expression, under } = written;
        let mut take = |lowering: &mut Self, leaf| lowering.hold_leaf_unboxed(part, held, leaf);
        if part.leaf == Some(Leaf::Number) && self.try_lower_in_both_ways(expression, &mut take) {
            return;
        }
        let value = match under {
            Some((name, property)) => {
                let prop = self.file.hir[property];
                let key = PropertyName::Constant(self.file.name_key(name));
                let given = self.name_under_property(&prop, PropKey::Name(name), key);
                self.lower_named_evaluation(expression, given)
            }
            None => self.lower_expression(expression),
        };
        let (written, checked) = (WrittenType::Written(part.ty), Ok(part.ty));
        let types = PositionTypes { written, checked };
        let leaf = match self.file.find_int32_position(types, written, false) {
            Some(position) => self.convert_initializer(value, position, Some(expression)),
            None => value,
        };
        self.hold_leaf(held, leaf);
    }

    fn lower_source(&mut self, part: &Part, source: Source, held: &mut Held) {
        match source {
            Source::Leaf(written) => self.lower_leaf(part, written, held),
            Source::Literal(sources) => {
                for ((part, source), held) in part.parts.iter().zip(sources).zip(&mut held.parts) {
                    self.lower_source(part, source, held);
                }
            }
            Source::Copy { from, replaced } => {
                self.lower_copy_of_part(part, from, held);
                self.replace_leaves(part, &replaced, held);
            }
            Source::Conditional(expression) => {
                let join = self.create_block();
                self.lower_conditional_arms(expression, false, &mut |lowering, arm| {
                    let source = lowering.file.find_source_of_part(part, arm.into(), 1);
                    let counted = lowering.enter_counted_expression(arm);
                    lowering.lower_source(part, source.unwrap_or(Source::Nullish(arm)), held);
                    lowering.leave_counted_expression(counted);
                    lowering.jump(join);
                });
                self.continue_in(join);
            }
            Source::Nullish(expression) => {
                let other = self.lower_expression(expression);
                self.hold_other(held, other);
            }
        }
    }

    fn lower_copy_of_part(&mut self, part: &Part, from: PropId, held: &mut Held) {
        let hir = self.file.hir;
        let join = self.create_block();
        self.set_position(hir[from].pos);
        let original = if let Some(path) = self.file.find_whole_path(hir[from].value)
            && let Some(found) = self.file.find_part_at(&path)
            && found.is_flat()
            && found.names().eq(part.names())
        {
            let ordinary = self.create_block();
            let (holder, key) = self.lower_holder(&path, None);
            let place = self
                .locate((holder, key), &path.ty, found, path.is_of_exact)
                .place;
            let split = self.split_on_truthiness(place);
            let place = self.continue_if(split, ordinary);
            for (leaf, inner) in found.parts.iter().zip(&held.parts) {
                let leaf = self.read_embedded(holder, key, place, leaf);
                self.hold_leaf(inner, leaf);
            }
            self.jump(join);
            (self.builder).set_frequency(ordinary, BlockFrequency::Unlikely);
            self.continue_in(ordinary);
            self.read_path_of_objects(holder, &path, None)
        } else {
            self.lower_expression(hir[from].value)
        };
        self.set_position(hir[from].pos);
        let keys: Vec<_> = part.names().map(|it| self.file.name_key(it)).collect();
        let names: Vec<&[u8]> = part
            .names()
            .map(|name| self.file.queries.atom_bytes(name))
            .collect();
        let names = self.file.intern_bytes(&names.join(&b','));
        let names = self.file.text_key(names);
        // Goes on where the object does not have just these names, as data.
        let mut try_take_leaves = |lowering: &mut Self, object| {
            let other = lowering.create_block();
            let has_its_keys = lowering.builder.has_only_names(object, names, &keys);
            let split = lowering.split_on_truthiness(has_its_keys);
            lowering.continue_if(split, other);
            for ((leaf, &key), inner) in part.parts.iter().zip(&keys).zip(&mut held.parts) {
                let value = lowering.emit_get(object, PropertyName::Constant(key));
                lowering.hold_leaf_unboxed(leaf, inner, value);
            }
            lowering.jump(join);
            (lowering.builder).set_frequency(other, BlockFrequency::Unlikely);
            lowering.continue_in(other);
        };
        try_take_leaves(self, original);
        let copy = self.begin_copy(original);
        let copy = object::finish_object(self, copy);
        try_take_leaves(self, copy);
        self.hold_other(held, copy);
        self.jump(join);
        self.continue_in(join);
    }

    fn replace_leaves(&mut self, part: &Part, replaced: &[(usize, Written)], held: &mut Held) {
        if replaced.is_empty() {
            return;
        }
        for &(index, written) in replaced {
            self.lower_leaf(&part.parts[index], written, &mut held.parts[index]);
        }
        let join = self.create_block();
        let other = self.branch_if_other(held);
        self.jump(join);
        self.builder.switch_to(other);
        let copy = self.builder.read_variable(held.other);
        let split = self.split_on_type(copy, TypeTable::OBJECT);
        let copy = self.continue_if(split, join);
        for &(index, _) in replaced {
            let name = part.parts[index].name.expect("only an object is copied");
            let name = PropertyName::Constant(self.file.name_key(name));
            let leaf = self.make_held(&part.parts[index], &held.parts[index]);
            self.emit_define(copy, name, leaf);
        }
        self.jump(join);
        self.continue_in(join);
    }

    /// `target = value` where nothing takes the result. False if that is an ordinary assignment, of which `value` is not lowered yet.
    pub(in crate::lower) fn try_assign_value(
        &mut self,
        reference: &Reference,
        value: ExprId,
    ) -> bool {
        let Some(((object, key), path)) = self.file.find_value_referred_to(reference) else {
            return false;
        };
        let Some(written) = self.lower_written_value(path.name, path.ty, value, path.is_of_exact)
        else {
            return false;
        };
        self.embed_value(object, key, &written, &mut |lowering, ordinary| {
            lowering.report_at_member(path.root);
            lowering.emit_set(object, PropertyName::Constant(key), ordinary);
        });
        true
    }

    fn test_leaves<'v>(
        &mut self,
        part: &'v Part,
        held: &Held,
        otherwise: BlockId,
        tested: &mut Vec<(&'v Part, ValueId)>,
    ) {
        if held.may_be_other {
            let other = self.branch_if_other(held);
            let resume = self.builder.current_block();
            self.builder.switch_to(other);
            self.jump(otherwise);
            self.builder.switch_to(resume);
        }
        let Some(leaf) = part.leaf else {
            for (part, held) in part.parts.iter().zip(&held.parts) {
                self.test_leaves(part, held, otherwise, tested);
            }
            return;
        };
        let mut value = self.builder.read_variable(held.leaf);
        if leaf == Leaf::Boolean {
            let split = self.split_on_type(value, TypeTable::BOOLEAN);
            let boolean = self.continue_if(split, otherwise);
            let zero = self.builder.integer(0);
            value = self.emit_binary(BinOp::BitOr, boolean, zero);
        }
        let split = match leaf {
            Leaf::Number => self.split_on_type(value, TypeTable::NUMBER),
            Leaf::Int32 | Leaf::Boolean => self.split_on_type(value, TypeTable::INT32),
        };
        tested.push((part, self.continue_if(split, otherwise)));
    }

    fn make_held(&mut self, part: &Part, held: &Held) -> ValueId {
        let other = held.may_be_other.then(|| self.branch_if_other(held));
        let inner = part.parts.iter().zip(&held.parts);
        let inner: SmallVec<[ValueId; 4]> = inner
            .map(|(part, held)| self.make_held(part, held))
            .collect();
        let made = match part.leaf {
            Some(_) => self.builder.read_variable(held.leaf),
            None => self.make_part(part, &inner),
        };
        let Some(other) = other else { return made };
        let join = self.create_block();
        self.builder.write_variable(held.other, made);
        self.jump(join);
        self.builder.switch_to(other);
        self.jump(join);
        self.continue_in(join);
        self.builder.read_variable(held.other)
    }

    pub(super) fn embed_value(
        &mut self,
        object: ValueId,
        key: PropertyKeyId,
        value: &WrittenValue,
        store_ordinary: &mut dyn FnMut(&mut Self, ValueId),
    ) {
        let ordinary = self.create_block();
        let join = self.create_block();
        let mut tested = Vec::new();
        self.test_leaves(&value.ty.whole, &value.held, ordinary, &mut tested);
        let description = self.file.key_of_description(&value.ty);
        let place = self.builder.claim_embedded_value(object, key, description);
        let split = self.split_on_truthiness(place);
        let place = self.continue_if(split, ordinary);
        for (&Part { leaf, offset, .. }, held) in tested {
            let builder = &mut self.builder;
            match leaf {
                Some(Leaf::Number) => builder.put_embedded_number(object, place, held, key, offset),
                _ => builder.put_embedded_int32(object, place, held, key, offset),
            };
        }
        self.jump(join);

        // The engine's analyses see this store alone. It has to stand for the object that a read may make of an embedded value.
        (self.builder).set_frequency(ordinary, BlockFrequency::Unlikely);
        self.continue_in(ordinary);
        let made = self.make_held(&value.ty.whole, &value.held);
        let made = self.builder.forget_origin(made);
        store_ordinary(self, made);
        self.jump(join);
        self.continue_in(join);
    }
}
