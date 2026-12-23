use crate::flow::{Graph, Origin, Origins};
use crate::ir::*;
use crate::owners::known::{OPTION, RESULT};
use crate::pure::Pure;
use crate::{Config, FastMap, FastSet, Finding, Lint, Location, Pass, World};

/// A call allocates, clones or formats a value before the test that decides whether anything
/// reads it, so a way that does not fail drops it unread. Or nothing reads it at all.
///
/// Quiet where the call cannot simply move below the test: it can fail, it takes `&mut`, it runs
/// a closure or a function that acts, what it reads can change, move or end on the way, the
/// variable is also set elsewhere, or several arms of the test read it. Quiet too where a loop
/// that reads it has no rounds, where the way that drops it fails, and where code that this build
/// leaves out names it.
///
/// Off until `made-then-dropped-enabled` is set.
pub const LINT: Lint = Lint {
    name: "made_then_dropped",
    group: "unused",
    summary: "a value is made before the test that decides whether it is read",
};

const CONTROL_FLOW: &str = "core::ops::control_flow::ControlFlow";

/// The standard functions whose result is new memory, if its type owns any.
fn makes(path: &str) -> bool {
    let (owner, name) = path.rsplit_once("::").unwrap_or_default();
    match owner.rsplit("::").next().unwrap_or_default() {
        "slice" | "str" => matches!(
            name,
            "to_vec"
                | "concat"
                | "join"
                | "repeat"
                | "replace"
                | "to_lowercase"
                | "to_uppercase"
                | "to_ascii_lowercase"
                | "to_ascii_uppercase"
        ),
        "Vec" | "String" | "VecDeque" | "HashMap" | "HashSet" => name.starts_with("with_capacity"),
        _ => matches!(
            path,
            "core::clone::Clone::clone"
                | "core::option::Option::cloned"
                | "core::convert::From::from"
                | "core::convert::Into::into"
                | "core::iter::traits::iterator::Iterator::collect"
                | "core::iter::traits::collect::FromIterator::from_iter"
                | "alloc::borrow::ToOwned::to_owned"
                | "alloc::string::ToString::to_string"
                | "alloc::fmt::format"
                | "alloc::vec::from_elem"
                | "alloc::boxed::box_assume_init_into_vec_unsafe"
                | "std::path::Path::join"
                | "std::path::Path::to_path_buf"
        ),
    }
}

/// The standard functions that give back their first argument, or a view of it.
fn hands_on(path: &str) -> bool {
    matches!(
        path.rsplit("::").next().unwrap_or_default(),
        "must_use"
            | "deref"
            | "borrow"
            | "as_ref"
            | "as_deref"
            | "as_slice"
            | "as_str"
            | "as_bytes"
            | "as_path"
            | "into_bytes"
            | "into_boxed_slice"
            | "into_boxed_str"
            | "drop"
    )
}

fn is_heap(path: &str) -> bool {
    (path.starts_with("alloc::") || path.starts_with("std::"))
        && matches!(
            path.rsplit("::").next().unwrap_or_default(),
            "Vec"
                | "String"
                | "Box"
                | "VecDeque"
                | "HashMap"
                | "HashSet"
                | "BTreeMap"
                | "BTreeSet"
                | "CString"
                | "OsString"
                | "PathBuf"
        )
}

/// What holds for every body of one target.
struct Known<'a> {
    world: &'a World,
    config: &'a Config,
    pure: Pure<'a>,
    costly: FastSet<Def>,
    failures: FastSet<Def>,
    immutable_types: FastSet<Def>,
}

