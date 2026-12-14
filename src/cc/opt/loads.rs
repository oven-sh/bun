//! Does not read what is known, and not in a loop what can be read ahead of it.
use super::World;
use super::alias::*;
use super::cfg::{Cfg, frequencies};
use super::func::*;
use super::library::{CALLOC, IF_AVX2};
use super::traits::{FINDS_COPY, IS_HARMLESS};
use crate::ir::*;
use std::collections::BTreeSet;

const MOST_BLOCKS: usize = 48;
const MOST_STEPS: u32 = 600;
const MOST_PREDS: usize = 24;

enum Found {
    Value(V),
    /// In the memory from which this has copied it, at this distance from the beginning.
    Copied(V, i64),
    Unknown,
    Nothing,
}

#[derive(Copy, Clone, PartialEq)]
enum AtEnd {
    Value(V),
    Unknown,
    /// As at the beginning.
    Same,
}

struct Loads<'a> {
    f: &'a mut Func,
    c: &'a Cfg,
    objects: Objects<'a>,
    often: Vec<f32>,
    /// Of what floats: the last of the blocks in which what it is made of is computed.
    homes: Vec<(B, u32)>,
    /// How often an instruction has moved.
    moves: u32,
    /// The blocks that the search has reached, the address there, and what it has found.
    seen: Vec<(B, V, AtEnd)>,
    /// By block: the number in `seen`, if that has the block.
    number_of: Vec<u32>,
    steps: u32,
    /// The loads whose values are in variables.
    replaced: Vec<[u32; 2]>,
    has_changed: bool,
}

