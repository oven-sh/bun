//! Bodies without names, to find the ones that are copies of each other.

use std::collections::{BTreeMap, BTreeSet};
use std::hash::{DefaultHasher, Hash, Hasher};

use crate::ir::*;
use crate::{FastMap, FastSet, World};

fn hash(it: impl Hash) -> u64 {
    let mut hasher = DefaultHasher::new();
    it.hash(&mut hasher);
    hasher.finish()
}

/// What copies have in common, and the values in which they can differ.
#[derive(Default, PartialEq, Eq, PartialOrd, Ord)]
pub struct Outline {
    pub shape: u64,
    values: Vec<u64>,
    pub statements: usize,
}

impl Outline {
    fn append(&mut self, other: Outline) {
        self.shape = hash((self.shape, other.shape));
        self.values.extend(other.values);
        self.statements += other.statements;
    }

    /// The number of different pairs of values that stand at the same place.
    pub fn differences(&self, other: &Outline) -> usize {
        let pairs = self.values.iter().zip(&other.values);
        BTreeSet::from_iter(pairs.filter(|(a, b)| a != b)).len()
    }
}

struct Names<'a> {
    world: &'a World,
    /// The function that a closure or an inline constant is in, and its number there.
    nested: FastMap<Def, (Def, usize)>,
    /// The name, variants and fields of each type of the workspace.
    adts: FastMap<Def, u64>,
}

/// Reads the bodies in the function `root`.
struct Reader<'a> {
    names: &'a Names<'a>,
    root: Def,
    tys: FastMap<Ty, Option<u64>>,
    locals: FastMap<Local, usize>,
    crates: FastSet<Sym>,
    out: Outline,
}

impl<'a> Reader<'a> {
    fn new(names: &'a Names<'a>, root: Def) -> Self {
        Reader {
            names,
            root,
            tys: FastMap::default(),
            locals: FastMap::default(),
            crates: FastSet::default(),
            out: Outline::default(),
        }
    }

    fn def(&mut self, def: Def) -> u64 {
        let info = self.names.world.def(def);
        self.crates.insert(info.krate);
        match (self.names.nested.get(&def), self.names.adts.get(&def)) {
            (Some(&(root, number)), _) if root == self.root => hash((1, number)),
            (_, Some(&adt)) => adt,
            _ if def == self.root => 0,
            _ => hash(info.hash),
        }
    }

    fn param(&self, name: Sym) -> Option<u64> {
        let params = &self.names.world.generics(self.root)?.params;
        params.iter().position(|&it| it == name).map(hash)
    }

    fn args(&mut self, args: &[Arg]) -> Option<u64> {
        let args = args.iter().map(|&it| match it {
            Arg::Ty(ty) => self.ty(ty),
            Arg::Const(bits) => Some(hash(bits)),
            Arg::ConstParam(name) => self.param(name),
            Arg::Unknown => None,
        });
        args.collect::<Option<Vec<_>>>().map(hash)
    }

    fn tys(&mut self, tys: &[Ty]) -> Option<u64> {
        let tys = tys.iter().map(|&it| self.ty(it));
        tys.collect::<Option<Vec<_>>>().map(hash)
    }

    /// `None` if the records do not tell the type from others.
    fn ty(&mut self, ty: Ty) -> Option<u64> {
        if let Some(&known) = self.tys.get(&ty) {
            return known;
        }
        let kind = self.names.world.ty(ty);
        let inner = match kind {
            TyKind::Ref(m, to) | TyKind::Ptr(m, to) => self.ty(*to).map(|it| hash((m, it))),
            TyKind::Adt(def, args) | TyKind::FnDef(def, args) | TyKind::Alias(def, args) => {
                let def = self.def(*def);
                self.args(args).map(|it| hash((def, it)))
            }
            TyKind::Tuple(items) => self.tys(items),
            TyKind::Array(item, len) => len.zip(self.ty(*item)).map(hash),
            TyKind::Slice(item) => self.ty(*item),
            TyKind::FnPtr(inputs, output) => self.tys(inputs).zip(self.ty(*output)).map(hash),
            TyKind::Closure(def, ..) => Some(self.def(*def)),
            TyKind::Param(name) => self.param(*name),
            TyKind::Other => None,
            _ => Some(hash(kind)),
        };
        let known = inner.map(|it| hash((std::mem::discriminant(kind), it)));
        self.tys.insert(ty, known);
        known
    }

