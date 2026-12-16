//! What the tests on the way to a call say about one place: its variant, length or value.

use std::collections::BTreeMap;

use crate::flow::{Graph, Origin, Origins};
use crate::ir::*;
use crate::{FastMap, World};

const OPTION: &str = "core::option::Option";
const RESULT: &str = "core::result::Result";
const MAX_CALLEE_BLOCKS: usize = 40;
const MAX_DEPTH: u32 = 2;
const MAX_PLACES: usize = 16;

#[derive(Clone, Copy, PartialEq)]
struct Known {
    variants: u128,
    lo: i128,
    hi: i128,
}

impl Known {
    const ANY: Known = Known::range(i128::MIN, i128::MAX);
    const NOTHING: Known = Known::variants(0);
    const EMPTY: Known = Known::range(0, 0);
    const FILLED: Known = Known::range(1, i128::MAX);

    const fn range(lo: i128, hi: i128) -> Known {
        let variants = u128::MAX;
        Known { variants, lo, hi }
    }

    const fn variants(variants: u128) -> Known {
        let (lo, hi) = (i128::MIN, i128::MAX);
        Known { variants, lo, hi }
    }

    fn and(self, other: Known) -> Known {
        let (lo, hi) = (self.lo.max(other.lo), self.hi.min(other.hi));
        let variants = self.variants & other.variants;
        match variants == 0 || lo > hi {
            true => Known::NOTHING,
            false => Known { variants, lo, hi },
        }
    }

    fn or(self, other: Known) -> Known {
        match (self, other) {
            (Known::NOTHING, it) | (it, Known::NOTHING) => it,
            _ => Known {
                variants: self.variants | other.variants,
                lo: self.lo.min(other.lo),
                hi: self.hi.max(other.hi),
            },
        }
    }
}

/// What holds of the place if a `bool`, `Option`, `Result` or discriminant is 0, and if it is 1.
#[derive(Clone, Copy)]
struct When {
    known: [Known; 2],
    at: Span,
    /// The test that came before it.
    after: Option<Span>,
}

impl When {
    fn forget(&mut self, now: Known) {
        let possible = self.known.iter_mut().filter(|it| **it != Known::NOTHING);
        possible.for_each(|it| *it = now);
    }
}

#[derive(Clone)]
struct State {
    now: Known,
    test: Option<Span>,
    when: BTreeMap<Local, When>,
    /// Hold the discriminant, length or value that the place has now.
    current: Vec<Local>,
    /// The pointers and indexes that lead to it now.
    ways: Vec<Local>,
    /// The place may not be what it was at the start.
    is_changed: bool,
}

impl State {
    fn forget(&mut self, now: Known) {
        self.when.values_mut().for_each(|it| it.forget(now));
        (self.now, self.test, self.is_changed) = (now, None, true);
        self.current.clear();
        self.ways.clear();
    }

    /// Whether it changed.
    fn join(&mut self, other: &State) -> bool {
        let size = |it: &State| (it.now, it.when.len(), it.current.len(), it.ways.len());
        let before = size(self);
        let mut changed = other.is_changed && !self.is_changed;
        self.is_changed |= other.is_changed;
        self.now = self.now.or(other.now);
        self.test = self.test.or(other.test);
        self.current.retain(|it| other.current.contains(it));
        self.ways.retain(|it| other.ways.contains(it));
        self.when.retain(|local, it| {
            other.when.get(local).is_some_and(|other| {
                let known = [0, 1].map(|n| it.known[n].or(other.known[n]));
                changed |= std::mem::replace(&mut it.known, known) != known;
                it.after = it.after.or(other.after);
                true
            })
        });
        changed || before != size(self)
    }
}

struct Subject {
    place: Place,
    /// Code can change it without a `&mut` that comes from the place.
    is_shared: bool,
    depth: u32,
}

pub struct Flow<'a> {
    world: &'a World,
    pub body: &'a Body,
    origins: Origins<'a>,
    graph: Graph,
    borrowed: Vec<bool>,
    /// The conditions that are constants.
    pub conditions: Vec<Span>,
    /// The last place in the order of the blocks from which a local can still be read.
    read_until: Vec<u32>,
}

fn is_same(a: &Proj, b: &Proj) -> bool {
    match (a, b) {
        (Proj::Field(a, _), Proj::Field(b, _)) => a == b,
        _ => a == b,
    }
}

fn leads_to(from: &Place, to: &Place) -> bool {
    from.local == to.local
        && from.proj.len() <= to.proj.len()
        && from.proj.iter().zip(&to.proj).all(|it| is_same(it.0, it.1))
}

/// Whether a write to `written` can replace `place`.
fn covers(written: &Place, place: &Place) -> bool {
    let is_item = |it: &Proj| {
        matches!(
            it,
            Proj::Index(_) | Proj::ConstIndex { .. } | Proj::Subslice { .. }
        )
    };
    let differs = |it: &(&Proj, &Proj)| !is_same(it.0, it.1) || is_item(it.0);
    if place.proj.contains(&Proj::Index(written.local)) {
        return !written.is_indirect();
    }
    written.local == place.local
        && match written.proj.iter().zip(&place.proj).find(differs) {
            Some((Proj::Field(..), Proj::Field(..))) => false,
            Some(_) => true,
            None => written.proj.len() <= place.proj.len(),
        }
}

