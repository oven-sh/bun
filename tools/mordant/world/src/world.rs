//! The units of one target, with one number for each string, item and type.

use std::collections::{BTreeMap, HashMap};
use std::hash::Hash;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, OnceLock};

use crate::calls::{Calls, Foreign};
use crate::codec::{Codec, Maps, Reader};
use crate::ir::*;
use crate::may_call::MayCall;
use crate::unit::facts_start;
use crate::{FastMap, FastSet, Location};

struct Loaded {
    /// Its place among the units that [`World::load`] was given.
    index: usize,
    header: Header,
    levels: Vec<LevelAt>,
    /// The spans of its own items, fields and bodies.
    compiled: FastMap<Sym, Vec<Span>>,
    bytes: Vec<u8>,
    maps: Maps,
    bodies_at: usize,
}

#[derive(Default)]
pub struct World {
    pub target: String,
    pub pointer_bits: u8,
    /// The directory that the names of files start from, if it is not the current one.
    pub root: std::path::PathBuf,
    /// To be set before the first use of [`World::calls`].
    pub foreign: Foreign,
    syms: Interned<String>,
    expns: Interned<Box<[Sym]>>,
    tys: Interned<TyKind>,
    ty_flags: Vec<TyFlags>,
    defs: Vec<DefInfo>,
    by_hash: FastMap<u128, Def>,
    by_path: FastMap<Sym, Vec<Def>>,
    adts: FastMap<Def, Adt>,
    pub impls: Vec<Impl>,
    funcs: Vec<(Func, usize)>,
    func_of: FastMap<Def, usize>,
    generics: FastMap<Def, Generics>,
    implementors: FastMap<Def, Vec<Def>>,
    exports: FastMap<Sym, Def>,
    members: FastSet<Sym>,
    syntax: FastMap<Sym, Arc<Syntax>>,
    /// With the file, if it is the only one that sees the import.
    chosen_items: Vec<(Sym, Option<Sym>)>,
    units: Vec<Loaded>,
    pub(crate) by_segment: OnceLock<Vec<(u64, Def)>>,
    calls: OnceLock<Calls>,
    may_call: OnceLock<MayCall>,
}

struct Interned<T> {
    items: Vec<T>,
    numbers: HashMap<T, u32>,
}

impl<T> Default for Interned<T> {
    fn default() -> Self {
        Interned {
            items: Vec::new(),
            numbers: HashMap::new(),
        }
    }
}

impl<T: Clone + Eq + Hash> Interned<T> {
    fn add(&mut self, item: T) -> u32 {
        let next = self.items.len() as u32;
        *self.numbers.entry(item).or_insert_with_key(|item| {
            self.items.push(item.clone());
            next
        })
    }
}

fn read<T: Codec>(bytes: &[u8], at: &mut usize, maps: &Maps) -> T {
    let mut reader = Reader::new(bytes, *at, maps);
    let item = T::read(&mut reader);
    *at = reader.at;
    item
}

/// `None` if the bytes are cut short or of another format.
pub fn header(bytes: &[u8]) -> Option<Header> {
    Some(read(bytes, &mut facts_start(bytes)?, &Maps::default()))
}

impl World {
    /// One world for each target, built when the iterator gets to it. What only tests do says
    /// nothing about the program, so test builds are left out. So are units without a [`header`].
    /// `has_outside_users` is given an index into `units`.
    pub fn load(
        units: Vec<Vec<u8>>,
        has_outside_users: impl Fn(usize) -> bool,
    ) -> impl Iterator<Item = World> {
        let mut targets: BTreeMap<String, Vec<(Header, Vec<u8>, usize)>> = BTreeMap::new();
        for (index, bytes) in units.into_iter().enumerate() {
            if let Some(header) = header(&bytes).filter(|it| !it.is_test) {
                let units = targets.entry(header.target.clone()).or_default();
                units.push((header, bytes, index));
            }
        }
        targets.into_iter().map(move |(target, mut units)| {
            units.sort_by(|a, b| (&a.0.section, &a.1).cmp(&(&b.0.section, &b.1)));
            let mut world = World {
                target,
                ..World::default()
            };
            world.syms.add(String::new());
            world.expns.add(Box::default());
            for (_, bytes, index) in units {
                world.add(bytes, index, has_outside_users(index));
            }
            for (def, info) in (0..).map(Def).zip(&world.defs) {
                world.by_path.entry(info.path).or_default().push(def);
            }
            world
        })
    }

