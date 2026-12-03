use crate::decl::*;
use crate::expr::*;
use crate::ir::*;
use crate::lex::*;
use crate::link::*;
use crate::types::*;
use crate::util::*;
use crate::*;

#[derive(Copy, Clone, Default)]
pub(crate) struct FnState {
    pub(crate) weight: u32,
    pub(crate) scope: u32,
    pub(crate) expr_scope: u32,
    pub(crate) expr_marker: u32,
    pub(crate) expr_calls: bool,
    pub(crate) template: bool,
    pub(crate) at_statement: bool,
    pub(crate) flags: u32,
    pub(crate) nlabels: u32,
    pub(crate) name: u32,
    pub(crate) param_base: u32,
    pub(crate) label_base: u32,
    pub(crate) ret: Ty,
    pub(crate) ret_ptr: u32,
    pub(crate) out: u32,
    pub(crate) brk: u32,
    pub(crate) cont: u32,
    pub(crate) brk_depth: u32,
    pub(crate) cont_depth: u32,
    pub(crate) unwind_base: u32,
    pub(crate) default: u32,
    pub(crate) switch_ty: Ty,
    pub(crate) gprs: u32,
    pub(crate) fprs: u32,
    pub(crate) stack: u32,
    pub(crate) save_area: u32,
    pub(crate) bytes_of_objects: i64,
    pub(crate) body: u32,
    pub(crate) next_static: u32,
    pub(crate) short: u32,
    pub(crate) choice: [u32; 3], // the variable that the last `?:` sets, where it does so first, and where it ends
    pub(crate) loops: u32,
    pub(crate) nested: u32,
}
#[derive(Copy, Clone)]
pub(crate) struct Mark {
    stmts: u32,
    scope: u32,
    expr_scope: u32,
    expr_marker: u32,
}
#[derive(Copy, Clone)]
pub(crate) struct Label {
    ident: u32,
    prev: u32,
    label: u32,
    depth: u32, // of `unwind` where it is defined
}
/// What leaving a block has to do: restore the stack pointer or call a function.
#[derive(Copy, Clone)]
pub(crate) struct Unwind {
    func: u32,
    what: u32,
}
#[derive(Copy, Clone)]
pub(crate) struct Body {
    pub(crate) tu: u32,
    pub(crate) sym: u32,
    pub(crate) ty: Ty,
    pub(crate) p: *const u8,
    pub(crate) toks: *const Tok,
    pub(crate) ntoks: u32,
    pub(crate) file: u32,
    pub(crate) dir: i32,
    pub(crate) macros: u32,
    pub(crate) syms: u32,
    pub(crate) once: u32,
    pub(crate) line_delta: i32,
    pub(crate) pack: u8,
    pub(crate) state: u8,
    pub(crate) bytes: u32,
    pub(crate) template: u32,
    pub(crate) statics: u32,
    pub(crate) counter: u32,
    pub(crate) size: u32,
    pub(crate) homes: [u32; 2],
    pub(crate) labels: [u32; 2],
    pub(crate) exit: u32,
    pub(crate) flags: u32,
}
impl Body {
    pub(crate) const NONE: Body = Body {
        tu: 0,
        sym: 0,
        ty: 0,
        p: std::ptr::null(),
        toks: std::ptr::null(),
        ntoks: 0,
        file: 0,
        dir: 0,
        macros: 0,
        syms: 0,
        once: 0,
        line_delta: 0,
        pack: 0,
        state: 0,
        bytes: 0,
        template: 0,
        statics: 0,
        counter: 0,
        size: 0,
        homes: [0; 2],
        labels: [0; 2],
        exit: 0,
        flags: 0,
    };
}
const WEIGHT: u32 = 16;

