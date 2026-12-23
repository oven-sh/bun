//! Puts the bodies of small functions in place of their calls, so that a getter, a setter, a
//! predicate or a constructor is judged with what its caller knows.

use crate::ir::*;
use crate::states::domain::{Node, Shapes};
use crate::{FastMap, World};

const MAX_BLOCKS: usize = 12;
const MAX_STMTS: usize = 40;
const MAX_DEPTH: usize = 3;
/// A derived `default` has a block for each field.
const MAX_DERIVED_BLOCKS: usize = 400;
const MAX_ADDED_BLOCKS: usize = 4000;

pub struct Small(FastMap<Def, Body>);

impl Small {
    pub fn new(shapes: &Shapes<'_>) -> Small {
        let world = shapes.world;
        let small = world.each_body(|func, body| {
            is_worth_it(shapes, func, body).then(|| (func.def, body.clone()))
        });
        Small(small.into_iter().flatten().collect())
    }

    pub fn inline(&self, world: &World, own: Def, body: &Body) -> Body {
        let (mut locals, mut blocks) = (body.locals.to_vec(), body.blocks.to_vec());
        let mut stacks: Vec<Vec<Def>> = vec![vec![own]; blocks.len()];
        let mut next = 0;
        while next < blocks.len() {
            let at = next;
            next += 1;
            let Term::Call {
                callee,
                args,
                dest,
                to: Some(to),
            } = &blocks[at].term
            else {
                continue;
            };
            let Some((def, small)) = callee.resolved().and_then(|it| self.0.get_key_value(&it))
            else {
                continue;
            };
            if stacks[at].len() > MAX_DEPTH
                || stacks[at].contains(def)
                || is_called_as_value(world, callee)
                || blocks.len() > body.blocks.len() + MAX_ADDED_BLOCKS
            {
                continue;
            }
            let (first_local, first_block) = (locals.len() as u32, blocks.len() as u32);
            let mut actual = Vec::new();
            let ty_of = |place: &Place| {
                let start = locals[place.local as usize].ty;
                (place.proj.iter()).fold(start, |ty, &proj| world.project(ty, proj))
            };
            unify(world, small.locals[0].ty, ty_of(dest), &mut actual);
            for (decl, arg) in small.locals[1..].iter().zip(args) {
                let ty = match arg {
                    Operand::Copy(place) | Operand::Move(place) => ty_of(place),
                    Operand::Const(it) => it.ty,
                };
                unify(world, decl.ty, ty, &mut actual);
            }
            let (span, dest, to) = (blocks[at].span, dest.clone(), *to);
            let assign = |to: Place, value: Operand| Stmt {
                span,
                kind: StmtKind::Assign(to, Rvalue::Use(value)),
            };
            let bind = (first_local + 1..).zip(args.iter().cloned());
            let bind: Vec<Stmt> = bind
                .map(|(arg, it)| assign(Place::local(arg), it))
                .collect();
            // Keeps the arguments on record: no other "closure" is made of a function item.
            let named = Aggregate::Closure(callee.named().unwrap_or(*def));
            let call = Stmt {
                span,
                kind: StmtKind::Assign(
                    Place::local(first_local),
                    Rvalue::Aggregate(named, args.clone()),
                ),
            };
            let call = (small.arg_count > 1).then_some(call);
            blocks[at].stmts = blocks[at]
                .stmts
                .iter()
                .cloned()
                .chain(call)
                .chain(bind)
                .collect();
            blocks[at].term = Term::Goto(first_block, None);
            locals.extend(small.locals.iter().map(|it| {
                LocalDecl {
                    ty: actual
                        .iter()
                        .find(|known| known.0 == it.ty)
                        .map_or(it.ty, |it| it.1),
                    name: it.name,
                    span: it.span,
                }
            }));
            let stack: Vec<Def> = stacks[at].iter().chain([def]).copied().collect();
            for data in &small.blocks {
                let mut data = data.clone();
                shift(&mut data, first_local, span);
                data.term.renumber(|it| it + first_block);
                if let Term::Return = data.term {
                    let result = assign(dest.clone(), Operand::Move(Place::local(first_local)));
                    data.stmts = data.stmts.iter().cloned().chain([result]).collect();
                    data.term = Term::Goto(to, None);
                }
                blocks.push(data);
                stacks.push(stack.clone());
            }
        }
        Body {
            arg_count: body.arg_count,
            locals: locals.into(),
            captures: body.captures.clone(),
            blocks: blocks.into(),
            promoted: Box::default(),
        }
    }
}

