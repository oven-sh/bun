use mordant_prove::ir::{
    self, Arithmetic, Binary, Block, Cast, Check, Clause, Const, Keyword, Overflow, Projection,
    Statement,
};
use rustc_middle::mir::visit::Visitor;
use rustc_middle::mir::{
    AggregateKind, AssertKind, BasicBlock, BasicBlockData, BinOp, Body, BorrowKind, CallSource,
    CastKind, Location, NonDivergingIntrinsic, Operand, Place, ProjectionElem, RawPtrKind,
    RuntimeChecks, Rvalue, StatementKind, Terminator, TerminatorKind, UnOp, VarDebugInfoContents,
};
use rustc_middle::ty::adjustment::PointerCoercion;
use rustc_middle::ty::{self, EarlyBinder, Instance, InstanceKind, ShimKind, Ty, TyCtxt};
use rustc_span::{Span, Spanned, SyntaxContext};

use super::simplify::simplify;
use super::{Lowering, Unsupported, env, origin, path};

/// The state of lowering one function.
pub(super) struct BodyLowering<'a, 'tcx> {
    pub(super) lowering: &'a mut Lowering<'tcx>,
    body: &'a Body<'tcx>,
    instance: Instance<'tcx>,
    /// The `requires` and `ensures` clauses.
    clauses: Vec<Clause>,
}

impl<'tcx> Lowering<'tcx> {
    pub(super) fn body(
        &mut self,
        instance: Instance<'tcx>,
        id: ir::FnId,
        function: &mut ir::Function,
    ) {
        let tcx = self.tcx;
        let generic = EarlyBinder::bind(tcx, tcx.instance_mir(instance.def).clone());
        let Ok(body) =
            instance.try_instantiate_mir_and_normalize_erasing_regions(tcx, env(), generic)
        else {
            return;
        };
        if is_known(tcx, &body) {
            return;
        }
        let last = self.last_contract_block(instance, id, &body, function);
        let def = instance.def_id();
        let around = if self.is_in_clause(def) {
            def
        } else {
            tcx.typeck_root_def_id(def)
        };
        let is_unsafe = last.is_none()
            && matches!(instance.def, InstanceKind::Item(_))
            && !(origin::is_std(tcx, def) || function.is_std || origin::is_ghost(tcx, def.krate))
            && (function.is_unsafe
                || tcx.codegen_fn_attrs(def).linkage.is_some()
                || origin::may_be_unsafe(tcx, around));
        function.params = body.arg_count;
        let kinds = body.local_decls.iter();
        function.locals = kinds.map(|it| (self.type_id(it.ty), None)).collect();
        for name in &body.var_debug_info {
            if let VarDebugInfoContents::Place(place) = name.value
                && let Some(local) = place.as_local().filter(|_| name.composite.is_none())
            {
                let known = &mut function.locals[local.as_usize()].1;
                known.get_or_insert_with(|| name.name.to_string());
            }
        }
        let mut reader = BodyLowering {
            lowering: self,
            body: &body,
            instance,
            clauses: Vec::new(),
        };
        let mut blocks = simplify(reader.blocks(last));
        if is_unsafe {
            let why = Unsupported(
                "`unsafe`, `#[linkage]`, or a macro from another crate that may expand to them",
            );
            let marker = reader.opaque(why, (function.at, false), |_| {});
            blocks[0].statements.insert(0, marker);
        }
        if last.is_none() && differs_at_compile_time(tcx, instance) {
            let why = reader.unsupported_message(Unsupported("`const_eval_select`"));
            blocks[0].statements.push(Statement::Unsupported(why));
        }
        function.blocks = Some(blocks);
        function.clauses = reader.clauses;
    }
}

/// rustc replaces `const_eval_select` with one call at run time and another at compile time.
fn differs_at_compile_time<'tcx>(tcx: TyCtxt<'tcx>, instance: Instance<'tcx>) -> bool {
    let InstanceKind::Item(def) = instance.def else {
        return false;
    };
    let calls = |body: &'tcx Body<'tcx>| {
        (body.basic_blocks.iter()).filter_map(|it| match &it.terminator().kind {
            TerminatorKind::Call { func, fn_span, .. }
            | TerminatorKind::TailCall { func, fn_span, .. } => {
                Some((func.const_fn_def()?, *fn_span))
            }
            _ => None,
        })
    };
    if !tcx.is_const_fn(def) || tcx.is_constructor(def) || origin::is_std(tcx, def) {
        return false;
    }
    // Optimizations only remove calls.
    let mut at_compile_time = calls(tcx.mir_for_ctfe(def));
    !calls(tcx.optimized_mir(def)).all(|call| at_compile_time.any(|it| it == call))
}

