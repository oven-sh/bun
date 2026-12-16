//! Which fields of the workspace's types a function reads and writes.

use crate::exprs::Exprs;
use crate::flow::{Origin, Origins, Site};
use crate::ir::*;
use crate::{FastMap, FastSet, FieldId, Patterns, World};

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
enum How {
    Read,
    /// Borrowed, which reads nothing yet. A call that is given the borrow is a use of its own.
    Borrow(Mutability),
    Assign,
    /// Given by reference to a function, as the argument at this position.
    Pass(Mutability, Option<Def>, u32),
}

struct Use {
    /// Named from as far back as [`Origins`] can tell.
    place: Place,
    how: How,
    site: Site,
    span: Span,
}

/// Every place that the body mentions, apart from plain locals.
fn uses(world: &World, body: &Body, origins: &Origins<'_>) -> Vec<Use> {
    let mut all = Vec::new();
    for (block, data) in body.each_block() {
        let mut at = |index: usize, span, place: Place, how| {
            let index = index as u32;
            let site = Site { block, index };
            if !place.proj.is_empty() {
                all.push(Use {
                    place,
                    how,
                    site,
                    span,
                });
            }
        };
        for (index, stmt) in data.stmts.iter().enumerate() {
            for read in stmt.kind.operands().into_iter().filter_map(Operand::place) {
                at(index, stmt.span, origins.copied_from(read), How::Read);
            }
            match &stmt.kind {
                StmtKind::Assign(to, value) => {
                    match value {
                        Rvalue::Ref(m, place) | Rvalue::RawPtr(m, place) => {
                            at(
                                index,
                                stmt.span,
                                origins.copied_from(place),
                                How::Borrow(*m),
                            );
                        }
                        Rvalue::Discriminant(place) => {
                            at(index, stmt.span, origins.copied_from(place), How::Read);
                        }
                        _ => {}
                    }
                    at(index, stmt.span, origins.resolve(to), How::Assign);
                }
                StmtKind::SetDiscriminant(to, _) => {
                    at(index, stmt.span, origins.resolve(to), How::Assign);
                }
                _ => {}
            }
        }
        let end = data.stmts.len();
        for read in data.term.operands().into_iter().filter_map(Operand::place) {
            at(end, data.span, origins.copied_from(read), How::Read);
        }
        if let Term::Call {
            callee, args, dest, ..
        } = &data.term
        {
            for (n, arg) in (0..).zip(args) {
                if let TyKind::Ref(m, _) | TyKind::Ptr(m, _) =
                    *world.ty(world.operand_ty(body, arg))
                    && let Some(place) = origins.pointee(arg)
                {
                    let to = callee.resolved().or(callee.named());
                    at(end, data.span, place, How::Pass(m, to, n));
                }
            }
            at(end, data.span, origins.resolve(dest), How::Assign);
        }
    }
    all
}

impl World {
    /// The fields on the way to the place, each with the number of projections up to it.
    pub fn fields_in(&self, body: &Body, place: &Place) -> Vec<(usize, FieldId)> {
        let (mut ty, mut variant) = (body.locals[place.local as usize].ty, 0);
        let mut found = Vec::new();
        for (n, &proj) in place.proj.iter().enumerate() {
            if let (Proj::Field(index, _), Some((adt, _))) = (proj, self.as_adt(ty)) {
                let field = FieldId {
                    adt,
                    variant,
                    index,
                };
                found.push((n + 1, field));
            }
            variant = if let Proj::Downcast(it) = proj { it } else { 0 };
            ty = self.project(ty, proj);
        }
        found
    }

    /// The type behind references and pointers.
    pub fn peel_pointers(&self, ty: Ty) -> Ty {
        match self.ty(ty) {
            TyKind::Ref(_, to) | TyKind::Ptr(_, to) => self.peel_pointers(*to),
            _ => ty,
        }
    }

    pub fn names_adt(&self, ty: Ty, adt: Def) -> bool {
        self.mentions(ty, &|it| self.as_adt(it).is_some_and(|it| it.0 == adt))
    }

    pub fn field_name(&self, field: FieldId) -> &str {
        self.field(field).map_or("", |it| self.str(it.name))
    }

