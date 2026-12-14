//! Follows the paths through one body and records what they show.

use crate::flow::Graph;
use crate::ir::*;
use crate::states::domain::*;
use crate::states::lower::{Exit, Lowered, Lowering, Op, Src, Transfer};
use crate::states::paths::{Path, Paths};
use crate::states::record::*;
use crate::states::state::{Key, OWN, Object, PARAMS, State, Val};
use crate::{FastMap, FastSet};

/// How many states a block is entered in before some are joined.
const MAX_STATES: usize = 8;
/// How many states are compared pair by pair. The others wait until these are fewer.
const MAX_COMPARED: usize = 4 * MAX_STATES;
/// How often the head of a loop is entered before its states become one.
const MAX_ROUNDS: u32 = 3;
/// How often a block is entered before the body counts as too tangled to follow.
const MAX_VISITS: u32 = 60;

/// A table of constants would otherwise be kept whole in one state.
const MAX_FACTS: usize = 600;

#[derive(Default)]
pub struct Outcome {
    pub records: FastSet<Record>,
    /// The fields that are read where nothing is known about their object.
    pub plain_reads: FastSet<(Node, u32)>,
    /// The parameters that get an object about which nothing is known.
    pub plain_entries: FastSet<(Def, u32)>,
    /// The functions that are called and not inlined.
    pub calls: FastSet<Def>,
    /// For each field, a read of it that comes after a test of its object.
    pub tested_reads: FastMap<(Node, u32), Span>,
    /// For each class of each slot, code that can put it there, after how many classes it can put.
    pub set_at: FastMap<(Node, u32, u32), (u32, Span)>,
    /// The fields that get a constant through a pointer to their object.
    pub switched: FastSet<(Node, u32)>,
    /// The groups that a body too tangled to follow can get at.
    pub lost: Vec<Node>,
}

/// What a slot follows from, or else the classes that it can be in.
type Value = Result<(Key, Map), Set>;

struct Run<'a> {
    shapes: &'a Shapes<'a>,
    func: &'a Func,
    body: &'a Body,
    paths: Paths<'a>,
    params: Option<Node>,
    counts_reads: bool,
    /// The locals of inlined functions come after these.
    own_locals: usize,
    /// For each object, the slots that the body has branched on.
    tested: FastMap<Path, Slots>,
    out: Outcome,
    span: Span,
}

pub fn run(
    shapes: &Shapes<'_>,
    reentrant: &dyn Fn(Def) -> bool,
    func: &Func,
    body: &Body,
    own_locals: usize,
) -> Outcome {
    let world = shapes.world;
    let mut paths = Paths::new(shapes, body);
    let mut lowering = Lowering {
        shapes,
        reentrant,
        body,
        func,
        paths: &mut paths,
        ops: Vec::new(),
        span: func.span,
        has_assembly: (body.blocks.iter()).any(|it| matches!(it.term, Term::Opaque(_))),
    };
    let mut blocks: Vec<Lowered> = body.blocks.iter().map(|it| lowering.block(it)).collect();
    let params = Some(Node::Params(func.implements.unwrap_or(func.def))).filter(|&it| {
        shapes
            .node(it)
            .is_some_and(|it| it.len() == func.inputs.len())
    });
    let mut start = State::new();
    for (local, decl) in (0..).zip(&body.locals) {
        let slot = params
            .filter(|_| body.is_arg(local))
            .and_then(|it| shapes.node(it));
        if slot.is_some_and(|it| it[local as usize - 1].domain == shapes.domain(decl.ty)) {
            let path = paths.of(&Place::local(local));
            start
                .vals
                .insert(path, Val::Alias((PARAMS, local - 1), Map::Same));
        }
        if body.is_arg(local) && shapes.entry(func.def, local).is_some() {
            let object = paths.of(&Place::local(local).project(&[Proj::Deref]));
            start.objects.insert(
                object,
                Object::Entry {
                    arg: local,
                    stale: Slots::default(),
                },
            );
        }
    }
    let relevant = prune(shapes, &mut blocks, &paths);
    start.vals.0.retain(|it| relevant[it.0 as usize]);
    let is_debug = func
        .implements
        .is_some_and(|it| world.path(it) == "core::fmt::Debug::fmt");
    let mut run = Run {
        shapes,
        func,
        body,
        paths,
        params,
        counts_reads: !is_debug && !world.def(func.def).flags.has(DefFlags::DERIVED),
        own_locals,
        tested: FastMap::default(),
        out: Outcome::default(),
        span: func.span,
    };
    if blocks.iter().all(|it| it.ops.is_empty()) {
        run.out.calls = blocks.iter().filter_map(|it| it.calls).collect();
    } else {
        run.follow(&blocks, start);
    }
    run.out
}

