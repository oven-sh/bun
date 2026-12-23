use super::*;
use crate::term::{Case, DataSort, ListSort, Terms};

fn goal(path: Vec<Term>, claim: Term, facts: usize, kind: GoalKind, at: u32) -> Goal {
    Goal {
        path,
        claim,
        facts,
        kind,
        at,
        clause: None,
        message: format!("goal {at}"),
    }
}

pub(super) fn options() -> Options {
    Options {
        cache: None,
        solver: std::env::var("MORDANT_Z3").unwrap_or("z3".into()).into(),
        rlimit: 2_000_000,
        jobs: 1,
        smt_dir: None,
    }
}

fn refused(obligations: Obligations) -> Vec<(u32, String)> {
    verify(obligations, "test", &options())
        .into_iter()
        .map(|it| (it.at, format!("{} {}", it.message, it.input)))
        .collect()
}

fn places(terms: Terms, facts: Vec<Fact>, goals: Vec<Goal>, ends: Vec<Termination>) -> Vec<u32> {
    let all = refused(Obligations {
        terms,
        facts,
        candidates: goals.len(),
        goals,
        terminations: ends,
        inputs: vec![],
    });
    let places: std::collections::BTreeSet<u32> = all.iter().map(|it| it.0).collect();
    places.into_iter().collect()
}

#[test]
fn lists_and_candidates() {
    let mut terms = Terms::new();
    terms.lists.push(ListSort {
        item: Sort::Int,
        range: Some((0.into(), 255.into())),
    });
    let (list, x, n) = (
        terms.unknown("list", Sort::List(0)),
        terms.unknown("x", Sort::Int),
        terms.unknown("n", Sort::Int),
    );
    let fits = terms.within(0.into(), x, 255.into());
    let (pushed, zero, length) = (terms.push(list, x), terms.int(0), terms.length(list));
    let cut = terms.slice(pushed, zero, length);
    let same = terms.same(cut, list);
    let last = terms.at(pushed, length);
    let is_last = terms.eq(last, x);
    let large = terms.int(300);
    let with_large = terms.push(list, large);
    let read = terms.at(with_large, length);
    let is_large = terms.eq(read, large);
    let i = terms.bound(Sort::Int);
    let place = terms.add(n, i);
    let item = terms.at(list, place);
    let (low, high, small) = (
        terms.le(zero, i),
        terms.lt(place, length),
        terms.lt(item, x),
    );
    let inside = terms.and(low, high);
    let body = terms.implies(inside, small);
    let each = terms.forall(&[i], body);
    let next = terms.add_int(n, 1);
    let (there, found) = (terms.lt(next, length), terms.at(list, next));
    let used = terms.lt(found, x);
    let (positive, negative) = (terms.le(zero, x), terms.lt(x, zero));
    let facts = vec![
        Fact {
            path: vec![],
            claim: fits,
            candidate: None,
        },
        Fact {
            path: vec![],
            claim: negative,
            candidate: Some(1),
        },
        Fact {
            path: vec![there],
            claim: each,
            candidate: None,
        },
    ];
    let goals = vec![
        goal(vec![], positive, 1, GoalKind::Candidate(0), 0),
        goal(vec![], negative, 1, GoalKind::Candidate(1), 1),
        goal(vec![], same, 2, GoalKind::Required, 2),
        goal(vec![], is_last, 2, GoalKind::Required, 3),
        goal(vec![], is_large, 2, GoalKind::Required, 4),
        goal(vec![there], used, 2, GoalKind::Required, 5),
        goal(vec![there], used, 3, GoalKind::Required, 6),
        goal(vec![], FALSE, 3, GoalKind::Reachable, 7),
        goal(vec![negative], FALSE, 3, GoalKind::Reachable, 8),
    ];
    let terminations = vec![
        Termination {
            never_returns: None,
            candidates: vec![0, 1],
            at: 10,
        },
        Termination {
            never_returns: None,
            candidates: vec![1],
            at: 11,
        },
    ];
    let inputs = vec![("list".into(), list), ("x".into(), x)];
    let mut refused = refused(Obligations {
        terms,
        facts,
        goals,
        candidates: 2,
        terminations,
        inputs,
    });
    refused.sort();
    assert_eq!(
        refused.iter().map(|it| it.0).collect::<Vec<_>>(),
        [4, 5, 8, 11]
    );
}

