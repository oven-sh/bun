use super::*;
use crate::obligations::GoalKind;
use crate::refusal::Failure;
use crate::smt::Printer;
use crate::term::FALSE;

/// The values that are fixed have to be consistent by construction.
#[test]
fn each_value_depends_on_earlier_ones_only() {
    let mut terms = Terms::new();
    let [a, b, c, d, e, f] = [0; 6].map(|_| terms.unknown("", Sort::Int));
    let [free, defined, folded] =
        ["free", "defined", "defined"].map(|name| terms.symbol(name, vec![Sort::Int], Sort::Int));
    let (param, zero) = (terms.bound(Sort::Int), terms.int(0));
    let (any, hides) = (
        terms.apply(free, vec![param]),
        terms.apply(defined, vec![param]),
    );
    let limits = [terms.le(zero, any), terms.le(any, param)];
    terms.symbols[free as usize].axioms = limits.map(|it| terms.forall(&[param], it)).into();
    terms.symbols[free as usize].is_free = true;
    let of_zero = terms.apply(free, vec![zero]);
    let definition = terms.eq(hides, of_zero);
    terms.symbols[defined as usize].axioms = vec![terms.forall(&[param], definition)];
    let all = terms.forall(&[param], limits[0]);
    let hidden = [
        terms.apply(defined, vec![c]),
        terms.apply(folded, vec![c]),
        terms.ite(all, c, zero),
    ];
    // Only the first equation of a cycle is used.
    let mut path = vec![];
    for (unknown, value) in [(a, b), (b, c), (c, a), (d, d), (e, hidden[0])] {
        let value = terms.add_int(value, 1);
        path.push(terms.eq(unknown, value));
    }
    let mut call = |arg| {
        let result = terms.apply(free, vec![arg]);
        path.push(terms.le(result, f));
        result
    };
    let (of_a, of_d) = (call(a), call(d));
    for arg in hidden.into_iter().chain([e]) {
        call(arg);
    }
    let choices = choices(&mut terms, path.clone());
    let (choice, required) = choices[&of_d];
    let limits = [terms.le(zero, choice), terms.le(choice, d)];
    assert_eq!(required, terms.all(&limits));
    let verifier = Verifier {
        printer: Printer::new(terms),
        facts: vec![],
        choices,
        failures: 0.into(),
        inputs: vec![],
        surviving: vec![],
        candidate_checks_left: 0,
        opposites: HashMap::new(),
        function: "",
        options: &crate::solver::tests::options(),
    };
    let goal = Goal {
        path,
        claim: FALSE,
        facts: 0,
        kind: GoalKind::Reachable,
        at: 0,
        clause: None,
        failure: Failure::Assertion,
    };
    let found = verifier.search(&goal);
    let defined: HashSet<Term> = found.equations.into_keys().collect();
    assert_eq!(defined, HashSet::from([a, e]));
    assert_eq!(found.free, [b, c, d, f, of_d, a, e, of_a]);
}
