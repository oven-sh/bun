//! The contents of `Cell`s. A term identifies each cell, and `Memory` maps that term to the
//! content.
use crate::graph::{inside, operands};
use crate::ir::{
    FnId, Function, Kind, Local, Operand, Place, Program, Projection, Rvalue, Shape, Statement,
    Terminator, TyId, Type,
};
use crate::run::{Outcome, Run};
use crate::sorts::Question;
use crate::sorts::{GHOST, View};
use crate::term::{FALSE, Op, Sort, TRUE, Term, Terms};
use crate::value::{State, Val};
use std::collections::{BTreeSet, HashMap};
use std::hash::{BuildHasher, BuildHasherDefault, DefaultHasher};
use std::rc::Rc;

/// A field of type `Cell`. `number` hashes the owner's path, the variant and the index. It ignores
/// generic arguments, because one value can be accessed through several instances of its type.
#[derive(Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
struct Field {
    number: u64,
    cell: TyId,
}

const HELD: &str = "cell.held";

/// The cells that may be written.
#[derive(Clone, Default, PartialEq)]
pub struct Writes {
    /// Set if any cell may be written: the function that wasn't analyzed, or the callee that leads
    /// to it.
    all: Option<FnId>,
    /// Every cell of these types.
    types: BTreeSet<TyId>,
    fields: BTreeSet<Field>,
}

impl Writes {
    pub fn all(by: FnId) -> Writes {
        Writes {
            all: Some(by),
            ..Writes::default()
        }
    }

    fn add(&mut self, other: &Writes, through: Option<FnId>) -> bool {
        let before = (self.all, self.types.len(), self.fields.len());
        self.all = self.all.or(other.all.and(through).or(other.all));
        self.types.extend(&other.types);
        self.fields.extend(&other.fields);
        before != (self.all, self.types.len(), self.fields.len())
    }
}

#[derive(Clone, Copy, PartialEq)]
enum Method {
    New,
    Get,
    Replace,
    /// `Reads` and `Writes` are inlined, because they access the content only through the methods
    /// above.
    Reads,
    Writes,
    /// Any other method. It may expose the address of the content.
    Other,
}

fn method(function: &Function) -> Option<Method> {
    let is_of_cell = function.is_std && function.self_path.as_deref() == Some("core::cell::Cell");
    is_of_cell.then_some(match (&function.trait_path, function.item.as_str()) {
        (None, "new") => Method::New,
        (None, "get" | "into_inner") => Method::Get,
        (None, "replace") => Method::Replace,
        (None, "set" | "take" | "update") => Method::Writes,
        (Some(_), "clone" | "default" | "from" | "eq" | "cmp" | "partial_cmp") => Method::Reads,
        _ => Method::Other,
    })
}

/// The `T` of a `Cell<T>`.
fn content(program: &Program, ty: TyId) -> Option<TyId> {
    match &program.types[ty].kind {
        Kind::Adt(adt) if adt.is_std && adt.path == "core::cell::Cell" => Some(adt.args[0]),
        _ => None,
    }
}

/// Whether it is a zero-sized struct with an `UnsafeCell`, which is how Rust declares an object of
/// C.
fn is_foreign(program: &Program, ty: TyId) -> bool {
    let is_cell = |&(_, it): &(String, TyId)| matches!(&program.types[it].kind, Kind::Adt(it) if it.is_std && it.path == "core::cell::UnsafeCell");
    program.types[ty].size == Some(0)
        && matches!(&program.types[ty].kind, Kind::Adt(adt) if adt.shape == Shape::Struct && adt.variants[0].fields.iter().any(is_cell))
}

/// The type behind the only parameter of a specification function, if it is foreign.
fn foreign_type(program: &Program, function: &Function) -> Option<TyId> {
    let &[_, (param, _)] = function.locals.get(..=function.params)? else {
        return None;
    };
    let Kind::Ref { mutable: false, to } = program.types[param].kind else {
        return None;
    };
    (is_foreign(program, to) && !function.in_normal_build && function.args.is_empty()).then_some(to)
}

