//! From trees to blocks, in which variables are read and written.
use super::func::*;
use super::proofs::needed_for_type;
use super::{Input, World};
use crate::abi::parts_of_result;
use crate::asm::{MEANING, MEANS_FUNCTION, SHIFT_OF_SIZE, widest_of};
use crate::inline::each_child;
use crate::ir::*;
use crate::target::{Arch, Convention};
use bun_sort::SortByNumber;

const MOST_NODES_OF_TEST_AHEAD_OF_LOOP: u32 = 48;

struct Builder<'a> {
    f: Func,
    ir: &'a Ir,
    input: &'a Input,
    world: &'a World<'a>,
    at: B,
    scope: u32,
    /// By label.
    blocks: Vec<B>,
    /// By label that heads a loop: what lies ahead of the loop, until it has been reached.
    ways_in: Vec<B>,
    heads_loop: Vec<bool>,
    /// By statement that follows the test of a loop.
    joins: Vec<B>,
    /// By variable.
    slots: Vec<u32>,
    values: Vec<V>,
    valid_in: Vec<u32>,
    /// Of the blocks in a row, each of which is reached from the one before it only.
    row: u32,
    dispatch: B,
    target: u32,
    /// Where the words of the last call with such a result lie, and its parts.
    last_parts: (u32, Vec<V>),
    is_supported: bool,
}

