use crate::expr::*;
use crate::ir::{self, *};
use crate::lex::{self, *};
use crate::link::G_DEFINED;
use crate::types::*;
use crate::util::*;
use crate::*;

/// The IR of a function, kept to be copied into its callers.
pub(crate) struct Template {
    pub(crate) ir: Ir,
    pub(crate) f: FnIr,
    pub(crate) size: u32,
    pub(crate) uses: Vec<u8>, // by variable
    shape: Vec<(u8, bool, i64)>,
}
const ONCE: u8 = 1; // read once, ahead of anything that has an effect
const READ: u8 = 2;
const WRITTEN: u8 = 4;
pub(crate) const B_BUSY: u8 = 1;
pub(crate) const B_REFUSED: u8 = 2;
pub(crate) const B_READ: u8 = 4;

fn copy_of<T: Copy + 'static>(v: &UVec<T>) -> UVec<T> {
    let mut c = UVec::new(v.len);
    c.extend(v.all());
    c
}
/// The operands in the order of their evaluation.
#[inline(always)]
pub(crate) fn children(d: &Node, extra: *const u32, mut f: impl FnMut(u32)) {
    match d.op {
        NOP..=LABELADDR | SPSAVE | FRAMEADDR | FENCE | TRAP => {}
        SETVAR | POSTSET => f(d.b),
        CALL => {
            if d.x & CALL_DIRECT == 0 {
                f(d.a);
            }
            (0..d.c).for_each(|i| f(unsafe { *extra.add((d.b + 4 + i * 2) as usize) }));
        }
        SELECT | CMPXCHG => [d.a, d.b, d.c].into_iter().for_each(f),
        STORE | RMW | ADD..=UMULHI | CMP | ir::COMMA | COPY | ATOMIC | OPAQUE => {
            [d.a, d.b].into_iter().for_each(f)
        }
        _ => f(d.a),
    }
}
impl Template {
    fn children(&self, d: &Node, f: impl FnMut(u32)) {
        children(d, self.ir.extra.ptr, f)
    }
    fn survey(&self, uses: &mut [u8], n: u32, early: bool, reads: bool) {
        let d = self.ir.nodes[n];
        match d.op {
            VAR => {
                uses[d.a as usize] = uses[d.a as usize] & WRITTEN
                    | if uses[d.a as usize] & (ONCE | READ) == 0 && early {
                        ONCE
                    } else {
                        READ
                    }
            }
            LADDR => {
                uses[d.a as usize] |= if reads && self.ir.vars[d.a].mt == AGG {
                    READ
                } else {
                    WRITTEN
                }
            }
            SETVAR | POSTSET => uses[d.a as usize] |= WRITTEN,
            _ => {}
        }
        let mut i = 0;
        self.children(&d, |c| {
            let reads = d.op == LOAD || (d.op == COPY && i == 1) || (d.op == OPAQUE && i == 0);
            self.survey(uses, c, early && !(d.op == SELECT && i != 0), reads);
            i += 1;
        });
    }
}

