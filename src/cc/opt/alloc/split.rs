//! Cuts a piece into those that have a better chance.
use super::*;

/// What lies of a piece in a block.
#[derive(Clone)]
struct Part {
    block: B,
    range: Segment,
    uses: Range<usize>,
    enters: bool,
    leaves: bool,
    taken: Option<u64>,
    calls_that_damage: u64,
}

#[derive(Copy, Clone, PartialEq)]
enum Wish {
    None,
    Register,
    Memory,
    MemoryInAnyCase,
}

#[derive(Default, Clone)]
struct Node {
    /// For memory and for a register.
    bias: [f32; 2],
    links: Vec<(f32, u32)>,
    sum_of_links: f32,
    value: i8,
    is_active: bool,
    is_due: bool,
}

/// Edges that begin at the same block or end at the same block form a bundle, on which a value has one place.
#[derive(Default)]
pub(super) struct Regions {
    /// By block: that of the edges to it, and that of the edges from it.
    bundles: Vec<[u32; 2]>,
    blocks_at: crate::opt::cfg::Lists,
    nodes: Vec<Node>,
    active: Vec<u32>,
    due: Vec<u32>,
    turned: Vec<u32>,
    /// By block: the part that goes through it without a use, and whether that has been looked at.
    through: Vec<(u32, bool)>,
    /// By bundle.
    owner: Vec<u8>,
}

const WORK_THAT_OUTWEIGHS_FRAME: f32 = 3000.0;
const THRESHOLD: f32 = 1.0 / 8192.0;

impl Regions {
    pub(super) fn new(code: &Code) -> Regions {
        let count = code.blocks.len();
        let mut up: Vec<u32> = (0..count as u32 * 2).collect();
        let find = |up: &mut [u32], mut i: u32| {
            while up[i as usize] != i {
                up[i as usize] = up[up[i as usize] as usize];
                i = up[i as usize];
            }
            i
        };
        for (block, b) in code.blocks.iter().zip(0..) {
            for &to in &block.succs {
                let (x, y) = (find(&mut up, b * 2 + 1), find(&mut up, to * 2));
                up[x as usize] = y;
            }
        }
        let ends = |b: u32| [find(&mut up, b * 2), find(&mut up, b * 2 + 1)];
        let bundles: Vec<[u32; 2]> = (0..count as u32).map(ends).collect();
        let pairs = bundles
            .iter()
            .zip(0..)
            .flat_map(|(it, b)| it.map(|it| [it, b]));
        Regions {
            blocks_at: crate::opt::cfg::Lists::of(count * 2, &pairs.collect::<Vec<_>>()),
            bundles,
            nodes: vec![Node::default(); count * 2],
            through: vec![(NONE, false); count],
            owner: vec![0; count * 2],
            ..Regions::default()
        }
    }
    fn reset(&mut self) {
        for it in self.active.drain(..) {
            let node = &mut self.nodes[it as usize];
            (node.is_active, node.is_due, node.value) = (false, false, 0);
        }
        self.due.clear();
        self.turned.clear();
    }
    fn activate(&mut self, bundle: u32) -> &mut Node {
        let node = &mut self.nodes[bundle as usize];
        if !node.is_due {
            node.is_due = true;
            self.due.push(bundle);
        }
        if !node.is_active {
            // One that reaches many blocks is costly to follow, and hard to find a register for.
            let bias = if self.blocks_at.at(bundle).len() > 100 {
                1.0 / 16.0
            } else {
                0.0
            };
            (node.is_active, node.bias, node.sum_of_links) = (true, [bias, 0.0], THRESHOLD);
            node.links.clear();
            self.active.push(bundle);
        }
        node
    }
    fn wish(&mut self, block: B, wishes: [Wish; 2], often: f32) {
        for (bundle, wish) in self.bundles[block as usize].into_iter().zip(wishes) {
            match wish {
                Wish::None => {}
                Wish::Register => self.activate(bundle).bias[1] += often,
                Wish::Memory => self.activate(bundle).bias[0] += often,
                Wish::MemoryInAnyCase => self.activate(bundle).bias[0] = f32::INFINITY,
            }
        }
    }
    fn link(&mut self, block: B, often: f32) {
        let [a, b] = self.bundles[block as usize];
        if a == b {
            return;
        }
        for (from, to) in [(a, b), (b, a)] {
            let node = self.activate(from);
            node.sum_of_links += often;
            match node.links.iter_mut().rev().take(4).find(|it| it.1 == to) {
                Some(known) => known.0 += often,
                None => node.links.push((often, to)),
            }
        }
    }
    /// Until all agree with their neighbours.
    fn settle(&mut self) {
        let mut limit = self.nodes.len() * 10;
        while let Some(bundle) = self.due.pop()
            && limit != 0
        {
            limit -= 1;
            let node = &self.nodes[bundle as usize];
            let [mut memory, mut register] = node.bias;
            for &(often, other) in &node.links {
                match self.nodes[other as usize].value {
                    -1 => memory += often,
                    1 => register += often,
                    _ => {}
                }
            }
            let value =
                (register >= memory + THRESHOLD) as i8 - (memory >= register + THRESHOLD) as i8;
            let has_turned = (value > 0) != (node.value > 0);
            let node = &mut self.nodes[bundle as usize];
            (node.value, node.is_due) = (value, false);
            if !has_turned {
                continue;
            } else if value > 0 {
                self.turned.push(bundle);
            }
            for i in 0..self.nodes[bundle as usize].links.len() {
                let other = self.nodes[bundle as usize].links[i].1;
                let it = &mut self.nodes[other as usize];
                if it.value != value && !it.is_due {
                    it.is_due = true;
                    self.due.push(other);
                }
            }
        }
    }
    fn in_register(&self, block: B) -> [bool; 2] {
        self.bundles[block as usize].map(|it| self.nodes[it as usize].value > 0)
    }
}