/// `Fn::call` passes the arguments in a tuple.
fn is_called_as_value(world: &World, callee: &Callee) -> bool {
    let is_fn_trait = |it| world.path(it).starts_with("core::ops::function::Fn");
    callee.named().is_some_and(is_fn_trait)
}

/// Collects what the generic types of the callee's signature are in this call.
fn unify(world: &World, declared: Ty, actual: Ty, out: &mut Vec<(Ty, Ty)>) {
    if declared == actual || !world.flags(declared).has(TyFlags::GENERIC) {
        return;
    }
    out.push((declared, actual));
    match (world.ty(declared), world.ty(actual)) {
        (TyKind::Ref(_, a) | TyKind::Ptr(_, a), TyKind::Ref(_, b) | TyKind::Ptr(_, b)) => {
            unify(world, *a, *b, out);
        }
        (TyKind::Adt(_, a), TyKind::Adt(_, b)) => {
            for pair in a.iter().zip(b) {
                if let (Arg::Ty(a), Arg::Ty(b)) = pair {
                    unify(world, *a, *b, out);
                }
            }
        }
        _ => {}
    }
}

fn is_worth_it(shapes: &Shapes<'_>, func: &Func, body: &Body) -> bool {
    let world = shapes.world;
    let info = world.def(func.def);
    let stmts: usize = body.blocks.iter().map(|it| it.stmts.len()).sum();
    if info.flags.has(DefFlags::DERIVED) {
        return world.str(info.name) == "default" && body.blocks.len() <= MAX_DERIVED_BLOCKS;
    }
    if body.blocks.len() > MAX_BLOCKS || stmts > MAX_STMTS || !body.promoted.is_empty() {
        return false;
    }
    let is_node =
        |ty| (world.as_adt(ty)).is_some_and(|it| shapes.node(Node::Fields(it.0, 0)).is_some());
    let writes_field = body.blocks.iter().any(|data| {
        let assigns = |it: &Stmt| matches!(&it.kind, StmtKind::Assign(to, _) if to.is_indirect());
        let sets = matches!(&data.term, Term::Call { callee, .. }
            if callee.named().is_some_and(|it| matches!(world.name(it), "set" | "replace" | "take")));
        sets || data.stmts.iter().any(assigns)
    });
    writes_field
        || shapes.domain(func.output).is_flag()
        || is_node(func.output)
        || matches!(world.ty(func.output), TyKind::Ref(..) | TyKind::Ptr(..))
}

fn shift(data: &mut BlockData, by: u32, span: Span) {
    let place = |it: &mut Place| {
        it.local += by;
        for proj in &mut it.proj {
            if let Proj::Index(local) = proj {
                *local += by;
            }
        }
    };
    let operand = |it: &mut Operand| {
        if let Operand::Copy(it) | Operand::Move(it) = it {
            place(it);
        }
    };
    data.span = span;
    for stmt in &mut data.stmts {
        stmt.span = span;
        match &mut stmt.kind {
            StmtKind::StorageDead(local) => *local += by,
            StmtKind::SetDiscriminant(to, _) => place(to),
            StmtKind::CopyNonOverlapping(a, b, c) => [a, b, c].into_iter().for_each(operand),
            StmtKind::Assign(to, value) => {
                place(to);
                match value {
                    Rvalue::Use(it)
                    | Rvalue::Repeat(it)
                    | Rvalue::Cast(_, it, _)
                    | Rvalue::Unary(_, it) => operand(it),
                    Rvalue::Ref(_, it) | Rvalue::RawPtr(_, it) | Rvalue::Discriminant(it) => {
                        place(it)
                    }
                    Rvalue::Binary(_, a, b) => [a, b].into_iter().for_each(operand),
                    Rvalue::Aggregate(_, items) => items.iter_mut().for_each(operand),
                    Rvalue::ThreadLocal(_) => {}
                }
            }
        }
    }
    match &mut data.term {
        Term::Switch { on: it, .. } | Term::Assert { cond: it, .. } => operand(it),
        Term::Drop { place: it, .. } => place(it),
        Term::Call {
            callee, args, dest, ..
        } => {
            args.iter_mut().for_each(operand);
            place(dest);
            if let Callee::Pointer(to) = callee {
                operand(to);
            }
        }
        _ => {}
    }
}
