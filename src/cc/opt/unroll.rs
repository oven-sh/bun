//! One turn behind the other, in place of a loop that takes few of them.
use super::World;
use super::cfg::{Cfg, Lists};
use super::func::*;
use super::repair::{Copier, Repair};
use crate::ir::*;

const MOST_TURNS: u32 = 64;
/// The cost of all turns.
pub(super) const MOST_TO_UNROLL: u32 = 160;
const MOST_LEVELS: u32 = 10;
/// Can be added up.
const TOO_MUCH: u32 = 1 << 12;

#[derive(Copy, Clone, PartialEq)]
pub(super) enum Aim {
    /// An array on the stack is made of variables once all indices are numbers, and the bytes of a number are moved together.
    FreeSlots,
    SaveBranches,
}

/// A loop that takes a known number of turns, unless it is left earlier.
#[derive(Copy, Clone)]
struct Short {
    ahead: B,
    back: B,
    /// The block that leaves it in the last turn.
    test: B,
    turns: u32,
    /// Of all turns.
    cost: u32,
    moves_bytes: bool,
}

#[derive(Copy, Clone, PartialEq)]
enum Becomes {
    NotKnown,
    Number,
    /// An address in the slot.
    InSlot(u32),
    Other,
}

struct Unroller<'a> {
    f: &'a mut Func,
    c: &'a Cfg,
    world: &'a World<'a>,
    copier: Copier,
    /// By loop.
    shorts: Vec<Option<Short>>,
    /// By value.
    becomes: Vec<Becomes>,
    seen: Vec<u32>,
    stamp: u32,
    /// The loop whose cost has been found out last does.
    shifts_bytes: bool,
}

impl Func {
    pub(super) fn find_ranks(&mut self, c: &Cfg) {
        for &b in &c.order {
            let (it, rank) = (&self.blocks[b as usize], &mut self.rank);
            (it.phis.iter().chain(&it.insts)).for_each(|&v| rank[v] = c.rank(b));
        }
        for v in 1..self.insts.n() {
            if self.at(v).floats() {
                self.rank[v] = self.rank_of(v);
            }
        }
    }
    /// The operands, where an access adds up the parts of an address by itself.
    fn registers_for(&self, v: V) -> impl Iterator<Item = V> {
        let d = self.at(v);
        let is_access = matches!(d.op, LOAD | STORE);
        let sum = is_access.then(|| self.parts_of_address(d.a).0);
        let sum = sum.filter(|&it| self.at(it).op == ADD && self.uses[it] == 1);
        let parts = sum.into_iter().flat_map(|it| self.operands(it));
        let parts = parts.map(|it| {
            self.as_op(it, SHL)
                .filter(|it| it.1 <= 3)
                .map_or(it, |it| it.0)
        });
        parts.chain(self.operands(v).skip(sum.is_some() as usize))
    }
    /// The phis of the block of which it is made. None if anything else that has this rank goes into it.
    fn find_phis_in(&self, v: V, head: B, rank: u16, depth: u32, found: &mut Vec<V>) -> Option<()> {
        let d = self.at(v);
        if self.rank[v] < rank || found.contains(&v) {
            Some(())
        } else if d.op == PHI && self.block_of[v] == head {
            found.push(v);
            Some(())
        } else if d.floats() && d.op != INSN && depth != 0 {
            (self.operands(v))
                .try_for_each(|it| self.find_phis_in(it, head, rank, depth - 1, found))
        } else {
            None
        }
    }
}

