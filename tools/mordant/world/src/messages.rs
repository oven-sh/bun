//! Where the sentences that the workspace writes get to.

use std::collections::VecDeque;

use crate::bools::names::{lists, words};
use crate::flow::{Origin, Origins};
use crate::ir::*;
use crate::types::type_args;
use crate::{FastMap, FastSet, FieldId, Patterns, World, first_ty};

const RESULT: &str = "core::result::Result";

const FAILURES: &str = "err error errors fail failed failure failures fatal invalid refusal refused \
    rejected rejection unsupported problem mistake thrown broken reason why";

const COMPARISONS: &str = "eq ne eql contains includes starts ends prefix suffix find rfind index \
    split rsplit matches";

fn is_failure(word: &str) -> bool {
    lists(FAILURES, word)
}

pub fn names_failure(name: &str) -> bool {
    words(name).iter().any(|it| is_failure(it))
}

#[derive(Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Debug)]
pub enum Slot {
    Field(FieldId),
    Capture(Def, u32),
    /// A parameter, a variable, a temporary or the result.
    Local(Def, Local),
    /// An `Err` that the function makes.
    Err(Def, Span),
    /// The texts that the function takes out of an `Err`.
    Caught(Def),
}

#[derive(Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Debug)]
pub enum Way {
    Along,
    IntoCallee,
    OutToCallers,
    /// From an argument to what the call gives back, if the callee hands the one on to the other.
    Through(Def, Local, Local),
}

pub fn error_of(world: &World, ty: Ty) -> Option<Ty> {
    let (def, args) = world.as_adt(ty)?;
    first_ty(args.get(1..)?).filter(|_| world.path(def) == RESULT)
}

pub struct Types<'a> {
    world: &'a World,
    listed: FastSet<Def>,
    errors: FastSet<Def>,
    /// The `From::from` for each pair of types.
    conversions: FastMap<(Ty, Ty), Def>,
}

impl<'a> Types<'a> {
    pub fn new(world: &'a World, listed: &Patterns) -> Self {
        let converts = |it: &&Func| {
            (it.implements).is_some_and(|it| world.path(it) == "core::convert::From::from")
        };
        let conversions = world.funcs().filter(converts);
        let mut types = Types {
            world,
            listed: listed.find(world),
            errors: FastSet::default(),
            conversions: (conversions.map(|it| ((it.inputs[0], it.output), it.def))).collect(),
        };
        let outputs = world.funcs().filter(|it| world.is_member(it.def));
        let failures = Vec::from_iter(outputs.filter_map(|it| error_of(world, it.output)));
        let results = world.tys().filter(|&it| world.adt_path(it) == RESULT);
        let mut values = types.named(results, |_| None);
        let parts = |it| {
            world
                .adt(it)
                .filter(|_| world.is_member(it) && !values.contains(&it))
        };
        let mut returned = types.named(failures.iter().copied(), |_| None);
        returned.retain(|&it| world.def(it).kind == DefKind::Enum && !values.contains(&it));
        let mut errors = types.named(failures.into_iter(), parts);
        let is_type = |it| matches!(world.def(it).kind, DefKind::Struct | DefKind::Enum);
        let is_named = |it| {
            words(world.name(it))
                .last()
                .is_some_and(|it| is_failure(it))
        };
        let others = (world.adts()).filter(|it| !errors.contains(&it.def) && !is_named(it.def));
        let fields = others.flat_map(|it| &it.variants).flat_map(|it| &it.fields);
        let fields = fields.filter(|it| !names_failure(world.str(it.name)));
        values.extend(types.named(fields.map(|it| it.ty), |_| None));
        errors.retain(|it| !values.contains(it));
        errors.extend(returned);
        errors.extend(world.defs().filter(|&it| is_type(it) && is_named(it)));
        types.errors = errors;
        types
    }