fn read_until(body: &Body, graph: &Graph) -> Vec<u32> {
    let mut end = Vec::from_iter(0..graph.order.len() as u32);
    for (rank, &block) in (0..).zip(&graph.order) {
        for &to in &graph.successors[block as usize] {
            let start = &mut end[graph.rank[to as usize] as usize];
            *start = rank.max(*start);
        }
    }
    let (mut until, mut end_of_loop) = (vec![0; body.locals.len()], 0);
    for (&block, end) in graph.order.iter().zip(end) {
        end_of_loop = end.max(end_of_loop);
        let data = body.block(block);
        let operands = data.stmts.iter().flat_map(|it| it.kind.operands());
        let named = data.stmts.iter().flat_map(|it| match &it.kind {
            StmtKind::Assign(to, value) => [Some(to), value.place()],
            _ => [None, None],
        });
        let read = operands.chain(data.term.operands());
        for it in read.filter_map(Operand::place).chain(named.flatten()) {
            until[it.local as usize] = end_of_loop;
            for proj in &it.proj {
                if let Proj::Index(by) = *proj {
                    until[by as usize] = end_of_loop;
                }
            }
        }
    }
    // What a reference points to is read through the reference.
    for stmt in body.blocks.iter().flat_map(|it| &it.stmts).rev() {
        if let StmtKind::Assign(to, Rvalue::Ref(_, it)) = &stmt.kind {
            until[it.local as usize] = until[it.local as usize].max(until[to.local as usize]);
        }
    }
    until[RETURN as usize] = u32::MAX;
    until
}

impl<'a> Flow<'a> {
    pub fn new(world: &'a World, body: &'a Body) -> Self {
        let mut borrowed = vec![false; body.locals.len()];
        for stmt in body.blocks.iter().flat_map(|it| &it.stmts) {
            if let StmtKind::Assign(_, Rvalue::Ref(Mutability::Mut, it) | Rvalue::RawPtr(_, it)) =
                &stmt.kind
            {
                borrowed[it.local as usize] |= !it.is_indirect();
            }
        }
        let decided = body.blocks.iter().filter_map(|it| it.term.decided_by());
        let graph = Graph::new(body);
        Flow {
            world,
            body,
            origins: Origins::new(world, body),
            read_until: read_until(body, &graph),
            graph,
            borrowed,
            conditions: decided.map(|it| it.condition).collect(),
        }
    }

    /// For each argument of the call that ends a block, the test because of which it is `Some`
    /// or `Ok`.
    pub fn tests_of(&self, values: &[(Block, &Operand)]) -> Vec<Option<Span>> {
        let mut readers: FastMap<Place, Vec<(usize, usize, Local)>> = FastMap::default();
        for (n, value) in values.iter().enumerate() {
            let (Some(value), mut places) = (value.1.as_local(), Vec::new()) else {
                continue;
            };
            self.read_from(&Place::local(value), &mut places, MAX_DEPTH);
            places.dedup();
            for (rank, place) in places.into_iter().enumerate() {
                readers.entry(place).or_default().push((n, rank, value));
            }
        }
        let mut found: Vec<Option<(usize, Span)>> = vec![None; values.len()];
        for (place, readers) in readers {
            let Some(is_shared) = self.is_shared(&place) else {
                continue;
            };
            let mut before = vec![false; self.body.blocks.len()];
            let mut queue = Vec::from_iter(readers.iter().map(|it| values[it.0].0));
            while let Some(at) = queue.pop() {
                if !std::mem::replace(&mut before[at as usize], true) {
                    queue.extend(&self.graph.predecessors[at as usize]);
                }
            }
            let subject = Subject {
                is_shared,
                place,
                depth: MAX_DEPTH,
            };
            let mut states = self.run(&subject, Known::ANY, &|it| before[it as usize]);
            for &(n, rank, value) in &readers {
                let Some(mut state) = states[values[n].0 as usize].take() else {
                    continue;
                };
                self.statements(&subject, &mut state, values[n].0);
                let ty = self.world.adt_path(self.body.locals[value as usize].ty);
                let fails = (ty == RESULT) as usize;
                let when = (state.when.get(&value)).filter(|it| it.known[fails] == Known::NOTHING);
                let test = when.and_then(|it| Some((rank, it.after?)));
                found[n] = found[n].into_iter().chain(test).min();
            }
        }
        found.into_iter().map(|it| Some(it?.1)).collect()
    }

    fn of_std(&self, callee: &Callee) -> (&'a str, &'a str) {
        let is_std = (callee.resolved()).is_some_and(|it| !self.world.is_member(it));
        let path = callee.named().filter(|_| is_std);
        let path = path.and_then(|it| self.world.path(it).rsplit_once("::"));
        path.unwrap_or_default()
    }

