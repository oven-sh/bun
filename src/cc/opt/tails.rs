//! Calls with which a function ends.
use super::World;
use super::alias::Objects;
use super::cfg::Cfg;
use super::func::*;
use super::library::{MEMCPY, MEMMOVE, MEMSET, STRCPY};
use super::repair::Copier;
use super::traits::bit_of_argument;
use crate::abi::{ABI_MEM, parts_of_result};
use crate::ir::*;
use crate::tail_calls::{Frames, MOST_WORTH_MOVING, frames_of};

struct Site {
    block: B,
    call: V,
    /// What is yet to be put together with the result, or zero.
    rest: V,
}

impl Func {
    fn comes_of(&self, v: V, call: V) -> bool {
        let (mut work, mut steps) = (vec![v], 0);
        while let Some(v) = work.pop() {
            steps += 1;
            if v == call || steps > 64 {
                return true;
            } else if self.at(v).floats() || self.at(v).op == PART {
                work.extend(self.operands(v));
            }
        }
        false
    }
    /// The operation that puts the result of the call together with all else, and that.
    fn apart_from(&mut self, v: V, call: V, depth: u32) -> Option<(u8, V)> {
        let d = *self.at(v);
        if v == call {
            return Some((NOP, 0));
        } else if depth == 0 || !d.floats() || d.ty > I64 || d.fl & POINTS != 0 {
            return None;
        }
        let (op, inner, other) = match d.op {
            SHL => (
                MUL,
                d.a,
                self.constant(d.b)
                    .map(|by| self.int(d.ty, 1 << (by & (self.bytes_of(d.ty) as i64 * 8 - 1))))?,
            ),
            SUB => (ADD, d.a, self.un(NEG, d.ty, 0, d.b)),
            ADD | MUL | AND | OR | XOR if self.comes_of(d.a, call) => (d.op, d.a, d.b),
            ADD | MUL | AND | OR | XOR => (d.op, d.b, d.a),
            _ => return None,
        };
        if self.comes_of(other, call) {
            return None;
        }
        match self.apart_from(inner, call, depth - 1)? {
            (NOP, _) => Some((op, other)),
            (same, rest) => (same == op).then(|| (op, self.bin(op, d.ty, rest, other))),
        }
    }
    /// If that is all that happens behind the block, but for what is `idle`.
    fn returned_behind(&mut self, mut b: B, idle: &[u8], copier: &mut Copier) -> Option<Vec<V>> {
        copier.begin();
        for _ in 0..4 {
            let end = self.last(b);
            if self.at(end).op == RET {
                let mut values: Vec<V> = self.operands(end).collect();
                (values.iter_mut()).for_each(|it| *it = copier.value(self, *it));
                return Some(values);
            }
            let [to] = self.block(b).succs[..] else {
                return None;
            };
            let acts = |&&it: &&V| !idle.contains(&self.at(it).op);
            if self.block(to).insts.iter().filter(acts).count() != 1 || self.at(end).op != JMP {
                return None;
            }
            for phi in self.block(to).phis.clone() {
                let value = self.incoming_or_zero(phi, self.index_of_pred(to, b));
                let value = copier.value(self, value);
                copier.note(phi, value);
            }
            b = to;
        }
        None
    }
    /// They are what the call returns, or there are none and the results may be left where they are.
    fn are_results_of(&self, call: V, values: &[V]) -> bool {
        let d = self.at(call);
        if d.x & CALL_MULTI == 0 {
            return values == [call] || (values.is_empty() && d.ty != F80);
        }
        let mut parts = parts_of_result(self.extra[d.b + 3] as u8);
        let is_part =
            |(&v, i): (&V, u32)| (self.at(v).op, self.at(v).a, self.at(v).b) == (PART, call, i);
        match values.len() {
            0 => parts.all(|it| it.1 != F80),
            count => count == parts.count() && values.iter().zip(0..).all(is_part),
        }
    }
    /// Where the function returns them, be it that they have been known beforehand.
    fn are_left_by(&self, call: V, values: &[V], world: &World<'_>) -> bool {
        let d = self.at(call);
        let (it, first) = (world.traits_of(d), self.general_arguments(call).next());
        let returns_first = matches!(it.is, MEMCPY | MEMMOVE | MEMSET | STRCPY)
            || (self.extra[d.b + 3] == ABI_MEM as u32 && !self.is_arm64());
        let is_known = |v: V, known: Known| {
            known.lo == known.hi && self.constant(v) == Some(known.lo) && self.ty(v) == d.ty
        };
        match *values {
            _ if self.are_results_of(call, values) => true,
            [only] if returns_first && first == Some((0, only)) => true,
            [only] => world.result_of(d).is_some_and(|it| is_known(only, it)),
            _ => false,
        }
    }
    /// Where they start and end among the arguments that the function has got on the stack.
    fn bytes_to_replace(&self, call: V) -> [u32; 2] {
        let is_new = |it: &&[u32; 3]| {
            let d = self.at(it[0]);
            let is_there = d.op == PARAM
                && d.a >= A_STACK
                && (d.a ^ it[1]) & A_OFFSET == 0
                && it[1] < A_COPY
                && self.bytes_of(d.x) >= self.bytes_on_stack(it);
            it[1] >= A_STACK && !is_there
        };
        let new = self.arguments(call).iter().filter(is_new);
        let start = new.clone().map(|it| it[1] & A_OFFSET).min();
        let end = new.map(|it| (it[1] & A_OFFSET) + self.bytes_on_stack(it));
        [start.unwrap_or(0), end.max().unwrap_or(0)]
    }
    fn arguments_kept(&self, call: V, world: &World<'_>) -> impl Iterator<Item = V> {
        let d = self.at(call);
        let (keeps, returns_in_memory) = (
            world.traits_of(d).keeps,
            self.extra[d.b + 3] == ABI_MEM as u32,
        );
        let of_result = if self.is_arm64() { 8 } else { 0 };
        let is_kept = move |&&[_, place, _]: &&[u32; 3]| {
            place < A_COPY
                && keeps & bit_of_argument(place) != 0
                && !(returns_in_memory && place == of_result)
        };
        self.arguments(call).iter().filter(is_kept).map(|it| it[0])
    }
    /// By way of a call.
    pub(super) fn may_choose_to_leave(&self) -> bool {
        self.flags & (FN_ALLOCA | FN_FRAME | FN_ENTRY_POINT | FN_TWICE | FN_KEEPS_FRAME) == 0
            && !(self.flags & FN_VARARG != 0 && self.target.follows_microsoft())
    }
    /// The last one of the block, if what follows it may as well come first.
    fn last_call_of_itself(&self, b: B) -> Option<V> {
        let (_, insts) = self.block(b).insts.split_last()?;
        let is_it = |&v: &V| self.at(v).op == CALL && self.at(v).callee() == self.symbol;
        let at = insts.iter().rposition(is_it)?;
        let (call, d) = (insts[at], self.at(insts[at]));
        let may_come_first = |&v: &V| {
            matches!(self.at(v).op, ASSUME | PART)
                || (d.fl & PURE != 0
                    && self.leaves_no_trace(v)
                    && !self.operands(v).any(|it| self.comes_of(it, call)))
        };
        (d.x & !(CALL_MULTI | CALL_TAIL) == CALL_DIRECT
            && insts[at + 1..].iter().all(may_come_first))
        .then_some(call)
    }
}

