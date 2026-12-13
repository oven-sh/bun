//! Values that are computed alike, and can lie side by side.
use super::idioms::Term;
use super::*;
use crate::asm::MEANING;
use crate::opt::neighbours::{Neighbour, Order};
use bun_sort::{SharedSort, SortByNumber};

/// The rank of what stands for all lanes of a bundle.
pub(super) const STANDS_IN: u16 = u16::MAX;
const MOST_BUNDLES: usize = 320;
const MOST_LEVELS: u8 = 48;
const MOST_SOURCES: usize = 4;
const MOST_TERMS: usize = 64;

#[derive(Copy, Clone, PartialEq, Debug)]
pub(super) enum Source {
    Number(V),
    Scalar(V),
    /// The bundle and the lane.
    Lane(u32, u32),
    Element(InRegister),
}

/// A part of 16 bytes.
#[derive(Copy, Clone, PartialEq, Debug)]
pub(super) struct InRegister {
    pub(super) of: V,
    pub(super) offset: u32,
    pub(super) size: u32,
}

/// Loads in a row.
#[derive(Copy, Clone, Debug)]
pub(super) struct Piece {
    pub(super) address: V,
    pub(super) count: u32,
    /// Zero if it floats.
    pub(super) ahead_of: V,
    pub(super) fl: u8,
}

#[derive(Debug)]
pub(super) enum Made {
    Open,
    Same,
    /// They have the same length.
    Row(Vec<Piece>),
    Gathered(Vec<Source>),
    /// By predecessor.
    Phis(Vec<u32>),
    /// With the bundles of the operands.
    Alike(Inst, Vec<u32>),
}

pub(super) struct Bundle {
    /// Zero stands for any value. None if the function does not compute them.
    pub(super) lanes: Vec<V>,
    pub(super) made: Made,
    /// What stands for the lanes.
    pub(super) v: V,
    /// The last of the pinned values that it takes.
    pub(super) latest: V,
    pub(super) height: u8,
    is_in_work: bool,
}

#[derive(Copy, Clone, Default)]
struct Facts {
    height: u8,
    /// To the nearest load.
    distance: u8,
    /// Of the loop in which it is computed.
    depth: u8,
    nearest: V,
    latest: V,
}

/// What holds for all attempts in a function.
pub(super) struct Survey<'a> {
    pub(super) c: &'a Cfg,
    pub(super) objects: &'a Objects<'a>,
    pub(super) order: Order,
    facts: Vec<Facts>,
    /// Into vector registers.
    wide_loads: Vec<V>,
    /// By value: the bundle and the lane.
    member_of: Vec<[u16; 2]>,
}

pub(super) struct Graph<'a, 'b> {
    pub(super) f: &'a mut Func,
    pub(super) survey: &'a mut Survey<'b>,
    pub(super) count: usize,
    pub(super) bundles: Vec<Bundle>,
    /// What is not computed alike is turned round with its neighbours, rather than mixed in the register.
    pub(super) regroups: bool,
    pub(super) could_regroup: bool,
    /// By height.
    open: Vec<Vec<u32>>,
    /// Those whose operands are yet to be visited.
    phis: Vec<u32>,
}

/// A multiple of a value.
#[derive(Copy, Clone, PartialEq)]
struct Multiple {
    of: V,
    by: V,
}

const NO_MEMBER: [u16; 2] = [u16::MAX; 2];

fn commutes(d: &Inst) -> bool {
    matches!(d.op, ADD | MUL | AND | OR | XOR) || (d.op == CMP && d.x <= C_NE)
}
fn are_distinct(lanes: &[V]) -> bool {
    (1..lanes.len()).all(|i| !lanes[..i].contains(&lanes[i]))
}