    /// The types that the values are made of, and on into the ones that `parts` opens.
    fn named(
        &self,
        tys: impl Iterator<Item = Ty>,
        parts: impl Fn(Def) -> Option<&'a Adt>,
    ) -> FastSet<Def> {
        let (mut queue, mut named) = (Vec::from_iter(tys), FastSet::default());
        while let Some(ty) = queue.pop() {
            match self.world.ty(ty) {
                _ if self.is_text(ty) => {}
                TyKind::Ref(_, it) | TyKind::Slice(it) | TyKind::Array(it, _) => queue.push(*it),
                TyKind::Tuple(items) => queue.extend(items),
                TyKind::Adt(def, args) => {
                    let is_result = self.world.path(*def) == RESULT;
                    queue.extend(type_args(args).take(if is_result { 1 } else { args.len() }));
                    if named.insert(*def) {
                        let variants = parts(*def).into_iter().flat_map(|it| &it.variants);
                        queue.extend(variants.flat_map(|it| &it.fields).map(|it| it.ty));
                    }
                }
                _ => {}
            }
        }
        named
    }

    pub fn is_text(&self, ty: Ty) -> bool {
        let is_byte = |it| matches!(self.world.ty(it), TyKind::Int(_, 8));
        match self.world.ty(ty) {
            TyKind::Str => true,
            TyKind::Slice(it) | TyKind::Array(it, _) => is_byte(*it),
            TyKind::Ref(_, it) => self.is_text(*it),
            TyKind::Ptr(Mutability::Not, it) => is_byte(*it) || self.is_text(*it),
            TyKind::Adt(def, args) => match self.world.path(*def) {
                "alloc::string::String"
                | "alloc::ffi::c_str::CString"
                | "core::ffi::c_str::CStr"
                | "core::fmt::Arguments" => true,
                "alloc::boxed::Box" | "alloc::borrow::Cow" | "alloc::rc::Rc"
                | "alloc::sync::Arc" => first_ty(args).is_some_and(|it| self.is_text(it)),
                "alloc::vec::Vec" => first_ty(args).is_some_and(is_byte),
                _ => self.listed.contains(def) && first_ty(args).is_none_or(is_byte),
            },
            _ => false,
        }
    }

    /// Whether a text in a value of the type goes where the value goes.
    pub fn holds(&self, ty: Ty) -> bool {
        self.holds_after(ty, 2)
    }

    /// Functions can return each other without end.
    fn holds_after(&self, ty: Ty, calls: u32) -> bool {
        let holds = |it| self.holds_after(it, calls);
        self.is_text(ty)
            || match self.world.ty(ty) {
                TyKind::Ref(_, it) | TyKind::Array(it, _) | TyKind::Slice(it) => holds(*it),
                TyKind::Tuple(items) => items.iter().copied().any(holds),
                TyKind::Param(_) | TyKind::Alias(..) => true,
                TyKind::Dyn(Some(it)) => self.world.path(*it) == "core::fmt::Display",
                TyKind::Closure(def, ..) | TyKind::FnDef(def, _) => (self.world.func(*def))
                    .is_some_and(|it| calls > 0 && self.holds_after(it.output, calls - 1)),
                TyKind::Adt(def, args) => match self.world.path(*def) {
                    "core::fmt::rt::Argument" => true,
                    RESULT => first_ty(args).is_some_and(holds),
                    _ => type_args(args).any(holds),
                },
                _ => false,
            }
    }

    /// Whether a text can be written through a value of the type.
    pub fn lends(&self, ty: Ty) -> bool {
        match *self.world.ty(ty) {
            TyKind::Ref(Mutability::Mut, it) => self.holds(it),
            TyKind::Ref(Mutability::Not, it) => {
                !(self.world.flags(it)).has(TyFlags::FREEZE | TyFlags::GENERIC) && self.holds(it)
            }
            _ => false,
        }
    }

    pub fn is_error(&self, ty: Ty) -> bool {
        let ty = self.world.peel_refs(ty);
        let adt = self.world.as_adt(ty);
        adt.is_some_and(|it| self.errors.contains(&it.0)) || self.is_any_error(ty)
    }

    /// `dyn Error`, or a box of it.
    pub fn is_any_error(&self, ty: Ty) -> bool {
        match self.world.ty(self.world.first_arg(ty).unwrap_or(ty)) {
            TyKind::Dyn(Some(it)) => self.world.path(*it) == "core::error::Error",
            _ => false,
        }
    }