    fn add(&mut self, bytes: Vec<u8>, index: usize, has_outside_users: bool) {
        let Some(mut at) = facts_start(&bytes) else {
            return;
        };
        let (mut maps, unit) = (Maps::default(), self.units.len());
        let (mut own, mut levels) = (FastSet::default(), Vec::new());
        let mut compiled: FastMap<Sym, Vec<Span>> = FastMap::default();
        let mut compiles = |span: Span| compiled.entry(span.file).or_default().push(span);
        let header: Header = read(&bytes, &mut at, &maps);
        self.pointer_bits = header.pointer_bits;
        self.members
            .insert(Sym(self.syms.add(header.krate.clone())));
        macro_rules! each {
            (|$item:ident: $t:ty| $body:expr) => {
                for _ in 0..read::<u32>(&bytes, &mut at, &maps) {
                    let $item: $t = read(&bytes, &mut at, &maps);
                    $body;
                }
            };
        }
        each!(|it: String| maps.syms.push(Sym(self.syms.add(it))));
        each!(|it: Box<[Sym]>| maps.expns.push(Expn(self.expns.add(it))));
        each!(|it: DefInfo| {
            let is_exported = has_outside_users && it.flags.has(DefFlags::PUBLIC);
            let flags = it.flags.with(DefFlags::EXPORTED, is_exported);
            let span = it.span;
            let def = self.add_def(DefInfo { flags, ..it });
            if span != Span::default() {
                own.insert(def);
                compiles(span);
            }
            maps.defs.push(def);
        });
        each!(|it: TyInfo| {
            let ty = self.tys.add(it.kind);
            if ty as usize == self.ty_flags.len() {
                self.ty_flags.push(it.flags);
            }
            maps.tys.push(Ty(ty));
        });
        each!(|it: Adt| if own.contains(&it.def) {
            let fields = it.variants.iter().flat_map(|it| &it.fields);
            fields.for_each(|it| compiles(it.span));
            self.adts.insert(it.def, it);
        } else {
            self.adts.entry(it.def).or_insert(it);
        });
        each!(|it: Impl| self.impls.push(it));
        each!(|it: Func| {
            let info = &self.defs[it.def.0 as usize];
            if let Some(symbol) = it.symbol.filter(|_| !info.flags.has(DefFlags::FOREIGN)) {
                self.exports.insert(symbol, it.def);
            }
            if let Some(item) = it.implements {
                self.implementors.entry(item).or_default().push(it.def);
            }
            compiles(it.span);
            self.func_of.insert(it.def, self.funcs.len());
            self.funcs.push((it, unit));
        });
        each!(|it: Generics| self.generics.insert(it.def, it));
        each!(|it: LevelAt| levels.push(it));
        each!(|it: Syntax| {
            let is_optional =
                it.is_optional || self.syntax(it.file).is_some_and(|it| it.is_optional);
            let chosen = it.chosen_items.iter();
            (self.chosen_items).extend(
                chosen.map(|&(path, is_exported)| (path, (!is_exported).then_some(it.file))),
            );
            (self.syntax).insert(it.file, Arc::new(Syntax { is_optional, ..it }))
        });
        self.units.push(Loaded {
            index,
            header,
            levels,
            compiled,
            bytes,
            maps,
            bodies_at: at,
        });
    }

    fn add_def(&mut self, info: DefInfo) -> Def {
        let next = Def(self.defs.len() as u32);
        let def = *self.by_hash.entry(info.hash).or_insert(next);
        if def == next {
            self.defs.push(info);
        } else if info.span != Span::default() {
            self.defs[def.0 as usize] = info;
        }
        def
    }

    /// Frees most of the world's memory.
    pub(crate) fn forget_bodies(&mut self) {
        for unit in &mut self.units {
            (unit.bytes, unit.maps) = Default::default();
        }
        (self.funcs, self.func_of, self.tys, self.adts) = Default::default();
        (self.calls, self.may_call) = Default::default();
        (self.generics, self.syntax) = Default::default();
    }

    pub fn str(&self, sym: Sym) -> &str {
        &self.syms.items[sym.0 as usize]
    }

    pub fn sym(&self, text: &str) -> Option<Sym> {
        self.syms.numbers.get(text).map(|&n| Sym(n))
    }

    pub fn def(&self, def: Def) -> &DefInfo {
        &self.defs[def.0 as usize]
    }

