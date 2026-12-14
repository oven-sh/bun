//! Does not write what nobody reads, and not in a loop what can be written behind it.
use super::World;
use super::alias::*;
use super::cfg::{Cfg, frequencies};
use super::func::*;
use super::library::FREE;
use crate::ir::*;

const MOST_PLACES: usize = 24;

/// What is not going to be read before it is written.
#[derive(Clone, Default)]
struct Dead {
    places: Vec<Place>,
    /// All that is local, but for what these read.
    locals_but_for: Option<Vec<V>>,
}

fn covers(f: &Func, outer: &Place, inner: &Place) -> bool {
    match outer.size {
        ANY_SIZE => {
            let are_in_latest = outer.is_in_latest() && inner.is_in_latest();
            outer.root == inner.root
                && (outer.base == inner.base || (f.is_local(outer.root) && are_in_latest))
        }
        _ => {
            let at = inner.offset.wrapping_sub(outer.offset);
            outer.base == inner.base && at >= 0 && at + inner.size as i64 <= outer.size as i64
        }
    }
}

impl Dead {
    fn has(&self, objects: &Objects<'_>, f: &Func, place: &Place) -> bool {
        let is_left = matches!(f.at(place.root).op, SLOT | ALLOCA)
            && (self.locals_but_for.as_ref())
                .is_some_and(|it| !it.iter().any(|&v| objects.may_read(f, v, place)));
        is_left || self.places.iter().any(|it| covers(f, it, place))
    }
    fn add(&mut self, new: Place) {
        for it in self
            .places
            .iter_mut()
            .filter(|it| it.base == new.base && it.size != ANY_SIZE)
        {
            let (start, end) = (
                it.offset.min(new.offset),
                (it.offset + it.size as i64).max(new.offset + new.size as i64),
            );
            if new.size != ANY_SIZE && end - start <= it.size as i64 + new.size as i64 {
                *it = it.from_to(start, end);
                return;
            }
        }
        if self.places.len() == MOST_PLACES {
            self.places.remove(0);
        }
        self.places.push(new);
    }
    fn note_read(&mut self, objects: &Objects<'_>, f: &Func, v: V) {
        self.places.retain(|it| !objects.may_read(f, v, it));
        if let Some(readers) = &mut self.locals_but_for {
            readers.push(v);
            if readers.len() > MOST_PLACES {
                self.locals_but_for = None;
            }
        }
    }
    fn and(mut self, other: &Dead, objects: &Objects<'_>, f: &Func) -> Dead {
        let more = other
            .places
            .iter()
            .filter(|it| it.size != ANY_SIZE && self.has(objects, f, it));
        let more: Vec<Place> = more.copied().collect();
        self.places
            .retain(|it| it.size != ANY_SIZE && other.has(objects, f, it));
        more.iter().for_each(|&it| self.add(it));
        self.locals_but_for = self
            .locals_but_for
            .zip(other.locals_but_for.as_ref())
            .and_then(|(mut a, b)| {
                a.extend(
                    b.iter()
                        .filter(|it| !a.contains(it))
                        .copied()
                        .collect::<Vec<V>>(),
                );
                (a.len() <= MOST_PLACES).then_some(a)
            });
        self
    }
}

/// By root: something reads what is hidden there.
fn find_what_is_read(f: &Func, c: &Cfg, objects: &Objects<'_>) -> Vec<bool> {
    let mut is_read = vec![false; f.insts.len()];
    for &v in c.order.iter().flat_map(|&b| &f.block(b).insts) {
        let d = f.at(v);
        match d.op {
            STORE | ZERO => {}
            COPY => is_read[objects.root(f, d.b) as usize] = true,
            CALL => {
                let reads = objects.world.traits_of(d).reads;
                for &[it, place, _] in f.arguments(v) {
                    let reads =
                        place >= A_FPR || reads & super::traits::bit_of_argument(place) != 0;
                    is_read[objects.root(f, it) as usize] |= reads;
                }
            }
            _ => f
                .operands(v)
                .for_each(|it| is_read[objects.root(f, it) as usize] = true),
        }
    }
    is_read
}

