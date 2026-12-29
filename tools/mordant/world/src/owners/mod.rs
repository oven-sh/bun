//! Who has to release or settle what no destructor looks after: pointers, descriptors, promises.

pub mod facts;
pub mod graph;
pub mod known;
pub mod walk;

use std::sync::OnceLock;

use crate::flow::Site;
use crate::ir::*;
use crate::{Config, FastMap, FastSet, World, parallel};
use graph::{Call, Edge, End, Flow, Link, Node, read, value, written};
use known::{Known, Role};
use walk::Token;

/// What can become of a value. The two ranges have a bit for each slot of the function.
pub type Fate = u64;
pub const RELEASED: Fate = 1;
/// Something in it is released.
const EMPTIED: Fate = 2;
/// Of an effect: it is this body that releases it.
pub const CLOSED: Fate = 8 | RELEASED;
/// Handed to code or memory that is out of sight.
const LOST: Fate = 4;
pub const RETURNED: Fate = 16;
const RETURNED_PART: Fate = 32;
const RETURNED_WRAPPED: Fate = 64;
const RETURNED_BEHIND: Fate = 128;
pub const ANY_RETURNED: Fate = 15 * RETURNED;
const SLOTS: usize = 24;
/// Written through the slot, as it is or inside of something.
const OUT: Fate = ((1 << SLOTS) - 1) << 16;
const OUT_LOOSE: Fate = OUT << SLOTS;

fn when(fate: Fate, any: Fate, then: Fate) -> Fate {
    if fate & any != 0 { then } else { 0 }
}

/// The fate of what is at the start of the link.
fn through(link: Link, fate: Fate) -> Fate {
    let part = RETURNED | RETURNED_PART;
    match link {
        Link::Same => fate,
        Link::Part => loosen(fate & !part) & !EMPTIED | when(fate, part, RETURNED_PART),
        Link::Wrapped => loosen(fate),
    }
}

fn loosen(fate: Fate) -> Fate {
    when(fate, RELEASED | EMPTIED | LOST, LOST)
        | when(fate, RELEASED | EMPTIED, EMPTIED)
        | when(fate, ANY_RETURNED, RETURNED_WRAPPED)
        | fate & OUT_LOOSE
        | (fate & OUT) << SLOTS
}

fn slots_in(fate: Fate, range: Fate) -> impl Iterator<Item = usize> {
    let bits = (fate & range) >> range.trailing_zeros();
    (0..SLOTS).filter(move |it| bits >> it & 1 != 0)
}

/// Something that happens to whatever arrives at `node`.
#[derive(Clone, Copy)]
pub struct Effect {
    pub node: Node,
    pub fate: Fate,
    pub at: Site,
}

/// A body's flow with what its callees do filled in.
pub struct Linked<'a> {
    pub flow: &'a Flow,
    pub edges: Vec<Edge>,
    pub effects: Vec<Effect>,
    pub fates: Vec<Fate>,
}

impl Linked<'_> {
    /// The nodes that a value at one of `seeds` can get to.
    pub fn reach(&self, seeds: &[Node], follows: impl Fn(&Edge) -> bool) -> Vec<bool> {
        let (mut seen, mut changed) = (vec![false; self.fates.len()], true);
        seeds.iter().for_each(|&it| seen[it as usize] = true);
        while std::mem::take(&mut changed) {
            for it in self.edges.iter().filter(|it| follows(it)) {
                changed |=
                    seen[it.from as usize] && !std::mem::replace(&mut seen[it.to as usize], true);
            }
        }
        seen
    }

    /// The nodes that what arrives at `node` can come from, by links no looser than `loosest`.
    pub fn sources(&self, node: Node, loosest: Link) -> Vec<Node> {
        let (mut found, mut next) = (vec![node], 0);
        while let Some(&to) = found.get(next) {
            for it in (self.edges.iter()).filter(|it| it.to == to && it.link <= loosest) {
                if !graph::is_written(it.from) && !found.contains(&it.from) {
                    found.push(it.from);
                }
            }
            next += 1;
        }
        found
    }
}

