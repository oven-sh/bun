use std::cell::OnceCell;
use std::collections::BTreeMap;

use crate::calls::{Edge, is_fn_trait};
use crate::flow::Graph;
use crate::ir::*;
use crate::{FastMap, FastSet, Finding, Lint, Location, Pass, Patterns, World};

/// A call that repeats the search of a yes/no question further up: `contains_key` before `get`,
/// `remove` or `[]`, `is_valid` before the `parse` that it is made of, `find(..).is_some()` before
/// `find(..)`, and `!contains` before `insert`. The work is done twice, and only the order of the
/// lines says that the second call finds anything.
///
/// Stays quiet when the operands differ or can change in between, when the search has effects,
/// when moving the call up would skip or reorder an effect, copy or lose the key, or need a borrow
/// that the compiler refuses, and when a macro or another build decides whether the test runs.
pub const LINT: Lint = Lint {
    name: "found_then_looked_up",
    group: "checks",
    summary: "a search that is run to ask whether it finds, and then again for what it finds",
};

const MAX_DEPTH: usize = 6;
const MAX_CALLEE_BLOCKS: usize = 40;
const MAX_TEMPORARIES: usize = 64;

/// A value, named by what it is computed from. `k`, `&k` and `*k` are one.
#[derive(Clone, PartialEq)]
struct Expr {
    base: Base,
    /// A `Deref` is left only where another name for the memory can change it.
    proj: Vec<Proj>,
}

#[derive(Clone, PartialEq)]
enum Base {
    Local(Local),
    Const(Option<Def>, Box<[Arg]>, Value),
    Call(Def, Vec<Arg>, Vec<Expr>),
    Binary(BinOp, Vec<Expr>),
    Cast(Ty, Vec<Expr>),
    Aggregate(Aggregate, Vec<Expr>),
}

#[derive(Clone, PartialEq)]
enum Search {
    Fn(Def, Vec<Arg>),
    Key,
    Item,
    Test,
    Text,
}

#[derive(Clone, Copy, PartialEq)]
enum Role {
    /// The result if the search finds. It is the other one if not.
    Says(bool),
    /// `Some` or `Ok` exactly when the search finds.
    Finds,
    /// `None` or `Err` at least when the search does not find.
    Narrows,
    Indexes,
    Adds,
}

#[derive(Clone)]
struct Question {
    search: Search,
    operands: Vec<Expr>,
    role: Role,
}

#[derive(Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
enum Entry {
    /// Changes nothing until it is told to.
    Lazy,
    Eager,
    /// Does not say whether the key is there.
    Blind,
}

struct Facts<'a> {
    world: &'a World,
    effects: FastMap<Def, Def>,
    /// With what generic code and other crates can call back.
    any_effects: FastMap<Def, Def>,
    reads_shared: FastMap<Def, Def>,
    /// With whether the function changes something even if the search does not find.
    wraps: FastMap<Def, (Question, bool)>,
    entries: FastMap<Def, Vec<&'a Func>>,
    /// The types of the workspace that have an `is_some` of their own.
    optional: FastSet<Def>,
}

struct Call {
    block: Block,
    at: Span,
    /// From the function that is called to the innermost search.
    asked: Vec<Question>,
    /// The temporaries that make its operands.
    via: Vec<Local>,
}

/// For each block, whether it can run after the test.
struct Ways {
    /// With the answer that leads to the second call.
    taken: Vec<bool>,
    other: Vec<bool>,
    /// With that answer, and not after the second call.
    without: Vec<bool>,
    between: FastSet<Block>,
}

struct Cx<'a> {
    facts: &'a Facts<'a>,
    body: &'a Body,
    graph: OnceCell<Graph>,
    sources: Vec<Option<(Block, Option<&'a Rvalue>)>>,
    /// A binding of a `match` arm has another local in the guard.
    in_guard: FastMap<Local, Local>,
}

/// `true` is also `Some`, `Ok` and `Continue`.
type Known = BTreeMap<Local, bool>;

impl Expr {
    fn of(base: Base) -> Expr {
        let proj = Vec::new();
        Expr { base, proj }
    }

    fn parts(&self) -> &[Expr] {
        match &self.base {
            Base::Local(_) | Base::Const(..) => &[],
            Base::Call(_, _, it) | Base::Binary(_, it) | Base::Cast(_, it) => it,
            Base::Aggregate(_, it) => it,
        }
    }

    fn any(&self, test: &impl Fn(&Expr) -> bool) -> bool {
        test(self) || self.parts().iter().any(|it| it.any(test))
    }

    fn overlaps(&self, other: &Expr) -> bool {
        let is_apart =
            |it: (&Proj, &Proj)| matches!(it, (Proj::Field(a, _), Proj::Field(b, _)) if a != b);
        self.any(&|it| {
            let is_index =
                |it: &Proj| matches!(*it, Proj::Index(by) if other.base == Base::Local(by));
            it.proj.iter().any(is_index)
                || it.base == other.base && !it.proj.iter().zip(&other.proj).any(is_apart)
        })
    }

    /// As the caller names it.
    fn given(&self, operands: &[Expr], arg: &impl Fn(Arg) -> Option<Arg>) -> Option<Expr> {
        let parts = self.parts().iter().map(|it| it.given(operands, arg));
        let parts = parts.collect::<Option<Vec<Expr>>>()?;
        let (base, before) = match &self.base {
            Base::Local(param) => {
                let given = operands.get(param.checked_sub(1)? as usize)?;
                (given.base.clone(), &given.proj[..])
            }
            Base::Call(def, args, _) => {
                let args = args.iter().map(|&it| arg(it)).collect::<Option<_>>()?;
                (Base::Call(*def, args, parts), &[][..])
            }
            Base::Const(_, args, _) if args.is_empty() => (self.base.clone(), &[][..]),
            _ => return None,
        };
        let proj = [before, &self.proj].concat();
        (!self.proj.iter().any(|it| matches!(it, Proj::Index(_)))).then_some(Expr { base, proj })
    }
}

fn is_mut(world: &World, ty: Ty) -> bool {
    let is_mut = |it| matches!(world.ty(it), TyKind::Ref(Mutability::Mut, _));
    world.mentions(ty, &is_mut)
}

/// The variant that lets `?` go on.
fn good_variant(world: &World, ty: Ty) -> Option<u32> {
    match world.adt_path(ty) {
        "core::option::Option" => Some(1),
        "core::result::Result" | "core::ops::control_flow::ControlFlow" => Some(0),
        _ => None,
    }
}

