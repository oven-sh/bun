use crate::inline::{B_COLD, B_INLINE, each_child};
use crate::ir::*;
use crate::link::*;
use crate::object::Kind;
use crate::opt::{self, Answers, Input, Outcome, Output, Prologue, Wish};
use crate::program::Tuning;
use crate::tail_calls::Callee;
use crate::util::UVec;
use crate::*;
use core::ops::Range;
use std::collections::{BTreeMap, BTreeSet};

#[derive(Copy, Clone)]
pub(crate) struct Reference {
    pub(crate) offset: u32,
    pub(crate) kind: u8,
    pub(crate) target: u8,
    pub(crate) symbol: u32,
    pub(crate) addend: i32,
}

#[derive(Copy, Clone)]
pub(crate) struct Save {
    pub(crate) register: u32,
    pub(crate) offset_from_frame_pointer: i32,
}

/// What Windows is to be told of a function.
pub(crate) struct Frame<'a> {
    pub(crate) code: Range<u32>,
    pub(crate) prologue: Range<u32>,
    /// By ascending register.
    pub(crate) saves: &'a [Save],
    pub(crate) handler: Vec<u8>,
}

impl Frame<'_> {
    pub(crate) fn bytes_saved(&self) -> i32 {
        let offsets = self.saves.iter().map(|it| it.offset_from_frame_pointer);
        (15 - offsets.min().unwrap_or(0)) & !15
    }
}

/// A function that has been read to be optimized.
struct Job {
    g: u32,
    input: Input,
    /// What `Link::labels` has noted.
    tables: UVec<[u32; 3]>,
}

/// Functions to optimize, which takes nothing else.
pub struct Work {
    /// Those that have been asked for come first.
    jobs: Vec<Job>,
    link: Link,
    kept: opt::Kept,
    library: opt::Library,
    outcomes: Vec<Outcome>,
    spares_what_is_unused: bool,
}

impl Work {
    pub fn run(&mut self) {
        let inputs: Vec<&Input> = self.jobs.iter().map(|it| &it.input).collect();
        let (link, library) = (&self.link, &self.library);
        self.outcomes = opt::compile_all(&inputs, link, &mut self.kept, library, false);
        let (all, spares) = (&mut self.outcomes, self.spares_what_is_unused);
        opt::provide_for_refusal(&inputs, link, &self.kept, library, all, spares);
    }
}

fn missing_for_address_in(code: &Output, l: &mut Link) -> Option<u32> {
    (code.references.iter())
        .filter(|it| matches!(it.target, T_SYMBOL | T_WORD_WITH_ADDRESS))
        .find_map(|it| l.missing_for(it.symbol))
}

/// What the code at `Machine::counter_ran_out` has found.
pub struct Interrupted<'a> {
    pub gprs: &'a mut [u64],
    pub resume_at: &'a mut u64,
    pub function: u32,
    pub place: u32,
}

/// Some passes take more than linear time.
const MOST_NODES_OPTIMIZED: u32 = 300_000;
const MOST_NODES_THAT_WAIT: u32 = 4_000_000;
/// By the number of calls that lead there.
const MOST_NODES_OF_CALLEES: [u32; 5] = [300, 200, 120, 80, 0];
const MOST_NODES_OF_WORK: u32 = 10_000;
// Values of a counter.
pub const NEVER: u64 = 0x7fff_fff0;
const SOON: u64 = 4096 * Tuning::COST_OF_TURN as u64;

/// Places in a function, beside its entry (0) and the numbers of its loops.
pub(crate) const NOWHERE: u32 = 0x7f_ffff;
pub(crate) const DISPATCH: u32 = 0x80_0000;

/// Where the baseline keeps a variable, or a piece of one.
#[derive(Copy, Clone)]
struct Home {
    named: u32,
    at: i32,
    off: u16,
    mt: u8,
    reg: u8,
    addressed: bool,
    is_realigned: bool,
}
/// Code that takes over at a place in a function. Zero as long as there is none.
#[derive(Copy, Clone, Default)]
struct Entry {
    func: u32,
    place: u32,
    code: u64,
    labels: u32,
    /// With calls that are under way, as a value of the counter.
    patience: u64,
}
fn only_marks_place(d: &Var) -> bool {
    d.fl & V_ADDR != 0 && d.mt < AGG && d.weight == 0
}
#[derive(Default)]
struct Depths {
    are_compared: bool,
    /// Functions that do little but look at their frame.
    told_by: Vec<u32>,
    /// A function, and one whose result it compares.
    results: Vec<[u32; 2]>,
}

impl Depths {
    fn who_compares(&self) -> impl Iterator<Item = u32> {
        let of = |&teller: &u32| self.results.iter().filter(move |it| it[1] == teller);
        self.told_by.iter().flat_map(of).map(|it| it[0])
    }
}

#[derive(Default)]
pub(crate) struct State {
    homes: Vec<Home>,
    labels: Vec<u64>,
    /// Of all that has been asked for.
    entries: Vec<Entry>,
    /// How many of them have been seen to.
    taken: usize,
    handed_in: usize,
    pub(crate) is_optimizing: bool,
    tuning_of_the_other: Tuning,
    pub(crate) is_ahead_of_first_call: bool,
    has_optimized: bool,
    depths: Depths,
    kept: opt::Kept,
    /// Ahead of their first call, since work has last been taken.
    optimized_out_of_turn: Vec<u32>,
}

