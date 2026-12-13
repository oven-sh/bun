//! Types with their parameters filled in, and which impl a filled-in trait call runs.

use crate::ir::*;
use crate::{FastMap, World};

/// A list of arguments, numbered. The default is the empty list.
#[derive(Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Debug, Default)]
pub(super) struct Args(u32);

/// A function, closure, constant or static with the arguments that it is compiled for.
pub(super) type Instance = (Def, Args);

/// The world's types and those that only filling in makes.
pub(super) struct Types<'a> {
    pub world: &'a World,
    first_own: u32,
    own: Vec<(TyKind, u8)>,
    numbers: FastMap<TyKind, Ty>,
    lists: Vec<(Box<[Arg]>, Args)>,
    list_numbers: FastMap<Box<[Arg]>, Args>,
    filled: FastMap<(Ty, Instance), Ty>,
    /// What filling in could not work out. Only the workspace's traits are followed on it.
    pub unknown: Ty,
    normalizing: Vec<(Def, Args)>,
    impls: FastMap<(Def, Head), Vec<&'a Impl>>,
    methods: FastMap<(Def, Def), Def>,
    items: FastMap<Def, Vec<Def>>,
    trait_of_assoc_ty: FastMap<Def, Def>,
}

/// What an impl is looked up by.
#[derive(Clone, Copy, PartialEq, Eq, Hash)]
enum Head {
    Named(Def),
    Blanket,
    Other,
}

const MAX_DEPTH: u8 = 16;
const MAX_GUESSES: usize = 64;

impl<'a> Types<'a> {
    pub fn new(world: &'a World) -> Self {
        let mut types = Types {
            world,
            first_own: world.tys().count() as u32,
            own: Vec::new(),
            numbers: FastMap::default(),
            lists: Vec::new(),
            list_numbers: FastMap::default(),
            filled: FastMap::default(),
            unknown: Ty(0),
            normalizing: Vec::new(),
            impls: FastMap::default(),
            methods: FastMap::default(),
            items: FastMap::default(),
            trait_of_assoc_ty: FastMap::default(),
        };
        types.list(&[]);
        types.unknown = types.intern(TyKind::Param(Sym::default()));
        for imp in world.impls.iter().filter(|it| !it.is_negative) {
            let key = (imp.of_trait, types.head(imp.self_ty));
            types.impls.entry(key).or_default().push(imp);
            let assoc = imp.assoc_tys.iter().map(|it| (it.item, imp.of_trait));
            types.trait_of_assoc_ty.extend(assoc);
        }
        for func in world.funcs() {
            let parent = world.generics(func.def).and_then(|it| it.parent);
            if let (Some(item), Some(imp)) = (func.implements, parent) {
                types.methods.insert((imp, item), func.def);
                types.items.entry(imp).or_default().push(func.def);
            }
        }
        types
    }

    pub fn kind(&self, ty: Ty) -> &TyKind {
        match ty.0.checked_sub(self.first_own) {
            Some(n) => &self.own[n as usize].0,
            None => self.world.ty(ty),
        }
    }

    pub fn is_own(&self, ty: Ty) -> bool {
        ty.0 >= self.first_own
    }

    /// Whether the compiler says that dropping a value of the type runs nothing.
    pub fn is_plain(&self, ty: Ty) -> bool {
        ty.0 < self.first_own && !(self.world.flags(ty)).has(TyFlags::NEEDS_DROP | TyFlags::GENERIC)
    }

    fn depth(&self, ty: Ty) -> u8 {
        (ty.0.checked_sub(self.first_own)).map_or(0, |n| self.own[n as usize].1)
    }