impl<'a> Survey<'a> {
    /// Uses have been counted.
    pub(super) fn of(f: &Func, c: &'a Cfg, objects: &'a Objects<'a>) -> Survey<'a> {
        let mut it = Survey {
            c,
            objects,
            order: Order::of(f, c),
            facts: vec![Facts::default(); f.insts.len()],
            wide_loads: Vec::new(),
            member_of: vec![NO_MEMBER; f.insts.len()],
        };
        for v in (1..f.insts.n()).filter(|&v| f.uses[v] != 0) {
            let (d, mut own) = (
                f.at(v),
                Facts {
                    distance: u8::MAX,
                    ..Facts::default()
                },
            );
            if !d.floats() {
                own.latest = v;
            } else {
                for operand in f.operands(v) {
                    let other = it.facts[operand as usize];
                    own.height = own.height.max(other.height.saturating_add(1));
                    own.latest = it.later(f, own.latest, other.latest).unwrap_or(NONE);
                    if other.nearest != 0 && other.distance.saturating_add(1) < own.distance {
                        (own.distance, own.nearest) = (other.distance + 1, other.nearest);
                    }
                }
            }
            if d.op == LOAD {
                (own.height, own.distance) = (0, 0);
                own.nearest = v * f.is_plain_access(v, LOAD) as u32;
                it.wide_loads
                    .extend((d.x >= F64 && d.x != F80 && !d.floats()).then_some(v));
            }
            it.facts[v as usize] = own;
        }
        for &b in &c.order {
            let (depth, block) = (c.depth(b) as u8, f.block(b));
            for &v in &block.insts {
                f.operands(v)
                    .for_each(|operand| it.note_use(operand, depth));
            }
            for &phi in &block.phis {
                (f.operands(phi).zip(&block.preds))
                    .for_each(|(operand, &p)| it.note_use(operand, c.depth(p) as u8));
            }
        }
        for v in (1..f.insts.n())
            .rev()
            .filter(|&v| f.uses[v] != 0 || !f.at(v).floats())
        {
            let (most, own) = (it.depth_at(f.rank[v]), &mut it.facts[v as usize].depth);
            *own = if f.at(v).floats() {
                most.min(*own)
            } else {
                most
            };
            if let (true, depth) = (f.at(v).floats(), *own) {
                f.operands(v)
                    .for_each(|operand| it.note_use(operand, depth));
            }
        }
        it
    }
    fn note_use(&mut self, v: V, depth: u8) {
        let own = &mut self.facts[v as usize].depth;
        *own = depth.max(*own);
    }
    pub(super) fn depth_at(&self, rank: u16) -> u8 {
        let loops = &self.c.loops;
        loops
            .get(loops.len().wrapping_sub(rank as usize))
            .map_or(0, |it| it.depth as u8)
    }
    pub(super) fn depth_of(&self, v: V) -> u8 {
        self.facts(v).depth
    }
    fn facts(&self, v: V) -> Facts {
        self.facts.get(v as usize).copied().unwrap_or_default()
    }
    pub(super) fn latest(&self, v: V) -> V {
        self.facts(v).latest
    }
    /// Of two pinned values, for which zero may stand. None if neither lies on all ways to the other.
    pub(super) fn later(&self, f: &Func, a: V, b: V) -> Option<V> {
        if a == 0 || b == 0 || a == b {
            return Some(a.max(b));
        } else if a == NONE || b == NONE {
            return None;
        }
        let (x, y) = (f.block_of[a], f.block_of[b]);
        let place = |v: V| {
            if f.at(v).op == PHI {
                0
            } else {
                self.order.former_place_of(v) + 1
            }
        };
        match () {
            () if x == y => Some(if place(a) > place(b) { a } else { b }),
            () if self.c.dominates(x, y) => Some(b),
            () if self.c.dominates(y, x) => Some(a),
            () => None,
        }
    }
    /// Later on, a load takes what more than one of the stores has written.
    pub(super) fn are_read_at_once(&self, f: &Func, stores: &[V]) -> bool {
        let (first, root) = (
            f.as_neighbour(stores[0]),
            self.objects.root(f, f.at(stores[0]).a),
        );
        let end = first.offset + first.size as i64 * stores.len() as i64;
        self.wide_loads.iter().any(|&load| {
            let it = f.as_neighbour(load);
            let overlaps = match it.base == first.base {
                true => it.offset < end && first.offset < it.offset + it.size as i64,
                false => f.at(root).op == SLOT && self.objects.root(f, it.base) == root,
            };
            it.size > first.size && overlaps && self.later(f, stores[0], load) == Some(load)
        })
    }
    /// By which neighbours are put in order.
    pub(super) fn key(&self, f: &Func, v: V) -> (V, i64) {
        f.parts_of_address(f.at(self.facts(v).nearest).a)
    }
    pub(super) fn member(&self, v: V) -> Option<(u32, u32)> {
        let it = *self.member_of.get(v as usize)?;
        (it != NO_MEMBER).then_some((it[0] as u32, it[1] as u32))
    }
}

impl Func {
    fn as_element(&self, v: V) -> Option<InRegister> {
        let d = self.at(v);
        let low = |size: u32| {
            self.as_element(d.a)
                .filter(|it| it.size >= size)
                .map(|it| InRegister { size, ..it })
        };
        match d.op {
            LANE => Some(InRegister {
                of: d.a,
                offset: d.b * size_of(d.x),
                size: size_of(d.x),
            }),
            BITCAST if self.ty(d.a) == V128 => Some(InRegister {
                of: d.a,
                offset: 0,
                size: size_of(d.ty),
            }),
            BITCAST | TRUNC => low(size_of(d.ty)),
            AND if let Some(mask @ (0xff | 0xffff)) = self.constant(d.b) => {
                low(mask.count_ones() / 8)
            }
            _ => None,
        }
    }
    pub(super) fn is_number(&self, v: V) -> bool {
        matches!(self.at(v).op, CONST | FCONST)
    }
    /// The same for values that are computed alike, down to this depth.
    pub(super) fn shape_of(&self, v: V, depth: u32) -> u32 {
        self.shape_with(SUB, v, depth)
    }
    /// With what counts for a subtraction.
    pub(super) fn shape_with(&self, minus: u8, v: V, depth: u32) -> u32 {
        let d = &Inst {
            op: if self.at(v).op == SUB {
                minus
            } else {
                self.at(v).op
            },
            ..*self.at(v)
        };
        let own = u32::from_le_bytes([d.op, d.ty, d.x, 1]).wrapping_mul(0x9e37_79b1);
        if depth == 0 || !d.floats() || d.op == LOAD {
            return own;
        }
        let shapes = self
            .operands(v)
            .map(|it| self.shape_with(minus, it, depth - 1));
        let turn = !commutes(d) as u32 * 5;
        let all = shapes.fold(0u32, |all, it| all.rotate_left(turn).wrapping_add(it));
        own ^ all.wrapping_mul(0x85eb_ca6b).rotate_left(13)
    }
    /// How well the second goes into the lane behind the first.
    pub(super) fn likeness(&self, a: V, b: V, depth: u32) -> u32 {
        let (x, y) = (self.at(a), self.at(b));
        let is_sum = |d: &Inst| matches!(d.op, ADD | SUB);
        if a == b || (self.is_number(a) && self.is_number(b)) {
            3
        } else if x.ty != y.ty || !(x.op == y.op || (is_sum(x) && is_sum(y))) {
            0
        } else if x.op == LOAD {
            let (x, y) = (self.as_neighbour(a), self.as_neighbour(b));
            match y.offset.wrapping_sub(x.offset) {
                _ if (x.base, x.size) != (y.base, y.size) => 1,
                ahead if ahead == x.size as i64 => 6,
                ahead if ahead == -(x.size as i64) => 4,
                _ => 2,
            }
        } else if depth == 0 || !x.floats() || !y.floats() || !matches!(x.arity(), 1 | 2) {
            1
        } else if x.arity() == 1 {
            1 + self.likeness(x.a, y.a, depth - 1)
        } else {
            let both =
                |p: V, q: V| self.likeness(x.a, p, depth - 1) + self.likeness(x.b, q, depth - 1);
            let crossed = if commutes(x) || commutes(y) {
                both(y.b, y.a)
            } else {
                0
            };
            1 + (x.op == y.op) as u32 + both(y.a, y.b).max(crossed)
        }
    }
    /// The size of loads to which the same operations lead, and of which the second follows the first.
    fn size_of_next_loads(&self, a: V, b: V, depth: u32) -> Option<u32> {
        let (x, y) = (self.at(a), self.at(b));
        if a == b || (x.op, x.x, x.ty) != (y.op, y.x, y.ty) {
            None
        } else if x.op == LOAD {
            (self.likeness(a, b, 0) == 6).then(|| self.bytes_of(x.x))
        } else if depth == 0 || !x.floats() || !y.floats() {
            None
        } else {
            let crossed = [(x.a, y.b), (x.b, y.a)].into_iter().filter(|_| commutes(x));
            let mut pairs = self.operands(a).zip(self.operands(b)).chain(crossed);
            pairs.find_map(|(p, q)| self.size_of_next_loads(p, q, depth - 1))
        }
    }
    fn lead_to_row(&self, lanes: &[V]) -> bool {
        let size = |i: usize| self.size_of_next_loads(lanes[i], lanes[i + 1], 4);
        let last = lanes.len() - 2;
        size(0).is_some_and(|it| {
            size(last).is_some()
                && (it > 1 || (last > 0 && size(1).is_some() && size(last - 1).is_some()))
        })
    }
    fn are_alike(&self, lanes: &[V]) -> bool {
        let first = self.at(lanes[0]);
        let types = |v: V| self.operands(v).map(|it| self.ty(it));
        lanes.iter().all(|&v| {
            let d = self.at(v);
            let is_same_pattern = d.op != INSN || d.a == first.a;
            (d.op, d.x) == (first.op, first.x)
                && d.floats()
                && is_same_pattern
                && types(v).eq(types(lanes[0]))
        })
    }
    /// What is combined by the operation, for which a subtraction may stand. `note` is told about the steps.
    /// To add nothing to it or to multiply it by one changes no bit, as it does of some that are no numbers.
    fn bears_arithmetic(&self, v: V) -> bool {
        let d = self.at(v);
        d.ty <= I64
            || matches!(d.op, ADD..=DIV | SQRT | I2F | U2F | F2F)
            || self.number_in(v).is_some()
    }
    pub(super) fn terms_of(&self, root: V, op: u8, note: &mut dyn FnMut(V)) -> Vec<Term> {
        let (mut work, mut terms) = (
            vec![Term {
                v: root,
                is_negative: false,
            }],
            Vec::new(),
        );
        while let Some(it) = work.pop() {
            let d = self.at(it.v);
            if (d.op == op || (d.op, op) == (SUB, ADD))
                && d.floats()
                && d.fl & POINTS == 0
                && (it.v == root || self.uses[it.v] == 1)
                && terms.len() + work.len() < MOST_TERMS
            {
                work.push(Term {
                    v: d.b,
                    is_negative: it.is_negative != (d.op == SUB),
                });
                work.push(Term { v: d.a, ..it });
                note(it.v);
            } else {
                terms.push(it);
            }
        }
        terms
    }
    fn unit(&mut self, ty: u8, is_negative: bool) -> V {
        let number = if is_negative { -1 } else { 1 };
        if ty > I64 {
            self.number(ty, number as f64)
        } else {
            self.int(ty, number)
        }
    }
    fn as_multiple(&mut self, v: V, is_negative: bool) -> Multiple {
        let d = *self.at(v);
        let (of, by) = match d.op {
            _ if !d.floats() => (v, self.unit(d.ty, false)),
            NEG => (d.a, self.unit(d.ty, true)),
            MUL if self.is_number(d.b) => (d.a, d.b),
            SHL if let Some(by) = self.constant(d.b) => (d.a, self.int(d.ty, 1 << by)),
            ADD if d.a == d.b && d.ty > I64 => (d.a, self.number(d.ty, 2.0)),
            _ => (v, self.unit(d.ty, false)),
        };
        let by = match is_negative {
            true if d.ty > I64 => self.float(
                d.ty,
                self.at(by).imm() as u64 ^ 1 << (size_of(d.ty) * 8 - 1),
            ),
            true => self.un(NEG, d.ty, 0, by),
            false => by,
        };
        Multiple { of, by }
    }
}

impl<'a, 'b> Graph<'a, 'b> {
    pub(super) fn new(
        f: &'a mut Func,
        survey: &'a mut Survey<'b>,
        count: usize,
        regroups: bool,
    ) -> Self {
        Graph {
            f,
            survey,
            count,
            bundles: Vec::new(),
            regroups,
            could_regroup: false,
            open: vec![Vec::new(); MOST_LEVELS as usize + 1],
            phis: Vec::new(),
        }
    }
    /// With the same lowest bytes, but no more of them if they come from a register.
    pub(super) fn cut_to(&mut self, v: V, size: u32) -> V {
        if size >= 4 || self.f.as_element(v).is_none_or(|it| it.size <= size) {
            return v;
        }
        let (cut, facts) = (
            self.f.with_constant(AND, v, (1 << (size * 8)) - 1),
            self.survey.facts(v),
        );
        let all = &mut self.survey.facts;
        all.resize(all.len().max(cut as usize + 1), Facts::default());
        all[cut as usize] = facts;
        cut
    }
    fn add(&mut self, lanes: Vec<V>, made: Made) -> u32 {
        let height = lanes
            .iter()
            .map(|&it| self.survey.facts(it).height)
            .fold(0, u8::max);
        let number = self.bundles.len() as u32;
        if let Made::Open = made {
            self.open[height.min(MOST_LEVELS) as usize].push(number);
        }
        self.bundles.push(Bundle {
            lanes,
            made,
            v: 0,
            latest: 0,
            height,
            is_in_work: false,
        });
        number
    }
    /// Its number.
    pub(super) fn bundle(&mut self, lanes: Vec<V>) -> u32 {
        if let Some(known) = self.bundles.iter().position(|it| it.lanes == lanes) {
            return known as u32;
        }
        let (f, is_same) = (&*self.f, lanes.iter().all(|&it| it == lanes[0]));
        let has_load_that_spreads = f.is_arm64() || f.features & AVX2 != 0 || f.ty(lanes[0]) == F64;
        let made = if is_same
            && (has_load_that_spreads || !f.is_plain_access(lanes[0], LOAD))
            && f.as_element(lanes[0]).is_none()
        {
            Made::Same
        } else if lanes.iter().all(|&it| f.is_number(it)) {
            Made::Gathered(lanes.iter().map(|&it| Source::Number(it)).collect())
        } else {
            Made::Open
        };
        self.add(lanes, made)
    }
    fn settle(&mut self, number: u32, made: Made) {
        let it = &mut self.bundles[number as usize];
        if !matches!(made, Made::Gathered(_) | Made::Same) {
            for (&v, lane) in it.lanes.iter().zip(0..).filter(|it| *it.0 != 0) {
                if let Some(place) = self
                    .survey
                    .member_of
                    .get_mut(v as usize)
                    .filter(|it| **it == NO_MEMBER)
                {
                    *place = [number as u16, lane];
                }
            }
        }
        it.made = made;
    }
    /// Leaves the survey as it has been.
    pub(super) fn into_bundles(self) -> Vec<Bundle> {
        for &v in self.bundles.iter().flat_map(|it| &it.lanes) {
            if let Some(it) = self.survey.member_of.get_mut(v as usize) {
                *it = NO_MEMBER;
            }
        }
        self.bundles
    }

