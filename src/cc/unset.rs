//! Variables that may be read before they have been set. With other compilers they hold what has been left there.
use crate::inline::each_child;
use crate::ir::*;
use crate::unit::Tu;

const MOST_PASSES: u32 = 8;
const BYTES_OF_PART: u32 = 4;

/// Scopes that lie side by side use the same numbers, but not for what lies in a register when the function is entered.
struct Numbers {
    /// Of their first parts.
    of_variables: Vec<u32>,
    /// The first that is free.
    behind_scope: Vec<u32>,
    of_registers: u32,
    all: u32,
}

fn bits_from(first: u32) -> u64 {
    u64::MAX.checked_shl(first).unwrap_or(0)
}

impl Var {
    fn parts(&self) -> u32 {
        match self.mt {
            AGG => self.size.div_ceil(BYTES_OF_PART).max(1),
            _ => 1,
        }
    }
}

impl Ir {
    fn number_unset_variables(&self) -> Numbers {
        let is_register = |s: &&Stmt| (s.op, s.x) == (S_NOP, DECLARES_IN_REGISTER);
        let of_registers = self.stmts.all().iter().filter(is_register).count() as u32;
        let mut it = Numbers {
            of_variables: vec![u32::MAX; self.vars.len()],
            behind_scope: vec![u32::MAX; self.scopes.len()],
            of_registers,
            all: of_registers,
        };
        let (mut scope, mut next, mut registers) = (0, of_registers, 0..);
        for s in self.stmts.all() {
            match (s.op, s.x) {
                (S_SCOPE, _) => {
                    scope = s.a as usize;
                    next = next.min(it.behind_scope[scope]);
                }
                (S_NOP, DECLARES_IN_REGISTER) => {
                    it.of_variables[s.a as usize] = registers.next().unwrap_or(0);
                }
                (S_NOP, DECLARES | DECLARES_NARROW) => {
                    let parts = self.vars[s.a].parts();
                    if next % 64 + parts > 64 {
                        next = next.next_multiple_of(64);
                    }
                    it.of_variables[s.a as usize] = next;
                    next += parts;
                    it.all = it.all.max(next);
                }
                _ => continue,
            }
            it.behind_scope[scope] = next;
        }
        it
    }
    fn bits_at(&self, bits_of: &[u64], address: u32, bytes: u32) -> u64 {
        match self.nodes[address] {
            d if d.op == LADDR && self.vars[d.a].mt == AGG => {
                let (all, end) = (bits_of[d.a as usize], d.b.saturating_add(bytes));
                let from = |part: u32| bits_from(all.trailing_zeros() + part);
                all & from(d.b / BYTES_OF_PART) & !from(end.div_ceil(BYTES_OF_PART))
            }
            d if d.op == LADDR => bits_of[d.a as usize],
            d if d.op == ADD && self.nodes[d.a].op == LADDR => bits_of[self.nodes[d.a].a as usize],
            _ => 0,
        }
    }
    /// Those that it reads as they have been, and those that it sets. Whoever gets an address is taken to do the latter.
    fn reads_and_sets(&self, bits_of: &[u64], n: u32) -> [u64; 2] {
        let d = &self.nodes[n];
        let is_access = matches!(d.op, LOAD | STORE | RMW | COPY | ZERO);
        let [mut read, mut set] = [0; 2];
        each_child!(d, self.extra, |c| match self.nodes[c] {
            it if it.op == VAR => read |= bits_of[it.a as usize] & !(set * (d.op == COMMA) as u64),
            it if it.op == LADDR && is_access && !(c == d.b && matches!(d.op, STORE | RMW)) => {}
            it if !matches!(it.op, LADDR | LOAD..) => {}
            _ => {
                let [also_read, also_set] = self.reads_and_sets(bits_of, c);
                read |= also_read & !(set * (d.op == COMMA) as u64);
                set |= also_set;
            }
        });
        let at = |address: u32, bytes: u32| self.bits_at(bits_of, address, bytes);
        let bytes = || MT_SIZE[d.x as usize] as u32;
        match d.op {
            VAR | POSTSET => [read | bits_of[d.a as usize], set],
            SETVAR | LADDR => [read, set | bits_of[d.a as usize]],
            LOAD | RMW => [read | at(d.a, bytes()), set],
            STORE => [read, set | at(d.a, bytes())],
            ATOMIC | CMPXCHG => [read | at(d.a, u32::MAX), set],
            COPY => [read | at(d.b, d.c), set | at(d.a, d.c)],
            ZERO => [read, set | at(d.a, d.c)],
            CALL => {
                let places = (1..=d.c).map(|i| d.b + 2 + i * 2);
                let copied = places.filter(|&it| self.extra[it + 1] >= A_COPY);
                let copied = copied.map(|it| at(self.nodes[self.extra[it]].a, u32::MAX));
                [copied.fold(read, |all, it| all | it), set]
            }
            SELECT => [read, 0],
            _ => [read, set],
        }
    }
    /// Of the 64 from `first` on. False if there may be more to be found.
    fn note_uses(
        &self,
        numbers: &Numbers,
        first: u32,
        jumps_anywhere: bool,
        is_read: &mut [bool],
    ) -> bool {
        let below = |n: u32| !bits_from(n.saturating_sub(first));
        let bits = |(&n, it): (&u32, &Var)| {
            (!bits_from(it.parts()))
                .checked_shl(n.wrapping_sub(first))
                .unwrap_or(0)
        };
        let numbered = numbers.of_variables.iter().zip(self.vars.all());
        let bits_of = Vec::from_iter(numbered.map(bits));
        let uses = |n: u32| self.reads_and_sets(&bits_of, n);
        let (mut owners, mut in_use) = ([0; 64], u64::MAX);
        let take = |owners: &mut [u32; 64], v: u32| {
            let bits = bits_of[v as usize];
            owners[bits.trailing_zeros() as usize..][..bits.count_ones() as usize].fill(v);
            bits
        };
        for v in 0..self.vars.n() {
            take(&mut owners, v);
        }
        let behind = self.set_behind(
            below(numbers.of_registers),
            jumps_anywhere,
            &mut |s, now| {
                let [read, set] = match (s.op, s.x) {
                    (S_NOP, DECLARES..=DECLARES_IN_REGISTER) => {
                        let bits = take(&mut owners, s.a);
                        in_use |= bits;
                        return now | bits;
                    }
                    (S_SCOPE, _) => {
                        in_use = below(numbers.behind_scope[s.a as usize]);
                        return now & in_use;
                    }
                    _ if now == 0 => return 0,
                    (S_LABEL, _) => return now & in_use,
                    (S_NOP | S_JMP, _) => return now,
                    (S_RET2, _) => [uses(s.a)[0] | uses(s.b)[0], 0],
                    _ => uses(s.a),
                };
                let mut unset = read & now;
                while unset != 0 {
                    is_read[owners[unset.trailing_zeros() as usize] as usize] = true;
                    unset &= unset - 1;
                }
                now & !set
            },
        );
        behind.is_some()
    }
}