fn holds_borrow(world: &World, ty: Ty, depth: u32) -> bool {
    world.mentions(ty, &|it| match world.as_adt(it).map(|it| world.adt(it.0)) {
        None => matches!(world.ty(it), TyKind::Ref(..)),
        Some(adt) => {
            let variants = adt.into_iter().flat_map(|it| &it.variants);
            let mut fields = variants.flat_map(|it| &it.fields);
            depth > 0 && fields.any(|it| holds_borrow(world, it.ty, depth - 1))
        }
    })
}

/// For a function of another crate, whether it writes and whether it reads shared memory.
fn of_other_crate(world: &World, def: Def) -> [bool; 2] {
    let (path, name) = (world.path(def), world.name(def));
    let starts = |words: &[&str]| words.iter().any(|it| name.starts_with(it));
    let is_std = match world.str(world.def(def).krate) {
        "core" | "alloc" | "hashbrown" => !path.contains("::atomic::"),
        "std" => path.contains("std::collections::") || path.contains("LazyLock"),
        _ => false,
    };
    let (is_cell, is_raw) = (path.contains("core::cell::"), path.contains("ptr::"));
    let writes = match name {
        "from_raw" | "from_raw_in" | "from_raw_parts_mut" | "upgrade" | "wake_by_ref" => true,
        "get" | "borrow" | "deref" | "deref_mut" | "drop" | "new" | "as_ptr" => false,
        _ => {
            is_cell
                || is_raw && starts(&["write", "copy", "swap", "replace", "drop", "as_mut"])
                || path.contains("::alloc::") && name.contains("alloc")
        }
    };
    [!is_std || writes, is_cell || is_raw && name == "as_ref"]
}

impl<'a> Facts<'a> {
    fn new(world: &'a World, pure: &Patterns) -> Self {
        let pure = pure.find(world);
        let own = world.each_body(|func, body| (func.def, own_effects(world, body)));
        let is_bare = |it: &Func| it.body.is_none() && it.declared_by.is_none();
        let is_outside = |&it: &Def| {
            matches!(world.def(it).kind, DefKind::Fn | DefKind::Method)
                && world.func(it).is_none_or(is_bare)
        };
        let outside = world.defs().filter(is_outside);
        let all = Vec::from_iter(outside.map(|it| (it, of_other_crate(world, it))).chain(own));
        let reaching = |n: usize, follows: fn(Edge) -> bool| {
            let goals = all.iter().filter(|it| it.1[n] && !pure.contains(&it.0));
            let follows = |from, _, edge| follows(edge) && !pure.contains(&from);
            world.may_call().reaching(goals.map(|it| it.0), follows)
        };
        let is_decided = |it| !matches!(it, Edge::Virtual | Edge::Hook);
        let mut facts = Facts {
            world,
            effects: reaching(0, is_decided),
            any_effects: reaching(0, |_| true),
            reads_shared: reaching(1, is_decided),
            wraps: FastMap::default(),
            entries: FastMap::default(),
            optional: (world.funcs().filter(|it| world.name(it.def) == "is_some"))
                .filter_map(|it| Some(world.as_adt(it.self_ty?)?.0))
                .collect(),
        };
        for func in world.funcs().filter(|it| entry(world, it).is_some()) {
            let of = func.self_ty.and_then(|it| world.as_adt(it));
            (of.into_iter()).for_each(|it| facts.entries.entry(it.0).or_default().push(func));
        }
        let wraps = world.each_body(|func, body| {
            (body.blocks.len() <= MAX_CALLEE_BLOCKS).then_some(())?;
            let wrapped = Cx::new(&facts, body).wrapped()?;
            (!world.has_twin(func.def)).then_some((func.def, wrapped))
        });
        facts.wraps = wraps.into_iter().flatten().collect();
        facts
    }

    /// The question, and what it is in terms of each function that it only wraps.
    fn unwrapped(&self, asked: Question) -> Vec<Question> {
        let inner = |outer: &Question| {
            let Search::Fn(def, args) = &outer.search else {
                return None;
            };
            let (inner, acts) = self.wraps.get(def)?;
            (!acts || outer.role == Role::Adds).then_some(())?;
            // The call of a trait's method has the arguments of the trait, not those of the impl.
            let is_inherent = self.world.func(*def)?.implements.is_none();
            let params = self.world.generics(*def).filter(|_| is_inherent);
            let named = |name| args.get(params?.params.iter().position(|&it| it == name)?);
            let arg = |it: Arg| match it {
                Arg::Ty(ty) => match *self.world.ty(ty) {
                    TyKind::Param(name) => named(name).copied(),
                    _ => (!self.world.flags(ty).has(TyFlags::GENERIC)).then_some(it),
                },
                Arg::ConstParam(name) => named(name).copied(),
                _ => Some(it),
            };
            let role = match (outer.role, inner.role) {
                (Role::Adds, _) | (_, Role::Adds) => Role::Adds,
                (Role::Says(a), Role::Says(b)) => Role::Says(a == b),
                (role, Role::Finds | Role::Says(true)) => role,
                (Role::Finds | Role::Narrows, Role::Narrows) => Role::Narrows,
                _ => return None,
            };
            let search = match &inner.search {
                Search::Fn(def, args) => {
                    Search::Fn(*def, args.iter().map(|&it| arg(it)).collect::<Option<_>>()?)
                }
                other => other.clone(),
            };
            let operands = (inner.operands.iter()).map(|it| it.given(&outer.operands, &arg));
            let operands = operands.collect::<Option<_>>()?;
            Some(Question {
                search,
                operands,
                role,
            })
        };
        Vec::from_iter(std::iter::successors(Some(asked), inner).take(MAX_DEPTH))
    }
}

/// A method that takes a key and gives the place for its value, and whether that is taken.
fn entry(world: &World, func: &Func) -> Option<Entry> {
    let (&[owner, _], output) = (&func.inputs[..], func.output) else {
        return None;
    };
    let ok = (world.first_arg(output)).filter(|_| good_variant(world, output) == Some(0));
    let output = ok.unwrap_or(output);
    let adt = world.adt(world.as_adt(output)?.0)?;
    let mut fields = adt.variants.iter().flat_map(|it| &it.fields);
    let lends = is_mut(world, owner) && holds_borrow(world, output, 2);
    (world.is_member(adt.def) && lends).then_some(())?;
    match adt.variants.len() {
        1 if fields.any(|it| *world.ty(it.ty) == TyKind::Bool) => Some(Entry::Eager),
        1 => (world.name(func.def) == "entry").then_some(Entry::Blind),
        2 => Some(Entry::Lazy),
        _ => None,
    }
}