    pub fn defs(&self) -> impl Iterator<Item = Def> + use<> {
        (0..self.defs.len() as u32).map(Def)
    }

    pub fn path(&self, def: Def) -> &str {
        self.str(self.def(def).path)
    }

    pub fn name(&self, def: Def) -> &str {
        self.str(self.def(def).name)
    }

    /// The items at a path. A trait with parameters can be implemented more than once.
    pub fn find(&self, path: &str) -> &[Def] {
        let defs = self.sym(path).and_then(|path| self.by_path.get(&path));
        defs.map_or(&[], Vec::as_slice)
    }

    /// Whether the item is of a crate of the workspace.
    pub fn is_member(&self, def: Def) -> bool {
        self.members.contains(&self.def(def).krate)
    }

    pub fn ty(&self, ty: Ty) -> &TyKind {
        &self.tys.items[ty.0 as usize]
    }

    pub fn find_ty(&self, kind: &TyKind) -> Option<Ty> {
        self.tys.numbers.get(kind).map(|&n| Ty(n))
    }

    pub fn tys(&self) -> impl Iterator<Item = Ty> + use<> {
        (0..self.tys.items.len() as u32).map(Ty)
    }

    pub fn flags(&self, ty: Ty) -> TyFlags {
        self.ty_flags[ty.0 as usize]
    }

    /// Every type of the workspace, and the enums of other crates.
    pub fn adt(&self, def: Def) -> Option<&Adt> {
        self.adts.get(&def)
    }

    pub fn adts(&self) -> impl Iterator<Item = &Adt> {
        self.adts.values()
    }

    pub fn func(&self, def: Def) -> Option<&Func> {
        self.func_of.get(&def).map(|&n| &self.funcs[n].0)
    }

    pub fn funcs(&self) -> impl Iterator<Item = &Func> {
        self.funcs.iter().map(|it| &it.0)
    }

    pub fn generics(&self, def: Def) -> Option<&Generics> {
        self.generics.get(&def)
    }

    pub fn calls(&self) -> &Calls {
        self.calls.get_or_init(|| Calls::new(self))
    }

    pub fn may_call(&self) -> &MayCall {
        self.may_call.get_or_init(|| MayCall::new(self))
    }

    /// Decoded on each call.
    pub fn body(&self, def: Def) -> Option<Body> {
        let (func, unit) = &self.funcs[*self.func_of.get(&def)?];
        let unit = &self.units[*unit];
        let mut at = unit.bodies_at + func.body? as usize;
        Some(read(&unit.bytes, &mut at, &unit.maps))
    }

    /// The workspace's implementations of a trait's method.
    pub fn implementors(&self, item: Def) -> &[Def] {
        self.implementors.get(&item).map_or(&[], Vec::as_slice)
    }

    /// The workspace's definition of what an `extern` block declares.
    pub fn linked(&self, foreign: Def) -> Option<Def> {
        self.exports.get(&self.func(foreign)?.symbol?).copied()
    }

    /// The macros and desugarings that wrote the code, innermost first.
    pub fn macros(&self, span: Span) -> impl Iterator<Item = &str> {
        let names = &self.expns.items[span.expn.0 as usize];
        names.iter().map(|&it| self.str(it))
    }

    pub fn in_macro(&self, span: Span, names: &[&str]) -> bool {
        self.macros(span).any(|it| names.contains(&it))
    }

    /// Its names mean something in this world only.
    pub fn syntax(&self, file: Sym) -> Option<&Arc<Syntax>> {
        self.syntax.get(&file)
    }

    /// The names of the macros of which a feature or a profile can leave a part out.
    pub fn gated_macros(&self) -> FastSet<Sym> {
        let mut gated = FastSet::default();
        loop {
            let before = gated.len();
            for syntax in self.syntax.values() {
                for it in &syntax.macros {
                    let inside = |at: Span| at.is_within(it.body.lo, it.body.hi);
                    if (syntax.gated.iter()).any(|it| it.by == Gate::Setting && inside(it.at))
                        || (syntax.macro_calls.iter())
                            .any(|it| inside(it.at) && gated.contains(&it.name))
                    {
                        gated.insert(it.name);
                    }
                }
            }
            if gated.len() == before {
                return gated;
            }
        }
    }

