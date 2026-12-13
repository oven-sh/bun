//! Puts functions in the place of their calls.
use super::cfg::{Cfg, frequencies};
use super::func::*;
use super::splice::*;
use super::traits::*;
use super::{Wish, World};
use crate::features::STRICT;
use crate::ir::*;

/// A function that may be inlined. Its blocks are in order.
pub(super) struct Callee {
    pub(super) f: Func,
    pub(super) wish: Wish,
    /// If nothing is known about the arguments.
    pub(super) cost: i32,
    /// Without its one call there is no need for it.
    pub(super) is_called_once: bool,
}

pub(super) const MOST_FOR_SEVERAL_CALLS: i32 = 2500;
pub(super) const MOST_FOR_ONLY_CALL: i32 = 15000;
const MOST_VALUES: u32 = 400_000;
const MOST_LEVELS: usize = 6;

impl Func {
    pub(super) fn can_be_inlined(&self, c: &Cfg) -> bool {
        const OBSTACLES: u32 = FN_VARARG | FN_ALLOCA | FN_LABELADDR | FN_ENTRY_POINT | FN_TWICE;
        let looks_into_frame = |&v: &V| {
            self.at(v).op == LOAD && self.at(self.parts_of_address(self.at(v).a).0).op == FRAMEADDR
        };
        let mut insts = c.order.iter().flat_map(|&b| &self.block(b).insts);
        self.flags & OBSTACLES == 0
            && !c.is_irreducible
            && self.symbol != NONE
            && !(self.flags & FN_FRAME != 0 && insts.any(looks_into_frame))
    }
    fn bytes_of_slots(&self) -> u64 {
        self.slots.iter().map(|it| it.size as u64).sum()
    }
    /// For those of each callee, and for all together. They take up room during the other calls as well, which may lead back here.
    pub(super) fn most_bytes_of_slots(&self) -> [u64; 2] {
        let own = self.bytes_of_slots();
        match self.flags & FN_ENTRY_POINT {
            0 => [(own * 2).max(256), own * 4 + 1024],
            _ => [u64::MAX; 2],
        }
    }
    fn makes_one_call_that_may_lead_back(&self, world: &World<'_>) -> bool {
        let insts = self.blocks.iter().flat_map(|it| &it.insts);
        let calls = insts.map(|&v| self.at(v)).filter(|d| d.op == CALL);
        let leading_on = calls.filter(|d| world.traits_of(d).fl & IS_DESCRIBED == 0);
        leading_on.count() == 1
    }
    /// Uses have been counted.
    pub(super) fn cost(&self, c: &Cfg) -> i32 {
        let floats = (1..self.insts.n()).filter(|&v| self.uses[v] != 0 && self.at(v).floats());
        let rest = c.order.iter().flat_map(|&b| &self.block(b).insts);
        floats.map(|v| cost_of_value(self, v)).sum::<i32>()
            + rest.map(|&v| cost_of_inst(self, self.at(v))).sum::<i32>()
    }
    pub(super) fn bytes_on_stack(&self, &[value, place, size]: &[u32; 3]) -> u32 {
        match place % A_FPR / A_BYTE {
            _ if place >= A_COPY => size,
            0 => self.bytes_of(self.ty(value)),
            bytes => bytes,
        }
    }
    /// What a register of the same kind holds.
    fn converted(&mut self, v: V, ty: u8) -> Option<V> {
        Some(match (self.ty(v), ty) {
            (from, _) if from == ty => v,
            (I32, I64) => self.un(ZEXT, I64, 0, v),
            (I64, I32) => self.un(TRUNC, I32, 0, v),
            (F80, _) | (_, F80) => return None,
            (F32.., F32..) => self.un(BITCAST, ty, 0, v),
            _ => return None,
        })
    }
    /// Returns the first of the new blocks.
    fn inline(
        &mut self,
        call: V,
        callee: &Func,
        world: &World<'_>,
        limit: &dyn Fn(bool) -> i32,
    ) -> Option<B> {
        let (d, b) = (*self.at(call), self.block_of[call]);
        let arguments: Vec<[u32; 3]> = self.arguments(call).to_vec();
        let (scope, is_cold) = (self.extra[d.b + 2], self.block(b).is_cold);
        let at = self
            .block(b)
            .insts
            .iter()
            .position(|&it| it == call)
            .expect("is there");
        let parts = self.block(b).insts[at + 1..].iter().copied();
        let mut results: Vec<V> = parts.take_while(|&it| self.at(it).op == PART).collect();
        let behind = at + 1 + results.len();
        results.extend((d.ty != VOID).then_some(call));
        let begins = match d.x & CALL_TAIL {
            0 => Begins::InlinedFunction,
            _ => Begins::Successor,
        };
        let mut it = Splice::new(self, callee, Some(world), (scope, begins), is_cold);
        it.cost = -COST_OF_CALL - COST_OF_INST * (d.c as i32 + 1);
        let (is_on_stack, mut loads) = (|place: u32| place >= A_STACK, Vec::new());
        for &v in &callee.block(0).insts {
            let parameter = callee.at(v);
            if parameter.op != PARAM {
                continue;
            }
            let offset_in = |it: &[u32; 3]| (parameter.a & A_OFFSET).wrapping_sub(it[1] & A_OFFSET);
            let is_it = |a: &&[u32; 3]| match a[1] {
                ..A_STACK => a[1] == parameter.a,
                _ => is_on_stack(parameter.a) && offset_in(a) < it.to.bytes_on_stack(a),
            };
            let argument = arguments.iter().find(is_it)?;
            let (value, size) = (it.to.find(argument[0]), callee.bytes_of(parameter.x));
            if is_on_stack(parameter.a)
                && offset_in(argument) + size > it.to.bytes_on_stack(argument)
            {
                return None;
            }
            let value = if argument[1] >= A_COPY {
                let from = it.to.plus(value, offset_in(argument) as i64);
                let load = Inst::new(LOAD, parameter.ty, parameter.x, from, 0, 0).with(STAYS);
                loads.push(it.to.push(load, b));
                it.to.known[loads[loads.len() - 1]] = it.to.known_of(&load);
                loads[loads.len() - 1]
            } else if is_on_stack(parameter.a) && size < callee.bytes_of(it.to.ty(value)) {
                if it.to.ty(value) > F64 {
                    return None;
                }
                it.to.part_of(value, offset_in(argument), parameter.x)
            } else {
                it.to.converted(value, parameter.ty)?
            };
            it.values[v as usize] = value;
        }
        let order: Vec<B> = (0..callee.blocks.len() as B).collect();
        let first = it.run(&order, limit)?;
        let mut ahead = Vec::new();
        for (slot, number) in callee.slots.iter().zip(0..) {
            let (Home::Incoming(start), Some(new)) = (slot.home, it.copy_of_slot(number)) else {
                continue;
            };
            if slot.align > 16 {
                return None;
            }
            for &[value, place, size] in arguments.iter().filter(|it| is_on_stack(it[1])) {
                let (offset, value) = ((place & A_OFFSET).wrapping_sub(start), it.to.find(value));
                if offset >= slot.size {
                    continue;
                }
                let to = it.to.slot(new);
                let to = it.to.plus(to, offset as i64);
                let room = (slot.size - offset).min(it.to.bytes_on_stack(&[value, place, size]));
                let mt = match (it.to.ty(value), room) {
                    (..=I64, 1) => U8,
                    (..=I64, 2 | 3) => U16,
                    (I64, 4..8) => I32,
                    (ty, _) => ty,
                };
                ahead.push(match place >= A_COPY {
                    true => Inst::new(COPY, VOID, 0, to, value, size.min(room)),
                    false if callee.bytes_of(mt) > room => return None,
                    false => Inst::new(STORE, VOID, mt, to, it.to.converted(value, vt_of(mt))?, 0),
                });
            }
        }
        let returns = core::mem::take(&mut it.returns);
        let mut values = Vec::new();
        for &result in &results {
            let (ty, number) = (
                self.ty(result),
                if result == call { 0 } else { self.at(result).b },
            );
            let of = |f: &mut Func, v: V| {
                if v == 0 {
                    Some(f.zero(ty))
                } else {
                    f.converted(v, ty)
                }
            };
            let all = returns.iter().map(|it| of(self, it.1[number as usize]));
            values.push(all.collect::<Option<Vec<V>>>()?);
        }
        let rest = self.split_block(b, behind);
        self.block_mut(rest).scope = Some(scope);
        self.block_mut(b).insts.truncate(at);
        self.block_mut(b).insts.extend(loads);
        for it in ahead {
            self.append(b, it);
        }
        self.jump(b, first);
        returns.iter().for_each(|it| self.jump(it.0, rest));
        for (result, values) in results.into_iter().zip(values) {
            let ty = self.ty(result);
            let value = match values[..] {
                [] => self.zero(ty),
                [only] => only,
                _ => self.phi_among(rest, &values),
            };
            self.replace(result, value);
        }
        self.keeps_off_floats |= callee.keeps_off_floats;
        self.has_proofs |= callee.has_proofs;
        self.has_learned |= callee.has_learned;
        self.flags |= callee.flags
            & (FN_256 | FN_512 | FN_STRICT | FN_FLOATS | FN_ASKS_WHAT_IS_KNOWN)
            | callee.flags & (FN_LOOPS | FN_ASM | FN_MAY_NOT_END | FN_FRAME | FN_KEEPS_FRAME);
        Some(first)
    }
}