fn own_effects(world: &World, body: &Body) -> [bool; 2] {
    let is_box = |local: Local| {
        (body.blocks.iter().flat_map(|it| &it.stmts)).any(|it| {
            matches!(&it.kind, StmtKind::Assign(to, Rvalue::Cast(Cast::BoxDeref, ..)) if to.local == local)
        })
    };
    let is_raw = |place: &Place| {
        (place.proj.iter().enumerate()).any(|(n, it)| {
            *it == Proj::Deref
                && world.is_raw_pointer(world.place_ty(body, &place.prefix(n)))
                && !is_box(place.local)
        })
    };
    let is_frozen = |ty| world.flags(world.peel_refs(ty)).has(TyFlags::FREEZE);
    let is_open = |it: &Operand| match (it.constant(), world.operand_ty(body, it)) {
        (Some(it), ty) => {
            matches!(it.value, Value::Static(_)) && (world.is_raw_pointer(ty) || !is_frozen(ty))
        }
        (None, ty) => it.as_local().is_none() && world.is_raw_pointer(ty),
    };
    let [mut writes, mut reads] = [false; 2];
    for data in &body.blocks {
        for stmt in &data.stmts {
            writes |= match &stmt.kind {
                StmtKind::Assign(to, Rvalue::Ref(Mutability::Mut, it)) => is_raw(to) || is_raw(it),
                StmtKind::Assign(to, _) | StmtKind::SetDiscriminant(to, _) => is_raw(to),
                StmtKind::CopyNonOverlapping(..) => true,
                StmtKind::StorageDead(_) => false,
            };
            reads |= match &stmt.kind {
                StmtKind::Assign(_, Rvalue::Cast(Cast::BoxDeref, ..)) => false,
                StmtKind::Assign(_, Rvalue::ThreadLocal(_)) => true,
                other => other.operands().into_iter().any(is_open),
            };
        }
        writes |= match &data.term {
            Term::Call { callee, dest, .. } => match callee {
                Callee::Fn { args, .. } if callee.resolved().is_none() => {
                    let of = crate::first_ty(args).map(|it| world.ty(world.peel_refs(it)));
                    matches!(of, Some(TyKind::Dyn(_) | TyKind::FnPtr(..)))
                }
                _ => callee.named().is_none() || is_raw(dest),
            },
            Term::Drop { place, .. } => is_raw(place),
            other => matches!(other, Term::Opaque(_)),
        };
    }
    [writes, reads]
}

impl<'a> Cx<'a> {
    fn new(facts: &'a Facts<'a>, body: &'a Body) -> Self {
        let mut sources = vec![None; body.locals.len()];
        let mut times = vec![0; body.locals.len()];
        for (block, data) in body.each_block() {
            let stmts = data.stmts.iter().filter_map(|it| match &it.kind {
                StmtKind::Assign(to, value) => Some((to, Some(value))),
                _ => None,
            });
            let dest = match &data.term {
                Term::Call { dest, .. } => Some((dest, None)),
                _ => None,
            };
            for (to, value) in stmts.chain(dest).filter(|it| !it.0.is_indirect()) {
                times[to.local as usize] += 1;
                let is_only = times[to.local as usize] == 1
                    && to.proj.is_empty()
                    && body.locals[to.local as usize].name.is_none();
                sources[to.local as usize] = is_only.then_some((block, value));
            }
        }
        let (mut first, mut in_guard) = (FastMap::default(), FastMap::default());
        for (local, decl) in (0..).zip(&body.locals).filter(|it| it.1.name.is_some()) {
            let twin = *first.entry((decl.name, decl.span)).or_insert(local);
            if twin != local && times[local as usize] == 1 && times[twin as usize] == 1 {
                in_guard.extend([(local, twin), (twin, twin)]);
            }
        }
        Cx {
            facts,
            body,
            graph: OnceCell::new(),
            sources,
            in_guard,
        }
    }

    fn graph(&self) -> &Graph {
        self.graph.get_or_init(|| Graph::new(self.body))
    }

    fn operand(&self, operand: &Operand, via: &mut Vec<Local>) -> Option<Expr> {
        let Operand::Const(it) = operand else {
            return self.place(operand.place()?, via);
        };
        let mut is_known = true;
        it.value.walk(&mut |it| {
            is_known &= !matches!(it, Value::Unknown | Value::Promoted(_) | Value::Param(_));
        });
        let base = Base::Const(it.item, it.args.clone(), it.value.peel_refs().clone());
        (is_known || it.item.is_some()).then_some(Expr::of(base))
    }

    fn operands(&self, all: &[Operand], via: &mut Vec<Local>) -> Option<Vec<Expr>> {
        all.iter().map(|it| self.operand(it, via)).collect()
    }

    /// `via` gets the temporaries that the value goes through.
    fn place(&self, place: &Place, via: &mut Vec<Local>) -> Option<Expr> {
        let (world, source) = (self.facts.world, self.sources[place.local as usize]);
        via.extend(source.map(|_| place.local));
        (via.len() < MAX_TEMPORARIES).then_some(())?;
        let variable = self.in_guard.get(&place.local).unwrap_or(&place.local);
        let mut found = match source {
            None => Expr::of(Base::Local(*variable)),
            Some((block, None)) => self.result(block, via)?,
            Some((_, Some(value))) => match value {
                Rvalue::Ref(_, it) | Rvalue::RawPtr(_, it) => self.place(it, via)?,
                Rvalue::Use(it) | Rvalue::Cast(Cast::Unsize | Cast::BoxDeref, it, _) => {
                    self.operand(it, via)?
                }
                _ => {
                    let parts = value.operands().into_iter().map(|it| self.operand(it, via));
                    let parts = parts.collect::<Option<_>>()?;
                    Expr::of(match *value {
                        Rvalue::Cast(_, _, to) => Base::Cast(to, parts),
                        Rvalue::Binary(op, ..) => Base::Binary(op, parts),
                        Rvalue::Aggregate(kind, _) => Base::Aggregate(kind, parts),
                        _ => return None,
                    })
                }
            },
        };
        let is_box = matches!(source, Some((_, Some(Rvalue::Cast(Cast::BoxDeref, ..)))));
        for (n, &proj) in place.proj.iter().enumerate() {
            let is_raw = || world.is_raw_pointer(world.place_ty(self.body, &place.prefix(n)));
            found.proj.extend(match proj {
                Proj::Deref => (!(is_box && n == 0) && is_raw()).then_some(proj),
                Proj::Field(index, _) => Some(Proj::Field(index, Ty::default())),
                Proj::Index(by) => match self.place(&Place::local(by), via)? {
                    Expr { proj, .. } if !proj.is_empty() => return None,
                    Expr { base, .. } => match base {
                        Base::Local(by) => Some(Proj::Index(by)),
                        _ => return None,
                    },
                },
                other => Some(other),
            });
        }
        Some(found)
    }