impl Builder<'_> {
    fn begin(&mut self, block: B) {
        self.at = block;
        self.f.block_mut(block).scope = Some(self.scope);
        self.row += 1;
    }
    fn begin_what_is_never_reached(&mut self) {
        let block = self.f.new_block();
        self.begin(block);
    }
    fn is_open(&self) -> bool {
        let last = self.f.block(self.at).insts.last();
        last.is_none_or(|&v| !self.f.at(v).ends_block())
    }
    fn add(&mut self, d: Inst) -> V {
        self.f.append(self.at, d)
    }
    fn block_of_label(&mut self, l: u32) -> B {
        let l = resolve(&self.ir.alias, l) as usize;
        let known = match self.heads_loop[l] {
            true => &mut self.ways_in[l],
            false => &mut self.blocks[l],
        };
        if *known == NONE {
            *known = self.f.new_block();
        }
        *known
    }
    fn place(&mut self, l: u32) {
        let block = self.block_of_label(l);
        if self.is_open() {
            self.f.jump(self.at, block);
        }
        self.begin(block);
        if core::mem::take(&mut self.heads_loop[l as usize]) {
            let head = self.block_of_label(l);
            self.f.jump(block, head);
            self.begin(head);
        }
    }

    fn is_value(&self, var: u32) -> bool {
        let d = &self.ir.vars[var];
        d.fl & (V_ADDR | V_VOLATILE) == 0 && d.mt < AGG
    }
    fn get(&mut self, var: u32) -> V {
        if self.valid_in[var as usize] != self.row {
            let ty = self.f.vars[var as usize];
            self.values[var as usize] = self.add(Inst::new(GET, ty, 0, var, 0, 0));
            self.valid_in[var as usize] = self.row;
        }
        self.values[var as usize]
    }
    fn set(&mut self, var: u32, value: V) {
        debug_assert_eq!(self.f.ty(value), self.f.vars[var as usize]);
        self.add(Inst::new(SET, VOID, 0, var, value, 0));
        (self.values[var as usize], self.valid_in[var as usize]) = (value, self.row);
    }
    fn slot_of(&mut self, var: u32) -> u32 {
        if self.slots[var as usize] == NONE {
            let d = self.ir.vars[var];
            let slot = self.f.new_slot(d.size.max(1), d.align.max(1), d.scope);
            self.slots[var as usize] = slot;
            let it = &mut self.f.slots[slot as usize];
            it.is_volatile = d.fl & V_VOLATILE != 0;
        }
        self.slots[var as usize]
    }
    fn address_of(&mut self, var: u32, offset: i64) -> V {
        let d = self.ir.vars[var];
        if d.fl & V_SAME != 0 && self.input.frame_that_is_left != 0 {
            let frame = self.get(self.input.frame_that_is_left);
            return self.f.plus(frame, d.off as i64 + offset);
        }
        let slot = self.slot_of(var);
        let base = self.f.slot(slot);
        self.f.plus(base, offset)
    }
    fn note_use_of(&mut self, features: u64, may_be_idle: bool) {
        let missing = features & !(self.f.features as u64);
        if missing != 0 {
            self.f.has_proofs = true;
            self.add(Func::proof_of(missing, may_be_idle));
        }
    }
    fn load(&mut self, mt: u8, address: V, fl: u8) -> V {
        self.note_use_of(needed_for_type(mt), true);
        self.add(Inst::new(LOAD, vt_of(mt), mt, address, 0, 0).with(STAYS | fl))
    }
    fn store(&mut self, mt: u8, address: V, value: V, fl: u8) {
        self.add(Inst::new(STORE, VOID, mt, address, value, 0).with(fl));
    }
    fn read(&mut self, var: u32) -> V {
        if self.is_value(var) {
            return self.get(var);
        }
        let (d, address) = (self.ir.vars[var], self.address_of(var, 0));
        self.load(d.mt, address, self.manner_of_access(&d))
    }
    fn write(&mut self, var: u32, value: V) {
        if self.is_value(var) {
            return self.set(var, value);
        }
        let (d, address) = (self.ir.vars[var], self.address_of(var, 0));
        self.store(d.mt, address, value, self.manner_of_access(&d));
    }
    fn manner_of_access(&self, d: &Var) -> u8 {
        let volatile = (d.fl & V_VOLATILE != 0) as u8 * VOLATILE;
        let is_shared = d.fl & V_ADDR != 0 && self.is_barrier(volatile);
        volatile | (is_shared as u8 * IN_ORDER)
    }
    /// What has come in a register of either kind.
    fn write_bits(&mut self, var: u32, value: V) {
        let value = self.f.un(BITCAST, vt_of(self.ir.vars[var].mt), 0, value);
        self.write(var, value);
    }
    fn extended(&mut self, mt: u8, value: V) -> V {
        match mt < I32 {
            true => self.f.un(EXT, I32, mt, value),
            false => value,
        }
    }
    fn is_strict(&self, ty: u8) -> bool {
        ty > I64 && self.f.flags & FN_STRICT != 0
    }
    /// As with `/volatile:ms`.
    fn is_barrier(&self, volatile: u8) -> bool {
        volatile != 0 && self.f.target.follows_microsoft() && !self.f.is_arm64
    }
    fn order_of(&self, access: Node, volatile: u8) -> u8 {
        (access.c == ORDERED || self.is_barrier(volatile)) as u8 * IN_ORDER
    }
    /// What calls comes first, as in the baseline, and then what has an effect.
    fn turn_of(&self, n: u32) -> u8 {
        match self.ir.nodes[n].fl & (F_CALL | F_SIDE) {
            0 => 2,
            F_SIDE => 1,
            _ => 0,
        }
    }
    fn operands(&mut self, d: Node) -> (V, V) {
        if self.turn_of(d.b) < self.turn_of(d.a) {
            let b = self.value(d.b);
            return (self.value(d.a), b);
        }
        (self.value(d.a), self.value(d.b))
    }
    fn arithmetic(&mut self, op: u8, ty: u8, fl: u8, a: V, b: V) -> V {
        if self.is_strict(ty) || self.f.may_trap(op, ty, b) {
            return self.add(Inst::new(op, ty, 0, a, b, 0).with(STAYS));
        }
        self.f.bin_with(op, ty, fl, a, b)
    }

    fn receive(&mut self) {
        let (header, mut named_fprs) = (&self.input.header, 0);
        let all = self
            .ir
            .extra
            .slice(header.params, header.params + header.nparams * 4);
        for &[var, place, offset, mt] in all.as_chunks().0 {
            named_fprs += (A_FPR..A_STACK).contains(&place) as u32;
            if var == 0 {
                continue;
            } else if place >= A_STACK && !self.is_value(var) {
                let slot = self.slot_of(var);
                self.f.slots[slot as usize].home = Home::Incoming(place & A_OFFSET);
                continue;
            }
            let of_var = self.ir.vars[var].mt;
            let mt = if place >= A_STACK { of_var } else { mt as u8 };
            let value = self.add(Inst::new(PARAM, vt_of(mt), mt, place, 0, 0));
            if of_var == AGG {
                let address = self.address_of(var, offset as i64);
                self.store(mt, address, value, 0);
            } else if mt <= I32 {
                let value = self.extended(of_var, value);
                self.write(var, value);
            } else {
                self.write_bits(var, value);
            }
        }
        if header.flags & FN_VARARG == 0 {
            return;
        }
        let (gprs, fprs, first) = match self.f.target.convention() {
            Convention::WindowsX64 => {
                let frame = self.f.intern(Inst::new(FRAMEADDR, I64, 0, 0, 0, 0));
                (4, 0, self.f.plus(frame, 16))
            }
            _ if header.save_area == 0 => return,
            Convention::SystemV => (6, 8, self.address_of(header.save_area, 0)),
            _ => (8, 8, self.address_of(header.save_area, 0)),
        };
        let unnamed = (header.gprs..gprs).map(|i| (I64, A_GPR | i, i * 8));
        let more = (named_fprs..fprs).map(|i| (V128, A_FPR | i, gprs * 8 + i * 16));
        for (mt, place, offset) in unnamed.chain(more) {
            let value = self.add(Inst::new(PARAM, mt, mt, place, 0, 0));
            let address = self.f.plus(first, offset as i64);
            self.store(mt, address, value, 0);
        }
    }

    fn call(&mut self, d: Node) -> V {
        let extra = &self.ir.extra;
        let callee = if d.x & CALL_DIRECT != 0 {
            d.a
        } else {
            self.value(d.a)
        };
        let mut words = vec![extra[d.b], extra[d.b + 1], self.scope, extra[d.b + 3] & 255];
        words.resize(4 + d.c as usize * 3, 0);
        let arguments = extra.slice(d.b + 4, d.b + 4 + d.c * 2).as_chunks().0;
        for turn in 0..3 {
            for (&[n, place], to) in arguments.iter().zip(words[4..].as_chunks_mut().0) {
                let argument = self.ir.nodes[n];
                if self.turn_of(n) == turn {
                    *to = match place >= A_COPY {
                        true => [self.value(argument.a), place, self.ir.nodes[argument.b].b],
                        false => [self.value(n), place, 0],
                    };
                }
            }
        }
        let at = self.f.extra.n();
        self.f.extra.extend(&words);
        let call = self.add(Inst::new(CALL, d.ty, d.x & !CALL_PAIR, callee, at, d.c));
        self.f.check_types_of_call(call, self.world);
        if d.x & CALL_TWICE != 0 {
            let behind = self.f.new_block();
            self.f.jump(self.at, behind);
            self.begin(behind);
        }
        if d.x & CALL_NORETURN != 0 {
            self.add(Inst::new(STOP, VOID, NEVER_RUNS, 0, 0, 0));
            self.begin_what_is_never_reached();
        }
        if d.x & CALL_MULTI == 0 {
            return call;
        }
        let (abi, variables) = (words[3] as u8, [extra[d.b + 2], extra[d.b + 3] >> 8]);
        let part = |(i, (offset, mt)): (usize, (u32, u8))| {
            (
                offset,
                mt,
                self.add(Inst::new(PART, mt, 0, call, i as u32, 0)),
            )
        };
        let parts: Vec<_> = parts_of_result(abi).enumerate().map(part).collect();
        self.last_parts = (d.b, parts.iter().map(|it| it.2).collect());
        for (offset, mt, value) in parts {
            if d.x & CALL_PAIR != 0 {
                self.write_bits(variables[(offset != 0) as usize], value);
            } else {
                let address = self.address_of(variables[0], offset as i64);
                self.store(mt, address, value, 0);
            }
        }
        0
    }

    fn instruction(&mut self, d: Node) -> V {
        let pattern = self.world.link.patterns.at(d.a);
        let operands = self.ir.extra.slice(d.b, d.b + d.c).iter();
        let mut words: Vec<u32> = operands.map(|&n| self.value(n)).collect();
        if pattern.effects & P_KEEPS_BITS != 0 {
            return self.f.un(BITCAST, d.ty, 0, words[0]);
        } else if pattern.effects & MEANING == MEANS_FUNCTION && !self.is_strict(F32) {
            match (pattern.effects >> SHIFT_OF_SIZE) as u8 + 1 {
                how @ ..=ROUNDING => {
                    return self.f.intern(Inst::new(ROUND, d.ty, how, words[0], 0, 0));
                }
                8 => {
                    return self
                        .f
                        .intern(Inst::new(FMAX, d.ty, 0, words[0], words[1], 0));
                }
                9 => {
                    return self
                        .f
                        .intern(Inst::new(FMIN, d.ty, 0, words[0], words[1], 0));
                }
                _ => {}
            }
        }
        let widest = widest_of(words.iter().map(|&it| self.f.ty(it)).chain([d.ty]));
        self.note_use_of(self.world.link.patterns.needed_by(d.a, widest), false);
        let more = pattern.results.saturating_sub(1);
        let variables = self.ir.extra.slice(d.b + d.c, d.b + d.c + more);
        words.push(d.ty as u32 | more << 8);
        words.extend(
            variables
                .iter()
                .map(|&it| vt_of(self.ir.vars[it].mt) as u32),
        );
        let (at, effects) = (self.f.extra.n(), pattern.effects as u8);
        self.f.extra.extend(&words);
        let it = Inst::new(
            INSN,
            if more == 0 { d.ty } else { VOID },
            effects,
            d.a,
            at,
            d.c,
        );
        let has_effects = pattern.effects & (P_READS | P_WRITES | P_STAYS | P_IS_STATEMENT) != 0;
        if !has_effects && pattern.results == 1 && !self.is_strict(F32) {
            return self.f.intern(it);
        }
        let all = self.add(it.with(STAYS));
        if more == 0 {
            return all;
        }
        let types = words[d.c as usize..].iter().zip(0..);
        let results: Vec<V> = types
            .map(|(&ty, i)| self.add(Inst::new(PART, ty as u8, 0, all, i, 0)))
            .collect();
        for (&var, &value) in variables.iter().zip(&results[1..]) {
            self.write(var, value);
        }
        results[0]
    }

    fn value(&mut self, n: u32) -> V {
        let d = self.ir.nodes[n];
        let volatile = (d.fl & F_VOL != 0) as u8 * VOLATILE;
        match d.op {
            NOP => 0,
            CONST => self.f.int(d.ty, d.imm()),
            FCONST if d.ty == F32 => {
                let bits = (f64::from_bits(d.imm() as u64) as f32).to_bits();
                self.f.float(F32, bits as u64)
            }
            FCONST => {
                self.note_use_of(needed_for_type(d.ty), true);
                self.f.float(d.ty, d.imm() as u64)
            }
            VAR => self.read(d.a),
            LADDR => self.address_of(d.a, d.b as i32 as i64),
            GADDR if d.a == 0 => self.f.intern(Inst::new(GADDR, I64, 0, 0, d.b, d.c)),
            GADDR => {
                let x = d.x | self.world.about(d.a);
                let base = self.f.intern(Inst::new(GADDR, I64, x, d.a, 0, 0));
                self.f.plus(base, d.imm())
            }
            LABELADDR => {
                let number = self.input.labels.iter().position(|&it| it == d.a);
                let number = number.expect("has been noted") as u32 + 1;
                self.f.intern(Inst::new(LABELADDR, I64, 0, number, 0, 0))
            }
            LOAD => {
                let address = self.value(d.a);
                let in_order = self.order_of(d, volatile);
                let aligned = (d.c == ALIGNED) as u8 * IS_ALIGNED;
                self.load(d.x, address, volatile | in_order | aligned)
            }
            STORE => {
                let (address, value) = self.operands(d);
                self.note_use_of(needed_for_type(d.x), self.ir.nodes[d.a].op == LADDR);
                self.store(d.x, address, value, volatile | self.order_of(d, volatile));
                value
            }
            SETVAR => {
                let value = self.value(d.b);
                self.write(d.a, value);
                value
            }
            POSTSET => {
                let (old, new) = (self.read(d.a), self.value(d.b));
                self.write(d.a, new);
                old
            }
            RMW => {
                let (address, operand) = self.operands(d);
                let old = self.load(d.x, address, 0);
                let new = self.arithmetic(d.c as u8, d.ty, (d.c >> 8) as u8, old, operand);
                self.store(d.x, address, new, 0);
                match d.fl & F_POST != 0 {
                    true => old,
                    false => self.extended(d.x, new),
                }
            }
            ADD..=UMULHI => {
                let (a, b) = self.operands(d);
                self.arithmetic(d.op, d.ty, d.x, a, b)
            }
            CMP => {
                let (a, b) = self.operands(d);
                match self.is_strict(self.f.ty(a)) {
                    true => self.add(Inst::new(CMP, I32, d.x, a, b, d.c).with(STAYS)),
                    false => self.f.cmp(d.x, a, b),
                }
            }
            NEG..=BITCAST => {
                let a = self.value(d.a);
                match matches!(d.op, SQRT | I2F..=F2F) && self.is_strict(F32) {
                    true => self.add(Inst::new(d.op, d.ty, d.x, a, 0, 0).with(STAYS)),
                    false => self.f.un(d.op, d.ty, d.x, a),
                }
            }
            SELECT => {
                let (c, yes, no) = (self.value(d.a), self.value(d.b), self.value(d.c));
                let c = self.f.truth(c);
                self.f.select(c, yes, no)
            }
            crate::ir::COMMA => {
                self.value(d.a);
                self.value(d.b)
            }
            CALL => self.call(d),
            COPY => {
                let (to, from) = (self.value(d.a), self.value(d.b));
                self.add(Inst::new(COPY, VOID, 0, to, from, d.c))
            }
            ZERO => {
                let to = self.value(d.a);
                self.add(Inst::new(ZERO, VOID, 0, to, d.b, d.c))
            }
            ALLOCA => {
                let size = self.value(d.a);
                let size = self.f.plus(size, 15);
                let size = self.f.with_constant(AND, size, -16);
                self.add(Inst::new(ALLOCA, I64, 0, size, 0, 0))
            }
            FRAMEADDR if self.input.frame_that_is_left != 0 => {
                self.get(self.input.frame_that_is_left)
            }
            FRAMEADDR => {
                self.is_supported &= d.x != FRAME_FOR_HANDLER;
                self.f.intern(Inst::new(FRAMEADDR, I64, d.x, 0, 0, 0))
            }
            ATOMIC => {
                let (address, operand) = (self.value(d.a), self.value(d.b));
                let old = self.add(Inst::new(ATOMIC, d.ty, d.x, address, operand, d.c));
                self.extended(d.x, old)
            }
            CMPXCHG => {
                let (address, old, new) = (self.value(d.a), self.value(d.b), self.value(d.c));
                let old = self.add(Inst::new(CMPXCHG, d.ty, d.x, address, old, new));
                self.extended(d.x, old)
            }
            SPSAVE | FENCE => self.add(Inst::new(d.op, d.ty, d.x, 0, 0, 0)),
            TRAP => {
                self.add(Inst::new(STOP, VOID, d.x, 0, 0, 0));
                self.begin_what_is_never_reached();
                0
            }
            ASM if d.x == HAS_CODE => {
                self.is_supported = false;
                self.f.zero(d.ty)
            }
            SPRESTORE | PREFETCH | ASM => {
                let a = self.value(d.a);
                self.add(Inst::new(d.op, d.ty, d.x, a, 0, 0))
            }
            INSN => self.instruction(d),
            _ => unreachable!(),
        }
    }

    fn switch(&mut self, s: Stmt) {
        let (value, count) = (self.value(s.a), self.ir.extra[s.b]);
        let (ty, from) = (self.f.ty(value), self.at);
        let (default, at) = (self.block_of_label(s.c), self.f.extra.n());
        let mut numbers = vec![(default, 0)];
        self.f.link(from, default);
        let mut ranges: Vec<_> = (0..count)
            .map(|i| case(&self.ir.extra, s.b + 1, i))
            .collect();
        for it in &mut ranges {
            (it.0, it.1) = (super::known::wrap(ty, it.0), super::known::wrap(ty, it.1));
        }
        for i in 0..ranges.len() {
            let (first, last, label) = ranges[i];
            if first > last {
                ranges[i].1 = super::known::most(ty);
                ranges.push((super::known::least(ty), last, label));
            }
        }
        ranges.sort_by_number(|it| (it.0, it.1));
        for (first, last, label) in ranges {
            let to = self.block_of_label(label);
            let number = match numbers.binary_search_by_key(&to, |it| it.0) {
                Ok(known) => numbers[known].1,
                Err(place) => {
                    numbers.insert(place, (to, numbers.len() as u32));
                    self.f.link(from, to);
                    numbers.len() as u32 - 1
                }
            };
            if number != 0 {
                self.f.add_range(at, first, last, number);
            }
        }
        let count = (self.f.extra.n() - at) / WORDS_OF_RANGE;
        self.add(Inst::new(SWITCH, VOID, 0, value, at, count));
    }

    fn statement(&mut self, i: u32) {
        let s = self.ir.stmts[i];
        match s.op {
            S_NOP => return,
            S_SCOPE => {
                self.scope = s.a;
                return;
            }
            S_LABEL => {
                self.is_supported &= s.x < BEGINS_HANDLER;
                self.place(s.a);
                self.f.block_mut(self.at).done |= [0, IS_STATEMENT, HAS_NAME][s.x.min(2) as usize];
                return;
            }
            _ if !self.is_open() => self.begin_what_is_never_reached(),
            _ => {}
        }
        match s.op {
            S_EVAL => {
                self.value(s.a);
            }
            S_JMP => {
                let to = self.block_of_label(s.b);
                self.f.jump(self.at, to);
            }
            S_BRT | S_BRF => {
                let condition = self.value(s.a);
                let condition = self.f.truth(condition);
                let (taken, next) = (self.block_of_label(s.b), self.f.new_block());
                match s.op {
                    S_BRT => self.f.branch(self.at, condition, s.x, [taken, next]),
                    _ => self
                        .f
                        .branch(self.at, condition, (3 - s.x) % 3, [next, taken]),
                }
                self.at = next;
                self.f.block_mut(next).scope = Some(self.scope);
            }
            S_RET | S_RET2 => {
                let mut values = Vec::new();
                for n in [s.a, if s.op == S_RET2 { s.b } else { 0 }] {
                    let d = self.ir.nodes[n];
                    let pair = if d.op == OPAQUE { [d.a, d.b] } else { [n, 0] };
                    for n in pair {
                        let value = self.value(n);
                        values.extend((self.f.ty(value) != VOID).then_some(value));
                    }
                }
                if s.c != 0 && self.ir.nodes[s.c].b == self.last_parts.0 {
                    values = core::mem::take(&mut self.last_parts.1);
                }
                let at = self.f.extra.n();
                self.f.extra.extend(&values);
                self.add(Inst::new(RET, VOID, 0, 0, at, values.len() as u32));
            }
            S_SWITCH => self.switch(s),
            _ if self.dispatch == NONE => {
                self.add(Inst::new(STOP, VOID, NEVER_RUNS, 0, 0, 0));
            }
            _ => {
                let target = self.value(s.a);
                self.set(self.target, target);
                self.f.jump(self.at, self.dispatch);
            }
        }
    }

    fn nodes_in(&self, n: u32, most: &mut u32) {
        *most = most.saturating_sub(1);
        if *most != 0 {
            let d = self.ir.nodes[n];
            each_child!(d, self.ir.extra, |c| self.nodes_in(c, most));
        }
    }
    /// In place of a jump to the test behind the body of a loop.
    fn repeat_test(&mut self, first: u32, last: u32, is_needed: bool) -> bool {
        let (ir, mut most) = (self.ir, MOST_NODES_OF_TEST_AHEAD_OF_LOOP);
        let test = ir.stmts.slice(first, last + 1);
        let labels = || test.iter().filter(|s| s.op == S_LABEL);
        for s in test
            .iter()
            .filter(|s| matches!(s.op, S_EVAL | S_BRT..=S_IJMP))
        {
            self.nodes_in(s.a, &mut most);
        }
        let is_named = |l: &u32| labels().any(|s| s.a == resolve(&ir.alias, *l));
        if (most == 0 && !is_needed)
            || labels().any(|s| s.x != 0)
            || self.input.labels.iter().any(is_named)
        {
            return false;
        }
        let scope = self.scope;
        let take = |s: &Stmt| core::mem::replace(&mut self.blocks[s.a as usize], NONE);
        let kept: Vec<B> = labels().map(take).collect();
        (first..=last).for_each(|i| self.statement(i));
        for (s, block) in labels().zip(kept) {
            self.blocks[s.a as usize] = block;
        }
        if self.is_open() {
            let behind = self.f.new_block();
            self.joins[last as usize + 1] = behind;
            self.f.jump(self.at, behind);
        }
        self.scope = scope;
        true
    }

    fn body(&mut self) {
        let (ir, count) = (self.ir, self.input.header.stmt1);
        let labels = self.blocks.len();
        let (mut place_of, mut last_jump_to) = (vec![0; labels], vec![0; labels]);
        for (s, i) in ir.stmts.slice(0, count).iter().zip(0..) {
            match s.op {
                S_LABEL => {
                    place_of[s.a as usize] = i;
                    self.heads_loop[s.a as usize] = s.x == 1;
                }
                S_JMP | S_BRT | S_BRF => last_jump_to[resolve(&ir.alias, s.b) as usize] = i,
                _ => {}
            }
        }
        for i in 0..count {
            let (s, join) = (ir.stmts[i], self.joins[i as usize]);
            if join != NONE {
                if self.is_open() {
                    self.f.jump(self.at, join);
                }
                self.begin(join);
            }
            if s.op == S_JMP && self.is_open() {
                let mut rest = ir.stmts.slice(i + 1, count).iter();
                if let Some(head) = rest.find(|it| !matches!(it.op, S_NOP | S_SCOPE))
                    && (head.op, head.x) == (S_LABEL, 1)
                    && head.b != 0
                    && resolve(&ir.alias, head.b) == resolve(&ir.alias, s.b)
                {
                    let first = place_of[resolve(&ir.alias, s.b) as usize];
                    let last = last_jump_to[head.a as usize];
                    let is_entered = head.c != 0 && head.c == self.input.place;
                    if i < first && first < last && self.repeat_test(first, last, is_entered) {
                        continue;
                    }
                }
            }
            self.statement(i);
        }
    }
}