/// A function that something of interest can get to.
#[derive(Default)]
struct Entry {
    flow: OnceLock<Option<Flow>>,
    /// What it gets from, or gives to, a function with a role.
    seeds: Vec<Node>,
    /// A bit for each slot that a caller fills with something that is followed.
    filled: u32,
    /// How many calls further that is followed. What gets out of range is lost.
    range: u32,
    slots: Slots,
    users: FastSet<Def>,
}

/// The fate of the value of each slot, and of what is read through it.
type Slots = Vec<[Fate; 2]>;
const RANGE: u32 = 8;

pub struct Owners<'a> {
    pub world: &'a World,
    known: Known,
    entries: FastMap<Def, Entry>,
    /// The roles that functions pass on from their callees to their callers.
    inferred: FastSet<(Def, Role)>,
    /// The functions that call one with a role.
    roots: Vec<Def>,
}

impl<'a> Owners<'a> {
    pub fn new(world: &'a World, config: &Config) -> Owners<'a> {
        let mut owners = Owners {
            world,
            known: Known::new(world, config),
            entries: FastMap::default(),
            inferred: FastSet::default(),
            roots: Vec::new(),
        };
        owners.pass_on(&[Role::Observe]);
        owners.pass_on(&[Role::Acquire, Role::Promise, Role::Settle]);
        owners.roots.sort_unstable();
        owners.roots.dedup();
        owners
    }

    fn pass_on(&mut self, roles: &[Role]) {
        let known = (self.known.roles.iter()).filter(|it| roles.contains(it.1));
        let mut new: Vec<Def> = known.map(|it| *it.0).collect();
        let first = self.roots.len();
        while !new.is_empty() {
            let callers = new.iter().flat_map(|&it| self.world.calls().callers(it));
            let mut callers: Vec<Def> = callers.map(|it| it.0).collect();
            callers.sort_unstable();
            callers.dedup();
            let mut dirty = Vec::new();
            for (def, seeds) in parallel(&callers, |&it| (it, self.seeds(it))) {
                self.entries.entry(def).or_default().seeds = seeds.unwrap_or_default();
                self.widen(def, RANGE, &mut dirty);
            }
            self.solve(dirty);
            let round = self.roots.len();
            self.roots.extend(callers);
            new = self.infer_from(round, roles);
            if new.is_empty() {
                // This pass may have widened what an earlier root calls.
                new = self.infer_from(first, roles);
            }
        }
    }

    /// The roots from that one on that get a role they did not have.
    fn infer_from(&mut self, first: usize, roles: &[Role]) -> Vec<Def> {
        let found = parallel(&self.roots[first..], |&it| {
            self.infer(it, roles).unwrap_or_default()
        });
        let found = (found.into_iter().flatten()).filter(|&it| self.inferred.insert(it));
        found.map(|it| it.0).collect()
    }

    /// The bodies that someone wrote, and that call a function with a role.
    pub fn each_root<T: Send>(
        &self,
        visit: impl Fn(&Body, &Linked<'_>) -> Vec<T> + Sync,
    ) -> impl Iterator<Item = T> {
        let visit = |&def: &Def| {
            let is_derived = self.world.def(def).flags.has(DefFlags::DERIVED);
            let is_judged = !is_derived && !self.known.roles.contains_key(&def);
            let body = self.world.body(def).filter(|_| is_judged)?;
            Some(visit(&body, &self.link(def)?))
        };
        parallel(&self.roots, visit).into_iter().flatten().flatten()
    }

    /// Whether the callee has the role, or passes on what one with the role does.
    pub fn has_role(&self, callee: &Callee, role: Role) -> bool {
        match self.known.role(callee) {
            Some(it) => it == role,
            None => (callee.resolved()).is_some_and(|it| self.inferred.contains(&(it, role))),
        }
    }

    /// The calls of functions with the role.
    pub fn calls_as<'b>(
        &self,
        role: Role,
        body: &'b Body,
    ) -> impl Iterator<Item = (Site, &'b Callee, &'b [Operand], &'b Place)> {
        let is_raw = |it| self.known.is_raw(self.world, it);
        let is_bare = move |it| self.world.as_adt(it).is_none() || self.world.mentions(it, &is_raw);
        body.each_block().filter_map(move |(block, data)| {
            let index = data.stmts.len() as u32;
            match &data.term {
                Term::Call {
                    callee, args, dest, ..
                } if self.has_role(callee, role)
                    && (role != Role::Acquire || is_bare(self.world.place_ty(body, dest))) =>
                {
                    Some((Site { block, index }, callee, &args[..], dest))
                }
                _ => None,
            }
        })
    }

    fn seeds(&self, def: Def) -> Option<Vec<Node>> {
        let body = &self.world.body(def)?;
        let made = [Role::Acquire, Role::Promise].map(|it| self.calls_as(it, body));
        let made = made.into_iter().flatten().map(|it| it.3.local);
        Some(made.flat_map(|it| [value(it), read(it)]).collect())
    }

    /// Follows the seeds into the functions that they get to, until all is known of them.
    fn solve(&mut self, mut dirty: Vec<Def>) {
        while !dirty.is_empty() {
            dirty.sort_unstable();
            dirty.dedup();
            let done = parallel(&dirty, |&it| Some((it, self.summarise(it)?)));
            dirty.clear();
            let mut further = Vec::new();
            for (def, (_, used)) in done.iter().flatten() {
                let range = self.entries.get(def).map_or(0, |it| it.range - 1);
                for &(callee, filled) in used.iter().filter(|_| range > 0) {
                    let entry = self.entries.entry(callee).or_default();
                    entry.users.insert(*def);
                    dirty.extend((filled & !entry.filled != 0).then_some(callee));
                    entry.filled |= filled;
                    further.extend((range > entry.range).then_some((callee, range)));
                }
            }
            for (def, (slots, _)) in done.into_iter().flatten() {
                let entry = self.entries.entry(def).or_default();
                if std::mem::replace(&mut entry.slots, slots) != entry.slots {
                    dirty.extend(&entry.users);
                }
            }
            for (def, range) in further {
                self.widen(def, range, &mut dirty);
            }
        }
    }

    /// Starts the function over with that range. At the edge of the range it lost what it passed
    /// on, and a summary only ever gains fates, so those above it start over too.
    fn widen(&mut self, def: Def, range: u32, dirty: &mut Vec<Def>) {
        let entry = self.entries.entry(def).or_default();
        let was_at_edge = entry.range == 1 && range > 1;
        entry.range = range.max(entry.range);
        let (mut queue, mut seen) = (vec![def], FastSet::default());
        while let Some(it) = queue.pop() {
            let entry = self.entries.entry(it).or_default();
            entry.slots.clear();
            dirty.push(it);
            queue.extend(
                entry
                    .users
                    .iter()
                    .filter(|&&it| was_at_edge && seen.insert(it)),
            );
        }
    }

    /// The fates of the slots, and the slots of other functions that they depend on.
    fn summarise(&self, def: Def) -> Option<(Slots, Vec<(Def, u32)>)> {
        let (entry, linked) = (self.entries.get(&def)?, self.link(def)?);
        let slots = || (0..SLOTS).zip(linked.flow.slots.iter().copied());
        let is_filled = |n: usize| entry.filled >> n & 1 != 0;
        let given = slots().filter(|it| is_filled(it.0));
        let given = given.flat_map(|it| [value(it.1), read(it.1)]);
        let seeds: Vec<Node> = given.chain(entry.seeds.iter().copied()).collect();
        let near = linked.reach(&seeds, |_| true);
        let is_near = |it: Local| near[value(it) as usize] || near[read(it) as usize];
        let mut used = Vec::new();
        for call in &linked.flow.calls {
            let args = (call.first_slot..SLOTS).zip(&call.args);
            let filled = args.filter(|it| it.1.is_some_and(is_near));
            let filled = filled.fold(0, |all, it| all | 1 << it.0);
            used.extend((call.targets.iter().map(|&it| (it, filled))).filter(|it| it.1 != 0));
        }
        for &(node, end, _) in &linked.flow.ends {
            if let (End::Guard(drop), true) = (end, near[node as usize]) {
                used.push((drop, 1));
            }
        }
        let fates = |(n, it): (usize, Local)| {
            let known = entry.slots.get(n).unwrap_or(&[0; 2]);
            let of = |node| Fate::from(is_filled(n)) * linked.fates[node as usize];
            [known[0] | of(value(it)), known[1] | of(read(it))]
        };
        Some((slots().map(fates).collect(), used))
    }

    fn slots(&self, def: Def) -> &[[Fate; 2]] {
        self.entries.get(&def).map_or(&[], |it| &it.slots)
    }

    fn link(&self, def: Def) -> Option<Linked<'_>> {
        let entry = self.entries.get(&def)?;
        let (world, func) = (self.world, self.world.func(def)?);
        let new = || Some(Flow::new(world, &self.known, func, &world.body(def)?));
        let (flow, in_range) = (entry.flow.get_or_init(new).as_ref()?, entry.range > 1);
        let (mut edges, mut effects) = (flow.edges.clone(), Vec::new());
        for &(node, end, at) in &flow.ends {
            let fate = match end {
                End::Release => CLOSED,
                End::Unknown => LOST,
                End::Guard(_) if !in_range => LOST,
                End::Guard(it) => loosen(self.slots(it).first().map_or(0, |it| it[1])) & EMPTIED,
            };
            effects.push(Effect { node, fate, at });
        }
        for call in &flow.calls {
            self.apply(call, in_range, &mut edges, &mut effects);
        }
        let mut fates = vec![0; flow.locals as usize * 3];
        *fates.get_mut(value(RETURN) as usize)? = RETURNED;
        fates[read(RETURN) as usize] = RETURNED_BEHIND;
        for (slot, &local) in flow.slots.iter().enumerate() {
            fates[written(local) as usize] = if slot < SLOTS { 1 << (16 + slot) } else { LOST };
        }
        (effects.iter()).for_each(|it| fates[it.node as usize] |= it.fate);
        let mut changed = true;
        while std::mem::take(&mut changed) {
            for edge in edges.iter().rev() {
                let fate = through(edge.link, fates[edge.to as usize]);
                let known = &mut fates[edge.from as usize];
                changed |= std::mem::replace(known, *known | fate) != *known;
            }
        }
        Some(Linked {
            flow,
            edges,
            effects,
            fates,
        })
    }

