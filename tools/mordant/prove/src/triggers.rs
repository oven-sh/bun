//! Chooses the triggers of quantifiers. This affects what the solver finds, not soundness.
use crate::term::{Op, Sort, Term, Terms};
use std::collections::{HashMap, HashSet};

/// The body, the bound variables and the triggers. A trigger is a list of terms that have to occur
/// together.
pub fn chosen(terms: &mut Terms, quantifier: Term) -> (Term, Vec<Term>, Vec<Vec<Term>>) {
    let args = terms.node(quantifier).args.clone();
    let (mut body, mut bound) = (args[0], args[1..].to_vec());
    let mut triggers = among(terms, body, &bound);
    if triggers.is_empty()
        && let [index] = bound[..]
        && let Some(offset) = offset(terms, body, index)
    {
        // `forall i. P(i + c)` is equivalent to `forall j. P(j)`.
        let moved = terms.bound(Sort::Int);
        let back = terms.sub(moved, offset);
        body = terms.replaced(body, &mut HashMap::from([(index, back)]));
        bound = vec![moved];
        triggers = among(terms, body, &bound);
    }
    (body, bound, triggers)
}

/// For an axiom f(x) = g(x) triggered on f, the same axiom triggered on g.
pub fn reversed(terms: &mut Terms, axiom: Term) -> Option<Term> {
    let args = terms.node(axiom).args.clone();
    let (&body, bound) = args
        .split_first()
        .filter(|_| terms.op(axiom) == Op::Forall)?;
    let &[one, other] = &terms.node(body).args[..] else {
        return None;
    };
    let (mark, other) = if terms.op(one) == Op::Trigger {
        (one, other)
    } else {
        (other, one)
    };
    if (terms.op(body), terms.op(mark)) != (Op::Eq, Op::Trigger)
        || !matches!(terms.op(other), Op::Apply(_))
        || terms.node(other).args != bound
    {
        return None;
    }
    let (one, other) = (terms.arg(mark, 0), terms.trigger(other));
    let body = terms.eq(one, other);
    Some(terms.forall(bound, body))
}

/// Splits a `forall` that compares its variable with u + c, for a small constant c, into one claim
/// for each number in u..u + c and one for all other numbers.
pub fn split_forall(terms: &mut Terms, claim: Term) -> Option<Vec<Term>> {
    if terms.op(claim) == Op::And {
        let each = terms.node(claim).args.clone();
        let parts: Vec<Term> = each
            .iter()
            .flat_map(|&it| split_forall(terms, it).unwrap_or(vec![it]))
            .collect();
        return (parts.len() > each.len()).then_some(parts);
    }
    let &[body, index] = &terms.node(claim).args[..] else {
        return None;
    };
    if (terms.op(claim), terms.sort(index)) != (Op::Forall, Sort::Int) {
        return None;
    }
    let limit = |it: Term| match (terms.op(it), &terms.node(it).args[..]) {
        (Op::Lt, &[one, end]) | (Op::Le, &[end, one])
            if one == index && !terms.is_open(end) && terms.op(end) == Op::Add =>
        {
            Some(end)
        }
        _ => None,
    };
    let end = parts(terms, body).into_iter().find_map(|it| limit(it.0))?;
    let count = terms
        .constant(*terms.node(end).args.last()?)?
        .small()
        .filter(|it| (2..=8).contains(it))?;
    let start = terms.add_int(end, -count);
    let (before, behind) = (terms.lt(index, start), terms.le(end, index));
    let outside = terms.or(before, behind);
    let rest = terms.implies(outside, body);
    let mut all = vec![terms.forall(&[index], rest)];
    for more in 0..count {
        let number = terms.add_int(start, more);
        all.push(terms.replaced(body, &mut HashMap::from([(index, number)])));
    }
    Some(all)
}

