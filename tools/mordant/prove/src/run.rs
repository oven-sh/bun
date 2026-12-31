//! Symbolic execution of bodies, which collects the proof obligations.
use crate::big::Big;
use crate::budget::spend;
use crate::cells::By;
use crate::construct::Construct;
use crate::graph::{Graph, Role, Shape, types_along};
use crate::ir::*;
use crate::obligations::{Fact, Goal, GoalKind, Termination};
use crate::refusal::Failure;
use crate::sorts::{GHOST, Length, Question, View, big};
use crate::term::{FALSE, Sort, TRUE, Term, Terms};
use crate::value::{Selector, State, Val, may_be_unset};
use std::cell::RefCell;
use std::collections::{BTreeMap, HashMap, HashSet};
use std::rc::Rc;
use std::sync::Arc;

pub struct Unsupported {
    pub at: SpanId,
    pub what: Construct,
    /// The functions that were entered to get there, outermost first.
    pub calls: Vec<String>,
}

pub fn too_large(at: SpanId) -> Unsupported {
    let (what, calls) = (Construct::TooManySteps, vec![]);
    Unsupported { at, what, calls }
}

pub type Outcome<T> = Result<T, Unsupported>;

/// A condition under which a clause or a specification evaluates without a panic and terminates.
#[derive(Clone)]
pub struct SideCondition {
    pub claim: Term,
    pub is_measure: bool,
    pub at: SpanId,
}

/// The conditions under which models describe the calls of a function that may panic.
#[derive(Clone, Copy, PartialEq)]
pub enum ModelConditions {
    NoneSoFar,
    Required,
    /// Such a call is one to code that isn't analyzed.
    Avoided,
}

pub struct Run<'a> {
    /// The cells created in this run.
    pub new_cells: HashSet<Term>,
    /// The number of unknowns that exist when the checked function is entered.
    pub inputs: usize,
    /// The values that attributes have read from cells, with their types.
    pub read_from_cells: Vec<(TyId, Term)>,
    pub program: &'a Program,
    pub graph: &'a Graph,
    pub to_verify: &'a [FnId],
    /// Functions that must be verified too.
    pub also_verify: Vec<FnId>,
    pub root: FnId,
    pub terms: Terms,
    pub sorts: HashMap<TyId, Sort>,
    pub borrow_holders: HashMap<TyId, bool>,
    pub names: HashMap<String, u32>,
    /// The values of shared constants, by address.
    pub shared: HashMap<(usize, TyId), Val>,
    pub facts: Vec<Fact>,
    pub goals: Vec<Goal>,
    pub terminations: Vec<Termination>,
    pub candidates: usize,
    pub assumptions: Vec<String>,
    /// Numbers that were built from bytes or split into bytes, with those bytes.
    pub in_bytes: Vec<(Term, Vec<Term>)>,
    pub at: SpanId,
    /// The call stack, innermost last.
    pub stack: Vec<FnId>,
    /// Set inside `without_effects`: the length of the path condition at its start.
    pub pure: Option<usize>,
    pub side_conditions: Vec<SideCondition>,
    /// The cycle of specifications that is being defined.
    pub defining: Option<usize>,
    /// The code must not panic and must terminate. Set if the root has clauses or is a
    /// specification function, and inside `by(..)`.
    pub is_strict: bool,
    /// How many assumptions may follow from the size of memory: lengths of lists and contracts.
    pub memory_facts: usize,
    /// How many iterations were executed to unroll loops, if this run unrolls them.
    pub unrolled: Option<usize>,
    /// Whether a loop was unrolled, or may be in a run that unrolls.
    pub may_unroll_loop: bool,
    pub model_conditions: ModelConditions,
    pub measure: Vec<Term>,
    pub is_measuring: bool,
    /// Set while evaluating the clauses that an example has to satisfy.
    pub needs_example: bool,
    /// The types in the signatures of functions with attributes. Set for a root without attributes.
    pub contract_types: Option<HashSet<TyId>>,
    /// The current call has an untracked `&mut` argument.
    pub passes_address: bool,
    /// The slots that a reference may lead to.
    pub borrowed: HashSet<usize>,
    /// The slots that are ever borrowed at all.
    pub viewed: HashSet<usize>,
    /// How many of the first slots are behind `&mut` parameters of the checked function.
    pub lent: usize,
    /// The slots that were lent to code that isn't analyzed.
    pub kept: HashSet<usize>,
    /// Code that isn't analyzed may have replaced a reference with one to a local.
    pub has_made_reference: bool,
    /// A `Vec` or `Box` may have come out of a cell.
    pub took_buffer: bool,
    /// The unknowns that replace what was behind a reference, with the cause.
    pub stale: HashMap<Term, By>,
    /// The values at entry of those that `ensures` reads.
    pub at_entry: HashMap<Term, Term>,
    /// The callees whose obligations are in `also_verify`.
    pub queued: HashSet<FnId>,
    pub answers: RefCell<HashMap<(Question, TyId), bool>>,
    pub field_counts: RefCell<HashMap<TyId, u64>>,
}

#[derive(Clone, Copy)]
pub struct Frame<'a> {
    pub function: &'a Function,
    pub blocks: &'a [Block],
    pub shape: &'a Shape,
    pub base: usize,
    /// In the root function, the paths to the return are not merged.
    pub is_root: bool,
}

#[derive(Default)]
pub struct Exits {
    pub out: Vec<(BlockId, State)>,
    pub back: Vec<State>,
    pub returned: Vec<State>,
}

/// The clauses at a loop header.
#[derive(Default)]
pub struct LoopClauses {
    pub invariants: Vec<(Term, SpanId)>,
    pub measure: Vec<Term>,
    /// The conditions under which the measure is defined.
    pub side_conditions: Vec<(Term, SpanId)>,
}

pub enum Location {
    At(Val),
    /// An address and the type there.
    Memory(Term, TyId),
    /// Behind a shared reference.
    Seen(Val),
}

impl<'a> Run<'a> {
    pub fn unsupported<T>(&self, what: Construct) -> Outcome<T> {
        let called = self.stack.iter().map(|&it| &self.program.fns[it]);
        Err(Unsupported {
            at: self.at,
            what: match called.rev().take_while(|it| it.is_std).last() {
                Some(written) => Construct::Inside(Box::new(what), written.path.clone()),
                None => what,
            },
            calls: (self.stack.iter().map(|&it| &self.program.fns[it]))
                .filter(|it| it.kind != FnKind::Closure)
                .map(|it| it.path.clone())
                .collect(),
        })
    }

    pub fn read<T>(&self, found: Option<T>, what: Construct) -> Outcome<T> {
        found.map_or_else(|| self.unsupported(what), Ok)
    }

    pub fn term(&self, value: &Val) -> Outcome<Term> {
        if let Val::Term(term) = value {
            Ok(*term)
        } else {
            self.unsupported(Construct::MovedValue)
        }
    }

