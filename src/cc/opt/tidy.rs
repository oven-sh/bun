//! Fewer blocks.
use super::cfg::Cfg;
use super::func::*;

impl Func {
    pub(super) fn incoming_or_zero(&mut self, phi: V, index: u32) -> V {
        match self.incoming(phi, index) {
            0 => self.zero(self.ty(phi)),
            v => v,
        }
    }
    /// With the only block to which it leads, and to which nothing else leads.
    fn merge(&mut self, b: B, next: B) {
        for phi in core::mem::take(&mut self.block_mut(next).phis) {
            let v = self.incoming_or_zero(phi, 0);
            self.replace(phi, v);
        }
        let it = core::mem::take(self.block_mut(next));
        it.insts.iter().for_each(|&v| self.block_of[v] = b);
        it.succs
            .iter()
            .for_each(|&to| self.replace_pred(to, next, b));
        let block = self.block_mut(b);
        block.insts.pop();
        block.insts.extend(it.insts);
        block.succs = it.succs;
        block.is_cold |= it.is_cold;
        block.has_avx2 |= it.has_avx2;
        block.done |= it.done;
        block.context *= (block.context == it.context) as u32;
    }
    /// What leads to the block, which does nothing but choose among values for the next one, goes there at once.
    fn skip(&mut self, b: B, next: B) -> bool {
        let index = self.index_of_pred(next, b);
        let passed_on = |phi: V| {
            let phis = self.block(next).phis.iter();
            phis.filter(|&&it| self.find(self.incoming(it, index)) == phi)
                .count()
        };
        let is_chosen_here = |v: V| self.at(v).op == PHI && self.block_of[v] == b;
        if (self.block(b).phis.iter()).any(|&phi| passed_on(phi) != self.uses[phi] as usize) {
            return false;
        }
        let chosen: Vec<(V, V)> = (self.block(next).phis.iter())
            .map(|&phi| (phi, self.find(self.incoming(phi, index))))
            .filter(|it| is_chosen_here(it.1))
            .collect();
        for i in 0..self.block(b).preds.len() {
            let p = self.block(b).preds[i];
            self.add_pred(next, p, index);
            self.replace_succ(p, b, next);
            let last = self.block(next).preds.len() as u32 - 1;
            for &(phi, from) in &chosen {
                self.set_incoming(phi, last, self.incoming(from, i as u32));
            }
        }
        self.detach(b);
        self.block_mut(b).preds.clear();
        true
    }
}

/// Uses have just been counted. Edges may have gone since `c` has been made.
pub(super) fn tidy(f: &mut Func, order: &[B], c: &Cfg) -> bool {
    let mut has_changed = false;
    for &b in order {
        while let [next] = f.block(b).succs[..]
            && f.end(b).op == JMP
            && next != b
        {
            if f.block(next).preds.len() == 1 {
                f.merge(b, next);
                has_changed = true;
                continue;
            }
            if f.block(b).insts.len() == 1
                && f.block(b).preds.len() > 1
                && !c.heads_loop(next)
                && !c.heads_loop(b)
                && !c.is_irreducible
            {
                has_changed |= f.skip(b, next);
            }
            break;
        }
    }
    has_changed
}

/// One block ahead of each loop leads into it, and one at its end leads back.
pub(super) fn shape_loops(f: &mut Func, c: &Cfg) -> bool {
    let mut has_changed = false;
    for head in c.loops.iter().map(|it| it.header) {
        for goes_back in [false, true] {
            let preds = f.block(head).preds.iter().copied();
            let is_meant =
                |&p: &B| (p as usize) < c.index.len() && c.dominates(head, p) == goes_back;
            let those: Vec<B> = preds.filter(is_meant).collect();
            if those.len() > 1 {
                f.gather(&those, head);
                has_changed = true;
            }
        }
    }
    has_changed
}

impl Func {
    /// These predecessors meet in a new block first.
    pub(super) fn gather(&mut self, preds: &[B], to: B) -> B {
        let meeting = self.new_block();
        let indices: Vec<u32> = preds.iter().map(|&p| self.index_of_pred(to, p)).collect();
        self.block_mut(meeting).preds = preds.to_vec();
        self.block_mut(meeting).scope = self.block(to).scope;
        self.add_pred(to, meeting, indices[0]);
        let last = self.block(to).preds.len() as u32 - 1;
        for i in 0..self.block(to).phis.len() {
            let phi = self.block(to).phis[i];
            let values: Vec<V> = indices.iter().map(|&it| self.incoming(phi, it)).collect();
            if values.iter().any(|&it| it != values[0]) {
                let chosen = self.phi_of(meeting, self.ty(phi), &values);
                self.known[chosen] = self.known[phi];
                self.set_incoming(phi, last, chosen);
            }
        }
        for &p in preds {
            self.remove_pred(to, p);
            self.replace_succ(p, to, meeting);
        }
        self.append(meeting, Inst::new(JMP, crate::ir::VOID, 0, 0, 0, 0));
        self.block_mut(meeting).succs.push(to);
        meeting
    }
}
