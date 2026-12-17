//! MIR to the world's control flow.

use mordant_world::ir::{self, Value};
use rustc_index::IndexVec;
use rustc_index::bit_set::DenseBitSet;
use rustc_middle::mir::{self, BasicBlock, Body, Local, Operand, Place, ProjectionElem, Rvalue};
use rustc_middle::ty::adjustment::PointerCoercion;
use rustc_middle::ty::{self, InstanceKind, ShimKind, TypingEnv};

use super::items::{Recorder, mutability};

struct Lowering<'a, 'tcx> {
    to: &'a mut Recorder<'tcx>,
    env: TypingEnv<'tcx>,
    promoted: Vec<Value>,
    borrowed: DenseBitSet<Local>,
    /// Whether another build can give other arguments for `const` parameters.
    varies: bool,
    /// A block after those of the body, which returns.
    after_tail_call: ir::Block,
}

impl<'tcx> Recorder<'tcx> {
    pub(super) fn body(&mut self, body: &Body<'tcx>, promoted: &[Body<'tcx>]) -> ir::Body {
        let (mut values, mut unfolded) = (Vec::new(), Vec::new());
        for constant in promoted {
            values.push(self.fold_promoted(constant).unwrap_or_else(|| {
                unfolded.push(self.body(constant, &[]));
                Value::Promoted(unfolded.len() as u32 - 1)
            }));
        }
        let mut names: IndexVec<Local, Option<ir::Sym>> =
            IndexVec::from_elem(None, &body.local_decls);
        let mut lowering = Lowering {
            env: body.typing_env(self.tcx),
            varies: self.vary_arguments.contains(&body.source.def_id()),
            to: self,
            promoted: values,
            borrowed: rustc_mir_dataflow::impls::borrowed_locals(body),
            after_tail_call: body.basic_blocks.len() as ir::Block,
        };
        let mut captures = Vec::new();
        for var in &body.var_debug_info {
            if let mir::VarDebugInfoContents::Place(place) = var.value {
                let name = lowering.to.sym(var.name.as_str());
                match place.as_local() {
                    Some(local) => names[local] = Some(name),
                    None => captures.push((name, lowering.place(place))),
                }
            }
        }
        let blocks = lowering.blocks(body);
        let local = |(local, decl): (Local, &mir::LocalDecl<'tcx>)| ir::LocalDecl {
            ty: self.ty(decl.ty),
            name: names[local],
            span: match names[local].is_some() || local.as_usize() <= body.arg_count {
                true => self.span(decl.source_info.span),
                false => ir::Span::default(),
            },
        };
        ir::Body {
            arg_count: body.arg_count as u32,
            locals: body.local_decls.iter_enumerated().map(local).collect(),
            captures: captures.into_boxed_slice(),
            blocks,
            promoted: unfolded.into_boxed_slice(),
        }
    }
}

