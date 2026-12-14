//! Accesses in a block that can take place together.
use super::World;
use super::alias::Objects;
use super::cfg::Cfg;
use super::func::*;
use crate::ir::*;
use bun_sort::SharedSort;

const MOST_STEPS: usize = 160;
const MOST_STEPS_TO_PARTNER: usize = 12;

pub(super) struct Order {
    /// By value: no further ahead in its block.
    places: Vec<u32>,
}

/// An access to memory at a distance from an address.
#[derive(Copy, Clone, PartialEq, Eq, PartialOrd, Ord)]
pub(super) struct Neighbour {
    pub(super) base: V,
    pub(super) offset: i64,
    pub(super) size: u32,
    pub(super) v: V,
}

impl Func {
    pub(super) fn is_plain_access(&self, v: V, op: u8) -> bool {
        let d = self.at(v);
        d.op == op && d.fl & (VOLATILE | IN_ORDER) == 0 && d.x <= F64
    }
    pub(super) fn as_neighbour(&self, access: V) -> Neighbour {
        let d = self.at(access);
        let (base, offset) = self.parts_of_address(d.a);
        Neighbour {
            base,
            offset,
            size: self.bytes_of(d.x),
            v: access,
        }
    }
    /// Those of the block that follow each other in memory without a gap, at least two at a time.
    pub(super) fn rows_in(&self, b: B, op: u8) -> Vec<Vec<Neighbour>> {
        let plain = self
            .block(b)
            .insts
            .iter()
            .filter(|&&v| self.is_plain_access(v, op));
        let mut all: Vec<Neighbour> = plain.map(|&v| self.as_neighbour(v)).collect();
        all.shared_sort_unstable();
        all.dedup_by_key(|it| (it.base, it.offset, it.size));
        let follows = |a: &Neighbour, b: &Neighbour| {
            a.base == b.base && a.offset.checked_add(a.size as i64) == Some(b.offset)
        };
        all.chunk_by(follows)
            .filter(|it| it.len() > 1)
            .map(<[Neighbour]>::to_vec)
            .collect()
    }
}

impl Order {
    pub(super) fn of(f: &Func, c: &Cfg) -> Order {
        let mut places = vec![0; f.insts.len()];
        for &b in &c.order {
            (f.block(b).insts.iter().zip(0..)).for_each(|(&v, i)| places[v as usize] = i);
        }
        Order { places }
    }
    pub(super) fn former_place_of(&self, v: V) -> usize {
        self.places.get(v as usize).map_or(0, |&it| it as usize)
    }
    pub(super) fn place_of(&self, f: &Func, v: V) -> usize {
        let from = self.former_place_of(v);
        let behind = f.block(f.block_of[v]).insts[from..]
            .iter()
            .position(|&it| it == v);
        from + behind.expect("is in its block")
    }
    /// The places of the first and the last, which are in the same block.
    fn span(&self, f: &Func, all: &[V]) -> Option<[usize; 2]> {
        let places = all.iter().map(|&v| self.place_of(f, v));
        let (first, last) = (places.clone().min()?, places.max()?);
        (last - first <= MOST_STEPS && all.iter().all(|&v| f.block_of[v] == f.block_of[all[0]]))
            .then_some([first, last])
    }
    /// The first of the loads, where all can take place.
    pub(super) fn first_load(&self, f: &Func, objects: &Objects<'_>, loads: &[V]) -> Option<V> {
        let ([first, last], insts) = (self.span(f, loads)?, &f.block(f.block_of[loads[0]]).insts);
        for at in first..last {
            let mut later = (loads.iter().copied()).filter(|&it| self.place_of(f, it) > at);
            if objects.holds_up_loads(f, insts[at], &mut later) {
                return None;
            }
        }
        Some(insts[first])
    }
    /// The last of the stores, where all can take place.
    pub(super) fn last_store(&self, f: &Func, objects: &Objects<'_>, stores: &[V]) -> Option<V> {
        self.last_of(f, objects, stores, stores[0])
    }
    /// The last of the stores and of another instruction, behind which all can take place.
    pub(super) fn last_of(
        &self,
        f: &Func,
        objects: &Objects<'_>,
        stores: &[V],
        other: V,
    ) -> Option<V> {
        let ([_, last], insts) = (
            self.span(f, &[stores, &[other]].concat())?,
            &f.block(f.block_of[other]).insts,
        );
        for at in self.span(f, stores)?[0] + 1..=last {
            let is_other = !stores.contains(&insts[at]);
            let mut earlier =
                (stores.iter().copied()).filter(|&it| is_other && self.place_of(f, it) < at);
            if objects.holds_up_stores(f, insts[at], &mut earlier) {
                return None;
            }
        }
        Some(insts[last])
    }
}