/// Whether a callee can do without the frame of the caller.
struct Slots<'a> {
    objects: Option<Objects<'a>>,
    frames: Vec<Frames>,
    /// By value: the frames of the variables whose addresses it has been computed from, if these get around at all.
    tells: Vec<u64>,
    /// By block: the frames that may have been exposed at its end.
    exposed: Vec<u64>,
}

impl<'a> Slots<'a> {
    /// Uses have been counted.
    fn of(f: &Func, c: &Cfg, world: &'a World<'a>) -> Slots<'a> {
        let all = (1..f.insts.n()).filter(|&v| f.at(v).op == SLOT && f.uses[v] != 0);
        let mut it = Slots {
            objects: all.clone().next().map(|_| Objects::of(f, c, world)),
            frames: frames_of(f.scopes.iter().copied()),
            tells: Vec::new(),
            exposed: vec![0; f.blocks.len()],
        };
        if it.objects.is_some() {
            it.tells.resize(f.insts.len(), 0);
            for v in all.filter(|&v| it.objects.as_ref().is_some_and(|it| it.escapes(v))) {
                it.tells[v as usize] = it.frame_of(f, v);
            }
            it.follow_addresses(f, c, world);
        }
        it
    }
    fn root(&self, f: &Func, v: V) -> V {
        self.objects.as_ref().map_or(v, |it| it.root(f, v))
    }
    fn frame_of(&self, f: &Func, root: V) -> u64 {
        match f.at(root) {
            d if d.op == SLOT => self.frames[f.slots[d.a as usize].scope as usize].own,
            _ => 0,
        }
    }
    fn told_by(&self, f: &Func, values: impl Iterator<Item = V>) -> u64 {
        let tells = |v: V| self.tells.get(v as usize).unwrap_or(&0);
        values.fold(0, |all, v| all | tells(v) | tells(self.root(f, v)))
    }
    fn told_by_result(&self, f: &Func, v: V) -> u64 {
        let d = f.at(v);
        if !matches!(d.op, CMP | SUB) {
            return self.told_by(f, f.operands(v));
        }
        let [a, b] = [d.a, d.b].map(|it| self.root(f, it));
        match d.op {
            _ if (a == b && a != 0) || [a, b].map(|it| f.at(it).op) == [SLOT; 2] => 0,
            SUB => self.told_by(f, f.operands(v)),
            // It may be about how far the stack has grown.
            _ if d.x > C_NE => {
                self.told_by(f, f.operands(v)) | self.frame_of(f, a) | self.frame_of(f, b)
            }
            _ => self.told_by(f, f.operands(v).filter(|&it| self.may_tell_depth(f, it))),
        }
    }
    /// By being equal to something.
    fn may_tell_depth(&self, f: &Func, v: V) -> bool {
        let (d, is_slot) = (f.at(v), |it: V| f.at(self.root(f, it)).op == SLOT);
        match d.op {
            SELECT if self.tells[d.a as usize] != 0 => true,
            PHI | SELECT => !f.operands(v).any(is_slot),
            AND => !f.constant(d.b).is_some_and(|it| (0..4096).contains(&it)),
            TRUNC | ZEXT | SEXT => self.may_tell_depth(f, d.a),
            _ => !is_slot(v),
        }
    }
    fn follow_addresses(&mut self, f: &Func, c: &Cfg, world: &World<'_>) {
        let mut has_changed = true;
        while core::mem::take(&mut has_changed) {
            for v in (1..f.insts.n()).filter(|&v| f.uses[v] != 0 && f.at(v).floats()) {
                let more = self.told_by_result(f, v) & !self.tells[v as usize];
                self.tells[v as usize] |= more;
                has_changed |= more != 0;
            }
        }
        if self.tells.iter().all(|&it| it == 0) {
            return;
        }
        for &b in &c.order {
            for &v in f.block(b).phis.iter().chain(&f.block(b).insts) {
                self.exposed[b as usize] |= match f.at(v).op {
                    CALL => self.told_by(f, f.arguments_kept(v, world)),
                    COPY => 0,
                    LOAD | STORE | ZERO | PREFETCH | ATOMIC | CMPXCHG => {
                        self.told_by(f, f.operands(v).skip(1))
                    }
                    _ => self.told_by(f, f.operands(v)),
                };
            }
        }
        has_changed = true;
        while core::mem::take(&mut has_changed) {
            for &b in &c.order {
                let (known, from) = (self.exposed[b as usize], f.block(b).preds.iter());
                let all = from.fold(known, |all, &it| all | self.exposed[it as usize]);
                self.exposed[b as usize] = all;
                has_changed |= all != known;
            }
        }
    }
    fn are_hidden_from(&self, f: &Func, b: B, call: V) -> bool {
        let d = f.at(call);
        let passed = f.arguments(call).iter().filter(|it| it[1] < A_COPY);
        let mut all = (passed.map(|it| it[0])).chain((d.x & CALL_DIRECT == 0).then_some(d.a));
        let (told, is_slot) = (self.told_by(f, all.clone()), |v: V| f.at(v).op == SLOT);
        let is_lent = |it: &Objects<'_>| all.any(|v| is_slot(it.root(f, v)));
        (told | self.exposed[b as usize] & self.frames[f.extra[d.b + 2] as usize].open) == 0
            && !self.objects.as_ref().is_some_and(is_lent)
    }
}

