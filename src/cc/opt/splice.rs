//! Copies the blocks of a function into another.
use super::World;
use super::cfg::Cfg;
use super::func::*;
use crate::ir::*;

pub(super) struct Splice<'a> {
    pub(super) to: &'a mut Func,
    from: &'a Func,
    /// What is copied is made simpler, if there is one.
    world: Option<&'a World<'a>>,
    pub(super) values: Vec<V>,
    blocks: Vec<B>,
    slots: Vec<u32>,
    first_scope: u32,
    stack: Vec<V>,
    /// The blocks that return, and what.
    pub(super) returns: Vec<(B, [V; 4])>,
    pub(super) cost: i32,
    pub(super) branches: bool,
    is_cold: bool,
}

pub(super) const COST_OF_INST: i32 = 5;
pub(super) const COST_OF_CALL: i32 = 25;

/// Of what floats.
pub(super) fn cost_of_value(f: &Func, v: V) -> i32 {
    let d = f.at(v);
    let is_free = match d.op {
        ADD => d.ty == I64 && (d.fl & POINTS != 0 || f.at(d.b).op == CONST),
        SHL => d.ty == I64 && f.constant(d.b).is_some_and(|it| it <= 3),
        ZEXT | TRUNC => true,
        _ => d.arity() == 0 && d.op != INSN,
    };
    if is_free { 0 } else { COST_OF_INST }
}

pub(super) fn cost_of_inst(f: &Func, d: &Inst) -> i32 {
    match d.op {
        PARAM | PART | PROOF | ASSUME | JMP | RET | STOP | FENCE | ASM => 0,
        LOAD | STORE if f.at(f.parts_of_address(d.a).0).op == SLOT => 0,
        CALL => COST_OF_CALL + COST_OF_INST * (d.c as i32 + 1),
        COPY | ZERO => COST_OF_INST * (d.c as i32 / 8).clamp(1, 8),
        SWITCH if d.c > 3 => COST_OF_INST * (4 + (d.c as i32).min(32) / 2),
        SWITCH => COST_OF_INST * 2 * d.c as i32,
        _ => COST_OF_INST,
    }
}

