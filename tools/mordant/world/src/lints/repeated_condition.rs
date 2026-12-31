use super::siblings::Code;
use crate::exprs::Expr;
use crate::ir::*;
use crate::pure::Pure;
use crate::{FastMap, FastSet, Finding, Lint, World};

/// Fires on a condition whose answer the same condition has just given, so that code never runs
/// (the `else if` that repeats its `if`) or an operand decides nothing (`(a && b) || b`). One of
/// the two was meant to test something else.
///
/// Calls are the same when they have the same arguments and change nothing, in any crate. Quiet
/// when anything that could change the answer runs in between, when the repetition only spells
/// out the other case (`a || (!a && b)`), in assertions, in code that a macro wrote, and when a
/// target compiles the function differently.
pub const LINT: Lint = Lint {
    name: "repeated_condition",
    group: "duplication",
    summary: "a condition that the same condition has just decided",
};

struct Test {
    /// The same for tests of the same expression.
    id: usize,
    block: Block,
    span: Span,
    /// Where `false` and `true` lead.
    to: [Block; 2],
}

type Known = Vec<(usize, bool, Span)>;

/// The tests of the expressions that are tested twice, and the locals that each expression reads.
fn tests(code: &Code<'_>) -> (Vec<Test>, Vec<Vec<Local>>) {
    let (world, mut tests, mut ids) = (code.world, Vec::new(), FastMap::<Expr, usize>::default());
    let asserts: Vec<Span> = (code.body.blocks.iter().map(|it| it.span))
        .filter(|&it| world.macros(it).any(|it| it.contains("assert")))
        .collect();
    let mut reads = Vec::new();
    for it in &code.branches {
        let (block, span, to, mut on) = (it.block, it.span, it.to, it.on.clone());
        let is_unfit = |it: &Expr| match it {
            Expr::Const(it) => matches!(it.value, Value::Unknown | Value::Static(_)),
            it => matches!(it, Expr::Unknown(_) | Expr::Unary(UnOp::PtrMetadata, _)),
        };
        if span.expn == Expn::default()
            && !(asserts.iter()).any(|it| it.lo <= span.lo && span.hi <= it.hi)
            && !on.any(is_unfit)
            && !on.is_fixed()
        {
            // Two names can have one value on one target.
            if on.any(|it| matches!(it, Expr::Const(it) if !matches!(it.value, Value::Fn(_)))) {
                on = Expr::Build(None, vec![on, Expr::Unknown(span.hi - span.lo)]);
            }
            let locals = on.places().into_iter().flat_map(|it| {
                let indices = it.proj.iter().filter_map(|it| match it {
                    Proj::Index(by) => Some(*by),
                    _ => None,
                });
                indices.chain([it.local])
            });
            let (locals, next) = (locals.collect(), ids.len());
            let id = *ids.entry(on).or_insert(next);
            reads.extend((id == next).then_some(locals));
            tests.push(Test {
                id,
                block,
                span,
                to,
            });
        }
    }
    let spans = |id| tests.iter().filter(move |it| it.id == id).map(|it| it.span);
    let repeated: Vec<bool> = (0..ids.len())
        .map(|id| spans(id).any(|a| spans(id).any(|b| a.hi <= b.lo)))
        .collect();
    tests.retain(|it| repeated[it.id]);
    (tests, reads)
}

