//! The shape of one body: which block leads where, and where a value comes from.

use crate::World;
use crate::ir::*;

/// A statement, or the terminator if `index` is the number of statements.
#[derive(Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Debug)]
pub struct Site {
    pub block: Block,
    pub index: u32,
}

pub struct Graph {
    pub successors: Vec<Vec<Block>>,
    pub predecessors: Vec<Vec<Block>>,
    /// Every block before its successors, apart from the edges that close a loop.
    pub order: Vec<Block>,
    /// Where each block is in `order`.
    pub rank: Vec<u32>,
    idom: Vec<Block>,
}

impl Graph {
    pub fn new(body: &Body) -> Graph {
        Graph::of(
            body.blocks.iter().map(|it| it.term.successors()).collect(),
            0,
        )
    }

    /// With the edges turned around, from one more block that follows every `return`. A block
    /// then dominates the blocks that cannot return without it.
    pub fn reversed(body: &Body) -> Graph {
        let mut edges = Graph::new(body).predecessors;
        let returns = (body.each_block()).filter(|it| matches!(it.1.term, Term::Return));
        edges.push(returns.map(|it| it.0).collect());
        Graph::of(edges, body.blocks.len() as Block)
    }

    fn of(successors: Vec<Vec<Block>>, start: Block) -> Graph {
        let len = successors.len();
        let mut predecessors = vec![Vec::new(); len];
        for (from, to) in (0..).zip(&successors) {
            to.iter()
                .for_each(|&it| predecessors[it as usize].push(from));
        }
        let (mut order, mut seen, mut stack) = (Vec::new(), vec![false; len], vec![(start, 0)]);
        seen[start as usize] = true;
        while let Some((block, next)) = stack.pop() {
            match successors[block as usize].get(next) {
                None => order.push(block),
                Some(&to) => {
                    stack.push((block, next + 1));
                    if !std::mem::replace(&mut seen[to as usize], true) {
                        stack.push((to, 0));
                    }
                }
            }
        }
        order.reverse();
        let mut rank = vec![u32::MAX; len];
        (0..).zip(&order).for_each(|(n, &it)| rank[it as usize] = n);
        let mut idom = vec![Block::MAX; len];
        idom[start as usize] = start;
        let mut changed = true;
        while std::mem::take(&mut changed) {
            for &block in &order[1..] {
                let known = predecessors[block as usize].iter().copied();
                let common =
                    (known.filter(|&it| idom[it as usize] != Block::MAX)).reduce(|mut a, mut b| {
                        while a != b {
                            if rank[a as usize] > rank[b as usize] {
                                a = idom[a as usize];
                            } else {
                                b = idom[b as usize];
                            }
                        }
                        a
                    });
                if let Some(common) = common {
                    changed |= std::mem::replace(&mut idom[block as usize], common) != common;
                }
            }
        }
        Graph {
            successors,
            predecessors,
            order,
            rank,
            idom,
        }
    }

    /// Whether every path from the start to `b` goes through `a`.
    pub fn dominates(&self, a: Block, mut b: Block) -> bool {
        if self.idom[b as usize] == Block::MAX {
            return false;
        }
        while self.rank[b as usize] > self.rank[a as usize] {
            b = self.idom[b as usize];
        }
        a == b
    }

    pub fn immediate_dominator(&self, block: Block) -> Option<Block> {
        Some(self.idom[block as usize]).filter(|&it| it != block && it != Block::MAX)
    }

    pub fn closes_loop(&self, from: Block, to: Block) -> bool {
        self.rank[to as usize] <= self.rank[from as usize]
    }

    /// The blocks that can run after one of `from` ends. The search enters a block that `stops`
    /// accepts, and does not go on from it.
    pub fn reachable_after(&self, from: &[Block], stops: impl Fn(Block) -> bool) -> Vec<bool> {
        let mut seen = vec![false; self.successors.len()];
        let mut queue = from.to_vec();
        while let Some(block) = queue.pop() {
            for &next in &self.successors[block as usize] {
                if !std::mem::replace(&mut seen[next as usize], true) && !stops(next) {
                    queue.push(next);
                }
            }
        }
        seen
    }
}