impl Known<'_> {
    /// Whether a copy of a value of the type has memory of its own.
    fn owns_heap(&self, ty: Ty, depth: u32) -> bool {
        let world = self.world;
        let inner = |it| depth > 0 && self.owns_heap(it, depth - 1);
        match world.ty(ty) {
            TyKind::Tuple(items) => items.iter().copied().any(inner),
            TyKind::Array(item, _) => inner(*item),
            TyKind::Adt(def, args) => {
                let variants = world.adt(*def).filter(|_| world.is_member(*def));
                let variants = variants.into_iter().flat_map(|it| &it.variants);
                let holds = world.path(*def) == OPTION || world.holds_argument(*def);
                let is_inner = |it: &Arg| matches!(it, Arg::Ty(it) if inner(*it));
                is_heap(world.path(*def))
                    || variants.flat_map(|it| &it.fields).any(|it| inner(it.ty))
                    || holds && args.iter().any(is_inner)
            }
            _ => false,
        }
    }

    /// Whether the type has a raw pointer in it, to memory that other code may change.
    fn points_out(&self, ty: Ty, depth: u32) -> bool {
        let world = self.world;
        world.mentions(ty, &|it| {
            let def = world.as_adt(it).map(|it| it.0);
            let def = def.filter(|it| world.is_member(*it) && !self.immutable_types.contains(it));
            let variants = def.and_then(|it| world.adt(it)).map(|it| &it.variants);
            let mut fields = variants.into_iter().flatten().flat_map(|it| &it.fields);
            world.is_raw_pointer(it)
                || depth > 0 && fields.any(|it| self.points_out(it.ty, depth - 1))
        })
    }

    /// Whether a function that is given a value of the type can run code that it does not know: a
    /// closure, a function, or the `next` of an iterator that is not of the standard library.
    fn runs_code(&self, ty: Ty) -> bool {
        let world = self.world;
        let is_code = |it| {
            let kind = world.ty(it);
            matches!(
                kind,
                TyKind::Closure(..) | TyKind::FnDef(..) | TyKind::FnPtr(..)
            )
        };
        let is_next = |it: &Def| world.name(*it) == "next";
        world.mentions(ty, &is_code) || world.may_call().hooks(ty).iter().any(is_next)
    }

    fn is_maker(&self, body: &Body, callee: &Callee, args: &[Operand], made: Ty) -> bool {
        let world = self.world;
        let Some(def) = callee.named() else {
            return false;
        };
        let is_ref = |it| matches!(world.ty(world.operand_ty(body, it)), TyKind::Ref(..));
        let converts = world.path(def).starts_with("core::convert::");
        let is_listed = |it: Option<Def>| it.is_some_and(|it| self.costly.contains(&it));
        world.adt_path(made) != RESULT
            && (is_listed(callee.named())
                || is_listed(callee.resolved())
                || makes(world.path(def))
                    && self.owns_heap(made, 4)
                    && (!converts || args.iter().all(is_ref) && is_heap(world.adt_path(made))))
    }
}

#[derive(Clone, Copy, PartialEq)]
enum Read {
    /// By the statement that makes the value.
    Now,
    /// By a variable that the statement reads.
    Earlier,
}

struct Inputs {
    places: Vec<Place>,
    are_shared: bool,
}

struct Look<'a> {
    known: &'a Known<'a>,
    func: &'a Func,
    body: &'a Body,
    graph: Graph,
    origins: Origins<'a>,
}

