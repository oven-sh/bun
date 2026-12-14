//! Cycles that are entered at several places become loops.
use super::cfg::{Cfg, Tangle};
use super::func::*;
use crate::ir::*;

impl Tangle for Func {
    fn join(&mut self, first: B, entries: &[(B, B)]) -> Option<B> {
        const MOST_OPERANDS: usize = 1 << 16;
        let groups = entries.chunk_by(|a, b| a.1 == b.1);
        let phis: usize = groups
            .clone()
            .map(|it| self.block(it[0].1).phis.len() + 1)
            .sum();
        if entries.is_empty() {
            return Some(first);
        } else if phis * (entries.len() + self.block(first).preds.len()) > MOST_OPERANDS {
            return None;
        }
        let (head, mut targets) = (self.new_block(), Vec::new());
        let usual = core::mem::take(&mut self.block_mut(first).preds);
        let (phis, mut numbers) = (
            core::mem::take(&mut self.block_mut(first).phis),
            vec![self.int(I32, 0); usual.len()],
        );
        usual
            .iter()
            .for_each(|&p| self.replace_succ(p, first, head));
        let it = self.block_mut(head);
        (it.preds, it.done) = (usual, CHOOSES_ENTRY);
        it.preds.extend(entries.iter().map(|it| it.0));
        for phi in phis {
            let values = self
                .extra
                .slice(self.at(phi).a, self.at(phi).a + numbers.len() as u32)
                .to_vec();
            let moved = self.phi_of(head, self.ty(phi), &values);
            self.replace(phi, moved);
        }
        let chooser = self.new_block();
        for those in groups {
            let (to, landing, at) = (those[0].1, self.new_block(), numbers.len());
            numbers.resize(at + those.len(), self.int(I32, targets.len() as i64 + 1));
            self.add_pred(to, landing, 0);
            let last = self.block(to).preds.len() as u32 - 1;
            for phi in self.block(to).phis.clone() {
                let passed = self.new_phi(head, self.ty(phi));
                for (&(from, _), i) in those.iter().zip(at as u32..) {
                    self.set_incoming(passed, i, self.incoming(phi, self.index_of_pred(to, from)));
                }
                self.set_incoming(phi, last, passed);
            }
            for &(from, _) in those {
                self.remove_pred(to, from);
                self.replace_succ(from, to, head);
            }
            self.append(landing, Inst::new(JMP, VOID, 0, 0, 0, 0));
            self.block_mut(landing).succs.push(to);
            targets.push(landing);
        }
        let number = self.phi_of(head, I32, &numbers);
        let is_other = self.truth(number);
        self.branch(head, is_other, UNLIKELY, [chooser, first]);
        let ranges = self.extra.n();
        (1..targets.len() as u32)
            .for_each(|i| self.add_range(ranges, i as i64 + 1, i as i64 + 1, i));
        match targets.len() as u32 - 1 {
            0 => self.append(chooser, Inst::new(JMP, VOID, 0, 0, 0, 0)),
            count => self.append(chooser, Inst::new(SWITCH, VOID, 0, number, ranges, count)),
        };
        targets.into_iter().for_each(|it| self.link(chooser, it));
        Some(head)
    }
}

/// A sweep has to follow.
pub(super) fn join_entries(f: &mut Func, c: &Cfg, most_nested: u32) -> bool {
    let mut new = f.clone();
    let is_done = (&mut new as &mut dyn Tangle)
        .untangle(&c.order, most_nested)
        .is_some();
    if !is_done
        || Cfg::of(&mut new)
            .loops
            .iter()
            .any(|it| it.depth > most_nested)
    {
        return false;
    }
    *f = new;
    true
}

/// Uses have been counted. No sweep may follow.
pub(super) fn find_ways_past_heads(f: &mut Func, c: &Cfg) {
    let mut users = None;
    for head in c.loops.iter().map(|it| it.header) {
        let (it, end) = (f.block(head), *f.end(head));
        let &[a, b] = &it.preds[..] else {
            continue;
        };
        if it.done & CHOOSES_ENTRY == 0 || it.insts.len() != 1 || end.op != BR {
            continue;
        }
        let (test, from) = (f.at(end.a), if c.dominates(head, a) { a } else { b });
        let (number, way) = match (test.op, test.x) {
            (CMP, C_EQ | C_NE) if f.constant(test.b) == Some(0) => {
                (test.a, (test.x == C_NE) as usize)
            }
            _ => (end.a, 1),
        };
        let index = f.index_of_pred(head, from);
        if !it.phis.contains(&number) || f.constant(f.incoming(number, index)) != Some(0) {
            continue;
        }
        let [usual, other] = [it.succs[way], it.succs[1 - way]];
        let is_on_the_way = |b: B| b != head && !c.dominates(other, b);
        if !is_on_the_way(from)
            || f.is_used_in(
                number,
                users.get_or_insert_with(|| f.users(c)),
                &is_on_the_way,
                &|_| false,
            )
        {
            continue;
        }
        f.set_incoming(number, index, 0);
        f.ways_past_heads.push([from, head, usual]);
    }
    for i in 0..f.ways_past_heads.len() {
        let [_, head, usual] = f.ways_past_heads[i];
        f.ways_past_heads[i][2] = f.split_edge(head, usual);
    }
}
