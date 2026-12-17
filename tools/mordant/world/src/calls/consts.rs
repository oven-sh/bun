//! The branches that the arguments of an instance decide.

use super::build::Builder;
use super::sites::Sites;
use super::types::Instance;
use crate::FastMap;
use crate::ir::*;

#[derive(Clone, Copy)]
enum Scalar {
    Bool(bool),
    Bits(u128),
}

impl Scalar {
    fn bits(self) -> u128 {
        match self {
            Scalar::Bool(it) => it.into(),
            Scalar::Bits(it) => it,
        }
    }
}

type Known = FastMap<Local, Scalar>;

impl Builder<'_> {
    /// The blocks that can run in the instance. Empty if that is all of them.
    pub(super) fn live_blocks(&mut self, sites: &Sites, env: Instance) -> Vec<bool> {
        let mut taken = FastMap::default();
        for (block, data) in &sites.decided {
            let to = self.run_block(data, env, &mut Known::default(), 0);
            taken.extend(to.map(|it| (*block, it)));
        }
        if taken.is_empty() {
            return Vec::new();
        }
        let (mut live, mut queue) = (vec![false; sites.successors.len()], vec![0]);
        while let Some(block) = queue.pop() {
            if !std::mem::replace(&mut live[block as usize], true) {
                match taken.get(&block) {
                    Some(&to) => queue.push(to),
                    None => queue.extend(&sites.successors[block as usize]),
                }
            }
        }
        live
    }

    /// The block that follows, if the constants decide it.
    fn run_block(
        &mut self,
        data: &BlockData,
        env: Instance,
        known: &mut Known,
        depth: u8,
    ) -> Option<Block> {
        for stmt in &data.stmts {
            match &stmt.kind {
                StmtKind::Assign(to, value) if !to.is_indirect() => {
                    match (to.as_local(), self.rvalue(value, env, known, depth)) {
                        (Some(local), Some(bits)) => known.insert(local, bits),
                        _ => known.remove(&to.local),
                    };
                }
                StmtKind::StorageDead(_) => {}
                _ => known.clear(),
            }
        }
        match &data.term {
            Term::Goto(to, _) => Some(*to),
            Term::Switch {
                on,
                arms,
                otherwise,
            } => {
                let bits = self.operand(on, env, known, depth)?.bits();
                Some(
                    arms.iter()
                        .find(|it| it.0 == bits)
                        .map_or(*otherwise, |it| it.1),
                )
            }
            _ => None,
        }
    }

    fn rvalue(
        &mut self,
        value: &Rvalue,
        env: Instance,
        known: &Known,
        depth: u8,
    ) -> Option<Scalar> {
        use Scalar::{Bits, Bool};
        let mut scalar = |it| self.operand(it, env, known, depth);
        match value {
            Rvalue::Use(it) => scalar(it),
            Rvalue::Binary(op, left, right) => match (op, scalar(left)?, scalar(right)?) {
                (BinOp::Eq, left, right) => Some(Bool(left.bits() == right.bits())),
                (BinOp::Ne, left, right) => Some(Bool(left.bits() != right.bits())),
                (BinOp::BitAnd, Bool(left), Bool(right)) => Some(Bool(left & right)),
                (BinOp::BitOr, Bool(left), Bool(right)) => Some(Bool(left | right)),
                (BinOp::BitAnd, left, right) => Some(Bits(left.bits() & right.bits())),
                (BinOp::BitOr, left, right) => Some(Bits(left.bits() | right.bits())),
                _ => None,
            },
            Rvalue::Unary(UnOp::Not, it) => match scalar(it)? {
                Bool(it) => Some(Bool(!it)),
                Bits(_) => None,
            },
            _ => None,
        }
    }

    fn operand(&mut self, it: &Operand, env: Instance, known: &Known, depth: u8) -> Option<Scalar> {
        let Operand::Const(constant) = it else {
            return known.get(&it.as_local()?).copied();
        };
        let bits = match (&constant.value, constant.item) {
            (&Value::Int(bits), _) => bits,
            (&Value::Param(name), _) => match self.types.lookup(name, env) {
                Arg::Const(bits) => bits,
                _ => return None,
            },
            (Value::Unknown, Some(item)) if depth < 4 => {
                let args = self.types.fill_args(&constant.args, env);
                let is_open = crate::first_ty(&args).is_some_and(|it| self.types.is_unknown(it));
                match self.resolve(item, &args)[..] {
                    [item] if !is_open => self.value_of(item, depth + 1)?,
                    _ => return None,
                }
            }
            _ => return None,
        };
        match self.world.ty(constant.ty) {
            TyKind::Bool => Some(Scalar::Bool(bits != 0)),
            TyKind::Int(..) | TyKind::Char => Some(Scalar::Bits(bits)),
            _ => None,
        }
    }

    fn value_of(&mut self, item: Instance, depth: u8) -> Option<u128> {
        if let Some(&known) = self.values.get(&item) {
            return known;
        }
        let value = self.world.body(item.0).and_then(|body| {
            let (mut known, mut at) = (Known::default(), 0);
            for _ in 0..16 {
                match self.run_block(body.block(at), item, &mut known, depth) {
                    Some(to) => at = to,
                    None if matches!(body.block(at).term, Term::Return) => break,
                    None => return None,
                }
            }
            known.get(&RETURN).map(|it| it.bits())
        });
        self.values.insert(item, value);
        value
    }
}
