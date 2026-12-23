use crate::obligations::{Fact, Goal, GoalKind, Obligations, Termination};
use crate::refusal::Failure;
use crate::term::{DataSort, FALSE, ListSort, Sort, Term, Terms};
use crate::{Options, refusals};

fn goal(claim: Term, kind: GoalKind, at: u32) -> Goal {
    Goal {
        path: vec![],
        claim,
        facts: 1,
        kind,
        at,
        clause: None,
        failure: Failure::Assertion,
    }
}

/// A true goal, and a termination check that needs candidate `ends_by`. Only candidate 0 is true.
fn question(ends_by: usize) -> Obligations {
    let mut terms = Terms::new();
    let symbol = terms.symbol("limit", vec![], Sort::Int);
    let (x, limit) = (terms.unknown("x", Sort::Int), terms.apply(symbol, vec![]));
    let (most, low) = (terms.int(3), terms.int(-5));
    let defined = terms.eq(limit, most);
    terms.symbols[symbol as usize].axioms.push(defined);
    let (known, required, wrong) = (terms.le(x, limit), terms.le(x, most), terms.le(x, low));
    let goals = vec![
        goal(required, GoalKind::Required, 0),
        goal(known, GoalKind::Candidate(0), 1),
        goal(wrong, GoalKind::Candidate(1), 2),
    ];
    let terminations = vec![Termination {
        never_returns: None,
        candidates: vec![ends_by],
        at: 3,
    }];
    Obligations {
        terms,
        facts: vec![Fact {
            path: vec![],
            claim: known,
            candidate: None,
        }],
        goals,
        candidates: 2,
        terminations,
        inputs: vec![],
    }
}

#[test]
fn only_the_same_question_is_cached() {
    let in_path = || {
        let mut all = std::env::split_paths(&std::env::var_os("PATH")?).collect::<Vec<_>>();
        all.retain(|it| it.join("z3").is_file());
        Some(all.first()?.join("z3"))
    };
    let solver = std::env::var_os("MORDANT_Z3").map(std::path::PathBuf::from);
    let solver = solver
        .or_else(in_path)
        .expect("z3 is in PATH or MORDANT_Z3");
    let folder = std::env::temp_dir().join(format!("mordant-kept-{}", std::process::id()));
    let mut options = Options {
        cache: crate::Cache::new(folder.clone(), &solver),
        solver,
        rlimit: 2_000_000,
        jobs: 1,
        smt_dir: None,
    };
    let good = || question(0);
    assert!(refusals(good(), "test", &options).is_empty());
    for _ in 0..2 {
        assert!(!refusals(question(1), "test", &options).is_empty());
    }
    let entries: Vec<_> = std::fs::read_dir(&folder)
        .unwrap()
        .map(|it| it.unwrap().path())
        .collect();
    assert!(entries.len() == 1);
    options.solver = "no-such-solver".into();
    assert!(refusals(good(), "test", &options).is_empty());
    options.rlimit += 1;
    assert!(!refusals(good(), "test", &options).is_empty());
    options.rlimit -= 1;
    let whole = std::fs::read(&entries[0]).unwrap();
    std::fs::write(&entries[0], &whole[..whole.len() - 1]).unwrap();
    assert!(!refusals(good(), "test", &options).is_empty());
    std::fs::remove_dir_all(folder).unwrap();
}

#[test]
fn each_part_of_the_question_is_in_the_key() {
    let changes: [fn(&mut Obligations); 17] = [
        |_| {},
        |it| _ = it.terms.int(7),
        |it| it.terms.data.push(DataSort { cases: vec![] }),
        |it| {
            it.terms.lists.push(ListSort {
                item: Sort::Int,
                range: None,
            })
        },
        |it| it.terms.symbols[0].axioms.clear(),
        |it| it.terms.symbols[0].is_free = true,
        |it| it.facts[0].path.push(FALSE),
        |it| it.facts[0].claim = FALSE,
        |it| it.facts[0].candidate = Some(0),
        |it| it.candidates += 1,
        |it| it.goals[0].path.push(FALSE),
        |it| it.goals[0].claim = FALSE,
        |it| it.goals[0].facts = 0,
        |it| it.goals[0].kind = GoalKind::Reachable,
        |it| it.goals[2].kind = GoalKind::Candidate(0),
        |it| it.terminations[0].candidates[0] = 1,
        |it| it.terminations[0].never_returns = Some(0),
    ];
    let cache = |tool| super::Cache {
        folder: "".into(),
        tool_versions: (tool, vec![]),
    };
    let keys = changes.map(|change| {
        let mut changed = question(0);
        change(&mut changed);
        cache(0).key(&changed, 1).1.0
    });
    let mut keys = std::collections::HashSet::from(keys);
    keys.insert(cache(1).key(&question(0), 1).1.0);
    assert_eq!(keys.len(), 18);
}
