//! Where the baseline keeps variables.
use crate::ir::*;
use crate::util::*;
use bun_sort::SortByNumber;

/// What variables may get: integers, then floating point numbers.
#[derive(Copy, Clone)]
pub(crate) struct Registers {
    /// What no call preserves.
    pub(crate) temps: [u64; 2],
    pub(crate) between_calls: [u64; 2],
    pub(crate) of_no_argument: [u64; 2],
    pub(crate) saved: [u64; 2],
    /// Of what is saved as a whole.
    pub(crate) widest_saved: u8,
    /// With an even number saved so far, and with an odd one.
    pub(crate) weight_worth_saving: [u32; 2],
    pub(crate) of_argument: fn(u32) -> u8,
}

#[derive(Copy, Clone, PartialEq, Eq)]
pub(crate) enum Side {
    BelowFramePointer,
    AboveFramePointer,
}

pub(crate) struct Variables<'a> {
    pub(crate) f: &'a FnIr,
    pub(crate) vars: &'a mut UVec<Var>,
    pub(crate) scopes: &'a mut UVec<Scope>,
    pub(crate) extra: &'a UVec<u32>,
}

impl Variables<'_> {
    /// The variables that are used most get the registers. Scopes that do not overlap share them. Returns those that have to be saved.
    pub(crate) fn allocate(self, registers: &Registers, order: &mut UVec<u64>) -> u64 {
        let f = self.f;
        order.clear();
        for i in 0..f.nparams {
            let (v, place) = (
                self.extra[f.params + i * 4],
                self.extra[f.params + i * 4 + 1],
            );
            let d = &mut self.vars[v];
            d.fl |= V_PARAM;
            if place < A_STACK {
                d.hint = (registers.of_argument)(place);
                d.weight = d.weight.saturating_add(if d.weight != 0 { 16 } else { 0 });
            }
        }
        if f.flags & FN_INLINED != 0 {
            // A copy of a variable that nothing can change in the meantime is that variable.
            for v in 1..f.var1 {
                let d = self.vars[v];
                if d.same != 0
                    && self.vars[d.same].fl
                        & if d.mt == AGG {
                            V_ESCAPES
                        } else {
                            V_ADDR | V_VOLATILE
                        }
                        == 0
                {
                    self.vars[v].fl |= V_SAME | V_FIXED;
                    order.push(v as u64);
                }
            }
            for &v in order.all() {
                let d = self.vars[v as u32];
                let (mut of, mut into) = (d.same, d.off as u32);
                while self.vars[of].fl & V_SAME != 0 {
                    into += self.vars[of].off as u32;
                    of = self.vars[of].same;
                }
                self.vars[of].weight = self.vars[of].weight.saturating_add(d.weight);
                self.vars[of].fl |= d.fl & V_ZEXT;
                (
                    self.vars[v as u32].scope,
                    self.vars[v as u32].addrs,
                    self.vars[v as u32].weight,
                ) = (of, into, 0);
            }
            order.clear();
        }
        let mut used = 0;
        if f.flags & FN_ASM != 0 {
            for s in (f.scope0 + 1..f.scope1).rev() {
                let d = self.scopes[s];
                self.scopes[d.parent].down |= d.own | d.down;
            }
            let all = self.scopes[f.scope0];
            // What calls `main` knows nothing of global register variables.
            used = match f.flags & FN_ENTRY_POINT {
                0 => all.down & !all.own,
                _ => all.down | all.own,
            } & (registers.saved[0] | registers.saved[1]);
        }
        if f.flags & FN_TWICE == 0 {
            for v in 1..f.var1 {
                let d = &self.vars[v];
                if d.fl & (V_ADDR | V_VOLATILE) == 0
                    && d.mt < AGG
                    && d.mt != F80
                    && d.weight != 0
                    && d.reg == NOREG
                {
                    order.push((!d.weight as u64) << 32 | v as u64);
                }
            }
        }
        order.all_mut().sort_numbers();
        for &e in order.all() {
            let d = self.vars[e as u32];
            let s = self.scopes[d.scope];
            let mut busy = s.own | s.down;
            let mut p = s.parent;
            while p != 0 {
                busy |= self.scopes[p].own;
                p = self.scopes[p].parent;
            }
            let class = (d.mt > I64) as usize;
            let saved = registers.saved[class];
            let mut room = 0;
            if s.calls == 0 {
                room = !busy & registers.between_calls[class];
            } else if d.fl & V_SHORT != 0 {
                room = !busy & registers.of_no_argument[class];
            }
            // Assembly may have taken what is meant for expressions.
            if f.flags & (FN_ASM | FN_NAKED) == FN_ASM
                && (!busy & registers.temps[class]).count_ones() <= 3
            {
                room = 0;
            }
            if room == 0 && (d.mt <= registers.widest_saved || s.calls == 0) {
                room = !busy & used & saved;
                let is_odd = (used & saved).count_ones() & 1;
                if room == 0 && d.weight >= registers.weight_worth_saving[is_odd as usize] {
                    room = !busy & saved;
                }
            }
            if room == 0 {
                continue;
            }
            let r = if d.hint < 64 && room >> d.hint & 1 != 0 {
                d.hint as u32
            } else if room & saved != 0 {
                room.trailing_zeros()
            } else {
                63 - room.leading_zeros()
            };
            used |= 1 << r & saved;
            self.vars[e as u32].reg = r as u8;
            self.scopes[d.scope].own |= 1 << r;
            let mut p = s.parent;
            while p != 0 && self.scopes[p].down >> r & 1 == 0 {
                self.scopes[p].down |= 1 << r;
                p = self.scopes[p].parent;
            }
        }
        order.clear();
        used
    }
    /// Begins `start` bytes from the frame pointer. Returns where it ends, and whether something wants more than eight bytes.
    pub(crate) fn lay_out(self, side: Side, start: u32, incoming: i32) -> (u32, bool) {
        let f = self.f;
        for i in 0..f.nparams {
            let (v, place) = (
                self.extra[f.params + i * 4],
                self.extra[f.params + i * 4 + 1],
            );
            if place >= A_STACK && self.vars[v].reg == NOREG {
                self.vars[v].fl |= V_FIXED;
                self.vars[v].off = incoming + (place & A_OFFSET) as i32;
            }
        }
        // What is small lies near, where the displacement is small too.
        let is_large = |d: &Var| (d.size > 8 || d.align > 8) as usize;
        for s in f.scope0..f.scope1 {
            self.scopes[s].bytes = [0; 2];
        }
        for v in 1..f.var1 {
            let d = &mut self.vars[v];
            if d.reg == NOREG && d.fl & V_FIXED == 0 && (d.weight != 0 || d.fl & V_ADDR != 0) {
                let bytes = &mut self.scopes[d.scope].bytes[is_large(d)];
                let align = d.align.clamp(1, 16) as u64;
                if side == Side::BelowFramePointer {
                    *bytes = align_up((*bytes + d.size) as u64, align) as u32;
                    d.off = *bytes as i32;
                } else {
                    d.off = align_up(*bytes as u64, align) as i32;
                    *bytes = d.off as u32 + d.size;
                }
            }
        }
        // From here on `bytes` is where a scope ends, and so where those within it begin.
        let mut most = [0; 2];
        if f.flags & FN_TRY != 0 {
            (f.scope0 + 1..f.scope1).for_each(|s| self.scopes[s].parent = s - 1);
        }
        for s in f.scope0..f.scope1 {
            let p = self.scopes[self.scopes[s].parent];
            let d = &mut self.scopes[s];
            d.down = p.down | d.own;
            for (i, unit) in [8, 16].into_iter().enumerate() {
                most[i] = most[i].max(p.bytes[i] + d.bytes[i]);
                d.bytes[i] = p.bytes[i] + d.bytes[i].next_multiple_of(unit);
            }
        }
        let has_large = most[1] != 0;
        let unit = if has_large { 16 } else { 8 };
        let starts = [start, (start + most[0]).next_multiple_of(unit)];
        for v in 1..f.var1 {
            let d = &mut self.vars[v];
            if d.reg == NOREG && d.fl & V_FIXED == 0 {
                let outer = &self.scopes[self.scopes[d.scope].parent];
                d.off += (starts[is_large(d)] + outer.bytes[is_large(d)]) as i32;
                if side == Side::BelowFramePointer {
                    d.off = -d.off;
                }
            }
        }
        if f.flags & FN_INLINED != 0 {
            for v in 1..f.var1 {
                let d = self.vars[v];
                if d.fl & V_SAME != 0 {
                    (self.vars[v].reg, self.vars[v].off) = (
                        self.vars[d.scope].reg,
                        self.vars[d.scope].off + d.addrs as i32,
                    );
                }
            }
        }
        (starts[1] + most[1].next_multiple_of(8), has_large)
    }
}