impl Tu {
    pub(crate) fn mark_variable(&mut self, how: u8, v: u32) {
        self.stmt(S_NOP, how, v, 0);
        self.f.has_unset_variables = true;
    }

    /// `ahead` is a statement to spare.
    pub(crate) fn see_to_unset_variables(&mut self, outermost: u32, ahead: u32) {
        let numbers = self.ir.number_unset_variables();
        let (passes, mut is_read) = (numbers.all.div_ceil(64), vec![false; self.ir.vars.len()]);
        let mut room = MOST_BYTES_KEPT_BY_FUNCTION;
        let (flags, has_asm) = (self.f.flags, self.f.has_asm || self.f.calls_asm);
        // Assembly may read the registers with which the function has been entered.
        let may_move_zeros = !has_asm && flags & FN_NEEDS_CONSTANTS == 0;
        let jumps_anywhere = has_asm && flags & (FN_LABELADDR | FN_NO_TIER) != 0;
        let mut is_complete = passes <= MOST_PASSES && flags & (FN_TRY | FN_TOO_DEEP) == 0;
        for pass in 0..passes.min(MOST_PASSES) * (flags & FN_TOO_DEEP == 0) as u32 {
            is_complete &= (self.ir).note_uses(&numbers, pass * 64, jumps_anywhere, &mut is_read);
        }
        for i in 0..self.ir.stmts.n() {
            let s = self.ir.stmts[i];
            if s.op != S_NOP || !(DECLARES..=DECLARES_IN_REGISTER).contains(&s.x) {
                continue;
            }
            self.ir.stmts[i].x = 0;
            match (s.x, is_read[s.a as usize]) {
                (DECLARES | DECLARES_NARROW, is_read) => {
                    if !is_read
                        || (s.x == DECLARES_NARROW && !may_move_zeros)
                        || !self.ir.vars[s.a].takes_from(&mut room)
                    {
                        continue;
                    }
                    self.ir.vars[s.a].scope = outermost;
                    if s.x == DECLARES_NARROW {
                        let (others, zero) = (self.ir.stmts[ahead].a, self.ir.stmts[i - 1].a);
                        self.ir.stmts[i - 1].op = S_NOP;
                        self.ir.stmts[ahead].a = self.comma(others, zero);
                        self.ir.stmts[ahead].op = S_EVAL;
                    }
                }
                // Interpreters only name registers for the sake of speed.
                (_, false) if is_complete && !has_asm => {
                    let from = self.nd(self.nd(self.ir.stmts[i - 2].a).b).a;
                    (self.ir.vars[from].reg, self.ir.vars[from].weight) = (NOREG, 0);
                    self.ir.scopes[self.ir.vars[from].scope].own = 0;
                    self.ir.stmts[i - 2].op = S_NOP;
                }
                _ => self.f.flags |= FN_ASM | FN_NO_TIER,
            }
        }
    }
}
