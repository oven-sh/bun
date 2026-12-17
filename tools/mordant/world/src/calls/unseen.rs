//! What runs in code that has no body here: `std`, other dependencies, foreign functions and
//! the drop glue that the compiler writes.

use super::Edge;
use super::build::{At, Builder, Node, Step};
use super::sites::{Action, Cell, Site, is_fn_trait};
use super::types::{Instance, parts, tys_in};
use super::values::{Op, Use, Value};
use crate::ir::*;
use crate::may_call::never_drops;

pub(super) fn counts_references(path: &str) -> bool {
    path.starts_with("alloc::") && (path.ends_with("::Rc") || path.ends_with("::Arc"))
}

const MAX_DEPTH: u8 = 24;

/// A trait with which `std` implements another one.
#[derive(Clone, Copy, PartialEq)]
enum Base {
    From,
    TryFrom,
    Iterator,
    Display,
    Clone,
}

impl Base {
    fn path(self) -> &'static str {
        match self {
            Base::From => "core::convert::From",
            Base::TryFrom => "core::convert::TryFrom",
            Base::Iterator => "core::iter::traits::iterator::Iterator",
            Base::Display => "core::fmt::Display",
            Base::Clone => "core::clone::Clone",
        }
    }
}

/// Whether a type of `std` only borrows what it names.
pub(super) fn borrows(path: &str) -> bool {
    let (owner, name) = path.rsplit_once("::").unwrap_or_default();
    matches!(
        name,
        "Ref" | "RefMut" | "Iter" | "IterMut" | "Keys" | "Values" | "ValuesMut"
    ) || owner.starts_with("std::sync::") && name.ends_with("Guard")
}

/// Of how many of its type arguments a function drops values, though no `Destruct` bound says so.
/// What a function drops that is not listed is not followed.
fn dropped_arguments(path: &str) -> usize {
    let (owner, name) = path.rsplit_once("::").unwrap_or_default();
    match name {
        "set" if owner == "std::thread::local::LocalKey" => 1,
        "insert" | "remove" | "entry" if owner.ends_with("Set") || owner.ends_with("Map") => 1,
        "clear" | "truncate" | "resize" | "resize_with" | "retain" | "retain_mut" | "dedup"
        | "dedup_by" | "dedup_by_key" | "fill" | "fill_with" | "or_insert" => usize::MAX,
        _ => 0,
    }
}

/// Whether a method or an adapter of an iterator leaves items out.
fn skips_items(name: &str) -> bool {
    matches!(
        name,
        "find"
            | "max_by_key"
            | "min_by_key"
            | "Filter"
            | "Skip"
            | "SkipWhile"
            | "StepBy"
            | "Take"
            | "TakeWhile"
            | "MapWhile"
            | "Zip"
            | "Flatten"
    )
}

/// Whether the function has a `Destruct` bound on the parameter and yet hands the value on.
fn hands_on(name: &str, param: &str) -> bool {
    match name {
        "ok" | "unwrap_or_default" | "or_else" | "map_or" | "map_or_default" | "is_ok_and" => {
            param == "T"
        }
        "err" | "is_err_and" | "unwrap_err_unchecked" => param != "T" || name.starts_with('u'),
        "map" | "from_fn" => param != "F",
        _ => false,
    }
}

/// What an impl in `std` needs of the parts of its type, besides the same trait.
fn needs(ty: &str, of_trait: &str) -> &'static [&'static str] {
    match (ty, of_trait) {
        ("HashMap" | "HashSet", "FromIterator" | "Extend" | "From" | "Index" | "PartialEq") => &[
            "core::hash::Hash",
            "core::cmp::PartialEq",
            "core::hash::BuildHasher",
        ],
        ("BTreeMap" | "BTreeSet" | "BinaryHeap", "FromIterator" | "Extend" | "From" | "Index") => {
            &["core::cmp::Ord"]
        }
        ("Cloned" | "Cycle" | "Repeat" | "RepeatN", "Iterator") => &["core::clone::Clone"],
        ("Rev", "Iterator") => &["core::iter::traits::double_ended::DoubleEndedIterator"],
        ("Lines" | "Bytes" | "Split", "Iterator") => &["alloc::io::read::Read", "std::io::Read"],
        ("BuildHasherDefault", "BuildHasher") => &["core::hash::Hasher", "core::default::Default"],
        _ => &[],
    }
}