    pub fn fields_of(&self, adt: Def) -> impl Iterator<Item = (FieldId, &Field)> {
        let variants = self.adt(adt).map_or(&[][..], |it| &it.variants);
        (0..).zip(variants).flat_map(move |(variant, it)| {
            (0..).zip(&it.fields).map(move |(index, field)| {
                let id = FieldId {
                    adt,
                    variant,
                    index,
                };
                (id, field)
            })
        })
    }
}

/// Whether a method that is given `&` to a cell, an atomic or a lock can change what it holds.
fn changes_cell(world: &World, cells: &Patterns, callee: Def) -> bool {
    let (path, name) = (world.path(callee), world.name(callee));
    let owner = path.rsplit_once("::").map_or("", |it| it.0);
    let is_cell = ["core::cell::", "core::sync::atomic::", "std::sync::"]
        .iter()
        .any(|it| path.starts_with(it))
        || cells.matches(owner);
    is_cell
        && !matches!(
            name,
            "get" | "load" | "borrow" | "try_borrow" | "read" | "with"
        )
}

#[derive(Default)]
pub struct OfBody {
    mentions: Vec<FieldId>,
    writes: Vec<FieldId>,
    /// The types of which a whole value is copied, or goes where its fields cannot be followed.
    whole: Vec<Def>,
    /// The types of which a whole value is overwritten, or may be by code out of sight.
    assigned: Vec<Def>,
    /// The functions that are given a value of the type.
    passes: Vec<(Def, Def)>,
    closures: Vec<Def>,
    sets: Vec<Set>,
}

/// A field is given a value.
pub struct Set {
    pub field: FieldId,
    pub span: Span,
    pub by: By,
}

#[derive(PartialEq)]
pub enum By {
    Assignment,
    /// The expression that makes the struct, with a value that is the same each time,
    Constant,
    /// from another value of the type,
    Copy,
    /// or any other.
    Value,
}

/// What a function, its closures and the functions it hands a value of the type to do with it.
#[derive(Default)]
pub struct Touched {
    /// Read or borrowed, in a value that the function did not just make.
    pub mentions: FastSet<FieldId>,
    pub is_read_whole: bool,
}

pub struct Fields<'a> {
    pub of: FastMap<Def, &'a OfBody>,
}

impl Fields<'_> {
    pub fn touched(&self, func: Def, adt: Def) -> Touched {
        let (mut all, mut seen, mut queue) = (Touched::default(), FastSet::default(), vec![func]);
        while let Some(next) = queue.pop() {
            let Some(it) = self.of.get(&next).filter(|_| seen.insert(next)) else {
                continue;
            };
            (all.mentions).extend(it.mentions.iter().filter(|it| it.adt == adt));
            all.is_read_whole |= it.whole.contains(&adt);
            queue.extend(it.passes.iter().filter(|it| it.0 == adt).map(|it| it.1));
            queue.extend(&it.closures);
        }
        all
    }

    /// The fields that the functions assign, and whether one overwrites the whole value.
    pub fn written_by(&self, funcs: &FastSet<Def>, adt: Def) -> (FastSet<FieldId>, bool) {
        let bodies = || funcs.iter().filter_map(|it| self.of.get(it));
        let written = bodies()
            .flat_map(|it| &it.writes)
            .filter(|it| it.adt == adt);
        let is_replaced = bodies().any(|it| it.assigned.contains(&adt));
        (written.copied().collect(), is_replaced)
    }

    pub fn all_sets(&self) -> impl Iterator<Item = (Def, &Set)> {
        (self.of.iter()).flat_map(|(&func, it)| it.sets.iter().map(move |it| (func, it)))
    }

    pub fn all_mentions(&self) -> impl Iterator<Item = (Def, FieldId)> {
        (self.of.iter()).flat_map(|(&func, it)| it.mentions.iter().map(move |&it| (func, it)))
    }
}