    fn call(&self, block: Block) -> Option<(Def, &'a Callee, &'a [Operand], &'a Place)> {
        match &self.body.block(block).term {
            Term::Call {
                callee, args, dest, ..
            } => Some((callee.resolved().or(callee.named())?, callee, args, dest)),
            _ => None,
        }
    }

    fn gets_mut(&self, given: &[Operand]) -> bool {
        let world = self.facts.world;
        (given.iter()).any(|it| is_mut(world, world.operand_ty(self.body, it)))
    }

    fn has_effects(&self, block: Block) -> bool {
        let (world, effects) = (self.facts.world, &self.facts.effects);
        self.call(block).is_none_or(|(def, callee, ..)| {
            let mut others = world.implementors(def).iter();
            effects.contains_key(&def)
                || callee.resolved().is_none()
                    && (is_fn_trait(world.path(def)) || others.any(|it| effects.contains_key(it)))
        })
    }

    fn result(&self, block: Block, via: &mut Vec<Local>) -> Option<Expr> {
        let (facts, (def, Callee::Fn { args, .. }, given, _)) = (self.facts, self.call(block)?)
        else {
            return None;
        };
        let (path, name) = (facts.world.path(def), facts.world.name(def));
        let (is_raw, is_member) = (path.contains("NonNull"), facts.world.is_member(def));
        let is_view = match name {
            "deref" | "deref_mut" => path.starts_with('<'),
            "as_slice" | "as_mut_slice" | "as_str" | "as_bytes" | "as_ref" | "as_mut" | "iter"
            | "borrow" => !is_member,
            _ => false,
        };
        let only_lends = is_view && (is_raw || name == "deref_mut");
        (!path.contains("RefCell") && (only_lends || !self.has_effects(block))).then_some(())?;
        let mut operands = self.operands(given, via)?;
        if is_view && operands.len() == 1 {
            let mut whole = operands.pop()?;
            let is_shared = is_raw || is_member && facts.reads_shared.contains_key(&def);
            whole.proj.extend(is_shared.then_some(Proj::Deref));
            return Some(whole);
        }
        (!self.gets_mut(given)).then(|| Expr::of(Base::Call(def, args.to_vec(), operands)))
    }

    /// What `|it| *it == needle` compares with.
    fn needle(&self, closure: &Operand, captures: &[Expr]) -> Option<Expr> {
        let world = self.facts.world;
        let TyKind::Closure(def, ..) = world.ty(world.operand_ty(self.body, closure)) else {
            return None;
        };
        let body = world.body(*def)?;
        let result = Cx::new(self.facts, &body).place(&Place::local(RETURN), &mut Vec::new())?;
        let is_eq = match result.base {
            Base::Call(def, ..) => world.name(def) == "eq" && !world.is_member(def),
            Base::Binary(op, _) => op == BinOp::Eq,
            _ => false,
        };
        let (item, [a, b]) = (Expr::of(Base::Local(2)), result.parts()) else {
            return None;
        };
        let (_, other) = ([(a, b), (b, a)].into_iter()).find(|it| is_eq && *it.0 == item)?;
        match (&other.base, &other.proj[..]) {
            (Base::Local(1), &[Proj::Field(n, _)]) => captures.get(n as usize).cloned(),
            (Base::Const(..), _) => Some(other.clone()),
            _ => None,
        }
    }

    /// What the call asks, before the functions of the workspace are looked into.
    fn question(&self, block: Block, via: &mut Vec<Local>) -> Option<Question> {
        let (facts, world) = (self.facts, self.facts.world);
        let (def, Callee::Fn { args, .. }, given, dest) = self.call(block)? else {
            return None;
        };
        let owner = world.peel_refs(world.operand_ty(self.body, given.first()?));
        let of = match world.ty(owner) {
            _ if world.is_member(def) => "",
            TyKind::Adt(it, _) => world.name(*it),
            TyKind::Slice(_) => "slice",
            TyKind::Str => "str",
            _ => "",
        };
        let result = world.place_ty(self.body, dest);
        let says = *world.ty(result) == TyKind::Bool;
        let role = if says { Role::Says(true) } else { Role::Finds };
        let (search, role) = match (of, world.name(def)) {
            ("HashMap" | "BTreeMap" | "HashSet" | "BTreeSet", name) => match name {
                "contains_key" | "contains" | "get" | "get_mut" | "get_key_value" | "remove"
                | "remove_entry" | "take" => (Search::Key, role),
                "index" => (Search::Key, Role::Indexes),
                "insert" | "entry" => (Search::Key, Role::Adds),
                _ => return None,
            },
            ("slice" | "VecDeque", "contains") => (Search::Item, role),
            (_, "any" | "position" | "find" | "rposition" | "rfind")
                if world.path(def).contains("Iterator") =>
            {
                let source = |it: Option<Local>| self.sources[it? as usize];
                match source(given.first()?.as_local())? {
                    (_, Some(Rvalue::Ref(_, it))) if source(it.as_local())?.1.is_none() => {
                        (Search::Test, role)
                    }
                    _ => return None,
                }
            }
            ("str", "contains" | "find" | "rfind" | "split_once" | "rsplit_once") => {
                (Search::Text, role)
            }
            ("Option" | "Result", _) => return None,
            (_, name) => {
                let is_optional = |it: (Def, _)| facts.optional.contains(&it.0);
                let finds = good_variant(world, result).is_some()
                    || world.as_adt(result).is_some_and(is_optional);
                let adds = matches!(name, "insert" | "put") && world.is_member(def)
                    || (world.func(def)).is_some_and(|it| entry(world, it).is_some())
                    || (facts.wraps.get(&def)).is_some_and(|it| it.0.role == Role::Adds);
                let is_closure = world.def(def).kind == DefKind::Closure;
                (!is_closure && (finds || says || adds)).then_some(())?;
                let role = if adds { Role::Adds } else { role };
                (Search::Fn(def, args.to_vec()), role)
            }
        };
        let key = given.get(..2).filter(|_| role == Role::Adds);
        let operands = self.operands(key.unwrap_or(given), via)?;
        let needle = match (&search, &operands[..], given) {
            (Search::Test, [list, test], [_, closure]) => {
                (self.needle(closure, test.parts())).map(|it| vec![list.clone(), it])
            }
            _ => None,
        };
        let (search, operands) = needle.map_or((search, operands), |it| (Search::Item, it));
        Some(Question {
            search,
            operands,
            role,
        })
    }