    pub fn assume(&mut self, state: &State, claim: Term) {
        // A definition applies to all values of the solver's sorts, not only valid ones, so
        // termination is proved without range assumptions.
        let is_defined =
            (self.pure.is_some() || self.is_measuring) && self.graph.role(self.root) == Role::Spec;
        if claim != TRUE
            && !is_defined
            && !self.terms.is_open(claim)
            && !state.path.iter().any(|&it| self.terms.is_open(it))
        {
            self.facts.push(Fact {
                path: state.path.clone(),
                claim,
                candidate: None,
            });
        }
    }

    pub fn goal(
        &mut self,
        state: &State,
        claim: Term,
        kind: GoalKind,
        failure: Failure,
        clause: Option<SpanId>,
    ) {
        let (path, facts) = (state.path.clone(), self.facts.len());
        self.goals.push(Goal {
            path,
            claim,
            facts,
            kind,
            at: self.at,
            clause,
            failure,
        });
    }

    pub fn candidate(&mut self, state: &State, claim: Term, number: usize) {
        let kind = GoalKind::Candidate(number);
        self.goal(state, claim, kind, Failure::Candidate, None);
    }

    pub fn side_condition(&mut self, state: &State, from: usize, claim: Term, is_measure: bool) {
        let path = self.terms.all(&state.path[from..]);
        let claim = self.terms.implies(path, claim);
        self.side_conditions.push(SideCondition {
            claim,
            is_measure,
            at: self.at,
        });
    }

    /// Returns false if no execution continues past the claim.
    pub fn require(
        &mut self,
        state: &mut State,
        claim: Term,
        failure: Failure,
        clause: Option<SpanId>,
    ) -> bool {
        if claim == TRUE || state.holds(claim) {
            return true;
        }
        if let Some(from) = self.pure {
            self.side_condition(state, from, claim, false);
            return state.enter(&mut self.terms, claim);
        }
        let failure = match self.why_unknown(state, claim) {
            Some(cause) => Failure::Because(Box::new(failure), cause),
            None => failure,
        };
        self.goal(state, claim, GoalKind::Required, failure, clause);
        self.assume(state, claim);
        state.known.push(claim);
        claim != FALSE
    }

    /// A condition without which the model doesn't say what happens. A function that may panic
    /// is tried again without the model.
    pub fn require_for_model(
        &mut self,
        state: &mut State,
        claim: Term,
        failure: Failure,
    ) -> Outcome<()> {
        if self.may_panic() && claim != TRUE && !state.holds(claim) {
            if self.model_conditions == ModelConditions::Avoided {
                return self.unsupported(Construct::BeyondModel(failure));
            }
            self.model_conditions = ModelConditions::Required;
        }
        self.require(state, claim, failure, None);
        Ok(())
    }

    /// The condition of an unsafe operation. A function without attributes doesn't have to prove
    /// that the safe functions of std are correct.
    pub fn require_for_unsafe(&mut self, state: &mut State, claim: Term, failure: Failure) {
        if !self.trusts_std() {
            self.require(state, claim, failure, None);
        } else if claim != TRUE && !state.holds(claim) {
            self.assumptions
                .push("the safe functions of std have no undefined behavior".to_string());
            state.enter(&mut self.terms, claim);
        }
    }

    pub fn trusts_std(&self) -> bool {
        let called = self.stack.iter().map(|&it| &self.program.fns[it]);
        let entered = called.rev().take_while(|it| it.is_std).last();
        self.may_panic() && entered.is_some_and(|it| !it.is_unsafe)
    }

    /// Whether a panic is allowed here, as in a function without attributes.
    pub fn may_panic(&self) -> bool {
        !self.is_strict && self.pure.is_none()
    }

    /// A run-time check that panics on failure.
    pub fn pass(&mut self, state: &mut State, test: Term, failure: Failure) -> Outcome<bool> {
        if !self.may_panic() {
            return Ok(self.require(state, test, failure, None));
        }
        self.panic_unless(state, test)?;
        Ok(state.enter(&mut self.terms, test))
    }

    fn panic_unless(&mut self, state: &State, test: Term) -> Outcome<()> {
        let (mut failed, fails) = (state.clone(), self.terms.not(test));
        if failed.enter(&mut self.terms, fails) {
            self.require_all_invariants(&mut failed)?;
        }
        Ok(())
    }

    /// Requires the invariants of all values in the state, because an exit handler or unanalyzed
    /// code can still read them.
    pub fn require_all_invariants(&mut self, state: &mut State) -> Outcome<()> {
        for (ty, value) in state.slots.clone() {
            self.require_invariants_in(state, ty, &value)?;
        }
        Ok(())
    }

    /// Skips borrows, because the target of a borrow has its own slot.
    pub fn require_invariants_in(
        &mut self,
        state: &mut State,
        ty: TyId,
        value: &Val,
    ) -> Outcome<()> {
        let is_plain = !matches!(&self.program.types[self.plain(ty)].kind, Kind::Adt(adt) if !adt.invariants.is_empty());
        match (value, self.view(self.plain(ty))) {
            (Val::Uninit | Val::Borrow(_) | Val::Either(..), _) => {}
            // It only has shared references to values with an invariant.
            _ if self.contract_types.is_some() => {}
            (Val::Untracked, _) if self.has_invariants(ty) => {
                let failure = Failure::TypeInvariant(self.program.types[ty].name.clone());
                self.require(state, FALSE, failure, None);
            }
            (&Val::Term(it), _) if self.has_invariants(ty) && may_be_unset(&self.terms, it) => {
                spend(1_000);
                if let &[test, then, otherwise] = &self.terms.node(it).args[..] {
                    for (test, it) in [(test, then), (self.terms.not(test), otherwise)] {
                        let mut within = state.clone();
                        if within.enter(&mut self.terms, test) {
                            self.require_invariants_in(&mut within, ty, &Val::Term(it))?;
                        }
                    }
                }
            }
            (Val::Parts(parts), View::Fields(types)) if is_plain => {
                for (part, ty) in parts.iter().zip(types) {
                    self.require_invariants_in(state, ty, part)?;
                }
            }
            (Val::Cases(_, cases), View::Enum(adt)) if is_plain => {
                for (parts, variant) in cases.iter().zip(&adt.variants) {
                    for (part, field) in parts.iter().flatten().zip(&variant.fields) {
                        self.require_invariants_in(state, field.1, part)?;
                    }
                }
            }
            _ => self.require_invariants(state, ty, value)?,
        }
        Ok(())
    }

    /// The value may stand for a place that isn't initialized on this path, so this must not end the
    /// path.
    pub fn assume_valid(&mut self, state: &State, ty: TyId, value: Term) {
        let is_empty = |it| matches!(self.view(it), View::Empty);
        if self.is_handle(ty) || self.reaches(ty, &is_empty) && !self.is_inhabited(ty) {
            return;
        }
        if self.reaches(ty, &|it| matches!(self.view(it), View::List { .. })) {
            self.memory_facts += 1;
        }
        let valid = self.valid(ty, value, !self.is_proof(), &mut vec![]);
        self.assume(state, valid);
    }