    fn pieces_of(&self, lanes: &[V]) -> Option<Vec<Piece>> {
        let (f, lanes) = (
            &*self.f,
            &lanes[..lanes.iter().take_while(|&&it| it != 0).count()],
        );
        if !lanes
            .iter()
            .all(|&it| f.is_plain_access(it, LOAD) && f.at(it).x == f.at(lanes[0]).x)
        {
            return None;
        }
        let all: Vec<Neighbour> = lanes.iter().map(|&it| f.as_neighbour(it)).collect();
        let follows = |a: &Neighbour, b: &Neighbour| {
            a.base == b.base && a.offset.wrapping_add(a.size as i64) == b.offset
        };
        let lengths = all.chunk_by(follows).map(|it| it.len());
        let count = 1 << lengths.fold(0, |all, it| all | it).trailing_zeros();
        if (count < all.len() && count < 2) || count as u32 * all[0].size < 4 {
            return None;
        }
        let piece = |loads: &[V]| {
            let ahead_of = match loads.iter().filter(|&&it| f.at(it).floats()).count() {
                0 => self
                    .survey
                    .order
                    .first_load(f, self.survey.objects, loads)?,
                floating if floating == count => 0,
                _ => return None,
            };
            let fl = (loads.iter()).fold(UNCHANGING, |all, &it| all & f.at(it).fl);
            Some(Piece {
                address: f.at(loads[0]).a,
                count: count as u32,
                ahead_of,
                fl,
            })
        };
        lanes.chunks(count).map(piece).collect()
    }
    fn sources_of(&self, number: u32) -> Vec<Source> {
        let (f, lanes) = (&*self.f, &self.bundles[number as usize].lanes);
        let least = (lanes.iter())
            .fold(f.known[lanes[0]], |all, &it| all.or(f.known[it]))
            .least_size();
        let source = |&v: &V| match self.survey.member(v) {
            _ if f.is_number(v) => Source::Number(v),
            _ if let Some(it) = f
                .as_element(v)
                .filter(|it| it.size >= least.min(size_of(f.ty(v)))) =>
            {
                Source::Element(it)
            }
            Some((bundle, lane)) => Source::Lane(bundle, lane),
            None => Source::Scalar(v),
        };
        lanes.iter().map(source).collect()
    }
    /// All of it is at hand in other bundles.
    fn pick(&mut self, number: u32) -> bool {
        let (sources, mut from) = (self.sources_of(number), Vec::new());
        for &it in &sources {
            match it {
                Source::Scalar(_) => return false,
                Source::Lane(bundle, _) if !from.contains(&bundle) => from.push(bundle),
                Source::Element(it) if !from.contains(&!it.of) => from.push(!it.of),
                _ => {}
            }
        }
        if from.len() <= MOST_SOURCES {
            self.settle(number, Made::Gathered(sources));
        }
        from.len() <= MOST_SOURCES
    }
    fn join_phis(&mut self, number: u32) -> bool {
        let (f, lanes) = (&*self.f, self.bundles[number as usize].lanes.clone());
        let b = f.block_of[lanes[0]];
        let is_free =
            |&v: &V| f.at(v).op == PHI && f.block_of[v] == b && self.survey.member(v).is_none();
        if !lanes.iter().all(is_free) || !are_distinct(&lanes) || f.block(b).preds.len() > 4 {
            return false;
        }
        let ways = f.block(b).preds.len() as u32;
        self.settle(number, Made::Phis(Vec::new()));
        let operands = (0..ways).map(|i| {
            let all = lanes.iter().map(|&it| self.f.incoming_or_zero(it, i));
            let all = all.collect();
            self.bundle(all)
        });
        let operands = operands.collect();
        self.bundles[number as usize].made = Made::Phis(operands);
        true
    }
    fn settle_at_once(&mut self, number: u32) -> bool {
        let lanes = self.bundles[number as usize].lanes.clone();
        if let Some(pieces) = self.pieces_of(&lanes) {
            self.settle(number, Made::Row(pieces));
            return true;
        }
        self.pick(number)
            || self.join_phis(number)
            || (self.f.at(lanes[0]).op != LOAD
                && self.f.are_alike(&lanes)
                && self.f.lead_to_row(&lanes)
                && self.take_apart(number))
    }

