//! The expression that a temporary was computed by, to tell that two values are the same.

use crate::World;
use crate::flow::{Origin, Origins};
use crate::ir::*;

#[derive(Clone, PartialEq, Eq, Hash, Debug)]
pub enum Expr {
    Const(Box<Const>),
    Read(Place),
    Address(Place),
    /// A reference to a temporary.
    Borrowed(Box<Expr>),
    Discriminant(Place),
    Call(Def, Box<[Arg]>, Vec<Expr>),
    Unary(UnOp, Box<Expr>),
    Binary(BinOp, Box<[Expr; 2]>),
    Cast(Box<Expr>, Ty),
    Build(Option<(Def, u32)>, Vec<Expr>),
    /// The value of a local that equals no other.
    Unknown(Local),
}

impl Expr {
    /// Visits the expression and what it is made of.
    fn walk<'a>(&'a self, visit: &mut impl FnMut(&'a Expr)) {
        visit(self);
        match self {
            Expr::Borrowed(it) | Expr::Unary(_, it) | Expr::Cast(it, _) => it.walk(visit),
            Expr::Binary(_, items) => items.iter().for_each(|it| it.walk(visit)),
            Expr::Call(_, _, items) | Expr::Build(_, items) => {
                items.iter().for_each(|it| it.walk(visit));
            }
            _ => {}
        }
    }

    pub fn any(&self, test: impl Fn(&Expr) -> bool) -> bool {
        let mut found = false;
        self.walk(&mut |it| found |= test(it));
        found
    }

    pub fn place(&self) -> Option<&Place> {
        match self {
            Expr::Read(it) | Expr::Address(it) | Expr::Discriminant(it) => Some(it),
            _ => None,
        }
    }

    pub fn places(&self) -> Vec<&Place> {
        let mut found = Vec::new();
        self.walk(&mut |it| found.extend(it.place()));
        found
    }

    /// Made of constants, and of calls that are given nothing else.
    pub fn is_fixed(&self) -> bool {
        !self.any(|it| it.place().is_some() || matches!(it, Expr::Unknown(_)))
    }

    pub fn peel_casts(&self) -> &Expr {
        match self {
            Expr::Cast(it, _) | Expr::Borrowed(it) => it.peel_casts(),
            it => it,
        }
    }
}

/// A branch on a `bool`, without the `!` around the condition.
pub struct Branch {
    pub block: Block,
    pub span: Span,
    pub on: Expr,
    /// Where `false` and `true` lead.
    pub to: [Block; 2],
}

pub struct Exprs<'a> {
    pub body: &'a Body,
    pub origins: Origins<'a>,
}

impl<'a> Exprs<'a> {
    pub fn new(world: &'a World, body: &'a Body) -> Self {
        let origins = Origins::new(world, body);
        Exprs { body, origins }
    }

    /// A variable stays a variable.
    pub fn of(&self, operand: &Operand) -> Expr {
        self.operand(operand, 0, false)
    }

    /// With the variables that are assigned once replaced by their values.
    pub fn deep(&self, operand: &Operand) -> Expr {
        self.operand(operand, 0, true)
    }

    fn operand(&self, operand: &Operand, depth: u32, deep: bool) -> Expr {
        match operand {
            Operand::Const(it) => Expr::Const(it.clone()),
            Operand::Copy(place) | Operand::Move(place) => self.read(place, depth, deep),
        }
    }

    fn is_open(&self, local: Local, deep: bool) -> bool {
        !self.body.is_arg(local) && (deep || self.body.locals[local as usize].name.is_none())
    }

    fn read(&self, place: &Place, depth: u32, deep: bool) -> Expr {
        if !self.is_open(place.local, deep) || place.is_indirect() {
            return Expr::Read(self.origins.resolve(place));
        }
        if depth > 12 {
            return Expr::Unknown(place.local);
        }
        let of = |it: &Operand| self.operand(it, depth + 1, deep);
        match (self.origins.of(place.local), &*place.proj) {
            (Origin::Value(_, Rvalue::Binary(op, a, b)), [] | [Proj::Field(0, _)]) => {
                let op = match op {
                    BinOp::CheckedAdd => BinOp::Add,
                    BinOp::CheckedSub => BinOp::Sub,
                    BinOp::CheckedMul => BinOp::Mul,
                    op => *op,
                };
                Expr::Binary(op, Box::new([of(a), of(b)]))
            }
            (Origin::Value(_, Rvalue::Use(Operand::Copy(from) | Operand::Move(from))), proj) => {
                self.read(&from.project(proj), depth + 1, deep)
            }
            (Origin::Value(_, value), []) => {
                (self.rvalue(value, depth, deep)).unwrap_or(Expr::Unknown(place.local))
            }
            (Origin::Call(..), []) if self.origins.sees_through(place.local) => {
                Expr::Address(self.origins.resolve(&place.project(&[Proj::Deref])))
            }
            (Origin::Call(_, callee @ Callee::Fn { def, args, .. }, items), proj) => {
                let to = callee.resolved().unwrap_or(*def);
                let call = Expr::Call(to, args.clone(), items.iter().map(of).collect());
                match proj {
                    [] => call,
                    _ if call.is_fixed() => call,
                    _ => Expr::Read(place.clone()),
                }
            }
            (Origin::Many, []) if self.body.locals[place.local as usize].name.is_none() => {
                Expr::Unknown(place.local)
            }
            _ => Expr::Read(place.clone()),
        }
    }

    pub fn branches(&self, world: &World) -> Vec<Branch> {
        let branch = |(block, data): (Block, &BlockData)| {
            let Term::Switch {
                on,
                arms,
                otherwise,
            } = &data.term
            else {
                return None;
            };
            let (&[(0, no)], TyKind::Bool) = (&**arms, world.ty(world.operand_ty(self.body, on)))
            else {
                return None;
            };
            let (mut on, mut to) = (self.of(on), [no, *otherwise]);
            while let Expr::Unary(UnOp::Not, inner) = on {
                (on, to) = (*inner, [to[1], to[0]]);
            }
            Some(Branch {
                block,
                span: data.span,
                on,
                to,
            })
        };
        self.body.each_block().filter_map(branch).collect()
    }

    fn rvalue(&self, value: &Rvalue, depth: u32, deep: bool) -> Option<Expr> {
        let of = |it: &Operand| self.operand(it, depth + 1, deep);
        Some(match value {
            Rvalue::Use(it) => of(it),
            Rvalue::Unary(op, it) => Expr::Unary(*op, Box::new(of(it))),
            Rvalue::Cast(_, it, to) => Expr::Cast(Box::new(of(it)), *to),
            Rvalue::Discriminant(it) => Expr::Discriminant(self.origins.copied_from(it)),
            Rvalue::Ref(_, it) | Rvalue::RawPtr(_, it) => self.address(it, depth, deep),
            Rvalue::Aggregate(kind, items) => {
                let kind = match *kind {
                    Aggregate::Adt { def, variant, .. } => Some((def, variant)),
                    Aggregate::Closure(def) => Some((def, 0)),
                    _ => None,
                };
                Expr::Build(kind, items.iter().map(of).collect())
            }
            _ => return None,
        })
    }

    fn address(&self, place: &Place, depth: u32, deep: bool) -> Expr {
        let place = self.origins.resolve(place);
        match *place.proj {
            [] if self.is_open(place.local, deep) => {
                Expr::Borrowed(Box::new(self.read(&place, depth + 1, deep)))
            }
            [Proj::Deref] => self.read(&Place::local(place.local), depth + 1, deep),
            _ => Expr::Address(place),
        }
    }
}