    fn has_text(&self, ty: Ty) -> bool {
        self.world.mentions(ty, &|it| self.is_text(it))
    }

    /// The first field that the constructor fills.
    fn filled_by(&self, ctor: Def) -> Option<Slot> {
        let (world, path) = (self.world, self.world.path(ctor));
        let owner = path.rsplit_once("::").map_or(path, |it| it.0);
        let adts = world.find(path).iter().chain(world.find(owner));
        adts.filter_map(|&it| world.adt(it)).find_map(|it| {
            let is_made = |it: &Variant| it.name == world.def(ctor).name;
            let id = FieldId {
                adt: it.def,
                variant: it.variants.iter().position(is_made)? as u32,
                index: 0,
            };
            self.field(id)
                .filter(|_| world.field(id).is_some_and(|it| self.holds(it.ty)))
        })
    }

    /// Whether the field is of an error, or has the name of one.
    pub fn is_of_failure(&self, id: FieldId) -> bool {
        let variant = (self.world.adt(id.adt)).and_then(|it| it.variants.get(id.variant as usize));
        let is_enum = self.world.def(id.adt).kind == DefKind::Enum;
        self.errors.contains(&id.adt)
            || variant.is_some_and(|it| is_enum && names_failure(self.world.str(it.name)))
            || (self.world.field(id)).is_some_and(|it| names_failure(self.world.str(it.name)))
    }

    /// The field, unless what is in it goes where the value around it goes.
    fn field(&self, id: FieldId) -> Option<Slot> {
        let is_param = |it| matches!(self.world.ty(it), TyKind::Param(_) | TyKind::Alias(..));
        (self.world.is_member(id.adt)
            && !self.listed.contains(&id.adt)
            && !self.world.mentions(self.world.field(id)?.ty, &is_param))
        .then_some(Slot::Field(id))
    }
}

fn is_word(text: &[u8]) -> bool {
    (text.windows(3)).any(|it| it.iter().all(u8::is_ascii_alphabetic))
}

/// More follows a word that is not the end of a path.
fn is_sentence(text: &[u8]) -> bool {
    let is_word = |it: &[u8]| {
        let it = it.strip_suffix(b":").unwrap_or(it);
        let end = it.last_chunk::<2>();
        end.is_some_and(|it| it.iter().all(u8::is_ascii_alphabetic)) && !it.contains(&b'/')
    };
    let before_last = text.split_last().map_or(text, |it| it.1);
    let is_followed = text.ends_with(b": ");
    let text = if is_followed { text } else { before_last };
    !text.starts_with(b"_") && text.split(|&it| it == b' ').rev().skip(1).any(is_word)
}

#[derive(Default)]
struct Found {
    edges: Vec<(Slot, Slot, Way)>,
    written: Vec<(Slot, Way, Span)>,
    of_errors: Vec<(Slot, Way, Span)>,
    /// Single words in a function that makes a text of an error.
    names: Vec<(Slot, Way, Span)>,
    tested: Vec<(Slot, Span)>,
    handed_on: Vec<Way>,
    /// A parameter for each call that gives it something, unless the callee makes an error of it.
    given: Vec<Slot>,
    /// Parameters with the name of a failure.
    for_failures: Vec<Slot>,
}

struct Scan<'a> {
    world: &'a World,
    types: &'a Types<'a>,
    func: &'a Func,
    body: &'a Body,
    origins: Origins<'a>,
    /// What the arms of a `match` give a variable.
    picked: Vec<(Local, &'a Operand)>,
    found: Found,
}

