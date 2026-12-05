//! For values that are computed in several places since blocks have been copied.
use super::cfg::Cfg;
use super::func::*;
use crate::ir::*;

#[derive(Default)]
pub(super) struct Repair {
    /// By value.
    var_of: Vec<u32>,
    values: Vec<V>,
}

impl Repair {
    /// The variable that all places are to set. That of the value itself is seen to.
    pub(super) fn var_for(&mut self, f: &mut Func, v: V) -> u32 {
        if self.var_of.len() <= v as usize {
            self.var_of.resize(f.insts.len(), NONE);
        }
        if self.var_of[v as usize] == NONE {
            self.var_of[v as usize] = f.new_var(f.ty(v));
            f.known_of_vars.push((self.var_of[v as usize], f.known[v]));
            self.values.push(v);
        }
        self.var_of[v as usize]
    }
    /// At the end of the block.
    pub(super) fn set(&mut self, f: &mut Func, b: B, v: V, copy: V) {
        let var = self.var_for(f, v);
        f.insert_at_end(b, Inst::new(SET, VOID, 0, var, copy, 0));
    }
    /// Returns the shape of the function. A sweep has to follow.
    pub(super) fn finish(mut self, f: &mut Func) -> Cfg {
        let c = Cfg::of(f);
        if self.values.is_empty() {
            return c;
        }
        let count = f.insts.len();
        self.var_of.resize(count, NONE);
        let mut it = Localizer {
            var_of: self.var_of,
            depends: vec![None; count],
            local: vec![(0, 0); count],
            stamp: 0,
            stack: Vec::new(),
        };
        for &b in &c.order {
            it.stamp += 1;
            let old = core::mem::take(&mut f.block_mut(b).insts);
            for i in 0..f.block(b).phis.len() {
                it.set_own(f, b, f.block(b).phis[i]);
            }
            let (mut results, mut has_begun_to_set) = (Vec::new(), false);
            for (i, &v) in old.iter().enumerate() {
                if f.at(v).op != PART && !has_begun_to_set {
                    results.drain(..).for_each(|v| it.set_own(f, b, v));
                    // All that follows means what the variables have been so far.
                    has_begun_to_set = f.at(v).op == SET;
                    for &v in &old[i..if has_begun_to_set { old.len() } else { i + 1 }] {
                        each_operand!(f, v, |operand| it.local(f, b, operand));
                    }
                }
                if f.at(v).ends_block() {
                    for i in 0..f.block(b).succs.len() {
                        let to = f.block(b).succs[i];
                        let index = f.index_of_pred(to, b);
                        for at in 0..f.block(to).phis.len() {
                            let phi = f.block(to).phis[at];
                            let value = it.local(f, b, f.incoming(phi, index));
                            f.set_incoming(phi, index, value);
                        }
                    }
                }
                f.block_mut(b).insts.push(v);
                results.push(v);
            }
        }
        super::rename::rename(f, &c);
        c
    }
}

struct Localizer {
    var_of: Vec<u32>,
    /// Of what floats: it is made of one of the values.
    depends: Vec<Option<bool>>,
    /// What stands for it in the block with this stamp.
    local: Vec<(u32, V)>,
    stamp: u32,
    stack: Vec<V>,
}