/// For each type, whether its values contain a value of one of these types.
fn types_containing(program: &Program, mut todo: Vec<TyId>) -> Vec<bool> {
    let mut around = vec![vec![]; program.types.len()];
    for (id, it) in program.types.iter().enumerate() {
        let owned = match &it.kind {
            Kind::Ref { mutable: false, .. } | Kind::Ptr { .. } => vec![],
            Kind::Adt(adt) if !adt.is_std || !adt.has_drop_impl => adt
                .variants
                .iter()
                .flat_map(|it| &it.fields)
                .map(|it| it.1)
                .collect(),
            kind => inside(kind),
        };
        owned.into_iter().for_each(|it| around[it].push(id));
    }
    let mut owners = vec![false; around.len()];
    while let Some(it) = todo.pop() {
        if !std::mem::replace(&mut owners[it], true) {
            todo.extend(&around[it]);
        }
    }
    owners
}

/// Whether a cell of type `item` can be an element of the other type, because a `Cell<[T; N]>`
/// converts to an array of `Cell<T>`.
fn is_item(program: &Program, item: TyId, whole: TyId) -> bool {
    let mut inner = content(program, whole);
    while let Some(&(Kind::Array(next, _) | Kind::Slice(next))) =
        inner.map(|it| &program.types[it].kind)
    {
        inner = Some(next);
        if inner == content(program, item) {
            return true;
        }
    }
    false
}

fn field(program: &Program, function: &Function, place: &Place) -> Option<Field> {
    field_in(program, function, place).map(|it| it.0)
}

/// If the place is a field of type `Cell`: the field, the type of its owner, and the operator that
/// selects it.
fn field_in(program: &Program, function: &Function, place: &Place) -> Option<(Field, TyId, Op)> {
    let (&Projection::Field(at, cell), before) = place.projections.split_last()? else {
        return None;
    };
    content(program, cell)?;
    let (mut owner, mut variant) = (function.locals[place.local].0, 0);
    for step in before {
        (owner, variant) = match (step, &program.types[owner].kind) {
            (Projection::Downcast(it), _) => (owner, *it),
            (Projection::Subslice { .. }, _) => (owner, 0),
            (Projection::Field(_, it), _)
            | (
                _,
                Kind::Ref { to: it, .. }
                | Kind::Ptr { to: it, .. }
                | Kind::Slice(it)
                | Kind::Array(it, _),
            ) => (*it, 0),
            _ => return None,
        };
    }
    // A reference to a cell can be cast to a wrapper of the same size.
    let size = program.types[owner].size;
    let is_wrapper = size.is_none() || size == program.types[cell].size;
    let name = match &program.types[owner].kind {
        Kind::Adt(adt) if adt.shape != Shape::Union && !is_wrapper => &adt.path,
        _ => return None,
    };
    let number = BuildHasherDefault::<DefaultHasher>::new().hash_one((name, variant, at));
    Some((
        Field { number, cell },
        owner,
        Op::Part(variant as u32, at as u32),
    ))
}

/// The field that a reference was made from, if the local is assigned only once.
fn origin(
    program: &Program,
    function: &Function,
    values: &Values,
    operand: &Operand,
) -> Option<Field> {
    let (Operand::Copy(place) | Operand::Move(place)) = operand else {
        return None;
    };
    let mut place = place;
    for _ in &function.locals {
        let is_whole = matches!(place.projections[..], [] | [Projection::Deref])
            && place.local > function.params;
        place = match values.get(&place.local).filter(|_| is_whole)?[..] {
            [Some(Rvalue::Ref { place, .. })]
                if !matches!(place.projections[..], [Projection::Deref]) =>
            {
                return field(program, function, place);
            }
            [
                Some(
                    Rvalue::Ref { place, .. }
                    | Rvalue::Use(Operand::Copy(place) | Operand::Move(place)),
                ),
            ] => place,
            _ => return None,
        };
    }
    None
}

