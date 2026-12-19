//! Follows one resource along the paths of a body.

use std::collections::BTreeSet;
use std::collections::hash_map::Entry;

use super::facts::{Facts, Key, Keys, success};
use super::graph::{Link, Node, is_written, read, value};
use super::{CLOSED, EMPTIED, Effect, LOST, Linked, RELEASED, RETURNED};
use crate::flow::{Graph, Origin, Site};
use crate::ir::*;
use crate::{FastMap, FastSet, World};

/// One resource, the nodes that stand for it and where the body can get rid of it.
pub struct Token {
    same: Vec<bool>,
    near: Vec<bool>,
    events: FastMap<Site, Vec<Effect>>,
    /// Where it gets into something else.
    wraps: FastSet<Site>,
    /// Whether it is written through a pointer, such as into a collection.
    is_collected: bool,
    is_in_sight: bool,
}

impl Token {
    pub fn new(linked: &Linked<'_>, seeds: &[Node]) -> Token {
        let same = linked.reach(seeds, |it| it.link == Link::Same);
        let inner = linked.reach(seeds, |it| it.link != Link::Wrapped && !is_written(it.to));
        let outer = linked.reach(seeds, |it| it.link != Link::Part);
        let near = linked.reach(seeds, |_| true);
        let mut events: FastMap<Site, Vec<Effect>> = FastMap::default();
        let is_held = |it: Node| near[it as usize] && !is_written(it);
        for &it in (linked.effects.iter()).filter(|it| it.fate != 0 && is_held(it.node)) {
            let fate = match (same[it.node as usize], outer[it.node as usize]) {
                (true, _) => it.fate,
                (_, true) => super::loosen(it.fate) | LOST,
                _ => LOST,
            };
            events.entry(it.at).or_default().push(Effect { fate, ..it });
        }
        for edge in linked.edges.iter().filter(|it| is_held(it.from)) {
            let is_out = !inner[value(edge.to / 3) as usize] && linked.fates[edge.to as usize] != 0;
            let fate = match is_written(edge.to) {
                false if edge.to / 3 == RETURN => RETURNED,
                true if is_out => LOST,
                _ => continue,
            };
            let (node, at) = (edge.from, edge.at);
            events
                .entry(at)
                .or_default()
                .push(Effect { node, fate, at });
        }
        let leaves =
            (linked.edges.iter()).filter(|it| same[it.from as usize] && !same[it.to as usize]);
        Token {
            wraps: leaves.map(|it| it.at).collect(),
            is_collected: (linked.edges.iter()).any(|it| is_held(it.from) && is_written(it.to)),
            same,
            near,
            events,
            is_in_sight: false,
        }
    }

    /// Without what happens out of sight.
    pub fn in_sight(mut self) -> Token {
        let is_seen = |it: &Effect| it.fate & (RELEASED | EMPTIED | RETURNED) != 0;
        self.events.values_mut().for_each(|it| it.retain(is_seen));
        self.events.retain(|_, it| !it.is_empty());
        self.is_in_sight = true;
        self
    }

    pub fn events(&self) -> impl Iterator<Item = &Effect> {
        self.events.values().flatten()
    }

    pub fn is(&self, local: Local) -> bool {
        self.same[value(local) as usize] || self.same[read(local) as usize]
    }

    pub fn is_near(&self, local: Local) -> bool {
        self.near[value(local) as usize] || self.near[read(local) as usize]
    }

    pub(super) fn is_only_returned(&self) -> bool {
        (self.events()).all(|it| it.fate == RETURNED || it.fate == CLOSED)
    }
}

#[derive(Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
pub struct Exit {
    /// Where the result was set.
    pub at: Option<Site>,
    /// The variant or the value of the result.
    pub outcome: Option<u128>,
}

pub struct Paths<'a> {
    pub world: &'a World,
    pub body: &'a Body,
    pub graph: Graph,
    pub keys: Keys<'a>,
    /// What is known at the start of each block, whatever the way there.
    entry: FastMap<Block, Facts>,
}

/// For each block, and each place where the result was set before it.
type Seen = FastMap<(Block, Option<Site>), Facts>;