/// Uses have been counted.
pub(super) fn remove_dead_stores(f: &mut Func, c: &Cfg, world: &World<'_>) -> bool {
    let objects = &Objects::of(f, c, world);
    let is_read = find_what_is_read(f, c, objects);
    let mut at_start: Vec<Option<Dead>> = vec![None; f.blocks.len()];
    let mut has_changed = false;
    for &b in c.order.iter().rev() {
        let mut dead = match f.end(b).op {
            RET => Dead {
                places: Vec::new(),
                locals_but_for: Some(Vec::new()),
            },
            _ => {
                let mut all = f.block(b).succs.iter().filter(|&&to| !f.never_runs(to));
                let first = all.next().and_then(|&to| at_start[to as usize].clone());
                let and = |so_far: Option<Dead>, &to: &B| {
                    Some(so_far?.and(at_start[to as usize].as_ref()?, objects, f))
                };
                all.fold(first, and).unwrap_or_default()
            }
        };
        let mut insts = core::mem::take(&mut f.block_mut(b).insts);
        let count = insts.len();
        for i in (0..count).rev() {
            let d = *f.at(insts[i]);
            let size = match d.op {
                STORE if d.fl & (VOLATILE | IN_ORDER) == 0 => f.bytes_of(d.x),
                COPY | ZERO => d.c,
                CALL if world.traits_of(&d).is == FREE && d.c == 1 => {
                    dead.add(objects.place(f, f.arguments(insts[i])[0][0], ANY_SIZE));
                    continue;
                }
                LOAD | STORE | CALL | INSN | ATOMIC | CMPXCHG | FENCE => {
                    dead.note_read(objects, f, insts[i]);
                    continue;
                }
                _ => continue,
            };
            let place = objects.place(f, d.a, size);
            let is_never_read = f.is_local(place.root)
                && !objects.escapes(place.root)
                && !is_read[place.root as usize];
            let puts_back = d.op == STORE
                && f.at(d.b).op == LOAD
                && (f.at(d.b).a, f.ty(d.b)) == (d.a, vt_of(d.x))
                && {
                    let since = insts[..i].iter().rev().take(16).position(|&it| it == d.b);
                    f.bytes_of(f.at(d.b).x) == size
                        && since.is_some_and(|n| {
                            !insts[i - n..i]
                                .iter()
                                .any(|&it| objects.may_write(f, it, &place))
                        })
                };
            if (is_never_read || puts_back || dead.has(objects, f, &place))
                && may!(f, "store {}", insts[i])
            {
                insts[i] = 0;
                continue;
            }
            dead.add(place);
            if d.op == COPY {
                dead.note_read(objects, f, insts[i]);
            }
        }
        insts.retain(|&it| it != 0);
        has_changed |= insts.len() != count;
        f.block_mut(b).insts = insts;
        // In another turn the same names stand for other places.
        if c.heads_loop(b) || c.is_irreducible {
            dead = Dead::default();
        }
        at_start[b as usize] = Some(dead);
    }
    has_changed
}