impl Scan<'_> {
    fn ty(&self, operand: &Operand) -> Ty {
        self.world.operand_ty(self.body, operand)
    }

    fn part(&self, id: FieldId, of: Option<Slot>, err: Option<Slot>) -> Option<Slot> {
        let is_err = id.variant == 1 && self.world.path(id.adt) == RESULT;
        (self.types.field(id)).or(if is_err { err } else { of })
    }

    fn err(&self, ty: Ty, at: Span) -> Option<Slot> {
        (self.types.has_text(ty)).then_some(Slot::Err(self.func.def, at))
    }

    fn caught(&self, ty: Ty) -> Option<Slot> {
        let has_cause = self.world.mentions(ty, &|it| self.types.is_error(it));
        (self.types.has_text(ty) && !has_cause).then_some(Slot::Caught(self.func.def))
    }

    fn slot(&self, place: &Place) -> Option<Slot> {
        let mut slot = Some(Slot::Local(self.func.def, place.local));
        let (mut ty, mut variant) = (self.body.locals[place.local as usize].ty, 0);
        for &proj in &place.proj {
            match (proj, self.world.ty(ty)) {
                (Proj::Downcast(it), _) => variant = it,
                (Proj::Field(index, _), &TyKind::Closure(def, ..)) => {
                    slot = Some(Slot::Capture(def, index));
                }
                (Proj::Field(index, of), &TyKind::Adt(adt, _)) => {
                    let variant = std::mem::take(&mut variant);
                    slot = self.part(
                        FieldId {
                            adt,
                            variant,
                            index,
                        },
                        slot,
                        self.caught(of),
                    );
                }
                _ => {}
            }
            ty = self.world.project(ty, proj);
        }
        slot.filter(|_| self.types.holds(ty))
    }

    fn says(&self, value: &Value, test: fn(&[u8]) -> bool) -> bool {
        match value {
            Value::Bytes(start, ..) => test(start),
            Value::Ref(it) => self.says(it, test),
            Value::Adt(def, ..)
                if self
                    .types
                    .field(FieldId {
                        adt: *def,
                        variant: 0,
                        index: 0,
                    })
                    .is_some() =>
            {
                false
            }
            Value::List(items) | Value::Adt(_, _, items) => {
                items.iter().any(|it| self.says(it, test))
            }
            Value::Promoted(index) => {
                let operands = self.body.promoted[*index as usize].operands();
                (operands.iter().filter_map(|it| it.constant()))
                    .any(|it| self.says(&it.value, test))
            }
            _ => false,
        }
    }

    /// Whether the operand is a constant that passes the test, or a temporary that points to one.
    fn is_literal(&self, operand: &Operand, test: fn(&[u8]) -> bool) -> bool {
        self.is_literal_among(&self.picked, operand, test)
    }

    fn is_literal_among(
        &self,
        picked: &[(Local, &Operand)],
        operand: &Operand,
        test: fn(&[u8]) -> bool,
    ) -> bool {
        let mut place = match operand {
            Operand::Const(it) => return self.says(&it.value, test),
            Operand::Copy(it) | Operand::Move(it) => it,
        };
        loop {
            match self.origins.of(place.local) {
                Origin::Value(_, Rvalue::Use(it) | Rvalue::Cast(Cast::Unsize, it, _)) => {
                    return self.is_literal_among(picked, it, test);
                }
                Origin::Value(_, Rvalue::Ref(Mutability::Not, it)) => place = it,
                Origin::Many => {
                    let mut values = picked.iter().filter(|it| it.0 == place.local);
                    return values.any(|it| self.is_literal_among(&[], it.1, test));
                }
                _ => return false,
            }
        }
    }

    fn edge(&mut self, from: Option<Slot>, to: Option<Slot>, way: Way) {
        (self.found.edges).extend(from.zip(to).map(|(from, to)| (from, to, way)));
    }

    fn flow(&mut self, from: &Operand, to: Option<Slot>, way: Way, at: Span) {
        let makes_error =
            |it| (self.world.func(it)).is_some_and(|it| self.types.is_error(it.output));
        let is_shared = |to: &Slot| !matches!(*to, Slot::Local(it, _) if makes_error(it));
        (self.found.given).extend(to.filter(is_shared).filter(|_| way == Way::IntoCallee));
        match (from, to) {
            (_, None) => {}
            (Operand::Copy(it) | Operand::Move(it), _) => self.edge(self.slot(it), to, way),
            (Operand::Const(it), Some(to)) => {
                let is_of_error = (self.func.inputs.first())
                    .is_some_and(|&it| self.types.is_error(it))
                    && self.types.has_text(self.func.output)
                    && self.world.adt_path(self.func.output) != RESULT;
                let is_sentence = self.says(&it.value, is_sentence);
                if is_sentence && is_of_error {
                    self.found.of_errors.push((to, way, at));
                } else if is_sentence {
                    self.found.written.push((to, way, at));
                } else if is_of_error && self.says(&it.value, is_word) {
                    self.found.names.push((to, way, at));
                } else if let Value::Static(it) | Value::Fn(it) = *it.value.peel_refs() {
                    self.edge(Some(Slot::Local(it, RETURN)), Some(to), way);
                }
            }
        }
    }

    /// What is written through a reference is written to what it refers to.
    fn flow_both_ways(&mut self, from: &Operand, copy: Option<Slot>, at: Span) {
        self.flow(from, copy, Way::Along, at);
        if let Some(from) = from.place().filter(|_| self.types.lends(self.ty(from))) {
            self.edge(copy, self.slot(from), Way::Along);
        }
    }

    fn assign(&mut self, to: &Place, value: &Rvalue, at: Span) {
        let slot = self.slot(to);
        match value {
            Rvalue::Aggregate(kind, items) => {
                for (item, index) in items.iter().zip(0..) {
                    let part = match *kind {
                        Aggregate::Adt {
                            def: adt,
                            variant,
                            union_field,
                        } => {
                            let index = union_field.unwrap_or(index);
                            self.part(
                                FieldId {
                                    adt,
                                    variant,
                                    index,
                                },
                                slot,
                                self.err(self.ty(item), at),
                            )
                        }
                        Aggregate::Closure(def) => Some(Slot::Capture(def, index)),
                        _ => slot,
                    };
                    let part = part.filter(|_| self.types.holds(self.ty(item)));
                    self.flow_both_ways(item, part, at);
                    if let (Aggregate::Closure(_), Some(_)) = (kind, part) {
                        self.flow(item, slot, Way::Along, at);
                    }
                }
                if let Aggregate::Closure(def) = *kind {
                    self.edge(Some(Slot::Local(def, RETURN)), slot, Way::Along);
                }
            }
            Rvalue::Ref(_, from) | Rvalue::RawPtr(_, from) => {
                self.edge(self.slot(from), slot, Way::Along);
                if self.types.lends(self.world.place_ty(self.body, to)) {
                    self.edge(slot, self.slot(from), Way::Along);
                }
            }
            Rvalue::Use(from) | Rvalue::Cast(_, from, _) => self.flow_both_ways(from, slot, at),
            _ => {}
        }
    }

    /// A `match` with byte strings looks at one byte after another.
    fn switch(&mut self, block: &BlockData) {
        if let Term::Switch { on, arms, .. } = &block.term
            && let Some(place) = on.place()
            && let [text @ .., Proj::ConstIndex { offset: 2, .. }] = &*place.proj
            && (arms.iter()).any(|it| (it.0 as u8).is_ascii_alphabetic())
        {
            let (local, proj) = (place.local, text.into());
            let text = self.slot(&Place { local, proj });
            self.found.tested.extend(text.map(|it| (it, block.span)));
        }
    }

    /// What a function of another workspace does with a `Result`, a callback or a message.
    fn call_out(&mut self, name: &str, args: &[Operand], made: Ty, result: Option<Slot>, at: Span) {
        let (world, types) = (self.world, self.types);
        let [first, rest @ ..] = args else { return };
        let error = error_of(world, world.peel_refs(self.ty(first)));
        let caught = error.and_then(|it| self.caught(it));
        if matches!(name, "err" | "unwrap_err" | "expect_err") {
            self.edge(caught, result, Way::Along);
        }
        if world.adt_path(made) == "core::io::error::Error" || types.is_any_error(made) {
            let last = rest.last().unwrap_or(first);
            self.flow(last, self.err(self.ty(last), at), Way::Along, at);
        }
        for (arg, index) in rest.iter().zip(0..) {
            let (it, before, way) = match *world.ty(self.ty(arg)) {
                TyKind::Closure(it, ..) => (it, 1, Way::Along),
                TyKind::FnDef(it, _) => (it, 0, Way::IntoCallee),
                _ => continue,
            };
            let inputs = world.func(it).map_or(&[][..], |it| &it.inputs);
            let params = (1..)
                .zip(inputs)
                .skip(before)
                .filter(|it| types.holds(*it.1));
            let params = params.map(|param| (Slot::Local(it, param.0), way));
            let field = (world.def(it).kind == DefKind::Ctor).then(|| types.filled_by(it));
            let is_for_err =
                error.is_some() && index == 0 && (name.ends_with("_else") || name.contains("_err"));
            for (to, way) in params.chain(field.flatten().map(|it| (it, Way::Along))) {
                match is_for_err {
                    true => self.edge(caught, Some(to), Way::Along),
                    false => self.flow(first, Some(to), way, at),
                }
            }
        }
    }

    fn call(&mut self, callee: &Callee, args: &[Operand], dest: &Place, at: Span) {
        let (world, types) = (self.world, self.types);
        let (made, result) = (world.place_ty(self.body, dest), self.slot(dest));
        let name = callee.named().map_or("", |it| world.name(it));
        if let Callee::Fn { args: tys, .. } = callee
            && matches!(name, "new_display" | "new_debug" | "to_string")
            && first_ty(tys).is_some_and(|it| types.is_error(it))
        {
            (self.found.of_errors).extend(result.map(|it| (it, Way::Along, at)));
        }
        if let [a, b, ..] = args
            && (*world.ty(made) == TyKind::Bool || world.adt_path(made) == "core::option::Option")
            && words(name).iter().any(|it| lists(COMPARISONS, it))
        {
            for (text, words) in [(a, b), (b, a)] {
                if self.is_literal(words, is_word) && !self.is_literal_among(&[], text, |_| true) {
                    let text = text.place().and_then(|it| self.slot(it));
                    self.found.tested.extend(text.map(|it| (it, at)));
                }
            }
        }
        let first = args.first().map(|it| self.ty(it));
        let error = first.and_then(|it| error_of(world, world.peel_refs(it)));
        let converted = |from: Option<Ty>, to| types.conversions.get(&from.zip(to)?).copied();
        let function = (callee.resolved().or(callee.named())).filter(|&it| world.is_member(it));
        let function = function.or(converted(first.filter(|_| name == "into"), Some(made)));
        let function = function.filter(|&it| {
            let self_ty = world.func(it).and_then(|it| it.self_ty);
            !self_ty.is_some_and(|it| types.holds(it)) || first.is_some_and(|it| types.is_error(it))
        });
        if function.is_none() {
            self.call_out(name, args, made, result, at);
        }
        if let ("ok_or" | "ok_or_else" | "map_err", [value, error]) = (name, args) {
            let err = error_of(world, made).and_then(|it| self.err(it, at));
            self.flow(error, err, Way::Along, at);
            return self.flow(value, result, Way::Along, at);
        }
        if let ("from_residual", Some(from)) = (name, converted(error, error_of(world, made))) {
            let caught = error.and_then(|it| self.caught(it));
            return self.edge(caught, Some(Slot::Local(from, 1)), Way::Along);
        }
        if let (Some(ctor), [arg, ..]) = (callee.named(), args)
            && world.def(ctor).kind == DefKind::Ctor
        {
            return self.flow(arg, types.filled_by(ctor), Way::Along, at);
        }
        // What unknown code gives back is not made of its arguments.
        let is_known = match callee.named() {
            Some(_) => {
                callee.resolved().is_some() || !name.starts_with("call") && function.is_none()
            }
            None => false,
        };
        let given = match args {
            [_, tuple] if function.is_some_and(|it| world.def(it).kind == DefKind::Closure) => {
                match tuple.as_local().map(|it| self.origins.of(it)) {
                    Some(Origin::Value(_, Rvalue::Aggregate(_, items))) => {
                        Vec::from_iter(args[..1].iter().chain(items))
                    }
                    _ => Vec::new(),
                }
            }
            _ => Vec::from_iter(args),
        };
        // A part of a text, or the value in an `Option`, is not made of what it was asked for with.
        let is_owned = types.is_text(made) && !matches!(world.ty(made), TyKind::Ref(..));
        let is_of_first = matches!(name, "expect" | "expect_err")
            || !is_owned && args.first().is_some_and(|it| types.is_text(self.ty(it)));
        let lent = (given.iter().zip(1..)).filter(|it| types.lends(self.ty(it.0)));
        let lent = Vec::from_iter(lent.filter_map(|(it, at)| Some((self.slot(it.place()?)?, at))));
        for (&arg, param) in given.iter().zip(1..) {
            if types.holds(self.ty(arg)) {
                let seen = function.filter(|_| callee.resolved().is_some());
                let way = |to| seen.map_or(Way::Along, |it| Way::Through(it, param, to));
                let is_first = param == 1 && callee.named().is_some();
                let result = result.filter(|_| is_first || !is_of_first && is_known);
                self.flow(arg, result, way(RETURN), at);
                if types.lends(self.ty(arg)) {
                    self.edge(result, arg.place().and_then(|it| self.slot(it)), Way::Along);
                }
                for &(to, from) in lent.iter().filter(|it| it.1 != param) {
                    self.flow(arg, Some(to), way(from), at);
                }
                let param = function.map(|it| Slot::Local(it, param));
                self.flow(arg, param, Way::IntoCallee, at);
            }
        }
        for (to, from) in result.map(|it| (it, RETURN)).into_iter().chain(lent) {
            self.edge(
                function.map(|it| Slot::Local(it, from)),
                Some(to),
                Way::OutToCallers,
            );
        }
    }
}