impl Tu {
    #[inline(always)]
    pub(crate) fn mark(&self) -> Mark {
        Mark {
            stmts: self.ir.stmts.n(),
            scope: self.f.scope,
            expr_scope: self.f.expr_scope,
            expr_marker: self.f.expr_marker,
        }
    }
    #[inline(always)]
    pub(crate) fn rewind(&mut self, m: Mark) {
        self.ir.stmts.truncate(m.stmts);
        (self.f.scope, self.f.expr_scope, self.f.expr_marker) =
            (m.scope, m.expr_scope, m.expr_marker);
    }
    #[inline(always)]
    pub(crate) fn stmt(&mut self, op: u8, x: u8, a: u32, b: u32) -> u32 {
        self.ir.stmts.add(Stmt {
            op,
            x,
            pad: self.f.weight as u16,
            a,
            b,
            c: 0,
        })
    }
    #[inline(always)]
    pub(crate) fn eval(&mut self, n: u32) {
        if self.nd(n).fl & F_SIDE != 0 {
            self.stmt(S_EVAL, 0, n, 0);
        }
    }
    #[inline(always)]
    pub(crate) fn label(&mut self) -> u32 {
        self.ir.back.push(0);
        self.ir.alias.add(0)
    }
    #[inline(always)]
    pub(crate) fn place(&mut self, l: u32) {
        if l != 0 {
            self.stmt(S_LABEL, 0, l, 0);
        }
    }
    #[inline(always)]
    pub(crate) fn jmp(&mut self, l: u32) {
        // A label ahead of a jump stands for the target of the jump.
        let mut i = self.ir.stmts.n();
        while i != 0 && self.ir.stmts[i - 1].op == S_SCOPE {
            i -= 1;
        }
        if i != 0 && self.ir.stmts[i - 1].op == S_LABEL && self.ir.stmts[i - 1].x == 0 {
            self.ir.alias[self.ir.stmts[i - 1].a] = l;
            self.ir.stmts[i - 1].op = S_NOP;
        }
        self.stmt(S_JMP, 0, 0, l);
    }
    #[inline(always)]
    pub(crate) fn new_var(&mut self, mt: u8, size: u32, align: u32) -> u32 {
        self.ir.vars.add(Var {
            mt,
            fl: 0,
            reg: NOREG,
            hint: NOREG,
            size,
            align,
            scope: self.f.scope,
            weight: 0,
            off: 0,
            same: 0,
            addrs: 0,
        })
    }
    /// A variable that every reading of the function makes, in the same order.
    #[inline(always)]
    pub(crate) fn named_var(&mut self, mt: u8, size: u32, align: u32) -> u32 {
        let v = self.new_var(mt, size, align);
        self.named.push(v);
        v
    }
    pub(crate) fn open_scope(&mut self, calls: bool) -> u32 {
        self.f.scope = self.ir.scopes.add(Scope {
            parent: self.f.scope,
            calls: calls as u32,
            own: 0,
            down: 0,
            size: 0,
            base: 0,
            size2: 0,
            base2: 0,
        });
        self.stmt(S_SCOPE, 0, self.f.scope, 0)
    }
    pub(crate) fn close_scope(&mut self) {
        let s = self.ir.scopes[self.f.scope];
        self.ir.scopes[s.parent].calls |= s.calls;
        self.f.scope = s.parent;
        self.stmt(S_SCOPE, 0, s.parent, 0);
    }
    /// The temporaries of a full expression have a scope of their own.
    #[inline(always)]
    pub(crate) fn expr_scope(&mut self) {
        if self.f.expr_scope == 0 {
            self.f.expr_marker = self.open_scope(self.f.expr_calls);
            self.f.expr_scope = self.f.scope;
        }
    }
    #[inline(always)]
    pub(crate) fn end_expr(&mut self) {
        if self.f.expr_scope != 0 {
            self.ir.vars[self.f.short].fl |= V_SHORT;
            self.f.short = 0;
            self.close_scope();
            self.f.expr_scope = 0;
        }
        self.f.expr_calls = false;
    }
    pub(crate) fn temp(&mut self, ty: u8) -> u32 {
        self.expr_scope();
        self.new_var(ty, MT_SIZE[ty as usize] as u32, MT_SIZE[ty as usize] as u32)
    }
    pub(crate) fn begin_toplevel(&mut self) {
        self.ir.reset();
        self.named.truncate(self.named_base);
        self.begin_function();
    }
    fn begin_function(&mut self) {
        self.f = FnState::default();
        self.f.weight = WEIGHT;
        self.f.label_base = self.labels.n();
        self.f.unwind_base = self.unwind.n();
        self.f.param_base = self.param_stack.n();
        self.f.scope = self.ir.scopes.add(Scope {
            parent: 0,
            calls: 0,
            own: 0,
            down: 0,
            size: 0,
            base: 0,
            size2: 0,
            base2: 0,
        });
    }
    fn check_number_of_labels(&mut self) {
        if self.labels.n() >= u16::MAX as u32 {
            self.err("too many labels in one function");
        }
    }
    fn label_entry(&mut self, id: u32) -> u32 {
        let e = self.idents[id].label as u32;
        if e > self.f.label_base {
            return e - 1;
        }
        let label = self.label();
        self.check_number_of_labels();
        self.idents[id].label = self.labels.n() as u16 + 1;
        self.labels.add(Label {
            ident: id,
            prev: e,
            label,
            depth: u32::MAX,
        })
    }
    pub(crate) fn user_label(&mut self, id: u32) -> u32 {
        let e = self.label_entry(id);
        self.ir.back[self.labels[e].label] |= 2;
        self.labels[e].label
    }
    fn unwind_to(&mut self, depth: u32) {
        for i in (depth..self.unwind.n()).rev() {
            let u = self.unwind[i];
            let n = if u.func == 0 {
                let v = self.var_node(u.what);
                self.mk(SPRESTORE, VOID, F_SIDE | 0x10, 0, v, 0, 0)
            } else {
                let base = self.args.n();
                self.args.push(u.what);
                self.args.push(A_GPR);
                self.emit_call(u.func, base, 0, VOID, 0, 0, 0, 0)
            };
            self.eval(n);
        }
    }
    pub(crate) fn save_stack(&mut self) {
        self.f.flags |= FN_VLA;
        let v = self.new_var(I64, 8, 8);
        let n = self.mk(SPSAVE, I64, F_SIDE | 0x10, 0, 0, 0, 0);
        let n = self.set_var(v, n);
        self.eval(n);
        self.unwind.push(Unwind { func: 0, what: v });
    }
    pub(crate) extern "C" fn add_cleanup(&mut self, name: u32, l: Ex) {
        let s = self.lookup(name);
        let g = self.gsym_of(s);
        let func = self.gaddr(g, 0);
        let what = self.address_of(l).n;
        self.unwind.push(Unwind { func, what });
    }
    /// A jump to a label that is yet to come passes through what the blocks that it leaves have to do.
    #[cold]
    fn leave_block(&mut self, depth: u32) {
        self.unwind_to(depth);
        let mut skip = 0;
        for i in 0..self.gotos.n() {
            let [entry, from, at] = self.gotos[i];
            if at <= depth || at > self.unwind.n() || from == 0 {
                continue;
            }
            if self.labels[entry].depth != u32::MAX {
                self.ir.alias[from] = self.labels[entry].label;
                self.gotos[i][1] = 0;
                continue;
            }
            if skip == 0 {
                skip = self.label();
                self.jmp(skip);
            }
            self.place(from);
            let all = self.unwind.n();
            self.unwind.truncate(at);
            self.unwind_to(depth);
            self.unwind.len = all as usize;
            let to = if depth > self.f.unwind_base {
                self.label()
            } else {
                self.labels[entry].label
            };
            self.jmp(to);
            self.gotos[i] = [
                entry,
                if depth > self.f.unwind_base { to } else { 0 },
                depth,
            ];
        }
        self.place(skip);
        self.unwind.truncate(depth);
    }