    fn temporary(&self, local: Local) -> Origin<'a> {
        match self.body.locals[local as usize].name {
            None if !self.borrowed[local as usize] && local != RETURN => self.origins.of(local),
            _ => Origin::Many,
        }
    }

    /// The same memory, named without temporaries.
    fn resolve(&self, place: &Place) -> Place {
        let index = |it: &Proj| match *it {
            Proj::Index(by) => Proj::Index(self.copy_of(by)),
            other => other,
        };
        let through = || {
            let (Proj::Deref, rest) = place.proj.split_first()? else {
                return None;
            };
            let target = match self.temporary(place.local) {
                Origin::Value(_, Rvalue::Ref(_, it) | Rvalue::RawPtr(_, it)) => it.clone(),
                Origin::Value(_, Rvalue::Use(it)) => it.place()?.project(&[Proj::Deref]),
                Origin::Value(_, Rvalue::Cast(Cast::BoxDeref, it, _)) => {
                    let inner = it.place()?;
                    let the_box = inner.prefix(inner.proj.len().saturating_sub(1));
                    match self.temporary(the_box.local) {
                        Origin::Value(_, Rvalue::Use(it)) if the_box.proj.is_empty() => {
                            it.place()?.project(&[Proj::Deref])
                        }
                        _ => the_box.project(&[Proj::Deref]),
                    }
                }
                Origin::Call(_, callee, args) => args
                    .first()?
                    .place()?
                    .project(&[Proj::Deref, self.step(callee, args)?]),
                _ => return None,
            };
            Some(self.resolve(&target.project(rest)))
        };
        through().unwrap_or_else(|| Place {
            local: place.local,
            proj: place.proj.iter().map(index).collect(),
        })
    }

    /// The call returns a pointer to this projection of what its first argument points to.
    fn step(&self, callee: &Callee, args: &[Operand]) -> Option<Proj> {
        let ty = self.world.operand_ty(self.body, args.first()?);
        match (self.of_std(callee), args) {
            ((_, "deref" | "deref_mut"), [_])
            | (("alloc::vec::Vec", "as_slice" | "as_mut_slice"), _)
            | (("core::ptr::non_null::NonNull", "as_ref" | "as_mut"), _) => Some(Proj::Deref),
            ((_, "index" | "index_mut"), [_, by])
                if self.world.adt_path(self.world.peel_refs(ty)) == "alloc::vec::Vec" =>
            {
                let by = by.as_local()?;
                let ty = self.world.ty(self.body.locals[by as usize].ty);
                matches!(ty, TyKind::Int(..)).then_some(Proj::Index(by))
            }
            _ => None,
        }
    }

    fn copy_of(&self, local: Local) -> Local {
        match self.temporary(local) {
            Origin::Value(_, Rvalue::Use(it)) => it.as_local().unwrap_or(local),
            _ => local,
        }
    }

    /// What a reference points to. The slice of a `Vec` is as long as the `Vec`.
    fn pointee(&self, operand: &Operand) -> Option<Place> {
        let ty = self.world.ty(self.world.operand_ty(self.body, operand));
        matches!(ty, TyKind::Ref(..)).then_some(())?;
        let place = self.resolve(&operand.place()?.project(&[Proj::Deref]));
        let owner = place.prefix(place.proj.len().saturating_sub(1));
        let is_vec = place.proj.last() == Some(&Proj::Deref)
            && self.world.adt_path(self.world.place_ty(self.body, &owner)) == "alloc::vec::Vec";
        Some(if is_vec { owner } else { place })
    }

    /// `None` if another name for the memory can go unnoticed.
    fn is_shared(&self, place: &Place) -> Option<bool> {
        let (world, body) = (self.world, self.body);
        let mut is_shared = false;
        for place in [place, &self.origins.resolve(place)] {
            for (len, proj) in place.proj.iter().enumerate() {
                let ty = world.place_ty(body, &place.prefix(len));
                let is_union = |it: (Def, _)| world.def(it.0).kind == DefKind::Union;
                (!world.as_adt(ty).is_some_and(is_union)).then_some(())?;
                is_shared |= matches!(proj, Proj::Cast(_))
                    || *proj == Proj::Deref
                        && !matches!(world.ty(ty), TyKind::Ref(..))
                        && !matches!(
                            world.adt_path(ty),
                            "alloc::boxed::Box" | "alloc::rc::Rc" | "alloc::sync::Arc"
                        );
            }
        }
        let is_it = |it: &Place| {
            covers(&self.origins.resolve(it), place) || covers(&self.resolve(it), place)
        };
        let points_to_it = |it: &Operand| {
            matches!(
                world.ty(world.operand_ty(body, it)),
                TyKind::Ref(Mutability::Mut, _)
            ) && (it.place()).is_some_and(|it| is_it(&it.project(&[Proj::Deref])))
        };
        for data in &body.blocks {
            is_shared |= data.stmts.iter().any(|it| match &it.kind {
                StmtKind::Assign(_, Rvalue::RawPtr(_, it)) => is_it(it),
                StmtKind::Assign(_, Rvalue::Cast(Cast::Transmute, it, _)) => points_to_it(it),
                _ => false,
            });
            if let Term::Call {
                callee, args, dest, ..
            } = &data.term
            {
                let makes_pointer = |it: Body| {
                    let mut stmts = it.blocks.iter().flat_map(|it| &it.stmts);
                    stmts.any(|it| {
                        matches!(&it.kind, StmtKind::Assign(_, Rvalue::RawPtr(Mutability::Mut, it))
                            if it.local == 1 && it.proj.len() == 1)
                    })
                };
                is_shared |= args.first().is_some_and(points_to_it)
                    && self.small(callee, 1).is_some_and(makes_pointer);
                let result = world.place_ty(body, dest);
                is_shared |= args.iter().filter(|it| points_to_it(it)).any(|it| {
                    let to = world.peel_refs(world.operand_ty(body, it));
                    self.keeps_pointer(result) || self.holds_pointer(result, to, MAX_DEPTH)
                });
            }
        }
        Some(is_shared)
    }

    fn fields(&self, ty: Ty) -> impl Iterator<Item = Ty> {
        let adt = self.world.as_adt(ty).and_then(|it| self.world.adt(it.0));
        let variants = adt.into_iter().flat_map(|it| &it.variants);
        variants.flat_map(|it| &it.fields).map(|it| it.ty)
    }

    fn keeps_pointer(&self, ty: Ty) -> bool {
        self.world.is_raw_pointer(ty) || self.fields(ty).any(|it| self.world.is_raw_pointer(it))
    }

    fn holds_pointer(&self, ty: Ty, to: Ty, depth: u32) -> bool {
        self.world.mentions(ty, &|it| {
            it != to && self.keeps_pointer(it) && self.world.mentions(it, &|it| it == to)
                || depth > 0 && (self.fields(it)).any(|it| self.holds_pointer(it, to, depth - 1))
        })
    }

    /// The places that can decide which variant the value at `place` is.
    fn read_from(&self, place: &Place, found: &mut Vec<Place>, depth: u32) {
        let place = self.resolve(place);
        let origin = place.as_local().map(|it| self.origins.of(it));
        if !matches!(
            self.temporary(place.local),
            Origin::Value(..) | Origin::Call(..)
        ) {
            found.push(place);
        }
        match origin.filter(|_| found.len() < MAX_PLACES) {
            Some(Origin::Value(_, Rvalue::Use(Operand::Copy(it) | Operand::Move(it)))) => {
                self.read_from(it, found, depth);
            }
            Some(Origin::Call(_, callee, [first, ..])) => {
                let Some(given) = self.pointee(first).or(first.place().cloned()) else {
                    return;
                };
                let Some(body) = self.small(callee, depth) else {
                    return self.read_from(&given, found, depth);
                };
                let (inner, mut read) = (Flow::new(self.world, &body), Vec::new());
                inner.read_from(&Place::local(RETURN), &mut read, depth - 1);
                for stmt in body.blocks.iter().flat_map(|it| &it.stmts) {
                    if let StmtKind::Assign(_, Rvalue::Discriminant(it)) = &stmt.kind {
                        read.push(inner.resolve(it));
                    }
                }
                for it in read.iter().filter(|it| it.local == 1) {
                    if let [Proj::Deref, rest @ ..] = &it.proj[..] {
                        found.push(given.project(rest));
                    }
                }
            }
            _ => {}
        }
    }

    /// A method of the workspace that is short enough to follow.
    fn small(&self, callee: &Callee, depth: u32) -> Option<Body> {
        let func = self.world.func(callee.resolved().filter(|_| depth > 0)?)?;
        let takes_reference = matches!(self.world.ty(*func.inputs.first()?), TyKind::Ref(..));
        let body = self.world.body(func.def).filter(|_| takes_reference)?;
        let is_closure = self.world.def(func.def).kind == DefKind::Closure;
        (body.blocks.len() <= MAX_CALLEE_BLOCKS && !is_closure).then_some(body)
    }

    /// The state at the start of each block that matters.
    fn run(
        &self,
        subject: &Subject,
        now: Known,
        matters: &dyn Fn(Block) -> bool,
    ) -> Vec<Option<State>> {
        let mut states = vec![None; self.body.blocks.len()];
        states[0] = Some(State {
            now,
            test: None,
            when: BTreeMap::new(),
            current: Vec::new(),
            ways: Vec::new(),
            is_changed: false,
        });
        let mut is_due = vec![true; states.len()];
        let mut changed = true;
        while std::mem::take(&mut changed) {
            for &block in &self.graph.order {
                let due = std::mem::take(&mut is_due[block as usize]);
                let Some(mut state) = states[block as usize].clone().filter(|_| due) else {
                    continue;
                };
                self.statements(subject, &mut state, block);
                self.terminator(subject, &mut state, block);
                for (n, &to) in self.graph.successors[block as usize].iter().enumerate() {
                    if !matters(to) {
                        continue;
                    }
                    let mut state = state.clone();
                    let now = state.now.and(self.edge(&state, block, n));
                    if now == Known::NOTHING {
                        continue;
                    }
                    if now != std::mem::replace(&mut state.now, now) {
                        state.test = Some(self.test_at(&state, block));
                        let known = state.when.values_mut().flat_map(|it| &mut it.known);
                        known.for_each(|it| *it = it.and(now));
                    }
                    for it in self.body.block(block).term.operands() {
                        if let Operand::Move(it) = it {
                            state.when.remove(&it.local);
                        }
                    }
                    let next = self.graph.rank[to as usize];
                    let is_read = |it: &Local| self.read_until[*it as usize] >= next;
                    state.when.retain(|it, _| is_read(it));
                    state.current.retain(is_read);
                    state.ways.retain(is_read);
                    let is_new = match &mut states[to as usize] {
                        Some(known) => known.join(&state),
                        none => none.replace(state).is_none(),
                    };
                    is_due[to as usize] |= is_new;
                    changed |= is_new;
                }
            }
        }
        states
    }

    fn test_at(&self, state: &State, block: Block) -> Span {
        let data = self.body.block(block);
        let on = data.term.operands().first().and_then(|it| it.as_local());
        on.and_then(|it| state.when.get(&it))
            .map_or(data.span, |it| it.at)
    }

    /// What taking the `n`th way out of the block says.
    fn edge(&self, state: &State, block: Block, n: usize) -> Known {
        let data = self.body.block(block);
        let is_within = |it: &Span| it.lo <= data.span.lo && data.span.hi <= it.hi;
        let (Term::Switch { on, arms, .. }, false) =
            (&data.term, self.conditions.iter().any(is_within))
        else {
            return Known::ANY;
        };
        let takes = |value: u128| match arms.get(n) {
            Some(arm) => arm.0 == value,
            None => arms.iter().all(|it| it.0 != value),
        };
        let Some(on) = on.as_local() else {
            return Known::ANY;
        };
        if let Some(when) = state.when.get(&on) {
            let taken = [0, 1].into_iter().filter(|&it| takes(it));
            return taken.fold(Known::NOTHING, |all, it| all.or(when.known[it as usize]));
        }
        match self.origins.of(on) {
            Origin::Value(_, Rvalue::Discriminant(of)) if state.current.contains(&on) => {
                let ty = self.world.place_ty(self.body, of);
                let adt = self.world.as_adt(ty).and_then(|it| self.world.adt(it.0));
                let Some(adt) = adt.filter(|it| it.variants.len() <= 128) else {
                    return Known::ANY;
                };
                let taken = (0..).zip(&adt.variants).filter(|it| takes(it.1.discr));
                Known::variants(taken.fold(0, |all, it| all | 1 << it.0))
            }
            _ => Known::ANY,
        }
    }

    /// Whether `place` is the subject, named through nothing that is out of date.
    fn is_subject(&self, subject: &Subject, state: &State, named: &Place, place: &Place) -> bool {
        place.proj.len() == subject.place.proj.len()
            && leads_to(place, &subject.place)
            && self.is_current(state, named, place)
    }

    fn is_current(&self, state: &State, named: &Place, resolved: &Place) -> bool {
        let is_old = |it: &Proj| matches!(*it, Proj::Index(by) if self.copy_of(by) != by && !state.ways.contains(&by));
        (named.local == resolved.local || state.ways.contains(&named.local))
            && !named.proj.iter().any(is_old)
    }

    /// What the two variants of the operand, or of what it points to, say.
    fn variants(&self, subject: &Subject, state: &State, it: &Operand, at: Span) -> Option<When> {
        let named = it.place()?;
        let place = self.pointee(it).unwrap_or_else(|| self.resolve(named));
        let ty = self.world.peel_refs(self.world.operand_ty(self.body, it));
        if self.is_subject(subject, state, named, &place) {
            let known = [Known::variants(1), Known::variants(2)];
            let is_either = matches!(self.world.adt_path(ty), OPTION | RESULT);
            return is_either.then(|| self.when(state, known, at));
        }
        state.when.get(&place.as_local()?).copied()
    }

    fn when(&self, state: &State, known: [Known; 2], at: Span) -> When {
        When {
            known: known.map(|it| it.and(state.now)),
            at,
            after: state.test,
        }
    }

    fn range(&self, ty: Ty) -> Option<Known> {
        let TyKind::Int(sign, bits) = *self.world.ty(ty) else {
            return None;
        };
        let bits = match bits {
            // A bound that holds for a narrow `usize` may not hold on another target.
            0 => Some(self.world.pointer_bits).filter(|&it| it == 64)?,
            128 => return None,
            bits => bits,
        };
        Some(match sign {
            Sign::Unsigned => Known::range(0, (1 << bits) - 1),
            Sign::Signed => Known::range(-1 << (bits - 1), (1 << (bits - 1)) - 1),
        })
    }

    fn is_same_in_every_build(&self, def: Def) -> Option<bool> {
        let whole = self.world.func(def)?.span;
        let syntax = self.world.syntax(whole.file)?;
        let inside = |it: Span| it.is_within(whole.lo, whole.hi);
        let asks = |it: &MacroCall| self.world.str(it.name) == "cfg" && inside(it.at);
        let varies = syntax.gated.iter().any(|it| inside(it.at))
            || syntax.macro_calls.iter().any(asks)
            || self.world.has_twin(def);
        Some(!varies)
    }

    fn number(&self, operand: &Operand) -> Option<i128> {
        let range = self.range(self.world.operand_ty(self.body, operand))?;
        let item = operand.constant().and_then(|it| it.item);
        (!item.is_some_and(|it| self.world.has_twin(it))).then_some(())?;
        let bits = match operand.bits() {
            Some(bits) => bits as i128,
            None => match self.temporary(operand.as_local()?) {
                Origin::Value(_, Rvalue::Use(it) | Rvalue::Cast(Cast::IntToInt, it, _)) => {
                    self.number(it)?
                }
                _ => return None,
            },
        };
        Some((bits - range.lo).rem_euclid(range.hi - range.lo + 1) + range.lo)
    }

    fn compare(&self, state: &State, op: BinOp, a: &Operand, b: &Operand) -> Option<[Known; 2]> {
        let is_current = |it: &Operand| it.as_local().is_some_and(|it| state.current.contains(&it));
        let (n, is_flipped) = match (is_current(a), is_current(b)) {
            (true, false) => (self.number(b)?, false),
            (false, true) => (self.number(a)?, true),
            _ => return None,
        };
        let split = |at: i128| [Known::range(i128::MIN, at - 1), Known::range(at, i128::MAX)];
        let flip = |[a, b]: [Known; 2]| [b, a];
        let all = self
            .range(self.world.operand_ty(self.body, a))?
            .and(state.now);
        let other = match (n == all.lo, n == all.hi) {
            (true, _) => split(n + 1)[1],
            (_, true) => split(n)[0],
            _ => Known::ANY,
        };
        Some(match (op, is_flipped) {
            (BinOp::Ge, false) | (BinOp::Le, true) => split(n),
            (BinOp::Gt, false) | (BinOp::Lt, true) => split(n + 1),
            (BinOp::Lt, false) | (BinOp::Gt, true) => flip(split(n)),
            (BinOp::Le, false) | (BinOp::Ge, true) => flip(split(n + 1)),
            (BinOp::Eq, _) => [other, Known::range(n, n)],
            (BinOp::Ne, _) => [Known::range(n, n), other],
            _ => return None,
        })
    }

    fn write(&self, subject: &Subject, state: &mut State, to: &Place, now: Known) {
        let written = self.resolve(to);
        if self.is_subject(subject, state, to, &written) {
            state.forget(now);
        } else if covers(&written, &subject.place) || subject.is_shared && written.is_indirect() {
            state.forget(Known::ANY);
        }
        state.when.remove(&to.local);
        state.current.retain(|it| *it != to.local);
        state.ways.retain(|it| *it != to.local);
    }

    /// Whether whoever gets the operand can change the subject.
    fn gives_away(&self, subject: &Subject, operand: &Operand) -> bool {
        let ty = self.world.ty(self.world.operand_ty(self.body, operand));
        let pointee = self.pointee(operand);
        matches!(operand, Operand::Move(it) if covers(&self.resolve(it), &subject.place))
            || matches!(ty, TyKind::Ref(Mutability::Mut, _))
                && pointee.is_some_and(|it| covers(&it, &subject.place))
    }

    fn set(&self, subject: &Subject, state: &mut State, to: &Place, when: Option<When>) {
        let Some(to) = to.as_local().filter(|&it| !self.borrowed[it as usize]) else {
            return;
        };
        state.when.extend(when.map(|it| (to, it)));
        let target = self.resolve(&Place::local(to).project(&[Proj::Deref]));
        let is_index = subject.place.proj.contains(&Proj::Index(self.copy_of(to)));
        if is_index || target.local != to && target.local == subject.place.local {
            state.ways.push(to);
        }
    }

    fn statements(&self, subject: &Subject, state: &mut State, block: Block) {
        for stmt in &self.body.block(block).stmts {
            let (to, value) = match &stmt.kind {
                StmtKind::Assign(to, value) => (to, value),
                StmtKind::SetDiscriminant(to, _) => {
                    self.write(subject, state, to, Known::ANY);
                    continue;
                }
                StmtKind::StorageDead(it) if *it != subject.place.local => continue,
                _ => {
                    state.forget(Known::ANY);
                    continue;
                }
            };
            let only = |n: u128| match n {
                0 => [Known::ANY, Known::NOTHING],
                _ => [Known::NOTHING, Known::ANY],
            };
            let ty = self.world.place_ty(self.body, to);
            let is_either = matches!(self.world.adt_path(ty), OPTION | RESULT);
            let when = match value {
                Rvalue::Use(it @ Operand::Const(_)) if *self.world.ty(ty) == TyKind::Bool => {
                    let is_literal = it.constant().is_some_and(|it| it.item.is_none());
                    let bits = it.bits().filter(|_| is_literal);
                    bits.map(|it| self.when(state, only(it), stmt.span))
                }
                Rvalue::Aggregate(Aggregate::Adt { variant, .. }, _) if is_either => {
                    Some(self.when(state, only((*variant).into()), stmt.span))
                }
                Rvalue::Use(it) if !matches!(self.world.ty(ty), TyKind::Ref(..)) => {
                    self.variants(subject, state, it, stmt.span)
                }
                Rvalue::Unary(UnOp::Not, it) => {
                    (self.variants(subject, state, it, stmt.span)).map(|it| When {
                        known: [it.known[1], it.known[0]],
                        ..it
                    })
                }
                Rvalue::Discriminant(of) => {
                    let of = self.resolve(of).as_local();
                    of.and_then(|it| state.when.get(&it).copied())
                }
                Rvalue::Binary(op, a, b) => {
                    (self.compare(state, *op, a, b)).map(|it| self.when(state, it, stmt.span))
                }
                _ => None,
            };
            let is_current = match value {
                Rvalue::Discriminant(it) => self.is_subject(subject, state, it, &self.resolve(it)),
                Rvalue::Use(Operand::Copy(it) | Operand::Move(it)) if self.range(ty).is_some() => {
                    self.is_subject(subject, state, it, &self.resolve(it))
                        || it.as_local().is_some_and(|it| state.current.contains(&it))
                }
                Rvalue::Unary(UnOp::PtrMetadata, it) => (it.place().zip(self.pointee(it)))
                    .is_some_and(|it| self.is_subject(subject, state, it.0, &it.1)),
                _ => false,
            };
            let is_fresh = (value.place().into_iter())
                .chain(value.operands().into_iter().filter_map(Operand::place))
                .all(|it| self.is_current(state, it, &self.resolve(&it.project(&[Proj::Deref]))));
            let is_followed =
                (to.as_local()).is_some_and(|it| matches!(self.temporary(it), Origin::Value(..)));
            let escapes = match value {
                Rvalue::Use(_) | Rvalue::Ref(..) if is_followed => false,
                Rvalue::Ref(Mutability::Mut, it) => covers(&self.resolve(it), &subject.place),
                _ => (value.operands().iter()).any(|it| self.gives_away(subject, it)),
            };
            if escapes {
                state.forget(Known::ANY);
            }
            let variant = match value {
                Rvalue::Use(it) => it.as_local().map(|it| self.temporary(it)),
                _ => None,
            };
            let now = match (variant, value) {
                (
                    Some(Origin::Value(_, Rvalue::Aggregate(Aggregate::Adt { variant, .. }, _))),
                    _,
                )
                | (_, Rvalue::Aggregate(Aggregate::Adt { variant, .. }, _))
                    if is_either =>
                {
                    Known::variants(1 << variant)
                }
                _ => Known::ANY,
            };
            self.write(subject, state, to, now);
            if is_fresh || when.is_some() {
                self.set(subject, state, to, when.filter(|_| !escapes));
            }
            let kept = to
                .as_local()
                .filter(|&it| is_current && !self.borrowed[it as usize]);
            state.current.extend(kept);
        }
    }

    fn terminator(&self, subject: &Subject, state: &mut State, block: Block) {
        let data = self.body.block(block);
        let is_checked = |it: Span| {
            self.world
                .macros(it)
                .any(|it| it.starts_with("debug_assert"))
        };
        match &data.term {
            Term::Call {
                callee, args, dest, ..
            } => self.call(subject, state, callee, args, dest, data.span),
            Term::Drop { place, .. } => {
                if subject.is_shared || covers(&self.resolve(place), &subject.place) {
                    state.forget(Known::ANY);
                }
            }
            Term::Opaque(_) => state.forget(Known::ANY),
            // What the other value of the constant runs is not known.
            Term::Goto(_, Some(it)) if !is_checked(it.condition) => state.forget(Known::ANY),
            _ => {}
        }
    }

    fn call(
        &self,
        subject: &Subject,
        state: &mut State,
        callee: &Callee,
        args: &[Operand],
        dest: &Place,
        at: Span,
    ) {
        let given = (args.first()).and_then(|it| it.place().zip(self.pointee(it)));
        let is_given =
            (given.as_ref()).is_some_and(|it| self.is_subject(subject, state, it.0, &it.1));
        let variants = (args.first()).and_then(|it| self.variants(subject, state, it, at));
        let map = |to: &dyn Fn([Known; 2]) -> [Known; 2]| {
            variants.map(|it| When {
                known: to(it.known),
                ..it
            })
        };
        let ty = |it: &Operand| self.world.operand_ty(self.body, it);
        let is_option = (args.first()).is_some_and(|it| self.world.adt_path(ty(it)) == OPTION);
        let (now, name) = (state.now, self.of_std(callee));
        let is_list = matches!(
            name.0,
            "slice" | "alloc::vec::Vec" | "alloc::collections::vec_deque::VecDeque"
        );
        let (mut only_reads, mut after) = (args.len() == 1, Known::ANY);
        let mut when = match name {
            (OPTION | RESULT, "as_ref" | "as_mut" | "copied")
            | (OPTION, "is_some")
            | (RESULT, "is_err") => variants,
            (OPTION, "is_none") | (RESULT, "is_ok") => map(&|[a, b]| [b, a]),
            (_, "len" | "last" | "first" | "last_mut" | "first_mut")
            | (_, "front" | "back" | "front_mut" | "back_mut" | "split_first" | "split_last")
                if is_list && is_given =>
            {
                Some(self.when(state, [Known::EMPTY, Known::FILLED], at))
            }
            (_, "is_empty") if is_list && is_given => {
                Some(self.when(state, [Known::FILLED, Known::EMPTY], at))
            }
            _ if self.step(callee, args).is_some() => {
                let ty = args.first().map(|it| self.world.peel_refs(ty(it)));
                only_reads = ty.is_some_and(|ty| match self.world.as_adt(ty) {
                    Some((def, [Arg::Ty(inner)])) if self.world.name(def) == "Pin" => {
                        let inner = self.world.as_adt(*inner);
                        !inner.is_some_and(|it| self.world.is_member(it.0))
                    }
                    Some((def, _)) => !matches!(self.world.name(def), "LazyCell" | "LazyLock"),
                    None => false,
                });
                None
            }
            _ => {
                only_reads = false;
                match name {
                    (
                        OPTION | RESULT,
                        "as_deref" | "as_deref_mut" | "cloned" | "map" | "inspect",
                    )
                    | (OPTION, "take")
                    | (RESULT, "err" | "map_err")
                    | ("core::clone::Clone", "clone") => variants,
                    (OPTION, "ok_or" | "ok_or_else") | (RESULT, "ok") => map(&|[a, b]| [b, a]),
                    ("core::ops::try_trait::Try", "branch") if is_option => map(&|[a, b]| [b, a]),
                    ("core::ops::try_trait::Try", "branch") => variants,
                    (OPTION, "is_some_and" | "and_then" | "filter") => map(&|[a, b]| [a.or(b), b]),
                    (OPTION, "is_none_or") => map(&|[a, b]| [b, a.or(b)]),
                    (RESULT, "is_ok_and") => map(&|[a, b]| [a.or(b), a]),
                    (_, "pop" | "pop_front" | "pop_back") if is_list && is_given => {
                        Some(self.when(state, [Known::EMPTY, Known::FILLED], at))
                    }
                    (_, "push" | "push_back" | "push_front") if is_list && is_given => {
                        after = Known::FILLED;
                        None
                    }
                    (_, "try_from" | "try_into") => (|| {
                        let from = args.first()?;
                        state.current.contains(&from.as_local()?).then_some(())?;
                        let to = self.world.place_ty(self.body, dest);
                        let fits = self.range(self.world.first_arg(to)?)?;
                        let all = self.range(ty(from))?;
                        let fails = match now.and(all).or(fits) == fits {
                            true => Known::NOTHING,
                            false => Known::ANY,
                        };
                        (all.or(fits) != fits).then(|| self.when(state, [fits, fails], at))
                    })(),
                    _ => None,
                }
            }
        };
        // What comes back points into the value, and cannot replace it.
        let keeps_variant = is_given && name.1 == "as_deref_mut" && !subject.is_shared;
        let is_followed =
            (dest.as_local()).is_some_and(|it| matches!(self.temporary(it), Origin::Call(..)));
        let is_on_the_way = is_given || is_followed && self.step(callee, args).is_some();
        let mut changes = !keeps_variant
            && !(only_reads && is_on_the_way)
            && (subject.is_shared && !only_reads
                || args.iter().any(|it| self.gives_away(subject, it)));
        if let Some((named, place)) = &given
            && leads_to(place, &subject.place)
            && self.is_current(state, named, place)
            && let Some((known, is_changed)) = self.follow(subject, now, callee, place)
            && !(args.iter().skip(1)).any(|it| self.gives_away(subject, it))
        {
            changes = is_changed;
            let after = state.test.filter(|_| {
                let untested = self.follow(subject, Known::ANY, callee, place);
                !untested
                    .and_then(|it| it.0)
                    .is_some_and(|it| it.contains(&Known::NOTHING))
            });
            when = known.map(|known| When { known, at, after });
        }
        let is_fresh = (args.iter().filter_map(Operand::place)).all(|it| {
            self.is_current(state, it, &self.resolve(&it.project(&[Proj::Deref])))
                && (self.copy_of(it.local) == it.local || state.ways.contains(&it.local))
        });
        if changes {
            state.forget(after);
            when.iter_mut().for_each(|it| it.forget(after));
        }
        self.write(subject, state, dest, Known::ANY);
        match dest
            .as_local()
            .filter(|_| name.1 == "len" && when.is_some())
        {
            Some(len) => state
                .current
                .extend(Some(len).filter(|&it| !self.borrowed[it as usize])),
            None if is_fresh || when.is_some() => self.set(subject, state, dest, when),
            None => {}
        }
    }

    /// What the result of a method says, and whether the method can change the subject.
    fn follow(
        &self,
        subject: &Subject,
        now: Known,
        callee: &Callee,
        given: &Place,
    ) -> Option<(Option<[Known; 2]>, bool)> {
        let rest = &subject.place.proj[given.proj.len()..];
        (!rest.iter().any(|it| matches!(it, Proj::Index(_)))).then_some(())?;
        let body = self.small(callee, subject.depth)?;
        (self.is_same_in_every_build(callee.resolved()?)?).then_some(())?;
        let inner = Flow::new(self.world, &body);
        let place = Place::local(1).project(&[Proj::Deref]).project(rest);
        let subject = Subject {
            is_shared: subject.is_shared || inner.is_shared(&place)?,
            place,
            depth: subject.depth - 1,
        };
        let returns =
            (0..)
                .zip(inner.run(&subject, now, &|_| true))
                .filter_map(|(block, state)| {
                    let mut state =
                        state.filter(|_| matches!(body.block(block).term, Term::Return))?;
                    inner.statements(&subject, &mut state, block);
                    Some(state)
                });
        let state = returns.reduce(|mut all, it| {
            all.join(&it);
            all
        })?;
        Some((state.when.get(&RETURN).map(|it| it.known), state.is_changed))
    }
}
