//! Merges and removes basic blocks without changing the execution paths.

use mordant_prove::ir::{Block, BlockId, Terminator};

fn exits(terminator: &mut Terminator) -> Vec<&mut BlockId> {
    match terminator {
        Terminator::Goto(to) | Terminator::Drop { to, .. } | Terminator::Assert { to, .. } => {
            vec![to]
        }
        Terminator::Switch {
            cases, otherwise, ..
        } => (cases.iter_mut().map(|it| &mut it.1))
            .chain([otherwise])
            .collect(),
        Terminator::Call { to, .. } => to.iter_mut().collect(),
        Terminator::Return | Terminator::Unreachable | Terminator::Abort => Vec::new(),
    }
}

/// Returns whether a switch became a goto.
fn skip_gotos(blocks: &mut [Block]) -> bool {
    let only_jumps = |it: &Block| match it.terminator {
        Terminator::Goto(to) if it.statements.is_empty() => Some(to),
        _ => None,
    };
    let next: Vec<_> = blocks.iter().map(only_jumps).collect();
    let mut again = false;
    for block in blocks {
        for exit in exits(&mut block.terminator) {
            let jumps = std::iter::successors(Some(*exit), |&it| next[it]);
            *exit = jumps.take(next.len()).last().unwrap_or(*exit);
        }
        if let Terminator::Switch {
            ref cases,
            otherwise,
            ..
        } = block.terminator
            && cases.iter().all(|it| it.1 == otherwise)
        {
            block.terminator = Terminator::Goto(otherwise);
            again = true;
        }
    }
    again
}

pub(super) fn simplify(mut blocks: Vec<Block>) -> Vec<Block> {
    while skip_gotos(&mut blocks) {}
    let mut order = vec![0];
    let mut entries = vec![0; blocks.len()];
    entries[0] = 1;
    let mut at = 0;
    while let Some(&block) = order.get(at) {
        at += 1;
        for to in blocks[block].terminator.successors() {
            entries[to] += 1;
            if entries[to] == 1 {
                order.push(to);
            }
        }
    }
    let mut left: Vec<Option<Block>> = blocks.into_iter().map(Some).collect();
    let mut new_ids = vec![0; left.len()];
    let mut kept = Vec::new();
    for id in order {
        let Some(mut block) = left[id].take() else {
            continue;
        };
        while let Terminator::Goto(to) = block.terminator
            && entries[to] == 1
            && let Some(next) = left[to].take()
        {
            block.statements.extend(next.statements);
            block.terminator = next.terminator;
        }
        new_ids[id] = kept.len();
        kept.push(block);
    }
    for exit in kept.iter_mut().flat_map(|it| exits(&mut it.terminator)) {
        *exit = new_ids[*exit];
    }
    kept
}