/// The callees return to the caller of the function. Uses have been counted.
pub(super) fn leave_by_calls(f: &mut Func, c: &Cfg, world: &World<'_>) {
    let may_choose = f.may_choose_to_leave();
    if !may_choose && f.flags & FN_MUST_LEAVE == 0 {
        return;
    }
    let room = f.incoming * (f.flags & FN_VARARG == 0) as u32;
    let (mut slots, mut copier) = (None, Copier::default());
    for &b in &c.order {
        let (insts, acts) = (&f.block(b).insts, |&it: &V| {
            !matches!(f.at(it).op, PROOF | ASSUME | PART)
        });
        let Some(at) = insts[..insts.len() - 1].iter().rposition(acts) else {
            continue;
        };
        let (call, d) = (insts[at], *f.at(insts[at]));
        if d.op != CALL || d.x & CALL_TWICE != 0 || f.extra[d.b] > room {
            continue;
        }
        let returned = f.returned_behind(b, &[PROOF, ASSUME], &mut copier);
        let leaves = if d.x & CALL_TAIL != 0 {
            returned.is_some() || f.end(b).op == STOP
        } else {
            may_choose
                && f.extra[d.b] <= MOST_WORTH_MOVING
                && (d.x & CALL_DIRECT == 0 || world.link.defines(d.a))
                && returned.is_some_and(|it| f.are_left_by(call, &it, world))
                && (slots.get_or_insert_with(|| Slots::of(f, c, world))).are_hidden_from(f, b, call)
                && may!(f, "tail {call}")
        };
        if leaves {
            (f.insts[call].fl, f.insts[call].x) = (TAIL, d.x & !CALL_MULTI);
            [f.extra[d.b + 2], f.extra[d.b]] = f.bytes_to_replace(call);
            f.stop_at(b, at + 1);
        }
    }
}