impl<'a> Builder<'a> {
    /// It can call what the bounds on its parameters let it call, and the `dyn` values that it
    /// asks for. What `Waker`, `Formatter` or `io::Error` hide counts only where they are made.
    pub fn call_out_of_sight(&mut self, at: At, def: Def, args: &[Arg]) {
        let (world, Some(site), Some(caller)) = (self.world, self.site(at), self.instance(at.node))
        else {
            return;
        };
        if world.def(def).flags.has(DefFlags::FOREIGN) {
            return self.call_foreign(at, def);
        }
        let (inputs, output) = self.moved(at);
        let inputs: Vec<_> = inputs.into_iter().map(|it| (it.1, it.2)).collect();
        self.mix(&inputs, output);
        for &(ty, cell) in site.inputs.iter().filter(|it| it.1.is_some()) {
            self.use_dyn(at, ty, cell, args);
        }
        let Some(generics) = world.generics(def) else {
            return;
        };
        let first = site.inputs.first().and_then(|it| it.1);
        if world
            .path(def)
            .starts_with("std::thread::local::LocalKey::")
            && first.is_some()
        {
            self.watch(Use { at, op: Op::Init }, first, self.types.unknown);
        }
        let (tys, name) = (tys_in(args), world.name(def));
        let can_fail = |it: &Ty| matches!(self.name_of(*it), "Option" | "Result");
        if skips_items(name) || name == "collect" && tys.last().is_some_and(can_fail) {
            tys.iter().for_each(|&it| self.drop_items(at, it, first, 0));
        }
        for &ty in tys.iter().take(dropped_arguments(world.path(def))) {
            self.drop(at, ty, first);
        }
        if let ("core::pin::Pin::set", Some(value)) = (world.path(def), site.inputs.last()) {
            let ty = self.types.fill(value.0, caller);
            self.drop(at, ty, first);
        }
        if generics.bounds.is_empty() {
            return;
        }
        let env = (def, self.types.list(args));
        for (of_trait, declared) in &generics.bounds {
            let path = world.path(*of_trait);
            // What has to be `Send` is run by another thread.
            let is_send = |it: &(Def, Box<[Arg]>)| {
                it.1.first() == declared.first() && world.path(it.0) == "core::marker::Send"
            };
            let drops = path == "core::marker::Destruct";
            if path.starts_with("core::marker::") && !drops {
                continue;
            }
            let args = self.types.fill_args(declared, env);
            if is_fn_trait(path) && !self.can_run(site, caller, args.first()) {
                continue;
            }
            let held = site.inputs.iter().filter(|it| it.1.is_some());
            let mut held = held.filter(|it| self.holds(it.0, caller, args.first()));
            let cell = held.next().and_then(|it| it.1);
            match crate::first_ty(&args) {
                Some(ty) if drops => {
                    let param = crate::first_ty(declared).map(|it| world.ty(it));
                    if !matches!(param, Some(&TyKind::Param(it)) if hands_on(name, world.str(it))) {
                        self.drop(at, ty, cell.or(first));
                    }
                }
                Some(ty) if is_fn_trait(path) && generics.bounds.iter().any(is_send) => {
                    self.given.push((def, ty, cell));
                }
                Some(ty) if is_fn_trait(path) => {
                    match name.starts_with("get_or_") || name.starts_with("or_insert_") {
                        true => self.drop(at, ty, cell),
                        false => self.drop_called(at, ty, cell),
                    }
                    self.invoke(at, self.peel(ty), cell, None);
                }
                _ => self.oblige(at, *of_trait, &args, cell, 0),
            }
        }
    }

    /// For an input that is `&dyn`, or a slice of them, whatever the arguments are.
    fn use_dyn(&mut self, at: At, input: Ty, cell: Option<Cell>, args: &[Arg]) {
        match *self.world.ty(input) {
            _ if args.contains(&Arg::Ty(input)) => {}
            TyKind::Ref(_, to) | TyKind::Slice(to) => self.use_dyn(at, to, cell, args),
            TyKind::Dyn(Some(of_trait)) if !self.world.is_member(of_trait) => {
                let mut args = vec![Arg::Unknown; self.types.params(of_trait).len().max(1)];
                args[0] = Arg::Ty(input);
                self.oblige(at, of_trait, &args, cell, 0);
            }
            _ => {}
        }
    }

