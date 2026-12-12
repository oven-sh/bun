//! When values live, and which of them can share a place.
use super::*;
use crate::ir::V128;
use crate::opt::cfg::Lists;
use bun_sort::SortByNumber;

/// From where a result lives, or up to where an operand has to.
fn bound(how: u8, inst: u32) -> u32 {
    match (how & DEF != 0, how & FIXED != 0, how & APART != 0) {
        (true, true, _) | (false, false, true) => inst * 2 + 2,
        (true, false, true) | (false, true, _) => inst * 2,
        _ => inst * 2 + 1,
    }
}

/// Where `is_narrow` holds, it is enough to touch.
fn overlap(mut a: &[Segment], mut b: &[Segment], is_narrow: impl Fn(u32) -> bool) -> bool {
    while let (Some(x), Some(y)) = (a.first(), b.first()) {
        let [x_from, y_from] = [x[0], y[0]].map(|it| it - is_narrow(it) as u32);
        if x[1] <= y_from {
            a = &a[a.partition_point(|it| it[1] <= y_from)..];
        } else if y[1] <= x_from {
            b = &b[b.partition_point(|it| it[1] <= x_from)..];
        } else {
            return true;
        }
    }
    false
}

fn insert(into: &mut Vec<Segment>, it: Segment) {
    let at = into.partition_point(|other| other[0] < it[0]);
    let follows = at != 0 && into[at - 1][1] == it[0];
    match (follows, into.get(at).is_some_and(|next| next[0] == it[1])) {
        (true, true) => into[at - 1][1] = into.remove(at)[1],
        (true, false) => into[at - 1][1] = it[1],
        (false, true) => into[at][0] = it[0],
        (false, false) => into.insert(at, it),
    }
}