impl<'tcx> Lowering<'_, 'tcx> {
    /// The blocks that can run without a panic, in their order.
    fn blocks(&mut self, body: &Body<'tcx>) -> Box<[ir::BlockData]> {
        let mut lowered: Vec<Option<ir::BlockData>> = vec![None; body.basic_blocks.len() + 1];
        let mut queue = vec![0];
        while let Some(block) = queue.pop() {
            if lowered[block as usize].is_none() {
                let data = match body.basic_blocks.get(BasicBlock::from_u32(block)) {
                    Some(data) => self.block(data),
                    None => ir::BlockData {
                        stmts: Box::default(),
                        term: ir::Term::Return,
                        span: ir::Span::default(),
                    },
                };
                queue.extend(data.term.successors());
                lowered[block as usize] = Some(data);
            }
        }
        let mut next = 0..;
        let numbers: Vec<u32> = (lowered.iter())
            .map(|it| it.as_ref().and_then(|_| next.next()).unwrap_or(u32::MAX))
            .collect();
        let renumber = |mut data: ir::BlockData| {
            data.term.renumber(|block| numbers[block as usize]);
            data
        };
        lowered.into_iter().flatten().map(renumber).collect()
    }

    fn block(&mut self, data: &mir::BasicBlockData<'tcx>) -> ir::BlockData {
        let stmts = data.statements.iter().filter_map(|it| self.stmt(it));
        let stmts: Box<[ir::Stmt]> = stmts.collect();
        let mut term = self.term(data.terminator());
        let span = self.to.span(data.terminator().source_info.span);
        if let ir::Term::Switch {
            on,
            arms,
            otherwise,
        } = &term
            && let Some(decided) = decided(on, &stmts, span)
        {
            let arm = arms.iter().find(|arm| arm.0 == decided.value);
            term = ir::Term::Goto(arm.map_or(*otherwise, |arm| arm.1), Some(decided));
        }
        ir::BlockData { stmts, term, span }
    }

    fn stmt(&mut self, stmt: &mir::Statement<'tcx>) -> Option<ir::Stmt> {
        let kind = match &stmt.kind {
            mir::StatementKind::Assign(assign) => {
                ir::StmtKind::Assign(self.place(assign.0), self.rvalue(&assign.1))
            }
            mir::StatementKind::SetDiscriminant {
                place,
                variant_index,
            } => ir::StmtKind::SetDiscriminant(self.place(**place), variant_index.as_u32()),
            mir::StatementKind::StorageDead(local) if self.borrowed.contains(*local) => {
                ir::StmtKind::StorageDead(local.as_u32())
            }
            mir::StatementKind::Intrinsic(intrinsic) => match &**intrinsic {
                mir::NonDivergingIntrinsic::CopyNonOverlapping(copy) => {
                    ir::StmtKind::CopyNonOverlapping(
                        self.operand(&copy.src),
                        self.operand(&copy.dst),
                        self.operand(&copy.count),
                    )
                }
                mir::NonDivergingIntrinsic::Assume(_) => return None,
            },
            _ => return None,
        };
        Some(ir::Stmt {
            span: self.to.span(stmt.source_info.span),
            kind,
        })
    }

    fn term(&mut self, term: &mir::Terminator<'tcx>) -> ir::Term {
        use mir::TerminatorKind as T;
        match &term.kind {
            T::Goto { target: to, .. }
            | T::FalseEdge {
                real_target: to, ..
            }
            | T::FalseUnwind {
                real_target: to, ..
            } => ir::Term::Goto(to.as_u32(), None),
            T::SwitchInt { discr, targets } => ir::Term::Switch {
                on: self.operand(discr),
                arms: targets.iter().map(|(n, to)| (n, to.as_u32())).collect(),
                otherwise: targets.otherwise().as_u32(),
            },
            T::Return | T::CoroutineDrop => ir::Term::Return,
            T::Unreachable | T::UnwindResume | T::UnwindTerminate(_) => ir::Term::Unreachable,
            T::Drop { place, target, .. } => ir::Term::Drop {
                place: self.place(*place),
                to: target.as_u32(),
            },
            T::Call {
                func,
                args,
                destination,
                target,
                ..
            } => ir::Term::Call {
                callee: self.callee(func),
                args: args.iter().map(|it| self.operand(&it.node)).collect(),
                dest: self.place(*destination),
                to: target.map(BasicBlock::as_u32),
            },
            T::TailCall { func, args, .. } => ir::Term::Call {
                callee: self.callee(func),
                args: args.iter().map(|it| self.operand(&it.node)).collect(),
                dest: self.place(Place::return_place()),
                to: Some(self.after_tail_call),
            },
            T::Assert {
                cond,
                expected,
                msg,
                target,
                ..
            } => ir::Term::Assert {
                cond: self.operand(cond),
                expected: *expected,
                kind: match &**msg {
                    mir::AssertKind::BoundsCheck { len, index } => ir::AssertKind::Bounds {
                        len: self.operand(len),
                        index: self.operand(index),
                    },
                    mir::AssertKind::Overflow(..) | mir::AssertKind::OverflowNeg(_) => {
                        ir::AssertKind::Overflow
                    }
                    mir::AssertKind::DivisionByZero(_) | mir::AssertKind::RemainderByZero(_) => {
                        ir::AssertKind::DivideByZero
                    }
                    _ => ir::AssertKind::Other,
                },
                to: target.as_u32(),
            },
            T::Yield { resume, .. } => ir::Term::Opaque(Box::new([resume.as_u32()])),
            T::InlineAsm { targets, .. } => {
                ir::Term::Opaque(targets.iter().map(|to| to.as_u32()).collect())
            }
        }
    }

    fn callee(&mut self, func: &Operand<'tcx>) -> ir::Callee {
        let Some((id, args)) = func.const_fn_def() else {
            return ir::Callee::Pointer(self.operand(func));
        };
        let tcx = self.to.tcx;
        let resolved =
            match tcx.trait_of_assoc(id) {
                None => Some(id),
                Some(_) => crate::call_graph::resolve_instance(tcx, self.env, id, args).and_then(
                    |instance| match instance.def {
                        InstanceKind::Item(item)
                        | InstanceKind::Shim(ShimKind::ClosureOnce { closure: item, .. }) => {
                            Some(item)
                        }
                        InstanceKind::Shim(ShimKind::FnPtr(_, ty)) => match *ty.kind() {
                            ty::FnDef(item, _) => Some(item),
                            _ => None,
                        },
                        _ => None,
                    },
                ),
            };
        let mut args = self.to.args(args);
        for arg in args.iter_mut().filter(|it| matches!(it, ir::Arg::Const(_))) {
            *arg = if self.varies { ir::Arg::Unknown } else { *arg };
        }
        ir::Callee::Fn {
            def: self.to.def(id),
            args,
            resolved: resolved.map(|item| self.to.def(item)),
        }
    }

    fn place(&mut self, place: Place<'tcx>) -> ir::Place {
        let proj = |elem: mir::PlaceElem<'tcx>| match elem {
            ProjectionElem::Deref | ProjectionElem::PhantomDeref => ir::Proj::Deref,
            ProjectionElem::Field(index, ty) => ir::Proj::Field(index.as_u32(), self.to.ty(ty)),
            ProjectionElem::Index(by) => ir::Proj::Index(by.as_u32()),
            ProjectionElem::ConstantIndex {
                offset, from_end, ..
            } => ir::Proj::ConstIndex { offset, from_end },
            ProjectionElem::Subslice { from, to, from_end } => {
                ir::Proj::Subslice { from, to, from_end }
            }
            ProjectionElem::Downcast(_, variant) => ir::Proj::Downcast(variant.as_u32()),
            ProjectionElem::OpaqueCast(ty) | ProjectionElem::UnwrapUnsafeBinder(ty) => {
                ir::Proj::Cast(self.to.ty(ty))
            }
        };
        ir::Place {
            local: place.local.as_u32(),
            proj: place.projection.iter().map(proj).collect(),
        }
    }

    fn operand(&mut self, operand: &Operand<'tcx>) -> ir::Operand {
        match operand {
            Operand::Copy(place) => ir::Operand::Copy(self.place(*place)),
            Operand::Move(place) => ir::Operand::Move(self.place(*place)),
            Operand::Constant(c) => {
                ir::Operand::Const(Box::new(self.to.constant(c, &self.promoted)))
            }
            Operand::RuntimeChecks(_) => ir::Operand::Const(Box::new(ir::Const {
                ty: self.to.ty(self.to.tcx.types.bool),
                item: None,
                args: Box::default(),
                value: Value::Int(0),
            })),
        }
    }

    fn rvalue(&mut self, rvalue: &Rvalue<'tcx>) -> ir::Rvalue {
        match rvalue {
            Rvalue::Use(it, _) | Rvalue::WrapUnsafeBinder(it, _) => {
                ir::Rvalue::Use(self.operand(it))
            }
            Rvalue::CopyForDeref(place) | Rvalue::Reborrow(_, _, place) => {
                ir::Rvalue::Use(ir::Operand::Copy(self.place(*place)))
            }
            Rvalue::Repeat(it, _) => ir::Rvalue::Repeat(self.operand(it)),
            Rvalue::Ref(_, kind, place) => {
                ir::Rvalue::Ref(mutability(kind.to_mutbl_lossy()), self.place(*place))
            }
            Rvalue::RawPtr(kind, place) => {
                ir::Rvalue::RawPtr(mutability(kind.to_mutbl_lossy()), self.place(*place))
            }
            Rvalue::ThreadLocalRef(id) => ir::Rvalue::ThreadLocal(self.to.def(*id)),
            Rvalue::Cast(kind, it, to) => {
                ir::Rvalue::Cast(cast(*kind), self.operand(it), self.to.ty(*to))
            }
            Rvalue::BinaryOp(op, operands) => ir::Rvalue::Binary(
                bin_op(*op),
                self.operand(&operands.0),
                self.operand(&operands.1),
            ),
            Rvalue::UnaryOp(op, it) => {
                let op = match op {
                    mir::UnOp::Not => ir::UnOp::Not,
                    mir::UnOp::Neg => ir::UnOp::Neg,
                    mir::UnOp::PtrMetadata => ir::UnOp::PtrMetadata,
                };
                ir::Rvalue::Unary(op, self.operand(it))
            }
            Rvalue::Discriminant(place) => ir::Rvalue::Discriminant(self.place(*place)),
            Rvalue::Aggregate(kind, items) => {
                let kind = match **kind {
                    mir::AggregateKind::Array(_) => ir::Aggregate::Array,
                    mir::AggregateKind::Tuple => ir::Aggregate::Tuple,
                    mir::AggregateKind::Adt(id, variant, _, _, field) => ir::Aggregate::Adt {
                        def: self.to.def(id),
                        variant: variant.as_u32(),
                        union_field: field.map(|it| it.as_u32()),
                    },
                    mir::AggregateKind::Closure(id, _)
                    | mir::AggregateKind::Coroutine(id, _)
                    | mir::AggregateKind::CoroutineClosure(id, _) => {
                        ir::Aggregate::Closure(self.to.def(id))
                    }
                    mir::AggregateKind::RawPtr(..) => ir::Aggregate::RawPtr,
                };
                ir::Rvalue::Aggregate(kind, items.iter().map(|it| self.operand(it)).collect())
            }
        }
    }
}