    /// Each in the order that suits the lane ahead.
    fn turn_operands(&self, pairs: &mut [[V; 2]], may_turn: &dyn Fn(usize) -> bool) {
        let first = (0..pairs.len()).find(|&i| !may_turn(i)).unwrap_or(0);
        let steps = (first + 1..pairs.len()).map(|i| [i - 1, i]);
        for [done, i] in steps.chain((0..first).rev().map(|i| [i + 1, i])) {
            let likeness = |a: V, b: V| {
                if done < i {
                    self.f.likeness(a, b, 2)
                } else {
                    self.f.likeness(b, a, 2)
                }
            };
            let ([a, b], [x, y]) = (pairs[done], pairs[i]);
            if may_turn(i) && likeness(a, y) + likeness(b, x) > likeness(a, x) + likeness(b, y) {
                pairs[i] = [y, x];
            }
        }
    }
    fn multiples(&mut self, all: &[Multiple]) -> u32 {
        let (of, ty) = (
            self.bundle(all.iter().map(|it| it.of).collect()),
            self.f.ty(all[0].of),
        );
        let one = self.f.unit(ty, false);
        if all.iter().all(|it| it.by == one) {
            return of;
        }
        let by = self.bundle(all.iter().map(|it| it.by).collect());
        self.add(
            Vec::new(),
            Made::Alike(Inst::new(MUL, ty, 0, 0, 0, 0), vec![of, by]),
        )
    }
    /// Two lanes at a time are sums of multiples of the same two values. One side is the other in another order then.
    fn as_butterflies(&mut self, lanes: &[V]) -> Option<[Vec<Multiple>; 2]> {
        let terms = |&v: &V| {
            let d = *self.f.at(v);
            matches!(d.op, ADD | SUB).then(|| {
                [
                    self.f.as_multiple(d.a, false),
                    self.f.as_multiple(d.b, d.op == SUB),
                ]
            })
        };
        let mut all = lanes
            .iter()
            .map(terms)
            .collect::<Option<Vec<[Multiple; 2]>>>()?;
        let (one, mut is_done) = (self.f.unit(self.f.ty(lanes[0]), false), 0u32);
        for p in 0..all.len() {
            if is_done >> p & 1 != 0 {
                continue;
            }
            let [x, y] = all[p];
            let is_partner =
                |it: &[Multiple; 2]| [[x.of, y.of], [y.of, x.of]].contains(&it.map(|it| it.of));
            let q = p + 1 + all[p + 1..].iter().position(is_partner)?;
            let [other_x, other_y] = if all[q][0].of == x.of {
                all[q]
            } else {
                [all[q][1], all[q][0]]
            };
            (all[p], all[q]) = match y.by == one && other_x.by == one {
                true => ([y, x], [other_x, other_y]),
                false => ([x, y], [other_y, other_x]),
            };
            is_done |= 1 << q;
        }
        let sides = [0, 1].map(|side| all.iter().map(|it| it[side]).collect::<Vec<Multiple>>());
        are_distinct(&sides[0].iter().map(|it| it.of).collect::<Vec<V>>()).then_some(sides)
    }
    /// The lanes combine as many integers, each in its own order.
    fn as_chain(&mut self, lanes: &[V]) -> Option<Made> {
        let (f, d) = (&*self.f, *self.f.at(lanes[0]));
        let op = if d.op == SUB { ADD } else { d.op };
        if d.ty > I64
            || !matches!(op, ADD | MUL | AND | OR | XOR)
            || lanes
                .iter()
                .all(|&it| f.shape_of(it, 2) == f.shape_of(lanes[0], 2))
        {
            return None;
        }
        let mut rows: Vec<Vec<Term>> = lanes
            .iter()
            .map(|&it| f.terms_of(it, op, &mut |_| {}))
            .collect();
        let count = rows[0].len();
        if !(3..=8).contains(&count) || rows.iter().any(|it| it.len() != count) {
            return None;
        }
        rows[0].sort_by_number(|it| (f.at(it.v).op == PHI, it.is_negative));
        for lane in 1..rows.len() {
            let (ahead, rest) = rows.split_at_mut(lane);
            let (ahead, own) = (&ahead[lane - 1], &mut rest[0]);
            let likeness = |[i, j]: [usize; 2]| {
                f.likeness(ahead[i].v, own[j].v, 2) * 2
                    + (ahead[i].is_negative == own[j].is_negative) as u32
            };
            let mut pairs: Vec<[usize; 2]> = (0..count * count)
                .map(|it| [it / count, it % count])
                .collect();
            pairs.sort_by_number(|&it| core::cmp::Reverse(likeness(it)));
            let mut chosen = vec![count; count];
            for [i, j] in pairs {
                if chosen[i] == count && !chosen.contains(&j) {
                    chosen[i] = j;
                }
            }
            *own = chosen.into_iter().map(|it| own[it]).collect();
        }
        let mut so_far = None;
        for i in 0..count {
            let subtracts = i != 0 && rows.iter().all(|it| it[i].is_negative);
            let next = match subtracts || rows.iter().all(|it| !it[i].is_negative) {
                true => self.bundle(rows.iter().map(|it| it[i].v).collect()),
                false => {
                    let all: Vec<Multiple> = rows
                        .iter()
                        .map(|it| self.f.as_multiple(it[i].v, it[i].is_negative))
                        .collect();
                    self.multiples(&all)
                }
            };
            let Some(first) = so_far.replace(next) else {
                continue;
            };
            let made = Made::Alike(
                Inst::new(if subtracts { SUB } else { op }, d.ty, 0, 0, 0, 0),
                vec![first, next],
            );
            if i + 1 == count {
                return Some(made);
            }
            so_far = Some(self.add(Vec::new(), made));
        }
        None
    }
    fn as_sum(&mut self, lanes: &[V]) -> Made {
        let ty = self.f.ty(lanes[0]);
        let like = |op: u8, fl: u8| Inst::new(op, ty, 0, 0, 0, 0).with(fl);
        if let Some([a, b]) = self.as_butterflies(lanes) {
            let b = self.multiples(&b);
            return Made::Alike(like(ADD, 0), vec![self.multiples(&a), b]);
        }
        let op_of = |f: &Func, v: V| {
            Some(f.at(v).op).filter(|&it| matches!(it, ADD | SUB) && f.at(v).floats())
        };
        let has = |op: u8| lanes.iter().any(|&it| op_of(self.f, it) == Some(op));
        let (adds, subtracts) = (has(ADD), has(SUB));
        let nothing = match ty > I64 && adds {
            true => self.f.number(ty, -0.0),
            false => self.f.zero(ty),
        };
        let f = &*self.f;
        let pair = |&v: &V| op_of(f, v).map_or([v, nothing], |_| [f.at(v).a, f.at(v).b]);
        let mut pairs: Vec<[V; 2]> = lanes.iter().map(pair).collect();
        self.turn_operands(&mut pairs, &|i| adds && op_of(f, lanes[i]) != Some(SUB));
        let fl = (lanes.iter()).fold(EXACT, |all, &it| {
            all & op_of(f, it).map_or(EXACT, |_| f.at(it).fl)
        });
        let a = self.bundle(pairs.iter().map(|it| it[0]).collect());
        if !(adds && subtracts) {
            let b = self.bundle(pairs.iter().map(|it| it[1]).collect());
            return Made::Alike(like(if adds { ADD } else { SUB }, fl), vec![a, b]);
        }
        let multiple = |i: usize| {
            self.f
                .as_multiple(pairs[i][1], op_of(self.f, lanes[i]) == Some(SUB))
        };
        let b: Vec<Multiple> = (0..lanes.len()).map(multiple).collect();
        Made::Alike(like(ADD, 0), vec![a, self.multiples(&b)])
    }
    fn can_shift_each_lane(&self) -> bool {
        self.f.is_arm64() || self.f.features & AVX2 != 0
    }
    fn as_alike(&mut self, lanes: &[V]) -> Option<Made> {
        let (f, d) = (&*self.f, *self.f.at(lanes[0]));
        let is_possible = match d.op {
            SHL..=ROR => self.can_shift_each_lane() || lanes.iter().all(|&it| f.at(it).b == d.b),
            DIV..=UMOD if d.ty <= I64 => {
                f.at(d.b).op == CONST && lanes.iter().all(|&it| f.at(it).b == d.b)
            }
            MULHI | UMULHI | CTZ | F2U => false,
            ADD..=SELECT | ROUND | FMIN | FMAX => true,
            INSN => {
                d.a & OF_OPTIMIZER == 0
                    && self.survey.objects.world.link.patterns.at(d.a).effects & MEANING
                        == MEANS_FUNCTION
            }
            _ => false,
        };
        if !is_possible || !f.are_alike(lanes) || f.operands(lanes[0]).any(|it| f.ty(it) > F64) {
            return None;
        }
        let mut operands: Vec<Vec<V>> = f.operands(lanes[0]).map(|_| Vec::new()).collect();
        if commutes(&d) {
            let mut pairs: Vec<[V; 2]> = lanes.iter().map(|&it| [f.at(it).a, f.at(it).b]).collect();
            self.turn_operands(&mut pairs, &|_| true);
            operands = [0, 1]
                .map(|side| pairs.iter().map(|it| it[side]).collect())
                .into();
        } else {
            for &v in lanes {
                (operands.iter_mut().zip(f.operands(v))).for_each(|(all, it)| all.push(it));
            }
        }
        let fl = (lanes.iter()).fold(EXACT, |all, &it| all & f.at(it).fl);
        if d.op == EXT {
            operands[0]
                .iter_mut()
                .for_each(|it| *it = self.cut_to(*it, size_of(d.x)));
        }
        let like = if d.op == INSN { d } else { d.with(fl) };
        Some(Made::Alike(
            like,
            operands.into_iter().map(|it| self.bundle(it)).collect(),
        ))
    }
    /// Where the operation is missing, it would have changed nothing.
    fn as_alike_but_for_some(&mut self, lanes: &[V]) -> Option<Made> {
        let (f, ty) = (&*self.f, self.f.ty(lanes[0]));
        let has_number = |v: V| f.at(v).floats() && f.at(v).arity() == 2 && f.is_number(f.at(v).b);
        let is_multiple = |&&v: &&V| {
            (matches!(f.at(v).op, MUL | SHL) && has_number(v))
                || (f.at(v).op == NEG && f.at(v).floats())
        };
        let are_enough = |count: usize| count * 2 >= lanes.len();
        if are_enough(lanes.iter().filter(is_multiple).count()) {
            let negates = ty > I64 && lanes.iter().any(|&it| f.at(it).op == NEG);
            if !negates && !lanes.iter().all(|&it| f.bears_arithmetic(it)) {
                return None;
            }
            let all: Vec<Multiple> = lanes
                .iter()
                .map(|&it| self.f.as_multiple(it, false))
                .collect();
            if negates
                && all
                    .iter()
                    .any(|it| self.f.number_in(it.by).map(f64::abs) != Some(1.0))
            {
                return None;
            }
            let [of, by] = [
                all.iter().map(|it| it.of).collect(),
                all.iter().map(|it| it.by).collect(),
            ]
            .map(|it| self.bundle(it));
            return Some(Made::Alike(Inst::new(MUL, ty, 0, 0, 0, 0), vec![of, by]));
        } else if ty > I64 {
            return None;
        }
        let has_more = |&&v: &&V| {
            are_enough(
                lanes
                    .iter()
                    .filter(|&&it| (f.at(it).op, f.at(it).x) == (f.at(v).op, f.at(v).x))
                    .count(),
            )
        };
        let d = *f.at(*lanes.iter().find(has_more)?);
        let is_it = |v: V| (f.at(v).op, f.at(v).x) == (d.op, d.x) && f.at(v).floats();
        let of: Vec<V> = lanes
            .iter()
            .map(|&it| if is_it(it) { f.at(it).a } else { it })
            .collect();
        if d.op == EXT {
            let fits = |&v: &V| is_it(v) || f.known[v].fits(size_of(d.x), matches!(d.x, U8 | U16));
            return lanes
                .iter()
                .all(fits)
                .then(|| Made::Alike(d, vec![self.bundle(of)]));
        }
        let shifts = matches!(d.op, SHR..=ROR) && self.can_shift_each_lane();
        if !(shifts || matches!(d.op, AND | OR | XOR))
            || !lanes.iter().all(|&it| !is_it(it) || has_number(it))
        {
            return None;
        }
        let nothing = self.f.int(self.f.ty(d.b), -((d.op == AND) as i64));
        let by = |(&v, &of): (&V, &V)| if v == of { nothing } else { self.f.at(v).b };
        let by = lanes.iter().zip(&of).map(by).collect();
        Some(Made::Alike(
            d.with(0),
            vec![self.bundle(of), self.bundle(by)],
        ))
    }
    fn take_apart(&mut self, number: u32) -> bool {
        let (f, it) = (&*self.f, &self.bundles[number as usize]);
        let lanes = it.lanes.clone();
        let is_sum = |&&v: &&V| matches!(f.at(v).op, ADD | SUB) && f.at(v).floats();
        if it.height >= MOST_LEVELS {
            return false;
        }
        let are_sums = lanes.iter().filter(is_sum).count() * 2 > lanes.len()
            && lanes.iter().all(|&it| f.bears_arithmetic(it));
        let made = self.as_chain(&lanes).or_else(|| match are_sums {
            true => Some(self.as_sum(&lanes)),
            false => self
                .as_alike(&lanes)
                .or_else(|| self.as_alike_but_for_some(&lanes)),
        });
        made.map(|it| self.settle(number, it)).is_some()
    }