/// Whether it is a function of the ghost crate that is built into the prover.
fn is_known<'tcx>(tcx: TyCtxt<'tcx>, body: &Body<'tcx>) -> bool {
    let TerminatorKind::Call { func, .. } = &body[BasicBlock::ZERO].terminator().kind else {
        return false;
    };
    (func.const_fn_def()).is_some_and(|(it, _)| {
        origin::is_ghost(tcx, it.krate) && tcx.item_name(it).as_str() == "known"
    })
}

fn unsupported_block(why: &str) -> Block {
    Block {
        statements: vec![Statement::Unsupported(why.to_string())],
        terminator: ir::Terminator::Abort,
    }
}

impl<'tcx> BodyLowering<'_, 'tcx> {
    pub(super) fn unsupported_message(&self, Unsupported(what): Unsupported) -> String {
        let function = path(self.lowering.tcx, self.instance.def_id());
        format!("{what}, in `{function}`")
    }

    /// The blocks that are reachable without unwinding and without passing `last`.
    fn blocks(&mut self, last: Option<BasicBlock>) -> Vec<Block> {
        let all = &self.body.basic_blocks;
        let mut blocks: Vec<Option<Block>> = all.iter().map(|_| None).collect();
        let mut left = vec![BasicBlock::ZERO];
        while let Some(at) = left.pop() {
            if blocks[at.as_usize()].is_none() {
                let block = self.block(&all[at]);
                if Some(at) != last {
                    let next = block.terminator.successors();
                    left.extend(next.into_iter().map(BasicBlock::from_usize));
                }
                blocks[at.as_usize()] = Some(block);
            }
        }
        let or_stop = |it: Option<Block>| {
            it.unwrap_or_else(|| {
                unsupported_block("a body that is trusted or verified in its own crate")
            })
        };
        blocks.into_iter().map(or_stop).collect()
    }

    fn block(&mut self, data: &BasicBlockData<'tcx>) -> Block {
        let mut statements = Vec::new();
        for statement in &data.statements {
            let at = self.lowering.span(statement.source_info.span);
            match self.statement(&statement.kind, at) {
                Ok(read) => statements.extend(read),
                Err(why) => statements.push(self.opaque(why, (at, false), |it| {
                    it.visit_statement(statement, Location::START);
                })),
            }
        }
        let terminator = self.terminator(data, &mut statements);
        let terminator = terminator.unwrap_or_else(|why| {
            let terminator = data.terminator();
            let next = terminator.successors();
            let next: Vec<_> = next.filter(|&it| !self.body[it].is_cleanup).collect();
            if let (TerminatorKind::InlineAsm { .. } | TerminatorKind::Drop { .. }, &[next]) =
                (&terminator.kind, &next[..])
            {
                let at = self.lowering.span(terminator.source_info.span);
                statements.push(self.opaque(why, (at, true), |it| {
                    it.visit_terminator(terminator, Location::START);
                }));
                return ir::Terminator::Goto(next.as_usize());
            }
            statements.push(Statement::Unsupported(self.unsupported_message(why)));
            ir::Terminator::Abort
        });
        Block {
            statements,
            terminator,
        }
    }

    fn statement(
        &mut self,
        kind: &StatementKind<'tcx>,
        at: ir::SpanId,
    ) -> Result<Option<Statement>, Unsupported> {
        Ok(Some(match kind {
            StatementKind::Assign(both) => {
                let value = self.rvalue(&both.1)?;
                Statement::Assign(self.place(both.0)?, value, at)
            }
            StatementKind::SetDiscriminant { .. } => {
                return Err(Unsupported("an enum that is initialized field by field"));
            }
            StatementKind::Intrinsic(intrinsic) => match &**intrinsic {
                NonDivergingIntrinsic::Assume(fact) => Statement::Assume(self.operand(fact)?),
                NonDivergingIntrinsic::CopyNonOverlapping(_) => {
                    return Err(Unsupported("a raw pointer"));
                }
            },
            StatementKind::StorageLive(_)
            | StatementKind::StorageDead(_)
            | StatementKind::FakeRead(_)
            | StatementKind::PlaceMention(_)
            | StatementKind::AscribeUserType(..)
            | StatementKind::Coverage(_)
            | StatementKind::ConstEvalCounter
            | StatementKind::Nop
            | StatementKind::BackwardIncompatibleDropHint { .. } => return Ok(None),
        }))
    }

    fn type_of(&self, place: Place<'tcx>) -> Ty<'tcx> {
        place.ty(self.body, self.lowering.tcx).ty
    }

    pub(super) fn place(&mut self, place: Place<'tcx>) -> Result<ir::Place, Unsupported> {
        let mut projections = Vec::new();
        for (base, step) in place.iter_projections() {
            if let ProjectionElem::Field(..) | ProjectionElem::Downcast(..) = step {
                self.lowering
                    .check_fields_visible(base.ty(self.body, self.lowering.tcx).ty)?;
            }
            projections.push(match step {
                ProjectionElem::Deref => Projection::Deref,
                ProjectionElem::Field(field, of) => {
                    Projection::Field(field.as_usize(), self.lowering.type_id(of))
                }
                ProjectionElem::Index(local) => Projection::Index(local.as_usize()),
                ProjectionElem::ConstantIndex {
                    offset, from_end, ..
                } => Projection::ConstIndex { offset, from_end },
                ProjectionElem::Subslice { from, to, from_end } => {
                    Projection::Subslice { from, to, from_end }
                }
                ProjectionElem::Downcast(_, variant) => Projection::Downcast(variant.as_usize()),
                ProjectionElem::OpaqueCast(_)
                | ProjectionElem::UnwrapUnsafeBinder(_)
                | ProjectionElem::PhantomDeref => {
                    return Err(Unsupported("an unstable kind of place expression"));
                }
            });
        }
        Ok(ir::Place {
            local: place.local.as_usize(),
            projections,
            ty: self.lowering.type_id(self.type_of(place)),
        })
    }

    fn operand(&mut self, operand: &Operand<'tcx>) -> Result<ir::Operand, Unsupported> {
        let tcx = self.lowering.tcx;
        Ok(match operand {
            Operand::Copy(place) => ir::Operand::Copy(self.place(*place)?),
            Operand::Move(place) => ir::Operand::Move(self.place(*place)?),
            Operand::Constant(constant) => self.lowering.constant(constant),
            // Overflow checks are on under `prove`, whatever the release build uses.
            Operand::RuntimeChecks(check)
                if matches!(check, RuntimeChecks::OverflowChecks)
                    || !origin::is_std(tcx, self.instance.def_id()) =>
            {
                return Err(Unsupported(
                    "code that depends on which run-time checks are compiled in",
                ));
            }
            Operand::RuntimeChecks(check) => ir::Operand::Const(
                Const::Bool(check.value(tcx.sess)),
                self.lowering.type_id(tcx.types.bool),
            ),
        })
    }

    fn operands<'b>(
        &mut self,
        all: impl Iterator<Item = &'b Operand<'tcx>>,
    ) -> Result<Vec<ir::Operand>, Unsupported>
    where
        'tcx: 'b,
    {
        all.map(|it| self.operand(it)).collect()
    }

    /// The `Box`, if the cast extracts the pointer from one.
    fn box_of_cast(&self, from: &Operand<'tcx>, to: Ty<'tcx>) -> Option<Place<'tcx>> {
        let tcx = self.lowering.tcx;
        let mut place = from.place().filter(|_| to.is_raw_ptr())?.as_ref();
        while place.ty(self.body, tcx).ty.boxed_ty() != to.builtin_deref(true) {
            match place.last_projection()? {
                (base, ProjectionElem::Field(field, _)) if field.as_usize() == 0 => place = base,
                _ => return None,
            }
        }
        Some(place.to_place(tcx))
    }

    fn rvalue(&mut self, value: &Rvalue<'tcx>) -> Result<ir::Rvalue, Unsupported> {
        let tcx = self.lowering.tcx;
        Ok(match value {
            Rvalue::Use(operand, _) => ir::Rvalue::Use(self.operand(operand)?),
            Rvalue::CopyForDeref(place) => ir::Rvalue::Use(ir::Operand::Copy(self.place(*place)?)),
            Rvalue::Repeat(item, count) => {
                let count = count.try_to_target_usize(tcx);
                ir::Rvalue::Repeat(
                    self.operand(item)?,
                    count.ok_or(Unsupported("an array of unknown length"))?,
                )
            }
            Rvalue::Ref(_, how, place) => ir::Rvalue::Ref {
                place: self.place(*place)?,
                mutable: matches!(how, BorrowKind::Mut { .. }),
            },
            Rvalue::RawPtr(RawPtrKind::FakeForPtrMetadata, place) => {
                ir::Rvalue::SliceAddress(self.place(*place)?)
            }
            Rvalue::Cast(CastKind::BoxDerefTransmute | CastKind::Transmute, from, to)
                if let Some(boxed) = self.box_of_cast(from, *to) =>
            {
                ir::Rvalue::BoxDeref(self.place(boxed)?)
            }
            Rvalue::Cast(_, from, to)
                if self.lowering.contains_callable(from.ty(self.body, tcx))
                    && !self.lowering.contains_callable(*to) =>
            {
                return Err(Unsupported(
                    "casting a function or closure to a pointer or `dyn`",
                ));
            }
            Rvalue::Cast(kind, from, to) => {
                ir::Rvalue::Cast(cast(*kind), self.operand(from)?, self.lowering.type_id(*to))
            }
            Rvalue::BinaryOp(operator, both) => ir::Rvalue::Binary(
                binary(*operator).ok_or(Unsupported("a raw pointer"))?,
                self.operand(&both.0)?,
                self.operand(&both.1)?,
            ),
            Rvalue::UnaryOp(UnOp::Not, operand) => ir::Rvalue::Not(self.operand(operand)?),
            Rvalue::UnaryOp(UnOp::Neg, operand) => ir::Rvalue::Neg(self.operand(operand)?),
            Rvalue::UnaryOp(UnOp::PtrMetadata, operand) => {
                ir::Rvalue::Length(self.operand(operand)?)
            }
            Rvalue::Discriminant(place) => {
                self.lowering.check_fields_visible(self.type_of(*place))?;
                ir::Rvalue::Discriminant(self.place(*place)?)
            }
            Rvalue::Aggregate(kind, parts) => {
                let of = value.ty(self.body, tcx);
                self.lowering.check_fields_visible(of)?;
                let variant = match **kind {
                    AggregateKind::Adt(_, variant, _, _, None) => variant.as_usize(),
                    AggregateKind::Array(_) | AggregateKind::Tuple | AggregateKind::Closure(..) => {
                        0
                    }
                    _ => return Err(Unsupported("a union, a raw pointer or an `async` block")),
                };
                ir::Rvalue::Aggregate {
                    ty: self.lowering.type_id(of),
                    variant,
                    parts: self.operands(parts.iter())?,
                }
            }
            Rvalue::RawPtr(_, place) => ir::Rvalue::Address(self.place(*place)?),
            Rvalue::ThreadLocalRef(_) => return Err(Unsupported("a thread-local value")),
            Rvalue::WrapUnsafeBinder(..) | Rvalue::Reborrow(..) => {
                return Err(Unsupported("an unstable kind of expression"));
            }
        })
    }

    fn terminator(
        &mut self,
        data: &BasicBlockData<'tcx>,
        statements: &mut Vec<Statement>,
    ) -> Result<ir::Terminator, Unsupported> {
        let (tcx, terminator) = (self.lowering.tcx, data.terminator());
        Ok(match &terminator.kind {
            TerminatorKind::Goto { target: to, .. }
            | TerminatorKind::FalseEdge {
                real_target: to, ..
            }
            | TerminatorKind::FalseUnwind {
                real_target: to, ..
            } => ir::Terminator::Goto(to.as_usize()),
            TerminatorKind::SwitchInt { discr, targets } => {
                let on = self.operand(discr)?;
                let mut exits = data.mono_successors(tcx, self.instance);
                if let (Some(only), None) = (exits.next(), exits.next()) {
                    return Ok(ir::Terminator::Goto(only.as_usize()));
                }
                ir::Terminator::Switch {
                    on,
                    cases: targets
                        .iter()
                        .map(|(bits, to)| (bits, to.as_usize()))
                        .collect(),
                    otherwise: targets.otherwise().as_usize(),
                }
            }
            TerminatorKind::Return => ir::Terminator::Return,
            TerminatorKind::Unreachable => ir::Terminator::Unreachable,
            TerminatorKind::UnwindResume | TerminatorKind::UnwindTerminate(_) => {
                ir::Terminator::Abort
            }
            TerminatorKind::Drop { place, target, .. } => {
                let of = self.lowering.model_outermost(self.type_of(*place));
                match Instance::resolve_drop_glue(tcx, of) {
                    _ if of.is_trait() => return Err(Unsupported("dropping a `dyn` value")),
                    glue if drops_nothing(glue) => ir::Terminator::Goto(target.as_usize()),
                    glue => ir::Terminator::Drop {
                        place: self.place(*place)?,
                        glue: self.lowering.function_id(glue),
                        to: target.as_usize(),
                    },
                }
            }
            // A normal build may copy the value instead of calling `clone`.
            TerminatorKind::Call {
                call_source: CallSource::Use,
                ..
            } => return Err(Unsupported("`.use`")),
            TerminatorKind::Call {
                func,
                args,
                destination,
                target,
                ..
            } => {
                let to = target.map(BasicBlock::as_usize);
                self.call(terminator, (func, args), (*destination, to), statements)?
            }
            TerminatorKind::Assert { msg, target, .. }
                if msg.is_optional_overflow_check() && !tcx.sess.overflow_checks() =>
            {
                ir::Terminator::Goto(target.as_usize())
            }
            TerminatorKind::Assert {
                cond,
                expected,
                msg,
                target,
                ..
            } => ir::Terminator::Assert {
                test: self.operand(cond)?,
                expected: *expected,
                check: check(msg),
                to: target.as_usize(),
                at: self.lowering.span(terminator.source_info.span),
            },
            TerminatorKind::TailCall { .. }
            | TerminatorKind::Yield { .. }
            | TerminatorKind::CoroutineDrop
            | TerminatorKind::InlineAsm { .. } => {
                return Err(Unsupported("`asm!`, `become` or `async`"));
            }
        })
    }

    fn call(
        &mut self,
        terminator: &Terminator<'tcx>,
        (func, args): (&Operand<'tcx>, &[Spanned<Operand<'tcx>>]),
        (destination, to): (Place<'tcx>, Option<ir::BlockId>),
        statements: &mut Vec<Statement>,
    ) -> Result<ir::Terminator, Unsupported> {
        let tcx = self.lowering.tcx;
        let callee = match *func.ty(self.body, tcx).kind() {
            ty::FnDef(def, args) => {
                let args = args.no_bound_vars();
                let resolved =
                    args.and_then(|it| Instance::try_resolve(tcx, env(), def, it).ok()?);
                Some(resolved.ok_or(Unsupported("a call that doesn't resolve to one function"))?)
            }
            _ => None,
        };
        if let (Some(callee), Some(to)) = (callee, to) {
            if drops_nothing(callee) {
                return Ok(ir::Terminator::Goto(to));
            }
            // The name of the marker function has the span of the attribute.
            let at = func.span(self.body).with_ctxt(SyntaxContext::root());
            if let Some(keyword) = origin::keyword(tcx, terminator) {
                statements.extend(self.clause(keyword, at, args)?);
                return Ok(ir::Terminator::Goto(to));
            }
        }
        if let Some(ghost) = callee.filter(|it| origin::is_ghost(tcx, it.def_id().krate)) {
            let closures = ghost.args.types().filter_map(|it| match *it.kind() {
                ty::Closure(def, _) => Some(def),
                _ => None,
            });
            let clauses = closures.filter(|&it| origin::is_from_attribute(tcx, tcx.def_span(it)));
            self.lowering.clauses.extend(clauses);
        }
        let is_closure = |it: Instance<'_>| matches!(it.def, InstanceKind::Item(def) if tcx.is_closure_like(def));
        Ok(ir::Terminator::Call {
            callee: callee.map(|it| self.lowering.function_id(it)),
            args: self.operands(args.iter().map(|it| &it.node))?,
            tupled: callee.is_some_and(is_closure),
            dest: self.place(destination)?,
            to,
            at: self.lowering.span(terminator.source_info.span),
        })
    }

    /// `None` for `requires` and `ensures`, which capture nothing and are recorded on the function.
    fn clause(
        &mut self,
        keyword: Keyword,
        at: Span,
        args: &[Spanned<Operand<'tcx>>],
    ) -> Result<Option<Statement>, Unsupported> {
        let closure = args.iter().map(|it| &it.node).next();
        let closure = closure.ok_or(Unsupported("an empty attribute"))?;
        let of = closure.ty(self.body, self.lowering.tcx);
        let clause = self.lowering.clause(keyword, of, self.body, at)?;
        if let Keyword::Requires | Keyword::Ensures = keyword {
            self.clauses.push(clause);
            return Ok(None);
        }
        Ok(Some(Statement::Clause(clause, self.operand(closure)?)))
    }
}

