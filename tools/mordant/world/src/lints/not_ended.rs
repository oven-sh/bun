use std::cell::RefCell;
use std::collections::{BTreeMap, BTreeSet};

use crate::calls::borrows;
use crate::flow::Origins;
use crate::ir::*;
use crate::types::type_args;
use crate::{Config, FastMap, FastSet, Finding, Lint, Pass, World};

/// A value of a type in `must-end-types` is dropped, overwritten, forgotten or left behind on some
/// path. A method of the type that takes `self` or `Box<Self>` ends it, whatever the method does,
/// and so does moving a field out of it. What holds such a value has to be taken apart, unless its
/// destructor takes the value out on every path.
///
/// Handing the value to code that the lint cannot read is a finding too: a trait object, or a
/// function outside the workspace other than `must-end-keepers` and a few of the standard library.
/// What `must-end-empty-fns` return owes nothing.
///
/// These count as full: what is behind `&mut`, what a function of the workspace returns, and a type
/// from outside it that names such a type. A generic type that owns one of its type arguments
/// counts as owning all of them.
///
/// It does not follow panics, raw pointers, `Cell` and the like behind a shared reference, a trait
/// method of which the implementation is not known at the call, writes through a pointer in the
/// methods of the type itself, the value that `mem::take` leaves, or the halves of a generic type.
pub const LINT: Lint = Lint {
    name: "not_ended",
    group: "unsafe",
    summary: "a value that has to be ended is let go",
};

pub struct NotEnded<'a>(pub &'a Config);

/// Functions of the standard library that keep what they are given or hand it back.
const KEEP: [&str; 23] = [
    "new",
    "new_in",
    "with_capacity",
    "into_raw",
    "from_raw",
    "push",
    "push_back",
    "push_front",
    "pop",
    "pop_back",
    "pop_front",
    "reserve",
    "take",
    "replace",
    "swap",
    "branch",
    "unwrap",
    "expect",
    "as_mut",
    "deref_mut",
    "get_mut",
    "into_inner",
    "flatten",
];

/// Those that hand it to a function, which they call in one case and drop in the other.
const PASS: [&str; 6] = [
    "map",
    "map_err",
    "and_then",
    "or_else",
    "unwrap_or_else",
    "ok_or_else",
];

#[derive(Clone, Copy, PartialEq, Eq, Hash)]
enum Owed {
    Listed,
    Param(Sym),
    AnyParam,
}

#[derive(Clone, Copy, PartialEq)]
enum Answer {
    Open,
    Yes,
    No,
}

struct Walk<'a> {
    world: &'a World,
    listed: FastSet<Def>,
    /// The listed types, and types without a destructor that have one in a field.
    holders: FastSet<Def>,
    /// Generic types of the workspace that own a value of a type argument.
    containers: FastSet<Def>,
    closures: FastMap<Def, Vec<Def>>,
    keepers: FastSet<Def>,
    empty: FastSet<Def>,
    holds: RefCell<FastMap<(Ty, Owed), bool>>,
    lets_go: RefCell<FastMap<(Def, Sym), Answer>>,
}

/// The locals that owe, each with a bit for every part that has moved out.
type Live = BTreeMap<Local, u64>;