/// Those that are followed by nothing but a jump come last.
fn places_of_labels(input: &Input) -> Vec<u32> {
    if input.labels.is_empty() {
        return Vec::new();
    }
    let (ir, mut place) = (&input.ir, 0);
    let mut of_label = vec![0; ir.back.n() as usize];
    for (i, s) in ir.stmts.all().iter().enumerate().rev() {
        match s.op {
            S_LABEL => of_label[s.a as usize] = place,
            S_NOP | S_SCOPE => {}
            S_JMP => place = (ir.stmts.n() as usize + i) as u32,
            _ => place = i as u32,
        }
    }
    input.labels.iter().map(|&l| of_label[l as usize]).collect()
}

pub(super) fn build(input: &Input, world: &World<'_>) -> Option<Func> {
    let (ir, header) = (&input.ir, &input.header);
    let (variables, labels) = (header.var1 as usize + 1, header.label1 as usize);
    let mut f = Func::new(header.node1 as usize + 64);
    (f.flags, f.features, f.symbol) = (header.flags, input.features, header.func);
    let may_float = |d: &Node| (F32..=V512).contains(&d.ty) || matches!(d.op, INSN | ASM);
    match ir.nodes.all().iter().any(may_float) {
        true => f.flags |= FN_FLOATS,
        false => {
            f.keeps_off_floats = f.flags & FN_STRICT != 0;
            f.flags &= !FN_STRICT;
        }
    }
    let of_256_bits = (f.flags & FN_256 != 0) as u64 * needed_for_type(V256);
    let of_512_bits = (f.flags & FN_512 != 0) as u64 * needed_for_type(V512);
    f.has_proofs = (of_256_bits | of_512_bits) & !(f.features as u64) != 0;
    f.flags |= ir.symbols_named().any(|g| world.traits.makes_strict(g)) as u32 * FN_STRICT;
    (f.target, f.is_arm64) = (world.link.target, world.link.target.arch == Arch::Arm64);
    (f.places_of_labels, f.incoming) = (places_of_labels(input), header.incoming);
    f.vars = ir
        .vars
        .slice(0, header.var1)
        .iter()
        .map(|it| vt_of(it.mt))
        .collect();
    f.scopes = ir
        .scopes
        .all()
        .iter()
        .map(|it| (it.parent, it.begins))
        .collect();
    let (target, entry) = (f.new_var(I64), f.new_block());
    let mut it = Builder {
        f,
        ir,
        input,
        world,
        at: entry,
        scope: header.scope0,
        blocks: vec![NONE; labels],
        ways_in: vec![NONE; labels],
        heads_loop: vec![false; labels],
        joins: vec![NONE; header.stmt1 as usize + 1],
        slots: vec![NONE; variables],
        values: vec![0; variables],
        valid_in: vec![0; variables],
        row: 1,
        dispatch: NONE,
        target,
        last_parts: (NONE, Vec::new()),
        is_supported: true,
    };
    if !input.labels.is_empty() {
        it.dispatch = it.f.new_block();
    }
    it.receive();
    it.body();
    if it.dispatch != NONE {
        it.begin(it.dispatch);
        it.f.block_mut(it.dispatch).scope = None;
        let target = it.get(target);
        it.add(Inst::new(IJMP, VOID, 0, target, 0, 0));
        for (&l, number) in input.labels.iter().zip(1..) {
            let (landing, to) = (it.f.new_block(), it.block_of_label(l));
            it.f.block_mut(landing).label = number;
            it.f.link(it.dispatch, landing);
            it.f.jump(landing, to);
        }
    }
    let Builder {
        mut f,
        is_supported,
        ..
    } = it;
    for b in 0..f.blocks.len() as B {
        if f.block(b)
            .insts
            .last()
            .is_none_or(|&v| !f.at(v).ends_block())
        {
            f.append(b, Inst::new(STOP, VOID, NEVER_RUNS, 0, 0, 0));
        }
    }
    f.split_critical_edges();
    is_supported.then_some(f)
}