    fn intern(&mut self, kind: TyKind) -> Ty {
        if let Some(known) =
            (self.numbers.get(&kind).copied()).or_else(|| self.world.find_ty(&kind))
        {
            return known;
        }
        let around = match &kind {
            TyKind::Closure(.., args) => tys_in(args),
            TyKind::FnPtr(inputs, output) => inputs.iter().chain([output]).copied().collect(),
            _ => Vec::new(),
        };
        let named = parts(&kind).into_iter().chain(around);
        let depth = named.map(|it| self.depth(it)).max().unwrap_or(0) + 1;
        if depth > MAX_DEPTH {
            return self.unknown;
        }
        let ty = Ty(self.first_own + self.own.len() as u32);
        self.numbers.insert(kind.clone(), ty);
        self.own.push((kind, depth));
        ty
    }

    pub fn list(&mut self, args: &[Arg]) -> Args {
        if let Some(&known) = self.list_numbers.get(args) {
            return known;
        }
        let unknown = Arg::Ty(self.unknown);
        let alike = args.contains(&unknown).then(|| {
            let open = |&it| if it == unknown { Arg::Unknown } else { it };
            self.list(&args.iter().map(open).collect::<Vec<_>>())
        });
        let number = Args(self.lists.len() as u32);
        self.list_numbers.insert(args.into(), number);
        self.lists.push((args.into(), alike.unwrap_or(number)));
        number
    }

    pub fn args(&self, args: Args) -> &[Arg] {
        &self.lists[args.0 as usize].0
    }

    /// With unknown types as `open` writes them.
    pub fn alike(&self, args: Args) -> Args {
        self.lists[args.0 as usize].1
    }

    /// The types that only filling in makes, in the order of their numbers.
    pub fn own(&self) -> impl Iterator<Item = &TyKind> {
        self.own.iter().map(|it| &it.0)
    }