/// Drops the operations on values that no group depends on.
fn prune(shapes: &Shapes<'_>, blocks: &mut [Lowered], paths: &Paths<'_>) -> Vec<bool> {
    let mut leader: Vec<Path> = (0..paths.len() as Path).collect();
    fn find(leader: &mut [Path], mut path: Path) -> Path {
        while leader[path as usize] != path {
            leader[path as usize] = leader[leader[path as usize] as usize];
            path = leader[path as usize];
        }
        path
    }
    let (mut wanted, mut tested, mut holds) = (Vec::new(), Vec::new(), vec![false; paths.len()]);
    wanted.extend((0..paths.len() as Path).filter(|&it| paths[it].slot.is_some()));
    let mut has_sink = false;
    for block in blocks.iter() {
        for (op, _) in &block.ops {
            match *op {
                Op::Write(a, Src::Path(b, _))
                | Op::Implies {
                    of: a, other: b, ..
                } => {
                    let (a, b) = (find(&mut leader, a), find(&mut leader, b));
                    leader[a as usize] = b;
                }
                Op::Carry { to, from, .. } => {
                    [to, from].iter().for_each(|&it| holds[it as usize] = true)
                }
                Op::Show(_, ref srcs) => wanted.extend(srcs.iter().filter_map(|it| match it {
                    Src::Path(path, _) => Some(*path),
                    Src::Set(_) => None,
                })),
                _ => {}
            }
            has_sink |= matches!(
                op,
                Op::Show(..) | Op::Forward { .. } | Op::Enter { .. } | Op::Read(_) | Op::Build(_)
            ) || matches!(*op, Op::Write(to, _) | Op::Blur(to) if paths[to].slot.is_some());
        }
        if let Exit::Switch(on, _) = block.exit {
            tested.push(on);
        }
    }
    let mut weight = vec![0u32; paths.len()];
    wanted
        .iter()
        .for_each(|&it| weight[find(&mut leader, it) as usize] += 2);
    (tested.iter()).for_each(|&it| weight[find(&mut leader, it) as usize] += 1);
    let relevant: Vec<bool> = (0..paths.len() as Path)
        .map(|it| has_sink && weight[find(&mut leader, it) as usize] >= 2)
        .collect();
    for path in (0..paths.len() as Path).rev() {
        holds[path as usize] |= relevant[path as usize] || paths[path].node.is_some();
        if let Some(parent) = paths[path].parent {
            holds[parent as usize] |= holds[path as usize];
        }
    }
    for block in blocks {
        block.ops.retain_mut(|(op, _)| match op {
            _ if !has_sink => false,
            Op::Write(to, src) => {
                if !relevant[*to as usize] {
                    *src = Src::Set(paths[*to].domain.all());
                }
                holds[*to as usize]
            }
            Op::Escape(path, _) => holds[*path as usize] || shapes.carries(paths[*path].ty),
            Op::Blur(path) | Op::Maybe(path, _) | Op::Implies { of: path, .. } => {
                relevant[*path as usize]
            }
            _ => true,
        });
        if let Exit::Switch(on, arms) = &block.exit
            && !relevant[*on as usize]
        {
            block.exit = Exit::Goto(arms.iter().filter(|it| it.0 != 0).map(|it| it.1).collect());
        }
    }
    relevant
}

/// For each block, the locals that it or a later block looks at before assigning to them.
fn live_locals(
    blocks: &[Lowered],
    paths: &Paths<'_>,
    graph: &Graph,
    locals: usize,
) -> Vec<Vec<u64>> {
    let words = locals.div_ceil(64);
    let mut live = vec![vec![0u64; words]; blocks.len()];
    let effects: Vec<Vec<(Local, bool)>> = (blocks.iter())
        .map(|block| {
            let mut effects = Vec::new();
            let of_src = |it: &Src| match *it {
                Src::Path(path, _) => Some((paths[path].root, true)),
                Src::Set(_) => None,
            };
            for (op, _) in &block.ops {
                match op {
                    Op::Write(to, src) => {
                        effects.extend(of_src(src));
                        effects.push((paths[*to].root, paths[*to].parent.is_some()));
                    }
                    Op::Show(_, srcs) => effects.extend(srcs.iter().filter_map(of_src)),
                    Op::Carry { to: a, from: b, .. }
                    | Op::Implies {
                        of: a, other: b, ..
                    } => {
                        effects.extend([(paths[*a].root, true), (paths[*b].root, true)]);
                    }
                    Op::Blur(it)
                    | Op::Maybe(it, _)
                    | Op::Build(it)
                    | Op::Escape(it, _)
                    | Op::Read(it)
                    | Op::Enter {
                        object: Some(it), ..
                    } => {
                        effects.push((paths[*it].root, true));
                    }
                    Op::Reenter | Op::Loosen(_) | Op::Forward { .. } | Op::Enter { .. } => {}
                }
            }
            match block.exit {
                Exit::Switch(on, _) => effects.push((paths[on].root, true)),
                Exit::Return => effects.push((RETURN, true)),
                Exit::Goto(_) => {}
            }
            effects
        })
        .collect();
    let mut changed = true;
    while std::mem::take(&mut changed) {
        for &block in graph.order.iter().rev() {
            let mut now = vec![0u64; words];
            for &next in &graph.successors[block as usize] {
                now.iter_mut()
                    .zip(&live[next as usize])
                    .for_each(|(a, b)| *a |= b);
            }
            for &(local, is_used) in effects[block as usize].iter().rev() {
                let (word, bit) = (&mut now[local as usize / 64], 1 << (local % 64));
                *word = if is_used { *word | bit } else { *word & !bit };
            }
            if now != live[block as usize] {
                live[block as usize] = now;
                changed = true;
            }
        }
    }
    live
}

