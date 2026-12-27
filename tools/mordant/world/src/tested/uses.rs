//! The code that panics unless a value is what it expects.

use super::*;

const MAX_BLOCKS_BEFORE_CHECK: usize = 24;

/// How a block ends.
pub enum Use<'a> {
    Unwrap(&'a Operand),
    /// A `match` or `let else` with ways out that only panic.
    Match,
    Index,
    Call(&'a Demand),
}

/// What a function checks about a parameter, to panic if it does not hold.
pub struct Demand {
    arg: usize,
    below: Box<[Proj]>,
    about: About,
    fails: Known,
    pub at: Span,
}

impl Demand {
    /// The function whose answer it demands.
    pub fn question(&self) -> Option<Def> {
        match self.about {
            About::Answer(it) => Some(it),
            _ => None,
        }
    }
}

/// A position in a list.
enum Offset {
    FromStart(Count),
    FromEnd(Count),
}

enum Count {
    Items(i128),
    LenOf(Place),
}

type Candidates = Vec<(Place, About)>;

pub(super) fn doomed(world: &World, body: &Body, graph: &Graph) -> Vec<Option<Span>> {
    let mut doomed = vec![None; body.blocks.len()];
    for &block in graph.order.iter().rev() {
        let data = body.block(block);
        doomed[block as usize] = match &data.term {
            Term::Call {
                callee, to: None, ..
            } => {
                let path = callee.named().map_or("", |it| world.path(it));
                (path.starts_with("core::panicking::")
                    || path == "core::hint::unreachable_unchecked")
                    .then_some(data.span)
            }
            _ => (graph.successors[block as usize].iter())
                .map(|&it| doomed[it as usize])
                .reduce(|a, b| a.filter(|_| b.is_some()))
                .flatten(),
        };
    }
    doomed
}

impl<'a> Flow<'a> {
    pub fn unwrapped(&self, block: Block) -> Option<&'a Operand> {
        match &self.body.block(block).term {
            Term::Call { callee, args, .. } => match self.of_std(callee) {
                (OPTION | RESULT, "unwrap" | "expect" | "unwrap_unchecked") => args.first(),
                _ => None,
            },
            _ => None,
        }
    }

    pub fn demands(&self) -> Vec<Demand> {
        let is_check = |block: Block| {
            self.unwrapped(block).is_some()
                || self.doomed[block as usize].is_none() && self.fatal(block).next().is_some()
        };
        let checks = Vec::from_iter(self.graph.order.iter().copied().filter(|&it| is_check(it)));
        let early = Vec::from_iter(checks.iter().filter_map(|&it| Some((it, self.before(it)?))));
        let mut matters = vec![false; self.body.blocks.len()];
        (early.iter().flat_map(|it| &it.1)).for_each(|&it| matters[it as usize] = true);
        let mut candidates = Candidates::new();
        for (block, _) in self.body.each_block().filter(|it| matters[it.0 as usize]) {
            self.asked_in(block, &mut candidates);
        }
        let ends = |is_end: &dyn Fn(&Term) -> bool| {
            let blocks = self.body.each_block().filter(|it| is_end(&it.1.term));
            Vec::from_iter(blocks.filter(|it| self.doomed[it.0 as usize].is_none()))
        };
        let mut exits = ends(&|it| matches!(it, Term::Return));
        if exits.is_empty() {
            exits = ends(&|it| matches!(it, Term::Call { to: None, .. }));
        }
        let mut demands = Vec::new();
        for (place, about) in candidates.into_iter().take(MAX_PLACES) {
            let root = self.target_of(place.local);
            let is_field = |it: &Proj| matches!(it, Proj::Field(..) | Proj::Deref);
            if !self.body.is_arg(place.local)
                || !leads_to(&root, &place)
                || !place.proj.iter().all(is_field)
            {
                continue;
            }
            let ty = self.world.place_ty(self.body, &place);
            let is_tag = self
                .world
                .as_adt(ty)
                .is_some_and(|it| self.world.is_member(it.0));
            if about == About::Value && !is_tag && !self.is_accessor() {
                continue;
            }
            let Some(subject) = self.subject(place, about, Checks::OfThisBuild, MAX_DEPTH) else {
                continue;
            };
            let states = self.run(&subject, Known::ANY, &|it| matters[it as usize]);
            let failing = early.iter().filter_map(|&(block, _)| {
                let mut state = states[block as usize].clone()?;
                self.statements(&subject, &mut state, block);
                let fails = self
                    .fails(&subject, &state, block)
                    .filter(|_| !state.is_changed)?;
                (fails != Known::ANY && fails != Known::NOTHING).then_some((block, fails))
            });
            let failing = Vec::from_iter(failing);
            let is_on_every_way = |it: Block| {
                !exits.is_empty() && exits.iter().all(|to| self.graph.dominates(it, to.0))
            };
            let is_demand =
                failing.len() == checks.len() || failing.iter().any(|it| is_on_every_way(it.0));
            let fails = failing.iter().fold(Known::NOTHING, |all, it| all.or(it.1));
            if let (true, Some(first)) = (is_demand && fails != Known::ANY, failing.first()) {
                demands.push(Demand {
                    arg: subject.place.local as usize - 1,
                    below: subject.place.proj[root.proj.len()..].into(),
                    about: subject.about,
                    fails,
                    at: self.body.block(first.0).span,
                });
            }
        }
        demands
    }

    /// Whether the function makes its result of one value, and leaves that as it is.
    pub fn is_accessor(&self) -> bool {
        let ty = |it: Local| self.world.ty(self.body.locals[it as usize].ty);
        self.body.arg_count == 1
            && (matches!(ty(RETURN), TyKind::Ref(..))
                || !matches!(ty(1), TyKind::Ref(Mutability::Mut, _)))
    }

    /// The questions to which this function returns `None` for no and `Some` for yes.
    pub fn parses(&self) -> Vec<Def> {
        let mut asked = Candidates::new();
        let returns_option = self.world.adt_path(self.body.locals[RETURN as usize].ty) == OPTION;
        if returns_option && self.is_accessor() && self.body.blocks.len() <= MAX_CALLEE_BLOCKS {
            (self.body.each_block()).for_each(|it| self.asked_in(it.0, &mut asked));
        }
        let parses = |(place, about): (Place, About)| {
            let (About::Answer(def), true) = (&about, place == self.target_of(1)) else {
                return None;
            };
            let (def, subject) = (*def, self.subject(place, about, Checks::OfEveryBuild, 0)?);
            let result = self.returned(&subject, self.run(&subject, Known::ANY, &|_| true))?;
            (result.when.get(&RETURN)?.known == [Known::NO, Known::YES]).then_some(def)
        };
        asked.into_iter().filter_map(parses).collect()
    }

    /// The function `f`, if this one is `if test(it) { Some(f(it)) } else { None }`.
    pub fn guards(&self, at: Span) -> Option<(Def, Demand)> {
        let body = Some(self.body).filter(|it| it.arg_count == 1)?;
        let whole = self.target_of(1);
        let calls = body.each_block().filter_map(|(block, it)| match &it.term {
            Term::Call {
                callee, args, dest, ..
            } => Some((block, callee, &args[..], dest)),
            _ => None,
        });
        let [
            (_, test, [tested], answer),
            (block, guarded, [given], value),
        ] = Vec::from_iter(calls)[..]
        else {
            return None;
        };
        let returns_it = |it: &Stmt| {
            matches!(&it.kind, StmtKind::Assign(to, Rvalue::Aggregate(Aggregate::Adt { .. }, items))
                if to.local == RETURN && matches!(&items[..], [it] if it.place() == Some(value)))
        };
        let is_wrapper = self.world.adt_path(body.locals[RETURN as usize].ty) == OPTION
            && *self.world.ty(self.world.place_ty(body, answer)) == TyKind::Bool
            && [tested, given]
                .map(|it| self.given(it))
                .iter()
                .all(|it| it.as_ref() == Some(&whole))
            && body.blocks.iter().any(|it| it.stmts.iter().any(returns_it));
        let about = About::Answer(test.named().filter(|_| is_wrapper)?);
        let subject = self.subject(whole, about, Checks::OfEveryBuild, 0)?;
        let states = self.run(&subject, Known::ANY, &|_| true);
        let fails = match states[block as usize].as_ref()?.now {
            Known::YES => Known::NO,
            Known::NO => Known::YES,
            _ => return None,
        };
        let demand = Demand {
            arg: 0,
            below: Box::default(),
            about: subject.about,
            fails,
            at,
        };
        Some((guarded.resolved()?, demand))
    }

    /// The numbers of the ways out of a switch that only panic.
    pub fn fatal(&self, block: Block) -> impl Iterator<Item = usize> {
        let is_switch = matches!(self.body.block(block).term, Term::Switch { .. });
        let ways = self.graph.successors[block as usize].iter().enumerate();
        ways.filter(move |it| is_switch && self.doomed[*it.1 as usize].is_some())
            .map(|it| it.0)
    }

    /// What holds of the subject if the check that ends the block fails.
    fn fails(&self, subject: &Subject, state: &State, block: Block) -> Option<Known> {
        let Some(value) = self.unwrapped(block) else {
            let ways = self
                .fatal(block)
                .map(|n| self.edge(subject, state, block, n));
            return Some(ways.fold(Known::NOTHING, Known::or).and(state.now));
        };
        let value = value.as_local()?;
        let ty = self.world.adt_path(self.body.locals[value as usize].ty);
        Some(state.when.get(&value)?.known[(ty == RESULT) as usize])
    }

    /// The block and those that lead to it, if they are few.
    fn before(&self, block: Block) -> Option<Vec<Block>> {
        let (mut seen, mut next) = (vec![block], 0);
        while let Some(&at) = seen.get(next) {
            next += 1;
            for &it in &self.graph.predecessors[at as usize] {
                if !seen.contains(&it) {
                    seen.push(it);
                }
            }
            (seen.len() <= MAX_BLOCKS_BEFORE_CHECK).then_some(())?;
        }
        Some(seen)
    }

    fn asked_in(&self, block: Block, found: &mut Candidates) {
        let data = self.body.block(block);
        let mut places = Vec::new();
        for stmt in &data.stmts {
            match &stmt.kind {
                StmtKind::Assign(_, Rvalue::Discriminant(it) | Rvalue::Use(Operand::Copy(it))) => {
                    places.push(self.resolve(it));
                }
                StmtKind::Assign(_, Rvalue::Unary(UnOp::PtrMetadata, it)) => {
                    places.extend(self.pointee(it));
                }
                _ => {}
            }
        }
        let mut answers = Candidates::new();
        match &data.term {
            Term::Switch { on, .. } => places.extend(self.newtype_of(on)),
            Term::Call {
                callee, args, dest, ..
            } => {
                places.extend(args.iter().take(2).filter_map(|it| self.given(it)));
                self.read_from(dest, &mut places, MAX_DEPTH);
                self.answers(callee, args, MAX_DEPTH, &mut answers);
            }
            _ => {}
        }
        for it in (places.into_iter().map(|it| (it, About::Value))).chain(answers) {
            if !found.contains(&it) {
                found.push(it);
            }
        }
    }

    /// The questions about its first argument that a call is, or that the function asks.
    fn answers(&self, callee: &Callee, args: &[Operand], depth: u32, found: &mut Candidates) {
        let (Some(def), Some(given)) = (callee.named(), args.first().and_then(|it| self.given(it)))
        else {
            return;
        };
        let answers = |it: &Func| *self.world.ty(it.output) == TyKind::Bool && it.inputs.len() == 1;
        if self.world.func(def).is_some_and(answers) {
            found.push((given.clone(), About::Answer(def)));
        }
        let Some(body) = self.small(callee, depth) else {
            return;
        };
        let (inner, mut asked) = (Flow::new(self.world, &body), Candidates::new());
        for data in &body.blocks {
            if let Term::Call { callee, args, .. } = &data.term {
                inner.answers(callee, args, depth - 1, &mut asked);
            }
        }
        let root = inner.target_of(1);
        let below = asked.into_iter().filter(|it| leads_to(&root, &it.0));
        found.extend(below.map(|it| (given.project(&it.0.proj[root.proj.len()..]), it.1)));
    }

    fn newtype_of(&self, field: &Operand) -> Option<Place> {
        let place = field.place()?;
        let whole = place.prefix(place.proj.len().checked_sub(1)?);
        self.is_newtype(&whole).then(|| self.resolve(&whole))
    }

    /// What decides the variant of the value at `place`.
    fn deciding(&self, place: &Place) -> Candidates {
        let (mut places, mut found) = (Vec::new(), Candidates::new());
        self.read_from(place, &mut places, MAX_DEPTH);
        places.dedup();
        found.extend(places.into_iter().map(|it| (it, About::Value)));
        let mut at = self.resolve(place).as_local();
        while let Some(origin) = at.take().map(|it| self.temporary(it)) {
            match origin {
                Origin::Value(_, Rvalue::Use(it)) => at = it.as_local(),
                Origin::Call(_, callee, args) if self.of_std(callee).0.is_empty() => {
                    self.answers(callee, args, MAX_DEPTH, &mut found);
                }
                Origin::Call(_, _, [it, ..]) => {
                    at = self.pointee(it).map_or(it.as_local(), |it| it.as_local());
                }
                _ => {}
            }
        }
        found.truncate(MAX_PLACES);
        found
    }

    pub(super) fn subjects_of(&self, block: Block, it: &Use<'_>) -> Candidates {
        let term = &self.body.block(block).term;
        match (it, term) {
            (Use::Unwrap(value), _) => {
                (value.as_local()).map_or(Vec::new(), |it| self.deciding(&Place::local(it)))
            }
            (Use::Match, Term::Switch { on, .. }) => {
                match on.as_local().map(|it| self.origins.of(it)) {
                    Some(Origin::Value(_, Rvalue::Discriminant(of))) => self.deciding(of),
                    _ => Vec::from_iter(self.newtype_of(on).map(|it| (it, About::Value))),
                }
            }
            (Use::Index, _) => {
                Vec::from_iter(self.indexed(block).map(|(_, list, count)| match count {
                    Count::Items(_) => (list, About::Value),
                    Count::LenOf(other) => (list, About::AsLongAs(other)),
                }))
            }
            (Use::Call(demand), Term::Call { args, .. }) => {
                let given = args.get(demand.arg).and_then(|it| self.given(it));
                Vec::from_iter(given.map(|it| (it.project(&demand.below), demand.about.clone())))
            }
            _ => Vec::new(),
        }
    }

    /// The test because of which the use cannot panic.
    pub(super) fn test_for(
        &self,
        subject: &Subject,
        state: &State,
        block: Block,
        it: &Use<'_>,
    ) -> Option<Span> {
        let term = &self.body.block(block).term;
        let last = term.operands().first().and_then(|it| it.as_local());
        let (named, fails) = match (it, term) {
            (Use::Unwrap(_) | Use::Match, _) => {
                (self.fails(subject, state, block)? == Known::NOTHING).then_some(())?;
                let when = last.and_then(|it| state.when.get(&it)).map(|it| it.after);
                let tag = last.and_then(|it| state.tags.get(&it)).map(|it| it.after);
                return when.or(tag).unwrap_or(state.test);
            }
            (Use::Index, _) => match self.indexed(block)? {
                (named, _, Count::Items(n)) => (named, Known::range(i128::MIN, n - 1)),
                (named, _, Count::LenOf(_)) => (named, Known::NO),
            },
            (Use::Call(demand), Term::Call { args, .. }) => {
                (args.get(demand.arg)?.place()?, demand.fails)
            }
            _ => return None,
        };
        let holds =
            self.is_current(state, named, &subject.place) && state.now.and(fails) == Known::NOTHING;
        state.test.filter(|_| holds)
    }

    /// The pointer to the list that the block indexes, the list, and how long it has to be.
    fn indexed(&self, block: Block) -> Option<(&'a Place, Place, Count)> {
        let (list, index) = match &self.body.block(block).term {
            Term::Assert {
                kind: AssertKind::Bounds { len, index },
                ..
            } => (self.len_of(len)?, index),
            Term::Call { callee, args, .. } => match (self.of_std(callee), &args[..]) {
                (("core::ops::index::Index", "index"), [list, index])
                | (("core::ops::index::IndexMut", "index_mut"), [list, index]) => (list, index),
                _ => return None,
            },
            _ => return None,
        };
        let place = self.list(list)?;
        let ty = self.world.place_ty(self.body, &place);
        let is_vec = self.world.adt_path(ty) == "alloc::vec::Vec";
        (is_vec || matches!(self.world.ty(ty), TyKind::Slice(_))).then_some(())?;
        let at = |it| self.offset(it, &place);
        let range = match index.as_local().map(|it| self.temporary(it)) {
            Some(Origin::Value(_, Rvalue::Aggregate(Aggregate::Adt { def, .. }, ends))) => {
                Some((self.world.path(*def), &ends[..]))
            }
            _ => None,
        };
        use {Count::*, Offset::*};
        let count = match range {
            None => match at(index)? {
                FromStart(Items(n)) => Items(n + 1),
                FromEnd(Items(n)) => Items(n),
                _ => return None,
            },
            Some(("core::ops::range::RangeFrom" | "core::ops::range::RangeTo", [end])) => {
                let (FromStart(count) | FromEnd(count)) = at(end)?;
                count
            }
            Some(("core::ops::range::Range", [start, end])) => match (at(start)?, at(end)?) {
                (FromStart(Items(0)), FromStart(count) | FromEnd(count))
                | (FromStart(count) | FromEnd(count), FromEnd(Items(0))) => count,
                (FromStart(Items(_)), FromStart(Items(n))) => Items(n),
                (FromStart(Items(a)), FromEnd(Items(b))) => Items(a + b),
                _ => return None,
            },
            Some(_) => return None,
        };
        (!matches!(count, Items(0))).then_some((list.place()?, place, count))
    }

    fn list(&self, pointer: &Operand) -> Option<Place> {
        let through_box = || Some(self.resolve(&pointer.place()?.project(&[Proj::Deref])));
        self.pointee(pointer).or_else(through_box)
    }

    fn offset(&self, operand: &Operand, list: &Place) -> Option<Offset> {
        let count = |it: &Operand| match self.number(it) {
            Some(n) => Some(Count::Items(n)),
            None => Some(Count::LenOf(self.pointee(self.len_of(it)?)?)),
        };
        let is_end =
            |it: &Operand| self.len_of(it).and_then(|it| self.list(it)).as_ref() == Some(list);
        if is_end(operand) {
            return Some(Offset::FromEnd(Count::Items(0)));
        }
        let value = |local| match self.temporary(local) {
            Origin::Value(_, value) => Some(value),
            _ => None,
        };
        let difference = operand.as_local().and_then(value).and_then(|it| match it {
            Rvalue::Use(Operand::Move(it)) if !it.is_indirect() => value(it.local),
            other => Some(other),
        });
        match difference {
            Some(Rvalue::Binary(BinOp::Sub | BinOp::CheckedSub, a, b)) if is_end(a) => {
                count(b).map(Offset::FromEnd)
            }
            _ => count(operand).map(Offset::FromStart),
        }
    }
}