fn drops_nothing(instance: Instance<'_>) -> bool {
    matches!(
        instance.def,
        InstanceKind::Shim(ShimKind::DropGlue(_, None))
    )
}

fn cast(kind: CastKind) -> Cast {
    match kind {
        CastKind::IntToInt => Cast::IntToInt,
        CastKind::PointerCoercion(PointerCoercion::Unsize, _) => Cast::Unsize,
        CastKind::Subtype => Cast::Subtype,
        CastKind::Transmute => Cast::Transmute,
        CastKind::FloatToInt | CastKind::FloatToFloat | CastKind::IntToFloat => Cast::WithFloat,
        _ => Cast::Other,
    }
}

fn binary(operator: BinOp) -> Option<Binary> {
    use Arithmetic::{Add, Mul, Sub};
    use Overflow::{Checked, Undefined, Wraps};
    Some(match operator {
        BinOp::Add => Binary::Arithmetic(Add, Wraps),
        BinOp::AddUnchecked => Binary::Arithmetic(Add, Undefined),
        BinOp::AddWithOverflow => Binary::Arithmetic(Add, Checked),
        BinOp::Sub => Binary::Arithmetic(Sub, Wraps),
        BinOp::SubUnchecked => Binary::Arithmetic(Sub, Undefined),
        BinOp::SubWithOverflow => Binary::Arithmetic(Sub, Checked),
        BinOp::Mul => Binary::Arithmetic(Mul, Wraps),
        BinOp::MulUnchecked => Binary::Arithmetic(Mul, Undefined),
        BinOp::MulWithOverflow => Binary::Arithmetic(Mul, Checked),
        BinOp::Div => Binary::Div,
        BinOp::Rem => Binary::Rem,
        BinOp::BitXor => Binary::BitXor,
        BinOp::BitAnd => Binary::BitAnd,
        BinOp::BitOr => Binary::BitOr,
        BinOp::Shl => Binary::Shl { unchecked: false },
        BinOp::ShlUnchecked => Binary::Shl { unchecked: true },
        BinOp::Shr => Binary::Shr { unchecked: false },
        BinOp::ShrUnchecked => Binary::Shr { unchecked: true },
        BinOp::Eq => Binary::Eq,
        BinOp::Ne => Binary::Ne,
        BinOp::Lt => Binary::Lt,
        BinOp::Le => Binary::Le,
        BinOp::Gt => Binary::Gt,
        BinOp::Ge => Binary::Ge,
        BinOp::Cmp => Binary::Cmp,
        BinOp::Offset => return None,
    })
}

fn check<T>(kind: &AssertKind<T>) -> Check {
    match kind {
        AssertKind::BoundsCheck { .. } => Check::Bounds,
        _ if kind.is_optional_overflow_check() => Check::Overflow,
        AssertKind::Overflow(..) => Check::Quotient,
        AssertKind::DivisionByZero(_) | AssertKind::RemainderByZero(_) => Check::Divisor,
        _ => Check::Other,
    }
}
