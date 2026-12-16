//! What the tests on the way to a use say about one place: its variant, length or value.

mod uses;

use std::collections::BTreeMap;
use std::rc::Rc;

use crate::flow::{Graph, Origin, Origins};
use crate::ir::*;
use crate::{FastMap, World};

pub use uses::{Demand, Use};

const OPTION: &str = "core::option::Option";
const RESULT: &str = "core::result::Result";
/// These name the references to the two values.
const COMPARING: &[&str] = &[
    "assert_eq",
    "assert_ne",
    "$crate::assert_eq",
    "$crate::assert_ne",
];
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
    const FILLED: Known = Known::at_least(1);
    const NO: Known = Known::variants(1);
    const YES: Known = Known::variants(2);

    const fn at_least(lo: i128) -> Known {
        Known::range(lo, i128::MAX)
    }

    /// A small number also counts as a variant, so that a test can rule it out.
    fn exactly(n: i128) -> Known {
        Known::range(n, n).and(Known::variants(1 << n.clamp(0, 127)))
    }

    fn other_than(n: i128) -> Known {
        match n {
            1..127 => Known::variants(!(1 << n)),
            _ => Known::ANY,
        }
    }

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

#[derive(Clone, PartialEq)]
struct Tag {
    known: Rc<[Known]>,
    /// The test that came before it.
    after: Option<Span>,
}

impl Tag {
    fn forget(&mut self) {
        let possible = |&it: &Known| if it == Known::NOTHING { it } else { Known::ANY };
        self.known = self.known.iter().map(possible).collect();
    }
}