impl Walk<'_> {
    fn fields(&self, def: Def) -> impl Iterator<Item = &Field> {
        let variants = self.world.adt(def).into_iter().flat_map(|it| &it.variants);
        variants.flat_map(|it| &it.fields)
    }

    fn is_listed(&self, ty: Ty) -> bool {
        self.world
            .as_adt(ty)
            .is_some_and(|it| self.listed.contains(&it.0))
    }

    /// Whether a value of the type owns something that has to be ended.
    fn holds(&self, ty: Ty, owed: Owed) -> bool {
        if let Some(known) = self.holds.borrow().get(&(ty, owed)) {
            return *known;
        }
        let world = self.world;
        let any = |all: &[Ty]| all.iter().any(|it| self.holds(*it, owed));
        let holds = match world.ty(ty) {
            TyKind::Param(name) => owed == Owed::Param(*name) || owed == Owed::AnyParam,
            TyKind::Tuple(all) | TyKind::Closure(_, all, _) => any(all),
            TyKind::Array(it, _) | TyKind::Slice(it) => self.holds(*it, owed),
            TyKind::Adt(def, _) if self.holders.contains(def) && owed == Owed::Listed => true,
            TyKind::Adt(def, args) => {
                let owns = match world.is_member(*def) {
                    true => self.containers.contains(def),
                    false => {
                        !["NonNull", "PhantomData", "Weak"].contains(&world.name(*def))
                            && !borrows(world.path(*def))
                    }
                };
                owns && type_args(args).any(|it| self.holds(it, owed))
            }
            _ => false,
        };
        self.holds.borrow_mut().insert((ty, owed), holds);
        holds
    }

    /// Fills `holders` and `containers`, in as many rounds as types are nested.
    fn find_owners(&mut self) {
        loop {
            let has = |def: Def, owed| self.fields(def).any(|it| self.holds(it.ty, owed));
            let adts = || self.world.adts().filter(|it| self.world.is_member(it.def));
            let holders = adts().filter(|it| it.drop.is_none() && has(it.def, Owed::Listed));
            let holders = Vec::from_iter(holders.map(|it| it.def));
            let containers = adts().filter(|it| has(it.def, Owed::AnyParam) && !self.empties(it));
            let containers = Vec::from_iter(containers.map(|it| it.def));
            let before = self.holders.len() + self.containers.len();
            self.holders.extend(holders);
            self.containers.extend(containers);
            self.holds.borrow_mut().clear();
            self.lets_go.borrow_mut().clear();
            if self.holders.len() + self.containers.len() == before {
                return;
            }
        }
    }

    /// Whether the destructor of a generic type takes out what the type owns, and hands it on.
    fn empties(&self, adt: &Adt) -> bool {
        let drop = (adt.drop).and_then(|it| self.world.func(it).zip(self.world.body(it)));
        drop.is_some_and(|(func, body)| {
            self.left_by_drop(adt, &body, Owed::AnyParam).is_empty()
                && self.walk(func, &body, Owed::AnyParam).is_empty()
        })
    }

    /// Whether the generic function lets go of one of the arguments that hold a value.
    fn lets_go(&self, def: Def, args: &[Arg], owed: Owed) -> bool {
        let params = self.world.generics(def).map_or(&[][..], |it| &it.params);
        params.iter().zip(args).any(|(param, arg)| {
            let Arg::Ty(ty) = *arg else { return false };
            if let TyKind::FnDef(def, args) = self.world.ty(ty) {
                return self.may_let_go(*def, args, owed);
            }
            self.holds(ty, owed) && self.lets_param_go(def, *param)
        })
    }

    fn lets_param_go(&self, def: Def, param: Sym) -> bool {
        if let Some(known) = self.lets_go.borrow().get(&(def, param)) {
            return *known == Answer::Yes;
        }
        self.lets_go.borrow_mut().insert((def, param), Answer::Open);
        let closures = self.closures.get(&def).into_iter().flatten();
        let does = [&def].into_iter().chain(closures).any(|&it| {
            let body = self.world.func(it).zip(self.world.body(it));
            body.is_none_or(|(func, body)| !self.walk(func, &body, Owed::Param(param)).is_empty())
        });
        let mut known = self.lets_go.borrow_mut();
        if does {
            // A `No` may rest on this function, which counted as one while it was open.
            known.retain(|_, it| *it != Answer::No);
        }
        known.insert((def, param), if does { Answer::Yes } else { Answer::No });
        does
    }

    fn may_let_go(&self, def: Def, args: &[Arg], owed: Owed) -> bool {
        let world = self.world;
        if self.keepers.contains(&def) || world.def(def).kind == DefKind::Ctor {
            false
        } else if world.is_member(def) {
            self.lets_go(def, args, owed)
        } else {
            let (path, name) = (world.path(def), world.name(def));
            let is_std = ["core", "alloc", "std"].contains(&world.str(world.def(def).krate));
            let is_plain = is_std && !path.contains("ManuallyDrop") && !path.contains("iter::");
            let is_passed = is_plain && PASS.contains(&name);
            let is_kept = is_passed || is_plain && KEEP.contains(&name);
            type_args(args).any(|it| match world.ty(it) {
                TyKind::FnDef(def, args) => self.may_let_go(*def, args, owed),
                TyKind::Closure(..) if is_passed => self.holds(it, owed),
                _ => !is_kept && self.holds(it, owed),
            })
        }
    }

    /// Whether the variant that a switch on the discriminant takes holds a value.
    fn variant_holds(&self, ty: Ty, discr: u128, owed: Owed) -> bool {
        let Some((def, args)) = self.world.as_adt(ty) else {
            return true;
        };
        let arg = |at| {
            type_args(args)
                .nth(at)
                .is_none_or(|it| self.holds(it, owed))
        };
        match self.world.path(def) {
            "core::option::Option" => discr == 1,
            "core::result::Result" => arg(discr as usize),
            "core::ops::control_flow::ControlFlow" => arg(1 - discr.min(1) as usize),
            _ if self.listed.contains(&def) => true,
            _ => {
                let variants = self.world.adt(def).into_iter().flat_map(|it| &it.variants);
                let mut taken = variants.filter(|it| it.discr == discr);
                taken
                    .next()
                    .is_none_or(|it| it.fields.iter().any(|it| self.may_hold(it.ty, owed)))
            }
        }
    }

    /// The same for the variants that no arm names.
    fn rest_holds(&self, ty: Ty, arms: &[(u128, Block)], owed: Owed) -> bool {
        let adt = (self.world.as_adt(ty)).and_then(|it| self.world.adt(it.0));
        adt.is_none_or(|adt| {
            let discrs = adt.variants.iter().map(|it| it.discr);
            let mut rest = discrs.filter(|it| arms.iter().all(|arm| arm.0 != *it));
            rest.any(|it| self.variant_holds(ty, it, owed))
        })
    }

    fn may_hold(&self, field: Ty, owed: Owed) -> bool {
        self.holds(field, owed) || self.world.flags(field).has(TyFlags::GENERIC)
    }

    /// The bit of the part that the place is in, and the bits of all parts that hold a value, at
    /// the first level that has more than one.
    fn part(&self, body: &Body, place: &Place, owed: Owed) -> Option<(u64, u64)> {
        (place.proj.iter().enumerate()).find_map(|(at, proj)| {
            let whole = self.world.ty(self.world.place_ty(body, &place.prefix(at)));
            let variant = match at.checked_sub(1).map(|it| place.proj[it]) {
                Some(Proj::Downcast(it)) => it as usize,
                _ => 0,
            };
            let (index, all) = match (*proj, whole) {
                (Proj::Field(n, _), TyKind::Tuple(all) | TyKind::Closure(_, all, _)) => {
                    (n.into(), all.to_vec())
                }
                (Proj::Field(n, _), TyKind::Adt(def, _)) => {
                    let fields = &self.world.adt(*def)?.variants.get(variant)?.fields;
                    (n.into(), Vec::from_iter(fields.iter().map(|it| it.ty)))
                }
                (Proj::ConstIndex { offset, .. }, &TyKind::Array(it, Some(len @ ..=64))) => {
                    (offset, vec![it; len as usize])
                }
                _ => return None,
            };
            let held = (0..).zip(all).filter(|it| self.holds(it.1, owed));
            let held = held.fold(0, |bits, it: (u64, _)| bits | 1u64 << it.0.min(63));
            (held.count_ones() > 1).then_some((1 << index.min(63), held))
        })
    }

    /// Takes what is moved out of `live`. Returns whether it owed.
    fn take(&self, body: &Body, live: &mut Live, place: &Place, owed: Owed) -> bool {
        let ty = |it: &Place| self.world.place_ty(body, it);
        let is_apart = |&at: &usize| {
            matches!(place.proj[at], Proj::Field(..))
                && owed == Owed::Listed
                && self.is_listed(ty(&place.prefix(at)))
        };
        let apart = (0..place.proj.len()).find(is_apart);
        let gone = apart.map_or(place.clone(), |it| place.prefix(it));
        let Some(moved) = live.get_mut(&place.local) else {
            return false;
        };
        if !gone.proj.is_empty() && !self.holds(ty(&gone), owed) {
            return false;
        }
        let (bit, all) = self.part(body, &gone, owed).unwrap_or((1, 1));
        let was_there = *moved & bit == 0 || gone.proj.is_empty();
        *moved |= bit;
        if *moved & all == all {
            live.remove(&place.local);
        }
        was_there && self.holds(ty(place), owed)
    }

    fn fill(&self, body: &Body, live: &mut Live, place: &Place, owed: Owed) {
        let (bit, all) = self.part(body, place, owed).unwrap_or((u64::MAX, 0));
        *live.entry(place.local).or_insert(all) &= !bit;
    }

    fn walk(&self, func: &Func, body: &Body, owed: Owed) -> BTreeMap<u32, (Span, Loss)> {
        let (world, mut found) = (self.world, BTreeMap::new());
        let origins = Origins::new(world, body);
        // What moves out of a box moves out of the local that owns the box.
        let take =
            |live: &mut Live, place: &Place| self.take(body, live, &origins.resolve(place), owed);
        let holds = |place: &Place| self.holds(world.place_ty(body, place), owed);
        let behind = |it: &Operand| match world.ty(world.operand_ty(body, it)) {
            TyKind::Ref(Mutability::Mut, to) => self.holds(*to, owed),
            _ => false,
        };
        let own = func
            .self_ty
            .filter(|it| self.is_listed(*it) && owed == Owed::Listed);
        let is_own = |ty: Ty| {
            Some(ty) == own
                || world.adt_path(ty) == "alloc::boxed::Box" && world.first_arg(ty) == own
        };
        let ends = own.is_some() && func.inputs.first().is_some_and(|it| is_own(*it));
        let given =
            (1..=body.arg_count).filter(|it| holds(&Place::local(*it)) && !(ends && *it == 1));
        let mut work = vec![(0, given.map(|it| (it, 0)).collect::<Live>())];
        let mut seen = BTreeSet::new();
        while let Some((at, mut live)) = work.pop() {
            if !seen.insert((at, live.clone())) {
                continue;
            }
            let data = body.block(at);
            let mut say = |span: Span, what| _ = found.entry(span.lo).or_insert((span, what));
            if seen.len() > 50_000 {
                say(func.span, Loss::TooManyPaths);
                break;
            }
            let mut tested = None;
            for stmt in &data.stmts {
                let StmtKind::Assign(to, value) = &stmt.kind else {
                    continue;
                };
                let mut owes = matches!(value, Rvalue::Aggregate(Aggregate::Adt { def, .. }, _)
                    if self.listed.contains(def) && owed == Owed::Listed);
                for it in value.operands() {
                    if let Operand::Move(it) = it {
                        owes |= take(&mut live, it) || it.is_indirect() && holds(it);
                    }
                }
                match value {
                    Rvalue::Discriminant(place) => tested = Some(place),
                    Rvalue::Cast(Cast::Unsize, _, _) if owes && !holds(to) => {
                        say(stmt.span, Loss::InTraitObject);
                    }
                    Rvalue::Cast(Cast::ToFnPointer, it, _) => {
                        if let TyKind::FnDef(def, args) = world.ty(world.operand_ty(body, it))
                            && self.may_let_go(*def, args, owed)
                        {
                            say(stmt.span, Loss::ByFunction);
                        }
                    }
                    _ => {}
                }
                let bit = || self.part(body, to, owed).map_or(0, |it| it.0);
                let is_full = match to.is_indirect() {
                    true => own.is_none() || live.contains_key(&to.local),
                    false => live.get(&to.local).is_some_and(|it| it & bit() == 0),
                };
                if holds(to) && is_full {
                    say(stmt.span, Loss::Overwritten);
                }
                if owes && !to.is_indirect() && to.local != RETURN && holds(&Place::local(to.local))
                {
                    self.fill(body, &mut live, to, owed);
                }
            }
            match &data.term {
                Term::Return => {
                    for it in live.keys() {
                        say(body.locals[*it as usize].span, Loss::LeftBehind);
                    }
                }
                Term::Drop { place, .. } if holds(place) => {
                    let is_there = place.is_indirect() && !(ends && place.local == 1);
                    if take(&mut live, place) || is_there {
                        say(data.span, Loss::Dropped);
                    }
                }
                // What frees a box after its contents have moved out.
                Term::Call { callee, args, .. }
                    if callee.resolved().is_some_and(|it| {
                        world
                            .path(it)
                            .ends_with("Box as core::ops::drop::Drop>::drop")
                    }) =>
                {
                    let freed = origins.pointee(&args[0]);
                    if freed.is_some_and(|it| take(&mut live, &it)) {
                        say(data.span, Loss::Dropped);
                    }
                }
                Term::Call {
                    callee, args, dest, ..
                } => {
                    let mut gives = args.iter().any(behind);
                    for it in args {
                        if let Operand::Move(it) = it {
                            gives |= take(&mut live, it) || it.is_indirect() && holds(it);
                        }
                    }
                    let mut is_empty = false;
                    if let Callee::Fn {
                        def,
                        args,
                        resolved,
                    } = callee
                    {
                        let name = world.name(*def);
                        // What runs is checked with the types that it is written for.
                        let is_dispatched = world.path(*def).starts_with("core::ops::function::Fn")
                            || resolved.is_none() && world.is_member(*def);
                        let runs = resolved.filter(|it| world.is_member(*it));
                        let is_same = runs.is_none_or(|it| it == *def);
                        let lets_go = match runs {
                            Some(it) if !is_same => {
                                let params = world.generics(it).map_or(&[][..], |it| &it.params);
                                let is_inside = |it| self.holds(it, owed) && !self.is_listed(it);
                                !self.keepers.contains(&it)
                                    && type_args(args).any(is_inside)
                                    && params.iter().any(|param| self.lets_param_go(it, *param))
                            }
                            _ => self.may_let_go(*def, args, owed),
                        };
                        if gives && !is_dispatched && lets_go {
                            say(data.span, Loss::ByCall);
                        }
                        is_empty = self.empty.contains(&resolved.unwrap_or(*def))
                            || !gives
                                && runs.is_none()
                                && !world.is_member(*def)
                                && ["new", "with_capacity", "default"].contains(&name);
                    }
                    let bit = || self.part(body, dest, owed).map_or(0, |it| it.0);
                    let is_there = live.get(&dest.local).is_some_and(|it| it & bit() == 0);
                    if holds(dest) && (dest.is_indirect() || is_there) {
                        say(data.span, Loss::Overwritten);
                    }
                    if holds(dest) && !is_empty && !dest.is_indirect() && dest.local != RETURN {
                        self.fill(body, &mut live, dest, owed);
                    }
                    // An empty collection that is lent out can come back full.
                    let lent = args.iter().filter(|it| behind(it));
                    for it in lent.filter_map(|it| origins.pointee(it)) {
                        if !it.is_indirect() && it.local != RETURN && !(ends && it.local == 1) {
                            let is_take = |it| world.name(it) == "take" && !world.is_member(it);
                            match callee.named().is_some_and(is_take) {
                                true => _ = take(&mut live, &it),
                                false => _ = live.entry(it.local).or_insert(0),
                            }
                        }
                    }
                }
                Term::Switch {
                    arms, otherwise, ..
                } => {
                    if let Some(place) = tested
                        .filter(|it| !it.is_indirect() && live.contains_key(&it.local) && holds(it))
                    {
                        let ty = world.place_ty(body, place);
                        let is_pair = world.as_adt(ty).is_some_and(|it| !world.is_member(it.0));
                        let other =
                            (0..2).find(|it| is_pair && arms.iter().all(|arm| arm.0 != *it));
                        let each = arms.iter().map(|it| (Some(it.0), it.1));
                        for (discr, to) in each.chain([(other, *otherwise)]) {
                            let mut live = live.clone();
                            let has_one = match discr {
                                Some(it) => self.variant_holds(ty, it, owed),
                                None => self.rest_holds(ty, arms, owed),
                            };
                            if !has_one {
                                take(&mut live, place);
                            }
                            work.push((to, live));
                        }
                        continue;
                    }
                }
                _ => {}
            }
            work.extend(
                data.term
                    .successors()
                    .into_iter()
                    .map(|it| (it, live.clone())),
            );
        }
        found
    }

    /// The fields that the destructor does not take out on every path.
    fn left_by_drop<'a>(&'a self, adt: &'a Adt, body: &Body, owed: Owed) -> Vec<&'a Field> {
        let origins = Origins::new(self.world, body);
        let takes = |at: Block, index: u32| match &body.block(at).term {
            Term::Call { callee, args, .. } => {
                let named = callee.named().map(|it| self.world.name(it));
                let from = args.first().and_then(|it| origins.pointee(it));
                matches!(named, Some("take" | "replace"))
                    && from.is_some_and(|it| {
                        it.local == 1
                            && matches!(*it.proj, [Proj::Deref, Proj::Field(it, _)] if it == index)
                    })
            }
            _ => false,
        };
        let graph = crate::flow::Graph::new(body);
        let is_left = |index: u32| {
            let mut without = graph.reachable_after(&[0], |it| takes(it, index));
            without[0] = true;
            let returns = |(at, data): (Block, &BlockData)| {
                without[at as usize] && matches!(data.term, Term::Return)
            };
            let taken: Vec<Block> = body
                .each_block()
                .map(|it| it.0)
                .filter(|it| takes(*it, index))
                .collect();
            let after = graph.reachable_after(&taken, |_| false);
            let lends = |it: &Stmt| {
                matches!(&it.kind, StmtKind::Assign(_, Rvalue::Ref(Mutability::Mut, it))
                if matches!(*origins.resolve(it).proj, [Proj::Deref] | [Proj::Deref, Proj::Field(..), ..])
                    && origins.resolve(it).local == 1
                    && !matches!(origins.resolve(it).proj.get(1), Some(Proj::Field(other, _)) if *other != index))
            };
            let fills = |(at, data): (Block, &BlockData)| {
                after[at as usize] && data.stmts.iter().any(lends)
            };
            !takes(0, index) && body.each_block().any(returns) || body.each_block().any(fills)
        };
        let fields = (0..).zip(self.fields(adt.def));
        let left = fields.filter(|(at, it)| self.holds(it.ty, owed) && is_left(*at));
        left.map(|it| it.1).collect()
    }
}