    /// After a call by value. A closure that takes itself by value drops its captures itself.
    pub fn drop_called(&mut self, at: At, ty: Ty, cell: Option<Cell>) {
        let own = match *self.types.kind(ty) {
            TyKind::Closure(def, ..) => self.world.func(def).and_then(|it| it.inputs.first()),
            _ => None,
        };
        if own.is_none_or(|&it| matches!(self.world.ty(it), TyKind::Ref(..))) {
            self.drop(at, ty, cell);
        }
    }

    fn call_foreign(&mut self, at: At, def: Def) {
        for to in self.foreign_calls.get(&def).cloned().unwrap_or_default() {
            self.step(at, to.0, Edge::Callback);
        }
        let runs_them = self.runners.contains(&def) || self.lends_context(def);
        let inputs = self.site(at).map_or(&[][..], |it| &it.inputs);
        if self.runners.contains(&def) {
            inputs.iter().for_each(|it| self.run_fields(at, it.0));
        }
        for &(ty, cell) in inputs.iter().filter(|it| it.1.is_some()) {
            let op = Op::Call(None, ty);
            if !runs_them {
                self.given.push((def, ty, cell));
            } else if !matches!(self.world.ty(ty), TyKind::Ref(..)) {
                self.watch(Use { at, op }, cell, ty);
            }
        }
    }

    /// Calls the function pointers in a struct that the input is or points to.
    fn run_fields(&mut self, at: At, input: Ty) {
        let world = self.world;
        let ty = match *world.ty(input) {
            TyKind::Ref(_, to) | TyKind::Ptr(_, to) => to,
            _ => input,
        };
        let Some(adt) = (world.as_adt(ty).and_then(|it| world.adt(it.0)))
            .filter(|it| world.def(it.def).kind == DefKind::Struct)
        else {
            return;
        };
        for (index, field) in (0..).zip(&adt.variants[0].fields) {
            if world.mentions(field.ty, &|it| matches!(world.ty(it), TyKind::FnPtr(..))) {
                let id = crate::FieldId {
                    adt: adt.def,
                    variant: 0,
                    index,
                };
                let op = Op::Call(None, field.ty);
                self.watch(Use { at, op }, Some(Cell::Field(id)), field.ty);
            }
        }
    }

    /// What each function out of sight is given to run later or elsewhere.
    pub fn handed_over(&mut self) -> Vec<(Def, u32)> {
        let mut all = Vec::new();
        for (callee, ty, cell) in self.given.clone() {
            let mut tys = vec![ty];
            for &value in cell.map_or(&[][..], |it| self.flow.held(it)) {
                match value {
                    Value::Fn(node) => all.push((callee, node)),
                    Value::Ty(ty) => tys.push(ty),
                }
            }
            for ty in tys {
                for callable in self.callables(self.peel(ty)) {
                    all.push((callee, self.item(callable)));
                }
            }
        }
        all
    }

    /// A callback whose context is only borrowed has to run before the call returns.
    fn lends_context(&self, def: Def) -> bool {
        let world = self.world;
        let inputs = world.func(def).map_or(&[][..], |it| &it.inputs);
        inputs.iter().any(|&it| match world.ty(it) {
            TyKind::FnPtr(takes, _) => takes.first().is_some_and(|context| {
                matches!(world.ty(*context), TyKind::Ref(Mutability::Mut, _))
                    && inputs.contains(context)
            }),
            _ => false,
        })
    }

    /// Whether the call is given the callable, and does not return something that holds it.
    fn can_run(&mut self, site: &Site, caller: Instance, callable: Option<&Arg>) -> bool {
        let output = self.types.fill(site.output_ty, caller);
        let kept = parts(self.types.kind(output));
        !kept.iter().any(|&it| callable == Some(&Arg::Ty(it)))
            && (site.inputs.iter()).any(|it| self.holds(it.0, caller, callable))
    }

    fn holds(&mut self, input: Ty, caller: Instance, arg: Option<&Arg>) -> bool {
        let input = self.types.fill(input, caller);
        let input = self.peel(input);
        matches!(arg, Some(&Arg::Ty(ty)) if self.peel(ty) == input || self.init_of(input) == Some(ty))
    }

