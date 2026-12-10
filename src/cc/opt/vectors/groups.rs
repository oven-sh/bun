//! Accesses that do not simply follow each other from turn to turn.
use super::*;
use bun_sort::SortByNumber;

/// For each byte of 16: the number of a source and the byte in it. None for a zero.
type Picks = [Option<(u32, u32)>; 16];

impl Stage<'_, '_> {
    /// The lanes come in the order of the addresses, or the other way round.
    fn is_reversed(&self, step: i64) -> bool {
        (step < 0) != self.plan.goes_down
    }
    fn is_dense(&self, group: u32) -> bool {
        let it = &self.plan.groups[group as usize];
        it.bytes as i64 == it.at.step.abs()
    }
    /// So many bytes at this distance from the lowest that the group takes up in these turns, without the gaps.
    fn read_from_group(&mut self, group: u32, offset: u32, bytes: u32) -> V {
        if let Some(known) = self.read.iter().find(|it| it.0 == [group, offset, bytes]) {
            return known.1;
        }
        let it = &self.plan.groups[group as usize];
        let (at, place) = (it.at, self.plan.accesses[it.members[0] as usize].place);
        let in_turn = it.bytes;
        let v = if bytes > in_turn && in_turn as i64 != at.step.abs() {
            let [low, high] =
                [0, bytes / 2].map(|it| self.read_from_group(group, offset + it, bytes / 2));
            self.r().join(low, high, bytes / 2)
        } else {
            let (first, mt) = (self.address(at), Self::type_in_memory(bytes));
            let offset = (offset / in_turn) as i64 * at.step.abs() + (offset % in_turn) as i64;
            let address = self.m.f.plus(first, self.to_lowest(at.step) + offset);
            self.pin(
                place,
                Inst::new(LOAD, vt_of(mt), mt, address, 0, 0).with(STAYS),
            )
        };
        self.read.push(([group, offset, bytes], v));
        v
    }
    /// With 16 bytes for each half of the register.
    fn read_halves(&mut self, group: u32, offsets: &[u32]) -> V {
        match *offsets {
            [low, high] if high == low + 16 => self.read_from_group(group, low, 32),
            [low, high] => {
                let (low, high) = (
                    self.read_from_group(group, low, 16),
                    self.read_from_group(group, high, 16),
                );
                let (cost, both) = (self.m.cost, self.r().join(low, high, 16));
                self.m.cost = cost;
                both
            }
            _ => self.read_from_group(group, offsets[0], 16),
        }
    }
    /// Each half of the result comes from the same half of the sources.
    fn picked(&mut self, sources: &[V], halves: &[Picks], needs_zeros: bool) -> V {
        let (ty, mut all) = (self.m.f.ty(sources[0]), 0);
        let is_used = |i: u32| halves.iter().flatten().flatten().any(|it| it.0 == i);
        let used: Vec<u32> = (0..sources.len() as u32)
            .filter(|&it| is_used(it))
            .collect();
        if !needs_zeros && used.len() <= 2 {
            let size = size_of(ty);
            let byte = |half: u32, it: (u32, u32)| {
                ((it.0 != used[0]) as u32 * size + half * 16 + it.1) as i32
            };
            let order = (0..)
                .zip(halves)
                .flat_map(|(half, picks)| picks.map(|it| it.map_or(-1, |it| byte(half, it))));
            let (order, [a, b]) = (
                order.collect::<Vec<i32>>(),
                [used[0], used[used.len() - 1]].map(|it| sources[it as usize]),
            );
            match ty {
                V128 => return self.r().shuffle_16_bytes(&[a, b][..used.len()], &order),
                _ => {
                    return self
                        .r()
                        .shuffle_wide(a, b, used.len() == 1, &order)
                        .expect("stays in its half");
                }
            }
        }
        for i in used {
            let own = halves
                .iter()
                .flatten()
                .map(|it| it.filter(|it| it.0 == i).map_or(128, |it| it.1 as u8));
            let (indices, it) = (
                self.m.value_of_bytes(ty, &own.collect::<Vec<u8>>()),
                sources[i as usize],
            );
            all = match (self.is_arm64(), all) {
                (false, 0) => self.r().sse("pshufb", false, it, indices),
                (false, _) => {
                    let more = self.r().sse("pshufb", false, it, indices);
                    self.r().bitwise("or", all, more)
                }
                (_, 0) => (self.m).insn(V128, "=rr tbl %0.16b,{%1.16b},%2.16b", &[it, indices]),
                _ => (self.m).insn(V128, "=tRR tbx %0.16b,{%2.16b},%3.16b", &[all, it, indices]),
            };
        }
        all
    }
    /// The same for all halves. If no two bytes come from the same place in their sources, these can be mixed first.
    fn picked_alike(&mut self, sources: &[V], picks: &Picks) -> V {
        let halves = vec![*picks; size_of(self.m.f.ty(sources[0])) as usize / 16];
        let mut owner = [None; 16];
        let is_apart = picks
            .iter()
            .flatten()
            .all(|&(source, byte)| *owner[byte as usize].get_or_insert(source) == source);
        let has_words = owner.as_chunks().0.iter().all(|&[a, b]| a == b);
        if sources.len() < 3 || !is_apart || !has_words || self.is_arm64() {
            return self.picked(sources, &halves, false);
        }
        let mut mixed = sources[0];
        for i in 1..sources.len() as u32 {
            if !owner.contains(&Some(i)) {
                continue;
            }
            let keeps: Picks = core::array::from_fn(|at| {
                owner[at]
                    .filter(|&it| it <= i)
                    .map(|it| ((it == i) as u32, at as u32))
            });
            mixed = self.picked(
                &[mixed, sources[i as usize]],
                &vec![keeps; halves.len()],
                false,
            );
        }
        let moves = picks.map(|it| it.map(|it| (0, it.1)));
        self.picked(&[mixed], &vec![moves; halves.len()], false)
    }
    /// Every second element of two registers, from the first or the second on.
    fn every_other(&mut self, pair: [V; 2], size: u32, first: u32) -> V {
        let picks = core::array::from_fn(|at| {
            let byte = (at as u32 / size * 2 + first) * size + at as u32 % size;
            Some((byte / 16, byte % 16))
        });
        self.picked_alike(&pair, &picks)
    }
    /// The registers `v0` to `v31` from which on several in a row are taken.
    fn next_registers(&mut self) -> u32 {
        self.rows += 1;
        [24, 20, 16, 4, 0][self.rows as usize % 5]
    }
    fn list_of_registers(first: u32, count: u32, letter: char, lanes: &str) -> [String; 2] {
        let letters = (first..first + count).map(|it| format!("{letter}{it:02}"));
        let names = (first..first + count).map(|it| format!("v{it}.{lanes}"));
        [letters.collect(), names.collect::<Vec<String>>().join(",")]
    }
    /// With an instruction that sorts the elements.
    fn read_structures(&mut self, group: u32, part: u32, member: u32, own: u32) -> V {
        let bytes = self.bytes_in_part(own);
        let key = |member: u32| [group, part, member << 8 | own | 128];
        if let Some(known) = self.read.iter().find(|it| it.0 == key(member)) {
            return known.1;
        }
        let it = &self.plan.groups[group as usize];
        let (at, place) = (it.at, self.plan.accesses[it.members[0] as usize].place);
        let (first, count, registers) = (
            self.address(at),
            at.step.unsigned_abs() as u32 / own,
            self.next_registers(),
        );
        let address = self.m.f.plus(
            first,
            self.to_lowest(at.step) + (part * bytes * count) as i64,
        );
        let [letters, names] = Self::list_of_registers(
            registers,
            count,
            'F',
            lanes(Self::type_in_memory(bytes), own),
        );
        let all = self.m.with_effects(
            &format!("{letters}m ld{count} {{{names}}},%1"),
            &[address],
            count,
        );
        let all = self.pin(place, all);
        self.m.cost += count;
        for i in 0..count {
            let v = self.pin(place, Inst::new(PART, V128, 0, all, i, 0));
            self.m.cost -= 1;
            self.read.push((key(i), v));
        }
        self.read[self.read.len() - (count - member) as usize].1
    }
    /// Elements of `own` bytes at this offset in the group, in the order of the addresses, in lanes of their own size.
    fn sorted_out(&mut self, group: u32, offset: u32, own: u32) -> Option<Parts> {
        let step = self.plan.groups[group as usize].bytes;
        let (factor, member, bytes) = (step / own, offset / own, self.bytes_in_part(own));
        if !step.is_multiple_of(own) || !offset.is_multiple_of(own) {
            return None;
        } else if self.is_arm64()
            && self.is_dense(group)
            && (2..=4).contains(&factor)
            && bytes >= 8
            && (own < 8 || bytes == 16)
        {
            return Some(
                (0..self.count_of_parts(own))
                    .map(|part| self.read_structures(group, part, member, own))
                    .collect(),
            );
        } else if factor.is_power_of_two()
            && bytes >= 8
            && (factor >= 8 || (factor == 4 && own < 4 && bytes == 8))
        {
            return Some(self.transposed_out(group, factor, member, own));
        } else if own < 4 || bytes < 16 || factor > 4 {
            return None;
        }
        let parts = 0..self.count_of_parts(own);
        let part = |part: u32| {
            let chunk = |i: u32| {
                let offsets: Vec<u32> = (0..bytes / 16)
                    .map(|half| (part * bytes + half * 16) * factor + i * 16)
                    .collect();
                self.read_halves(group, &offsets)
            };
            let mut all: Parts = (0..factor).map(chunk).collect();
            if factor == 3 {
                let picks = core::array::from_fn(|at| {
                    let byte = at as u32 / own * step + offset + at as u32 % own;
                    Some((byte / 16, byte % 16))
                });
                return self.picked_alike(&all, &picks);
            }
            let mut rest = member;
            while all.len() > 1 {
                all = (all.as_chunks().0.iter())
                    .map(|&pair| self.every_other(pair, own, rest & 1))
                    .collect();
                rest >>= 1;
            }
            all[0]
        };
        Some(parts.map(part).collect())
    }
    /// One of the registers, after the elements of the first and the second half of them have been taken by turns so many times.
    fn shuffled(&mut self, all: &[V], size: u32, times: u32, number: usize) -> V {
        if times == 0 {
            return all[number];
        }
        let pair = [number / 2, (number + all.len()) / 2]
            .map(|it| self.shuffled(all, size, times - 1, it));
        self.by_turns(pair, size, number as u32 & 1)
    }
    fn transposed_out(&mut self, group: u32, factor: u32, member: u32, own: u32) -> Parts {
        let (bytes, parts) = (self.bytes_in_part(own), 0..self.count_of_parts(own));
        let in_half = bytes.min(16);
        let part = |part: u32| {
            let chunk = |i: u32| {
                let offsets: Vec<u32> = (0..bytes.div_ceil(16))
                    .map(|half| (part * bytes + half * 16) * factor + i * 16)
                    .collect();
                self.read_halves(group, &offsets)
            };
            let all: Parts = (0..factor * in_half / 16).map(chunk).collect();
            let at = member * in_half;
            let it = self.shuffled(&all, own, (in_half / own).ilog2(), at as usize / 16);
            match at % 16 {
                0 => it,
                _ => self.picked_alike(
                    &[it],
                    &core::array::from_fn(|i| (i < 8).then_some((0, i as u32 + 8))),
                ),
            }
        };
        parts.map(part).collect()
    }
    /// Right into lanes of this size. Their other bytes are zero.
    fn picked_out(
        &mut self,
        group: u32,
        offset: u32,
        own: u32,
        size: u32,
        in_lane: u32,
    ) -> Option<Parts> {
        let Group {
            at, bytes: step, ..
        } = self.plan.groups[group as usize];
        let is_reversed = self.is_reversed(at.step);
        let (all, bytes) = (self.lanes * step, self.bytes_in_part(size));
        let (count, halves) = (bytes.min(16) / size, bytes.div_ceil(16));
        let chunks = (count * step).div_ceil(16);
        if chunks >= count || chunks > 4 || (all < 16 && !all.is_power_of_two()) {
            return None;
        }
        let parts = 0..self.count_of_parts(size);
        let part = |part: u32| {
            let first_lane = |half: u32| (part * halves + half) * count;
            let start = |half: u32| {
                step * if is_reversed {
                    self.lanes - count - first_lane(half)
                } else {
                    first_lane(half)
                }
            };
            let starts: Vec<u32> = (0..halves).map(start).collect();
            let place_of = |half: u32, chunk: u32| {
                (starts[half as usize] + chunk * 16).min(all.saturating_sub(16))
            };
            let picks = |half: u32| -> Picks {
                core::array::from_fn(|at| {
                    let (lane, byte) = (at as u32 / size, (at as u32 % size).checked_sub(in_lane)?);
                    let nth = if is_reversed {
                        count.checked_sub(lane + 1)?
                    } else {
                        lane
                    };
                    let from = nth * step + offset + byte;
                    let chunk = from / 16;
                    (lane < count && byte < own)
                        .then(|| (chunk, starts[half as usize] + from - place_of(half, chunk)))
                })
            };
            let picks: Vec<Picks> = (0..halves).map(picks).collect();
            let chunk = |i: u32| match all < 16 {
                true => {
                    let few = self.read_from_group(group, 0, all);
                    let few = self.m.same_bits(few, V128);
                    if halves == 2 {
                        self.r().join(few, few, 16)
                    } else {
                        few
                    }
                }
                false => self.read_halves(
                    group,
                    &(0..halves)
                        .map(|half| place_of(half, i))
                        .collect::<Vec<u32>>(),
                ),
            };
            let (first, last) = (offset / 16, ((count - 1) * step + offset + own - 1) / 16);
            let mut sources = vec![0; first as usize];
            sources.extend((first..=last).map(chunk));
            sources[0] = sources[first as usize];
            self.picked(&sources, &picks, own < size)
        };
        Some(parts.map(part).collect())
    }
    /// From lanes that hold all that a turn has of the group.
    fn shifted_out(
        &mut self,
        group: u32,
        offset: u32,
        own: u32,
        size: u32,
        is_unsigned: bool,
    ) -> Option<Parts> {
        let step = self.plan.groups[group as usize].bytes;
        let bytes = self.bytes_in_part(step);
        if !matches!(step, 2 | 4) || self.is_arm64() || bytes < 4 || size > step {
            return None;
        }
        let (ty, parts) = (self.type_for(step), 0..self.count_of_parts(step));
        let part = |i: u32| {
            let v = self.read_from_group(group, i * bytes, bytes);
            self.m.same_bits(v, ty)
        };
        let mut all: Parts = parts.map(part).collect();
        let above = (step - offset - own) as i64 * 8;
        let is_unsigned = is_unsigned || size == own;
        if !is_unsigned {
            all = self.shifted(SHL, whole(step, true), &all, above)?;
            all = self.shifted(SHR, whole(step, false), &all, (step - own) as i64 * 8)?;
        } else {
            all = self.shifted(SHR, whole(step, true), &all, offset as i64 * 8)?;
            if above != 0 {
                let mask = self.filled_with((1 << (own * 8)) - 1, step);
                all = self.computed_by(AND, whole(step, true), &all, &mask)?;
            }
        }
        self.resized(all, step, size, known_of_type(whole(own, is_unsigned).mt))
    }
    fn in_order_of_lanes(&mut self, parts: Parts, step: i64, size: u32) -> Option<Parts> {
        match self.is_reversed(step) {
            true => parts
                .into_iter()
                .rev()
                .map(|it| self.reversed(it, size))
                .collect(),
            false => Some(parts),
        }
    }
    pub(super) fn member_of_group(
        &mut self,
        it: Access,
        group: u32,
        size: u32,
        is_unsigned: bool,
    ) -> Option<Parts> {
        let (f, at, own) = (
            &*self.m.f,
            self.plan.groups[group as usize].at,
            it.size as u32,
        );
        let offset =
            (f.parts_of_address(it.at.start).1 - self.plan.groups[group as usize].offset) as u32;
        let grown = |s: &mut Self, parts: Parts| s.extended(parts, own, size, is_unsigned);
        if let Some(parts) = self.sorted_out(group, offset, own) {
            let parts = self.in_order_of_lanes(parts, at.step, own)?;
            return grown(self, parts);
        }
        let takes_one_step = size >= self.plan.groups[group as usize].bytes
            && is_unsigned
            && offset != 0
            && offset + own != size;
        if !takes_one_step
            && let Some(parts) = self.shifted_out(group, offset, own, size, is_unsigned)
        {
            return self.in_order_of_lanes(parts, at.step, size);
        } else if (is_unsigned || own == size)
            && let Some(parts) = self.picked_out(group, offset, own, size, 0)
        {
            return Some(parts);
        } else if size < 8
            && let Some(parts) = self.picked_out(group, offset, own, size, size - own)
        {
            return self.shifted(SHR, whole(size, false), &parts, (size - own) as i64 * 8);
        } else if let Some(parts) = self.picked_out(group, offset, own, own, 0) {
            return grown(self, parts);
        }
        let parts = self.read_one_by_one(it.v, own)?;
        grown(self, parts)
    }