    fn apply(&self, call: &Call, in_range: bool, edges: &mut Vec<Edge>, all: &mut Vec<Effect>) {
        let at = call.at;
        let mut add = |from: Node, mut fate: Fate| {
            let mut edge = |to, link| edges.push(Edge { from, to, link, at });
            for (bit, to, link) in [
                (RETURNED, value(call.dest), Link::Same),
                (RETURNED_PART, value(call.dest), Link::Part),
                (RETURNED_WRAPPED, value(call.dest), Link::Wrapped),
                (RETURNED_BEHIND, read(call.dest), Link::Same),
            ] {
                if fate & bit != 0 {
                    edge(to, link);
                }
            }
            for (range, link) in [(OUT, Link::Same), (OUT_LOOSE, Link::Wrapped)] {
                for slot in slots_in(fate, range) {
                    let arg = slot.checked_sub(call.first_slot);
                    match arg.and_then(|it| *call.args.get(it)?) {
                        Some(to) => edge(written(to), link),
                        None => fate |= LOST,
                    }
                }
            }
            let (node, fate) = (from, fate & (RELEASED | EMPTIED | LOST));
            all.push(Effect { node, fate, at });
        };
        for (slot, arg) in (call.first_slot..).zip(&call.args) {
            let Some(arg) = *arg else { continue };
            for &target in &call.targets {
                let fates = match in_range && slot < SLOTS {
                    true => self.slots(target).get(slot).unwrap_or(&[0; 2]),
                    false => &[LOST; 2],
                };
                add(value(arg), fates[0]);
                add(read(arg), fates[1]);
            }
        }
    }