fn gap_ahead_of(position: u32) -> u32 {
    position & !1
}
fn gap_behind(position: u32) -> u32 {
    (position | 1) + 1
}

/// The pieces that are being made. The first is what is left over.
struct Cutter {
    pieces: Vec<(Vec<Segment>, Vec<Use>)>,
}

impl Cutter {
    fn give(&mut self, to: usize, [start, end]: Segment, uses: &mut &[Use]) {
        if start >= end {
            return;
        }
        let (segments, own) = &mut self.pieces[to];
        match segments.last_mut() {
            Some(last) if last[1] == start => last[1] = end,
            _ => segments.push([start, end]),
        }
        let (those, rest) = uses.split_at(uses.partition_point(|it| it.at < end));
        own.extend(those);
        *uses = rest;
    }
}

impl Allocator<'_> {
    fn parts_of(&self, piece: u32) -> Vec<Part> {
        let (mut all, uses, mut next) = (Vec::new(), self.uses_of(piece), 0);
        for &[mut start, end] in self.segments_of(piece) {
            while start < end {
                let block = self.block_at(start);
                let [first, last] = self.range_of(block);
                let range = [start, end.min(last)];
                let count = uses[next..]
                    .iter()
                    .take_while(|it| it.at < range[1])
                    .count();
                all.push(Part {
                    block,
                    range,
                    uses: next..next + count,
                    enters: start == first,
                    leaves: end >= last && !self.code.blocks[block as usize].succs.is_empty(),
                    taken: None,
                    calls_that_damage: self.calls_that_damage(self.pieces[piece as usize].set),
                });
                (start, next) = (range[1], next + count);
            }
        }
        all
    }
    fn in_the_way_of(&self, part: &mut Part, register: u8) -> Option<[u32; 2]> {
        if register == NO_REGISTER {
            return None;
        }
        let taken = *part.taken.get_or_insert_with(|| {
            let [a, b] = self.taken.during(part.range);
            a | b
        });
        let registers = one(register) | part.calls_that_damage;
        (taken & registers != 0).then(|| self.taken.ends_during(part.range, registers))?
    }
    /// What it costs to have the register where `regions` say afterwards. None if that is nowhere, or too much.
    fn find_region(
        &mut self,
        piece: u32,
        parts: &mut [Part],
        register: u8,
        limit: f32,
    ) -> Option<f32> {
        let mut regions = core::mem::take(&mut self.regions);
        let cost = self.find_region_in(&mut regions, piece, parts, register, limit);
        self.regions = regions;
        cost
    }
    fn find_region_in(
        &self,
        regions: &mut Regions,
        piece: u32,
        parts: &mut [Part],
        register: u8,
        limit: f32,
    ) -> Option<f32> {
        regions.reset();
        let (uses, mut cost, mut wishes) = (self.uses_of(piece), 0.0, Vec::new());
        for part in parts.iter_mut() {
            if part.uses.is_empty() && part.enters && part.leaves {
                regions.through[part.block as usize].1 = false;
                continue;
            }
            let wish = |it: bool| if it { Wish::Register } else { Wish::None };
            let (mut wish, often) = (
                [wish(part.enters), wish(part.leaves)],
                self.often(part.block),
            );
            let those = &uses[part.uses.clone()];
            let first_use = those.first().map_or(part.range[0], |it| it.at);
            let last_use = those.last().map_or(part.range[1], |it| it.at);
            if let Some([first, last]) = self.in_the_way_of(part, register) {
                if part.enters {
                    if first < part.range[0] + 2 {
                        wish[0] = Wish::MemoryInAnyCase;
                    } else if first <= first_use {
                        wish[0] = Wish::Memory;
                    }
                    cost += if first <= last_use || wish[0] != Wish::Register {
                        often
                    } else {
                        0.0
                    };
                }
                if part.leaves {
                    if last + 2 >= part.range[1] {
                        wish[1] = Wish::MemoryInAnyCase;
                    } else if last >= last_use {
                        wish[1] = Wish::Memory;
                    }
                    cost += if last >= first_use || wish[1] != Wish::Register {
                        often
                    } else {
                        0.0
                    };
                }
            }
            regions.wish(part.block, wish, often);
            wishes.push((part.block, wish));
        }
        if cost >= limit {
            return None;
        }
        regions.settle();
        let mut reached = Vec::new();
        while !regions.turned.is_empty() {
            for bundle in core::mem::take(&mut regions.turned) {
                for i in 0..regions.blocks_at.at(bundle).len() {
                    let b = regions.blocks_at.at(bundle)[i];
                    let (part, is_seen) = regions.through[b as usize];
                    if part == NONE || is_seen {
                        continue;
                    }
                    regions.through[b as usize].1 = true;
                    let (part, often) = (&mut parts[part as usize], self.often(b));
                    let in_the_way = self.in_the_way_of(part, register);
                    reached.push((b, in_the_way.is_some()));
                    match in_the_way {
                        None if register != NO_REGISTER => regions.link(b, often),
                        None => regions.wish(b, [Wish::Memory; 2], often * 2.0),
                        Some([first, last]) => {
                            let wish = |has_to: bool| match has_to {
                                true => Wish::MemoryInAnyCase,
                                false => Wish::Memory,
                            };
                            let wish = [
                                wish(first < part.range[0] + 2),
                                wish(last + 2 >= part.range[1]),
                            ];
                            regions.wish(b, wish, often);
                        }
                    }
                }
            }
            regions.settle();
        }
        if !regions
            .active
            .iter()
            .any(|&it| regions.nodes[it as usize].value > 0)
        {
            return None;
        }
        for (b, wish) in wishes {
            for (wish, is_in_register) in wish.into_iter().zip(regions.in_register(b)) {
                if wish != Wish::None && is_in_register != (wish == Wish::Register) {
                    cost += self.often(b);
                }
            }
        }
        for (b, is_in_the_way) in reached {
            cost += match regions.in_register(b) {
                [false, false] => 0.0,
                [true, true] if is_in_the_way => self.often(b) * 2.0,
                [true, true] => 0.0,
                _ => self.often(b),
            };
        }
        (cost < limit).then_some(cost)
    }

    /// What neither of the ends has taken.
    fn cut_middle(&self, c: &mut Cutter, [start, end]: Segment, uses: &mut &[Use]) {
        let those = &uses[..uses.partition_point(|it| it.at < end)];
        let mut bound = those.iter().filter(|it| !self.fits_anywhere(it));
        if let (Some(first), Some(last)) = (those.first(), those.last())
            && first.inst != last.inst
            && (bound.next().is_some() || (self.how(first) & DEF != 0 && those.len() <= 2))
        {
            let (from, to) = (
                gap_ahead_of(first.at).max(start),
                gap_behind(last.at).min(end),
            );
            c.give(0, [start, from], uses);
            c.pieces.push(Default::default());
            c.give(c.pieces.len() - 1, [from, to], uses);
            return c.give(0, [to, end], uses);
        }
        c.give(0, [start, end], uses);
    }
    /// `owners` are the pieces that have it when the block is entered and left.
    fn cut_part(
        &self,
        c: &mut Cutter,
        part: &mut Part,
        mut uses: &[Use],
        owners: [usize; 2],
        registers: [u8; 3],
    ) {
        let [start, end] = part.range;
        let [a, b] = owners;
        let free_until = self
            .in_the_way_of(part, registers[a])
            .map(|it| gap_ahead_of(it[0]));
        let free_from = self
            .in_the_way_of(part, registers[b])
            .map(|it| gap_behind(it[1]));
        if a == b && a != 0 && free_until.is_none() {
            return c.give(a, part.range, &mut uses);
        }
        let (mut first_ends, mut last_starts) = (start, end);
        if a != 0 {
            let limit = free_until.unwrap_or(end).max(start);
            let covered = uses.iter().take_while(|it| it.at < limit).last();
            first_ends = match covered {
                _ if !part.leaves && limit == end => end,
                Some(it) => gap_behind(it.at).min(limit),
                None => (start + 2).min(limit),
            };
        }
        if b != 0 {
            let limit = free_from.unwrap_or(start).max(first_ends);
            last_starts = match uses
                .iter()
                .find(|it| it.at >= limit && self.how(it) & (FIXED | USE) != FIXED | USE)
            {
                _ if !part.enters && limit <= start => start,
                Some(it) => gap_ahead_of(it.at).max(limit),
                None => (end - 2).max(limit),
            };
            if a != 0 && a != b && free_until.unwrap_or(end) >= last_starts {
                first_ends = last_starts;
            }
        }
        c.give(a, [start, first_ends], &mut uses);
        self.cut_middle(c, [first_ends, last_starts], &mut uses);
        c.give(b, [last_starts, end], &mut uses);
    }
    fn replace(&mut self, piece: u32, c: &Cutter, registers: [u8; 3], blocks: usize) {
        let (set, cascade) = (
            self.pieces[piece as usize].set,
            self.pieces[piece as usize].cascade,
        );
        self.pieces[piece as usize].is_replaced = true;
        for (i, (segments, uses)) in c.pieces.iter().enumerate().filter(|it| !it.1.0.is_empty()) {
            let reached = |it: &Segment| self.block_at(it[1] - 1) - self.block_at(it[0]) + 1;
            let stage = match i {
                0 => Stage::Spill,
                1 | 2 if segments.iter().map(reached).sum::<u32>() as usize >= blocks => {
                    Stage::SplitByBlocks
                }
                _ => Stage::New,
            };
            let hint = registers.get(i).copied().unwrap_or(NO_REGISTER);
            let new = self.add_piece(set, segments, uses, stage, hint);
            self.pieces[new as usize].cascade = cascade;
        }
    }
    fn split_by_regions(&mut self, piece: u32, parts: &mut [Part]) -> bool {
        let set = self.pieces[piece as usize].set;
        let goes_through = |it: &Part| it.uses.is_empty() && it.enters && it.leaves;
        for (part, i) in parts.iter().zip(0..).filter(|it| goes_through(it.0)) {
            self.regions.through[part.block as usize] = (i, false);
        }
        let positive = |it: &Regions| -> Vec<u32> {
            it.active
                .iter()
                .copied()
                .filter(|&b| it.nodes[b as usize].value > 0)
                .collect()
        };
        let mut compact = Vec::new();
        if parts.iter().any(goes_through)
            && self
                .find_region(piece, parts, NO_REGISTER, f32::MAX)
                .is_some()
        {
            compact = positive(&self.regions);
        }
        let mut limit = f32::MAX;
        if compact.is_empty() {
            let uses = self.uses_of(piece);
            let cost = |it: &Part| {
                let is_written = uses[it.uses.clone()].iter().any(|u| self.how(u) & DEF != 0);
                self.often(it.block)
                    * if it.enters && it.leaves && is_written {
                        2.0
                    } else {
                        1.0
                    }
            };
            limit = parts.iter().filter(|it| !goes_through(it)).map(cost).sum();
        }
        let (mut best, (often, costly)) = ((NO_REGISTER, Vec::new()), self.price_for(piece));
        let (order, wanted) = (self.order_for(set), self.wanted(piece, !0));
        for &r in wanted.iter().chain(order) {
            let price = if costly & one(r) != 0 { often } else { 0.0 };
            if let Some(cost) = self.find_region(piece, parts, r, limit - price) {
                (limit, best) = (cost + price, (r, positive(&self.regions)));
            }
        }
        parts
            .iter()
            .for_each(|it| self.regions.through[it.block as usize].0 = NONE);
        if best.1.is_empty() && compact.is_empty() {
            return false;
        }
        compact
            .iter()
            .for_each(|&it| self.regions.owner[it as usize] = 2);
        best.1
            .iter()
            .for_each(|&it| self.regions.owner[it as usize] = 1);
        let mut c = Cutter {
            pieces: vec![Default::default(); 3],
        };
        let registers = [NO_REGISTER, best.0, NO_REGISTER];
        for part in parts.iter_mut() {
            let owners =
                self.regions.bundles[part.block as usize].map(|it| self.regions.owner[it as usize]);
            let owners = [
                owners[0] as usize * part.enters as usize,
                owners[1] as usize * part.leaves as usize,
            ];
            let uses = &self.uses_of(piece)[part.uses.clone()];
            self.cut_part(&mut c, part, uses, owners, registers);
        }
        (compact.iter().chain(&best.1)).for_each(|&it| self.regions.owner[it as usize] = 0);
        self.replace(piece, &c, registers, parts.len());
        true
    }
    fn split_by_blocks(&mut self, piece: u32, parts: &[Part]) -> bool {
        let mut c = Cutter {
            pieces: vec![Default::default(); 3],
        };
        for part in parts {
            self.cut_middle(
                &mut c,
                part.range,
                &mut &self.uses_of(piece)[part.uses.clone()],
            );
        }
        let has_cut = c.pieces.len() > 3;
        if has_cut {
            self.replace(piece, &c, [NO_REGISTER; 3], 0);
        }
        has_cut
    }
    /// Around the uses between which a register can be had.
    fn split_in_block(&mut self, piece: u32) -> bool {
        let (set, uses, segments) = (
            self.pieces[piece as usize].set,
            self.uses_of(piece),
            self.segments_of(piece),
        );
        let groups: Vec<&[Use]> = uses
            .chunk_by(|a, b| gap_ahead_of(a.at) == gap_ahead_of(b.at))
            .collect();
        if groups.len() < 2 {
            return false;
        }
        let whole = [segments[0][0], segments[segments.len() - 1][1]];
        let start_of = |i: usize| gap_ahead_of(groups[i][0].at).max(whole[0]);
        let end_of = |i: usize| gap_behind(groups[i][0].at).min(whole[1]);
        let often = self.often(self.block_at(whole[0]));
        let mut best = (0.0, 0, 0, NO_REGISTER);
        let mut heaviest = vec![0f32; groups.len() - 1];
        let fixed: Vec<u64> = (0..heaviest.len())
            .map(|i| self.taken_during(set, &[[start_of(i), end_of(i + 1)]])[1])
            .collect();
        for &r in self.order_for(set) {
            for (i, it) in heaviest.iter_mut().enumerate() {
                let others = self.taken.pieces_during([start_of(i), end_of(i + 1)], r);
                *it = match fixed[i] & one(r) {
                    0 => others.fold(0.0, |all, it| self.pieces[it as usize].weight.max(all)),
                    _ => f32::INFINITY,
                };
            }
            for first in 0..heaviest.len() {
                let mut limit = 0f32;
                for last in first + 1..groups.len().min(first + 24) {
                    limit = limit.max(heaviest[last - 1]);
                    let size = end_of(last) - start_of(first);
                    let weight = often * (last - first + 1) as f32 / (size + 50) as f32;
                    if limit == f32::INFINITY {
                        break;
                    }
                    let gain = (weight * 0.98 - limit) * (last - first + 1) as f32;
                    if gain > best.0 && size < whole[1] - whole[0] {
                        best = (gain, first, last, r);
                    }
                }
            }
        }
        let (_, first, last, r) = best;
        if r == NO_REGISTER {
            return false;
        }
        let (from, to) = (start_of(first), end_of(last));
        let (mut c, mut uses) = (
            Cutter {
                pieces: vec![Default::default(); 5],
            },
            uses,
        );
        for &[start, end] in segments {
            c.give(3, [start, end.min(from)], &mut uses);
            c.give(1, [start.max(from), end.min(to)], &mut uses);
            c.give(4, [start.max(to), end], &mut uses);
        }
        self.replace(piece, &c, [NO_REGISTER, r, NO_REGISTER], usize::MAX);
        true
    }
    /// The segments are those of the sets.
    pub(super) fn find_way_around_frame(&mut self, segments: &[Vec<Segment>]) {
        let (code, m) = (&*self.code, self.machine);
        let work = code
            .blocks
            .iter()
            .map(|it| it.often * (it.end - it.first) as f32);
        if work.sum::<f32>() > WORK_THAT_OUTWEIGHS_FRAME {
            self.stretches[0].0 = 0.0;
            return;
        }
        let Some(registers) = m.kept_in_frame else {
            return;
        };
        let mut needy: Vec<bool> = (0..code.blocks.len() as B)
            .map(|b| code.needs_frame(b, &m.ops))
            .collect();
        if needy[0] {
            return;
        }
        let mut changes = vec![[0i32; 2]; code.insts.len() * 2 + 1];
        for (all, set) in segments
            .iter()
            .zip(&self.sets)
            .filter(|it| it.1.remade_by == 0)
        {
            for &[start, end] in all {
                changes[start as usize][!is_general(set.ty) as usize] += 1;
                changes[end as usize][!is_general(set.ty) as usize] -= 1;
            }
        }
        let room = [0, 1].map(|it| {
            m.order[it]
                .iter()
                .filter(|&&r| registers & one(r) == 0)
                .count() as i32
        });
        let (mut count, mut moved, mut saved) = ([0; 2], vec![0; needy.len()], 0);
        for (it, position) in changes[..code.insts.len() * 2].iter().zip(0..) {
            count = [count[0] + it[0], count[1] + it[1]];
            let (b, op) = (
                self.block_at(position) as usize,
                code.insts[position as usize / 2].op,
            );
            needy[b] |= count[0] > room[0] || count[1] > room[1];
            if op == LABEL || position == 4 {
                moved[b] = (count[0] + count[1]).min(64) as u32;
            } else if op == m.ops.call && position % 2 != 0 {
                saved = saved.max(count[0]);
            }
            saved = saved.max(count[0] - room[0]);
        }
        let saved = saved.min(m.order[0].len() as i32 - room[0]) as u32;
        let with = || code.blocks_with_frame(&m.ops, &needy, &|b| moved[b as usize], saved);
        if let Some(with) = needy.contains(&true).then(with).flatten() {
            let (stretch_of, mut often) = code.stretches(&with);
            let borders = stretch_of.into_iter().scan(0, |lacking, it| {
                *lacking += (it == 0) as u32;
                Some([*lacking, it])
            });
            often[0] = 1.0;
            self.borders = borders.collect();
            self.stretches = often.into_iter().map(|it| (it, 0)).collect();
        }
    }
    pub(super) fn is_to_lack_frame(&self, b: B) -> bool {
        self.borders.get(b as usize).is_some_and(|it| it[1] == 0)
    }
    /// Those registers that it had better leave alone.
    pub(super) fn not_meant_for(&self, segments: &[Segment]) -> u64 {
        let lacks_frame = |it: &Segment| {
            let [first, last] =
                [it[0], it[1] - 1].map(|it| self.borders[self.block_at(it) as usize]);
            first[1] == 0 || first[0] != last[0]
        };
        match !self.borders.is_empty() && segments.iter().any(lacks_frame) {
            true => self.machine.kept_in_frame.unwrap_or(0),
            false => 0,
        }
    }
    /// Where the frame begins and ends.
    pub(super) fn split_at_borders(&mut self, piece: u32) -> bool {
        let (pieces, mut uses) = (
            vec![Default::default(); self.stretches.len() + 3],
            self.uses_of(piece),
        );
        let mut c = Cutter { pieces };
        for &[mut start, end] in self.segments_of(piece) {
            while start < end {
                let until = end.min(self.range_of(self.block_at(start))[1]);
                c.give(self.stretch_at(start) + 3, [start, until], &mut uses);
                start = until;
            }
        }
        let has_cut = c.pieces.iter().filter(|it| !it.0.is_empty()).count() > 1;
        if has_cut {
            self.replace(piece, &c, [NO_REGISTER; 3], 0);
        }
        has_cut
    }
    pub(super) fn split(&mut self, piece: u32) -> bool {
        if self.is_local(piece) {
            return self.split_in_block(piece);
        }
        let mut parts = self.parts_of(piece);
        (self.pieces[piece as usize].stage < Stage::SplitByBlocks
            && self.split_by_regions(piece, &mut parts))
            || self.split_by_blocks(piece, &parts)
    }
}
