use super::siblings::Found;
use crate::calls::Edge;
use crate::fields::{By, Fields, Touched};
use crate::ir::*;
use crate::{Config, FastMap, FastSet, FieldId, Finding, Lint, Patterns, World};

/// Fires where a hand-written function that has to handle all of a value leaves a field out:
///
/// - an order that does not read what equality reads;
/// - a hash without an equality, so a key, that does not read a flag which is set along with the
///   fields that it does read;
/// - a size that skips a field of a type that it counts in another field;
/// - a function in `full-resets` that does not write a field which owns what it has to let go of;
/// - a crate that takes the nodes of another crate's tree apart and builds them again, and always
///   puts a constant in a flag that it never reads.
///
/// Such a field was usually added after the function was written. Quiet when the value is copied
/// or handed on whole, and for the fields in `fields-left-out-on-purpose`.
pub const LINT: Lint = Lint {
    name: "forgotten_field",
    group: "duplication",
    summary: "code that has to handle all the fields of a value and leaves one out",
};

/// The functions `by` leave nothing of the types `holding` in the fields of the types `of`.
#[derive(Default, Debug, PartialEq, serde::Deserialize)]
#[serde(deny_unknown_fields)]
pub struct FullReset {
    by: Patterns,
    of: Patterns,
    holding: Patterns,
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum Job {
    Equal,
    Order,
    /// Feeds a hasher.
    Hash,
    /// Returns a hash.
    Digest,
    Size,
}

fn job(world: &World, func: &Func, adt: Def) -> Option<Job> {
    let name = world.name(func.def);
    let names = |ty: &Ty| world.names_adt(*ty, adt);
    let takes_two = || func.inputs.iter().filter(|it| names(it)).count() == 2;
    let has = |words: &[&str]| name.split('_').any(|it| words.contains(&it));
    let job = match (name, world.ty(func.output)) {
        ("eq" | "eql" | "equals", TyKind::Bool) if takes_two() => Job::Equal,
        ("cmp" | "order" | "compare", _) if takes_two() => Job::Order,
        ("memory_cost" | "estimated_size" | "heap_size" | "allocated_size", _) => Job::Size,
        (_, TyKind::Int(..)) if has(&["hash"]) => Job::Digest,
        (_, TyKind::Tuple(it)) if has(&["hash", "hasher"]) && it.is_empty() => Job::Hash,
        _ => return None,
    };
    func.inputs.first().is_some_and(names).then_some(job)
}

struct Method<'a> {
    func: &'a Func,
    job: Job,
    touched: Touched,
}

struct Facts<'a> {
    world: &'a World,
    config: &'a Config,
    fields: &'a Fields<'a>,
}

pub fn check(world: &World, config: &Config, fields: &Fields<'_>) -> Vec<Found> {
    let facts = Facts {
        world,
        config,
        fields,
    };
    let mut methods: FastMap<Def, Vec<Method<'_>>> = FastMap::default();
    for func in world.funcs().filter(|it| it.body.is_some()) {
        if let Some((adt, _)) = func.self_ty.and_then(|it| world.as_adt(it))
            && let Some(job) = job(world, func, adt)
        {
            let touched = fields.touched(func.def, adt);
            let method = Method { func, job, touched };
            methods.entry(adt).or_default().push(method);
        }
    }
    let mut found = facts.rebuilt_without();
    found.extend(
        config
            .full_resets
            .iter()
            .flat_map(|it| facts.still_held(it)),
    );
    for (&adt, methods) in &methods {
        let generated = DefFlags::DERIVED | DefFlags::INCLUDED;
        for it in (methods.iter()).filter(|it| !world.def(it.func.def).flags.has(generated)) {
            let left = facts.left_out(adt, it, methods);
            found.extend(left.into_iter().map(|finding| (it.func.span, finding)));
        }
    }
    found
}

fn finding(world: &World, at: Span, message: String, field: &Field) -> Finding {
    Finding {
        lint: LINT.name,
        at: world.location(at),
        message,
        notes: vec![(world.location(field.span), "the field".into())],
        help: "handle it like the other fields".into(),
    }
}

/// `bool`, or a type of the workspace that is as small.
fn is_flag(world: &World, ty: Ty) -> bool {
    match world.as_adt(ty).and_then(|it| world.adt(it.0)) {
        Some(adt) => world.is_member(adt.def) && adt.size.is_some_and(|it| it == 1),
        None => *world.ty(ty) == TyKind::Bool,
    }
}

/// Directly, in a container or in a variant.
fn owns(world: &World, ty: Ty, holding: &FastSet<Def>, depth: u32) -> bool {
    let Some((adt, args)) = world.as_adt(ty).filter(|_| depth > 0) else {
        return false;
    };
    let is_choice = world.is_member(adt) && world.def(adt).kind == DefKind::Enum;
    holding.contains(&adt)
        || (args.iter()).any(|it| matches!(*it, Arg::Ty(it) if owns(world, it, holding, depth - 1)))
        || is_choice && (world.fields_of(adt)).any(|it| owns(world, it.1.ty, holding, depth - 1))
}

