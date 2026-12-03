use crate::inline::each_child;
use crate::ir::*;
use crate::link::*;
use crate::*;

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
    pub addresses_of_labels: &'a mut [u64],
    pub frame_that_is_left: u32,
    pub validates: bool,
}

/// An optimizing code generator.
pub trait Backend: Send {
    /// The address of the code, or zero if it refuses.
    fn compile(&mut self, function: Function<'_>, link: &mut Link) -> u64;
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
    /// The address of the code if it is final, or else of the word that holds it.
    pub fn callee_of(&mut self, g: u32) -> (u64, bool) {
        let g = self.aliased(g);
        if self.syms[g].fl & G_OPTIMIZED != 0 {
            (self.syms[g].addr, true)
        } else {
            (self.base + self.call_slot(g) as u64, false)
        }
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
            let from = if h.reg == NOREG {
                self.add_off(frame, h.at as i64)
            } else if h.reg < first_fpr {
                self.add_off(gprs, h.reg as i64 * 8)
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
        f.flags &= !FN_VARARG;
        Some((vars[2], shared))
    }
    fn read_and_optimize(&mut self, g: u32, body: u32, place: u32) -> Res<(u64, u32)> {
        let b = self.g.bodies[body];
        self.begin_toplevel();
        let mut f = self.function_body(b.sym, b.ty, body)?;
        if f.flags & FN_TOO_DEEP != 0 || f.node1 + f.stmt1 > MOST_NODES_OPTIMIZED {
            return Ok((0, 0));
        }
        f.func = g;
        let (mut frame, mut shared) = (0, Vec::new());
        if place != 0 {
            let Some(e) = self.enter_at(&mut f, body, place) else {
                return Ok((0, 0));
            };
            (frame, shared) = e;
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
        (f.var1, f.label1) = (self.ir.vars.n(), self.ir.alias.n());
        self.finish_linking()?;
        let (l, labels) = (&mut self.g.link, &mut self.g.tier.labels);
        let first = labels.len();
        labels.resize(first + self.user_labels.len(), 0);
        let function = Function {
            nodes: self.ir.nodes.all(),
            stmts: self.ir.stmts.all(),
            vars: self.ir.vars.all(),
            scopes: self.ir.scopes.all(),
            extra: self.ir.extra.all(),
            alias: self.ir.alias.all(),
            header: f,
            labels: self.user_labels.all(),
            addresses_of_labels: &mut labels[first..],
            frame_that_is_left: frame,
            validates: self.g.options.tuning.validates,
        };
        let backend = self.g.backend.as_mut();
        let code = backend.map_or(0, |it| it.compile(function, l));
        let of = |label: u32| {
            let at = self.user_labels.all().iter().position(|&x| x == label);
            at.map_or(0, |i| labels[first + i])
        };
        for i in 0..l.labels.n() {
            let [at, label, other] = l.labels[i];
            if other == 0 {
                l.write(at, &of(label).to_le_bytes());
            } else {
                let distance = of(label).wrapping_sub(of(other & 0xff_ffff));
                l.write(at, &distance.to_le_bytes()[..(other >> 24) as usize]);
            }
        }
        Ok((code, first as u32))
    }
    /// Returns the code and the first of its labels.
    fn optimize(&mut self, g: u32, place: u32) -> Res<(u64, u32)> {
        let body = self.g.link.syms[g].body;
        let b = self.g.bodies[body];
        self.turn_into(b.tu);
        let o = &mut self.g.options.tuning;
        let kept = (o.inline, o.inline_always, o.threshold);
        (o.inline, o.inline_always, o.threshold) =
            (o.inline_when_optimizing, o.inline_always_when_optimizing, 0);
        self.g.tier.is_optimizing = true;
        let outer = self.begin_late(&b)?;
        let r = self.read_and_optimize(g, body, place)?;
        self.g.link.labels.clear();
        self.end_late(outer);
        self.g.tier.is_optimizing = false;
        let o = &mut self.g.options.tuning;
        (o.inline, o.inline_always, o.threshold) = kept;
        self.finish_linking()?;
        let counts = &mut self.g.statistics;
        *(if r.0 == 0 {
            &mut counts.refused_by_backend
        } else if place == 0 {
            &mut counts.optimized
        } else {
            &mut counts.entered_in_loop
        }) += 1;
        Ok(r)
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
    pub(crate) fn optimize_all(&mut self) -> Res {
        if self.g.backend.is_none() {
            return Ok(());
        }
        for i in 0..self.g.link.stubbed.n() {
            let g = self.g.link.stubbed[i];
            let s = self.g.link.syms[g];
            if s.body != 0
                && s.fl & G_DEFINED != 0
                && self.g.bodies[s.body].flags & (FN_TWICE | FN_NO_TIER) == 0
            {
                self.replace(g)?;
            }
        }
        Ok(())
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
        if place == 0
            || place == NOWHERE
            || !self.g.options.tuning.enters_loops
            || b.flags & FN_VLA != 0
        {
            if sym.fl & G_OPTIMIZED == 0 && !self.replace(g)? {
                return Ok(0);
            }
            if place == 0 {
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