impl Tu {
    /// Reads the function if that has not been done yet.
    #[inline(never)]
    pub(crate) fn template_of(&mut self, body: u32) -> Option<&'static Template> {
        let b = G().bodies[body];
        if b.state & (B_BUSY | B_REFUSED) != 0 {
            return None;
        }
        if b.template == 0 {
            G().bodies[body].state |= B_BUSY;
            let (me, tu) = (std::ptr::from_mut::<Tu>(self), G().tus[b.tu as usize]);
            let t = unsafe {
                let kept = ((*tu).stop, (*tu).batch);
                ((*tu).stop, (*tu).batch, (*tu).mtop) = ((*me).stop, (*me).batch, (*me).mtop);
                let t = (*tu).read_template(body);
                ((*tu).stop, (*tu).batch) = kept;
                (*me).mtop = (*tu).mtop;
                t
            };
            G().bodies[body].state &= !B_BUSY;
            if t.f.flags & (FN_VARARG | FN_TWICE | FN_ALLOCA | FN_LABELADDR | FN_FRAME) != 0 {
                G().bodies[body].state |= B_REFUSED;
                return None;
            }
            G().templates.push(Box::into_raw(Box::new(t)));
            G().bodies[body].template = G().templates.len() as u32;
        }
        Some(unsafe { &*G().templates[G().bodies[body].template as usize - 1] })
    }
    /// A declaration may disagree with the definition, above all in another translation unit.
    fn shape_of(&self, function: Ty) -> impl Iterator<Item = (u8, bool, i64)> {
        let f = self.t(function);
        let types = core::iter::once(f.base).chain(
            self.params
                .slice(f.first, f.first + f.n)
                .iter()
                .map(|p| p.ty),
        );
        types.map(|ty| (self.t(ty).mt, self.is_wide(ty), self.t(ty).size))
    }
    pub(crate) fn fits(&self, t: &Template, function: Ty) -> bool {
        self.shape_of(function).eq(t.shape.iter().copied())
    }
    #[inline(never)]
    fn read_template(&mut self, body: u32) -> Template {
        let b = G().bodies[body];
        let outer = std::mem::replace(&mut self.ir, G().spare.pop().unwrap_or_else(Ir::new));
        let labels = G().link.labels.len;
        let f = self.read_late(&b, |s| {
            s.begin_toplevel();
            s.f.template = true;
            s.function_body(b.sym, b.ty, body)
        });
        G().link.labels.len = labels;
        let ir = std::mem::replace(&mut self.ir, outer);
        let mut t = Template {
            ir: Ir {
                nodes: copy_of(&ir.nodes),
                stmts: copy_of(&ir.stmts),
                vars: copy_of(&ir.vars),
                scopes: copy_of(&ir.scopes),
                extra: copy_of(&ir.extra),
                alias: copy_of(&ir.alias),
                back: copy_of(&ir.back),
            },
            f,
            size: ir.nodes.n() + ir.stmts.n(),
            uses: Vec::new(),
            shape: self.shape_of(b.ty).collect(),
        };
        G().spare.push(ir);
        let mut uses = vec![0; t.ir.vars.len];
        let mut early = true;
        for s in t.ir.stmts.all() {
            if matches!(s.op, S_NOP | S_SCOPE) {
                continue;
            }
            if s.op != S_LABEL && s.op != S_JMP {
                t.children(&t.ir.nodes[s.a], |c| {
                    early &= t.ir.nodes[c].fl & F_SIDE == 0
                });
                t.survey(&mut uses, s.a, early, false);
            }
            early = false;
        }
        t.uses = uses;
        t
    }
    #[inline(always)]
    pub(crate) fn inline_candidate(&mut self, callee: Ex) -> Option<&'static Template> {
        let d = self.nd(callee.n);
        if d.op != GADDR {
            return None;
        }
        let s = &G().link.syms[d.a];
        if s.body == 0 {
            return None;
        }
        // What has never run may have errors, which are not to end the program.
        if G().tier.is_optimizing && s.fl & G_DEFINED == 0 && G().bodies[s.body].template == 0 {
            return None;
        }
        self.worth_inlining(s.body)
    }
    #[inline(never)]
    fn worth_inlining(&mut self, body: u32) -> Option<&'static Template> {
        let (b, o) = (&G().bodies[body], &G().options.tuning);
        let fl = unsafe { (&*G().tus[b.tu as usize]).syms[b.sym].fl };
        let limit = if fl & SF_ALWAYS_INLINE != 0 {
            o.inline_always
        } else {
            o.inline
        };
        if fl & (SF_NOINLINE | SF_WEAK) != 0
            || b.bytes > limit.saturating_mul(24)
            || b.size > limit
            || self.depth == 0
            || self.in_static != 0
            || self.ir.nodes.n() > 200_000
        {
            return None;
        }
        self.template_of(body)
            .filter(|t| t.size <= limit && !(o.threshold != 0 && t.f.flags & FN_LOOPS != 0))
    }
    pub(crate) extern "C" fn inline_call(&mut self, t: &'static Template, fty: Ty) -> Ex {
        let ft = *self.t(fty);
        let ret = ft.base & !3;
        let rmt = self.t(ret).mt;
        self.expr_scope();
        let outer = self.f.scope;
        let (scope0, var0, label0) = (
            self.ir.scopes.n() - t.f.scope0,
            self.ir.vars.n() - 1,
            self.ir.alias.n() - 1,
        );
        for s in t.ir.scopes.slice(t.f.scope0, t.f.scope1) {
            self.ir.scopes.push(Scope {
                parent: if s.parent == 0 {
                    outer
                } else {
                    s.parent + scope0
                },
                calls: 0,
                ..*s
            });
        }
        for v in t.ir.vars.slice(1, t.f.var1) {
            self.ir.vars.push(Var {
                fl: v.fl & (V_VOLATILE | V_ESCAPES | V_ZEXT),
                weight: 0,
                addrs: 0,
                scope: v.scope + scope0,
                same: if v.same != 0 { v.same + var0 } else { 0 },
                ..*v
            });
        }
        for l in 1..t.f.label1 {
            self.ir.alias.push(if t.ir.alias[l] != 0 {
                t.ir.alias[l] + label0
            } else {
                0
            });
            self.ir.back.push(t.ir.back[l]);
        }
        let map = self.subst.n();
        for _ in 0..t.f.var1 + t.f.label1 {
            self.subst.push(0);
        }
        let mut param = t.f.params;
        let mut result = 0;
        if rmt == AGG {
            result = self.temp_agg(ret);
            self.subst[map + t.ir.extra[param]] = self.laddr(result, 0);
            param += 4;
        }
        self.next();
        let (end_of_params, mut i) = (t.f.params + t.f.nparams * 4, 0);
        let mut slots = [u32::MAX; 16];
        while self.tok.k != RP {
            let a = self.assignment();
            let a = self.rv(a);
            if i >= ft.n || param >= end_of_params {
                self.err("too many arguments");
            }
            let pty = self.params[ft.first + i].ty;
            let v = t.ir.extra[param];
            let (uses, new) = (t.uses[v as usize], v + var0);
            // The parameters live while the arguments that follow them are evaluated.
            self.ir.vars[new].scope = outer;
            if self.t(pty).mt < AGG {
                let n = self.conv(a, pty);
                let d = *self.nd(n);
                let fixed = uses & WRITTEN == 0 && self.ir.vars[new].fl & V_VOLATILE == 0;
                if fixed
                    && (matches!(d.op, CONST | FCONST | LADDR | GADDR) || (uses == ONCE && i < 16))
                {
                    self.subst[map + v] = n;
                    if i < 16 {
                        slots[i as usize] = self.hold(n);
                    }
                } else if uses == 0 {
                    self.eval(n);
                } else {
                    if fixed && d.op == VAR && d.x == self.ir.vars[new].mt {
                        self.ir.vars[new].same = d.a;
                    }
                    let s = self.set_var(new, n);
                    self.eval(s);
                }
            } else {
                let a = self.cast(a, pty);
                let to = self.laddr(new, 0);
                let d = *self.nd(a.n);
                if a.k == E_MEM && uses & WRITTEN == 0 && d.op == LADDR {
                    (self.ir.vars[new].same, self.ir.vars[new].off) = (d.a, d.b as i32);
                }
                let s = self.assign(memx(to, pty & !3), a);
                self.discard(s);
            }
            param += 4;
            i += 1;
            if !self.eat(lex::COMMA) {
                break;
            }
        }
        if param != end_of_params {
            self.err("too few arguments");
        }
        self.expect(RP);
        // What has an effect is put off until it is used only if nothing has come in between.
        for i in (0..i.min(16)).rev() {
            let v = t.ir.extra[end_of_params - (ft.n - i) * 4];
            if slots[i as usize] != u32::MAX {
                self.subst[map + v] = self.release(slots[i as usize], self.subst[map + v]);
            }
        }
        for v in 1..t.f.var1 {
            if self.subst[map + t.ir.vars[v].same] != 0 {
                self.ir.vars[v + var0].same = 0;
            }
        }
        let c = Cloner {
            t,
            map,
            var0,
            label0,
            seen: map + t.f.var1,
        };
        let stmts = t.ir.stmts.all();
        let real = stmts
            .iter()
            .position(|s| !matches!(s.op, S_NOP | S_SCOPE))
            .unwrap();

        let value = if stmts[real].op == S_RET && rmt != AGG {
            self.f.scope = outer;
            for v in var0 + 1..var0 + t.f.var1 {
                self.ir.vars[v].scope = outer;
            }
            self.clone_node(&c, stmts[real].a)
        } else {
            let vt = vt_of(rmt);
            if rmt < AGG {
                result = self.new_var(vt, MT_SIZE[vt as usize] as u32, MT_SIZE[vt as usize] as u32);
            }
            self.clone_stmts(&c, scope0, if rmt < AGG { result } else { 0 });
            for s in (t.f.scope0 + scope0..t.f.scope1 + scope0).rev() {
                let d = self.ir.scopes[s];
                self.ir.scopes[d.parent].calls |= d.calls;
            }
            self.f.scope = outer;
            self.stmt(S_SCOPE, 0, outer, 0);
            if rmt < AGG { self.var_node(result) } else { 0 }
        };
        self.f.flags |= t.f.flags & FN_LOOPS | FN_INLINED;
        self.subst.truncate(map);
        if rmt == AGG {
            let e = Ex {
                fl: X_TEMP,
                ..memx(self.laddr(result, 0), ret)
            };
            return if self.is_wide(ret) {
                self.load_wide(e)
            } else {
                e
            };
        }
        if value == 0 && rmt < AGG {
            let vt = vt_of(rmt);
            return rvx(
                if vt <= I64 {
                    self.iconst(vt, 0)
                } else {
                    self.fconst(vt, 0.0)
                },
                ret,
            );
        }
        rvx(value, ret)
    }
    fn clone_stmts(&mut self, c: &Cloner, scope0: u32, result: u32) {
        let (t, weight, end) = (c.t, self.f.weight, self.label());
        let resolve = |mut l: u32| {
            while t.ir.alias[l] != 0 {
                l = t.ir.alias[l];
            }
            l
        };
        self.f.scope = t.f.scope0 + scope0;
        self.stmt(S_SCOPE, 0, self.f.scope, 0);
        let mut live = true;
        for s in t.ir.stmts.all() {
            match s.op {
                S_NOP => continue,
                S_SCOPE => {
                    self.f.scope = s.a + scope0;
                    self.stmt(S_SCOPE, 0, self.f.scope, 0);
                    continue;
                }
                S_LABEL => {
                    live |= t.ir.back[s.a] != 0
                        || self.subst[c.seen + s.a] != 0
                        || (s.b != 0 && self.subst[c.seen + resolve(s.b)] != 0);
                    if live {
                        self.stmt(
                            S_LABEL,
                            s.x,
                            s.a + c.label0,
                            if s.b != 0 { s.b + c.label0 } else { 0 },
                        );
                    }
                    continue;
                }
                _ if !live => continue,
                _ => {}
            }
            self.f.weight = (weight * s.pad as u32 / 16).clamp(1, 60000);
            let n = if s.op == S_JMP {
                0
            } else {
                self.clone_node(c, s.a)
            };
            let jump = |me: &mut Self, l: u32| {
                me.subst[c.seen + resolve(l)] = 1;
                l + c.label0
            };
            match s.op {
                S_EVAL => {
                    self.eval(n);
                    let d = self.nd(n);
                    live = !(d.op == TRAP || (d.op == CALL && d.x & CALL_NORETURN != 0));
                }
                S_BRT | S_BRF if !self.is_const(n) => {
                    let l = jump(self, s.b);
                    self.stmt(s.op, s.x, n, l);
                }
                S_BRT | S_BRF if (self.nd(n).imm() != 0) != (s.op == S_BRT) => {}
                S_JMP | S_BRT | S_BRF => {
                    let l = jump(self, s.b);
                    self.stmt(S_JMP, 0, 0, l);
                    live = false;
                }
                S_RET => {
                    let n = if result != 0 && n != 0 {
                        self.set_var(result, n)
                    } else {
                        n
                    };
                    self.eval(n);
                    self.stmt(S_JMP, 0, 0, end);
                    live = false;
                }
                _ => {
                    let count = t.ir.extra[s.b];
                    let case = |i: u32, k: u32| {
                        (t.ir.extra[s.b + 1 + i * 5 + k] as u64
                            | (t.ir.extra[s.b + 2 + i * 5 + k] as u64) << 32)
                            as i64
                    };
                    if self.is_const(n) {
                        let v = if s.x != 0 && self.nd(n).ty == I32 {
                            self.nd(n).b as i64
                        } else {
                            self.nd(n).imm()
                        };
                        let hit = (0..count).find(|&i| {
                            v.wrapping_sub(case(i, 0)) as u64
                                <= case(i, 2).wrapping_sub(case(i, 0)) as u64
                        });
                        let l = jump(self, hit.map_or(s.c, |i| t.ir.extra[s.b + 5 + i * 5]));
                        self.stmt(S_JMP, 0, 0, l);
                    } else {
                        let at = self.ir.extra.n();
                        self.ir
                            .extra
                            .extend(t.ir.extra.slice(s.b, s.b + 1 + count * 5));
                        for i in 0..count {
                            self.ir.extra[at + 5 + i * 5] = jump(self, t.ir.extra[s.b + 5 + i * 5]);
                        }
                        let slot = self.stmt(S_SWITCH, s.x, n, at);
                        self.ir.stmts[slot].c = jump(self, s.c);
                    }
                    live = false;
                }
            }
        }
        self.f.weight = weight;
        self.place(end);
    }
    fn clone_node(&mut self, c: &Cloner, n: u32) -> u32 {
        let d = c.t.ir.nodes[n];
        match d.op {
            NOP => 0,
            VAR => {
                if self.subst[c.map + d.a] != 0 {
                    self.subst[c.map + d.a]
                } else {
                    self.var_node(d.a + c.var0)
                }
            }
            LADDR => self.laddr(d.a + c.var0, d.b as i32),
            CONST | FCONST | GADDR | FENCE | TRAP => self.ir.nodes.add(d),
            SETVAR | POSTSET => {
                let v = self.clone_node(c, d.b);
                let s = self.set_var(d.a + c.var0, v);
                self.ir.nodes[s].op = d.op;
                s
            }
            CALL => {
                let x = &c.t.ir.extra;
                let base = self.args.n();
                for i in 0..d.c {
                    let a = self.clone_node(c, x[d.b + 4 + i * 2]);
                    self.args.push(a);
                    self.args.push(x[d.b + 5 + i * 2]);
                }
                let target = if d.x & CALL_DIRECT != 0 {
                    self.gaddr(d.a, 0)
                } else {
                    self.clone_node(c, d.a)
                };
                let mut result = x[d.b + 2];
                if result != 0 {
                    result += c.var0;
                    self.laddr(result, 0);
                }
                self.emit_call(
                    target,
                    base,
                    d.x & !CALL_DIRECT,
                    d.ty,
                    x[d.b],
                    x[d.b + 1],
                    result,
                    x[d.b + 3] as u8,
                )
            }
            SELECT | CMPXCHG => {
                let (a, x, y) = (
                    self.clone_node(c, d.a),
                    self.clone_node(c, d.b),
                    self.clone_node(c, d.c),
                );
                if d.op == SELECT {
                    self.select(a, x, y)
                } else {
                    self.mk(CMPXCHG, d.ty, d.fl, d.x, a, x, y)
                }
            }
            STORE | RMW | ADD..=UMULHI | CMP | ir::COMMA | COPY | ATOMIC | OPAQUE => {
                let (a, b) = (self.clone_node(c, d.a), self.clone_node(c, d.b));
                match d.op {
                    ADD..=UMULHI => self.bin(d.op, d.ty, a, b),
                    CMP if d.x & C_NEG == 0 => self.cmp(d.x, a, b),
                    ir::COMMA => self.comma(a, b),
                    COPY => self.copy(a, b, d.c as i64),
                    STORE => self.store(d.x, a, b, d.fl & F_VOL != 0),
                    _ => self.mk2(
                        d.op,
                        d.ty,
                        d.fl & if d.op == ATOMIC { 0x3e } else { 0x0e },
                        d.x,
                        a,
                        b,
                        d.c,
                    ),
                }
            }
            _ => {
                let a = self.clone_node(c, d.a);
                match d.op {
                    LOAD => self.load(d.x, a, d.fl & F_VOL != 0),
                    EXT => self.ext(d.x, a),
                    SEXT | ZEXT => self.widen(a, d.op == ZEXT),
                    TRUNC => self.trunc(a),
                    ZERO => {
                        let z = self.zero(a, d.c as i64);
                        self.ir.nodes[z].b = d.b;
                        z
                    }
                    NEG | ir::NOT if self.is_const(a) => self.iconst(
                        d.ty,
                        if d.op == NEG {
                            self.nd(a).imm().wrapping_neg()
                        } else {
                            !self.nd(a).imm()
                        },
                    ),
                    _ => {
                        let r = self.un(d.op, d.ty, d.x, a);
                        self.ir.nodes[r].fl |= d.fl & F_SIDE;
                        r
                    }
                }
            }
        }
    }
}
struct Cloner {
    t: &'static Template,
    map: u32,
    var0: u32,
    label0: u32,
    seen: u32,
}