/// What a loop keeps at a place to which nothing else in it refers is a variable meanwhile. They have yet to be renamed.
pub(super) fn keep_in_variables(f: &mut Func, c: &Cfg, world: &World<'_>) -> bool {
    const MOST_ACCESSES: usize = 200;
    if c.is_irreducible || c.loops.is_empty() {
        return false;
    }
    let (objects, often) = (&Objects::of(f, c, world), frequencies(f, c));
    let mut has_changed = false;
    for (it, l) in c.loops.iter().zip(0..c.loops.len() as u32).rev() {
        let ahead = c.idom(it.header);
        let is_access = |&v: &V| {
            matches!(
                f.at(v).op,
                LOAD | STORE | COPY | ZERO | CALL | INSN | ATOMIC | CMPXCHG | FENCE
            )
        };
        let accesses = it.blocks.iter().flat_map(|&b| &f.block(b).insts).copied();
        let mut accesses: Vec<V> = accesses.filter(is_access).take(MOST_ACCESSES + 1).collect();
        if accesses.len() > MOST_ACCESSES || f.block(ahead).succs[..] != [it.header] {
            continue;
        }
        let exits = it.blocks.iter().flat_map(|&b| &f.block(b).succs).copied();
        let exits: Vec<B> = exits
            .filter(|&to| !c.is_in(to, l) && !f.never_runs(to))
            .collect();
        let exit_often: f32 = exits.iter().map(|&b| often[b as usize]).sum();
        let goes_on = |d: &Inst| match d.op {
            CALL => d.fl & IS_SURE_TO_RETURN != 0,
            LOAD | STORE => d.fl & (VOLATILE | IN_ORDER) == 0,
            INSN => d.x as u32 & P_STAYS == 0,
            _ => true,
        };
        let always_goes_on = !exits.is_empty()
            && accesses.iter().all(|&v| goes_on(f.at(v)))
            && f.inner_loops_end(c, l);
        let preds = f.block(it.header).preds.iter().copied();
        let ends: Vec<B> = (preds.filter(|&p| p != ahead))
            .chain(exits.iter().copied())
            .collect();
        let mut next = 0;
        while let Some(&store) = accesses.get(next) {
            next += 1;
            let d = *f.at(store);
            if d.op != STORE || d.fl & (VOLATILE | IN_ORDER) != 0 || !f.is_invariant(d.a, c, l, 6) {
                continue;
            }
            let place = objects.place_of(f, &d);
            let is_same = |v: V| {
                let other = f.at(v);
                matches!(other.op, LOAD | STORE)
                    && other.a == d.a
                    && other.fl & (VOLATILE | IN_ORDER) == 0
                    && f.bytes_of(other.x) == f.bytes_of(d.x)
            };
            let is_in_the_way = |&v: &V| {
                !is_same(v) && (objects.may_read(f, v, &place) || objects.may_write(f, v, &place))
            };
            let is_on_all_ways = |&v: &V| {
                is_same(v)
                    && f.at(v).op == STORE
                    && exits.iter().all(|&to| c.dominates(f.block_of[v], to))
            };
            let is_in_first_turn =
                |&v: &V| is_same(v) && ends.iter().all(|&to| c.dominates(f.block_of[v], to));
            let is_always_there = objects.is_always_there(f, &place);
            let is_written_anyway = always_goes_on
                && accesses.iter().any(is_on_all_ways)
                && (is_always_there || accesses.iter().any(is_in_first_turn));
            let is_own = f.is_local(place.root) && !objects.escapes(place.root) && is_always_there;
            let saved: f32 = accesses
                .iter()
                .filter(|&&v| is_same(v))
                .map(|&v| often[f.block_of[v] as usize])
                .sum();
            if !(is_written_anyway || is_own)
                || saved < (exit_often + often[ahead as usize]) * 1.5
                || exits.len() > 8
                || !f.fits_in(vt_of(d.x), ahead)
                || !f.can_be_computed_in(d.a, [f.block_of[store], ahead])
                || accesses.iter().any(is_in_the_way)
                || !may!(f, "promote {store}")
            {
                continue;
            }
            let (ty, those): (u8, Vec<V>) = (
                vt_of(d.x),
                accesses.iter().copied().filter(|&v| is_same(v)).collect(),
            );
            accesses.retain(|it| !those.contains(it));
            next = 0;
            f.keep_apart(place.root);
            let var = f.new_var(ty);
            let first = f.insert_at_end(ahead, Inst::new(LOAD, ty, d.x, d.a, 0, 0).with(STAYS));
            f.insert_at_end(ahead, Inst::new(SET, VOID, 0, var, first, 0));
            for v in those {
                let (access, b) = (*f.at(v), f.block_of[v]);
                if access.op == STORE {
                    let value = f.un(BITCAST, ty, 0, access.b);
                    f.insts[v] = Inst::new(SET, VOID, 0, var, value, 0);
                } else {
                    let at = f
                        .block(b)
                        .insts
                        .iter()
                        .position(|&it| it == v)
                        .expect("is there");
                    f.block_mut(b).insts.remove(at);
                    let got = f.insert(b, at, Inst::new(GET, ty, 0, var, 0, 0));
                    let value = f.part_of(got, 0, access.x);
                    f.replace(v, value);
                }
            }
            for &to in &exits {
                let got = f.insert(to, 0, Inst::new(GET, ty, 0, var, 0, 0));
                f.insert(to, 1, Inst { b: got, ..d });
            }
            has_changed = true;
        }
    }
    has_changed
}

impl Func {
    /// None of them may wait for ever.
    pub(super) fn inner_loops_end(&self, c: &Cfg, l: u32) -> bool {
        let blocks = c.loops[l as usize].blocks.iter();
        let mut inner = blocks.filter(|&&b| c.loop_of[b as usize] != l).peekable();
        inner.peek().is_none()
            || (self.flags & (FN_MAY_NOT_END | FN_LABELADDR) == 0
                && !inner.any(|&b| self.block(b).insts.iter().any(|&v| self.may_wait(v))))
    }
    /// A loop may do so until another thread has acted.
    pub(super) fn may_wait(&self, v: V) -> bool {
        match self.at(v) {
            d if d.op == LOAD => d.fl & (VOLATILE | IN_ORDER) != 0,
            d => matches!(d.op, ATOMIC | CMPXCHG | FENCE | ASM),
        }
    }
    /// It has the same value in all turns of the loop.
    pub(super) fn is_invariant(&self, v: V, c: &Cfg, l: u32, depth: u32) -> bool {
        let v = self.find(v);
        match self.at(v).floats() {
            true => {
                depth != 0
                    && self
                        .operands(v)
                        .all(|it| self.is_invariant(it, c, l, depth - 1))
            }
            false => !c.is_in(self.block_of[v], l),
        }
    }
}