#[derive(Clone)]
struct State {
    now: Known,
    test: Option<Span>,
    when: BTreeMap<Local, When>,
    /// Hold the discriminant, length or value that the place has now.
    current: Vec<Local>,
    /// Hold an enum that a method made of the place: for each variant, what holds of the place.
    tags: BTreeMap<Local, Tag>,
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
        self.tags.clear();
        self.ways.clear();
    }

    /// Whether it changed.
    fn join(&mut self, other: &State) -> bool {
        let size = |it: &State| {
            let locals = [
                it.when.len(),
                it.current.len(),
                it.tags.len(),
                it.ways.len(),
            ];
            (it.now, locals)
        };
        let before = size(self);
        let mut changed = other.is_changed && !self.is_changed;
        self.is_changed |= other.is_changed;
        self.now = self.now.or(other.now);
        self.test = self.test.or(other.test);
        self.current.retain(|it| other.current.contains(it));
        self.tags
            .retain(|local, it| other.tags.get(local) == Some(it));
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

/// What the variants of a [`Known`] stand for.
#[derive(Clone, PartialEq, Eq, Hash)]
enum About {
    Value,
    /// What a function with no other parameter answers.
    Answer(Def),
    /// Whether the list has at least as many items as the one at this place.
    AsLongAs(Place),
}

#[derive(Clone, Copy, PartialEq)]
enum Checks {
    OfEveryBuild,
    OfThisBuild,
}

struct Subject {
    place: Place,
    about: About,
    checks: Checks,
    /// Code can change it without a `&mut` that comes from the place.
    is_shared: bool,
    /// What is known of it depends on its fields.
    is_whole: bool,
    /// A loop that goes on after this offset has code that the body lacks.
    unseen_from: Option<u32>,
    depth: u32,
}

impl Subject {
    fn is_changed_by(&self, written: &Place) -> bool {
        self.places().any(|it| covers(written, it))
            || self.is_whole && leads_to(&self.place, written)
    }

    fn places(&self) -> impl Iterator<Item = &Place> {
        let other = match &self.about {
            About::AsLongAs(it) => Some(it),
            _ => None,
        };
        other.into_iter().chain([&self.place])
    }
}

pub struct Flow<'a> {
    world: &'a World,
    pub body: &'a Body,
    origins: Origins<'a>,
    graph: Graph,
    borrowed: Vec<bool>,
    /// For the reference that a `match` guard sees, the variable that the arm gets.
    guarded: FastMap<Local, Local>,
    /// Such a variable, and the place that both are bound to.
    bound: Vec<(Local, &'a Place)>,
    /// The conditions that are constants.
    pub conditions: Vec<Span>,
    /// The last place in the order of the blocks from which a local can still be read.
    read_until: Vec<u32>,
    /// The blocks from which every way leads to a panic, with the call that panics.
    pub doomed: Vec<Option<Span>>,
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

fn is_use_of(value: &Rvalue, place: &Place) -> bool {
    matches!(value, Rvalue::Use(it) if it.place() == Some(place))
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

/// What taking the `n`th way out of a switch on an unsigned number says.
fn number_taken(arms: &[(u128, Block)], n: usize) -> Known {
    let number = |it: &(u128, Block)| i128::try_from(it.0).ok();
    if let Some(arm) = arms.get(n) {
        return number(arm).map_or(Known::ANY, Known::exactly);
    }
    let least = (0..).find(|&it| !arms.iter().any(|arm| number(arm) == Some(it)));
    let others = arms.iter().filter_map(number).map(Known::other_than);
    others.fold(Known::at_least(least.unwrap_or(0)), Known::and)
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
        let named = (0..).zip(&body.locals).filter(|it| it.1.name.is_some());
        let declared = FastMap::from_iter(named.map(|it| ((it.1.span, it.1.ty), it.0)));
        let assigned = || {
            (body.blocks.iter().flat_map(|it| &it.stmts)).filter_map(|it| match &it.kind {
                StmtKind::Assign(to, value) => Some((to.as_local()?, value)),
                _ => None,
            })
        };
        let (mut guarded, mut bound) = (FastMap::default(), Vec::new());
        for (local, value) in assigned() {
            let it = &body.locals[local as usize];
            if let (Rvalue::Ref(_, place), Some(_)) = (value, it.name)
                && let TyKind::Ref(Mutability::Not, to) = *world.ty(it.ty)
                && let Some(&twin) = declared.get(&(it.span, to))
                && (place.as_local() == Some(twin)
                    || assigned().any(|it| it.0 == twin && is_use_of(it.1, place)))
            {
                guarded.insert(local, twin);
                bound.push((twin, place));
            }
        }
        let decided = body.blocks.iter().filter_map(|it| it.term.decided_by());
        let graph = Graph::new(body);
        Flow {
            world,
            body,
            origins: Origins::new(world, body),
            read_until: read_until(body, &graph),
            doomed: uses::doomed(world, body, &graph),
            graph,
            borrowed,
            guarded,
            bound,
            conditions: decided.map(|it| it.condition).collect(),
        }
    }

    /// For each use at the end of a block, the test because of which it cannot panic, whatever a
    /// loop does after `unseen_from`.
    pub fn tests_of(
        &self,
        uses: &[(Block, Use<'_>)],
        unseen_from: Option<u32>,
    ) -> Vec<Option<Span>> {
        let mut readers: FastMap<(Place, About), Vec<(usize, usize)>> = FastMap::default();
        for (n, (block, it)) in uses.iter().enumerate() {
            for (rank, subject) in self.subjects_of(*block, it).into_iter().enumerate() {
                readers.entry(subject).or_default().push((n, rank));
            }
        }
        let mut found: Vec<Option<(usize, Span)>> = vec![None; uses.len()];
        for ((place, about), readers) in readers {
            let Some(mut subject) = self.subject(place, about, Checks::OfEveryBuild, MAX_DEPTH)
            else {
                continue;
            };
            subject.unseen_from = unseen_from;
            let mut before = vec![false; self.body.blocks.len()];
            let mut queue = Vec::from_iter(readers.iter().map(|it| uses[it.0].0));
            while let Some(at) = queue.pop() {
                if !std::mem::replace(&mut before[at as usize], true) {
                    queue.extend(&self.graph.predecessors[at as usize]);
                }
            }
            let states = self.run(&subject, Known::ANY, &|it| before[it as usize]);
            for &(n, rank) in &readers {
                let (block, it) = &uses[n];
                let Some(mut state) = states[*block as usize].clone() else {
                    continue;
                };
                self.statements(&subject, &mut state, *block);
                let test = self.test_for(&subject, &state, *block, it);
                found[n] = found[n].into_iter().chain(test.map(|it| (rank, it))).min();
            }
        }
        found.into_iter().map(|it| Some(it?.1)).collect()
    }

    fn subject(&self, place: Place, about: About, checks: Checks, depth: u32) -> Option<Subject> {
        let mut subject = Subject {
            is_shared: false,
            is_whole: matches!(about, About::Answer(_)) || self.is_newtype(&place),
            unseen_from: None,
            place,
            about,
            checks,
            depth,
        };
        subject.is_shared = self.is_shared(&subject)?;
        Some(subject)
    }

    fn of_std(&self, callee: &Callee) -> (&'a str, &'a str) {
        let is_std = (callee.resolved()).is_some_and(|it| !self.world.is_member(it));
        let path = callee.named().filter(|_| is_std);
        let path = path.and_then(|it| self.world.path(it).rsplit_once("::"));
        path.unwrap_or_default()
    }

    fn temporary(&self, local: Local) -> Origin<'a> {
        let it = &self.body.locals[local as usize];
        let is_hidden = it.name.is_none() || self.world.in_macro(it.span, COMPARING);
        match is_hidden && !self.borrowed[local as usize] && local != RETURN {
            true => self.origins.of(local),
            false => Origin::Many,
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
                _ if let Some(&it) = self.guarded.get(&place.local) => Place::local(it),
                Origin::Value(_, Rvalue::Ref(_, it) | Rvalue::RawPtr(_, it)) => it.clone(),
                Origin::Value(_, Rvalue::Use(it)) => {
                    self.put_into(it.place()?).project(&[Proj::Deref])
                }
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
            (("", ""), [_])
                if (self.world.path(callee.named()?)).starts_with("core::ops::deref::Deref")
                    && self.only_projects(callee, MAX_DEPTH) =>
            {
                Some(Proj::Deref)
            }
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

    /// Whether the function does nothing but follow a pointer.
    fn only_projects(&self, callee: &Callee, depth: u32) -> bool {
        self.of_std(callee).0.starts_with("core::ptr::")
            || (callee
                .resolved()
                .filter(|_| depth > 0)
                .and_then(|it| self.world.body(it)))
            .is_some_and(|body| {
                body.blocks.iter().all(|it| match &it.term {
                    Term::Call { callee, .. } => self.only_projects(callee, depth - 1),
                    term => matches!(term, Term::Return | Term::Goto(_, None)),
                })
            })
    }

    /// `a` for `(a, b).0`.
    fn put_into<'p>(&'p self, place: &'p Place) -> &'p Place {
        match (self.temporary(place.local), &place.proj[..]) {
            (Origin::Value(_, Rvalue::Aggregate(Aggregate::Tuple, items)), [Proj::Field(n, _)]) => {
                let item = items.get(*n as usize).and_then(Operand::place);
                item.unwrap_or(place)
            }
            _ => place,
        }
    }

    /// The place that an argument points to or is a copy of.
    fn given(&self, operand: &Operand) -> Option<Place> {
        self.pointee(operand)
            .or_else(|| match self.temporary(operand.as_local()?) {
                Origin::Value(_, Rvalue::Use(Operand::Copy(it))) => Some(self.resolve(it)),
                _ => None,
            })
    }

    /// The constant that an operand is or points to.
    fn constant(&self, operand: &'a Operand) -> Option<&'a Const> {
        let Some(place) = operand.place() else {
            return operand.constant();
        };
        let place = self.put_into(place);
        place
            .proj
            .iter()
            .all(|it| *it == Proj::Deref)
            .then_some(())?;
        let mut local = place.local;
        loop {
            match self.temporary(local) {
                Origin::Value(_, Rvalue::Use(it) | Rvalue::Cast(Cast::Unsize, it, _)) => {
                    return self.constant(it);
                }
                Origin::Value(_, Rvalue::Ref(_, it))
                    if it.proj.iter().all(|it| *it == Proj::Deref) =>
                {
                    local = it.local;
                }
                Origin::Call(_, callee, [it]) if self.of_std(callee) == ("str", "as_bytes") => {
                    return self.constant(it);
                }
                _ => return None,
            }
        }
    }

    fn constant_len(&self, operand: &'a Operand) -> Option<i128> {
        let it = self.constant(operand)?;
        (!it.item.is_some_and(|it| self.world.has_twin(it))).then_some(())?;
        match it.value.peel_refs() {
            Value::Bytes(_, len, _) => Some((*len).into()),
            _ => None,
        }
    }

    /// The list whose length the operand is.
    fn len_of(&self, operand: &Operand) -> Option<&'a Operand> {
        match self.temporary(operand.as_local()?) {
            Origin::Value(_, Rvalue::Unary(UnOp::PtrMetadata, it)) => Some(it),
            Origin::Call(_, callee, [it]) if self.of_std(callee).1 == "len" => Some(it),
            _ => None,
        }
    }

    /// What `==` with the constant says.
    fn equals(&self, ty: Ty, it: &Const) -> Option<[Known; 2]> {
        let Value::Adt(def, variant, fields) = it.value.peel_refs() else {
            return None;
        };
        let adt = self.world.adt(*def)?;
        (self.world.as_adt(ty)?.0 == *def && adt.variants.len() <= 128).then_some(())?;
        match (self.world.def(*def).kind, &fields[..]) {
            (DefKind::Enum, []) => {
                let all = u128::MAX >> (128 - adt.variants.len());
                Some([all & !(1 << variant), 1 << variant].map(Known::variants))
            }
            (DefKind::Struct, &[Value::Int(n)]) => {
                let n = i128::try_from(n).ok()?;
                Some([Known::other_than(n), Known::exactly(n)])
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
    fn is_shared(&self, subject: &Subject) -> Option<bool> {
        let (world, body) = (self.world, self.body);
        let mut is_shared = false;
        for place in (subject.places()).flat_map(|it| [it.clone(), self.origins.resolve(it)]) {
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
            subject.is_changed_by(&self.origins.resolve(it))
                || subject.is_changed_by(&self.resolve(it))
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
                let Some(given) = self.given(first).or(first.place().cloned()) else {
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
                let root = inner.target_of(1);
                for it in read.iter().filter(|it| leads_to(&root, it)) {
                    found.push(given.project(&it.proj[root.proj.len()..]));
                }
            }
            _ => {}
        }
    }

    /// What the caller's [`Flow::given`] is called in here.
    fn target_of(&self, arg: Local) -> Place {
        match self.world.ty(self.body.locals[arg as usize].ty) {
            TyKind::Ref(..) => Place::local(arg).project(&[Proj::Deref]),
            _ => Place::local(arg),
        }
    }

    /// A method of the workspace that is short enough to follow.
    fn small(&self, callee: &Callee, depth: u32) -> Option<Body> {
        let func = self.world.func(callee.resolved().filter(|_| depth > 0)?)?;
        let first = *func.inputs.first()?;
        let only_borrows = matches!(self.world.ty(first), TyKind::Ref(..))
            || self.world.flags(first).has(TyFlags::COPY);
        let body = self.world.body(func.def).filter(|_| only_borrows)?;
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
            tags: BTreeMap::new(),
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
                    let now = state.now.and(self.edge(subject, &state, block, n));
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
                    let data = self.body.block(block);
                    let mut ends = data.stmts.iter().map(|it| it.span.hi).chain([data.span.hi]);
                    if let Some(from) = subject.unseen_from
                        && self.graph.closes_loop(block, to)
                        && ends.any(|it| it >= from)
                    {
                        state.forget(Known::ANY);
                    }
                    let next = self.graph.rank[to as usize];
                    let is_read = |it: &Local| self.read_until[*it as usize] >= next;
                    state.when.retain(|it, _| is_read(it));
                    state.current.retain(is_read);
                    state.tags.retain(|it, _| is_read(it));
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
    fn edge(&self, subject: &Subject, state: &State, block: Block, n: usize) -> Known {
        let data = self.body.block(block);
        let is_within = |it: &Span| it.lo <= data.span.lo && data.span.hi <= it.hi;
        let is_skipped =
            subject.checks == Checks::OfEveryBuild && self.conditions.iter().any(is_within);
        let (Term::Switch { on, arms, .. }, false) = (&data.term, is_skipped) else {
            return Known::ANY;
        };
        let takes = |value: u128| match arms.get(n) {
            Some(arm) => arm.0 == value,
            None => arms.iter().all(|it| it.0 != value),
        };
        let Some(on) = on.as_local() else {
            // `match` on a newtype reads the number in place.
            let named = on
                .place()
                .filter(|it| matches!(it.proj.last(), Some(Proj::Field(0, _))));
            let whole = named.map(|it| it.prefix(it.proj.len() - 1));
            let is_it = whole.is_some_and(|it| {
                self.is_newtype(&it) && self.is_subject(subject, state, &it, &self.resolve(&it))
            });
            return match is_it && subject.about == About::Value {
                true => number_taken(arms, n),
                false => Known::ANY,
            };
        };
        if let Some(when) = state.when.get(&on) {
            let taken = [0, 1].into_iter().filter(|&it| takes(it));
            return taken.fold(Known::NOTHING, |all, it| all.or(when.known[it as usize]));
        }
        let Origin::Value(_, Rvalue::Discriminant(of)) = self.origins.of(on) else {
            let ty = self.world.ty(self.body.locals[on as usize].ty);
            let is_unsigned = matches!(ty, TyKind::Int(Sign::Unsigned, _));
            let is_it = state.current.contains(&on) && subject.about == About::Value;
            return match is_unsigned && is_it {
                true => number_taken(arms, n),
                false => Known::ANY,
            };
        };
        let ty = self.world.place_ty(self.body, of);
        let adt = self.world.as_adt(ty).and_then(|it| self.world.adt(it.0));
        let Some(adt) = adt.filter(|it| it.variants.len() <= 128) else {
            return Known::ANY;
        };
        let taken = (0..).zip(&adt.variants).filter(|it| takes(it.1.discr));
        match state.tags.get(&on) {
            Some(tag) => taken.fold(Known::NOTHING, |all, it| all.or(tag.known[it.0])),
            None if state.current.contains(&on) => {
                Known::variants(taken.fold(0, |all, it| all | 1 << it.0))
            }
            None => Known::ANY,
        }
    }

    fn is_newtype(&self, place: &Place) -> bool {
        let ty = self.world.place_ty(self.body, place);
        let is_struct = |it: (Def, _)| self.world.def(it.0).kind == DefKind::Struct;
        self.world.as_adt(ty).is_some_and(is_struct) && self.fields(ty).count() == 1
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
            return (is_either && subject.about == About::Value)
                .then(|| self.when(state, known, at));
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
                _ => self.constant_len(self.len_of(operand)?)?,
            },
        };
        Some((bits - range.lo).rem_euclid(range.hi - range.lo + 1) + range.lo)
    }

    fn compare(
        &self,
        subject: &Subject,
        state: &State,
        op: BinOp,
        a: &Operand,
        b: &Operand,
    ) -> Option<[Known; 2]> {
        let is_current = |it: &Operand| it.as_local().is_some_and(|it| state.current.contains(&it));
        if let About::AsLongAs(other) = &subject.about {
            let is_other =
                |it| self.len_of(it).and_then(|it| self.pointee(it)).as_ref() == Some(other);
            let op = match (is_current(a) && is_other(b), op) {
                (true, op) => op,
                _ if !(is_current(b) && is_other(a)) => return None,
                (_, BinOp::Ge) => BinOp::Le,
                (_, BinOp::Gt) => BinOp::Lt,
                (_, BinOp::Le) => BinOp::Ge,
                (_, BinOp::Lt) => BinOp::Gt,
                (_, op) => op,
            };
            return match op {
                BinOp::Ge => Some([Known::NO, Known::YES]),
                BinOp::Lt => Some([Known::YES, Known::NO]),
                BinOp::Gt | BinOp::Eq => Some([Known::ANY, Known::YES]),
                BinOp::Le | BinOp::Ne => Some([Known::YES, Known::ANY]),
                _ => None,
            };
        }
        (subject.about == About::Value).then_some(())?;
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
            _ => Known::other_than(n),
        };
        Some(match (op, is_flipped) {
            (BinOp::Ge, false) | (BinOp::Le, true) => split(n),
            (BinOp::Gt, false) | (BinOp::Lt, true) => split(n + 1),
            (BinOp::Lt, false) | (BinOp::Gt, true) => flip(split(n)),
            (BinOp::Le, false) | (BinOp::Ge, true) => flip(split(n + 1)),
            (BinOp::Eq, _) => [other, Known::exactly(n)],
            (BinOp::Ne, _) => [Known::exactly(n), other],
            _ => return None,
        })
    }

    /// Whether it can change the subject.
    fn write(&self, subject: &Subject, state: &mut State, to: &Place, now: Known) -> bool {
        let written = self.resolve(to);
        let changes = subject.is_changed_by(&written) || subject.is_shared && written.is_indirect();
        if changes {
            let is_subject = self.is_subject(subject, state, to, &written);
            state.forget(if is_subject { now } else { Known::ANY });
        }
        state.when.remove(&to.local);
        state.current.retain(|it| *it != to.local);
        state.tags.remove(&to.local);
        state.ways.retain(|it| *it != to.local);
        changes
    }

    /// Whether whoever gets the operand can change the subject.
    fn gives_away(&self, subject: &Subject, operand: &Operand) -> bool {
        let ty = self.world.ty(self.world.operand_ty(self.body, operand));
        let changes = |it: Option<Place>| it.is_some_and(|it| subject.is_changed_by(&it));
        let has_cells = |it| !self.world.flags(it).has(TyFlags::FREEZE);
        matches!(operand, Operand::Move(it) if subject.places().any(|of| covers(&self.resolve(it), of)))
            || match *ty {
                TyKind::Ref(Mutability::Mut, _) => changes(self.pointee(operand)),
                TyKind::Ref(_, to) if matches!(subject.about, About::Answer(_)) => {
                    has_cells(to)
                        && has_cells(self.world.place_ty(self.body, &subject.place))
                        && (changes(self.pointee(operand))
                            || changes(self.origins.pointee(operand)))
                }
                _ => false,
            }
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
            if self.guarded.get(&to.local) == Some(&subject.place.local) {
                state.forget(Known::ANY);
                state.ways.push(to.local);
                continue;
            }
            if to.as_local() == Some(subject.place.local)
                && (self.bound.iter()).any(|it| it.0 == to.local && is_use_of(value, it.1))
            {
                continue;
            }
            let only = |n: u128| match n {
                0 => [Known::ANY, Known::NOTHING],
                _ => [Known::NOTHING, Known::ANY],
            };
            let ty = self.world.place_ty(self.body, to);
            let is_either = matches!(self.world.adt_path(ty), OPTION | RESULT);
            let mut when = match value {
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
                    let known = self.compare(subject, state, *op, a, b);
                    known.map(|it| self.when(state, it, stmt.span))
                }
                _ => None,
            };
            let is_current = match value {
                Rvalue::Discriminant(it) => {
                    subject.about == About::Value
                        && (self.is_subject(subject, state, it, &self.resolve(it))
                            || it.as_local().is_some_and(|it| state.current.contains(&it)))
                }
                Rvalue::Use(Operand::Copy(it) | Operand::Move(it))
                    if self.world.flags(ty).has(TyFlags::COPY)
                        && !matches!(self.world.ty(ty), TyKind::Ref(..)) =>
                {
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
                Rvalue::Ref(Mutability::Mut, it) => subject.is_changed_by(&self.resolve(it)),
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
                    if is_either && subject.about == About::Value =>
                {
                    Known::variants(1 << variant)
                }
                _ => Known::ANY,
            };
            let tag = match value {
                Rvalue::Discriminant(it) | Rvalue::Use(Operand::Copy(it) | Operand::Move(it)) => {
                    self.resolve(it).as_local()
                }
                _ => None,
            };
            let mut tag = tag.and_then(|it| state.tags.get(&it).cloned());
            let changes = self.write(subject, state, to, now);
            if changes {
                when.iter_mut().for_each(|it| it.forget(state.now));
                tag.iter_mut().for_each(Tag::forget);
            }
            state.tags.extend(to.as_local().zip(tag));
            if is_fresh || when.is_some() {
                self.set(subject, state, to, when.filter(|_| !escapes));
            }
            let kept = to
                .as_local()
                .filter(|&it| is_current && !changes && !self.borrowed[it as usize]);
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
                if subject.is_shared || subject.is_changed_by(&self.resolve(place)) {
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
        let given = (args.first()).and_then(|it| it.place().zip(self.given(it)));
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
            (_, "is_empty")
                if is_list
                    && matches!((&subject.about, &given), (About::AsLongAs(a), Some((_, b))) if a == b) =>
            {
                Some(self.when(state, [Known::ANY, Known::YES], at))
            }
            ("slice", "starts_with" | "ends_with") if is_given => {
                only_reads = true;
                let long = args.get(1).and_then(|it| self.as_long_as(subject, it));
                long.map(|it| self.when(state, [Known::ANY, it], at))
            }
            _ if is_given && callee.named().map(About::Answer).as_ref() == Some(&subject.about) => {
                Some(self.when(state, [Known::NO, Known::YES], at))
            }
            _ if let Some(known) = self.compared(subject, state, callee, args) => {
                only_reads = true;
                Some(self.when(state, known, at))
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
        let reads_cell = matches!(
            name,
            ("core::cell::Cell", "get")
                | ("core::cell::RefCell", "borrow")
                | ("core::sync::atomic::Atomic", "load")
        );
        let mut changes = !keeps_variant
            && !(only_reads && is_on_the_way)
            && (subject.is_shared && !only_reads
                || !reads_cell && args.iter().any(|it| self.gives_away(subject, it)));
        let mut tag = None;
        if let Some((named, place)) = &given
            && when.is_none()
            && self.step(callee, args).is_none()
            && leads_to(place, &subject.place)
            && self.is_current(state, named, place)
            && let Some(followed) = self.follow(subject, now, callee, args, place)
            && !(args.iter().skip(1)).any(|it| self.gives_away(subject, it))
        {
            changes = followed.is_changed;
            let after = state.test.filter(|_| {
                let untested = self.follow(subject, Known::ANY, callee, args, place);
                !untested
                    .and_then(|it| it.result)
                    .is_some_and(|it| it.contains(&Known::NOTHING))
            });
            when = followed.result.map(|known| When { known, at, after });
            tag = (followed.tag.filter(|_| !changes)).map(|known| Tag { known, after });
        }
        if let (true, About::Value, ("core::mem", "replace" | "take")) =
            (is_given, &subject.about, name)
        {
            let was = |n| match now.and(Known::variants(1u128 << n)) {
                Known::NOTHING => Known::NOTHING,
                _ => Known::ANY,
            };
            let (known, after) = ((0..128).map(was).collect(), state.test);
            tag = Some(Tag { known, after });
        }
        let is_fresh = (args.iter().filter_map(Operand::place)).all(|it| {
            self.is_current(state, it, &self.resolve(&it.project(&[Proj::Deref])))
                && (self.copy_of(it.local) == it.local || state.ways.contains(&it.local))
        });
        if changes {
            state.forget(after);
            when.iter_mut().for_each(|it| it.forget(after));
        }
        let replaces = self.write(subject, state, dest, Known::ANY);
        if replaces {
            when.iter_mut().for_each(|it| it.forget(Known::ANY));
            tag.iter_mut().for_each(Tag::forget);
        }
        let kept = dest.as_local().filter(|&it| !self.borrowed[it as usize]);
        state.tags.extend(kept.zip(tag));
        // Whatever it answers, the code has come this way.
        if *self.world.ty(self.world.place_ty(self.body, dest)) == TyKind::Bool {
            when = when.or(Some(self.when(state, [Known::ANY; 2], at)));
        }
        match dest
            .as_local()
            .filter(|_| name.1 == "len" && when.is_some())
        {
            Some(len) => state
                .current
                .extend(Some(len).filter(|&it| !replaces && !self.borrowed[it as usize])),
            None if is_fresh || when.is_some() => self.set(subject, state, dest, when),
            None => {}
        }
    }

    /// What holds if the subject is at least as long as what `list` points to.
    fn as_long_as(&self, subject: &Subject, list: &'a Operand) -> Option<Known> {
        match &subject.about {
            About::Value => self.constant_len(list).map(Known::at_least),
            About::AsLongAs(it) => (self.pointee(list).as_ref() == Some(it)).then_some(Known::YES),
            About::Answer(_) => None,
        }
    }

    /// What a derived `==` or `!=` with a constant says.
    fn compared(
        &self,
        subject: &Subject,
        state: &State,
        callee: &Callee,
        args: &'a [Operand],
    ) -> Option<[Known; 2]> {
        let (world, [a, b]) = (self.world, args) else {
            return None;
        };
        let name = world
            .path(callee.named()?)
            .strip_prefix("core::cmp::PartialEq::")?;
        let (value, constant) = match self.constant(b) {
            Some(constant) => (a, constant),
            None => (b, self.constant(a)?),
        };
        let place = self.pointee(value)?;
        let ty = world.place_ty(self.body, &place);
        let is_derived = |it: &Def| {
            world.def(*it).flags.has(DefFlags::DERIVED)
                && world.func(*it).is_some_and(|it| it.self_ty == Some(ty))
        };
        let eq = world.find("core::cmp::PartialEq::eq").iter();
        eq.flat_map(|it| world.implementors(*it))
            .find(|it| is_derived(it))?;
        let said = self.equals(ty, constant)?;
        let local = place.as_local();
        let [differs, same] = match local.and_then(|it| state.tags.get(&it)) {
            Some(tag) => said.map(|it| {
                let taken = (0..)
                    .zip(tag.known.iter())
                    .filter(|n| it.variants >> n.0 & 1 == 1);
                taken.fold(Known::NOTHING, |all, it| all.or(*it.1))
            }),
            None => (subject.about == About::Value
                && (self.is_subject(subject, state, value.place()?, &place)
                    || local.is_some_and(|it| state.current.contains(&it))))
            .then_some(said)?,
        };
        match name {
            "eq" => Some([differs, same]),
            "ne" => Some([same, differs]),
            _ => None,
        }
    }

    fn follow(
        &self,
        subject: &Subject,
        now: Known,
        callee: &Callee,
        args: &'a [Operand],
        given: &Place,
    ) -> Option<Followed> {
        let rest = &subject.place.proj[given.proj.len()..];
        (!rest.iter().any(|it| matches!(it, Proj::Index(_)))).then_some(())?;
        let body = self.small(callee, subject.depth)?;
        (self.is_same_in_every_build(callee.resolved()?)?).then_some(())?;
        let inner = Flow::new(self.world, &body);
        let place = inner.target_of(1).project(rest);
        let long = args.get(1).and_then(|it| self.as_long_as(subject, it));
        let (about, start) = match (long, &subject.about) {
            (Some(_), _) => (About::AsLongAs(inner.target_of(2)), Known::ANY),
            (None, About::AsLongAs(_)) => return None,
            (None, about) => (about.clone(), now),
        };
        let mut subject = inner
            .subject(place, about, subject.checks, subject.depth - 1)
            .map(|it| Subject {
                is_shared: it.is_shared || subject.is_shared,
                ..it
            })?;
        subject.is_shared &= !matches!(subject.about, About::Answer(_));
        let states = inner.run(&subject, start, &|_| true);
        let tag = inner.tag(&states);
        let state = inner.returned(&subject, states)?;
        let said = |it: Known| match long {
            Some(long) if it.and(Known::NO) == Known::NOTHING => now.and(long),
            Some(_) => now,
            None => it,
        };
        Some(Followed {
            result: state.when.get(&RETURN).map(|it| it.known.map(said)),
            tag,
            is_changed: state.is_changed,
        })
    }

    fn returned(&self, subject: &Subject, states: Vec<Option<State>>) -> Option<State> {
        let returns = (0..).zip(states).filter_map(|(block, state)| {
            let mut state =
                state.filter(|_| matches!(self.body.block(block).term, Term::Return))?;
            self.statements(subject, &mut state, block);
            Some(state)
        });
        returns.reduce(|mut all, it| {
            all.join(&it);
            all
        })
    }

    /// For each variant of the enum that the body returns, the states in which it is chosen.
    fn tag(&self, states: &[Option<State>]) -> Option<Rc<[Known]>> {
        let (def, _) = self.world.as_adt(self.body.locals[RETURN as usize].ty)?;
        let variants = &self.world.adt(def)?.variants;
        (self.world.def(def).kind == DefKind::Enum && variants.len() <= 128).then_some(())?;
        let mut tag = vec![Known::NOTHING; variants.len()];
        for (data, state) in self.body.blocks.iter().zip(states) {
            if matches!(&data.term, Term::Call { dest, .. } if dest.local == RETURN) {
                return None;
            }
            for stmt in &data.stmts {
                match &stmt.kind {
                    StmtKind::Assign(to, _) if to.local != RETURN => {}
                    StmtKind::Assign(_, Rvalue::Aggregate(Aggregate::Adt { variant, .. }, _)) => {
                        let known = tag.get_mut(*variant as usize)?;
                        *known = known.or(state.as_ref().map_or(Known::NOTHING, |it| it.now));
                    }
                    StmtKind::Assign(..) => return None,
                    _ => {}
                }
            }
        }
        Some(tag.into())
    }
}

/// What the call of a method says.
struct Followed {
    /// For a `bool`, an `Option` or a `Result`.
    result: Option<[Known; 2]>,
    tag: Option<Rc<[Known]>>,
    is_changed: bool,
}