impl<'a> Paths<'a> {
    pub fn new(world: &'a World, body: &'a Body) -> Paths<'a> {
        Paths {
            world,
            body,
            graph: Graph::new(body),
            keys: Keys::new(world, body),
            entry: FastMap::default(),
        }
    }

    pub fn span(&self, at: Site) -> Span {
        let data = self.body.block(at.block);
        (data.stmts.get(at.index as usize)).map_or(data.span, |it| it.span)
    }

    /// The exits that still hold what the call makes, if it succeeds.
    pub fn held_after(&mut self, token: &Token, call: Site) -> Vec<Exit> {
        if self.entry.is_empty() {
            let seen = self.run(None, Site { block: 0, index: 0 }, Facts::default());
            (self.entry).extend(seen.1.into_iter().map(|it| (it.0.0, it.1)));
            self.entry.insert(0, Facts::default());
        }
        let Some(mut facts) = self.entry.get(&call.block).cloned() else {
            return Vec::new();
        };
        let stmts = &self.body.block(call.block).stmts;
        stmts.iter().for_each(|it| self.step(it, &mut facts));
        facts.set(self.keys.number(Key::Bare), Some(1));
        let index = call.index + 1;
        self.run(Some(token), Site { index, ..call }, facts).0
    }

    /// The blocks after which one of `goals` can run, without a block that `stops` accepts between.
    pub fn leading_to(&self, goals: &[Block], stops: impl Fn(Block) -> bool) -> Vec<bool> {
        let (mut seen, mut queue) = (vec![false; self.body.blocks.len()], goals.to_vec());
        while let Some(block) = queue.pop() {
            for &before in &self.graph.predecessors[block as usize] {
                if !std::mem::replace(&mut seen[before as usize], true) && !stops(before) {
                    queue.push(before);
                }
            }
        }
        seen
    }

    fn run(&mut self, token: Option<&Token>, start: Site, facts: Facts) -> (Vec<Exit>, Seen) {
        let (mut exits, mut seen, mut queue) = (Vec::new(), Seen::default(), BTreeSet::new());
        let mut next = Some((start, None, facts));
        for _ in 0..100_000 {
            let Some((from, state, facts)) = next else {
                exits.sort_unstable();
                exits.dedup();
                return (exits, seen);
            };
            for (to, state, mut facts) in self.leave(token, from, state, facts, &mut exits) {
                if self.graph.closes_loop(from.block, to) {
                    facts.forget(&self.keys, None);
                }
                let is_news = match seen.entry((to, state)) {
                    Entry::Occupied(mut known) => known.get_mut().meet(&facts),
                    Entry::Vacant(first) => {
                        first.insert(facts);
                        true
                    }
                };
                if is_news {
                    queue.insert((self.graph.rank[to as usize], to, state));
                }
            }
            next = queue.pop_first().and_then(|(_, block, state)| {
                let facts = seen.get(&(block, state))?.clone();
                Some((Site { block, index: 0 }, state, facts))
            });
        }
        Default::default()
    }

    /// The ways out of the block on which the resource is still held.
    fn leave(
        &mut self,
        token: Option<&Token>,
        Site { block, index: skip }: Site,
        mut exit: Option<Site>,
        mut facts: Facts,
        exits: &mut Vec<Exit>,
    ) -> Vec<(Block, Option<Site>, Facts)> {
        let (data, bare) = (self.body.block(block), self.keys.number(Key::Bare));
        let is_gone = |index, facts: &mut Facts| {
            let (Some(token), at) = (token, Site { block, index }) else {
                return false;
            };
            let is_bare = facts.get(bare).is_some();
            if token.wraps.contains(&at) {
                facts.set(bare, None);
            }
            let mut events = token.events.get(&at).into_iter().flatten();
            index >= skip && events.any(|it| !is_bare || token.same[it.node as usize])
        };
        for (index, stmt) in (0..).zip(&data.stmts).skip(skip as usize) {
            self.step(stmt, &mut facts);
            if is_gone(index, &mut facts) {
                return Vec::new();
            }
            if matches!(&stmt.kind, StmtKind::Assign(to, _) if to.local == RETURN) {
                exit = token.map(|_| Site { block, index });
            }
        }
        let index = data.stmts.len() as u32;
        if is_gone(index, &mut facts) {
            return Vec::new();
        }
        match &data.term {
            Term::Return => {
                let outcome = facts.get(self.keys.number(Key::Place(Place::local(RETURN))));
                exits.push(Exit { at: exit, outcome });
            }
            Term::Switch {
                on,
                arms,
                otherwise,
            } => {
                let ways = self.switch(token, on, arms, *otherwise, facts);
                return ways.into_iter().map(|it| (it.0, exit, it.1)).collect();
            }
            Term::Call {
                callee, args, dest, ..
            } => {
                self.call(callee, args, dest, skip > index, &mut facts);
                if dest.local == RETURN {
                    exit = token.map(|_| Site { block, index });
                }
            }
            Term::Drop { place, .. } if token.is_some_and(|it| self.guards(it, place)) => {
                return Vec::new();
            }
            _ => {}
        }
        let next = data.term.successors().into_iter();
        next.map(|it| (it, exit, facts.clone())).collect()
    }

    /// Whether dropping the place can run a closure that knows the resource.
    fn guards(&self, token: &Token, place: &Place) -> bool {
        let world = self.world;
        let ty = world.place_ty(self.body, place);
        let is_closure = |it| matches!(world.ty(it), TyKind::Closure(..));
        (token.is(place.local)
            || (token.is_collected || token.is_near(place.local)) && !token.is_in_sight)
            && world.as_adt(ty).is_some()
            && world.mentions(ty, &is_closure)
    }

    fn step(&mut self, stmt: &Stmt, facts: &mut Facts) {
        let StmtKind::Assign(to, from) = &stmt.kind else {
            return;
        };
        let fact = match from {
            Rvalue::Use(it) => it.bits().or_else(|| {
                let (key, flip) = self.keys.test(it)?;
                Some(facts.get(key)? ^ flip)
            }),
            Rvalue::Aggregate(Aggregate::Adt { def, variant, .. }, _) => {
                let adt = self.world.adt(*def);
                (adt.and_then(|it| it.variants.get(*variant as usize))).map(|it| it.discr)
            }
            Rvalue::Ref(Mutability::Mut, it) | Rvalue::RawPtr(Mutability::Mut, it)
                if !it.is_indirect() =>
            {
                facts.forget(&self.keys, Some(it));
                None
            }
            _ => None,
        };
        let to = self.keys.origins.resolve(to);
        facts.forget(&self.keys, Some(&to));
        if fact.is_some() {
            facts.set(self.keys.number(Key::Place(to)), fact);
        }
    }

    fn call(&mut self, it: &Callee, args: &[Operand], to: &Place, is_ok: bool, facts: &mut Facts) {
        facts.forget(&self.keys, Some(to));
        let name = it.named().map_or("", |it| self.world.name(it));
        if matches!(
            name,
            "set" | "replace" | "take" | "insert" | "remove" | "store"
        ) && let Some(Operand::Copy(place)) = args.first().map(|it| self.keys.named(it))
        {
            facts.forget(&self.keys, Some(&place));
        }
        if is_ok || name == "from_residual" {
            let yes = success(self.world, self.world.place_ty(self.body, to));
            let fact = yes.map(|it| it ^ u128::from(!is_ok));
            facts.set(self.keys.number(Key::Place(to.clone())), fact);
        }
    }

    fn switch(
        &mut self,
        held: Option<&Token>,
        on: &Operand,
        arms: &[(u128, Block)],
        otherwise: Block,
        facts: Facts,
    ) -> Vec<(Block, Facts)> {
        let test = self.keys.test(on);
        let known = (held.and_then(|it| self.valid(it, on, 0)))
            .or_else(|| test.and_then(|(key, flip)| Some(facts.get(key)? ^ flip)));
        if let Some(known) = known {
            let arm = arms.iter().find(|it| it.0 == known);
            return vec![(arm.map_or(otherwise, |it| it.1), facts)];
        }
        let is_one_of_two = match on.as_local().map(|it| self.keys.origins.of(it)) {
            Some(Origin::Value(_, Rvalue::Discriminant(it))) => {
                success(self.world, self.world.place_ty(self.body, it)).is_some()
            }
            _ => *self.world.ty(self.world.operand_ty(self.body, on)) == TyKind::Bool,
        };
        let rest = arms.first().filter(|_| is_one_of_two).map(|it| it.0 ^ 1);
        let place = on.place().map(|it| self.keys.origins.copied_from(it));
        let mut equals = |n| Some(self.keys.number(Key::Equals(place.clone()?, n)));
        let equals: Vec<_> = (arms.iter().filter_map(|it| Some((it.0, equals(it.0)?)))).collect();
        let is_open = |way: &(Block, Option<u128>)| {
            let fits = |&(n, key)| {
                facts
                    .get(key)
                    .is_none_or(|it| it == u128::from(way.1 == Some(n)))
            };
            equals.iter().all(fits)
        };
        let ways = (arms.iter().map(|&(n, to)| (to, Some(n)))).chain([(otherwise, rest)]);
        let learn = |(to, value): (Block, Option<u128>)| {
            let mut facts = facts.clone();
            (test.into_iter()).for_each(|(key, flip)| facts.set(key, value.map(|it| it ^ flip)));
            (equals.iter()).for_each(|&(n, key)| facts.set(key, Some((value == Some(n)).into())));
            (to, facts)
        };
        let mut ways: Vec<_> = ways.filter(is_open).map(learn).collect();
        if let Some(token) = held.filter(|it| self.judges(it, on, 0)) {
            let used: Vec<Block> = token.events.keys().map(|it| it.block).collect();
            let leads = self.leading_to(&used, |_| false);
            ways.retain(|it| leads[it.0 as usize] || used.contains(&it.0));
        }
        ways
    }

    /// Whether the operand comes from a function of the workspace that cannot fail and is given
    /// nothing but the resource, which can be how it tells that there is none.
    fn judges(&self, token: &Token, on: &Operand, depth: u32) -> bool {
        let world = self.world;
        let next = |it: &Operand| self.judges(token, it, depth + 1);
        let Some(place) = on.place().filter(|_| depth < 6) else {
            return false;
        };
        match self.keys.origins.of(place.local) {
            Origin::Call(_, callee, [it]) if it.place().is_some_and(|it| token.is(it.local)) => {
                callee.resolved().is_some_and(|it| world.is_member(it))
                    && success(world, self.body.locals[place.local as usize].ty) != Some(0)
            }
            Origin::Call(_, _, args) => args.iter().any(next),
            Origin::Value(_, from) => {
                let place = from.place().map(|it| Operand::Copy(it.clone()));
                from.operands().into_iter().chain(&place).any(next)
            }
            _ => false,
        }
    }

    /// The answer to a test of whether there is a resource, where there is one.
    fn valid(&self, token: &Token, on: &Operand, depth: u32) -> Option<u128> {
        let world = self.world;
        let is_it = |it: &Operand| it.place().is_some_and(|it| token.is(it.local));
        match self.keys.origins.of(on.as_local().filter(|_| depth < 8)?) {
            Origin::Value(_, Rvalue::Use(it)) => self.valid(token, it, depth + 1),
            Origin::Value(_, Rvalue::Unary(UnOp::Not, it)) => {
                self.valid(token, it, depth + 1).map(|it| it ^ 1)
            }
            Origin::Value(_, Rvalue::Discriminant(it))
                if token.is(it.local) && !it.is_indirect() =>
            {
                success(world, world.place_ty(self.body, it))
            }
            Origin::Value(_, Rvalue::Binary(op, a, b)) if is_it(a) != is_it(b) => match op {
                BinOp::Eq => Some(0),
                BinOp::Ne => Some(1),
                BinOp::Lt | BinOp::Le => Some(is_it(b).into()),
                BinOp::Gt | BinOp::Ge => Some(is_it(a).into()),
                _ => None,
            },
            Origin::Call(_, callee, args) if args.iter().filter(|it| is_it(it)).count() == 1 => {
                match world.name(callee.named()?) {
                    "is_null" | "is_none" | "is_err" | "eq" | "addr_eq" => Some(0),
                    "is_some" | "is_ok" | "is_valid" | "ne" => Some(1),
                    _ => None,
                }
            }
            _ => None,
        }
    }
}
