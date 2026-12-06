//! What all passes count on.
use super::cfg::Cfg;
use super::func::*;
use crate::ir::*;

fn check_types(f: &Func, v: V) {
    let d = f.at(v);
    let is_sound = match d.op {
        SHL..=ROR => f.ty(d.a) == d.ty && f.ty(d.b) == I32,
        ADD..=UMULHI | FMIN | FMAX => f.ty(d.a) == d.ty && f.ty(d.b) == d.ty,
        NEG..=SQRT => f.ty(d.a) == d.ty,
        CMP => f.ty(d.a) == f.ty(d.b) && d.ty == I32,
        EXT => f.ty(d.a) == I32 && d.ty == I32,
        SEXT | ZEXT => f.ty(d.a) == I32 && d.ty == I64,
        TRUNC => f.ty(d.a) == I64 && d.ty == I32,
        SELECT => f.ty(d.a) == I32 && f.ty(d.b) == d.ty && f.ty(d.c) == d.ty,
        LOAD => f.ty(d.a) == I64 && vt_of(d.x) == d.ty,
        STORE => f.ty(d.a) == I64 && vt_of(d.x) == f.ty(d.b),
        BR | ASSUME => f.ty(d.a) == I32,
        PHI => f.operands(v).all(|it| it == 0 || f.ty(it) == d.ty),
        _ => true,
    };
    assert!(
        is_sound,
        "the types of {v}: {d:?} {:?}",
        f.operands(v).map(|it| *f.at(it)).collect::<Vec<_>>()
    );
}

pub(super) fn verify(f: &Func) {
    let c = &Cfg::of_graph(f);
    let mut place = vec![(NONE, 0); f.insts.len()];
    for &b in &c.order {
        let block = f.block(b);
        for (i, &v) in block.phis.iter().chain(&block.insts).enumerate() {
            assert!(
                f.block_of[v] == b && !f.at(v).floats() && f.repl[v] == 0,
                "{v} in {b}"
            );
            assert_eq!(f.at(v).op == PHI, i < block.phis.len());
            assert_eq!(
                f.at(v).ends_block(),
                i + 1 == block.phis.len() + block.insts.len(),
                "{v} in {b}"
            );
            place[v as usize] = (b, i);
        }
        for &to in &block.succs {
            assert_eq!(
                f.block(to).preds.iter().filter(|&&it| it == b).count(),
                1,
                "{b} to {to}"
            );
            assert!(
                block.succs.len() == 1 || f.block(to).preds.len() == 1,
                "{b} to {to} is critical"
            );
        }
        assert!(
            block.preds.iter().all(|&p| f.block(p).succs.contains(&b)),
            "to {b}"
        );
        let count = match f.end(b).op {
            JMP => 1,
            BR => 2,
            RET | STOP => 0,
            _ => block.succs.len(),
        };
        assert_eq!(block.succs.len(), count, "from {b}");
    }
    // Of what floats: the last of the places on which it depends.
    let mut seen = vec![false; f.insts.len()];
    let mut stack = Vec::new();
    let mut latest = |v: V, place: &mut Vec<(B, usize)>| {
        stack.push(v);
        while let Some(&top) = stack.last() {
            assert_eq!(f.repl[top], 0, "{top} has been replaced");
            if !f.at(top).floats() || seen[top as usize] {
                stack.pop();
                continue;
            }
            let count = stack.len();
            stack.extend(
                f.operands(top)
                    .filter(|&it| f.at(it).floats() && !seen[it as usize]),
            );
            if stack.len() != count {
                continue;
            }
            check_types(f, top);
            let mut last = (0, 0);
            for it in f.operands(top) {
                assert!(it < top || !f.at(it).floats());
                assert_eq!(
                    f.repl[it],
                    0,
                    "{it} has been replaced in {top}: {:?} {:?}",
                    f.at(it),
                    f.at(top)
                );
                let at = place[it as usize];
                assert!(at.0 != NONE, "{top} uses {it}, which is nowhere");
                assert!(
                    c.dominates(at.0, last.0) || c.dominates(last.0, at.0),
                    "operands of {top}"
                );
                if (c.height(at.0), at.1) > (c.height(last.0), last.1) {
                    last = at;
                }
            }
            (place[top as usize], seen[top as usize]) = (last, true);
        }
        place[v as usize]
    };
    for &b in &c.order {
        let block = f.block(b);
        for &phi in &block.phis {
            check_types(f, phi);
            assert!(
                !f.known[phi].excludes(0) || f.operands_of_phi(phi).iter().all(|&it| it != 0),
                "{phi} lacks an operand"
            );
            for (&v, &p) in f
                .operands_of_phi(phi)
                .iter()
                .zip(&block.preds)
                .filter(|it| *it.0 != 0)
            {
                let at = latest(v, &mut place);
                assert!(
                    at.0 != NONE && c.dominates(at.0, p),
                    "{phi} gets {v} from {p}"
                );
            }
        }
        for (i, &v) in block.insts.iter().enumerate() {
            check_types(f, v);
            for it in f.operands(v) {
                let at = latest(it, &mut place);
                let is_ahead =
                    at.0 != b || at.1 < block.phis.len() + i || (at == (0, 0) && f.at(it).floats());
                assert!(
                    at.0 != NONE && c.dominates(at.0, b) && is_ahead,
                    "{v} uses {it} in {b}"
                );
            }
        }
    }
}