    pub fn fresh(&mut self, state: &State, name: &str, ty: TyId) -> Outcome<Term> {
        if self.pure.is_some() {
            return self.unsupported(Construct::UnknownInProof);
        }
        let sort = self.sort(ty)?;
        let value = self.terms.unknown(name, sort);
        self.assume_valid(state, ty, value);
        Ok(value)
    }

    pub fn load(&mut self, state: &State, borrow: &Val) -> Outcome<Val> {
        let found = state.load(&mut self.terms, borrow);
        self.read(found, Construct::ReadThroughLost)
    }

    pub fn store(&mut self, state: &mut State, borrow: &Val, new: Val) -> Outcome<()> {
        self.before_write(state, borrow)?;
        let done = state.store(&mut self.terms, borrow, new);
        self.read(done, Construct::WriteThroughLost)
    }

    fn get(&mut self, state: &State, location: &Location) -> Outcome<Val> {
        match location {
            Location::At(borrow) => self.load(state, borrow),
            &Location::Memory(at, ty) => self.read_memory(state, at, ty),
            Location::Seen(value) => Ok(value.clone()),
        }
    }

    pub fn location(
        &mut self,
        state: &mut State,
        frame: Frame,
        place: &Place,
    ) -> Outcome<Location> {
        let mut location = Location::At(Val::borrow(frame.base + place.local));
        let (mut ty, mut case) = (frame.function.locals[place.local].0, 0);
        let mut in_maybe_uninit = false;
        let has_memory = self.contract_types.is_some();
        for step in &place.projections {
            if let Projection::Field(at, inner) = *step
                && self.is_handle(ty)
                && matches!(self.view(ty), View::Fields(_) | View::Enum(_))
                && let Ok(Val::Term(of)) = self.get(state, &location)
            {
                let at = self.field_address(of, ty, std::mem::take(&mut case), at);
                (location, ty) = (Location::Memory(at, inner), inner);
                continue;
            }
            let selector = match *step {
                Projection::Deref => {
                    if matches!(self.program.types[ty].kind, Kind::Ptr { .. })
                        && !frame.is_box_pointer(place.local)
                        && !has_memory
                    {
                        return self.unsupported(Construct::DerefOfRawPointer);
                    }
                    let value = self.get(state, &location)?;
                    (location, ty) = match (&self.program.types[ty].kind, value) {
                        (&Kind::Ref { mutable: false, to }, value) => (Location::Seen(value), to),
                        (&(Kind::Ref { to, .. } | Kind::Ptr { to, .. }), Val::Term(at))
                            if has_memory && self.terms.sort(at) == Sort::Int =>
                        {
                            (Location::Memory(at, to), to)
                        }
                        (
                            &(Kind::Ref { to, .. } | Kind::Ptr { to, .. }),
                            borrow @ (Val::Borrow(_) | Val::Either(..)),
                        ) => (Location::At(borrow), to),
                        _ => return self.unsupported(Construct::DerefOfRawPointer),
                    };
                    continue;
                }
                Projection::Downcast(variant) => {
                    case = variant as u32;
                    continue;
                }
                Projection::Field(1, inner) if self.is_maybe_uninit(ty) => {
                    if !matches!(self.get(state, &location)?, Val::Parts(_)) {
                        return self.unsupported(Construct::ReadOfMaybeUninit);
                    }
                    let View::Fields(held) = self.view(inner) else {
                        return self.unsupported(Construct::UseOfMaybeUninit);
                    };
                    (ty, in_maybe_uninit) = (held[0], true);
                    Selector::Part(0, 0)
                }
                Projection::Field(0, inner)
                    if std::mem::take(&mut in_maybe_uninit) && inner == ty =>
                {
                    continue;
                }
                Projection::Field(at, inner) => {
                    if !matches!(self.view(ty), View::Fields(_) | View::Enum(_)) {
                        return self
                            .unsupported(Construct::FieldOf(self.program.types[ty].name.clone()));
                    }
                    if self.needs_example
                        && self.hides_fields(ty)
                        && let Val::Term(whole) = self.get(state, &location)?
                        && !self.terms.is_built(whole)
                    {
                        let name = self.program.types[ty].name.clone();
                        return self.unsupported(Construct::HiddenFields(name));
                    }
                    ty = inner;
                    Selector::Part(std::mem::take(&mut case), at as u32)
                }
                _ if self.is_handle(ty) => return self.unsupported(Construct::Index),
                _ => {
                    let list = self.get(state, &location)?;
                    let length = self.terms.length(self.term(&list)?);
                    let mut place = |offset: u64, from_end: bool| {
                        let offset = self.terms.int(offset.into());
                        if from_end {
                            self.terms.sub(length, offset)
                        } else {
                            offset
                        }
                    };
                    let (from, to) = match *step {
                        Projection::Subslice { from, to, from_end } => {
                            (place(from, false), Some(place(to, from_end)))
                        }
                        Projection::ConstIndex { offset, from_end } => {
                            (place(offset, from_end), None)
                        }
                        Projection::Index(local) => {
                            (self.term(&state.slots[frame.base + local].1)?, None)
                        }
                        _ => unreachable!(),
                    };
                    let inside = self.inside(from, to, length);
                    self.require_defined(state, inside, Failure::IndexOutOfBounds);
                    let View::List {
                        item: Some(item), ..
                    } = self.view(ty)
                    else {
                        return self.unsupported(Construct::Index);
                    };
                    match to {
                        Some(to) => Selector::Slice(from, to),
                        None => {
                            let found = self.terms.at(self.term(&list)?, from);
                            self.assume_item(state, item, found);
                            ty = item;
                            Selector::At(from)
                        }
                    }
                }
            };
            let next = match &location {
                Location::At(borrow) => borrow
                    .project_borrow(&mut self.terms, selector)
                    .map(Location::At),
                _ => (self.get(state, &location)?)
                    .inner(&mut self.terms, selector)
                    .map(Location::Seen),
            };
            location = self.read(next, Construct::FieldOfMovedValue)?;
        }
        Ok(location)
    }

    /// Skips machine integers, because an axiom of the list sort already gives their range.
    pub fn assume_item(&mut self, state: &State, item: TyId, found: Term) {
        if self.range_of(item).is_none() {
            self.assume_valid(state, item, found);
        }
    }

    pub fn inside(&mut self, from: Term, to: Option<Term>, length: Term) -> Term {
        let zero = self.terms.int(0);
        let low = self.terms.le(zero, from);
        let high = match to {
            Some(to) => {
                let (ordered, within) = (self.terms.le(from, to), self.terms.le(to, length));
                self.terms.and(ordered, within)
            }
            None => self.terms.lt(from, length),
        };
        self.terms.and(low, high)
    }