fn reached(next: &FastMap<Slot, Vec<Slot>>, mut queue: Vec<Slot>) -> FastSet<Slot> {
    let mut seen = FastSet::default();
    while let Some(slot) = queue.pop() {
        let next = next.get(&slot).into_iter().flatten();
        queue.extend(next.filter(|&&it| seen.insert(it)));
    }
    seen
}

fn scan(types: &Types<'_>, func: &Func, body: &Body) -> Found {
    let mut scan = Scan {
        world: types.world,
        types,
        func,
        body,
        origins: Origins::new(types.world, body),
        picked: Vec::new(),
        found: Found::default(),
    };
    for stmt in body.blocks.iter().flat_map(|it| &it.stmts) {
        if let StmtKind::Assign(to, Rvalue::Use(it) | Rvalue::Cast(Cast::Unsize, it, _)) =
            &stmt.kind
            && to.proj.is_empty()
            && matches!(scan.origins.of(to.local), Origin::Many)
        {
            scan.picked.push((to.local, it));
        }
    }
    for stmt in body.blocks.iter().flat_map(|it| &it.stmts) {
        if let StmtKind::Assign(to, value) = &stmt.kind {
            scan.assign(to, value, stmt.span);
        }
    }
    for (block, callee, args, dest) in body.calls() {
        scan.call(callee, args, dest, body.block(block).span);
    }
    for block in &body.blocks {
        scan.switch(block);
    }
    if let Some(item) = func.implements.filter(|&it| types.world.is_member(it)) {
        let slots = |it| (Some(Slot::Local(item, it)), Some(Slot::Local(func.def, it)));
        for (declared, own) in (1..=body.arg_count).map(slots) {
            scan.edge(declared, own, Way::Along);
        }
        scan.edge(slots(RETURN).1, slots(RETURN).0, Way::OutToCallers);
    }
    let mut next: FastMap<Slot, Vec<Slot>> = FastMap::default();
    for &(from, to, way) in &scan.found.edges {
        if matches!((way, to), (Way::Along | Way::Through(..), Slot::Local(..))) {
            next.entry(from).or_default().push(to);
        }
    }
    for param in 1..=body.arg_count {
        let name = body.locals[param as usize].name;
        if name.is_some_and(|it| names_failure(types.world.str(it))) {
            scan.found.for_failures.push(Slot::Local(func.def, param));
        }
        let seen = reached(&next, vec![Slot::Local(func.def, param)]);
        let gets_to = (0..=body.arg_count).filter(|&it| seen.contains(&Slot::Local(func.def, it)));
        (scan.found.handed_on).extend(gets_to.map(|it| Way::Through(func.def, param, it)));
    }
    // Beside a payload or an argument, a word is a default for it.
    let params = (1..=body.arg_count).map(|it| Slot::Local(func.def, it));
    let fields = next
        .keys()
        .copied()
        .filter(|it| matches!(it, Slot::Field(_)));
    let data = reached(&next, params.chain(fields).collect());
    if !data.contains(&Slot::Local(func.def, RETURN)) {
        scan.found.of_errors.append(&mut scan.found.names);
    }
    let caught = Slot::Caught(func.def);
    let (edges, tested) = (&scan.found.edges, &scan.found.tested);
    if edges.iter().any(|it| it.0 == caught) || tested.iter().any(|it| it.0 == caught) {
        (scan.found.of_errors).push((caught, Way::Along, types.world.def(func.def).span));
    }
    scan.found
}