pub fn check(code: &Code<'_>, pure: &Pure<'_>) -> Vec<Finding> {
    const MOST: usize = 24;
    if code.branches.len() < 2 {
        return Vec::new();
    }
    let (world, body, (tests, reads)) = (code.world, code.body, tests(code));
    if tests.is_empty() {
        return Vec::new();
    }
    let is_quiet: Vec<bool> = body.blocks.iter().map(|it| pure.ends(body, it)).collect();
    let test_in = |block| tests.iter().find(|it| it.block == block);
    let forget = |known: &mut Known, to: &Place| match to.is_indirect() {
        true => known.clear(),
        false => known.retain(|it| !reads[it.0].contains(&to.local)),
    };
    let mut before: Vec<Vec<Known>> = vec![Vec::new(); body.blocks.len()];
    // For each test: the earlier test that decides it, and the answers that it can give.
    let mut seen: FastMap<Block, (Option<Span>, [bool; 2])> = FastMap::default();
    let mut queue = vec![(0, Known::new())];
    while let Some((block, mut known)) = queue.pop() {
        let states = &mut before[block as usize];
        if states.len() >= MOST {
            known.clear();
        }
        if states.contains(&known) {
            continue;
        }
        states.push(known.clone());
        let data = body.block(block);
        for stmt in &data.stmts {
            match &stmt.kind {
                StmtKind::Assign(to, _) | StmtKind::SetDiscriminant(to, _) => {
                    forget(&mut known, to)
                }
                StmtKind::CopyNonOverlapping(..) => known.clear(),
                StmtKind::StorageDead(_) => {}
            }
        }
        if let Some(test) = test_in(block) {
            let answer = known.iter().find(|it| it.0 == test.id).copied();
            let seen = seen.entry(block).or_default();
            seen.0 = seen.0.or(answer.map(|it| it.2));
            for it in [false, true] {
                if answer.is_none_or(|known| known.1 == it) {
                    seen.1[usize::from(it)] = true;
                    let mut known = known.clone();
                    if answer.is_none() {
                        known.push((test.id, it, test.span));
                        known.sort_unstable();
                    }
                    queue.push((test.to[usize::from(it)], known));
                }
            }
            continue;
        }
        if !is_quiet[block as usize] {
            known.clear();
        } else if let Term::Call { dest, .. } = &data.term {
            forget(&mut known, dest);
        }
        queue.extend(
            data.term
                .successors()
                .into_iter()
                .map(|it| (it, known.clone())),
        );
    }
    let finding = |at: Span, first: Span, message: &str| Finding {
        lint: LINT.name,
        at: world.location(at),
        message: message.into(),
        notes: vec![(world.location(first), "the same condition".into())],
        help: "test what was meant here, or delete the test".into(),
    };
    let is_live = |block: Block| !before[block as usize].is_empty();
    let live: FastSet<Span> = (body.each_block().filter(|it| is_live(it.0)))
        .flat_map(|it| work(world, body, it.1))
        .collect();
    let cuts_off_code = |test: &Test, never: usize| {
        let after = code.graph().reachable_after(&[test.block], is_live);
        !is_live(test.to[never])
            && (body
                .each_block()
                .filter(|it| after[it.0 as usize] && !is_live(it.0)))
            .flat_map(|it| work(world, body, it.1))
            .any(|it| !live.contains(&it) && it.lo > test.span.lo)
    };
    let mut found = Vec::new();
    for test in &tests {
        if let Some(&(Some(first), [no, yes])) = seen.get(&test.block)
            && no != yes
            && first.hi <= test.span.lo
            && cuts_off_code(test, usize::from(no))
        {
            let message =
                "this condition has just been decided, so the code for its other answer never runs";
            found.push(finding(test.span, first, message));
        } else if let Some(later) = absorbed_by(body, &is_quiet, &tests, test) {
            let message = "this operand decides nothing, because the same test follows it";
            found.push(finding(test.span, later, message));
        }
    }
    found
}

/// Where the block does more than the compiler's bookkeeping.
fn work<'a>(world: &'a World, body: &'a Body, data: &'a BlockData) -> impl Iterator<Item = Span> {
    let is_kept = |to: &Place| {
        let is_named = body.locals[to.local as usize].name.is_some();
        (to.local == RETURN || is_named || to.is_indirect())
            && !matches!(world.ty(world.place_ty(body, to)), TyKind::Tuple(it) if it.is_empty())
    };
    let stmts = (data.stmts.iter())
        .filter(move |it| matches!(&it.kind, StmtKind::Assign(to, _) if is_kept(to)));
    let acts = matches!(
        data.term,
        Term::Call { to: Some(_), .. } | Term::Switch { .. }
    );
    stmts.map(|it| it.span).chain(acts.then_some(data.span))
}

/// In `(a && b) || b`, one answer of the first `b` leads to the second `b`, and the other answer
/// leads to where the second `b` would.
fn absorbed_by(body: &Body, is_quiet: &[bool], tests: &[Test], first: &Test) -> Option<Span> {
    let follow = |mut block: Block, skips: &dyn Fn(&BlockData) -> bool| {
        for _ in 0..16 {
            let data = body.block(block);
            match *data.term.successors() {
                [next] if skips(data) && is_quiet[block as usize] => block = next,
                _ => break,
            }
        }
        block
    };
    let is_temporary = |to: &Place| {
        !to.is_indirect() && to.local != RETURN && body.locals[to.local as usize].name.is_none()
    };
    let assigns_only_temporaries = |data: &BlockData| {
        data.stmts.iter().all(|it| match &it.kind {
            StmtKind::Assign(to, _) => is_temporary(to),
            kind => matches!(kind, StmtKind::StorageDead(_)),
        })
    };
    let only_computes = |data: &BlockData| {
        assigns_only_temporaries(data)
            && !matches!(&data.term, Term::Call { dest, .. } if !is_temporary(dest))
    };
    let is_empty = |data: &BlockData| {
        !matches!(data.term, Term::Call { .. })
            && (data.stmts.iter()).all(|it| matches!(it.kind, StmtKind::StorageDead(_)))
    };
    [(0, 1), (1, 0)].into_iter().find_map(|(on, off)| {
        let next = follow(first.to[on], &only_computes);
        let second = (tests.iter()).find(|it| it.block == next && it.id == first.id)?;
        (first.span.hi <= second.span.lo
            && assigns_only_temporaries(body.block(next))
            && follow(first.to[off], &is_empty) == follow(second.to[off], &is_empty))
        .then_some(second.span)
    })
}