impl Unroller<'_> {
    fn count_turns(&mut self, l: u32, [ahead, back, test]: [B; 3]) -> Option<u32> {
        let (f, head) = (&mut *self.f, self.c.loops[l as usize].header);
        let (condition, rank) = (f.end(test).a, self.c.rank(head));
        let [from_ahead, from_back] = [ahead, back].map(|it| f.index_of_pred(head, it));
        let (mut phis, mut next) = (Vec::new(), 0);
        f.find_phis_in(condition, head, rank, 6, &mut phis)?;
        while let Some(&phi) = phis.get(next) {
            f.find_phis_in(f.incoming(phi, from_back), head, rank, 6, &mut phis)?;
            next += 1;
        }
        let mut values: Vec<V> = (phis.iter())
            .map(|&it| f.incoming_or_zero(it, from_ahead))
            .collect();
        let stays_if_true = self.c.is_in(f.block(test).succs[0], l);
        for turns in 1..=MOST_TURNS {
            self.copier.begin();
            (phis.iter().zip(&values)).for_each(|(&phi, &value)| self.copier.note(phi, value));
            let holds = self.copier.value(f, condition);
            if (f.constant(holds)? != 0) != stays_if_true {
                return Some(turns);
            }
            for (value, &phi) in values.iter_mut().zip(&phis) {
                let next = f.incoming_or_zero(phi, from_back);
                *value = self.copier.value(f, next);
            }
        }
        None
    }
    fn as_short(&mut self, l: u32) -> Option<Short> {
        let (f, c) = (&*self.f, self.c);
        let it = &c.loops[l as usize];
        let (head, ahead) = (it.header, c.idom(it.header));
        let &[x, y] = &f.block(head).preds[..] else {
            return None;
        };
        let back = if x == ahead { y } else { x };
        let can_be_copied = |&b: &B| {
            let mut outside = f.block(b).succs.iter().filter(|&&to| !c.is_in(to, l));
            f.block(b).label == 0
                && f.end(b).op != IJMP
                && outside.all(|&to| f.block(to).phis.is_empty() && f.block(to).label == 0)
        };
        if f.block(ahead).succs[..] != [head]
            || f.block(head).is_cold
            || !it.blocks.iter().all(can_be_copied)
        {
            return None;
        }
        let tests = core::iter::successors(Some(back), |&b| (b != head).then(|| c.idom(b)));
        let leaves = |&b: &B| {
            f.end(b).op == BR
                && c.loop_of[b as usize] == l
                && f.block(b).succs.iter().any(|&to| !c.is_in(to, l))
        };
        let tests: Vec<B> = tests.filter(leaves).take(3).collect();
        let counted = (tests.iter())
            .filter_map(|&test| Some((self.count_turns(l, [ahead, back, test])?, test)));
        let (turns, test) = counted.min()?;
        Some(Short {
            ahead,
            back,
            test,
            turns,
            cost: 0,
            moves_bytes: false,
        })
    }
    /// Once the short loops around it have been unrolled.
    fn becomes(&mut self, v: V, depth: u32) -> Becomes {
        use Becomes::*;
        let known = self.becomes.get(v as usize).map_or(Other, |&it| it);
        if known != NotKnown || depth == 0 {
            return if known == NotKnown { Other } else { known };
        }
        let d = *self.f.at(v);
        let it = match d.op {
            CONST => Number,
            SLOT => InSlot(d.a),
            PHI => {
                let b = self.f.block_of[v];
                match self.shorts.get(self.c.loop_of[b as usize] as usize) {
                    Some(Some(it)) if self.c.heads_loop(b) => {
                        let [first, next] = [it.ahead, it.back]
                            .map(|p| self.f.incoming(v, self.f.index_of_pred(b, p)));
                        let first = self.becomes(first, depth - 1);
                        self.becomes[v as usize] = first;
                        match self.is_made_of_numbers_and(next, v, 4) {
                            true => first,
                            false => Other,
                        }
                    }
                    _ => Other,
                }
            }
            ADD => match [self.becomes(d.a, depth - 1), self.becomes(d.b, depth - 1)] {
                [it, Number] | [Number, it] => it,
                _ => Other,
            },
            LOAD if self.is_in_table(d.a, depth - 1) && d.ty <= I64 => Number,
            _ if d.floats() && d.arity() != 0 && d.op != LOAD && d.ty <= I64 => {
                let operands = [d.a, d.b, d.c].into_iter().take(d.arity() as usize);
                let all: Vec<Becomes> = operands.map(|it| self.becomes(it, depth - 1)).collect();
                match all[..] {
                    [InSlot(a), InSlot(b)] if a == b && matches!(d.op, CMP | SUB) => Number,
                    _ if all.iter().all(|&it| it == Number) => Number,
                    _ => Other,
                }
            }
            _ => Other,
        };
        self.becomes[v as usize] = it;
        it
    }
    fn is_made_of_numbers_and(&self, v: V, phi: V, depth: u32) -> bool {
        let d = self.f.at(v);
        v == phi
            || d.op == CONST
            || (depth != 0
                && d.floats()
                && d.arity() != 0
                && d.op != LOAD
                && (self.f.operands(v)).all(|it| self.is_made_of_numbers_and(it, phi, depth - 1)))
    }
    fn is_in_table(&mut self, address: V, depth: u32) -> bool {
        let d = *self.f.at(self.f.parts_of_address(address).0);
        match d.op {
            GADDR => self.world.is_unchanging(d.a),
            ADD => [(d.a, d.b), (d.b, d.a)].into_iter().any(|(table, index)| {
                let table = *self.f.at(self.f.parts_of_address(table).0);
                table.op == GADDR
                    && self.world.is_unchanging(table.a)
                    && self.becomes(index, depth) == Becomes::Number
            }),
            _ => false,
        }
    }
    /// Of what floats, changes in the loop with this rank, and has not been counted yet.
    fn cost_of_values(&mut self, mut work: Vec<V>, rank: u16) -> u32 {
        let mut cost = 0;
        while let Some(v) = work.pop() {
            let d = *self.f.at(v);
            if !d.floats()
                || self.f.rank[v] < rank
                || core::mem::replace(&mut self.seen[v as usize], self.stamp) == self.stamp
                || self.becomes(v, MOST_LEVELS) != Becomes::Other
            {
                continue;
            }
            let is_offset = d.op == ADD
                && d.ty == I64
                && [d.a, d.b]
                    .iter()
                    .any(|&it| self.becomes(it, MOST_LEVELS) == Becomes::Number);
            self.shifts_bytes |= matches!(d.op, SHL | SHR | SAR)
                && match self.f.constant(d.b) {
                    Some(by) => by == 8 && self.f.at(d.a).op == PHI,
                    None => {
                        self.f.known[d.b].low_zeros() >= 3
                            && self.becomes(d.b, MOST_LEVELS) == Becomes::Number
                    }
                };
            cost += !(is_offset || matches!(d.op, ZEXT | TRUNC | BITCAST)) as u32;
            work.extend(self.f.registers_for(v));
        }
        cost
    }
    /// Of one turn. Those of inner loops are known.
    fn cost_of_turn(&mut self, l: u32, aim: Aim) -> u32 {
        let (c, mut cost, mut roots) = (self.c, 0, Vec::new());
        (self.stamp, self.shifts_bytes) = (self.stamp + 1, false);
        self.seen.resize(self.f.insts.len(), 0);
        let is_short = |it: &Self, l: u32| it.shorts[l as usize].is_some();
        for &b in &c.loops[l as usize].blocks {
            let mut inner = c.loop_of[b as usize];
            while inner != l && !is_short(self, inner) {
                inner = c.loops[inner as usize].parent;
            }
            if inner != l {
                let counts = c.loops[inner as usize].header == b && {
                    let mut above = c.loops[inner as usize].parent;
                    while above != l && !is_short(self, above) {
                        above = c.loops[above as usize].parent;
                    }
                    above == l
                };
                cost += counts as u32 * self.shorts[inner as usize].map_or(0, |it| it.cost);
                continue;
            }
            for i in 0..self.f.block(b).insts.len() {
                let v = self.f.block(b).insts[i];
                let d = *self.f.at(v);
                cost += match d.op {
                    PART | PROOF | ASSUME | JMP | STOP | ASM => 0,
                    LOAD | STORE
                        if aim == Aim::FreeSlots
                            && self.becomes(d.a, MOST_LEVELS) != Becomes::Other =>
                    {
                        0
                    }
                    LOAD | BR
                        if self.becomes(if d.op == BR { d.a } else { v }, MOST_LEVELS)
                            == Becomes::Number =>
                    {
                        0
                    }
                    BR => 2,
                    CALL => 20 + d.c,
                    COPY | ZERO => (d.c / 8).clamp(1, 16),
                    SWITCH => 8 + d.c * 2,
                    _ => 1,
                };
                roots.extend(self.f.registers_for(v));
            }
            roots.extend(
                self.f
                    .block(b)
                    .phis
                    .iter()
                    .flat_map(|&it| self.f.operands(it)),
            );
        }
        cost + self.cost_of_values(roots, c.rank(c.loops[l as usize].header))
    }
    /// By loop: it keeps an array in memory whose elements are used one by one elsewhere.
    fn find_what_holds_slots(&mut self, most: u32) -> Vec<bool> {
        let (c, count) = (self.c, self.f.slots.len());
        let (mut stays, mut is_named, mut pairs) =
            (vec![false; count], vec![false; count], Vec::new());
        let slot_of = |it: &mut Self, v: V| match it.becomes(v, MOST_LEVELS) {
            Becomes::InSlot(slot) => Some(slot as usize),
            _ => None,
        };
        for v in 1..self.becomes.len() as V {
            if self.f.uses[v] != 0
                && self.f.at(v).floats()
                && self.becomes(v, MOST_LEVELS) == Becomes::Other
            {
                for it in self.f.operands(v).collect::<Vec<V>>() {
                    slot_of(self, it)
                        .into_iter()
                        .for_each(|it| stays[it] = true);
                }
            }
        }
        for &b in &c.order {
            for i in 0..self.f.block(b).phis.len() + self.f.block(b).insts.len() {
                let v = *(self.f.block(b).phis.iter().chain(&self.f.block(b).insts))
                    .nth(i)
                    .expect("is there");
                let d = *self.f.at(v);
                let addresses = match d.op {
                    LOAD | STORE if d.fl & (VOLATILE | IN_ORDER) == 0 => 1,
                    ZERO => 1,
                    COPY => 2,
                    PHI if slot_of(self, v).is_some() => continue,
                    _ => 0,
                };
                for (at, it) in self
                    .f
                    .operands(v)
                    .collect::<Vec<V>>()
                    .into_iter()
                    .enumerate()
                {
                    let Some(slot) = slot_of(self, it) else {
                        continue;
                    };
                    stays[slot] |= at >= addresses;
                    if self.f.at(self.f.parts_of_address(it).0).op == SLOT {
                        is_named[slot] |= matches!(d.op, LOAD | STORE) && d.x <= F64;
                        continue;
                    }
                    let mut l = c.loop_of[b as usize];
                    while let Some(around) = c.loops.get(l as usize) {
                        if self.f.rank[it] >= c.rank(around.header)
                            && self.changes_with(it, around.header, MOST_LEVELS)
                        {
                            stays[slot] |= self.shorts[l as usize].is_none_or(|it| it.cost > most);
                            pairs.push((slot, l));
                        }
                        l = around.parent;
                    }
                }
            }
        }
        let mut holds = vec![false; c.loops.len()];
        for (slot, l) in pairs {
            holds[l as usize] |= !stays[slot] && is_named[slot] && !self.f.slots[slot].is_volatile;
        }
        holds
    }
    fn changes_with(&self, v: V, head: B, depth: u32) -> bool {
        let (f, d) = (&*self.f, self.f.at(v));
        match d.op {
            PHI if f.block_of[v] == head => true,
            _ if depth == 0 => false,
            PHI => self.changes_with(
                f.incoming(
                    v,
                    f.index_of_pred(f.block_of[v], self.c.idom(f.block_of[v])),
                ),
                head,
                depth - 1,
            ),
            _ => f
                .operands(v)
                .any(|it| self.changes_with(it, head, depth - 1)),
        }
    }

    /// By those who may have left it in any turn.
    fn needed_behind(&self, l: u32, it: Short, users: &Lists) -> Vec<V> {
        let (f, c) = (&*self.f, self.c);
        let blocks = c.loops[l as usize].blocks.iter();
        let leaves = |&b: &B| b != it.test && f.block(b).succs.iter().any(|&to| !c.is_in(to, l));
        if it.turns == 1 || !blocks.clone().any(leaves) {
            return Vec::new();
        }
        let is_needed =
            |&v: &V| f.ty(v) != VOID && f.is_used_in(v, users, &|b| !c.is_in(b, l), &|_| false);
        let own = blocks.flat_map(|&b| f.block(b).phis.iter().chain(&f.block(b).insts));
        own.copied().filter(is_needed).collect()
    }
    /// The blocks that are there take the last turn.
    fn unroll(&mut self, l: u32, it: Short, needed: &[V], repair: &mut Repair) {
        let (f, c, copier) = (&mut *self.f, self.c, &mut self.copier);
        let (blocks, head) = (&c.loops[l as usize].blocks, c.loops[l as usize].header);
        let number_of = |b: B| blocks.iter().position(|&it| it == b);
        let [from_ahead, from_back] = [it.ahead, it.back].map(|p| f.index_of_pred(head, p));
        let inside = f
            .block(it.test)
            .succs
            .iter()
            .position(|&to| c.is_in(to, l))
            .expect("goes on");
        let mut exits = Vec::new();
        for &b in blocks.iter().filter(|&&b| b != it.test) {
            for i in 0..f.block(b).succs.len() {
                let to = f.block(b).succs[i];
                if number_of(to).is_none() && it.turns > 1 {
                    exits.push((f.split_edge(b, to), to));
                }
            }
        }
        let phis = f.block(head).phis.clone();
        let mut values: Vec<V> = (phis.iter())
            .map(|&phi| f.incoming_or_zero(phi, from_ahead))
            .collect();
        let mut at = it.ahead;
        for _ in 1..it.turns {
            let first = f.blocks.len() as B;
            let copy_of = |b: B| first + number_of(b).expect("is in the loop") as B;
            copier.begin();
            (phis.iter().zip(&values)).for_each(|(&phi, &value)| copier.note(phi, value));
            for &b in blocks {
                let new = f.new_block();
                let old = f.block(b);
                let preds = if b == head {
                    vec![at]
                } else {
                    old.preds.iter().map(|&p| copy_of(p)).collect()
                };
                *f.block_mut(new) = Block {
                    preds,
                    is_cold: old.is_cold,
                    has_avx2: old.has_avx2,
                    done: old.done,
                    scope: old.scope,
                    ..Block::default()
                };
            }
            f.replace_succ(at, head, first);
            for &b in &blocks[1..] {
                for i in 0..f.block(b).phis.len() {
                    let phi = f.block(b).phis[i];
                    let new = f.new_phi(copy_of(b), f.ty(phi));
                    (f.known[new], f.rank[new]) = (f.known[phi], f.rank[phi]);
                    copier.note(phi, new);
                }
            }
            for &b in blocks {
                for i in 0..f.block(b).insts.len() {
                    let v = f.block(b).insts[i];
                    let new = copier.inst(f, v, copy_of(b));
                    f.rank[new] = f.rank[v];
                }
                for i in 0..f.block(b).succs.len() {
                    let (to, new) = (f.block(b).succs[i], copy_of(b));
                    if to == head {
                        f.block_mut(new).succs.push(head);
                    } else if number_of(to).is_some() {
                        f.block_mut(new).succs.push(copy_of(to));
                    } else if let Some(&(_, exit)) = exits.iter().find(|it| it.0 == to) {
                        let between = f.new_block();
                        f.block_mut(between).is_cold = f.block(to).is_cold;
                        f.link(new, between);
                        f.jump(between, exit);
                    }
                }
            }
            let end = f.last(copy_of(it.test));
            f.insts[end] = Inst::new(JMP, VOID, 0, 0, 0, 0);
            for &b in &blocks[1..] {
                for i in 0..f.block(b).phis.len() {
                    let (phi, new) = (f.block(b).phis[i], f.block(copy_of(b)).phis[i]);
                    for index in 0..f.block(b).preds.len() as u32 {
                        let value = copier.value(f, f.incoming(phi, index));
                        f.set_incoming(new, index, value);
                    }
                }
            }
            for &v in needed {
                let copy = copier.value(f, v);
                repair.set(f, copy_of(f.block_of[v]), v, copy);
            }
            for (value, &phi) in values.iter_mut().zip(&phis) {
                let next = f.incoming_or_zero(phi, from_back);
                *value = copier.value(f, next);
            }
            at = copy_of(it.back);
        }
        f.replace_pred(head, it.ahead, at);
        (phis.iter().zip(values)).for_each(|(&phi, value)| f.set_incoming(phi, from_ahead, value));
        f.only_go_to(it.test, 1 - inside);
    }
}

