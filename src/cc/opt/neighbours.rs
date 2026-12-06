//! Accesses in a block that can take place together.
use super::alias::Objects;
use super::cfg::Cfg;
use super::func::*;
use crate::ir::*;

const MOST_STEPS: usize = 160;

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
        let (base, offset) = self.base_and_offset(d.a);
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
        all.sort_unstable();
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
            let (v, d) = (insts[at], f.at(insts[at]));
            let mut later = loads.iter().filter(|&&it| self.place_of(f, it) > at);
            let is_in_the_way = match d.op {
                NOP | PART | ASSUME | PREFETCH => false,
                LOAD if d.fl & (VOLATILE | IN_ORDER) == 0 => false,
                INSN if d.x as u32 & P_STAYS != 0 => true,
                STORE | COPY | ZERO | INSN => {
                    later.any(|&it| objects.may_write(f, v, &objects.place_of(f, f.at(it))))
                }
                _ => true,
            };
            if is_in_the_way {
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
            let (v, d) = (insts[at], f.at(insts[at]));
            let earlier = stores.iter().filter(|&&it| self.place_of(f, it) < at);
            let mut places = earlier.map(|&it| objects.place_of(f, f.at(it)));
            let is_in_the_way = match d.op {
                NOP | PART | ASSUME | PREFETCH => false,
                LOAD | STORE if d.fl & (VOLATILE | IN_ORDER) != 0 => true,
                CALL if d.fl & PURE == 0 => true,
                INSN if d.x as u32 & P_STAYS != 0 => true,
                LOAD | STORE | COPY | ZERO | INSN | CALL => {
                    !stores.contains(&v)
                        && places
                            .any(|it| objects.may_read(f, v, &it) || objects.may_write(f, v, &it))
                }
                DIV..=UMOD => false,
                _ => true,
            };
            if is_in_the_way {
                return None;
            }
        }
        Some(insts[last])
    }
}