    pub fn params(&self, def: Def) -> &'a [Sym] {
        self.world.generics(def).map_or(&[], |it| &it.params)
    }

    /// The item with nothing known about its arguments.
    pub fn open(&mut self, def: Def) -> Instance {
        let args = vec![Arg::Unknown; self.params(def).len()];
        (def, self.list(&args))
    }

    pub fn lookup(&self, name: Sym, env: Instance) -> Arg {
        let at = self.params(env.0).iter().position(|&it| it == name);
        let arg = at.and_then(|it| self.args(env.1).get(it));
        arg.copied().unwrap_or(Arg::Unknown)
    }

    pub fn fill_args(&mut self, args: &[Arg], env: Instance) -> Box<[Arg]> {
        let fill = |arg: &Arg| match *arg {
            Arg::Ty(ty) => Arg::Ty(self.fill(ty, env)),
            Arg::ConstParam(name) => self.lookup(name, env),
            arg => arg,
        };
        args.iter().map(fill).collect()
    }

    /// A type as the item of `env` writes it, with the arguments of `env` for the parameters.
    pub fn fill(&mut self, ty: Ty, env: Instance) -> Ty {
        let world = self.world;
        if ty.0 >= self.first_own || !world.flags(ty).has(TyFlags::GENERIC) {
            return ty;
        }
        if let TyKind::Param(name) = *world.ty(ty) {
            return match self.lookup(name, env) {
                Arg::Ty(ty) => ty,
                _ => self.unknown,
            };
        }
        if let Some(&known) = self.filled.get(&(ty, env)) {
            return known;
        }
        let kind = match world.ty(ty) {
            TyKind::Ref(m, to) => TyKind::Ref(*m, self.fill(*to, env)),
            TyKind::Ptr(m, to) => TyKind::Ptr(*m, self.fill(*to, env)),
            TyKind::Array(item, len) => TyKind::Array(self.fill(*item, env), *len),
            TyKind::Slice(item) => TyKind::Slice(self.fill(*item, env)),
            TyKind::Adt(def, args) => TyKind::Adt(*def, self.fill_args(args, env)),
            TyKind::FnDef(def, args) => TyKind::FnDef(*def, self.fill_args(args, env)),
            TyKind::Alias(def, args) => TyKind::Alias(*def, self.fill_args(args, env)),
            TyKind::Tuple(items) => {
                TyKind::Tuple(items.iter().map(|&it| self.fill(it, env)).collect())
            }
            TyKind::FnPtr(inputs, output) => TyKind::FnPtr(
                inputs.iter().map(|&it| self.fill(it, env)).collect(),
                self.fill(*output, env),
            ),
            TyKind::Closure(def, captures, args) => TyKind::Closure(
                *def,
                captures.iter().map(|&it| self.fill(it, env)).collect(),
                self.fill_args(args, env),
            ),
            TyKind::Other => TyKind::Param(Sym::default()),
            kind => kind.clone(),
        };
        let filled = match kind {
            TyKind::Alias(def, args) => self.normalize(def, args),
            kind => self.intern(kind),
        };
        self.filled.insert((ty, env), filled);
        filled
    }

    fn normalize(&mut self, item: Def, args: Box<[Arg]>) -> Ty {
        let key = (item, self.list(&args));
        match args.first() {
            Some(&Arg::Ty(ty)) if ty != self.unknown && !self.normalizing.contains(&key) => {
                self.normalizing.push(key);
                let normal = self.project(item, ty, &args);
                self.normalizing.pop();
                normal.unwrap_or_else(|| self.intern(TyKind::Alias(item, args)))
            }
            _ => self.unknown,
        }
    }

    fn project(&mut self, item: Def, self_ty: Ty, args: &[Arg]) -> Option<Ty> {
        if let Some(&of_trait) = self.trait_of_assoc_ty.get(&item)
            && !self.is_unknown(self_ty)
            && let [(imp, env)] = self.candidates(of_trait, args)[..]
            && let Some(assoc) = imp.assoc_tys.iter().find(|it| it.item == item)
        {
            let args = match self.world.generics(assoc.owner)?.parent == Some(imp.def) {
                true => self.rebase(imp, env, args),
                false => self.list(args),
            };
            return Some(self.fill(assoc.ty, (assoc.owner, args)));
        }
        match (self.world.path(item), self.kind(self_ty)) {
            ("core::ops::deref::Deref::Target", TyKind::Ref(_, to)) => Some(*to),
            ("core::ops::function::FnOnce::Output", _) => self.output(self_ty),
            _ => None,
        }
    }

    fn output(&mut self, callable: Ty) -> Option<Ty> {
        if let TyKind::FnPtr(_, output) = *self.kind(callable) {
            return Some(output);
        }
        let env = self.callable(callable)?;
        Some(self.fill(self.world.func(env.0)?.output, env))
    }

    /// What an associated type of an impl out of sight can be or hold: what the type that has it
    /// is made of, or what a callable in there returns.
    pub fn guesses(&mut self, alias: Ty, only_owned: bool) -> Vec<Ty> {
        let (mut found, mut seen, mut queue) = (Vec::new(), Vec::new(), vec![(alias, only_owned)]);
        while let Some((ty, only_owned)) = queue.pop() {
            if seen.contains(&ty) || seen.len() > MAX_GUESSES {
                continue;
            }
            seen.push(ty);
            let is_ours =
                |ty| matches!(*self.kind(ty), TyKind::Adt(it, _) if self.world.is_member(it));
            match *self.kind(ty) {
                TyKind::Dyn(_) => found.push(ty),
                TyKind::Closure(..) | TyKind::FnDef(..) | TyKind::FnPtr(..) => {
                    found.push(ty);
                    queue.extend(self.output(ty).map(|it| (it, only_owned)));
                }
                _ if is_ours(ty) => found.push(ty),
                TyKind::Ref(Mutability::Not, _) | TyKind::Ptr(..) if only_owned => {}
                TyKind::Ref(_, to) if only_owned && is_ours(to) => {}
                TyKind::Adt(def, _) if only_owned && lends(self.world.path(def)) => {}
                ref kind => {
                    let clones =
                        matches!(*kind, TyKind::Adt(it, _) if self.world.name(it) == "Cloned");
                    queue.extend(
                        parts(kind)
                            .into_iter()
                            .map(|it| (it, only_owned && !clones)),
                    );
                }
            }
        }
        found
    }

    /// The function or closure that is the one value of the type.
    pub fn callable(&mut self, ty: Ty) -> Option<Instance> {
        match self.kind(ty) {
            TyKind::FnDef(def, args) | TyKind::Closure(def, _, args) => {
                Some((*def, self.list(&args.clone())))
            }
            _ => None,
        }
    }

    pub fn is_unknown(&self, ty: Ty) -> bool {
        matches!(
            self.kind(ty),
            TyKind::Param(_) | TyKind::Alias(..) | TyKind::Other
        )
    }

    fn head(&self, ty: Ty) -> Head {
        match *self.kind(ty) {
            TyKind::Adt(def, _) | TyKind::Foreign(def) | TyKind::Dyn(Some(def)) => Head::Named(def),
            TyKind::Param(_) | TyKind::Alias(..) | TyKind::Other => Head::Blanket,
            _ => Head::Other,
        }
    }

    pub fn is_known(&self, arg: &Arg) -> bool {
        !matches!(*arg, Arg::Unknown) && !matches!(*arg, Arg::Ty(ty) if self.is_unknown(ty))
    }

    /// The workspace's impls of the trait for these arguments, of which the first is known.
    pub fn candidates(&mut self, of_trait: Def, args: &[Arg]) -> Vec<(&'a Impl, Instance)> {
        let Some(&Arg::Ty(self_ty)) = args.first() else {
            return Vec::new();
        };
        let mut found = Vec::new();
        for head in [self.head(self_ty), Head::Blanket] {
            let impls = self.impls.get(&(of_trait, head)).cloned();
            for imp in impls.into_iter().flatten() {
                let params = self.params(imp.def);
                let mut bound = vec![Arg::Unknown; params.len()];
                if self.unify_args(&imp.trait_args, args, params, &mut bound) {
                    let env = (imp.def, self.list(&bound));
                    if head != Head::Blanket || self.may_hold(env) {
                        found.push((imp, env));
                    }
                }
            }
            let mut given = args.iter().take(self.params(of_trait).len());
            let is_exact = !found.is_empty() && given.all(|it| self.is_known(it));
            if is_exact || head == Head::Blanket {
                break;
            }
        }
        found
    }

    /// Whether the workspace's traits that a blanket impl asks for are implemented.
    fn may_hold(&mut self, env: Instance) -> bool {
        let world = self.world;
        let bounds = world.generics(env.0).map_or(&[][..], |it| &it.bounds);
        bounds.iter().all(|(of_trait, args)| {
            if !world.is_member(*of_trait) {
                return true;
            }
            let head = match self.fill_args(args, env).first() {
                Some(&Arg::Ty(ty)) => self.head(ty),
                _ => Head::Blanket,
            };
            match head {
                Head::Named(it) if world.def(it).kind == DefKind::Trait => true,
                Head::Blanket => true,
                Head::Named(_) | Head::Other => [head, Head::Blanket]
                    .iter()
                    .any(|&it| self.impls.contains_key(&(*of_trait, it))),
            }
        })
    }

    fn unify_args(&self, pattern: &[Arg], args: &[Arg], params: &[Sym], bound: &mut [Arg]) -> bool {
        pattern.iter().zip(args).all(|pair| match pair {
            (&Arg::Ty(pattern), &Arg::Ty(ty)) => self.unify(pattern, ty, params, bound),
            (&Arg::ConstParam(name), &arg) => self.bind(name, arg, params, bound),
            (Arg::Const(a), Arg::Const(b)) => a == b,
            _ => true,
        })
    }

    fn bind(&self, name: Sym, arg: Arg, params: &[Sym], bound: &mut [Arg]) -> bool {
        let at = params.iter().position(|&it| it == name);
        match at.and_then(|it| bound.get_mut(it)) {
            Some(slot @ Arg::Unknown) => *slot = arg,
            Some(&mut Arg::Ty(known)) => {
                return matches!(arg, Arg::Ty(ty) if self.unify(known, ty, &[], &mut []));
            }
            _ => {}
        }
        true
    }

    fn unify(&self, pattern: Ty, ty: Ty, params: &[Sym], bound: &mut [Arg]) -> bool {
        use TyKind::*;
        let mut all = |a: &[Ty], b: &[Ty]| {
            a.len() == b.len() && (a.iter().zip(b)).all(|(&a, &b)| self.unify(a, b, params, bound))
        };
        match (self.kind(pattern), self.kind(ty)) {
            (Param(name), _) => self.bind(*name, Arg::Ty(ty), params, bound),
            _ if pattern == ty || self.is_unknown(pattern) || self.is_unknown(ty) => true,
            (Ref(a, x), Ref(b, y)) | (Ptr(a, x), Ptr(b, y)) => a == b && all(&[*x], &[*y]),
            (Array(x, a), Array(y, b)) => {
                a.zip(*b).is_none_or(|it| it.0 == it.1) && all(&[*x], &[*y])
            }
            (Slice(x), Slice(y)) => all(&[*x], &[*y]),
            (Tuple(a), Tuple(b)) => all(a, b),
            (FnPtr(a, x), FnPtr(b, y)) => all(a, b) && all(&[*x], &[*y]),
            (Adt(a, x), Adt(b, y)) | (FnDef(a, x), FnDef(b, y)) => {
                a == b && self.unify_args(x, y, params, bound)
            }
            _ => false,
        }
    }

    /// The impl's version of a trait's item. `args` are those of the trait's item.
    pub fn item_of(
        &mut self,
        imp: &Impl,
        env: Instance,
        item: Def,
        args: &[Arg],
    ) -> Option<Instance> {
        let method = *self.methods.get(&(imp.def, item))?;
        Some((method, self.rebase(imp, env, args)))
    }

    /// From the arguments of a trait's item to those of the impl's.
    fn rebase(&mut self, imp: &Impl, env: Instance, args: &[Arg]) -> Args {
        let own = args.get(imp.trait_args.len()..).unwrap_or_default();
        let args: Vec<Arg> = self.args(env.1).iter().chain(own).copied().collect();
        self.list(&args)
    }

    /// Every method of the impl, with nothing known about the arguments of their own.
    pub fn methods_of(&mut self, env: Instance) -> Vec<Instance> {
        let items = self.items.get(&env.0).cloned().unwrap_or_default();
        let world = self.world;
        let instance = |item: Def| {
            let mut args = self.args(env.1).to_vec();
            args.resize(self.params(item).len(), Arg::Unknown);
            (item, self.list(&args))
        };
        let is_method = |it: &Def| world.def(*it).kind == DefKind::Method;
        items.into_iter().filter(is_method).map(instance).collect()
    }
}

fn lends(path: &str) -> bool {
    super::unseen::borrows(path)
        || super::unseen::counts_references(path)
        || crate::may_call::never_drops(path)
}

/// The types that a type names.
pub(crate) fn parts(kind: &TyKind) -> Vec<Ty> {
    match kind {
        TyKind::Ref(_, it) | TyKind::Ptr(_, it) | TyKind::Array(it, _) | TyKind::Slice(it) => {
            vec![*it]
        }
        TyKind::Tuple(items) | TyKind::Closure(_, items, _) => items.to_vec(),
        TyKind::Adt(_, args) | TyKind::FnDef(_, args) | TyKind::Alias(_, args) => tys_in(args),
        _ => Vec::new(),
    }
}

pub(crate) fn tys_in(args: &[Arg]) -> Vec<Ty> {
    let ty = |it: &Arg| match it {
        Arg::Ty(ty) => Some(*ty),
        _ => None,
    };
    args.iter().filter_map(ty).collect()
}
