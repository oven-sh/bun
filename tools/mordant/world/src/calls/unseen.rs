//! What runs in code that has no body here: `std`, other dependencies, foreign functions and
//! the drop glue that the compiler writes.

use super::Edge;
use super::build::{At, Builder, Node};
use super::sites::{Cell, Site, is_fn_trait};
use super::types::{Args, Instance, parts};
use super::values::{Op, Use, Value};
use crate::ir::*;

pub(super) fn never_drops(path: &str) -> bool {
    matches!(
        path,
        "core::mem::manually_drop::ManuallyDrop"
            | "core::mem::maybe_uninit::MaybeUninit"
            | "core::marker::PhantomData"
            | "core::ptr::non_null::NonNull"
    ) || path.starts_with("alloc::") && path.ends_with("::Weak")
}

pub(super) fn counts_references(path: &str) -> bool {
    path.starts_with("alloc::") && (path.ends_with("::Rc") || path.ends_with("::Arc"))
}

/// Whether a function of `std` drops what its first argument is, holds or points to.
fn drops_first(path: &str) -> bool {
    let (owner, name) = path.rsplit_once("::").unwrap_or_default();
    match name {
        "drop" => matches!(
            owner,
            "core::mem" | "core::mem::manually_drop::ManuallyDrop"
        ),
        "set" => matches!(owner, "core::cell::Cell" | "std::thread::local::LocalKey"),
        "insert" | "filter" => owner == "core::option::Option",
        "ok" | "err" | "unwrap_or" | "unwrap_or_default" => owner == "core::result::Result",
        "drop_in_place" | "assume_init_drop" | "clear" | "truncate" | "resize" | "resize_with"
        | "retain" | "retain_mut" | "clone_from" => true,
        _ => false,
    }
}