#[test]
fn version_may_have_a_build_hash() {
    let reported =
        |rest| super::is_pinned(&format!("(:version \"{}{rest}\")", super::pinned_version()));
    assert!(reported(""));
    assert!(reported(" - build hashcode 145c"));
    assert!(!reported("0"));
}

/// `s` has three bytes.
#[test]
fn axioms_say_nothing_about_invalid_arguments() {
    let claims = [
        "(= (atL0 (pushL0 s 300) 3) 300)",
        "(= (atL0 (pushL0 s 7) (- 1)) (atL0 s (- 1)))",
        "(= (atL0 (pushL0 s 7) 3) (atL0 s 3))",
        "(= (lenL0 (sliceL0 s (- 1) 0)) 1)",
        "(= (lenL0 (sliceL0 s 2 1)) 9)",
        "(= (lenL0 (sliceL0 s 0 4)) 4)",
        "(= (atL0 (sliceL0 s 0 1) 1) (atL0 s 1))",
        "(= (atL0 (sliceL0 s 1 2) (- 1)) (atL0 s 0))",
        "(= (atL0 (sliceL0 s (- 1) 1) 1) (atL0 s 0))",
        "(= (atL0 (sliceL0 s 0 4) 0) (atL0 s 0))",
        "(= (sliceL0 (sliceL0 s 0 1) 0 2) (sliceL0 s 0 2))",
        "(= (sliceL0 (sliceL0 s 1 2) (- 1) 0) (sliceL0 s 0 1))",
        "(= (sliceL0 (sliceL0 s 0 2) 1 0) (sliceL0 s 1 0))",
        "(= (sliceL0 (sliceL0 s 0 4) 0 1) (sliceL0 s 0 1))",
        "(= (atL0 (updateL0 s (- 1) 7) (- 1)) 7)",
        "(= (atL0 (updateL0 s 3 7) 3) 7)",
        "(= (atL0 (updateL0 s 0 300) 0) 300)",
        "(= (atL0 (updateL0 s 0 7) (- 1)) (atL0 s (- 1)))",
        "(= (atL0 (updateL0 s 0 7) 3) (atL0 s 3))",
        "(= (atL0 (joinL0 s s) (- 1)) (atL0 s (- 1)))",
        "(= (atL0 (joinL0 s s) 6) (atL0 s 3))",
        "(= (lenL0 (repeatL0 7 (- 1))) 9)",
        "(= (atL0 (repeatL0 7 2) (- 1)) 7)",
        "(= (atL0 (repeatL0 7 2) 2) 7)",
        "(= (atL0 (repeatL0 300 2) 0) 300)",
        "(= (atL0 (items1L0 300) 0) 300)",
        "(= (sliceL0 (pushL0 s 7) 0 4) (sliceL0 s 0 4))",
        "(= (sliceL0 (pushL0 s 7) (- 1) 0) (sliceL0 s (- 1) 0))",
        "(= (sliceL0 (pushL0 s 7) 1 0) (sliceL0 s 1 0))",
        "(= (sliceL0 (updateL0 s 9 7) 0 4) (sliceL0 s 0 4))",
        "(= (sliceL0 (updateL0 s 1 7) 1 2) (sliceL0 s 1 2))",
        "(= (updateL0 s 2 300) (pushL0 (sliceL0 s 0 2) 300))",
        "(= (updateL0 s 1 7) (pushL0 (sliceL0 s 0 1) 7))",
        "(= (lenL0 (updateL0 emptyL0 (- 1) 7)) 9)",
        "(= (atL0 short 1) 300)",
        "(= (atL0 short (- 1)) 1)",
        "(= (atL0 short 3) 1)",
        "(= (atL0 long (- 1)) 1)",
        "(= (atL0 long 301) 1)",
        "(= (atL0 unfit 0) 300)",
        "(< (heightD0 (atL1 trees (- 1))) (heightL1 trees))",
        "(< (heightD0 (atL1 trees (lenL1 trees))) (heightL1 trees))",
        "(< (heightL1 (p0_1_0 tree)) (heightD0 tree))",
    ];
    let (mut terms, bytes, trees) = (Terms::new(), Sort::List(0), Sort::List(1));
    let list = |item, range| ListSort { item, range };
    terms.lists = vec![
        list(Sort::Int, Some((0.into(), 255.into()))),
        list(Sort::Data(0), None),
    ];
    let case = |tag: i128, parts| Case {
        name: String::new(),
        discriminant: tag.into(),
        parts,
    };
    let cases = vec![case(0, vec![]), case(1, vec![(String::new(), trees)])];
    terms.data.push(DataSort { cases });
    let (one, large, some) = (terms.int(1), terms.int(300), terms.unknown("", trees));
    let tables = [vec![one, large, one], vec![one; 301], vec![large; 301]];
    let (tables, height) = (tables.map(|it| terms.items(bytes, it)), terms.height(some));
    let mut printer = Printer::new(terms);
    (tables.iter().chain([&height])).for_each(|&it| printer.define(it));
    for op in [
        Op::Push,
        Op::Slice,
        Op::Update,
        Op::Join,
        Op::Repeat,
        Op::Items,
    ] {
        printer.list_operation(op, bytes, 1);
    }
    let mut session = Session::start(&options(), &printer.preamble, QUICK);
    session.send(&printer.slow_axioms);
    session.send("(declare-const s L0) (assert (= (lenL0 s) 3))");
    session.send("(declare-const trees L1) (declare-const tree D0)");
    for (name, table) in ["short", "long", "unfit"].into_iter().zip(tables) {
        session.send(&format!(
            "(define-fun {name} () L0 {})",
            printer.name(table)
        ));
    }
    for claim in claims {
        let answer = session.check(&format!("(push) (assert (not {claim}))"), 200_000);
        assert!(answer == Answer::Unproved, "{claim}");
        session.send("(pop)");
    }
}