    pub fn built(&mut self, ty: TyId, variant: usize, parts: Vec<Val>) -> Outcome<Val> {
        let contains_borrow = self.contains_borrow(ty);
        Ok(match self.view(ty) {
            _ if !contains_borrow && self.is_handle(ty) => {
                return self.unsupported(Construct::Value);
            }
            View::Fields(_) if contains_borrow => Val::Parts(Rc::new(parts)),
            View::Enum(adt) if contains_borrow => {
                let mut cases = vec![None; adt.variants.len()];
                cases[variant] = Some(parts);
                Val::Cases(self.terms.int(variant as i128), Rc::new(cases))
            }
            View::Number(None) if parts.len() == 1 => parts[0].clone(),
            view @ (View::Fields(_) | View::Enum(_) | View::List { .. }) => {
                let parts = parts
                    .iter()
                    .map(|it| self.term(it))
                    .collect::<Outcome<_>>()?;
                let sort = self.sort(ty)?;
                match (view, &self.program.types[ty].kind) {
                    (View::List { .. }, Kind::Adt(_)) => {
                        return self.unsupported(Construct::ListFromRawParts);
                    }
                    (View::List { .. }, _) => Val::Term(self.terms.items(sort, parts)),
                    _ => Val::Term(self.terms.build(sort, variant as u32, parts)),
                }
            }
            _ => {
                return self.unsupported(Construct::ValueOf(self.program.types[ty].name.clone()));
            }
        })
    }

    /// The only value of a zero-sized type.
    pub fn zero_sized(&mut self, ty: TyId) -> Outcome<Val> {
        match self.view(ty) {
            View::Fields(parts) => {
                let parts = parts
                    .into_iter()
                    .map(|it| self.zero_sized(it))
                    .collect::<Outcome<_>>()?;
                self.built(ty, 0, parts)
            }
            View::Enum(adt) if adt.variants.len() == 1 && adt.variants[0].fields.is_empty() => {
                self.built(ty, 0, vec![])
            }
            View::Empty => {
                let sort = self.sort(ty)?;
                Ok(Val::Term(self.terms.build(sort, 0, vec![])))
            }
            _ if matches!(self.program.types[ty].kind, Kind::Array(_, 0)) => {
                self.built(ty, 0, vec![])
            }
            _ => self.unsupported(Construct::ConstantOf(self.program.types[ty].name.clone())),
        }
    }

    fn constant(&mut self, constant: &Const, ty: TyId) -> Outcome<Val> {
        let kind = &self.program.types[ty].kind;
        match (constant, kind) {
            (_, &Kind::Pattern(to)) => self.constant(constant, to),
            (&Const::Int(number), Kind::Int { .. } | Kind::Char) => {
                Ok(Val::Term(self.terms.big(big(number))))
            }
            (&Const::FloatBits(bits), Kind::Float { .. }) => {
                Ok(Val::Term(self.terms.big(Big::new(false, bits))))
            }
            (&Const::Bool(value), Kind::Bool) => Ok(Val::Term(self.terms.bool(value))),
            (Const::Shared(inner), _) => {
                let key = (Arc::as_ptr(inner).addr(), ty);
                if !self.shared.contains_key(&key) {
                    let value = self.constant(inner, ty)?;
                    self.shared.insert(key, value);
                }
                Ok(self.shared[&key].clone())
            }
            (Const::Zst, _) | (Const::Fn(_), Kind::FnDef(_)) => self.zero_sized(ty),
            (Const::Ref(inner), &Kind::Ref { mutable: false, to }) => self.constant(inner, to),
            (Const::Bytes(bytes), Kind::Array(..) | Kind::Slice(_) | Kind::Str) => {
                let items = bytes.iter().map(|&it| self.terms.int(it.into())).collect();
                let sort = self.sort(ty)?;
                Ok(Val::Term(self.terms.items(sort, items)))
            }
            (Const::Aggregate { variant, parts }, _) => {
                let types: Vec<TyId> = match kind {
                    Kind::Adt(adt) => adt.variants[*variant]
                        .fields
                        .iter()
                        .map(|it| it.1)
                        .collect(),
                    Kind::Tuple(types)
                    | Kind::Closure {
                        captures: types, ..
                    } => types.clone(),
                    &(Kind::Array(item, _) | Kind::Slice(item)) => vec![item; parts.len()],
                    _ => return self.unsupported(Construct::Constant),
                };
                let parts = parts
                    .iter()
                    .zip(types)
                    .map(|(part, ty)| self.constant(part, ty))
                    .collect::<Outcome<_>>()?;
                self.built(ty, *variant, parts)
            }
            _ => self.unsupported(Construct::ConstantOf(self.program.types[ty].name.clone())),
        }
    }

    pub fn operand(&mut self, state: &mut State, frame: Frame, operand: &Operand) -> Outcome<Val> {
        let place = match operand {
            Operand::Const(constant, ty) => return self.constant(constant, *ty),
            Operand::Copy(place) | Operand::Move(place) => place,
        };
        let location = self.location(state, frame, place)?;
        let is_box = matches!(&self.program.types[place.ty].kind, Kind::Adt(adt) if adt.path == "alloc::boxed::Box");
        if let Location::Memory(..) = location
            && self.contains_borrow(place.ty)
            && self.may_be_written(frame, place)
        {
            self.refuse_inside_invariant(frame, place)?;
        }
        match (operand, &location) {
            // MIR copies a box only to dereference it.
            (Operand::Copy(_), Location::At(borrow)) if is_box => Ok(borrow.clone()),
            (Operand::Copy(_), _) if is_box && self.may_be_written(frame, place) => {
                self.refuse_inside_invariant(frame, place)?;
                Ok(Val::Untracked)
            }
            (Operand::Move(_), Location::At(_)) if is_box && place.projections.is_empty() => Ok(
                std::mem::replace(&mut state.slots[frame.base + place.local].1, Val::Uninit),
            ),
            _ => match self.get(state, &location)? {
                Val::Term(term) => Ok(Val::Term(state.decided(&mut self.terms, term))),
                Val::Uninit if self.program.types[place.ty].size == Some(0) => {
                    self.zero_sized(place.ty)
                }
                Val::Uninit | Val::Untracked => self.unsupported(Construct::LostValue),
                Val::Borrow(_) | Val::Either(..)
                    if self.contract_types.is_some()
                        && matches!(self.program.types[place.ty].kind, Kind::Ptr { .. }) =>
                {
                    self.unsupported(Construct::PointerIntoBox)
                }
                value => Ok(value),
            },
        }
    }

    fn operand_term(
        &mut self,
        state: &mut State,
        frame: Frame,
        operand: &Operand,
    ) -> Outcome<Term> {
        let value = self.operand(state, frame, operand)?;
        self.term(&value)
    }