impl Builder<'_> {
    /// It can call what the bounds on its parameters let it call.
    pub fn call_out_of_sight(&mut self, at: At, def: Def, args: &[Arg]) {
        let (world, Some(site), Some(caller)) = (self.world, self.site(at), self.instance(at.node))
        else {
            return;
        };
        if world.def(def).flags.has(DefFlags::FOREIGN) {
            return self.call_foreign(at, def);
        }
        if let Some(site) = self.link(at, def) {
            let inputs = (site.inputs.iter()).filter_map(|&(ty, cell)| Some((ty, cell?)));
            self.mix(&inputs.collect::<Vec<_>>(), site.output);
        }
        let Some(generics) = world.generics(def) else {
            return;
        };
        if drops_first(world.path(def))
            && let Some(&(ty, cell)) = site.inputs.first()
        {
            let ty = self.types.fill(ty, caller);
            let held = match self.types.kind(ty) {
                TyKind::Ref(..) | TyKind::Ptr(..) => crate::first_ty(args),
                TyKind::Adt(adt, _) if never_drops(world.path(*adt)) => crate::first_ty(args),
                _ => Some(ty),
            };
            self.drop(at, held.unwrap_or(ty), cell);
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
            if path.starts_with("core::marker::") {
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
                Some(ty) if is_fn_trait(path) && generics.bounds.iter().any(is_send) => {
                    self.given.push((def, ty, cell));
                }
                _ => self.oblige(at, *of_trait, &args, cell, 0),
            }
        }
    }

    fn call_foreign(&mut self, at: At, def: Def) {
        for to in self.foreign_calls.get(&def).cloned().unwrap_or_default() {
            self.step(at, to.0, Edge::Callback);
        }
        let runs_them = self.runners.contains(&def) || self.lends_context(def);
        let inputs = self.site(at).map_or(&[][..], |it| &it.inputs);
        for &(ty, cell) in inputs.iter().filter(|it| it.1.is_some()) {
            let op = Op::Call(None, ty);
            if !runs_them {
                self.given.push((def, ty, cell));
            } else if !matches!(self.world.ty(ty), TyKind::Ref(..)) {
                self.watch(Use { at, op }, cell, ty);
            }
        }
    }

    /// What each function out of sight is given to run later or elsewhere.
    pub fn handed_over(&mut self) -> Vec<(Def, u32)> {
        let mut all = Vec::new();
        for (callee, ty, cell) in std::mem::take(&mut self.given) {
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
        matches!(arg, Some(&Arg::Ty(ty)) if self.peel(ty) == self.peel(input))
    }

    /// Any method of the trait can be called on the first argument.
    pub fn oblige(&mut self, at: At, of_trait: Def, args: &[Arg], cell: Option<Cell>, depth: u8) {
        let (world, Some(&Arg::Ty(self_ty))) = (self.world, args.first()) else {
            return;
        };
        if self.types.is_unknown(self_ty) || depth > 6 {
            return;
        }
        let path = world.path(of_trait);
        if is_fn_trait(path) {
            return self.invoke(at, self.peel(self_ty), cell, None);
        }
        let candidates = self.types.candidates(of_trait, args);
        for &(_, env) in &candidates {
            for method in self.types.methods_of(env) {
                self.call_back(at, method);
            }
        }
        if !candidates.is_empty() {
            return;
        }
        let error = |arg: &Arg| match *arg {
            Arg::Ty(ty) => parts(self.types.kind(ty)).get(1).map(|&it| Arg::Ty(it)),
            _ => None,
        };
        let swapped = || args.iter().rev().copied().collect::<Vec<Arg>>();
        let blanket = match path {
            "core::convert::Into" => Some(("core::convert::From", swapped())),
            "core::convert::TryInto" => Some(("core::convert::TryFrom", swapped())),
            "core::ops::try_trait::FromResidual" => Some((
                "core::convert::From",
                args.iter().filter_map(error).collect(),
            )),
            "core::iter::traits::collect::IntoIterator" => {
                Some(("core::iter::traits::iterator::Iterator", args.to_vec()))
            }
            "alloc::string::ToString" => Some(("core::fmt::Display", args.to_vec())),
            "alloc::borrow::ToOwned" => Some(("core::clone::Clone", args.to_vec())),
            _ => None,
        };
        if let Some((of_trait, args)) = blanket {
            if let Some(&of_trait) = world.find(of_trait).first() {
                self.oblige(at, of_trait, &args, cell, depth + 1);
            }
            return;
        }
        let name = world.name(of_trait);
        match self.types.kind(self_ty) {
            TyKind::Dyn(_) => {
                let op = Op::Methods(of_trait, self.types.list(args));
                self.watch(Use { at, op }, cell, self_ty);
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
            TyKind::Adt(def, _) if matches!(world.name(*def), "LazyLock" | "LazyCell") => {
                if let Some(&init) = parts(self.types.kind(self_ty)).get(1) {
                    self.invoke(at, init, cell, None);
                }
            }
            TyKind::Adt(def, _) if never_drops(world.path(*def)) => {}
            TyKind::Adt(def, _) if world.is_member(*def) => {}
            TyKind::Adt(def, _) if name == "Clone" && counts_references(world.path(*def)) => {}
            TyKind::Ref(..) if name == "Clone" => {}
            TyKind::Ptr(..) => {}
            _ if matches!(name, "From" | "TryFrom") => {}
            kind => {
                for part in parts(kind) {
                    let mut args = vec![Arg::Unknown; args.len()];
                    args[0] = Arg::Ty(part);
                    self.oblige(at, of_trait, &args, cell, depth + 1);
                }
            }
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
                } else if !never_drops(path) {
                    self.run_guard(at, def, ty, cell);
                    self.drop_parts(at, ty, cell, depth);
                }
            }
            TyKind::Adt(..) | TyKind::Closure(..) | TyKind::FnDef(..) => {
                let glue = self.node(Node::Glue(ty));
                self.step(at, glue, Edge::Drop);
            }
            TyKind::Tuple(_) | TyKind::Array(..) | TyKind::Slice(_) => {
                self.drop_parts(at, ty, cell, depth);
            }
            _ => {}
        }
    }

    /// A type asks for a callable parameter where it is declared if its `Drop` calls it.
    fn run_guard(&mut self, at: At, adt: Def, ty: Ty, cell: Option<Cell>) {
        let world = self.world;
        let bounds = world.generics(adt).map_or(&[][..], |it| &it.bounds);
        for (_, declared) in bounds.iter().filter(|it| is_fn_trait(world.path(it.0))) {
            if let TyKind::Adt(_, args) = self.types.kind(ty) {
                let env = (adt, self.types.list(&args.clone()));
                let callable = crate::first_ty(&self.types.fill_args(declared, env));
                callable.inspect(|&it| self.invoke(at, self.peel(it), cell, None));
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
        let (def, captures, env) = match self.types.kind(ty) {
            TyKind::Closure(def, captures) => (*def, captures.clone(), (*def, Args::default())),
            TyKind::FnDef(def, args) => {
                let (def, args) = (*def, args.clone());
                let own = world.func(def).and_then(|it| it.inputs.first());
                match own.map(|&it| world.ty(world.peel_refs(it))) {
                    Some(TyKind::Closure(it, captures)) if *it == def => {
                        (def, captures.clone(), (def, self.types.list(&args)))
                    }
                    _ => return,
                }
            }
            TyKind::Adt(def, _) if world.is_member(*def) => {
                return self.drop_fields(at, ty, None, 0);
            }
            _ => return self.drop(at, ty, None),
        };
        for (index, capture) in (0..).zip(captures) {
            let cell = (self.carriers.has(capture)).then_some(Cell::Capture(def, index));
            let capture = self.types.fill(capture, env);
            self.drop(at, capture, cell);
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
                let own = self.carriers.has(field.ty).then_some(Cell::Field(id));
                self.drop_in(at, filled, own.or(cell), depth);
            }
        }
    }
}