type Values<'a> = HashMap<Local, Vec<Option<&'a Rvalue>>>;

/// What each function may write, its callees included.
#[derive(Default)]
pub struct WriteSets {
    writes: Vec<Writes>,
    reads: Vec<bool>,
    /// Fields whose cell is moved, copied or mutably borrowed somewhere, so the field doesn't
    /// identify the cell.
    escaped: BTreeSet<Field>,
    owners: Vec<bool>,
}

impl WriteSets {
    /// A verified function is fully analyzed or rejected, so only other functions can contain an
    /// unseen write.
    pub fn of(program: &Program, is_unverified: impl Fn(FnId) -> bool) -> WriteSets {
        let (mut write_sets, mut callers) = (WriteSets::default(), vec![vec![]; program.fns.len()]);
        let described =
            |id: FnId| foreign_type(program, &program.fns[id]).filter(|_| is_unverified(id));
        write_sets.owners = types_containing(
            program,
            (0..program.fns.len()).filter_map(described).collect(),
        );
        for (id, function) in program.fns.iter().enumerate() {
            let mut own = write_sets.own(program, id, &mut callers);
            if function.in_normal_build
                && (is_unverified(id) || function.blocks.is_none() && !function.is_std)
            {
                own.all = Some(id);
            }
            write_sets.writes.push(own);
            (write_sets.reads)
                .push(method(function) == Some(Method::Get) || described(id).is_some());
        }
        for it in &mut write_sets.writes {
            it.types.extend(
                it.fields
                    .intersection(&write_sets.escaped)
                    .map(|it| it.cell),
            );
        }
        let mut todo: Vec<FnId> = (0..program.fns.len()).collect();
        while let Some(callee) = todo.pop() {
            let (writes, reads) = (write_sets.writes[callee].clone(), write_sets.reads[callee]);
            for &caller in &callers[callee] {
                let is_new = reads && !std::mem::replace(&mut write_sets.reads[caller], true);
                if write_sets.writes[caller].add(&writes, Some(callee)) || is_new {
                    todo.push(caller);
                }
            }
        }
        write_sets
    }

    fn own(&mut self, program: &Program, id: FnId, callers: &mut [Vec<FnId>]) -> Writes {
        let function = &program.fns[id];
        let (mut own, mut values) = (Writes::default(), Values::new());
        // A function without an available body may call the closures passed to it.
        let (mut given, mut seen) = (function.args.clone(), BTreeSet::new());
        while let Some(ty) = given.pop().filter(|_| function.blocks.is_none()) {
            let kind = &program.types[ty].kind;
            if let Kind::Closure { body: it, .. } | Kind::FnDef(it) = *kind {
                callers[it].push(id);
            }
            given.extend(inside(kind).into_iter().filter(|&it| seen.insert(it)));
        }
        for block in function.blocks.iter().flatten() {
            for statement in &block.statements {
                if function.in_normal_build
                    && matches!(statement, Statement::Unsupported(_) | Statement::Opaque(_))
                {
                    own.all = Some(id);
                }
                let Statement::Assign(place, value, _) = statement else {
                    continue;
                };
                values.entry(place.local).or_default().push(Some(value));
                if let Rvalue::Ref {
                    place,
                    mutable: true,
                } = value
                {
                    values.entry(place.local).or_default().push(None);
                    self.escaped.extend(field(program, function, place));
                }
            }
            for operand in operands(block) {
                if let Operand::Copy(place) | Operand::Move(place) = operand {
                    self.escaped.extend(field(program, function, place));
                }
            }
            if let Terminator::Call { dest, .. } = &block.terminator {
                values.entry(dest.local).or_default().push(None);
            }
        }
        for block in function.blocks.iter().flatten() {
            let (callee, args) = match &block.terminator {
                Terminator::Drop { glue, .. } => (Some(*glue), &[][..]),
                Terminator::Call {
                    callee,
                    args,
                    to: Some(_),
                    ..
                } => (*callee, &args[..]),
                _ => continue,
            };
            let step =
                callee.map(|it| method(&program.fns[it]).filter(|_| method(function).is_none()));
            match (callee, step) {
                (None, _) | (_, Some(Some(Method::Other))) => own.all = Some(id),
                (Some(callee), Some(Some(Method::Replace | Method::Writes))) => {
                    match origin(program, function, &values, &args[0]) {
                        Some(field) => _ = own.fields.insert(field),
                        None => {
                            if let Kind::Ref { to, .. } =
                                program.types[program.fns[callee].locals[1].0].kind
                            {
                                own.types.insert(to);
                            }
                        }
                    }
                }
                _ => {}
            }
            callee.into_iter().for_each(|it| callers[it].push(id));
        }
        own
    }