    fn shape(&mut self, it: impl Hash) {
        self.out.shape = hash((self.out.shape, it));
    }

    /// What is not known differs from what any other place has.
    fn value(&mut self, it: Option<u64>) {
        let root = self.names.world.def(self.root).hash;
        let own = || hash((root, self.out.shape, self.out.values.len()));
        let value = it.unwrap_or_else(own);
        self.out.values.push(value);
    }

    fn shape_ty(&mut self, ty: Ty) {
        let known = self.ty(ty);
        self.shape(known);
        if known.is_none() {
            self.value(None);
        }
    }

    fn local(&mut self, local: Local) {
        let next = self.locals.len();
        let number = *self.locals.entry(local).or_insert(next);
        self.shape(number);
    }

    fn place(&mut self, place: &Place) {
        self.local(place.local);
        for proj in &place.proj {
            self.shape(std::mem::discriminant(proj));
            match *proj {
                Proj::Field(index, ty) => {
                    self.value(Some(index.into()));
                    self.shape_ty(ty);
                }
                Proj::Downcast(variant) => self.value(Some(variant.into())),
                Proj::Index(by) => self.local(by),
                Proj::Cast(ty) => self.shape_ty(ty),
                _ => self.shape(proj),
            }
        }
    }

    fn constant(&mut self, value: &Value) -> Option<u64> {
        let mut parts = Vec::new();
        value.walk(&mut |it| parts.push(it));
        let parts = parts.into_iter().map(|it| {
            let own = match it {
                Value::Unknown => None,
                Value::Bytes(start, len) => (start.len() as u64 == *len).then(|| hash(start)),
                Value::Adt(def, variant, _) => Some(hash((self.def(*def), variant))),
                Value::List(items) => Some(items.len() as u64),
                Value::Ref(_) => Some(0),
                Value::Fn(def) | Value::Static(def) => Some(self.def(*def)),
                Value::Param(name) => self.param(*name),
                Value::Int(_) | Value::Promoted(_) => Some(hash(it)),
            };
            Some((std::mem::discriminant(it), own?))
        });
        parts.collect::<Option<Vec<_>>>().map(hash)
    }

    fn operand(&mut self, operand: &Operand) {
        match operand {
            Operand::Copy(place) | Operand::Move(place) => self.place(place),
            Operand::Const(it) => {
                let world = self.names.world;
                let value = match (self.constant(&it.value), it.item) {
                    // Two names are two constants, whatever they hold today.
                    (Some(value), item) => Some(hash((value, item.map(|it| world.name(it))))),
                    (None, Some(item)) => Some(self.def(item)).zip(self.args(&it.args)).map(hash),
                    (None, None) => None,
                };
                // The type of a function says which function it is.
                if let TyKind::FnDef(..) = world.ty(it.ty) {
                    let function = self.ty(it.ty);
                    return self.value(function);
                }
                self.value(value);
                self.shape_ty(it.ty);
            }
        }
    }

    fn rvalue(&mut self, value: &Rvalue) {
        self.shape(std::mem::discriminant(value));
        match value {
            Rvalue::Ref(m, _) | Rvalue::RawPtr(m, _) => self.shape(m),
            Rvalue::ThreadLocal(def) | Rvalue::Aggregate(Aggregate::Closure(def), _) => {
                let def = self.def(*def);
                self.value(Some(def));
            }
            Rvalue::Cast(kind, _, to) => {
                self.shape(*kind as u8);
                self.shape_ty(*to);
            }
            Rvalue::Binary(op, ..) => self.shape(op),
            Rvalue::Unary(op, _) => self.shape(op),
            Rvalue::Aggregate(
                Aggregate::Adt {
                    def,
                    variant,
                    union_field,
                },
                _,
            ) => {
                let def = self.def(*def);
                self.shape((def, union_field));
                self.value(Some((*variant).into()));
            }
            Rvalue::Aggregate(kind, _) => self.shape(std::mem::discriminant(kind)),
            Rvalue::Use(_) | Rvalue::Repeat(_) | Rvalue::Discriminant(_) => {}
        }
        value.place().into_iter().for_each(|it| self.place(it));
        value.operands().into_iter().for_each(|it| self.operand(it));
    }

    fn bounds(&mut self) {
        let generics = self.names.world.generics(self.root);
        let bounds = generics.iter().flat_map(|it| &it.bounds);
        let bounds = BTreeSet::from_iter(bounds.map(|it| (self.def(it.0), self.args(&it.1))));
        self.value(Some(hash(bounds)));
    }