impl State {
    fn lend_what_is_kept(&mut self) -> opt::Kept {
        self.optimized_out_of_turn.clear();
        let stand_in = self.kept.stand_in();
        core::mem::replace(&mut self.kept, stand_in)
    }
    pub(crate) fn has_work(&self) -> bool {
        self.taken != self.entries.len()
    }
    /// Where it starts, and the function.
    pub(crate) fn code_made(&self) -> impl Iterator<Item = (u64, u32)> {
        let all = self.entries.iter().filter(|it| it.code != 0);
        all.map(|it| (it.code, it.func))
    }
    fn number_of_entry(&self, func: u32, place: u32) -> Option<usize> {
        self.entries
            .iter()
            .rposition(|it| (it.func, it.place) == (func, place))
    }
}

impl FnIr {
    /// By optimized code, which may read what the baseline has left out.
    pub(crate) fn may_be_continued_with_other_answers(&self) -> bool {
        self.flags & FN_ASKS_WHAT_IS_KNOWN != 0 && self.flags & (FN_LOOPS | FN_LABELADDR) != 0
    }
}

impl Link {
    fn consider(&mut self, g: u32) {
        let s = &mut self.syms[g];
        if s.body != 0 && s.fl & G_CONSIDERED == 0 {
            s.fl |= G_CONSIDERED;
            self.considered.push(g);
        }
    }
    fn aim_call(&mut self, d: &mut Node, caller: u32) {
        d.a = self.aliased(d.a);
        self.consider(d.a);
        if !self.runs_here() && self.defines(d.a) {
        } else if d.a != caller && self.syms[d.a].fl & G_OPTIMIZED == 0 {
            d.x |= THROUGH_WORD;
        }
    }
    fn aim_address(&mut self, d: &mut Node) {
        (d.a, d.x) = (self.aliased(d.a), 0);
        let s = self.syms[d.a];
        let is_known = s.fl & G_IMPORT != 0 && !self.is_spared(d.a);
        if !self.defines(d.a) && !(self.runs_here() && is_known) {
            d.x = THROUGH_WORD;
        } else if !self.runs_here() || s.may_lack {
            self.consider(d.a);
        } else {
            self.consider(d.a);
            let address = self.final_address(d.a);
            if address.wrapping_sub(self.base) >= BYTES_OF_PROGRAM as u64 {
                let address = address.wrapping_add_signed(d.imm());
                (d.op, d.a, d.b, d.c) = (CONST, 0, address as u32, (address >> 32) as u32);
            }
        }
    }
    /// The symbol and the addend for a relocation. `last` has the latest word with an address.
    fn target_of(&mut self, it: &Reference, literals: &[u32], last: &mut [u32; 2]) -> (u32, i64) {
        let g = it.symbol;
        let place = match (it.target, self.runs_here()) {
            (T_LITERAL, _) => literals[g as usize],
            (T_SYMBOL | T_CODE, false) => {
                self.want(g);
                return (g, it.addend as i64);
            }
            (T_SYMBOL, true) => (self.final_address(g) - self.base) as u32,
            // It calls itself, and has been inlined ahead of its first call.
            (T_CODE, true) if self.syms[g].fl & G_DEFINED == 0 => {
                let slot = self.call_slot(g);
                self.write_jump_through(CODE, slot)
            }
            (T_CODE, true) => (self.syms[g].addr - self.base) as u32,
            (T_WORD_WITH_CODE, true) => self.call_slot(g),
            (T_WORD_WITH_ADDRESS, true) => {
                if last[0] != g {
                    *last = [g, self.word_with_address(g, 0)];
                }
                last[1]
            }
            _ => self.slot(g),
        };
        (0, place as i64 + it.addend as i64)
    }
    fn place_code(&mut self, job: Job, code: &Output) -> u32 {
        let alignment = self.syms[job.g].align.max(code.alignment);
        let room = self.sets.room_left.remove(&job.g);
        if room.is_some_and(|it| it.1 < code.bytes.len() as u64) {
            self.refuse_section_to(job.g);
        }
        let start = match room {
            Some((start, _)) => start,
            None => self.bump(CODE, code.bytes.len() as u64, alignment as u64),
        };
        if self.error.is_some() {
            return start;
        }
        self.write(start, &code.bytes);
        let place = |it: &Vec<u8>| self.string(it, it.len().next_power_of_two() as u64);
        let literals: Vec<u32> = code.literals.iter().map(place).collect();
        let mut last = [0; 2];
        for it in &code.references {
            let kind = match it.kind {
                R_NEAR32 => Kind::Near32,
                R_BRANCH26 => Kind::Branch26,
                R_PAGE21 => Kind::Page21,
                R_OFFSET_IN_PAGE => Kind::OffsetInPage,
                _ => unreachable!(),
            };
            if it.target != T_LITERAL {
                self.note_use(job.g, it.symbol);
            }
            let (symbol, addend) = self.target_of(it, &literals, &mut last);
            self.relocate_later(start + it.offset, kind, symbol, addend);
        }
        let handler =
            |l: &mut Link| l.handler_for(&[], job.input.header.flags & FN_ENTRY_POINT != 0, &|_| 0);
        match &code.prologue {
            Prologue::None => {}
            Prologue::X64(info) => {
                let handler = handler(self);
                x64::write_unwind_info(
                    self,
                    start..start + code.size_of_code,
                    info.clone(),
                    &handler,
                );
            }
            Prologue::Arm64 {
                end,
                saves,
                bytes_of_home,
            } => {
                let (code, prologue) = (start..start + code.size_of_code, start..start + end);
                let frame = Frame {
                    code,
                    prologue,
                    saves,
                    handler: handler(self),
                };
                arm64::describe_frame(self, &frame, *bytes_of_home);
            }
        }
        self.labels = job.tables;
        self.write_addresses_of_labels(|label| {
            let at = job.input.labels.iter().position(|&x| x == label);
            start + at.map_or(0, |i| code.offsets_of_labels[i])
        });
        start
    }
}

