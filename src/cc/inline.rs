use crate::expr::*;
use crate::ir::{self, *};
use crate::lex::{self, *};
use crate::link::G_DEFINED;
use crate::sequence::{Argument, Use};
use crate::types::*;
use crate::*;
use std::sync::Arc;

/// The IR of a function, kept to be copied into its callers.
pub(crate) struct Template {
    pub(crate) ir: Ir,
    pub(crate) f: FnIr,
    pub(crate) size: u32,
    bytes_of_variables: u64,
    pub(crate) uses: Vec<u8>, // by variable
    shape: Vec<(u8, bool, i64)>,
    /// In how it passes vectors on.
    goes_by_caller: bool,
    hands_on_narrow_result: bool,
    has_asm: bool,
}
const ONCE: u8 = 1; // read once, ahead of anything that has an effect
const READ: u8 = 2;
const WRITTEN: u8 = 4;
const WRITTEN_AGAIN: u8 = 8;
const BESIDE_READ: u8 = 16; // of memory or a division, which may come first
const MOST_TEMPLATES_BEING_READ: u32 = 64;
const OBSTACLES: u32 =
    FN_VARARG | FN_TWICE | FN_ALLOCA | FN_LABELADDR | FN_TOO_DEEP | FN_MUST_LEAVE | FN_ENTRY_POINT;
const HAS_TO: u32 = FN_NEEDS_CONSTANTS | FN_FRAME | FN_SAVE_ALL | FN_ALLOCA;
/// Of a function with `always_inline`, be it at the price of optimizing the caller.
const HAS_TO_IF_TOLD: u32 = FN_ADDS_TO_SET | FN_HIDES_VALUES | FN_KEEPS_FRAME;
pub(crate) const B_BUSY: u8 = 1;
pub(crate) const B_REFUSED: u8 = 2;
pub(crate) const B_READ: u8 = 4;
pub(crate) const B_INLINE: u8 = 8;
pub(crate) const B_COLD: u8 = 16;
/// For the optimizer, ahead of the first call.
pub(crate) const B_WAITS: u8 = 32;
pub(crate) const B_HAS_WAITED: u8 = 64;
pub(crate) const B_SERVES_HANDLER: u8 = 128;

/// For the operands in the order of their evaluation. The body may change all but `$d`.
macro_rules! each_child {
    ($d:expr, $extra:expr, |$child:ident| $body:expr) => {
        match $d.op {
            NOP..=LABELADDR | SPSAVE | FRAMEADDR | FENCE | TRAP => {}
            SETVAR | POSTSET => {
                let $child = $d.b;
                $body
            }
            CALL => {
                for i in ($d.x & CALL_DIRECT != 0) as u32..=$d.c {
                    let $child = if i == 0 {
                        $d.a
                    } else {
                        $extra[$d.b + 2 + i * 2]
                    };
                    $body
                }
            }
            ASM if $d.x == HAS_CODE => {
                for i in 1..=$d.c {
                    let $child = $extra[$d.b + i];
                    $body
                }
            }
            INSN => {
                for i in 0..$d.c {
                    let $child = $extra[$d.b + i];
                    $body
                }
            }
            SELECT | CMPXCHG => {
                for $child in [$d.a, $d.b, $d.c] {
                    $body
                }
            }
            STORE | RMW | ADD..=UMULHI | CMP | crate::ir::COMMA | COPY | ATOMIC | OPAQUE => {
                for $child in [$d.a, $d.b] {
                    $body
                }
            }
            _ => {
                let $child = $d.a;
                $body
            }
        }
    };
}
pub(crate) use each_child;