    /// The roles that the function passes on to its callers.
    fn infer(&self, def: Def, roles: &[Role]) -> Option<Vec<(Def, Role)>> {
        let (world, body, linked) = (self.world, &self.world.body(def)?, self.link(def)?);
        let fate = |it: Local| linked.fates[value(it) as usize] | linked.fates[read(it) as usize];
        let seen =
            || (self.calls_as(Role::Observe, body)).filter_map(|it| it.2.first()?.as_local());
        let is_open = |made: Local| {
            let token = Token::new(&linked, &[value(made), read(made)]);
            fate(made) & ANY_RETURNED != 0 && !seen().any(|it| token.is(it))
        };
        let is_first = |it| linked.sources(value(it), Link::Part).contains(&value(1));
        let passes_on = |&role: &Role| match role {
            _ if self.calls_as(role, body).next().is_none() => false,
            Role::Acquire => self.returns_only(body, &linked),
            Role::Promise => {
                self.calls_as(role, body).any(|it| is_open(it.3.local))
                    && (1..=body.arg_count).all(|it| fate(it) & RETURNED == 0)
            }
            Role::Observe => seen().any(is_first),
            _ => body.is_arg(1) && self.holds_promise(world.peel_refs(body.locals[1].ty), 0),
        };
        Some((roles.iter().copied().filter(passes_on).map(|it| (def, it))).collect())
    }

