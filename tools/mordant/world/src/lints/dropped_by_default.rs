use crate::exprs::Exprs;
use crate::flow::{Origin, Origins};
use crate::ir::*;
use crate::{FastMap, FastSet, FieldId, Finding, Lint, Pass, World};

/// A struct literal ends in `..Default::default()` or a constant and is filled from another struct,
/// and a value of that struct does not arrive.
///
/// - Fields are copied from the fields of the same names. Another field has the same name and
///   type on both sides, and it keeps its default. It takes three copied fields for each such one.
/// - The other struct is a parameter that is taken by value and used only by its fields. Then only
///   this counts: a caller sets a field, in a literal or an assignment, that the function ignores.
///
/// Quiet if the text of the function names the field. The first is quiet if a function that gets
/// the new struct writes the field, if nothing reads that field, or if the field of the other
/// struct only gets constants in literals. The second is quiet for a name that starts with `_`,
/// and for a constant other than `true` or a number that is not zero.
pub const LINT: Lint = Lint {
    name: "dropped_by_default",
    group: "unused",
    summary: "a default takes the place of a value that was at hand",
};

pub struct DroppedByDefault;

/// How many fields have to be copied by name for each one that is left out.
const COPIED_FOR_EACH: usize = 3;

struct Literal {
    span: Span,
    adt: Def,
    defaults: Vec<FieldId>,
    /// The fields of other structs that the values come from, with whether the name is the same.
    sources: Vec<(FieldId, bool)>,
}

#[derive(Default)]
struct Scan {
    func: Def,
    literals: Vec<Literal>,
    reads: Vec<FieldId>,
    writes: Vec<FieldId>,
    /// Fields that a literal gives something else than a constant.
    computed: Vec<FieldId>,
    /// Functions that get a struct or `&mut` to it.
    lent: Vec<(Def, Def)>,
    /// Parameters taken by value, with the fields that the body does not name.
    unnamed: Vec<(Local, Def, Vec<FieldId>)>,
}

fn struct_of(world: &World, ty: Ty) -> Option<Def> {
    let (def, _) = world.as_adt(ty)?;
    is_struct(world, def).then_some(def)
}

fn is_struct(world: &World, def: Def) -> bool {
    world.is_member(def) && world.def(def).kind == DefKind::Struct
}

/// The field that a value is copied from, through borrows, casts and calls with one argument.
fn source(world: &World, body: &Body, origins: &Origins<'_>, value: &Operand) -> Option<FieldId> {
    let mut place = value.place()?.clone();
    for _ in 0..8 {
        place = origins.resolve(&origins.copied_from(&place));
        let field = world.last_field(body, &place);
        if let Some(field) = field.filter(|it| is_struct(world, it.adt)) {
            return Some(field);
        }
        place = match origins.of(place.local) {
            Origin::Call(_, _, [only]) => only.place()?.clone(),
            Origin::Value(_, value) => match (value.place(), &*value.operands()) {
                (Some(place), _) => place.clone(),
                (None, [only]) => only.place()?.clone(),
                _ => return None,
            },
            _ => return None,
        };
    }
    None
}

fn literal(world: &World, body: &Body, exprs: &Exprs<'_>, stmt: &Stmt) -> Option<Literal> {
    let StmtKind::Assign(_, Rvalue::Aggregate(Aggregate::Adt { def, .. }, items)) = &stmt.kind
    else {
        return None;
    };
    let is_default = |local: Local| match exprs.origins.of(local) {
        Origin::Call(_, callee, _) => {
            (callee.named()).is_some_and(|it| world.path(it) == "core::default::Default::default")
        }
        Origin::Value(_, Rvalue::Use(Operand::Const(_))) => true,
        _ => false,
    };
    let (mut defaults, mut sources) = (Vec::new(), Vec::new());
    for ((id, field), item) in world.fields_of(*def).zip(items) {
        let is_from_base = item.place().is_some_and(|it| {
            let base = &body.locals[it.local as usize];
            matches!(*it.proj, [Proj::Field(n, _)] if n == id.index)
                && struct_of(world, base.ty) == Some(*def)
                && base.name.is_none()
                && is_default(it.local)
        });
        if is_from_base {
            defaults.push(id);
        } else if let Some(from) = source(world, body, &exprs.origins, item) {
            let name = world.field(from).map(|it| it.name);
            sources.push((from, name == Some(field.name)));
        }
    }
    is_struct(world, *def).then_some(Literal {
        span: stmt.span,
        adt: *def,
        defaults,
        sources,
    })
}