    /// What is known at the end of each block that can run after `from`, up to `from` or `until`.
    fn follow(&self, from: Block, first: &Known, until: Block) -> Vec<Option<Known>> {
        let (world, body) = (self.facts.world, self.body);
        let (mut start, mut end) = (vec![None; body.blocks.len()], vec![None; body.blocks.len()]);
        let next = self.graph().successors[from as usize].iter();
        let mut queue = Vec::from_iter(next.map(|&it| (it, first.clone())));
        let at = |known: &Known, it: Option<&Place>| {
            let it = it.filter(|it| it.proj.iter().all(|it| *it == Proj::Deref))?;
            known.get(&it.local).copied()
        };
        while let Some((block, mut known)) = queue.pop() {
            if let Some(before) = &start[block as usize] {
                let before: &Known = before;
                known.retain(|local, it| before.get(local) == Some(it));
                if known == *before {
                    continue;
                }
            }
            start[block as usize] = Some(known.clone());
            let data = body.block(block);
            for stmt in &data.stmts {
                let StmtKind::Assign(to, value) = &stmt.kind else {
                    continue;
                };
                let good = |it| good_variant(world, world.place_ty(body, it));
                let now = match value {
                    Rvalue::Use(Operand::Const(it)) if *world.ty(it.ty) == TyKind::Bool => {
                        (it.item.is_none() && matches!(it.value, Value::Int(_)))
                            .then(|| it.value == Value::Int(1))
                    }
                    Rvalue::Use(it) => at(&known, it.place()),
                    Rvalue::Unary(UnOp::Not, it) => at(&known, it.place()).map(|it| !it),
                    Rvalue::Ref(Mutability::Not, it) => at(&known, Some(it)),
                    Rvalue::Ref(_, it) | Rvalue::RawPtr(_, it) => known.remove(&it.local).and(None),
                    Rvalue::Discriminant(it) => {
                        (at(&known, Some(it)).zip(good(it))).map(|it| it.0 == (it.1 == 1))
                    }
                    Rvalue::Aggregate(Aggregate::Adt { variant, .. }, _) => {
                        good(to).map(|it| it == *variant)
                    }
                    _ => None,
                };
                known.remove(&to.local);
                known.extend(to.as_local().zip(now));
            }
            let mut next = data.term.successors();
            if let Term::Switch { on, arms, .. } = &data.term
                && let Some(value) = at(&known, on.place())
            {
                let arm = arms.iter().find(|it| it.0 == u128::from(value));
                next = Vec::from_iter(arm.map(|it| it.1).or(next.pop()));
            }
            if let Some((def, _, given, dest)) = self.call(block) {
                let of = at(&known, given.first().and_then(Operand::place));
                let now = match world.name(def) {
                    name if world.is_member(def) && !matches!(name, "is_some" | "is_none") => None,
                    "is_some" | "is_ok" | "map" | "map_err" | "ok" | "ok_or" | "ok_or_else"
                    | "copied" | "cloned" | "as_ref" | "as_mut" | "as_deref" | "branch"
                    | "then" | "then_some" => of,
                    "is_none" | "is_err" => of.map(|it| !it),
                    "and_then" | "filter" => of.filter(|it| !it),
                    "from_residual" => Some(false),
                    _ => None,
                };
                known.remove(&dest.local);
                known.extend(dest.as_local().zip(now));
            }
            if block != from && block != until {
                queue.extend(next.into_iter().map(|it| (it, known.clone())));
            }
            end[block as usize] = Some(known);
        }
        end
    }

    /// What is known after the call has returned `false`, and `true`.
    fn answers(&self, block: Block) -> [Known; 2] {
        let dest = self.call(block).and_then(|it| it.3.as_local());
        [false, true].map(|answer| Known::from_iter(dest.map(|it| (it, answer))))
    }

    fn returns(&self) -> impl Iterator<Item = Block> + Clone {
        (self.body.each_block()).filter_map(|it| matches!(it.1.term, Term::Return).then_some(it.0))
    }

    /// The call that the function starts with, if that decides what it returns.
    fn wrapped(&self) -> Option<(Question, bool)> {
        let (world, mut block) = (self.facts.world, 0);
        let says = *world.ty(self.body.locals.first()?.ty) == TyKind::Bool;
        let is_own = |it: &Expr| matches!(it.base, Base::Local(it) if !self.body.is_arg(it));
        let changes = |to: &Place| to.is_indirect() || self.body.is_arg(to.local);
        let writes = |it: &Stmt| matches!(&it.kind, StmtKind::Assign(to, _) if changes(to));
        loop {
            let data = self.body.block(block);
            (!data.stmts.iter().any(writes)).then_some(())?;
            if let Some(asked) = self.question(block, &mut Vec::new())
                && !asked.operands.iter().any(|it| it.any(&is_own))
            {
                let [no, yes] = self.answers(block).map(|answer| {
                    let known = self.follow(block, &answer, block);
                    let all = self.returns().filter_map(|it| known[it as usize].as_ref());
                    let all = all.map(|it| it.get(&RETURN).copied());
                    all.reduce(|a, b| a.filter(|_| a == b)).flatten()
                });
                let role = match (asked.role, no, yes) {
                    (Role::Adds, ..) => (!says || no != yes).then_some(Role::Adds),
                    (Role::Indexes, ..) => None,
                    (_, Some(no), Some(yes)) if says => (no != yes).then_some(Role::Says(yes)),
                    (_, Some(false), Some(true)) => Some(Role::Finds),
                    (_, Some(false), None) => (!says).then_some(Role::Narrows),
                    _ => None,
                };
                if let Some(role) = role {
                    let [no, yes] = self.answers(block);
                    let missed = if role == Role::Says(false) { yes } else { no };
                    let known = (0..).zip(self.follow(block, &missed, block));
                    let acts = |(it, known): (Block, Option<Known>)| {
                        known.is_some_and(|known| {
                            self.body.block(it).stmts.iter().any(writes) || self.acts(it, &known)
                        })
                    };
                    return Some((Question { role, ..asked }, known.into_iter().any(acts)));
                }
            }
            if let Term::Call { .. } = data.term {
                self.result(block, &mut Vec::new())?;
            }
            match data.term.successors()[..] {
                [next] if !self.graph().closes_loop(block, next) => block = next,
                _ => return None,
            }
        }
    }

    /// Whether the call that ends the block can change something.
    fn acts(&self, block: Block, known: &Known) -> bool {
        let world = self.facts.world;
        self.call(block).is_some_and(|(def, _, given, _)| {
            let first = given.first().and_then(Operand::as_local);
            let skips_closure = !world.is_member(def)
                && matches!(world.name(def), "map" | "and_then" | "then")
                && first.and_then(|it| known.get(&it)) == Some(&false);
            !skips_closure && (self.gets_mut(given) || self.has_effects(block))
        })
    }