#[test]
fn an_inner_quantifier_hides_a_variable_of_the_same_name() {
    let mut terms = Terms::new();
    let (at, most) = (terms.bound(Sort::Int), terms.bound(Sort::Int));
    let negated = terms.neg(at);
    let (low, high) = (terms.le(negated, most), terms.lt(negated, most));
    let inner = terms.forall(&[at], low);
    let above = terms.not(low);
    let body = terms.any(&[above, high, inner]);
    let claim = terms.forall(&[at, most], body);
    let goals = vec![goal(vec![], claim, 0, GoalKind::Required, 0)];
    assert_eq!(places(terms, vec![], goals, vec![]), [0]);
}

/// Each claim is false for one number, and there are more goals than one process gets.
#[test]
fn a_split_forall_covers_each_number() {
    let (mut terms, mut claims) = (Terms::new(), vec![]);
    let (at, start) = (terms.bound(Sort::Int), terms.unknown("", Sort::Int));
    for (count, wrong) in (2..6).flat_map(|it| (-1..it + 2).map(move |wrong| (it, wrong))) {
        let (end, number) = (terms.add_int(start, count), terms.add_int(start, wrong));
        let (inside, same) = (terms.lt(at, end), terms.eq(at, number));
        let (outside, reversed) = (terms.not(inside), terms.le(end, start));
        let [one, none] = if wrong < count {
            [inside, outside]
        } else {
            [outside, inside]
        }
        .map(|it| {
            let here = terms.and(it, same);
            let body = terms.not(here);
            terms.forall(&[at], body)
        });
        claims.extend([terms.and(none, one), one, terms.and(none, reversed)]);
    }
    let all = 0..claims.len() as u32;
    let goals = (claims.into_iter().zip(all.clone()))
        .map(|(claim, at)| goal(vec![], claim, 0, GoalKind::Required, at));
    let refused = places(terms, vec![], goals.collect(), vec![]);
    assert_eq!(refused, all.collect::<Vec<_>>());
}