impl Facts<'_> {
    /// The fields that say something about the value.
    fn data(&self, adt: Def) -> impl Iterator<Item = (FieldId, &Field)> {
        let world = self.world;
        world
            .fields_of(adt)
            .filter(move |(_, it)| match world.as_adt(it.ty) {
                Some((def, _)) => {
                    world.path(def) != "core::marker::PhantomData"
                        && world.adt(def).is_none_or(|it| it.size != Some(0))
                }
                None => match world.ty(it.ty) {
                    TyKind::Tuple(items) => !items.is_empty(),
                    kind => !matches!(kind, TyKind::Param(_)),
                },
            })
    }

    fn is_meant(&self, id: FieldId) -> bool {
        (self.config.fields_left_out_on_purpose).matches(&self.world.field_path(id))
            || self.world.field_name(id).starts_with('_')
    }

    fn left_out(&self, adt: Def, method: &Method<'_>, all: &[Method<'_>]) -> Vec<Finding> {
        let (world, def, touched) = (self.world, method.func.def, &method.touched);
        let (name, is_enum) = (world.name(def), world.def(adt).kind == DefKind::Enum);
        let equality = all.iter().find(|it| it.job == Job::Equal);
        let reads = |id: FieldId| touched.mentions.contains(&id);
        let missing = match method.job {
            _ if touched.is_read_whole || touched.mentions.is_empty() => return Vec::new(),
            Job::Hash if !is_enum && equality.is_none() => self.missing_from_key(adt, method, all),
            _ => Vec::new(),
        };
        let each = |(id, field): (FieldId, &Field)| {
            let why = match method.job {
                Job::Order if equality?.touched.mentions.contains(&id) => {
                    format!("which `{}` reads", world.name(equality?.func.def))
                }
                Job::Hash if missing.contains(&id) => {
                    "which is set along with the fields that it hashes".into()
                }
                Job::Size if world.flags(field.ty).has(TyFlags::NEEDS_DROP) => {
                    let like = (self.data(adt)).find(|it| it.1.ty == field.ty && reads(it.0))?;
                    format!("which has the type of `{}`", world.str(like.1.name))
                }
                _ => return None,
            };
            let message = format!("`{name}` does not read `{}`, {why}", world.str(field.name));
            Some(finding(world, world.def(def).span, message, field))
        };
        let skipped = self.data(adt).filter(|it| !reads(it.0));
        (skipped.filter_map(|it| each(it).filter(|_| !self.is_meant(it.0)))).collect()
    }

    /// The flags that the functions that fill in the hashed fields fill in too.
    fn missing_from_key(&self, adt: Def, hash: &Method<'_>, all: &[Method<'_>]) -> Vec<FieldId> {
        let (world, mentions) = (self.world, &hash.touched.mentions);
        if mentions.len() < 4 || mentions.len() * 2 < self.data(adt).count() {
            return Vec::new();
        }
        let callers = world
            .may_call()
            .callers(hash.func.def)
            .iter()
            .map(|it| it.0);
        let siblings = all
            .iter()
            .filter(|it| matches!(it.job, Job::Hash | Job::Digest));
        let hashed: FastSet<FieldId> = (callers.filter(|&it| world.name(it).contains("hash")))
            .chain(siblings.map(|it| it.func.def))
            .flat_map(|it| self.fields.touched(it, adt).mentions)
            .collect();
        let mut fillers: FastMap<Def, FastSet<FieldId>> = FastMap::default();
        for (func, set) in self.fields.all_sets() {
            if set.field.adt == adt && matches!(set.by, By::Assignment | By::Value) {
                fillers.entry(func).or_default().insert(set.field);
            }
        }
        fillers.retain(|_, it| it.intersection(mentions).count() * 3 >= mentions.len());
        let is_filled = |id| {
            let by = fillers.values().filter(|it| it.contains(&id)).count();
            by * 3 > fillers.len() && by >= fillers.len().min(2)
        };
        (self.data(adt))
            .filter(|it| !hashed.contains(&it.0) && is_flag(world, it.1.ty) && is_filled(it.0))
            .map(|it| it.0)
            .collect()
    }

    fn still_held(&self, reset: &FullReset) -> Vec<Found> {
        let (world, mut found) = (self.world, Vec::new());
        let types = |named: &Patterns| -> FastSet<Def> {
            let types = world.adts().map(|it| it.def);
            types.filter(|&it| named.matches(world.path(it))).collect()
        };
        let (holding, of) = (types(&reset.holding), types(&reset.of));
        for by in (world.funcs()).filter(|it| reset.by.matches(world.path(it.def))) {
            // A few calls deep, which is as far as a function can be said to mean what it calls.
            let (mut called, mut level) = (FastSet::from_iter([by.def]), vec![by.def]);
            for depth in 1..=4 {
                let callees = level.iter().flat_map(|&it| world.may_call().callees(it));
                let callees =
                    callees.filter(|it| matches!(it.1, Edge::Direct | Edge::Value | Edge::Virtual));
                let new = callees.map(|it| it.0).filter(|&it| called.insert(it));
                let points = &self.config.reentry_points;
                level = (new.filter(|&it| depth < 4 && !points.matches(world.path(it)))).collect();
            }
            let takes =
                |adt| (by.inputs.iter()).any(|&it| world.as_adt(it).is_some_and(|it| it.0 == adt));
            for &adt in of.iter().filter(|&&it| !takes(it)) {
                let (written, is_replaced) = self.fields.written_by(&called, adt);
                for (id, field) in world.fields_of(adt).filter(|_| !is_replaced) {
                    if !written.contains(&id)
                        && owns(world, field.ty, &holding, 4)
                        && !self.is_meant(id)
                    {
                        let (name, kept) = (world.name(by.def), world.str(field.name));
                        let message = format!(
                            "neither `{name}` nor what it calls, four calls deep, writes `{kept}`"
                        );
                        found.push((
                            by.span,
                            finding(world, world.def(by.def).span, message, field),
                        ));
                    }
                }
            }
        }
        found
    }

    fn rebuilt_without(&self) -> Vec<Found> {
        let world = self.world;
        let krate = |def: Def| world.def(def).krate;
        let node = |it: &Variant| {
            let ty = it.fields.first()?.ty;
            Some(world.as_adt(world.first_arg(ty).unwrap_or(ty))?.0)
        };
        let trees: Vec<(Def, Vec<Def>)> = (world.adts().filter(|it| it.variants.len() >= 10))
            .map(|it| {
                (
                    it.def,
                    it.variants.iter().filter_map(node).collect::<Vec<_>>(),
                )
            })
            .filter(|it| it.1.len() >= 6)
            .collect();
        let nodes: FastSet<Def> = trees.iter().flat_map(|it| &it.1).copied().collect();
        let mentions = (self.fields.all_mentions()).filter(|it| nodes.contains(&it.1.adt));
        let mentions: FastSet<_> = mentions.map(|it| (krate(it.0), it.1)).collect();
        let reads = |by: Sym, field: FieldId| mentions.contains(&(by, field));
        let mut varies: FastSet<(Sym, FieldId)> = FastSet::default();
        let mut built: FastMap<(Sym, FieldId), (u32, Sym, Span, Def)> = FastMap::default();
        let mut builds: FastMap<Def, FastMap<Sym, usize>> = FastMap::default();
        for (func, set) in self.fields.all_sets() {
            if !nodes.contains(&set.field.adt) || world.def(func).flags.has(DefFlags::DERIVED) {
                continue;
            }
            let (key, site) = (
                (krate(func), set.field),
                (set.span.lo, set.span.file, set.span, func),
            );
            if set.by != By::Constant {
                varies.insert(key);
            }
            if set.by != By::Assignment {
                *(builds.entry(set.field.adt).or_default())
                    .entry(key.0)
                    .or_default() += 1;
                let first = built.entry(key).or_insert(site);
                if (site.0, world.str(site.1)) < (first.0, world.str(first.1)) {
                    *first = site;
                }
            }
        }
        let keeps = |by: Sym, field: FieldId| reads(by, field) && varies.contains(&(by, field));
        let is_rebuilt = |by: Sym, node: Def| {
            let kept = self.data(node).filter(|it| keeps(by, it.0)).count();
            kept >= 2 && kept * 2 > self.data(node).count()
        };
        let crates: FastSet<Sym> = built.keys().map(|it| it.0).collect();
        let mut found = Vec::new();
        for (tree, nodes) in &trees {
            let sites = |by: Sym| -> usize {
                (nodes.iter().filter_map(|it| builds.get(it)?.get(&by))).sum()
            };
            let most = crates.iter().map(|&it| sites(it)).max().unwrap_or_default();
            for &by in crates
                .iter()
                .filter(|&&it| it != krate(*tree) && (1..most).contains(&sites(it)))
            {
                let rebuilt: Vec<Def> = (nodes.iter().copied())
                    .filter(|&it| is_rebuilt(by, it))
                    .collect();
                for &node in rebuilt.iter().filter(|_| rebuilt.len() >= 6) {
                    let is_set = |id| {
                        (crates.iter()).any(|&it| it != krate(node) && varies.contains(&(it, id)))
                    };
                    for (id, field) in self.data(node) {
                        if let Some(&(.., at, func)) = built.get(&(by, id))
                            && let Some(func) = world.func(func)
                            && is_flag(world, field.ty)
                            && is_set(id)
                            && !varies.contains(&(by, id))
                            && !reads(by, id)
                            && !self.is_meant(id)
                        {
                            let (node, name) = (world.name(node), world.str(field.name));
                            let message = format!(
                                "this crate reads most of `{node}` and builds it again, but never reads `{name}` and always puts a constant in it"
                            );
                            found.push((func.span, finding(world, at, message, field)));
                        }
                    }
                }
            }
        }
        found
    }
}
