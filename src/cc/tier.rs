use crate::backend::{Backend, Input};
use crate::ir::*;
use crate::link::*;
use crate::os::now_ms;
use crate::program::enter_late;
use crate::runtime::Interrupted;
use crate::*;
use core::ffi::{CStr, c_char};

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

extern "C" fn address_of(g: u32) -> u64 {
    G().link.final_address(g)
}
unsafe extern "C" fn callee_of(mut g: u32, is_final: *mut bool) -> u64 {
    let l = &mut G().link;
    while l.syms[g].alias != 0 {
        g = l.syms[g].alias;
    }
    let optimized = l.syms[g].fl & G_OPTIMIZED != 0;
    unsafe { *is_final = optimized };
    if optimized {
        l.syms[g].addr
    } else {
        l.base as u64 + l.call_slot(g) as u64
    }
}
unsafe extern "C" fn symbol_named(name: *const c_char) -> u32 {
    G().link
        .global(unsafe { CStr::from_ptr(name) }.to_bytes(), true)
}
extern "C" fn allocate_code(size: u32) -> *mut u8 {
    let at = G().link.bump(CODE, size as u64, 32);
    G().link.at(at)
}

impl Tu {
    fn names_table_of_labels(&self, n: u32) -> bool {
        let d = self.nd(n);
        let mut found = d.op == GADDR && G().link.syms[d.a].fl & G_LABELS != 0;
        crate::inline::children(d, self.ir.extra.ptr, |child| {
            found |= self.names_table_of_labels(child)
        });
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
        let (s, b) = (&mut G().tier, &mut G().bodies[body]);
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
        s.labels.extend(
            self.user_labels
                .all()
                .iter()
                .map(|&l| G().link.base as u64 + crate::x64::place_of(l) as u64),
        );
        b.labels[1] = s.labels.len() as u32;
        b.exit = crate::x64::place_of(0);
    }
    /// Turns the function into one that takes the registers and the frame of the baseline and starts at `place`.
    fn enter_at(
        &mut self,
        f: &mut FnIr,
        body: u32,
        place: u32,
    ) -> Option<(u32, Vec<(u32, u32, i32)>)> {
        let b = G().bodies[body];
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
        let old = self.ir.stmts.n();
        let mut shared = Vec::new();
        for h in &G().tier.homes[b.homes[0] as usize..b.homes[1] as usize] {
            let v = self.named[self.named_base + h.named];
            let d = self.ir.vars[v];
            let from = if h.reg == NOREG {
                self.add_off(frame, h.at as i64)
            } else if h.reg < 16 {
                self.add_off(gprs, h.reg as i64 * 8)
            } else {
                self.add_off(fprs, (h.reg - 16) as i64 * 16)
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
            let n = self.load(I64, gprs, false);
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
    /// Returns the code and the first of its labels.
    fn optimize(&mut self, backend: Backend, g: u32, body: u32, place: u32) -> (u64, u32) {
        let (b, s, o) = (G().bodies[body], &mut G().tier, &mut G().options.tuning);
        let kept = (o.inline, o.inline_always, o.threshold);
        (o.inline, o.inline_always, o.threshold) =
            (o.inline_when_optimizing, o.inline_always_when_optimizing, 0);
        s.is_optimizing = true;
        let r = self.read_late(&b, |me| {
            me.begin_toplevel();
            let mut f = me.function_body(b.sym, b.ty, body);
            f.func = g;
            let (mut frame, mut shared) = (0, Vec::new());
            if place != 0 {
                let Some(e) = me.enter_at(&mut f, body, place) else {
                    return (0, 0);
                };
                (frame, shared) = e;
            }
            me.split(&mut f, true);
            // What may be pointed to stays where it is.
            for (v, at, off) in shared {
                if me.ir.vars[v].fl & (V_ADDR | V_VOLATILE) != 0 {
                    me.ir.vars[v].fl |= V_SAME;
                    me.ir.vars[v].off = off;
                    me.ir.stmts[at].op = S_NOP;
                }
            }
            (f.var1, f.label1) = (me.ir.vars.n(), me.ir.alias.n());
            let first = s.labels.len();
            s.labels.resize(first + me.user_labels.len, 0);
            let input = Input {
                nodes: me.ir.nodes.ptr,
                stmts: me.ir.stmts.ptr,
                vars: me.ir.vars.ptr,
                scopes: me.ir.scopes.ptr,
                extra: me.ir.extra.ptr,
                alias: me.ir.alias.ptr,
                f,
                labels: me.user_labels.ptr,
                addresses_of_labels: s.labels[first..].as_mut_ptr(),
                nlabels: me.user_labels.n(),
                frame_that_is_left: frame,
                address_of,
                callee_of,
                symbol_named,
                allocate_code,
                validates: o.validates,
            };
            let start = now_ms();
            let code = backend.compile(&input);
            G().statistics.ms_in_backend += now_ms() - start;
            let l = &mut G().link;
            let of = |label: u32| {
                me.user_labels
                    .all()
                    .iter()
                    .position(|&x| x == label)
                    .map_or(0, |i| s.labels[first + i])
            };
            for &[at, label, other] in l.labels.all() {
                let v = if other == 0 {
                    of(label)
                } else {
                    of(label).wrapping_sub(of(other & 0xff_ffff))
                };
                unsafe {
                    std::ptr::copy_nonoverlapping(
                        v.to_le_bytes().as_ptr(),
                        l.at(at),
                        if other == 0 {
                            8
                        } else {
                            (other >> 24) as usize
                        },
                    )
                };
            }
            l.labels.len = 0;
            (code, first as u32)
        });
        s.is_optimizing = false;
        (o.inline, o.inline_always, o.threshold) = kept;
        G().link.finish();
        let counts = &mut G().statistics;
        *(if r.0 == 0 {
            &mut counts.refused_by_backend
        } else if place == 0 {
            &mut counts.optimized
        } else {
            &mut counts.entered_in_loop
        }) += 1;
        r
    }
}
fn optimize(backend: Backend, g: u32, place: u32) -> (u64, u32) {
    let body = G().link.syms[g].body;
    let tu = unsafe { &mut *G().tus[G().bodies[body].tu as usize] };
    tu.enter();
    let r = tu.optimize(backend, g, body, place);
    tu.leave();
    r
}
fn replace(backend: Backend, g: u32) -> bool {
    let code = optimize(backend, g, 0).0;
    if code != 0 {
        let l = &mut G().link;
        l.syms[g].fl |= G_OPTIMIZED;
        l.syms[g].addr = code;
        l.publish(g, code);
    }
    code != 0
}
pub(crate) fn optimize_all() {
    let Some(backend) = G().options.backend else {
        return;
    };
    for i in 0..G().link.stubbed.n() {
        let g = G().link.stubbed[i];
        let s = G().link.syms[g];
        if s.body != 0
            && s.fl & G_DEFINED != 0
            && G().bodies[s.body].flags & (FN_TWICE | FN_NO_TIER) == 0
        {
            replace(backend, g);
        }
    }
}
fn heat(at: &mut Interrupted) -> u64 {
    let (g, place) = (at.function as u32, at.place as u32);
    let (l, s) = (&mut G().link, &mut G().tier);
    let sym = l.syms[g];
    let counter = l.at(sym.slot + 8).cast::<i32>();
    unsafe { *counter = i32::MAX };
    let Some(backend) = G().options.backend.filter(|_| sym.body != 0) else {
        return 0;
    };
    let b = G().bodies[sym.body];
    if place == 0 || place == NOWHERE || !G().options.tuning.enters_loops || b.flags & FN_VLA != 0 {
        if sym.fl & G_OPTIMIZED == 0 && !replace(backend, g) {
            return 0;
        }
        if place == 0 {
            at.resume_at = l.syms[g].addr;
        }
        return 0;
    }
    let known = s
        .entries
        .iter()
        .find(|e| e.func == g && e.place == place)
        .copied();
    let entry = known.unwrap_or_else(|| {
        let (code, labels) = optimize(backend, g, place);
        s.entries.push(Entry {
            func: g,
            place,
            code,
            labels,
        });
        Entry {
            func: g,
            place,
            code,
            labels,
        }
    });
    if entry.code == 0 {
        return 0;
    }
    if place == DISPATCH {
        let Some(i) = s.labels[b.labels[0] as usize..b.labels[1] as usize]
            .iter()
            .position(|&a| a == at.gprs[0])
        else {
            return 0;
        };
        at.gprs[0] = s.labels[entry.labels as usize + i];
    }
    // The next to come by, be it at the entry or in a loop, is sent on at once.
    unsafe { *counter = 0 };
    at.resume_at = l.base as u64 + b.exit as u64;
    entry.code
}
/// Returns the code that runs the rest of the call, if any.
pub(crate) extern "C" fn hot(at: &mut Interrupted) -> u64 {
    enter_late(at.program(), || heat(at))
}