/// How a value gets away without being ended.
#[derive(Debug, thiserror::Error)]
enum Loss {
    #[error("this function has too many paths to follow")]
    TooManyPaths,
    #[error("this hides it in a trait object")]
    InTraitObject,
    #[error("this function can let it go")]
    ByFunction,
    #[error("this call can let it go")]
    ByCall,
    #[error("this writes over it")]
    Overwritten,
    #[error("this is left behind on some path")]
    LeftBehind,
    #[error("this drops it")]
    Dropped,
    #[error("the destructor leaves it in this field")]
    LeftInField,
}

impl Pass for NotEnded<'_> {
    fn check(&mut self, world: &World, found: &mut Vec<Finding>) {
        let is_listed = |it: &Def| self.0.must_end_types.matches(world.path(*it));
        let listed: FastSet<Def> = world.adts().map(|it| it.def).filter(is_listed).collect();
        if listed.is_empty() {
            return;
        }
        let mut closures: FastMap<Def, Vec<Def>> = FastMap::default();
        for it in world.funcs().filter(|it| it.parent.is_some()) {
            let all = closures.entry(world.root(it.def));
            all.or_default().push(it.def);
        }
        let mut walk = Walk {
            world,
            holders: listed.clone(),
            containers: FastSet::default(),
            closures,
            listed,
            keepers: self.0.must_end_keepers.find(world),
            empty: self.0.must_end_empty_fns.find(world),
            holds: RefCell::default(),
            lets_go: RefCell::default(),
        };
        walk.find_owners();
        let mut add = |span, what: Loss| {
            found.push(Finding {
                lint: LINT.name,
                at: world.location(span),
                message: format!("a value has to be ended, and {what}"),
                notes: Vec::new(),
                help: "call a method that takes it by value on every path, or hand it on".into(),
            });
        };
        let matters = |&it: &Ty| {
            walk.holds(world.peel_refs(it), Owed::Listed)
                || world.mentions(it, &|it| walk.is_listed(it))
        };
        let matters: FastSet<Ty> = world.tys().filter(matters).collect();
        let funcs = world.each_body(|func, body| {
            let has_one = body.locals.iter().any(|it| matters.contains(&it.ty));
            has_one.then_some(func.def)
        });
        for def in funcs.into_iter().flatten() {
            if let Some((func, body)) = world.func(def).zip(world.body(def)) {
                let each = walk.walk(func, &body, Owed::Listed);
                each.into_values().for_each(|(span, what)| add(span, what));
            }
        }
        for adt in world.adts().filter(|it| !walk.listed.contains(&it.def)) {
            if let Some(body) = adt.drop.and_then(|it| world.body(it)) {
                let left = walk.left_by_drop(adt, &body, Owed::Listed);
                left.iter().for_each(|it| add(it.span, Loss::LeftInField));
            }
        }
    }
}
