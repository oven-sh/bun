use core::ops::Range;

use bun_sema::hir::{Chain, ExprId, ExprKind, StmtId, StmtKind};
use bun_sema::util::SharedSort;

use super::tree::{Node, Tree, Way};
use super::{Outline, Scope};
use crate::report::blocks::sort_by_offset;

const MAX_JUMPS_LOOKED_AT: usize = 32;
const CONSOLE_METHODS_THAT_PRINT: [&[u8]; 8] = [
    b"debug", b"dir", b"error", b"info", b"log", b"table", b"trace", b"warn",
];

/// Code that only runs together with an `await` or with I/O in the same loop or function.
pub(super) struct Wait {
    scope: Option<Scope>,
    range: Range<u32>,
}

impl Tree<'_, '_> {
    fn waits_at(&self, expression: ExprId) -> bool {
        let callee = match self.kind(expression) {
            ExprKind::Await(_) => return true,
            ExprKind::Call(site) if self.hir[site].chain == Chain::No => self.callee(site),
            _ => return false,
        };
        let Some((object, name)) = self.named_member(callee) else {
            return self.is_blocking_function(callee) || self.global(callee) == b"fetch";
        };
        let is_standard_stream = |(process, stream): (ExprId, &[u8])| {
            matches!(stream, b"stdout" | b"stderr") && self.global(process) == b"process"
        };
        self.is_blocking_function(callee)
            || self.global(object) == b"console" && CONSOLE_METHODS_THAT_PRINT.contains(&name)
            || name == b"write" && self.named_member(object).is_some_and(is_standard_stream)
    }

    /// The largest node that can't run without getting to `node`, jumps aside.
    fn range_that_reaches(&self, mut node: Node) -> Range<u32> {
        loop {
            match self.above(node) {
                Some((above, Way::Always)) => node = above,
                Some((above, Way::Repeatedly)) => return self.range_of_node(above),
                Some((above, Way::Branch(_) | Way::Sometimes)) => {
                    return self.range_of_branch(above, node);
                }
                None if self.is_at_top(node) => return 0..u32::MAX,
                None => return self.range_of_node(node),
            }
        }
    }
}

impl Outline {
    pub(super) fn add_waits(&mut self, tree: &Tree<'_, '_>) {
        let hir = tree.hir;
        let is_jump = |&it: &StmtId| match hir[it].kind {
            StmtKind::Break(_) | StmtKind::Continue(_) | StmtKind::Return(_) => true,
            StmtKind::Throw(_) => tree.block_that_catches(it).is_some(),
            _ => false,
        };
        let mut jumps: Vec<StmtId> = tree.statements().filter(is_jump).collect();
        sort_by_offset(&mut jumps, |&it| hir[it].loc.end);

        let mut waits = Vec::new();
        for expression in tree.expressions().filter(|&it| tree.waits_at(it)) {
            let at = hir[expression].pos;
            let mut range = tree.range_that_reaches(Node::Expr(expression));
            let scope = self.scope_of(at);
            if let Some(Scope(index)) = scope {
                range.start = range.start.max(self.regions[index as usize].range.start);
            }
            let function = self.function_of(at);
            let passes_by = |jump: StmtId| match tree.target_of_jump(jump) {
                Some(target) => tree.range_of_node(target).contains(&at),
                None => self.function_of(hir[jump].start) == function,
            };
            let before = &jumps[..jumps.partition_point(|&it| hir[it].loc.end <= at)];
            let inside = (before.iter().rev()).take_while(|&&it| hir[it].start >= range.start);
            let mut inside = inside.enumerate();
            if let Some((_, &jump)) =
                inside.find(|&(index, &it)| index == MAX_JUMPS_LOOKED_AT || passes_by(it))
            {
                range.start = hir[jump].loc.end;
            }
            waits.push(Wait { scope, range });
        }
        for statement in tree.statements() {
            if let StmtKind::ForOf { is_await: true, .. } = hir[statement].kind {
                let range = tree.range_of_node(Node::Stmt(statement));
                let scope = self.scope_of(range.start);
                waits.push(Wait { scope, range });
            }
        }

        waits.shared_sort_unstable_by_key(|it| (it.scope, it.range.start));
        waits.dedup_by(|later, earlier| {
            let overlaps = later.scope == earlier.scope && later.range.start <= earlier.range.end;
            if overlaps {
                earlier.range.end = earlier.range.end.max(later.range.end);
            }
            overlaps
        });
        self.waits = waits;
    }

    pub(in crate::report) fn is_beside_wait(&self, offset: u32) -> bool {
        let scope = self.scope_of(offset);
        let before =
            (self.waits).partition_point(|it| (it.scope, it.range.start) <= (scope, offset));
        (self.waits[..before].last())
            .is_some_and(|it| it.scope == scope && it.range.contains(&offset))
    }
}
