//! A loop that takes a certain number of turns at once.
use super::*;

/// How far the loop has got.
#[derive(Clone)]
pub(super) struct Progress {
    pub(super) turns: V,
    /// By the number among `carried`: the parts of a total in a register of 128 bits.
    pub(super) values: Vec<V>,
}

pub(super) struct Stage<'a, 'b> {
    pub(super) plan: &'a mut Plan<'b>,
    pub(super) m: Maker<'a>,
    /// In a register.
    pub(super) bytes: u32,
    pub(super) lanes: u32,
    /// The size of the largest lanes.
    pub(super) widest: u32,
    /// By value and size.
    pub(super) made: Vec<([u32; 2], Parts)>,
    pub(super) natural: Vec<(V, u32)>,
    body: B,
    first_turn: V,
    /// The number of the turn, or its negative.
    index: V,
    pointers: Vec<Pointer>,
    /// By the group, the offset and the size.
    pub(super) read: Vec<([u32; 3], V)>,
    /// By the value and the lane.
    pub(super) scalars: Vec<([u32; 2], V)>,
    /// How often registers in a row have been asked for.
    pub(super) rows: u32,
    /// What the phis have at first, as in `Progress`.
    firsts: Vec<V>,
    /// By the place in the body: what reads, and what writes.
    pinned: Vec<Vec<V>>,
    partial: Vec<InSomeLanes>,
    /// For bundles: loads, each behind the one ahead of which it goes, and phis, behind what stands for their lanes.
    pub(super) inserted: Vec<[V; 2]>,
    pub(super) new_phis: Vec<(V, Parts)>,
    pub(super) filled_phis: usize,
    /// By what stands for them, in order.
    pub(super) weights_of_bundles: Vec<(V, u32)>,
}

/// A store for which there is no instruction.
struct InSomeLanes {
    place: u32,
    /// Of a lane, and of a part.
    size: u32,
    bytes: u32,
    /// For all parts together, if there are several.
    any: V,
    parts: Vec<Partial>,
}

struct Partial {
    address: V,
    value: V,
    bits: V,
}

#[derive(Copy, Clone)]
struct Pointer {
    at: Affine,
    /// By which it is ahead.
    offset: i64,
    phi: V,
}

/// What has been built, and is yet to be linked.
pub(super) struct Built {
    pub(super) entry: B,
    pub(super) exit: B,
    pub(super) progress: Progress,
    pub(super) cost: u32,
    pub(super) registers: u32,
    /// From one turn to the next.
    pub(super) kept: u32,
    pub(super) widest: u32,
    /// Some lanes are read or written one by one.
    pub(super) has_singles: bool,
}