impl Localizer {
    fn set_own(&mut self, f: &mut Func, b: B, v: V) {
        if let Some(&var) = self.var_of.get(v as usize).filter(|&&it| it != NONE) {
            f.append(b, Inst::new(SET, VOID, 0, var, v, 0));
        }
    }
    fn depends(&mut self, f: &Func, v: V) -> bool {
        self.stack.push(v);
        while let Some(&top) = self.stack.last() {
            if self.depends[top as usize].is_some() {
                self.stack.pop();
            } else if !f.at(top).floats() {
                self.depends[top as usize] = Some(self.var_of[top as usize] != NONE);
            } else {
                let count = self.stack.len();
                let operands = f.operands(top).map(|it| f.find(it));
                self.stack
                    .extend(operands.filter(|&it| self.depends[it as usize].is_none()));
                if self.stack.len() == count {
                    let any = f
                        .operands(top)
                        .any(|it| self.depends[f.find(it) as usize] == Some(true));
                    self.depends[top as usize] = Some(any);
                }
            }
        }
        self.depends[v as usize] == Some(true)
    }
    fn local(&mut self, f: &mut Func, b: B, v: V) -> V {
        let v = f.find(v);
        if !self.depends(f, v) {
            return v;
        }
        let is_done = |it: &Self, v: V| {
            it.depends[v as usize] != Some(true) || it.local[v as usize].0 == it.stamp
        };
        self.stack.push(v);
        while let Some(&top) = self.stack.last() {
            if is_done(self, top) {
                self.stack.pop();
                continue;
            }
            let new = if f.at(top).floats() {
                let count = self.stack.len();
                for it in f.operands(top).map(|it| f.find(it)) {
                    if !is_done(self, it) {
                        self.stack.push(it);
                    }
                }
                if self.stack.len() != count {
                    continue;
                }
                let d = f.with_operands(top, |f, it| {
                    let it = f.find(it);
                    if self.depends[it as usize] == Some(true) {
                        self.local[it as usize].1
                    } else {
                        it
                    }
                });
                f.intern(d)
            } else if f.block_of[top] == b {
                top
            } else {
                let got = f.append(
                    b,
                    Inst::new(GET, f.ty(top), 0, self.var_of[top as usize], 0, 0),
                );
                f.known[got] = f.known[top];
                got
            };
            self.local[top as usize] = (self.stamp, new);
        }
        self.local[v as usize].1
    }
}

/// Copies instructions within a function.
#[derive(Default)]
pub(super) struct Copier {
    /// What stands for a value, if the stamp is that of the copy that is being made.
    copies: Vec<(u32, V)>,
    stamp: u32,
    stack: Vec<V>,
}

impl Copier {
    pub(super) fn begin(&mut self) {
        self.stamp += 1;
    }
    pub(super) fn note(&mut self, v: V, copy: V) {
        if self.copies.len() <= v as usize {
            self.copies.resize(v as usize * 2 + 16, (0, 0));
        }
        self.copies[v as usize] = (self.stamp, copy);
    }
    fn known(&self, f: &Func, v: V) -> Option<V> {
        match self.copies.get(v as usize) {
            Some(it) if it.0 == self.stamp => Some(it.1),
            _ => (!f.at(v).floats() || f.operands(v).next().is_none()).then_some(v),
        }
    }
    pub(super) fn value(&mut self, f: &mut Func, v: V) -> V {
        let v = f.find(v);
        self.stack.push(v);
        while let Some(&top) = self.stack.last() {
            if self.known(f, top).is_some() {
                self.stack.pop();
                continue;
            }
            let count = self.stack.len();
            for it in f.operands(top).map(|it| f.find(it)) {
                if self.known(f, it).is_none() {
                    self.stack.push(it);
                }
            }
            if self.stack.len() == count {
                let d = f.with_operands(top, |f, it| {
                    self.known(f, f.find(it)).expect("has been copied")
                });
                let copy = if d == *f.at(top) { top } else { f.remake(d) };
                self.note(top, copy);
            }
        }
        self.known(f, v).expect("has been copied")
    }
    /// To the end of the block.
    pub(super) fn inst(&mut self, f: &mut Func, v: V, to: B) -> V {
        let mut d = *f.at(v);
        let words = match d.op {
            CALL => WORDS_OF_CALL + d.c * 3,
            INSN => d.c + 1 + f.extra[d.b + d.c] / 256,
            RET => d.c,
            SWITCH => d.c * WORDS_OF_RANGE,
            _ => 0,
        };
        if words != 0 {
            let at = f.extra.n();
            f.extra.extend_from_within(d.b, d.b + words);
            d.b = at;
        }
        let copy = f.push(d, to);
        each_operand!(f, copy, |it| self.value(f, it));
        f.known[copy] = f.known[v].and(f.known_of(f.at(copy)));
        f.block_mut(to).insts.push(copy);
        self.note(v, copy);
        copy
    }
}
