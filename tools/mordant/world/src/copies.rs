//! How much code the compiler repeats for the instances of generic functions.

use crate::calls::{Instance, parts, tys_in};
use crate::ir::*;
use crate::{FastMap, Patterns, World};

/// In statements of MIR. A call, a drop and a branch count as one, a jump does not.
pub(crate) type Size = u64;

pub(crate) struct Copies<'a> {
    world: &'a World,
    /// The size of each block of each generic body.
    blocks: FastMap<Def, Vec<u32>>,
}

/// Without what a release build leaves out.
pub(crate) fn size(world: &World, debug_only: &Patterns, data: &BlockData) -> u32 {
    let is_debug = |it: &str| it.starts_with("debug_assert") || debug_only.matches(it);
    let is_debug_call = match &data.term {
        Term::Call { callee, .. } => callee
            .named()
            .is_some_and(|it| debug_only.matches(world.path(it))),
        _ => false,
    };
    let is_in_call =
        |it: Span| it.file == data.span.file && data.span.lo <= it.lo && it.hi <= data.span.hi;
    let is_kept = |span| !(is_debug_call && is_in_call(span) || world.macros(span).any(is_debug));
    let is_code = |it: &&Stmt| !matches!(it.kind, StmtKind::StorageDead(_)) && is_kept(it.span);
    let ends = !matches!(data.term, Term::Goto(..) | Term::Unreachable) && is_kept(data.span);
    data.stmts.iter().filter(is_code).count() as u32 + u32::from(ends)
}

pub(crate) fn in_loops(body: &Body) -> Vec<bool> {
    let edges: Vec<Vec<Block>> = body.blocks.iter().map(|it| it.term.successors()).collect();
    let mut in_loop = vec![false; edges.len()];
    for block in crate::flow::cycles(&edges).into_iter().flatten() {
        in_loop[block as usize] = true;
    }
    in_loop
}

pub(crate) fn params(world: &World, def: Def) -> &[Sym] {
    world.generics(def).map_or(&[], |it| &it.params)
}

impl<'a> Copies<'a> {
    pub fn new(world: &'a World, debug_only: &Patterns) -> Self {
        let blocks = world.each_body(|func, body| {
            let kind = world.def(func.def).kind;
            let is_code = matches!(kind, DefKind::Fn | DefKind::Method | DefKind::Closure);
            let is_generic = is_code
                && !params(world, func.def).is_empty()
                && !debug_only.matches(world.path(func.def));
            let sizes = body.blocks.iter().map(|it| size(world, debug_only, it));
            is_generic.then(|| (func.def, sizes.collect()))
        });
        Copies {
            world,
            blocks: blocks.into_iter().flatten().collect(),
        }
    }

    pub fn is_generic_body(&self, def: Def) -> bool {
        self.blocks.contains_key(&def)
    }

    /// Whether the type, or one that it names, is `wanted`.
    pub fn mentions(&self, ty: Ty, wanted: &impl Fn(Ty, &TyKind) -> bool) -> bool {
        let kind = self.world.calls().ty(self.world, ty);
        let around = match kind {
            TyKind::Closure(.., args) => tys_in(args),
            _ => Vec::new(),
        };
        wanted(ty, kind) || (parts(kind).iter().chain(&around)).any(|&it| self.mentions(it, wanted))
    }

    /// The instances whose arguments are all known.
    pub fn instances(&self, def: Def) -> Vec<Instance> {
        let calls = self.world.calls();
        let is_open = |_, kind: &TyKind| matches!(kind, TyKind::Param(_) | TyKind::Alias(..));
        let is_known = |arg: &Arg| match *arg {
            Arg::Ty(ty) => !self.mentions(ty, &is_open),
            arg => matches!(arg, Arg::Const(_)),
        };
        let is_whole = |it: &Instance| {
            let args = calls.args(*it);
            !args.is_empty() && args.iter().all(is_known)
        };
        calls
            .instances(def)
            .iter()
            .copied()
            .filter(is_whole)
            .collect()
    }

    /// The instances that differ in nothing but the arguments that `is_erased` accepts.
    pub fn alike(&self, def: Def, is_erased: impl Fn(usize) -> bool) -> Vec<Vec<Instance>> {
        let mut groups: FastMap<Vec<Arg>, Vec<Instance>> = FastMap::default();
        for instance in self.instances(def) {
            let args = self.world.calls().args(instance).iter().enumerate();
            let kept = args.filter(|it| !is_erased(it.0)).map(|it| *it.1);
            groups.entry(kept.collect()).or_default().push(instance);
        }
        groups.into_values().filter(|it| it.len() > 1).collect()
    }

    /// What one body in place of these instances of `def` saves, in the blocks that `counts` accepts.
    pub fn repeated(&self, def: Def, alike: &[Instance], counts: impl Fn(Block) -> bool) -> Size {
        let blocks = (0..).zip(self.blocks.get(&def).into_iter().flatten());
        let repeated = blocks.filter(|it| counts(it.0)).map(|(block, &size)| {
            let is_live = |it: &&Instance| self.world.calls().is_live(**it, block);
            let copies = alike.iter().filter(is_live).count() as Size;
            copies.saturating_sub(1) * Size::from(size)
        });
        repeated.sum()
    }
}