    fn binary(
        &mut self,
        state: &mut State,
        step: Binary,
        ty: TyId,
        one: Term,
        other: Term,
        result: TyId,
    ) -> Outcome<Val> {
        if let Kind::Float { .. } = self.program.types[ty].kind {
            return self.of_floats(state, step, ty, one, other);
        }
        let is_flag = self.terms.sort(one) == Sort::Bool;
        if !is_flag {
            self.width(ty)?;
        }
        let (zero, unit) = (self.terms.int(0), self.terms.int(1));
        let mut number = |it| {
            if is_flag {
                self.terms.ite(it, unit, zero)
            } else {
                it
            }
        };
        let (a, b) = (number(one), number(other));
        Ok(Val::Term(match step {
            Binary::Arithmetic(step, overflow) => {
                let (value, outside) = self.arithmetic(step, ty, one, other)?;
                match overflow {
                    Overflow::Wraps => value,
                    Overflow::Checked => {
                        return self.built(result, 0, vec![Val::Term(value), Val::Term(outside)]);
                    }
                    Overflow::Undefined => {
                        let fits = self.terms.not(outside);
                        self.require_for_unsafe(state, fits, Failure::UncheckedOverflow);
                        state.decided(&mut self.terms, value)
                    }
                }
            }
            Binary::Div | Binary::Rem => {
                let width = self.width(ty)?;
                let is_zero = self.terms.eq(other, zero);
                let not_zero = self.terms.not(is_zero);
                self.require_for_unsafe(state, not_zero, Failure::DivisionByZero);
                let quotient = self.division(Binary::Div, width.1, one, other);
                if width.1 {
                    let fits = self.fits(width, quotient);
                    self.require_for_unsafe(state, fits, Failure::DivisionOverflow);
                }
                self.division(step, width.1, one, other)
            }
            Binary::Shl { unchecked } | Binary::Shr { unchecked } => {
                let width = self.width(ty)?;
                if unchecked {
                    let fits = self
                        .terms
                        .within(Big::ZERO, other, i128::from(width.0 - 1).into());
                    self.require_for_unsafe(state, fits, Failure::UncheckedShiftOverflow);
                }
                self.shift(matches!(step, Binary::Shl { .. }), width, one, other)
            }
            Binary::BitAnd | Binary::BitOr | Binary::BitXor => {
                self.bitwise(step, ty, one, other)?
            }
            Binary::Eq => self.terms.eq(one, other),
            Binary::Ne => {
                let same = self.terms.eq(one, other);
                self.terms.not(same)
            }
            Binary::Lt => self.terms.lt(a, b),
            Binary::Le => self.terms.le(a, b),
            Binary::Gt => self.terms.lt(b, a),
            Binary::Ge => self.terms.le(b, a),
            Binary::Cmp => {
                let sort = self.sort(result)?;
                let [less, equal, greater] =
                    [0, 1, 2].map(|case| self.terms.build(sort, case, vec![]));
                let (is_less, is_equal) = (self.terms.lt(a, b), self.terms.eq(a, b));
                let rest = self.terms.ite(is_equal, equal, greater);
                self.terms.ite(is_less, less, rest)
            }
        }))
    }

    fn cast(
        &mut self,
        state: &mut State,
        cast: Cast,
        value: Val,
        from: TyId,
        to: TyId,
    ) -> Outcome<Val> {
        if let (Cast::Transmute, &Val::Term(value)) = (cast, &value)
            && let Some(found) = self.transmuted(state, value, from, to)?
        {
            return Ok(found);
        }
        let kinds = (&self.program.types[from].kind, &self.program.types[to].kind);
        match (cast, kinds) {
            (Cast::IntToInt, (Kind::Bool, _)) => {
                let (unit, zero) = (self.terms.int(1), self.terms.int(0));
                Ok(Val::Term(self.terms.ite(self.term(&value)?, unit, zero)))
            }
            (Cast::IntToInt, _)
            | (Cast::Transmute, (Kind::Int { .. } | Kind::Char, Kind::Int { .. })) => {
                let ((least, most), (low, high)) = (
                    self.read(self.range_of(from), Construct::Cast)?,
                    self.read(self.range_of(to), Construct::Cast)?,
                );
                let (value, width) = (self.term(&value)?, self.width(to)?);
                Ok(Val::Term(if low <= least && most <= high {
                    value
                } else {
                    self.wrapped(width, value)
                }))
            }
            (Cast::Unsize, (&Kind::Ref { to: array, .. }, &Kind::Ref { to: slice, .. }))
                if matches!(
                    (
                        &self.program.types[array].kind,
                        &self.program.types[slice].kind
                    ),
                    (Kind::Array(..), Kind::Slice(_))
                ) =>
            {
                Ok(value)
            }
            (Cast::Subtype, _) if from == to => Ok(value),
            (Cast::WithFloat, _) => self.any_float(state, to),
            _ => self.unsupported(Construct::CastBetween(
                self.program.types[from].name.clone(),
                self.program.types[to].name.clone(),
            )),
        }
    }