    /// The items of a block, up to its `}`. With `value` the last expression is kept.
    fn block(&mut self, value: bool) -> Option<Ex> {
        let (syms, nlabels, unwind) = (self.syms.n(), self.f.nlabels, self.unwind.n());
        let outer = self.f.scope;
        let (mut scoped, mut local_labels) = (false, u32::MAX);
        let mut last = None;
        self.depth += 1;
        self.next();
        while self.tok.k != RC {
            let k = self.tok.k;
            if k == K_EXTENSION {
                self.next();
            } else if self.starts_type(self.tok) && !(k == IDENT && self.peek().k == COLON) {
                if !scoped && nlabels == self.f.nlabels {
                    self.open_scope(false);
                    scoped = true;
                }
                self.local_declaration();
            } else if k == K_LABEL {
                local_labels = local_labels.min(self.labels.n());
                while self.tok.k != SEMI {
                    self.next();
                    let label = self.label();
                    let id = self.identifier();
                    self.check_number_of_labels();
                    let prev =
                        std::mem::replace(&mut self.idents[id].label, self.labels.n() as u16 + 1)
                            as u32;
                    self.labels.push(Label {
                        ident: id,
                        prev,
                        label,
                        depth: u32::MAX,
                    });
                    self.local_labels.push(self.labels.n() - 1);
                    self.next();
                }
                self.next();
            } else if value
                && (k < K_IF || k > K_RETURN)
                && k != LC
                && k != K_ASM
                && k != SEMI
                && k != K_STATIC_ASSERT
                && !(k == IDENT && self.peek().k == COLON)
            {
                let e = self.expr();
                self.expect(SEMI);
                if self.tok.k == RC {
                    last = Some(self.keep(e, outer));
                } else {
                    self.discard(e);
                }
                self.end_expr();
            } else {
                self.statement();
            }
        }
        if self.unwind.n() != unwind {
            self.leave_block(unwind);
        }
        while self.local_labels.len != 0 && *self.local_labels.last() >= local_labels {
            let l = self.labels[self.local_labels.pop()];
            self.idents[l.ident].label = l.prev as u16;
        }
        if scoped {
            self.close_scope();
        }
        self.depth -= 1;
        self.pop_syms(syms);
        last
    }
    /// The value of an expression in a variable of an outer scope.
    extern "C" fn keep(&mut self, e: Ex, scope: u32) -> Ex {
        let e = self.rv(e);
        let t = *self.t(e.ty);
        if t.mt == VOID {
            self.discard(e);
            return rvx(0, T_VOID);
        }
        let var = |s: &mut Self, mt: u8, size: u32, align: u32| {
            let v = s.new_var(mt, size, align);
            s.ir.vars[v].scope = scope;
            v
        };
        if e.k == E_PAIR {
            let (lo, hi) = (var(self, I64, 8, 8), var(self, I64, 8, 8));
            let s = self.set_pair(lo, hi, e);
            self.eval(s);
            return Ex {
                n: self.var_node(lo),
                aux: self.var_node(hi),
                ..e
            };
        }
        if t.mt == AGG {
            let v = var(
                self,
                AGG,
                align_up(t.size.max(1) as u64, 8) as u32,
                t.align.max(8),
            );
            let a = self.laddr(v, 0);
            let c = self.copy(a, e.n, t.size);
            self.eval(c);
            return Ex {
                fl: X_TEMP,
                ..memx(a, e.ty)
            };
        }
        if self.is_const(e.n) {
            return e;
        }
        let vt = vt_of(t.mt);
        let v = var(
            self,
            vt,
            MT_SIZE[vt as usize] as u32,
            MT_SIZE[vt as usize] as u32,
        );
        let s = self.set_var(v, e.n);
        self.eval(s);
        Ex {
            n: self.var_node(v),
            ..e
        }
    }
    pub(crate) extern "C" fn stmt_expr(&mut self) -> Ex {
        self.expr_scope();
        let (scope, marker) = (self.f.expr_scope, self.f.expr_marker);
        self.f.expr_scope = 0;
        self.f.expr_calls = false;
        self.f.nested += 1;
        let e = self.block(true);
        self.f.nested -= 1;
        self.f.short = 0;
        (self.f.expr_scope, self.f.expr_marker) = (scope, marker);
        self.next();
        self.expect(RP);
        e.unwrap_or_else(|| rvx(0, T_VOID))
    }
    fn condition(&mut self, want: bool, to: u32) -> Option<bool> {
        let e = self.expr();
        let known = if e.k == E_RV && self.is_const(e.n) {
            Some(self.nd(e.n).imm() != 0)
        } else {
            None
        };
        // The other way out of the condition lies behind the end of its scope.
        self.jump_if(e, want, to);
        self.end_expr();
        known
    }
    fn hold_from(&mut self, at: u32) -> u32 {
        let base = self.held.n();
        self.held.extend(self.ir.stmts.slice(at, self.ir.stmts.n()));
        self.ir.stmts.truncate(at);
        base
    }
    fn release_from(&mut self, base: u32) {
        self.ir.stmts.extend(self.held.slice(base, self.held.n()));
        self.held.truncate(base);
    }
    fn loop_body(&mut self, brk: u32, cont: u32) {
        let f = self.f;
        (self.f.brk, self.f.cont, self.f.brk_depth, self.f.cont_depth) =
            (brk, cont, self.unwind.n(), self.unwind.n());
        self.statement();
        (self.f.brk, self.f.cont, self.f.brk_depth, self.f.cont_depth) =
            (f.brk, f.cont, f.brk_depth, f.cont_depth);
    }
    /// Loops are numbered, for the function may be entered there.
    fn loop_head(&mut self, top: u32, entry: u32) -> u32 {
        self.f.loops += 1;
        let s = self.stmt(S_LABEL, 1, top, entry);
        self.ir.stmts[s].c = if self.f.nested == 0 { self.f.loops } else { 0 };
        s
    }
    /// The test of a loop goes behind its body.
    fn tested_loop(&mut self, is_for: bool) {
        let (top, cont, end) = (self.label(), self.label(), self.label());
        let weight = self.f.weight;
        self.f.weight = (weight * 8).min(60000);
        let at = self.ir.stmts.n();
        if is_for && self.tok.k == SEMI {
            self.jmp(top);
        } else {
            self.condition(true, top);
        }
        let test = self.hold_from(at);
        let mut step = self.held.n();
        if is_for {
            self.expect(SEMI);
            if self.tok.k != RP {
                let e = self.expr();
                self.discard(e);
                self.end_expr();
                step = self.hold_from(at);
            }
        }
        self.expect(RP);
        let mut entry = 0;
        let only = if step == test + 1 {
            self.held[test]
        } else {
            Stmt {
                op: S_NOP,
                x: 0,
                pad: 0,
                a: 0,
                b: 0,
                c: 0,
            }
        };
        if only.op == S_BRT && self.nd(only.a).fl & 0xf1 <= 0x20 && self.nd(only.a).fl & F_CALL == 0
        {
            self.stmt(S_BRF, 0, only.a, end);
        } else if only.op != S_JMP {
            entry = self.label();
            self.jmp(entry);
        }
        self.loop_head(top, entry);
        self.f.flags |= FN_LOOPS;
        let nlabels = self.f.nlabels;
        self.loop_body(end, cont);
        self.ir.back[top] = (nlabels != self.f.nlabels) as u8;
        self.place(cont);
        self.release_from(step);
        self.place(entry);
        self.release_from(test);
        self.place(end);
        self.f.weight = weight;
    }
    fn switch(&mut self) {
        self.next();
        self.expect(LP);
        let e = self.expr();
        let mut e = self.promote(e);
        if self.kind(e.ty) > KU128 {
            self.err("integer required");
        }
        if e.k == E_PAIR {
            e = self.cast(e, T_LONG);
        }
        self.expect(RP);
        let slot = self.stmt(S_SWITCH, self.is_unsigned(e.ty) as u8, e.n, 0);
        self.end_expr();
        let f = self.f;
        let (base, end) = (self.cases.n(), self.label());
        (
            self.f.brk,
            self.f.brk_depth,
            self.f.default,
            self.f.switch_ty,
        ) = (end, self.unwind.n(), 0, e.ty);
        self.f.weight = (f.weight / 2).max(1);
        self.statement();
        let default = if self.f.default != 0 {
            self.f.default
        } else {
            end
        };
        (
            self.f.brk,
            self.f.brk_depth,
            self.f.default,
            self.f.switch_ty,
            self.f.weight,
        ) = (f.brk, f.brk_depth, f.default, f.switch_ty, f.weight);
        // The labels of the cases are out of reach for jumps from elsewhere.
        self.f.nlabels -= self.cases.n() - base + (default != end) as u32;
        let cases = self.cases.slice_mut(base, self.cases.n());
        if self.is_unsigned(e.ty) {
            cases.sort_unstable_by_key(|c| c[0] as u64)
        } else {
            cases.sort_unstable_by_key(|c| c[0])
        }
        let is_unsigned = self.is_unsigned(e.ty);
        if cases.array_windows().any(|[a, b]| {
            if is_unsigned {
                a[1] as u64 >= b[0] as u64
            } else {
                a[1] >= b[0]
            }
        }) {
            self.err("duplicate case value");
        }
        let at = self.ir.extra.add(cases.len() as u32);
        for c in cases.iter() {
            self.ir.extra.extend(&[
                c[0] as u32,
                (c[0] >> 32) as u32,
                c[1] as u32,
                (c[1] >> 32) as u32,
                c[2] as u32,
            ]);
        }
        self.cases.truncate(base);
        (self.ir.stmts[slot].b, self.ir.stmts[slot].c) = (at, default);
        self.place(end);
    }
    fn case_value(&mut self) -> i64 {
        let v = self.const_int();
        let t = self.t(self.f.switch_ty);
        if t.mt != I32 {
            v
        } else if t.fl & TF_UNSIGNED != 0 {
            v as u32 as i64
        } else {
            v as i32 as i64
        }
    }
    fn return_statement(&mut self) {
        self.next();
        let ret = self.f.ret;
        let t = *self.t(ret);
        let (mut a, mut b) = (0, 0);
        if self.tok.k != SEMI {
            let e = self.expr();
            if t.mt == VOID {
                self.discard(e);
            } else if t.mt < AGG {
                a = self.conv(e, ret);
                // Both sides of a choice return on their own.
                let ([v, slot, end], d) = (self.f.choice, *self.nd(a));
                if d.op == VAR
                    && d.a == v
                    && end == self.ir.stmts.n()
                    && self.unwind.n() == self.f.unwind_base
                    && !self.f.template
                    && self.ir.stmts[end - 1].op == S_LABEL
                {
                    let first = self.nd(self.ir.stmts[slot].a).b;
                    (
                        self.ir.stmts[slot].op,
                        self.ir.stmts[slot].a,
                        self.ir.stmts[slot + 1].op,
                    ) = (S_RET, first, S_NOP);
                    a = self.nd(self.ir.stmts[end - 2].a).b;
                    self.ir.stmts.truncate(end - 2);
                    self.ir.vars[v].weight = 0;
                }
            } else if self.f.ret_ptr != 0 {
                let to = memx(self.var_node(self.f.ret_ptr), ret & !3);
                let e = self.rv(e);
                let s = self.assign(to, e);
                self.discard(s);
                a = if self.f.template { 0 } else { to.n };
            } else {
                let e = self.cast(e, ret);
                if e.k == E_PAIR {
                    (a, b) = (e.n, e.aux);
                } else {
                    let abi = self.classify(ret);
                    if abi == ABI_X87 {
                        a = self.load(F80, e.n, false);
                    } else if t.size == 0 {
                        self.discard(e);
                    } else {
                        let at = if t.size <= 8 && matches!(t.size, 1 | 2 | 4 | 8) {
                            e.n
                        } else {
                            self.whole_pieces(e)
                        };
                        a = self.piece(at, 0, t.size, abi & 3);
                        if abi >> 2 != 0 {
                            b = self.piece(at, 1, t.size, abi >> 2);
                        }
                    }
                }
            }
        }
        if self.unwind.n() != self.f.unwind_base {
            if a != 0 {
                a = self.stash(a);
            }
            if b != 0 {
                b = self.stash(b);
            }
            self.unwind_to(self.f.unwind_base);
        }
        self.stmt(if b != 0 { S_RET2 } else { S_RET }, 0, a, b);
        self.end_expr();
        self.expect(SEMI);
    }
    fn labelled(&mut self) {
        self.attributes(&mut Attr::default());
        if self.tok.k == RC {
            return;
        }
        if self.starts_type(self.tok) && !(self.tok.k == IDENT && self.peek().k == COLON) {
            return self.local_declaration();
        }
        self.statement();
    }
    pub(crate) fn statement(&mut self) {
        self.check_depth();
        let k = self.tok.k;
        match k {
            LC => {
                self.block(false);
                self.next();
            }
            K_IF => {
                self.next();
                self.expect(LP);
                let other = self.label();
                let known = self.condition(false, other);
                let (mark, weight) = (self.mark(), self.f.weight);
                self.expect(RP);
                let nlabels = self.f.nlabels;
                self.f.weight = (weight * 3 / 4).max(1);
                self.statement();
                let dropped = known == Some(false) && nlabels == self.f.nlabels;
                if dropped {
                    self.rewind(mark);
                    self.place(other);
                }
                if self.eat(K_ELSE) {
                    let (mark, nlabels) = (self.mark(), self.f.nlabels);
                    let end = self.label();
                    if !dropped {
                        self.jmp(end);
                        self.place(other);
                    }
                    self.statement();
                    if known == Some(true) && nlabels == self.f.nlabels {
                        self.rewind(mark);
                    }
                    self.place(end);
                } else if !dropped {
                    self.place(other);
                }
                self.f.weight = weight;
            }
            K_RETURN => self.return_statement(),
            K_WHILE => {
                self.next();
                self.expect(LP);
                self.tested_loop(false);
            }
            K_FOR => {
                self.next();
                self.expect(LP);
                while self.eat(K_EXTENSION) {}
                if self.starts_type(self.tok) {
                    let (syms, unwind) = (self.syms.n(), self.unwind.n());
                    self.depth += 1;
                    self.open_scope(false);
                    self.local_declaration();
                    self.tested_loop(true);
                    if self.unwind.n() != unwind {
                        self.leave_block(unwind);
                    }
                    self.close_scope();
                    self.depth -= 1;
                    return self.pop_syms(syms);
                }
                if self.tok.k != SEMI {
                    let e = self.expr();
                    self.discard(e);
                    self.end_expr();
                }
                self.expect(SEMI);
                self.tested_loop(true);
            }
            K_DO => {
                self.next();
                let (top, cont, end) = (self.label(), self.label(), self.label());
                let weight = self.f.weight;
                let slot = self.loop_head(top, 0);
                // Macros wrap their statements in loops that do not loop, so the weight is a guess.
                self.f.weight = if self.ctxs.len != 0 {
                    weight
                } else {
                    (weight * 8).min(60000)
                };
                let nlabels = self.f.nlabels;
                self.loop_body(end, cont);
                self.ir.back[top] = (nlabels != self.f.nlabels) as u8;
                self.place(cont);
                self.expect(K_WHILE);
                self.expect(LP);
                if self.condition(true, top) == Some(false) {
                    self.ir.stmts[slot].op = S_NOP;
                } else {
                    self.f.flags |= FN_LOOPS;
                }
                self.f.weight = weight;
                self.expect(RP);
                self.expect(SEMI);
                self.place(end);
            }
            K_SWITCH => self.switch(),
            K_CASE => {
                // A run of cases shares a label.
                let l = self.label();
                while self.eat(K_CASE) {
                    let lo = self.case_value();
                    let hi = if self.eat(ELLIPSIS) {
                        self.case_value()
                    } else {
                        lo
                    };
                    self.expect(COLON);
                    if lo == hi
                        || if self.is_unsigned(self.f.switch_ty) {
                            (lo as u64) < hi as u64
                        } else {
                            lo < hi
                        }
                    {
                        self.cases.push([lo, hi, l as i64]);
                    }
                    self.f.nlabels += 1;
                }
                self.place(l);
                self.labelled();
            }
            K_DEFAULT => {
                self.next();
                self.expect(COLON);
                self.f.default = self.label();
                self.f.nlabels += 1;
                self.place(self.f.default);
                self.labelled();
            }
            k @ (K_BREAK | K_CONTINUE) => {
                let (to, depth) = if k == K_BREAK {
                    (self.f.brk, self.f.brk_depth)
                } else {
                    (self.f.cont, self.f.cont_depth)
                };
                if to == 0 {
                    self.err("nothing to break or continue");
                }
                self.unwind_to(depth);
                self.jmp(to);
                self.next();
                self.expect(SEMI);
            }
            K_GOTO => {
                self.next();
                if self.eat(STAR) {
                    let e = self.expr();
                    let n = self.conv(e, T_ULONG);
                    self.f.flags |= FN_LABELADDR;
                    self.stmt(S_IJMP, 0, n, 0);
                    self.end_expr();
                } else {
                    let e = self.identifier();
                    let e = self.label_entry(e);
                    let l = self.labels[e];
                    self.ir.back[l.label] |= (l.depth != u32::MAX) as u8;
                    if self.unwind.n() == self.f.unwind_base {
                        self.jmp(l.label);
                    } else if l.depth != u32::MAX {
                        self.unwind_to(l.depth);
                        self.jmp(l.label);
                    } else {
                        let from = self.label();
                        self.gotos.push([e, from, self.unwind.n()]);
                        self.jmp(from);
                    }
                    self.next();
                }
                self.expect(SEMI);
            }
            SEMI => self.next(),
            K_ASM => self.asm_statement(),
            K_STATIC_ASSERT => self.static_assert(),
            K_ATTRIBUTE => {
                self.attributes(&mut Attr::default());
                self.statement();
            }
            IDENT if self.peek().k == COLON => {
                let e = self.label_entry(self.tok.v);
                if self.labels[e].depth != u32::MAX {
                    self.err("duplicate label");
                }
                self.labels[e].depth = self.unwind.n();
                self.stmt(S_LABEL, 2, self.labels[e].label, 0);
                self.f.nlabels += 1;
                self.next();
                self.next();
                self.labelled();
            }
            _ => {
                // The statement starts with the call, so nothing uses what it returns.
                self.f.at_statement = k == IDENT
                    && (self.idents[self.tok.v].special >= crate::builtin::LIBC0
                        || self.syms[self.idents[self.tok.v].sym].kind == 0);
                let e = self.expr();
                self.f.at_statement = false;
                self.discard(e);
                self.end_expr();
                self.expect(SEMI);
            }
        }
    }