    /// If the phi with this number has that value.
    fn scalar_with(
        &mut self,
        v: V,
        lane: u32,
        (number, so_far): (usize, V),
        patience: &mut u32,
    ) -> Option<V> {
        let (f, mut d) = (&*self.m.f, *self.m.f.at(v));
        *patience = patience.checked_sub(1)?;
        if v == self.plan.carried[number].phi {
            return Some(so_far);
        } else if self.plan.phis_in(f, v) >> number & 1 == 0 {
            return self.scalar(v, lane, (d.op == LOAD) as u32);
        } else if !d.floats() || matches!(d.op, INSN | LOAD) || self.plan.divisions.contains(&v) {
            return None;
        }
        for it in [&mut d.a, &mut d.b, &mut d.c]
            .into_iter()
            .take(f.at(v).arity() as usize)
        {
            *it = self.scalar_with(*it, lane, (number, so_far), patience)?;
        }
        self.m.cost += 1;
        Some(self.m.f.remake(d))
    }
    pub(super) fn go_through_lanes(&mut self, number: usize, first: V) -> Option<V> {
        let (phi, next) = (self.phi(first), self.plan.carried[number].next);
        let mut lanes: Vec<u32> = (0..self.lanes).collect();
        lanes.sort_by_number(|&it| self.turn_of(it));
        let last = (lanes.into_iter()).try_fold(phi, |so_far, lane| {
            self.scalar_with(next, lane, (number, so_far), &mut 24)
        })?;
        self.m.f.set_incoming(phi, 1, last);
        Some(last)
    }
    /// The value in a single lane.
    fn scalar(&mut self, v: V, lane: u32, depth: u32) -> Option<V> {
        let d = *self.m.f.at(v);
        if !self.plan.varies(self.m.f, v) {
            return Some(v);
        } else if let Some(known) = self.scalars.iter().find(|it| it.0 == [v, lane]) {
            return Some(known.1);
        }
        let access = self.plan.accesses.iter().find(|it| it.v == v).copied();
        let value = if let Some(it) = self.plan.steps(self.m.f, v, Faith::None) {
            let first = self.in_first_turn(it);
            self.m
                .f
                .plus(first, self.turn_of(lane).wrapping_mul(it.step))
        } else if d.op == LOAD
            && (depth != 0 || access.is_some_and(|it| it.manner != Manner::InARow))
        {
            let a = match access {
                Some(it) if let Some(row) = self.row_for_member(v) => {
                    let first = self.address(row);
                    self.m.f.plus(first, lane as i64 * it.size)
                }
                Some(it) if it.manner != Manner::LookedUp => {
                    let first = self.address(it.at);
                    self.m.f.plus(first, self.turn_of(lane) * it.at.step)
                }
                Some(_) => {
                    let address = self.plan.looked_up.iter().find(|it| it.0 == v)?.1;
                    self.scalar(address, lane, 4)?
                }
                None => self.scalar(d.a, lane, 4)?,
            };
            self.pin(
                access.map_or(0, |it| it.place),
                Inst {
                    a,
                    fl: d.fl & UNCHANGING | STAYS,
                    ..d
                },
            )
        } else if depth != 0
            && d.floats()
            && matches!(d.op, ADD | SHL | ZEXT | SEXT)
            && (d.op != ADD
                || !self.plan.varies(self.m.f, d.a)
                || d.ty == I64
                || self.m.f.at(d.b).op == CONST)
        {
            let a = self.scalar(d.a, lane, depth - 1)?;
            let b = if d.arity() == 2 {
                self.scalar(d.b, lane, depth - 1)?
            } else {
                0
            };
            self.m.cost += (d.op == SEXT || d.ty == I32) as u32;
            self.m.f.remake(Inst { a, b, ..d })
        } else {
            let range = self.range_of(v);
            let size = if d.ty > I64 {
                size_of(d.ty)
            } else {
                range
                    .least_size()
                    .max(self.natural_size(v))
                    .min(size_of(d.ty))
            };
            let parts = self.lanes_of(v, size)?;
            self.lane_of(&parts, lane, size, d.ty, range)
        };
        self.scalars.push(([v, lane], value));
        Some(value)
    }
    /// As a value of this type, which lies in this range.
    pub(super) fn lane_of(&mut self, parts: &[V], lane: u32, size: u32, ty: u8, range: Known) -> V {
        let (count, is_unsigned) = (self.bytes_in_part(size) / size, range.fits(size, true));
        let mt = if ty > I64 {
            ty
        } else {
            whole(size, is_unsigned).mt
        };
        let v = self
            .r()
            .lane(parts[(lane / count) as usize], mt, lane % count);
        self.m
            .charge(v, (lane.is_multiple_of(count) && ty <= I64) as u32);
        match ty == I64 && size < 8 {
            true => self
                .m
                .f
                .un(if is_unsigned { ZEXT } else { SEXT }, I64, 0, v),
            false => v,
        }
    }
    pub(super) fn read_one_by_one(&mut self, v: V, own: u32) -> Option<Parts> {
        let (bytes, ty) = (self.bytes_in_part(own), self.m.f.ty(v));
        let count = bytes.min(16) / own;
        let units = 0..self.lanes / count;
        let mt = if ty > I64 { ty } else { whole(own, true).mt };
        let unit = |unit: u32| {
            let first = self.scalar(v, unit * count, 1)?;
            let mut all = match mt {
                I32 | I64 => self.r().with_zeros(V128, mt, first),
                _ => self.m.same_bits(first, V128),
            };
            for i in 1..count {
                let next = self.scalar(v, unit * count + i, 1)?;
                all = self.r().with_lane(all, mt, i, next);
            }
            Some(all)
        };
        let units = units.map(unit).collect::<Option<Parts>>()?;
        Some(match bytes > 16 {
            true => (units.as_chunks().0.iter())
                .map(|&[low, high]| self.r().join(low, high, 16))
                .collect(),
            false => units,
        })
    }
    pub(super) fn write_one_by_one(&mut self, it: Access) -> Option<()> {
        let size = size_of(self.m.f.at(it.v).x);
        let (parts, count) = (
            self.lanes_of(it.value, size)?,
            self.bytes_in_part(size) / size,
        );
        let looked_up = self
            .plan
            .looked_up
            .iter()
            .find(|other| other.0 == it.v)
            .map(|it| it.1);
        let mt = if size < 4 {
            whole(size, true).mt
        } else {
            Self::type_in_memory(size)
        };
        for turn in 0..self.lanes {
            let lane = self.turn_of(turn) as u32;
            let address = match looked_up {
                Some(address) => self.scalar(address, lane, 4)?,
                None => {
                    let first = self.address(it.at);
                    self.m.f.plus(first, turn as i64 * it.at.step)
                }
            };
            let part = parts[(lane / count) as usize];
            let (half, within) = (lane % count * size / 16, lane % count % (16 / size));
            let part = self.r().lane(part, V128, half);
            if self.is_arm64() || (within == 0 && size >= 4) {
                let value = self.r().lane(part, mt, within);
                self.pin(it.place, Inst::new(STORE, VOID, mt, address, value, 0));
            } else {
                let text = match size {
                    8 => "_Mr ~movhps %2,%1".into(),
                    _ => format!("_Mr ~pextr{} ${within},%2,%1", letter_for(size)),
                };
                let store = self.m.with_effects(&text, &[address, part], 0);
                self.pin(it.place, store);
                self.m.cost += (size < 8) as u32;
            }
        }
        Some(())
    }