impl Ir {
    /// Operands lie ahead of what is done with them.
    pub(crate) fn is_deeper_than(&self, limit: u32) -> bool {
        if self.nodes.n() <= limit {
            return false;
        }
        let mut depths = vec![0; self.nodes.len()];
        self.nodes.all().iter().enumerate().any(|(n, d)| {
            let mut depth = 1;
            each_child!(d, self.extra, |c| depth = depth.max(depths[c as usize] + 1));
            depths[n] = depth;
            depth > limit
        })
    }
}
impl Template {
    fn shows_if_it_comes_early(&self, d: &Node) -> bool {
        matches!(d.op, LOAD | OPAQUE | INSN | DIV..=UMOD)
            || (d.op == VAR && self.ir.vars[d.a].reg != NOREG)
    }
    fn count_reads(&self, n: u32) -> u32 {
        let d = self.ir.nodes[n];
        let mut count = self.shows_if_it_comes_early(&d) as u32;
        each_child!(d, self.ir.extra, |c| count += self.count_reads(c));
        count
    }
    /// With `early` goes the number of reads in the statement, but for those of which the node is an operand.
    fn survey(&self, uses: &mut [u8], n: u32, early: Option<u32>, reads: bool) {
        let d = self.ir.nodes[n];
        match d.op {
            VAR => {
                uses[d.a as usize] = uses[d.a as usize] & (WRITTEN | WRITTEN_AGAIN)
                    | if uses[d.a as usize] & (ONCE | READ) == 0
                        && let Some(others) = early
                    {
                        ONCE | ((others != 0) as u8 * BESIDE_READ)
                    } else {
                        READ
                    }
            }
            LADDR => {
                uses[d.a as usize] |= if reads && self.ir.vars[d.a].mt == AGG {
                    READ
                } else {
                    WRITTEN | WRITTEN_AGAIN
                }
            }
            SETVAR | POSTSET => {
                let is_first = uses[d.a as usize] & WRITTEN == 0 && d.op == SETVAR;
                uses[d.a as usize] |= WRITTEN | if is_first { 0 } else { WRITTEN_AGAIN };
            }
            _ => {}
        }
        // Next to assembly there may be no registers left for an expression.
        let early = early.filter(|_| !(d.op == SETVAR && self.ir.vars[d.a].reg != NOREG));
        let early = early.filter(|_| d.op != IS_KNOWN);
        let early = early.map(|it| it - self.shows_if_it_comes_early(&d) as u32);
        let mut is_first = true;
        each_child!(d, self.ir.extra, |c| {
            let is_first = core::mem::take(&mut is_first);
            let reads = d.op == LOAD || d.op == if is_first { OPAQUE } else { COPY };
            self.survey(uses, c, early.filter(|_| d.op != SELECT || is_first), reads);
        });
    }
}