impl Loads<'_> {
    fn home(&mut self, v: V) -> B {
        if let Some(known) = self.known_home(v) {
            return known;
        }
        self.homes.resize(self.f.insts.len(), (NONE, 0));
        let mut stack = vec![v];
        while let Some(&top) = stack.last() {
            let (count, mut last) = (stack.len(), 0);
            for it in self.f.operands(top).map(|it| self.f.find(it)) {
                match self.known_home(it) {
                    None => stack.push(it),
                    Some(b) if self.c.height(b) > self.c.height(last) => last = b,
                    Some(_) => {}
                }
            }
            if stack.len() == count {
                stack.pop();
                self.homes[top as usize] = (last, self.moves);
            }
        }
        self.homes[v as usize].0
    }
    fn known_home(&self, v: V) -> Option<B> {
        if !self.f.at(v).floats() {
            return Some(self.f.block_of[v]);
        }
        let known = self.homes.get(v as usize).filter(|it| it.1 == self.moves);
        known.map(|it| it.0)
    }
    /// As it is computed from what the predecessor hands over to the phis.
    fn translated(&mut self, v: V, b: B, index: u32, depth: u32) -> Option<V> {
        let v = self.f.find(v);
        if self.home(v) != b {
            return Some(v);
        }
        let mut d = *self.f.at(v);
        if d.op == PHI {
            return Some(self.f.find(self.f.incoming(v, index))).filter(|&it| it != 0);
        } else if !d.floats()
            || depth == 0
            || !matches!(d.op, ADD | SUB | MUL | SHL | SEXT | ZEXT | AND)
        {
            return None;
        }
        d.a = self.translated(d.a, b, index, depth - 1)?;
        if d.arity() == 2 {
            d.b = self.translated(d.b, b, index, depth - 1)?;
        }
        Some(self.f.remake(d))
    }
    /// From the instruction ahead of that with the number `end` back to the first.
    fn scan(&mut self, b: B, end: usize, place: &Place, load: &Inst) -> Found {
        let (mt, size) = (load.x, place.size as i64);
        for i in (0..end).rev() {
            let v = self.f.block(b).insts[i];
            let d = *self.f.at(v);
            if v == place.root && d.op == CALL && self.objects.world.traits_of(&d).is == CALLOC {
                return match place.is_in_latest() {
                    true => Found::Value(self.f.filled_with(mt, 0)),
                    false => Found::Unknown,
                };
            } else if self.steps == 0 || v == place.base {
                return Found::Unknown;
            }
            self.steps -= 1;
            let within = |f: &Func, address: V, bytes: u32| match self.objects.overlap(
                f,
                &self.objects.place(f, address, bytes),
                place,
            ) {
                Overlap::At(at) if at >= 0 && at + size <= bytes as i64 => Ok(at),
                other => Err(other != Overlap::None),
            };
            match d.op {
                LOAD | STORE if d.fl & (VOLATILE | IN_ORDER) == 0 => {
                    let is_far = self.f.is_arm64() && (d.ty > I64) != (load.ty > I64);
                    if d.op == LOAD && (is_far || self.f.parts_of_address(d.a).0 != place.base) {
                        continue;
                    }
                    let bytes = self.f.bytes_of(d.x);
                    match within(self.f, d.a, bytes) {
                        Ok(at)
                            if d.x <= F64
                                || (at == 0 && (mt >= I32 || bytes as i64 == size))
                                || ((d.op, d.x) == (STORE, V128)
                                    && mt <= F64
                                    && at % size == 0) =>
                        {
                            let whole = self.f.find(if d.op == LOAD { v } else { d.b });
                            return Found::Value(self.f.part_of(whole, at as u32, mt));
                        }
                        Ok(_) | Err(true) if d.op == STORE => return Found::Unknown,
                        _ => {}
                    }
                }
                ZERO | COPY => match within(self.f, d.a, d.c) {
                    Ok(_) if d.op == ZERO => {
                        return Found::Value(self.f.filled_with(mt, d.b as u8));
                    }
                    Ok(at) => return Found::Copied(v, at),
                    Err(true) => return Found::Unknown,
                    Err(false) => {}
                },
                SET => self.steps += 1,
                _ if load.fl & UNCHANGING == 0 && self.objects.may_write(self.f, v, place) => {
                    return Found::Unknown;
                }
                _ => {}
            }
        }
        Found::Nothing
    }
    fn nothing_writes(&self, insts: &[V], place: &Place) -> bool {
        !insts
            .iter()
            .any(|&v| self.objects.may_write(self.f, v, place))
    }
    /// Looks at the end of each predecessor, and further if need be. False if that leads nowhere.
    fn search_ahead_of(&mut self, first: B, address: V, load: &Inst) -> bool {
        let size = self.f.bytes_of(load.x);
        let mut work = vec![(first, address)];
        while let Some((b, address)) = work.pop() {
            if self.f.block(b).preds.len() > MOST_PREDS {
                return false;
            }
            let is_first = self.seen.is_empty();
            for i in 0..self.f.block(b).preds.len() {
                let p = self.f.block(b).preds[i];
                let there = self.translated(address, b, i as u32, 4);
                let known = self
                    .seen
                    .get(self.number_of[p as usize] as usize)
                    .filter(|it| it.0 == p);
                if let Some(known) = known {
                    if there.unwrap_or(0) == known.1 {
                        continue;
                    } else if is_first {
                        return false;
                    }
                    self.seen[self.number_of[b as usize] as usize].2 = AtEnd::Unknown;
                    break;
                } else if self.seen.len() == MOST_BLOCKS {
                    return false;
                }
                let found = there.map_or(AtEnd::Unknown, |there| {
                    let place = self.objects.place(self.f, there, size);
                    match self.scan(p, self.f.block(p).insts.len(), &place, load) {
                        Found::Value(v) => AtEnd::Value(v),
                        Found::Nothing if p != 0 => AtEnd::Same,
                        _ => AtEnd::Unknown,
                    }
                });
                self.number_of[p as usize] = self.seen.len() as u32;
                self.seen.push((p, there.unwrap_or(0), found));
                if found == AtEnd::Same {
                    work.push((p, there.unwrap_or(0)));
                }
            }
        }
        true
    }
    /// It gets there, once it has entered the block.
    fn is_reached(&self, b: B, at: usize) -> bool {
        (self.f.block(b).insts[..at].iter()).all(|&v| self.f.is_passed(v))
    }
    /// Returns the value, and what has to stand in the place of the load.
    fn look_for(&mut self, b: B, at: usize, v: V) -> Option<V> {
        let mut load = *self.f.at(v);
        let size = self.f.bytes_of(load.x);
        let mut place = self.objects.place_of(self.f, &load);
        let root = *self.f.at(place.root);
        if root.op == GADDR && self.objects.world.is_unchanging(root.a) {
            load.fl |= UNCHANGING;
            if let Some(value) = self.objects.world.constant_at(self.f, &load) {
                return Some(value);
            } else if place.is_fixed() && self.objects.is_always_there(self.f, &place) {
                let is_aligned =
                    (self.objects.world).is_aligned(root.a, place.offset as i32, size as u64);
                let lost = STAYS | (!is_aligned as u8 * IS_ALIGNED);
                return Some(self.f.intern(load.with(load.fl & !lost)));
            }
            self.f.insts[v] = load;
        }
        self.steps = MOST_STEPS;
        let mut end = at;
        loop {
            match self.scan(b, end, &place, &load) {
                Found::Value(value) => return Some(value),
                Found::Unknown => return None,
                Found::Nothing => break,
                Found::Copied(copy, offset) => {
                    let offset = self.f.int(I64, offset);
                    let from = (self.f).bin_with(ADD, I64, POINTS, self.f.at(copy).b, offset);
                    let there = self.objects.place(self.f, from, size);
                    let insts = &self.f.block(b).insts;
                    end = insts.iter().position(|&it| it == copy).expect("is there");
                    if !self.nothing_writes(&insts[end..at], &there) {
                        return None;
                    }
                    let may_end = self.objects.may_be_variable_of_block(self.f, there.root)
                        && !insts[end + 1..at]
                            .iter()
                            .all(|&it| self.f.leaves_no_trace(it));
                    self.f.keep_apart(there.root);
                    (load.a, load.fl, place) = (from, load.fl & !IS_ALIGNED, there);
                    self.f.insts[v] = load;
                    self.has_changed = true;
                    if may_end {
                        self.f.block_mut(b).insts[end..=at].rotate_right(1);
                        return None;
                    }
                }
            }
        }
        self.seen.clear();
        if b == 0
            || !self.search_ahead_of(b, load.a, &load)
            || !self
                .seen
                .iter()
                .any(|it| matches!(it.2, AtEnd::Value(it) if it != v))
                && !self.c.heads_loop(b)
        {
            return None;
        }
        if self.suits_vectors(b, &load) {
            let head = self.c.loops[self.c.loop_of[b as usize] as usize].header;
            self.f.block_mut(head).done |= READS_AGAIN;
            return None;
        }
        let mut work: Vec<B> = self
            .seen
            .iter()
            .filter(|it| it.2 == AtEnd::Unknown)
            .map(|it| it.0)
            .collect();
        let is_complete = work.is_empty();
        while let Some(p) = work.pop() {
            for &to in &self.f.block(p).succs {
                if let Some(it) = self.seen.get_mut(self.number_of[to as usize] as usize)
                    && (it.0, it.2) == (to, AtEnd::Same)
                {
                    it.2 = AtEnd::Unknown;
                    work.push(to);
                }
            }
        }
        if !is_complete && !self.read_where_it_is_missing(b, at, &load) {
            return None;
        }
        let mut values = self.seen.iter().filter_map(|it| match it.2 {
            AtEnd::Value(value) if value != v => Some(value),
            _ => None,
        });
        let first = values.next()?;
        if values.all(|it| it == first) && is_complete {
            let home = self.home(first);
            if home != b && self.c.dominates(home, b) {
                return Some(first);
            }
        }
        if !self.seen.iter().all(|it| self.f.fits_in(load.ty, it.0)) {
            return None;
        }
        let var = self.f.new_var(load.ty);
        for i in 0..self.seen.len() {
            if let (p, _, AtEnd::Value(value)) = self.seen[i] {
                self.f
                    .insert_at_end(p, Inst::new(SET, VOID, 0, var, value, 0));
            }
        }
        self.replaced.push([v, var]);
        None
    }
    /// The turn before has read it by another address, in a loop that counts its turns.
    fn suits_vectors(&mut self, b: B, load: &Inst) -> bool {
        let (c, l) = (self.c, self.c.loop_of[b as usize]);
        let is_neighbour = |d: &Inst| {
            d.op == LOAD && self.f.parts_of_address(d.a).0 == self.f.parts_of_address(load.a).0
        };
        let is_read_ahead = |it: &(B, V, AtEnd)| {
            matches!(it.2, AtEnd::Value(v) if is_neighbour(self.f.at(v)))
                && it.1 != load.a
                && c.is_in(it.0, l)
        };
        if self.f.has_had_vectors || l == NONE || !self.seen.iter().any(is_read_ahead) {
            return false;
        }
        let (f, it) = (&*self.f, &c.loops[l as usize]);
        let mut ways_out = it
            .blocks
            .iter()
            .filter(|&&b| f.block(b).succs.iter().any(|&to| !c.is_in(to, l)));
        let (Some(&test), None) = (ways_out.next(), ways_out.next()) else {
            return false;
        };
        let (test, is_innermost) = (
            *f.at(f.end(test).a * (f.end(test).op == BR) as u32),
            it.blocks.iter().all(|&b| c.loop_of[b as usize] == l),
        );
        let counts = |v: V| {
            let base = f.base_and_offset(v).0;
            f.at(base).op == PHI && f.block_of[base] == it.header
        };
        if test.op != CMP || !is_innermost || !(counts(test.a) || counts(test.b)) {
            return false;
        }
        let bound = if counts(test.a) { test.b } else { test.a };
        !c.is_in(self.home(bound), l)
    }
    /// At the ends of the predecessors of the block in which ways meet, if that is cheaper.
    fn read_where_it_is_missing(&mut self, b: B, at: usize, load: &Inst) -> bool {
        let (mut join, mut is_sure) = (b, self.is_reached(b, at));
        while let [p] = self.f.block(join).preds[..] {
            is_sure &=
                self.f.block(p).succs.len() == 1 && self.is_reached(p, self.f.block(p).insts.len());
            join = p;
        }
        let numbers = self
            .f
            .block(join)
            .preds
            .iter()
            .map(|&p| self.number_of[p as usize] as usize);
        let missing: Vec<usize> = numbers
            .filter(|&it| self.seen[it].2 == AtEnd::Unknown)
            .collect();
        let cost: f32 = missing
            .iter()
            .map(|&it| self.often[self.seen[it].0 as usize])
            .sum();
        let size = self.f.bytes_of(load.x);
        let can_be_read = |&it: &usize| {
            let address = self.seen[it].1;
            address != 0
                && self.f.fits_in(load.ty, self.seen[it].0)
                && self.f.can_be_computed_in(address, [b, self.seen[it].0])
                && (is_sure
                    || self
                        .objects
                        .is_always_there(self.f, &self.objects.place(self.f, address, size)))
        };
        if missing.len() > 2
            || missing.len() == self.f.block(join).preds.len()
            || cost > self.often[b as usize] * 0.8
            || !missing.iter().all(can_be_read)
        {
            return false;
        }
        for it in missing {
            let (p, a, _) = self.seen[it];
            let fl = load.fl & !(!is_sure as u8 * IS_ALIGNED);
            self.seen[it].2 = AtEnd::Value(self.f.insert_at_end(p, Inst { a, fl, ..*load }));
        }
        true
    }
    fn same_division(&self, b: B, at: usize, v: V) -> Option<V> {
        let (f, c) = (&*self.f, self.c);
        let above = core::iter::successors(Some(b), |&it| (it != 0).then(|| c.idom(it)));
        let ahead = f.block(b).insts[..at].iter();
        let all = ahead.chain(above.skip(1).flat_map(|it| &f.block(it).insts));
        all.take(200).copied().find(|&it| f.at(it) == f.at(v))
    }
    /// A call that has been made before, and has the same result.
    fn same_call(&mut self, b: B, at: usize, v: V) -> Option<V> {
        let (f, mut steps) = (&*self.f, 200);
        let d = f.at(v);
        let reads = !self.objects.world.traits_of(d).reads_nothing();
        let (mut block, mut end) = (b, at);
        loop {
            for &other in f.block(block).insts[..end].iter().rev() {
                let o = f.at(other);
                let is_same =
                    |x: &[u32; 3], y: &[u32; 3]| f.find(x[0]) == f.find(y[0]) && x[1] == y[1];
                if (o.op, o.a, o.x, o.c, o.ty) == (CALL, d.a, d.x, d.c, d.ty)
                    && f.arguments(v)
                        .iter()
                        .zip(f.arguments(other))
                        .all(|(x, y)| is_same(x, y))
                {
                    return Some(other);
                } else if steps == 0 || (reads && !f.leaves_no_trace(other) && !o.ends_block()) {
                    return None;
                }
                steps -= 1;
            }
            if block == 0 || (reads && f.block(block).preds.len() != 1) {
                return None;
            }
            block = self.c.idom(block);
            end = f.block(block).insts.len();
        }
    }
    fn block(&mut self, b: B) -> bool {
        let (mut has_changed, mut at) = (false, 0);
        while at < self.f.block(b).insts.len() {
            let v = self.f.block(b).insts[at];
            each_operand!(self.f, v, |it| self.f.find(it));
            let d = *self.f.at(v);
            let value = match d.op {
                LOAD if d.fl & (VOLATILE | IN_ORDER) == 0 && may!(self.f, "load {v}") => {
                    self.look_for(b, at, v)
                }
                CALL if self.f.is_like_arithmetic(v) => self.same_call(b, at, v),
                DIV..=UMOD if d.ty <= I64 => self.same_division(b, at, v),
                _ => None,
            };
            if let Some(value) = value {
                self.f.replace(v, value);
                self.f.block_mut(b).insts.remove(at);
                has_changed = true;
            } else {
                at += 1;
            }
        }
        has_changed
    }

    /// What it computes is the same in all turns.
    fn move_ahead_of_loop(&mut self, l: u32) -> bool {
        const MOST_WRITES: usize = 64;
        let (c, it) = (self.c, &self.c.loops[l as usize]);
        let ahead = c.idom(it.header);
        if self.f.block(ahead).succs[..] != [it.header] {
            return false;
        }
        let insts = it
            .blocks
            .iter()
            .flat_map(|&b| &self.f.block(b).insts)
            .copied();
        let may_write = |&v: &V| !self.f.leaves_no_trace(v) && !self.f.at(v).ends_block();
        let writes: Vec<V> = insts.filter(may_write).take(MOST_WRITES + 1).collect();
        let leaves = |&b: &B| {
            self.f
                .block(b)
                .succs
                .iter()
                .any(|&to| to == it.header || !c.is_in(to, l))
        };
        let ends: Vec<B> = it.blocks.iter().copied().filter(leaves).collect();
        let always_goes_on = it
            .blocks
            .iter()
            .all(|&b| self.is_reached(b, self.f.block(b).insts.len()))
            && self.f.inner_loops_end(c, l);
        let mut has_changed = false;
        for &b in it.blocks.iter().filter(|&&b| c.loop_of[b as usize] == l) {
            let is_on_all_ways = ends.iter().all(|&end| c.dominates(b, end));
            let mut at = 0;
            while at < self.f.block(b).insts.len() {
                let v = self.f.block(b).insts[at];
                each_operand!(self.f, v, |it| self.f.find(it));
                let d = *self.f.at(v);
                at += 1;
                let is_candidate = match d.op {
                    LOAD => d.fl & (VOLATILE | IN_ORDER) == 0 && self.f.fits_in(d.ty, ahead),
                    CALL => self.f.is_like_arithmetic(v),
                    DIV..=UMOD => d.ty <= I64,
                    _ => false,
                };
                if !is_candidate || self.often[b as usize] < self.often[ahead as usize] {
                    continue;
                }
                let operands: Vec<V> = self.f.operands(v).collect();
                let stays = |&it: &V| {
                    c.is_in(self.home(it), l) || !self.f.can_be_computed_in(it, [b, ahead])
                };
                if operands.iter().any(stays) {
                    continue;
                }
                let is_sure = is_on_all_ways
                    && (always_goes_on || (b == it.header && self.is_reached(b, at - 1)));
                let can_move = match d.op {
                    LOAD => {
                        let place = self.objects.place_of(self.f, &d);
                        (is_sure || self.objects.is_always_there(self.f, &place))
                            && (d.fl & UNCHANGING != 0
                                || (writes.len() <= MOST_WRITES
                                    && self.nothing_writes(&writes, &place)))
                    }
                    CALL => {
                        let traits = self.objects.world.traits_of(&d);
                        let link = self.objects.world.link;
                        let is_own = |it: &Inst| it.op == GADDR && link.defines(it.a);
                        let is_harmless = traits.fl & IS_HARMLESS != 0
                            || (traits.fl & FINDS_COPY != 0 && is_own(self.f.at(operands[0])));
                        (is_sure || (is_harmless && !link.may_be_null(d.callee())))
                            && (traits.reads_nothing() || writes.is_empty())
                    }
                    // What is made of it knows what the guard has told.
                    _ => {
                        is_sure
                            || (self.f.can_be_divided(&d) && self.f.known[v] == self.f.known_of(&d))
                    }
                };
                if can_move && may!(self.f, "hoist {v}") {
                    at -= 1;
                    self.f.block_mut(b).insts.remove(at);
                    let end = self.f.block(ahead).insts.len() - 1;
                    self.f.block_mut(ahead).insts.insert(end, v);
                    self.f.block_of[v] = ahead;
                    self.f.insts[v].fl &= !((d.op == LOAD && !is_sure) as u8 * IS_ALIGNED);
                    self.moves += 1;
                    has_changed = true;
                }
            }
        }
        has_changed
    }
}