    /// Whether a value of the type has something to settle in its own bytes.
    fn holds_promise(&self, ty: Ty, depth: u32) -> bool {
        let Some(adt) = self.world.as_adt(ty).and_then(|it| self.world.adt(it.0)) else {
            return false;
        };
        let mut fields = adt.variants.iter().flat_map(|it| &it.fields);
        self.known.promises.contains(&adt.def)
            || depth < 2
                && adt.drop.is_none()
                && fields.any(|it| self.holds_promise(it.ty, depth + 1))
    }

    /// Whether the result is what the body acquires, and never what someone else owns.
    fn returns_only(&self, body: &Body, linked: &Linked<'_>) -> bool {
        let (world, result) = (self.world, body.locals[RETURN as usize].ty);
        let adt = |it| world.as_adt(it).and_then(|it| world.adt(it.0));
        let has_raw = |it| world.mentions(it, &|it| self.known.is_raw(world, it));
        let sources = linked.sources(value(RETURN), Link::Same);
        let is_source = |it: Node| {
            let ty = body.locals.get(it as usize / 3).map(|it| it.ty);
            sources.contains(&it) && (!has_raw(result) || ty.is_none_or(has_raw))
        };
        let made = (self.calls_as(Role::Acquire, body)).map(|it| value(it.3.local));
        let made: Vec<Node> = made.filter(|it| sources.contains(it)).collect();
        let same = linked.reach(&made, |it| it.link == Link::Same);
        let is_other = |(block, data): (Block, &BlockData)| {
            let Term::Call { callee, dest, .. } = &data.term else {
                return false;
            };
            let to = value(dest.local);
            let passes = |it: &Edge| (it.at.block, it.to) == (block, to) && same[it.from as usize];
            let makes_none = (callee.named()).is_some_and(|it| {
                !world.is_member(it) && matches!(world.name(it), "from_residual" | "null_mut")
            });
            let has_source = |it: &Edge| (it.at.block, it.to, it.link) == (block, to, Link::Same);
            let is_library = callee.resolved().is_some_and(|it| !world.is_member(it));
            is_source(to)
                && !(makes_none || self.has_role(callee, Role::Acquire))
                && !(linked.edges.iter()).any(|it| passes(it) || is_library && has_source(it))
        };
        let is_lent = |&it: &Node| it % 3 == 1 || linked.flow.slots.contains(&(it / 3));
        let is_loose =
            |it: &Edge| it.link != Link::Same && is_source(it.to) && !made.contains(&it.to);
        !made.is_empty()
            && !world.mentions(result, &|it| adt(it).is_some_and(|it| it.drop.is_some()))
            && !sources.iter().any(is_lent)
            && !linked.edges.iter().any(is_loose)
            && !body.each_block().any(is_other)
            && (made.iter()).all(|&it| Token::new(linked, &[it]).is_only_returned())
    }
}
