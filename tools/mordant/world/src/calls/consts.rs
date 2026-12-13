//! The branches that the arguments of an instance decide.

use super::build::Builder;
use super::sites::Sites;
use super::types::Instance;
use crate::FastMap;
use crate::ir::*;

type Known = FastMap<Local, u128>;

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
            if let StmtKind::Assign(to, value) = &stmt.kind {
                match (to.as_local(), self.rvalue(value, env, known, depth)) {
                    (Some(local), Some(bits)) => known.insert(local, bits),
                    _ => known.remove(&to.local),
                };
            }
        }
        match &data.term {
            Term::Goto(to) => Some(*to),
            Term::Switch {
                on,
                arms,
                otherwise,
            } => {
                let bits = self.operand(on, env, known, depth)?;
                Some(
                    arms.iter()
                        .find(|it| it.0 == bits)
                        .map_or(*otherwise, |it| it.1),
                )
            }
            _ => None,
        }
    }

    fn rvalue(&mut self, value: &Rvalue, env: Instance, known: &Known, depth: u8) -> Option<u128> {
        let world = self.world;
        let mut bits = |it| self.operand(it, env, known, depth);
        match value {
            Rvalue::Use(it) => bits(it),
            Rvalue::Binary(op, left, right) => {
                let (left, right) = (bits(left)?, bits(right)?);
                match op {
                    BinOp::Eq => Some((left == right).into()),
                    BinOp::Ne => Some((left != right).into()),
                    BinOp::BitAnd => Some(left & right),
                    BinOp::BitOr => Some(left | right),
                    _ => None,
                }
            }
            Rvalue::Unary(UnOp::Not, Operand::Const(it)) if *world.ty(it.ty) != TyKind::Bool => {
                None
            }
            Rvalue::Unary(UnOp::Not, it) => bits(it).filter(|&it| it < 2).map(|it| 1 - it),
            _ => None,
        }
    }

    fn operand(&mut self, it: &Operand, env: Instance, known: &Known, depth: u8) -> Option<u128> {
        let Operand::Const(constant) = it else {
            return known.get(&it.as_local()?).copied();
        };
        match (&constant.value, constant.item) {
            (&Value::Int(bits), _) => Some(bits),
            (&Value::Param(name), _) => match self.types.lookup(name, env) {
                Arg::Const(bits) => Some(bits),
                _ => None,
            },
            (Value::Unknown, Some(item)) if depth < 4 => {
                let args = self.types.fill_args(&constant.args, env);
                let is_open = crate::first_ty(&args).is_some_and(|it| self.types.is_unknown(it));
                match self.resolve(item, &args)[..] {
                    [item] if !is_open => self.value_of(item, depth + 1),
                    _ => None,
                }
            }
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
            known.get(&RETURN).copied()
        });
        self.values.insert(item, value);
        value
    }
}