impl Allocator<'_> {
    /// Those that are only ever copied somewhere else can as well be made there.
    fn remake_where_needed(&mut self) {
        let code = &mut *self.code;
        let mut is_needed = vec![false; code.registers.len()];
        let mut uses = vec![0u8; code.registers.len()];
        let is_tied = |all: &[Operand], i: usize| {
            i == 1 && all[0].how & TIED != 0 && all[1].how & OR_MEMORY != 0
        };
        for (d, &b) in code.insts.iter().zip(&self.block_of) {
            let all = code.operands_of(d);
            for (i, it) in all.iter().enumerate().filter(|it| it.1.how & USE != 0) {
                let by = code.registers[it.r as usize].remade_by as usize;
                let Some(&Remake { inst: by, at, .. }) = code.remakes.get(by.wrapping_sub(1))
                else {
                    continue;
                };
                uses[it.r as usize] = uses[it.r as usize].saturating_add(1);
                is_needed[it.r as usize] |= match d.op {
                    COPIES => by.op != NUMBER && is_general(by.ty),
                    _ if it.how & FIXED != 0 => false,
                    _ => self.block_of[at as usize] != b || d.op == COPIES || !is_tied(all, i),
                };
            }
        }
        for d in &mut code.insts {
            let all = &mut code.operands[d.first as usize..][..d.count as usize];
            for i in 0..all.len() {
                let (r, how) = (all[i].r as usize, all[i].how);
                let by = code.registers[r].remade_by;
                if by != 0 && is_needed[r] && d.op == COPIES && uses[r] == 1 {
                    code.registers[r].remade_by = 0;
                }
                if by == 0 || is_needed[r] {
                    continue;
                } else if how & DEF != 0 {
                    (d.op, d.count) = (NOTHING, 0);
                    continue;
                }
                all[i].r = REMADE | (by - 1);
                if d.op != COPIES && is_tied(all, i) {
                    all[0].how &= !(COMMUTES | IN_PLACE);
                    let rest = all[2..].iter_mut();
                    let rest = rest.filter(|it| it.how & (USE | FIXED) == USE && it.fixed == 0);
                    rest.for_each(|it| it.how |= APART);
                }
            }
        }
    }
    /// By block.
    fn find_what_lives_on(&self) -> Lists {
        let code = &*self.code;
        let (registers, blocks) = (code.registers.len(), code.blocks.len());
        let (mut written, mut read) = (Vec::new(), Vec::new());
        let (mut seen_in, mut chosen_in) = (vec![[NONE; 2]; registers], vec![NONE; registers]);
        for (block, b) in code.blocks.iter().zip(0..) {
            block.phis.iter().for_each(|&r| chosen_in[r as usize] = b);
            for d in &code.insts[block.first as usize..block.end as usize] {
                let operands = code.operands_of(d).iter().filter(|it| it.r < IN_SLOT);
                for it in operands.clone().filter(|it| it.how & USE != 0) {
                    if !seen_in[it.r as usize].contains(&b) {
                        seen_in[it.r as usize][1] = b;
                        read.push([it.r, b]);
                    }
                }
                for it in operands.filter(|it| it.how & DEF != 0) {
                    if seen_in[it.r as usize][0] != b {
                        seen_in[it.r as usize][0] = b;
                        written.push([it.r, b]);
                    }
                }
            }
        }
        let (written, read) = (Lists::of(registers, &written), Lists::of(registers, &read));
        let [mut writes, mut enters, mut leaves] = [(); 3].map(|()| vec![0; blocks]);
        let (mut work, mut all) = (Vec::new(), Vec::new());
        for r in (1..registers as R).filter(|&r| !read.at(r).is_empty()) {
            written.at(r).iter().for_each(|&b| writes[b as usize] = r);
            read.at(r).iter().for_each(|&b| enters[b as usize] = r);
            work.extend(read.at(r));
            while let Some(b) = work.pop() {
                for &p in &code.blocks[b as usize].preds {
                    let goes_back = p >= b;
                    let is_written = writes[p as usize] == r;
                    if leaves[p as usize] == r
                        || (chosen_in[r as usize] == b && !is_written && !goes_back)
                    {
                        continue;
                    }
                    leaves[p as usize] = r;
                    all.push([p, r]);
                    if !is_written && enters[p as usize] != r {
                        enters[p as usize] = r;
                        work.push(p);
                    }
                }
            }
        }
        Lists::of(blocks, &all)
    }
    /// By register.
    fn find_segments(&mut self) -> Vec<Vec<Segment>> {
        let lives_on = self.find_what_lives_on();
        let code = &*self.code;
        self.code.hands_on_wide_vectors = code.blocks.iter().zip(0..).any(|(it, b)| {
            it.has_avx2
                && (it.succs.iter()).any(|&to| !code.blocks[to as usize].has_avx2)
                && (lives_on.at(b).iter()).any(|&r| code.registers[r as usize].ty > V128)
        });
        let code = &*self.code;
        let mut all: Vec<Vec<Segment>> = vec![Vec::new(); code.registers.len()];
        let (mut until, mut open) = (vec![0; code.registers.len()], Vec::new());
        let mut add = |r: R, start: u32, end: u32| match all[r as usize].last_mut() {
            _ if start >= end => {}
            Some(next) if next[0] <= end => next[0] = next[0].min(start),
            _ => all[r as usize].push([start, end]),
        };
        for (b, block) in code.blocks.iter().enumerate().rev() {
            for &r in lives_on.at(b as B) {
                until[r as usize] = block.end * 2;
                open.push(r);
            }
            for i in (block.first..block.end).rev() {
                let operands = code.operands_of(&code.insts[i as usize]).iter();
                let operands = operands.filter(|it| it.r < IN_SLOT);
                for it in operands.clone().filter(|it| it.how & DEF != 0) {
                    let end = core::mem::take(&mut until[it.r as usize]);
                    add(it.r, bound(it.how, i), end.max(i * 2 + 2));
                }
                for it in operands.filter(|it| it.how & USE != 0) {
                    let end = &mut until[it.r as usize];
                    if *end == 0 {
                        open.push(it.r);
                    }
                    *end = bound(it.how, i).max(*end);
                }
            }
            for r in open.drain(..) {
                add(r, block.first * 2, core::mem::take(&mut until[r as usize]));
            }
        }
        all.iter_mut().for_each(|it| it.reverse());
        all
    }
    /// Returns the set of each register.
    fn coalesce(&mut self, segments: &mut [Vec<Segment>]) -> Vec<R> {
        let code = &mut *self.code;
        let (mut copies, mut is_narrow) = (Vec::new(), vec![false; code.insts.len() * 2 + 1]);
        let mut comes_from_register = false;
        let has_avx2_in_places = code.blocks.iter().any(|it| it.has_avx2);
        for (d, i) in code.insts.iter().zip(0u32..) {
            // What arrives in a certain register must not be taken for what leaves for one at the same time.
            let has = |how: u8| code.operands_of(d).iter().any(|it| it.how & how == how);
            is_narrow[i as usize * 2] = comes_from_register && has(FIXED | USE);
            comes_from_register = has(FIXED | DEF);
            let often = code.blocks[self.block_of[i as usize] as usize].often;
            for (it, at) in code.operands_of(d).iter().zip(d.first..) {
                if it.how & TIED != 0 || (d.op == COPIES && it.how & DEF != 0) {
                    let often = if d.op == COPIES { often * 1.5 } else { often };
                    copies.push((!often.to_bits(), at, i));
                }
            }
        }
        copies.sort_numbers();
        let mut set_of: Vec<R> = (0..code.registers.len() as R).collect();
        let find = |set_of: &mut [R], mut r: R| {
            while set_of[r as usize] != r {
                set_of[r as usize] = set_of[set_of[r as usize] as usize];
                r = set_of[r as usize];
            }
            r
        };
        for (_, at, inst) in copies {
            let result = code.operands[at as usize];
            for other in 1..=1 + (result.how & COMMUTES != 0) as usize {
                let from = code.operands[at as usize + other].r;
                if from >= IN_SLOT || code.registers[from as usize].remade_by != 0 {
                    continue;
                }
                let (mut a, mut b) = (find(&mut set_of, result.r), find(&mut set_of, from));
                if a != b {
                    let outlasts = |r: R, call: u32| {
                        segments[r as usize]
                            .iter()
                            .any(|it| it[0] <= call * 2 && call * 2 + 1 < it[1])
                    };
                    let is_narrow = |at: u32| is_narrow[at as usize];
                    let [x, y] = [a, b].map(|r| code.registers[r as usize].ty > V128);
                    let lacks_avx2 = |it: &Segment| {
                        let [first, last] =
                            [it[0], it[1] - 1].map(|at| self.block_of[at as usize / 2] as usize);
                        code.blocks[first..=last].iter().any(|it| !it.has_avx2)
                    };
                    let must_stay_narrow = || {
                        code.insts[inst as usize].op == COPIES
                            || (has_avx2_in_places
                                && segments[if x { b } else { a } as usize]
                                    .iter()
                                    .any(lacks_avx2))
                    };
                    if overlap(&segments[a as usize], &segments[b as usize], is_narrow)
                        || (x != y && must_stay_narrow())
                        || code
                            .calls_that_return_twice
                            .iter()
                            .any(|&it| outlasts(a, it) || outlasts(b, it))
                    {
                        continue;
                    } else if segments[a as usize].len() < segments[b as usize].len() {
                        (a, b) = (b, a);
                    }
                    for it in core::mem::take(&mut segments[b as usize]) {
                        insert(&mut segments[a as usize], it);
                    }
                    set_of[b as usize] = a;
                    let ty = code.registers[b as usize].ty;
                    code.registers[a as usize].ty = code.registers[a as usize].ty.max(ty);
                }
                if other == 2 {
                    code.operands.swap(at as usize + 1, at as usize + 2);
                    code.insts[inst as usize].cc ^= 1;
                }
                break;
            }
        }
        (0..set_of.len() as R).for_each(|r| set_of[r as usize] = find(&mut set_of, r));
        set_of
    }
    fn note_fixed_registers(&mut self) {
        for &(inst, [early, late]) in &self.code.clobbers {
            self.taken.fix(inst * 2, early);
            self.taken.fix(inst * 2 + 1, late);
            self.used |= early | late;
        }
        for (d, i) in self.code.insts.iter().zip(0..) {
            let fixed = self
                .code
                .operands_of(d)
                .iter()
                .filter(|it| it.how & FIXED != 0);
            for it in fixed.clone().filter(|it| it.how & DEF != 0) {
                self.taken.fix(i * 2 + 1, one(it.fixed));
                self.used |= one(it.fixed);
            }
            let lost = self.taken.fixed_at(i * 2 + 1);
            for it in fixed.filter(|it| it.how & USE != 0) {
                self.taken.fix(i * 2, one(it.fixed));
                self.used |= one(it.fixed);
                if it.how & APART != 0 {
                    self.taken.fix(i * 2 + 1, one(it.fixed));
                }
                if it.r < IN_SLOT {
                    self.sets[it.r as usize].is_read_in |= one(it.fixed) & !lost;
                }
            }
        }
    }

    /// From now on operands name sets.
    pub(super) fn find_pieces(&mut self) {
        self.remake_where_needed();
        let mut segments = self.find_segments();
        let set_of = self.coalesce(&mut segments);
        let code = &mut *self.code;
        #[cfg(debug_assertions)]
        self.values.clone_from(&code.operands);
        let set = |it: &Register| Set {
            ty: it.ty,
            remade_by: it.remade_by,
            ..Set::default()
        };
        self.sets = code.registers.iter().map(set).collect();
        let (mut uses, mut pairs) = (Vec::new(), Vec::new());
        for (d, inst) in code.insts.iter_mut().zip(0..) {
            let all = &mut code.operands[d.first as usize..][..d.count as usize];
            let named = all.iter_mut().filter(|it| it.r < IN_SLOT);
            named.for_each(|it| it.r = set_of[it.r as usize]);
            if d.op == COPIES {
                (d.imm, d.count) = (d.count as i64, 0);
                for i in (0..all.len()).step_by(2) {
                    if all[i].r != all[i + 1].r {
                        all.copy_within(i..i + 2, d.count as usize);
                        d.count += 2;
                    }
                }
            }
            for kind in [USE | FIXED, USE, DEF, DEF | FIXED] {
                for (it, operand) in all[..d.count as usize].iter().zip(d.first..) {
                    if it.how & (USE | DEF | FIXED) == kind && it.r < IN_SLOT {
                        let at = match kind {
                            USE => inst * 2,
                            DEF => inst * 2 + 1,
                            _ => bound(kind, inst) - (kind & USE != 0) as u32,
                        };
                        pairs.push([it.r, uses.len() as u32]);
                        uses.push(Use { at, inst, operand });
                    }
                }
            }
        }
        self.note_fixed_registers();
        self.find_way_around_frame(&segments);
        let (by_set, mut those) = (Lists::of(self.sets.len(), &pairs), Vec::new());
        for (segments, set) in segments.iter().zip(0..) {
            let (Some(first), Some(last)) = (segments.first(), segments.last()) else {
                continue;
            };
            self.sets[set as usize].range = [first[0], last[1]];
            those.clear();
            those.extend(by_set.at(set).iter().map(|&it| uses[it as usize]));
            those.sort_by_number(|it| it.at);
            let mut rest = &segments[..];
            those.retain(|it| {
                rest = &rest[rest.iter().take_while(|s| s[1] <= it.at).count()..];
                rest.first().is_some_and(|s| s[0] <= it.at)
            });
            self.add_piece(set, segments, &those, Stage::New, NO_REGISTER);
        }
    }
}
