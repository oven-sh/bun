//! A number for each piece of memory that a body names.

use crate::flow::Origins;
use crate::ir::*;
use crate::states::domain::{Domain, Node, Shapes};
use crate::{FastMap, FastSet};

pub type Path = u32;

#[derive(Clone, Copy, PartialEq, Eq, Hash)]
enum Step {
    Root(Local),
    Proj(Proj),
    Field(u32),
}

pub struct Info {
    pub parent: Option<Path>,
    step: Step,
    pub root: Local,
    /// Without the cells around it.
    pub ty: Ty,
    pub domain: Domain,
    /// The group that its fields are.
    pub node: Option<Node>,
    /// The object that it is a field of, and which.
    pub slot: Option<(Path, u32)>,
    /// Can change behind a shared reference.
    pub in_cell: bool,
    pub is_indirect: bool,
    /// Goes through an index, which a loop changes.
    pub is_indexed: bool,
    /// Is in an item of an array or a slice, which another index can name too.
    pub is_item: bool,
}

pub struct Paths<'a> {
    shapes: &'a Shapes<'a>,
    body: &'a Body,
    pub origins: Origins<'a>,
    infos: Vec<Info>,
    children: FastMap<(Option<Path>, Step), Path>,
    known: FastMap<Place, Path>,
    /// The locals that a raw pointer is made to.
    exposed: FastSet<Local>,
}

impl std::ops::Index<Path> for Paths<'_> {
    type Output = Info;
    fn index(&self, path: Path) -> &Info {
        &self.infos[path as usize]
    }
}

impl<'a> Paths<'a> {
    pub fn new(shapes: &'a Shapes<'a>, body: &'a Body) -> Self {
        let exposed = |it: &Stmt| match &it.kind {
            StmtKind::Assign(_, Rvalue::RawPtr(Mutability::Mut, place)) => {
                (!place.is_indirect()).then_some(place.local)
            }
            _ => None,
        };
        let stmts = body.blocks.iter().flat_map(|it| &it.stmts);
        Paths {
            exposed: stmts.filter_map(exposed).collect(),
            shapes,
            body,
            origins: Origins::new(shapes.world, body),
            infos: Vec::new(),
            children: FastMap::default(),
            known: FastMap::default(),
        }
    }

    pub fn len(&self) -> usize {
        self.infos.len()
    }

    pub fn of(&mut self, place: &Place) -> Path {
        if let Some(&path) = self.known.get(place) {
            return path;
        }
        let (world, resolved) = (self.shapes.world, self.origins.resolve(place));
        let mut ty = self.body.locals[resolved.local as usize].ty;
        let mut path = self.child(None, Step::Root(resolved.local), ty);
        for &proj in &resolved.proj {
            let (from, to) = (ty, world.project(ty, proj));
            ty = to;
            let is_same = |a, b| world.as_adt(a).map(|it| it.0) == world.as_adt(b).map(|it| it.0);
            path = match proj {
                Proj::Deref | Proj::Field(..) if self.shapes.is_cell(from) => path,
                Proj::Cast(_) if is_same(self[path].ty, to) || self.shapes.is_cell(to) => path,
                Proj::Cast(_) if matches!(world.ty(to), TyKind::Param(_) | TyKind::Alias(..)) => {
                    ty = from;
                    path
                }
                Proj::Field(index, _) => self.child(Some(path), Step::Field(index), to),
                proj => self.child(Some(path), Step::Proj(proj), to),
            };
        }
        self.known.insert(place.clone(), path);
        path
    }

    pub fn field(&mut self, of: Path, index: u32, ty: Ty) -> Path {
        self.child(Some(of), Step::Field(index), ty)
    }

    pub fn variant(&mut self, of: Path, variant: u32) -> Path {
        let ty = self[of].ty;
        self.child(Some(of), Step::Proj(Proj::Downcast(variant)), ty)
    }

    /// What is to `to` as `path` is to `from`.
    pub fn rebase(&mut self, path: Path, from: Path, to: Path) -> Path {
        match self[path].parent {
            Some(parent) if path != from => {
                let (step, ty) = (self[path].step, self[path].ty);
                let parent = self.rebase(parent, from, to);
                self.child(Some(parent), step, ty)
            }
            _ => to,
        }
    }

    pub fn is_within(&self, mut path: Path, outer: Path) -> bool {
        while path > outer {
            match self[path].parent {
                Some(parent) => path = parent,
                None => return false,
            }
        }
        path == outer
    }

    pub fn is_deref(&self, path: Path) -> bool {
        self[path].step == Step::Proj(Proj::Deref)
    }

    /// Whether `path` is only reached from `outer` through a pointer that does not own it.
    pub fn is_shared_below(&self, mut path: Path, outer: Path) -> bool {
        let world = self.shapes.world;
        while let Some(parent) = self[path].parent.filter(|_| path != outer) {
            let ty = self[parent].ty;
            let owns = matches!(world.ty(ty), TyKind::Ref(..))
                || world.adt_path(ty) == "alloc::boxed::Box";
            if self.is_deref(path) && !owns {
                return true;
            }
            path = parent;
        }
        false
    }

    fn child(&mut self, parent: Option<Path>, step: Step, raw: Ty) -> Path {
        if let Some(&path) = self.children.get(&(parent, step)) {
            return path;
        }
        let (shapes, ty) = (self.shapes, self.shapes.peel_cells(raw));
        let above = parent.map(|it| &self[it]);
        let slot = match (step, above.and_then(|it| it.node)) {
            (Step::Field(index), Some(node)) => shapes
                .node(node)
                .and_then(|it| Some((index, *it.get(index as usize)?))),
            _ => None,
        };
        let adt = shapes.world.as_adt(ty).map(|it| it.0);
        let node = adt.and_then(|def| match step {
            Step::Proj(Proj::Downcast(variant)) => Some(Node::Fields(def, variant)),
            _ if shapes.world.def(def).kind == DefKind::Struct => Some(Node::Fields(def, 0)),
            _ => None,
        });
        let info = Info {
            parent,
            step,
            root: match step {
                Step::Root(local) => local,
                _ => above.map_or(0, |it| it.root),
            },
            ty,
            domain: slot.map_or(shapes.domain(ty), |it| it.1.domain),
            node: node.filter(|&it| shapes.node(it).is_some()),
            slot: parent.zip(slot.map(|it| it.0)),
            in_cell: raw != ty
                || slot.is_some_and(|it| it.1.is_cell)
                || matches!(step, Step::Root(local) if self.exposed.contains(&local))
                || step == Step::Proj(Proj::Deref)
                    && above.is_some_and(|it| shapes.world.is_raw_pointer(it.ty))
                || above.is_some_and(|it| it.in_cell),
            is_indexed: matches!(step, Step::Proj(Proj::Index(_)))
                || above.is_some_and(|it| it.is_indexed),
            is_item: matches!(
                step,
                Step::Proj(Proj::Index(_) | Proj::ConstIndex { .. } | Proj::Subslice { .. })
            ) || above.is_some_and(|it| it.is_item),
            is_indirect: step == Step::Proj(Proj::Deref) || above.is_some_and(|it| it.is_indirect),
        };
        self.infos.push(info);
        let path = self.infos.len() as Path - 1;
        self.children.insert((parent, step), path);
        path
    }
}
