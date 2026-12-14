//! For values that are computed in several places since blocks have been copied.
use super::cfg::{Cfg, Lists};
use super::func::*;
use crate::ir::*;
use bun_sort::SortByNumber;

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
    pub(super) fn finish(self, f: &mut Func) -> Cfg {
        self.finish_with(f, None)
    }
    /// The copies may have made ways that do not meet again soon. `former` has been the shape of the function.
    pub(super) fn finish_with(mut self, f: &mut Func, former: Option<&Cfg>) -> Cfg {
        let c = Cfg::of(f);
        if self.values.is_empty() {
            return c;
        }
        let count = f.insts.len();
        self.var_of.resize(count, NONE);
        let mut it = Localizer {
            c: &c,
            former,
            has_avx2_in_places: f.has_proofs || c.order.iter().any(|&b| f.block(b).has_avx2),
            places: self.places_of_blocks(f, &c),
            var_of: self.var_of,
            origins: vec![None; count],
            local: vec![Local::default(); count],
            stamp: LASTS,
            handed_over: Vec::new(),
            stack: Vec::new(),
        };
        for &b in &c.order {
            it.stamp += 1;
            let old = core::mem::take(&mut f.block_mut(b).insts);
            for i in 0..f.block(b).phis.len() {
                let phi = f.block(b).phis[i];
                it.set(f, b, phi, phi);
            }
            let (mut results, mut has_begun_to_set) = (Vec::new(), false);
            for (i, &v) in old.iter().enumerate() {
                if f.at(v).op != PART && !has_begun_to_set {
                    results.drain(..).for_each(|v| it.set(f, b, v, v));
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
        if let Some(former) = former {
            it.hand_over(f, former);
        }
        super::rename::rename(f, &c);
        c
    }
    /// By block: itself and those with a copy of it.
    fn places_of_blocks(&self, f: &Func, c: &Cfg) -> Lists {
        let mut home_of_var = vec![0; f.vars.len()];
        for &v in &self.values {
            home_of_var[self.var_of[v as usize] as usize] = f.block_of[v];
        }
        let mut pairs = Vec::new();
        for &b in &c.order {
            pairs.push([b, b]);
            for d in f.block(b).insts.iter().map(|&v| f.at(v)) {
                if d.op == SET && pairs.last() != Some(&[home_of_var[d.a as usize], b]) {
                    pairs.push([home_of_var[d.a as usize], b]);
                }
            }
        }
        Lists::of(f.blocks.len(), &pairs)
    }
}

const LASTS: u32 = 1;

/// What stands for a value.
#[derive(Copy, Clone, Default)]
struct Local {
    v: V,
    /// Of the visit to a block, or `LASTS` for all that `block` dominates.
    stamp: u32,
    block: B,
}

#[derive(Copy, Clone, Default, PartialEq)]
enum Relation {
    #[default]
    None,
    /// It is one of the values, or made of them.
    Depends,
    /// By way of a variable of its own.
    IsHandedOver,
}

#[derive(Copy, Clone, Default)]
struct Origin {
    relation: Relation,
    /// The first block that has all that it is made of.
    home: B,
    /// How many others have to hand over their values.
    levels: u8,
    /// The index of the last block that sets one of the values.
    last_change: u32,
    may_need_avx2: bool,
}

impl Origin {
    fn new(depends: bool) -> Origin {
        let relation = [Relation::None, Relation::Depends][depends as usize];
        Origin {
            relation,
            ..Origin::default()
        }
    }
    fn depends(&self) -> bool {
        self.relation != Relation::None
    }
}

struct Localizer<'a> {
    c: &'a Cfg,
    former: Option<&'a Cfg>,
    has_avx2_in_places: bool,
    places: Lists,
    var_of: Vec<u32>,
    origins: Vec<Option<Origin>>,
    local: Vec<Local>,
    stamp: u32,
    /// The home, and what floats but has a variable, which saves those of what it is made of.
    handed_over: Vec<[u32; 2]>,
    stack: Vec<V>,
}

impl Localizer<'_> {
    fn set(&self, f: &mut Func, b: B, of: V, value: V) {
        if let Some(&var) = self.var_of.get(of as usize).filter(|&&it| it != NONE) {
            f.append(b, Inst::new(SET, VOID, 0, var, value, 0));
        }
    }
    fn origin_of_floating(&mut self, f: &mut Func, v: V) -> Origin {
        const MOST_LEVELS: u8 = 2;
        let operands = || (f.operands(v)).filter_map(|it| self.origins[f.find(it) as usize]);
        let mut it = Origin::new(operands().any(|it| it.depends()));
        let Some(former) = self.former else {
            return it;
        };
        let homes = operands().map(|it| it.home);
        it.home = homes.max_by_key(|&b| former.height(b)).unwrap_or(0);
        it.may_need_avx2 = (self.has_avx2_in_places && (f.ty(v) >= V128 || f.at(v).op == INSN))
            || operands().any(|it| it.may_need_avx2);
        if !it.depends() {
            return it;
        }
        let places = self.places.at(it.home).iter().copied();
        let above = places.reduce(|a, b| self.c.common_dominator(a, b));
        for from in operands().filter(|it| it.depends()) {
            let is_open = above.is_some_and(|it| from.last_change >= self.c.index[it as usize]);
            let levels = from.levels.saturating_add((from.home != it.home) as u8);
            it.levels = it.levels.max(is_open as u8 * levels);
            it.last_change = it.last_change.max(from.last_change);
        }
        if it.levels >= MOST_LEVELS
            && !it.may_need_avx2
            && f.at(v).op != CMP
            && !former.heads_loop(it.home)
            && may!(f, "hand over {v}")
        {
            let var = f.new_var(f.ty(v));
            f.known_of_vars.push((var, f.known[v]));
            self.var_of[v as usize] = var;
            self.handed_over.push([it.home, v]);
            (it.levels, it.last_change) = (0, self.last_index(it.home));
            it.relation = Relation::IsHandedOver;
        }
        it
    }
    fn last_index(&self, home: B) -> u32 {
        let places = self.places.at(home).iter();
        places.fold(0, |last, &b| last.max(self.c.index[b as usize]))
    }
    fn hand_over(&mut self, f: &mut Func, former: &Cfg) {
        let mut all = core::mem::take(&mut self.handed_over);
        all.sort_by_number(|&[home, _]| (former.height(home), home));
        for neighbours in all.chunk_by(|a, b| a[0] == b[0]) {
            let home = neighbours[0][0];
            for i in 0..self.places.at(home).len() {
                let b = self.places.at(home)[i];
                self.stamp += 1;
                let end = f.block_mut(b).insts.pop().expect("has an end");
                for &[_, v] in neighbours {
                    let value = self.local_as_in(f, b, home, v);
                    self.set(f, b, v, value);
                }
                f.block_mut(b).insts.push(end);
            }
        }
    }
    fn origin(&mut self, f: &mut Func, v: V) -> Origin {
        self.stack.push(v);
        while let Some(&top) = self.stack.last() {
            if self.origins[top as usize].is_some() {
                self.stack.pop();
            } else if !f.at(top).floats() {
                let home = if top == 0 { 0 } else { f.block_of[top] };
                self.origins[top as usize] = Some(Origin {
                    home,
                    last_change: self.last_index(home),
                    ..Origin::new(self.var_of[top as usize] != NONE)
                });
            } else {
                let count = self.stack.len();
                let operands = f.operands(top).map(|it| f.find(it));
                self.stack
                    .extend(operands.filter(|&it| self.origins[it as usize].is_none()));
                if self.stack.len() == count {
                    self.origins[top as usize] = Some(self.origin_of_floating(f, top));
                }
            }
        }
        self.origins[v as usize].unwrap_or_default()
    }
    fn local(&mut self, f: &mut Func, b: B, v: V) -> V {
        self.local_as_in(f, b, b, v)
    }
    /// `b` has all that `home` has.
    fn local_as_in(&mut self, f: &mut Func, b: B, home: B, v: V) -> V {
        let v = f.find(v);
        if !self.origin(f, v).depends() {
            return v;
        }
        let is_done = |it: &Self, v: V| {
            let local = it.local[v as usize];
            it.origins[v as usize].is_some_and(|it| !it.depends())
                || local.stamp == it.stamp
                || (local.stamp == LASTS && it.c.dominates(local.block, b))
        };
        self.stack.push(v);
        while let Some(&top) = self.stack.last() {
            if is_done(self, top) {
                self.stack.pop();
                continue;
            }
            let origin = self.origins[top as usize].unwrap_or_default();
            let is_made_here = match f.at(top).floats() {
                true => origin.relation != Relation::IsHandedOver || origin.home == home,
                false => origin.home == b,
            };
            self.local[top as usize] = if !is_made_here {
                self.get(f, b, top, origin.home)
            } else if f.at(top).floats() {
                let count = self.stack.len();
                for it in f.operands(top).map(|it| f.find(it)) {
                    if !is_done(self, it) {
                        self.stack.push(it);
                    }
                }
                if self.stack.len() != count {
                    continue;
                }
                let (mut stamp, mut block) = (LASTS, 0);
                let d = f.with_operands(top, |f, it| {
                    let it = f.find(it);
                    if self.origins[it as usize].is_some_and(|it| !it.depends()) {
                        return it;
                    }
                    let local = self.local[it as usize];
                    stamp = stamp.max(local.stamp);
                    if self.c.dominates(block, local.block) {
                        block = local.block;
                    }
                    local.v
                });
                let v = f.intern(d);
                Local { v, stamp, block }
            } else {
                let (v, stamp, block) = (top, self.stamp, b);
                Local { v, stamp, block }
            };
        }
        self.local[v as usize].v
    }
    /// As early as it is the same.
    fn get(&self, f: &mut Func, b: B, of: V, home: B) -> Local {
        let places = self.places.at(home);
        let is_settled = |b: B| !places.iter().any(|&it| self.c.dominates(b, it));
        let (mut block, lasts) = (b, is_settled(b));
        while lasts && block != 0 && is_settled(self.c.idom(block)) {
            block = self.c.idom(block);
        }
        let d = Inst::new(GET, f.ty(of), 0, self.var_of[of as usize], 0, 0);
        let v = match block == b {
            true => f.append(b, d),
            false => f.insert_at_end(block, d),
        };
        f.known[v] = f.known[of];
        let stamp = if lasts { LASTS } else { self.stamp };
        Local { v, stamp, block }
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