    pub fn rvalue(
        &mut self,
        state: &mut State,
        frame: Frame,
        rvalue: &Rvalue,
        result: TyId,
    ) -> Outcome<Val> {
        match rvalue {
            Rvalue::Use(operand) => self.operand(state, frame, operand),
            Rvalue::Ref {
                place,
                mutable: true,
            } if (types_along(self.program, frame.function, place).split_last())
                .is_some_and(|it| it.1.iter().any(|&it| self.is_never_dropped(it))) =>
            {
                self.unsupported(Construct::InvariantInManuallyDrop)
            }
            Rvalue::Ref {
                place,
                mutable: true,
            } => match self.location(state, frame, place)? {
                Location::At(borrow) => Ok(borrow),
                Location::Memory(at, _) => {
                    self.refuse_inside_invariant(frame, place)?;
                    Ok(Val::Term(at))
                }
                _ => self.unsupported(Construct::BorrowThroughSharedOrLost),
            },
            Rvalue::Ref { place, .. } | Rvalue::SliceAddress(place) => {
                let location = self.location(state, frame, place)?;
                let is_owned = match location {
                    Location::Memory(..) => !place
                        .projections
                        .iter()
                        .any(|it| matches!(it, Projection::Deref)),
                    _ => matches!(location, Location::At(_)),
                };
                match self.get(state, &location)? {
                    _ if is_owned && self.graph.write_sets.owns_foreign_object(place.ty) => {
                        self.fresh(state, "object", place.ty).map(Val::Term)
                    }
                    Val::Uninit if self.program.types[place.ty].size == Some(0) => {
                        self.zero_sized(place.ty)
                    }
                    value => {
                        self.record_cell_field(state, frame.function, place, &value)?;
                        Ok(value)
                    }
                }
            }
            Rvalue::BoxDeref(place) if self.is_handle(place.ty) => self.unsupported(Construct::Box),
            Rvalue::BoxDeref(place) if !matches!(self.view(place.ty), View::Transparent(_)) => {
                self.unsupported(Construct::BoxWithAllocator)
            }
            Rvalue::BoxDeref(place) => {
                let location = self.location(state, frame, place)?;
                let borrow = match (self.get(state, &location)?, location) {
                    (borrow @ (Val::Borrow(_) | Val::Either(..)), _)
                    | (Val::Term(_), Location::At(borrow)) => borrow,
                    (Val::Parts(_), Location::At(borrow))
                        if self.is_maybe_uninit(self.plain(place.ty)) =>
                    {
                        borrow
                    }
                    _ => return self.unsupported(Construct::AccessToBox),
                };
                if let Val::Term(held) = self.load(state, &borrow)? {
                    self.assume_valid(state, place.ty, held);
                }
                Ok(borrow)
            }
            Rvalue::Binary(step, one, other) => {
                let (a, b) = (
                    self.operand_term(state, frame, one)?,
                    self.operand_term(state, frame, other)?,
                );
                self.binary(state, *step, type_of(one), a, b, result)
            }
            Rvalue::Not(operand) => {
                let value = self.operand_term(state, frame, operand)?;
                if self.terms.sort(value) == Sort::Bool {
                    return Ok(Val::Term(self.terms.not(value)));
                }
                let (least, most) = self.read(self.range_of(result), Construct::Not)?;
                let all = self.terms.big(if least.is_negative() {
                    (-1).into()
                } else {
                    most
                });
                Ok(Val::Term(self.terms.sub(all, value)))
            }
            Rvalue::Neg(_) if matches!(self.program.types[result].kind, Kind::Float { .. }) => {
                self.any_float(state, result)
            }
            Rvalue::Neg(operand) => {
                let (value, width) = (
                    self.operand_term(state, frame, operand)?,
                    self.width(result)?,
                );
                let negated = self.terms.neg(value);
                Ok(Val::Term(self.wrapped(width, negated)))
            }
            Rvalue::Length(operand) => {
                let list = match self.operand(state, frame, operand)? {
                    Val::Term(list) => list,
                    borrow => {
                        let list = self.load(state, &borrow)?;
                        self.term(&list)?
                    }
                };
                let (Kind::Ref { to, .. } | Kind::Ptr { to, .. }) =
                    self.program.types[type_of(operand)].kind
                else {
                    return self.unsupported(Construct::LengthOfValue);
                };
                if !matches!(
                    (&self.program.types[to].kind, self.terms.sort(list)),
                    (Kind::Slice(_) | Kind::Str, Sort::List(_))
                ) {
                    return self.unsupported(Construct::PointerMetadata);
                }
                Ok(Val::Term(self.known_length(state, list)))
            }
            Rvalue::Cast(cast, operand, to) => {
                let value = self.operand(state, frame, operand)?;
                self.record_length(state, &value, type_of(operand));
                if *cast == Cast::Unsize
                    && self.may_panic()
                    && matches!(self.view(self.plain(*to)), View::Opaque)
                    && !self.contains_borrow(type_of(operand))
                {
                    self.refuse_escaping_code(type_of(operand))?;
                    self.require_invariants(state, type_of(operand), &value)?;
                    return Ok(Val::Term(self.fresh(state, "object", *to)?));
                }
                self.cast(state, *cast, value, type_of(operand), *to)
            }
            Rvalue::Discriminant(place) => {
                let location = self.location(state, frame, place)?;
                match (self.get(state, &location)?, self.view(place.ty)) {
                    (Val::Term(_), View::Enum(adt)) if self.is_handle(place.ty) => {
                        let found = self.fresh(state, "discriminant", place.ty)?;
                        Ok(Val::Term(self.assume_discriminant(state, adt, found)))
                    }
                    (Val::Term(value), View::Enum(_)) => {
                        let value = state.decided(&mut self.terms, value);
                        Ok(Val::Term(self.terms.discriminant(value)))
                    }
                    (Val::Cases(tag, _), View::Enum(adt)) => {
                        let mut found = self.terms.big(big(adt.variants[0].discriminant));
                        for (case, variant) in adt.variants.iter().enumerate().skip(1) {
                            let (case, number) = (
                                self.terms.int(case as i128),
                                self.terms.big(big(variant.discriminant)),
                            );
                            let is = self.terms.eq(tag, case);
                            found = self.terms.ite(is, number, found);
                        }
                        Ok(Val::Term(found))
                    }
                    (_, View::Empty) => Ok(Val::Term(self.terms.int(0))),
                    _ => self.unsupported(Construct::VariantOfValue),
                }
            }
            Rvalue::Aggregate { ty, variant, parts } => {
                if self.contains_clauses(*ty) && !self.drops_only_memory(*ty) {
                    return self.unsupported(Construct::AttributeInClosure);
                }
                let values = parts
                    .iter()
                    .map(|it| self.operand(state, frame, it))
                    .collect::<Outcome<Vec<Val>>>()?;
                if self.is_never_dropped(*ty) && !self.is_in_clause() {
                    self.require_invariants_in(state, type_of(&parts[0]), &values[0])?;
                }
                if self.is_handle(*ty) && !self.contains_borrow(*ty) && self.may_panic() {
                    return Ok(Val::Term(self.arbitrary(state, *ty)?));
                }
                self.built(*ty, *variant, values)
            }
            Rvalue::Repeat(..) if self.is_handle(result) => self.unsupported(Construct::Array),
            Rvalue::Repeat(operand, count) => {
                let (item, sort) = (
                    self.operand_term(state, frame, operand)?,
                    self.sort(result)?,
                );
                let count = self.terms.int((*count).into());
                Ok(Val::Term(self.terms.repeat(sort, item, count)))
            }
            Rvalue::Address(_) => self.unsupported(Construct::RawPointer),
        }
    }

    /// Whether it is a closure that contains clauses, which can make it capture more than in a
    /// normal build.
    fn contains_clauses(&self, ty: TyId) -> bool {
        let Kind::Closure { body, .. } = self.program.types[ty].kind else {
            return false;
        };
        let is_clause = |it: TyId| match self.program.types[it].kind {
            Kind::Closure { body, .. } => !self.program.fns[body].in_normal_build,
            _ => false,
        };
        let (function, other) = (&self.program.fns[body], |it: TyId| it != ty);
        let mut locals = function
            .locals
            .iter()
            .map(|it| it.0)
            .filter(|&it| other(it));
        function.in_normal_build && locals.any(|it| is_clause(it) || self.contains_clauses(it))
    }

    pub fn assign(
        &mut self,
        state: &mut State,
        frame: Frame,
        place: &Place,
        value: Val,
    ) -> Outcome<()> {
        match self.allows_unsupported() {
            true => self.assign_or_forget(state, frame, place, value),
            false => self.write(state, frame, place, value),
        }
    }

    pub fn write(
        &mut self,
        state: &mut State,
        frame: Frame,
        place: &Place,
        value: Val,
    ) -> Outcome<()> {
        if let (&Val::Term(it), true) = (&value, self.contract_types.is_some())
            && !matches!(self.program.types[place.ty].kind, Kind::Ptr { .. })
            && self.terms.sort(it) != self.sort(place.ty)?
        {
            return self.unsupported(Construct::ConversionOfUntracked);
        }
        match self.location(state, frame, place)? {
            Location::At(borrow) => self.store(state, &borrow, value),
            _ => self.unsupported(Construct::WriteThroughSharedOrLost),
        }
    }

    pub fn here(&mut self, frame: Frame, at: SpanId) {
        if frame.function.is_local {
            self.at = at;
        }
    }