impl Look<'_> {
    /// The name of a variable that the code itself declares, not a macro or a `?`.
    fn name(&self, local: Local) -> Option<&str> {
        let (world, local) = (self.known.world, &self.body.locals[local as usize]);
        let is_written = world.macros(local.span).next().is_none();
        Some(world.str(local.name.filter(|_| is_written)?))
    }

    fn is_temporary(&self, local: Local) -> bool {
        self.name(local).is_none() && !self.body.is_arg(local)
    }

    fn hands_on(&self, data: &BlockData) -> bool {
        let (world, body) = (self.known.world, self.body);
        let Term::Call {
            callee, args, dest, ..
        } = &data.term
        else {
            return false;
        };
        match (callee.named(), callee.resolved(), &args[..]) {
            (_, Some(def), [_]) if world.is_member(def) => {
                matches!(world.ty(world.place_ty(body, dest)), TyKind::Ref(..))
                    && self.known.pure.ends(body, data)
            }
            (Some(def), _, [_]) => !world.is_member(def) && hands_on(world.path(def)),
            _ => false,
        }
    }

    /// The local that the assignment only gives another name, a view or a `Some`.
    fn renamed(&self, to: &Place, value: &Rvalue) -> Option<Local> {
        let to = to.as_local()?;
        let from = match value {
            Rvalue::Use(it) | Rvalue::Cast(Cast::Unsize, it, _) => it.as_local(),
            Rvalue::Ref(Mutability::Not, it) => {
                (it.proj.iter().all(|it| *it == Proj::Deref)).then_some(it.local)
            }
            Rvalue::Aggregate(Aggregate::Adt { def, .. }, items) => match &items[..] {
                [it] if self.known.world.path(*def) == OPTION => it.as_local(),
                _ => None,
            },
            _ => None,
        };
        from.filter(|_| to != RETURN && !self.body.is_arg(to))
    }

    /// The locals that hold the value or a view of it.
    fn names(&self, made: Local) -> FastSet<Local> {
        let mut names: FastSet<Local> = [made].into_iter().collect();
        loop {
            let before = names.len();
            for data in &self.body.blocks {
                for stmt in &data.stmts {
                    if let StmtKind::Assign(to, value) = &stmt.kind
                        && (self.renamed(to, value)).is_some_and(|it| names.contains(&it))
                    {
                        names.insert(to.local);
                    }
                }
                if let Term::Call { args, dest, .. } = &data.term
                    && let (Some(from), Some(to)) = (args.first(), dest.as_local())
                    && from.as_local().is_some_and(|it| names.contains(&it))
                    && to != RETURN
                    && self.hands_on(data)
                {
                    names.insert(to);
                }
            }
            if names.len() == before {
                return names;
            }
        }
    }

    fn reads(&self, names: &FastSet<Local>, data: &BlockData) -> bool {
        let is_it = |it: &Place| names.contains(&it.local);
        let has_it = |all: Vec<&Operand>| all.into_iter().filter_map(Operand::place).any(is_it);
        let in_stmt = |stmt: &Stmt| match &stmt.kind {
            StmtKind::Assign(to, value) if is_it(to) && self.renamed(to, value).is_some() => false,
            StmtKind::Assign(to, value) => {
                has_it(value.operands())
                    || value.place().is_some_and(is_it)
                    || is_it(to) && !to.proj.is_empty()
            }
            other => has_it(other.operands()),
        };
        let in_term = match &data.term {
            Term::Call { dest, .. } if is_it(dest) && self.hands_on(data) => false,
            other => has_it(other.operands()),
        };
        in_term || data.stmts.iter().any(in_stmt)
    }

    /// What the arguments are worked out from. `None` if working them out changes something.
    fn inputs(&self, args: &[Operand]) -> Option<Inputs> {
        let (world, body) = (self.known.world, self.body);
        let (mut places, mut are_shared, mut seen) = (Vec::new(), false, FastSet::default());
        if (args.iter()).any(|it| self.known.runs_code(world.operand_ty(body, it))) {
            return None;
        }
        let read_now = |it| (it, Read::Now);
        let mut queue: Vec<_> = (args.iter().filter_map(Operand::place).map(read_now)).collect();
        while let Some((place, when)) = queue.pop() {
            let local = &body.locals[place.local as usize];
            let is_temporary = self.is_temporary(place.local);
            let borrows = |it| matches!(world.ty(it), TyKind::Ref(..));
            let pointee = (!place.is_indirect() && !is_temporary && borrows(local.ty))
                .then(|| place.project(&[Proj::Deref]));
            let itself = (!is_temporary || place.is_indirect()).then(|| place.clone());
            for it in itself.into_iter().chain(pointee) {
                let it = self.origins.resolve(&it);
                are_shared |= self.is_shared(&it, when);
                places.extend((!self.is_temporary(it.local)).then_some(it));
            }
            if !seen.insert(place.local) || !is_temporary && !world.mentions(local.ty, &borrows) {
                continue;
            }
            let when = if is_temporary { when } else { Read::Earlier };
            let is_now = when == Read::Now;
            let from: Vec<&Place> = match self.origins.of(place.local) {
                Origin::Value(_, Rvalue::Ref(Mutability::Mut, _)) | Origin::Many if is_now => {
                    return None;
                }
                Origin::Call(at, callee, args) if is_now && self.acts(at.block, callee, args) => {
                    return None;
                }
                Origin::Value(_, value) => (value.operands().into_iter())
                    .filter_map(Operand::place)
                    .chain(value.place())
                    .collect(),
                Origin::Call(_, _, args) => args.iter().filter_map(Operand::place).collect(),
                Origin::Arg | Origin::Many => Vec::new(),
            };
            queue.extend(from.into_iter().map(|it| (it, when)));
        }
        Some(Inputs { places, are_shared })
    }

    fn acts(&self, at: Block, callee: &Callee, args: &[Operand]) -> bool {
        let (known, body) = (self.known, self.body);
        let is_unknown = |it| known.world.is_member(it) && !known.costly.contains(&it);
        (args.iter()).any(|it| known.runs_code(known.world.operand_ty(body, it)))
            || callee.resolved().is_none_or(is_unknown) && !known.pure.ends(body, body.block(at))
    }

    /// Whether code that does not get the place can change it. What a variable has borrowed
    /// earlier changes only if the borrow came out of a raw pointer.
    fn is_shared(&self, place: &Place, when: Read) -> bool {
        let (known, ty) = (self.known, |it| self.known.world.place_ty(self.body, it));
        let is_immutable = (known.world.as_adt(known.world.peel_refs(ty(place))))
            .is_some_and(|it| known.immutable_types.contains(&it.0));
        let prefixes: Vec<Place> = (0..place.proj.len()).map(|it| place.prefix(it)).collect();
        prefixes.iter().any(|it| known.world.is_raw_pointer(ty(it)))
            || !is_immutable
                && match when {
                    Read::Now => {
                        !known.world.flags(ty(place)).has(TyFlags::FREEZE)
                            || known.points_out(ty(place), 3)
                    }
                    Read::Earlier => known.points_out(ty(place), 1),
                }
    }

    /// Whether the block can change, move or end one of the places.
    fn disturbs(&self, inputs: &Inputs, data: &BlockData) -> bool {
        let (world, body) = (self.known.world, self.body);
        let meets = |it: &Place| {
            let it = self.origins.resolve(it);
            (inputs.places.iter()).any(|input| input.starts_with(&it) || it.starts_with(input))
        };
        let moves = |all: Vec<&Operand>| {
            let is_owned = |it| !world.flags(world.operand_ty(body, it)).has(TyFlags::COPY);
            (all.into_iter()).any(|it| matches!(it, Operand::Move(to) if meets(to) && is_owned(it)))
        };
        let in_stmt = |stmt: &Stmt| match &stmt.kind {
            StmtKind::Assign(to, value) => {
                meets(to)
                    || moves(value.operands())
                    || matches!(value, Rvalue::Ref(Mutability::Mut, it)
                        | Rvalue::RawPtr(Mutability::Mut, it) if meets(it))
            }
            StmtKind::SetDiscriminant(to, _) => meets(to),
            StmtKind::StorageDead(it) => meets(&Place::local(*it)),
            StmtKind::CopyNonOverlapping(..) => true,
        };
        data.stmts.iter().any(in_stmt)
            || match &data.term {
                Term::Call { dest, .. } => {
                    meets(dest)
                        || moves(data.term.operands())
                        || inputs.are_shared && !self.known.pure.ends(body, data)
                }
                Term::Drop { place, .. } => meets(place),
                Term::Opaque(_) => true,
                _ => false,
            }
    }

    /// Whether the block makes an `Err`, returns `None` or reports a failure.
    fn fails(&self, block: Block) -> bool {
        let (world, data) = (self.known.world, self.body.block(block));
        let is_err = |it: &Stmt| match &it.kind {
            StmtKind::Assign(to, Rvalue::Aggregate(Aggregate::Adt { def, variant, .. }, _)) => {
                match world.path(*def) {
                    RESULT => *variant == 1,
                    OPTION => *variant == 0 && to.as_local() == Some(RETURN),
                    _ => false,
                }
            }
            _ => false,
        };
        let reports = |it: Def| {
            world.name(it) == "from_residual"
                || world.def(it).flags.has(DefFlags::COLD)
                || self.known.failures.contains(&it)
        };
        data.stmts.iter().any(is_err)
            || matches!(&data.term, Term::Call { callee, .. }
                if callee.named().is_some_and(reports) || callee.resolved().is_some_and(reports))
    }

    /// Where the block leads, but for the arm that a failed call takes.
    fn ways(&self, block: Block) -> Vec<Block> {
        let (world, term) = (self.known.world, &self.body.block(block).term);
        let Term::Switch {
            on,
            arms,
            otherwise,
        } = term
        else {
            return term.successors();
        };
        let success = match on.as_local().map(|it| self.origins.of(it)) {
            Some(Origin::Value(_, Rvalue::Discriminant(it))) => {
                let path = world.adt_path(world.place_ty(self.body, it));
                (path == RESULT || path == CONTROL_FLOW).then_some(0)
            }
            Some(Origin::Call(_, callee, _)) => match callee.named().map(|it| world.path(it)) {
                Some("core::result::Result::is_err") => Some(0),
                Some("core::result::Result::is_ok") => Some(1),
                _ => None,
            },
            _ => None,
        };
        match success {
            Some(value) => {
                vec![(arms.iter().find(|it| it.0 == value)).map_or(*otherwise, |it| it.1)]
            }
            None => term.successors(),
        }
    }

    /// Whether a way leads from the block to a return, or to `again`, without a failure.
    fn can_succeed(&self, start: Block, again: Block) -> bool {
        let (mut seen, mut queue) = (FastSet::default(), vec![start]);
        while let Some(block) = queue.pop() {
            if !seen.insert(block) || self.fails(block) {
                continue;
            }
            if block == again || matches!(self.body.block(block).term, Term::Return) {
                return true;
            }
            queue.extend(self.ways(block));
        }
        false
    }

    /// Whether code that a `cfg` or a constant rules out has one of the names in it.
    fn is_named_out_of_sight(&self, names: &FastSet<Local>) -> bool {
        let (world, within) = (self.known.world, self.func.span);
        let Some(syntax) = world.syntax(within.file) else {
            return true;
        };
        let decided = self
            .body
            .blocks
            .iter()
            .filter_map(|it| it.term.decided_by());
        let decided: Vec<Span> = decided.map(|it| it.condition).collect();
        let is_decided = |it: &&Branch| decided.iter().any(|by| it.condition.contains(by.lo));
        let branches = syntax.branches.iter().filter(is_decided);
        let spans = (branches.map(|it| it.decides)).chain(syntax.gated.iter().map(|it| it.at));
        let names: Vec<&str> = names.iter().filter_map(|&it| self.name(it)).collect();
        let mut texts = (spans.filter(|it| it.is_within(within.lo, within.hi))).filter_map(|it| {
            world.source(Span {
                file: within.file,
                ..it
            })
        });
        texts.any(|text| {
            let mut words = text.split(|it: char| !it.is_alphanumeric() && it != '_');
            words.any(|it| names.contains(&it))
        })
    }

    /// Whether each of the locals gets its value in one place.
    fn are_set_once(&self, names: &FastSet<Local>) -> bool {
        let stmts = self.body.blocks.iter().flat_map(|it| &it.stmts);
        let assigned = stmts.filter_map(|it| match &it.kind {
            StmtKind::Assign(to, _) => to.as_local(),
            _ => None,
        });
        let returned = self.body.calls().filter_map(|it| it.3.as_local());
        let mut seen = FastSet::default();
        (assigned.chain(returned)).all(|it| !names.contains(&it) || seen.insert(it))
    }

    /// Whether `to` is a later part of the condition that `test` starts, and code outside it reads too.
    fn splits_condition(&self, test: Block, to: Block, readers: &[Block]) -> bool {
        let syntax = self.known.world.syntax(self.func.span.file);
        let mut branches = syntax.into_iter().flat_map(|it| &it.branches);
        branches.any(|it| {
            let has = |&block: &Block| it.condition.contains(self.body.block(block).span.lo);
            has(&test) && has(&to) && !readers.iter().all(has)
        })
    }

    /// The test that wastes what the call at `at` makes, if the call can move to all of `to`.
    fn wasting_test(&self, at: Block, to: &[Block], inputs: &Inputs) -> Option<Block> {
        let after = |from| {
            self.graph
                .reachable_after(&[from], |it| it == at || to.contains(&it))
        };
        let leads_on = |it: Block| {
            let after = after(it);
            it != at && (to.contains(&it) || to.iter().any(|&to| after[to as usize]))
        };
        let alive = after(at);
        let between: Vec<Block> = (self.body.each_block().map(|it| it.0))
            .filter(|&it| alive[it as usize] && !to.contains(&it) && leads_on(it))
            .collect();
        let wastes = |&it: &Block| {
            let mut away = self.ways(it).into_iter().filter(|&it| !leads_on(it));
            away.any(|it| self.can_succeed(it, at))
        };
        let span = |&it: &Block| self.body.block(it).span.lo;
        let test = between.iter().copied().filter(wastes).min_by_key(span)?;
        let disturbs = |&it: &Block| self.disturbs(inputs, self.body.block(it));
        (!between.iter().any(disturbs)).then_some(test)
    }

    fn check(&self, at: Block, args: &[Operand], made: Local) -> Option<Finding> {
        let (world, body, graph) = (self.known.world, self.body, &self.graph);
        let names = self.names(made);
        let name = names.iter().filter_map(|&it| self.name(it)).min()?;
        let after = |from| graph.reachable_after(&[from], |it| it == at);
        let alive = after(at);
        let readers: Vec<Block> = (body.each_block())
            .filter(|&(it, data)| alive[it as usize] && self.reads(&names, data))
            .map(|it| it.0)
            .collect();
        let inputs = self.inputs(args)?;
        let place = |it| world.location(body.block(it).span);
        let note = |test| vec![(place(test), "one way from here drops it unread".to_string())];
        let (message, notes, help) = match readers.first() {
            None => {
                let drops = world.may_call().drops(body.locals[made as usize].ty);
                if name.starts_with('_') || !drops.is_empty() {
                    return None;
                }
                (format!("nothing reads `{name}`"), Vec::new(), "remove it")
            }
            Some(_) if readers.contains(&at) || !self.are_set_once(&names) => return None,
            Some(_) if !readers.iter().any(|&it| self.can_succeed(it, at)) => (
                format!("`{name}` is made every time, and only a failure reads it"),
                note(self.wasting_test(at, &readers, &inputs)?),
                "make it where the failure is known",
            ),
            Some(&first) => {
                let is_above = |&it: &Block| readers.iter().all(|&by| graph.dominates(it, by));
                let up = |&it: &Block| graph.immediate_dominator(it);
                let to = (std::iter::successors(Some(first), up).filter(is_above))
                    .take_while(|&it| it != at)
                    .find(|&it| !after(it)[it as usize])?;
                let test = self.wasting_test(at, &[to], &inputs)?;
                if self.splits_condition(test, to, &readers) {
                    return None;
                }
                (
                    format!("`{name}` is made before the test that decides whether it is read"),
                    note(test),
                    "make it after the test",
                )
            }
        };
        (!self.is_named_out_of_sight(&names)).then(|| Finding {
            lint: LINT.name,
            at: place(at),
            message,
            notes,
            help: help.into(),
        })
    }
}