    // ---- functions
    /// From the `{` of a body to its `}`.
    pub(crate) fn function_body(&mut self, sym: u32, ty: Ty, body: u32) -> FnIr {
        (self.f.body, self.f.next_static) = (body, G().bodies[body].statics);
        let ft = *self.t(ty);
        self.end_expr();
        let scope0 = self.f.scope;
        let mut fir = FnIr {
            scope0,
            ..FnIr::default()
        };
        self.f.name = self.syms[sym].ident;
        self.f.ret = ft.base;
        let (syms, gotos) = (self.syms.n(), self.gotos.n());
        self.depth += 1;
        let base = self.args.n();
        let (mut gpr, mut fpr, mut stack) = (0u32, 0u32, 0u32);
        let template = self.f.template;
        if self.t(ft.base).mt == AGG && (template || self.classify(ft.base) == ABI_MEM) {
            self.f.ret_ptr = self.named_var(I64, 8, 8);
            self.args.extend(&[self.f.ret_ptr, A_GPR, 0, I64 as u32]);
            gpr = 1;
        }
        for i in ft.first..ft.first + ft.nall {
            let p = self.params[i];
            let t = *self.t(p.ty);
            if t.mt < AGG {
                let l = if p.var != 0 {
                    self.declare(p.name, SY_VAR, p.ty, p.var);
                    Ex {
                        k: E_VAR,
                        ..rvx(p.var, p.ty)
                    }
                } else {
                    self.declare_local(p.name, p.ty, 0)
                };
                let (mut v, mut mt) = (self.ir.vars.n() - 1, t.mt);
                if p.var != 0 {
                    v = p.var;
                }
                if mt == F32 && ft.fl & self.t(self.syms[sym].ty).fl & TF_OLD != 0 {
                    mt = F64;
                    v = self.new_var(F64, 8, 8);
                    let s = self.assign(
                        l,
                        Ex {
                            k: E_VAR,
                            ..rvx(v, T_DOUBLE)
                        },
                    );
                    self.discard(s);
                }
                let place = if mt <= I64 && gpr < 6 {
                    gpr += 1;
                    A_GPR | (gpr - 1)
                } else if (mt == F32 || mt == F64) && fpr < 8 {
                    fpr += 1;
                    A_FPR | (fpr - 1)
                } else {
                    let size = if mt == F80 { 16 } else { 8 };
                    stack = align_up(stack as u64, size as u64) as u32 + size;
                    A_STACK | (stack - size)
                };
                self.args.extend(&[v, place, 0, mt as u32]);
                continue;
            }
            if t.size < 0 {
                self.err("parameter has incomplete type");
            }
            let size = align_up(t.size as u64, 8) as u32;
            let v = self.named_var(AGG, size, t.align.clamp(8, 16));
            self.ir.vars[v].fl |= V_ADDR;
            self.declare(p.name, SY_AGG, p.ty, v);
            if template {
                self.args.extend(&[v, 0, 0, AGG as u32]);
                continue;
            }
            let abi = self.classify(p.ty);
            let (c0, c1) = (abi & 3, abi >> 2 & 3);
            let count = |c| (c0 == c) as u32 + (c1 == c) as u32;
            if size == 0 {
            } else if abi < ABI_MEM && gpr + count(CL_INT) <= 6 && fpr + count(CL_SSE) <= 8 {
                for (i, c) in [c0, c1].into_iter().enumerate() {
                    if c == CL_INT {
                        self.args
                            .extend(&[v, A_GPR | gpr, i as u32 * 8, I64 as u32]);
                        gpr += 1;
                    } else if c == CL_SSE {
                        self.args
                            .extend(&[v, A_FPR | fpr, i as u32 * 8, F64 as u32]);
                        fpr += 1;
                    }
                }
            } else {
                stack = align_up(stack as u64, t.align.clamp(8, 16) as u64) as u32;
                self.args.extend(&[v, A_STACK | stack, 0, AGG as u32]);
                stack += size;
            }
        }
        fir.params = self.ir.extra.n();
        fir.nparams = (self.args.n() - base) / 4;
        self.ir.extra.extend(self.args.slice(base, self.args.n()));
        self.args.truncate(base);
        (self.f.gprs, self.f.fprs, self.f.stack) = (gpr, fpr, stack);
        if ft.fl & TF_VARIADIC != 0 {
            self.f.flags |= FN_VARARG;
            self.f.save_area = self.named_var(AGG, 176, 16);
            self.ir.vars[self.f.save_area].fl |= V_ADDR;
            (fir.save_area, fir.gprs) = (self.f.save_area, gpr);
        }
        self.end_expr();
        self.f.nlabels = 1 << 30;
        self.depth -= 1;
        self.body_block();
        let zero = if self.name(self.f.name) == b"main" {
            self.iconst(I32, 0)
        } else if self.f.ret_ptr != 0 && !template {
            self.var_node(self.f.ret_ptr)
        } else {
            0
        };
        self.stmt(S_RET, 0, zero, 0);
        self.pop_syms(syms);
        for &[entry, from, _] in self.gotos.slice(gotos, self.gotos.n()) {
            if from != 0 {
                self.ir.alias[from] = self.labels[entry].label;
            }
        }
        self.gotos.truncate(gotos);
        self.user_labels.len = 0;
        if self.f.flags & FN_LABELADDR != 0 {
            for l in self.labels.slice(self.f.label_base, self.labels.n()) {
                if self.ir.back[l.label] & 2 != 0 {
                    self.user_labels.push(l.label);
                }
            }
            if !self.keeps_labels_in_tables() {
                self.f.flags |= FN_NO_TIER;
            }
        }
        while self.labels.n() > self.f.label_base {
            let l = self.labels.pop();
            if l.depth == u32::MAX {
                self.err(&format!(
                    "label {} is not defined",
                    lossy(self.name(l.ident))
                ));
            }
            self.idents[l.ident].label = l.prev as u16;
        }
        (fir.stmt1, fir.var1, fir.scope1, fir.label1, fir.node1) = (
            self.ir.stmts.n(),
            self.ir.vars.n(),
            self.ir.scopes.n(),
            self.ir.alias.n(),
            self.ir.nodes.n(),
        );
        G().bodies[body].state |= crate::inline::B_READ;
        fir.flags = self.f.flags;
        fir.out = self.f.out;
        fir
    }
    fn body_block(&mut self) {
        self.block(false);
    }
    pub(crate) fn function_definition(&mut self, sym: u32, ty: Ty, storage: u8, at: &Attr) {
        let s = self.syms[sym];
        let inline = at.fl & A_INLINE != 0;
        let o = &G().options;
        // What other translation units cannot see is compiled if it is used.
        let gnu = at.fl & A_GNU_INLINE != 0 || o.gnu89_inline;
        if inline
            && s.fl & SF_STATIC == 0
            && if gnu {
                storage == K_EXTERN
            } else {
                s.fl & SF_SAW_EXTERN == 0
            }
        {
            if gnu && s.fl & SF_ALWAYS_INLINE == 0 {
                self.skip_body(sym, ty);
                G().bodies.len -= 1;
                return self.next();
            }
            self.syms[sym].fl |= SF_INLINE_ONLY;
        }
        if self.syms[sym].fl & (SF_STATIC | SF_INLINE_ONLY) == 0 {
            let g = self.gsym_of(sym);
            G().exported.push([g, self.index, ty]);
        }
        let on_demand = (inline
            && self.syms[sym].fl & (SF_STATIC | SF_INLINE_ONLY) != 0
            && at.fl & A_USED == 0)
            || G().lazy;
        if on_demand && self.ir.vars.n() == 1 {
            let b = self.skip_body(sym, ty);
            self.syms[sym].body = b;
            if s.v != 0 || self.syms[sym].fl & SF_STATIC == 0 {
                let g = self.gsym_of(sym);
                G().link
                    .set_body(g, b, self.syms[sym].fl & SF_INLINE_ONLY != 0);
            }
        } else if (o.tuning.inline_always != 0 || o.tuning.threshold != 0)
            && self.ir.vars.n() == 1
            && self.ctxs.len == 0
            && self.tok.v == self.id_brace
        {
            // It is read again by those who inline it, and when it has become hot.
            let mut b = self.body_here(sym, ty);
            b.p = if self.cp == self.ce {
                self.p
            } else {
                unsafe { self.place_of(self.tok).add(1) }
            };
            let body = G().bodies.add(b);
            self.compile(sym, ty, body);
            G().bodies[body].bytes =
                (self.place_of(self.tok) as usize).wrapping_sub(b.p as usize) as u32;
            G().link.syms[self.syms[sym].v].body = body;
        } else {
            self.compile(sym, ty, 0);
        }
        self.next();
    }
    fn body_here(&self, sym: u32, ty: Ty) -> Body {
        Body {
            tu: self.index,
            sym,
            ty,
            p: self.p,
            toks: self.mtop,
            ntoks: 0,
            file: self.file,
            dir: self.dir,
            macros: self.macros.n() - 1,
            syms: self.syms.n(),
            once: self.once.n(),
            line_delta: self.line_delta,
            pack: self.pack,
            counter: self.counter,
            ..Body::NONE
        }
    }
    fn compile(&mut self, sym: u32, ty: Ty, body: u32) {
        let mut fir = self.function_body(sym, ty, body);
        fir.func = self.gsym_of(sym);
        G().link.syms[fir.func].fl |= G_DEFINED;
        G().bodies[body].size = self.ir.nodes.n() + self.ir.stmts.n();
        if G().options.tuning.splits_aggregates {
            let all = fir.flags & FN_INLINED != 0;
            self.split(&mut fir, all);
        }
        if G().options.mode != Mode::CheckSyntax {
            crate::x64::generate(&mut self.ir, &fir);
            if G().options.tuning.threshold != 0 {
                self.note_homes(&fir, body);
            }
        }
    }
    /// Remembers where a body starts and moves on to its `}`.
    fn skip_body(&mut self, sym: u32, ty: Ty) -> u32 {
        // A brace that a macro stands for has no place in the text.
        let from_text = self.ctxs.len == 0 && (self.cp == self.ce || self.tok.v == self.id_brace);
        if from_text && self.cp != self.ce {
            self.p = unsafe { self.place_of(self.tok).add(1) };
            self.cp = self.ce;
        }
        let mut b = self.body_here(sym, ty);
        let mut depth = 1;
        if from_text && self.unbalanced.len == 0 && !G().options.tuning.captures_bodies {
            let frames = self.frames.n();
            loop {
                self.p = unsafe { skip_nested(self.p, b'{', b'}', &mut depth) };
                if depth == 0 {
                    break;
                }
                if unsafe { *self.p.sub(1) } == b'#' {
                    self.directive();
                } else if self.frames.n() <= frames || !self.pop_file() {
                    self.err("unexpected end");
                }
            }
            b.bytes = unsafe { self.p.offset_from(b.p) } as u32;
        } else {
            let base = self.captured.n();
            while depth != 0 {
                let mut t = self.next_x();
                depth += (t.k == LC) as i32 - (t.k == RC) as i32;
                if t.k == EOF {
                    self.err("unexpected end");
                }
                t.fl |= NOEXP;
                self.captured.push(t);
            }
            b.toks = base as usize as *const Tok;
            b.ntoks = self.captured.n() - base;
            b.bytes = b.ntoks * 4;
        }
        self.tok.k = RC;
        G().bodies.add(b)
    }
    /// Reads a body that has been skipped, whatever is being read at the moment.
    pub(crate) fn read_late<R>(&mut self, b: &Body, parse: impl FnOnce(&mut Self) -> R) -> R {
        let saved = (
            self.p,
            self.cp,
            self.ce,
            self.tok,
            self.peeked,
            self.sp,
            self.pack,
            self.mac_limit,
            self.hide0,
            self.hide_n,
        );
        let saved2 = (
            self.sbase,
            self.stop,
            self.collecting,
            self.file,
            self.dir,
            self.guard,
            self.line_delta,
            self.once.len,
            self.depth,
            self.f,
            self.init_depth,
        );
        let nested = self.ctxs.len != 0 || self.conds.len != 0 || self.frames.len != 0;
        let mut stacks = None;
        if nested {
            for c in self.ctxs.all() {
                self.macros[c.mac].busy = false;
            }
            stacks = Some((
                std::mem::replace(&mut self.ctxs, UVec::new(8)),
                std::mem::replace(&mut self.conds, UVec::new(8)),
                std::mem::replace(&mut self.frames, UVec::new(4)),
            ));
        }
        (
            self.p,
            self.cp,
            self.ce,
            self.sp,
            self.pack,
            self.mac_limit,
            self.hide0,
            self.hide_n,
        ) = (
            b.p,
            std::ptr::null(),
            std::ptr::null(),
            0,
            b.pack,
            b.macros,
            b.syms,
            self.syms.n() - b.syms,
        );
        (
            self.sbase,
            self.collecting,
            self.file,
            self.dir,
            self.guard,
            self.line_delta,
            self.once.len,
            self.depth,
        ) = (
            self.stop,
            0,
            b.file,
            b.dir,
            0,
            b.line_delta,
            b.once as usize,
            0,
        );
        let (batch, stop) = (
            self.batch,
            std::mem::replace(&mut self.idents[self.id_brace].fl, DONE),
        );
        self.batch = unsafe { batch.add(BATCH + 8) };
        if self.batch.wrapping_add(BATCH + 8) > crate::program::workspace().end_of_batches() {
            self.err("nesting is too deep");
        }
        self.tok.k = LC;
        if b.ntoks != 0 {
            let t = unsafe { self.captured.ptr.add(b.toks as usize) };
            self.push_ctx(t, unsafe { t.add(b.ntoks as usize) }, 0);
        }
        let named = std::mem::replace(&mut self.named_base, self.named.n());
        let counter = std::mem::replace(&mut self.counter, b.counter);
        let r = parse(self);
        self.counter = counter;
        self.named.truncate(self.named_base);
        self.named_base = named;
        self.drop_ctxs();
        (self.batch, self.idents[self.id_brace].fl) = (batch, stop);
        self.conds.len = 0;
        if let Some((a, b, c)) = stacks {
            (self.ctxs, self.conds, self.frames) = (a, b, c);
            for c in self.ctxs.all() {
                self.macros[c.mac].busy = c.mac != 0;
            }
        }
        (
            self.p,
            self.cp,
            self.ce,
            self.tok,
            self.peeked,
            self.sp,
            self.pack,
            self.mac_limit,
            self.hide0,
            self.hide_n,
        ) = saved;
        (
            self.sbase,
            self.stop,
            self.collecting,
            self.file,
            self.dir,
            self.guard,
            self.line_delta,
            self.once.len,
            self.depth,
            self.f,
            self.init_depth,
        ) = saved2;
        r
    }
    pub(crate) fn compile_late(&mut self, body: u32) {
        let b = G().bodies[body];
        self.read_late(&b, |s| {
            s.begin_toplevel();
            s.compile(b.sym, b.ty, body);
        });
    }
    pub(crate) fn translation_unit(&mut self) {
        self.next();
        while self.tok.k != EOF {
            self.external_declaration();
        }
        self.finish_tentative();
    }
}