    pub fn statements(
        &mut self,
        state: &mut State,
        frame: Frame<'a>,
        block: BlockId,
        head: Option<&mut LoopClauses>,
    ) -> Outcome<()> {
        self.statements_in(
            state,
            frame,
            block,
            0..frame.blocks[block].statements.len(),
            head,
        )
    }

    pub fn statements_in(
        &mut self,
        state: &mut State,
        frame: Frame<'a>,
        block: BlockId,
        range: std::ops::Range<usize>,
        mut head: Option<&mut LoopClauses>,
    ) -> Outcome<()> {
        for statement in &frame.blocks[block].statements[range] {
            match statement {
                _ if self.allows_unsupported() => {
                    self.statement_or_forget(state, frame, statement)?
                }
                Statement::Assume(_) if self.may_be_undefined() && !self.trusts_std() => {}
                Statement::Opaque(it) => {
                    self.here(frame, it.at);
                    return self.unsupported(it.what.clone());
                }
                Statement::Assign(place, rvalue, at) => {
                    self.here(frame, *at);
                    let value = self.rvalue(state, frame, rvalue, place.ty)?;
                    self.assign(state, frame, place, value)?;
                }
                Statement::Assume(test) => {
                    let test = self.operand_term(state, frame, test)?;
                    self.require_for_unsafe(state, test, Failure::Assumption);
                }
                Statement::Clause(clause, closure) => {
                    let value = self.operand(state, frame, closure)?;
                    self.clause_statement(
                        state,
                        clause,
                        value,
                        type_of(closure),
                        block == 0,
                        head.as_deref_mut(),
                    )?;
                }
                Statement::Unsupported(what) => return self.unsupported(what.clone()),
            }
        }
        Ok(())
    }

    fn switch(
        &mut self,
        mut state: State,
        frame: Frame,
        on: &Operand,
        cases: &[(u128, BlockId)],
        otherwise: BlockId,
    ) -> Outcome<Vec<(BlockId, State)>> {
        let value = self.argument(&mut state, frame, on)?;
        let value = self.term(&value)?;
        let (mut next, mut tests) = (vec![], vec![]);
        for &(bits, to) in cases {
            let test = match self.terms.sort(value) {
                Sort::Bool => self.terms.eq(value, self.terms.bool(bits != 0)),
                _ => {
                    let (number, width) = (
                        self.terms.big(Big::new(false, bits)),
                        self.width(type_of(on))?,
                    );
                    let number = self.wrapped(width, number);
                    self.terms.eq(value, number)
                }
            };
            tests.push(self.terms.not(test));
            let mut branch = state.clone();
            if branch.enter(&mut self.terms, test) {
                next.push((to, branch));
            }
        }
        let rest = self.terms.only_case(value, &tests);
        if state.enter(&mut self.terms, rest) {
            next.push((otherwise, state));
        }
        Ok(next)
    }

    pub fn terminator(
        &mut self,
        mut state: State,
        frame: Frame<'a>,
        block: BlockId,
        exits: &mut Exits,
    ) -> Outcome<Vec<(BlockId, State)>> {
        spend(10_000);
        if self.facts.len() + 10 * self.goals.len() > 100_000 {
            return self.unsupported(Construct::TooManyPaths);
        }
        match &frame.blocks[block].terminator {
            Terminator::Unreachable | Terminator::Abort if self.may_be_undefined() => Ok(vec![]),
            Terminator::Drop { place, glue, to }
                if self.allows_unsupported() && !self.drops_only_memory(place.ty) =>
            {
                self.unknown(&mut state, vec![], None, By::Call(*glue))?;
                Ok(vec![(*to, state)])
            }
            Terminator::Goto(to) => Ok(vec![(*to, state)]),
            Terminator::Switch {
                on,
                cases,
                otherwise,
            } => self.switch(state, frame, on, cases, *otherwise),
            Terminator::Return => {
                exits.returned.push(state);
                Ok(vec![])
            }
            Terminator::Unreachable => {
                self.require_for_unsafe(&mut state, FALSE, Failure::Unreachable);
                Ok(vec![])
            }
            Terminator::Abort => self.unsupported(Construct::Abort),
            Terminator::Drop { place, to, .. } if self.drops_only_memory(place.ty) => {
                if self.may_be_viewed(place.ty) {
                    self.forget_references_into(&mut state, Some(place.ty))?;
                }
                Ok(vec![(*to, state)])
            }
            Terminator::Drop { place, to, .. }
                if (1..=frame.function.params).contains(&place.local)
                    && self.only_drops_remain(frame, *to) =>
            {
                Ok(vec![(*to, state)])
            }
            Terminator::Drop { place, glue, to } => {
                let Location::At(borrow) = self.location(&mut state, frame, place)? else {
                    return self.unsupported(Construct::DropBehindShared);
                };
                let after = self.dropped(state, borrow, place.ty, *glue)?;
                Ok(after.map(|it| (*to, it)).into_iter().collect())
            }
            Terminator::Assert {
                test,
                expected,
                check,
                to,
                at,
            } => {
                self.here(frame, *at);
                let test = self.argument(&mut state, frame, test)?;
                let test = self.terms.eq(self.term(&test)?, self.terms.bool(*expected));
                let goes_on = match check {
                    // It depends on the profile whether this panics or continues with the wrapped
                    // value.
                    Check::Overflow if self.may_panic() => {
                        self.panic_unless(&state, test)?;
                        true
                    }
                    Check::Overflow => self.require(&mut state, test, Failure::Overflow, None),
                    Check::Quotient => self.pass(&mut state, test, Failure::Overflow)?,
                    Check::Bounds => self.pass(&mut state, test, Failure::IndexOutOfBounds)?,
                    Check::Divisor => self.pass(&mut state, test, Failure::DivisionByZero)?,
                    Check::Other => self.pass(&mut state, test, Failure::Panic)?,
                };
                Ok(if goes_on { vec![(*to, state)] } else { vec![] })
            }
            Terminator::Call {
                callee,
                args,
                tupled,
                dest,
                to,
                at,
            } => {
                self.here(frame, *at);
                let Some(callee) = *callee else {
                    let result = self.call_pointer(&mut state, frame, args, dest.ty)?;
                    self.assign(&mut state, frame, dest, result)?;
                    return Ok(to.map(|to| (to, state)).into_iter().collect());
                };
                let function = &self.program.fns[callee];
                if to.is_none()
                    && function.is_std
                    && function.path == "core::hint::unreachable_unchecked"
                {
                    self.require_for_unsafe(&mut state, FALSE, Failure::Unreachable);
                    return Ok(vec![]);
                }
                let panics = [
                    "core::panicking::",
                    "core::option::unwrap_failed",
                    "core::option::expect_failed",
                    "core::result::unwrap_failed",
                    "core::slice::index::slice_index_fail",
                    "core::str::slice_error_fail",
                ];
                // Where panics aren't allowed, a diverging call must be unreachable, and so must
                // the formatting of its panic message.
                let is_required = (to.is_none() || function.path.starts_with("core::fmt::"))
                    && function.blocks.is_none()
                    && !self.may_panic();
                if function.is_std
                    && (is_required
                        || to.is_none() && panics.iter().any(|it| function.path.starts_with(it)))
                {
                    self.pass(
                        &mut state,
                        FALSE,
                        if self.is_proof() {
                            Failure::Assertion
                        } else {
                            Failure::Panic
                        },
                    )?;
                    return Ok(vec![]);
                }
                if !function.in_normal_build && function.krate != GHOST && !self.is_in_clause() {
                    return self.unsupported(Construct::ProofInOrdinaryCode);
                }
                let mut values = args
                    .iter()
                    .map(|it| self.argument(&mut state, frame, it))
                    .collect::<Outcome<Vec<Val>>>()?;
                if *tupled && values.len() != 2
                    || *tupled
                        && matches!(values[1], Val::Term(_))
                        && self.is_handle(type_of(&args[1]))
                {
                    return self.unsupported(Construct::ClosureCall);
                }
                if *tupled {
                    let (tuple, View::Fields(parts)) =
                        (values.remove(1), self.view(type_of(&args[1])))
                    else {
                        return self.unsupported(Construct::ClosureCall);
                    };
                    for at in 0..parts.len() {
                        let part = tuple.inner(&mut self.terms, Selector::Part(0, at as u32));
                        values.push(self.read(part, Construct::ClosureCall)?);
                    }
                }
                let Some((mut state, result)) = self.call(state, callee, values)? else {
                    return Ok(vec![]);
                };
                self.here(frame, *at);
                if to.is_none() && self.may_panic() {
                    self.pass(&mut state, FALSE, Failure::Panic)?;
                    return Ok(vec![]);
                }
                self.assign(&mut state, frame, dest, result)?;
                Ok(vec![(self.read(*to, Construct::DivergingCall)?, state)])
            }
        }
    }