#[test]
fn candidates_past_the_limit_do_not_count() {
    for (has_trusted_calls, refused) in [(false, 1), (true, 0)] {
        let (mut terms, mut goals, mut ends) = (Terms::new(), vec![], vec![]);
        for at in 0..=MAX_CANDIDATE_CHECKS {
            let test = terms.unknown("", Sort::Bool);
            let claim = if at < MAX_CANDIDATE_CHECKS {
                test
            } else {
                FALSE
            };
            goals.push(goal(vec![test], claim, 0, GoalKind::Candidate(at), 0));
            ends.extend(has_trusted_calls.then(|| Termination {
                candidates: vec![at],
                never_returns: Some(at),
                at: 2,
            }));
        }
        goals.push(goal(vec![], FALSE, 1, GoalKind::Required, 1));
        let fact = Fact {
            path: vec![],
            claim: FALSE,
            candidate: Some(MAX_CANDIDATE_CHECKS),
        };
        assert_eq!(places(terms, vec![fact], goals, ends), [refused]);
    }
}

#[test]
fn triggers() {
    let mut terms = Terms::new();
    let (at, twice) = (
        terms.bound(Sort::Int),
        terms.symbol("", vec![Sort::Int; 2], Sort::Int),
    );
    // Shared terms are visited once.
    let deep = (0..64).fold(at, |it, _| terms.apply(twice, vec![it, it]));
    let (body, least) = (terms.le(at, deep), terms.apply(twice, vec![at, at]));
    let all = terms.forall(&[at], body);
    assert_eq!(crate::triggers::chosen(&mut terms, all).2, [[least]]);
    // Only an equation is reversed.
    let [one, other] = [0; 2].map(|_| {
        let test = terms.symbol("", vec![Sort::Int], Sort::Bool);
        terms.apply(test, vec![at])
    });
    let one = terms.trigger(one);
    for (body, is_equation) in [(terms.eq(one, other), true), (terms.or(one, other), false)] {
        let axiom = terms.forall(&[at], body);
        let reversed = crate::triggers::reversed(&mut terms, axiom);
        assert_eq!(reversed.is_some(), is_equation);
    }
}

/// This solver gives up on the first check of each process and proves all later ones.
#[cfg(unix)]
#[test]
fn the_solver_is_restarted_after_it_gave_up() {
    let solver = std::env::temp_dir().join(format!("mordant-solver-{}", std::process::id()));
    let version = super::pinned_version();
    let script = format!(
        "#!/bin/sh\nanswer=unknown; while read -r line; do case $line in
        *version*) echo '(:version \"{version}\")';;
        *check-sat*) echo $answer; answer=unsat;;
        *get-info*rlimit*) echo '(:rlimit 0)';;
        *echo*) echo {END_MARKER};;
        esac; done"
    );
    // A file that this process has open for writing can't be executed after another test forks.
    let write = ["-c", "echo \"$0\" > \"$1\" && chmod +x \"$1\"", &script];
    Command::new("sh")
        .args(write)
        .arg(&solver)
        .status()
        .unwrap();
    let options = Options {
        solver: solver.clone(),
        ..options()
    };
    let mut session = Session::start(&options, "", QUICK);
    let answers = [0; 2].map(|_| session.check("", 1));
    std::fs::remove_file(solver).unwrap();
    assert!(answers == [Answer::ResourceLimit, Answer::ResourceLimit]);
}
