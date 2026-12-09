//! Turns the pieces of what lies on the stack into values.
use super::cfg::{Cfg, Lists};
use super::func::*;
use super::known::mask_of;
use crate::ir::*;
use bun_sort::SortByNumber;

const MOST_PIECES: usize = 128;
const MOST_BYTES_THAT_ARE_MERELY_COPIED: u32 = 64;

#[derive(Copy, Clone)]
struct Piece {
    start: u32,
    end: u32,
    /// `VOID` if it stays in memory.
    ty: u8,
    var: u32,
}

impl Func {
    fn as_slot(&self, address: V) -> Option<(u32, i64)> {
        let (base, offset) = self.parts_of_address(address);
        (self.at(base).op == SLOT).then(|| (self.at(base).a, offset))
    }
    /// The bytes from `offset` on of an integer or whatever else has been stored, as a load in the type `mt` finds them.
    pub(super) fn part_of(&mut self, whole: V, offset: u32, mt: u8) -> V {
        let (from, ty) = (self.ty(whole), vt_of(mt));
        let is_in_lanes = from == F64
            && self.at(whole).op != FCONST
            && (mt == F32 || (self.at(whole).op == BITCAST && self.ty(self.at(whole).a) == V128));
        if self.bytes_of(from) == self.bytes_of(mt) {
            return self.un(BITCAST, ty, 0, whole);
        } else if (from == V128 || is_in_lanes)
            && mt <= F64
            && offset.is_multiple_of(self.bytes_of(mt))
        {
            let all = match self.at(whole).op == BITCAST
                && is_in_lanes
                && self.ty(self.at(whole).a) == V128
            {
                true => self.at(whole).a,
                false => self.un(BITCAST, V128, 0, whole),
            };
            let bits = self.lane(
                all,
                if mt < I32 { mt | 1 } else { mt },
                offset / self.bytes_of(mt),
            );
            return if mt < I32 {
                self.un(EXT, I32, mt, bits)
            } else {
                bits
            };
        } else if from > F64 {
            return self.un(BITCAST, ty, 0, whole);
        }
        let bits = self.un(BITCAST, if from > I64 { from - 2 } else { from }, 0, whole);
        let bits = self.shift(SHR, bits, offset * 8);
        let bits = if self.ty(bits) == I32 {
            bits
        } else {
            self.un(TRUNC, I32, 0, bits)
        };
        match mt {
            ..I32 => self.un(EXT, I32, mt, bits),
            _ => self.un(BITCAST, ty, 0, bits),
        }
    }
    /// Of 16 bytes. The type has no sign.
    pub(super) fn lane(&mut self, whole: V, mt: u8, index: u32) -> V {
        let (d, size, ty) = (*self.at(whole), self.bytes_of(mt), vt_of(mt));
        let bits = match d.op {
            FCONST => d.b as u8 as u64 * 0x0101_0101_0101_0101,
            VCONST => {
                let word = |i: u32| self.extra[d.b + index * size / 8 * 2 + i] as u64;
                (word(0) | word(1) << 32) >> (index * size % 8 * 8)
            }
            _ if index != 0 => return self.intern(Inst::new(LANE, ty, mt, whole, index, 0)),
            _ => {
                let first = self.un(BITCAST, ty, 0, whole);
                return if mt < I32 {
                    self.un(EXT, I32, mt, first)
                } else {
                    first
                };
            }
        } & (u64::MAX >> (64 - size * 8));
        if ty > I64 {
            self.float(ty, bits)
        } else {
            self.int(ty, bits as i64)
        }
    }
    /// An integer with some of its bytes replaced.
    pub(super) fn with_part(&mut self, whole: V, offset: u32, mt: u8, part: V) -> V {
        let (ty, from) = (self.ty(whole), self.ty(part));
        let mask = mask_of(I64) >> (64 - 8 * MT_SIZE[mt as usize]);
        let part = self.un(BITCAST, if from > I64 { from - 2 } else { from }, 0, part);
        let part = self.with_constant(AND, part, mask as i64);
        let part = if self.ty(part) == ty {
            part
        } else {
            self.un(ZEXT, I64, 0, part)
        };
        let part = self.shift(SHL, part, offset * 8);
        let rest = self.with_constant(AND, whole, !(mask << (offset * 8)) as i64);
        self.bin(OR, ty, rest, part)
    }
    /// What consists of this byte.
    pub(super) fn filled_with(&mut self, mt: u8, byte: u8) -> V {
        let bits = byte as u64 * 0x0101_0101_0101_0101;
        match mt {
            ..I32 => {
                let bits = self.int(I32, bits as i64);
                self.un(EXT, I32, mt, bits)
            }
            I32 | I64 => self.int(mt, bits as i64),
            F32 => self.float(mt, bits >> 32),
            F64 => self.float(mt, bits),
            F80 => {
                let bytes = self.filled_with(V128, byte);
                self.un(BITCAST, F80, 0, bytes)
            }
            _ => self.vector_of_bytes(mt, &[byte; 64][..MT_SIZE[mt as usize] as usize]),
        }
    }
}