    /// Whether a feature or a profile can replace the item.
    pub fn has_twin(&self, item: Def) -> bool {
        let DefInfo { span, name, .. } = *self.def(item);
        self.syntax(span.file).is_some_and(|syntax| {
            let times = |it: &Gated| it.declares.iter().filter(|&&it| it == name).count();
            let is_elsewhere =
                |it: &Gated| it.by == Gate::Setting && !it.at.contains(span.lo) && times(it) > 0;
            syntax.is_optional
                || syntax.set_around(span.lo).any(|it| match it.what {
                    GatedCode::Module => true,
                    GatedCode::Tokens if times(it) > 1 => true,
                    _ => syntax.gated.iter().any(is_elsewhere),
                })
        })
    }

    /// Whether a feature or a profile can make the code in the file mean another item.
    pub fn is_chosen(&self, path: &str, file: Sym) -> bool {
        self.chosen_items.iter().any(|&(item, only_in)| {
            let rest = path.strip_prefix(self.str(item));
            only_in.is_none_or(|it| it == file)
                && rest.is_some_and(|it| it.is_empty() || it.starts_with("::"))
        })
    }

    /// The text of the code, as it is on disk now.
    pub fn file(&self, file: Sym) -> Option<String> {
        std::fs::read_to_string(self.root.join(self.str(file))).ok()
    }

    pub fn source(&self, span: Span) -> Option<String> {
        let file = self.file(span.file)?;
        Some(file.get(span.lo as usize..span.hi as usize)?.to_string())
    }

    pub fn location(&self, span: Span) -> Location {
        Location {
            file: self.str(span.file).to_string(),
            lo: span.lo,
            hi: span.hi,
        }
    }

    /// Each unit that compiled the code at the location, with the level that it gives the lint.
    pub(crate) fn levels(&self, lint: &str, at: &Location) -> Vec<(usize, &Header, Level)> {
        let Some(file) = self.sym(&at.file) else {
            return Vec::new();
        };
        let covers = |it: &Span| it.file == file && it.lo <= at.lo && at.lo <= it.hi;
        let mut levels = Vec::new();
        for unit in &self.units {
            if unit.compiled.get(&file).into_iter().flatten().any(covers) {
                let innermost = (unit.levels.iter())
                    .filter(|it| covers(&it.span) && self.str(it.lint) == lint)
                    .min_by_key(|it| it.span.hi - it.span.lo);
                let of_crate = unit.header.levels.iter().find(|it| it.0 == lint);
                let level = (innermost.map(|it| it.level)).or(of_crate.map(|it| it.1));
                levels.push((unit.index, &unit.header, level.unwrap_or(Level::Warn)));
            }
        }
        levels
    }

    /// Runs `visit` on every body, on every core. The results are in the order of the bodies.
    pub fn each_body<T: Send>(&self, visit: impl Fn(&Func, &Body) -> T + Sync) -> Vec<T> {
        let visit = |(func, _): &(Func, usize)| Some(visit(func, &self.body(func.def)?));
        parallel(&self.funcs, visit).into_iter().flatten().collect()
    }
}

/// `items.iter().map(visit).collect()`, on every core.
pub fn parallel<I: Sync, T: Send>(items: &[I], visit: impl Fn(&I) -> T + Sync) -> Vec<T> {
    const MAX_CHUNK: usize = 64;
    const CHUNKS_PER_THREAD: usize = 4;
    let threads = std::thread::available_parallelism().map_or(1, usize::from);
    let size = (items.len() / (threads * CHUNKS_PER_THREAD)).clamp(1, MAX_CHUNK);
    let next = AtomicUsize::new(0);
    let work = || {
        let mut done = Vec::new();
        loop {
            let start = next.fetch_add(size, Ordering::Relaxed);
            if start >= items.len() {
                return done;
            }
            let chunk = &items[start..items.len().min(start + size)];
            done.push((start, chunk.iter().map(&visit).collect::<Vec<T>>()));
        }
    };
    let mut done: Vec<(usize, Vec<T>)> = std::thread::scope(|scope| {
        let handles: Vec<_> = (1..threads.min(items.len()))
            .map(|_| scope.spawn(work))
            .collect();
        let join = |handle: std::thread::ScopedJoinHandle<'_, _>| {
            handle
                .join()
                .unwrap_or_else(|panic| std::panic::resume_unwind(panic))
        };
        (work().into_iter().chain(handles.into_iter().flat_map(join))).collect()
    });
    done.sort_by_key(|it| it.0);
    done.into_iter().flat_map(|it| it.1).collect()
}
