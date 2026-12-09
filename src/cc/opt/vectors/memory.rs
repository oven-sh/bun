//! Whether accesses may take place in another order.
use super::*;
use bun_sort::SharedSort;

const MOST_BYTES_IN_GROUP: i64 = 64;
/// The size of a table about which nothing is known.
const ANYWHERE: i64 = 1 << 40;

/// From one address to another.
struct Forbidden {
    from: V,
    to: V,
    /// Neither end is a part of it.
    between: [i64; 2],
}

/// All that is touched by way of an address in the first turn.
#[derive(Copy, Clone, PartialEq)]
struct Extent {
    base: V,
    step: i64,
}

impl Plan<'_> {
    pub(super) fn find_steps_of_accesses(&mut self, f: &mut Func) -> Option<()> {
        for is_certain in [true, false] {
            let faith = if is_certain {
                Faith::InProgram
            } else {
                Faith::InChecks
            };
            for i in 0..self.accesses.len() {
                let it = self.accesses[i];
                if it.is_certain != is_certain {
                    continue;
                }
                let counts = [
                    self.conditions.len(),
                    self.to_check.len(),
                    self.affine.len(),
                ];
                if let Some(at) = self.steps(f, it.at.start, faith) {
                    self.accesses[i].at = at;
                    continue;
                }
                self.conditions.truncate(counts[0]);
                self.to_check.truncate(counts[1]);
                self.affine.truncate(counts[2]);
                if it.holds != 0 {
                    return no();
                }
                let (base, offset) = f.parts_of_address(it.at.start);
                let (d, mut start, mut size) = (*f.at(base), it.at.start, ANYWHERE);
                if let Some((table, index)) = [(d.a, d.b), (d.b, d.a)]
                    .into_iter()
                    .find(|it| d.op == ADD && !self.varies(f, it.0))
                    && let Known { lo, hi, .. } = f.known[index]
                    && (lo >= -1 << 30 && hi < 1 << 30)
                {
                    (start, size) = (f.plus(table, offset.wrapping_add(lo)), hi - lo + it.size);
                }
                self.looked_up.push((it.v, it.at.start));
                self.accesses[i] = Access {
                    at: Affine { start, step: 0 },
                    size,
                    manner: Manner::LookedUp,
                    ..it
                };
            }
        }
        let is_near = |it: &Access| {
            it.at.step.abs() < 1 << 20 && is_moderate(f.parts_of_address(it.at.start).1)
        };
        (self.accesses.iter().all(is_near).then_some(())).or_else(|| no())
    }
    /// One of the blocks with these accesses lies on each way through the loop.
    fn lie_on_all_ways(&self, f: &Func, is_meant: impl Fn(&Access) -> bool) -> bool {
        let those: Vec<B> = (self.accesses.iter().filter(|it| is_meant(it)))
            .map(|it| f.block_of[it.v])
            .collect();
        let (mut work, mut seen) = (vec![self.shape.head], Vec::new());
        while let Some(b) = work.pop() {
            if !those.contains(&b) && !seen.contains(&b) {
                if b == self.shape.test {
                    return false;
                }
                seen.push(b);
                work.extend(&f.block(b).succs);
            }
        }
        true
    }
    fn merge_stores(&mut self, f: &mut Func) {
        for i in 0..self.accesses.len() {
            let it = self.accesses[i];
            let is_same = |other: &Access| {
                other.manner != Manner::LookedUp
                    && other.is_store()
                    && (other.at, other.size) == (it.at, it.size)
                    && f.ty(other.value) == f.ty(it.value)
            };
            let Some(later) = (self.accesses[i + 1..].iter())
                .position(is_same)
                .filter(|_| is_same(&it))
            else {
                continue;
            };
            let always = self.lie_on_all_ways(f, is_same);
            let later = &mut self.accesses[i + 1 + later];
            if later.holds != 0 {
                later.value = f.select(later.holds, later.value, it.value);
                later.holds = if it.holds == 0 {
                    0
                } else {
                    f.bin(OR, I32, later.holds, it.holds)
                };
            }
            let place = later.place;
            self.accesses[i].manner = Manner::Merged;
            for other in &mut self.accesses[..=i] {
                if other.manner == Manner::Merged && (other.at, other.size) == (it.at, it.size) {
                    other.place = place;
                }
            }
            let is_last = !self.accesses[place as usize..]
                .iter()
                .any(|other| other.is_store() && (other.at, other.size) == (it.at, it.size));
            if always && is_last {
                self.accesses[place as usize - 1].holds = 0;
            }
        }
    }
    fn find_manner_of_store_under_condition(&mut self, f: &mut Func, number: usize) -> Option<()> {
        let it = self.accesses[number];
        if it.at.step.abs() != it.size {
            return no();
        } else if !it.is_harmless || self.may_be_watched(f, it.v) {
            self.accesses[number].manner = Manner::Masked;
            return Some(());
        }
        let (d, ty) = (*f.at(it.v), f.ty(it.value));
        let mt = if f.bytes_of(ty) == f.bytes_of(d.x) {
            ty
        } else {
            d.x
        };
        let old = self.stand_in(
            f,
            Inst::new(LOAD, vt_of(mt), mt, d.a, 0, 0),
            known_of_type(mt),
        );
        self.accesses.push(Access {
            v: old,
            value: 0,
            holds: 0,
            is_harmless: true,
            is_certain: false,
            ..it
        });
        let old = if ty == vt_of(mt) {
            old
        } else {
            f.un(ZEXT, I64, 0, old)
        };
        let it = &mut self.accesses[number];
        (it.value, it.holds) = (f.select(it.holds, it.value, old), 0);
        Some(())
    }
    /// Of those with these numbers, which are in the order of their addresses and fit between two turns.
    fn form_group(&mut self, f: &mut Func, members: Vec<u32>) -> Option<()> {
        let [lowest, last] =
            [members[0], members[members.len() - 1]].map(|it| self.accesses[it as usize]);
        let offset = |f: &Func, it: &Access| {
            f.parts_of_address(it.at.start).1 - f.parts_of_address(lowest.at.start).1
        };
        let all = || members.iter().map(|&it| &self.accesses[it as usize]);
        let (step, end) = (
            lowest.at.step,
            all().map(|it| offset(f, it) + it.size).fold(0, i64::max),
        );
        let [at_start, at_end] = [0, end].map(|edge| {
            all()
                .any(|it| it.is_certain && [offset(f, it), offset(f, it) + it.size].contains(&edge))
        });
        let is_whole = match lowest.is_store() {
            true => {
                all().try_fold(0, |at, it| (offset(f, it) == at).then_some(at + it.size))
                    == Some(step.abs())
            }
            false => {
                let is_dense = all().map(|it| it.size).sum::<i64>() >= step.abs();
                let most = if is_dense {
                    MOST_BYTES_IN_GROUP
                } else {
                    (lowest.size * 4).max(16)
                };
                end <= step.abs() && step.abs() <= most && if step > 0 { at_start } else { at_end }
            }
        };
        let is_piece = !is_whole
            && matches!(end, 4 | 8 | 16)
            && members.len() > 1
            && match lowest.is_store() {
                true => {
                    all().try_fold(0, |at, it| (offset(f, it) == at).then_some(at + it.size))
                        == Some(end)
                }
                false => at_start && at_end,
            };
        if !is_whole && !is_piece {
            for &it in &members {
                self.accesses[it as usize].manner = Manner::OneByOne;
            }
            return Some(());
        }
        self.reads_ahead |=
            is_whole && !lowest.is_store() && !(end == step.abs() && at_start && at_end);
        let place = if last.is_store() {
            all().map(|it| it.place).max()?
        } else {
            all().map(|it| it.place).min()?
        };
        for &it in &members {
            let it = &mut self.accesses[it as usize];
            (it.manner, it.place, it.is_harmless) =
                (Manner::InGroup(self.groups.len() as u32), place, true);
        }
        let start = f.plus(
            lowest.at.start,
            if step > 0 || is_piece { 0 } else { end + step },
        );
        self.groups.push(Group {
            at: Affine { start, step },
            bytes: if is_piece { end } else { step.abs() } as u32,
            members,
        });
        Some(())
    }
    pub(super) fn choose_manners(&mut self, f: &mut Func) -> Option<()> {
        self.merge_stores(f);
        for i in 0..self.accesses.len() {
            let it = self.accesses[i];
            let covers = |other: &Access| {
                other.at == it.at && other.size >= it.size && other.manner != Manner::LookedUp
            };
            if !it.is_certain && it.manner != Manner::LookedUp && self.lie_on_all_ways(f, covers) {
                (self.accesses[i].is_certain, self.accesses[i].is_harmless) = (true, true);
            }
        }
        for i in 0..self.accesses.len() {
            let it = self.accesses[i];
            if it.at.step == 0 && it.manner == Manner::InARow {
                if !self.same.iter().any(|same| same.0 == it.v) {
                    return no();
                }
                self.accesses[i].manner = Manner::Stays;
            } else if it.holds != 0 && it.manner != Manner::Merged {
                self.find_manner_of_store_under_condition(f, i)?;
            }
        }
        let is_apart = |it: &Access| it.manner == Manner::InARow && it.at.step.abs() != it.size;
        let key = |it: &Access| {
            let (base, offset) = f.parts_of_address(it.at.start);
            (it.is_store(), base, it.at.step, offset)
        };
        let mut apart: Vec<_> = (self.accesses.iter().zip(0..))
            .filter(|it| is_apart(it.0))
            .map(|(it, i)| (key(it), it.size, i))
            .collect();
        apart.shared_sort_unstable();
        let mut rest = &apart[..];
        while let [((is_store, base, step, offset), ..), ..] = *rest {
            let fits = |it: &&((bool, V, i64, i64), i64, u32)| {
                (it.0.0, it.0.1, it.0.2) == (is_store, base, step)
                    && it.0.3 + it.1 - offset <= step.abs()
            };
            let (members, others) = rest.split_at(rest.iter().take_while(fits).count().max(1));
            self.form_group(f, members.iter().map(|it| it.2).collect())?;
            rest = others;
        }
        let is_safe = |it: &Access| it.is_harmless || it.is_store();
        self.accesses
            .iter()
            .all(is_safe)
            .then_some(())
            .or_else(|| no())
    }
    /// The group, and the number in it.
    pub(super) fn place_in_group(&self, f: &Func, v: V) -> Option<(u32, i64)> {
        let it = self.accesses.iter().find(|it| it.v == v)?;
        let Manner::InGroup(group) = it.manner else {
            return None;
        };
        let offset = |address: V| f.parts_of_address(address).1;
        let distance = offset(it.at.start) - offset(self.groups[group as usize].at.start);
        (distance % it.size == 0).then_some((group, distance / it.size))
    }
    /// One is made of the first members of groups like the other of those with this number.
    fn is_made_like(
        &self,
        f: &Func,
        [first, other]: [V; 2],
        number: i64,
        patience: &mut u32,
    ) -> bool {
        let (d, e) = (f.at(first), f.at(other));
        let looked_up = |v: V| Some(self.looked_up.iter().find(|it| it.0 == v)?.1);
        *patience = patience.saturating_sub(1);
        if !self.varies(f, first) {
            return first == other;
        } else if (d.op, d.ty, d.x, d.fl) != (e.op, e.ty, e.x, e.fl)
            || f.known[first] != f.known[other]
            || *patience == 0
            || d.op == INSN
        {
            return false;
        } else if let [Some(a), Some(b)] = [first, other].map(looked_up) {
            return self.is_made_like(f, [a, b], number, patience);
        } else if !d.floats() {
            let places = [first, other].map(|it| self.place_in_group(f, it));
            return matches!(places, [Some((a, 0)), Some((b, at))] if a == b && at == number);
        }
        let mut pairs = f.operands(first).zip(f.operands(other));
        pairs.all(|(a, b)| self.is_made_like(f, [a, b], number, patience))
            || (matches!(d.op, ADD | MUL | AND | OR | XOR)
                && self.is_made_like(f, [d.a, e.b], number, patience)
                && self.is_made_like(f, [d.b, e.a], number, patience))
    }
    pub(super) fn are_members_alike(&self, f: &Func) -> bool {
        let count = |it: &Group| it.bytes as i64 / self.accesses[it.members[0] as usize].size;
        let is_row = |it: &Group| {
            let members = it.members.iter().map(|&it| &self.accesses[it as usize]);
            let (first, mut patience) = (&self.accesses[it.members[0] as usize], 400);
            (it.at.step, it.at.step % first.size) == (it.bytes as i64, 0)
                && count(it) == count(&self.groups[0])
                && members.zip(0..).all(|(member, number)| {
                    let values = [first.value, member.value];
                    member.size == first.size
                        && (!first.is_store()
                            || self.is_made_like(f, values, number, &mut patience))
                })
        };
        let is_meant = |it: &Access| match it.manner {
            Manner::InGroup(_) => it.holds == 0,
            Manner::LookedUp => !it.is_store(),
            manner => manner == Manner::Stays,
        };
        !self.reads_ahead
            && !self.groups.is_empty()
            && self
                .carried
                .iter()
                .all(|it| matches!(it.kind, Kind::Counter(_)))
            && self.accesses.iter().all(is_meant)
            && self.groups.iter().all(is_row)
    }
    /// What a phi is going to get has to be read ahead of the stores for which the next turn needs it.
    pub(super) fn read_in_time_for_phis(&mut self, f: &Func) -> Option<()> {
        let formers: Vec<usize> = (0..self.carried.len())
            .filter(|&i| self.carried[i].kind == Kind::Former)
            .collect();
        let mut needs: Vec<u64> = (self.carried.iter())
            .map(|it| self.phis_in(f, it.next))
            .collect();
        for _ in 0..formers.len() {
            for &i in &formers {
                needs[i] = (formers.iter().filter(|&&other| needs[i] >> other & 1 != 0))
                    .fold(needs[i], |all, &other| all | needs[other]);
            }
        }
        if formers.iter().any(|&i| needs[i] >> i & 1 != 0) {
            return no();
        }
        let turns = if self.looked_up.is_empty() {
            1
        } else {
            formers.len()
        };
        for &i in (0..turns).flat_map(|_| &formers) {
            let has_it = |phis: u64| {
                (phis >> i & 1 != 0)
                    || formers
                        .iter()
                        .any(|&other| phis >> other & needs[other] >> i & 1 != 0)
            };
            let users = self.accesses.iter().filter(|it| it.manner != Manner::Stays);
            let users = users.filter(|it| {
                has_it(
                    self.phis_in(f, it.v) | self.phis_in(f, it.value) | self.phis_in(f, it.holds),
                )
            });
            let Some(place) = users.map(|it| it.place).min() else {
                continue;
            };
            let (mut work, mut seen) = (vec![self.carried[i].next], Vec::new());
            while let Some(v) = work.pop() {
                if !self.varies(f, v) || seen.contains(&v) {
                    continue;
                }
                seen.push(v);
                if f.at(v).floats() {
                    work.extend(f.operands(v));
                } else if let Some(it) = self.accesses.iter().find(|it| it.v == v).copied() {
                    work.extend(self.looked_up.iter().filter(|it| it.0 == v).map(|it| it.1));
                    let is_meant = |other: &Access| {
                        other.v == v
                            || (matches!(it.manner, Manner::InGroup(_))
                                && other.manner == it.manner)
                    };
                    (self.accesses.iter_mut().filter(|it| is_meant(it)))
                        .for_each(|it| it.place = it.place.min(place));
                }
            }
        }
        Some(())
    }
    /// The one that takes place first comes first.
    fn pairs_that_may_overlap(&self, f: &Func) -> Vec<[&Access; 2]> {
        let mut all = Vec::new();
        for (i, a) in self.accesses.iter().enumerate() {
            for b in &self.accesses[i + 1..] {
                let [x, y] = [a, b].map(|it| f.at(it.v));
                let [p, q] = [x, y].map(|it| self.objects.root(f, it.a));
                if (a.is_store() || b.is_store())
                    && (x.fl | y.fl) & UNCHANGING == 0
                    && !self.objects.are_apart(f, p, q)
                {
                    all.push(if (a.place, a.is_store()) <= (b.place, b.is_store()) {
                        [a, b]
                    } else {
                        [b, a]
                    });
                }
            }
        }
        all
    }
    /// The least number of turns by which the first may not be ahead of the second.
    fn least_lead(&self, [first, second]: [&Access; 2]) -> i64 {
        let pairs = [[first.v, second.v], [second.v, first.v]];
        (first.order() < second.order() && !pairs.iter().any(|it| self.apart.contains(it))) as i64
    }
    /// As far as is known by now.
    pub(super) fn most_turns_at_once(&self, f: &mut Func) -> u32 {
        let mut most = MOST_LANES;
        for pair @ [first, second] in self.pairs_that_may_overlap(f) {
            let distance = f.bin(SUB, I64, second.at.start, first.at.start);
            let (Some(distance), true) = (f.constant(distance), first.at.step == second.at.step)
            else {
                continue;
            };
            let overlap = |lead: &i64| {
                let moved = lead * first.at.step;
                moved - second.size < distance && distance < moved + first.size
            };
            if let Some(lead) = (self.least_lead(pair)..most as i64).find(overlap) {
                most = lead as u32;
            }
        }
        most
    }
    pub(super) fn check_distances(&mut self, f: &mut Func, lanes: u32) -> Option<()> {
        const MOST_CHECKS: usize = 24;
        let (mut near, mut anywhere) = (Vec::<Forbidden>::new(), Vec::new());
        for pair @ [first, second] in self.pairs_that_may_overlap(f) {
            let [(from, offset), (to, other)] = pair.map(|it| f.parts_of_address(it.at.start));
            let step = first.at.step;
            if first.size.max(second.size) == ANYWHERE {
                return no();
            } else if step != second.at.step {
                let [a, b] =
                    [(from, step), (to, second.at.step)].map(|(base, step)| Extent { base, step });
                if !anywhere.contains(&[a, b]) && !anywhere.contains(&[b, a]) {
                    anywhere.push([a, b]);
                }
                continue;
            }
            let distance = f.bin(SUB, I64, to, from);
            if f.constant(distance).is_some() {
                continue;
            }
            let leads = [self.least_lead(pair), lanes as i64 - 1].map(|it| it * step);
            let lo = leads[0].min(leads[1]) - second.size + offset - other;
            let hi = leads[0].max(leads[1]) + first.size + offset - other;
            let (from, to, lo, hi) = if from < to {
                (from, to, lo, hi)
            } else {
                (to, from, -hi, -lo)
            };
            match near.iter_mut().find(|it| (it.from, it.to) == (from, to)) {
                Some(it) => it.between = [it.between[0].min(lo), it.between[1].max(hi)],
                None => near.push(Forbidden {
                    from,
                    to,
                    between: [lo, hi],
                }),
            }
        }
        if near.len() + anywhere.len() > MOST_CHECKS {
            return no();
        }
        for Forbidden {
            from,
            to,
            between: [lo, hi],
        } in near
        {
            let distance = f.bin(SUB, I64, to, from);
            let (moved, size) = (f.plus(distance, -lo - 1), f.int(I64, hi - lo - 1));
            let is_outside = f.cmp(C_AE, moved, size);
            self.conditions.push(is_outside);
        }
        for pair in anywhere {
            let [(a, size_of_a), (b, size_of_b)] = pair.map(|it| self.start_and_size(f, it));
            let (distance, both) = (f.bin(SUB, I64, b, a), f.bin(ADD, I64, size_of_a, size_of_b));
            let to_end = f.bin(ADD, I64, distance, size_of_b);
            let (to_last, both) = (f.plus(to_end, -1), f.plus(both, -1));
            let are_apart = f.cmp(C_AE, to_last, both);
            self.conditions.push(are_apart);
        }
        Some(())
    }
    fn start_and_size(&mut self, f: &mut Func, Extent { base, step }: Extent) -> (V, V) {
        let (mut lo, mut hi) = (i64::MAX, i64::MIN);
        for it in self.accesses.iter().filter(|it| it.at.step == step) {
            let (from, offset) = f.parts_of_address(it.at.start);
            if from == base {
                (lo, hi) = (lo.min(offset), hi.max(offset + it.size));
            }
        }
        let start = f.plus(base, lo);
        if step == 0 {
            return (start, f.int(I64, hi - lo));
        }
        // The next turn reads before it makes up for the stores that have been left out.
        let last = self.last_turn(f);
        let last = f.plus(last, !self.may_finish as i64);
        let way = f.with_constant(MUL, last, step.abs());
        let size = f.plus(way, hi - lo);
        (
            if step < 0 {
                f.bin(SUB, I64, start, way)
            } else {
                start
            },
            size,
        )
    }
}
