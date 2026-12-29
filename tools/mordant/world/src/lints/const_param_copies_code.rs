use crate::copies::{Copies, Size, in_loops, params};
use crate::ir::*;
use crate::{FastMap, FastSet, Finding, Lint, Location, Pass, Patterns, World};
use std::collections::BTreeSet;

/// A `const` parameter of type `bool` or of an enum, for whose values much code is compiled
/// again although little of it reads the parameter. It spreads: every function that is handed a
/// `Parser<STRICT>` is compiled once for each value. As a field or an argument it costs a branch
/// where it is read, and the copies are gone.
///
/// The parameters that are passed to each other count as one, and the finding is at the item
/// that the most copies belong to. It needs `copied-code-min-statements` (default 1000)
/// statements of MIR that more than one copy has, so not what a value rules out, and 150 of them
/// for each place that reads the parameter. Stays quiet if most of these places are in loops, on
/// numbers, which size types and unroll loops, and where a trait has one impl for each value. A
/// function that also reads a number parameter does not count: what that folds away is not known.
pub const LINT: Lint = Lint {
    name: "const_param_copies_code",
    group: "duplication",
    summary: "a const parameter for whose values much more code is compiled than reads it",
};

const MIN_FOR_EACH_READ: Size = 150;

/// A parameter of a function, an impl or a type.
type Slot = (Def, Sym);

#[derive(Default)]
struct Seen {
    same: Vec<(Slot, Slot)>,
    reads: Vec<(Slot, Span)>,
    reads_in_loops: Vec<(Slot, Span)>,
    numbers: Vec<Slot>,
    flags: Vec<Slot>,
}

struct Scan<'a> {
    world: &'a World,
    item: Def,
    seen: Seen,
    tys: FastSet<Ty>,
}

impl Scan<'_> {
    fn pass(&mut self, to: Def, args: &[Arg]) {
        for (arg, &param) in args.iter().zip(params(self.world, to)) {
            if let Arg::ConstParam(name) = *arg {
                self.seen.same.push(((self.item, name), (to, param)));
            }
        }
        for arg in args {
            if let Arg::Ty(ty) = *arg {
                self.ty(ty);
            }
        }
    }

    fn ty(&mut self, ty: Ty) {
        if self.world.flags(ty).has(TyFlags::GENERIC) && self.tys.insert(ty) {
            match self.world.ty(ty) {
                TyKind::Adt(def, args) | TyKind::FnDef(def, args) => self.pass(*def, args),
                kind => (crate::calls::parts(kind).iter()).for_each(|&it| self.ty(it)),
            }
        }
    }

    fn read(&mut self, operand: &Operand, span: Span) {
        let Some(constant) = operand.constant() else {
            return;
        };
        self.ty(constant.ty);
        if let Value::Param(name) = constant.value {
            self.seen.reads.push(((self.item, name), span));
            if !matches!(self.world.ty(constant.ty), TyKind::Bool | TyKind::Adt(..)) {
                self.seen.numbers.push((self.item, name));
            } else {
                self.seen.flags.push((self.item, name));
            }
        } else if let Some(item) = constant.item {
            self.pass(item, &constant.args);
            let names = params(self.world, self.item).iter();
            let is_read = |it: &&Sym| names_const(self.world, &constant.args, **it);
            let reads = names.filter(is_read).map(|&it| ((self.item, it), span));
            self.seen.reads.extend(reads);
        }
    }

    fn body(&mut self, body: &Body) {
        body.locals.iter().for_each(|it| self.ty(it.ty));
        for (data, in_loop) in body.blocks.iter().zip(in_loops(body)) {
            let before = self.seen.reads.len();
            for stmt in &data.stmts {
                (stmt.kind.operands().iter()).for_each(|it| self.read(it, stmt.span));
            }
            (data.term.operands().iter()).for_each(|it| self.read(it, data.span));
            let new = self.seen.reads.iter().skip(before).filter(|_| in_loop);
            self.seen.reads_in_loops.extend(new);
            if let Term::Call { callee, .. } = &data.term
                && let Callee::Fn { def, args, .. } = callee
            {
                self.pass(*def, args);
            }
        }
        body.promoted.iter().for_each(|it| self.body(it));
    }
}