/// With floating point numbers.
fn is_lax(f: &Func) -> bool {
    f.flags & (FN_STRICT | FN_FLOATS) == FN_FLOATS
}

pub(super) fn inline_calls<'a>(
    f: &mut Func,
    c: &Cfg,
    world: &World<'_>,
    callee_named: &dyn Fn(u32) -> Option<&'a Callee>,
    [most_bytes, most_bytes_together]: [u64; 2],
) -> bool {
    let often = frequencies(f, c);
    let is_open = |f: &Func, v: V| {
        let d = f.at(v);
        d.op == CALL && d.x & (CALL_DIRECT | CALL_TWICE) == CALL_DIRECT && d.fl & KEPT == 0
    };
    let mut work = Vec::new();
    for &b in c.order.iter().rev() {
        let calls = f.block(b).insts.iter().rev().filter(|&&v| is_open(f, v));
        work.extend(calls.map(|&v| (v, often[b as usize], c.depth(b) != 0, 0)));
    }
    let must_leave = |f: &Func, v: V| f.at(v).x & CALL_TAIL != 0;
    // What has been inlined, and into which of these.
    let mut history = vec![(f.symbol, 0)];
    while let Some((call, often, is_in_loop, origin)) = work.pop() {
        let d = *f.at(call);
        let callee = callee_named(d.a);
        // A function that inlines this one may have a frame pointer anyway.
        if callee.is_some_and(|it| it.f.flags & FN_FRAME != 0)
            && f.flags & (FN_FRAME | FN_ALLOCA) == 0
        {
            continue;
        }
        if must_leave(f, call) && origin != 0 {
            continue;
        }
        f.insts[call].fl |= KEPT;
        let Some(callee) = callee else {
            continue;
        };
        let levels = core::iter::successors(Some(origin), |&it| (it != 0).then(|| history[it].1));
        let bytes = callee.f.bytes_of_slots();
        if callee.wish == Wish::Never
            || callee.f.features & !(f.features | STRICT) != 0
            || (callee.f.flags | f.flags) & FN_STRICT != 0 && (is_lax(&callee.f) || is_lax(f))
            || (must_leave(f, call) && !f.may_choose_to_leave())
            || (callee.f.flags & FN_MUST_LEAVE != 0 && !must_leave(f, call))
            || (callee.f.flags & FN_KEEPS_FRAME != 0 && f.flags & FN_MUST_LEAVE != 0)
            || f.insts.n() > MOST_VALUES
            || ((bytes > most_bytes || (bytes != 0 && f.bytes_of_slots() > most_bytes_together))
                && !f.makes_one_call_that_may_lead_back(world))
            || levels.clone().any(|it| history[it].0 == d.a)
            || levels.count() >= MOST_LEVELS
        {
            continue;
        }
        let is_cold = often < 0.02
            || f.block(f.block_of[call]).is_cold
            || world.traits_of(&d).fl & (IS_COLD | NEVER_RETURNS) != 0;
        let usual = match callee.wish {
            _ if is_cold => 45,
            wish if wish == Wish::Hinted || often >= 8.0 => 325,
            _ if is_in_loop => 225,
            _ if often < 0.25 => 80,
            _ => 150,
        };
        let more = match callee.is_called_once && origin == 0 {
            true if is_cold => 300,
            true => MOST_FOR_ONLY_CALL,
            false => 0,
        };
        let limit = |branches: bool| more + usual + if branches { 0 } else { usual / 2 };
        let tells = |v: V| {
            let (v, ty) = (f.find(v), f.ty(v));
            f.known[v] != Known::nothing(ty.min(I64))
        };
        let saved = COST_OF_CALL + COST_OF_INST * (d.c as i32 + 1);
        if callee.cost - saved > limit(false) && !f.operands(call).any(tells) {
            continue;
        }
        if !may!(f, "inline {call}") {
            continue;
        }
        let (blocks, scopes, values) = (f.blocks.len(), f.scopes.len(), f.insts.n());
        let Some(first) = f.inline(call, &callee.f, world, &limit) else {
            f.blocks.truncate(blocks);
            f.scopes.truncate(scopes);
            f.uses.slice_mut(values, f.insts.n()).fill(0);
            continue;
        };
        history.push((d.a, origin));
        let new = f.blocks[first as usize..].iter().rev().skip(1);
        let calls = new
            .flat_map(|it| it.insts.iter().rev())
            .filter(|&&v| is_open(f, v));
        work.extend(calls.map(|&v| (v, often, is_in_loop, history.len() - 1)));
    }
    history.len() > 1
}
