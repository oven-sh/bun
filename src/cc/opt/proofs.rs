//! A program may use instructions for features that it has not asked for, where it knows that the processor has them.
use super::cfg::Cfg;
use super::func::*;
use super::rename::keep_in_memory;
use crate::features::{AVX, AVX2, BMI, BMI2, FMA, Features, WITH_AVX512F};
use crate::ir::*;

pub(super) fn needed_for_type(ty: u8) -> u64 {
    match ty {
        V256 => AVX as u64,
        V512 => WITH_AVX512F as u64,
        _ => 0,
    }
}

impl Func {
    /// What follows is sure to run.
    pub(super) fn is_passed(&self, v: V) -> bool {
        let d = self.at(v);
        match d.op {
            CALL => d.fl & IS_SURE_TO_RETURN != 0,
            INSN => d.x as u32 & P_STAYS == 0,
            _ => true,
        }
    }
    fn proven_by(&self, v: V) -> u64 {
        match self.at(v) {
            d if (d.op, d.x) == (PROOF, 0) => d.imm() as u64 & !(self.features as u64),
            _ => 0,
        }
    }
    pub(super) fn proof_of(features: u64, may_be_idle: bool) -> Inst {
        let (low, high) = (features as u32, (features >> 32) as u32);
        Inst::new(PROOF, VOID, may_be_idle as u8, 0, low, high)
    }
    fn is_sure_to_end(&self, c: &Cfg, l: u32) -> bool {
        let blocks = c.loops[l as usize].blocks.iter().map(|&b| self.block(b));
        self.flags & (FN_MAY_NOT_END | FN_LABELADDR) == 0
            && (blocks.clone()).any(|it| it.succs.iter().any(|&to| !c.is_in(to, l)))
            && !blocks.flat_map(|it| &it.insts).any(|&v| self.may_wait(v))
    }
    /// As far ahead as they are sure to come.
    pub(super) fn move_proofs(&mut self, c: &Cfg) {
        if !self.has_proofs {
            return;
        }
        let mut coming = vec![0; self.blocks.len()];
        let mut goes_on = vec![false; self.blocks.len()];
        let mut own = vec![0; self.blocks.len()];
        let ends: Vec<bool> = (0..c.loops.len() as u32)
            .map(|l| self.is_sure_to_end(c, l))
            .collect();
        for &b in &c.order {
            let (it, at) = (self.block(b), b as usize);
            let passed = it.insts.iter().take_while(|&&v| self.is_passed(v));
            let (count, all) = passed.fold((0, 0), |n, &v| (n.0 + 1, n.1 | self.proven_by(v)));
            let may_go_round = |&to: &B| {
                c.index[to as usize] <= c.index[at]
                    && (c.is_irreducible || !ends[c.loop_of[to as usize] as usize])
            };
            goes_on[at] = count == it.insts.len()
                && !it.succs.is_empty()
                && !it.succs.iter().any(may_go_round);
            (own[at], coming[at]) = (all, if goes_on[at] { u64::MAX } else { all });
        }
        let mut has_changed = true;
        while core::mem::take(&mut has_changed) {
            for &b in c.order.iter().rev().filter(|&&b| goes_on[b as usize]) {
                let succs = self.block(b).succs.iter();
                let behind = succs.fold(u64::MAX, |all, &to| all & coming[to as usize]);
                let now = own[b as usize] | behind;
                has_changed |= core::mem::replace(&mut coming[b as usize], now) != now;
            }
        }
        for &b in &c.order {
            let mut known = if b == 0 {
                0
            } else {
                self.block(c.idom(b)).proven
            };
            let news = coming[b as usize] & !known;
            known |= news;
            let mut insts = core::mem::take(&mut self.block_mut(b).insts);
            let mut mentioned = known | self.features as u64;
            insts.retain(|&v| {
                let (d, proven) = (self.at(v), self.proven_by(v));
                let is_news = d.imm() as u64 & !mentioned != 0 || proven & !known != 0;
                known |= proven;
                mentioned |= (d.op == PROOF) as u64 * d.imm() as u64;
                d.op != PROOF || is_news
            });
            (self.block_mut(b).insts, self.block_mut(b).proven) = (insts, known);
            if news != 0 {
                let params = self.block(b).insts.iter();
                let at = params.take_while(|&&v| self.at(v).op == PARAM).count();
                self.insert(b, at, Func::proof_of(news, false));
            }
        }
        self.proven_on_entry = coming[0];
    }
    /// That is only good until blocks change.
    pub(super) fn forget_what_is_proven(&mut self) {
        if self.has_proofs {
            self.blocks.iter_mut().for_each(|it| it.proven = 0);
        }
    }
    /// Where a variable only waits to be used, the processor may have no register for it.
    pub(super) fn keep_in_memory_what_may_not_fit(&mut self, c: &Cfg) {
        if !self.has_proofs {
            return;
        }
        self.move_proofs(c);
        let lacks = |b: B, ty: u8| {
            let insts = self.block(b).insts.iter();
            let mut insts = insts.skip_while(|&&v| self.at(v).op == PARAM);
            let news = insts.next().map_or(0, |&v| self.proven_by(v));
            let known = if b == 0 {
                0
            } else {
                self.features_in(c.idom(b))
            };
            needed_for_type(ty) & !(self.features as u64 | known | news) != 0
        };
        let (mut stays, mut seen_for) =
            (vec![false; self.vars.len()], vec![NONE; self.blocks.len()]);
        let is_wide = |&var: &u32| !self.fits_in(self.vars[var as usize], 0);
        for var in (0..self.vars.len() as u32).filter(is_wide) {
            let first_use = |b: B| {
                let mut insts = self.block(b).insts.iter().map(|&v| self.at(v));
                insts
                    .find(|d| matches!(d.op, GET | SET) && d.a == var)
                    .map(|d| d.op)
            };
            let reads = c.order.iter().filter(|&&b| first_use(b) == Some(GET));
            let mut work: Vec<B> = reads.copied().collect();
            while let Some(b) = work.pop() {
                if core::mem::replace(&mut seen_for[b as usize], var) != var {
                    stays[var as usize] |= lacks(b, self.vars[var as usize]);
                    let preds = self.block(b).preds.iter();
                    work.extend(preds.filter(|&&it| first_use(it) != Some(SET)));
                }
            }
        }
        self.forget_what_is_proven();
        keep_in_memory(self, c, &stays);
    }
    /// For a function that is not going to be inlined.
    pub(super) fn take_over_what_is_proven_on_entry(&mut self, c: &Cfg) {
        self.move_proofs(c);
        self.forget_what_is_proven();
        if !self.is_arm64() {
            self.features |= self.proven_on_entry as Features & (AVX | AVX2 | BMI | BMI2 | FMA);
        }
    }
    /// Afterwards what a block says is proven holds from its start.
    pub(super) fn drop_proofs(&mut self, mut c: Cfg) -> Cfg {
        if !self.has_proofs {
            return c;
        }
        for &b in &c.order {
            let mut b = b;
            while let Some(stop) = self.block(b).insts.iter().position(|&v| !self.is_passed(v))
                && let behind = &self.block(b).insts[stop..]
                && let Some(proof) = behind.iter().position(|&v| self.proven_by(v) != 0)
            {
                let rest = self.split_block(b, stop + proof);
                self.jump(b, rest);
                b = rest;
            }
        }
        c = c.renewed(self);
        self.move_proofs(&c);
        let (insts, is_arm64) = (&self.insts, self.is_arm64());
        for it in &mut self.blocks {
            it.insts.retain(|&v| insts[v].op != PROOF);
            it.has_avx2 |= !is_arm64 && it.proven & AVX2 as u64 != 0;
        }
        c
    }
    /// What the processor has wherever the block ends.
    pub(super) fn features_in(&self, b: B) -> u64 {
        let it = self.block(b);
        self.features as u64
            | self.proven_on_entry
            | it.proven
            | (it.has_avx2 as u64 * (AVX | AVX2) as u64)
    }
}