/// A loop takes the place of the calls of itself. Uses have been counted. A sweep has to follow.
pub(super) fn save_recursion(f: &mut Func, c: &Cfg, world: &World<'_>) -> bool {
    let calls: Vec<(B, V)> = (c.order.iter())
        .filter_map(|&b| Some((b, f.last_call_of_itself(b)?)))
        .collect();
    if calls.is_empty() || !f.can_be_inlined(c) || f.flags & (FN_FRAME | FN_KEEPS_FRAME) != 0 {
        return false;
    }
    let slots = Slots::of(f, c, world);
    let is_parameter = |f: &Func, v: V| f.at(v).op == PARAM;
    let parameters: Vec<V> = (f.block(0).insts.iter().copied())
        .filter(|&it| is_parameter(f, it))
        .collect();
    let returns: Vec<V> = (c.order.iter().map(|&b| f.last(b)))
        .filter(|&it| f.at(it).op == RET)
        .collect();
    let (mut sites, mut how, mut copier) = (Vec::new(), NOP, Copier::default());
    for (block, call) in calls {
        let is_passed = |&it: &V| {
            let fits = |a: &[u32; 3]| a[1] == f.at(it).a && f.ty(a[0]) == f.ty(it);
            f.arguments(call).iter().any(fits)
        };
        if f.arguments(call).iter().any(|it| it[1] >= A_STACK)
            || !parameters.iter().all(is_passed)
            || !slots.are_hidden_from(f, block, call)
        {
            continue;
        }
        let Some(returned) = f.returned_behind(block, &[ASSUME], &mut copier) else {
            continue;
        };
        let is_always =
            |v: V| f.at(v).op == CONST && returns.iter().all(|&it| f.operands(it).eq([v]));
        let parts = match returned[..] {
            _ if f.are_results_of(call, &returned) => Some((NOP, 0)),
            [only] if is_always(only) => Some((NOP, 0)),
            [only] => f.apart_from(only, call, 8),
            _ => None,
        };
        if let Some((op, rest)) = parts
            && (op == NOP || ((how == NOP || op == how) && f.flags & FN_MUST_LEAVE == 0))
            && may!(f, "recursion {call}")
        {
            how = if op == NOP { how } else { op };
            sites.push(Site { block, call, rest });
        }
    }
    if sites.is_empty() {
        return false;
    }
    let head = f.split_block(0, 0);
    let mut insts = core::mem::take(&mut f.block_mut(head).insts);
    insts.retain(|&v| !is_parameter(f, v));
    f.block_mut(head).insts = insts;
    let first: Vec<V> = parameters
        .iter()
        .map(|&it| f.append(0, *f.at(it)))
        .collect();
    f.jump(0, head);
    for it in &mut sites {
        it.block = if it.block == 0 { head } else { it.block };
        let mut insts = core::mem::take(&mut f.block_mut(it.block).insts);
        let at = insts.iter().position(|&v| v == it.call).expect("is there");
        let behind = insts.split_off(at);
        insts.extend(
            behind[1..behind.len() - 1]
                .iter()
                .filter(|&&v| !matches!(f.at(v).op, ASSUME | PART)),
        );
        f.block_mut(it.block).insts = insts;
        for to in core::mem::take(&mut f.block_mut(it.block).succs) {
            f.remove_pred(to, it.block);
        }
    }
    sites.iter().for_each(|it| f.jump(it.block, head));
    for (&old, new) in parameters.iter().zip(first) {
        let passed = |it: &Site| {
            f.arguments(it.call)
                .iter()
                .find(|a| a[1] == f.at(old).a)
                .expect("is passed")[0]
        };
        let values: Vec<V> = [new].into_iter().chain(sites.iter().map(passed)).collect();
        let phi = f.phi_of(head, f.ty(old), &values);
        (f.known[new], f.known[phi]) = (f.known[old], f.known[old]);
        f.replace(old, phi);
    }
    if let Some(ty) = sites.iter().find(|it| it.rest != 0).map(|it| f.ty(it.rest)) {
        let so_far = f.new_phi(head, ty);
        let nothing = f.int(ty, if how == AND { -1 } else { (how == MUL) as i64 });
        f.set_incoming(so_far, 0, nothing);
        for (it, i) in sites.iter().zip(1..) {
            let more = if it.rest == 0 {
                so_far
            } else {
                f.bin(how, ty, so_far, it.rest)
            };
            f.set_incoming(so_far, i, more);
        }
        for it in returns {
            each_operand!(f, it, |old| f.bin(how, ty, so_far, old));
        }
    }
    f.flags |= FN_LOOPS | FN_MAY_NOT_END;
    true
}
