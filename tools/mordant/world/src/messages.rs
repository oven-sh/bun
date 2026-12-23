//! Where the sentences that the workspace writes get to.

use std::collections::VecDeque;

use crate::bools::names::words;
use crate::flow::{Origin, Origins};
use crate::ir::*;
use crate::types::type_args;
use crate::{FastMap, FastSet, FieldId, Patterns, World, first_ty};

const RESULT: &str = "core::result::Result";

const FAILURES: &str = "err error errors fail failed failure failures fatal invalid refusal refused \
    rejected rejection unsupported problem mistake thrown broken reason why";

fn is_failure(word: &str) -> bool {
    FAILURES.split_ascii_whitespace().any(|it| it == word)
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
}

impl<'a> Types<'a> {
    pub fn new(world: &'a World, listed: &Patterns) -> Self {
        let mut types = Types {
            world,
            listed: listed.find(world),
            errors: FastSet::default(),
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
        self.is_text(ty)
            || match self.world.ty(ty) {
                TyKind::Ref(_, it) | TyKind::Array(it, _) | TyKind::Slice(it) => self.holds(*it),
                TyKind::Tuple(items) => items.iter().any(|&it| self.holds(it)),
                TyKind::Param(_) | TyKind::Alias(..) => true,
                TyKind::Dyn(Some(it)) => self.world.path(*it) == "core::fmt::Display",
                TyKind::Closure(def, ..) | TyKind::FnDef(def, _) => (self.world.func(*def))
                    .is_some_and(|it| it.output != ty && self.holds(it.output)),
                TyKind::Adt(def, args) => match self.world.path(*def) {
                    "core::fmt::rt::Argument" => true,
                    RESULT => first_ty(args).is_some_and(|it| self.holds(it)),
                    _ => type_args(args).any(|it| self.holds(it)),
                },
                _ => false,
            }
    }

    /// Whether a text can be written through a value of the type.
    fn lends(&self, ty: Ty) -> bool {
        match *self.world.ty(ty) {
            TyKind::Ref(Mutability::Mut, it) => self.holds(it),
            TyKind::Ref(Mutability::Not, it) => {
                !(self.world.flags(it)).has(TyFlags::FREEZE | TyFlags::GENERIC) && self.holds(it)
            }
            _ => false,
        }
    }

    pub fn is_error(&self, ty: Ty) -> bool {
        let adt = self.world.as_adt(self.world.peel_refs(ty));
        adt.is_some_and(|it| self.errors.contains(&it.0))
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

/// More follows a word.
fn is_sentence(text: &[u8]) -> bool {
    let ends_word = |it: &[u8]| it[..2].iter().all(u8::is_ascii_alphabetic);
    let has_more = |it: &[u8]| it[2] == b' ' || it[2..] == *b": ";
    !text.starts_with(b"_") && (text.windows(4)).any(|it| ends_word(it) && has_more(it))
}

#[derive(Default)]
struct Found {
    edges: Vec<(Slot, Slot, Way)>,
    written: Vec<(Slot, Way, Span)>,
    of_errors: Vec<(Slot, Way, Span)>,
    tested: Vec<(Slot, Span)>,
    handed_on: Vec<Way>,
    /// A parameter for each call that gives it something.
    given: Vec<Slot>,
}

struct Scan<'a> {
    world: &'a World,
    types: &'a Types<'a>,
    func: &'a Func,
    body: &'a Body,
    origins: Origins<'a>,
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
        let has_text = self.world.mentions(ty, &|it| self.types.is_text(it));
        has_text.then_some(Slot::Err(self.func.def, at))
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
                (Proj::Field(index, _), &TyKind::Adt(adt, _)) => {
                    let variant = std::mem::take(&mut variant);
                    slot = self.part(
                        FieldId {
                            adt,
                            variant,
                            index,
                        },
                        slot,
                        None,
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
        let mut place = match operand {
            Operand::Const(it) => return self.says(&it.value, test),
            Operand::Copy(it) | Operand::Move(it) => it,
        };
        loop {
            match self.origins.of(place.local) {
                Origin::Value(_, Rvalue::Use(it) | Rvalue::Cast(Cast::Unsize, it, _)) => {
                    return self.is_literal(it, test);
                }
                Origin::Value(_, Rvalue::Ref(Mutability::Not, it)) => place = it,
                _ => return false,
            }
        }
    }

    fn edge(&mut self, from: Option<Slot>, to: Option<Slot>, way: Way) {
        (self.found.edges).extend(from.zip(to).map(|(from, to)| (from, to, way)));
    }

    fn flow(&mut self, from: &Operand, to: Option<Slot>, way: Way, at: Span) {
        (self.found.given).extend(to.filter(|_| way == Way::IntoCallee));
        match (from, to) {
            (_, None) => {}
            (Operand::Copy(it) | Operand::Move(it), _) => self.edge(self.slot(it), to, way),
            (Operand::Const(it), Some(to)) => {
                let is_of_error = (self.func.inputs.first())
                    .is_some_and(|&it| self.types.is_error(it))
                    && self
                        .world
                        .mentions(self.func.output, &|it| self.types.is_text(it));
                if is_of_error && self.says(&it.value, is_word) {
                    self.found.of_errors.push((to, way, at));
                } else if self.says(&it.value, is_sentence) {
                    self.found.written.push((to, way, at));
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
        if let ("ok_or" | "ok_or_else" | "map_err", [_, error]) = (name, args) {
            let err = error_of(world, made).and_then(|it| self.err(it, at));
            return self.flow(error, err, Way::Along, at);
        }
        if let [a, b] = args
            && (*world.ty(made) == TyKind::Bool || world.adt_path(made) == "core::option::Option")
        {
            for (text, words) in [(a, b), (b, a)] {
                if self.is_literal(words, is_word) && !self.is_literal(text, |_| true) {
                    let text = text.place().and_then(|it| self.slot(it));
                    self.found.tested.extend(text.map(|it| (it, at)));
                }
            }
        }
        let function = (callee.resolved().or(callee.named())).filter(|&it| world.is_member(it));
        let function = function.filter(|&it| {
            let self_ty = world.func(it).and_then(|it| it.self_ty);
            !self_ty.is_some_and(|it| types.holds(it))
        });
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
            if let TyKind::Closure(it, ..) = *world.ty(self.ty(arg))
                && let Some(closure) = world.func(it).filter(|_| function.is_none())
            {
                for param in (1..)
                    .zip(&closure.inputs)
                    .skip(1)
                    .filter(|it| types.holds(*it.1))
                {
                    self.flow(given[0], Some(Slot::Local(it, param.0)), Way::Along, at);
                }
            }
            if types.holds(self.ty(arg)) {
                let seen = function.filter(|_| callee.resolved().is_some());
                let way = |to| seen.map_or(Way::Along, |it| Way::Through(it, param, to));
                let result = result.filter(|_| param == 1 || !is_of_first);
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

fn scan(types: &Types<'_>, func: &Func, body: &Body) -> Found {
    let mut scan = Scan {
        world: types.world,
        types,
        func,
        body,
        origins: Origins::new(types.world, body),
        found: Found::default(),
    };
    for stmt in body.blocks.iter().flat_map(|it| &it.stmts) {
        if let StmtKind::Assign(to, value) = &stmt.kind {
            scan.assign(to, value, stmt.span);
        }
    }
    for (block, callee, args, dest) in body.calls() {
        scan.call(callee, args, dest, body.block(block).span);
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
        let (mut queue, mut seen) = (vec![Slot::Local(func.def, param)], FastSet::default());
        while let Some(slot) = queue.pop() {
            queue.extend(
                next.get(&slot)
                    .into_iter()
                    .flatten()
                    .filter(|&&it| seen.insert(it)),
            );
        }
        let gets_to = (0..=body.arg_count).filter(|&it| seen.contains(&Slot::Local(func.def, it)));
        (scan.found.handed_on).extend(gets_to.map(|it| Way::Through(func.def, param, it)));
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
            for param in found.given {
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
                *so_far * one_in >= self.calls[&to]
            }
        };
        let from = from.filter(|&(to, way, _)| gets_in(to, way, true));
        let mut queue = VecDeque::from_iter(from.map(|it| (it.0, it.1 == Way::IntoCallee, it.2)));
        let (mut held, mut seen) = (FastMap::default(), FastSet::default());
        while let Some((slot, is_passed_in, at)) = queue.pop_front() {
            // What one caller passes in does not come out at another.
            let is_passed_in = match slot {
                Slot::Field(_) => false,
                Slot::Capture(..) | Slot::Local(..) | Slot::Err(..) => is_passed_in,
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
