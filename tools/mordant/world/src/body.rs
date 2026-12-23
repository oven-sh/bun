//! Accessors of the facts that need no [`World`](crate::World).

use crate::ir::*;

impl Term {
    pub fn decided_by(&self) -> Option<Decided> {
        match *self {
            Term::Goto(_, decided_by) => decided_by,
            _ => None,
        }
    }

    pub fn successors(&self) -> Vec<Block> {
        match self {
            Term::Goto(to, _) | Term::Drop { to, .. } | Term::Assert { to, .. } => vec![*to],
            Term::Switch {
                arms, otherwise, ..
            } => arms.iter().map(|it| it.1).chain([*otherwise]).collect(),
            Term::Call { to, .. } => to.iter().copied().collect(),
            Term::Opaque(to) => to.to_vec(),
            Term::Return | Term::Unreachable => Vec::new(),
        }
    }

    pub fn renumber(&mut self, new: impl Fn(Block) -> Block) {
        match self {
            Term::Goto(to, _) | Term::Drop { to, .. } | Term::Assert { to, .. } => *to = new(*to),
            Term::Switch {
                arms, otherwise, ..
            } => {
                arms.iter_mut().for_each(|it| it.1 = new(it.1));
                *otherwise = new(*otherwise);
            }
            Term::Call { to, .. } => *to = to.map(new),
            Term::Opaque(to) => to.iter_mut().for_each(|it| *it = new(*it)),
            Term::Return | Term::Unreachable => {}
        }
    }

    /// The operands that it reads.
    pub fn operands(&self) -> Vec<&Operand> {
        match self {
            Term::Switch { on: it, .. } | Term::Assert { cond: it, .. } => vec![it],
            Term::Call { callee, args, .. } => match callee {
                Callee::Fn { .. } => args.iter().collect(),
                Callee::Pointer(to) => args.iter().chain([to]).collect(),
            },
            _ => Vec::new(),
        }
    }
}

impl Callee {
    /// The function as the code names it.
    pub fn named(&self) -> Option<Def> {
        match self {
            Callee::Fn { def, .. } => Some(*def),
            Callee::Pointer(_) => None,
        }
    }

    /// The function that runs, if the types decide it.
    pub fn resolved(&self) -> Option<Def> {
        match self {
            Callee::Fn { resolved, .. } => *resolved,
            Callee::Pointer(_) => None,
        }
    }
}

impl Place {
    pub fn local(local: Local) -> Place {
        Place {
            local,
            proj: Box::default(),
        }
    }

    pub fn as_local(&self) -> Option<Local> {
        self.proj.is_empty().then_some(self.local)
    }

    pub fn project(&self, more: &[Proj]) -> Place {
        Place {
            local: self.local,
            proj: self.proj.iter().chain(more).copied().collect(),
        }
    }

    /// The place with only its first `len` projections.
    pub fn prefix(&self, len: usize) -> Place {
        Place {
            local: self.local,
            proj: self.proj[..len].into(),
        }
    }

    pub fn starts_with(&self, prefix: &Place) -> bool {
        self.local == prefix.local && self.proj.starts_with(&prefix.proj)
    }

    pub fn is_indirect(&self) -> bool {
        self.proj.contains(&Proj::Deref)
    }
}

impl Operand {
    pub fn place(&self) -> Option<&Place> {
        match self {
            Operand::Copy(place) | Operand::Move(place) => Some(place),
            Operand::Const(_) => None,
        }
    }

    pub fn as_local(&self) -> Option<Local> {
        self.place()?.as_local()
    }

    pub fn constant(&self) -> Option<&Const> {
        match self {
            Operand::Const(it) => Some(it),
            _ => None,
        }
    }

    pub fn bits(&self) -> Option<u128> {
        match self.constant()?.value {
            Value::Int(bits) => Some(bits),
            _ => None,
        }
    }
}

impl Value {
    pub fn peel_refs(&self) -> &Value {
        match self {
            Value::Ref(to) => to.peel_refs(),
            value => value,
        }
    }

    /// Visits the value and what it is made of.
    pub fn walk<'a>(&'a self, visit: &mut impl FnMut(&'a Value)) {
        visit(self);
        match self {
            Value::Adt(_, _, items) | Value::List(items) => {
                items.iter().for_each(|it| it.walk(visit));
            }
            Value::Ref(to) => to.walk(visit),
            _ => {}
        }
    }
}

impl Rvalue {
    /// The operands that it reads.
    pub fn operands(&self) -> Vec<&Operand> {
        match self {
            Rvalue::Use(it)
            | Rvalue::Repeat(it)
            | Rvalue::Cast(_, it, _)
            | Rvalue::Unary(_, it) => {
                vec![it]
            }
            Rvalue::Binary(_, left, right) => vec![left, right],
            Rvalue::Aggregate(_, items) => items.iter().collect(),
            _ => Vec::new(),
        }
    }

    /// The place that it borrows or inspects without reading all of it.
    pub fn place(&self) -> Option<&Place> {
        match self {
            Rvalue::Ref(_, it) | Rvalue::RawPtr(_, it) | Rvalue::Discriminant(it) => Some(it),
            _ => None,
        }
    }
}

impl StmtKind {
    pub fn operands(&self) -> Vec<&Operand> {
        match self {
            StmtKind::Assign(_, value) => value.operands(),
            StmtKind::CopyNonOverlapping(src, dst, count) => vec![src, dst, count],
            StmtKind::SetDiscriminant(..) | StmtKind::StorageDead(_) => Vec::new(),
        }
    }
}

impl Body {
    pub fn block(&self, block: Block) -> &BlockData {
        &self.blocks[block as usize]
    }

    pub fn each_block(&self) -> impl Iterator<Item = (Block, &BlockData)> + Clone {
        (0..).zip(&self.blocks)
    }

    /// Each call, with the block that it ends.
    pub fn calls(&self) -> impl Iterator<Item = (Block, &Callee, &[Operand], &Place)> {
        self.each_block().filter_map(|it| match &it.1.term {
            Term::Call {
                callee, args, dest, ..
            } => Some((it.0, callee, &args[..], dest)),
            _ => None,
        })
    }

    pub fn is_arg(&self, local: Local) -> bool {
        (1..=self.arg_count).contains(&local)
    }

    /// Every operand of the body and of its borrowed constants.
    pub fn operands(&self) -> Vec<&Operand> {
        let mut all = Vec::new();
        for block in &self.blocks {
            all.extend(block.stmts.iter().flat_map(|it| it.kind.operands()));
            all.extend(block.term.operands());
        }
        all.extend(self.promoted.iter().flat_map(Body::operands));
        all
    }
}