impl Objects<'_> {
    fn holds_up_loads(&self, f: &Func, v: V, loads: &mut dyn Iterator<Item = V>) -> bool {
        let d = f.at(v);
        match d.op {
            NOP | PART | PROOF | ASSUME | PREFETCH => false,
            LOAD if d.fl & (VOLATILE | IN_ORDER) == 0 => false,
            INSN if d.x as u32 & P_STAYS != 0 => true,
            STORE | COPY | ZERO | INSN => {
                (loads.map(|it| self.place_of(f, f.at(it)))).any(|it| self.may_write(f, v, &it))
            }
            _ => true,
        }
    }
    fn holds_up_stores(&self, f: &Func, v: V, stores: &mut dyn Iterator<Item = V>) -> bool {
        let (d, mut places) = (f.at(v), stores.map(|it| self.place_of(f, f.at(it))));
        match d.op {
            NOP | PART | PROOF | ASSUME | PREFETCH => false,
            LOAD | STORE if d.fl & (VOLATILE | IN_ORDER) != 0 => true,
            CALL if d.fl & IS_SURE_TO_RETURN == 0 => true,
            INSN if d.x as u32 & P_STAYS != 0 => true,
            LOAD | STORE | COPY | ZERO | INSN | CALL => {
                places.any(|it| self.may_read(f, v, &it) || self.may_write(f, v, &it))
            }
            DIV..=UMOD => false,
            _ => true,
        }
    }
}

