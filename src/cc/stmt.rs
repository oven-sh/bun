use crate::abi::*;
use crate::builtin::LIBC0;
use crate::decl::*;
use crate::expr::*;
use crate::inline::{B_COLD, B_HAS_WAITED, B_INLINE, B_REFUSED, B_WAITS};
use crate::ir::*;
use crate::lex::*;
use crate::link::*;
use crate::pack::Pack;
use crate::pp::{At, S_EXCEPT, S_FINALLY, S_LEAVE, S_TRY};
use crate::program::{Global, Variables};
use crate::target::Arch;
use crate::types::*;
use crate::util::*;
use crate::*;
use bun_sort::SortByNumber;
use std::collections::BTreeSet;

#[derive(Copy, Clone, Default)]
pub(crate) struct FnState {
    pub(crate) weight: u32,
    pub(crate) scope: u32,
    pub(crate) expr_scope: u32,
    pub(crate) expr_marker: u32,
    pub(crate) expr_calls: bool,
    pub(crate) template: bool,
    pub(crate) is_always_inlined: bool,
    /// Those of the caller that an inlined function takes over.
    pub(crate) features_of_caller: features::Features,
    pub(crate) passes_vectors_its_own_way: bool,
    pub(crate) is_in_body: bool,
    pub(crate) at_statement: bool,
    /// How often `note_action` has been called.
    pub(crate) acts: u32,
    pub(crate) value_of_call: sequence::ValueOfCall,
    pub(crate) goal: sequence::Goal,
    /// Of a template: as a callee has left it.
    pub(crate) hands_on_narrow_result: bool,
    pub(crate) wants_constant: bool,
    /// See `DECLARES`.
    pub(crate) has_unset_variables: bool,
    pub(crate) has_asm: bool,
    pub(crate) has_fence: bool,
    /// Which only the baseline inlines.
    pub(crate) calls_asm: bool,
    pub(crate) has_lasting_scopes: bool,
    pub(crate) scopes_ahead_of_switch: u32,
    pub(crate) last_call: LastCall,
    pub(crate) flags: u32,
    /// Of the processor.
    pub(crate) features: features::Features,
    pub(crate) nlabels: u32,
    /// Of labels, in static objects.
    pub(crate) pointers_to_tables: u32,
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
    pub(crate) switch_depth: u32,
    pub(crate) is_as_on_windows: bool,
    /// In bytes, for the arguments or the result at hand.
    pub(crate) widest_register_in_calls: u8,
    pub(crate) gprs: u32,
    pub(crate) fprs: u32,
    pub(crate) stack: u32,
    pub(crate) save_area: u32,
    pub(crate) bytes_of_objects: i64,
    pub(crate) body: u32,
    pub(crate) last_static: u32,
    pub(crate) short: u32,
    pub(crate) choice: [u32; 3], // the variable that the last `?:` sets, where it does so first, and where it ends
    pub(crate) leave: u32,
    pub(crate) leave_depth: u32,
    /// The variables for `GetExceptionInformation`, `GetExceptionCode` and `AbnormalTermination`.
    pub(crate) of_exception: [u32; 3],
    pub(crate) loops: u32,
    pub(crate) nested: u32,
    /// In the test or the step of a loop.
    pub(crate) goes_behind_body: bool,
    /// How often what is no constant expression may have come to a constant, as by inlining.
    pub(crate) folds: u32,
}
#[derive(Copy, Clone, Default)]
pub(crate) struct LastCall {
    /// Zero unless it is made the way in which the function has been called.
    pub(crate) node: u32,
    pub(crate) aligns_stack: bool,
    /// The `k`, the `n` and the `aux` of the expression.
    pub(crate) result: [u32; 3],
    pub(crate) ty: Ty,
    /// The number of statements.
    pub(crate) end: u32,
    pub(crate) lends_copies: bool,
}
/// Unsigned numbers of 128 bits have been moved to where they keep their order.
#[derive(Copy, Clone)]
pub(crate) struct Case {
    lo: i128,
    hi: i128,
    label: u32,
}
const JUMPS_TO_ARRAY: &str = "jump into the scope of an array of variable length";
/// Of an `S_NOP`, which is one again if the jump behind it is taken back.
const WAS_LABEL: u8 = u8::MAX;
#[derive(Copy, Clone)]
pub(crate) struct Mark {
    stmts: u32,
    scope: u32,
    expr_scope: u32,
    expr_marker: u32,
    pub(crate) folds: u32,
    acts: u32,
    value_of_call: sequence::ValueOfCall,
    changes_by_asm: u32,
    vars: u32,
    bytes_of_objects: i64,
}
#[derive(Copy, Clone)]
pub(crate) struct Label {
    ident: u32,
    prev: u32,
    label: u32,
    depth: u32, // of `unwind` where it is defined
    /// The `newest_array` there. Until then, the number of variables at the first jump to it.
    array: u32,
    /// The one there. Until then, the number of scopes at the first jump to it.
    scope: u32,
}
/// What leaving a block has to do: restore the stack pointer or call a function.
#[derive(Copy, Clone, Default)]
pub(crate) struct Unwind {
    func: u32,
    what: u32,
    /// Of both, if there is more to the call than to pass an address.
    types: Option<[Ty; 2]>,
    /// That `cleanup` has given.
    name: u32,
}
#[derive(Copy, Clone)]
pub(crate) struct Body {
    pub(crate) tu: u32,
    pub(crate) sym: u32,
    pub(crate) ty: Ty,
    pub(crate) p: usize,
    pub(crate) toks: u32,
    pub(crate) ntoks: u32,
    pub(crate) file: u32,
    pub(crate) dir: i32,
    pub(crate) level: u32,
    pub(crate) macros: u32,
    pub(crate) syms: u32,
    pub(crate) once: u32,
    pub(crate) presumed: pp::Presumed,
    pub(crate) pack: u8,
    pub(crate) pack_pushed: u32,
    pub(crate) state: u8,
    pub(crate) pack_of_arguments: Pack,
    /// It never becomes the definition of its name.
    pub(crate) is_only_for_calls: bool,
    /// Macros have been replaced in all of it.
    pub(crate) was_expanded: bool,
    pub(crate) bytes: u32,
    /// For the baseline, and for the optimizing code generator.
    pub(crate) templates: [u32; 2],
    pub(crate) statics: u32,
    /// Of a copy: the one that has the static objects.
    pub(crate) original: u32,
    pub(crate) sections: [Section; 2],
    /// Its number in `heads`, from 1 on.
    pub(crate) head: u32,
    /// Of an inline definition: the copy that its unit calls, for another may define the name differently.
    pub(crate) for_calls: u32,
    pub(crate) counter: u32,
    pub(crate) size: u32,
    pub(crate) homes: [u32; 2],
    #[cfg(debug_assertions)]
    pub(crate) hash_of_variables: u32,
    pub(crate) labels: [u32; 2],
    pub(crate) exit: u32,
    pub(crate) flags: u32,
}
/// What the lengths of arrays among the parameters have left for the body.
pub(crate) struct Head {
    ir: Ir,
    f: FnState,
    named: Vec<u32>,
}
impl Body {
    pub(crate) const NONE: Body = Body {
        tu: 0,
        sym: 0,
        ty: 0,
        p: 0,
        toks: 0,
        ntoks: 0,
        file: 0,
        dir: 0,
        level: 0,
        macros: 0,
        syms: 0,
        once: 0,
        was_expanded: true,
        presumed: pp::Presumed {
            lines_more: 0,
            name: 0,
        },
        pack: 0,
        pack_pushed: 0,
        state: 0,
        pack_of_arguments: Pack::Unknown,
        is_only_for_calls: false,
        bytes: 0,
        templates: [0; 2],
        statics: 0,
        original: 0,
        sections: [Section::Other; 2],
        head: 0,
        for_calls: 0,
        counter: 0,
        size: 0,
        homes: [0; 2],
        #[cfg(debug_assertions)]
        hash_of_variables: 0,
        labels: [0; 2],
        exit: 0,
        flags: 0,
    };
}
impl Body {
    pub(crate) fn unread(self) -> Body {
        Body {
            state: self.state & (B_INLINE | B_COLD),
            templates: [0; 2],
            size: 0,
            homes: [0; 2],
            labels: [0; 2],
            exit: 0,
            flags: 0,
            ..self
        }
    }
}
/// What has been interrupted in order to read a body.
pub(crate) struct Reading {
    places: (usize, usize, usize),
    tokens: (u32, u32, u32, u32, u32, Tok),
    limits: (u32, u32, u32, [u32; 2]),
    file: (u32, i32, u32, pp::Presumed),
    levels_left: u32,
    pragmas: (u32, Vec<[u32; 2]>, [Section; 2], Vec<(usize, u32, Section)>),
    is_type_of_member: bool,
    qualifiers_in_brackets: u32,
    choices: Vec<u32>,
    was_expanded: bool,
    counts: (u32, u32, u32, u32, u32, u32, u16),
    bytes: (u8, u8, u8),
    f: FnState,
    stacks: Option<(UVec<pp::Ctx>, UVec<u8>, UVec<pp::Frame>)>,
}
impl Reading {
    pub(crate) fn keep_state_of_function(&mut self, f: &FnState) {
        self.f = *f;
    }
}
const WEIGHT: u32 = 16;
const MOST_LEVELS_OF_OPERANDS: u32 = if cfg!(debug_assertions) { 2000 } else { 20_000 };

