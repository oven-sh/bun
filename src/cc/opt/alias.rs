//! Which accesses may touch the same memory.
use super::World;
use super::cfg::Cfg;
use super::func::*;
use super::traits::*;
use crate::asm::OF_OPTIMIZER;
use crate::ir::*;

/// A piece of memory.
#[derive(Copy, Clone)]
pub(super) struct Place {
    /// What tells the object in which it lies.
    pub(super) root: V,
    pub(super) base: V,
    pub(super) offset: i64,
    /// `ANY_SIZE`: it may begin ahead of the address as well.
    pub(super) size: u32,
    /// To which the rest has been added, which lies in a range and is `offset` but for a multiple of `stride`.
    pointer: V,
    range: [i64; 2],
    stride: u64,
}
pub(super) const ANY_SIZE: u32 = u32::MAX;

impl Place {
    /// Another turn of a loop may have made another object with the same root.
    pub(super) fn is_in_latest(&self) -> bool {
        self.pointer == self.root
    }
    pub(super) fn is_fixed(&self) -> bool {
        self.pointer == self.base
    }
    /// Other offsets from the same base.
    pub(super) fn from_to(&self, start: i64, end: i64) -> Place {
        let range = self.range.map(|it| it.saturating_add(start - self.offset));
        Place {
            offset: start,
            size: (end - start) as u32,
            range,
            ..*self
        }
    }
}

#[derive(Copy, Clone, PartialEq)]
pub(super) enum Overlap {
    None,
    Maybe,
    /// The distance from the first to the second.
    At(i64),
}

pub(super) struct Objects<'a> {
    pub(super) world: &'a World<'a>,
    roots: Vec<V>,
    /// By root: how others have got hold of the address.
    escapes: Vec<u8>,
    /// Of a variable that shares the stack with others.
    has_lost_track: bool,
}

const MOST_LEVELS: u32 = 16;
const IS_RETURNED: u8 = 1;
const GETS_AROUND: u8 = 2;
/// To a function that is trusted not to keep it. That does not count.
const IS_LENT: u8 = 4;

fn gcd(a: u64, b: u64) -> u64 {
    if b == 0 { a } else { gcd(b, a % b) }
}

impl Func {
    fn is_no_pointer(&self, v: V) -> bool {
        self.known[v].lo > -1 << 31 && self.known[v].hi < LOWEST_ADDRESS
    }
    /// Of an addition or a subtraction: the operand that points to the object, and the other one.
    pub(super) fn pointer_and_distance(&self, d: &Inst) -> Option<(V, V)> {
        match d.op {
            _ if d.ty != I64 => None,
            ADD | SUB if d.fl & POINTS != 0 || self.is_no_pointer(d.b) => Some((d.a, d.b)),
            ADD if self.is_no_pointer(d.a) => Some((d.b, d.a)),
            ADD if matches!(self.at(d.a).op, SLOT | GADDR) && self.at(d.b).op == CONST => {
                Some((d.a, d.b))
            }
            _ => None,
        }
    }
    /// It has come into being in this call.
    pub(super) fn is_local(&self, root: V) -> bool {
        let d = self.at(root);
        matches!(d.op, SLOT | ALLOCA) || (d.op == CALL && d.fl & FRESH != 0)
    }
    fn is_named(&self, root: V) -> bool {
        self.is_local(root) || self.at(root).op == GADDR
    }
    /// The number among those that come in general registers, and the value.
    pub(super) fn general_arguments(&self, call: V) -> impl Iterator<Item = (u32, V)> {
        let all = self.arguments(call).iter();
        all.filter(|it| it[1] < A_FPR).map(|it| (it[1], it[0]))
    }
}