fn unnamed(world: &World, body: &Body, param: Local) -> Option<(Local, Def, Vec<FieldId>)> {
    let adt = struct_of(world, body.locals[param as usize].ty)?;
    let mut named = FastSet::default();
    for data in &body.blocks {
        let values = data.stmts.iter().filter_map(|it| match &it.kind {
            StmtKind::Assign(_, value) => value.place(),
            _ => None,
        });
        let operands = data.stmts.iter().flat_map(|it| it.kind.operands());
        let operands = operands.chain(data.term.operands());
        let places = values.chain(operands.filter_map(Operand::place));
        for place in places.filter(|it| it.local == param) {
            match place.proj.first() {
                Some(Proj::Field(n, _)) => named.insert(*n),
                _ => return None,
            };
        }
    }
    let left = world.fields_of(adt).map(|it| it.0);
    let left = Vec::from_iter(left.filter(|it| !named.contains(&it.index)));
    Some((param, adt, left))
}

fn scan(world: &World, func: &Func, body: &Body) -> Scan {
    let mut found = Scan {
        func: func.def,
        ..Scan::default()
    };
    let flags = world.def(world.root(func.def)).flags;
    if flags.has(DefFlags::DERIVED) {
        return found;
    }
    let exprs = Exprs::new(world, body);
    let fields = |place: &Place| {
        let all = world.fields_in(body, &exprs.origins.resolve(place));
        all.into_iter().map(|it| it.1)
    };
    for data in &body.blocks {
        for stmt in &data.stmts {
            let StmtKind::Assign(to, value) = &stmt.kind else {
                continue;
            };
            found.writes.extend(fields(to));
            if let Rvalue::Ref(Mutability::Mut, it) | Rvalue::RawPtr(Mutability::Mut, it) = value {
                found.writes.extend(fields(it));
            }
            let literal = literal(world, body, &exprs, stmt);
            let defaults = literal.as_ref().map_or(&[][..], |it| &it.defaults);
            let operands = value.operands().into_iter().filter_map(Operand::place);
            let read = operands.chain(value.place()).flat_map(fields);
            found.reads.extend(read.filter(|it| !defaults.contains(it)));
            if let Some(literal) = literal {
                let given = world.fields_of(literal.adt).zip(value.operands());
                let given = given.filter(|(it, value)| {
                    !literal.defaults.contains(&it.0) && !exprs.deep(value).is_fixed()
                });
                found.computed.extend(given.map(|(it, _)| it.0));
                if !literal.defaults.is_empty() && !literal.sources.is_empty() {
                    found.literals.push(literal);
                }
            }
        }
        let operands = data.term.operands().into_iter();
        let read = operands.filter_map(Operand::place).flat_map(fields);
        found.reads.extend(read);
        let Term::Call {
            callee, args, dest, ..
        } = &data.term
        else {
            continue;
        };
        found.writes.extend(fields(dest));
        for arg in args {
            let ty = world.operand_ty(body, arg);
            let ty = match *world.ty(ty) {
                TyKind::Ref(Mutability::Mut, it) | TyKind::Ptr(Mutability::Mut, it) => it,
                _ => ty,
            };
            let to = callee.resolved().or(callee.named());
            found.lent.extend(struct_of(world, ty).zip(to));
        }
    }
    let is_source = |adt: Def| {
        let others = found.literals.iter().filter(|it| it.adt != adt);
        let mut sources = others.flat_map(|it| &it.sources);
        sources.any(|it| it.0.adt == adt)
    };
    let count = if func.parent.is_none() {
        body.arg_count
    } else {
        0
    };
    let params = (1..=count).filter_map(|it| unnamed(world, body, it));
    found.unnamed = params.filter(|it| is_source(it.1)).collect();
    found
}

/// The fields among `left` that the caller gives a value in the struct that it passes.
fn set_by_caller(
    world: &World,
    body: &Body,
    exprs: &Exprs<'_>,
    arg: &Operand,
    left: &[FieldId],
) -> Vec<FieldId> {
    let local = arg.place().map(|it| exprs.origins.copied_from(it));
    let Some(local) = local.and_then(|it| it.as_local()) else {
        return Vec::new();
    };
    let is_said = |it: &Operand| match it.bits() {
        Some(bits) => bits != 0,
        None => !exprs.deep(it).is_fixed(),
    };
    let is_of_base = |it: &Operand, field: &FieldId| {
        let from = it.place().and_then(|it| world.last_field(body, it));
        from == Some(*field)
    };
    let is_set = |field: &FieldId, stmt: &Stmt| match &stmt.kind {
        StmtKind::Assign(to, value) if to.local == local => match (&*to.proj, value) {
            ([], Rvalue::Aggregate(_, items)) => {
                let item = items.get(field.index as usize);
                item.is_some_and(|it| is_said(it) && !is_of_base(it, field))
            }
            ([Proj::Field(n, _), ..], _) => {
                *n == field.index && value.operands().into_iter().any(is_said)
            }
            _ => false,
        },
        _ => false,
    };
    let stmts = || body.blocks.iter().flat_map(|it| &it.stmts);
    let set = left
        .iter()
        .filter(|it| stmts().any(|stmt| is_set(it, stmt)));
    set.copied().collect()
}