/// The strongly connected components that have a cycle.
pub fn cycles(edges: &[Vec<u32>]) -> Vec<Vec<u32>> {
    const NEW: u32 = u32::MAX;
    let (mut number, mut low) = (vec![NEW; edges.len()], vec![NEW; edges.len()]);
    let (mut open, mut is_open) = (Vec::new(), vec![false; edges.len()]);
    let (mut found, mut count) = (Vec::new(), 0);
    for start in 0..edges.len() {
        let mut stack = vec![(start, 0)];
        while let Some(&mut (node, ref mut next)) = stack.last_mut() {
            if *next == 0 {
                if number[node] != NEW {
                    break;
                }
                (number[node], low[node], is_open[node]) = (count, count, true);
                open.push(node as u32);
                count += 1;
            }
            *next += 1;
            if let Some(&to) = edges[node].get(*next - 1) {
                if number[to as usize] == NEW {
                    stack.push((to as usize, 0));
                } else if is_open[to as usize] {
                    low[node] = low[node].min(number[to as usize]);
                }
                continue;
            }
            stack.pop();
            if let Some(&(parent, _)) = stack.last() {
                low[parent] = low[parent].min(low[node]);
            }
            if low[node] == number[node] {
                let at = open.iter().rposition(|&it| it as usize == node);
                let component = open.split_off(at.unwrap_or(0));
                (component.iter()).for_each(|&it| is_open[it as usize] = false);
                if component.len() > 1 || edges[node].contains(&(node as u32)) {
                    found.push(component);
                }
            }
        }
    }
    found
}

/// What gives a local its value.
#[derive(Clone, Copy, Debug)]
pub enum Origin<'a> {
    Arg,
    Value(Site, &'a Rvalue),
    Call(Site, &'a Callee, &'a [Operand]),
    /// Assigned more than once, or in parts.
    Many,
}

pub struct Origins<'a> {
    world: &'a World,
    body: &'a Body,
    of: Vec<Origin<'a>>,
}

/// Functions that return a pointer to what their first argument is or points to.
fn passes_through(path: &str) -> Option<Through> {
    Some(match path {
        "core::ops::deref::Deref::deref"
        | "core::ops::deref::DerefMut::deref_mut"
        | "core::ptr::non_null::NonNull::as_ref"
        | "core::ptr::non_null::NonNull::as_mut"
        | "core::cell::UnsafeCell::get"
        | "core::cell::UnsafeCell::get_mut"
        | "core::cell::Cell::as_ptr"
        | "core::cell::Cell::get_mut"
        | "core::mem::maybe_uninit::MaybeUninit::as_ptr"
        | "core::mem::maybe_uninit::MaybeUninit::as_mut_ptr"
        | "core::mem::maybe_uninit::MaybeUninit::assume_init_ref"
        | "core::mem::maybe_uninit::MaybeUninit::assume_init_mut" => Through::Borrowed,
        "core::ptr::non_null::NonNull::as_ptr" => Through::Owned,
        "core::ptr::from_ref" | "core::ptr::from_mut" | "ptr::cast_mut" | "ptr::cast_const" => {
            Through::Same
        }
        _ => return None,
    })
}

enum Through {
    /// `&Wrapper<T>` to a pointer to `T`.
    Borrowed,
    /// `Wrapper<T>` to a pointer to `T`.
    Owned,
    Same,
}

impl<'a> Origins<'a> {
    pub fn new(world: &'a World, body: &'a Body) -> Self {
        let mut of: Vec<Option<Origin<'a>>> = vec![None; body.locals.len()];
        (1..=body.arg_count).for_each(|arg| of[arg as usize] = Some(Origin::Arg));
        let mut assign = |place: &Place, origin| {
            if !place.is_indirect() {
                let known = &mut of[place.local as usize];
                let is_only = known.is_none() && place.proj.is_empty();
                *known = Some(if is_only { origin } else { Origin::Many });
            }
        };
        for (block, data) in body.each_block() {
            for (index, stmt) in (0..).zip(&data.stmts) {
                match &stmt.kind {
                    StmtKind::Assign(_, Rvalue::Aggregate(Aggregate::Closure(def), _))
                        if world.def(*def).kind != DefKind::Closure => {}
                    StmtKind::Assign(to, value) => {
                        assign(to, Origin::Value(Site { block, index }, value));
                    }
                    StmtKind::SetDiscriminant(to, _) => assign(to, Origin::Many),
                    _ => {}
                }
            }
            if let Term::Call {
                callee, args, dest, ..
            } = &data.term
            {
                let index = data.stmts.len() as u32;
                assign(dest, Origin::Call(Site { block, index }, callee, args));
            }
        }
        // Whoever gets `&mut local` can assign to it.
        for stmt in body.blocks.iter().flat_map(|it| &it.stmts) {
            if let StmtKind::Assign(
                _,
                Rvalue::Ref(Mutability::Mut, place) | Rvalue::RawPtr(Mutability::Mut, place),
            ) = &stmt.kind
                && !place.is_indirect()
            {
                of[place.local as usize] = Some(Origin::Many);
            }
        }
        let of = of.into_iter().map(|it| it.unwrap_or(Origin::Many));
        Origins {
            world,
            body,
            of: of.collect(),
        }
    }