impl Tu {
    #[inline(always)]
    pub(crate) fn mark(&self) -> Mark {
        Mark {
            stmts: self.ir.stmts.n(),
            scope: self.f.scope,
            expr_scope: self.f.expr_scope,
            expr_marker: self.f.expr_marker,
            folds: self.f.folds,
            acts: self.f.acts,
            value_of_call: self.f.value_of_call,
            changes_by_asm: self.asm.changes(),
            vars: self.ir.vars.n(),
            bytes_of_objects: self.f.bytes_of_objects,
        }
    }
    /// Behind what is not evaluated, however the function is read.
    pub(crate) fn rewind(&mut self, m: Mark) {
        self.drop_code_since(m);
        self.f.bytes_of_objects = m.bytes_of_objects;
        let unused = self.ir.vars.all_mut()[m.vars as usize..].iter_mut();
        unused.filter(|it| it.mt == AGG).for_each(|it| it.size = 0);
    }
    #[inline(always)]
    pub(crate) fn drop_code_since(&mut self, m: Mark) {
        self.truncate_statements(m.stmts);
        (self.f.scope, self.f.expr_scope, self.f.expr_marker) =
            (m.scope, m.expr_scope, m.expr_marker);
        (self.f.folds, self.f.acts, self.f.value_of_call) = (m.folds, m.acts, m.value_of_call);
        self.asm.take_back(m.changes_by_asm);
    }
    pub(crate) fn has_effects_since(&self, m: Mark) -> bool {
        let mut since = self.ir.stmts.slice(m.stmts, self.ir.stmts.n()).iter();
        since.any(|it| !matches!(it.op, S_NOP | S_SCOPE | S_LABEL))
    }
    fn truncate_statements(&mut self, n: u32) {
        self.ir.stmts.truncate(n);
        self.restore_label_ahead_of(n);
    }
    /// The jump that has followed it no longer does.
    pub(crate) fn restore_label_ahead_of(&mut self, at: u32) {
        let mut ahead = self.ir.stmts.slice_mut(0, at).iter_mut();
        if let Some(last) = ahead.rfind(|it| it.op != S_SCOPE)
            && (last.op, last.x) == (S_NOP, WAS_LABEL)
        {
            (last.op, last.x) = (S_LABEL, 0);
            let label = last.a;
            self.ir.alias[label] = 0;
        }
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
        if let Some(last) = self.ir.last_but_for_scopes()
            && (last.op, last.x) == (S_LABEL, 0)
        {
            (last.op, last.x) = (S_NOP, WAS_LABEL);
            let label = last.a;
            self.ir.alias[label] = l;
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
    pub(crate) fn is_outside_of_code(&self) -> bool {
        self.depth == 0 || self.in_static != 0
    }
    fn note_loop(&mut self, always_repeats: bool) {
        let may_not_end = always_repeats || self.g.options.loops_may_not_end();
        self.f.flags |= FN_LOOPS | (may_not_end as u32 * FN_MAY_NOT_END);
    }
    pub(crate) fn open_scope(&mut self, calls: bool) -> u32 {
        self.f.scope = self.ir.scopes.add(Scope::new(self.f.scope, calls));
        self.stmt(S_SCOPE, 0, self.f.scope, 0)
    }
    pub(crate) fn close_scope(&mut self) {
        let s = self.ir.scopes[self.f.scope];
        self.ir.scopes[s.parent].calls |= s.calls;
        self.f.scope = s.parent;
        self.stmt(S_SCOPE, 0, s.parent, 0);
    }
    /// To `to` and the scopes around it, from `first` on.
    fn note_way_in(&mut self, mut to: u32, first: u32) {
        while to >= first {
            self.ir.scopes[to].lasts |= AS_FUNCTION;
            self.f.has_lasting_scopes = true;
            to = self.ir.scopes[to].parent;
        }
    }
    #[cold]
    fn move_variables_that_last(&mut self, outermost: u32) {
        let mut room = MOST_BYTES_KEPT_BY_FUNCTION;
        for it in self.ir.vars.all_mut() {
            loop {
                let Scope { lasts, parent, .. } = self.ir.scopes[it.scope];
                it.scope = match lasts {
                    AS_FUNCTION.. if it.takes_from(&mut room) => outermost,
                    _ if lasts & AS_PARENT != 0 => parent,
                    _ => break,
                };
            }
        }
        (self.ir.scopes.all_mut().iter_mut()).for_each(|it| it.lasts = 0);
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
    pub(crate) fn begin_body(&mut self, b: &Body) {
        self.begin_toplevel();
        if let Some(head) = self.g.heads.get((b.head as usize).wrapping_sub(1)) {
            self.ir.clone_from(&head.ir);
            self.named.extend(&head.named);
            self.f = FnState {
                label_base: self.f.label_base,
                unwind_base: self.f.unwind_base,
                param_base: self.f.param_base,
                ..head.f
            };
        }
    }
    fn keep_head(&mut self) -> u32 {
        if self.ir.vars.n() == 1 {
            return 0;
        }
        self.g.heads.push(Head {
            ir: self.ir.clone(),
            f: self.f,
            named: self.named.slice(self.named_base, self.named.n()).to_vec(),
        });
        self.g.heads.len() as u32
    }
    fn begin_function(&mut self) {
        self.f = FnState::default();
        self.f.weight = WEIGHT;
        self.f.label_base = self.labels.n();
        self.f.unwind_base = self.unwind.n();
        self.f.param_base = self.param_stack.n();
        self.f.scope = self.ir.scopes.add(Scope::new(0, false));
    }
    fn check_number_of_labels(&mut self) -> Res {
        if self.labels.n() >= u16::MAX as u32 {
            return self.err("too many labels in one function");
        }
        Ok(())
    }
    fn label_entry(&mut self, id: u32) -> Res<u32> {
        let e = self.idents[id].label as u32;
        if e > self.f.label_base {
            return Ok(e - 1);
        }
        let label = self.label();
        self.check_number_of_labels()?;
        self.idents[id].label = self.labels.n() as u16 + 1;
        Ok(self.labels.add(Label {
            ident: id,
            prev: e,
            label,
            depth: u32::MAX,
            array: u32::MAX,
            scope: u32::MAX,
        }))
    }
    #[cold]
    pub(crate) fn user_label(&mut self, id: u32) -> Res<u32> {
        let e = self.label_entry(id)?;
        self.ir.back[self.labels[e].label] |= HAS_ADDRESS;
        Ok(self.labels[e].label)
    }
    fn unwind_to(&mut self, depth: u32) -> Res {
        self.unwind_between(depth, self.unwind.n())
    }
    #[cold]
    extern "C" fn call_like_any(&mut self, function: Ex, argument: Ex) -> Res {
        let is_in_expression = self.f.expr_scope != 0;
        let result = self.evaluate(b"f(a);", &[], &[(b"f", function), (b"a", argument)])?;
        self.discard(result)?;
        if !is_in_expression {
            self.end_expr();
        }
        Ok(())
    }
    fn unwind_between(&mut self, depth: u32, from: u32) -> Res {
        self.check_sizes()?;
        for i in (depth..from).rev() {
            let u = self.unwind[i];
            if let Some([function, argument]) = u.types {
                self.call_like_any(rvx(u.func, function), rvx(u.what, argument))?;
                continue;
            }
            let n = if u.func == 0 {
                self.restore_stack_pointer(u.what)
            } else {
                let base = self.args.n();
                self.args.push(u.what);
                self.args.push(A_GPR);
                if self.nd(u.func).op == LABELADDR {
                    self.pass_frame(FRAME_FOR_HANDLER);
                }
                self.emit_call(u.func, base, 0, VOID, 0, 0, 0, 0)
            };
            self.eval(n);
        }
        Ok(())
    }
    /// As the second argument.
    #[cold]
    pub(crate) fn pass_frame(&mut self, how: u8) {
        let frame = self.mk(FRAMEADDR, I64, 0x10, how, 0, 0, 0);
        self.args.extend(&[frame, A_GPR | 1]);
    }
    pub(crate) fn variable_with_stack_pointer(&mut self) -> u32 {
        let v = self.new_var(I64, 8, 8);
        let n = self.mk(SPSAVE, I64, F_SIDE | 0x10, 0, 0, 0, 0);
        let n = self.set_var(v, n);
        self.eval(n);
        v
    }
    pub(crate) fn restore_stack_pointer(&mut self, v: u32) -> u32 {
        let v = self.var_node(v);
        self.mk(SPRESTORE, VOID, F_SIDE | 0x10, 0, v, 0, 0)
    }
    #[cold]
    pub(crate) fn save_stack(&mut self) {
        self.f.flags |= FN_VLA;
        let what = self.variable_with_stack_pointer();
        self.unwind.push(Unwind {
            what,
            ..Unwind::default()
        });
    }
    /// The variable with the stack pointer ahead of the last array of variable length in scope.
    fn newest_array(&self, from: u32) -> u32 {
        let mut all = self.unwind.slice(from, self.unwind.n()).iter();
        all.rfind(|it| it.func == 0).map_or(0, |it| it.what)
    }
    /// What outlives the arrays of variable length that lie above it.
    pub(crate) fn alloca_until_return(&mut self, size: u32) -> u32 {
        let mut address = self.alloca(size);
        for i in self.f.unwind_base..self.unwind.n() {
            if self.unwind[i].func == 0 {
                address = self.stash(address);
                let n = self.mk(SPSAVE, I64, F_SIDE | 0x10, 0, 0, 0, 0);
                let n = self.set_var(self.unwind[i].what, n);
                self.eval(n);
            }
        }
        address
    }
    #[cold]
    pub(crate) extern "C" fn add_cleanup(&mut self, name: u32, l: Ex) -> Res {
        let (s, address) = (self.lookup(name), self.address_of(l)?);
        let (d, what, mut types) = (self.syms[s], address.n, None);
        let func = if d.kind == SY_GLOBAL && self.kind(d.ty) == KFUNC {
            let (g, t) = (self.gsym_of(s), *self.t(d.ty));
            if t.fl != 0 || self.t(t.base).mt == F80 || self.may_come_back_in_memory(t.base) {
                types = Some([self.ptr_to(d.ty), address.ty]);
            }
            self.gaddr(g, 0)
        } else if self.name(name).starts_with(b"__builtin_")
            && let Some(function) = self.library_function(name)
        {
            function.n
        } else {
            return self.err("cleanup takes a function");
        };
        if d.fl & SF_INLINE_ONLY != 0 {
            self.offer_inline_definition(func, d.body, true);
        }
        self.unwind.push(Unwind {
            func,
            what,
            types,
            name,
        });
        Ok(())
    }
    pub(crate) fn cleanup_of(&self, variable: u32) -> Option<u32> {
        let is_it = |it: &&Unwind| {
            it.name != 0 && (self.nd(it.what).op, self.nd(it.what).a) == (LADDR, variable)
        };
        let of_function = self.unwind.slice(self.f.unwind_base, self.unwind.n());
        of_function.iter().find(is_it).map(|it| it.name)
    }
    /// A jump to a label that is yet to come passes through what the blocks that it leaves have to do.
    #[cold]
    fn leave_block(&mut self, depth: u32) -> Res {
        self.unwind_to(depth)?;
        let mut leaving = Vec::new();
        for i in 0..self.gotos.n() {
            let [entry, from, at] = self.gotos[i];
            if at <= depth || at > self.unwind.n() || from == 0 {
            } else if self.labels[entry].depth != u32::MAX {
                self.ir.alias[from] = self.labels[entry].label;
                self.gotos[i][1] = 0;
            } else {
                leaving.push([entry, !at, i]);
            }
        }
        leaving.sort_by_number(|it| (it[0] as u64) << 32 | it[1] as u64);
        let skip = if leaving.is_empty() { 0 } else { self.label() };
        if skip != 0 {
            self.jmp(skip);
        }
        // Those with the same goal share what is left to do.
        for same in leaving.chunk_by(|a, b| a[0] == b[0]) {
            let until = same[1..].iter().map(|it| !it[1]).chain([depth]);
            for (&[_, at, i], until) in same.iter().zip(until) {
                let from = core::mem::take(&mut self.gotos[i][1]);
                self.place(from);
                self.unwind_between(until, !at)?;
            }
            let [entry, _, i] = same[0];
            if depth > self.f.unwind_base {
                let to = self.label();
                self.jmp(to);
                self.gotos[i] = [entry, to, depth];
            } else {
                self.jmp(self.labels[entry].label);
            }
        }
        self.place(skip);
        self.unwind.truncate(depth);
        for &e in self.labels_behind_cleanups.iter().rev() {
            if e < self.f.label_base || self.labels[e].depth <= depth {
                break;
            }
            self.labels[e].depth = depth;
        }
        Ok(())
    }

    /// The items of a block, up to its `}`. With `value` the last expression is kept.
    fn block(&mut self, value: bool) -> Res<Option<Ex>> {
        let (syms, nlabels, unwind) = (self.syms.n(), self.f.nlabels, self.unwind.n());
        let outer = self.f.scope;
        let (mut scoped, mut local_labels) = (false, u32::MAX);
        let mut last = None;
        self.enter_scope()?;
        self.next()?;
        while self.tok.k() != RC {
            let k = self.tok.k();
            if k == EOF {
                self.expect(RC)?;
            } else if k == K_EXTENSION {
                self.next()?;
            } else if (k == LB && self.peek()?.k() == LB)
                || (self.starts_type(self.tok) && !(k == IDENT && self.peek()?.k() == COLON))
            {
                if !scoped {
                    self.open_scope(false);
                    scoped = true;
                    if nlabels != self.f.nlabels {
                        self.ir.scopes[self.f.scope].lasts = AS_PARENT;
                        self.f.has_lasting_scopes = true;
                    }
                }
                if k == LB && value {
                    let at = self.attributes_of_statement()?;
                    if at.fl & A_MUSTTAIL != 0 || self.begins_declaration()? {
                        self.item_with(&at)?;
                    }
                } else if k == LB || k == K_ATTRIBUTE {
                    self.labelled()?;
                } else {
                    self.local_declaration(&Attr::default())?;
                }
            } else if k == K_LABEL {
                local_labels = local_labels.min(self.labels.n());
                while self.tok.k() != SEMI {
                    self.next()?;
                    let label = self.label();
                    let id = self.identifier()?;
                    self.check_number_of_labels()?;
                    let prev =
                        std::mem::replace(&mut self.idents[id].label, self.labels.n() as u16 + 1)
                            as u32;
                    self.labels.push(Label {
                        ident: id,
                        prev,
                        label,
                        depth: u32::MAX,
                        array: u32::MAX,
                        scope: u32::MAX,
                    });
                    self.local_labels.push(self.labels.n() - 1);
                    self.next()?;
                }
                self.next()?;
            } else if k == K_ASM {
                self.asm_statements(usize::MAX)?;
            } else if value && k == IDENT && self.peek()?.k() == COLON {
                self.define_label()?;
                while self.tok.k() == K_ATTRIBUTE {
                    let at = self.attributes_of_statement()?;
                    if at.fl & A_MUSTTAIL != 0 {
                        self.statement_with(&at)?;
                    }
                }
            } else if value
                && (k < K_IF || k > K_RETURN)
                && k != LC
                && k != SEMI
                && k != K_STATIC_ASSERT
                && !self.is_keyword_of_microsoft(S_TRY)
                && !self.is_keyword_of_microsoft(S_LEAVE)
            {
                let e = self.expr()?;
                self.expect(SEMI)?;
                while self.eat(SEMI)? {}
                if self.tok.k() == RC {
                    last = Some(self.keep(e, outer)?);
                } else {
                    self.discard(e)?;
                }
                self.end_expr();
            } else {
                self.statement()?;
            }
        }
        if self.unwind.n() != unwind {
            self.leave_block(unwind)?;
        }
        while !self.local_labels.is_empty() && *self.local_labels.last() >= local_labels {
            let l = self.labels[self.local_labels.pop()];
            self.idents[l.ident].label = l.prev as u16;
        }
        if scoped {
            self.close_scope();
        }
        self.depth -= 1;
        self.pop_syms(syms);
        Ok(last)
    }
    /// The value of an expression in a variable of an outer scope.
    extern "C" fn keep(&mut self, e: Ex, scope: u32) -> Res<Ex> {
        let e = self.rv(e)?;
        let t = *self.t(e.ty);
        if t.mt == VOID {
            self.discard(e)?;
            return Ok(rvx(0, T_VOID));
        }
        let var = |s: &mut Self, mt: u8, size: u32, align: u32| {
            let v = s.new_var(mt, size, align);
            s.ir.vars[v].scope = scope;
            v
        };
        if e.k == E_PAIR {
            let [n, aux] = [e.n, e.aux].map(|part| {
                let vt = self.nd(part).ty;
                let size = MT_SIZE[vt as usize] as u32;
                let v = var(self, vt, size, size);
                let s = self.set_var(v, part);
                self.eval(s);
                self.var_node(v)
            });
            return Ok(Ex { n, aux, ..e });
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
            return Ok(Ex {
                fl: X_TEMP | X_MADE_HERE,
                ..memx(a, e.ty & !3)
            });
        }
        if self.is_const(e.n) {
            return Ok(e);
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
        Ok(Ex {
            n: self.var_node(v),
            ..e
        })
    }
    #[cold]
    pub(crate) extern "C" fn stmt_expr(&mut self) -> Res<Ex> {
        if !self.f.is_in_body && self.builtins_being_read == 0 {
            return self.err("statements outside of a function");
        }
        self.expr_scope();
        if self.builtins_being_read == 0 {
            self.note_action();
        }
        let (scope, marker, calls) = (self.f.expr_scope, self.f.expr_marker, self.f.expr_calls);
        (self.f.expr_scope, self.f.short) = (0, 0);
        self.f.expr_calls = false;
        self.f.nested += 1;
        let (vars, goal) = (self.ir.vars.n(), core::mem::take(&mut self.f.goal));
        let e = self.block(true)?;
        (self.f.goal, self.f.value_of_call) = (goal, Default::default());
        let mut ty = e.map_or(T_VOID, |it| it.ty);
        while let t @ Type {
            kind: KPTR | KARRAY | KVLA | KFUNC,
            ..
        } = *self.t(ty)
        {
            if t.kind == KVLA && t.first >= vars {
                self.ir.vars[t.first].scope = self.ir.scopes[scope].parent;
            }
            ty = t.base;
        }
        self.f.nested -= 1;
        self.f.short = 0;
        (self.f.expr_scope, self.f.expr_marker, self.f.expr_calls) = (scope, marker, calls);
        self.next()?;
        self.expect(RP)?;
        Ok(e.unwrap_or_else(|| rvx(0, T_VOID)))
    }
    fn condition(&mut self, want: bool, to: u32) -> Res<Option<bool>> {
        let e = self.expr()?;
        let known = if e.k == E_RV && self.is_const(e.n) {
            Some(self.nd(e.n).imm() != 0)
        } else {
            None
        };
        // The other way out of the condition lies behind the end of its scope.
        self.jump_if(e, want, to)?;
        self.end_expr();
        Ok(known)
    }
    fn hold_from(&mut self, at: u32) -> u32 {
        let base = self.held.n();
        self.held.extend(self.ir.stmts.slice(at, self.ir.stmts.n()));
        self.truncate_statements(at);
        base
    }
    fn release_from(&mut self, base: u32) {
        self.ir.stmts.extend(self.held.slice(base, self.held.n()));
        self.held.truncate(base);
    }
    #[inline(always)]
    fn in_scope(&mut self, read: fn(&mut Self) -> Res) -> Res {
        if self.g.options.is_c90() && self.tok.k() != K_FOR {
            return read(self);
        }
        let syms = self.syms.n();
        self.enter_scope()?;
        read(self)?;
        self.depth -= 1;
        self.pop_syms(syms);
        Ok(())
    }
    fn loop_body(&mut self, brk: u32, cont: u32) -> Res {
        let f = self.f;
        (self.f.brk, self.f.cont, self.f.brk_depth, self.f.cont_depth) =
            (brk, cont, self.unwind.n(), self.unwind.n());
        self.in_scope(Self::statement)?;
        (self.f.brk, self.f.cont, self.f.brk_depth, self.f.cont_depth) =
            (f.brk, f.cont, f.brk_depth, f.cont_depth);
        Ok(())
    }
    /// Loops are numbered, for the function may be entered there.
    fn loop_head(&mut self, top: u32, entry: u32) -> u32 {
        self.f.loops += 1;
        let s = self.stmt(S_LABEL, 1, top, entry);
        self.ir.stmts[s].c = if self.f.nested == 0 { self.f.loops } else { 0 };
        s
    }
    pub(crate) fn head_of_loop_in_expression(&mut self, top: u32) {
        self.stmt(S_LABEL, 1, top, 0);
        self.f.flags |= FN_LOOPS;
    }
    /// The test of a loop goes behind its body.
    fn tested_loop(&mut self, is_for: bool) -> Res {
        let (top, cont, end) = (self.label(), self.label(), self.label());
        let weight = self.f.weight;
        self.f.weight = (weight * 8).min(60000);
        let (at, mut may_hold) = (self.ir.stmts.n(), true);
        let outer = core::mem::replace(&mut self.f.goes_behind_body, true);
        if is_for && self.tok.k() == SEMI {
            self.jmp(top);
        } else {
            may_hold = self.condition(true, top)? != Some(false);
        }
        let test = self.hold_from(at);
        let mut step = self.held.n();
        if is_for {
            self.expect(SEMI)?;
            if self.tok.k() != RP {
                let e = self.expr()?;
                self.discard(e)?;
                self.end_expr();
                step = self.hold_from(at);
            }
        }
        self.expect(RP)?;
        self.f.goes_behind_body = outer;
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
            // All ways into the loop lead through this jump.
            self.stmt(S_JMP, 0, 0, entry);
        }
        self.loop_head(top, may_hold as u32 * entry);
        self.note_loop(only.op == S_JMP);
        let nlabels = self.f.nlabels;
        self.loop_body(end, cont)?;
        self.ir.back[top] = (nlabels != self.f.nlabels) as u8;
        self.place(cont);
        self.release_from(step);
        self.place(entry);
        self.release_from(test);
        self.place(end);
        self.f.weight = weight;
        Ok(())
    }
    fn switch(&mut self) -> Res {
        self.next()?;
        self.expect(LP)?;
        let e = self.expr()?;
        let e = self.promote(e)?;
        if self.kind(e.ty) > KU128 {
            return self.err_about("integer required, not", e.ty);
        }
        self.expect(RP)?;
        let (mut halves, mut slot) = ([0; 2], 0);
        if e.k == E_PAIR {
            halves = [e.n, e.aux].map(|half| {
                let v = self.block_var(I64, 8, 8);
                let n = self.set_var(v, half);
                self.eval(n);
                v
            });
        } else {
            slot = self.stmt(S_SWITCH, self.is_unsigned(e.ty) as u8, e.n, 0);
        }
        self.end_expr();
        let body = self.ir.stmts.n();
        let f = self.f;
        let (base, end) = (self.cases.n(), self.label());
        (
            self.f.brk,
            self.f.brk_depth,
            self.f.default,
            self.f.switch_ty,
        ) = (end, self.unwind.n(), 0, e.ty);
        (self.f.switch_depth, self.f.scopes_ahead_of_switch) =
            (self.unwind.n(), self.ir.scopes.n());
        self.f.weight = (f.weight / 2).max(1);
        self.in_scope(Self::statement)?;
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
        (self.f.switch_depth, self.f.scopes_ahead_of_switch) =
            (f.switch_depth, f.scopes_ahead_of_switch);
        // The labels of the cases are out of reach for jumps from elsewhere.
        self.f.nlabels -= self.cases.n() - base + (default != end) as u32;
        let cases = self.cases.slice_mut(base, self.cases.n());
        cases.sort_by_number(|it| it.lo as u128 ^ 1 << 127);
        if cases.array_windows().any(|[a, b]| a.hi >= b.lo) {
            return self.err("duplicate case value");
        }
        if e.k == E_PAIR {
            let held = self.hold_from(body);
            self.try_cases_in_turn(halves, e.ty, base)?;
            self.jmp(default);
            self.release_from(held);
            self.f.choice = [0; 3];
        } else if let d @ Node { op: CONST, .. } = self.ir.nodes[e.n] {
            let bits = u64::MAX >> ((d.ty == I32) as u32 * 32);
            let is_hit = |it: &&Case| {
                (d.imm() as u64).wrapping_sub(it.lo as u64) & bits <= (it.hi - it.lo) as u64
            };
            let s = &mut self.ir.stmts[slot];
            (s.op, s.x, s.a) = (S_JMP, 0, 0);
            s.b = cases.iter().find(is_hit).map_or(default, |it| it.label);
        } else {
            let at = self.ir.extra.add(cases.len() as u32);
            for &Case { lo, hi, label } in cases.iter() {
                let words = [lo, lo >> 32, hi, hi >> 32].map(|it| it as u32);
                self.ir.extra.extend(&words);
                self.ir.extra.push(label);
            }
            (self.ir.stmts[slot].b, self.ir.stmts[slot].c) = (at, default);
        }
        self.cases.truncate(base);
        self.place(end);
        Ok(())
    }
    /// For a number of 128 bits, whose halves are in the variables.
    #[cold]
    fn try_cases_in_turn(&mut self, halves: [u32; 2], ty: Ty, base: u32) -> Res {
        let moved = if self.is_unsigned(ty) { i128::MIN } else { 0 };
        for i in base..self.cases.n() {
            let (Case { lo, hi, label }, next) = (self.cases[i], self.label());
            for (k, bound, to) in [(LT, lo ^ moved, next), (LE, hi ^ moved, label)] {
                let [low, high] = halves.map(|it| self.var_node(it));
                let [x, y] = [bound, bound >> 64].map(|it| self.iconst(I64, it as i64));
                let holds = self.wide_binop(k, pair(low, high, ty), pair(x, y, ty), ty)?;
                self.jump_if(holds, true, to)?;
                self.end_expr();
            }
            self.place(next);
        }
        Ok(())
    }
    /// As `Case` has it.
    fn case_value(&mut self) -> Res<i128> {
        let v = self.const_with_sign()?;
        let t = self.t(self.f.switch_ty);
        Ok(match (t.size, t.fl & TF_UNSIGNED != 0) {
            (4, false) => v as i32 as i128,
            (4, true) => v as u32 as i128,
            (8, false) => v as i64 as i128,
            (8, true) => v as u64 as i128,
            (_, false) => v,
            (_, true) => v ^ i128::MIN,
        })
    }
    fn returns_address_of_result(&self) -> bool {
        !self.f.template && self.g.options.target.arch == Arch::X64
    }
    fn result_by_default(&mut self) -> u32 {
        if self.f.flags & FN_ENTRY_POINT != 0 {
            self.iconst(I32, 0)
        } else if self.f.ret_ptr != 0 && self.returns_address_of_result() {
            self.var_node(self.f.ret_ptr)
        } else {
            0
        }
    }
    fn return_statement(&mut self, must_leave: bool) -> Res {
        self.next()?;
        let (ret, convention) = (self.f.ret, self.convention_of_function());
        let t = *self.t(ret);
        let (mut a, mut more, mut handed_on) = (0, [0; 3], 0);
        let is_value = t.mt < AGG && self.f.ret_ptr == 0;
        if self.tok.k() != SEMI {
            let start = self.ir.stmts.n();
            self.choices.clear();
            let e = self.expr()?;
            self.pass_vectors_as_with(self.f.features);
            let last = self.f.last_call;
            if ([e.k as u32, e.n, e.aux], e.ty & !3, ret & !3) == (last.result, last.ty, last.ty)
                && last.end == self.ir.stmts.n()
            {
                handed_on = last.node;
            }
            if t.mt == VOID {
                self.discard(e)?;
            } else if is_value && handed_on != 0 && !self.f.template {
                a = handed_on;
            } else if is_value {
                a = match t.mt < I32 && self.is_int(ret) {
                    true => self.narrow_result(e, start)?,
                    false => self.conv(e, ret)?,
                };
                if t.kind >= KVECTOR && !self.f.template {
                    let mt = self.following(convention, |it| it.type_in_calls(ret));
                    a = self.same_bits(a, mt);
                }
                // Both sides of a choice return on their own.
                let ([v, slot, end], d) = (self.f.choice, *self.nd(a));
                if d.op == VAR
                    && d.a == v
                    && end == self.ir.stmts.n()
                    && self.unwind.n() == self.f.unwind_base
                    && !(self.f.template || must_leave)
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
                let (to, d) = (
                    memx(self.var_node(self.f.ret_ptr), ret & !3),
                    *self.nd(handed_on),
                );
                if handed_on != 0 && d.x & CALL_MULTI == 0 {
                    let needless = core::mem::take(&mut self.ir.extra[d.b + 2]);
                    self.ir.vars[needless].fl &= !V_ADDR;
                    self.ir.vars[needless].weight = 0;
                    self.ir.extra[d.b + 4] = to.n;
                } else {
                    let e = self.rv(e)?;
                    let s = self.assign(to, e)?;
                    self.discard(s)?;
                }
                a = if self.returns_address_of_result() {
                    to.n
                } else {
                    0
                };
            } else {
                let mut e = self.cast(e, ret)?;
                let abi = self.following(convention, |it| it.classify_result(ret));
                if t.kind == KCOMPLEX && abi != ABI_X87_TWICE {
                    e = self.complex_in_memory(e)?;
                }
                if e.k == E_PAIR {
                    (a, more[0]) = (e.n, e.aux);
                } else {
                    if abi == ABI_X87 {
                        a = self.load(F80, e.n, false);
                    } else if parts(abi).next().is_none() {
                        self.discard(e)?;
                    } else {
                        let is_read_once = abi < ABI_HALVES && parts(abi).count() == 1;
                        let at = if is_read_once && matches!(t.size, 1 | 2 | 4 | 8) {
                            e.n
                        } else {
                            self.whole_pieces(e, abi)
                        };
                        let values = core::iter::once(&mut a).chain(&mut more);
                        for (value, part) in values.zip(parts(abi)) {
                            *value = self.piece(at, part, t.size);
                        }
                    }
                }
            }
        } else {
            a = self.result_by_default();
        }
        if must_leave {
            self.leave_by(handed_on, a)?;
        } else if self.unwind.n() != self.f.unwind_base {
            handed_on = 0;
            for value in core::iter::once(&mut a).chain(&mut more) {
                if *value != 0 {
                    *value = self.stash(*value);
                }
            }
            self.unwind_to(self.f.unwind_base)?;
        }
        let [mut b, c, d] = more;
        if c != 0 {
            let ty = self.nd(a).ty;
            a = self.mk2(OPAQUE, ty, 0, 0, a, b, 0);
            b = self.mk2(OPAQUE, ty, 0, 0, c, d, 0);
        }
        let at = self.stmt(if b != 0 { S_RET2 } else { S_RET }, 0, a, b);
        self.ir.stmts[at].c = handed_on;
        self.end_expr();
        self.expect(SEMI)
    }
    pub(crate) fn kind_of_narrow_result(&self, ty: Ty) -> u32 {
        match self.kind(ty) {
            KBOOL => OF_RESULT_THAT_IS_BOOL,
            _ => OF_RESULT,
        }
    }
    /// The call, if that leaves it as it is to be returned.
    fn handed_on_by(&mut self, n: u32) -> Option<u32> {
        let (d, ret) = (*self.nd(n), self.f.ret);
        let is_alike = (d.op, d.x, d.c) == (EXT, self.t(ret).mt, self.kind_of_narrow_result(ret));
        self.f.hands_on_narrow_result |= is_alike;
        is_alike.then_some(d.a)
    }
    /// Each way to it converts its own value, so that calls can be the last thing to do. It has been read from the statement `start` on.
    #[inline(never)]
    extern "C" fn narrow_result(&mut self, e: Ex, start: u32) -> Res<u32> {
        let ret = self.f.ret;
        if e.k == E_COND
            && self.kind(ret) == KBOOL
            && let Some(call) = self.handed_on_by(e.n)
        {
            let (t, end) = (self.temp(I32), self.label());
            let s = self.set_var(t, call);
            self.eval(s);
            for (label, value) in [(e.aux, 1), (e.ty, 0)].into_iter().filter(|it| it.0 != 0) {
                self.jmp(end);
                self.place(label);
                let value = self.iconst(I32, value);
                let s = self.set_var(t, value);
                self.eval(s);
            }
            self.place(end);
            return Ok(self.var_node(t));
        }
        let is_choice = |tu: &Tu, d: &Node| {
            (d.op, d.ty) == (VAR, I32) && tu.choices.binary_search(&d.a).is_ok()
        };
        if e.k != E_RV || !self.is_int(e.ty) {
            return self.conv(e, ret);
        } else if !is_choice(self, self.nd(e.n)) {
            return self.handed_on_by(e.n).map_or_else(|| self.conv(e, ret), Ok);
        }
        let mut returned = BTreeSet::from([self.nd(e.n).a]);
        for i in (start..self.ir.stmts.n()).rev() {
            let s = self.ir.stmts[i];
            let d = *self.nd(s.a * (s.op == S_EVAL) as u32);
            if d.op != SETVAR || !returned.contains(&d.a) {
                continue;
            } else if is_choice(self, self.nd(d.b)) {
                returned.insert(self.nd(d.b).a);
                continue;
            }
            let value = match self.handed_on_by(d.b) {
                Some(call) => call,
                None => self.conv(rvx(d.b, T_INT), ret)?,
            };
            self.ir.stmts[i].a = self.set_var(d.a, value);
        }
        Ok(e.n)
    }
    /// What is returned has been read.
    #[cold]
    fn leave_by(&mut self, mut call: u32, value: u32) -> Res {
        const MOST_BYTES: u32 = 4096;
        // Such registers go back to the system when the program ends.
        if self.f.flags & FN_ENTRY_POINT != 0 && self.asm.reserved != 0 {
            return Ok(());
        }
        self.f.flags |= FN_MUST_LEAVE;
        let last = self.f.last_call;
        if call == 0 && last.node != 0 && self.ir.last_of(value, false) == last.node {
            call = last.node;
        }
        let left = self.unwind.slice(self.f.unwind_base, self.unwind.n());
        if self.f.template {
            return Ok(());
        } else if self.f.is_as_on_windows {
            return self.err("unsupported: musttail in a function with ms_abi");
        } else if self.lacks_register_for_tail_calls() {
            return self.err("unsupported: musttail with a global variable in x15");
        } else if call == 0 && last.aligns_stack {
            return self.err("unsupported: musttail with an argument that is aligned this much");
        } else if call == 0 {
            return self.err("musttail: what is returned is not what a call of this kind returns");
        } else if left.iter().any(|it| it.func != 0) {
            return self.err("musttail: there is more to do after the call");
        } else if self.ir.extra[self.nd(call).b] > self.room_for_tail_calls() {
            return self.err("musttail: the arguments take more room than those of the caller");
        } else if self.ir.extra[self.nd(call).b] > MOST_BYTES {
            return self.err("unsupported: musttail with arguments this large");
        } else if last.lends_copies {
            return self.err("unsupported: musttail with an argument that is passed by reference");
        } else if self.nd(call).x & CALL_TWICE != 0 || self.f.flags & (FN_VARARG | FN_NAKED) != 0 {
            return self.err("musttail: not with this kind of function");
        }
        self.ir.nodes[call].x |= CALL_TAIL;
        Ok(())
    }
    /// In bytes of arguments on the stack.
    fn room_for_tail_calls(&self) -> u32 {
        self.f.stack * !self.f.is_as_on_windows as u32
    }
    fn lacks_register_for_tail_calls(&self) -> bool {
        self.g.options.target.arch == Arch::Arm64
            && self.asm.reserved >> crate::arm64::REGISTER_OF_CALLEE & 1 != 0
    }
    fn attributes_of_statement(&mut self) -> Res<Attr> {
        let mut at = Attr::default();
        self.attributes(&mut at)?;
        if at.fl & A_MUSTTAIL != 0 && self.tok.k() != K_RETURN {
            return self.err("musttail goes with return");
        }
        Ok(at)
    }
    /// Reads ahead in order to find the parentheses that are closed at the end of the statement.
    #[cold]
    fn return_by_call(&mut self) -> Res {
        let (first, place) = (self.tok, self.place_of(self.tok));
        let place = if self.ctxs.is_empty() {
            place
        } else {
            self.macro_at
        };
        let (mut all, mut open, mut last) = (Vec::new(), Vec::new(), Vec::new());
        loop {
            self.next()?;
            all.push(self.tok.plus(DONE));
            match self.tok.k() {
                SEMI | RP | RB | RC if open.is_empty() => break,
                EOF => break,
                RP => {
                    last.extend(open.pop());
                    continue;
                }
                LP | LB | LC => open.push(all.len() as u32),
                RB | RC => _ = open.pop(),
                _ => {}
            }
            last.clear();
        }
        let at = self.toks.n();
        self.toks.extend(&all);
        self.read_top(at, at, 0);
        (self.tok, self.macro_at) = (first.with_aux(place as u16), place);
        last.iter_mut().for_each(|it| *it += at);
        let outer = core::mem::replace(&mut self.last_parentheses, last);
        self.return_statement(true)?;
        self.last_parentheses = outer;
        Ok(())
    }
    /// At the parenthesis.
    #[cold]
    pub(crate) fn begins_last_call(&mut self) -> bool {
        let does = self.last_parentheses.contains(&self.cp);
        if does {
            self.last_parentheses.clear();
        }
        does
    }
    fn statement_with(&mut self, at: &Attr) -> Res {
        match at.fl & A_MUSTTAIL {
            0 => self.statement(),
            _ => self.return_by_call(),
        }
    }
    #[inline(always)]
    fn is_keyword_of_microsoft(&self, special: u8) -> bool {
        self.g.options.target.follows_microsoft()
            && self.tok.k() == IDENT
            && self.idents[self.tok.v()].special == special
    }
    #[cold]
    fn begin_handler(&mut self, label: u32, mt: u8, labels: [u32; 3]) -> [u32; 2] {
        let variables = [mt, I64].map(|mt| self.new_var(mt, 8, 8));
        for v in variables {
            self.ir.vars[v].fl |= V_ADDR;
        }
        let s = self.stmt(S_LABEL, BEGINS_HANDLER, label, 0);
        self.ir.stmts[s].c = self.ir.extra.n();
        self.ir.extra.extend(&variables);
        self.ir.extra.extend(&labels);
        variables
    }
    fn compound_statement(&mut self) -> Res {
        if self.tok.k() != LC {
            self.expect(LC)?;
        }
        self.statement()
    }
    #[cold]
    fn try_statement(&mut self) -> Res {
        self.f.flags |= FN_TRY | FN_TWICE | FN_SAVE_ALL | FN_FRAME;
        self.f.nlabels += 1;
        let [begin, end, leave, finally, filter, target, done] = [(); 7].map(|()| self.label());
        for l in [begin, end, finally, filter, target] {
            self.ir.back[l] = 1;
        }
        let (outer, depth) = (self.f, self.unwind.n());
        let mut cleanup = Unwind {
            func: self.mk(LABELADDR, I64, 0x10, 0, finally, 0, 0),
            what: self.iconst(I32, 1),
            ..Unwind::default()
        };
        self.unwind.push(cleanup);
        (self.f.leave, self.f.leave_depth) = (leave, depth + 1);
        self.f.flags &= !FN_ALLOCA;
        self.next()?;
        let stack_pointer = self.variable_with_stack_pointer();
        self.stmt(S_LABEL, BOUNDS_TRY, begin, 0);
        self.compound_statement()?;
        self.place(leave);
        self.stmt(S_LABEL, BOUNDS_TRY, end, 0);
        let allocates = self.f.flags & FN_ALLOCA != 0;
        self.f.flags |= outer.flags & FN_ALLOCA;
        (self.f.leave, self.f.leave_depth) = (outer.leave, outer.leave_depth);

        let is_finally = self.is_keyword_of_microsoft(S_FINALLY);
        if is_finally {
            let abnormal = core::mem::replace(&mut cleanup.what, self.iconst(I32, 0));
            self.unwind[depth] = cleanup;
            self.unwind_to(depth)?;
            self.unwind[depth].what = abnormal;
        } else if !self.is_keyword_of_microsoft(S_EXCEPT) {
            return self.err("__except or __finally expected");
        }
        self.jmp(done);
        self.leave_block(depth)?;
        self.next()?;
        if is_finally {
            let [is_abnormal, sp] = self.begin_handler(finally, U8, [begin, end, 0]);
            self.f.of_exception[2] = is_abnormal;
            self.compound_statement()?;
            self.stmt(S_RET, ENDS_HANDLER, 0, sp);
        } else {
            let [_, sp] = self.begin_handler(finally, U8, [0; 3]);
            self.stmt(S_RET, ENDS_HANDLER, 0, sp);
            let [information, sp] = self.begin_handler(filter, I64, [begin, end, target]);
            let code = self.new_var(I32, 4, 4);
            let n = self.var_node(information);
            let n = self.load(I64, n, false);
            let n = self.load(I32, n, false);
            let n = self.set_var(code, n);
            self.eval(n);
            (self.f.of_exception[0], self.f.of_exception[1]) = (information, code);
            self.expect(LP)?;
            let verdict = self.expr()?;
            let verdict = self.conv(verdict, T_INT)?;
            self.stmt(S_RET, ENDS_HANDLER, verdict, sp);
            self.end_expr();
            self.expect(RP)?;
            self.f.of_exception[0] = outer.of_exception[0];
            self.stmt(S_LABEL, 2, target, 0);
            // It is further down if the exception comes from a handler.
            if !allocates {
                let n = self.restore_stack_pointer(stack_pointer);
                self.eval(n);
            }
            self.compound_statement()?;
        }
        self.f.of_exception = outer.of_exception;
        self.place(done);
        Ok(())
    }
    pub(crate) fn go_to(&mut self, name: u32) -> Res {
        let e = self.label_entry(name)?;
        let l = self.labels[e];
        let may_go_back = l.depth != u32::MAX || self.f.goes_behind_body;
        self.ir.back[l.label] |= may_go_back as u8;
        self.f.flags |= may_go_back as u32 * FN_MAY_NOT_END;
        let mut around = self.f.scope;
        if l.depth == u32::MAX {
            self.labels[e].scope = l.scope.min(self.ir.scopes.n());
        } else {
            let mut to = l.scope;
            while around != to {
                let inner = if around > to { &mut around } else { &mut to };
                *inner = self.ir.scopes[*inner].parent;
            }
            self.note_way_in(l.scope, around + 1);
        }
        if l.depth == u32::MAX {
            self.labels[e].array = l.array.min(self.ir.vars.n());
        } else if l.array != 0 {
            let mut all = self
                .unwind
                .slice(self.f.unwind_base, self.unwind.n())
                .iter();
            if !all.any(|it| (it.func, it.what) == (0, l.array)) {
                return self.err(JUMPS_TO_ARRAY);
            }
        }
        if self.unwind.n() == self.f.unwind_base {
            self.jmp(l.label);
        } else if l.depth != u32::MAX {
            self.unwind_to(l.depth)?;
            self.jmp(l.label);
        } else {
            let from = self.label();
            self.gotos.push([e, from, self.unwind.n()]);
            self.jmp(from);
        }
        Ok(())
    }
    fn define_label(&mut self) -> Res {
        let e = self.label_entry(self.tok.v())?;
        if self.labels[e].depth != u32::MAX {
            return self.err("duplicate label");
        }
        let array = self.newest_array(self.f.unwind_base);
        if self.labels[e].array <= array {
            return self.err(JUMPS_TO_ARRAY);
        }
        (self.labels[e].depth, self.labels[e].array) = (self.unwind.n(), array);
        let first = core::mem::replace(&mut self.labels[e].scope, self.f.scope);
        self.note_way_in(self.f.scope, first);
        if self.unwind.n() != self.f.unwind_base {
            self.labels_behind_cleanups.push(e);
        }
        self.stmt(S_LABEL, 2, self.labels[e].label, 0);
        self.f.nlabels += 1;
        self.next()?;
        self.next()
    }
    fn labelled(&mut self) -> Res {
        let at = self.attributes_of_statement()?;
        self.item_with(&at)
    }
    fn begins_declaration(&mut self) -> Res<bool> {
        while self.eat(K_EXTENSION)? {}
        Ok(self.starts_type(self.tok) && !(self.tok.k() == IDENT && self.peek()?.k() == COLON))
    }
    fn item_with(&mut self, at: &Attr) -> Res {
        if self.begins_declaration()? {
            return self.local_declaration(at);
        } else if self.tok.k() == RC {
            return Ok(());
        }
        self.statement_with(at)
    }
    fn choice_or_loop(&mut self) -> Res {
        match self.tok.k() {
            K_IF => {
                self.next()?;
                self.expect(LP)?;
                let other = self.label();
                let known = self.condition(false, other)?;
                let (mark, weight) = (self.mark(), self.f.weight);
                self.expect(RP)?;
                let nlabels = self.f.nlabels;
                self.f.weight = (weight * 3 / 4).max(1);
                self.in_scope(Self::statement)?;
                let dropped = known == Some(false) && nlabels == self.f.nlabels;
                if dropped {
                    self.drop_code_since(mark);
                    self.place(other);
                }
                if self.eat(K_ELSE)? {
                    let (mark, nlabels) = (self.mark(), self.f.nlabels);
                    let end = self.label();
                    if !dropped {
                        self.jmp(end);
                        self.place(other);
                    }
                    self.in_scope(Self::statement)?;
                    if known == Some(true) && nlabels == self.f.nlabels {
                        self.drop_code_since(mark);
                    }
                    self.place(end);
                } else if !dropped {
                    self.place(other);
                }
                self.f.weight = weight;
            }
            K_WHILE => {
                self.next()?;
                self.expect(LP)?;
                self.tested_loop(false)?;
            }
            K_FOR => {
                self.next()?;
                self.expect(LP)?;
                while self.eat(K_EXTENSION)? {}
                if self.starts_type(self.tok) || matches!(self.tok.k(), LB | K_STATIC_ASSERT) {
                    let unwind = self.unwind.n();
                    self.open_scope(false);
                    self.local_declaration(&Attr::default())?;
                    self.tested_loop(true)?;
                    if self.unwind.n() != unwind {
                        self.leave_block(unwind)?;
                    }
                    self.close_scope();
                    return Ok(());
                }
                if self.tok.k() != SEMI {
                    let e = self.expr()?;
                    self.discard(e)?;
                    self.end_expr();
                }
                self.expect(SEMI)?;
                self.tested_loop(true)?;
            }
            _ => {
                self.next()?;
                let (top, cont, end) = (self.label(), self.label(), self.label());
                let weight = self.f.weight;
                let slot = self.loop_head(top, 0);
                // Macros wrap their statements in loops that do not loop, so the weight is a guess.
                self.f.weight = if !self.ctxs.is_empty() {
                    weight
                } else {
                    (weight * 8).min(60000)
                };
                let nlabels = self.f.nlabels;
                self.loop_body(end, cont)?;
                self.ir.back[top] = (nlabels != self.f.nlabels) as u8;
                self.place(cont);
                self.expect(K_WHILE)?;
                self.expect(LP)?;
                match self.condition(true, top)? {
                    Some(false) => self.ir.stmts[slot].op = S_NOP,
                    _ => {
                        let last = self.ir.last_but_for_scopes();
                        let always_repeats = last.is_some_and(|it| it.op == S_JMP);
                        self.note_loop(always_repeats);
                    }
                }
                self.f.weight = weight;
                self.expect(RP)?;
                self.expect(SEMI)?;
                self.place(end);
            }
        }
        Ok(())
    }
    pub(crate) fn statement(&mut self) -> Res {
        self.check_depth()?;
        let k = self.tok.k();
        match k {
            LC => {
                self.block(false)?;
                self.next()?;
            }
            K_IF | K_WHILE | K_FOR | K_DO => self.in_scope(Self::choice_or_loop)?,
            K_RETURN => self.return_statement(false)?,
            K_SWITCH => self.in_scope(Self::switch)?,
            K_CASE | K_DEFAULT if self.f.switch_ty == T_VOID => {
                return self.err("there is no switch around this label");
            }
            K_CASE | K_DEFAULT if self.newest_array(self.f.switch_depth) != 0 => {
                return self.err(JUMPS_TO_ARRAY);
            }
            K_DEFAULT if self.f.default != 0 => return self.err("second default"),
            K_CASE => {
                // A run of cases shares a label.
                let l = self.label();
                while self.eat(K_CASE)? {
                    let lo = self.case_value()?;
                    let hi = if self.eat(ELLIPSIS)? {
                        self.case_value()?
                    } else {
                        lo
                    };
                    self.expect(COLON)?;
                    if lo <= hi {
                        self.cases.push(Case { lo, hi, label: l });
                    }
                    self.f.nlabels += 1;
                }
                self.note_way_in(self.f.scope, self.f.scopes_ahead_of_switch);
                self.place(l);
                self.labelled()?;
            }
            K_DEFAULT => {
                self.next()?;
                self.expect(COLON)?;
                self.f.default = self.label();
                self.f.nlabels += 1;
                self.note_way_in(self.f.scope, self.f.scopes_ahead_of_switch);
                self.place(self.f.default);
                self.labelled()?;
            }
            k @ (K_BREAK | K_CONTINUE) => {
                let (to, depth) = if k == K_BREAK {
                    (self.f.brk, self.f.brk_depth)
                } else {
                    (self.f.cont, self.f.cont_depth)
                };
                if to == 0 {
                    return self.err("nothing to break or continue");
                }
                self.unwind_to(depth)?;
                self.jmp(to);
                self.next()?;
                self.expect(SEMI)?;
            }
            K_GOTO => {
                self.next()?;
                if self.eat(STAR)? {
                    let e = self.expr()?;
                    let n = self.conv(e, self.t_voidp)?;
                    self.f.flags |= FN_LABELADDR;
                    let s = self.stmt(S_IJMP, 0, n, 0);
                    self.ir.stmts[s].c = match self.f.nested {
                        0 => crate::tier::DISPATCH,
                        _ => crate::tier::NOWHERE,
                    };
                    self.end_expr();
                } else {
                    let name = self.identifier()?;
                    self.go_to(name)?;
                    self.next()?;
                }
                self.expect(SEMI)?;
            }
            SEMI => self.next()?,
            K_ASM => self.asm_statements(1)?,
            K_STATIC_ASSERT => self.static_assert()?,
            K_ATTRIBUTE | LB => {
                let at = self.attributes_of_statement()?;
                if self.tok.k() == LB {
                    return self.err("expression expected");
                }
                self.statement_with(&at)?;
            }
            IDENT if self.peek()?.k() == COLON => {
                self.define_label()?;
                self.labelled()?;
            }
            IDENT if self.is_keyword_of_microsoft(S_TRY) => self.try_statement()?,
            IDENT if self.is_keyword_of_microsoft(S_LEAVE) => {
                if self.f.leave == 0 {
                    return self.err("nothing to leave");
                }
                self.unwind_to(self.f.leave_depth)?;
                self.jmp(self.f.leave);
                self.next()?;
                self.expect(SEMI)?;
            }
            _ => {
                // The statement starts with the call, so nothing uses what it returns.
                self.f.at_statement = k == IDENT
                    && self.peek()?.k() == LP
                    && matches!(
                        self.name(self.tok.v()),
                        b"memcpy" | b"memmove" | b"__builtin_memcpy" | b"__builtin_memmove"
                    );
                let e = self.expr()?;
                self.f.at_statement = false;
                self.discard(e)?;
                self.end_expr();
                self.expect(SEMI)?;
            }
        }
        Ok(())
    }

    // ---- functions
    fn room_for_parameter(&mut self, p: Param) -> u32 {
        let t = *self.t(p.ty);
        let v = match p.var {
            0 => self.named_var(AGG, 0, 1),
            v => v,
        };
        self.f.bytes_of_objects = self.f.bytes_of_objects.saturating_add(t.size);
        let d = &mut self.ir.vars[v];
        (d.size, d.align) = (align_up(t.size as u64, 8) as u32, t.align.max(8));
        d.fl |= V_ADDR;
        v
    }
    /// The parameter that arrives in place of a transparent union.
    #[cold]
    fn first_member_for(&mut self, union: Param, to_unite: &mut Vec<[Ex; 2]>) -> Param {
        let (room, ty) = (self.room_for_parameter(union), self.passed_as(union.ty));
        self.declare(union.name, SY_AGG, union.ty, room);
        let t = *self.t(ty);
        let var = self.named_var(t.mt, t.size as u32, t.align);
        let (to, first) = (self.laddr(room, 0), self.declare_variable(0, ty, var));
        to_unite.push([memx(to, ty), first]);
        Param { ty, name: 0, var }
    }
    /// From the `{` of a body to its `}`.
    pub(crate) fn function_body(&mut self, sym: u32, ty: Ty, body: u32) -> Res<FnIr> {
        (self.f.body, self.f.last_static) = (body, 0);
        let ft = *self.t(ty);
        self.end_expr();
        let (head, changes_by_asm) = (self.ir.stmts.n(), self.asm.changes());
        if self.asm.reserved != 0 {
            self.keep_global_registers();
        }
        let scope0 = self.f.scope;
        let mut fir = FnIr {
            scope0,
            ..FnIr::default()
        };
        if sym != 0 {
            self.f.features = self.features_for(sym) | self.f.features_of_caller;
            self.f.flags |= ((self.f.features & features::UNOPTIMIZED != 0) as u32 * FN_NO_TIER)
                | ((self.f.features & features::STRICT != 0) as u32 * FN_STRICT)
                | ((self.f.features & features::KEEPS_FRAME != 0) as u32 * FN_KEEPS_FRAME);
        }
        (self.f.name, self.f.is_in_body) = (self.syms[sym].ident, true);
        let is_entry_point = match self.name(self.f.name) {
            b"main" => true,
            b"wmain" | b"WinMain" | b"wWinMain" => self.g.options.target.follows_microsoft(),
            _ => false,
        };
        self.f.flags |= is_entry_point as u32 * FN_ENTRY_POINT;
        self.f.ret = ft.base;
        if self.is_incomplete(ft.base) {
            return self.err_about("the function returns the incomplete type", ft.base);
        }
        let (syms, gotos) = (self.syms.n(), self.gotos.n());
        let alignments = self.alignments_in_bodies.len();
        self.enter_scope()?;
        if ft.nall != 0 && !self.declared_among_parameters.is_empty() {
            self.declare_what_parameters_have(ft.first);
        }
        let base = self.args.n();
        let mut places = self.places_for(&ft)?;
        let convention = places.convention;
        self.pass_vectors_as_with(self.f.features);
        self.f.is_as_on_windows = ft.fl & TF_AS_ON_WINDOWS != 0;
        places.stack += self.f.is_as_on_windows as u32 * crate::x64::BYTES_OF_BRIDGE_FROM_WINDOWS;
        if ft.fl & TF_VARIADIC != 0 {
            places.begin_variadic_function();
        }
        let (template, mut to_unite) = (self.f.template, Vec::new());
        if match template {
            true => self.t(ft.base).mt == AGG,
            false => {
                self.may_come_back_in_memory(ft.base)
                    && self.following(convention, |it| it.classify_result(ft.base)) == ABI_MEM
            }
        } {
            self.f.ret_ptr = self.named_var(I64, 8, 8);
            let place = places.address_of_result();
            self.args.extend(&[self.f.ret_ptr, place, 0, I64 as u32]);
        }
        for i in ft.first..ft.first + ft.nall {
            let mut p = self.params[i];
            if !template && self.passed_as(p.ty) != p.ty {
                p = self.first_member_for(p, &mut to_unite);
            }
            let t = *self.t(p.ty);
            if t.mt < AGG {
                let l = if p.var != 0 {
                    self.declare_variable(p.name, p.ty, p.var)
                } else {
                    self.declare_local(p.name, p.ty, 0)?
                };
                let (mut v, mut mt) = (self.ir.vars.n() - 1, t.mt);
                if p.var != 0 {
                    v = p.var;
                }
                let is_promoted = ft.fl & TF_OLD != 0 && {
                    let declared = self.t(self.syms[sym].ty);
                    let all = self
                        .params
                        .slice(declared.first, declared.first + declared.n);
                    let in_prototype = all.get((i - ft.first) as usize);
                    in_prototype.is_none_or(|it| self.t(it.ty).mt != t.mt)
                };
                if mt == F32 && t.base == 0 && is_promoted {
                    mt = F64;
                    v = self.new_var(F64, 8, 8);
                    let s = self.assign(
                        l,
                        Ex {
                            k: E_VAR,
                            ..rvx(v, T_DOUBLE)
                        },
                    )?;
                    self.discard(s)?;
                }
                if !template && self.following(convention, |it| it.is_value_by_reference(p.ty)) {
                    (mt, v) = (I64, self.new_var(I64, 8, 8));
                    let address = self.var_node(v);
                    let s = self.assign(l, memx(address, p.ty))?;
                    self.discard(s)?;
                } else if t.kind >= KVECTOR && !template {
                    mt = self.following(convention, |it| it.type_of_argument(p.ty, &places));
                    if mt != t.mt {
                        v = self.new_var(mt, 8, 8);
                        let n = self.var_node(v);
                        let n = self.lane(n, t.mt, 0);
                        let s = self.assign(l, rvx(n, p.ty))?;
                        self.discard(s)?;
                    }
                }
                let place = match t.kind {
                    KVECTOR.. => self.following(convention, |it| {
                        it.place_of_rare_argument(p.ty, mt, &mut places)
                    }),
                    _ => places.scalar(if is_promoted { mt.max(I32) } else { mt }),
                };
                if place >= A_STACK && t.align as i64 > t.size && (l.k, l.n) == (E_VAR, v) {
                    v = self.new_var(mt, t.size as u32, t.size as u32);
                    let value = self.var_node(v);
                    let s = self.set_var(l.n, value);
                    self.eval(s);
                }
                self.args.extend(&[v, place, 0, mt as u32]);
                continue;
            }
            if t.size < 0 {
                return self.err_about("incomplete type", p.ty);
            }
            let passed =
                (!template).then(|| self.following(convention, |it| it.pass(&mut places, p.ty)));
            if let Some(Passed::ByReference) = passed {
                let v = self.named_var(I64, 8, 8);
                self.declare(p.name, SY_VLA, p.ty, v);
                self.args.extend(&[v, places.scalar(I64), 0, I64 as u32]);
                if p.var != 0 {
                    self.room_for_parameter(p);
                    let (to, from) = (self.laddr(p.var, 0), self.var_node(v));
                    let n = self.copy(to, from, t.size);
                    self.eval(n);
                    self.declare(p.name, SY_AGG, p.ty, p.var);
                }
                continue;
            }
            let v = self.room_for_parameter(p);
            let s = self.declare(p.name, SY_AGG, p.ty, v);
            self.syms[s].body = t.align.trailing_zeros() + 1;
            match passed {
                None => self.args.extend(&[v, 0, 0, AGG as u32]),
                Some(Passed::InRegisters(abi)) => {
                    let mut v = v;
                    if abi >= ABI_HALVES {
                        let (to, room) = (self.laddr(v, 0), self.named_var(AGG, 16, 8));
                        let spread = self.laddr(room, 0);
                        self.move_halves(abi, (to, 2), (spread, 4));
                        v = room;
                    }
                    for (off, mt) in parts(abi) {
                        self.args.extend(&[v, places.scalar(mt), off, mt as u32]);
                    }
                }
                Some(Passed::OnStack(at)) => {
                    let mut arrives_in = v;
                    if !at.is_multiple_of(t.align) || t.align > places.align.max(16) {
                        arrives_in = self.new_var(AGG, self.ir.vars[v].size, 8);
                        let (to, from) = (self.laddr(v, 0), self.laddr(arrives_in, 0));
                        let n = self.copy(to, from, t.size);
                        self.eval(n);
                    }
                    (self.args).extend(&[arrives_in, A_STACK | at, 0, AGG as u32]);
                }
                Some(Passed::NotAtAll | Passed::ByReference) => {}
            }
        }
        if places.are_too_many() {
            return self.err("the parameters are too large");
        }
        for [to, first] in to_unite {
            let s = self.assign(to, first)?;
            self.discard(s)?;
        }
        fir.params = self.ir.extra.n();
        fir.nparams = (self.args.n() - base) / 4;
        self.ir.extra.extend(self.args.slice(base, self.args.n()));
        self.args.truncate(base);
        (self.f.gprs, self.f.fprs, self.f.stack) = (places.gpr, places.fpr, places.stack);
        if ft.fl & TF_VARIADIC != 0 {
            self.f.flags |= FN_VARARG;
            fir.gprs = places.gpr;
            if self.bytes_of_save_area() != 0 && !self.f.is_as_on_windows {
                self.f.save_area = self.named_var(AGG, self.bytes_of_save_area(), 16);
                self.ir.vars[self.f.save_area].fl |= V_ADDR;
                fir.save_area = self.f.save_area;
            }
        }
        self.end_expr();
        if head != 0 {
            self.ir.stmts.all_mut().rotate_left(head as usize);
            self.f.choice = [0; 3];
        }
        if self.f.flags & FN_NAKED != 0 {
            let all = self.ir.stmts.all_mut().iter_mut();
            all.filter(|it| it.op != S_SCOPE)
                .for_each(|it| it.op = S_NOP);
        }
        self.f.nlabels = 1 << 30;
        self.depth -= 1;
        let to_spare = self.stmt(S_NOP, 0, 0, 0);
        self.body_block()?;
        let result = self.result_by_default();
        self.stmt(S_RET, 0, result, 0);
        self.pop_syms(syms);
        for &[entry, from, _] in self.gotos.slice(gotos, self.gotos.n()) {
            if from != 0 {
                self.ir.alias[from] = self.labels[entry].label;
            }
        }
        self.gotos.truncate(gotos);
        self.alignments_in_bodies.truncate(alignments);
        self.take_from_frame(0)?;
        if self.ir.alias.n() > 4096 {
            self.ir.shorten_chains_of_labels();
        }
        if self.ir.is_deeper_than(MOST_LEVELS_OF_OPERANDS) {
            self.f.flags |= FN_TOO_DEEP;
        }
        if self.f.flags & (FN_NEEDS_CONSTANTS | FN_TOO_DEEP) == FN_NEEDS_CONSTANTS {
            self.find_constants(&fir);
        }
        if self.asm.changes() != changes_by_asm && !self.f.template {
            self.forget_unreachable_asm(changes_by_asm);
        }
        if self.f.flags & FN_LABELADDR != 0 {
            for i in self.f.label_base..self.labels.n() {
                let l = self.labels[i];
                if self.ir.back[l.label] & HAS_ADDRESS != 0 && l.depth != u32::MAX {
                    self.note_way_in(l.scope, scope0 + 1);
                }
            }
        }
        if self.f.has_fence && self.f.calls_asm {
            self.f.flags |= FN_NO_TIER;
        }
        if self.f.has_lasting_scopes {
            self.move_variables_that_last(scope0);
        }
        if self.f.has_unset_variables {
            self.see_to_unset_variables(scope0, to_spare);
        }
        if self.g.options.places_shared_by != Variables::All {
            let named = self.named.slice(self.named_base, self.named.n());
            for (it, v) in self.ir.vars.all_mut().iter_mut().zip(0..).skip(1) {
                if (it.fl & V_ADDR != 0 || it.mt == AGG)
                    && (self.g.options.places_shared_by == Variables::None
                        || named.binary_search(&v).is_err())
                {
                    it.scope = scope0;
                }
            }
        }
        if self.f.flags & (FN_TWICE | FN_TOO_DEEP) == FN_TWICE {
            self.keep_places_for_calls_that_return_twice(scope0);
        }
        self.user_labels.clear();
        if self.f.flags & FN_LABELADDR != 0 {
            self.ir.find_labels_that_share_addresses();
            for l in self.labels.slice(self.f.label_base, self.labels.n()) {
                if self.ir.back[l.label] & HAS_ADDRESS != 0 {
                    self.user_labels.push(l.label);
                }
            }
            if self.f.flags & FN_TOO_DEEP != 0 || !self.keeps_labels_in_tables() {
                self.f.flags |= FN_ONE_CODE;
            }
            // Assembly may be what jumps there.
            if self.f.flags & FN_ONE_CODE != 0
                && !self.ir.stmts.all().iter().any(|it| it.op == S_IJMP)
            {
                self.f.flags |= FN_NO_TIER;
            }
        }
        let base = self.f.label_base;
        self.labels_behind_cleanups.retain(|&it| it < base);
        while self.labels.n() > self.f.label_base {
            let l = self.labels.pop();
            if l.depth == u32::MAX && (l.array != u32::MAX || self.ir.back[l.label] != 0) {
                return self.err(&format!(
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
        if self.mac_limit != u32::MAX
            && !self.was_expanded
            && (!self.ctxs.is_empty()
                || self.place_of(self.tok) + self.spell(self.tok).len() + 1 != self.end_of_body)
        {
            return self.err("unsupported: a macro hides the brace that ends this function");
        }
        self.g.bodies[body].state |= crate::inline::B_READ;
        if self.g.has_wide_vectors {
            self.note_wide_vectors(&fir);
        }
        self.f.flags |= self.has_registers_for(V256) as u32 * FN_VEX;
        fir.has_512_bits = self.has_registers_for(V512);
        fir.flags = self.f.flags;
        fir.out = self.f.out;
        fir.incoming = self.room_for_tail_calls();
        if fir.flags & (FN_MUST_LEAVE | FN_TRY) == FN_MUST_LEAVE | FN_TRY {
            return self.err("unsupported: musttail in a function with __try");
        }
        Ok(fir)
    }
    fn body_block(&mut self) -> Res {
        self.block(false)?;
        Ok(())
    }
    pub(crate) fn function_definition(&mut self, sym: u32, ty: Ty, storage: u8, at: &Attr) -> Res {
        self.with_pragmas_in_body(sym, |tu| tu.define_function(sym, ty, storage, at))?;
        self.next()
    }
    pub(crate) fn is_inline_as_in_gnu89(&self, at: &Attr) -> bool {
        at.fl & A_GNU_INLINE != 0 || self.g.options.has_inline_of_gnu89()
    }
    /// The definition is not for other units.
    pub(crate) fn is_inline_only(&self, sym: u32, storage: u8, at: &Attr) -> bool {
        let s = &self.syms[sym];
        at.fl & A_INLINE != 0
            && s.fl & SF_STATIC == 0
            && match self.is_inline_as_in_gnu89(at) {
                true => storage == K_EXTERN && !self.inline_without_extern.contains(&s.ident),
                false => s.fl & SF_SAW_EXTERN == 0 || self.g.options.target.follows_microsoft(),
            }
    }
    /// Up to the `}`.
    fn define_function(&mut self, mut sym: u32, ty: Ty, storage: u8, at: &Attr) -> Res {
        if at.fl & A_NAKED != 0 {
            self.f.flags |= FN_NAKED | FN_NO_TIER;
            self.syms[sym].fl |= SF_NOINLINE;
        } else if self.t(ty).fl & TF_AS_ON_WINDOWS != 0 && !self.is_inline_only(sym, storage, at) {
            sym = self.behind_bridge_from_windows(sym, ty, at)?;
        }
        let s = self.syms[sym];
        let inline = at.fl & A_INLINE != 0;
        // What other translation units cannot see is compiled if it is used.
        let (o, gnu) = (self.g.tuning, self.is_inline_as_in_gnu89(at));
        if self.is_inline_only(sym, storage, at) {
            if gnu
                && (self.f.flags & FN_ASM != 0
                    || s.fl & (SF_NOINLINE | SF_WEAK) != 0
                    || self.t(ty).fl & TF_AS_ON_WINDOWS != 0
                    || (self.idents[s.ident].special >= LIBC0
                        && self.dir >= self.g.first_system_dir))
            {
                self.skip_body(sym, ty)?;
                self.g.bodies.pop();
                return Ok(());
            }
            self.syms[sym].fl |= SF_INLINE_ONLY;
        }
        let mut is_second =
            s.fl & SF_STATIC != 0 && (s.body != 0 || (s.v != 0 && self.g.link.defines(s.v)));
        if self.syms[sym].fl & (SF_STATIC | SF_INLINE_ONLY) == 0 {
            let g = self.gsym_of(sym);
            self.g.exported.push([g, self.index, ty]);
            is_second = self.g.link.syms[g].fl & G_INIT != 0;
            self.g.link.syms[g].fl |= G_INIT;
        }
        if is_second {
            return self.redefinition(s.ident);
        }
        let is_only_for_calls = gnu && self.syms[sym].fl & SF_INLINE_ONLY != 0;
        let may_pack = s.fl & SF_ALWAYS_INLINE != 0 && self.t(ty).fl & TF_VARIADIC != 0;
        let on_demand = ((inline || may_pack) && s.fl & SF_STATIC != 0 && at.fl & A_USED == 0)
            || self.syms[sym].fl & SF_INLINE_ONLY != 0
            || self.g.lazy;
        // Assembly among the parameters is there for one function, and for the baseline.
        let is_repeatable = self.f.flags & FN_ASM == 0;
        let state = (inline as u8 * B_INLINE) | ((at.fl & A_COLD != 0) as u8 * B_COLD);
        if on_demand && is_repeatable && at.fl & A_NAKED == 0 {
            let b = self.skip_body(sym, ty)?;
            self.g.bodies[b].state = state;
            self.g.bodies[b].head = self.keep_head();
            self.syms[sym].body = b;
            self.g.bodies[b].is_only_for_calls = is_only_for_calls;
            let is_inline_only = self.syms[sym].fl & SF_INLINE_ONLY != 0;
            let is_external =
                !is_inline_only || (!gnu && self.g.options.target.follows_microsoft());
            if is_external && (s.v != 0 || self.syms[sym].fl & SF_STATIC == 0) {
                let g = self.gsym_of(sym);
                self.g.link.set_body(g, b, is_inline_only);
            }
            self.look_for_asm(b, inline && at.fl & A_USED == 0);
            if !is_external {
                let copy = self.g.bodies.add(self.g.bodies[b]);
                self.g.bodies[copy].original = b;
                let g = (self.g.link).local(self.idents[s.ident].name(&self.long_names), true);
                self.g.link.set_body(g, copy, false);
                self.g.bodies[b].for_calls = g;
                if s.v != 0 {
                    self.keep_inline_definition_in_reserve(sym);
                } else if is_only_for_calls && self.syms[s.prev].kind == SY_GLOBAL {
                    self.gsym_of(sym);
                }
            }
            if at.fl & A_USED != 0 && is_external {
                let g = self.gsym_of(sym);
                self.g.link.want(g);
                self.g.stay_uncalled.push(b);
            } else if !inline && !may_pack {
                self.g.to_check.push(b);
            } else if self.syms[sym].fl & (SF_STATIC | SF_INLINE_ONLY) == 0 && !may_pack {
                self.g.stay_uncalled.push(b);
            }
            self.read_additions_to_declarations(b)?;
        } else if (o.inline_always != 0 || o.counts)
            && is_repeatable
            && self.ctxs.is_empty()
            && self.tok.v() == self.id_brace
            && !self.g.options.expands_what_is_skipped
        {
            // It is read again by those who inline it, and when it has become hot.
            let mut b = self.body_here(sym, ty);
            b.p = self.place_of(self.tok) + 1;
            b.head = self.keep_head();
            b.state = state;
            let body = self.g.bodies.add(b);
            let g = self.gsym_of(sym);
            self.compile(g, sym, ty, body)?;
            if (self.file, self.levels_left + self.frames.n()) != (b.file, b.level) {
                return self.err("unexpected end");
            }
            self.g.bodies[body].bytes = self.place_of(self.tok).wrapping_sub(b.p) as u32;
            self.g.link.syms[self.syms[sym].v].body = body;
        } else if o.counts && is_repeatable && at.fl & A_NAKED == 0 {
            let (b, g) = (self.skip_body(sym, ty)?, self.gsym_of(sym));
            self.g.bodies[b].state = state;
            self.g.bodies[b].head = self.keep_head();
            self.g.link.syms[g].body = b;
            self.compile_late(g)?;
        } else {
            let g = self.gsym_of(sym);
            self.compile(g, sym, ty, 0)?;
        }
        Ok(())
    }
    /// What is defined in place of a function that has to keep more registers for its callers.
    #[cold]
    fn behind_bridge_from_windows(&mut self, sym: u32, ty: Ty, at: &Attr) -> Res<u32> {
        let d = self.syms[sym];
        let fl = d.fl | SF_STATIC | SF_NOINLINE;
        let inner = self.syms.add(Sym { fl, v: 0, ..d });
        self.pass_features_on(sym, inner, 0);
        if d.v == 0 && d.fl & SF_STATIC != 0 && at.fl & A_INLINE != 0 {
            return match self.bridges_to_build.insert(sym, inner) {
                None => Ok(inner),
                Some(_) => self.redefinition(d.ident),
            };
        }
        let g = self.gsym_of(sym);
        if !self.g.link.defines(g) {
            let to = self.gsym_of(inner);
            self.g.link.define_as_bridge_from_windows(g, to);
            if d.fl & SF_STATIC == 0 {
                self.g.exported.push([g, self.index, ty]);
            }
        } else if at.fl & A_INLINE == 0 || d.fl & SF_STATIC != 0 {
            return self.redefinition(d.ident);
        }
        Ok(inner)
    }
    /// For where nothing else defines the name.
    #[cold]
    pub(crate) fn keep_inline_definition_in_reserve(&mut self, sym: u32) {
        let Sym { v, body, fl, .. } = self.syms[sym];
        let (b, l) = (&self.g.bodies[body], &mut self.g.link);
        if !b.is_only_for_calls || fl & SF_ALWAYS_INLINE != 0 {
            l.inline_definitions.push(InlineDefinition {
                of: v,
                copy: b.for_calls,
                may_be_external: !b.is_only_for_calls,
            });
        }
    }
    /// Another definition takes its place, for the calls ahead of it too.
    #[cold]
    pub(crate) fn drop_inline_definition(&mut self, sym: u32) {
        let body = core::mem::take(&mut self.syms[sym].body);
        self.syms[sym].fl &= !SF_INLINE_ONLY;
        let (g, copy) = (self.gsym_of(sym), self.g.bodies[body].for_calls);
        let l = &mut self.g.link;
        if l.syms[g].body == body {
            l.syms[g].body = 0;
        }
        if copy != 0 {
            l.syms[copy].body = 0;
            l.alias(copy, g);
        }
    }
    /// By a declaration behind it.
    #[cold]
    pub(crate) fn make_inline_definition_external(&mut self, sym: u32) {
        let Sym { body, ty, .. } = self.syms[sym];
        if self.g.bodies[body].for_calls != 0 && !self.g.bodies[body].is_only_for_calls {
            let v = self.gsym_of(sym);
            self.syms[sym].fl &= !SF_INLINE_ONLY;
            self.g.link.set_body(v, body, false);
            self.g.link.syms[v].fl |= G_INIT;
            self.g.exported.push([v, self.index, ty]);
        }
    }
    fn body_here(&self, sym: u32, ty: Ty) -> Body {
        Body {
            tu: self.index,
            sym,
            ty,
            p: self.p,
            file: self.file,
            dir: self.dir,
            level: self.levels_left + self.frames.n(),
            macros: self.macros.n() - 1,
            syms: self.syms.n(),
            once: self.once.n(),
            presumed: self.presumed,
            pack: self.pack,
            pack_pushed: self.pack_pushed,
            sections: self.sections,
            counter: self.counter,
            ..Body::NONE
        }
    }
    fn compile(&mut self, g: u32, sym: u32, ty: Ty, body: u32) -> Res {
        let (file, changes) = (self.file, self.asm.changes());
        let fir = self.function_body(sym, ty, body)?;
        self.asm.keep_changes(changes);
        self.compile_what_is_read(fir, [g, sym, body, file])
    }
    fn compile_what_is_read(&mut self, mut fir: FnIr, [g, sym, body, file]: [u32; 4]) -> Res {
        if fir.flags & FN_TOO_DEEP != 0 {
            return self.err("an expression in this function is nested too deeply");
        }
        fir.func = g;
        self.g.bodies[body].size = self.ir.nodes.n() + self.ir.stmts.n();
        if self.g.tuning.counts && fir.flags & (FN_FRAME | FN_COMPARES_WORDS) != 0 {
            self.look_for_comparison_of_depths(&mut fir);
        }
        let has_to_look = match self.g.lazy {
            true => self.g.link.sealed,
            // Its assembly may define it.
            false => {
                self.g.link.is_linked
                    && fir.flags & FN_ASM == 0
                    && !self.g.link.rules.tolerates_missing
            }
        };
        if self.g.tuning.counts && has_to_look {
            fir.flags |= self.has_address_of_what_is_missing() as u32 * FN_ONE_CODE;
        }
        fir.flags |= self.lacks_constants(fir.flags) as u32 * FN_ONE_CODE;
        if fir.flags & (FN_ONE_CODE | FN_NO_TIER | FN_TRY) == FN_ONE_CODE && self.g.tuning.counts {
            let state = &mut self.g.bodies[body].state;
            if body != 0 && *state & B_HAS_WAITED == 0 && !self.g.link.sets.gathers_code {
                *state |= B_WAITS | B_HAS_WAITED;
                self.g.link.labels.clear();
                return Ok(());
            }
            fir.flags |= FN_NO_TIER;
        }
        self.g.link.syms[fir.func].fl |= G_DEFINED;
        // The assembly may mean something else when it is read again.
        if !fir.flags & (FN_ASM | FN_NO_TIER) == 0 && self.syms[sym].fl & SF_ALWAYS_INLINE == 0 {
            self.g.bodies[body].state |= B_REFUSED;
        }
        fir.flags |= self.g.link.sets.gathers_code as u32 * FN_NO_TIER;
        fir.flags |= (self.f.features & features::UNOPTIMIZED != 0) as u32 * FN_FRAME;
        #[cfg(debug_assertions)]
        {
            self.g.bodies[body].hash_of_variables = self.hash_of_variables();
        }
        if !self.lacks_register_for_tail_calls() {
            self.find_tail_calls(&fir);
        }
        if self.g.tuning.counts && fir.may_be_continued_with_other_answers() {
            self.keep_all_variables(&fir);
        } else {
            let all = fir.flags & FN_INLINED != 0;
            self.split(&mut fir, all);
        }
        self.realign(&mut fir);
        self.check_linking()?;
        self.g.generate(&mut self.ir, &fir);
        self.check_linking()?;
        if self.g.link.runs_here() {
            let start = self.g.link.syms[g].addr;
            self.g.generated.push((start, g, file));
        }
        if self.g.tuning.counts {
            self.note_homes(&fir, body);
        }
        Ok(())
    }
    /// In code that may turn out to be dead.
    #[cold]
    pub(crate) fn has_address_of_what_is_missing(&mut self) -> bool {
        let (l, mut nodes) = (&mut self.g.link, self.ir.nodes.all().iter());
        let looks_it_up = l.objects.has_members_to_take();
        let mut is_missing = |g| g != 0 && l.is_missing(g) && !l.may_be_null(g);
        match (self.g.lazy, looks_it_up) {
            (false, _) => self.ir.addresses_in_baseline().any(is_missing),
            (true, true) => self.ir.symbols_used().into_iter().any(is_missing),
            (true, false) => nodes.any(|d| d.op == GADDR && is_missing(d.a)),
        }
    }
    /// Remembers where a body starts and moves on to its `}`.
    fn skip_body(&mut self, sym: u32, ty: Ty) -> Res<u32> {
        // A brace that a macro stands for has no place in the text.
        let from_text =
            self.ctxs.is_empty() && (self.cp == self.ce || self.tok.v() == self.id_brace);
        if from_text && self.cp != self.ce {
            self.p = self.place_of(self.tok) + 1;
            self.cp = self.ce;
        }
        let mut b = self.body_here(sym, ty);
        self.is_skipping_body = true;
        self.captured.truncate(self.tokens_of_bodies);
        let (frames, mut depth, mut end) = (self.frames.n(), 1, 0);
        let (mut has_all_tokens, mut is_in_file) = (true, from_text);
        let included_at =
            |it: &Tu| Some(it.frames.all().get(..frames as usize)?.last().map(|f| f.p));
        let from_where = included_at(self);
        while depth != 0 {
            if !from_text || !self.unbalanced.is_empty() || self.g.expands_bodies {
                self.check_sizes()?;
                let pack = self.pack;
                let t = self.next_x()?;
                if pack != self.pack {
                    self.captured.push(Tok::new(PACK, 0, self.pack as u32));
                }
                depth += (t.k() == LC) as i32 - (t.k() == RC) as i32;
                is_in_file &= included_at(self) == from_where;
                if t.k() == EOF || !(is_in_file || has_all_tokens) {
                    return self.err_at(At::Text, "unexpected end");
                }
                self.captured.push(t.plus(NOEXP));
                end = match self.ctxs.is_empty() {
                    true => self.place_of(t) + 1,
                    false => self.p,
                };
                continue;
            }
            has_all_tokens = false;
            self.p = skip_nested(&self.g.text, self.p, b'{', b'}', &mut depth);
            end = self.p;
            if depth == 0 {
            } else if depth < 0 {
                return self.err_at(At::Text, "unexpected brace");
            } else if self.g.text[self.p] != 0 {
                self.directive()?;
            } else if self.frames.n() <= frames || !self.pop_file()? {
                return self.err_at(At::Text, "unexpected end");
            }
        }
        self.is_skipping_body = false;
        (b.toks, b.was_expanded) = (self.tokens_of_bodies, has_all_tokens);
        if is_in_file {
            b.bytes = end.wrapping_sub(b.p) as u32;
        } else {
            self.tokens_of_bodies = self.captured.n();
            b.ntoks = self.tokens_of_bodies - b.toks;
            b.bytes = b.ntoks * 4;
        }
        self.tok = self.tok.with_k(RC);
        Ok(self.g.bodies.add(b))
    }
    /// Turns to a body that has been skipped, whatever is being read at the moment.
    pub(crate) fn begin_late(&mut self, b: &Body) -> Res<Reading> {
        use std::mem::{replace, take};
        self.check_depth()?;
        let mut stacks = None;
        if !self.ctxs.is_empty() || !self.conds.is_empty() || !self.frames.is_empty() {
            for c in self.ctxs.all() {
                self.macros[c.mac].busy = false;
            }
            stacks = Some((
                take(&mut self.ctxs),
                take(&mut self.conds),
                take(&mut self.frames),
            ));
        }
        let (top, brace) = (self.toks.n(), self.tok.with_k(LC));
        self.toks.resize(top + BATCH as u32, Tok::END);
        let outer = Reading {
            places: (
                replace(&mut self.p, b.p),
                replace(&mut self.macro_at, b.p),
                replace(&mut self.end_of_body, b.p + b.bytes as usize + 1),
            ),
            tokens: (
                take(&mut self.cp),
                take(&mut self.ce),
                replace(&mut self.batch, top),
                replace(&mut self.sbase, top + BATCH as u32),
                take(&mut self.collecting),
                replace(&mut self.tok, brace),
            ),
            limits: (
                replace(&mut self.mac_limit, b.macros),
                replace(&mut self.hide0, b.syms),
                replace(&mut self.hide_n, self.syms.n().saturating_sub(b.syms)),
                replace(&mut self.once_hidden, [b.once, self.once.n()]),
            ),
            file: (
                replace(&mut self.file, b.file),
                replace(&mut self.dir, b.dir),
                take(&mut self.guard),
                replace(&mut self.presumed, b.presumed),
            ),
            levels_left: replace(&mut self.levels_left, b.level),
            pragmas: (
                replace(&mut self.pack_pushed, b.pack_pushed),
                take(&mut self.pushed),
                replace(&mut self.sections, b.sections),
                take(&mut self.sections_pushed),
            ),
            is_type_of_member: take(&mut self.is_type_of_member),
            qualifiers_in_brackets: take(&mut self.qualifiers_in_brackets),
            choices: take(&mut self.choices),
            was_expanded: replace(&mut self.was_expanded, b.was_expanded),
            counts: (
                replace(&mut self.named_base, self.named.n()),
                replace(&mut self.counter, b.counter),
                take(&mut self.ends_seen),
                take(&mut self.expansions),
                self.init_depth,
                take(&mut self.in_static),
                take(&mut self.depth),
            ),
            bytes: (
                take(&mut self.sp),
                replace(&mut self.pack, b.pack),
                self.idents[self.id_brace].set_fl(DONE),
            ),
            f: self.f,
            stacks,
        };
        if b.ntoks != 0 {
            let start = self.toks.n();
            self.toks
                .extend(self.captured.slice(b.toks, b.toks + b.ntoks));
            self.read_top(start, start, 0);
        }
        Ok(outer)
    }
    pub(crate) fn end_late(&mut self, outer: Reading) {
        self.drop_ctxs();
        self.conds.clear();
        self.frames.clear();
        (
            self.pack_pushed,
            self.pushed,
            self.sections,
            self.sections_pushed,
        ) = outer.pragmas;
        self.is_type_of_member = outer.is_type_of_member;
        (self.qualifiers_in_brackets, self.choices) = (outer.qualifiers_in_brackets, outer.choices);
        self.was_expanded = outer.was_expanded;
        self.named.truncate(self.named_base);
        self.once.truncate(self.once_hidden[1]);
        self.toks.truncate(self.batch);
        if let Some(stacks) = outer.stacks {
            (self.ctxs, self.conds, self.frames) = stacks;
            for c in self.ctxs.all() {
                self.macros[c.mac].busy = c.mac != 0;
            }
        }
        (self.p, self.macro_at, self.end_of_body) = outer.places;
        (
            self.cp,
            self.ce,
            self.batch,
            self.sbase,
            self.collecting,
            self.tok,
        ) = outer.tokens;
        (self.mac_limit, self.hide0, self.hide_n, self.once_hidden) = outer.limits;
        (self.file, self.dir, self.guard, self.presumed) = outer.file;
        self.levels_left = outer.levels_left;
        (
            self.named_base,
            self.counter,
            self.ends_seen,
            self.expansions,
            self.init_depth,
            self.in_static,
            self.depth,
        ) = outer.counts;
        (self.sp, self.pack) = (outer.bytes.0, outer.bytes.1);
        self.idents[self.id_brace].set_fl(outer.bytes.2);
        self.f = outer.f;
    }
    pub(crate) fn compile_late(&mut self, g: u32) -> Res {
        let body = self.g.link.syms[g].body;
        let b = self.g.bodies[body];
        let outer = self.begin_late(&b)?;
        self.begin_body(&b);
        self.compile(g, b.sym, b.ty, body)?;
        self.end_late(outer);
        Ok(())
    }
    /// Errors count even where nothing calls the function.
    pub(crate) fn check_what_is_unused(&mut self) -> Res {
        let before = self.g.link.calls.each_ref().map(Vec::len);
        for body in core::mem::take(&mut self.g.to_check) {
            if self.g.bodies[body].state & crate::inline::B_READ == 0 {
                self.check_body(body)?;
            }
        }
        let lists = self.g.link.calls.iter_mut();
        lists.zip(before).for_each(|(it, len)| it.truncate(len));
        Ok(())
    }
    /// The labels that it defines may be what is missing.
    #[cold]
    pub(crate) fn compile_what_has_asm_from_macros(
        &mut self,
        among: fn(&mut Global) -> &mut Vec<u32>,
    ) -> Res {
        let bodies = core::mem::take(among(&mut self.g));
        let all = self.those_with_asm(&bodies, &|_| true)?;
        self.compile_what_others_count_on(all, true)?;
        self.finish_linking()
    }
    /// With their bodies.
    #[cold]
    fn those_with_asm(
        &mut self,
        bodies: &[u32],
        is_meant: &dyn Fn(u16) -> bool,
    ) -> Res<BTreeSet<[u32; 2]>> {
        let mut all = BTreeSet::new();
        for &body in bodies {
            let b = self.g.bodies[body];
            self.turn_into(b.tu);
            if is_meant(self.g.link.syms[self.syms[b.sym].v].fl)
                && self.body_has(&b, &mut |it| it.tok.k() == K_ASM)?
            {
                let g = self.gsym_of(b.sym);
                all.insert([self.g.link.syms[g].body, g]);
            }
        }
        Ok(all)
    }
    /// In what is compiled whether or not it is called.
    #[cold]
    pub(crate) fn look_for_asm_from_macros(&mut self) -> Res {
        let stays = |fl| fl & G_FUNC != 0 && fl & (G_LOCAL | G_WANTED) != G_LOCAL;
        let bodies = [&self.g.to_check[..], &self.g.stay_uncalled].concat();
        let mut all = self.those_with_asm(&bodies, &stays)?;
        let known = self.g.may_define_labels.iter();
        all.extend(known.map(|&g| [self.g.link.syms[g].body, g]));
        self.g.may_define_labels = all.into_iter().map(|it| it[1]).collect();
        Ok(())
    }
    /// Among functions with assembly, in the order of the text. Returns what those name.
    #[cold]
    pub(crate) fn compile_what_others_count_on(
        &mut self,
        all: impl IntoIterator<Item = [u32; 2]>,
        and_what_baseline_can: bool,
    ) -> Res<Vec<u32>> {
        let (mut named, mut left) = (Vec::new(), Vec::new());
        for [body, g] in all {
            let state = self.g.bodies[body].state;
            if body == 0 || self.g.link.syms[g].fl & G_DEFINED != 0 || state & B_WAITS != 0 {
                continue;
            }
            let b = self.g.bodies[body];
            self.turn_into(b.tu);
            let outer = self.begin_late(&b)?;
            self.begin_body(&b);
            let (file, dealings) = (self.file, self.asm.dealings());
            let fir = self.function_body(b.sym, b.ty, body)?;
            let has_dealt = self.asm.has_dealt_since(dealings);
            let nodes = self.ir.nodes.all().iter();
            let made = nodes.filter(|d| (d.op, d.x) == (ASM, HAS_CODE));
            let mut made = made.flat_map(|d| &self.g.link.statements[d.a as usize].code);
            let concerns_those_ahead = self.asm.has_changed_much();
            let lacks_constant = |(n, is_live)| is_live && self.has_holes(self.nd(n).a);
            let can_be_assembled = fir.flags & FN_NEEDS_CONSTANTS == 0
                || !self.ir.assembly_in_order().into_iter().any(lacks_constant);
            let is_due = has_dealt
                || made.any(|it| it.has_to_do_with_others())
                || (can_be_assembled && (and_what_baseline_can || fir.flags & FN_NO_TIER != 0));
            if is_due && (left.is_empty() || !concerns_those_ahead) {
                self.asm.keep_changes(0);
                self.g.bodies[body].state |= B_HAS_WAITED;
                self.compile_what_is_read(fir, [g, b.sym, body, file])?;
                self.end_late(outer);
                if !and_what_baseline_can {
                    named.extend(self.ir.symbols_used());
                }
                continue;
            }
            self.asm.take_back(0);
            self.g.link.labels.clear();
            self.end_late(outer);
            left.push([body, g]);
            for [body, g] in left.drain(..concerns_those_ahead as usize * left.len()) {
                self.g.bodies[body].state |= B_HAS_WAITED;
                self.compile_if_skipped(g)?;
                named.extend(self.ir.symbols_used());
            }
        }
        Ok(named)
    }
    pub(crate) fn body_has(&mut self, b: &Body, is_it: &mut dyn FnMut(&Tu) -> bool) -> Res<bool> {
        let (outer, mut depth, mut is_found) = (self.begin_late(b)?, 1, false);
        while depth != 0 {
            self.next()?;
            depth += (self.tok.k() == LC) as i32 - (self.tok.k() == RC) as i32;
            is_found |= is_it(self);
        }
        self.end_late(outer);
        Ok(is_found)
    }
    /// Of the function that has just been skipped. They count whether or not it is used.
    fn read_additions_to_declarations(&mut self, body: u32) -> Res {
        let b = self.g.bodies[body];
        let mut tokens = self.captured.slice(b.toks, self.captured.n()).iter();
        if !tokens.any(|it| matches!(it.k(), K_ATTRIBUTE | K_EXTERN))
            && (b.ntoks != 0 || !self.g.text.may_have(Word::AboutLinkage, b.p, b.bytes))
            || self.g.options.leaves_skipped_bodies_alone
        {
            return Ok(());
        }
        let mut additions = Additions::default();
        self.body_has(&b, &mut |it| {
            additions.look_at_token(it);
            false
        })?;
        if additions.tokens.is_empty() {
            return Ok(());
        }
        additions.tokens.push(self.tok);
        let (toks, ntoks) = (self.captured.n(), additions.tokens.len() as u32);
        self.captured.extend(&additions.tokens);
        let outer = self.begin_late(&Body { toks, ntoks, ..b })?;
        self.captured.truncate(toks);
        self.begin_toplevel();
        (self.f.body, self.f.is_in_body) = (body, true);
        self.f.features = self.features_for(b.sym);
        // They may depend on what has not been picked.
        self.g.is_reading_additions = true;
        self.next()?;
        while self.tok.k() != RC {
            let mark = self.syms.n();
            self.enter_scope()?;
            self.local_declaration(&Attr::default())?;
            self.depth -= 1;
            self.pop_syms(mark);
        }
        self.g.is_reading_additions = false;
        self.alignments_in_bodies.retain(|it| it[0] != body);
        self.end_late(outer);
        Ok(())
    }
    /// Of a function that only makes sense within another one.
    pub(crate) fn symbols_mentioned_in(&mut self, b: &Body) -> Res<Vec<u32>> {
        self.turn_into(b.tu);
        let (outer, mut depth, mut all) = (self.begin_late(b)?, 1, Vec::new());
        while depth != 0 {
            let before = self.tok;
            self.next()?;
            depth += (self.tok.k() == LC) as i32 - (self.tok.k() == RC) as i32;
            if self.tok.k() == IDENT && !matches!(before.k(), DOT | ARROW) {
                let s = self.idents[self.tok.v()].sym;
                all.extend((self.syms[s].kind == SY_GLOBAL).then(|| self.gsym_of(s)));
            } else if (before.k(), self.tok.k()) == (IDENT, LP) && self.idents[before.v()].sym == 0
            {
                let (name, l) = (
                    self.idents[before.v()].name(&self.long_names),
                    &mut self.g.link,
                );
                all.extend(l.objects.offer(name).then(|| l.global(name, true)));
            }
        }
        self.end_late(outer);
        Ok(all)
    }
    /// So that all objects are there.
    pub(crate) fn check_what_has_been_named(&mut self) -> Res {
        let mut g = 1;
        while g < self.g.link.syms.n() {
            let s = self.g.link.syms[g];
            let b = &self.g.bodies[s.body];
            if s.body != 0
                && s.fl & G_DEFINED == 0
                && (self.unit(b.tu).syms[b.sym].fl & SF_ALWAYS_INLINE == 0 || s.fl & G_INIT != 0)
                && self.check_body(s.body)? & FN_ADDS_TO_SET != 0
            {
                self.compile_late(g)?;
            }
            g += 1;
        }
        Ok(())
    }
    /// Returns the flags of the function.
    pub(crate) fn check_body(&mut self, body: u32) -> Res<u32> {
        let flags = self.check_body_in_turn(body)?;
        self.asm.take_back(0);
        Ok(flags)
    }
    /// What its assembly has changed is yet to be kept or taken back.
    pub(crate) fn check_body_in_turn(&mut self, body: u32) -> Res<u32> {
        let b = self.g.bodies[body];
        self.turn_into(b.tu);
        let outer = self.begin_late(&b)?;
        self.begin_body(&b);
        let f = self.function_body(b.sym, b.ty, body)?;
        self.g.link.labels.clear();
        self.end_late(outer);
        Ok(f.flags)
    }
    pub(crate) fn translation_unit(&mut self) -> Res {
        self.know_ahead();
        self.next()?;
        let mark = self.intern_str(b"__bun_cc_macros_only");
        let is_at_mark = |it: &Tu| it.tok.k() == IDENT && it.tok.v() == mark;
        while self.tok.k() != EOF {
            if is_at_mark(self) {
                self.next()?;
                while !is_at_mark(self) && self.tok.k() != EOF {
                    self.next()?;
                }
                self.next()?;
                continue;
            }
            self.external_declaration()?;
        }
        self.refuse_second_definitions()?;
        self.finish_tentative()?;
        self.put_functions_into_sets();
        self.define_aliases();
        self.finish_asm_at_file_scope()
    }
}