/// The text also has what a `cfg` leaves out.
fn is_in_text(world: &World, func: Def, field: FieldId) -> bool {
    let text = world.func(func).and_then(|it| world.source(it.span));
    text.is_some_and(|it| {
        let mut words = it.split(|it: char| !it.is_alphanumeric() && it != '_');
        words.any(|it| it == world.field_name(field))
    })
}

fn names(world: &World, fields: &[FieldId]) -> String {
    let all = fields.iter().map(|&it| world.field_name(it));
    format!("`{}`", Vec::from_iter(all).join("`, `"))
}

fn never_named(world: &World, scans: &[Scan]) -> Vec<Finding> {
    let takers = scans.iter().filter(|it| !it.unnamed.is_empty());
    let takers: FastMap<Def, &Scan> = takers.map(|it| (it.func, it)).collect();
    let found = world.each_body(|_, body| {
        let taken = |it: &Callee| takers.get(&it.resolved()?);
        let calls = body
            .calls()
            .filter_map(|it| Some((it.0, taken(it.1)?, it.2)));
        let each = calls.flat_map(|(at, to, args)| {
            let exprs = Exprs::new(world, body);
            Vec::from_iter(to.unnamed.iter().filter_map(|(param, adt, left)| {
                let arg = args.get(*param as usize - 1)?;
                let mut set = set_by_caller(world, body, &exprs, arg, left);
                set.retain(|&it| !world.field_name(it).starts_with('_'));
                set.retain(|&it| !is_in_text(world, to.func, it));
                (!set.is_empty()).then(|| Finding {
                    lint: LINT.name,
                    at: world.location(body.block(at).span),
                    message: format!(
                        "this call gives {} in `{}`, and the function never looks at it",
                        names(world, &set),
                        world.name(*adt),
                    ),
                    notes: vec![(
                        world.location(world.def(to.func).span),
                        "it copies other fields, and takes defaults for the rest".into(),
                    )],
                    help: "use the field there, or stop setting it".into(),
                })
            }))
        });
        Vec::from_iter(each)
    });
    found.into_iter().flatten().collect()
}

impl Pass for DroppedByDefault {
    fn check(&mut self, world: &World, found: &mut Vec<Finding>) {
        let scans = world.each_body(|func, body| scan(world, func, body));
        let read = FastSet::from_iter(scans.iter().flat_map(|it| &it.reads));
        found.extend(never_named(world, &scans));
        let set = scans.iter().flat_map(|it| [&it.writes, &it.computed]);
        let set = FastSet::from_iter(set.flatten());
        let mut with_closures: FastMap<Def, Vec<&Scan>> = FastMap::default();
        for it in &scans {
            let all = with_closures.entry(world.root(it.func));
            all.or_default().push(it);
        }
        let parts = |func: Def| with_closures.get(&func).into_iter().flatten();
        let writes = |func: Def, field: &FieldId| parts(func).any(|it| it.writes.contains(field));
        for scan in &scans {
            let func = world.root(scan.func);
            let is_written = |field: &FieldId| {
                let mut lent = parts(func).flat_map(|it| &it.lent);
                writes(func, field) || lent.any(|it| it.0 == field.adt && writes(it.1, field))
            };
            for literal in &scan.literals {
                let mut copied: FastMap<Def, usize> = FastMap::default();
                for (from, _) in literal.sources.iter().filter(|it| it.1) {
                    *copied.entry(from.adt).or_default() += 1;
                }
                let is_param = |adt: Def| scan.unnamed.iter().any(|it| it.1 == adt);
                copied.retain(|&it, _| it != literal.adt && !is_param(it));
                for (from, copied) in copied {
                    let is_lost = |id: &&FieldId| {
                        let twin = world.field(**id).and_then(|ours| {
                            let mut theirs = world.fields_of(from);
                            theirs.find(|it| it.1.name == ours.name && it.1.ty == ours.ty)
                        });
                        twin.is_some_and(|(twin, _)| {
                            set.contains(&twin) && !parts(func).any(|it| it.reads.contains(&twin))
                        }) && read.contains(id)
                            && !is_written(id)
                            && !is_in_text(world, func, **id)
                    };
                    let lost = Vec::from_iter(literal.defaults.iter().filter(is_lost).copied());
                    if !lost.is_empty() && copied >= COPIED_FOR_EACH * lost.len() {
                        found.push(Finding {
                            lint: LINT.name,
                            at: world.location(literal.span),
                            message: format!(
                                "{copied} fields are copied from `{}`, which also has {}",
                                world.name(from),
                                names(world, &lost),
                            ),
                            notes: Vec::new(),
                            help: "copy it, or write the default out if it is meant".into(),
                        });
                    }
                }
            }
        }
    }
}
