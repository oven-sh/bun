//! C leaves open in which order operands are evaluated. Programs count on what GCC and Clang do, and on its staying the same when they are optimized.
//! Where it shows, an operand is put into a variable in time. Of what is left in a tree, both code generators take first what calls.
use crate::expr::*;
use crate::inline::each_child;
use crate::ir::*;
use crate::lex::*;
use crate::target::{Arch, System};
use crate::types::*;
use crate::*;

#[derive(Copy, Clone, Default, PartialEq)]
#[repr(C)]
pub(crate) struct Moment {
    stmts: u32,
    acts: u32,
}
#[derive(Copy, Clone, PartialEq)]
pub(crate) enum Argument {
    Value,
    /// Of a structure, which is read when the call is made.
    Part,
    /// It is no use putting it off, like the address of a structure.
    InTurn,
}
#[derive(Copy, Clone)]
pub(crate) struct Turn {
    end: Moment,
    kind: Argument,
}
/// The one that has been read last.
#[derive(Copy, Clone, Default)]
pub(crate) struct ValueOfCall {
    node: u32,
    is_in_memory: bool,
    /// The statement ahead of which the arguments have been evaluated.
    begins: u32,
}
/// Where the value goes that is being read, if that is up to GCC.
#[derive(Copy, Clone, Default)]
pub(crate) struct Goal {
    address: u32,
    end: Moment,
}
/// In place of the address, if it has taken statements.
const INTRICATE: u32 = u32::MAX;

/// The lower bits stand for local variables.
#[derive(Copy, Clone, Default)]
pub(crate) struct Use {
    reads: u64,
    writes: u64,
}
const WITHIN_REACH_OF_CALLS: u64 = 1 << 63;
const MEMORY: u64 = 1 << 62;
/// What is volatile reads and writes it.
const ORDER: u64 = 1 << 61;
/// Whatever has an effect writes it. What may not go on to what follows reads it.
const PROGRESS: u64 = 1 << 60;
const BITS_OF_VARIABLES: u32 = 60;

impl Use {
    const ALL: Use = Use {
        reads: !0,
        writes: !0,
    };
    pub(crate) fn meets(self, other: Use) -> bool {
        let both_write = self.writes & other.writes & !PROGRESS;
        both_write | (self.writes & other.reads) | (self.reads & other.writes) != 0
    }
    fn and(self, other: Use) -> Use {
        Use {
            reads: self.reads | other.reads,
            writes: self.writes | other.writes,
        }
    }
    fn changes(&mut self, it: u64) {
        (self.reads, self.writes) = (self.reads | it, self.writes | it);
    }
}