    /// Executes from the terminator of `first` until each path returns, or leaves or repeats the
    /// loop whose header is `within`.
    pub fn region(
        &mut self,
        state: State,
        frame: Frame<'a>,
        first: BlockId,
        within: Option<BlockId>,
    ) -> Outcome<Exits> {
        let mut exits = Exits::default();
        let mut waiting: BTreeMap<(usize, BlockId), Vec<State>> = BTreeMap::new();
        let mut next = self.terminator(state, frame, first, &mut exits)?;
        loop {
            for (to, state) in next.drain(..) {
                match within {
                    Some(head) if head == to => exits.back.push(state),
                    Some(head) if !frame.shape.loops[&head][to] => exits.out.push((to, state)),
                    _ => waiting
                        .entry((frame.shape.order[to], to))
                        .or_default()
                        .push(state),
                }
            }
            let Some(((_, block), mut states)) = waiting.pop_first() else {
                return Ok(exits);
            };
            if !(frame.is_root && frame.shape.tail[block]) || states.len() > 128 {
                states = State::merged(&mut self.terms, states).into_iter().collect();
            }
            for mut state in states {
                if frame.shape.loops.contains_key(&block) {
                    next.extend(self.repeat(state, frame, block)?);
                } else {
                    self.statements(&mut state, frame, block, None)?;
                    next.extend(self.terminator(state, frame, block, &mut exits)?);
                }
            }
        }
    }

    pub fn frame(&mut self, state: &mut State, id: FnId, args: Vec<Val>) -> Outcome<Frame<'a>> {
        let function = &self.program.fns[id];
        let Some(blocks) = &function.blocks else {
            return self.unsupported(Construct::CallWithoutBody(function.path.clone()));
        };
        let shape = self.read(self.graph.shape(id), Construct::LoopWithEntries)?;
        if args.len() != function.params {
            return self.unsupported(Construct::CallOf(function.path.clone()));
        }
        let is_shared = |it: TyId| match (self.view(it), &self.program.types[it].kind) {
            (View::Borrow(to), _)
            | (
                View::Transparent(to)
                | View::List {
                    item: Some(to),
                    length: Length::InMemory,
                },
                Kind::Adt(_),
            ) => self.program.types[to].is_pinned && self.has_data(to),
            _ => false,
        };
        let is_shared = |it| self.remembered(Question::Pinned, it, || self.reaches(it, &is_shared));
        if self.contract_types.is_none() && function.locals.iter().any(|it| is_shared(it.0)) {
            return self.unsupported(Construct::BorrowOfPinned);
        }
        let base = state.slots.len();
        if self.pure.is_none() {
            let borrowed = shape.borrowed.iter().enumerate().filter(|it| *it.1);
            self.borrowed.extend(borrowed.map(|it| base + it.0));
            let viewed = shape.viewed.iter().enumerate().filter(|it| *it.1);
            self.viewed.extend(viewed.map(|it| base + it.0));
        }
        state
            .slots
            .extend(function.locals.iter().map(|it| (it.0, Val::Uninit)));
        for (slot, arg) in state.slots[base + 1..].iter_mut().zip(args) {
            slot.1 = arg;
        }
        Ok(Frame {
            function,
            blocks,
            shape,
            base,
            is_root: false,
        })
    }

    /// The state and the result at each return.
    pub fn body(&mut self, mut state: State, frame: Frame<'a>) -> Outcome<Vec<(State, Val)>> {
        if frame.shape.loops.contains_key(&0) {
            return self.unsupported(Construct::LoopAtEntry);
        }
        if frame.is_root {
            self.inputs = self.terms.unknowns.len();
        }
        self.statements(&mut state, frame, 0, None)?;
        let mut returned = self.region(state, frame, 0, None)?.returned;
        returned
            .iter_mut()
            .for_each(|it| it.slots.truncate(frame.base + 1));
        self.kept.retain(|&it| it < frame.base);
        if !frame.is_root {
            returned = State::merged(&mut self.terms, returned)
                .into_iter()
                .collect();
        }
        let mut results = vec![];
        for mut state in returned {
            if state.slots.iter().any(|it| it.1.borrows_from(frame.base)) {
                return self.unsupported(Construct::DanglingReference);
            }
            let (ty, value) = state.slots.pop().unwrap();
            results.push((
                state,
                if value == Val::Uninit {
                    self.zero_sized(ty)?
                } else {
                    value
                },
            ));
        }
        Ok(results)
    }

    pub fn inline_call(
        &mut self,
        mut state: State,
        id: FnId,
        args: Vec<Val>,
    ) -> Outcome<Option<(State, Val)>> {
        if self.stack.contains(&id) {
            return self.unsupported(Construct::RecursionIn(self.program.fns[id].path.clone()));
        }
        let function = &self.program.fns[id];
        if function.is_std && function.path.starts_with("core::unicode::") {
            return self.unsupported(Construct::UnicodeTables);
        }
        let frame = self.frame(&mut state, id, args)?;
        self.stack.push(id);
        let result = self.body(state, frame)?.pop();
        self.stack.pop();
        Ok(result)
    }
}

pub fn type_of(operand: &Operand) -> TyId {
    match operand {
        Operand::Copy(place) | Operand::Move(place) => place.ty,
        Operand::Const(_, ty) => *ty,
    }
}
