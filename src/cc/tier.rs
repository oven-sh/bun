use crate::inline::each_child;
use crate::ir::*;
use crate::link::*;
use crate::object::Kind;
use crate::program::Tuning;
use crate::util::UVec;
use crate::*;
use core::ops::Range;

/// The IR of a function.
pub struct Function<'a> {
    pub nodes: &'a [Node],
    pub stmts: &'a [Stmt],
    pub vars: &'a [Var],
    pub scopes: &'a [Scope],
    pub extra: &'a [u32],
    pub alias: &'a [u32],
    pub header: FnIr,
    pub labels: &'a [u32],
    pub frame_that_is_left: u32,
    pub symbol_of_memcpy: u32,
    pub symbol_of_memset: u32,
    pub features: u32,
    pub follows_windows: bool,
}

/// `JSC::AOT::C::Reference`
#[derive(Copy, Clone)]
#[repr(C)]
pub struct Reference {
    offset: u32,
    kind: u8,
    target: u8,
    symbol: u32,
    addend: i32,
}

/// `JSC::AOT::C::Save`
#[derive(Copy, Clone)]
#[repr(C)]
pub struct Save {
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

/// What has become of a `Function`.
pub struct Code {
    pub bytes: Vec<u8>,
    pub alignment: u32,
    pub references: Vec<Reference>,
    pub offsets_of_labels: Vec<u32>,
    pub saves: Vec<Save>,
    pub end_of_frame_setup: u32,
}

/// An optimizing code generator.
pub trait Backend: Send {
    /// None for those that it refuses.
    fn compile(&mut self, functions: &[Function<'_>], link: &mut Link) -> Vec<Option<Code>>;
}

/// A function that has been read for the back end.
struct Job {
    g: u32,
    ir: Ir,
    header: FnIr,
    labels: Vec<u32>,
    /// What `Link::labels` has noted.
    tables: UVec<[u32; 3]>,
    frame_that_is_left: u32,
    memcpy_and_memset: [u32; 2],
    features: u32,
    follows_windows: bool,
}

impl Job {
    fn function(&self) -> Function<'_> {
        let [symbol_of_memcpy, symbol_of_memset] = self.memcpy_and_memset;
        Function {
            nodes: self.ir.nodes.all(),
            stmts: self.ir.stmts.all(),
            vars: self.ir.vars.all(),
            scopes: self.ir.scopes.all(),
            extra: self.ir.extra.all(),
            alias: self.ir.alias.all(),
            header: self.header,
            labels: &self.labels,
            frame_that_is_left: self.frame_that_is_left,
            symbol_of_memcpy,
            symbol_of_memset,
            features: self.features,
            follows_windows: self.follows_windows,
        }
    }
}

/// What the code at `Machine::counter_ran_out` has found.
pub struct Interrupted<'a> {
    pub gprs: &'a mut [u64],
    pub resume_at: &'a mut u64,
    pub function: u32,
    pub place: u32,
}

/// Some passes of the back end take more than linear time.
const MOST_NODES_OPTIMIZED: u32 = 300_000;
const MOST_NODES_THAT_WAIT: u32 = 4_000_000;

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
/// Code that takes over at a place in the middle of a function.
#[derive(Copy, Clone)]
struct Entry {
    func: u32,
    place: u32,
    code: u64,
    labels: u32,
}
#[derive(Default)]
pub(crate) struct State {
    homes: Vec<Home>,
    labels: Vec<u64>,
    entries: Vec<Entry>,
    pub(crate) is_optimizing: bool,
}

impl Link {
    fn aim_call(&mut self, d: &mut Node, caller: u32) {
        d.a = self.aliased(d.a);
        if !self.indirect && self.defines(d.a) {
            self.want(d.a);
        } else if d.a != caller && self.syms[d.a].fl & G_OPTIMIZED == 0 {
            d.x |= THROUGH_WORD;
        }
    }
    fn aim_address(&mut self, d: &mut Node) {
        d.a = self.aliased(d.a);
        let s = self.syms[d.a];
        if !self.defines(d.a) && !(self.runs_here() && s.fl & G_IMPORT != 0) {
            d.x = THROUGH_WORD;
        } else if !self.indirect && (s.addr == 0 || self.place_beside(d.a, d.imm()).is_none()) {
            self.want(d.a);
        } else {
            let mut address = self.final_address(d.a);
            if address.wrapping_sub(self.base) < BYTES_OF_PROGRAM as u64 {
                address -= self.base;
            } else {
                d.op = CONST;
            }
            address = address.wrapping_add_signed(d.imm());
            (d.a, d.b, d.c) = (0, address as u32, (address >> 32) as u32);
        }
    }
    /// The symbol and the addend for a relocation. `last` has the latest word with an address.
    fn target_of(&mut self, it: &Reference, last: &mut [u32; 2]) -> (u32, i64) {
        let g = it.symbol;
        let place = match (it.target, self.indirect) {
            (T_SYMBOL, false) => return (g, it.addend as i64),
            // Calls go straight to what is optimized.
            (T_SYMBOL, true) => (self.syms[g].addr - self.base) as u32,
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
    fn place_code(&mut self, job: Job, code: &Code) -> u32 {
        let alignment = code.alignment.max(self.syms[job.g].align);
        let start = self.bump(CODE, code.bytes.len() as u64, alignment as u64);
        if self.error.is_some() {
            return start;
        }
        self.write(start, &code.bytes);
        let mut last = [0; 2];
        for it in &code.references {
            let kind = match it.kind {
                R_NEAR32 => Kind::Near32,
                R_BRANCH26 => Kind::Branch26,
                R_PAGE21 => Kind::Page21,
                R_OFFSET_IN_PAGE => Kind::OffsetInPage,
                _ => unreachable!(),
            };
            let (symbol, addend) = self.target_of(it, &mut last);
            self.relocate_later(start + it.offset, kind, symbol, addend);
        }
        if code.end_of_frame_setup != 0 {
            let frame = Frame {
                code: start..start + code.bytes.len() as u32,
                prologue: start..start + code.end_of_frame_setup,
                saves: &code.saves,
                handler: self.handler_for(&[], job.header.flags & FN_ENTRY_POINT != 0, &|_| 0),
            };
            match self.target.arch {
                Arch::X64 => x64::describe_frame(self, &frame),
                Arch::Arm64 => arm64::describe_frame(self, &frame, 0),
            }
        }
        self.labels = job.tables;
        self.write_addresses_of_labels(|label| {
            let at = job.labels.iter().position(|&x| x == label);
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
    pub(crate) fn keeps_labels_in_tables(&self) -> bool {
        self.ir.stmts.all().iter().all(|s| match s.op {
            S_NOP | S_LABEL | S_JMP | S_SCOPE => true,
            S_RET2 => !self.names_table_of_labels(s.a) && !self.names_table_of_labels(s.b),
            S_IJMP => {
                let (target, is_table) = (self.nd(s.a), |n| {
                    self.nd(n).op == GADDR && self.names_table_of_labels(n)
                });
                let at = self.nd(target.a);
                target.op == LOAD
                    && (is_table(target.a)
                        || (at.op == ADD && is_table(at.a) && !self.names_table_of_labels(at.b)))
            }
            _ => !self.names_table_of_labels(s.a),
        })
    }
    pub(crate) fn note_homes(&mut self, f: &FnIr, body: u32) {
        let (s, b) = (&mut self.g.tier, &mut self.g.bodies[body]);
        b.flags = f.flags;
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
                for p in self.pieces.all().iter().filter(|p| p.of == v) {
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
        f.flags &= !(FN_VARARG | FN_ENTRY_POINT);
        Some((vars[2], shared))
    }
    /// Settles how the code gets at what has a name.
    fn aim_references(&mut self, n: u32, caller: u32) {
        let (d, l) = (&mut self.ir.nodes[n], &mut self.g.link);
        match d.op {
            GADDR if d.a != 0 && d.x != THROUGH_WORD => l.aim_address(d),
            CALL if d.x & (CALL_DIRECT | THROUGH_WORD) == CALL_DIRECT => l.aim_call(d, caller),
            _ => {}
        }
        let d = *d;
        each_child!(d, self.ir.extra, |c| self.aim_references(c, caller));
    }
    fn read_body_for_backend(&mut self, g: u32, body: u32, place: u32) -> Res<Option<Job>> {
        let b = self.g.bodies[body];
        self.begin_body(&b);
        let mut f = self.function_body(b.sym, b.ty, body)?;
        if f.flags & (FN_TOO_DEEP | FN_NO_TIER | FN_TWICE) != 0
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
        let features = self.f.features | self.g.features_of_machine;
        Ok(Some(Job {
            g,
            ir: self.ir.clone(),
            header: f,
            labels: self.user_labels.all().to_vec(),
            tables: core::mem::take(&mut self.g.link.labels),
            frame_that_is_left: frame,
            memcpy_and_memset: [b"memcpy", b"memset"].map(|name| {
                let g = self.g.link.global(name, true);
                self.g.link.aliased(g)
            }),
            features: features::for_backend(features, self.g.options.target.arch),
            follows_windows: self.g.options.target.follows_microsoft(),
        }))
    }
    fn read_for_backend(&mut self, g: u32, place: u32) -> Res<Option<Job>> {
        let body = self.g.link.syms[g].body;
        let b = self.g.bodies[body];
        self.turn_into(b.tu);
        let kept = core::mem::replace(&mut self.g.tuning, Tuning::WHEN_OPTIMIZING);
        self.g.tier.is_optimizing = true;
        let outer = self.begin_late(&b)?;
        let job = self.read_body_for_backend(g, body, place)?;
        self.g.link.labels.clear();
        self.end_late(outer);
        self.g.tier.is_optimizing = false;
        self.g.tuning = kept;
        self.check_linking()?;
        Ok(job)
    }
    fn hand_to_backend(&mut self, jobs: &[Job]) -> Vec<Option<Code>> {
        let functions: Vec<Function<'_>> = jobs.iter().map(Job::function).collect();
        let backend = self.g.backend.as_mut().expect("there is one");
        backend.compile(&functions, &mut self.g.link)
    }
    /// For what is built ahead of time.
    pub(crate) fn optimize_what_is_used(&mut self) -> Res {
        let (mut next, mut jobs, mut nodes) = (0, Vec::new(), 0);
        loop {
            let l = &mut self.g.link;
            if next < l.wanted.n() && nodes < MOST_NODES_THAT_WAIT {
                let g = l.wanted[next];
                next += 1;
                // A member of an archive may want more.
                if !l.defines(g) && l.objects.may_define_more() {
                    l.final_address(g);
                }
                if l.syms[g].body == 0 || l.syms[g].fl & G_DEFINED != 0 {
                    continue;
                }
                l.syms[g].fl |= G_DEFINED;
                match self.read_for_backend(g, 0)? {
                    Some(job) => {
                        nodes += job.header.node1;
                        jobs.push(job);
                    }
                    None => self.compile_late(g)?,
                }
            } else if !jobs.is_empty() {
                let all = self.hand_to_backend(&jobs);
                for (job, code) in jobs.drain(..).zip(all) {
                    let (g, l) = (job.g, &mut self.g.link);
                    let Some(code) = code else {
                        self.turn_into(self.g.bodies[self.g.link.syms[g].body].tu);
                        self.compile_late(g)?;
                        continue;
                    };
                    l.syms[g].addr = l.base + l.place_code(job, &code) as u64;
                    self.check_linking()?;
                    self.g.link.note_code_of(g);
                }
                nodes = 0;
            } else {
                return Ok(());
            }
        }
    }
    /// Returns the code and the first of its labels.
    fn optimize(&mut self, g: u32, place: u32) -> Res<(u64, u32)> {
        let Some(job) = self.read_for_backend(g, place)? else {
            self.finish_linking()?;
            return Ok((0, 0));
        };
        let code = self
            .hand_to_backend(core::slice::from_ref(&job))
            .pop()
            .flatten();
        let (l, labels) = (&mut self.g.link, &mut self.g.tier.labels);
        let result = code.map_or((0, 0), |code| {
            let (start, first) = (l.base + l.place_code(job, &code) as u64, labels.len());
            labels.extend(code.offsets_of_labels.iter().map(|&it| start + it as u64));
            (start, first as u32)
        });
        self.finish_linking()?;
        Ok(result)
    }
    fn replace(&mut self, g: u32) -> Res<bool> {
        let code = self.optimize(g, 0)?.0;
        if code != 0 {
            let l = &mut self.g.link;
            l.syms[g].fl |= G_OPTIMIZED;
            l.syms[g].addr = code;
            l.publish(g, code);
        }
        Ok(code != 0)
    }
    pub(crate) fn heat(&mut self, at: Interrupted<'_>) -> Res<u64> {
        let Interrupted {
            gprs,
            resume_at,
            function: g,
            place,
        } = at;
        let sym = self.g.link.syms[g];
        let counter = sym.slot + 8;
        self.g.link.store(counter, i32::MAX as u64);
        if sym.body == 0 {
            return Ok(0);
        }
        let b = self.g.bodies[sym.body];
        if place == 0 || place == NOWHERE || b.flags & FN_VLA != 0 {
            if sym.fl & G_OPTIMIZED == 0 && !self.replace(g)? {
                return Ok(0);
            }
            if place == 0 && b.flags & (FN_256 | FN_512) == 0 {
                *resume_at = self.g.link.syms[g].addr;
            }
            return Ok(0);
        }
        let mut entries = self.g.tier.entries.iter();
        let entry = if let Some(&known) = entries.find(|e| e.func == g && e.place == place) {
            known
        } else {
            let (code, labels) = self.optimize(g, place)?;
            let entry = Entry {
                func: g,
                place,
                code,
                labels,
            };
            self.g.tier.entries.push(entry);
            entry
        };
        if entry.code == 0 {
            return Ok(0);
        }
        if place == DISPATCH {
            let labels = &self.g.tier.labels;
            let target = &mut gprs[self.registers_of_baseline().0 as usize];
            let Some(i) = labels[b.labels[0] as usize..b.labels[1] as usize]
                .iter()
                .position(|&a| a == *target)
            else {
                return Ok(0);
            };
            *target = labels[entry.labels as usize + i];
        }
        // The next to come by, be it at the entry or in a loop, is sent on at once.
        self.g.link.store(counter, 0);
        *resume_at = self.g.link.base + b.exit as u64;
        Ok(entry.code)
    }
}