/// What a switch is on, if that is a constant or the block has just set it to one.
fn decided(on: &ir::Operand, stmts: &[ir::Stmt], switch: ir::Span) -> Option<ir::Decided> {
    let (condition, value) = match (on.place(), stmts.last()) {
        (None, _) => (switch, on),
        (Some(place), last) => match &last?.kind {
            ir::StmtKind::Assign(to, ir::Rvalue::Use(value)) if to == place => (last?.span, value),
            _ => return None,
        },
    };
    let value = value.bits()?;
    Some(ir::Decided { condition, value })
}

fn cast(kind: mir::CastKind) -> ir::Cast {
    use mir::CastKind as C;
    match kind {
        C::IntToInt => ir::Cast::IntToInt,
        C::FloatToInt => ir::Cast::FloatToInt,
        C::IntToFloat => ir::Cast::IntToFloat,
        C::FloatToFloat => ir::Cast::FloatToFloat,
        C::PtrToPtr | C::FnPtrToPtr => ir::Cast::PtrToPtr,
        C::PointerExposeProvenance => ir::Cast::PtrToInt,
        C::PointerWithExposedProvenance => ir::Cast::IntToPtr,
        C::Transmute => ir::Cast::Transmute,
        C::BoxDerefTransmute => ir::Cast::BoxDeref,
        C::Subtype => ir::Cast::Other,
        C::PointerCoercion(coercion, _) => match coercion {
            PointerCoercion::Unsize => ir::Cast::Unsize,
            PointerCoercion::MutToConstPointer | PointerCoercion::ArrayToPointer => {
                ir::Cast::PtrToPtr
            }
            PointerCoercion::ReifyFnPointer(_)
            | PointerCoercion::ClosureFnPointer(_)
            | PointerCoercion::UnsafeFnPointer => ir::Cast::ToFnPointer,
        },
    }
}

