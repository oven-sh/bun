//! A body, with the locals that it can still read.

use crate::flow::Graph;
use crate::ir::*;

pub struct Code {
    pub body: Body,
    pub graph: Graph,
    words: usize,
    live: Vec<u64>,
}

impl Code {
    pub fn new(body: Body) -> Code {
        let (graph, words) = (Graph::new(&body), body.locals.len().div_ceil(64));
        let mut live = vec![0; words * body.blocks.len()];
        let (mut now, mut changed) = (vec![0; words], true);
        while std::mem::take(&mut changed) {
            for &block in graph.order.iter().rev() {
                now.fill(0);
                for &next in &graph.successors[block as usize] {
                    let next = &live[next as usize * words..][..words];
                    now.iter_mut().zip(next).for_each(|(a, b)| *a |= b);
                }
                backwards(body.block(block), &mut now);
                let old = &mut live[block as usize * words..][..words];
                changed |= *old != now[..];
                old.copy_from_slice(&now);
            }
        }
        Code {
            body,
            graph,
            words,
            live,
        }
    }

    /// Whether a path from the start of the block reads the local before it assigns it.
    pub fn is_live(&self, block: Block, local: Local) -> bool {
        self.live[block as usize * self.words + local as usize / 64] >> (local % 64) & 1 != 0
    }

    /// Whether every path to the block has a call that returned what `test` asks of it.
    pub fn is_after(&self, block: Block, test: impl Fn(Def, &[Operand]) -> Option<bool>) -> bool {
        self.body.calls().any(|(at, callee, args, dest)| {
            let edge = || match &self
                .body
                .block(*self.graph.successors[at as usize].first()?)
                .term
            {
                Term::Switch {
                    on,
                    arms,
                    otherwise,
                } if on.place() == Some(dest) => match test(callee.resolved()?, args)? {
                    true => Some(*otherwise),
                    false => Some(arms.first()?.1),
                },
                _ => None,
            };
            edge().is_some_and(|it| {
                self.graph.dominates(it, block) && self.graph.predecessors[it as usize].len() == 1
            })
        })
    }
}

fn backwards(data: &BlockData, live: &mut [u64]) {
    let mut step = |written: Option<&Place>, read: &mut dyn Iterator<Item = &Place>| {
        if let Some(local) = written.and_then(Place::as_local) {
            live[local as usize / 64] &= !(1 << (local % 64));
        }
        read.for_each(|it| live[it.local as usize / 64] |= 1 << (it.local % 64));
    };
    let written = match &data.term {
        Term::Call { dest, .. } => Some(dest),
        _ => None,
    };
    let read = data.term.operands();
    step(written, &mut read.into_iter().filter_map(Operand::place));
    if matches!(data.term, Term::Return) {
        step(None, &mut [&Place::local(RETURN)].into_iter());
    }
    for stmt in data.stmts.iter().rev() {
        if let StmtKind::Assign(to, value) = &stmt.kind {
            let read = value.operands().into_iter().filter_map(Operand::place);
            step(Some(to), &mut read.chain(value.place()));
        }
    }
}
