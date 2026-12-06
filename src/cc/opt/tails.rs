//! Calls with which a function ends.
use super::World;
use super::alias::Objects;
use super::cfg::Cfg;
use super::func::*;
use super::library::{MEMCPY, MEMMOVE, MEMSET, STRCPY};
use super::repair::Copier;
use crate::abi::{BYTES_OF_HOME_ON_WINDOWS, parts_of_result};
use crate::ir::*;
use crate::target::Convention;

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
    /// If that is all that happens behind the block.
    fn returned_behind(&mut self, mut b: B, copier: &mut Copier) -> Option<Vec<V>> {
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
            let acts = |&&it: &&V| self.at(it).op != ASSUME;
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
    /// The last one of the block, if what follows it may as well come first.
    fn last_call_of_itself(&self, b: B) -> Option<V> {
        let (_, insts) = self.block(b).insts.split_last()?;
        let is_it = |&v: &V| self.at(v).op == CALL && self.at(v).callee() == self.symbol;
        let at = insts.iter().rposition(is_it)?;
        let (call, d) = (insts[at], self.at(insts[at]));
        let may_come_first = |&v: &V| {
            matches!(self.at(v).op, ASSUME | PART)
                || (d.fl & PURE != 0
                    && self.is_removable(v)
                    && !self.operands(v).any(|it| self.comes_of(it, call)))
        };
        (d.x & !CALL_MULTI == CALL_DIRECT && insts[at + 1..].iter().all(may_come_first))
            .then_some(call)
    }
}

/// Whether a callee can do without the frame of the caller.
struct Slots<'a> {
    objects: Option<Objects<'a>>,
    get_around: bool,
}

impl<'a> Slots<'a> {
    /// Uses have been counted.
    fn of(f: &Func, c: &Cfg, world: &'a World<'a>) -> Slots<'a> {
        let mut all = (1..f.insts.n())
            .filter(|&v| f.at(v).op == SLOT && f.uses[v] != 0)
            .peekable();
        let objects = all.peek().map(|_| Objects::of(f, c, world));
        Slots {
            get_around: objects
                .as_ref()
                .is_some_and(|it| all.any(|v| it.escapes(v))),
            objects,
        }
    }
    fn are_hidden_from(&self, f: &Func, call: V) -> bool {
        let is_lent = |it: &Objects<'_>| f.operands(call).any(|v| f.at(it.root(f, v)).op == SLOT);
        !self.get_around && !self.objects.as_ref().is_some_and(is_lent)
    }
}

/// The callees return to the caller of the function. Uses have been counted.
pub(super) fn leave_by_calls(f: &mut Func, c: &Cfg, world: &World<'_>) {
    let home = match f.target.convention() {
        Convention::WindowsX64 | Convention::WindowsArm64 if f.flags & FN_VARARG != 0 => return,
        Convention::WindowsX64 => BYTES_OF_HOME_ON_WINDOWS,
        _ => 0,
    };
    if f.flags & (FN_ALLOCA | FN_FRAME | FN_ENTRY_POINT | FN_TWICE) != 0 {
        return;
    }
    let (mut slots, mut copier) = (None, Copier::default());
    for &b in &c.order {
        let (insts, acts) = (&f.block(b).insts, |&it: &V| {
            !matches!(f.at(it).op, ASSUME | PART)
        });
        let Some(at) = insts[..insts.len() - 1].iter().rposition(acts) else {
            continue;
        };
        let (call, d) = (insts[at], *f.at(insts[at]));
        if d.op != CALL || d.x & CALL_TWICE != 0 || f.extra[d.b] > home {
            continue;
        }
        let Some(returned) = f.returned_behind(b, &mut copier) else {
            continue;
        };
        let first = (f.general_arguments(call).next())
            .filter(|_| matches!(world.traits_of(&d).is, MEMCPY | MEMMOVE | MEMSET | STRCPY));
        if (f.are_results_of(call, &returned) || first.is_some_and(|it| returned == [it.1]))
            && (slots.get_or_insert_with(|| Slots::of(f, c, world))).are_hidden_from(f, call)
            && may!(f, "tail {call}")
        {
            (f.insts[call].fl, f.insts[call].x) = (TAIL, d.x & !CALL_MULTI);
            f.stop_at(b, at + 1);
        }
    }
}

/// A loop takes the place of the calls of itself. Uses have been counted. A sweep has to follow.
pub(super) fn save_recursion(f: &mut Func, c: &Cfg, world: &World<'_>) -> bool {
    let calls: Vec<(B, V)> = (c.order.iter())
        .filter_map(|&b| Some((b, f.last_call_of_itself(b)?)))
        .collect();
    if calls.is_empty() || !f.can_be_inlined(c) || f.flags & FN_FRAME != 0 {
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
            || !slots.are_hidden_from(f, call)
        {
            continue;
        }
        let Some(returned) = f.returned_behind(block, &mut copier) else {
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
            && (op == NOP || how == NOP || op == how)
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