pub struct Messages {
    pub next: FastMap<Slot, Vec<(Slot, Way)>>,
    pub written: Vec<(Slot, Way, Span)>,
    /// The name or the `Display` of an error.
    pub of_errors: Vec<(Slot, Way, Span)>,
    /// What is compared with words.
    pub tested: Vec<(Slot, Span)>,
    calls: FastMap<Slot, usize>,
}

impl Messages {
    /// A message is followed out of the fields that `is_followed` accepts.
    pub fn new(types: &Types<'_>, is_followed: impl Fn(FieldId) -> bool) -> Messages {
        let mut next: FastMap<Slot, Vec<(Slot, Way)>> = FastMap::default();
        let (mut written, mut of_errors, mut tested) = (Vec::new(), Vec::new(), Vec::new());
        let mut calls = FastMap::default();
        let each = types.world.each_body(|func, body| scan(types, func, body));
        let for_failures = FastSet::from_iter(each.iter().flat_map(|it| &it.for_failures).copied());
        let handed_on = FastSet::from_iter(each.iter().flat_map(|it| &it.handed_on).copied());
        let is_open = |way| !matches!(way, Way::Through(..)) || handed_on.contains(&way);
        for found in each {
            for (from, to, way) in found.edges {
                if is_open(way) && !matches!(from, Slot::Field(it) if !is_followed(it)) {
                    next.entry(from).or_default().push((to, way));
                }
            }
            written.extend(found.written.into_iter().filter(|it| is_open(it.1)));
            of_errors.extend(found.of_errors.into_iter().filter(|it| is_open(it.1)));
            tested.extend(found.tested);
            for param in found
                .given
                .into_iter()
                .filter(|it| !for_failures.contains(it))
            {
                *calls.entry(param).or_default() += 1;
            }
        }
        Messages {
            next,
            written,
            of_errors,
            tested,
            calls,
        }
    }