    /// Of these bundles, each once.
    fn lanes_without_bundle(&self, numbers: &[u32]) -> Vec<V> {
        let mut all = Vec::new();
        for &v in numbers
            .iter()
            .flat_map(|&it| &self.bundles[it as usize].lanes)
        {
            if self.survey.member(v).is_none() && !self.f.is_number(v) && !all.contains(&v) {
                all.push(v);
            }
        }
        all
    }
    fn form_rows(&mut self, waiting: &[u32]) {
        let (f, loads) = (&*self.f, self.lanes_without_bundle(waiting));
        let plain = loads.into_iter().filter(|&it| f.is_plain_access(it, LOAD));
        let mut all: Vec<(u8, Neighbour)> =
            plain.map(|it| (f.at(it).x, f.as_neighbour(it))).collect();
        all.shared_sort_unstable();
        let follows = |a: &(u8, Neighbour), b: &(u8, Neighbour)| {
            (a.0, a.1.base, a.1.offset.wrapping_add(a.1.size as i64)) == (b.0, b.1.base, b.1.offset)
        };
        for mut row in all.chunk_by(follows) {
            while row.len() > 1 {
                let count = self.count.min(1 << row.len().ilog2());
                let mut lanes: Vec<V> = row[..count].iter().map(|it| it.1.v).collect();
                lanes.resize(self.count, 0);
                if let Some(pieces) = self.pieces_of(&lanes) {
                    let number = self.add(lanes, Made::Same);
                    self.settle(number, Made::Row(pieces));
                }
                row = &row[count..];
            }
        }
    }
    fn add_and_take_apart(&mut self, lanes: &[V]) {
        let number = self.add(lanes.into(), Made::Same);
        if !self.take_apart(number) {
            self.bundles.pop();
        }
    }
    /// Those that are alike stand together.
    fn sorted_by_shape(&self, mut all: Vec<V>) -> Vec<(u32, V)> {
        let f = &*self.f;
        all.sort_by_number(|&it| self.survey.key(f, it));
        let mut all: Vec<(u32, V)> = all.into_iter().map(|it| (f.shape_of(it, 2), it)).collect();
        all.sort_by_number(|it| it.0);
        all
    }
    /// Puts together the lanes in another way, from which the bundles can be picked.
    fn regroup(&mut self, waiting: &[u32]) {
        let is_mixed = |&it: &u32| !self.f.are_alike(&self.bundles[it as usize].lanes);
        let (mixed, alike): (Vec<u32>, Vec<u32>) = waiting.iter().copied().partition(is_mixed);
        let all = self.sorted_by_shape(self.lanes_without_bundle(if self.regroups {
            waiting
        } else {
            &alike
        }));
        for kin in all.chunk_by(|a, b| a.0 == b.0) {
            let kin: Vec<V> = kin.iter().map(|it| it.1).collect();
            for lanes in kin.chunks_exact(self.count) {
                if self.f.lead_to_row(lanes) {
                    self.add_and_take_apart(lanes);
                }
            }
        }
        let all = self.sorted_by_shape(self.lanes_without_bundle(&mixed));
        if all.len() > self.count
            && all
                .chunk_by(|a, b| a.0 == b.0)
                .all(|it| it.len().is_multiple_of(self.count))
        {
            self.could_regroup = true;
            let all: Vec<V> = all.iter().map(|it| it.1).collect();
            if self.regroups {
                all.chunks(self.count)
                    .for_each(|it| self.add_and_take_apart(it));
            }
        }
        let repeats = |&it: &u32| !are_distinct(&self.bundles[it as usize].lanes);
        let (repeating, mut first): (Vec<u32>, usize) =
            (waiting.iter().copied().filter(repeats).collect(), 0);
        for last in 0..repeating.len() {
            let all = self.lanes_without_bundle(&repeating[first..=last]);
            let have_same_type = all.iter().all(|&it| self.f.ty(it) == self.f.ty(all[0]));
            if all.len() == self.count && have_same_type {
                self.add_and_take_apart(&all);
                first = last + 1;
            } else if all.len() > self.count || !have_same_type {
                first = last;
            }
        }
    }
    pub(super) fn is_too_large(&self) -> bool {
        self.bundles.len() > MOST_BUNDLES
    }
    /// Finds out how all that has been asked for is made.
    pub(super) fn complete(&mut self) -> Option<()> {
        while !self.is_too_large() {
            let Some(height) = self.open.iter().rposition(|it| !it.is_empty()) else {
                return Some(());
            };
            let mut waiting = core::mem::take(&mut self.open[height]);
            waiting.retain(|&it| !self.settle_at_once(it));
            waiting.retain(|&it| !self.pick(it));
            match height {
                0 => self.form_rows(&waiting),
                _ => self.regroup(&waiting),
            }
            for number in waiting {
                if !self.pick(number) && !self.take_apart(number) {
                    let lanes = &self.bundles[number as usize].lanes;
                    let is_same = lanes.iter().all(|&it| it == lanes[0]);
                    let made = if is_same {
                        Made::Same
                    } else {
                        Made::Gathered(self.sources_of(number))
                    };
                    self.settle(number, made);
                }
            }
        }
        no()
    }

