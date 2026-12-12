//! Moves the values to where they are expected.
use super::*;
use crate::ir::{F32, I64, MT_SIZE, V128};
use crate::opt::cfg::Lists;
use bun_sort::SortByNumber;

#[derive(Copy, Clone)]
struct Move {
    /// Four times the number of the instruction ahead of which it happens, and the step. At that time: the type in which it reads.
    when: u32,
    set: R,
    from: Loc,
    to: Loc,
    ty: u8,
}
/// Both places have the same value.
#[derive(Copy, Clone, PartialEq)]
struct Twin {
    register: Loc,
    slot: Loc,
    ty: u8,
}
// The steps ahead of an instruction.
const ON_EDGE_HERE: u32 = 0;
const IN_GAP: u32 = 1;
const ON_EDGE_AWAY: u32 = 2;

fn is_slot(loc: Loc) -> bool {
    (IN_SLOT..REMADE).contains(&loc)
}

impl Allocator<'_> {
    /// Returns the number of bytes, with room to break cycles of moves at the far end.
    fn choose_slots(&mut self) -> u32 {
        let is_spilled = |it: &&Piece| !it.is_replaced && it.loc == IN_SLOT;
        let mut sets: Vec<R> = self
            .pieces
            .iter()
            .filter(is_spilled)
            .map(|it| it.set)
            .collect();
        sets.sort_by_number(|&it| (self.sets[it as usize].range[0], it));
        sets.dedup();
        let (mut bytes, mut in_use) = (0u32, [(); 4].map(|()| BinaryHeap::new()));
        let (mut halves, may_share) = (Vec::new(), self.code.calls_that_return_twice.is_empty());
        for set in sets {
            let Set { ty, range, .. } = self.sets[set as usize];
            let size = MT_SIZE[ty as usize].max(8) as u32;
            let in_use = &mut in_use[size.ilog2() as usize - 3];
            let slot = match in_use.peek() {
                Some(&(core::cmp::Reverse(end), slot)) if end < range[0] && may_share => {
                    in_use.pop();
                    slot
                }
                _ if size == 8 && !halves.is_empty() => halves.pop().expect("has one"),
                _ => {
                    bytes += size.max(16);
                    halves.extend((size == 8).then_some(bytes));
                    bytes - (16 - size.min(16))
                }
            };
            in_use.push((core::cmp::Reverse(range[1]), slot));
            self.sets[set as usize].slot = Some(slot);
        }
        for it in self.pieces.iter_mut().filter(|it| it.loc == IN_SLOT) {
            it.loc |= self.sets[it.set as usize].slot.unwrap_or(0);
        }
        bytes
    }
    fn moves_between_pieces(&self, moves: &mut Vec<Move>) {
        let (mut all, code) = (Vec::new(), &*self.code);
        for (it, set) in self.sets.iter().zip(0..).filter(|it| it.0.pieces.len() > 1) {
            all.clear();
            for &piece in it
                .pieces
                .iter()
                .filter(|&&it| !self.pieces[it as usize].is_replaced)
            {
                let loc = self.pieces[piece as usize].loc;
                all.extend(
                    self.segments_of(piece)
                        .iter()
                        .map(|&[start, end]| [start, end, loc]),
                );
            }
            all.sort_by_number(|&[start, end, loc]| (start, end, loc));
            let mut add = |when: u32, from: Loc, to: Loc| {
                if from != to && to < REMADE {
                    moves.push(Move {
                        when,
                        set,
                        from,
                        to,
                        ty: it.ty,
                    });
                }
            };
            for (i, &[start, end, loc]) in all.iter().enumerate() {
                let (first, last) = (self.block_at(start), self.block_at(end - 1));
                let begins_block = self.range_of(first)[0] == start;
                if i != 0 && all[i - 1][1] == start && !begins_block {
                    let result_of = |inst: u32| {
                        let mut operands = code.operands_of(&code.insts[inst as usize]).iter();
                        operands.find(|o| o.r == set && o.how & DEF != 0)
                    };
                    let (inst, is_behind_use) = (start / 2, start % 2 != 0);
                    let fixed = result_of(inst - 1).filter(|o| o.how & FIXED != 0);
                    match fixed {
                        _ if is_behind_use && result_of(inst).is_some() => {}
                        Some(o) if is_behind_use => add(inst * 4 + IN_GAP, o.fixed as Loc, loc),
                        Some(_) => {}
                        None if !is_behind_use => add(inst * 4 + IN_GAP, all[i - 1][2], loc),
                        None => add(inst * 4 + IN_GAP, all[i - 2][2], loc),
                    }
                }
                for b in first + !begins_block as u32..=last {
                    let block = &code.blocks[b as usize];
                    for &p in &block.preds {
                        let at = code.blocks[p as usize].end * 2 - 1;
                        if (start..end).contains(&at) {
                            continue;
                        }
                        let other = all.partition_point(|it| it[1] <= at);
                        if let Some(other) = all.get(other).filter(|it| it[0] <= at) {
                            let when = match block.preds.len() {
                                1 => (block.first + 1) * 4 + ON_EDGE_HERE,
                                _ => (at - 1) * 2 + ON_EDGE_AWAY,
                            };
                            add(when, other[2], loc);
                        }
                    }
                }
            }
        }
    }
    fn moves_for_fixed_registers(&self, placed: &[Loc], moves: &mut Vec<Move>) {
        let mut results: &[Operand] = &[];
        for (d, i) in self.code.insts.iter().zip(0..) {
            let all = self.code.operands_of(d);
            for (it, &loc) in all.iter().zip(&placed[d.first as usize..]) {
                let (set, register) = (it.r, it.fixed as Loc);
                if it.how & (FIXED | DEF) == FIXED | DEF && loc != NOWHERE && loc != register {
                    let ty = self.sets[set as usize].ty;
                    moves.push(Move {
                        when: i * 4 + 4 + IN_GAP,
                        set,
                        from: register,
                        to: loc,
                        ty,
                    });
                } else if it.how & (FIXED | USE) == FIXED | USE {
                    let is_it = |o: &&Operand| o.r == set && o.how & (DEF | FIXED) == DEF | FIXED;
                    let from = results.iter().find(is_it).map_or(loc, |it| it.fixed as Loc);
                    let ty = self.sets.get(set as usize).map_or(it.ty, |it| it.ty);
                    if from != register && from != NOWHERE {
                        moves.push(Move {
                            when: i * 4 + IN_GAP,
                            set,
                            from,
                            to: register,
                            ty,
                        });
                    }
                }
            }
            results = all;
        }
    }
    /// A slot may have the value already, and it may be cheaper to store it whenever it changes.
    fn save_stores(&self, placed: &[Loc], moves: &mut Vec<Move>) {
        let code = &*self.code;
        let (mut number_of, mut count) = (vec![NONE; self.sets.len()], 0);
        for it in moves.iter().filter(|it| is_slot(it.to)) {
            if number_of[it.set as usize] == NONE {
                number_of[it.set as usize] = count;
                count += 1;
            }
        }
        if count == 0 {
            return;
        }
        // When, the number of the set, and the move that stores it, or else whether it is written to the slot.
        let mut events = Vec::new();
        for (d, i) in code.insts.iter().zip(0u32..) {
            for (it, &loc) in code.operands_of(d).iter().zip(&placed[d.first as usize..]) {
                if it.how & DEF != 0 && loc != NOWHERE && number_of[it.r as usize] != NONE {
                    let is_stored = is_slot(loc) && it.how & FIXED == 0;
                    let loc = if it.how & FIXED != 0 {
                        it.fixed as Loc
                    } else {
                        loc
                    };
                    events.push([
                        i * 4 + 3,
                        number_of[it.r as usize],
                        NONE - is_stored as u32,
                        loc,
                    ]);
                }
            }
        }
        let stores = moves.iter().zip(0..).filter(|it| is_slot(it.0.to));
        events.extend(stores.map(|(it, i)| [it.when, number_of[it.set as usize], i, 0]));
        events.sort_by_number(|&[a, b, c, d]| ([a, b], [c, d]));
        let block_of = |event: &[u32; 4]| self.block_of[event[0] as usize / 4];
        let pairs: Vec<_> = events
            .iter()
            .zip(0..)
            .map(|(it, i)| [block_of(it), i])
            .collect();
        let by_block = Lists::of(code.blocks.len(), &pairs);
        let words = count.div_ceil(64) as usize;
        let (mut is_stored, mut now) = (vec![!0u64; words * code.blocks.len()], vec![0; words]);
        let enter = |is_stored: &[u64], now: &mut [u64], b: usize| {
            now.fill(if b == 0 || self.is_to_lack_frame(b as B) {
                0
            } else {
                !0
            });
            for &p in &code.blocks[b].preds {
                let theirs = &is_stored[p as usize * words..];
                now.iter_mut()
                    .zip(theirs)
                    .for_each(|(it, other)| *it &= other);
            }
        };
        let mut has_changed = true;
        while core::mem::take(&mut has_changed) {
            for b in 0..code.blocks.len() {
                enter(&is_stored, &mut now, b);
                for &[_, n, what, _] in by_block.at(b as B).iter().map(|&it| &events[it as usize]) {
                    let word = &mut now[n as usize / 64];
                    *word = *word & !(1 << (n % 64)) | ((what != NONE) as u64) << (n % 64);
                }
                let known = &mut is_stored[b * words..][..words];
                has_changed |= *known != *now;
                known.copy_from_slice(&now);
            }
        }
        let mut cost = vec![[0f32; 2]; count as usize];
        for b in 0..code.blocks.len() {
            enter(&is_stored, &mut now, b);
            for &[_, n, what, _] in by_block.at(b as B).iter().map(|&it| &events[it as usize]) {
                let (word, bit) = (&mut now[n as usize / 64], 1 << (n % 64));
                if what == NONE {
                    cost[n as usize][1] += code.blocks[b].often;
                } else if what != NONE - 1 && *word & bit != 0 {
                    moves[what as usize].to = NOWHERE;
                } else if what != NONE - 1 {
                    cost[n as usize][0] += code.blocks[b].often;
                }
                *word = *word & !bit | if what != NONE { bit } else { 0 };
            }
        }
        let sets: Vec<R> = {
            let mut sets = vec![0; count as usize];
            let known = number_of.iter().zip(0..).filter(|it| *it.0 != NONE);
            known.for_each(|(&n, set)| sets[n as usize] = set);
            sets
        };
        for [when, n, what, from] in events {
            let (set, [as_needed, at_once]) = (sets[n as usize], cost[n as usize]);
            if at_once >= as_needed {
                continue;
            } else if what == NONE {
                let Set { ty, slot, .. } = self.sets[set as usize];
                let to = IN_SLOT | slot.expect("is stored");
                moves.push(Move {
                    when: when + 1 + IN_GAP,
                    set,
                    from,
                    to,
                    ty,
                });
            } else if what != NONE - 1 {
                moves[what as usize].to = NOWHERE;
            }
        }
        moves.retain(|it| it.to != NOWHERE);
    }

    fn put(&mut self, out: &mut Vec<MInst>, op: u8, it: Move) {
        let mut d = MInst::new(op, it.ty, 0, it.set as i64);
        (d.first, d.count) = (self.code.operands.len() as u32, 2);
        let operand = |r, how, ty| Operand {
            r,
            how,
            fixed: 0,
            ty,
        };
        (self.code.operands).extend([
            operand(it.to, DEF, it.ty),
            operand(it.from, USE, it.when as u8),
        ]);
        out.push(d);
    }
    /// They are meant to happen all at once.
    fn put_in_order(
        &mut self,
        out: &mut Vec<MInst>,
        moves: &mut Vec<Move>,
        spare: &mut [u32; 2],
        ahead_of: u32,
    ) {
        let registers = moves
            .iter()
            .flat_map(|it| [it.from, it.to])
            .filter(|&it| it < IN_SLOT);
        let named = registers.fold(0, |all, it| all | one(it as u8));
        while !moves.is_empty() {
            let mut i = 0;
            let count = moves.len();
            while i < moves.len() {
                let it = moves[i];
                if it.from == it.to {
                    moves.swap_remove(i);
                } else if !moves.iter().any(|other| other.from == it.to) {
                    self.put(out, MOVE, it);
                    moves.swap_remove(i);
                } else {
                    i += 1;
                }
            }
            if moves.len() != count {
                continue;
            }
            // Nothing but cycles is left.
            let it = moves[0];
            let machine = self.machine;
            let is_integer = |loc: Loc| loc < machine.first_vector as Loc;
            let [by_pieces, by_insts] = self.taken.during([ahead_of * 2 - 1, ahead_of * 2 + 2]);
            let free = !(by_pieces | by_insts | named)
                & !machine.kept_in_frame.unwrap_or(machine.saved & !self.used);
            let scratch = machine.scratch_integer.or_else(|| {
                machine.order[0]
                    .iter()
                    .copied()
                    .find(|&r| free & one(r) != 0)
            });
            if scratch.is_none() && is_integer(it.from) && is_integer(it.to) {
                self.put(
                    out,
                    EXCHANGE,
                    Move {
                        ty: I64,
                        ..moves.swap_remove(0)
                    },
                );
                for other in moves.iter_mut() {
                    if other.from == it.to {
                        other.from = it.from;
                    } else if other.from == it.from {
                        other.from = it.to;
                    }
                }
                continue;
            }
            let readers = moves.iter().filter(|other| other.from == it.to);
            let reader = readers
                .copied()
                .max_by_key(|it| it.when)
                .expect("is in a cycle");
            let reader = Move {
                ty: reader.when as u8,
                ..reader
            };
            let aside = match scratch {
                _ if reader.ty == F80
                    || moves
                        .iter()
                        .any(|it| it.from >= IN_SLOT && it.to >= IN_SLOT) =>
                {
                    spare[1] = spare[1].max(MT_SIZE[reader.ty as usize].max(16) as u32);
                    IN_SLOT | (spare[0] + spare[1])
                }
                Some(register) if reader.ty < F32 => {
                    self.used |= one(register);
                    register as Loc
                }
                _ => machine.scratch_vector as Loc,
            };
            self.put(
                out,
                MOVE,
                Move {
                    to: aside,
                    ..reader
                },
            );
            (moves.iter_mut().filter(|other| other.from == it.to))
                .for_each(|other| other.from = aside);
        }
    }

    /// What has been stored or loaded may still be in the register.
    fn save_loads(&mut self) {
        let (machine, code) = (self.machine, &mut *self.code);
        let scratch = one(machine.scratch_vector) | machine.scratch_integer.map_or(0, one);
        let (mut left, mut kept) = (Vec::<Vec<Twin>>::new(), 0);
        let mut clobbers = code.clobbers.iter_mut().peekable();
        for block in &mut code.blocks {
            let mut theirs = block
                .preds
                .iter()
                .map(|&p| left.get(p as usize).map_or(&[][..], |it| it));
            let mut twins = theirs.next().unwrap_or_default().to_vec();
            theirs.for_each(|other| twins.retain(|it| other.contains(it)));
            twins.retain(|it| block.has_avx2 || it.ty <= V128);
            for i in core::mem::replace(&mut block.first, kept)..block.end {
                let d = code.insts[i as usize];
                let all = &mut code.operands[d.first as usize..][..d.count as usize];
                let [early, late] = clobbers.next_if(|it| it.0 == i).map_or([0; 2], |it| {
                    it.0 = kept;
                    it.1
                });
                code.insts[kept as usize] = d;
                kept += 1;
                let is_lost = |registers: u64, it: &Twin| {
                    let is_damaged = it.ty > machine.widest_saved;
                    let by_calls = is_damaged as u64 * one(machine.stack_pointer);
                    registers & (one(it.register as u8) | by_calls) != 0
                };
                if d.op == COPIES || (twins.is_empty() && d.op != MOVE) {
                    continue;
                }
                for at in 0..all.len() {
                    let it = all[at];
                    let fits = |twin: &&Twin| {
                        let clashes = |(o, other): (&Operand, usize)| {
                            let is_tied = (o.how & TIED != 0 && at == other + 1)
                                || (o.how & COMMUTES != 0 && at == other + 2);
                            let may_share =
                                d.op == MOVE || (is_tied && (o.how | it.how) & APART == 0);
                            o.how & DEF != 0
                                && (o.r == it.r || (o.r == twin.register && !may_share))
                        };
                        twin.slot == it.r
                            && is_general(twin.ty) == is_general(it.ty)
                            && MT_SIZE[twin.ty as usize] >= MT_SIZE[it.ty as usize]
                            && !is_lost(early, twin)
                            && !all.iter().zip(0..).any(clashes)
                    };
                    if it.how & USE != 0
                        && let Some(twin) = twins.iter().find(fits)
                    {
                        all[at].r = twin.register;
                    }
                }
                if d.op == MOVE && all[0].r == all[1].r {
                    kept -= 1;
                    continue;
                }
                let is_written = |loc: Loc| {
                    all.iter()
                        .any(|o| o.r == loc && (o.how & DEF != 0 || d.op == EXCHANGE))
                };
                twins.retain(|it| {
                    !is_lost(early | late, it) && !is_written(it.slot) && !is_written(it.register)
                });
                let [register, slot] = match all {
                    [to, from] if d.op == MOVE && to.r < IN_SLOT => [*to, *from],
                    [to, from] if d.op == MOVE => [*from, *to],
                    _ => continue,
                };
                if register.r < IN_SLOT
                    && is_slot(slot.r)
                    && slot.ty != F80
                    && scratch & one(register.r as u8) == 0
                    && is_general(slot.ty) == (register.r < machine.first_vector as Loc)
                {
                    twins.push(Twin {
                        register: register.r,
                        slot: slot.r,
                        ty: slot.ty,
                    });
                }
            }
            block.end = kept;
            left.push(twins);
        }
        code.insts.truncate(kept as usize);
    }

    /// From now on operands name places. Returns the number of bytes that the slots take.
    pub(super) fn resolve(&mut self) -> u32 {
        let bytes = self.choose_slots();
        let place = |it: &Operand| if it.r >= IN_SLOT { it.r } else { NOWHERE };
        let mut placed: Vec<Loc> = self.code.operands.iter().map(place).collect();
        for (it, piece) in self.pieces.iter().zip(0..).filter(|it| !it.0.is_replaced) {
            self.uses_of(piece)
                .iter()
                .for_each(|u| placed[u.operand as usize] = it.loc);
        }
        let mut moves = Vec::new();
        self.moves_between_pieces(&mut moves);
        self.moves_for_fixed_registers(&placed, &mut moves);
        self.save_stores(&placed, &mut moves);
        moves.sort_by_number(|it| (it.when, it.to));
        moves.dedup_by_key(|it| (it.when, it.to));
        let (old, mut rest) = (core::mem::take(&mut self.code.insts), &moves[..]);
        let (mut out, mut now, mut spare) = (
            Vec::with_capacity(old.len() + moves.len()),
            Vec::new(),
            [bytes, 0],
        );
        let mut all_clobbers = core::mem::take(&mut self.code.clobbers);
        let mut clobbers = all_clobbers.iter_mut().peekable();
        for b in 0..self.code.blocks.len() {
            let (first, end) = (self.code.blocks[b].first, self.code.blocks[b].end);
            self.code.blocks[b].first = out.len() as u32;
            for i in first..end {
                for step in [ON_EDGE_HERE, IN_GAP, ON_EDGE_AWAY] {
                    let count = rest.iter().take_while(|it| it.when == i * 4 + step).count();
                    now.extend(rest[..count].iter().map(|&it| Move {
                        when: it.ty as u32,
                        ..it
                    }));
                    rest = &rest[count..];
                    self.put_in_order(&mut out, &mut now, &mut spare, i);
                }
                let d = old[i as usize];
                let operands = d.first as usize..d.first as usize + d.count as usize;
                if d.op == COPIES {
                    for at in operands.clone().step_by(2) {
                        let [to, from] = [at, at + 1].map(|it| self.code.operands[it].r);
                        let ty = self.sets[to as usize].ty;
                        let read_as = self.sets.get(from as usize).map_or(ty, |it| it.ty.min(ty));
                        let [set, to, from] = [to, placed[at], placed[at + 1]];
                        now.push(Move {
                            when: read_as as u32,
                            set,
                            from,
                            to,
                            ty,
                        });
                    }
                    self.put_in_order(&mut out, &mut now, &mut spare, i);
                }
                let is_remade = |at: usize| {
                    placed[at] >= REMADE && self.code.operands[at].how & (DEF | FIXED) == DEF
                };
                let is_left_out = d.op == NOTHING || (d.count == 1 && is_remade(operands.start));
                for at in operands {
                    let it = &mut self.code.operands[at];
                    it.r = if it.how & FIXED != 0 {
                        it.fixed as Loc
                    } else {
                        placed[at]
                    };
                }
                if let Some(it) = clobbers.next_if(|it| it.0 == i) {
                    it.0 = out.len() as u32;
                }
                if !is_left_out && (d.op != COPIES || cfg!(debug_assertions)) {
                    out.push(d);
                }
            }
            self.code.blocks[b].end = out.len() as u32;
        }
        debug_assert!(rest.is_empty());
        (self.code.insts, self.code.clobbers) = (out, all_clobbers);
        if bytes != 0 && self.code.calls_that_return_twice.is_empty() {
            self.save_loads();
        }
        bytes + spare[1]
    }
}