    /// The slots that the texts get to, each with where the nearest is written. A parameter is
    /// for such a text if one call in `one_in` gives it one.
    pub fn reach(
        &self,
        from: impl Iterator<Item = (Slot, Way, Span)>,
        one_in: usize,
    ) -> FastMap<Slot, Span> {
        let mut calls: FastMap<Slot, usize> = FastMap::default();
        let mut gets_in = |to, way, is_new| {
            way != Way::IntoCallee || {
                let so_far = calls.entry(to).or_default();
                *so_far += usize::from(is_new);
                (self.calls.get(&to)).is_none_or(|&all| *so_far * one_in >= all)
            }
        };
        let from = from.filter(|&(to, way, _)| gets_in(to, way, true));
        let mut queue = VecDeque::from_iter(from.map(|it| (it.0, it.1 == Way::IntoCallee, it.2)));
        let (mut held, mut seen) = (FastMap::default(), FastSet::default());
        while let Some((slot, is_passed_in, at)) = queue.pop_front() {
            // What one caller passes in does not come out at another.
            let is_passed_in = match slot {
                Slot::Field(_) => false,
                Slot::Capture(..) | Slot::Local(..) | Slot::Err(..) | Slot::Caught(_) => {
                    is_passed_in
                }
            };
            if !seen.insert((slot, is_passed_in)) {
                continue;
            }
            let is_new = !held.contains_key(&slot);
            held.entry(slot).or_insert(at);
            for &(to, way) in self.next.get(&slot).into_iter().flatten() {
                if gets_in(to, way, is_new) && !(is_passed_in && way == Way::OutToCallers) {
                    queue.push_back((to, is_passed_in || way == Way::IntoCallee, at));
                }
            }
        }
        held
    }
}