    pub fn writes(&self, function: FnId) -> &Writes {
        &self.writes[function]
    }

    /// A foreign object is identified by its address, which changes when its owner is moved.
    pub fn owns_foreign_object(&self, ty: TyId) -> bool {
        self.owners[ty]
    }

    /// Whether the function reads a cell, so its result doesn't depend on its arguments alone.
    pub fn reads(&self, function: FnId) -> bool {
        self.reads[function]
    }
}

/// The contents of all cells at one point of a path, as a chain of changes.
#[derive(Clone, Default)]
pub struct Memory(Option<Rc<Change>>);

#[derive(Clone, Copy, PartialEq)]
pub enum By {
    Call(FnId),
    Pointer,
    /// A write through an untracked reference.
    Write,
    Iteration,
}

enum Change {
    Put {
        ty: TyId,
        cell: Term,
        value: Term,
        time: Term,
        before: Memory,
    },
    Havoc {
        writes: Writes,
        by: By,
        time: Term,
        before: Memory,
    },
    Either(Term, Memory, Memory),
}

impl PartialEq for Memory {
    fn eq(&self, other: &Memory) -> bool {
        self.address() == other.address()
    }
}

impl Memory {
    fn address(&self) -> usize {
        self.0.as_ref().map_or(0, |it| Rc::as_ptr(it) as usize)
    }

    pub fn merge(&mut self, test: Term, other: &Memory) {
        if self != other {
            self.0 = Some(Rc::new(Change::Either(test, self.clone(), other.clone())));
        }
    }

    fn put(&mut self, terms: &mut Terms, ty: TyId, cell: Term, value: Term) {
        let (time, before) = (terms.unknown("time", Sort::Int), self.clone());
        self.0 = Some(Rc::new(Change::Put {
            ty,
            cell,
            value,
            time,
            before,
        }));
    }

    pub fn forget(&mut self, terms: &mut Terms, writes: &Writes, by: By) {
        if *writes != Writes::default() {
            let (writes, time, before) = (
                writes.clone(),
                terms.unknown("time", Sort::Int),
                self.clone(),
            );
            self.0 = Some(Rc::new(Change::Havoc {
                writes,
                by,
                time,
                before,
            }));
        }
    }

    /// The changes after `start`, newest first.
    fn since<'a>(&'a self, start: &Memory) -> Vec<&'a Change> {
        let (mut found, mut todo, mut seen) =
            (vec![], vec![self], BTreeSet::from([0, start.address()]));
        while let Some(memory) = todo.pop() {
            let Some(change) = memory
                .0
                .as_deref()
                .filter(|_| seen.insert(memory.address()))
            else {
                continue;
            };
            found.push(change);
            match change {
                Change::Put { before, .. } | Change::Havoc { before, .. } => todo.push(before),
                Change::Either(_, one, other) => todo.extend([one, other]),
            }
        }
        found
    }
}

/// The cells that the iterations of a loop write.
#[derive(Clone, Default, PartialEq)]
pub struct LoopWrites {
    writes: Writes,
    /// Written cells whose identity doesn't depend on the iteration.
    cells: BTreeSet<(TyId, Term, Sort)>,
}