    /// The elements of two registers by turns, from the lower or the upper halves.
    pub(super) fn by_turns(&mut self, pair: [V; 2], size: u32, half: u32) -> V {
        let picks = core::array::from_fn(|at| {
            let (element, byte) = (at as u32 / size, at as u32 % size);
            Some((element & 1, half * 8 + element / 2 * size + byte))
        });
        self.picked_alike(&pair, &picks)
    }
    /// What goes to each 16 bytes of the memory that belongs to the lanes in each half of the registers.
    fn interleaved(&mut self, members: &[V], size: u32, bytes: u32) -> Parts {
        let count = members.len() as u32;
        if count.is_power_of_two() {
            let (mut all, mut size, mut bytes) = (
                members.iter().map(|&it| vec![it]).collect::<Vec<Parts>>(),
                size,
                bytes,
            );
            while all.len() > 1 {
                let both = |[a, b]: &[Parts; 2]| {
                    if size >= 16 {
                        let pairs = a
                            .chunks(size as usize / 16)
                            .zip(b.chunks(size as usize / 16));
                        return pairs.flat_map(|(x, y)| [x, y].concat()).collect();
                    }
                    let pairs = a.iter().zip(b).map(|(&x, &y)| [x, y]);
                    let halves = pairs
                        .flat_map(|it| (0..1 + (bytes >= 16) as u32).map(move |half| (it, half)));
                    halves
                        .map(|(it, half)| self.by_turns(it, size, half))
                        .collect()
                };
                all = all.as_chunks().0.iter().map(both).collect();
                (size, bytes) = (size * 2, (bytes * 2).min(16));
            }
            return all.swap_remove(0);
        }
        let from = |byte: u32| {
            (
                byte / size % count,
                byte / size / count * size + byte % size,
            )
        };
        let halves = size_of(self.m.f.ty(members[0])) as usize / 16;
        if size >= 2 && count % 2 == 1 && bytes >= 16 && !self.is_arm64() {
            // No two elements of a member go to the same place in their registers.
            let moved = |member: u32| {
                let chunk_for = |at: u32| {
                    (0..count)
                        .map(|chunk| from(chunk * 16 + at))
                        .find(|it| it.0 == member)
                };
                let picks: Picks =
                    core::array::from_fn(|at| chunk_for(at as u32).map(|it| (0, it.1)));
                self.picked(&[members[member as usize]], &vec![picks; halves], false)
            };
            let moved: Parts = (0..count).map(moved).collect();
            let chunk = |chunk: u32| {
                self.picked_alike(
                    &moved,
                    &core::array::from_fn(|at| Some((from(chunk * 16 + at as u32).0, at as u32))),
                )
            };
            return (0..count).map(chunk).collect();
        }
        let all = bytes.min(16) * count;
        let chunk = |chunk: u32| {
            let picks: Picks = core::array::from_fn(|at| {
                Some(chunk * 16 + at as u32)
                    .filter(|&it| it < all)
                    .map(from)
            });
            self.picked(members, &vec![picks; halves], false)
        };
        (0..all.div_ceil(16)).map(chunk).collect()
    }
    pub(super) fn write_group(&mut self, group: u32) -> Option<()> {
        let it = &self.plan.groups[group as usize];
        let (at, members): (Affine, Vec<Access>) = (
            it.at,
            it.members
                .iter()
                .map(|&it| self.plan.accesses[it as usize])
                .collect(),
        );
        let (size, count, place) = (
            members[0].size as u32,
            members.len() as u32,
            members[0].place,
        );
        if members.iter().any(|it| it.size != size as i64) {
            return members
                .into_iter()
                .try_for_each(|it| self.write_one_by_one(it));
        }
        let value = |it: &Access| {
            let parts = self.lanes_of(it.value, size)?;
            self.in_order_of_lanes(parts, at.step, size)
        };
        let values = members.iter().map(value).collect::<Option<Vec<Parts>>>()?;
        let (first, bytes) = (self.address(at), self.bytes_in_part(size));
        let lowest = self.m.f.plus(first, self.to_lowest(at.step));
        for part in 0..self.count_of_parts(size) {
            let (all, start): (Parts, u32) = (
                values.iter().map(|it| it[part as usize]).collect(),
                part * bytes * count,
            );
            if !self.is_dense(group) {
                let (chunks, in_turn) = (self.interleaved(&all, size, bytes), size * count);
                for turn in 0..bytes / size {
                    let (half, byte) = (turn * size / 16, turn * size % 16 * count);
                    let (mt, chunk) = (
                        Self::type_in_memory(in_turn),
                        self.r().lane(chunks[byte as usize / 16], V128, half),
                    );
                    let value = self.r().lane(chunk, mt, byte % 16 / in_turn);
                    let address =
                        (self.m.f).plus(lowest, (start / in_turn + turn) as i64 * at.step.abs());
                    self.pin(place, Inst::new(STORE, VOID, mt, address, value, 0));
                }
                continue;
            } else if self.is_arm64() && count <= 4 && bytes >= 8 && (size < 8 || bytes == 16) {
                let registers = self.next_registers();
                let [letters, names] = Self::list_of_registers(
                    registers,
                    count,
                    'G',
                    lanes(Self::type_in_memory(bytes), size),
                );
                let operands = [&[self.m.f.plus(lowest, start as i64)], &all[..]].concat();
                let store = self.m.with_effects(
                    &format!("_M{letters} st{count} {{{names}}},%1"),
                    &operands,
                    0,
                );
                self.pin(place, store);
                self.m.cost += count;
                continue;
            }
            let chunks = self.interleaved(&all, size, bytes);
            if bytes > 16 {
                let halves: Vec<(V, i32)> = (0..2)
                    .flat_map(|half| chunks.iter().map(move |&it| (it, half)))
                    .collect();
                for (&[(a, low), (b, high)], i) in halves.as_chunks().0.iter().zip(0..) {
                    let order: Vec<i32> = (0..32)
                        .map(|at| {
                            if at < 16 {
                                low * 16 + at
                            } else {
                                16 + high * 16 + at
                            }
                        })
                        .collect();
                    let (both, address) = (
                        self.r().shuffle_wide(a, b, false, &order)?,
                        self.m.f.plus(lowest, (start + i * 32) as i64),
                    );
                    self.pin(place, Inst::new(STORE, VOID, V256, address, both, 0));
                }
                continue;
            }
            let (mut at, end) = (0, bytes * count);
            while at < end {
                let piece = 1 << (end - at).min(16).ilog2();
                let mt = Self::type_in_memory(piece);
                let value = self.r().lane(chunks[at as usize / 16], mt, at % 16 / piece);
                let address = self.m.f.plus(lowest, (start + at) as i64);
                self.pin(place, Inst::new(STORE, VOID, mt, address, value, 0));
                at += piece;
            }
        }
        Some(())
    }
}