const MOST_BYTES_PASSED_IN_PIECES: u32 = 32;

/// The largest that fits.
fn type_for(bytes: u32) -> u8 {
    [U8, U16, I32, I64, V128][bytes.ilog2().min(4) as usize]
}

/// `accesses` are loads and stores, and `cuts` where copies begin and end.
fn pieces_of(f: &Func, size: u32, accesses: &mut [(u32, u8)], cuts: &mut Vec<u32>) -> Vec<Piece> {
    accesses.sort_numbers();
    cuts.push(size);
    cuts.sort_numbers();
    let (mut pieces, mut rest, mut at) = (Vec::new(), &accesses[..], 0);
    let end_of = |it: &(u32, u8)| it.0 + f.bytes_of(it.1);
    while at < size && pieces.len() <= MOST_PIECES {
        let next = rest.first().map_or(size, |it| it.0);
        if at < next {
            let cut = cuts[cuts.partition_point(|&it| it <= at)];
            let mt = type_for(cut.min(next) - at);
            pieces.push(Piece {
                start: at,
                end: end_of(&(at, mt)),
                ty: vt_of(mt),
                var: 0,
            });
        } else {
            let mut end = end_of(&rest[0]);
            let overlaps = |it: &&(u32, u8)| {
                let overlaps = it.0 < end;
                end = if overlaps { end.max(end_of(it)) } else { end };
                overlaps
            };
            let (those, others) = rest.split_at(rest.iter().take_while(overlaps).count());
            let are_whole = those
                .iter()
                .all(|it| it.0 == at && end_of(it) == end && f.fits_in(it.1, 0));
            let is_cut = cuts[cuts.partition_point(|&it| it <= at)] < end;
            let ty = match end - at {
                _ if are_whole && !is_cut => vt_of(those[those.len() / 2].1),
                ..=4 => I32,
                5..=8 => I64,
                _ => VOID,
            };
            pieces.push(Piece {
                start: at,
                end,
                ty,
                var: 0,
            });
            rest = others;
        }
        at = pieces[pieces.len() - 1].end;
    }
    pieces
}

struct Splitter<'a> {
    f: &'a mut Func,
    at: B,
}

impl Splitter<'_> {
    fn get(&mut self, piece: &Piece) -> V {
        self.f
            .append(self.at, Inst::new(GET, piece.ty, 0, piece.var, 0, 0))
    }
    fn set(&mut self, piece: &Piece, value: V) {
        self.f
            .append(self.at, Inst::new(SET, VOID, 0, piece.var, value, 0));
    }
    fn write(&mut self, piece: &Piece, at: u32, mt: u8, value: V) {
        let value = if (at, at + self.f.bytes_of(mt)) == (piece.start, piece.end) {
            self.f.un(BITCAST, piece.ty, 0, value)
        } else {
            let old = self.get(piece);
            self.f.with_part(old, at - piece.start, mt, value)
        };
        self.set(piece, value);
    }
    /// What is to be copied for a call from `start` on becomes several arguments.
    fn pass(
        &mut self,
        [from, place, size]: [u32; 3],
        pieces: &[Piece],
        start: u32,
        words: &mut Vec<u32>,
    ) {
        let first = pieces.partition_point(|it| it.end <= start);
        for piece in pieces[first..]
            .iter()
            .take_while(|it| it.start < start + size)
        {
            let (mut at, stop) = (piece.start.max(start), piece.end.min(start + size));
            if piece.ty == VOID {
                words.extend([
                    self.f.plus(from, (at - start) as i64),
                    place + at - start,
                    stop - at,
                ]);
                continue;
            }
            while at < stop {
                let is_whole = self.f.bytes_of(piece.ty) == stop - at;
                let (mt, whole) = (
                    if is_whole {
                        piece.ty
                    } else {
                        type_for(stop - at)
                    },
                    self.get(piece),
                );
                let (value, bytes) = (
                    self.f.part_of(whole, at - piece.start, mt),
                    self.f.bytes_of(mt),
                );
                let narrow = if bytes <= 2 { bytes * A_BYTE } else { 0 };
                words.extend([
                    value,
                    A_STACK | narrow | ((place & A_OFFSET) + at - start),
                    0,
                ]);
                at += bytes;
            }
        }
    }
    /// `start` is where in the slot it begins.
    fn copy_or_fill(&mut self, d: Inst, pieces: &[Piece], start: u32, is_written: bool) {
        let end = start + d.c;
        let first = pieces.partition_point(|it| it.end <= start);
        for piece in pieces[first..].iter().take_while(|it| it.start < end) {
            let (mut at, stop) = (piece.start.max(start), piece.end.min(end));
            if piece.ty == VOID {
                let a = self.f.plus(d.a, (at - start) as i64);
                let b = if d.op == COPY {
                    self.f.plus(d.b, (at - start) as i64)
                } else {
                    d.b
                };
                self.f.append(
                    self.at,
                    Inst {
                        a,
                        b,
                        c: stop - at,
                        ..d
                    },
                );
                continue;
            }
            while at < stop {
                let is_whole = self.f.bytes_of(piece.ty) == stop - at;
                let mt = if is_whole {
                    piece.ty
                } else {
                    type_for(stop - at)
                };
                if d.op == ZERO {
                    let value = self.f.filled_with(mt, d.b as u8);
                    self.write(piece, at, mt, value);
                } else if is_written {
                    let from = self.f.plus(d.b, (at - start) as i64);
                    let load = Inst::new(LOAD, vt_of(mt), mt, from, 0, 0).with(STAYS);
                    let value = self.f.append(self.at, load);
                    self.write(piece, at, mt, value);
                } else {
                    let (whole, to) = (self.get(piece), self.f.plus(d.a, (at - start) as i64));
                    let value = self.f.part_of(whole, at - piece.start, mt);
                    self.f
                        .append(self.at, Inst::new(STORE, VOID, mt, to, value, 0));
                }
                at += self.f.bytes_of(mt);
            }
        }
    }
}