    /// Makes what stands for the lanes.
    pub(super) fn visit(&mut self, number: u32) -> Option<V> {
        let it = &mut self.bundles[number as usize];
        if it.v != 0 {
            let uses = &mut self.f.uses[it.v];
            *uses = uses.saturating_add((self.f.rank[it.v] == STANDS_IN) as u8);
            return Some(it.v);
        } else if core::mem::replace(&mut it.is_in_work, true) {
            return no();
        }
        let (lanes, mut made) = (
            it.lanes.clone(),
            core::mem::replace(&mut it.made, Made::Open),
        );
        if lanes.iter().any(|&it| self.f.repl[it] != 0) {
            return no();
        }
        let (mut latest, first) = (0, lanes.first().map_or(0, |&it| it));
        let mut d = Inst::new(PARAM, self.f.ty(first), 0, 0, number, 0);
        match &mut made {
            Made::Open => unreachable!(),
            Made::Same => latest = self.survey.latest(first),
            Made::Row(pieces) => {
                for it in pieces {
                    let own = if it.ahead_of == 0 {
                        self.survey.latest(it.address)
                    } else {
                        it.ahead_of
                    };
                    latest = self.survey.later(self.f, latest, own)?;
                }
                d = Inst {
                    b: number,
                    fl: STAYS,
                    ..*self.f.at(first)
                };
            }
            Made::Gathered(sources) => {
                for (it, &v) in sources.iter_mut().zip(&lanes) {
                    if matches!(*it, Source::Lane(from, _) if self.bundles[from as usize].is_in_work)
                    {
                        *it = Source::Scalar(v);
                    }
                    let own = match *it {
                        Source::Lane(from, _) => {
                            self.visit(from)?;
                            self.bundles[from as usize].latest
                        }
                        Source::Element(it) => self.survey.latest(it.of),
                        _ => self.survey.latest(v),
                    };
                    latest = self.survey.later(self.f, latest, own)?;
                }
            }
            Made::Phis(_) => {
                latest = first;
                self.phis.push(number);
            }
            Made::Alike(like, of) => {
                let mut operands =
                    (of.iter().map(|&it| self.visit(it))).collect::<Option<Vec<V>>>()?;
                for &it in &*of {
                    latest = self
                        .survey
                        .later(self.f, latest, self.bundles[it as usize].latest)?;
                }
                if commutes(like) && self.f.is_number(operands[0]) {
                    operands.reverse();
                }
                d = match like.op {
                    INSN => self.f.with_words(*like, &operands),
                    _ => {
                        operands.resize(3, 0);
                        Inst {
                            a: operands[0],
                            b: operands[1],
                            c: operands[2],
                            ..*like
                        }
                    }
                };
            }
        }
        let f = &mut *self.f;
        let v = match made {
            Made::Same => first,
            Made::Alike(..) => f.intern(d),
            _ => {
                let v = f.push(d, NONE);
                f.rank[v] = STANDS_IN;
                v
            }
        };
        if f.rank[v] == STANDS_IN {
            let known = lanes.iter().filter(|&&it| it != 0).map(|&it| f.known[it]);
            if let Some(all) = known.reduce(Known::or) {
                f.known[v] = f.known[v].and(all);
            }
            f.uses[v] = 1;
        }
        let it = &mut self.bundles[number as usize];
        (it.v, it.latest, it.made, it.is_in_work) = (v, latest, made, false);
        Some(v)
    }
    /// What goes into the phis is there in time.
    pub(super) fn visit_operands_of_phis(&mut self) -> Option<()> {
        while let Some(number) = self.phis.pop() {
            let it = &self.bundles[number as usize];
            let (Made::Phis(operands), b) = (&it.made, self.f.block_of[it.lanes[0]]) else {
                unreachable!()
            };
            for (it, i) in operands.clone().into_iter().zip(0..) {
                self.visit(it)?;
                let end = self.f.last(self.f.block(b).preds[i]);
                if self
                    .survey
                    .later(self.f, self.bundles[it as usize].latest, end)
                    != Some(end)
                {
                    return no();
                }
            }
        }
        Some(())
    }
}