impl Run<'_> {
    fn follow(&mut self, blocks: &[Lowered], start: State) {
        let graph = Graph::new(self.body);
        let live = live_locals(blocks, &self.paths, &graph, self.body.locals.len());
        let mut entered: Vec<Vec<State>> = vec![Vec::new(); blocks.len()];
        let mut arriving: Vec<Vec<(Block, State)>> = vec![Vec::new(); blocks.len()];
        let mut visits = vec![0; blocks.len()];
        arriving[0].push((Block::MAX, start));
        let mut queue = std::collections::BTreeSet::from([0]);
        while let Some(rank) = queue.pop_first() {
            let block = graph.order[rank as usize];
            let (lowered, at) = (&blocks[block as usize], block as usize);
            let is_head = (graph.predecessors[at].iter()).any(|&it| graph.closes_loop(it, block));
            let mut states: Vec<State> = arriving[at].iter().map(|it| it.1.clone()).collect();
            visits[at] += 1;
            if visits[at] > MAX_VISITS {
                return self.give_up(blocks);
            }
            if is_head {
                states.splice(0..0, entered[at].iter().cloned());
            }
            self.reduce(
                &mut states,
                if is_head && visits[at] > MAX_ROUNDS {
                    1
                } else {
                    MAX_STATES
                },
            );
            if states == entered[at] {
                continue;
            }
            entered[at] = states.clone();
            self.out.calls.extend(lowered.calls);
            for (op, span) in &lowered.ops {
                self.span = *span;
                let mut more = Vec::new();
                states.retain_mut(|state| self.apply(op, state, &mut more));
                if !more.is_empty() {
                    states.append(&mut more);
                    self.reduce(&mut states, MAX_STATES);
                }
            }
            self.span = self.body.block(block).span;
            let exits: Vec<(Option<(Path, Set)>, Block)> = match &lowered.exit {
                Exit::Goto(to) => to.iter().map(|&it| (None, it)).collect(),
                Exit::Switch(on, arms) => arms
                    .iter()
                    .map(|&(set, to)| (Some((*on, set)), to))
                    .collect(),
                Exit::Return => {
                    (states.iter_mut()).for_each(|it| self.forget(it, &|local| local == RETURN));
                    (states.iter_mut()).for_each(|it| self.flush_where(it, |_, _| true));
                    Vec::new()
                }
            };
            for &next in &graph.successors[at] {
                arriving[next as usize].retain(|it| it.0 != block);
            }
            for (test, next) in exits {
                let is_live = |local: Local| {
                    live[next as usize][local as usize / 64] >> (local % 64) & 1 == 1
                };
                for state in &states {
                    let mut state = state.clone();
                    if let Some((on, _)) = test {
                        let ((object, slot), _) = self.read(&state, on);
                        if slot != OWN {
                            self.tested.entry(object).or_default().add(slot);
                        }
                    }
                    if test.is_some_and(|(on, set)| !self.narrow(&mut state, on, set)) {
                        continue;
                    }
                    self.forget(&mut state, &is_live);
                    if graph.closes_loop(block, next) {
                        self.flush_where(&mut state, |_, _| true);
                        self.forget_within(&mut state, &|paths, path| paths[path].is_indexed);
                    }
                    arriving[next as usize].push((block, state));
                    queue.insert(graph.rank[next as usize]);
                }
            }
        }
    }

    fn give_up(&mut self, blocks: &[Lowered]) {
        let objects = (0..self.paths.len() as Path).filter_map(|it| self.paths[it].node);
        self.out.lost.extend(objects);
        for block in blocks {
            self.out.calls.extend(block.calls);
            for (op, _) in &block.ops {
                match *op {
                    Op::Show(node, _) | Op::Forward { to: node, .. } => self.out.lost.push(node),
                    Op::Enter { func, arg, .. } => _ = self.out.plain_entries.insert((func, arg)),
                    _ => {}
                }
            }
        }
    }

    fn reduce(&mut self, states: &mut Vec<State>, limit: usize) {
        let mut waiting = std::mem::take(states).into_iter();
        while waiting.len() > 0 {
            states.extend(waiting.by_ref().take(MAX_COMPARED - states.len()));
            self.reduce_pairwise(states, limit);
        }
    }

    fn reduce_pairwise(&mut self, states: &mut Vec<State>, limit: usize) {
        loop {
            let (all, is_bool) = (
                |key| self.all(key),
                |path| self.paths[path].domain == Domain::Bool,
            );
            let pairs = || (0..states.len()).flat_map(|b| (0..b).map(move |a| (a, b)));
            let exact = pairs().find_map(|(a, b)| {
                let (x, y) = (&states[a], &states[b]);
                let mut one = match (x.covers(y, &all), y.covers(x, &all)) {
                    (true, _) => x.clone(),
                    (_, true) => y.clone(),
                    _ => x.merged(y, &all, &is_bool)?,
                };
                for &(object, slots) in x.peeked.0.iter().chain(&y.peeked.0) {
                    let mut known = one.peeked.get(object).unwrap_or_default();
                    known.add_all(slots);
                    one.peeked.insert(object, known);
                }
                Some((a, b, one))
            });
            let (a, b, one) = match exact {
                Some(exact) => exact,
                None if states.len() <= limit => return,
                None => {
                    let closest =
                        pairs().min_by_key(|&(a, b)| states[a].distance(&states[b], &all));
                    let Some((a, b)) = closest else { return };
                    (a, b, self.join(states[a].clone(), states[b].clone()))
                }
            };
            states[a] = one;
            states.remove(b);
        }
    }

    /// A state that stands for both, and for more.
    fn join(&mut self, mut a: State, mut b: State) -> State {
        self.flush_where(&mut a, |_, _| true);
        self.flush_where(&mut b, |_, _| true);
        let differs = |a: &State, b: &State| -> Vec<Path> {
            let differs = |it: &&(Path, Val)| b.vals.get(it.0) != Some(it.1);
            a.vals.0.iter().filter(differs).map(|it| it.0).collect()
        };
        let (only_a, only_b) = (differs(&a, &b), differs(&b, &a));
        for (state, aliases) in [(&mut a, only_a), (&mut b, only_b)] {
            for path in aliases {
                let set = self.possible(state, path);
                state.vals.remove(path);
                state.set_guard((path, OWN), set, self.paths[path].domain.all());
            }
        }
        a.guards.0.retain_mut(|(key, set)| {
            *set |= b.guards.get(*key).unwrap_or(Set::MAX);
            *set & self.all(*key) != self.all(*key)
        });
        a.objects
            .0
            .retain_mut(|(path, ours)| match (ours, b.objects.get(*path)) {
                (Object::Entry { stale, .. }, Some(Object::Entry { stale: theirs, .. })) => {
                    stale.add_all(theirs);
                    true
                }
                _ => false,
            });
        a
    }

    fn slots(&self, source: Path) -> &[Slot] {
        let node = if source == PARAMS {
            self.params
        } else {
            self.paths[source].node
        };
        node.and_then(|it| self.shapes.node(it)).unwrap_or_default()
    }

    fn all(&self, key: Key) -> Set {
        match key.1 {
            OWN => self.paths[key.0].domain.all(),
            slot => self.slots(key.0)[slot as usize].domain.all(),
        }
    }

    fn guard(&self, state: &State, key: Key) -> Set {
        state.guards.get(key).unwrap_or_else(|| self.all(key))
    }

    fn read(&self, state: &State, path: Path) -> (Key, Map) {
        match (state.vals.get(path), self.paths[path].slot) {
            (Some(Val::Alias(key, map)), _) => (key, map),
            (None, Some(field)) => (field, Map::Same),
            _ => ((path, OWN), Map::Same),
        }
    }

    fn possible(&self, state: &State, path: Path) -> Set {
        let (key, map) = self.read(state, path);
        map.apply(self.guard(state, key))
    }

    /// False if the path cannot be in the set.
    fn narrow(&self, state: &mut State, path: Path, set: Set) -> bool {
        let (key, map) = self.read(state, path);
        let left = self.guard(state, key) & map.sources(set);
        state.set_guard(key, left, self.all(key));
        left != 0
    }

    fn make_own(&self, state: &mut State, path: Path, set: Set) {
        match self.paths[path].slot {
            Some(_) => state.vals.insert(path, Val::Own),
            None => _ = state.vals.remove(path),
        }
        state.set_guard((path, OWN), set, self.paths[path].domain.all());
    }

    /// The key is about to stand for another value, so its aliases need another home.
    fn release(&self, state: &mut State, key: Key) {
        let (guard, aliases) = (self.guard(state, key), state.aliases(key));
        state.guards.remove(key);
        let home = aliases.iter().find(|it| it.1 == Map::Same).map(|it| it.0);
        for (path, map) in aliases {
            match home {
                Some(home) if home != path => state.vals.insert(path, Val::Alias((home, OWN), map)),
                _ => self.make_own(state, path, map.apply(guard)),
            }
        }
    }

    fn write(&mut self, state: &mut State, path: Path, src: Src) {
        self.disturb(state, path);
        let own = (path, OWN);
        let value = match src {
            Src::Set(set) => Err(set),
            Src::Path(from, then) => match self.read(state, from) {
                (key, map) if key == own => Err(map.then(then).apply(self.guard(state, key))),
                (key, map) => Ok((key, map.then(then))),
            },
        };
        self.release(state, own);
        match value {
            Ok((key, map)) => state.vals.insert(path, Val::Alias(key, map)),
            Err(set) => self.make_own(state, path, set),
        }
    }

    /// The path changes, and another name may stand for the same memory.
    fn disturb(&mut self, state: &mut State, path: Path) {
        let info = &self.paths[path];
        let (root, in_cell, is_item) = (info.root, info.in_cell, info.is_item);
        let object = info.slot.map_or(path, |it| it.0);
        if !(in_cell || is_item) || state.objects.get(object) == Some(Object::Built) {
            return;
        }
        let (node, slot) = (self.paths[object].node, info.slot.map(|it| it.1));
        let built = state.objects.clone();
        let is_twin = |paths: &Paths<'_>, it: Path| {
            let other = &paths[it];
            let is_sibling = is_item && other.is_item && other.root == root;
            !paths.is_within(it, object)
                && built.get(it) != Some(Object::Built)
                && match slot {
                    Some(_) => other.node == node && (in_cell || is_sibling),
                    None => is_sibling || in_cell && node.is_some() && other.node == node,
                }
        };
        self.flush_where(state, is_twin);
        self.forget_keys(state, &|key| {
            key.1 != OWN && slot.is_none_or(|it| it == key.1) && is_twin(&self.paths, key.0)
        });
        for (twin, found) in &mut state.objects.0 {
            if let Object::Entry { stale, .. } = found
                && is_twin(&self.paths, *twin)
            {
                match slot {
                    Some(slot) => stale.add(slot),
                    None => *stale = Slots::ALL,
                }
            }
        }
    }

    /// False if the state cannot get past the operation.
    fn apply(&mut self, op: &Op, state: &mut State, more: &mut Vec<State>) -> bool {
        match *op {
            Op::Write(to, src) => {
                let value = match src {
                    Src::Path(from, map) if from != to && self.paths.is_within(from, to) => {
                        Src::Set(map.apply(self.possible(state, from)))
                    }
                    src => src,
                };
                self.flush_where(state, |paths, it| {
                    paths[it].is_indirect && paths.is_within(it, to)
                });
                // The object has been in this state until now.
                if let Some((object, _)) = self.paths[to].slot
                    && state.vals.get(to).is_some()
                {
                    self.flush_where(state, |_, it| it == object);
                }
                state.objects.remove(to);
                self.forget_fields(state, to);
                self.forget_within(state, &|paths, it| it != to && paths.is_within(it, to));
                self.write(state, to, value);
                if let Some((object, slot)) = self.paths[to].slot
                    && let Some(node) = self.paths[object].node
                {
                    let set = self.possible(state, to);
                    self.note_set(node, slot, set);
                    if set.count_ones() == 1
                        && self.paths[object].is_indirect
                        && state.objects.get(object) != Some(Object::Built)
                    {
                        self.out.switched.insert((node, slot));
                    }
                }
            }
            Op::Blur(path) => self.write(state, path, Src::Set(Set::MAX)),
            Op::Maybe(path, set) => {
                if self.possible(state, path) & !set != 0 {
                    more.push(state.clone());
                }
                self.write(state, path, Src::Set(set));
            }
            Op::Implies {
                of,
                when,
                other,
                then,
            } => {
                let mut otherwise = state.clone();
                if self.narrow(&mut otherwise, of, !when) {
                    more.push(otherwise);
                }
                return self.narrow(state, of, when) && self.narrow(state, other, then);
            }
            Op::Build(object) => {
                if state.vals.0.len() + state.guards.0.len() > MAX_FACTS {
                    self.flush_where(state, |_, _| true);
                    *state = State::new();
                }
                state.objects.insert(object, Object::Built);
            }
            Op::Carry { to, from, how } => self.carry(state, to, from, how),
            Op::Escape(outer, m) => {
                self.flush_where(state, |paths, it| paths.is_within(it, outer));
                let changes = |paths: &Paths<'_>, it: Path| {
                    m == Mutability::Mut || paths[it].in_cell || paths.is_shared_below(it, outer)
                };
                if changes(&self.paths, outer) {
                    self.disturb(state, outer);
                    state.objects.remove(outer);
                    self.forget_fields(state, outer);
                }
                self.forget_within(state, &|paths, it| {
                    it != outer && paths.is_within(it, outer) && changes(paths, it)
                });
            }
            Op::Loosen(path) => {
                let Some((object, slot)) = self.paths[path].slot else {
                    return true;
                };
                let values = vec![(slot, Err(self.paths[path].domain.all()))];
                if let Some(node) = self.paths[object].node {
                    self.record(&State::new(), Effect::Shows, node, Some(object), values);
                }
            }
            Op::Reenter => {
                let cells = state.vals.0.iter().map(|it| &self.paths[it.0]);
                let cells = cells.filter(|it| it.in_cell).filter_map(|it| it.slot);
                let with_cells: Vec<Path> = cells.map(|it| it.0).collect();
                self.flush_where(state, |paths, it| {
                    paths[it].is_indirect || with_cells.contains(&it)
                });
                self.forget_within(state, &|paths, it| paths[it].in_cell);
                let in_cell = |key: &Key| {
                    key.1 != OWN && key.0 != PARAMS && self.slots(key.0)[key.1 as usize].is_cell
                };
                let aliased = state.aliased();
                let cells: Vec<Key> = (state.guards.0.iter().map(|it| it.0))
                    .chain(aliased)
                    .filter(in_cell)
                    .collect();
                cells.into_iter().for_each(|it| self.release(state, it));
                for (path, object) in &mut state.objects.0 {
                    if let Object::Entry { stale, .. } = object {
                        let cells = (0..).zip(self.slots(*path)).filter(|it| it.1.is_cell);
                        cells.for_each(|it| stale.add(it.0));
                    }
                }
            }
            Op::Read(path) => {
                let Some((object, slot)) = self.paths[path].slot else {
                    return true;
                };
                if !self.written(state, object).is_empty() {
                    let mut peeked = state.peeked.get(object).unwrap_or_default();
                    peeked.add(slot);
                    state.peeked.insert(object, peeked);
                    if peeked.len() > 1 {
                        self.record_object(state, object, Effect::ShowsPart(peeked));
                    }
                }
                if !self.counts_reads {
                    return true;
                }
                match (self.is_plain(state, object), self.paths[object].node) {
                    (true, Some(node)) => _ = self.out.plain_reads.insert((node, slot)),
                    (_, node) => {
                        if let Some(node) = node
                            && state.objects.get(object) != Some(Object::Built)
                        {
                            self.out
                                .tested_reads
                                .entry((node, slot))
                                .or_insert(self.span);
                        }
                        let tested = self.tested.get(&object).copied().unwrap_or_default();
                        self.record_object(state, object, Effect::Reads(slot, tested));
                    }
                }
            }
            Op::Enter { func, arg, object } => match object {
                Some(object) if !self.is_plain(state, object) => {
                    self.record_object(state, object, Effect::Enters(func, arg))
                }
                _ => _ = self.out.plain_entries.insert((func, arg)),
            },
            Op::Show(node, ref srcs) => {
                let value = |src: &Src| match *src {
                    Src::Set(set) => Err(set),
                    Src::Path(path, then) => {
                        let (key, map) = self.read(state, path);
                        Ok((key, map.then(then)))
                    }
                };
                let values: Vec<(u32, Value)> = (0..).zip(srcs.iter().map(value)).collect();
                for &(slot, value) in &values {
                    let set = value.map(|(key, map)| map.apply(self.guard(state, key)));
                    self.note_set(node, slot, set.unwrap_or_else(|set| set));
                }
                self.record(state, Effect::Shows, node, None, values);
            }
            Op::Forward { to, from } => {
                let found = vec![Found {
                    source: Source::Node(from),
                    guards: Vec::new(),
                }];
                let (effect, base, span) = (Effect::Shows, Base::Built, self.span);
                let slots = 0..self.shapes.node(to).map_or(0, <[Slot]>::len) as u32;
                let exprs = slots
                    .map(|slot| {
                        (
                            slot,
                            Expr::Of {
                                found: 0,
                                slot,
                                map: Map::Same,
                            },
                        )
                    })
                    .collect();
                self.out.records.insert(Record {
                    effect,
                    node: to,
                    base,
                    found,
                    exprs,
                    span,
                });
            }
        }
        true
    }

    fn note_set(&mut self, node: Node, slot: u32, set: Set) {
        let slots = self.shapes.node(node).unwrap_or_default();
        let set = set & slots[slot as usize].domain.all();
        for class in classes(set) {
            let here = (set.count_ones(), self.span);
            let known = self.out.set_at.entry((node, slot, class)).or_insert(here);
            *known = here.min(*known);
        }
    }

    fn is_plain(&self, state: &State, object: Path) -> bool {
        state.objects.get(object).is_none()
            && !(state.guards.0.iter()).any(|it| it.0.0 == object && it.0.1 != OWN)
            && self.written(state, object).is_empty()
    }

    /// The fields of the object that the body has written and not shown yet.
    fn written(&self, state: &State, object: Path) -> Vec<(u32, Path)> {
        let field = |&(path, _): &(Path, Val)| {
            let (of, slot) = self.paths[path].slot?;
            (of == object).then_some((slot, path))
        };
        state.vals.0.iter().filter_map(field).collect()
    }

    fn record_object(&mut self, state: &State, object: Path, effect: Effect) {
        let Some(node) = self.paths[object].node else {
            return;
        };
        let is_flag = |slot: u32| self.slots(object)[slot as usize].domain.is_flag();
        let values = (self.written(state, object).into_iter())
            .filter(|it| matches!(effect, Effect::Shows | Effect::ShowsPart(_)) || is_flag(it.0))
            .map(|(slot, path)| (slot, Ok(self.read(state, path))))
            .collect();
        let base = (state.objects.get(object) != Some(Object::Built)).then_some(object);
        self.record(state, effect, node, base, values);
    }

    fn record(
        &mut self,
        state: &State,
        effect: Effect,
        node: Node,
        base: Option<Path>,
        values: Vec<(u32, Value)>,
    ) {
        let mut sources: Vec<(Path, bool)> = base.iter().map(|&it| (it, false)).collect();
        let mut exprs = Vec::new();
        for &(slot, value) in &values {
            let is_shared = |key| {
                values
                    .iter()
                    .filter(|it| matches!(it.1, Ok((other, _)) if other == key))
                    .count()
                    > 1
            };
            exprs.push((
                slot,
                match value {
                    Err(set) => Expr::Set(set),
                    Ok((key, map)) if key.1 == OWN && !is_shared(key) => {
                        Expr::Set(map.apply(self.guard(state, key)))
                    }
                    Ok((key, map)) => {
                        let source = (key.0, key.1 == OWN);
                        let known = sources.iter().position(|it| *it == source);
                        let found = known.unwrap_or(sources.len()) as u32;
                        sources.extend(known.is_none().then_some(source));
                        Expr::Of {
                            found,
                            slot: if source.1 { 0 } else { key.1 },
                            map,
                        }
                    }
                },
            ));
        }
        if state.guards.0.last().is_some_and(|it| it.0.0 == PARAMS)
            && !sources.contains(&(PARAMS, false))
        {
            sources.push((PARAMS, false));
        }
        let found = |&(path, is_free): &(Path, bool)| {
            if is_free {
                return Some(Found {
                    source: Source::Free,
                    guards: vec![(0, self.guard(state, (path, OWN)))],
                });
            }
            let node = if path == PARAMS {
                self.params
            } else {
                self.paths[path].node
            }?;
            let guards = state
                .guards
                .0
                .iter()
                .filter(|it| it.0.0 == path && it.0.1 != OWN);
            Some(Found {
                source: match state.objects.get(path) {
                    Some(Object::Entry { arg, stale }) => Source::Entry {
                        node,
                        func: self.func.def,
                        arg,
                        stale,
                    },
                    _ => Source::Node(node),
                },
                guards: guards.map(|it| (it.0.1, it.1)).collect(),
            })
        };
        let found = sources.iter().filter_map(found).collect();
        let span = if effect == Effect::Shows {
            self.span
        } else {
            Span::default()
        };
        let base = if base.is_some() {
            Base::Changed
        } else {
            Base::Built
        };
        self.out.records.insert(Record {
            effect,
            node,
            base,
            found,
            exprs,
            span,
        });
    }

    /// Shows the objects that the body has written. From then on they are objects as found.
    fn flush_where(&mut self, state: &mut State, test: impl Fn(&Paths<'_>, Path) -> bool) {
        let mut objects: Vec<Path> = (state.vals.0.iter())
            .filter_map(|it| Some(self.paths[it.0].slot?.0))
            .collect();
        objects.sort_unstable();
        objects.dedup();
        for object in objects {
            if !test(&self.paths, object) {
                continue;
            }
            self.record_object(state, object, Effect::Shows);
            state.peeked.remove(object);
            let written = self.written(state, object);
            let sets: Vec<Set> = written
                .iter()
                .map(|it| self.possible(state, it.1))
                .collect();
            written.iter().for_each(|it| _ = state.vals.remove(it.1));
            for (&(slot, path), set) in written.iter().zip(sets) {
                self.release(state, (object, slot));
                state.set_guard((object, slot), set, self.all((object, slot)));
                state.guards.remove((path, OWN));
                for (alias, map) in state.aliases((path, OWN)) {
                    state.vals.insert(alias, Val::Alias((object, slot), map));
                }
            }
            match state.objects.get(object) {
                Some(Object::Entry { arg, mut stale }) => {
                    written.iter().for_each(|it| stale.add(it.0));
                    state.objects.insert(object, Object::Entry { arg, stale });
                }
                _ => _ = state.objects.remove(object),
            }
        }
    }

    /// Forgets what was found in the fields of the object.
    fn forget_fields(&self, state: &mut State, object: Path) {
        self.forget_keys(state, &|key| key.0 == object && key.1 != OWN);
    }

    fn forget_keys(&self, state: &mut State, test: &dyn Fn(Key) -> bool) {
        let aliased = state.aliased();
        let keys = state.guards.0.iter().map(|it| it.0).chain(aliased);
        let keys: Vec<Key> = keys.filter(|&it| it.0 != PARAMS && test(it)).collect();
        keys.into_iter().for_each(|it| self.release(state, it));
    }

    fn forget_within(&self, state: &mut State, test: &dyn Fn(&Paths<'_>, Path) -> bool) {
        state.vals.0.retain(|it| !test(&self.paths, it.0));
        state.objects.0.retain(|it| !test(&self.paths, it.0));
        state.peeked.0.retain(|it| !test(&self.paths, it.0));
        self.forget_keys(state, &|key| test(&self.paths, key.0));
    }

    /// What a temporary or an inlined function holds is seen where it is read.
    fn was_seen(&self, object: Path) -> bool {
        let (info, root) = (&self.paths[object], self.paths[object].root as usize);
        info.is_indirect || root < self.own_locals && self.body.locals[root].name.is_some()
    }

    /// Forgets what is only reached from dead locals, unless a live value depends on it.
    fn forget(&mut self, state: &mut State, is_live: &impl Fn(Local) -> bool) {
        let objects = state
            .vals
            .0
            .iter()
            .filter_map(|it| Some(self.paths[it.0].slot?.0));
        let gone = objects.filter(|&it| !is_live(self.paths[it].root) && self.was_seen(it));
        let gone: Vec<Path> = gone.collect();
        self.flush_where(state, |_, it| gone.contains(&it));
        let is_dead = |path: Path| path != PARAMS && !is_live(self.paths[path].root);
        state.vals.0.retain(|it| !is_dead(it.0));
        state.objects.0.retain(|it| !is_dead(it.0));
        state.peeked.0.retain(|it| !is_dead(it.0));
        let mut ghosts: Vec<Key> = state.guards.0.iter().map(|it| it.0).collect();
        ghosts.extend(state.aliased());
        for key in ghosts {
            if key.1 != OWN {
                if (key.0 == PARAMS || is_dead(key.0)) && !state.refers_to(key.0) {
                    state.guards.remove(key);
                }
            } else if is_dead(key.0) {
                let aliases = state.aliases(key);
                if aliases.len() < 2 || aliases.iter().any(|it| it.1 == Map::Same) {
                    self.release(state, key);
                }
            }
        }
    }

    fn carry(&mut self, state: &mut State, to: Path, from: Path, how: Transfer) {
        if how == Transfer::Copy {
            self.flush_where(state, |paths, it| paths.is_within(it, from));
        }
        let paths = &mut self.paths;
        let mut moved = |path: Path, is_field: bool| {
            let is_within =
                path != PARAMS && (is_field || path != from) && paths.is_within(path, from);
            let to = is_within.then(|| paths.rebase(path, from, to));
            to.filter(|&it| {
                paths[it].node == paths[path].node && paths[it].domain == paths[path].domain
            })
        };
        let old = state.clone();
        for &(key, set) in &old.guards.0 {
            if let Some(path) = moved(key.0, key.1 != OWN) {
                state.guards.insert((path, key.1), set);
                if how == Transfer::Move {
                    state.guards.remove(key);
                }
            }
        }
        if how == Transfer::Copy {
            return;
        }
        for &(path, object) in &old.objects.0 {
            if let Some(new) = moved(path, true) {
                state.objects.remove(path);
                state.objects.insert(new, object);
            }
        }
        for &(path, slots) in &old.peeked.0 {
            if let Some(new) = moved(path, true) {
                state.peeked.remove(path);
                state.peeked.insert(new, slots);
            }
        }
        for &(path, val) in &old.vals.0 {
            let val = match val {
                Val::Alias(key, map) => {
                    Val::Alias((moved(key.0, key.1 != OWN).unwrap_or(key.0), key.1), map)
                }
                Val::Own => Val::Own,
            };
            state.vals.remove(path);
            state.vals.insert(moved(path, false).unwrap_or(path), val);
        }
    }
}