pub fn scan(world: &World, cells: &Patterns, exprs: &Exprs<'_>) -> OfBody {
    let (body, origins, mut found) = (exprs.body, &exprs.origins, OfBody::default());
    let member = |ty| {
        world
            .as_adt(ty)
            .map(|it| it.0)
            .filter(|&it| world.is_member(it))
    };
    let is_fresh = |local: Local, adt: Def| match origins.of(local) {
        Origin::Value(_, Rvalue::Aggregate(..)) => true,
        Origin::Call(_, _, args) => {
            !(args.iter()).any(|it| world.names_adt(world.operand_ty(body, it), adt))
        }
        _ => false,
    };
    for it in uses(world, body, origins) {
        let writes = match it.how {
            How::Assign | How::Pass(Mutability::Mut, ..) => true,
            How::Pass(_, to, 0) => to.is_some_and(|to| changes_cell(world, cells, to)),
            _ => false,
        };
        let fields = world.fields_in(body, &it.place);
        if let Some(&(len, field)) = fields.last()
            && writes
            && len == it.place.proj.len()
        {
            found.sets.push(Set {
                field,
                span: it.span,
                by: By::Assignment,
            });
        }
        for (len, field) in fields {
            let (before, after) = it.place.proj.split_at(len);
            let is_pointer_load = after.contains(&Proj::Deref);
            if (it.how != How::Assign || is_pointer_load)
                && (before.contains(&Proj::Deref) || !is_fresh(it.place.local, field.adt))
            {
                found.mentions.push(field);
            }
            if writes || it.how == How::Borrow(Mutability::Mut) {
                found.writes.push(field);
            }
        }
        match it.how {
            How::Read | How::Assign if it.place.is_indirect() => {
                let adt = member(world.place_ty(body, &it.place));
                let is_switch = matches!(
                    body.block(it.site.block).stmts.get(it.site.index as usize),
                    Some(Stmt {
                        kind: StmtKind::Assign(_, Rvalue::Discriminant(_)),
                        ..
                    })
                );
                match it.how {
                    How::Assign => found.assigned.extend(adt),
                    _ if !is_switch => found.whole.extend(adt),
                    _ => {}
                }
            }
            _ => {}
        }
    }
    for data in &body.blocks {
        for stmt in &data.stmts {
            match &stmt.kind {
                StmtKind::Assign(_, Rvalue::Aggregate(Aggregate::Closure(def), _)) => {
                    found.closures.push(*def);
                }
                StmtKind::Assign(_, Rvalue::Aggregate(kind, items)) => {
                    let pointees = items
                        .iter()
                        .map(|it| world.pointee(world.operand_ty(body, it)));
                    found.whole.extend(pointees.filter_map(|it| member(it?)));
                    if let Aggregate::Adt {
                        def: adt,
                        variant,
                        union_field: None,
                    } = *kind
                        && world.is_member(adt)
                    {
                        found.sets.extend((0..).zip(items).map(|(index, it)| {
                            Set {
                                field: FieldId {
                                    adt,
                                    variant,
                                    index,
                                },
                                span: stmt.span,
                                by: match (it.place().map(|it| origins.copied_from(it)))
                                    .and_then(|it| world.last_field(body, &it))
                                {
                                    _ if exprs.deep(it).is_fixed() => By::Constant,
                                    Some(from) if from.adt == adt => By::Copy,
                                    _ => By::Value,
                                },
                            }
                        }));
                    }
                }
                StmtKind::Assign(_, Rvalue::Cast(kind, from, to)) if *kind != Cast::BoxDeref => {
                    let from = member(world.peel_pointers(world.operand_ty(body, from)));
                    (found.whole).extend(from.filter(|_| from != member(world.peel_pointers(*to))));
                }
                _ => {}
            }
        }
        let Term::Call {
            callee, args, dest, ..
        } = &data.term
        else {
            continue;
        };
        for (n, arg) in args.iter().enumerate() {
            let ty = world.operand_ty(body, arg);
            let held = world.peel_pointers(ty);
            for adt in [member(held), world.first_arg(held).and_then(member)] {
                let Some(adt) = adt else { continue };
                let known = callee.resolved().and_then(|it| world.func(it));
                let names = |func: &&Func| {
                    func.body.is_some()
                        && (func.inputs.get(n)).is_some_and(|&it| world.names_adt(it, adt))
                };
                let out = world.place_ty(body, dest);
                let gives_access = world.pointee(out).and_then(member) == Some(adt);
                match known.filter(names) {
                    Some(func) => found.passes.push((adt, func.def)),
                    None if gives_access => {}
                    None => {
                        found.whole.push(adt);
                        if let TyKind::Ref(Mutability::Mut, _) | TyKind::Ptr(Mutability::Mut, _) =
                            world.ty(ty)
                        {
                            found.assigned.extend(member(held));
                        }
                    }
                }
            }
        }
    }
    for list in [&mut found.mentions, &mut found.writes] {
        list.sort_unstable();
        list.dedup();
    }
    found
}