fn names_const(world: &World, args: &[Arg], name: Sym) -> bool {
    let is_given = |ty| (world.as_adt(ty)).is_some_and(|it| it.1.contains(&Arg::ConstParam(name)));
    args.iter().any(|arg| match *arg {
        Arg::Ty(ty) => world.mentions(ty, &is_given),
        arg => arg == Arg::ConstParam(name),
    })
}

fn scan(world: &World, item: Def, visit: impl FnOnce(&mut Scan<'_>)) -> Seen {
    let mut scan = Scan {
        world,
        item,
        seen: Seen::default(),
        tys: FastSet::default(),
    };
    if !params(world, item).is_empty() {
        visit(&mut scan);
    }
    scan.seen
}

#[derive(Default)]
struct Sets(FastMap<Slot, Slot>);

impl Sets {
    fn find(&mut self, slot: Slot) -> Slot {
        let mut root = slot;
        while let Some(&up) = self.0.get(&root).filter(|it| **it != root) {
            root = up;
        }
        self.0.insert(slot, root);
        root
    }

    fn join(&mut self, a: Slot, b: Slot) {
        let (a, b) = (self.find(a), self.find(b));
        self.0.insert(a.max(b), a.min(b));
    }
}

#[derive(Default)]
struct Spread {
    funcs: usize,
    repeated: Size,
    by_owner: FastMap<Slot, Size>,
    reads: FastSet<Span>,
    reads_in_loops: FastSet<Span>,
    is_needed: bool,
    /// Some place reads it as a `bool` or an enum.
    is_flag: bool,
}

/// The type whose method it is, if the parameter is that type's, or else the outermost function.
fn owner<'a>(world: &'a World, mut func: &'a Func, name: Sym) -> Slot {
    while let Some(parent) = func.parent.and_then(|it| world.func(it)) {
        func = parent;
    }
    let of_type = func.self_ty.and_then(|ty| {
        let (adt, args) = world.as_adt(ty)?;
        let at = args.iter().position(|it| *it == Arg::ConstParam(name))?;
        Some((adt, *params(world, adt).get(at)?))
    });
    of_type.unwrap_or((func.def, name))
}

/// The parameters of types that a trait is implemented for value by value.
fn split_by_impls(world: &World) -> Vec<Slot> {
    let mut split = Vec::new();
    for imp in &world.impls {
        if (imp.trait_args.iter()).any(|it| matches!(it, Arg::Const(_))) {
            let parent = |it: Def| world.generics(it).and_then(|it| it.parent);
            for item in world.defs().filter(|&it| parent(it) == Some(imp.of_trait)) {
                let given = imp.trait_args.iter().zip(params(world, item));
                let given = given.filter(|it| matches!(it.0, Arg::Const(_)));
                split.extend(given.map(|it| (item, *it.1)));
            }
        }
        if let Some((adt, args)) = world.as_adt(world.peel_refs(imp.self_ty)) {
            let given = args.iter().zip(params(world, adt));
            let given = given.filter(|it| matches!(it.0, Arg::Const(_)));
            split.extend(given.map(|it| (adt, *it.1)));
        }
    }
    split
}

pub struct ConstParamCopiesCode<'a> {
    pub min: Size,
    pub debug_only: &'a Patterns,
    /// The owners of the parameters that an earlier target has reported.
    pub known: BTreeSet<(Location, String)>,
}