/// Uses have been counted. The variables have yet to be renamed.
pub(super) fn split_slots(f: &mut Func, c: &Cfg) -> bool {
    let mut stays: Vec<bool> = f.slots.iter().map(|it| it.is_volatile).collect();
    let mut is_used = false;
    for v in (1..f.insts.n()).filter(|&v| f.uses[v] != 0 && f.at(v).floats()) {
        is_used |= f.at(v).op == SLOT;
        if f.as_slot(v).is_none() {
            f.operands(v)
                .filter_map(|it| f.as_slot(it))
                .for_each(|it| stays[it.0 as usize] = true);
        }
    }
    if !is_used || f.flags & FN_TWICE != 0 {
        return false;
    }
    let (mut pairs, mut copies) = (Vec::new(), Vec::new());
    for &b in &c.order {
        for &v in f.block(b).phis.iter().chain(&f.block(b).insts) {
            let d = f.at(v);
            let (addresses, size) = match d.op {
                LOAD | STORE if d.fl & (VOLATILE | IN_ORDER) == 0 => (1, f.bytes_of(d.x)),
                ZERO => (1, d.c),
                COPY => (2, d.c),
                _ => (0, 0),
            };
            let is_through_pointer = (d.op == CALL && d.x & CALL_DIRECT == 0) as usize;
            for (i, it) in f.operands(v).enumerate() {
                if let Some((slot, offset)) = f.as_slot(it) {
                    let (is_address, size) = match d.op {
                        CALL if i >= is_through_pointer => {
                            let [_, place, size] = f.arguments(v)[i - is_through_pointer];
                            (place >= A_COPY && size <= MOST_BYTES_PASSED_IN_PIECES, size)
                        }
                        _ => (i < addresses, size),
                    };
                    let is_inside =
                        offset >= 0 && offset + size as i64 <= f.slots[slot as usize].size as i64;
                    stays[slot as usize] |= !is_address || !is_inside;
                    pairs.push([slot, v]);
                }
            }
            if d.op == COPY
                && let (Some(to), Some(from)) = (f.as_slot(d.a), f.as_slot(d.b))
            {
                copies.extend([[to.0, from.0], [from.0, to.0]]);
                stays[to.0 as usize] |= to.0 == from.0;
            }
        }
    }
    let (users, copies) = (
        Lists::of(stays.len(), &pairs),
        Lists::of(stays.len(), &copies),
    );
    let mut pieces: Vec<Vec<Piece>> = vec![Vec::new(); stays.len()];
    let (mut accesses, mut cuts, mut has_any) = (Vec::new(), Vec::new(), false);
    // Those whose fields are known cut the copies for the others.
    let mut order: Vec<u32> = (0..stays.len() as u32)
        .filter(|&it| !stays[it as usize])
        .collect();
    order.sort_by_number(|&it| core::cmp::Reverse(users.at(it).len() - copies.at(it).len()));
    for slot in order {
        if users.at(slot).is_empty()
            || copies
                .at(slot)
                .iter()
                .any(|&it| !pieces[it as usize].is_empty())
        {
            continue;
        }
        accesses.clear();
        cuts.clear();
        for &v in users.at(slot) {
            let d = f.at(v);
            if d.op == CALL {
                for &[it, _, size] in f.arguments(v) {
                    let offset = f
                        .as_slot(it)
                        .filter(|it| it.0 == slot)
                        .map(|it| it.1 as u32);
                    cuts.extend(offset.into_iter().flat_map(|it| [it, it + size]));
                }
                continue;
            }
            let address = if f.as_slot(d.a).is_some_and(|it| it.0 == slot) {
                d.a
            } else {
                d.b
            };
            let offset = f.parts_of_address(address).1 as u32;
            match d.op {
                LOAD | STORE => accesses.push((offset, d.x)),
                _ => cuts.extend([offset, offset + d.c]),
            }
        }
        if accesses.is_empty() && has_any && copies.at(slot).iter().any(|&it| !stays[it as usize]) {
            continue;
        }
        let size = f.slots[slot as usize].size;
        let end = cuts.iter().max().map_or(0, |&it| it);
        let size = accesses
            .iter()
            .fold(end, |all, it| all.max(it.0 + f.bytes_of(it.1)))
            .min(size);
        let mut all = pieces_of(f, size, &mut accesses, &mut cuts);
        if all.len() > MOST_PIECES
            || (accesses.len() * 16 < size as usize
                && !cuts[1..].is_empty()
                && size > MOST_BYTES_THAT_ARE_MERELY_COPIED)
            || all.iter().all(|it| it.ty == VOID)
            || (all.iter().any(|it| it.ty == VOID)
                && !accesses
                    .iter()
                    .any(|it| all[all.partition_point(|p| p.end <= it.0)].ty != VOID))
        {
            continue;
        }
        if !may!(f, "split {slot}") {
            continue;
        }
        all.iter_mut().for_each(|it| it.var = f.new_var(it.ty));
        pieces[slot as usize] = all;
        has_any = true;
    }
    if !has_any {
        return false;
    }
    let mut s = Splitter { f, at: 0 };
    for &b in &c.order {
        s.at = b;
        let old = core::mem::take(&mut s.f.block_mut(b).insts);
        for (slot, pieces) in pieces.iter().enumerate().filter(|_| b == 0) {
            let Home::Incoming(first) = s.f.slots[slot].home else {
                continue;
            };
            for piece in pieces.iter().filter(|it| it.ty != VOID) {
                let mt = if piece.end - piece.start <= 2 {
                    type_for(piece.end - piece.start)
                } else {
                    piece.ty
                };
                let value = s.f.append(
                    0,
                    Inst::new(PARAM, piece.ty, mt, A_STACK | (first + piece.start), 0, 0),
                );
                s.set(piece, value);
            }
        }
        for v in old {
            let (d, f) = (*s.f.at(v), &*s.f);
            let split = |address: V| {
                let (slot, offset) = f.as_slot(address)?;
                Some((&pieces[slot as usize][..], offset as u32)).filter(|it| !it.0.is_empty())
            };
            if d.op == CALL && f.arguments(v).iter().any(|it| split(it[0]).is_some()) {
                let all: Vec<_> = f
                    .arguments(v)
                    .iter()
                    .map(|&it| (it, split(it[0])))
                    .collect();
                let mut words = f.extra.slice(d.b, d.b + WORDS_OF_CALL).to_vec();
                for (it, place) in all {
                    match place {
                        Some((pieces, at)) => s.pass(it, pieces, at, &mut words),
                        None => words.extend(it),
                    }
                }
                (s.f.insts[v].b, s.f.insts[v].c) =
                    (s.f.extra.n(), (words.len() as u32 - WORDS_OF_CALL) / 3);
                s.f.extra.extend(&words);
                s.f.block_mut(b).insts.push(v);
                continue;
            }
            let place = match d.op {
                LOAD | STORE | ZERO => split(d.a).map(|it| (it, true)),
                COPY => split(d.a)
                    .map(|it| (it, true))
                    .or_else(|| split(d.b).map(|it| (it, false))),
                _ => None,
            };
            let Some(((pieces, at), is_written)) = place else {
                s.f.block_mut(b).insts.push(v);
                continue;
            };
            if matches!(d.op, COPY | ZERO) {
                s.copy_or_fill(d, pieces, at, is_written);
                continue;
            }
            let piece = &pieces[pieces.partition_point(|it| it.end <= at)];
            if piece.ty == VOID {
                s.f.block_mut(b).insts.push(v);
            } else if d.op == STORE {
                s.write(piece, at, d.x, d.b);
            } else {
                let whole = s.get(piece);
                let value = s.f.part_of(whole, at - piece.start, d.x);
                s.f.replace(v, value);
            }
        }
    }
    true
}