impl LoopWrites {
    /// `unknowns` is the number of unknowns that existed before the loop.
    pub fn add(&mut self, terms: &Terms, start: &Memory, end: &Memory, unknowns: usize) {
        for change in end.since(start) {
            match *change {
                Change::Put {
                    ty, cell, value, ..
                } if terms.is_older_than(cell, unknowns) => {
                    _ = self.cells.insert((ty, cell, terms.sort(value)))
                }
                Change::Put { ty, .. } => _ = self.writes.types.insert(ty),
                Change::Havoc { ref writes, .. } => _ = self.writes.add(writes, None),
                Change::Either(..) => {}
            }
        }
    }

    pub fn forget_in(&self, terms: &mut Terms, memory: &mut Memory) {
        memory.forget(terms, &self.writes, By::Iteration);
        for &(ty, cell, sort) in &self.cells {
            let value = terms.unknown("written", sort);
            memory.put(terms, ty, cell, value);
        }
    }
}

impl Run<'_> {
    /// Handles the methods of `Cell` and the two marker calls around `old(..)`.
    pub fn cell_operation(
        &mut self,
        state: &mut State,
        callee: FnId,
        args: &[Val],
    ) -> Outcome<Option<Val>> {
        let function = &self.program.fns[callee];
        let result = function.locals[0].0;
        match (function.krate == GHOST, function.item.as_str()) {
            (true, "__now" | "__kept" | "__owned")
                if self.contains_cell(result)
                    || self.reaches(result, &|it| is_foreign(self.program, it)) =>
            {
                return self.unsupported(
                    "saving a value that contains a cell or a foreign object with `old(..)` or `let` (use `cell.get()`)",
                );
            }
            (true, "__then") => state
                .now
                .push(std::mem::replace(&mut state.cells, state.then.clone())),
            (true, "__now") => state.cells = self.read(state.now.pop(), "this use of `old(..)`")?,
            _ => {}
        }
        let step = match method(function) {
            None | Some(Method::Reads | Method::Writes) => return Ok(None),
            Some(Method::Other) => {
                return self.unsupported(format!(
                    "`{}` (use `get`, `set`, `replace`, `take` or `update`)",
                    function.path
                ));
            }
            Some(step) => step,
        };
        let is_get = function.item == "get";
        if self.defining.is_some() || self.is_proof() && !is_get {
            return self.unsupported(
                "this use of a cell (attributes can only call `get`, and specification functions can't use cells)",
            );
        }
        if self.has_invariants(function.args[0]) {
            return self.unsupported("a cell that contains a type with an invariant");
        }
        self.assumptions.push(
            "cells are written by one thread, and not by unsafe code or an allocator, and unsafe code doesn't cast a struct with cells to another one".to_string(),
        );
        let first = self.term(&args[0])?;
        if step == Method::New {
            let sort = self.sort(result)?;
            let cell = self.terms.unknown("cell", sort);
            self.new_cells.insert(cell);
            state.cells.put(&mut self.terms, result, cell, first);
            return Ok(Some(Val::Term(cell)));
        }
        let ty = self.plain(function.locals[1].0);
        let held = self.contents_of(&state.cells, ty, first, &mut HashMap::new())?;
        if self.is_proof() && !self.terms.is_open(held) {
            self.read_from_cells.push((result, held));
        }
        // In a clause the cell may be an unspecified value, such as an item out of range.
        if !self.is_proof() || !self.may_be_uninhabited(result) {
            self.assume_valid(state, result, held);
        }
        if step == Method::Replace {
            let new = self.term(&args[1])?;
            state.cells.put(&mut self.terms, ty, first, new);
        }
        Ok(Some(Val::Term(held)))
    }

    pub fn contains_cell(&self, ty: TyId) -> bool {
        self.remembered(Question::Cell, ty, || {
            self.reaches(ty, &|it| content(self.program, it).is_some())
        })
    }

    /// Rejects a call that may make a reference from a pointer, or from an `UnsafeCell` of a type
    /// outside std, because a later call may write there. Proved functions rely on `trusted` for
    /// pointers.
    pub fn refuse_reference_from_pointer(&self, params: &[TyId], result: TyId) -> Outcome<()> {
        let types = &self.program.types;
        let is_cell = |it: TyId| matches!(&types[it].kind, Kind::Adt(adt) if adt.is_std && adt.path == "core::cell::UnsafeCell" && self.has_data(adt.args[0]));
        let has_cell = |it: TyId| match (&types[it].kind, self.view(it)) {
            (Kind::Adt(adt), View::Fields(_)) if adt.is_std => false,
            _ => self.inner_types(it).into_iter().any(is_cell),
        };
        let is_reference = |it: TyId| matches!(types[it].kind, Kind::Ref { mutable: false, to } if self.has_data(to));
        let written = (params.iter()).filter(|&&it| matches!(self.view(it), View::Borrow(_)));
        let any = |test: &dyn Fn(TyId) -> bool| params.iter().any(|&it| test(it));
        // Without such an argument it leads to a static or to memory of C.
        let has_pointer =
            || any(&|it| self.can_store_pointer(it)) || !any(&|it| self.holds_pointer(it));
        if self.contract_types.is_none()
            && (any(&|it| self.reaches(it, &has_cell)) || self.may_panic() && has_pointer())
            && (written.chain([&result])).any(|&it| self.reaches(it, &is_reference))
        {
            return self
                .unsupported("a call that may make a reference from a pointer or an `UnsafeCell`");
        }
        Ok(())
    }

    fn cell_symbol(&mut self, name: &str, ty: TyId, args: Vec<Term>, result: Sort) -> Term {
        let sorts = args.iter().map(|&it| self.terms.sort(it)).collect();
        let symbol = *self
            .names
            .entry(format!("cell {name} {ty}"))
            .or_insert_with(|| self.terms.symbol(name, sorts, result));
        self.terms.symbols[symbol as usize].is_free = true;
        self.terms.apply(symbol, args)
    }

    /// The state of a foreign object lasts until code that isn't analyzed runs.
    pub fn foreign_state(&mut self, state: &State, id: FnId, args: &[Val]) -> Outcome<Option<Val>> {
        let function = &self.program.fns[id];
        let ty = foreign_type(self.program, function).filter(|_| self.graph.is_trusted(id));
        let Some(ty) = ty else {
            return Ok(None);
        };
        let is_invariant = |it: &Type| matches!(&it.kind, Kind::Adt(adt) if adt.invariants.iter().any(|it| self.stack.contains(it)));
        if self.defining.is_some() || self.program.types.iter().any(is_invariant) {
            return self.unsupported(format!(
                "calling `{}` in a type invariant or a recursive specification function",
                function.path
            ));
        }
        if !function.clauses.is_empty() || !matches!(self.view(function.locals[0].0), View::Bool) {
            return self.unsupported(format!(
                "the signature of `{}` (it has to return `bool` and have no other attribute)",
                function.path
            ));
        }
        self.assumptions.push(format!(
            "the result of {} only changes during calls from this thread to foreign or trusted code other than the allocator",
            function.path
        ));
        let time = self.last_unknown_write(&state.cells, &mut HashMap::new());
        let (name, args) = (
            format!("{}.{id}", function.item),
            vec![time, self.term(&args[0])?],
        );
        Ok(Some(Val::Term(self.cell_symbol(
            &name,
            ty,
            args,
            Sort::Bool,
        ))))
    }

    fn last_unknown_write(&mut self, memory: &Memory, seen: &mut HashMap<usize, Term>) -> Term {
        if let Some(&known) = seen.get(&memory.address()) {
            return known;
        }
        let found = match memory.0.as_deref() {
            None => self.terms.int(0),
            Some(Change::Havoc { writes, time, .. }) if writes.all.is_some() => *time,
            Some(Change::Put { before, .. } | Change::Havoc { before, .. }) => {
                self.last_unknown_write(before, seen)
            }
            Some(Change::Either(test, one, other)) => {
                let (one, other) = (
                    self.last_unknown_write(one, seen),
                    self.last_unknown_write(other, seen),
                );
                self.terms.ite(*test, one, other)
            }
        };
        seen.insert(memory.address(), found);
        found
    }

    fn is_stored_in(&mut self, cell: Term, field: Field) -> Term {
        let place = self.cell_symbol("field_of", field.cell, vec![cell], Sort::Int);
        let number = self.terms.int(field.number.into());
        self.terms.eq(place, number)
    }

    /// Whether the cell may be an item of an array in a cell of type `whole`.
    fn is_nested_in(&mut self, ty: TyId, cell: Term, whole: TyId) -> Term {
        if !is_item(self.program, ty, whole) {
            return FALSE;
        }
        let (place, first) = (
            self.cell_symbol("field_of", ty, vec![cell], Sort::Int),
            self.terms.int(0),
        );
        self.terms.lt(place, first)
    }

    /// A new cell differs from other new cells and from the inputs. Any other unknown may stand for
    /// a value that is written later, through a `&mut` that a callee has kept.
    fn are_distinct(&self, one: Term, other: Term) -> bool {
        let is_new = |it| self.new_cells.contains(&it);
        let new_or_input = |it| is_new(it) || self.terms.is_older_than(it, self.inputs);
        one != other && (is_new(one) && new_or_input(other) || is_new(other) && new_or_input(one))
    }

    fn contents_of(
        &mut self,
        memory: &Memory,
        ty: TyId,
        cell: Term,
        seen: &mut HashMap<usize, Term>,
    ) -> Outcome<Term> {
        if let Some(&known) = seen.get(&memory.address()) {
            return Ok(known);
        }
        let sort = self.sort(self.read(content(self.program, ty), "a cell")?)?;
        let (test, then, otherwise) = match memory.0.as_deref() {
            None => {
                let start = self.terms.int(0);
                return Ok(self.cell_symbol(HELD, ty, vec![start, cell], sort));
            }
            Some(Change::Either(test, one, other)) => {
                (*test, self.contents_of(one, ty, cell, seen)?, other)
            }
            Some(&Change::Put {
                cell: other,
                ref before,
                ..
            }) if self.are_distinct(cell, other) => {
                return self.contents_of(before, ty, cell, seen);
            }
            Some(&Change::Put {
                ty: of,
                cell: other,
                value,
                ref before,
                ..
            }) if of == ty => (self.terms.eq(cell, other), value, before),
            Some(&Change::Put {
                ty: of,
                cell: other,
                time,
                ref before,
                ..
            }) => {
                let (inside, around) = (
                    self.is_nested_in(ty, cell, of),
                    self.is_nested_in(of, other, ty),
                );
                (
                    self.terms.or(inside, around),
                    self.cell_symbol(HELD, ty, vec![time, cell], sort),
                    before,
                )
            }
            Some(Change::Havoc {
                writes,
                time,
                before,
                ..
            }) => {
                let is_hit = writes
                    .types
                    .iter()
                    .any(|&it| it == ty || is_item(self.program, it, ty));
                let mut tests = vec![self.terms.bool(is_hit || writes.all.is_some())];
                tests.extend(
                    writes
                        .types
                        .iter()
                        .map(|&it| self.is_nested_in(ty, cell, it)),
                );
                for &field in &writes.fields {
                    tests.push(if field.cell == ty {
                        self.is_stored_in(cell, field)
                    } else {
                        self.is_nested_in(ty, cell, field.cell)
                    });
                }
                (
                    self.terms.any(&tests),
                    self.cell_symbol(HELD, ty, vec![*time, cell], sort),
                    before,
                )
            }
        };
        let otherwise = if test == TRUE {
            then
        } else {
            self.contents_of(otherwise, ty, cell, seen)?
        };
        let held = self.terms.ite(test, then, otherwise);
        seen.insert(memory.address(), held);
        Ok(held)
    }

    /// Whether the term is part of an unknown value or of a cell's unknown content, not of a value
    /// that the function built.
    fn is_from_input(&self, mut term: Term) -> bool {
        while let Op::Part(..) | Op::At | Op::Slice = self.terms.op(term) {
            term = self.terms.arg(term, 0);
        }
        match self.terms.op(term) {
            Op::Apply(symbol) => self.terms.symbols[symbol as usize].name == HELD,
            op => matches!(op, Op::Unknown(_)),
        }
    }

    /// Records which field the cell is stored in.
    pub fn record_cell_field(
        &mut self,
        state: &State,
        function: &Function,
        place: &Place,
        value: &Val,
    ) -> Outcome<()> {
        let found = field_in(self.program, function, place)
            .filter(|it| !self.graph.write_sets.escaped.contains(&it.0));
        if let (Some((field, owner, part)), &Val::Term(cell)) = (found, value) {
            let lies = self.is_stored_in(cell, field);
            let was_there = self.terms.op(cell) == part
                && self.terms.sort(self.terms.arg(cell, 0)) == self.sort(owner)?
                && self.is_from_input(cell);
            if was_there {
                self.assume(&State::default(), lies);
            } else if self.new_cells.contains(&cell) && !self.is_proof() {
                self.assume(state, lies);
            }
        }
        Ok(())
    }

    /// The end of the error message: the last call or loop iteration that may have changed a cell
    /// that the claim reads.
    pub fn why_unknown(&self, state: &State, claim: Term) -> String {
        for change in state.cells.since(&Memory::default()) {
            let Change::Havoc {
                by,
                time,
                ref writes,
                ..
            } = *change
            else {
                continue;
            };
            let (mut todo, mut seen) = (vec![claim], BTreeSet::new());
            while let Some(it) = todo.pop() {
                todo.extend(
                    self.terms
                        .node(it)
                        .args
                        .iter()
                        .filter(|&&it| it >= time && seen.insert(it)),
                );
            }
            let is_cell = |&it: &Term| matches!(self.terms.op(it), Op::Apply(it) if self.terms.symbols[it as usize].name == HELD);
            let reads_cell = seen.iter().chain([&claim]).any(is_cell);
            let effect = match (reads_cell, writes.all) {
                (false, _) => "change the foreign object",
                (true, Some(_)) => "write any cell",
                (true, None) => "write the cell",
            };
            match by {
                _ if !seen.contains(&time) => {}
                By::Iteration => return format!(", because an earlier iteration may {effect}"),
                By::Pointer => return format!(", because a call through a pointer may {effect}"),
                By::Write => return format!(", because a write through a pointer may {effect}"),
                By::Call(mut by) => {
                    let mut chain = vec![self.program.fns[by].item.as_str()];
                    while let Some(next) = self.graph.write_sets.writes[by]
                        .all
                        .filter(|&it| it != by && reads_cell)
                    {
                        chain.push(&self.program.fns[next].item);
                        by = next;
                    }
                    let chain = chain.join(" > ");
                    return format!(", because an earlier call may {effect} (`{chain}`)");
                }
            }
        }
        String::new()
    }

    /// The contents at entry of the cells in a parameter's fields, for the counterexample.
    pub fn cells_in(
        &mut self,
        name: &str,
        ty: TyId,
        value: Term,
        found: &mut Vec<(String, Term)>,
    ) -> Outcome<()> {
        let ty = self.plain(ty);
        if content(self.program, ty).is_some() {
            found.push((
                format!("{name}.get()"),
                self.contents_of(&Memory::default(), ty, value, &mut HashMap::new())?,
            ));
        } else if let (Kind::Adt(adt), View::Fields(_)) =
            (&self.program.types[ty].kind, self.view(ty))
        {
            for (at, (field, inner)) in adt.variants[0]
                .fields
                .iter()
                .enumerate()
                .filter(|_| adt.has_cell)
            {
                let part = self.terms.part(value, 0, at as u32);
                self.cells_in(&format!("{name}.{field}"), *inner, part, found)?;
            }
        }
        Ok(())
    }
}