impl Pass for ConstParamCopiesCode<'_> {
    fn check(&mut self, world: &World, found: &mut Vec<Finding>) {
        let mut seen = world.each_body(|func, body| {
            scan(world, func.def, |scan| {
                scan.body(body);
                func.self_ty.into_iter().for_each(|it| scan.ty(it));
                let names = params(world, func.def).iter();
                let around = func.parent.iter();
                let around = around.flat_map(|&it| names.clone().map(move |&name| (it, name)));
                (scan.seen.same).extend(around.map(|it| ((func.def, it.1), it)));
            })
        });
        seen.extend(world.adts().map(|adt| {
            let fields = adt.variants.iter().flat_map(|it| &it.fields);
            scan(world, adt.def, |scan| fields.for_each(|it| scan.ty(it.ty)))
        }));
        let mut sets = Sets::default();
        for &(a, b) in seen.iter().flat_map(|it| &it.same) {
            sets.join(a, b);
        }
        let mut spreads: FastMap<Slot, Spread> = FastMap::default();
        for &(slot, at) in seen.iter().flat_map(|it| &it.reads) {
            spreads.entry(sets.find(slot)).or_default().reads.insert(at);
        }
        for &(slot, at) in seen.iter().flat_map(|it| &it.reads_in_loops) {
            let spread = spreads.entry(sets.find(slot)).or_default();
            spread.reads_in_loops.insert(at);
        }
        let numbers = seen.iter().flat_map(|it| &it.numbers).copied();
        for slot in numbers.chain(split_by_impls(world)) {
            spreads.entry(sets.find(slot)).or_default().is_needed = true;
        }
        for &slot in seen.iter().flat_map(|it| &it.flags) {
            spreads.entry(sets.find(slot)).or_default().is_flag = true;
        }
        let copies = Copies::new(world, self.debug_only);
        let folded: FastSet<Def> =
            (seen.iter().flat_map(|it| &it.numbers).map(|it| it.0)).collect();
        let counts = |it: &&Func| copies.is_generic_body(it.def) && !folded.contains(&it.def);
        for func in world.funcs().filter(counts) {
            let names = params(world, func.def);
            let roots: Vec<Slot> = names.iter().map(|&it| sets.find((func.def, it))).collect();
            for (n, (&name, &root)) in names.iter().zip(&roots).enumerate() {
                let Some(spread) = spreads
                    .get_mut(&root)
                    .filter(|_| !roots[..n].contains(&root))
                else {
                    continue;
                };
                let alike = copies.alike(func.def, |it| roots.get(it) == Some(&root));
                let repeated = |it: &Vec<_>| copies.repeated(func.def, it, |_| true);
                let repeated: Size = alike.iter().map(repeated).sum();
                spread.funcs += usize::from(repeated > 0);
                spread.repeated += repeated;
                *spread.by_owner.entry(owner(world, func, name)).or_default() += repeated;
            }
        }
        let is_costly = |it: &&Spread| {
            !it.is_needed
                && it.is_flag
                && it.repeated >= self.min.max(MIN_FOR_EACH_READ * it.reads.len() as Size)
                && 2 * it.reads_in_loops.len() <= it.reads.len()
        };
        let mut reported = Vec::new();
        found.extend(spreads.values().filter(is_costly).filter_map(|spread| {
            let mut owners: Vec<(&Slot, &Size)> = spread.by_owner.iter().collect();
            owners.sort_by_key(|it| (std::cmp::Reverse(*it.1), world.path(it.0.0)));
            let at = |def| world.location(world.def(def).span);
            let key = |it: &(&Slot, &Size)| (at(it.0.0), world.str(it.0.1).to_string());
            if owners.iter().any(|it| self.known.contains(&key(it))) {
                return None;
            }
            reported.extend(owners.iter().map(key));
            let (&(&(first, name), _), rest) = owners.split_first()?;
            let note = |&(slot, size): &(&Slot, &Size)| {
                (at(slot.0), format!("{size} of these statements are here"))
            };
            let read = spread.reads.iter().map(|&it| world.location(it)).min();
            let read = read.map(|it| (it, "one of the places that read it".to_string()));
            let name = world.str(name);
            Some(Finding {
                lint: LINT.name,
                at: at(first),
                message: format!(
                    "`{name}` makes the compiler repeat {} statements (as MIR) of {} functions, and the places that read it number {}",
                    spread.repeated,
                    spread.funcs,
                    spread.reads.len(),
                ),
                notes: rest.iter().take(3).map(note).chain(read).collect(),
                help: format!("make `{name}` a field or an argument, and measure the code that branches on it"),
            })
        }));
        self.known.extend(reported);
    }
}