impl Tu {
    fn names_table_of_labels(&self, n: u32) -> bool {
        let d = self.nd(n);
        let mut found = d.op == GADDR && self.g.link.syms[d.a].fl & G_LABELS != 0;
        each_child!(d, self.ir.extra, |c| found |= self.names_table_of_labels(c));
        found
    }
    /// Each compilation has tables of its own, so an address may only go from a table straight to `goto`.
    #[cold]
    pub(crate) fn keeps_labels_in_tables(&self) -> bool {
        self.ir.stmts.all().iter().all(|s| match s.op {
            S_NOP | S_LABEL | S_JMP | S_SCOPE => true,
            S_RET2 => !self.names_table_of_labels(s.a) && !self.names_table_of_labels(s.b),
            S_IJMP => {
                let is_table = |n| self.nd(n).op == GADDR && self.names_table_of_labels(n);
                let is_element =
                    |at: &Node| at.op == ADD && is_table(at.a) && !self.names_table_of_labels(at.b);
                let target = self.nd(s.a);
                target.op == LOAD && (is_table(target.a) || is_element(self.nd(target.a)))
            }
            _ => !self.names_table_of_labels(s.a),
        })
    }
    /// The coroutines of Tcl want to find the stack as deep as they have left it.
    pub(crate) fn look_for_comparison_of_depths(&mut self, f: &mut FnIr) {
        let calls = self.ir.scopes[f.scope0].calls as u32;
        if f.flags & FN_FRAME != 0 && f.nparams + calls == 0 {
            self.g.tier.depths.told_by.push(f.func);
        }
        let mut vars = self.ir.vars.all().iter();
        if f.flags & FN_COMPARES_WORDS != 0
            && (f.flags & (FN_FRAME | FN_ASKS) != 0 || vars.any(only_marks_place))
        {
            let compares = self.compares_place_in_frame(f.func);
            f.flags |= compares as u32 * FN_NO_TIER;
            self.g.tier.depths.are_compared |= compares;
        }
    }
    /// For being the same as another. The results of calls with which it does that are noted.
    #[cold]
    fn compares_place_in_frame(&mut self, function: u32) -> bool {
        const FRAME: u32 = u32::MAX;
        const VARIABLE: u32 = u32::MAX - 1;
        let (mut nodes, mut vars) = (vec![0; self.ir.nodes.len()], vec![0; self.ir.vars.len()]);
        let (mut frame, mut variable, mut is_used) = (false, false, false);
        for (n, d) in self.ir.nodes.all().iter().enumerate() {
            let [a, b] = [d.a, d.b].map(|it| nodes.get(it as usize).copied().unwrap_or(0));
            nodes[n] = match d.op {
                FRAMEADDR => FRAME,
                LADDR => only_marks_place(&self.ir.vars[d.a]) as u32 * VARIABLE,
                CALL if d.x & CALL_DIRECT != 0 && d.c == 0 => d.a,
                VAR => vars[d.a as usize],
                SETVAR => {
                    vars[d.a as usize] = b.max(vars[d.a as usize]);
                    b
                }
                ir::COMMA => b,
                STORE if a != VARIABLE => b,
                CMP if d.x <= C_NE && a != b && !self.is_const(d.b) => {
                    for it in [a, b] {
                        match it {
                            0 => {}
                            FRAME => frame = true,
                            VARIABLE => variable = true,
                            of => self.g.tier.depths.results.push([function, of]),
                        }
                    }
                    0
                }
                CMP => 0,
                _ => {
                    each_child!(d, self.ir.extra, |c| is_used |=
                        nodes[c as usize] == VARIABLE);
                    0
                }
            };
        }
        frame || (variable && !is_used)
    }
    #[cfg(debug_assertions)]
    pub(crate) fn hash_of_variables(&self) -> u32 {
        let named = self.named.slice(self.named_base, self.named.n()).iter();
        named.fold(self.user_labels.n(), |all, &v| {
            let d = &self.ir.vars[v];
            (all.rotate_left(7) ^ d.size ^ (d.mt as u32) << 24).wrapping_mul(0x9e37_79b1)
        })
    }
    #[cold]
    pub(crate) fn keep_all_variables(&mut self, f: &FnIr) {
        self.pieces.clear();
        for i in 0..f.nparams {
            let d = &mut self.ir.vars[self.ir.extra[f.params + i * 4]];
            d.weight = d.weight.max(1);
        }
    }
    pub(crate) fn note_homes(&mut self, f: &FnIr, body: u32) {
        let (s, b) = (&mut self.g.tier, &mut self.g.bodies[body]);
        b.flags = f.flags | (self.ir.scopes[f.scope0].calls as u32 * FN_CALLS);
        if body == 0 || f.flags & (FN_LOOPS | FN_LABELADDR) == 0 {
            return;
        }
        b.homes[0] = s.homes.len() as u32;
        for (i, &v) in self
            .named
            .slice(self.named_base, self.named.n())
            .iter()
            .enumerate()
        {
            let d = self.ir.vars[v];
            if d.mt == AGG && d.fl & V_ADDR == 0 {
                let first = self.pieces.all().partition_point(|p| p.of < v);
                for p in self.pieces.all()[first..].iter().take_while(|p| p.of == v) {
                    let d = self.ir.vars[p.var];
                    if d.weight != 0 {
                        s.homes.push(Home {
                            named: i as u32,
                            at: d.off,
                            off: p.off as u16,
                            mt: d.mt,
                            reg: d.reg,
                            addressed: false,
                            is_realigned: false,
                        });
                    }
                }
            } else if d.weight != 0 || d.fl & V_ADDR != 0 {
                s.homes.push(Home {
                    named: i as u32,
                    at: d.off,
                    off: 0,
                    mt: d.mt,
                    reg: d.reg,
                    addressed: d.fl & (V_ADDR | V_VOLATILE) != 0,
                    is_realigned: self.realigned.contains(&v),
                });
            }
        }
        b.homes[1] = s.homes.len() as u32;
        b.labels[0] = s.labels.len() as u32;
        b.labels[1] = b.labels[0] + self.user_labels.n();
        for &l in self.user_labels.all() {
            let address = self.g.link.base + self.g.place_of(&self.ir, l) as u64;
            self.g.tier.labels.push(address);
        }
        self.g.bodies[body].exit = self.g.place_of(&self.ir, 0);
    }
    /// The one with the target of a computed `goto`, and the first for floating point numbers.
    fn registers_of_baseline(&self) -> (u8, u8) {
        match self.g.options.target.arch {
            Arch::X64 => (x64::REGISTER_OF_TARGET, x64::FIRST_FPR),
            Arch::Arm64 => (arm64::REGISTER_OF_TARGET, arm64::FIRST_FPR),
        }
    }
    /// Turns the function into one that takes the registers and the frame of the baseline and starts at `place`.
    fn enter_at(
        &mut self,
        f: &mut FnIr,
        body: u32,
        place: u32,
    ) -> Option<(u32, Vec<(u32, u32, i32)>)> {
        let b = self.g.bodies[body];
        #[cfg(debug_assertions)]
        assert_eq!(b.hash_of_variables, self.hash_of_variables());
        let head = if place == DISPATCH {
            0
        } else {
            self.ir
                .stmts
                .all()
                .iter()
                .find(|s| s.op == S_LABEL && s.c == place)?
                .a
        };
        (self.f.scope, self.f.weight) = (f.scope0, 1);
        let vars = [
            self.new_var(I64, 8, 8),
            self.new_var(I64, 8, 8),
            self.new_var(I64, 8, 8),
        ];
        f.params = self.ir.extra.n();
        f.nparams = 3;
        for (i, v) in vars.into_iter().enumerate() {
            self.ir.extra.extend(&[v, A_GPR | i as u32, 0, I64 as u32]);
        }
        let [gprs, fprs, frame] = vars.map(|v| self.var_node(v));
        let (target, first_fpr) = self.registers_of_baseline();
        let old = self.ir.stmts.n();
        let mut shared = Vec::new();
        for i in b.homes[0]..b.homes[1] {
            let h = self.g.tier.homes[i as usize];
            let v = self.named[self.named_base + h.named];
            let d = self.ir.vars[v];
            let has_registers = self.has_registers_for(h.mt);
            if !has_registers && h.reg != NOREG {
                continue;
            }
            let from = if h.is_realigned {
                let end = self.add_off(frame, (h.at + d.align as i32 - 1) as i64);
                let mask = self.iconst(I64, -(d.align as i64));
                self.bin(AND, I64, end, mask)
            } else if h.reg == NOREG {
                self.add_off(frame, h.at as i64)
            } else if h.reg < first_fpr {
                self.add_off(gprs, h.reg as i64 * 8)
            } else if h.mt > V128 {
                let number = (h.reg - first_fpr) as i64;
                self.add_off(gprs, x64::OFFSET_OF_WIDE_VECTORS + number * 64)
            } else {
                self.add_off(fprs, (h.reg - first_fpr) as i64 * 16)
            };
            let n = if h.mt == AGG {
                let to = self.laddr(v, 0);
                self.copy(to, from, d.size as i64)
            } else if !has_registers {
                let to = self.laddr(v, h.off as i32);
                self.copy(to, from, MT_SIZE[h.mt as usize] as i64)
            } else {
                let value = self.load(h.mt, from, false);
                if d.mt == AGG {
                    let to = self.laddr(v, h.off as i32);
                    self.store(h.mt, to, value, false)
                } else {
                    self.set_var(v, value)
                }
            };
            let at = self.stmt(S_EVAL, 0, n, 0);
            if h.addressed {
                if !h.is_realigned {
                    self.ir.vars[v].align = d.align.min(16);
                }
                shared.push((v, at - old, h.at));
            }
        }
        if place == DISPATCH {
            let n = self.add_off(gprs, target as i64 * 8);
            let n = self.load(I64, n, false);
            self.stmt(S_IJMP, 0, n, 0);
        } else {
            self.stmt(S_JMP, 0, 0, head);
        }
        let n = self.ir.stmts.n();
        self.ir.stmts.slice_mut(0, n).rotate_left(old as usize);
        (f.stmt1, f.var1) = (n, self.ir.vars.n());
        f.flags &= !(FN_VARARG | FN_ENTRY_POINT | FN_MUST_LEAVE);
        f.incoming = self.places().stack;
        let calls = self.ir.nodes.all_mut().iter_mut().filter(|d| d.op == CALL);
        calls.for_each(|d| d.x &= !CALL_TAIL);
        Some((vars[2], shared))
    }
    pub(crate) fn find_tail_calls(&mut self, f: &FnIr) {
        let (l, traits) = (&mut self.g.link, &mut self.g.tier.kept.traits);
        let (options, is_all_read) = (&self.g.options, self.g.lazy);
        self.ir.find_tail_calls(f, &mut |ir, call| {
            let g = call.a;
            if l.defines(g) || (!is_all_read && l.may_yet_define(g)) {
                return Callee::Own;
            }
            traits.look_up(g, l.name(g), l.target, options.trusts_name(l.name(g)));
            traits.foreign_callee(ir, call)
        });
    }
    /// Settles how the code gets at what has a name.
    fn aim_references(&mut self, n: u32, caller: u32) {
        let (d, l) = (&mut self.ir.nodes[n], &mut self.g.link);
        if (d.op == GADDR || (d.op == CALL && d.x & CALL_DIRECT != 0))
            && l.syms[d.a].fl & (G_FUNC | G_LOCAL) == G_FUNC
            && !l.defines(d.a)
        {
            let (traits, name) = (&mut self.g.tier.kept.traits, l.name(d.a));
            traits.look_up(d.a, name, l.target, self.g.options.trusts_name(name));
            self.f.flags |= traits.makes_strict(d.a) as u32 * FN_STRICT;
        }
        match d.op {
            GADDR if l.leads_to_neighbours(d.a) && !l.is_missing(d.a) => {
                return self.hide_address(n);
            }
            GADDR if d.a != 0 && d.x != THROUGH_WORD => l.aim_address(d),
            CALL if d.x & (CALL_DIRECT | THROUGH_WORD) == CALL_DIRECT => l.aim_call(d, caller),
            _ => {}
        }
        let d = *d;
        each_child!(d, self.ir.extra, |c| self.aim_references(c, caller));
    }
    /// So that the optimizer takes it for a pointer to anything.
    #[cold]
    fn hide_address(&mut self, n: u32) {
        let (d, l) = (*self.nd(n), &mut self.g.link);
        let word = l.bump(SLOTS, 8, 8);
        l.pointer(word, d.a, d.imm());
        let at = self.gaddr(0, word as i64);
        let address = self.load(I64, at, false);
        self.ir.nodes[n] = *self.nd(address);
        self.aim_references(at, 0);
    }
    fn read_body_to_optimize(&mut self, g: u32, body: u32, place: u32) -> Res<Option<Job>> {
        let b = self.g.bodies[body];
        self.begin_body(&b);
        let mut f = self.function_body(b.sym, b.ty, body)?;
        if f.flags & (FN_TOO_DEEP | FN_NO_TIER | FN_TRY) != 0
            || f.node1 + f.stmt1 > MOST_NODES_OPTIMIZED
        {
            return Ok(None);
        }
        f.func = g;
        let (mut frame, mut shared) = (0, Vec::new());
        if place != 0 {
            let Some(e) = self.enter_at(&mut f, body, place) else {
                return Ok(None);
            };
            (frame, shared, f.func) = (e.0, e.1, u32::MAX);
        }
        self.split(&mut f, true);
        // What may be pointed to stays where it is.
        for (v, at, off) in shared {
            if self.ir.vars[v].fl & (V_ADDR | V_VOLATILE) != 0 {
                self.ir.vars[v].fl |= V_SAME;
                self.ir.vars[v].off = off;
                self.ir.stmts[at].op = S_NOP;
            }
        }
        self.realign(&mut f);
        (f.var1, f.label1) = (self.ir.vars.n(), self.ir.alias.n());
        for i in 0..self.ir.stmts.n() {
            let s = self.ir.stmts[i];
            if !matches!(s.op, S_NOP | S_LABEL | S_JMP | S_SCOPE) {
                self.aim_references(s.a, f.func);
            }
            if s.op == S_RET2 {
                self.aim_references(s.b, f.func);
            }
        }
        f.flags |= self.f.flags & FN_STRICT | (self.g.has_traps as u32 * FN_STRICT);
        Ok(Some(Job {
            g,
            input: Input {
                ir: self.ir.clone(),
                header: f,
                labels: self.user_labels.all().to_vec(),
                place,
                frame_that_is_left: frame,
                features: self.f.features | self.g.features_of_machine,
                wish: match (self.syms[b.sym].fl & SF_NOINLINE, b.state & B_INLINE) {
                    (0, 0) => Wish::None,
                    (0, _) => Wish::Hinted,
                    _ => Wish::Never,
                },
                is_cold: b.state & B_COLD != 0,
                is_root: false,
                name: opt::Name::of(self.g.link.name(g)),
            },
            tables: core::mem::take(&mut self.g.link.labels),
        }))
    }
    pub(crate) fn read_for_the_other_tier(&mut self) {
        let (tier, tuning) = (&mut self.g.tier, &mut self.g.tuning);
        tier.is_optimizing = !tier.is_optimizing;
        core::mem::swap(tuning, &mut tier.tuning_of_the_other);
    }
    fn read_to_optimize(&mut self, g: u32, place: u32) -> Res<Option<Job>> {
        let _at_work = opt::AtWork::on(opt::Name::of(self.g.link.name(g)));
        let body = self.g.link.syms[g].body;
        let b = self.g.bodies[body];
        if !b.flags & (FN_ASM | FN_NO_TIER) == 0 {
            return Ok(None);
        }
        self.turn_into(b.tu);
        self.g.tier.tuning_of_the_other = Tuning::WHEN_OPTIMIZING;
        self.read_for_the_other_tier();
        let outer = self.begin_late(&b)?;
        let job = self.read_body_to_optimize(g, body, place)?;
        self.g.link.labels.clear();
        self.end_late(outer);
        self.read_for_the_other_tier();
        self.check_linking()?;
        Ok(job)
    }
    pub(crate) fn library(&mut self) -> opt::Library {
        let (l, kept) = (&mut self.g.link, &mut self.g.tier.kept);
        opt::library(l.target, |name, is_needed| {
            let g = l.global(name, true);
            l.syms[g].fl |= (name == opt::IS_THERE_WITH_AVX2) as u16 * G_WEAK;
            let is_usual =
                self.g.options.trusts_name(name) && !l.defines(g) && l.syms[g].fl & G_FUNC != 0;
            if is_usual {
                kept.traits.look_up(g, name, l.target, true);
            }
            (is_usual || is_needed) as u32 * l.aliased(g)
        })
    }
    /// For what is built ahead of time.
    pub(crate) fn optimize_what_is_used(&mut self) -> Res {
        let (mut next, mut jobs, mut nodes) = (0, Vec::new(), 0);
        let mut to_gather = core::mem::take(&mut self.g.link.sets.to_gather);
        let held_back: BTreeSet<u32> = to_gather.iter().map(|it| it[2]).collect();
        let mut held = BTreeMap::new();
        // The last steps of the optimizer may call them.
        for g in self.library().into_iter().filter(|&it| it != 0) {
            let l = &mut self.g.link;
            let copies = l.inline_definitions.iter().filter(|it| it.of == g);
            for it in Vec::from_iter(copies.map(|it| it.copy).chain([g])) {
                l.syms[it].fl |= G_POINTED_TO;
                l.consider(it);
            }
        }
        loop {
            let l = &mut self.g.link;
            let has_more = next < l.wanted.n() || !l.considered.is_empty();
            if has_more && nodes < MOST_NODES_THAT_WAIT {
                let g = l.considered.pop().unwrap_or_else(|| {
                    next += 1;
                    l.wanted[next - 1]
                });
                // A member of an archive may want more. Assembly in a function may yet define it.
                let mut meant = l.aliased(g);
                while !l.defines(meant)
                    && (l.objects.may_define_more() || !l.inline_definitions.is_empty())
                    && l.search_for(meant).is_none()
                    && l.aliased(meant) != meant
                {
                    meant = l.aliased(meant);
                }
                if meant != g {
                    l.want(meant);
                }
                if l.syms[g].body == 0 || l.syms[g].fl & G_DEFINED != 0 {
                    continue;
                }
                l.syms[g].fl |= G_DEFINED;
                match self.read_to_optimize(g, 0)? {
                    Some(job) => {
                        nodes += job.input.header.node1;
                        jobs.push(job);
                    }
                    None if held_back.contains(&g) => {
                        self.want_what_is_named_in(g)?;
                        held.insert(g, None);
                    }
                    None => self.compile_what_is_refused(g)?,
                }
            } else if !jobs.is_empty() {
                let is_first = !core::mem::replace(&mut self.g.tier.has_optimized, true);
                let is_whole = is_first && !has_more;
                for job in &mut jobs {
                    let is_needed = l.syms[job.g].fl & G_WANTED != 0 || !job.tables.is_empty();
                    job.input.is_root = is_needed || has_more;
                }
                let library = self.library();
                let inputs: Vec<&Input> = jobs.iter().map(|it| &it.input).collect();
                let all = opt::compile_all(
                    &inputs,
                    &self.g.link,
                    &mut self.g.tier.kept,
                    &library,
                    is_whole,
                );
                let mut refused = Vec::new();
                for (job, outcome) in jobs.iter().zip(&all) {
                    if let Outcome::Unused = outcome {
                        self.g.link.syms[job.g].fl &= !G_DEFINED;
                    }
                }
                for (job, outcome) in jobs.drain(..).zip(all) {
                    let (g, l) = (job.g, &mut self.g.link);
                    match outcome {
                        Outcome::Code(code) if held_back.contains(&g) => {
                            let named = code.references.iter().filter(|it| it.target != T_LITERAL);
                            named.for_each(|it| l.want(it.symbol));
                            held.insert(g, Some((job, code)));
                        }
                        Outcome::Code(code) => self.place_for_good(job, &code)?,
                        Outcome::Refused => refused.push(g),
                        Outcome::Unused => {}
                    }
                }
                for g in refused {
                    if held_back.contains(&g) {
                        self.want_what_is_named_in(g)?;
                        held.insert(g, None);
                    } else {
                        self.compile_what_is_refused(g)?;
                    }
                }
                nodes = 0;
            } else if !to_gather.is_empty() {
                let all = core::mem::take(&mut to_gather);
                self.place_between_bounds(&all, &mut |tu, g| match held.remove(&g) {
                    Some(Some((job, code))) => tu.place_for_good(job, &code),
                    Some(None) => tu.compile_what_is_refused(g),
                    None => Ok(()),
                })?;
            } else {
                return Ok(());
            }
        }
    }
    fn place_for_good(&mut self, job: Job, code: &Output) -> Res {
        let (g, l) = (job.g, &mut self.g.link);
        l.syms[g].addr = l.base + l.place_code(job, code) as u64;
        self.check_linking()?;
        self.g.link.note_code_of(g);
        Ok(())
    }
    fn compile_what_is_refused(&mut self, g: u32) -> Res {
        self.turn_into(self.g.bodies[self.g.link.syms[g].body].tu);
        self.g.link.syms[g].fl &= !G_DEFINED;
        self.compile_late(g)
    }
    fn want_what_is_named_in(&mut self, g: u32) -> Res {
        self.check_body(self.g.link.syms[g].body)?;
        let l = &mut self.g.link;
        for it in self.ir.symbols_named() {
            let it = l.aliased(it);
            l.syms[it].fl |= G_POINTED_TO;
            l.want(it);
        }
        Ok(())
    }
    /// Those that may be inlined, and of which that is not known yet.
    fn read_callees(&mut self, jobs: &mut Vec<Job>) -> Res {
        for most in MOST_NODES_OF_CALLEES {
            for g in core::mem::take(&mut self.g.link.considered) {
                let s = &mut self.g.link.syms[g];
                s.fl &= !G_CONSIDERED;
                // What has never run may have errors, which are not to end the program.
                let b = &self.g.bodies[s.body];
                if (s.fl & G_DEFINED == 0 && !self.g.tier.is_ahead_of_first_call)
                    || (if b.size != 0 { b.size } else { b.bytes / 4 }) > most
                    || s.fl & G_OPTIMIZED != 0
                    || self.g.tier.kept.has(g)
                    || jobs.iter().any(|it| it.input.header.func == g)
                {
                    continue;
                }
                match self.read_to_optimize(g, 0)? {
                    Some(job) if job.tables.is_empty() => jobs.push(job),
                    _ => self.g.tier.kept.note_refusal(g),
                }
            }
        }
        Ok(())
    }
    /// The function remains without code if it cannot be done.
    /// Returns the symbol for want of which the code is of no use.
    pub(crate) fn optimize_ahead_of_first_call(&mut self, g: u32) -> Res<Option<u32>> {
        self.g.tier.is_ahead_of_first_call = true;
        let mut jobs = Vec::from_iter(self.read_to_optimize(g, 0)?);
        if let [job] = &mut jobs[..] {
            job.input.is_root = true;
            self.read_callees(&mut jobs)?;
        }
        self.g.tier.is_ahead_of_first_call = false;
        let library = self.library();
        self.finish_linking()?;
        let inputs: Vec<&Input> = jobs.iter().map(|it| &it.input).collect();
        let (l, kept) = (&mut self.g.link, &mut self.g.tier.kept);
        let outcomes = opt::compile_all(&inputs, l, kept, &library, false);
        if let Some((job, Outcome::Code(code))) = jobs.into_iter().zip(outcomes).next() {
            if l.reports_at_use()
                && !l.sets.room_left.contains_key(&g)
                && let Some(missing) = missing_for_address_in(&code, l)
            {
                return Ok(Some(missing));
            }
            let start = l.base + l.place_code(job, &code) as u64;
            l.syms[g].addr = start;
            l.syms[g].fl |= G_DEFINED | G_OPTIMIZED;
            self.g.tier.optimized_out_of_turn.push(g);
            let file = self.g.bodies[l.syms[g].body].file;
            self.g.generated.push((start, g, file));
        }
        self.check_linking().map(|()| None)
    }
    pub(crate) fn take_work(&mut self) -> Res<Option<Work>> {
        let (mut jobs, mut nodes) = (Vec::new(), 0);
        while self.g.tier.has_work() && nodes < MOST_NODES_OF_WORK {
            let Entry { func, place, .. } = self.g.tier.entries[self.g.tier.taken];
            self.g.tier.taken += 1;
            if let Some(mut job) = self.read_to_optimize(func, place)? {
                job.input.is_root = true;
                nodes += job.input.header.node1;
                jobs.push(job);
            }
        }
        if !jobs.is_empty() {
            self.read_callees(&mut jobs)?;
        }
        if jobs.is_empty() {
            self.g.tier.handed_in = self.g.tier.taken;
        }
        let library = self.library();
        self.finish_linking()?;
        Ok((!jobs.is_empty()).then(|| Work {
            jobs,
            link: self.g.link.snapshot(),
            kept: self.g.tier.lend_what_is_kept(),
            library,
            outcomes: Vec::new(),
            spares_what_is_unused: self.g.options.spares_what_is_unused,
        }))
    }
    pub(crate) fn hand_in(&mut self, work: Work) -> Res {
        let (l, tier, mut done) = (&mut self.g.link, &mut self.g.tier, Vec::new());
        let stand_in = core::mem::replace(&mut tier.kept, work.kept);
        (tier.kept).take_over_from(&stand_in, &tier.optimized_out_of_turn);
        tier.handed_in = tier.taken;
        for (job, outcome) in work.jobs.into_iter().zip(work.outcomes) {
            let Outcome::Code(mut code) = outcome else {
                continue;
            };
            // A question about what is constant has had another answer, and the baseline gets by.
            let mut links = |code: &Output| {
                let all = code.references.iter().filter(|it| it.target != T_LITERAL);
                !l.may_lead_to_what_is_missing(all.map(|it| it.symbol))
                    && missing_for_address_in(code, l).is_none()
            };
            let otherwise = match &mut code.answers {
                Answers::OfBaseline => None,
                Answers::Better(otherwise) => otherwise.take(),
            };
            let Some(code) = [code].into_iter().chain(otherwise).find(|it| links(it)) else {
                continue;
            };
            let (g, place, labels) = (job.g, job.input.place, tier.labels.len() as u32);
            let patience = self.g.tuning.start_of_counter(&job.input.header) / 32 * 16;
            let start = l.base + l.place_code(job, &code) as u64;
            tier.labels
                .extend(code.offsets_of_labels.iter().map(|&it| start + it as u64));
            let number = tier.number_of_entry(g, place).expect("has been asked for");
            let entry = Entry {
                func: g,
                place,
                code: start,
                labels,
                patience,
            };
            done.push((number, entry));
        }
        self.finish_linking()?;
        let l = &mut self.g.link;
        for (number, it) in done {
            self.g.tier.entries[number] = it;
            if it.place == 0 {
                l.syms[it.func].fl |= G_OPTIMIZED;
                l.syms[it.func].addr = it.code;
                l.publish(it.func, it.code);
            }
        }
        Ok(())
    }
    /// The code for this place, or else where the counter is to start again.
    fn entry_for(&mut self, g: u32, mut place: u32, calls: i32) -> Result<Entry, u64> {
        let tier = &mut self.g.tier;
        let is_new = !tier.entries.iter().any(|it| it.func == g);
        match tier.number_of_entry(g, 0) {
            None if calls != is_new as i32 => place = 0,
            Some(number) if number >= tier.handed_in => return Err(SOON),
            // The call may be over before long.
            Some(number) if place != 0 => match &mut tier.entries[number] {
                Entry { code: 0, .. } => return Err(NEVER),
                Entry { patience: 0, .. } => {}
                it => return Err(core::mem::take(&mut it.patience)),
            },
            _ => {}
        }
        match tier.number_of_entry(g, place) {
            None => tier.entries.push(Entry {
                func: g,
                place,
                ..Entry::default()
            }),
            Some(number) if number >= tier.handed_in => {}
            Some(number) => {
                return Some(tier.entries[number])
                    .filter(|it| it.code != 0)
                    .ok_or(NEVER);
            }
        }
        Err(SOON)
    }
    pub(crate) fn count_again(&mut self, at: &Interrupted<'_>) {
        let l = &mut self.g.link;
        l.store(l.syms[at.function].slot + 8, SOON);
    }
    /// By function.
    pub(crate) fn addresses_of_counters(&self) -> Vec<u64> {
        let l = &self.g.link;
        let all = l.syms.all().iter();
        all.map(|it| l.base + it.slot as u64 + 8).collect()
    }
    pub(crate) fn heat(&mut self, at: &mut Interrupted<'_>) -> u64 {
        let sym = self.g.link.syms[at.function];
        let (counter, b) = (sym.slot + 8, self.g.bodies[sym.body]);
        let calls = i32::from_le_bytes(self.g.link.read_array(counter)).wrapping_neg()
            % Tuning::COST_OF_TURN;
        let depths = &self.g.tier.depths;
        let are_compared = depths.are_compared || depths.who_compares().next().is_some();
        let obstacles = FN_VLA | FN_TWICE | (are_compared as u32 * FN_CALLS);
        let place = if at.place == NOWHERE || b.flags & obstacles != 0 {
            0
        } else {
            at.place
        };
        let found = if sym.body == 0 || depths.who_compares().any(|it| it == at.function) {
            Err(NEVER)
        } else {
            self.entry_for(at.function, place, calls)
        };
        let entry = match found {
            Ok(it) => it,
            Err(start) => {
                self.g.link.store(counter, start);
                return 0;
            }
        };
        if place == 0 {
            if at.place == 0 && b.flags & (FN_256 | FN_512) == 0 {
                *at.resume_at = entry.code;
            }
            self.g.link.store(counter, entry.patience.max(SOON));
            return 0;
        } else if place == DISPATCH {
            let target = &mut at.gprs[self.registers_of_baseline().0 as usize];
            let labels = &self.g.tier.labels;
            let known = &labels[b.labels[0] as usize..b.labels[1] as usize];
            let Some(i) = known.iter().position(|&a| a == *target) else {
                self.g.link.store(counter, NEVER);
                return 0;
            };
            *target = labels[entry.labels as usize + i];
        }
        // The next to come by, be it at the entry or in a loop, is sent on at once.
        self.g.link.store(counter, 0);
        *at.resume_at = self.g.link.base + b.exit as u64;
        entry.code
    }
}