impl<'a> Splice<'a> {
    /// The outermost scope comes to lie in `scope`.
    pub(super) fn new(
        to: &'a mut Func,
        from: &'a Func,
        world: Option<&'a World<'a>>,
        scope: (u32, Begins),
        is_cold: bool,
    ) -> Splice<'a> {
        let first_scope = to.scopes.len() as u32;
        to.scopes
            .extend(from.scopes.iter().map(|&it| (it.0 + first_scope, it.1)));
        to.scopes[first_scope as usize] = scope;
        Splice {
            to,
            from,
            world,
            values: vec![0; from.insts.len()],
            blocks: vec![NONE; from.blocks.len()],
            slots: vec![NONE; from.slots.len()],
            first_scope,
            stack: Vec::new(),
            returns: Vec::new(),
            cost: 0,
            branches: false,
            is_cold,
        }
    }
    pub(super) fn copy_of_slot(&self, slot: u32) -> Option<u32> {
        Some(self.slots[slot as usize]).filter(|&it| it != NONE)
    }
    fn slot(&mut self, slot: u32) -> u32 {
        if self.slots[slot as usize] == NONE {
            let mut it = self.from.slots[slot as usize];
            it.scope += self.first_scope;
            if self.world.is_some() {
                it.home = Home::Frame;
            }
            self.slots[slot as usize] = self.to.slots.len() as u32;
            self.to.slots.push(it);
        }
        self.slots[slot as usize]
    }
    /// All operands have been copied.
    fn copy_of(&mut self, v: V) -> Inst {
        let (from, mut d) = (self.from, *self.from.at(v));
        let at = self.to.extra.n();
        let value = |it: V| self.values[from.find(it) as usize];
        match d.op {
            SLOT => d.a = self.slot(d.a),
            CALL => {
                let words = from.extra.slice(d.b, d.b + WORDS_OF_CALL);
                (self.to.extra).extend(&[
                    words[0],
                    words[1],
                    words[2] + self.first_scope,
                    words[3],
                ]);
                for &[it, place, size] in from.arguments(v) {
                    self.to.extra.extend(&[value(it), place, size]);
                }
                d.a = if d.x & CALL_DIRECT == 0 {
                    value(d.a)
                } else {
                    d.a
                };
                d.b = at;
            }
            INSN | RET => {
                from.operands(v)
                    .for_each(|it| self.to.extra.push(value(it)));
                if d.op == INSN {
                    let types = d.b + d.c;
                    self.to
                        .extra
                        .extend(from.extra.slice(types, types + 1 + from.extra[types] / 256));
                }
                d.b = at;
            }
            VCONST => {
                self.to.extra.extend(from.extra.slice(d.b, d.b + d.c));
                d.b = at;
            }
            _ => {
                let n = d.arity();
                if n >= 1 {
                    d.a = value(d.a);
                }
                if n >= 2 {
                    d.b = value(d.b);
                }
                if n >= 3 {
                    d.c = value(d.c);
                }
                if d.op == SWITCH {
                    self.to
                        .extra
                        .extend(from.extra.slice(d.b, d.b + d.c * WORDS_OF_RANGE));
                    d.b = at;
                }
            }
        }
        d
    }
    fn note(&mut self, old: V, new: V) {
        self.values[old as usize] = new;
        if self.world.is_none() {
            (self.to.uses[new], self.to.rank[new]) = (self.from.uses[old], self.from.rank[old]);
        }
    }
    fn value(&mut self, v: V) -> V {
        let from = self.from;
        let v = from.find(v);
        if self.values[v as usize] != 0 || v == 0 {
            return self.values[v as usize];
        }
        self.stack.push(v);
        while let Some(&top) = self.stack.last() {
            let count = self.stack.len();
            let operands = from.operands(top).map(|it| from.find(it));
            self.stack
                .extend(operands.filter(|&it| self.values[it as usize] == 0));
            if self.stack.len() != count {
                continue;
            }
            self.stack.pop();
            if self.values[top as usize] != 0 {
                continue;
            }
            debug_assert!(from.at(top).floats(), "{top}");
            let (d, before) = (self.copy_of(top), self.to.insts.n());
            let new = match self.world {
                None => self.to.intern(d),
                Some(world) if d.op == LOAD => world
                    .constant_at(self.to, &d)
                    .unwrap_or_else(|| self.to.intern(d)),
                Some(_) => self.to.remake(d),
            };
            if new >= before {
                self.cost += cost_of_value(self.to, new);
            }
            self.note(top, new);
        }
        self.values[v as usize]
    }
    fn block(&mut self, b: B) -> B {
        if self.blocks[b as usize] == NONE {
            let (new, it) = (self.to.new_block(), self.from.block(b));
            self.blocks[b as usize] = new;
            let block = self.to.block_mut(new);
            (block.label, block.done, block.has_avx2) = (it.label, it.done, it.has_avx2);
            block.is_cold = it.is_cold || self.is_cold;
            block.scope = it.scope.map(|it| it + self.first_scope);
        }
        self.blocks[b as usize]
    }
    /// The number of the only successor that can be reached.
    fn only_way(&self, d: &Inst) -> Option<usize> {
        match d.op {
            BR => Some((self.to.constant(d.a)? == 0) as usize),
            SWITCH => {
                let (value, mut ranges) = (
                    self.to.constant(d.a)?,
                    (0..d.c).map(|i| self.to.range(d, i)),
                );
                let hit = ranges.find(|it| (it.0..=it.1).contains(&value));
                Some(hit.map_or(0, |it| it.2 as usize))
            }
            _ => None,
        }
    }

    /// Returns the first block, unless it costs too much. `order` has each block behind those that dominate it.
    pub(super) fn run(&mut self, order: &[B], limit: &dyn Fn(bool) -> i32) -> Option<B> {
        let from = self.from;
        let (mut is_done, mut open) = (vec![false; from.blocks.len()], Vec::new());
        let (mut origins, mut operands, first) = (Vec::new(), Vec::new(), self.block(0));
        for &b in order {
            let (new, it) = (self.blocks[b as usize], from.block(b));
            is_done[b as usize] = true;
            if new == NONE {
                continue;
            }
            origins.resize(self.to.blocks.len() - first as usize, NONE);
            let is_open = it.preds.iter().any(|&p| !is_done[p as usize] || p == b);
            for &phi in &it.phis {
                let (ty, known) = (from.ty(phi), from.known[phi]);
                if is_open {
                    let made = self.to.push(Inst::new(PHI, ty, 0, 0, 0, 0), new);
                    self.to.block_mut(new).phis.push(made);
                    self.to.known[made] = known;
                    self.note(phi, made);
                    continue;
                }
                operands.clear();
                for i in 0..self.to.block(new).preds.len() {
                    let p = origins[(self.to.block(new).preds[i] - first) as usize];
                    operands.push(self.value(from.incoming(phi, from.index_of_pred(b, p))));
                }
                let made = match operands[0] {
                    0 if operands.len() == 1 => self.to.zero(ty),
                    only if only != 0 && operands.iter().all(|&it| it == only) => only,
                    _ => {
                        let made = self.to.phi_of(new, ty, &operands);
                        let all = operands.iter().map(|&it| match it {
                            0 => Known::exactly(0),
                            _ => self.to.known[it],
                        });
                        self.to.known[made] =
                            all.reduce(Known::or).map_or(known, |it| it.and(known));
                        made
                    }
                };
                self.note(phi, made);
            }
            if is_open {
                open.push(b);
            }
            origins[(new - first) as usize] = b;
            for &v in &it.insts {
                if self.values[v as usize] != 0 {
                    continue;
                }
                for it in from.operands(v) {
                    self.value(it);
                }
                let mut d = self.copy_of(v);
                if let Some(world) = self.world {
                    if d.op == RET {
                        let mut values = [0; 4];
                        values[..d.c as usize].copy_from_slice(self.to.extra.slice(d.b, d.b + d.c));
                        self.returns.push((new, values));
                        continue;
                    } else if let Some(only) = self.only_way(&d) {
                        let to = self.block(it.succs[only]);
                        self.to.jump(new, to);
                        continue;
                    } else if d.op == LOAD
                        && let Some(value) = world.constant_at(self.to, &d)
                    {
                        self.values[v as usize] = value;
                        continue;
                    } else if d.op == CALL && self.has_better_arguments(v) {
                        d.fl &= !KEPT;
                    }
                    if !it.is_cold {
                        self.cost += cost_of_inst(self.to, &d);
                        self.branches |= d.op == SWITCH
                            || (d.op == BR && !it.succs.iter().any(|&to| from.never_returns(to)));
                    }
                }
                let made = self.to.append(new, d);
                self.to.known[made] = self.to.known[made].and(from.known[v]);
                self.note(v, made);
                if d.ends_block() {
                    for &succ in &it.succs {
                        let to = self.block(succ);
                        self.to.link(new, to);
                    }
                }
            }
            if self.cost > limit(self.branches) {
                return None;
            }
        }
        for b in open {
            let new = self.blocks[b as usize];
            for (i, &phi) in from.block(b).phis.iter().enumerate() {
                operands.clear();
                for i in 0..self.to.block(new).preds.len() {
                    let p = origins[(self.to.block(new).preds[i] - first) as usize];
                    operands.push(self.value(from.incoming(phi, from.index_of_pred(b, p))));
                }
                let (made, at) = (self.to.block(new).phis[i], self.to.extra.n());
                self.to.extra.extend(&operands);
                (self.to.insts[made].a, self.to.insts[made].b) = (at, operands.len() as u32);
            }
        }
        (self.cost <= limit(self.branches)).then_some(first)
    }
    /// More is known about them than where they come from.
    fn has_better_arguments(&self, call: V) -> bool {
        let is_fixed =
            |f: &Func, v: V| matches!(f.at(f.parts_of_address(v).0).op, CONST | GADDR | SLOT);
        let mut all = self.from.operands(call).map(|it| self.from.find(it));
        all.any(|it| is_fixed(self.to, self.values[it as usize]) && !is_fixed(self.from, it))
    }
}

impl Func {
    fn never_returns(&self, b: B) -> bool {
        self.end(b).op == STOP
    }
    /// The same without what is not in use, and with the blocks in order.
    pub(super) fn compacted(&self, c: &Cfg) -> Func {
        let used = self.uses.all().iter().filter(|&&it| it != 0).count();
        let mut to = Func::new(used * 2 + 64);
        (to.flags, to.features, to.symbol) = (self.flags, self.features, self.symbol);
        to.keeps_off_floats = self.keeps_off_floats;
        (to.has_learned, to.learns_nothing) = (self.has_learned, self.learns_nothing);
        (to.has_proofs, to.proven_on_entry) = (self.has_proofs, self.proven_on_entry);
        to.places_of_labels.clone_from(&self.places_of_labels);
        (to.target, to.incoming) = (self.target, self.incoming);
        let mut it = Splice::new(&mut to, self, None, self.scopes[0], false);
        for &b in &c.order {
            it.block(b);
        }
        it.run(&c.order, &|_| i32::MAX);
        to
    }
}