impl Func {
    /// A call with a result and nothing else.
    fn is_like_arithmetic(&self, call: V) -> bool {
        let d = self.at(call);
        d.fl & PURE != 0
            && d.x & CALL_MULTI == 0
            && self.arguments(call).iter().all(|it| it[1] < A_COPY)
    }
    /// It is in use for longer than its scope lasts. So are those among which it has been chosen.
    pub(super) fn keep_apart(&mut self, root: V) {
        const MOST_STEPS: u32 = 1 << 18;
        if self.slots.iter().all(|it| it.scope == 0) {
            return;
        }
        let (mut work, mut seen) = (vec![root], BTreeSet::new());
        while let Some(v) = work.pop() {
            let d = *self.at(v);
            if self.steps_to_keep_apart == MOST_STEPS {
                return self.slots.iter_mut().for_each(|it| it.scope = 0);
            } else if d.op == SLOT {
                self.slots[d.a as usize].scope = 0;
            } else if d.floats() || d.op == PHI || (d.op == CALL && d.fl & PURE != 0) {
                let operands = self.operands(v).map(|it| self.find(it));
                work.extend(operands.filter(|&it| self.ty(it) == I64 && seen.insert(it)));
                self.steps_to_keep_apart += 1;
            }
        }
    }
}

/// Uses have been counted, and loops are in shape. A sweep has to follow.
pub(super) fn save_loads(f: &mut Func, c: &Cfg, world: &World<'_>) -> bool {
    f.find_blocks_with_avx2(c, world.library[IF_AVX2 as usize]);
    f.move_proofs(c);
    let mut it = Loads {
        objects: Objects::of(f, c, world),
        often: frequencies(f, c),
        homes: Vec::new(),
        moves: 1,
        seen: Vec::new(),
        number_of: vec![NONE; f.blocks.len()],
        steps: 0,
        replaced: Vec::new(),
        has_changed: false,
        f,
        c,
    };
    let mut has_changed = false;
    for l in 0..c.loops.len() as u32 * !c.is_irreducible as u32 {
        has_changed |= it.move_ahead_of_loop(l);
    }
    for &b in &c.walk {
        has_changed |= it.block(b);
    }
    it.f.forget_what_is_proven();
    if it.replaced.is_empty() {
        return has_changed || it.has_changed;
    }
    for [v, var] in it.replaced {
        it.f.insts[v] = Inst::new(GET, it.f.ty(v), 0, var, 0, 0);
    }
    super::rename::rename(it.f, c);
    true
}