impl Tu {
    #[inline(always)]
    pub(crate) fn now(&self) -> Moment {
        Moment {
            stmts: self.ir.stmts.n(),
            acts: self.f.acts,
        }
    }
    /// Code of which the expression is not in charge may run, like a function.
    #[inline(always)]
    pub(crate) fn note_action(&mut self) {
        self.f.acts = self.f.acts.wrapping_add(1);
    }
    #[inline(always)]
    pub(crate) fn note_value_of_call(&mut self, e: Ex, begins: u32) {
        self.f.value_of_call = ValueOfCall {
            node: e.n,
            is_in_memory: e.k == E_MEM,
            begins,
        };
    }
    extern "C" fn is_value_of_call(&self, e: Ex) -> bool {
        let it = self.f.value_of_call;
        (e.n, e.k == E_MEM) == (it.node, it.is_in_memory)
    }
    extern "C" fn is_chosen_by_address(&self, e: Ex) -> bool {
        let d = self.nd(e.n);
        d.op == VAR && d.a == self.f.choice[0]
    }
    fn place_of_variable(&self, v: u32) -> u64 {
        let d = &self.ir.vars[v];
        let is_within_reach = d.fl & (V_ADDR | V_ESCAPES) != 0 || d.reg != NOREG;
        let original = (d.same != 0) as u64 * (1 << (d.same % BITS_OF_VARIABLES));
        1 << (v % BITS_OF_VARIABLES)
            | original
            | (is_within_reach as u64 * (WITHIN_REACH_OF_CALLS | MEMORY))
    }
    fn place_at(&self, address: u32) -> u64 {
        match self.nd(address) {
            d if d.op == LADDR => self.place_of_variable(d.a) | MEMORY,
            d if d.op == GADDR && d.a != 0 && self.g.link.syms[d.a].is_known(false) => 0,
            _ => WITHIN_REACH_OF_CALLS | MEMORY,
        }
    }
    fn add_uses(&self, n: u32, steps: &mut u32, to: &mut Use) {
        if *steps == 0 {
            to.reads |= !PROGRESS;
            to.writes |= (self.nd(n).fl & F_SIDE != 0) as u64 * !0;
            return;
        }
        *steps -= 1;
        let d = self.nd(n);
        let mut is_volatile = d.fl & F_VOL != 0;
        match d.op {
            VAR | SETVAR | POSTSET => {
                is_volatile = self.ir.vars[d.a].fl & V_VOLATILE != 0;
                match d.op {
                    VAR => to.reads |= self.place_of_variable(d.a),
                    _ => to.writes |= self.place_of_variable(d.a),
                }
            }
            LOAD => to.reads |= self.place_at(d.a),
            STORE | ZERO => to.writes |= self.place_at(d.a),
            RMW => {
                is_volatile = false;
                to.changes(self.place_at(d.a));
            }
            COPY => {
                to.writes |= self.place_at(d.a);
                to.reads |= self.place_at(d.b);
            }
            INSN if d.fl & F_SIDE == 0 => {
                to.reads |= (d.fl & F_TRAP != 0) as u64 * (WITHIN_REACH_OF_CALLS | MEMORY)
            }
            SPSAVE => to.reads |= WITHIN_REACH_OF_CALLS,
            CALL | ALLOCA | SPRESTORE | ATOMIC..=TRAP | ASM | INSN => {
                to.changes(WITHIN_REACH_OF_CALLS | ORDER)
            }
            _ => {}
        }
        to.changes(is_volatile as u64 * ORDER);
        each_child!(d, self.ir.extra, |c| self.add_uses(c, steps, to));
    }
    pub(crate) fn use_of(&self, n: u32) -> Use {
        let mut it = Use::default();
        self.add_uses(n, &mut 64, &mut it);
        let may_be_caught = self.f.flags & FN_TRY != 0 && self.nd(n).fl & F_TRAP != 0;
        it.reads |= may_be_caught as u64 * PROGRESS;
        it.writes |= (it.writes != 0) as u64 * PROGRESS;
        it
    }
    fn use_of_operand(&self, e: Ex) -> Use {
        let mut it = self.use_of(e.n);
        if e.k == E_MEM {
            it.reads |= self.place_at(e.n);
        }
        it
    }
    fn use_between(&self, from: Moment, to: Moment) -> Use {
        let (mut it, mut steps) = (Use::default(), 64);
        it.changes((from.acts != to.acts) as u64 * (WITHIN_REACH_OF_CALLS | ORDER));
        for s in self.ir.stmts.slice(from.stmts, to.stmts) {
            match s.op {
                _ if steps == 0 => return Use::ALL,
                S_EVAL | S_BRT | S_BRF => self.add_uses(s.a, &mut steps, &mut it),
                S_NOP | S_LABEL | S_JMP | S_SCOPE => steps -= 1,
                _ => return Use::ALL,
            }
        }
        it.reads |= (from != to) as u64 * PROGRESS;
        it.writes |= (it.writes != 0) as u64 * PROGRESS;
        it
    }
    fn insert_statement(&mut self, at: u32, it: Stmt) {
        self.restore_label_ahead_of(at);
        self.ir.stmts.push(it);
        let end = self.ir.stmts.n();
        self.ir.stmts.slice_mut(at, end).rotate_right(1);
        self.f.expr_marker += (self.f.expr_marker >= at) as u32;
    }
    /// Returns the number of statements that it takes.
    pub(crate) fn begin_scope_of_expression_ahead_of(&mut self, at: u32) -> u32 {
        self.expr_scope();
        if self.f.expr_marker < at {
            return 0;
        }
        self.insert_statement(at, self.ir.stmts[self.f.expr_marker]);
        self.f.expr_marker = at;
        1
    }
    pub(crate) fn forget_places_of_statements(&mut self) {
        (self.f.short, self.f.choice, self.f.last_call.end) = (0, [0; 3], 0);
    }
    pub(crate) fn evaluate_at(&mut self, at: u32, n: u32) -> u32 {
        if self.is_outside_of_code() || self.nd(n).ty == VOID {
            return n;
        } else if at == self.ir.stmts.n() {
            return self.stash(n);
        }
        let at = at + self.begin_scope_of_expression_ahead_of(at);
        let end = self.ir.stmts.n();
        let value = self.stash(n);
        if self.ir.stmts.n() != end {
            let it = self.ir.stmts.pop();
            self.insert_statement(at, it);
        }
        value
    }
    #[cold]
    pub(crate) extern "C" fn value_as_of(&mut self, end: Moment, e: Ex) -> Res<Ex> {
        if self.is_outside_of_code() {
            return Ok(e);
        }
        let first = end.stmts + self.begin_scope_of_expression_ahead_of(end.stmts);
        let behind = self.ir.stmts.n();
        let e = self.kept_value(e)?;
        self.move_behind(first, behind, self.ir.stmts.n());
        Ok(e)
    }
    /// The statements from `first` to `behind` change places with those from there to `end`.
    fn move_behind(&mut self, first: u32, behind: u32, end: u32) {
        for it in [first, behind, end] {
            self.restore_label_ahead_of(it);
        }
        (self.ir.stmts.slice_mut(first, end)).rotate_left((behind - first) as usize);
        self.forget_places_of_statements();
    }
    fn evaluate_now(&mut self, n: u32) -> u32 {
        self.evaluate_at(self.ir.stmts.n(), n)
    }
    extern "C" fn copy_at(&mut self, at: u32, e: Ex) -> Ex {
        if self.is_outside_of_code() || (e.fl & X_TEMP != 0 && self.nd(e.n).op == LADDR) {
            return e;
        }
        let first = at + self.begin_scope_of_expression_ahead_of(at);
        let (behind, to) = (self.ir.stmts.n(), self.address_of_temp(e.ty));
        let copy = self.copy(to, e.n, self.t(e.ty).size);
        self.eval(copy);
        self.move_behind(first, behind, self.ir.stmts.n());
        Ex {
            fl: X_TEMP,
            ..memx(to, e.ty & !3)
        }
    }
    fn evaluate_operand_at(&mut self, at: u32, e: &mut Ex) {
        match e.k {
            E_MEM => *e = self.copy_at(at, *e),
            _ => e.n = self.evaluate_at(at, e.n),
        }
    }
    /// For want of registers, which another reading of the function may have.
    extern "C" fn is_value_in_memory(&self, e: Ex) -> bool {
        e.k == E_MEM && self.is_vector(e.ty)
    }
    /// GCC takes it for a value, which it looks at when it is needed.
    fn is_value_to_gcc(&self, n: u32) -> bool {
        let d = self.nd(n);
        self.g.options.target.is_linux()
            && d.op == VAR
            && self.ir.vars[d.a].fl & (V_ADDR | V_VOLATILE) == 0
            && self.ir.vars[d.a].mt >= I32
            && self.ir.vars[d.a].reg == NOREG
    }
    #[inline(always)]
    pub(crate) fn order_operands(&mut self, k: u8, written: Ex, both: [&mut Ex; 2], end: Moment) {
        let (x, y) = (self.nd(both[0].n), self.nd(both[1].n));
        if end != self.now() || ((x.fl | y.fl) & F_SIDE != 0 && y.op != CONST) {
            self.order_operands_that_may_meet(k, written, both, end);
        } else if matches!(x.op, CONST | FCONST) {
            both[1].n = self.beside_constant(both[1].n, end);
        }
    }
    /// The constant has been read up to `end`. If it is what a call has come to, the other operand is not all there is to the value.
    pub(crate) fn beside_constant(&mut self, n: u32, end: Moment) -> u32 {
        match self.f.goal.address != 0 && self.f.goal.end.acts != end.acts {
            true => self.evaluate_now(n),
            false => n,
        }
    }
    /// The condition has come to a constant, but it is none.
    #[cold]
    pub(crate) extern "C" fn as_if_chosen(&mut self, e: Ex) -> Ex {
        if e.k == E_MEM && self.t(e.ty).size <= MOST_BYTES_COPIED_BY_CHOICE {
            return self.copy_at(self.ir.stmts.n(), e);
        } else if e.k == E_MEM {
            self.note_value_of_call(e, self.f.goal.end.stmts);
        } else if e.k == E_RV && self.f.goal.address != 0 {
            let n = self.evaluate_now(e.n);
            return Ex { n, ..e };
        }
        e
    }
    /// `written` is what has become the left one, which has been read up to `end`.
    #[inline(never)]
    fn order_operands_that_may_meet(
        &mut self,
        k: u8,
        written: Ex,
        both: [&mut Ex; 2],
        end: Moment,
    ) {
        let [l, r] = both;
        let is_known = |tu: &Tu, e: &Ex| e.k == E_RV && matches!(tu.nd(e.n).op, CONST | FCONST);
        if is_known(self, l) {
            r.n = self.beside_constant(r.n, end);
            return;
        }
        let (as_written, now) = (l.n, self.now());
        self.order_operands_that_vary(k, written, [l, r], end);
        if l.n == as_written && end.acts != now.acts && is_known(self, r) {
            l.n = self.beside_constant(l.n, now);
        }
    }
    fn order_operands_that_vary(&mut self, k: u8, written: Ex, both: [&mut Ex; 2], end: Moment) {
        let [l, r] = both;
        let rest = (self.use_of_operand(*r)).and(self.use_between(end, self.now()));
        if !self.use_of_operand(*l).meets(rest) {
            return;
        }
        let is_variable = matches!(written.k, E_VAR | E_REG)
            || (written.k == E_MEM
                && written.aux != 0
                && written.fl & X_BITFIELD == 0
                && self.nd(written.n).op <= GADDR);
        let is_put_last_by_gcc = self.g.options.target.is_linux()
            && is_variable
            && matches!(k, PLUS | STAR | AMP | BAR | CARET | LT..=NE)
            && self.kind(l.ty).max(self.kind(r.ty)) < KPTR + (k >= LT) as u8
            && self.t(written.ty).fl & TF_ATOMIC == 0;
        let is_converted = self.t(l.ty).mt < self.t(r.ty).mt.max(I32);
        let is_value = written.k == E_VAR && self.is_value_to_gcc(l.n);
        if is_converted || !(is_put_last_by_gcc || is_value) {
            self.evaluate_operand_at(end.stmts, l);
        } else if self.nd(r.n).fl & F_SIDE != 0 {
            r.n = self.evaluate_now(r.n);
        }
    }
    /// Of what is assigned to `l`, which has been read since `start`.
    #[inline(always)]
    pub(crate) fn goal(&self, k: u8, l: Ex, start: Moment) -> Goal {
        let end = self.now();
        let address = match k == ASSIGN && l.k == E_MEM && self.g.options.target.is_linux() {
            true if start == end => l.n,
            true => INTRICATE,
            false => 0,
        };
        Goal { address, end }
    }
    #[inline(always)]
    pub(crate) fn has_effects_on_the_way(&self, goal: Goal) -> bool {
        goal.address == INTRICATE || self.nd(goal.address).fl & F_SIDE != 0
    }
    /// What it takes to find the goal, which GCC does between the arguments and the call.
    pub(crate) fn use_of_goal(&self, goal: Goal) -> Use {
        match goal.address {
            0 => Use::default(),
            INTRICATE => Use::ALL,
            address => self.use_of(address),
        }
    }
    /// The target has been read from `start` to `end`.
    #[inline(never)]
    pub(crate) fn order_assignment(&mut self, k: u8, l: &mut Ex, r: &mut Ex, at: [Moment; 2]) {
        let ([start, end], now) = (at, self.now());
        if l.k == E_VAR {
            let is_changed = self.use_of(r.n).writes & self.place_of_variable(l.n) != 0;
            if k != ASSIGN && r.k == E_RV && is_changed {
                r.n = self.evaluate_now(r.n);
            }
            return;
        }
        let mut target = self.use_of(l.n).and(self.use_between(start, end));
        let value = self.use_of_operand(*r).and(self.use_between(end, now));
        if k != ASSIGN {
            target.reads |= self.place_at(l.n);
        }
        if !target.meets(value) || self.is_outside_of_code() {
            return;
        }
        let (d, follows_gcc) = (*self.nd(r.n), self.g.options.target.is_linux());
        let is_narrowed = l.fl & X_BITFIELD != 0
            && self.kind(l.ty) != KBOOL
            && l.bfw as i64 != self.t(l.ty).size * 8;
        let keeps_type = r.k == E_MEM
            || (self.hold_the_same(l.ty, r.ty) && !is_narrowed)
            || (self.kind(l.ty), self.kind(r.ty)) == (KPTR, KPTR);
        let is_aggregate = r.k == E_MEM && !self.is_value_in_memory(*r);
        let is_chosen = r.fl & X_TEMP != 0 || d.op == LADDR || self.is_chosen_by_address(*r);
        // GCC leaves the last step, if it is a call or a load, until it knows where the value goes.
        let waits = follows_gcc && k == ASSIGN && keeps_type;
        let mut turn_of_target = None;
        if waits && self.is_value_of_call(*r) {
            turn_of_target = Some(self.f.value_of_call.begins);
        } else if (is_aggregate && (!follows_gcc || is_chosen))
            || (follows_gcc && k != ASSIGN && end == now && d.fl & F_SIDE == 0)
        {
            turn_of_target = Some(end.stmts);
        } else if waits && d.op == LOAD && r.k == E_RV {
            if self.use_of(d.a).meets(target) {
                let address = self.evaluate_now(d.a);
                r.n = self.load(d.x, address, d.fl & F_VOL != 0);
                self.ir.nodes[r.n].c = d.c;
            }
            turn_of_target = Some(self.ir.stmts.n());
        } else if waits && d.op == VAR && r.k == E_RV {
            turn_of_target = Some(now.stmts);
        } else if r.k == E_MEM && !is_aggregate && (!waits || is_chosen) {
            *r = self.copy_at(now.stmts, *r);
        } else if r.k != E_PAIR && self.use_of(r.n).meets(target) {
            r.n = self.evaluate_now(r.n);
        }
        let mut at = turn_of_target.unwrap_or_else(|| self.ir.stmts.n());
        if start.stmts != end.stmts && at != end.stmts {
            let more = self.begin_scope_of_expression_ahead_of(start.stmts);
            at = turn_of_target.map_or_else(|| self.ir.stmts.n(), |it| it + more);
            self.move_behind(start.stmts + more, end.stmts + more, at);
        }
        if (turn_of_target.is_some() || r.k == E_MEM) && self.use_of(l.n).meets(value) {
            l.n = self.evaluate_at(at, l.n);
        }
    }
    /// A vector is read in its turn, whether there are registers for it or not, and so is a choice.
    #[inline(never)]
    pub(crate) extern "C" fn large_argument(&mut self, a: Ex, goal: Goal) -> Ex {
        let is_vector = self.is_vector(a.ty);
        if is_vector {
            self.note_action();
        }
        let is_last = self.tok.k() != lex::COMMA && !self.has_effects_on_the_way(goal);
        let is_value = is_vector || self.is_chosen_by_address(a) || self.is_value_of_call(a);
        match a.k == E_MEM && is_value && !is_last {
            true => self.copy_at(self.ir.stmts.n(), a),
            false => a,
        }
    }
    #[inline(always)]
    pub(crate) fn turn_since(&self, start: Moment, mut kind: Argument) -> Turn {
        let end = self.now();
        // What an inlined function comes to is no different from a call.
        if kind == Argument::Value && start.acts != end.acts {
            kind = Argument::InTurn;
        }
        Turn { end, kind }
    }
    /// To be called from the last one to the first, with what those behind it use. Returns the node, and whether it counts on effects to come first.
    pub(crate) fn argument_in_turn(&mut self, n: u32, it: Turn, rest: &mut Use) -> (u32, bool) {
        let (d, target) = (*self.nd(n), self.g.options.target);
        if d.op == OPAQUE {
            let kind = Argument::InTurn;
            let (address, _) = self.argument_in_turn(d.a, Turn { kind, ..it }, rest);
            return (self.mk2(OPAQUE, I64, 0, 0, address, d.b, 0), false);
        }
        let own = self.use_of(n);
        let meets = own.meets(rest.and(self.use_between(it.end, self.now())));
        // Elsewhere the last one comes first, which nobody can count on for calls.
        let reads_in_turn =
            target.system == System::MacOs || (target.is_linux() && target.arch == Arch::Arm64);
        let waits = d.fl & F_SIDE == 0
            && match it.kind {
                Argument::Value => !reads_in_turn || self.is_value_to_gcc(n),
                kind => kind == Argument::Part,
            };
        *rest = rest.and(own);
        match meets && !waits {
            true => (self.evaluate_at(it.end.stmts, n), false),
            false => (n, meets),
        }
    }
    pub(crate) fn is_read_when_called(&self, n: u32, it: Turn) -> bool {
        it.kind == Argument::Part || (it.kind == Argument::Value && self.is_value_to_gcc(n))
    }
    /// Of what is no call, but is written like one. The operands are those from `first` on, and have the turns from `turns` on.
    pub(crate) fn order_values(&mut self, first: u32, turns: u32) {
        let (mut rest, mut effects_are_due) = (Use::default(), false);
        for i in (0..self.turns.n() - turns).rev() {
            let (n, turn) = (self.args[first + i], self.turns[turns + i]);
            let (n, waits) = self.argument_in_turn(n, turn, &mut rest);
            self.args[first + i] = n;
            effects_are_due |= waits;
        }
        for at in (first..self.args.n()).filter(|_| effects_are_due) {
            if self.nd(self.args[at]).fl & F_SIDE != 0 {
                self.args[at] = self.evaluate_now(self.args[at]);
            }
        }
        self.turns.truncate(turns);
    }
    fn evaluate_arguments(&mut self, first: u32, is_due: &dyn Fn(&Tu, u32) -> bool) {
        for at in (first..self.args.n()).step_by(2) {
            let (n, d) = (self.args[at], *self.nd(self.args[at]));
            if d.op != OPAQUE && is_due(self, n) {
                self.args[at] = self.evaluate_now(n);
            } else if d.op == OPAQUE && is_due(self, d.a) {
                let address = self.evaluate_now(d.a);
                self.args[at] = self.mk2(OPAQUE, I64, 0, 0, address, d.b, 0);
            }
        }
    }
    /// The arguments from `first` on have the turns from `turns` on, and the copies from `copies` on.
    /// Returns the function, and the statement with which the call begins.
    #[inline(never)]
    pub(crate) fn order_call(
        &mut self,
        to: (u32, Moment),
        bases: [u32; 3],
        goal: Goal,
    ) -> [u32; 2] {
        let ([first, turns, copies], mut rest) = (bases, Use::default());
        let mut effects_are_due = self.copies_of_arguments.n() != copies;
        for i in (0..self.turns.n() - turns).rev() {
            let (n, turn) = (self.args[first + i * 2], self.turns[turns + i]);
            let (n, waits) = self.argument_in_turn(n, turn, &mut rest);
            self.args[first + i * 2] = n;
            effects_are_due |= waits;
        }
        let (own, goal) = (self.use_of(to.0), self.use_of_goal(goal));
        let are_all_due = goal.meets(rest.and(own));
        effects_are_due |= are_all_due;
        let is_due = own.meets(rest.and(goal).and(self.use_between(to.1, self.now())))
            || (effects_are_due && self.nd(to.0).fl & F_SIDE != 0);
        let function = match is_due {
            true => self.evaluate_at(to.1.stmts, to.0),
            false => to.0,
        };
        if effects_are_due {
            self.evaluate_arguments(first, &|tu, n| tu.nd(n).fl & F_SIDE != 0);
        }
        for i in (0..self.turns.n() - turns).filter(|_| are_all_due) {
            let (n, turn) = (self.args[first + i * 2], self.turns[turns + i]);
            let d = *self.nd(n);
            if d.op == OPAQUE && self.use_of(d.a).meets(goal) {
                let address = self.evaluate_now(d.a);
                self.args[first + i * 2] = self.mk2(OPAQUE, I64, 0, 0, address, d.b, 0);
            } else if !self.is_read_when_called(n, turn) && self.use_of(n).meets(goal) {
                self.args[first + i * 2] = self.evaluate_now(n);
            }
        }
        let begins = self.ir.stmts.n();
        for i in copies..self.copies_of_arguments.n() {
            self.eval(self.copies_of_arguments[i]);
        }
        self.copies_of_arguments.truncate(copies);
        [function, begins]
    }
    /// What has been put aside ahead of such a call has to be there when it returns for the second time.
    #[cold]
    pub(crate) fn keep_places_for_calls_that_return_twice(&mut self, outermost: u32) {
        let ir = &mut self.ir;
        let mut has_call = vec![false; ir.nodes.len()];
        for (n, d) in ir.nodes.all().iter().enumerate() {
            let mut it = d.op == CALL && d.x & CALL_TWICE != 0;
            each_child!(d, ir.extra, |c| it |= has_call[c as usize]);
            has_call[n] = it;
        }
        let (mut is_open, mut scope) = (vec![false; ir.scopes.len()], outermost);
        for s in ir.stmts.all() {
            match s.op {
                S_SCOPE => scope = s.a,
                S_NOP | S_LABEL | S_JMP => {}
                _ if !has_call[s.a as usize] => {}
                _ => {
                    let mut it = scope;
                    while it != 0 && !core::mem::replace(&mut is_open[it as usize], true) {
                        it = ir.scopes[it].parent;
                    }
                }
            }
        }
        let all = ir.vars.all_mut().iter_mut().skip(1);
        (all.filter(|it| is_open[it.scope as usize])).for_each(|it| it.scope = outermost);
    }
}