/// Uses have been counted, and loops are in shape. A sweep has to follow.
pub(super) fn unroll_loops(f: &mut Func, c: &Cfg, world: &World<'_>, aim: Aim) -> bool {
    if c.is_irreducible || c.loops.is_empty() || c.loops.len() >= 0xffff || f.flags & FN_TWICE != 0
    {
        return false;
    }
    f.find_ranks(c);
    let (count, frees_slots) = (f.insts.len(), aim == Aim::FreeSlots);
    let mut it = Unroller {
        f,
        c,
        world,
        copier: Copier::default(),
        shorts: Vec::new(),
        becomes: vec![Becomes::NotKnown; count],
        seen: Vec::new(),
        stamp: 0,
        shifts_bytes: false,
    };
    it.shorts = (0..c.loops.len() as u32).map(|l| it.as_short(l)).collect();
    if it.shorts.iter().all(Option::is_none) {
        return false;
    }
    for l in 0..c.loops.len() {
        if let Some(short) = it.shorts[l] {
            let cost = it
                .cost_of_turn(l as u32, aim)
                .saturating_mul(short.turns)
                .min(TOO_MUCH);
            let mut insts = c.loops[l].blocks.iter().flat_map(|&b| &it.f.block(b).insts);
            let moves_bytes = it.shifts_bytes
                && short.turns <= 8
                && cost <= 80
                && insts.any(|&v| matches!((it.f.at(v).op, it.f.at(v).x), (LOAD | STORE, I8 | U8)));
            it.shorts[l] = Some(Short {
                cost,
                moves_bytes,
                ..short
            });
        }
    }
    let most = if frees_slots { 400 } else { MOST_TO_UNROLL };
    let holds_slots = if frees_slots {
        it.find_what_holds_slots(most)
    } else {
        Vec::new()
    };
    let (users, mut repair) = (it.f.users(c), Repair::default());
    let (mut has_to_wait, mut chosen) = (vec![false; c.loops.len()], Vec::new());
    for (l, around) in c.loops.iter().enumerate() {
        let short = it.shorts[l]
            .filter(|it| it.cost <= most && (it.moves_bytes || holds_slots.get(l) != Some(&false)));
        let is_meant = short.is_some() && !has_to_wait[l] && may!(it.f, "unroll {l}");
        if let (true, Some(short)) = (is_meant, short) {
            chosen.push((l as u32, short, it.needed_behind(l as u32, short, &users)));
        }
        if let Some(parent) = has_to_wait.get_mut(around.parent as usize) {
            *parent |= is_meant;
        }
        if has_to_wait[l] && around.parent != NONE {
            has_to_wait[around.parent as usize] = true;
        }
    }
    if chosen.is_empty() {
        return false;
    }
    for (l, short, needed) in chosen {
        it.unroll(l, short, &needed, &mut repair);
    }
    repair.finish(it.f);
    true
}