/// Each open subterm once, innermost first, with whether it is inside an inner quantifier. Subterms
/// that mention a variable of an inner quantifier are left out.
fn parts(terms: &Terms, body: Term) -> Vec<(Term, bool)> {
    fn walk(
        terms: &Terms,
        term: Term,
        inner: &mut Vec<Term>,
        seen: &mut HashSet<(Term, bool)>,
        found: &mut Vec<(Term, bool)>,
    ) {
        if !terms.is_open(term) || !seen.insert((term, !inner.is_empty())) {
            return;
        }
        let (args, before) = (&terms.node(term).args, inner.len());
        if terms.op(term) == Op::Forall {
            inner.extend(&args[1..]);
        }
        args.iter()
            .for_each(|&it| walk(terms, it, inner, seen, found));
        inner.truncate(before);
        if !inner.iter().any(|&it| terms.mentions(term, it)) {
            found.push((term, !inner.is_empty()));
        }
    }
    let mut found = vec![];
    walk(terms, body, &mut vec![], &mut HashSet::new(), &mut found);
    found
}

fn is_function(op: Op) -> bool {
    use Op::*;
    matches!(
        op,
        Apply(_)
            | At
            | Length
            | Part(..)
            | Build(_)
            | Push
            | Slice
            | Update
            | Join
            | Repeat
            | Items
            | SameItems
            | Height
    )
}

fn can_trigger(terms: &Terms, term: Term, with_sums: bool) -> bool {
    parts(terms, term).into_iter().all(|(it, _)| {
        let op = terms.op(it);
        is_function(op) || matches!(op, Op::Bound(_) | Op::Trigger) || with_sums && op == Op::Add
    })
}

fn among(terms: &Terms, body: Term, bound: &[Term]) -> Vec<Vec<Term>> {
    let parts = parts(terms, body);
    let mentions_all = |all: &[Term]| {
        bound
            .iter()
            .all(|&it| all.iter().any(|&part| terms.mentions(part, it)))
    };
    let is_mark = |&&(it, inner): &&(Term, bool)| !inner && terms.op(it) == Op::Trigger;
    let mut marks: Vec<Term> = parts
        .iter()
        .filter(is_mark)
        .map(|it| terms.arg(it.0, 0))
        .collect();
    marks.retain(|&it| is_function(terms.op(it)) && can_trigger(terms, it, true));
    let whole: Vec<Vec<Term>> = marks
        .iter()
        .filter(|&&it| mentions_all(&[it]))
        .map(|&it| vec![it])
        .collect();
    if !whole.is_empty() || !marks.is_empty() && mentions_all(&marks) {
        return if whole.is_empty() { vec![marks] } else { whole };
    }
    let mut fit: Vec<Term> = parts.iter().map(|it| it.0).collect();
    fit.retain(|&it| {
        is_function(terms.op(it))
            && can_trigger(terms, it, false)
            && bound.iter().any(|&one| terms.mentions(it, one))
    });
    fit.sort();
    fit.dedup();
    let mut whole: Vec<Term> = fit
        .iter()
        .copied()
        .filter(|&it| mentions_all(&[it]))
        .collect();
    let is_preferred = |it: &Term| matches!(terms.op(*it), Op::Apply(_) | Op::At);
    if whole.iter().any(is_preferred) {
        whole.retain(is_preferred);
    }
    let is_least = |&&it: &&Term| {
        !whole
            .iter()
            .any(|&other| other != it && terms.mentions(it, other))
    };
    let least: Vec<Vec<Term>> = whole.iter().filter(is_least).map(|&it| vec![it]).collect();
    if !least.is_empty() {
        return least;
    }
    let mut together: Vec<Term> = vec![];
    for &one in bound {
        if !together.iter().any(|&it| terms.mentions(it, one)) {
            let names = |it: &&Term| terms.mentions(**it, one);
            match fit
                .iter()
                .filter(|it| is_preferred(it))
                .find(names)
                .or(fit.iter().find(names))
            {
                Some(&it) => together.push(it),
                None => return vec![],
            }
        }
    }
    vec![together]
}

/// The `c` of an argument `i + c`.
fn offset(terms: &mut Terms, body: Term, index: Term) -> Option<Term> {
    let is_shifted = |terms: &Terms, it: Term| {
        let args = &terms.node(it).args;
        terms.op(it) == Op::Add
            && args.contains(&index)
            && args
                .iter()
                .all(|&part| part == index || !terms.mentions(part, index))
    };
    let uses = parts(terms, body)
        .into_iter()
        .filter(|it| matches!(terms.op(it.0), Op::At | Op::Apply(_)));
    let sum = uses
        .flat_map(|it| terms.node(it.0).args.clone())
        .find(|&it| is_shifted(terms, it))?;
    Some(terms.sub(sum, index))
}