impl Tu {
    /// Reads the function if that has not been done yet.
    #[inline(never)]
    pub(crate) fn template_of(&mut self, body: u32) -> Res<Option<Arc<Template>>> {
        let b = self.g.bodies[body];
        if b.state & (B_BUSY | B_REFUSED) != 0 {
            return Ok(None);
        }
        let tier = self.g.tier.is_optimizing as usize;
        if b.templates[tier] == 0 {
            if self.g.templates_being_read == MOST_TEMPLATES_BEING_READ {
                return Ok(None);
            }
            let t = self.read_template(body, 0)?;
            let (is_always, mut flags) = (
                self.unit(b.tu).syms[b.sym].fl & SF_ALWAYS_INLINE != 0,
                t.f.flags,
            );
            // Only the baseline knows what the assembly is like that it has been left with.
            if is_always && tier == 1 && flags & FN_NO_TIER != 0 {
                self.read_for_the_other_tier();
                let first = self.template_of(body);
                self.read_for_the_other_tier();
                flags = first?.map_or(flags, |it| it.f.flags);
            }
            let means_caller = is_always && flags & FN_NO_TIER == 0;
            let obstacles = OBSTACLES & !(is_always as u32 * FN_ALLOCA);
            if t.f.flags & obstacles != 0 || (t.f.flags & FN_FRAME != 0 && !means_caller) {
                self.g.bodies[body].state |= B_REFUSED;
                return Ok(None);
            }
            self.g.templates.push(Arc::new(t));
            self.g.bodies[body].templates[tier] = self.g.templates.len() as u32;
        }
        Ok(Some(Arc::clone(
            &self.g.templates[self.g.bodies[body].templates[tier] as usize - 1],
        )))
    }
    pub(crate) fn has_to_be_inlined(&mut self, g: u32) -> Res<bool> {
        let body = self.g.link.syms[g].body;
        if body == 0 || !self.may_need_constants() {
            return Ok(false);
        }
        let has_to = HAS_TO | HAS_TO_IF_TOLD | FN_ASM;
        Ok((self.template_of(body)?).is_some_and(|it| it.f.flags & has_to != 0))
    }
    #[cold]
    fn template_for_this_caller(
        &mut self,
        body: u32,
        plain: Option<Arc<Template>>,
    ) -> Res<Option<Arc<Template>>> {
        let b = self.g.bodies[body];
        let more = self.f.features & !self.features_of(&b) & (features::AVX | features::AVX512F);
        let key = (body, self.g.tier.is_optimizing, more);
        if more == 0
            || b.state & B_BUSY != 0
            || self.g.templates_being_read == MOST_TEMPLATES_BEING_READ
        {
            return Ok(plain);
        } else if !self.g.templates_for_callers.contains_key(&key) {
            let t = self.read_template(body, more)?;
            let is_fit = t.f.flags & OBSTACLES & !FN_ALLOCA == 0
                && !t.f.flags & (FN_FRAME | FN_NO_TIER) != 0;
            if !is_fit && t.goes_by_caller {
                return self.err("unsupported: a function that hands on wide vectors for its caller cannot be inlined");
            }
            let t = is_fit.then(|| Arc::new(t));
            self.g.templates_for_callers.insert(key, t);
        }
        Ok(self.g.templates_for_callers[&key].clone().or(plain))
    }
    /// Of the result and the parameters.
    pub(crate) fn types_in_function(&self, function: Ty) -> impl Iterator<Item = Ty> {
        let f = self.t(function);
        let parameters = self.params.slice(f.first, f.first + f.n);
        core::iter::once(f.base).chain(parameters.iter().map(|p| p.ty))
    }
    /// A declaration may disagree with the definition, above all in another translation unit.
    fn shape_of(&self, function: Ty) -> impl Iterator<Item = (u8, bool, i64)> {
        let types = self.types_in_function(function);
        types.map(|ty| (self.t(ty).mt, self.is_wide(ty), self.t(ty).size))
    }
    pub(crate) fn fits(&self, t: &Template, function: Ty) -> bool {
        self.shape_of(function).eq(t.shape.iter().copied())
    }
    fn read_template(&mut self, body: u32, of_caller: features::Features) -> Res<Template> {
        self.g.bodies[body].state |= B_BUSY;
        self.g.templates_being_read += 1;
        let me = self.turn_into(self.g.bodies[body].tu);
        let t = self.read_own_template(body, of_caller)?;
        self.turn_into(me);
        self.g.templates_being_read -= 1;
        self.g.bodies[body].state &= !B_BUSY;
        Ok(t)
    }
    #[inline(never)]
    fn read_own_template(&mut self, body: u32, of_caller: features::Features) -> Res<Template> {
        let b = self.g.bodies[body];
        let outer = std::mem::replace(
            &mut self.ir,
            self.g.spare.pop().unwrap_or_else(Ir::with_room),
        );
        let labels = self.g.link.labels.n();
        let (features, state) = (self.f.features, self.begin_late(&b)?);
        self.begin_body(&b);
        (self.f.template, self.f.features) = (true, features);
        self.f.features_of_caller = of_caller;
        self.f.is_always_inlined = self.syms[b.sym].fl & SF_ALWAYS_INLINE != 0;
        let changes = self.asm.changes();
        let f = self.function_body(b.sym, b.ty, body)?;
        let goes_by_caller = self.f.is_always_inlined && self.f.passes_vectors_its_own_way;
        let (hands_on_narrow_result, has_asm) = (self.f.hands_on_narrow_result, self.f.has_asm);
        self.asm.take_back(changes);
        self.end_late(state);
        self.g.link.labels.truncate(labels);
        let ir = std::mem::replace(&mut self.ir, outer);
        let mut t = Template {
            ir: ir.clone(),
            f,
            size: ir.nodes.n() + ir.stmts.n(),
            bytes_of_variables: ir.vars.all().iter().map(|it| it.size as u64).sum(),
            uses: Vec::new(),
            shape: self.shape_of(b.ty).collect(),
            goes_by_caller,
            hands_on_narrow_result,
            has_asm,
        };
        self.g.spare.push(ir);
        let mut uses = vec![0; t.ir.vars.len()];
        let mut early = true;
        for s in t.ir.stmts.all() {
            if matches!(s.op, S_NOP | S_SCOPE) || f.flags & FN_TOO_DEEP != 0 {
                continue;
            }
            if s.op != S_LABEL && s.op != S_JMP {
                let d = &t.ir.nodes[s.a];
                each_child!(d, t.ir.extra, |c| early &= t.ir.nodes[c].fl & F_SIDE == 0);
                t.survey(&mut uses, s.a, early.then(|| t.count_reads(s.a)), false);
            }
            early = false;
        }
        for i in 0..f.nparams {
            let it = &mut uses[t.ir.extra[f.params + i * 4] as usize];
            *it |= (*it & WRITTEN) * 2;
        }
        t.uses = uses;
        Ok(t)
    }
    #[inline(always)]
    pub(crate) fn inline_candidate(&mut self, callee: Ex) -> Res<Option<Arc<Template>>> {
        let d = self.nd(callee.n);
        if d.op != GADDR {
            return Ok(None);
        }
        let s = &self.g.link.syms[d.a];
        if s.body == 0 {
            return Ok(None);
        }
        // What has never run may have errors, which are not to end the program.
        if self.g.tier.is_optimizing
            && self.g.link.runs_here()
            && !self.g.tier.is_ahead_of_first_call
            && s.fl & G_DEFINED == 0
            && self.g.bodies[s.body].templates == [0; 2]
            && self.g.bodies[s.body].state & B_REFUSED == 0
        {
            return Ok(None);
        }
        self.worth_inlining(s.body)
    }
    #[inline(never)]
    fn worth_inlining(&mut self, body: u32) -> Res<Option<Arc<Template>>> {
        /// The caller may be a recursion, at the end of which the call is made.
        const MOST_BYTES: u64 = 256;
        const MOST_BYTES_OF_WRAPPER: u32 = 256;
        let (b, o) = (self.g.bodies[body], self.g.tuning);
        let unit = self.unit(b.tu);
        let (fl, reserved) = (unit.syms[b.sym].fl, unit.asm.reserved);
        let of_callee = self.features_of(&b);
        let missing = of_callee & !(self.f.features | self.g.features_of_machine);
        let limit = if fl & SF_ALWAYS_INLINE != 0 {
            o.inline_always
        } else {
            o.inline
        };
        let is_wrapper = b.state & B_INLINE != 0
            && b.bytes <= MOST_BYTES_OF_WRAPPER
            && b.dir < self.g.first_system_dir;
        let is_own = |it: &Vec<u8>| it.starts_with(crate::pp::OWN_HEADERS);
        let may_have_to = (fl & SF_ALWAYS_INLINE != 0 || is_wrapper)
            && (self.g.include_dirs.get(b.dir as usize).is_some_and(is_own)
                || self.may_need_constants());
        let before = self.f.flags;
        if fl & SF_ALWAYS_INLINE != 0 && o.counts {
            self.f.flags |= FN_PUTS_OFF;
        }
        let is_unoptimized = (of_callee | self.f.features) & features::UNOPTIMIZED != 0;
        if fl & SF_NOINLINE != 0
            || ((missing != 0 || is_unoptimized) && fl & SF_ALWAYS_INLINE == 0)
            || (!may_have_to && (b.bytes > limit.saturating_mul(24) || b.size > limit))
            || reserved & !self.asm.reserved != 0
            || self.depth == 0
            || self.in_static != 0
            || self.ir.nodes.n() > 200_000
        {
            return Ok(None);
        }
        let unwelcome = if o.counts { FN_LOOPS } else { 0 }
            | if self.g.tier.is_optimizing {
                FN_NO_TIER
            } else {
                0
            };
        let mut template = self.template_of(body)?;
        if fl & SF_ALWAYS_INLINE != 0
            && self.g.has_wide_vectors
            && template.as_ref().is_none_or(|it| it.goes_by_caller)
        {
            self.f.passes_vectors_its_own_way = true;
            template = self.template_for_this_caller(body, template)?;
        }
        let first = self.g.bodies[body].templates[0] as usize;
        let flags = (self.g.templates.get(first.wrapping_sub(1))).map_or(0, |it| it.f.flags);
        const WAITS: u32 = FN_ASM | FN_NEEDS_CONSTANTS;
        // Assembly may leave something in a register, or call the system for what returns twice.
        let has_to = match (fl & SF_ALWAYS_INLINE, self.g.tier.is_optimizing) {
            (0, _) => HAS_TO,
            (_, true) => HAS_TO | HAS_TO_IF_TOLD,
            (_, false) => HAS_TO | HAS_TO_IF_TOLD | FN_ASM,
        };
        let has_asm = fl & SF_ALWAYS_INLINE != 0 && template.as_ref().is_some_and(|it| it.has_asm);
        let template = template.filter(|t| {
            ((t.f.flags | flags) & WAITS != WAITS || b.tu == self.index)
                && ((t.f.flags | flags) & has_to != 0
                    || t.goes_by_caller
                    || (t.size <= limit
                        && t.f.flags & unwelcome == 0
                        && (t.bytes_of_variables <= MOST_BYTES || fl & SF_ALWAYS_INLINE != 0)))
        });
        if template.is_some() {
            self.f.flags &= before | !FN_PUTS_OFF;
        }
        self.f.calls_asm |= has_asm && template.is_none();
        Ok(template)
    }
    pub(crate) extern "C" fn inline_call(&mut self, t: &Template, fty: Ty) -> Res<Ex> {
        let ft = *self.t(fty);
        let ret = ft.base & !3;
        let rmt = self.t(ret).mt;
        self.take_from_frame(t.bytes_of_variables as i64)?;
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
        self.ir.scopes[t.f.scope0 + scope0].begins = Begins::InlinedFunction;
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
        self.next()?;
        let mut arguments = Vec::with_capacity(ft.n as usize);
        let goal = core::mem::take(&mut self.f.goal);
        while self.tok.k() != RP {
            let begin = self.now();
            let a = self.assignment()?;
            let a = self.rv(a)?;
            let i = arguments.len() as u32;
            if i >= ft.n {
                return self.err("too many arguments");
            }
            let pty = self.params[ft.first + i].ty;
            let a = match self.t(pty).mt > V128 {
                true => self.large_argument(a, goal),
                false => a,
            };
            let a = match self.t(pty).mt {
                AGG => self.cast(a, pty)?,
                _ => rvx(self.conv(a, pty)?, pty),
            };
            let kind = match a.k {
                E_MEM => Argument::InTurn,
                _ => Argument::Value,
            };
            arguments.push((a, self.turn_since(begin, kind), t.ir.extra[param + i * 4]));
            if !self.eat(lex::COMMA)? {
                break;
            } else if self.tok.k() == RP {
                return self.err("expression expected");
            }
        }
        if arguments.len() as u32 != ft.n {
            return self.err("too few arguments");
        }
        self.expect(RP)?;
        self.f.goal = goal;
        let (mut rest, mut effects_are_due) = (Use::default(), false);
        for (a, turn, _) in arguments.iter_mut().rev() {
            let waits;
            (a.n, waits) = self.argument_in_turn(a.n, *turn, &mut rest);
            effects_are_due |= waits || a.k == E_MEM;
        }
        let goal = self.use_of_goal(goal);
        let are_all_due = goal.meets(rest);
        let has_effect = |tu: &Tu, a: &Ex| tu.nd(a.n).fl & F_SIDE != 0;
        let last = arguments.iter().rposition(|it| has_effect(self, &it.0));
        // GCC leaves to the caller what has been allocated, and Clang does not.
        let frees = t.f.flags & FN_ALLOCA != 0 && !self.g.options.target.is_linux();
        let may_wait = last.filter(|_| !effects_are_due && !are_all_due && !frees);
        for (i, (a, _, v)) in arguments.iter_mut().enumerate() {
            if has_effect(self, a) && a.k == E_MEM {
                a.n = self.stash(a.n);
            } else if has_effect(self, a) {
                self.pass_to_template(t, *a, [core::mem::take(v), var0, map], may_wait == Some(i))?;
            }
        }
        for (a, turn, v) in arguments.iter_mut().filter(|it| it.2 != 0 && are_all_due) {
            if a.k == E_MEM {
                a.n = self.stash(a.n);
            } else if !self.is_read_when_called(a.n, *turn) {
                self.pass_to_template(t, *a, [core::mem::take(v), var0, map], false)?;
            }
        }
        let begins = self.ir.stmts.n();
        for &(a, _, v) in arguments.iter().filter(|it| it.2 != 0) {
            self.pass_to_template(t, a, [v, var0, map], true)?;
        }
        self.note_action();
        for v in 1..t.f.var1 {
            if self.subst[map + t.ir.vars[v].same] != 0 {
                self.ir.vars[v + var0].same = 0;
            }
        }
        self.f.flags |= t.f.flags & FN_STRICT;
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

        let stack_pointer = frees.then(|| self.variable_with_stack_pointer());
        let mut value = if stmts[real].op == S_RET && rmt != AGG && stack_pointer.is_none() {
            self.f.scope = outer;
            for v in var0 + 1..var0 + t.f.var1 {
                self.ir.vars[v].scope = outer;
            }
            let value = self.clone_node(&c, stmts[real].a);
            // Nothing of the caller may come in between what a function does.
            match self.nd(value) {
                d if d.fl & F_SIDE != 0 && d.op != CALL && rmt != VOID => self.stash(value),
                _ => value,
            }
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
        if let Some(it) = stack_pointer {
            let back = self.restore_stack_pointer(it);
            self.eval(back);
            self.f.flags |= FN_VLA;
        }
        const PASSED_ON: u32 = FN_LOOPS
            | FN_ASM
            | FN_NO_TIER
            | FN_PUTS_OFF
            | FN_MAY_NOT_END
            | FN_ADDS_TO_SET
            | FN_FRAME
            | FN_SAVE_ALL
            | FN_KEEPS_FRAME
            | FN_VLA
            | FN_ALLOCA
            | FN_HIDES_VALUES;
        self.f.flags |= t.f.flags & PASSED_ON | FN_INLINED;
        self.f.has_asm |= t.has_asm;
        self.f.folds = self.f.folds.wrapping_add(1);
        self.subst.truncate(map);
        if rmt == AGG {
            let mut e = Ex {
                fl: X_TEMP,
                ..memx(self.laddr(result, 0), ret)
            };
            if self.is_wide(ret) {
                e = self.load_wide(e);
            }
            self.note_value_of_call(e, begins);
            return Ok(e);
        }
        if t.hands_on_narrow_result && value != 0 {
            value = self.ext(rmt, value);
            let is_alike = ft.fl & TF_AS_ON_WINDOWS == 0 && !self.f.is_as_on_windows;
            if is_alike && self.nd(value).op == EXT {
                self.ir.nodes[value].c = self.kind_of_narrow_result(ret);
            }
        }
        self.note_value_of_call(rvx(value, ret), begins);
        if value == 0 && rmt < AGG {
            let vt = vt_of(rmt);
            return Ok(rvx(
                if vt <= I64 {
                    self.iconst(vt, 0)
                } else {
                    self.fconst(vt, 0.0)
                },
                ret,
            ));
        }
        Ok(rvx(value, ret))
    }
    /// `v` is the parameter.
    fn pass_to_template(&mut self, t: &Template, a: Ex, at: [u32; 3], may_wait: bool) -> Res {
        let [v, var0, map] = at;
        let (uses, new, n, d) = (t.uses[v as usize], v + var0, a.n, *self.nd(a.n));
        self.ir.vars[new].scope = self.f.scope;
        if self.t(a.ty).mt == AGG {
            let to = self.laddr(new, 0);
            if a.k == E_MEM && uses & WRITTEN == 0 && d.op == LADDR && may_wait {
                (self.ir.vars[new].same, self.ir.vars[new].off) = (d.a, d.b as i32);
            }
            let s = self.assign(memx(to, a.ty & !3), a)?;
            return self.discard(s);
        }
        let fixed = uses & WRITTEN == 0 && self.ir.vars[new].fl & V_VOLATILE == 0;
        if fixed
            && (matches!(d.op, CONST | FCONST | LADDR | GADDR)
                || (uses & !BESIDE_READ == ONCE
                    && (uses == ONCE || d.fl & F_SIDE == 0)
                    // Other variables count on the calls of their own function only.
                    && (d.fl & F_CALL == 0 || t.f.var1 - 1 == t.f.nparams)
                    && may_wait)
                || (d.ty > F80 && self.bytes_of_constant(n).is_some()))
        {
            self.subst[map + v] = n;
        } else if uses == 0 {
            self.eval(n);
        } else {
            if fixed
                && may_wait
                && d.op == VAR
                && (self.ir.vars[d.a].reg, d.x) == (NOREG, self.ir.vars[new].mt)
            {
                self.ir.vars[new].same = d.a;
            }
            let s = self.set_var(new, n);
            self.eval(s);
        }
        Ok(())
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
            CONST | FCONST | GADDR | FRAMEADDR | FENCE | TRAP => self.ir.nodes.add(d),
            SETVAR | POSTSET => {
                let (v, it) = (self.clone_node(c, d.b), c.t.ir.vars[d.a]);
                if c.t.f.flags & FN_NEEDS_CONSTANTS != 0
                    && c.t.uses[d.a as usize] & WRITTEN_AGAIN == 0
                    && it.fl & V_VOLATILE == 0
                    && it.reg == NOREG
                    && self.is_const(v)
                {
                    self.subst[c.map + d.a] = v;
                }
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
            ASM if d.x == HAS_CODE => {
                let (ir, mut nodes, mut labels) = (&c.t.ir, Vec::new(), Vec::new());
                each_child!(d, ir.extra, |it| nodes.push(self.clone_node(c, it)));
                for &l in labels_of_asm(&ir.extra, &d) {
                    self.subst[c.seen + resolve(&ir.alias, l)] = 1;
                    labels.push(l + c.label0);
                }
                self.copy_of_asm(d.a, &nodes, &labels)
            }
            INSN => {
                let base = self.args.n();
                each_child!(d, c.t.ir.extra, |it| {
                    let n = self.clone_node(c, it);
                    self.args.push(n)
                });
                for i in 1..self.g.link.patterns.at(d.a).results {
                    (self.args).push(c.t.ir.extra[d.b + d.c + i - 1] + c.var0);
                }
                self.instruction_from(d.a, d.ty, base)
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
                    ADD..=UMULHI => self.bin_with(d.op, d.ty, d.x, a, b),
                    CMP => {
                        let n = self.cmp(d.x & !C_NEG, a, b);
                        if d.c != 0 && self.nd(n).op == CMP {
                            self.ir.nodes[n].c = d.c;
                        }
                        if d.x & C_NEG == 0 { n } else { self.negate(n) }
                    }
                    ir::COMMA => self.comma(a, b),
                    COPY => self.copy(a, b, d.c as i64),
                    STORE => {
                        let s = self.store(d.x, a, b, d.fl & F_VOL != 0);
                        self.ir.nodes[s].c = d.c;
                        s
                    }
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
                    LOAD if d.c == ORDERED => self.load_atomic(d.x, a),
                    LOAD => {
                        if d.fl & F_VOL == 0
                            && let Some(known) = self.constant_at(d.x, a)
                        {
                            return known;
                        }
                        let n = self.load(d.x, a, d.fl & F_VOL != 0);
                        self.ir.nodes[n].c = d.c;
                        n
                    }
                    I2F..=F2F | SQRT => {
                        let n = self.convert(d.op, d.ty, a);
                        if self.nd(n).op == d.op {
                            self.ir.nodes[n].x = d.x;
                        }
                        n
                    }
                    IS_KNOWN => {
                        self.f.flags |= FN_ASKS_WHAT_IS_KNOWN;
                        self.whether_known(a)
                    }
                    ALLOCA => self.alloca(a),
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
struct Cloner<'a> {
    t: &'a Template,
    map: u32,
    var0: u32,
    label0: u32,
    seen: u32,
}