    fn name_of(&self, ty: Ty) -> &'a str {
        match *self.types.kind(ty) {
            TyKind::Adt(def, _) => self.world.name(def),
            _ => "",
        }
    }

    fn init_of(&self, lazy: Ty) -> Option<Ty> {
        let is_lazy = matches!(self.name_of(lazy), "LazyLock" | "LazyCell");
        parts(self.types.kind(lazy))
            .get(1)
            .copied()
            .filter(|_| is_lazy)
    }

    /// Any method of the trait can be called on the first argument.
    pub fn oblige(&mut self, at: At, of_trait: Def, args: &[Arg], cell: Option<Cell>, depth: u8) {
        let (world, Some(&Arg::Ty(self_ty))) = (self.world, args.first()) else {
            return;
        };
        if depth > MAX_DEPTH {
            return;
        }
        let path = world.path(of_trait);
        if is_fn_trait(path) {
            return self.invoke(at, self.peel(self_ty), cell, None);
        }
        if let TyKind::Alias(..) = self.types.kind(self_ty) {
            let guesses = self.types.guesses(self_ty, false);
            return self.oblige_each(at, of_trait, guesses, cell, depth);
        }
        if self.types.is_unknown(self_ty) {
            return;
        }
        let candidates = self.types.candidates(of_trait, args);
        for &(_, env) in &candidates {
            for method in self.types.methods_of(env) {
                self.call_back(at, method);
            }
        }
        if !candidates.is_empty() {
            self.oblige_assoc_tys(at, of_trait, args, depth);
            if args.iter().all(|it| self.types.is_known(it)) {
                return;
            }
        }
        let error = |arg: &Arg| match *arg {
            Arg::Ty(ty) => parts(self.types.kind(ty)).get(1).map(|&it| Arg::Ty(it)),
            _ => None,
        };
        let swapped = || args.iter().rev().copied().collect::<Vec<Arg>>();
        let blanket = match path {
            "core::convert::Into" => Some((Base::From, swapped())),
            "core::convert::TryInto" => Some((Base::TryFrom, swapped())),
            "core::ops::try_trait::FromResidual" => {
                Some((Base::From, args.iter().filter_map(error).collect()))
            }
            "core::iter::traits::collect::IntoIterator" => Some((Base::Iterator, args.to_vec())),
            "alloc::string::ToString" => Some((Base::Display, args.to_vec())),
            "core::convert::TryFrom" => Some((Base::From, args.to_vec())),
            "alloc::borrow::ToOwned"
            | "core::clone::CloneToUninit"
            | "alloc::slice::Concat"
            | "alloc::slice::Join" => Some((Base::Clone, args[..1].to_vec())),
            _ => None,
        };
        if let Some((base, args)) = blanket {
            match world.find(base.path()).first() {
                Some(&of_trait) => self.oblige(at, of_trait, &args, cell, depth + 1),
                None if base == Base::From => self.convert(at, &args, depth),
                None => {}
            }
            return;
        }
        let name = world.name(of_trait);
        let needed = needs(self.name_of(self_ty), name);
        for &needed in needed.iter().flat_map(|it| world.find(it)) {
            let parts = parts(self.types.kind(self_ty));
            self.oblige_each(at, needed, parts, cell, depth);
        }
        // A map keeps one of the entries with the same key.
        if !needed.is_empty() && matches!(name, "FromIterator" | "Extend" | "From")
            || name == "Iterator" && skips_items(self.name_of(self_ty))
        {
            self.drop_items(at, self_ty, cell, 0);
        }
        match self.types.kind(self_ty) {
            TyKind::Dyn(_) => {
                let op = Op::Methods(of_trait, self.types.list(args));
                self.watch(Use { at, op }, cell, self_ty);
            }
            TyKind::Closure(_, captures, _) if name == "Clone" => {
                self.oblige_each(at, of_trait, captures.to_vec(), None, depth);
            }
            // An adapter runs the closure that it holds.
            TyKind::FnDef(..) | TyKind::Closure(..) | TyKind::FnPtr(..) => {
                if matches!(
                    name,
                    "Iterator" | "Display" | "Debug" | "Future" | "Pattern"
                ) {
                    self.invoke(at, self_ty, cell, None);
                }
            }
            TyKind::Adt(..) if let Some(init) = self.init_of(self_ty) => {
                self.invoke(at, init, cell, None);
            }
            TyKind::Adt(def, _)
                if never_drops(world.path(*def)) && world.name(*def) != "ManuallyDrop" => {}
            TyKind::Adt(def, _) if world.is_member(*def) => {}
            TyKind::Adt(def, _) if name == "Clone" && counts_references(world.path(*def)) => {}
            TyKind::Ref(..) if name == "Clone" => {}
            TyKind::Ptr(..) => {}
            _ if name == "From" => self.convert(at, args, depth),
            kind => self.oblige_each(at, of_trait, parts(kind), cell, depth),
        }
    }

    fn oblige_each(&mut self, at: At, of_trait: Def, tys: Vec<Ty>, cell: Option<Cell>, depth: u8) {
        let mut args = vec![Arg::Unknown; self.types.params(of_trait).len().max(1)];
        for ty in tys {
            args[0] = Arg::Ty(ty);
            self.oblige(at, of_trait, &args, cell, depth + 1);
        }
    }

    /// Such as `Iterator` for what `into_iter` returns.
    fn oblige_assoc_tys(&mut self, at: At, of_trait: Def, args: &[Arg], depth: u8) {
        let world = self.world;
        let bounds = world.generics(of_trait).map_or(&[][..], |it| &it.bounds);
        for (bound, declared) in bounds.iter().filter(|_| !world.is_member(of_trait)) {
            if let Some(TyKind::Alias(..)) = crate::first_ty(declared).map(|it| world.ty(it)) {
                let env = (of_trait, self.types.list(args));
                let args = self.types.fill_args(declared, env);
                self.oblige(at, *bound, &args, None, depth + 1);
            }
        }
    }

    /// `std` clones what it converts from a reference, and makes `Box<dyn Error>` of an error.
    fn convert(&mut self, at: At, args: &[Arg], depth: u8) {
        let &[Arg::Ty(to), Arg::Ty(from)] = args else {
            return;
        };
        let (into, maker) = (
            self.site(at).and_then(|it| it.output),
            self.instance(at.node),
        );
        match (self.types.kind(from), self.types.kind(self.peel(to))) {
            (&TyKind::Ref(_, from), _) => {
                for &clone in self.world.find("core::clone::Clone") {
                    self.oblige_each(at, clone, vec![from], None, depth);
                }
            }
            (_, &TyKind::Dyn(principal)) if from != to => match into.zip(maker) {
                Some((into, maker)) => self.unsize(from, self.peel(to), into, maker, false),
                None => self.put_behind(principal, from, false),
            },
            _ => {}
        }
    }

    pub fn drop(&mut self, at: At, ty: Ty, cell: Option<Cell>) {
        self.drop_in(at, ty, cell, 0);
    }

    fn drop_in(&mut self, at: At, ty: Ty, cell: Option<Cell>, depth: u8) {
        if self.types.is_plain(ty) {
            return;
        }
        let world = self.world;
        match self.types.kind(ty) {
            &TyKind::Dyn(principal) => {
                let op = Op::Drop(principal);
                self.watch(Use { at, op }, cell, ty);
            }
            TyKind::Adt(def, _) if world.is_member(*def) && cell.is_some() && depth < 4 => {
                self.drop_fields(at, ty, cell, depth + 1);
            }
            TyKind::Adt(def, _) if !world.is_member(*def) => {
                let (def, path) = (*def, world.path(*def));
                if let (true, Some(&held)) =
                    (counts_references(path), parts(self.types.kind(ty)).first())
                {
                    let args = self.types.list(&[Arg::Ty(held)]);
                    let last = self.node(Node::Item((def, args)));
                    self.step(at, last, Edge::Drop);
                } else if !never_drops(path) && !borrows(path) {
                    self.run_guard(at, def, ty, cell);
                    match world.name(def) {
                        "Cow" => self.drop_fields(at, ty, cell, depth),
                        "Peekable" | "FlatMap" => self.drop_items(at, ty, cell, depth),
                        _ => self.drop_parts(at, ty, cell, depth),
                    }
                }
            }
            TyKind::Adt(..) | TyKind::Closure(..) => {
                let glue = self.node(Node::Glue(ty));
                self.step(at, glue, Edge::Drop);
            }
            TyKind::Tuple(_) | TyKind::Array(..) | TyKind::Slice(_) => {
                self.drop_parts(at, ty, cell, depth);
            }
            TyKind::Alias(..) => self.drop_items(at, ty, cell, depth),
            _ => {}
        }
    }

    fn drop_items(&mut self, at: At, of: Ty, cell: Option<Cell>, depth: u8) {
        for guess in self.types.guesses(of, true) {
            self.drop_in(at, guess, cell, depth);
        }
    }

    /// A type asks for these where it is declared if its `Drop` calls them.
    fn run_guard(&mut self, at: At, adt: Def, ty: Ty, cell: Option<Cell>) {
        let world = self.world;
        let bounds = world.generics(adt).map_or(&[][..], |it| &it.bounds);
        let is_used = |it| {
            is_fn_trait(world.path(it)) || matches!(world.name(it), "Write" | "Ord" | "Allocator")
        };
        for (of_trait, declared) in bounds.iter().filter(|it| is_used(it.0)) {
            if let TyKind::Adt(_, args) = self.types.kind(ty) {
                let env = (adt, self.types.list(&args.clone()));
                let (args, before) = (
                    self.types.fill_args(declared, env),
                    self.steps[at.node as usize].len(),
                );
                self.oblige(at, *of_trait, &args, cell, 0);
                if world.name(*of_trait) == "Allocator" {
                    let made = self.steps[at.node as usize].split_off(before);
                    let frees = |it: &Step| {
                        self.def_of(it.to).map(|it| world.name(it)) == Some("deallocate")
                    };
                    let made: Vec<Step> = made.into_iter().filter(frees).collect();
                    self.steps[at.node as usize].extend(made);
                }
            }
        }
    }

    fn drop_parts(&mut self, at: At, ty: Ty, cell: Option<Cell>, depth: u8) {
        for part in parts(self.types.kind(ty)) {
            self.drop_in(at, part, cell, depth);
        }
    }

    pub fn expand_glue(&mut self, node: u32, ty: Ty) {
        let (world, at) = (self.world, At { node, site: 0 });
        let (def, captures, args) = match self.types.kind(ty) {
            TyKind::Closure(def, captures, args) => (*def, captures.clone(), args.clone()),
            TyKind::Adt(def, _) if world.is_member(*def) => {
                return self.drop_fields(at, ty, None, 0);
            }
            _ => return self.drop(at, ty, None),
        };
        for (index, capture) in (0..).zip(captures) {
            let cell = (self.carries(capture)).then_some(Cell::Capture(def, index));
            self.drop(at, capture, cell);
        }
        // A future that waits holds what it is yet to drop.
        let own = world.func(def).and_then(|it| it.inputs.first());
        if own.is_some_and(|&it| world.adt_path(it) == "core::pin::Pin") {
            let env = (def, self.types.list(&args));
            for site in self.sites[def.0 as usize].iter().flat_map(|it| &it.sites) {
                if let Action::Drop((ty, cell)) = site.action {
                    let ty = self.types.fill(ty, env);
                    self.drop(at, ty, cell);
                }
            }
        }
    }

    fn drop_fields(&mut self, at: At, ty: Ty, cell: Option<Cell>, depth: u8) {
        let world = self.world;
        let TyKind::Adt(def, args) = self.types.kind(ty) else {
            return;
        };
        let (def, args) = (*def, args.clone());
        let Some(adt) = (world.adt(def)).filter(|_| world.def(def).kind != DefKind::Union) else {
            return;
        };
        let env = (def, self.types.list(&args));
        if let Some(item) = adt.drop.and_then(|it| world.func(it)?.implements) {
            for to in self.resolve(item, &[Arg::Ty(ty)]) {
                if let Some(cell) = cell {
                    self.connect(cell, Cell::Local(to.0, 1));
                    self.flow.fill_unseen(Cell::Local(to.0, 1));
                }
                let to = self.item(to);
                self.step(at, to, Edge::Drop);
            }
        }
        for (variant, data) in (0..).zip(&adt.variants) {
            for (index, field) in (0..).zip(&data.fields) {
                let id = crate::FieldId {
                    adt: def,
                    variant,
                    index,
                };
                let filled = self.types.fill(field.ty, env);
                let own =
                    (self.carriers.has_field(world, def, field.ty)).then_some(Cell::Field(id));
                self.drop_in(at, filled, own.or(cell), depth);
            }
        }
    }
}