    pub fn of(&self, local: Local) -> Origin<'a> {
        self.of[local as usize]
    }

    /// The same memory, named from as far back as single assignments lead: after
    /// `let a = &mut self.b`, `(*a).c` is `self.b.c`.
    pub fn resolve(&self, place: &Place) -> Place {
        match place.proj.split_first() {
            Some((Proj::Deref, rest)) => self.target(place.local).project(rest),
            _ => place.clone(),
        }
    }

    /// Whether [`Origins::resolve`] has another name for `*local`.
    pub fn sees_through(&self, local: Local) -> bool {
        self.target(local).local != local
    }

    /// The place that a pointer operand points to.
    pub fn pointee(&self, operand: &Operand) -> Option<Place> {
        Some(self.resolve(&operand.place()?.project(&[Proj::Deref])))
    }

    /// `*local`, resolved.
    fn target(&self, local: Local) -> Place {
        let plain = || Place::local(local).project(&[Proj::Deref]);
        let typed = |place: Place| {
            let ty = self.world.pointee(self.body.locals[local as usize].ty);
            match ty {
                Some(ty) if ty != self.world.place_ty(self.body, &place) => {
                    place.project(&[Proj::Cast(ty)])
                }
                _ => place,
            }
        };
        // A variable can outlast the value of the field that it is a copy of.
        let is_brief = self.body.locals[local as usize].name.is_none();
        let stable = |operand: &'a Operand| {
            let place = operand.place();
            place.filter(|it| self.is_stable(it) && (is_brief || it.proj.is_empty()))
        };
        let found = match self.of(local) {
            Origin::Value(_, Rvalue::Ref(_, place) | Rvalue::RawPtr(_, place)) => {
                self.is_stable(place).then(|| self.resolve(place))
            }
            Origin::Value(_, Rvalue::Use(from) | Rvalue::Cast(Cast::PtrToPtr, from, _)) => {
                stable(from).map(|it| self.resolve(&it.project(&[Proj::Deref])))
            }
            // `*b` is compiled as a dereference of `b.0`.
            Origin::Value(_, Rvalue::Cast(Cast::BoxDeref, from, _)) => stable(from).map(|it| {
                let the_box = it.prefix(it.proj.len().saturating_sub(1));
                self.copied_from(&the_box).project(&[Proj::Deref])
            }),
            Origin::Call(_, Callee::Fn { def, resolved, .. }, [first, ..])
                if resolved.is_some_and(|it| !self.world.is_member(it)) =>
            {
                let through = passes_through(self.world.path(*def)).zip(stable(first));
                through.map(|(how, from)| match how {
                    Through::Same => self.resolve(&from.project(&[Proj::Deref])),
                    Through::Owned => self.copied_from(from).project(&[Proj::Deref]),
                    Through::Borrowed => {
                        let wrapper = self.resolve(&from.project(&[Proj::Deref]));
                        self.copied_from(&wrapper).project(&[Proj::Deref])
                    }
                })
            }
            _ => None,
        };
        found.map_or_else(plain, typed)
    }

    /// The place that a temporary is a copy of.
    pub fn copied_from(&self, place: &Place) -> Place {
        match self.of(place.local) {
            Origin::Value(_, Rvalue::Use(Operand::Copy(from) | Operand::Move(from)))
                if !place.is_indirect()
                    && self.is_stable(from)
                    && (from.proj.is_empty()
                        || self.body.locals[place.local as usize].name.is_none()) =>
            {
                self.copied_from(from).project(&place.proj)
            }
            _ => self.resolve(place),
        }
    }

    /// A place behind a pointer that is assigned again may be another place by then.
    fn is_stable(&self, place: &Place) -> bool {
        let is_single = |local| !matches!(self.of(local), Origin::Many);
        (!place.is_indirect() || is_single(place.local))
            && place.proj.iter().all(|it| match it {
                Proj::Index(by) => is_single(*by),
                _ => true,
            })
    }
}