impl Func {
    fn may_have_partner(&self, v: V) -> bool {
        let d = self.at(v);
        matches!(d.op, LOAD | STORE) && d.fl & (VOLATILE | IN_ORDER) == 0 && self.bytes_of(d.x) >= 4
    }
    /// The offset of the lower one, in units of their size.
    fn step_to_pair(&self, a: V, b: V) -> Option<i64> {
        let (x, y) = (self.as_neighbour(a), self.as_neighbour(b));
        let (size, lower) = (x.size as i64, x.offset.min(y.offset));
        let is_near = self.at(x.base).op == SLOT || (-64 * size..64 * size).contains(&lower);
        let (low, high) = if x.offset == lower { (a, b) } else { (b, a) };
        (x.base == y.base
            && self.at(low).fl & NOT_WITH_HIGHER | self.at(high).fl & NOT_WITH_LOWER == 0
            && (self.at(a).op, self.at(a).x) == (self.at(b).op, self.at(b).x)
            && x.offset.abs_diff(y.offset) == size as u64
            && lower % size == 0
            && is_near)
            .then_some(lower / size)
    }
    /// To read at once what has not been written at once takes waiting until it has arrived in the cache.
    fn keep_loads_apart(&mut self, c: &Cfg) {
        let (mut written, mut second) = (Vec::new(), 0);
        for &v in c.order.iter().flat_map(|&b| &self.block(b).insts) {
            if self.at(v).op == STORE && v != second {
                let mut it = self.as_neighbour(v);
                second = self.partners[v as usize];
                if second != 0 {
                    it.offset = it.offset.min(self.as_neighbour(second).offset);
                    it.size *= 2;
                }
                written.push(it);
            }
        }
        written.shared_sort_unstable();
        for v in c
            .order
            .iter()
            .flat_map(|&b| self.block(b).insts.clone())
            .collect::<Vec<V>>()
        {
            if self.at(v).op != LOAD || !self.may_have_partner(v) {
                continue;
            }
            let it = self.as_neighbour(v);
            let (size, moves) = (it.size as i64 * 2, self.rank[it.base] != 0);
            let first = written.partition_point(|other| other.base < it.base);
            let near = written[first..].iter().take(MOST_STEPS);
            for other in near.take_while(|other| other.base == it.base) {
                for (from, mark) in [(size / 2, NOT_WITH_LOWER), (0, NOT_WITH_HIGHER)] {
                    let distance = it.offset.wrapping_sub(other.offset).wrapping_sub(from);
                    let end = other.size as i64;
                    let is_split = match moves {
                        true => end < size || distance % size != 0,
                        false => {
                            (1 - size..end).contains(&distance)
                                && !(0..=end - size).contains(&distance)
                        }
                    };
                    self.insts[v].fl |= is_split as u8 * mark;
                }
            }
        }
    }
    /// Some processors pass a number on at once from a store to a load, unless one of them is of a pair.
    fn keep_variables_apart(&mut self, c: &Cfg) {
        let all = c.order.iter().flat_map(|&b| &self.block(b).insts).copied();
        let mut all: Vec<Neighbour> = all
            .filter(|&v| self.may_have_partner(v))
            .map(|v| self.as_neighbour(v))
            .filter(|it| it.size <= 8 && self.rank[it.base] < self.rank[it.v].max(1))
            .collect();
        all.shared_sort_unstable();
        for same in all.chunk_by(|a, b| (a.base, a.offset) == (b.base, b.offset)) {
            let has = |op: u8| same.iter().any(|it| self.at(it.v).op == op);
            if has(LOAD) && has(STORE) {
                (same.iter())
                    .for_each(|it| self.insts[it.v].fl |= NOT_WITH_LOWER | NOT_WITH_HIGHER);
            }
        }
    }
    fn find_partners_in(&mut self, b: B, op: u8, objects: &Objects<'_>, is_taken: &mut [bool]) {
        let mut insts = core::mem::take(&mut self.block_mut(b).insts);
        for takes_any in [false, true] {
            let mut at = 0;
            while let Some(&first) = insts.get(at) {
                at += 1;
                if self.at(first).op != op
                    || is_taken[first as usize]
                    || !self.may_have_partner(first)
                {
                    continue;
                }
                let is_it = |&i: &usize| {
                    !is_taken[insts[i] as usize]
                        && self.may_have_partner(insts[i])
                        && (self.step_to_pair(first, insts[i]))
                            .is_some_and(|it| takes_any || it % 2 == 0)
                };
                let end = insts.len().min(at + MOST_STEPS_TO_PARTNER);
                let Some(i) = (at..end).find(is_it) else {
                    continue;
                };
                let second = insts[i];
                let is_in_the_way = |&v: &V| match op {
                    LOAD => objects.holds_up_loads(self, v, &mut [second].into_iter()),
                    _ => {
                        self.at(v).op == CALL
                            || objects.holds_up_stores(self, v, &mut [first].into_iter())
                    }
                };
                if insts[at..i].iter().any(is_in_the_way) || !may!(self, "pair {first} {second}") {
                    continue;
                }
                (is_taken[first as usize], is_taken[second as usize]) = (true, true);
                self.partners[first as usize] = second;
                if op == STORE {
                    at -= 1;
                    insts[at..i].rotate_left(1);
                }
            }
        }
        self.block_mut(b).insts = insts;
    }
}

/// ARM64 has one instruction for two accesses. Uses have been counted.
pub(super) fn find_partners(f: &mut Func, c: &Cfg, world: &World<'_>) -> bool {
    let (objects, count) = (Objects::of(f, c, world), f.insts.len());
    let mut is_taken = vec![false; count];
    f.partners = vec![0; count];
    f.find_ranks(c);
    f.keep_variables_apart(c);
    for &b in &c.order {
        f.find_partners_in(b, STORE, &objects, &mut is_taken);
    }
    f.keep_loads_apart(c);
    for &b in &c.order {
        f.find_partners_in(b, LOAD, &objects, &mut is_taken);
    }
    let floating = (1..count as V).filter(|&v| f.uses[v] != 0 && f.at(v).floats());
    let mut all: Vec<Neighbour> = (floating.filter(|&v| f.may_have_partner(v)))
        .map(|v| f.as_neighbour(v))
        .collect();
    all.shared_sort_unstable();
    for takes_any in [false, true] {
        for (a, b) in all
            .iter()
            .zip(all.iter().skip(1))
            .map(|it| (it.0.v, it.1.v))
        {
            if f.partners[a as usize] | f.partners[b as usize] == 0
                && (f.step_to_pair(a, b)).is_some_and(|it| takes_any || it % 2 == 0)
                && may!(f, "pair {a} {b}")
            {
                (f.partners[a as usize], f.partners[b as usize]) = (b, a);
            }
        }
    }
    true
}
