//! The large ones choose first, and the important ones drive others out. After Olesen, "Greedy Register Allocation in LLVM 3.0".
use super::*;

impl Allocator<'_> {
    fn weight_of(&self, set: R, segments: &[Segment], uses: &[Use], size: u32) -> f32 {
        let is_short = size <= 2 && segments.len() == 1;
        if is_short && !uses.iter().all(|it| self.fits_anywhere(it)) {
            return f32::INFINITY;
        }
        let cost = |it: &Use| {
            let is_cheap = self.how(it) & (FIXED | OR_MEMORY) != 0;
            self.often(self.block_of[it.inst as usize]) * if is_cheap { 0.75 } else { 1.0 }
        };
        let is_remade = self.sets[set as usize].remade_by != 0;
        uses.iter().map(cost).sum::<f32>() / (size + 50) as f32 * if is_remade { 0.5 } else { 1.0 }
    }
    pub(super) fn add_piece(
        &mut self,
        set: R,
        segments: &[Segment],
        uses: &[Use],
        stage: Stage,
        hint: u8,
    ) -> u32 {
        let size = segments.iter().map(|it| it[1] - it[0]).sum();
        let (number, weight) = (
            self.pieces.len() as u32,
            self.weight_of(set, segments, uses, size),
        );
        let (first_segment, first_use) = (self.segments.len() as u32, self.uses.len() as u32);
        self.segments.extend(segments);
        self.uses.extend(uses);
        self.pieces.push(Piece {
            set,
            segments: first_segment..self.segments.len() as u32,
            uses: first_use..self.uses.len() as u32,
            loc: NOWHERE,
            weight,
            stage: if weight == f32::INFINITY {
                Stage::Done
            } else {
                stage
            },
            cascade: 0,
            hint,
            is_replaced: false,
        });
        self.sets[set as usize].pieces.push(number);
        self.enqueue(number);
        number
    }
    pub(super) fn is_local(&self, piece: u32) -> bool {
        let all = self.segments_of(piece);
        self.block_at(all[0][0]) == self.block_at(all[all.len() - 1][1] - 1)
    }
    fn enqueue(&mut self, piece: u32) {
        let (it, all) = (&self.pieces[piece as usize], self.segments_of(piece));
        let size = all
            .iter()
            .map(|it| it[1] - it[0])
            .sum::<u32>()
            .min((1 << 28) - 1);
        let is_wanted = |u: &Use| self.how(u) & FIXED != 0;
        let has_hint = it.hint != NO_REGISTER || self.uses_of(piece).iter().take(8).any(is_wanted);
        let priority = match it.stage {
            Stage::Split => it.weight.to_bits() >> 1,
            Stage::New | Stage::Done if self.is_local(piece) => {
                1 << 31 | (has_hint as u32) << 30 | ((1 << 28) - all[0][0])
            }
            _ => 1 << 31 | (has_hint as u32) << 30 | 1 << 29 | size,
        };
        self.queue.push((priority, !piece));
    }

    fn is_merely_read_there(&self, set: R, position: u32, register: u8) -> bool {
        let operands = self
            .code
            .operands_of(&self.code.insts[position as usize / 2])
            .iter();
        if position % 2 != 0 && operands.clone().any(|it| it.r == set && it.how & DEF != 0) {
            return false;
        }
        let mut there = operands.filter(|it| it.how & FIXED != 0 && it.fixed == register);
        let is_meant = |it: &Operand| {
            it.r == set && it.how & USE != 0 && (position % 2 == 0 || it.how & APART != 0)
        };
        there.next().is_some_and(is_meant) && there.next().is_none()
    }
    /// By other pieces, and by instructions.
    pub(super) fn taken_during(&self, set: R, segments: &[Segment]) -> [u64; 2] {
        let mut all = [0; 2];
        for &it in segments {
            let more = self.taken.during(it);
            all = [all[0] | more[0], all[1] | more[1]];
        }
        let mut doubtful = self.sets[set as usize].is_read_in & all[1];
        while doubtful != 0 {
            let r = doubtful.trailing_zeros() as u8;
            doubtful &= doubtful - 1;
            let mut positions = segments
                .iter()
                .flat_map(|&it| self.taken.fixed_during(it, r));
            if positions.all(|it| self.is_merely_read_there(set, it, r)) {
                all[1] &= !one(r);
            }
        }
        if all[1] & self.calls_that_damage(set) != 0 {
            all[1] |= self.machine.saved;
        }
        all
    }
    /// What marks calls, if they save but a part of the value.
    pub(super) fn calls_that_damage(&self, set: R) -> u64 {
        let ty = self.sets[set as usize].ty;
        (ty > self.machine.widest_saved && !is_general(ty)) as u64 * one(self.machine.stack_pointer)
    }
    fn register_at(&self, set: R, position: u32) -> Option<u8> {
        let pieces = self.sets[set as usize].pieces.iter().rev().take(12);
        let mut placed = pieces.filter(|&&it| self.pieces[it as usize].loc < IN_SLOT);
        let covers = |&&it: &&u32| {
            let all = self.segments_of(it);
            let at = all.partition_point(|s| s[1] <= position);
            all.get(at).is_some_and(|s| s[0] <= position)
        };
        placed
            .find(covers)
            .map(|&it| self.pieces[it as usize].loc as u8)
    }
    /// The register among these that saves the most copies.
    fn wanted(&self, piece: u32, among: u64) -> Option<u8> {
        let it = &self.pieces[piece as usize];
        let mut gain = [0f32; 64];
        let mut any = 0;
        let mut note = |r: u8, often: f32| {
            gain[r as usize] += often;
            any |= one(r);
        };
        for u in self.uses_of(piece).iter().take(256) {
            let (how, d) = (self.how(u), &self.code.insts[u.inst as usize]);
            let often = self.often(self.block_of[u.inst as usize]);
            let mut like = |operand: u32, position: u32| {
                let other = self.code.operands[operand as usize];
                if other.r < IN_SLOT
                    && other.r != it.set
                    && let Some(r) = self.register_at(other.r, position)
                {
                    note(r, often);
                }
            };
            let tied = self.code.operands[d.first as usize].how;
            if how & FIXED != 0 {
                note(self.code.operands[u.operand as usize].fixed, often * 1.01);
            } else if how & TIED != 0 || (d.op == COPIES && how & DEF != 0) {
                like(u.operand + 1, u.inst * 2);
            } else if d.op == COPIES {
                like(u.operand - 1, u.inst * 2 + 1);
            } else if tied & TIED != 0 && u.operand - d.first <= 1 + (tied & COMMUTES != 0) as u32 {
                like(d.first, u.inst * 2 + 1);
            }
        }
        if self.sets[it.set as usize].pieces.len() > 1 {
            let all = self.segments_of(piece);
            for position in [all[0][0].wrapping_sub(1), all[all.len() - 1][1]] {
                if let Some(r) = self.register_at(it.set, position) {
                    note(r, self.often(self.block_at(position)));
                }
            }
        }
        if it.hint != NO_REGISTER {
            note(it.hint, f32::MAX);
        }
        let candidates = self
            .order_for(it.set)
            .iter()
            .filter(|&&r| any & among & one(r) != 0);
        candidates.copied().reduce(|a, b| {
            if gain[b as usize] > gain[a as usize] {
                b
            } else {
                a
            }
        })
    }
    fn assign(&mut self, piece: u32, register: u8) {
        for i in self.pieces[piece as usize].segments.clone() {
            self.taken.take(self.segments[i as usize], register, piece);
        }
        self.pieces[piece as usize].loc = register as Loc;
        self.used |= one(register);
    }
    fn drive_out(&mut self, piece: u32, cascade: u32) {
        let register = core::mem::replace(&mut self.pieces[piece as usize].loc, NOWHERE);
        for i in self.pieces[piece as usize].segments.clone() {
            self.taken
                .release(self.segments[i as usize], register as u8);
        }
        self.pieces[piece as usize].cascade = cascade;
        self.enqueue(piece);
    }
    /// Those that are in the way, unless one of them is too important. Returns the weight of the heaviest.
    fn in_the_way(&self, piece: u32, register: u8, limit: f32, out: &mut Vec<u32>) -> Option<f32> {
        const MOST: usize = 10;
        let it = &self.pieces[piece as usize];
        let (is_urgent, is_local) = (it.weight == f32::INFINITY, self.is_local(piece));
        let cascade = if it.cascade == 0 {
            self.cascade
        } else {
            it.cascade
        };
        let mut heaviest = 0f32;
        out.clear();
        for &segment in self.segments_of(piece) {
            for other in self.taken.pieces_during(segment, register) {
                if out.contains(&other) {
                    continue;
                }
                let o = &self.pieces[other as usize];
                let is_too_late = o.cascade >= cascade;
                if o.weight >= limit || (!is_urgent && (is_too_late || out.len() == MOST)) {
                    return None;
                }
                // It would merely look for another one.
                let penalty = if is_local && !is_urgent && self.is_local(other) {
                    1.1
                } else {
                    1.0
                };
                heaviest = heaviest.max(o.weight * penalty);
                if heaviest >= limit {
                    return None;
                }
                out.push(other);
            }
        }
        Some(heaviest)
    }
    fn take_over(&mut self, piece: u32, register: u8, from: &[u32]) {
        if self.pieces[piece as usize].cascade == 0 {
            self.pieces[piece as usize].cascade = self.cascade;
            self.cascade += 1;
        }
        let cascade = self.pieces[piece as usize].cascade;
        from.iter().for_each(|&it| self.drive_out(it, cascade));
        self.assign(piece, register);
    }
    fn try_to_drive_out(&mut self, piece: u32, fixed: u64) -> bool {
        let Piece { set, weight, .. } = self.pieces[piece as usize];
        let (mut best, mut limit, mut others, mut best_others) =
            (None, weight, Vec::new(), Vec::new());
        let wanted = self.wanted(piece, !fixed);
        for &r in wanted
            .iter()
            .chain(self.order_for(set))
            .filter(|&&r| fixed & one(r) == 0)
        {
            if let Some(heaviest) = self.in_the_way(piece, r, limit, &mut others) {
                (best, limit) = (
                    Some(r),
                    if wanted == Some(r) {
                        heaviest * 0.5
                    } else {
                        heaviest
                    },
                );
                core::mem::swap(&mut others, &mut best_others);
            }
        }
        best.map(|r| self.take_over(piece, r, &best_others))
            .is_some()
    }
    fn try_to_assign(&mut self, piece: u32, [taken, fixed]: [u64; 2]) -> bool {
        let Piece {
            set, stage, weight, ..
        } = self.pieces[piece as usize];
        let free = !(taken | fixed);
        let Some(&first) = self.order_for(set).iter().find(|&&r| free & one(r) != 0) else {
            return false;
        };
        let chosen = self.wanted(piece, free).unwrap_or_else(|| {
            let is_paid_for = |r: &&u8| free & (self.used | !self.machine.saved) & one(**r) != 0;
            *self
                .order_for(set)
                .iter()
                .find(is_paid_for)
                .unwrap_or(&first)
        });
        // To save and to restore it has its price.
        if self.machine.saved & !self.used & one(chosen) != 0 && weight != f32::INFINITY {
            let cost = |it: &Use| self.often(self.block_of[it.inst as usize]);
            let is_remade = self.sets[set as usize].remade_by != 0;
            let sum: f32 = self.uses_of(piece).iter().map(cost).sum();
            if sum < if is_remade { 8.0 } else { 1.0 } && stage < Stage::Done {
                return false;
            }
        }
        self.assign(piece, chosen);
        true
    }

    /// Whether the instruction can do with memory for these operands.
    fn takes_memory(&mut self, set: R, uses: &[Use]) -> bool {
        const OPERAND: u8 = 1;
        const EXCLUSIVE: u8 = 2;
        const RESULT: u8 = 4;
        let (inst, it) = (uses[0].inst as usize, &self.sets[set as usize]);
        let operands = uses
            .iter()
            .map(|u| (u.operand, self.code.operands[u.operand as usize]));
        let remake = self
            .code
            .remakes
            .get((it.remade_by as usize).wrapping_sub(1));
        if remake.is_some_and(|it| !it.is_read) {
            return false;
        }
        let before = self.has_memory[inst];
        let mut has = before;
        for (at, o) in operands {
            if o.how & DEF != 0 {
                let changes = uses.iter().any(|u| u.operand == at + 1) && uses.len() == 2;
                if o.how & IN_PLACE == 0 || !changes || before != 0 || o.ty != it.ty {
                    return false;
                }
                has |= RESULT;
            } else if o.how & OR_MEMORY == 0
                || o.ty > it.ty
                || before & RESULT != 0
                || (o.fixed != 0 && before & EXCLUSIVE != 0)
            {
                return false;
            } else {
                has |= if o.fixed != 0 { EXCLUSIVE } else { OPERAND };
            }
        }
        self.has_memory[inst] = has;
        true
    }
    fn spill(&mut self, piece: u32) {
        let set = self.pieces[piece as usize].set;
        let (all, mut kept, mut segments) = (self.uses_of(piece).to_vec(), Vec::new(), Vec::new());
        let mut rest = self.segments_of(piece).to_vec();
        rest.reverse();
        let mut short = Vec::new();
        let remade_by = self.sets[set as usize].remade_by;
        for uses in all.chunk_by(|a, b| a.inst == b.inst) {
            let (free, bound): (Vec<Use>, Vec<Use>) =
                uses.iter().partition(|it| self.fits_anywhere(it));
            kept.extend(free);
            let is_made_here = remade_by != 0 && self.how(&uses[0]) & DEF != 0;
            if bound.is_empty() || is_made_here || self.takes_memory(set, &bound) {
                kept.extend(bound);
                continue;
            }
            let has = |how: u8| bound.iter().any(|it| self.how(it) & how == how);
            let start = bound[0].inst * 2 + !(has(USE) || has(DEF | APART)) as u32;
            let end = bound[0].inst * 2 + 1 + (has(DEF) || has(USE | APART)) as u32;
            while let Some(it) = rest.pop_if(|it| it[0] < end) {
                if it[0] < start {
                    segments.push([it[0], it[1].min(start)]);
                }
                if it[1] > end {
                    rest.push([end, it[1]]);
                }
            }
            short.push(([start, end], bound));
        }
        segments.extend(rest.into_iter().rev());
        kept.sort_by_key(|it| it.at);
        let mut next = 0;
        kept.retain(|it| {
            next += short[next..].iter().take_while(|s| s.0[1] <= it.at).count();
            let around = short.get_mut(next).filter(|s| s.0[0] <= it.at);
            around.map(|s| s.1.push(*it)).is_none()
        });
        self.pieces[piece as usize].is_replaced = true;
        if !segments.is_empty() {
            let (first_segment, first_use) = (self.segments.len() as u32, self.uses.len() as u32);
            self.segments.extend(segments);
            self.uses.extend(kept);
            let it = &mut self.pieces[piece as usize];
            it.segments = first_segment..self.segments.len() as u32;
            it.uses = first_use..self.uses.len() as u32;
            it.loc = if remade_by != 0 {
                REMADE | (remade_by - 1)
            } else {
                IN_SLOT
            };
            it.is_replaced = false;
        }
        for (segment, uses) in short {
            self.add_piece(set, &[segment], &uses, Stage::Done, NO_REGISTER);
        }
    }

    pub(super) fn choose(&mut self) -> Option<()> {
        while let Some((_, piece)) = self.queue.pop() {
            let piece = !piece;
            let Piece {
                set, stage, weight, ..
            } = self.pieces[piece as usize];
            let taken = self.taken_during(set, self.segments_of(piece));
            if self.try_to_assign(piece, taken)
                || (stage != Stage::Split && self.try_to_drive_out(piece, taken[1]))
            {
                continue;
            } else if weight == f32::INFINITY {
                return None;
            } else if stage == Stage::New {
                self.pieces[piece as usize].stage = Stage::Split;
                self.enqueue(piece);
            } else if stage >= Stage::Spill || !self.split(piece) {
                self.spill(piece);
            }
        }
        Some(())
    }
}