    fn body(&mut self, body: &Body) {
        self.locals.clear();
        for (local, it) in (0..=body.arg_count).zip(&body.locals) {
            self.local(local);
            self.shape_ty(it.ty);
        }
        for block in &body.blocks {
            for stmt in &block.stmts {
                match &stmt.kind {
                    StmtKind::StorageDead(_) => continue,
                    StmtKind::Assign(to, value) => {
                        if let Rvalue::Repeat(_) = value {
                            self.shape_ty(self.names.world.place_ty(body, to));
                        }
                        self.place(to);
                        self.rvalue(value);
                    }
                    StmtKind::SetDiscriminant(place, variant) => {
                        self.place(place);
                        self.value(Some((*variant).into()));
                    }
                    StmtKind::CopyNonOverlapping(a, b, c) => {
                        [a, b, c].into_iter().for_each(|it| self.operand(it));
                    }
                }
                self.shape(std::mem::discriminant(&stmt.kind));
                self.out.statements += 1;
            }
            match &block.term {
                Term::Switch { on, arms, .. } => {
                    self.operand(on);
                    arms.iter().for_each(|it| self.value(Some(hash(it.0))));
                }
                Term::Drop { place, .. } => self.place(place),
                Term::Assert { cond, expected, .. } => {
                    self.operand(cond);
                    self.shape(expected);
                }
                Term::Call {
                    callee, args, dest, ..
                } => {
                    match callee {
                        Callee::Fn {
                            def,
                            args,
                            resolved,
                        } => {
                            let def = self.def(resolved.unwrap_or(*def));
                            let callee = self.args(args).map(|it| hash((def, it)));
                            self.value(callee);
                        }
                        Callee::Pointer(to) => self.operand(to),
                    }
                    args.iter().for_each(|it| self.operand(it));
                    self.place(dest);
                    self.shape_ty(self.names.world.place_ty(body, dest));
                }
                Term::Opaque(_) => self.value(None),
                Term::Goto(_) | Term::Return | Term::Unreachable => {}
            }
            self.shape((std::mem::discriminant(&block.term), block.term.successors()));
            self.out.statements += 1;
        }
        body.promoted.iter().for_each(|it| self.body(it));
    }
}

fn names(world: &World) -> Names<'_> {
    let root = |mut def| {
        while let Some(parent) = world.func(def).and_then(|it| it.parent) {
            def = parent;
        }
        def
    };
    let nested = world.funcs().filter(|it| it.parent.is_some());
    let nested = BTreeSet::from_iter(nested.map(|it| (root(it.def), it.span, it.def)));
    let mut count = FastMap::<Def, usize>::default();
    let nested = nested.into_iter().map(|(root, _, def)| {
        let number = count.entry(root).or_default();
        *number += 1;
        (def, (root, *number))
    });
    let adts = || world.adts().filter(|it| world.is_member(it.def));
    let mut names = Names {
        world,
        nested: nested.collect(),
        adts: adts()
            .map(|it| (it.def, hash(world.name(it.def))))
            .collect(),
    };
    let with_fields = adts().map(|adt| {
        let mut reader = Reader::new(&names, adt.def);
        reader.shape((world.name(adt.def), adt.repr, adt.drop));
        for variant in &adt.variants {
            reader.shape((variant.name, variant.discr));
            for field in &variant.fields {
                reader.shape(field.name);
                reader.shape_ty(field.ty);
            }
        }
        let Outline { shape, values, .. } = reader.out;
        (adt.def, hash((shape, values)))
    });
    names.adts = with_fields.collect();
    names
}

/// The outline of each function with its closures, and the pairs of a crate and one whose items it names.
pub fn outlines(world: &World) -> (BTreeMap<Def, Outline>, FastSet<(Sym, Sym)>) {
    let names = names(world);
    let mut bodies = world.each_body(|func, body| {
        let (root, number) = *names.nested.get(&func.def).unwrap_or(&(func.def, 0));
        let mut reader = Reader::new(&names, root);
        reader.bounds();
        reader.body(body);
        (root, number, reader.out, reader.crates)
    });
    bodies.sort_by_key(|it| (it.0, it.1));
    let (mut roots, mut uses) = (BTreeMap::<Def, Outline>::new(), FastSet::default());
    for (root, _, outline, crates) in bodies {
        uses.extend(crates.into_iter().map(|it| (world.def(root).krate, it)));
        roots.entry(root).or_default().append(outline);
    }
    (roots, uses)
}