impl<'a, 'b> Stage<'a, 'b> {
    pub(super) fn phi(&mut self, first: V) -> V {
        let f = &mut *self.m.f;
        let phi = f.phi_of(self.body, f.ty(first), &[first, 0]);
        f.rank[phi] = self.plan.rank;
        phi
    }
    fn phi_that_steps(&mut self, first: V, by: i64) -> V {
        let phi = self.phi(first);
        let next = self.m.f.plus(phi, by);
        self.m.f.set_incoming(phi, 1, next);
        phi
    }
    pub(super) fn pin(&mut self, place: u32, d: Inst) -> V {
        let f = &mut *self.m.f;
        let v = f.push(d, self.body);
        (f.rank[v], f.known[v]) = (self.plan.rank, f.known_of(&d));
        let writes = d.op == STORE || (d.op == INSN && d.x as u32 & P_WRITES != 0);
        self.pinned[place as usize * 2 + writes as usize].push(v);
        self.m.cost += 1;
        v
    }
    /// In the first of the turns that are taken together.
    pub(super) fn address(&mut self, at: Affine) -> V {
        let f = &mut *self.m.f;
        let scale = if self.plan.goes_down {
            -at.step
        } else {
            at.step
        };
        if !f.is_arm64() && matches!(scale, 1 | 2 | 4 | 8) {
            let distance = f.with_constant(MUL, self.index, scale);
            return f.bin_with(ADD, I64, POINTS, at.start, distance);
        }
        let (start, offset) = match f.pointer_and_distance(f.at(at.start)) {
            Some(_) => f.parts_of_address(at.start),
            None => (at.start, 0),
        };
        let (at, is_arm64) = (Affine { start, ..at }, f.is_arm64());
        let is_near = |it: &&Pointer| match offset.wrapping_sub(it.offset) {
            _ if it.at != at => false,
            distance @ -960..960 => !is_arm64 || distance % 16 == 0 || distance.abs() < 192,
            _ => !is_arm64,
        };
        let known = self.pointers.iter().find(is_near).copied();
        let it = known.unwrap_or_else(|| {
            // It points to the lowest address.
            let (first, offset) = (at.at(self.m.f, self.first_turn), is_arm64 as i64 * offset);
            let first = (self.m.f).plus(first, offset.wrapping_add(self.to_lowest(at.step)));
            let phi = self.phi_that_steps(first, at.step * self.lanes as i64);
            self.pointers.push(Pointer { at, offset, phi });
            self.m.cost += !is_arm64 as u32;
            Pointer { at, offset, phi }
        });
        let distance = (offset.wrapping_sub(it.offset)).wrapping_sub(self.to_lowest(at.step));
        let distance = self.m.f.int(I64, distance);
        self.m.f.bin_with(ADD, I64, POINTS, it.phi, distance)
    }
    /// Among those that are taken together.
    pub(super) fn turn_of(&self, lane: u32) -> i64 {
        (if self.plan.goes_down {
            self.lanes - 1 - lane
        } else {
            lane
        }) as i64
    }
    pub(super) fn in_first_turn(&mut self, it: Affine) -> V {
        if self.m.f.ty(it.start) == I64 {
            return self.address(it);
        }
        let start = self.m.f.un(ZEXT, I64, 0, it.start);
        let wide = self.address(Affine { start, ..it });
        self.m.f.un(TRUNC, I32, 0, wide)
    }
    pub(super) fn to_lowest(&self, step: i64) -> i64 {
        step.min(0) * (self.lanes as i64 - 1)
    }
    /// Those of the pieces, each of so many bytes, and whether their lanes are in reverse order.
    fn addresses(&mut self, at: Affine, in_lane: u32, bytes: u32) -> (Vec<V>, bool) {
        let (first, all) = (self.address(at), (in_lane * self.lanes) as i64);
        let (is_reversed, lowest) = (
            (at.step < 0) != self.plan.goes_down,
            self.to_lowest(at.step),
        );
        let offsets = (0..all).step_by(bytes as usize);
        let offsets = offsets.map(|it| {
            if is_reversed {
                all - bytes as i64 - it
            } else {
                it
            }
        });
        (
            offsets
                .map(|it| self.m.f.plus(first, lowest + it))
                .collect(),
            is_reversed,
        )
    }
    /// Its share of what the turns that are taken together have of its group.
    pub(super) fn row_for_member(&mut self, v: V) -> Option<Affine> {
        let place = self.plan.place_in_group(self.m.f, v);
        let (group, number) = place.filter(|_| self.plan.has_members_alike)?;
        let (at, size) = (
            self.plan.groups[group as usize].at,
            size_of(self.m.f.at(v).x),
        );
        let start = (self.m.f).plus(at.start, number * (self.lanes * size) as i64);
        Some(Affine { start, ..at })
    }
    pub(super) fn type_in_memory(bytes: u32) -> u8 {
        [U8, U16, F32, F64, V128, V256][bytes.ilog2() as usize]
    }
    /// The lanes may be larger than what is read.
    pub(super) fn load(&mut self, v: V, size: u32, is_unsigned: bool) -> Option<Parts> {
        if !self.plan.bundles.is_empty() {
            return self.row(v, size, is_unsigned);
        }
        let d = *self.m.f.at(v);
        let (own, access) = (
            size_of(d.x),
            self.plan.accesses.iter().find(|it| it.v == v).copied(),
        );
        let in_a_row = match access {
            Some(it) if let Some(row) = self.row_for_member(v) => Some((row, it.place)),
            Some(
                it @ Access {
                    manner: Manner::InGroup(group),
                    ..
                },
            ) => return self.member_of_group(it, group, size, is_unsigned),
            Some(it) => (it.manner == Manner::InARow).then_some((it.at, it.place)),
            None => self
                .plan
                .steps(self.m.f, d.a, Faith::None)
                .filter(|it| it.step.abs() == own as i64)
                .map(|it| (it, 0)),
        };
        let Some((at, place)) = in_a_row else {
            let parts = self.read_one_by_one(v, own)?;
            return self.extended(parts, own, size, is_unsigned);
        };
        let bytes = self.bytes_in_part(size) / size * own;
        let (addresses, is_reversed) = self.addresses(at, own, bytes);
        let part = |address: V| {
            let mt = Self::type_in_memory(bytes);
            let part = self.pin(
                place,
                Inst::new(LOAD, vt_of(mt), mt, address, 0, 0).with(STAYS),
            );
            let part = self.in_lanes(part, own, size, is_unsigned, true)?;
            if is_reversed {
                self.reversed(part, size)
            } else {
                Some(part)
            }
        };
        addresses.into_iter().map(part).collect()
    }
    /// Elements of `own` bytes. `is_read`: they come right from memory.
    pub(super) fn in_lanes(
        &mut self,
        mut part: V,
        own: u32,
        size: u32,
        is_unsigned: bool,
        is_read: bool,
    ) -> Option<V> {
        let (read, ty) = (part, self.type_for(size));
        if self.m.f.at(part).x == U16 && is_read {
            part = self.m.same_bits(part, F32);
        }
        // What fills a register with larger lanes may read from memory itself.
        if own == size || self.bytes_in_part(size) < 16 || !is_read {
            part = self.m.same_bits(part, ty);
        } else {
            let (cost, ()) = (self.m.cost, self.m.charge(read, 1));
            self.m.cost = cost - (self.m.cost - cost);
        }
        match own == size {
            true => Some(part),
            false => {
                (self.r()).convert(whole(own, is_unsigned), whole(size, is_unsigned), ty, part)
            }
        }
    }
    fn store(&mut self, number: usize) -> Option<()> {
        let it @ Access {
            mut at,
            value,
            holds,
            place,
            manner,
            ..
        } = self.plan.accesses[number];
        match manner {
            Manner::Stays | Manner::Merged => return Some(()),
            Manner::OneByOne | Manner::LookedUp => return self.write_one_by_one(it),
            _ if let Some(row) = self.row_for_member(it.v) => at = row,
            Manner::InGroup(group)
                if self.plan.groups[group as usize].members[0] == number as u32 =>
            {
                return self.write_group(group);
            }
            Manner::InGroup(_) => return Some(()),
            _ => {}
        }
        let size = it.size as u32;
        let (parts, bytes) = (self.lanes_of(value, size)?, self.bytes_in_part(size));
        let masks = if holds == 0 {
            vec![0; parts.len()]
        } else {
            self.mask(holds, size)?
        };
        let (addresses, is_reversed) = self.addresses(at, size, bytes);
        let has_instruction =
            size >= 4 && bytes >= 16 && !self.is_arm64() && self.m.features & AVX != 0;
        let mut some = InSomeLanes {
            place,
            size,
            bytes,
            any: 0,
            parts: Vec::new(),
        };
        if manner == Manner::Masked && !has_instruction && masks.len() > 1 {
            let e = whole(size, true);
            let any = (masks[1..].iter())
                .try_fold(masks[0], |all, &it| self.r().compute(BAR, e, all, it))?;
            some.any = self.bits_of_mask(any, &some);
        }
        for (address, (mut part, mut mask)) in
            addresses.into_iter().zip(parts.into_iter().zip(masks))
        {
            if is_reversed {
                part = self.reversed(part, size)?;
            }
            if is_reversed && mask != 0 {
                mask = self.reversed(mask, size)?;
            }
            let mt = Self::type_in_memory(bytes);
            let value = self.m.same_bits(part, mt);
            if manner != Manner::Masked {
                self.pin(place, Inst::new(STORE, VOID, mt, address, value, 0));
            } else if has_instruction {
                let text = if size == 4 {
                    "_Mrr vmaskmovps %3,%2,%1"
                } else {
                    "_Mrr vmaskmovpd %3,%2,%1"
                };
                let store = self.m.with_effects(text, &[address, mask, part], 0);
                self.pin(place, store);
                self.m.cost += 3;
            } else {
                let bits = self.bits_of_mask(mask, &some);
                some.parts.push(Partial {
                    address,
                    value,
                    bits,
                });
                self.m.cost += 3 + bytes / size * 2;
            }
        }
        if !some.parts.is_empty() {
            self.partial.push(some);
        }
        Some(())
    }
    /// The logarithm of the number of bits that `bits_of_mask` has for a byte.
    fn bits_per_byte(&self, bytes: u32) -> u32 {
        match (self.is_arm64(), bytes) {
            (false, _) => 0,
            (_, 16) => 2,
            _ => 3,
        }
    }
    fn bits_of_all_lanes(&self, it: &InSomeLanes) -> i64 {
        let starts = (0..it.bytes).step_by(it.size as usize);
        starts.fold(0, |all, at| all | 1 << (at << self.bits_per_byte(it.bytes)))
    }
    /// One for each lane, where it begins.
    fn bits_of_mask(&mut self, mask: V, it: &InSomeLanes) -> V {
        let bits = match (self.is_arm64(), it.bytes) {
            (true, 16) => {
                let halves = self.m.insn(V128, "=r shrn %0.8b,%1.8h,#4", &[mask]);
                self.r().lane(halves, I64, 0)
            }
            (true, bytes) => self.r().lane(mask, whole(bytes, true).mt, 0),
            (_, 32) => self.m.insn(I32, "=r vpmovmskb %1,%k0", &[mask]),
            _ => self.m.insn(I32, "=r ~pmovmskb %1,%k0", &[mask]),
        };
        let all = self.bits_of_all_lanes(it);
        self.m.f.with_constant(AND, bits, all)
    }
    /// Behind what the block does. Returns the one that goes on.
    fn write_some_lanes(&mut self, it: &InSomeLanes, mut at: B) -> B {
        let (all, shift) = (self.bits_of_all_lanes(it), self.bits_per_byte(it.bytes));
        let (f, rank) = (&mut *self.m.f, self.plan.rank);
        if self.plan.dump == NONE {
            self.plan.dump = f.new_slot(0, 16, 0);
        }
        let room = &mut f.slots[self.plan.dump as usize].size;
        *room = it.bytes.max(*room);
        let (dump, end) = (f.slot(self.plan.dump), f.new_block());
        let [whole_part, lane] = [it.bytes, it.size].map(Self::type_in_memory);
        let is_set = |f: &mut Func, bits: V| {
            let zero = f.zero(f.ty(bits));
            f.cmp(C_NE, bits, zero)
        };
        if it.any != 0 {
            let is_due = is_set(f, it.any);
            at = f.go_on_if(at, is_due, 0, end);
        }
        for &Partial {
            address,
            value,
            bits,
        } in &it.parts
        {
            let [next, every, mixed, head, back, done] = [(); 6].map(|()| f.new_block());
            let (is_due, all) = (is_set(f, bits), f.int(f.ty(bits), all));
            let (some, are_all) = (f.go_on_if(at, is_due, 0, next), f.cmp(C_EQ, bits, all));
            f.branch(some, are_all, 0, [every, mixed]);
            f.append(every, Inst::new(STORE, VOID, whole_part, address, value, 0));
            f.jump(every, next);
            f.append(mixed, Inst::new(STORE, VOID, whole_part, dump, value, 0));
            f.jump(mixed, head);
            f.jump(back, head);
            let rest = f.phi_of(head, f.ty(bits), &[bits, 0]);
            f.rank[rest] = rank;
            let first = f.un(CTZ, I32, 0, rest);
            let offset = f.shift(SHR, first, shift);
            let offset = f.un(ZEXT, I64, 0, offset);
            let [from, to] = [dump, address].map(|it| f.bin_with(ADD, I64, POINTS, it, offset));
            let moved = f.append(
                head,
                Inst::new(LOAD, vt_of(lane), lane, from, 0, 0).with(STAYS),
            );
            f.rank[moved] = rank;
            f.append(head, Inst::new(STORE, VOID, lane, to, moved, 0));
            let less = f.plus(rest, -1);
            let less = f.bin(AND, f.ty(rest), rest, less);
            f.set_incoming(rest, 1, less);
            let has_more = is_set(f, less);
            f.branch(head, has_more, 0, [back, done]);
            f.jump(done, next);
            at = next;
        }
        f.jump(at, end);
        end
    }
    pub(super) fn counter(&mut self, it: Affine, size: u32) -> Parts {
        let (ty, count, e) = (
            self.type_for(size),
            self.bytes_in_part(size) / size,
            whole(size, true),
        );
        let (goes_down, lanes) = (self.plan.goes_down, self.lanes);
        let turn_of = |lane: u32| if goes_down { lanes - 1 - lane } else { lane } as i64;
        let (mut bytes, first) = ([0; 32], it.at(self.m.f, self.first_turn));
        let known = self.m.f.constant(first);
        for (lane, to) in (0..count).zip(bytes.chunks_mut(size as usize)) {
            let number = (turn_of(lane).wrapping_mul(it.step)).wrapping_add(known.unwrap_or(0));
            to.copy_from_slice(&number.to_le_bytes()[..size as usize]);
        }
        let by_part = (turn_of(1) - turn_of(0))
            .wrapping_mul(it.step)
            .wrapping_mul(count as i64);
        let ahead = self.m.value_of_bytes(ty, &bytes);
        let plus = |s: &mut Self, a: V, b: V| s.r().compute(PLUS, e, a, b).expect("can be added");
        let first = match known {
            Some(_) => ahead,
            None => {
                let first = self.splat(first, size);
                plus(self, first, ahead)
            }
        };
        let phi = self.phi(first);
        let moved = |s: &mut Self, by: i64| {
            let by = s.filled_with(by, size)[0];
            plus(s, phi, by)
        };
        let next = moved(self, it.step.wrapping_mul(self.lanes as i64));
        self.m.f.set_incoming(phi, 1, next);
        let others =
            (1..self.count_of_parts(size) as i64).map(|i| moved(self, by_part.wrapping_mul(i)));
        core::iter::once(phi).chain(others).collect()
    }
    /// What the phi is going to get, a turn later.
    pub(super) fn former(&mut self, phi: V, size: u32) -> Option<Parts> {
        let number = self.plan.carried.iter().position(|it| it.phi == phi)?;
        let (next, first) = (
            self.lanes_of(self.plan.carried[number].next, size)?,
            self.splat(self.firsts[number], size),
        );
        let (before, goes_down) = (self.phi(first), self.plan.goes_down);
        self.m
            .f
            .set_incoming(before, 1, next[if goes_down { 0 } else { next.len() - 1 }]);
        let (bytes, room, size) = (
            self.bytes_in_part(size) as i32,
            size_of(self.type_for(size)) as i32,
            size as i32,
        );
        let from = |at: i32| match at + if goes_down { size } else { bytes - size } {
            _ if at >= bytes => -1,
            byte if byte < bytes => byte,
            byte => byte - bytes + room,
        };
        let order: Vec<i32> = (0..room).map(from).collect();
        let part = |i: usize| {
            let [low, high] = match goes_down {
                true => [next[i], *next.get(i + 1).unwrap_or(&before)],
                false => [if i == 0 { before } else { next[i - 1] }, next[i]],
            };
            if room == 16 {
                return self.r().shuffle_16_bytes(&[low, high], &order);
            }
            let middle = self.r().sse("perm2i128 $33,", false, low, high);
            match goes_down {
                true => self
                    .r()
                    .sse(&format!("palignr ${size},"), false, middle, low),
                false => self
                    .r()
                    .sse(&format!("palignr ${},", 16 - size), false, high, middle),
            }
        };
        Some((0..next.len()).map(part).collect())
    }
    /// In the last turn.
    fn last_value(&mut self, v: V) -> Option<V> {
        let (ty, range) = (self.m.f.ty(v), self.range_of(v));
        let size = if ty > I64 {
            size_of(ty)
        } else {
            range
                .least_size()
                .max(self.natural_size(v))
                .min(size_of(ty))
        };
        let (parts, lane) = (self.lanes_of(v, size)?, self.turn_of(self.lanes - 1) as u32);
        let cost = self.m.cost;
        let last = self.lane_of(&parts, lane, size, ty, range);
        self.m.cost = cost;
        Some(last)
    }
    pub(super) fn new(
        plan: &'a mut Plan<'b>,
        f: &'a mut Func,
        patterns: &'a mut Patterns,
        size: Size,
    ) -> Self {
        let needs_more = size.bytes > 16 && f.features & AVX2 == 0;
        let (rank, places) = (plan.rank, plan.accesses.len() + 1);
        Stage {
            plan,
            m: Maker {
                features: f.features | (needs_more as Features * (AVX | AVX2)),
                takes_avx2: needs_more as u8 * TAKES_AVX2,
                rank,
                cost: 2,
                ..Maker::of(f, patterns)
            },
            bytes: size.bytes,
            lanes: size.lanes,
            widest: 0,
            made: Vec::new(),
            natural: Vec::new(),
            body: NONE,
            first_turn: 0,
            index: 0,
            pointers: Vec::new(),
            read: Vec::new(),
            scalars: Vec::new(),
            rows: 0,
            firsts: Vec::new(),
            pinned: vec![Vec::new(); places * 2],
            partial: Vec::new(),
            inserted: Vec::new(),
            new_phis: Vec::new(),
            filled_phis: 0,
            weights_of_bundles: Vec::new(),
        }
    }
    /// What the phis have become.
    pub(super) fn results(
        plan: &'a mut Plan<'b>,
        f: &'a mut Func,
        patterns: &'a mut Patterns,
        progress: &Progress,
    ) -> Option<Vec<V>> {
        let mut s = Stage::new(plan, f, patterns, Size::ANY);
        let result = |i: usize| {
            let it = s.plan.carried[i];
            Some(match it.kind {
                Kind::Counter(step) => Affine {
                    start: it.first,
                    step,
                }
                .at(s.m.f, progress.turns),
                Kind::Total(total) => {
                    let more = s.total(&total, progress.values[i])?;
                    total.of(s.m.f, it.first, more)
                }
                Kind::Former | Kind::InOrder => progress.values[i],
            })
        };
        (0..progress.values.len()).map(result).collect()
    }
    /// Ahead of all turns.
    pub(super) fn beginning(
        plan: &'a mut Plan<'b>,
        f: &'a mut Func,
        patterns: &'a mut Patterns,
    ) -> Progress {
        let mut s = Stage::new(plan, f, patterns, Size::ANY);
        let count = s.plan.carried.len();
        let first = |i: usize| match s.plan.carried[i].kind {
            Kind::Counter(_) => 0,
            Kind::Total(it) => s.filled_with(s.neutral(&it), it.element.size)[0],
            Kind::Former | Kind::InOrder => s.plan.carried[i].first,
        };
        let values = (0..count).map(first).collect();
        Progress {
            turns: s.m.f.int(I64, 0),
            values,
        }
    }
    /// From `progress` up to the turn `end`, which lies a multiple of the number of lanes ahead.
    pub(super) fn build(
        plan: &'a mut Plan<'b>,
        f: &'a mut Func,
        patterns: &'a mut Patterns,
        size: Size,
        (progress, end): (&Progress, V),
    ) -> Option<Built> {
        let [entry, body, back, exit] = [(); 4].map(|()| f.new_block());
        f.jump(entry, body);
        f.jump(back, body);
        let mut s = Stage::new(plan, f, patterns, size);
        (s.body, s.first_turn, s.firsts) = (body, progress.turns, progress.values.clone());
        let (f, lanes) = (&mut *s.m.f, size.lanes as i64);
        let (first, by, last) = match (f.is_arm64(), s.plan.goes_down) {
            (true, _) => (f.bin(SUB, I64, end, progress.turns), -lanes, f.int(I64, 0)),
            (_, true) => (
                f.un(NEG, I64, 0, progress.turns),
                -lanes,
                f.un(NEG, I64, 0, end),
            ),
            _ => (progress.turns, lanes, end),
        };
        s.index = s.phi_that_steps(first, by);
        for i in 0..s.plan.accesses.len() {
            if s.plan.accesses[i].is_store() {
                s.store(i)?;
            }
        }
        let mut values = progress.values.clone();
        for (i, value) in values.iter_mut().enumerate() {
            match s.plan.carried[i].kind {
                Kind::Counter(_) => {}
                Kind::Total(it) => *value = s.add_up(&it, *value)?,
                Kind::Former => *value = s.last_value(s.plan.carried[i].next)?,
                Kind::InOrder => *value = s.go_through_lanes(i, *value)?,
            }
        }
        let (f, has_avx2) = (&mut *s.m.f, s.m.takes_avx2 != 0);
        let reads = |it: &Vec<V>| it.iter().filter(|&&v| f.ty(v) > F64).count();
        let between_stores = s.pinned.split(|it| {
            it.first()
                .is_some_and(|&v| f.ty(v) == VOID && f.at(v).x as u32 & P_READS == 0)
        });
        let read_at_once = between_stores
            .map(|it| it.iter().map(reads).sum())
            .fold(0, usize::max);
        let kept = f
            .block(body)
            .phis
            .iter()
            .filter(|&&it| f.ty(it) > I64)
            .count();
        let (mut at, partial) = (body, core::mem::take(&mut s.partial));
        for (insts, i) in core::mem::take(&mut s.pinned).into_iter().zip(0..) {
            insts.iter().for_each(|&v| s.m.f.block_of[v] = at);
            s.m.f.block_mut(at).insts.extend(insts);
            for it in partial.iter().filter(|it| it.place * 2 + 1 == i) {
                at = s.write_some_lanes(it, at);
            }
        }
        let f = &mut *s.m.f;
        let next = f.plus(s.index, by);
        let turns = f.bin(SUB, I64, end, progress.turns);
        let goes_on = if size.runs_once || f.constant(turns) == Some(lanes) {
            f.int(I32, 0)
        } else {
            f.cmp(C_NE, next, last)
        };
        f.branch(at, goes_on, 0, [back, exit]);
        for b in entry..f.blocks.len() as B {
            f.block_mut(b).has_avx2 = has_avx2;
        }
        Some(Built {
            entry,
            exit,
            progress: Progress { turns: end, values },
            cost: s.m.cost,
            registers: (read_at_once + kept) as u32,
            kept: kept as u32,
            widest: s.widest,
            has_singles: (s.plan.accesses.iter()).all(|it| it.manner != Manner::LookedUp)
                && (!s.scalars.is_empty()
                    || (s.plan.accesses.iter())
                        .any(|it| it.is_store() && it.manner == Manner::OneByOne)),
        })
    }
}