    /// Each place that the block names, and whether it can change it.
    fn accesses(&self, block: Block, skip: &[Local]) -> Vec<(&'a Place, Mutability)> {
        let (world, data, mut all) = (self.facts.world, self.body.block(block), Vec::new());
        let is_kept =
            |it: &Place| (it.as_local()).is_none_or(|it| self.sources[it as usize].is_none());
        let given = |it: &'a Operand| match it {
            Operand::Move(place) if place.proj.is_empty() && is_kept(place) => {
                Some((place, Mutability::Mut))
            }
            _ if is_mut(world, world.operand_ty(self.body, it)) => {
                Some((it.place()?, Mutability::Mut))
            }
            _ => Some((it.place()?, Mutability::Not)),
        };
        let is_bound = |it: &Place| it.proj.is_empty() && self.in_guard.contains_key(&it.local);
        for stmt in &data.stmts {
            match &stmt.kind {
                StmtKind::Assign(to, _) if skip.contains(&to.local) || is_bound(to) => {}
                StmtKind::Assign(to, value) => {
                    all.extend(is_kept(to).then_some((to, Mutability::Mut)));
                    all.extend(match value {
                        Rvalue::Ref(m, it) | Rvalue::RawPtr(m, it) => Some((it, *m)),
                        other => other.place().map(|it| (it, Mutability::Not)),
                    });
                    all.extend(value.operands().into_iter().filter_map(given));
                }
                StmtKind::SetDiscriminant(to, _) => all.push((to, Mutability::Mut)),
                _ => {}
            }
        }
        if let Term::Call { dest: it, .. } | Term::Drop { place: it, .. } = &data.term {
            if skip.contains(&it.local) {
                return all;
            }
            all.extend(is_kept(it).then_some((it, Mutability::Mut)));
        }
        all.extend(data.term.operands().into_iter().filter_map(given));
        all
    }

    /// Whether all that is done with the result of the call is to ask which variant it is.
    fn is_only_asked(&self, result: Local) -> bool {
        let world = self.facts.world;
        let asks = |by: Local| {
            (self.body.each_block().filter_map(|it| self.call(it.0))).any(|it| {
                matches!(world.name(it.0), "is_some" | "is_none" | "is_ok" | "is_err")
                    && it.2.first().and_then(Operand::as_local) == Some(by)
            })
        };
        let lends = |it: &Stmt| match &it.kind {
            StmtKind::Assign(_, Rvalue::Discriminant(it)) => {
                it.local == result && !it.proj.is_empty()
            }
            StmtKind::Assign(to, Rvalue::Ref(_, it) | Rvalue::RawPtr(_, it)) => {
                it.local == result && !asks(to.local)
            }
            _ => false,
        };
        let reads = self.body.operands().into_iter().filter_map(Operand::place);
        self.sources[result as usize].is_some()
            && reads.filter(|it| it.local == result).count() == usize::from(asks(result))
            && !self.body.blocks.iter().flat_map(|it| &it.stmts).any(lends)
    }

    /// Whether a borrow in the result of the call outlives the function.
    fn escapes(&self, result: &Place) -> bool {
        let world = self.facts.world;
        let borrows = |it| holds_borrow(world, world.place_ty(self.body, it), 2);
        let (mut held, mut before) = (FastSet::from_iter([result.local]), 0);
        while before != held.len() {
            before = held.len();
            for (block, data) in self.body.each_block() {
                let stmts = data.stmts.iter().filter_map(|it| match &it.kind {
                    StmtKind::Assign(to, value) => Some((to, value.operands(), value.place())),
                    _ => None,
                });
                let call = (self.call(block)).map(|it| (it.3, Vec::from_iter(it.2), None));
                for (to, operands, place) in stmts.chain(call) {
                    let mut read = operands.into_iter().filter_map(Operand::place).chain(place);
                    if read.any(|it| held.contains(&it.local)) && borrows(to) {
                        held.insert(if to.is_indirect() { RETURN } else { to.local });
                    }
                }
            }
        }
        held.contains(&RETURN) && borrows(result)
    }

    /// The method that finds the key and adds it in one search.
    fn entry_for(&self, block: Block) -> Option<Entry> {
        let (world, (def, _, given, dest)) = (self.facts.world, self.call(block)?);
        if *world.ty(world.place_ty(self.body, dest)) == TyKind::Bool {
            return Some(Entry::Eager);
        }
        let Some(func) = world.func(def) else {
            return Some(Entry::Lazy);
        };
        let owner = world.peel_refs(world.operand_ty(self.body, given.first()?));
        let ((owner, args), (_, params)) = (world.as_adt(owner)?, world.as_adt(func.self_ty?)?);
        let adt = |ty| world.as_adt(ty).map(|it| it.0);
        let has = |of: Def, ty: Ty| match adt(ty).filter(|&it| world.is_member(it)) {
            Some(_) => {
                (world.impls.iter()).any(|it| it.of_trait == of && adt(it.self_ty) == adt(ty))
            }
            None => {
                let is_pointer = world.is_raw_pointer(ty) || holds_borrow(world, ty, 0);
                !is_pointer && !world.flags(ty).has(TyFlags::GENERIC)
            }
        };
        let is_met = |(of, to): &(Def, Box<[Arg]>)| {
            let given = params.iter().zip(args).find(|it| Some(it.0) == to.first());
            let ty = given.and_then(|it| crate::first_ty(&[*it.1]));
            world.path(*of) != "core::default::Default" || ty.is_none_or(|it| has(*of, it))
        };
        let fits = |it: &&&Func| {
            it.inputs.get(1) == func.inputs.get(1)
                && (world.generics(it.def).into_iter().flat_map(|it| &it.bounds)).all(is_met)
        };
        let entries = self.facts.entries.get(&owner)?.iter().filter(fits);
        entries.filter_map(|it| entry(world, it)).min()
    }

    /// What each call does about the search, if it is the same search.
    fn roles(&self, test: &Call, again: &Call) -> Option<[Role; 2]> {
        let world = self.facts.world;
        let text = |it: &Expr| match it.base {
            Base::Aggregate(Aggregate::Closure(def), _) => world.source(world.func(def)?.span),
            _ => None,
        };
        let is_equal = |(a, b): (&Expr, &Expr)| {
            a == b || a.parts() == b.parts() && text(a).is_some_and(|it| Some(it) == text(b))
        };
        let name = world.name(self.call(test.block)?.0);
        let exact = test.asked.iter().take_while(|it| it.role != Role::Narrows);
        let asked = exact.last()?;
        let is_same = |then: &&Question| {
            asked.operands.len() == then.operands.len()
                && match (then.role, &asked.search) {
                    (Role::Adds, Search::Key | Search::Fn(..)) => {
                        (["contains", "has", "get"].iter()).any(|it| name.starts_with(it))
                    }
                    _ => asked.search == then.search,
                }
                && asked.operands.iter().zip(&then.operands).all(is_equal)
        };
        Some([asked.role, again.asked.iter().find(is_same)?.role])
    }

    /// The paths after the test, if the second call is on those of one answer only.
    fn ways(&self, test: Block, again: Block, [answer, other]: [Known; 2]) -> Option<Ways> {
        let reached = |answer, until| {
            let known = self.follow(test, answer, until);
            Vec::from_iter(known.iter().map(Option::is_some))
        };
        let (taken, other) = (reached(&answer, test), reached(&other, test));
        (taken[again as usize] && !other[again as usize]).then_some(())?;
        let (mut between, mut queue) = (FastSet::default(), vec![again]);
        while let Some(block) = queue.pop() {
            let before = self.graph().predecessors[block as usize].iter().copied();
            queue.extend(
                before.filter(|&it| it != test && taken[it as usize] && between.insert(it)),
            );
        }
        let without = reached(&answer, again);
        Some(Ways {
            taken,
            other,
            without,
            between,
        })
    }

    /// Whether the answer decides more than whether the second call runs.
    fn decides_more(&self, ways: &Ways, again: Block) -> bool {
        let (world, body) = (self.facts.world, self.body);
        let is_unit =
            |it| matches!(world.ty(world.place_ty(body, it)), TyKind::Tuple(it) if it.is_empty());
        let is_seen = |to: &'a Place| {
            let is_named = body.locals[to.local as usize].name.is_some();
            to.is_indirect() || is_named || to.local == RETURN && !is_unit(to)
        };
        let writes = |it: &'a Stmt| matches!(&it.kind, StmtKind::Assign(to, _) if is_seen(to));
        body.each_block().any(|(block, data)| {
            ways.taken[block as usize] != ways.other[block as usize]
                && block != again
                && !ways.between.contains(&block)
                && (matches!(data.term, Term::Call { .. }) || data.stmts.iter().any(writes))
        })
    }

    /// Whether the second call can take the place of the first.
    fn repeats(&self, test: &Call, again: &Call) -> Option<Role> {
        let [says, role] = self.roles(test, again)?;
        let (facts, world, body, graph) = (self.facts, self.facts.world, self.body, self.graph());
        let (first, _, tested, answer) = self.call(test.block)?;
        let (second, _, given, result) = self.call(again.block)?;
        let (asked, then) = (test.asked.first()?, again.asked.first()?);
        let ty = |it: &Operand| world.operand_ty(body, it);
        let gets_mut = |it: &Question, given| {
            !matches!(it.search, Search::Item | Search::Test) && self.gets_mut(given)
        };
        let has_effects = |it: &Expr| match it.base {
            Base::Aggregate(Aggregate::Closure(def), _) => facts.effects.contains_key(&def),
            _ => false,
        };
        let read = || asked.operands.iter().chain(&then.operands);
        let changes = gets_mut(then, given) || self.has_effects(again.block);
        let is_pure = !gets_mut(asked, tested) && !self.has_effects(test.block);
        (is_pure && !read().any(|it| it.any(&has_effects))).then_some(())?;
        graph.dominates(test.block, again.block).then_some(())?;
        let yes = match says {
            Role::Says(yes) => yes,
            Role::Finds => self.is_only_asked(answer.as_local()?).then_some(true)?,
            _ => return None,
        };
        let name = |&it: &Block| Some(world.name(self.call(it)?.0));
        let next = (graph.successors[again.block as usize].first()).and_then(name);
        let entry = match role {
            Role::Adds => Some(self.entry_for(again.block)?),
            Role::Says(_) => changes.then_some(None)?,
            Role::Narrows => matches!(next, Some("unwrap" | "expect")).then_some(None)?,
            _ => (changes || !self.is_only_asked(result.local)).then_some(None)?,
        };
        let mut answers = self.answers(test.block);
        if yes == entry.is_none() {
            answers.reverse();
        }
        let ways = self.ways(test.block, again.block, answers)?;
        let made = world.place_ty(body, result);
        let is_owned = (world.flags(made)).has(TyFlags::NEEDS_DROP | TyFlags::GENERIC)
            && !holds_borrow(world, made, 0);
        let is_eager = match entry {
            Some(it) => matches!(it, Entry::Eager | Entry::Blind),
            None if changes => !world.name(second).ends_with("_mut"),
            None => first != second && is_owned,
        };
        let mut ends = self.returns().chain([test.block]);
        (!is_eager || !ends.any(|it| ways.without[it as usize])).then_some(())?;
        (!changes || !ways.between.contains(&again.block)).then_some(())?;
        (entry != Some(Entry::Blind) || !self.decides_more(&ways, again.block)).then_some(())?;

        let hits = |place: &Place, of: &Expr| {
            (self.place(place, &mut Vec::new())).is_some_and(|it| of.overlaps(&it))
        };
        let hides = |it: &Expr| match it.base {
            Base::Call(def, ..) if facts.reads_shared.contains_key(&def) => true,
            _ => it.proj.contains(&Proj::Deref),
        };
        let points = |(block, data): (Block, &BlockData)| {
            let takes = |it: &Stmt| {
                matches!(
                    it.kind,
                    StmtKind::Assign(_, Rvalue::RawPtr(Mutability::Mut, _))
                )
            };
            let gets = |it: &Place| world.is_raw_pointer(world.place_ty(body, it));
            let is_lent =
                |it: &(&Place, _)| it.1 == Mutability::Mut && read().any(|of| hits(it.0, of));
            (data.stmts.iter().any(takes) || self.call(block).is_some_and(|it| gets(it.3)))
                && self.accesses(block, &[]).iter().any(is_lent)
        };
        let is_shared = facts.reads_shared.contains_key(&first)
            || entry.is_none() && facts.reads_shared.contains_key(&second)
            || changes && !gets_mut(then, given)
            || (tested.iter()).any(|it| world.is_raw_pointer(world.peel_refs(ty(it))))
            || read().any(|it| it.any(&hides))
            || body.each_block().any(points);
        let (owner, key) = (then.operands.first()?, then.operands.last()?);
        let key_moves = entry.is_some() && !world.flags(ty(given.get(1)?)).has(TyFlags::COPY);
        let skip = [&again.via[..], &[result.local]].concat();
        for block in ways.between.iter().copied().chain([again.block]) {
            let clashes = |&(place, m): &(&Place, _)| {
                m == Mutability::Mut
                    && (is_shared && place.is_indirect() || read().any(|it| hits(place, it)))
                    || changes && hits(place, owner)
                    || key_moves && hits(place, key)
            };
            let is_calm = |it: Def| !facts.any_effects.contains_key(&it);
            let drops = |it| world.may_call().drops(world.place_ty(body, it));
            let is_harmless = match &body.block(block).term {
                Term::Call { dest, .. } if skip.contains(&dest.local) => true,
                Term::Call { callee, .. } => !is_shared || callee.resolved().is_some_and(is_calm),
                Term::Drop { place, .. } => !is_shared || drops(place).is_empty(),
                Term::Goto(_, Some(it)) => {
                    (world.macros(it.condition)).any(|it| it.starts_with("debug_assert"))
                }
                other => !matches!(other, Term::Opaque(_)),
            };
            (is_harmless && !self.accesses(block, &skip).iter().any(clashes)).then_some(())?;
        }

        let escapes = self.escapes(result);
        let is_aside = |it: Block| {
            (ways.other[it as usize] || ways.without[it as usize])
                && ![test.block, again.block].contains(&it)
        };
        let ends_key =
            |it: &Stmt| matches!(it.kind, StmtKind::StorageDead(it) if key.base == Base::Local(it));
        let stops = |it| !is_aside(it) || !escapes && body.block(it).stmts.iter().any(ends_key);
        let lives = graph.reachable_after(&[test.block], stops);
        let aside = (body.each_block()).filter(|it| lives[it.0 as usize] && is_aside(it.0));
        for (block, data) in aside {
            let clashes = |&(place, m): &(&Place, _)| {
                let is_dropped = matches!(&data.term, Term::Drop { place: it, .. } if it == place);
                escapes && (changes || m == Mutability::Mut) && read().any(|it| hits(place, it))
                    || key_moves && !is_dropped && hits(place, key)
            };
            (!self.accesses(block, &skip).iter().any(clashes)).then_some(())?;
        }
        self.is_in_every_build(test.at, again.at).then_some(role)
    }

    fn is_in_every_build(&self, test: Span, again: Span) -> bool {
        let world = self.facts.world;
        let Some(syntax) = world.syntax(test.file) else {
            return false;
        };
        let mut constants = (self.body.blocks.iter()).filter_map(|it| it.term.decided_by());
        let is_apart = |it: Span| it.contains(test.lo) && !it.contains(again.lo);
        let governs = |it: Decided| {
            let is_by = |of: &Branch| it.condition.is_within(of.condition.lo, of.condition.hi);
            (syntax.branches.iter()).any(|it| is_by(it) && is_apart(it.decides))
        };
        let guards_other_arm = |it: &Branch| {
            let (lo, hi) = (it.condition.hi, it.decides.lo);
            is_apart(it.condition)
                && !it.decides.contains(again.lo)
                && (world.source(Span { lo, hi, ..test })).is_some_and(|it| it.trim() == "=>")
        };
        let hides = |it: &MacroCall| match world.str(it.name) {
            "matches" => false,
            name => is_apart(it.at) || name.contains("assert") && it.at.contains(again.lo),
        };
        let varies = |it: &Gated| {
            it.at.contains(test.lo) != it.at.contains(again.lo)
                || it.at.is_within(test.lo, again.lo)
        };
        !constants.any(governs)
            && !syntax.branches.iter().any(guards_other_arm)
            && !syntax.macro_calls.iter().any(hides)
            && !syntax.gated.iter().any(varies)
    }

    fn finding(&self, test: &Call, again: &Call) -> Option<Finding> {
        let (world, role) = (self.facts.world, self.repeats(test, again)?);
        let first = world.name(self.call(test.block)?.0);
        let second = world.name(self.call(again.block)?.0);
        let (does, has, help) = match role {
            Role::Adds => (
                "searches again for the key that",
                "just missed",
                "search once, with the entry for the key or the result of `insert`",
            ),
            _ => (
                "computes again what",
                "found and thrown away",
                "compute it once and match on the result, as with `if let` or `let else`",
            ),
        };
        let note = "asked here, for a yes or no";
        Some(Finding {
            lint: LINT.name,
            at: world.location(again.at),
            message: format!("this `{second}` {does} `{first}` has {has}"),
            notes: vec![(world.location(test.at), note.into())],
            help: help.into(),
        })
    }
}