pub struct MadeThenDropped<'a> {
    pub config: &'a Config,
    /// `None` once a target has the call and no finding.
    pub verdicts: FastMap<Location, Option<Finding>>,
}

impl Pass for MadeThenDropped<'_> {
    fn check(&mut self, world: &World, _found: &mut Vec<Finding>) {
        if !self.config.made_then_dropped_enabled {
            return;
        }
        let known = Known {
            world,
            config: self.config,
            pure: Pure::new(world),
            costly: self.config.costly_fns.find(world),
            failures: self.config.failure_fns.find(world),
            immutable_types: self.config.immutable_types.find(world),
        };
        let verdicts = world.each_body(|func, body| {
            let flags = world.def(func.def).flags;
            let is_debug_only =
                |it| (world.macros(it)).any(|it| known.config.debug_only_code.matches(it));
            let makers = body.calls().filter_map(|(at, callee, args, dest)| {
                let made = dest.as_local().filter(|&it| it != RETURN)?;
                let is_maker = known.is_maker(body, callee, args, body.locals[made as usize].ty);
                (is_maker && !is_debug_only(body.block(at).span)).then_some((at, args, made))
            });
            let makers: Vec<_> = makers.collect();
            if makers.is_empty() || flags.has(DefFlags::DERIVED | DefFlags::INCLUDED) {
                return Vec::new();
            }
            let look = Look {
                known: &known,
                func,
                body,
                graph: Graph::new(body),
                origins: Origins::new(world, body),
            };
            let judge = |(at, args, made)| {
                let place = world.location(body.block(at).span);
                (place, look.check(at, args, made))
            };
            makers.into_iter().map(judge).collect()
        });
        for (place, verdict) in verdicts.into_iter().flatten() {
            let known = self
                .verdicts
                .entry(place)
                .or_insert_with(|| verdict.clone());
            if verdict.is_none() {
                *known = None;
            }
        }
    }

    fn finish(&mut self, found: &mut Vec<Finding>) {
        found.extend(self.verdicts.drain().filter_map(|it| it.1));
    }
}