fn bin_op(op: mir::BinOp) -> ir::BinOp {
    use mir::BinOp as B;
    match op {
        B::Add | B::AddUnchecked => ir::BinOp::Add,
        B::Sub | B::SubUnchecked => ir::BinOp::Sub,
        B::Mul | B::MulUnchecked => ir::BinOp::Mul,
        B::AddWithOverflow => ir::BinOp::CheckedAdd,
        B::SubWithOverflow => ir::BinOp::CheckedSub,
        B::MulWithOverflow => ir::BinOp::CheckedMul,
        B::Div => ir::BinOp::Div,
        B::Rem => ir::BinOp::Rem,
        B::BitXor => ir::BinOp::BitXor,
        B::BitAnd => ir::BinOp::BitAnd,
        B::BitOr => ir::BinOp::BitOr,
        B::Shl | B::ShlUnchecked => ir::BinOp::Shl,
        B::Shr | B::ShrUnchecked => ir::BinOp::Shr,
        B::Eq => ir::BinOp::Eq,
        B::Lt => ir::BinOp::Lt,
        B::Le => ir::BinOp::Le,
        B::Ne => ir::BinOp::Ne,
        B::Ge => ir::BinOp::Ge,
        B::Gt => ir::BinOp::Gt,
        B::Cmp => ir::BinOp::Cmp,
        B::Offset => ir::BinOp::Offset,
    }
}