impl<'a> Objects<'a> {
    /// For questions about a single place.
    pub(super) fn unknown(world: &'a World<'a>) -> Objects<'a> {
        Objects {
            world,
            roots: Vec::new(),
            escapes: Vec::new(),
            has_lost_track: true,
        }
    }
    /// Uses have been counted.
    pub(super) fn of(f: &Func, c: &Cfg, world: &'a World<'a>) -> Objects<'a> {
        let count = f.insts.n();
        let mut it = Objects {
            world,
            roots: (0..count).collect(),
            escapes: vec![(f.flags & FN_TWICE != 0) as u8 * GETS_AROUND; count as usize],
            has_lost_track: false,
        };
        let is_derived = |&v: &V| {
            let d = f.at(v);
            d.ty == I64 && matches!(d.op, ADD | SUB | SELECT | PHI | CALL | CONST)
        };
        let all = (1..count).filter(is_derived);
        let (derived, unused): (Vec<V>, Vec<V>) = all.partition(|&v| f.uses[v] != 0);
        derived.iter().for_each(|&v| it.roots[v as usize] = 0);
        unused.iter().for_each(|&v| it.roots[v as usize] = NONE);
        let mut has_changed = true;
        while core::mem::take(&mut has_changed) {
            for &v in &derived {
                let (old, new) = (it.roots[v as usize], it.find_root(f, v, MOST_LEVELS));
                if old != new && old != v {
                    it.roots[v as usize] = if old != 0 && f.at(v).op == PHI {
                        v
                    } else {
                        new
                    };
                    has_changed = true;
                }
            }
        }
        for v in (1..count).filter(|&v| f.uses[v] != 0 && f.at(v).floats()) {
            it.note_escapes(f, v);
        }
        for &b in &c.order {
            let block = f.block(b);
            block
                .phis
                .iter()
                .chain(&block.insts)
                .for_each(|&v| it.note_escapes(f, v));
        }
        let shares = |v: V| f.at(v).op == SLOT && f.slots[f.at(v).a as usize].scope != 0;
        it.has_lost_track = (1..count).any(|v| it.escapes(v) && shares(v));
        it
    }
    /// Zero if it points to nothing, as far as is known.
    fn find_root(&self, f: &Func, v: V, depth: u32) -> V {
        let d = f.at(v);
        let common = |all: &mut dyn Iterator<Item = V>| {
            let roots = all.map(|it| self.root_within(f, it, depth / 2));
            let mut roots = roots.filter(|&it| it != 0);
            let first = roots.next().unwrap_or(0);
            if roots.all(|it| it == first) {
                first
            } else {
                v
            }
        };
        match d.op {
            CONST if (0..4096).contains(&d.imm()) => 0,
            PHI => common(&mut f.operands(v)),
            SELECT => common(&mut [d.b, d.c].into_iter()),
            CALL if self.world.traits_of(d).fl & RETURNS_FIRST != 0 => f
                .general_arguments(v)
                .next()
                .map_or(v, |it| self.root(f, it.1)),
            _ => match f.pointer_and_distance(d) {
                Some((pointer, distance)) if !self.leads_elsewhere(f, distance, depth / 4) => {
                    self.root_within(f, pointer, depth - 1)
                }
                _ => v,
            },
        }
    }
    /// C does not allow it, but that is how pointers follow what has moved.
    fn leads_elsewhere(&self, f: &Func, distance: V, depth: u32) -> bool {
        let d = f.at(distance);
        if d.op != SUB {
            return false;
        }
        let roots = [d.a, d.b].map(|it| self.root_within(f, it, depth));
        let may_be_object = |&it: &V| f.is_named(it) || !self.has_been_seen(f, it);
        roots[0] != roots[1] && roots.iter().any(may_be_object)
    }
    pub(super) fn leads_to_object(&self, f: &Func, v: V) -> bool {
        f.is_named(self.root(f, v))
    }
    pub(super) fn root(&self, f: &Func, v: V) -> V {
        self.root_within(f, v, MOST_LEVELS)
    }
    fn root_within(&self, f: &Func, v: V, depth: u32) -> V {
        match self.roots.get(v as usize) {
            Some(&known) if known != NONE => known,
            _ if f.at(v).floats() && depth != 0 => self.find_root(f, v, depth),
            _ => v,
        }
    }
    /// What it is made of counts as having got around.
    fn has_been_seen(&self, f: &Func, v: V) -> bool {
        !f.at(v).floats() || ((v as usize) < self.escapes.len() && f.uses[v] != 0)
    }
    /// Without telling which.
    pub(super) fn may_be_variable_of_block(&self, f: &Func, root: V) -> bool {
        self.has_lost_track && !f.is_named(root) && f.at(root).op != PARAM
    }
    /// It has been made since.
    pub(super) fn note_stand_in(&mut self, f: &Func, new: V, old: V) {
        self.roots.resize(f.insts.len(), NONE);
        self.roots[new as usize] = self.root(f, old);
    }
    fn let_escape(&mut self, f: &Func, v: V, does: bool) {
        self.note_way_out(f, v, does as u8 * GETS_AROUND);
    }
    fn note_way_out(&mut self, f: &Func, v: V, how: u8) {
        let root = self.root(f, v);
        self.escapes[root as usize] |= how;
    }
    fn note_escapes(&mut self, f: &Func, v: V) {
        let d = f.at(v);
        let harmless = match d.op {
            CMP | COPY => return,
            LOAD | STORE | ZERO | PREFETCH | ATOMIC | CMPXCHG => 1,
            ADD | SUB | PHI | SELECT if d.ty == I64 && self.roots[v as usize] != v => {
                if let Some((_, distance)) = f.pointer_and_distance(d) {
                    self.let_escape(f, distance, true);
                }
                return;
            }
            SUB if self.root(f, d.a) == self.root(f, d.b) => return,
            CALL => {
                let (keeps, known) = (
                    self.world.traits_of(d).keeps,
                    self.world.traits.at(d.callee()),
                );
                for &[it, place, _] in f.arguments(v) {
                    let is_in = |keeps: u8| place < A_COPY && keeps & bit_of_argument(place) != 0;
                    self.let_escape(f, it, is_in(keeps));
                    let is_lent = known.fl & IS_DESCRIBED == 0 || is_in(known.keeps);
                    self.note_way_out(f, it, is_lent as u8 * IS_LENT);
                }
                return;
            }
            RET => return (f.operands(v)).for_each(|it| self.note_way_out(f, it, IS_RETURNED)),
            INSN if d.a & OF_OPTIMIZER != 0 => {
                let takes_addresses = d.x as u32 & (P_READS | P_WRITES) != 0;
                (f.operands(v)).for_each(|it| self.let_escape(f, it, !takes_addresses));
                return;
            }
            INSN if d.x as u32 & P_IS_STATEMENT == 0 => {
                let patterns = &self.world.link.patterns;
                let pattern = patterns.at(d.a);
                for (it, i) in f.operands(v).zip(pattern.results..) {
                    let is_address = patterns.how(pattern, i) & H_MEMORY != 0;
                    self.let_escape(f, it, !is_address);
                }
                return;
            }
            _ => 0,
        };
        for it in f.operands(v).skip(harmless) {
            self.let_escape(f, it, true);
        }
    }
    pub(super) fn escapes(&self, root: V) -> bool {
        (self.escapes.get(root as usize)).is_none_or(|&it| it & !IS_LENT != 0)
    }
    pub(super) fn is_only_returned(&self, root: V) -> bool {
        self.escapes.get(root as usize) == Some(&IS_RETURNED)
    }
    /// Only addresses that have been computed from the root lead there.
    pub(super) fn is_hidden(&self, f: &Func, root: V) -> bool {
        (f.is_local(root) || self.private_bit(f, root) != 0) && !self.escapes(root)
    }
    pub(super) fn private_bit(&self, f: &Func, root: V) -> u64 {
        let d = f.at(root);
        if d.op == GADDR {
            self.world.private_bit(d.a)
        } else {
            0
        }
    }

    pub(super) fn place(&self, f: &Func, address: V, size: u32) -> Place {
        let (base, offset) = f.parts_of_address(address);
        let (mut pointer, mut range, mut stride) = (base, [offset; 2], 0);
        for _ in 0..3 {
            let d = f.at(pointer);
            let Some((rest, distance)) = f.pointer_and_distance(d) else {
                break;
            };
            let known = f.known[distance];
            range = match d.op {
                ADD => [
                    range[0].saturating_add(known.lo),
                    range[1].saturating_add(known.hi),
                ],
                _ => [
                    range[0].saturating_sub(known.hi),
                    range[1].saturating_sub(known.lo),
                ],
            };
            let factor = f
                .as_op(distance, MUL)
                .filter(|it| it.1 > 0 && f.is_small(it.0));
            stride = gcd(
                stride,
                factor.map_or_else(|| 1 << known.low_zeros().min(62), |it| it.1 as u64),
            );
            pointer = rest;
        }
        Place {
            root: self.root(f, address),
            base,
            offset,
            size,
            pointer,
            range,
            stride,
        }
    }
    /// Of a load or a store.
    pub(super) fn place_of(&self, f: &Func, d: &Inst) -> Place {
        self.place(f, d.a, f.bytes_of(d.x))
    }
    fn size_of_object(&self, f: &Func, root: V) -> Option<u32> {
        let d = f.at(root);
        match d.op {
            SLOT => Some(f.slots[d.a as usize].size),
            GADDR => self.world.size_of(d.a),
            _ => None,
        }
    }
    /// By an aligned vector, which programs load to look at the bytes of a text.
    fn may_be_covered(&self, f: &Func, root: V, size: u32) -> bool {
        let d = f.at(root);
        size >= 16
            && match d.op {
                SLOT => f.slots[d.a as usize].align >= size,
                _ => self.world.is_aligned(d.a, 0, size as u64),
            }
    }
    pub(super) fn are_apart(&self, f: &Func, a: V, b: V) -> bool {
        if a == b {
            return false;
        } else if a == 0 || b == 0 {
            return true;
        }
        let is_older = |v: V| f.at(v).op == PARAM;
        // A library may have several names for it.
        let is_imported = |v: V| f.at(v).op == GADDR && f.at(v).x & THROUGH_WORD != 0;
        (f.is_named(a) && f.is_named(b) && !(is_imported(a) && is_imported(b)))
            || (f.is_local(a) && is_older(b))
            || (f.is_local(b) && is_older(a))
            || (self.is_hidden(f, a) && self.has_been_seen(f, b))
            || (self.is_hidden(f, b) && self.has_been_seen(f, a))
    }
    pub(super) fn overlap(&self, f: &Func, x: &Place, y: &Place) -> Overlap {
        let are_sized = x.size != ANY_SIZE && y.size != ANY_SIZE;
        if x.base == y.base && are_sized {
            let distance = y.offset.wrapping_sub(x.offset);
            let is_apart = distance >= x.size as i64 || distance <= -(y.size as i64);
            return if is_apart {
                Overlap::None
            } else {
                Overlap::At(distance)
            };
        } else if self.are_apart(f, x.root, y.root) {
            return Overlap::None;
        } else if x.pointer == y.pointer && are_sized {
            let ends_ahead =
                |x: &Place, y: &Place| x.range[1].saturating_add(x.size as i64) <= y.range[0];
            let stride = gcd(x.stride, y.stride) as i64;
            let distance = y.offset.wrapping_sub(x.offset).rem_euclid(stride.max(1));
            if ends_ahead(x, y)
                || ends_ahead(y, x)
                || (distance >= x.size as i64 && stride - distance >= y.size as i64)
            {
                return Overlap::None;
            }
        }
        let is_too_large = |x: &Place, y: &Place| {
            x.size != ANY_SIZE
                && self.size_of_object(f, y.root).is_some_and(|it| it < x.size)
                && !self.may_be_covered(f, y.root, x.size)
        };
        if x.root != y.root && (is_too_large(x, y) || is_too_large(y, x)) {
            return Overlap::None;
        }
        Overlap::Maybe
    }
    fn touches(&self, f: &Func, address: V, size: u32, place: &Place) -> bool {
        self.overlap(f, &self.place(f, address, size), place) != Overlap::None
    }
    /// `reach` has the arguments through which it gets at memory.
    fn is_reached_by_call(
        &self,
        f: &Func,
        call: V,
        reach: u8,
        privates: u64,
        place: &Place,
    ) -> bool {
        if privates & self.private_bit(f, place.root) != 0
            || (reach & ELSEWHERE != 0 && !self.is_hidden(f, place.root))
        {
            return true;
        }
        let mut through = f
            .general_arguments(call)
            .filter(|it| reach & bit_of_argument(it.0) != 0);
        through.any(|it| !self.are_apart(f, self.root(f, it.1), place.root))
    }
    fn is_reached_by_instruction(&self, f: &Func, v: V, place: &Place) -> bool {
        let is_statement = f.at(v).x as u32 & P_IS_STATEMENT != 0;
        // The lanes of a vector may have whole addresses, which are added to null.
        let leads_there = |it: V| match self.root(f, it) {
            0 => !self.is_hidden(f, place.root),
            _ => self.touches(f, it, ANY_SIZE, place),
        };
        (is_statement && self.is_shared(f, place))
            || f.operands(v).all(|it| f.ty(it) != I64)
            || f.operands(v).any(|it| f.ty(it) == I64 && leads_there(it))
    }
    /// Other threads may have a say.
    fn is_shared(&self, f: &Func, place: &Place) -> bool {
        !f.is_local(place.root) || self.escapes(place.root)
    }
    pub(super) fn may_write(&self, f: &Func, v: V, place: &Place) -> bool {
        let d = f.at(v);
        match d.op {
            LOAD => d.fl & IN_ORDER != 0 && self.is_shared(f, place),
            STORE if d.fl & IN_ORDER != 0 && self.is_shared(f, place) => true,
            STORE => self.touches(f, d.a, f.bytes_of(d.x), place),
            COPY | ZERO => self.touches(f, d.a, d.c, place),
            CALL => {
                let it = self.world.traits_of(d);
                let may_be_errno = place.size <= 4 || place.size == ANY_SIZE;
                let root = f.at(place.root);
                let is_errno =
                    || root.op == GADDR && self.world.link.may_be_named(root.a, b"errno");
                (it.fl & SETS_ERRNO != 0 && may_be_errno && (!f.is_named(place.root) || is_errno()))
                    || self.is_reached_by_call(f, v, it.writes, it.writes_private, place)
            }
            FENCE => self.is_shared(f, place),
            ATOMIC | CMPXCHG => self.is_shared(f, place) || self.touches(f, d.a, 16, place),
            INSN => d.x as u32 & P_WRITES != 0 && self.is_reached_by_instruction(f, v, place),
            SPRESTORE => match f.at(place.root).op {
                ALLOCA => true,
                op => op != PARAM && !f.is_named(place.root),
            },
            _ => false,
        }
    }
    pub(super) fn may_read(&self, f: &Func, v: V, place: &Place) -> bool {
        let d = f.at(v);
        match d.op {
            LOAD | STORE if d.fl & IN_ORDER != 0 && self.is_shared(f, place) => true,
            LOAD => self.touches(f, d.a, f.bytes_of(d.x), place),
            COPY => self.touches(f, d.b, d.c, place),
            CALL => {
                let (it, mut copies) = (self.world.traits_of(d), f.arguments(v).iter());
                self.is_reached_by_call(f, v, it.reads, it.reads_private, place)
                    || copies.any(|it| it[1] >= A_COPY && self.touches(f, it[0], it[2], place))
            }
            FENCE => self.is_shared(f, place),
            ATOMIC | CMPXCHG => self.is_shared(f, place) || self.touches(f, d.a, 16, place),
            INSN => d.x as u32 & P_READS != 0 && self.is_reached_by_instruction(f, v, place),
            _ => false,
        }
    }
    /// It can be read at any time.
    pub(super) fn is_always_there(&self, f: &Func, place: &Place) -> bool {
        let d = f.at(place.pointer);
        if (d.op, d.a) == (GADDR, 0) {
            let [first, last] = place
                .range
                .map(|it| u32::try_from(d.imm().saturating_add(it)));
            let (Ok(first), Ok(last)) = (first, last) else {
                return false;
            };
            let holds =
                |it: u32| (self.world.link).holds_literals(first, it.saturating_add(place.size));
            return last.checked_sub(first).is_some_and(holds);
        }
        let size = self.size_of_object(f, place.pointer);
        size.is_some_and(|it| {
            place.range[0] >= 0 && place.range[1].saturating_add(place.size as i64) <= it as i64
        })
    }
}

impl Func {
    /// To multiply it by 32 bits does not overflow.
    fn is_small(&self, v: V) -> bool {
        self.known[v].lo >= -1 << 32 && self.known[v].hi < 1 << 32
    }
}