pub struct FoundThenLookedUp<'a> {
    pub pure: &'a Patterns,
    pub found: BTreeMap<Location, Finding>,
    /// For each file, the calls that a target gets to without the test.
    pub untested: FastMap<String, FastSet<(u32, u32)>>,
}

impl Pass for FoundThenLookedUp<'_> {
    fn check(&mut self, world: &World, _found: &mut Vec<Finding>) {
        let facts = Facts::new(world, self.pure);
        let seen = world.each_body(|func, body| {
            if (world.def(func.def).flags).has(DefFlags::INCLUDED | DefFlags::DERIVED) {
                return Vec::new();
            }
            let cx = Cx::new(&facts, body);
            let written = (body.each_block()).filter(|it| it.1.span.expn == Expn::default());
            let calls = Vec::from_iter(written.filter_map(|(block, data)| {
                let (at, mut via) = (data.span, Vec::new());
                let asked = facts.unwrapped(cx.question(block, &mut via)?);
                Some(Call {
                    block,
                    at,
                    asked,
                    via,
                })
            }));
            Vec::from_iter(calls.iter().map(|again| {
                let mut before = calls.iter().filter(|it| it.block != again.block);
                (again.at, before.find_map(|test| cx.finding(test, again)))
            }))
        });
        for (at, finding) in seen.into_iter().flatten() {
            let file = world.str(at.file);
            match (finding, self.untested.get_mut(file)) {
                (Some(it), _) => _ = self.found.insert(it.at.clone(), it),
                (None, Some(calls)) => _ = calls.insert((at.lo, at.hi)),
                (None, None) => {
                    let calls = FastSet::from_iter([(at.lo, at.hi)]);
                    self.untested.insert(file.into(), calls);
                }
            }
        }
    }

    fn finish(&mut self, found: &mut Vec<Finding>) {
        let holds = |Finding { at, .. }: &Finding| {
            !(self.untested.get(&at.file)).is_some_and(|it| it.contains(&(at.lo, at.hi)))
        };
        found.extend(std::mem::take(&mut self.found).into_values().filter(holds));
    }
}
